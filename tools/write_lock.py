"""Use the same OS-backed SQLite lock on Windows, macOS and Linux."""
from contextlib import closing, contextmanager
from pathlib import Path
import sqlite3

from tools.library_backups import STORE


@contextmanager
def exclusive_writer(root, *, timeout=30):
    """Serialize read/modify/write cycles, including a crash-safe lock release."""
    folder = Path(root).resolve() / STORE
    if folder.is_symlink():
        raise ValueError("不支持链接形式的备份目录")
    folder.mkdir(mode=0o700, exist_ok=True)
    lock = folder / "writer.sqlite3"
    if lock.is_symlink() or (lock.exists() and not lock.is_file()):
        raise ValueError("写入锁路径异常")
    with closing(sqlite3.connect(lock, timeout=timeout, isolation_level=None)) as db:
        try:
            db.execute("BEGIN EXCLUSIVE")
        except sqlite3.OperationalError as exc:
            raise RuntimeError("无法取得文献库写入锁，请检查其他构建进程和目录权限") from exc
        try:
            yield
        finally:
            # Never store application state in the lock database.
            db.rollback()
