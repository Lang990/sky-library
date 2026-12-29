"""Preview or retire old, reproducible Python and pytest caches in this project."""
from contextlib import ExitStack, contextmanager
import math
import os
from pathlib import Path
import re
import stat
import time


MAX_AGE_DAYS = 14
_PYC = re.compile(
    r"(?P<module>\w+)\.cpython-\d{2,3}t?(?:\.opt-[12]|-pytest-[\d.]+)?\.pyc"
)
_PYTEST = Path(".pytest_cache/v/cache")
_PYTEST_FILES = {"nodeids", "lastfailed", "stepwise"}
_LOCATIONS = (Path("__pycache__"), Path("tools/__pycache__"),
              Path("tests/__pycache__"), _PYTEST)


@contextmanager
def _directory(root, relative):
    # Pin each directory separately so a replaced subtree cannot redirect unlink.
    with ExitStack() as opened:
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
        current = os.open(root, flags)
        opened.callback(os.close, current)
        for name in relative.parts:
            parent = current
            current = os.open(name, flags, dir_fd=parent)
            opened.callback(os.close, current)
        yield parent, current


def _candidate(parent, folder, location, name, cutoff):
    if location == _PYTEST:
        if name not in _PYTEST_FILES:
            return None
    else:
        match = _PYC.fullmatch(name)
        if not match:
            return None
        source = os.stat(match["module"] + ".py", dir_fd=parent, follow_symlinks=False)
        if not stat.S_ISREG(source.st_mode):
            return None
    info = os.stat(name, dir_fd=folder, follow_symlinks=False)
    if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
            or info.st_uid != os.getuid() or info.st_mtime_ns > cutoff):
        return None
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def clean_test_caches(root: Path, *, dry_run=True, now=None) -> list[str]:
    """Return relative paths eligible for cleanup, or actually removed in live mode.

    Only inspect the four named directories. Missing, busy or changed entries are
    left for a future pass. The default preview never creates or removes files.
    """
    # Windows lacks POSIX directory handles for safely unlinking cache files.
    # Skip this optional housekeeping rather than follow a junction or symlink.
    if os.name != "posix" or not hasattr(os, "O_NOFOLLOW"):
        return []
    timestamp = time.time() if now is None else now
    if not math.isfinite(timestamp):
        raise ValueError("Invalid cache maintenance time")
    cutoff = int((timestamp - MAX_AGE_DAYS * 86400) * 1_000_000_000)
    result = []
    for location in _LOCATIONS:
        try:
            with _directory(root, location) as (parent, folder):
                for name in os.listdir(folder):
                    try:
                        candidate = _candidate(parent, folder, location, name, cutoff)
                        if candidate is None:
                            continue
                        if not dry_run:
                            # Reopen the path and check identity, age and source again.
                            with _directory(root, location) as (src, dest):
                                if _candidate(src, dest, location, name, cutoff) != candidate:
                                    continue
                                os.unlink(name, dir_fd=dest)
                        result.append((location / name).as_posix())
                    except OSError:
                        continue
        except OSError:
            continue
    return sorted(result)
