"""Local report checkpoints. Change only the history, never the live library on restore."""
from __future__ import annotations

from contextlib import closing, contextmanager
import datetime as dt
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
import zipfile
import zlib

from tools.cache_maintenance import clean_test_caches

STORE = ".library-backups"
DATABASE = "history.sqlite3"
KEEP_FULL = 3
CACHE_INTERVAL = 7 * 86400
# Keep source data and the matching weekly reader export.
# The catalog and the other browser exports are reproducible with 'build'.
FILES = ("data/reports.json", "reports-data.js", "data/lunar.json",
         "data/theses.json", "data/periods.json", "data/coverage-evidence.json", "index.html")


def _file(path):
    if path.is_symlink() or (path.exists() and (not path.is_file() or path.stat().st_nlink != 1)):
        raise ValueError(f"备份路径异常，已停止操作 {path}")
    return path.exists()


def _current(root):
    if (root / "data").is_symlink():
        raise ValueError("拒绝从链接目录创建备份")
    paths = [root / name for name in FILES]
    def stamps():
        return {p: (s.st_ino, s.st_mtime_ns, s.st_size)
                for p in paths if _file(p) for s in (p.stat(),)}

    before = stamps()
    result = {p.relative_to(root).as_posix(): p.read_bytes() for p in before}
    if not result.get("data/reports.json") or before != stamps():
        raise ValueError("缺少周报或备份期间文献库发生变化，请重试")
    return result


def _fingerprint(files):
    return sha256(json.dumps({k: sha256(v).hexdigest() for k, v in files.items()},
                             sort_keys=True).encode()).hexdigest()


def _chunks(name, data):
    # Cut at record boundaries without parsing or changing the original bytes.
    # The two large report files then share even the unmodified interior weeks.
    start = 0
    boundary = b"\n  {" if name in FILES[:2] else b"\n    {"
    while True:
        pos = data.find(boundary, start)
        if pos < 0:
            yield data[start:]
            return
        yield data[start:pos + 1]
        start = pos + 1


@contextmanager
def _open(root, *, write=False):
    folder = root / STORE
    if folder.is_symlink():
        raise ValueError(f"拒绝使用链接备份目录 {folder}")
    if write:
        folder.mkdir(mode=0o700, exist_ok=True)
    path = folder / DATABASE
    exists = _file(path)
    if not exists and not write:
        raise FileNotFoundError("尚未创建本地备份")
    if not exists and any(folder.glob("full-*.zip")):
        raise ValueError("增量索引缺失，保留现有完整备份，请先检查备份目录")
    for suffix in ("-journal", "-wal", "-shm"):
        _file(folder / (DATABASE + suffix))
    uri = path.as_uri() + ("?mode=rwc" if write else "?mode=ro")
    with closing(sqlite3.connect(uri, uri=True, timeout=60)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA trusted_schema=OFF")
        if write:
            db.execute("PRAGMA synchronous=FULL")
            db.execute("BEGIN IMMEDIATE")
            db.execute("CREATE TABLE IF NOT EXISTS chunks(id INTEGER PRIMARY KEY, sha BLOB UNIQUE, payload BLOB)")
            db.execute("""CREATE TABLE IF NOT EXISTS versions(
                id INTEGER PRIMARY KEY, created TEXT, label TEXT, fingerprint TEXT,
                manifest BLOB, full_sha TEXT)""")
            db.execute("CREATE TABLE IF NOT EXISTS maintenance(key TEXT PRIMARY KEY, last_run REAL)")
        else:
            db.execute("BEGIN")
        yield db
        if write:
            db.commit()


def _store(db, files):
    ids = {}
    manifest = {}
    for name, data in files.items():
        parts = []
        for chunk in _chunks(name, data):
            key = sha256(chunk).digest()
            if key not in ids:
                row = db.execute("SELECT id FROM chunks WHERE sha=?", (key,)).fetchone()
                if row is None:
                    cur = db.execute("INSERT INTO chunks(sha,payload) VALUES (?,?)",
                                     (key, zlib.compress(chunk)))
                    ids[key] = cur.lastrowid
                else:
                    ids[key] = row[0]
            parts.append(ids[key])
        manifest[name] = parts
    return zlib.compress(json.dumps(manifest).encode())


def _recover(db, row):
    manifest = json.loads(zlib.decompress(row["manifest"]))
    if not isinstance(manifest, dict) or "data/reports.json" not in manifest or not set(manifest) <= set(FILES):
        raise ValueError("备份清单有误")
    def read_chunk(number):
        record = db.execute("SELECT sha,payload FROM chunks WHERE id=?", (number,)).fetchone()
        if not record:
            raise ValueError(f"缺少备份块 {number}")
        raw = zlib.decompress(record["payload"])
        if sha256(raw).digest() != record["sha"]:
            raise ValueError(f"备份块校验失败 {number}")
        return raw

    files = {name: b"".join(map(read_chunk, parts)) for name, parts in manifest.items()}
    if _fingerprint(files) != row["fingerprint"]:
        raise ValueError(f"版本 {row['id']} 内容校验失败")
    return files


def _zip_path(root, number):
    return root / STORE / f"full-{number:06d}.zip"


def _marker(row):
    return f"sky-library-v1/{row['id']}/{row['fingerprint']}".encode("ascii")


def _check_zip(path, row):
    if not _file(path):
        raise FileNotFoundError(path)
    digest = sha256(path.read_bytes()).hexdigest()
    if row["full_sha"] and digest != row["full_sha"]:
        raise ValueError(f"完整备份被改动，已保留文件 {path}")
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        if (archive.comment != _marker(row) or len(names) != len(set(names))
                or not set(names) <= set(FILES)):
            raise ValueError(f"完整备份目录异常 {path}")
        if _fingerprint({n: archive.read(n) for n in names}) != row["fingerprint"]:
            raise ValueError(f"完整备份内容不一致 {path}")
    return digest


def _make_zip(path, row, files):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".writing-", delete=False) as out:
        tmp = Path(out.name)
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
            archive.comment = _marker(row)
            for name, data in files.items():
                archive.writestr(name, data)
        with tmp.open("r+b") as stream:
            os.fsync(stream.fileno())
        # A missing recent ZIP can be recreated with different ZIP timestamps.
        checksum = _check_zip(tmp, dict(row, full_sha=None))
        # Windows rename is already no-clobber. Some external drives have
        # no hard links. Exclusive create keeps existing archives untouched.
        if os.name == "nt":
            os.rename(tmp, path)
        else:
            try:
                os.link(tmp, path)
            except FileExistsError:
                raise
            except OSError:
                with tmp.open("rb") as src, path.open("xb") as dst:
                    for block in iter(lambda: src.read(1024 * 1024), b""):
                        dst.write(block)
                    dst.flush()
                    os.fsync(dst.fileno())
                _check_zip(path, dict(row, full_sha=checksum))
        return checksum
    finally:
        tmp.unlink(missing_ok=True)


def _retiring(db, root, cutoff):
    old = {row["id"]: row for row in db.execute(
        "SELECT * FROM versions WHERE id < ? AND full_sha IS NOT NULL", (cutoff,))}
    # A crash between installing the ZIP and committing full_sha can leave a
    # valid file on disk. Consider only the exact name of a recorded version.
    for path in (root / STORE).glob("full-*.zip"):
        digits = path.stem[5:]
        if not digits.isascii() or not digits.isdigit() or len(digits) > 19:
            continue
        number = int(digits)
        if number < cutoff and number not in old and path == _zip_path(root, number):
            row = db.execute("SELECT * FROM versions WHERE id=?", (number,)).fetchone()
            if row:
                old[number] = row
    return old


def _rotate(db, root):
    """Keep independent ZIPs. Delete only our own verified, already committed copies."""
    recent = db.execute("SELECT * FROM versions ORDER BY id DESC LIMIT ?", (KEEP_FULL,)).fetchall()
    for row in recent:
        path = _zip_path(root, row["id"])
        if not _file(path):
            checksum = _make_zip(path, row, _recover(db, row))
        elif not row["full_sha"]:
            checksum = _check_zip(path, row)
        else:
            if sha256(path.read_bytes()).hexdigest() != row["full_sha"]:
                raise ValueError(f"备份文件已变更，已停止轮换 {path}")
            continue
        db.execute("UPDATE versions SET full_sha=? WHERE id=?", (checksum, row["id"]))
    if not recent:
        return
    for row in _retiring(db, root, recent[-1]["id"]).values():
        path = _zip_path(root, row["id"])
        if _file(path):
            _recover(db, row)
            _check_zip(path, row)
            path.unlink()
        db.execute("UPDATE versions SET full_sha=NULL WHERE id=?", (row["id"],))


def _maintenance(db, root, *, force=False):
    last = db.execute("SELECT last_run FROM maintenance WHERE key='cache'").fetchone()
    now = time.time()
    if not force and last and 0 <= now - last[0] < CACHE_INTERVAL:
        return []
    try:
        removed = clean_test_caches(root, dry_run=False, now=now)
    except OSError as exc:
        print(f"缓存清理暂缓，备份仍保留。{exc}", file=sys.stderr)
        return []
    db.execute("INSERT OR REPLACE INTO maintenance VALUES ('cache',?)", (now,))
    return removed


def checkpoint(root, label):
    """Persist a deduplicated, recoverable version before the caller changes data."""
    root = Path(root).resolve()
    with _open(root, write=True) as db:
        files = _current(root)
        fingerprint = _fingerprint(files)
        row = db.execute("SELECT * FROM versions ORDER BY id DESC LIMIT 1").fetchone()
        if not row or row["fingerprint"] != fingerprint:
            cur = db.execute("""INSERT INTO versions(created,label,fingerprint,manifest)
                VALUES (?,?,?,?)""", (dt.datetime.now().astimezone().isoformat(timespec="seconds"),
                                      label, fingerprint, _store(db, files)))
            row = db.execute("SELECT * FROM versions WHERE id=?", (cur.lastrowid,)).fetchone()
        if _recover(db, row) != files:
            raise ValueError("无法按原样恢复，未继续写入")
        number = row["id"]
        # Durably commit every block before changing any independent full backup.
        db.commit()
        db.execute("BEGIN IMMEDIATE")
        _rotate(db, root)
        _maintenance(db, root)
    return number


def versions(root):
    root = Path(root).resolve()
    if not (root / STORE).exists() and not (root / STORE).is_symlink():
        return []
    with _open(root) as db:
        return [dict(r) for r in db.execute(
            "SELECT id,created,label,full_sha IS NOT NULL AS full FROM versions ORDER BY id DESC")]


def verify(root):
    root = Path(root).resolve()
    with _open(root) as db:
        if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("增量备份索引损坏")
        count = 0
        for row in db.execute("SELECT * FROM versions ORDER BY id DESC"):
            _recover(db, row)
            if count < KEEP_FULL:
                if not row["full_sha"]:
                    raise ValueError("完整备份轮换未完成，请执行 backup maintain")
                _check_zip(_zip_path(root, row["id"]), row)
                cutoff = row["id"]
            count += 1
        if count and _retiring(db, root, cutoff):
            raise ValueError("存在未完成轮换的完整备份，请执行 backup maintain")
        return count


def restore(root, number, destination):
    root = Path(root).resolve()
    dest = Path(destination).expanduser()
    if dest.is_symlink() or dest.exists() or root / STORE in (dest.resolve(), *dest.resolve().parents):
        raise ValueError("请指定备份目录以外、尚不存在的恢复目录")
    with _open(root) as db:
        row = db.execute("SELECT * FROM versions WHERE id=?", (number,)).fetchone()
        if not row:
            raise ValueError(f"没有版本 {number}")
        files = _recover(db, row)
    # No path from user data is accepted as an archive member.
    dest.mkdir(mode=0o700)
    (dest / "data").mkdir(mode=0o700)
    for name, data in files.items():
        with (dest / name).open("xb") as out:
            out.write(data)
    if any((dest / name).read_bytes() != data for name, data in files.items()):
        raise ValueError("恢复后的文件校验失败")
    return dest.resolve()


def configure(parser, root):
    actions = parser.add_subparsers(dest="action", required=True)
    actions.add_parser("create", help="备份当前资料，连续相同的版本会复用")
    actions.add_parser("list", help="查看备份记录")
    actions.add_parser("verify", help="逐个还原并校验历史版本")
    recover = actions.add_parser("restore", help="提取到新目录，不改动当前文献库")
    recover.add_argument("version", type=int)
    recover.add_argument("--output", required=True, type=Path)
    maintain = actions.add_parser("maintain", help="轮换完整备份并清理过期缓存")
    maintain.add_argument("--dry-run", action="store_true", help="仅预览")
    parser.set_defaults(func=lambda args: command(root, args))


def command(root, args):
    try:
        if args.action == "create":
            print("已核验备份版本", checkpoint(root, "手动备份"))
        elif args.action == "verify":
            print("已通过逐版本校验", verify(root))
        elif args.action == "restore":
            print("已恢复并核验", restore(root, args.version, args.output))
        elif args.action == "list":
            for row in versions(root):
                mode = "含完整 ZIP" if row["full"] else "增量归档"
                print(row["id"], row["created"], mode, row["label"])
        elif args.dry_run:
            items = clean_test_caches(root)
            old = []
            recent = versions(root)[:KEEP_FULL]
            if recent:
                with _open(root) as db:
                    old = sorted(_retiring(db, root, recent[-1]["id"]))
            print(f"可清理缓存 {len(items)} 个，待归档完整版本 {old}")
            for name in items:
                print(name)
        else:
            with _open(root, write=True) as db:
                _rotate(db, root)
                items = _maintenance(db, root, force=True)
            print(f"已完成备份轮换，清理缓存 {len(items)} 个")
    except (OSError, ValueError, sqlite3.Error, zlib.error, zipfile.BadZipFile) as exc:
        print(f"备份操作失败，{exc}", file=sys.stderr)
        return 1
    return 0
