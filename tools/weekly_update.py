"""Prepare public, data-only updates without touching the editorial database."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from tools import export_public, feed
from tools.write_lock import exclusive_writer

ROOT = Path(__file__).resolve().parents[1]
CHANNEL = ROOT / 'updates' / 'v1'
MANIFEST = 'manifest.json'
MIB = 1024 * 1024


def load_base():
    snap = feed.read_snapshot(ROOT)
    text = (ROOT / 'feed-base.js').read_text(encoding='utf-8').strip()
    prefix = 'window.SKY_FEED_BASE = '
    if not text.startswith(prefix) or not text.endswith(';') or json.loads(text[len(prefix):-1]) != feed.base_manifest(snap):
        raise ValueError('内置题录与发布基线不同。请从未修改 data 的公开项目构建。')
    return snap


def check_folder(folder, manifest):
    allowed = {MANIFEST, *(x['sha256']+'.json' for x in manifest['patches'])}
    if {p.name for p in folder.iterdir()} != allowed:
        raise ValueError('更新目录存在缺少或未引用文件，请先核实')
    if (folder / MANIFEST).stat().st_size > MIB:
        raise ValueError('更新清单过大')
    size = sum(p.stat().st_size for p in folder.iterdir())
    # The reader stores the exact patch strings in one atomic, bounded transaction.
    if size > 30 * MIB:
        raise ValueError('接近客户端缓存上限，请先迁移更新通道')


def input_digests(source):
    data = source / 'data'
    return {p: hashlib.sha256(p.read_bytes()).digest()
            for name in (*export_public.FILES, 'coverage-evidence')
            if (p := data / (name + '.json')).is_file() and not p.is_symlink()}


def project_editorial(source, dest):
    # Never import a module or run a script from the private workspace.
    before = input_digests(source)
    export_public.export(source, dest/'data')
    if before != input_digests(source):
        raise ValueError('导出期间原库发生变化，请在更新完成后重试')
    for folder in ('', 'tools'):
        (dest/folder).mkdir(exist_ok=True)
        for path in (ROOT/folder).glob('*.py'):
            shutil.copyfile(path, dest/folder/path.name)
    subprocess.run([sys.executable, '-B', 'cometbot.py', 'build'], cwd=dest, check=True,
                   env={**os.environ, 'PYTHONUTF8':'1'})
    return feed.read_snapshot(dest)


def prepare(baseline, old, new, manifest, folder, write):
    # A build fingerprint alone isn't a reader-facing change.
    new = feed.retain_aliases(old, new)
    if {**new['catalog'], 'inputHash':old['catalog']['inputHash']} == old['catalog']:
        new['catalog']['inputHash'] = old['catalog']['inputHash']
    updated, body = feed.make_patch(old, new, manifest)
    if body is None:
        print('没有新的公开题录或修订，无需发布。')
        return False
    last = updated['patches'][-1]
    filename = last['sha256']+'.json'
    if export_public.PRIVATE.search(body.decode('utf-8')):
        raise ValueError('增量含疑似私人信息或不可发布内容，请核实')
    out = (json.dumps(updated, ensure_ascii=False, indent=2)+'\n').encode()
    with tempfile.TemporaryDirectory(prefix='.feed-', dir=folder.parent) as tmp:
        stage = Path(tmp)
        for entry in manifest['patches']:
            f = entry['sha256']+'.json'
            shutil.copyfile(folder/f, stage/f)
        (stage/filename).write_bytes(body)
        (stage/MANIFEST).write_bytes(out)
        check_folder(stage, updated)
        if feed.replay(baseline, updated, stage) != feed.retain_aliases(old, new):
            raise ValueError('回放与本次导出不符')
        print(f"第 {last['seq']} 批 · {last['week']} · 新增 {last['added']} 项 · "
              f"修订 {last['changed']} 项 · 总计 {last['count']} 项 · {len(body):,} 字节")
        if not write:
            print('仅预览，加入 --write 才会生成待发布文件。')
            return True
        if (folder/filename).exists() or json.loads((folder/MANIFEST).read_bytes()) != manifest:
            raise ValueError('本地更新目录已发生变化，请重试')
        # Publish the immutable body first, then atomically replace the entry point.
        os.replace(stage/filename, folder/filename)
        try:
            os.replace(stage/MANIFEST, folder/MANIFEST)
        except BaseException:
            (folder/filename).unlink()
            raise
    print(f"已生成 updates/v1/{filename} 及清单。请复核并将两者一起提交到 main 后推送。")
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--verify', action='store_true', help='校验已发布的所有更新')
    mode.add_argument('--source', type=Path, help='个人研究项目目录，仅读取允许公开的字段')
    parser.add_argument('--write', action='store_true', help='生成可供 GitHub 复核的增量及清单')
    args = parser.parse_args()
    if args.verify and args.write:
        parser.error('--verify 不会修改文件')
    if CHANNEL.resolve() != CHANNEL or (CHANNEL/MANIFEST).is_symlink():
        raise ValueError('更新通道不支持符号链接')
    with exclusive_writer(ROOT):
        base = load_base()
        manifest = json.loads((CHANNEL/MANIFEST).read_bytes())
        current = feed.replay(base, manifest, CHANNEL)
        check_folder(CHANNEL, manifest)
        print(f"公开库已核对 {len(manifest['patches'])} 批，现有 {len(current['catalog']['works'])} 项。")
        if args.verify:
            return
        with tempfile.TemporaryDirectory(prefix='sky-editorial-') as stage:
            new = project_editorial(args.source.resolve(strict=True), Path(stage))
        prepare(base, current, new, manifest, CHANNEL, args.write)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit('未生成更新。' + str(error))
