"""Evidence for annual coverage and validated non-weekly historical works."""
from __future__ import annotations
from collections import Counter
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
import cometbot as cb

# Snapshot of source receipts is updated separately from the normal offline build.
FILES = ("periods.json", "coverage-evidence.json")
KINDS = {"journal-article", "review", "conference-abstract", "conference-paper",
         "proceedings-article", "research-note", "report", "book-chapter", "erratum",
         "bulletin", "technical-note", "chapter", "circular", "book"}


def read(root, name):
    path = root / 'data' / name
    if not path.exists():
        if name == 'periods.json' and (root/'data/coverage-evidence.json').exists():
            raise ValueError('缺少年月归档源文件，请先恢复 data/periods.json')
        return {}
    return json.loads(path.read_text(encoding="utf8"))


def external(link):
    if not isinstance(link, str) or re.search(r'[\s<>\\]', link):
        return False
    try:
        u = urlsplit(link)
        return u.scheme == 'https' and bool(u.hostname) and u.username is None and u.password is None
    except ValueError:
        return False


def periods(rows):
    """Reject guessed days, repeated works and unsupported descriptions."""
    seen = set()
    for raw in rows:
        p = dict(raw)
        for field in ("title", "zhTitle", "authors", "journal", "date", "dateSource",
                      "abstract", "summary", "publicationType"):
            if not isinstance(p.get(field), str) or not p[field].strip():
                raise ValueError(f'年月档案缺少 {field}')
        for field in ("tags", "innovation", "sources"):
            if not isinstance(p.get(field), list) or not p[field] or not all(
                    isinstance(v, str) and v.strip() for v in p[field]):
                raise ValueError(f'年月档案缺少 {field}')
        if (p["publicationType"] not in KINDS or
                not re.fullmatch(r'[12]\d{3}(?:-(?:0[1-9]|1[0-2]))?', p["date"]) or
                any(p.get(k) for k in ["week", "sourceEvents", "publicationHistory"]) or
                ("conflict" in p and not isinstance(p["conflict"], str))):
            raise ValueError('年月归档类型或日期无效 '+p['title'])
        if not all(external(url) for url in [p.get("recordUrl"), *p["sources"]]):
            raise ValueError('请核实年月归档来源 '+p["title"])
        doi = cb.normalize_doi(p.get('doi'))
        if p.get('doi') and not re.fullmatch(r"10\.\d{4,9}/[^\s<>]+", doi):
            raise ValueError('无效的 DOI '+str(p.get('doi')))
        aid = cb.archive_id(p)
        keys = {('title', cb.normalized_title(p['title'])), ('source', p['recordUrl'])}
        if doi:
            keys.add(('doi', doi))
        if aid:
            keys.add(('arxiv', aid))
        if seen & keys:
            raise ValueError('重复的年月档案 '+p['title'])
        seen.update(keys)
        p.update(doi=doi, url=p['recordUrl'], links={'ads':cb.ads_search_link(doi=doi,title=p['title'])})
        p['datePrecision'] = 'month' if len(p['date']) == 7 else 'year'
        yield p


def archive_role(p):
    kind = p['publicationType']
    if kind.startswith("conference") or kind == 'proceedings-article':
        return 'conference'
    if kind == 'erratum':
        return 'correction'
    return 'formal' if kind in ('journal-article','review') else 'issue'


def keys(work):
    return {(key, value) for key, value in (
        ('title', cb.normalized_title(work.get('title',''))),
        ('arxiv', cb.archive_id(work)), ('doi', cb.normalize_doi(work.get('doi')))) if value}


def summary(reports, works, snapshot):
    """Aggregate weekly and annual figures with different, explicit denominators."""
    years = {}
    for r in reports:
        year = r['id'][:4]
        cell = years.setdefault(year, dict(weeks=0, cards=0, rechecked=0, empty=[], evidence={}))
        cell['weeks'] += 1
        cell['cards'] += len(r['articles'])
        cell['rechecked'] += int(bool(r.get('reverseRechecks')))
        if not r['articles']:
            cell['empty'].append(r['id'])
    known = set()
    for work in works:
        known.update(keys(work))
        known.update(('source',v) for v in work.get('period',{}).get('evidence',[]))
        for event in work.get("events",[]):
            known.update(keys(event))
    matched = Counter()
    for year, cell in years.items():
        cell['evidence'] = snapshot.get('years',{}).get(year,{})
        cell['leads'] = []
        for item in snapshot.get('leads',{}).get(year,[]):
            if item["type"]!='collision' and (keys(item) | {('source',item.get('url'))}) & known:
                matched[item["type"]] += 1
            else:
                cell['leads'].append(item)
    specialist=[row for row in snapshot.get('specialist',[]) if not (keys(row) & known)]
    identities={k:w['id'] for w in works if 'id' in w for k in [w['id'], *w.get('aliases',[])]}
    editions={stamp:sorted({identities[k] for k in ids if k in identities})
              for stamp,ids in snapshot.get('editions',{}).items()}
    return dict(years=years, asOf=snapshot.get('asOf',''), queueInfo=snapshot.get('queueInfo',{}),specialist=specialist,
                alreadyIndexed=dict(matched),editions=editions)
