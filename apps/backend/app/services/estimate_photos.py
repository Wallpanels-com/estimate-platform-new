"""Immutable originals. Each estimate owns its own image records and slots.

Only the bytes are shared. Never write in place or remove a file when a slot
changes. Historical paths stay valid for the existing estimates and backups.
"""
from collections import defaultdict
from functools import lru_cache
from hashlib import sha256
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from app.core.config import settings


@lru_cache(maxsize=1)
def _legacy_by_size(root: Path):
    # Old releases saved photos in images/<estimate>/<zone>/<filename>.
    # Index metadata once per worker. Only compare bytes for the same size.
    index = defaultdict(list)
    for path in root.glob("*/*/*"):
        if path.relative_to(root).parts[0] == "shared":
            continue
        try:
            if path.is_file() and path.resolve() == path:
                index[path.stat().st_size, path.suffix.lower()].append(path)
        except OSError:
            continue
    return index


def store_photo(content: bytes, suffix: str) -> str:
    """Publish once, even if workers receive identical photos concurrently."""
    if not content or suffix not in (".jpg", ".png", ".webp"):
        raise ValueError("Invalid estimate photo")
    root = (Path(settings.STORAGE_PATH) / "images").resolve()
    digest = sha256(content).hexdigest()
    target = root / "shared" / digest[:2] / (digest + suffix)
    if target.resolve() != target:
        raise OSError("Invalid photo storage path")
    if not target.exists():
        for path in _legacy_by_size(root).get((len(content), suffix), ()):
            try:
                if path.resolve() == path and path.read_bytes() == content:
                    return str(path)
            except OSError:
                continue
        target.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=target.parent, suffix=".part") as staged:
            staged.write(content)
            staged.flush()
            os.fsync(staged.fileno())
            try:
                os.link(staged.name, target)
            except FileExistsError:
                pass  # A concurrent writer won. Check its bytes below.
    if target.is_symlink() or target.read_bytes() != content:
        raise OSError("Stored photo differs from upload")
    return str(target)


def store_reference(source: Path) -> str:
    # The sales cache may be evicted independently of an estimate.
    return store_photo(source.read_bytes(), ".jpg")
