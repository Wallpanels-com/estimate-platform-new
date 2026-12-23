"""Off-volume PostgreSQL + immutable file backups to a private Railway Bucket.

No restore into the live database is exposed. Verification creates a uniquely
named, empty database, restores there, compares all row counts, then drops ONLY
that verification database. Customer databases are never overwritten.
"""
from app.core.schema_version import current_revision
import asyncio
from datetime import datetime, timezone
import hashlib
import io
import json
import logging
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
from urllib.parse import urlsplit, unquote
import uuid

import psycopg2
from psycopg2 import sql
from app.core.config import settings
from app.services.hr_preview_refresh import atomic_json

log = logging.getLogger(__name__)
LOCK = 18724319
PREFIX = "wallpanels-backups/"


def connection_options():
    parsed = urlsplit(settings.DATABASE_URL.replace("postgresql+asyncpg://", "postgresql://"))
    return dict(host=parsed.hostname, port=parsed.port or 5432,
                dbname=unquote(parsed.path.lstrip("/")), user=unquote(parsed.username or ""),
                password=unquote(parsed.password or ""))


def pg_command(command, options, *arguments):
    # The database tools do not need mail, application, HR or bucket secrets.
    env = {k: os.environ[k] for k in ("PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "PGSSLMODE",
                                     "PGSSLROOTCERT", "PGSSLCERT", "PGSSLKEY") if k in os.environ}
    env.update({"PGHOST": options["host"], "PGPORT": str(options["port"]),
           "PGDATABASE": options["dbname"], "PGUSER": options["user"], "PGPASSWORD": options["password"]})
    result = subprocess.run([command, *arguments], env=env, stdout=subprocess.DEVNULL,
                            stderr=subprocess.PIPE, timeout=300)
    if result.returncode:
        # Do not log connection strings or database contents from tool stderr.
        raise RuntimeError(f"{command} failed; backup was not accepted.")


def client():
    import boto3
    from botocore.config import Config
    if not settings.BACKUP_ENABLED or not all((settings.BACKUP_ENDPOINT, settings.BACKUP_BUCKET,
                                               settings.BACKUP_ACCESS_KEY_ID, settings.BACKUP_SECRET_ACCESS_KEY)):
        raise RuntimeError("Private backup storage is not configured.")
    return boto3.client("s3", endpoint_url=settings.BACKUP_ENDPOINT,
        region_name=settings.BACKUP_REGION, aws_access_key_id=settings.BACKUP_ACCESS_KEY_ID,
        aws_secret_access_key=settings.BACKUP_SECRET_ACCESS_KEY,
        config=Config(s3={"addressing_style": "virtual" if settings.BACKUP_ADDRESSING_STYLE == "virtual-host" else settings.BACKUP_ADDRESSING_STYLE},
                      connect_timeout=15, read_timeout=120, retries={"max_attempts": 3}))


def stream_checksum(stream):
    digest = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(block)
    return digest.hexdigest()


def checksum(path):
    with path.open("rb") as stream:
        return stream_checksum(stream)


def verify_archive(archive, manifest):
    # One sequential pass. Avoid loading a database or an entire video into RAM.
    remaining = dict(manifest["files"])
    found = False
    with tarfile.open(archive, "r|gz") as stored:
        for member in stored:
            if not member.isfile():
                raise RuntimeError("Unexpected backup entry.")
            with stored.extractfile(member) as stream:
                if member.name == "manifest.json":
                    if found or json.load(stream) != manifest:
                        raise RuntimeError("Invalid backup manifest.")
                    found = True
                elif remaining.pop(member.name, None) != stream_checksum(stream):
                    raise RuntimeError("Stored backup contains a damaged file.")
    if not found or remaining:
        raise RuntimeError("Incomplete backup archive.")


def related_files(cursor, storage):
    """Only committed references visible to pg_dump, never partial uploads."""
    cursor.execute("SELECT candidate_id, id, size FROM hr_candidate_attachments")
    for candidate, ident, size in cursor:
        yield storage / "hr-files" / str(candidate) / str(ident), size
    cursor.execute("SELECT meta FROM corporate_documents")
    for (meta,) in cursor:
        for file in meta["files"].values():
            digest = file["sha"]
            if len(digest) != 64 or not all(c in "0123456789abcdef" for c in digest):
                raise ValueError("Invalid document hash")
            yield storage / "corporate" / digest, file["size"]
    cursor.execute("SELECT candidate_id, answers FROM hr_interviews")
    for candidate, answers in cursor:
        for answer in answers or []:
            if answer.get("skipped") and not answer.get("id"):
                continue  # the skip is preserved in the database dump, with no media file
            yield storage / "hr-interviews" / str(candidate) / str(uuid.UUID(answer["id"])), answer.get("size")
    cursor.execute("SELECT id, size FROM hr_video_clips WHERE candidate_id IS NULL")
    for ident, size in cursor:
        yield storage / "hr-interviews" / "questions" / str(ident), size
    # Frozen agreement pages are retained data, distinct from generated presentations.
    cursor.execute("SELECT pdf_layout->'service_agreement_pilot' FROM estimates "
                   "WHERE pdf_layout->'service_agreement_pilot' IS NOT NULL")
    for (current,) in cursor:
        if not isinstance(current, dict):
            continue
        states = [current, *(v.get("state", {}) for v in current.get("versions", []))]
        for state in states:
            snap = state.get("snapshot") or {}
            if snap.get("id"):
                for mode in ("pre", "final"):
                    yield storage / "agreements" / str(uuid.UUID(snap["id"])) / (mode + ".pdf"), None


def add_related_files(paths, references, storage):
    missing = 0
    for path, expected_size in references.items():
        if path.resolve() != path or not path.is_relative_to(storage):
            raise RuntimeError("Invalid backup source.")
        if not path.is_file() or (expected_size is not None and path.stat().st_size != expected_size):
            # Preserve the rest of the snapshot even if a legacy attachment is absent.
            missing += 1
            continue
        paths["storage/" + path.relative_to(storage).as_posix()] = path
    return missing


def row_counts(cursor):
    cursor.execute("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")
    names = [row[0] for row in cursor.fetchall()]
    result = {}
    for name in names:
        cursor.execute(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(name)))
        result[name] = cursor.fetchone()[0]
    return result


def verify_dump(dump, expected, options):
    ident = "estimate_backup_verify_" + uuid.uuid4().hex
    created = False
    admin = psycopg2.connect(**options); admin.autocommit = True
    try:
        with admin.cursor() as cursor:
            cursor.execute(sql.SQL("CREATE DATABASE {} TEMPLATE template0").format(sql.Identifier(ident)))
            created = True
        restored = {**options, "dbname": ident}
        pg_command("pg_restore", restored, "--exit-on-error", "--no-owner", "--no-acl", "-d", ident, str(dump))
        from contextlib import closing
        with closing(psycopg2.connect(**restored)) as connection:
            with connection.cursor() as cursor:
                if row_counts(cursor) != expected:
                    raise RuntimeError("Restored row counts do not match the backup snapshot.")
                cursor.execute("SELECT version_num FROM alembic_version")
                if cursor.fetchone()[0] != current_revision():
                    raise RuntimeError("Restored schema version does not match.")
    finally:
        if created:
            # The identifier comes ONLY from the UUID generated above, never input.
            with admin.cursor() as cursor:
                cursor.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(ident)))
        admin.close()


def status_path():
    target = Path(settings.STORAGE_PATH) / "operations" / "backups.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    return target


def status():
    try:
        value = json.loads(status_path().read_text())
        if isinstance(value, dict) and isinstance(value.get("backups"), list):
            return value
    except (FileNotFoundError, ValueError):
        pass
    return {"enabled": settings.BACKUP_ENABLED, "backups": []}


def save_status(value):
    atomic_json(status_path(), value)


def backup_due(previous, now):
    try:
        elapsed = (now - datetime.fromisoformat(previous.get("last_archive_at") or previous.get("last_success_at"))).total_seconds()
        return elapsed < 0 or elapsed >= 86400
    except (ValueError, TypeError):
        return True


def create_backup(verify=False):
    storage = Path(settings.STORAGE_PATH).resolve()
    options = connection_options()
    # Session lock serializes manual and daily backups across processes.
    connection = psycopg2.connect(**options); connection.autocommit = True
    phase = "configuration"
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_try_advisory_lock(%s)", (LOCK,))
            if not cursor.fetchone()[0]:
                raise RuntimeError("A backup is already running. Try again later.")
        s3 = client()
        with tempfile.TemporaryDirectory(prefix="wallpanels-backup-") as directory:
            phase = "database snapshot"
            work = Path(directory); dump = work / "database.dump"
            connection.autocommit = False
            with connection.cursor() as cursor:
                cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
                cursor.execute("SELECT pg_export_snapshot()")
                snapshot = cursor.fetchone()[0]
                counts = row_counts(cursor)
                references = set()
                for table in ("estimate_images", "voice_files", "document_versions"):
                    condition = sql.SQL(" AND kind <> 'pdf'") if table == 'document_versions' else sql.SQL("")
                    cursor.execute(sql.SQL("SELECT file_path FROM {} WHERE file_path IS NOT NULL").format(sql.Identifier(table)) + condition)
                    references.update(row[0] for row in cursor.fetchall())
                related = dict(related_files(cursor, storage))
                pg_command("pg_dump", options, "-Fc", "--no-owner", "--no-acl", "--snapshot=" + snapshot, "-f", str(dump))
            connection.rollback()
            paths = {"database.dump": dump}
            phase = "file snapshot"
            for name in sorted(references):
                path = Path(name)
                if path.suffix.lower() == '.pdf':
                    continue
                if not path.is_absolute():
                    path = storage / path
                related[path] = None
            index = storage / "hr-private" / "document-index.json"
            if index.exists():
                related[index] = None
            missing = add_related_files(paths, related, storage)
            if missing:
                log.error("Backup has %s missing or incomplete attachments.", missing)
            manifest = {"missing_attachments": missing, "created_at": datetime.now(timezone.utc).isoformat(), "tables": counts,
                        "commit": os.environ.get("RAILWAY_GIT_COMMIT_SHA", "local"), "files": {},
                        "pdf_presentations_excluded": True, "release_assets_in_git": True}
            archive = work / "backup.tar.gz"
            with tarfile.open(archive, "w:gz", compresslevel=1) as output:
                for name, path in paths.items():
                    before = path.stat()
                    digest = checksum(path)
                    output.add(path, arcname=name, recursive=False)
                    after = path.stat()
                    if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
                        raise RuntimeError("A file changed during backup. Retry after the export completes.")
                    manifest["files"][name] = digest
                data = json.dumps(manifest, indent=2).encode()
                info = tarfile.TarInfo("manifest.json"); info.size = len(data)
                output.addfile(info, io.BytesIO(data))
            pg_command("pg_restore", options, "--list", str(dump))
            if verify:
                phase = "isolated restore test"
                verify_dump(dump, counts, options)
            ident = uuid.uuid4().hex
            key = PREFIX + datetime.now(timezone.utc).strftime("%Y/%m/%d/") + ident + ".tar.gz"
            digest = checksum(archive)
            phase = "private bucket upload"
            metadata = {"sha256": digest, "backup-id": ident, "pdf-presentations-excluded": "true"}
            if archive.stat().st_size >= 128 * 1024 * 1024:
                from boto3.s3.transfer import TransferConfig
                s3.upload_file(str(archive), settings.BACKUP_BUCKET, key, ExtraArgs={"Metadata": metadata},
                               Config=TransferConfig(max_concurrency=2, multipart_chunksize=16 * 1024 * 1024))
            else:
                with archive.open("rb") as stream:
                    s3.put_object(Bucket=settings.BACKUP_BUCKET, Key=key, Body=stream, Metadata=metadata)
            remote = s3.head_object(Bucket=settings.BACKUP_BUCKET, Key=key)
            if remote["ContentLength"] != archive.stat().st_size or remote["Metadata"].get("sha256") != digest:
                raise RuntimeError("Remote backup verification failed.")
            # Read the stored archive back before declaring success.
            restored_archive = work / "remote.tar.gz"
            phase = "download verification"
            s3.download_file(settings.BACKUP_BUCKET, key, str(restored_archive))
            if checksum(restored_archive) != digest:
                raise RuntimeError("Downloaded backup checksum does not match.")
            verify_archive(restored_archive, manifest)
            row = {"missing_attachments": missing, "id": ident, "key": key, "created_at": manifest["created_at"], "sha256": digest,
                   "bytes": archive.stat().st_size, "files": len(paths), "tables": counts,
                   "restore_tested": verify, "download_verified": True, "pdf_presentations_excluded": True}
            previous = status()
            warning = f"Missing or incomplete attachments: {missing}" if missing else None
            # Never report an incomplete archive as the last successful backup.
            row["complete"] = not missing
            save_status({"enabled": True, "last_archive_at": row["created_at"], "last_error": warning,
                         "last_success_at": previous.get("last_success_at") if missing else row["created_at"],
                         "backups": [row, *previous.get("backups", [])][:100]})
            if not missing:
                log.info("Private backup completed: %s; %s files; restore tested=%s", ident, len(paths), verify)
            return row
    except Exception as error:
        log.error("Private backup failed during %s (%s)", phase, type(error).__name__)
        raise
    finally:
        connection.close()


def log_backup_health(previous):
    """Emit only operational flags, never paths, account details or archive contents."""
    rows = previous.get("backups") or []
    row = rows[0] if rows and isinstance(rows[0], dict) else {}
    logger = logging.getLogger("uvicorn.error")
    healthy = row.get("complete") and row.get("download_verified") and not previous.get("last_error")
    logger.log(logging.INFO if healthy else logging.WARNING,
               "Backup health latest=%s complete=%s verified=%s missing=%s restore_tested=%s error=%s",
               row.get("created_at"), row.get("complete"), row.get("download_verified"),
               row.get("missing_attachments"), row.get("restore_tested"), bool(previous.get("last_error")))


def check_files(storage, references, images, resumes):
    """Read-only audit. Return aggregate counts, never file names or applicant data."""
    from PIL import Image
    valid = set()
    for path, size in references.items():
        try:
            if not path.is_relative_to(storage) or path.resolve() != path or not path.is_file():
                continue
            if size is not None and path.stat().st_size != size:
                continue
            with path.open("rb") as stream:
                if path in images:
                    with Image.open(stream) as photo:
                        photo.verify()
                elif not stream.read(1):
                    continue
            valid.add(path)
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            continue
    return dict(files=len(references), invalid=len(references) - len(valid),
                photos=len(images), invalid_photos=len(images - valid),
                work_candidates=len(resumes), with_resume=sum(bool(paths & valid) for paths in resumes.values()))


def imported_resumes(cursor, storage):
    # A channel label alone does not imply a file: manually tagged leads can
    # have text only. A linked vacancy's Work.ua import always includes a CV.
    cursor.execute("SELECT c.id, a.id FROM hr_candidates c "
                   "JOIN hr_vacancies v ON v.id = c.vacancy_id "
                   "LEFT JOIN hr_candidate_attachments a ON a.candidate_id = c.id AND a.resume "
                   "WHERE c.channel = 'work' AND v.work_job_id IS NOT NULL "
                   "AND c.source LIKE ('https://www.work.ua/employer/my/applicants/%/?jobId=' || v.work_job_id)")
    resumes = {}
    for candidate, attachment in cursor:
        paths = resumes.setdefault(candidate, set())
        if attachment:
            paths.add(storage / "hr-files" / str(candidate) / str(attachment))
    return resumes


def audit_storage():
    from contextlib import closing
    storage = Path(settings.STORAGE_PATH).resolve()
    with closing(psycopg2.connect(**connection_options(), connect_timeout=10)) as conn, conn.cursor() as cursor:
        cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        refs = dict(related_files(cursor, storage))
        cursor.execute("SELECT file_path FROM estimate_images WHERE file_path IS NOT NULL")
        images = {storage / path for path, in cursor}
        refs.update(dict.fromkeys(images))
        cursor.execute("SELECT file_path FROM voice_files UNION "
                       "SELECT file_path FROM document_versions WHERE kind <> 'pdf'")
        refs.update({storage / path: None for path, in cursor if path})
        resumes = imported_resumes(cursor, storage)
    counts = check_files(storage, refs, images, resumes)
    alert = counts["invalid"] or counts["work_candidates"] != counts["with_resume"]
    logging.getLogger("uvicorn.error").log(logging.WARNING if alert else logging.INFO,
        "File audit %s", " ".join(f"{k}={v}" for k, v in counts.items()))


async def daily_backups():
    await asyncio.sleep(10)
    try:
        await asyncio.to_thread(audit_storage)
    except Exception as error:
        log.warning("File audit unavailable (%s)", type(error).__name__)
    while True:
        try:
            previous = status()
            if backup_due(previous, datetime.now(timezone.utc)):
                await asyncio.to_thread(create_backup)
                previous = status()
            log_backup_health(previous)
        except asyncio.CancelledError:
            raise
        except Exception as error:
            log.error("Private daily backup failed: %s", type(error).__name__)
            try:
                previous = status()
                previous["last_error"] = "Backup failed; inspect the backup service configuration and storage."
                save_status(previous)
            except OSError:
                log.error("Cannot write backup status; the scheduler will retry.")
        await asyncio.sleep(3600)
