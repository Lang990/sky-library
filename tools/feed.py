"""Build and replay the data-only Sky Library feed. Never execute a reader asset."""
from __future__ import annotations

from difflib import SequenceMatcher
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit


GLOBALS = {'catalog': 'SKY_CATALOG', 'reports': 'COMET_REPORTS',
           'lunar': 'LUNAR_REPORTS', 'theses': 'SMALL_BODY_THESES'}
UNSAFE = {'__proto__', 'prototype', 'constructor'}
LINK_FIELDS = {'url', 'recordUrl', 'sourceUrl', 'projectUrl', 'supplementUrl', 'pdf'}
ACTIVE = re.compile(r'(?i)<\s*/?\s*(?:script|svg|iframe|style|link|object|embed|img|form|meta|base)\b'
                    r'|(?:java|vb)script\s*:|^\s*data:\s*(?:text/html|application/javascript)')
EXECUTABLE = re.compile(r'(?i)\.(?:[cm]?js|wasm|exe|bat|cmd|sh|app|dll|vbs|ps1)(?:$|[/;])')
MAX_BYTES = 8 * 1024 * 1024
MAX_INT = 2**53 - 1


def _require(condition, message):
    if not condition:
        raise ValueError(message)


def _public_link(value):
    _require(type(value) is str and value.startswith('https://')
             and not re.search(r'[\s<>"\\\x00-\x1f]', value), '更新只能包含公开 HTTPS 来源')
    parts = urlsplit(value)
    host = parts.hostname or ''
    path = unquote(parts.path)
    _require(re.fullmatch(r'[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}', host) and host == parts.netloc.lower()
             and not host.endswith(('.local', '.localhost')) and not ACTIVE.search(path)
             and not EXECUTABLE.search(path), '来源地址无效或指向可执行文件')


def _check(value, depth=0, field=''):
    """The JavaScript reader must see the same keys and numbers as Python."""
    _require(depth <= 64, '数据嵌套过深')
    if isinstance(value, dict):
        for key, item in value.items():
            _require(type(key) is str and key not in UNSAFE, '不允许的字段名')
            if key == 'links':
                _require(type(item) is dict, '不支持的链接集合')
            if field == 'links' or key in LINK_FIELDS:
                _public_link(item)
            _check(item, depth + 1, key)
    elif isinstance(value, list):
        for item in value:
            _check(item, depth + 1, field)
    elif type(value) is str:
        if field in ('sources', 'evidence') and '://' in value:
            _public_link(value)
        if '<' in value or ':' in value:
            _require(not ACTIVE.search(value), '题录不得包含脚本或可执行内容')
    else:
        _require(value is None or type(value) is bool or
                 (type(value) is int and abs(value) <= MAX_INT), '仅允许 JSON 基本值及安全整数')


def _unique(pairs):
    result = dict(pairs)
    _require(len(result) == len(pairs), '重复的 JSON 字段名')
    return result


def _encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'),
                      allow_nan=False).encode('utf-8')


def read_snapshot(root: Path):
    snapshot = {}
    for part, name in GLOBALS.items():
        path = Path(root) / (part + '-data.js')
        _require(not path.is_symlink(), '不读取符号链接')
        raw = path.read_text(encoding='utf-8').strip()
        prefix = 'window.' + name + ' = '
        _require(raw.startswith(prefix) and raw.endswith(';'), f'{part} 数据格式错误')
        snapshot[part] = json.loads(raw[len(prefix):-1], object_pairs_hook=_unique)
    _check(snapshot)
    _index(snapshot)
    return snapshot


def hashes(snapshot):
    _require(type(snapshot) is dict and snapshot.keys() == GLOBALS.keys(), '需要完整的四个栏目')
    _check(snapshot)
    return {part: sha256(_encode(snapshot[part])).hexdigest() for part in GLOBALS}


def _week_ids(rows):
    _require(isinstance(rows, list), '周报应为数组')
    ids = set()
    for row in rows:
        name = row.get('id') if isinstance(row, dict) else None
        _require(type(name) is str and name and name not in ids and
                 isinstance(row.get('articles'), list), '周报编号或文献列表有误')
        ids.add(name)
    return ids


def _index(snapshot):
    """Map every durable reading key to exactly one work, including aliases."""
    catalog = snapshot.get('catalog')
    _require(isinstance(catalog, dict) and isinstance(catalog.get('works'), list)
             and catalog['works'], '文献目录为空')
    weeks = _week_ids(snapshot.get('reports'))
    lunar = _week_ids(snapshot.get('lunar'))
    _require(lunar and snapshot['lunar'][0]['id'] == 'all', '月闪总览缺失')
    _require(weeks and catalog.get('newestWeek') == max(weeks) == snapshot['reports'][0]['id']
             and re.fullmatch(r'[0-9]{4}-w(?:0[1-9]|[1-4][0-9]|5[0-3])', catalog['newestWeek'])
             and catalog.get('weekCount', len(weeks)) == len(weeks), '周报与目录不一致')
    _require(isinstance(snapshot.get('theses'), dict) and
             isinstance(snapshot['theses'].get('works'), list), '学位论文格式有误')
    index = {}
    event_count = 0
    for work in catalog['works']:
        _require(isinstance(work, dict) and isinstance(work.get('aliases', []), list),
                 '文献标识列表有误')
        for key in (work.get('id'), *work.get('aliases', [])):
            _require(type(key) is str and 0 < len(key) <= 2048 and key not in index and
                     not re.search(r'[\x00-\x1f]', key), '重复或无效的文献标识')
            index[key] = work
        if 'eventCount' in catalog:
            _require(isinstance(work.get('title'), str) and isinstance(work.get('aliases'), list)
                     and isinstance(work.get('events'), list) and work['events']
                     and isinstance(work.get('sources'), list), '文献事件或来源无效')
            event_count += len(work['events'])
    if 'eventCount' in catalog:
        _require(event_count == catalog['eventCount'] and all(
            re.fullmatch('w[0-9a-f]{32}', key) for key in index), '文献标识或事件计数不符')
    return index


def retain_aliases(old, new):
    """Keep each existing primary key even if the new record gains a stronger DOI.

    Match only by unambiguous catalogue IDs. A merge or split needs editorial
    review, as automatically choosing a surviving note would hide another one.
    """
    previous = _index(old)
    _index(new)
    works = []
    renamed = {}
    matched = set()
    for row in new['catalog']['works']:
        keys = [row['id'], *row.get('aliases', [])]
        existing = {previous[k]['id'] for k in keys if k in previous}
        if existing:
            _require(len(existing) == 1, '文献合并会影响阅读记录，请先复核标识')
            primary = existing.pop()
            _require(primary not in matched, '同一文献拆分到多项，请先复核标识')
            matched.add(primary)
            prior = previous[primary]
            aliases = dict.fromkeys([*prior.get('aliases', []), *keys])
            aliases.pop(primary, None)
            if primary != row['id']:
                renamed[row['id']] = primary
            if primary != row['id'] or list(aliases) != row.get('aliases', []):
                row = dict(row, id=primary, aliases=list(aliases))
        works.append(row)
    missing = [row['id'] for row in old['catalog']['works'] if row['id'] not in matched]
    _require(not missing, f'不能移除旧文献或全部替换标识，请复核 {missing[:3]}')
    catalog = dict(new['catalog'], works=works)
    # Recent additions are indexed by work ID too. Keep those shelf links usable.
    coverage = catalog.get('coverage', {})
    if renamed and coverage.get('editions'):
        editions = {stamp: sorted(renamed.get(k, k) for k in ids)
                    for stamp, ids in coverage['editions'].items()}
        catalog['coverage'] = dict(coverage, editions=editions)
    return dict(new, catalog=catalog)


def _content(work):
    # Moving a weekly card after an insertion is not an editorial correction.
    if 'events' not in work:
        return work
    return dict(work, events=[{k: v for k, v in e.items() if k != 'index'}
                              for e in work['events']])


def _changes(old, new):
    index = _index(new)
    _require(len(old['theses']['works']) <= len(new['theses']['works']), '不能减少学位论文数量')
    for part in ('reports', 'lunar'):
        _require(_week_ids(old[part]) <= _week_ids(new[part]), '不能移除历史周报')
    changed = 0
    for row in old['catalog']['works']:
        primary = row['id']
        current = index.get(primary)
        _require(current and current['id'] == primary and
                 all(index.get(k) is current for k in row.get('aliases', [])),
                 f'文献标识或别名丢失 {primary}')
        if row != current and _content(row) != _content(current):
            changed += 1
    return dict(added=len(new['catalog']['works']) - len(old['catalog']['works']), changed=changed)


def _summary(snapshot):
    return dict(week=snapshot['catalog']['newestWeek'], count=len(snapshot['catalog']['works']))


def base_manifest(snapshot):
    _index(snapshot)
    return dict(format='sky-feed-1', base=hashes(snapshot), **_summary(snapshot), patches=[])


def _diff(old, new, path, ops):
    # Compare corresponding records recursively. Insertions at the front of the
    # weekly lists should not resend years of unmodified history.
    if type(old) is not type(new):
        ops.append(['set', path, new])
    elif isinstance(old, dict):
        if old.keys() != new.keys():
            ops.append(['set', path, new])
        else:
            for key in sorted(old):
                _diff(old[key], new[key], path + [key], ops)
    elif isinstance(old, list):
        if not old and not new:
            return
        field = next((k for k in ('id', 'title')
                      if all(type(r) is dict and type(r.get(k)) is str for rows in (old, new)
                             for r in rows)), None)
        if field:
            matcher = SequenceMatcher(None, [r[field] for r in old], [r[field] for r in new])
            # Right to left keeps old indexes valid after an insertion or move.
            for _, start, stop, a, b in reversed(matcher.get_opcodes()):
                if stop - start == b - a:
                    for i in range(stop - start):
                        _diff(old[start+i], new[a+i], path + [start+i], ops)
                else:
                    ops.append(['splice', path, start, stop - start, new[a:b]])
        elif len(old) == len(new):
            for i, (a, b) in enumerate(zip(old, new)):
                _diff(a, b, path + [i], ops)
        else:
            ops.append(['splice', path, 0, len(old), new])
    elif old != new:
        ops.append(['set', path, new])


def _header(manifest):
    _require(type(manifest) is dict and manifest.get('format') == 'sky-feed-1' and
             type(manifest.get('patches')) is list, '不兼容的更新清单')
    _check(manifest)
    for seq, info in enumerate(manifest['patches'], 1):
        _require(type(info) is dict and type(info.get('seq')) is int and info['seq'] == seq and
                 type(info.get('sha256')) is str and re.fullmatch('[0-9a-f]{64}', info['sha256']) and
                 type(info.get('bytes')) is int and 0 < info['bytes'] <= MAX_BYTES and
                 all(type(info.get(k)) is int and info[k] >= 0 for k in ('added', 'changed', 'count')),
                 '增量清单中断或格式错误')


def _verify_info(snapshot, info, digests, key):
    _require(info.get(key) == digests and type(info.get('count')) is int and
             all(info.get(k) == v for k, v in _summary(snapshot).items()), '本地版本与更新清单不符')


def make_patch(old, new, manifest):
    """Return the next immutable feed entry and bytes, without writing to disk."""
    _header(manifest)
    previous = manifest['patches']
    before = hashes(old)
    _verify_info(old, previous[-1] if previous else manifest,
                 before, 'after' if previous else 'base')
    new = retain_aliases(old, new)
    after = hashes(new)
    if after == before:
        return manifest, None
    stats = _changes(old, new)
    seq = len(previous) + 1
    ops = {part: [] for part in GLOBALS}
    for part in GLOBALS:
        if before[part] != after[part]:
            _diff(old[part], new[part], [], ops[part])
    body = _encode(dict(format='sky-patch-1', seq=seq, before=before, ops=ops))
    _require(len(body) <= MAX_BYTES, '单次更新超过 8 MiB，请分批发布')
    entry = dict(seq=seq, sha256=sha256(body).hexdigest(), bytes=len(body),
                 after=after, **_summary(new), **stats)
    return dict(manifest, patches=[*previous, entry]), body


def _child(container, key):
    _require((type(container) is list and type(key) is int and 0 <= key < len(container)) or
             (type(container) is dict and type(key) is str and key in container and key not in UNSAFE),
             '增量路径无效')
    return container[key]


def _apply(old, ops):
    # Copy each modified container once. The baseline and any other caller
    # holding references to its arrays must stay untouched after a failed replay.
    _require(type(ops) is list, '操作列表无效')
    root = [old]
    owned = set()
    for op in ops:
        _require(type(op) is list and len(op) in (3, 5) and type(op[1]) is list, '增量操作无效')
        dest, key = root, 0
        for part in op[1]:
            obj = _child(dest, key)
            _child(obj, part)
            if id(obj) not in owned:
                obj = dest[key] = obj.copy()
                owned.add(id(obj))
            dest, key = obj, part
        if op[0] == 'set' and len(op) == 3:
            dest[key] = op[2]
        else:
            _require(op[0] == 'splice' and len(op) == 5, '不支持的增量操作')
            start, count, values = op[2:]
            target = _child(dest, key)
            _require(type(target) is list and type(start) is int and type(count) is int
                     and 0 <= start <= len(target) and 0 <= count <= len(target) - start
                     and type(values) is list, '增量数组范围无效')
            if id(target) not in owned:
                target = dest[key] = target.copy()
                owned.add(id(target))
            target[start:start+count] = values
    return root[0]


def replay(snapshot, manifest, folder: Path):
    """Verify every entry and return a new snapshot, or raise before publishing."""
    _header(manifest)
    _index(snapshot)
    before = hashes(snapshot)
    _verify_info(snapshot, manifest, before, 'base')
    for info in manifest['patches']:
        path = Path(folder) / (info['sha256'] + '.json')
        _require(not path.is_symlink() and path.is_file() and path.stat().st_size == info['bytes'],
                 '更新文件缺失或大小错误')
        body = path.read_bytes()
        _require(sha256(body).hexdigest() == info['sha256'], '增量摘要不符')
        patch = json.loads(body.decode('utf-8'), object_pairs_hook=_unique)
        _check(patch)
        _require(type(patch) is dict and patch.get('format') == 'sky-patch-1' and
                 type(patch.get('seq')) is int and patch['seq'] == info['seq'] and
                 patch.get('before') == before and type(patch.get('ops')) is dict and
                 patch['ops'].keys() == GLOBALS.keys(), '增量版本链不一致')
        updated = {part: _apply(snapshot[part], patch['ops'][part]) for part in GLOBALS}
        after = hashes(updated)
        _verify_info(updated, info, after, 'after')
        _require(all(info[k] == v for k, v in _changes(snapshot, updated).items()), '更新统计有误')
        snapshot, before = updated, after
    return snapshot
