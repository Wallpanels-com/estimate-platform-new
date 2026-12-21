"""Render Word in a fresh, unprivileged Writer process. Its PDF must still be flattened."""

import io
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
from xml.etree import ElementTree
from zipfile import ZipFile

LIMIT = 10 * 1024**2
PROFILE = """<oor:items xmlns:oor="http://openoffice.org/2001/registry">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting">
<prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
<prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>
<prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop>
</item>
</oor:items>"""


def _check(raw, suffix):
    # Reject embedded programs, remote dependencies, encrypted files, and expansion bombs.
    if suffix == ".doc":
        if not raw.startswith(bytes.fromhex("d0cf11e0a1b11ae1")):
            raise ValueError()
        # CFB stream names are UTF-16. Don't match arbitrary image bytes as "vba".
        streams = raw.lower()
        if "worddocument".encode("utf-16le") not in streams or any(
            (name + "\0").encode("utf-16le") in streams
            for name in ("vba", "macros", "objectpool", "encryptedpackage")
        ) or re.search(rb"includepicture|includetext|ddeauto", streams.replace(b"\0", b"")):
            raise ValueError()
        return

    with ZipFile(io.BytesIO(raw)) as archive:
        entries = archive.infolist()
        if len(entries) > 1000 or sum(e.file_size for e in entries) > 45 * 1024**2:
            raise ValueError()
        archive.getinfo("word/document.xml")
        seen = set()
        for entry in entries:
            key = entry.filename.lower()
            if (
                key in seen or entry.flag_bits & 1 or ".." in key.split("/")
                or key.startswith("/") or "\\" in key
                or any(x in key for x in ("vbaproject", "/activex/", "/embeddings/", "_xmlsignatures"))
            ):
                raise ValueError()
            seen.add(key)
            if not key.endswith((".xml", ".rels")):
                continue
            xml = archive.read(entry)
            if b"\0" in xml or re.search(
                rb"<!DOCTYPE|<!ENTITY|macroEnabled|INCLUDEPICTURE|INCLUDETEXT|DDEAUTO|<w:altChunk", xml, re.I
            ):
                raise ValueError()
            if key.endswith(".rels"):
                for link in ElementTree.fromstring(xml):
                    if link.get("TargetMode", "").lower() == "external":
                        # Ordinary clickable web links do not require fetching anything.
                        if not (link.get("Type", "").endswith("/hyperlink")
                                and link.get("Target", "").lower().startswith(("https:", "http:", "mailto:"))):
                            raise ValueError()


def _restrict_linux():
    """Keep local Writer IPC, deny creation of network sockets even in subprocesses."""
    import ctypes as c
    import errno
    import pwd
    import socket

    if os.geteuid() == 0:
        nobody = pwd.getpwnam("nobody")
        os.chown(".", nobody.pw_uid, nobody.pw_gid)
        os.setgroups([])
        os.setgid(nobody.pw_gid)
        os.setuid(nobody.pw_uid)

    # libseccomp sets no_new_privs before loading the filter.
    class Comparison(c.Structure):
        _fields_ = [("arg", c.c_uint), ("op", c.c_int), ("a", c.c_uint64), ("b", c.c_uint64)]

    lib = c.CDLL("libseccomp.so.2")
    lib.seccomp_init.restype = c.c_void_p
    ctx = c.c_void_p(lib.seccomp_init(c.c_uint(0x7FFF0000)))  # SCMP_ACT_ALLOW
    if not ctx:
        raise RuntimeError()
    domain = Comparison(0, 1, socket.AF_UNIX, 0)  # SCMP_CMP_NE
    for name in (b"socket", b"io_uring_setup", b"ptrace"):
        nr = lib.seccomp_syscall_resolve_name(name)
        condition = c.byref(domain) if name == b"socket" else None
        if nr < 0 or lib.seccomp_rule_add_array(
            ctx, 0x50000 | errno.EPERM, nr, int(condition is not None), condition
        ):
            raise RuntimeError()
    if lib.seccomp_load(ctx):
        raise RuntimeError()
    lib.seccomp_release(ctx)


def _worker(office, suffix):
    import resource

    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CPU, (15, 16))
    resource.setrlimit(resource.RLIMIT_FSIZE, (32 * 1024**2,) * 2)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    command = []
    if sys.platform == "linux":
        resource.setrlimit(resource.RLIMIT_AS, (2048 * 1024**2,) * 2)
        try:
            _restrict_linux()
        except (OSError, RuntimeError, KeyError):
            sys.exit(os.EX_UNAVAILABLE)
    elif sys.platform == "darwin":
        binary = Path(office).resolve()
        installation = binary.parents[2] if len(binary.parents) > 5 else binary.parent
        command = [
            "/usr/bin/sandbox-exec", "-p",
            '(version 1)(allow default)(deny network* (remote ip "*:*"))'
            '(deny file-read-data file-write* (subpath "/Users"))'
            '(allow file-read-data (subpath (param "OFFICE")))',
            "-D", "OFFICE=" + str(installation),
        ]
    else:
        raise RuntimeError()
    raw = sys.stdin.buffer.read(LIMIT + 1)
    _check(raw, suffix)
    profile = Path.cwd() / "profile"
    (profile / "user").mkdir(parents=True)
    (profile / "user" / "registrymodifications.xcu").write_text(PROFILE)
    source = Path("document" + suffix)
    source.write_bytes(raw)
    command.extend([
        office, "-env:UserInstallation=" + profile.as_uri(), "--headless",
        "--norestore", "--nodefault", "--convert-to", "pdf:writer_pdf_Export",
        "--outdir", ".", source.name,
    ])
    os.execv(command[0], command)


def convert(raw: bytes, filename: str) -> bytes:
    from fastapi import HTTPException

    suffix = Path(filename).suffix.lower()
    if suffix not in (".doc", ".docx") or not 0 < len(raw) <= LIMIT:
        raise HTTPException(422, "Загрузите DOC или DOCX до 10 МБ.")
    office = shutil.which("soffice") or shutil.which("libreoffice")
    if not office:
        raise HTTPException(503, "Конвертация Word недоступна. Сохраните документ в PDF.")
    with tempfile.TemporaryDirectory(prefix="hr-word-") as folder:
        process = subprocess.Popen(
            [sys.executable, "-I", str(Path(__file__).resolve()), office, suffix],
            cwd=folder,
            env={
                "LANG": "C.UTF-8", "HOME": folder, "TMPDIR": folder,
                "PATH": os.defpath, "SAL_USE_VCLPLUGIN": "svp",
            },
            stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        try:
            process.communicate(raw, timeout=25)
            if process.returncode == os.EX_UNAVAILABLE:
                raise HTTPException(503, "Конвертация Word недоступна. Сохраните документ в PDF.")
            if not process.returncode:
                flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
                with os.fdopen(os.open(Path(folder) / "document.pdf", flags), "rb") as f:
                    info = os.fstat(f.fileno())
                    if stat.S_ISREG(info.st_mode) and info.st_size <= LIMIT:
                        pdf = f.read(LIMIT + 1)
                        if pdf.startswith(b"%PDF-") and len(pdf) <= LIMIT:
                            return pdf
        except subprocess.TimeoutExpired:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait()
        except OSError:
            pass
    raise HTTPException(422, "Не удалось открыть Word. Уберите защиту, макросы и связанные объекты или загрузите PDF.")


if __name__ == "__main__":
    _worker(*sys.argv[1:])
