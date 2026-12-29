"""Offline cross-catalogue index. All writes are derived from validated JSON.

The project's weekly events are kept verbatim in the original files. This
database is disposable. Never store user notes or reading state in it.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from contextlib import closing
from dataclasses import dataclass
from datetime import date
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sqlite3
import shutil
import tempfile
import unicodedata
from urllib.parse import urlsplit

import cometbot as cb
import lunar
import theses
import library_topics as facets
import library_coverage as coverage

ROOT = Path(__file__).resolve().parent
SOURCES = ['reports', 'lunar', 'theses']
CATEGORY = {
    'journal-article':'期刊论文', 'dissertation':'学位论文', 'preprint':'预印本', 'erratum':'勘误',
    'proceedings-article':'会议论文集', 'conference-paper':'会议论文', 'conference-report':'会议报道',
    'conference-abstract':'会议摘要', 'book-chapter':'图书章节', 'book':'图书', 'chapter':'图书章节',
    'edited-book':'编著', 'research-note':'研究简报', 'telegram':'天文电报', 'circular':'天文通报',
    'bulletin':'简报', 'report':'研究报告', 'review':'综述', 'technical-note':'技术简报',
    'white-paper':'白皮书', 'accepted-manuscript':'已接收稿', 'posted-content':'平台预印本',
    'reference-entry':'参考条目', 'dataset':'数据集', 'software':'科研软件', 'popular-article':'科普评论',
}
EVENT = {
    'arxiv':'arXiv 首发', 'formal':'正式发表', 'preprint':'预印本', 'issue':'卷期出版',
    'year':'出版年份', 'meeting':'会议', 'thesis':'学位论文', 'edition':'版本',
    'report':'报告', 'conference':'会议论文', 'dataset':'数据集', 'unknown':'原库记录',
    'correction':'勘误', 'telegram':'天文电报', 'circular':'天文通报', 'accepted':'接收稿',
    'software':'软件版本发布',
}
PREPRINT = re.compile(r'^10\.(?:21203/rs\.|20944/preprints|48550/arxiv\.|1101/|31223/|5194/egusphere-)')
CORRECTION = re.compile(r'^(?:(?:author|publisher)\s+)?(?:corrigendum|errat(?:um|a)|correction(?:\s+to|:)|勘误|更正)', re.I)


def ordered(items):
    return list(dict.fromkeys(x for x in items if x))


def author_names(authors):
    """Normalize common 'Surname, Given, Surname, Given' lists conservatively.

    These are display names, not disambiguated people. Keep the original line
    available, especially for collaborations and abbreviated catalog records.
    """
    authors = re.sub(r'^([\u3040-\u9fff 々]+)（[^）]+）$',r'\1',authors.strip())
    authors = re.sub(r'\bet\s+al\.?$|等(?:人)?$', '', authors.strip(), flags=re.I)
    if re.search(r'[;；、]|\s+and\s+|\s+&\s+', authors):
        return ordered(name for part in re.split(r'[;；、]|\s+and\s+|\s+&\s+', authors)
                       for name in author_names(part))
    parts = [s.strip() for s in re.split(r'[,，]', authors) if s.strip()]
    if not parts:
        return []
    # Most of the archive uses ADS's alternating family-name/given-name convention.
    def family(s):
        return not re.search(r'[.。]|[\u3000-\u9fff]', s) and (
            len(s.split()) == 1 or s[0].islower() or s.lower().startswith(('van ', 'de ', 'el ')))
    if len(parts) % 2 == 0 and family(parts[0]) and sum(map(family, parts[::2])) * 2 >= len(parts) * .70:
        parts = [given+' '+last for last, given in zip(parts[::2], parts[1::2])]
    names = []
    for s in parts:
        if re.search(r'未标|未列|待核|未知|佚名|\bet al\b|unknown|\d+人|\.\.\.|…|[()（）]', s, re.I):
            continue
        s = re.sub(r'\s+', ' ', s).strip()
        if re.search(r'[\u3040-\u9fff]', s) or (' ' in s and re.search(r'[^\W\d_]{2}', s)):
            names.append(s)
    return ordered(names)


@dataclass
class Record:
    source: str
    p: dict
    week: str
    index: int
    events: list

    def __post_init__(self):
        self.doi = cb.normalize_doi(self.p.get('doi'))
        self.arxiv = cb.archive_id(self.p)
        self.names = author_names(self.p['authors'])
        self.title = cb.normalized_title(self.p['title'])
        self.correction = self.p.get('publicationType') == 'erratum' or bool(CORRECTION.match(self.p['title']))
        self.family = 'correction' if self.correction else 'work'
        self.strong = [(key,val) for key,val in [('arxiv', self.arxiv), ('doi',self.doi),
                        ('bibcode',self.p.get('bibcode',''))] if val]
        first = self.names[0] if self.names else self.p['authors']
        self.byline = ''.join(c for c in unicodedata.normalize('NFKD', first.casefold()) if c.isalnum())
        self.weak = ('title', self.title+'|'+self.byline)
        # A verified same-author, same-title dissertation must not claim a
        # previously published article's title-only bookmark or annotation.
        distinct = self.source=='theses' and self.p.get('distinctFromDoi')
        if distinct and (not cb.normalize_doi(distinct).startswith('10.') or cb.normalize_doi(distinct)==self.doi):
            raise ValueError('同题学位论文的期刊标识有误 '+self.p['title'])
        self.keys = self.strong + ([] if distinct else [self.weak])
        # English/Chinese bilingual author lists sometimes repeat each name
        # in Han script. Require the same long title AND two ordered names
        # before accepting the more permissive first-initial convention.
        if not distinct and len(self.title)>=35 and len(self.names)>=2:
            words=[re.findall(r'[a-z]+',unicodedata.normalize('NFKD',s.lower())) for s in self.names[:2]]
            if all(len(w)>1 and len(w[-1])>=2 for w in words):
                signature='|'.join(w[0][0]+'.'+w[-1] for w in words)
                self.keys.append(('byline',self.title+'|'+signature))
        # Distinct publications can have the same title and byline. Keep this
        # fallback if a shared key is discarded as ambiguous.
        self.keys.append(('entry', '|'.join([self.source,self.weak[1],self.p['date'],
                           self.p.get('journal',''),self.p.get('url',''),self.p.get('recordUrl','')])))


def group_records(records):
    """Resolve strong IDs first. A missing ID never bridges two conflicting IDs."""
    parent = list(range(len(records)))
    ids = []
    for r in records:
        ids.append({k:v for k,v in r.strong if k=='arxiv' or (k=='doi' and not PREPRINT.match(v))})

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for attr in ['arxiv','doi','bibcode','title','byline']:
        groups = defaultdict(list)
        for i, r in enumerate(records):
            if attr == 'title' and (len(r.title)<16 or not r.names):
                continue
            for k,v in r.keys:
                if k==attr:
                    groups[r.family,v].append(i)
        for matches in groups.values():
            if len(matches)<2:
                continue
            roots = list(dict.fromkeys(find(i) for i in matches))
            if len(roots)<2:
                continue
            # Do not let a normalized title or reused bibcode join different
            # formal DOIs, or one DOI associated with multiple arXiv papers.
            if any(len({ids[i][k] for i in roots if k in ids[i]})>1 for k in ('arxiv','doi')):
                continue
            if attr in ('title','byline'):
                # Circulars may report different observations by the same
                # author under an identical one-line object designation.
                if any(records[i].p.get('publicationType') in ('circular','telegram','conference-abstract','dissertation') for i in matches):
                    continue
                kinds={records[i].p.get('publicationType') for i in matches}
                kinds -= {None,'','preprint','posted-content','accepted-manuscript'}
                if len(kinds)>1:
                    continue
            for i in roots[1:]:
                ids[roots[0]].update(ids[i])
                parent[i]=roots[0]
    final = defaultdict(list)
    for i,r in enumerate(records):
        final[find(i)].append(r)
    frequency=Counter()
    for members in final.values():
        frequency.update({(r.family,k,v) for r in members for k,v in r.keys})
    for members in final.values():
        keys = ordered((r.family,k,v) for r in members for k,v in r.keys)
        keys = [key for key in keys if frequency[key]==1]
        priority = {'arxiv':0,'doi':1,'bibcode':2,'title':3,'byline':4,'entry':5}
        keys.sort(key=lambda key:(priority[key[1]], bool(PREPRINT.match(key[2])), key))
        if not keys:
            raise ValueError('文献身份冲突，需人工复核 '+members[0].p['title'])
        labels=['w'+sha256('|'.join(key).encode()).hexdigest()[:32] for key in keys]
        yield labels,members


def event(stamp, role, source, p, week='', index=-1, kind='', doi='', aid=''):
    if not re.fullmatch(r'\d{4}(-\d{2}){0,2}', stamp):
        raise ValueError('无效的事件日期 '+stamp)
    date.fromisoformat(stamp+'-01'*(2-stamp.count('-')))
    doi=cb.normalize_doi(doi or p.get('doi'))
    if role=='formal' and PREPRINT.match(doi):
        role,kind='preprint','平台预印本'
    if role=='arxiv' and ('修订' in kind or '更新' in kind):
        role='revision'
    return dict(date=stamp, role=role, kind=kind or EVENT.get(role,'原库记录'), source=source,
                week=week,index=index,doi=doi,arxivId=cb.base_arxiv_id(aid) or cb.archive_id(p))


def weekly_events(p,week,index):
    extra=p.get('sourceEvents',[])+p.get('publicationHistory',[])
    stamp=p['date']
    same=next((e for e in extra if e['date']==stamp),{})
    kind=p.get('eventType') or same.get('type','')
    role=same.get('kind','unknown')
    if role=='unknown':
        if re.search('修订|更新',kind): role='revision'
        elif re.search('arXiv',kind,re.I): role='arxiv'
        elif re.search('已接收稿|已接受稿',kind): role='accepted'
        elif re.search('预印本',kind) or PREPRINT.match(p.get('doi','')): role='preprint'
        elif re.search('正式|期刊官网公开',kind): role='formal'
        elif cb.archive_id(p) and (p['journal'].lower().startswith('arxiv') or 'arXiv首发' in p['tags']): role='arxiv'
        elif p.get('doi') and 'DOI' in p.get('sources',[]) and 'arXiv' not in p.get('sources',[]) and p.get('publicationType') not in ['accepted-manuscript','preprint','posted-content']: role='formal'
    primary=event(stamp,role,'comet',p,week,index,kind)
    yield primary
    for e in extra:
        yield event(e['date'],e['kind'],'comet',p,kind=e.get('type',''),doi=e.get('doi'),aid=e.get('arxivId'))
    if p.get('submittedDate') and cb.archive_id(p):
        yield event(p['submittedDate'],'arxiv','comet',p)
    if p.get('formalPublicationDate'):
        yield event(p['formalPublicationDate'],'formal','comet',p)


def records_for(reports,lunar_weeks,theses_rows,periods=()):
    for w in reports:
        for i,p in enumerate(w['articles']):
            yield Record('comet',p,w['id'],i,list(weekly_events(p,w['id'],i)))
    by_week = {(week['id'],p['title']):i for week in lunar_weeks[1:] for i,p in enumerate(week['articles'])}
    for i,p in enumerate(lunar_weeks[0]['articles']):
        dates=[]
        for e in p['sourceEvents']:
            week = lunar.week(date.fromisoformat(e['date']))['id'] if len(e['date'])==10 else ''
            idx = by_week[(week,p['title'])] if week else i
            dates.append(event(e['date'],e['kind'],'lunar',p,week,idx))
        yield Record('lunar',p,'',i,dates)
    for i,p in enumerate(theses_rows):
        dates=[event(p['date'],'thesis','theses',p,index=i,kind='博士论文' if p['degree']=='doctor' else '硕士论文')]
        if p.get('arxivDate'):
            dates.append(event(p['arxivDate'],'arxiv','theses',p,index=i))
        yield Record('theses',p,'',i,dates)


    for p in coverage.periods(periods):
        precision = '月' if p['datePrecision']=='month' else '年'
        label = '按'+precision+'归档' + (' · 日期待核' if p.get('conflict') else '')
        yield Record('archive',p,'',-1,[event(p['date'],coverage.archive_role(p),'archive',p,kind=label)])


def all_events(group):
    primary = [e for r in group for e in r.events if e['index']>=0]
    known = {(e['source'],e['date'],e['role']) for e in primary}
    for r in group:
        for e in r.events:
            key = (e['source'],e['date'],e['role'])
            if key not in known:
                primary.append(e)
                known.add(key)
    return sorted(primary,key=lambda e:e['date'])


def publication_type(r):
    p=r.p
    if r.correction: return 'erratum'
    if PREPRINT.match(r.doi):return 'preprint'
    if p.get('publicationType'): return p['publicationType']
    journal=p.get('journal','')
    for regex,label in [(r'研究简报|Research Notes of the AAS','research-note'),
                        (r'会议摘要|EPSC Abstracts|EGU General Assembly','conference-abstract'),
                        (r'proceedings|会议论文集','proceedings-article'), (r'预印本|Research Square|ESSOAr','preprint'),
                        (r'接受稿|已接收|accepted','accepted-manuscript')]:
        if re.search(regex,journal,re.I): return label
    if any(e['role']=='formal' for e in r.events):return 'journal-article'
    if r.arxiv and not r.doi:return 'preprint'
    return 'unknown'


def links_for(group,doi,aid):
    links={}
    for r in group:
        p=r.p
        for key,url in {**p.get('links',{}),'source':p.get('url') or p.get('sourceUrl') or p.get('links',{}).get('source')}.items():
            if not isinstance(url,str) or not url.startswith(('https://','http://')) or not urlsplit(url).netloc:
                continue
            links.setdefault(key,url)
        if PREPRINT.match(r.doi) and r.doi!=doi:
            links.setdefault('preprint',cb.doi_link(r.doi))
    if doi:
        links['doi']=cb.doi_link(doi)
    if aid:
        links['arxiv']='https://arxiv.org/abs/'+aid
        links.setdefault('pdf','https://arxiv.org/pdf/'+aid)
    links.setdefault('ads',cb.ads_search_link(doi,group[0].p['title']))
    return links


def publication_from_metadata(group):
    """Keep the precision of journal metadata. Never create a weekly card here."""
    for field,label in [('published-online','期刊在线发表'),('published','期刊出版'),('published-print','印刷出版')]:
        options=[]
        for record in group:
            if record.source!='comet' or publication_type(record)!='journal-article':
                continue
            p=record.p
            meta=p.get('currentPublicationMetadata') or p.get('doiMetadata') or {}
            info=meta.get(field) or {}
            if not info.get('date'):
                continue
            length={'year':4,'month':7,'day':10}.get(info.get('precision'))
            if length:
                options.append((info['date'][:length],p))
        if options:
            # Different versions sometimes report the same date at different precisions.
            stamp,p=max(options,key=lambda pair:len(pair[0]))
            if not all(stamp.startswith(s) for s,_ in options):
                return None
            precision={4:'（精确到年）',7:'（精确到月）',10:''}[len(stamp)]
            return event(stamp,'formal','comet',p,kind=label+precision)
    return None


def combine(labels,group):
    def rank(r):
        return (r.source!='archive',r.source=='theses',r.source=='lunar',publication_type(r) not in ['unknown','preprint'],
                not PREPRINT.match(r.doi),r.events[0]['role']=='formal',r.p['date'])
    group=sorted(group,key=rank,reverse=True)
    r=group[0]
    p=r.p
    lunar_p=next((w.p for w in group if w.source=='lunar'),{})
    events=all_events(group)
    objects,topics=zip(*(facets.classify(x.p,x.source) for x in group))
    doi=next((x.doi for x in group if x.doi and not PREPRINT.match(x.doi)),r.doi)
    aid=next((x.arxiv for x in group if x.arxiv),'')
    kind=publication_type(r)
    if kind=='journal-article' and not any(e['role']=='formal' for e in events):
        publication=publication_from_metadata(group)
        if publication:
            events.append(publication)
            events.sort(key=lambda e:e['date'])
    status=p.get('lunarStatus') or CATEGORY.get(kind,'发表状态待核')
    if p.get('degree'):status='博士论文' if p['degree']=='doctor' else '硕士论文'
    if kind in ['journal-article','proceedings-article'] and any(e['role']=='formal' for e in events):
        status=CATEGORY[kind]+' · 已发表'
    stamp=events[0]['date']
    result=dict(id=labels[0],aliases=labels[1:],title=p['title'],zhTitle=p['zhTitle'],authors=p['authors'],
        authorNames=max((x.names for x in group),key=len),journal=p.get('journal',p.get('institution','')),
        doi=doi,arxivId=aid,abstract=p['abstract'],summary=p['summary'],innovation=p['innovation'],
        tags=ordered(v for x in group for v in x.p['tags']),
        objects=sorted(set().union(*objects)),topics=sorted(set().union(*topics)),
        sources=sorted({x.source for x in group}),simulation=lunar_p.get('simulation',[]),lunarCategory=lunar_p.get('category',''),
        year=int(stamp[:4]),date=stamp,publicationType=kind,status=status,degree=p.get('degree',''),
        degreeYear=int(p['date'][:4]) if p.get('degree') else None,institution=p.get('institution',''),
        language=p.get('language',''),links=links_for(group,doi,aid),events=events)
    for key in ('metadataOnly','dateSource','withdrawn','languageInferred','additionalLanguages','registryTitle'):
        if p.get(key):result[key]=p[key]
    archived = next((x.p for x in group if x.source=='archive'),None)
    if archived:
        result['period'] = dict(date=archived['date'], evidence=archived['sources'],
                                dateSource=archived['dateSource'], conflict=archived.get('conflict',''))
    return result

SCHEMA = """
PRAGMA foreign_keys = ON;
CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE works(
  id TEXT PRIMARY KEY, title TEXT NOT NULL, zhTitle TEXT NOT NULL, authors TEXT NOT NULL,
  journal TEXT NOT NULL, doi TEXT NOT NULL, arxivId TEXT NOT NULL, year INTEGER NOT NULL,
  date TEXT NOT NULL, publicationType TEXT NOT NULL, status TEXT NOT NULL,
  degree TEXT NOT NULL, degreeYear INTEGER, institution TEXT NOT NULL, language TEXT NOT NULL,
  abstract TEXT NOT NULL, summary TEXT NOT NULL, extra TEXT NOT NULL);
CREATE INDEX by_doi ON works(doi);
CREATE INDEX by_arxiv ON works(arxivId);
CREATE INDEX by_year ON works(year);
CREATE TABLE aliases(alias TEXT PRIMARY KEY, work_id TEXT NOT NULL REFERENCES works);
CREATE TABLE objects(name TEXT PRIMARY KEY, aliases TEXT NOT NULL);
CREATE TABLE work_objects(work_id TEXT REFERENCES works, object_name TEXT REFERENCES objects,
                          PRIMARY KEY(work_id, object_name));
CREATE INDEX object_works ON work_objects(object_name);
CREATE TABLE topics(name TEXT PRIMARY KEY);
CREATE TABLE work_topics(work_id TEXT REFERENCES works, topic TEXT REFERENCES topics,
                         PRIMARY KEY(work_id,topic));
CREATE INDEX topic_works ON work_topics(topic);
CREATE TABLE work_authors(work_id TEXT REFERENCES works, name TEXT NOT NULL,
                          PRIMARY KEY(work_id,name));
CREATE INDEX author_works ON work_authors(name);
CREATE TABLE events(work_id TEXT NOT NULL REFERENCES works,date TEXT NOT NULL,
                    role TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL
                    CHECK(source IN ('comet','lunar','theses','archive')), week TEXT NOT NULL,
                    card_index INTEGER NOT NULL, doi TEXT NOT NULL, arxivId TEXT NOT NULL);
CREATE INDEX by_work ON events(work_id);
CREATE INDEX by_week ON events(source,week,card_index);
CREATE VIRTUAL TABLE works_fts USING fts5(work_id UNINDEXED, title, body, tokenize='unicode61');
"""


def compact(value):
    return json.dumps(value,ensure_ascii=False,separators=(',',':'))


def search_text(parts):
    # Keep rich original text in works. Add CJK bigrams to the FTS index so
    # common two-character terms such as 彗星 match inside longer sentences.
    text=' '.join(parts)
    pairs = {s[i:i+2] for s in re.findall(r'[\u3040-\u30ff\u3400-\u9fff]{2,}',text) for i in range(len(s)-1)}
    return text+' '+' '.join(sorted(pairs))


def populate(db,works,meta):
    db.executescript(SCHEMA)
    db.executemany('INSERT INTO metadata VALUES (?,?)',[(k,compact(v)) for k,v in meta.items()])
    objects={n:facets.aliases_for(n) for n in sorted({n for w in works for n in w['objects']})}
    db.executemany('INSERT INTO objects VALUES (?,?)',[(k,compact(v))for k,v in objects.items()])
    db.executemany('INSERT INTO topics VALUES (?)',[(n,)for n in sorted({t for w in works for t in w['topics']})])
    columns=[r[1] for r in db.execute('PRAGMA table_info(works)') if r[1]!='extra']
    stmt='INSERT INTO works VALUES ('+','.join('?' for _ in range(len(columns)+1))+')'
    keys=set(columns)|{'objects','topics','events','authorNames','aliases'}
    for w in works:
        key=w['id']
        rest={k:v for k,v in w.items() if k not in keys}
        db.execute(stmt,[w[k] for k in columns]+[compact(rest)])
        db.executemany('INSERT INTO aliases VALUES (?,?)',[(a,key)for a in w['aliases']])
        for table,field in [('work_objects','objects'),('work_topics','topics'),('work_authors','authorNames')]:
            db.executemany(f'INSERT INTO {table} VALUES (?,?)',[(key,name)for name in w[field]])
        db.executemany('INSERT INTO events VALUES (:key,:date,:role,:kind,:source,:week,:index,:doi,:arxivId)',
                       [dict(e,key=key) for e in w['events']])
        header=search_text([w['title'],w['zhTitle'],w.get('registryTitle','')])
        body=search_text([w['authors'],w['doi'],w['arxivId'],w['abstract'],w['summary'],w['journal'],
                          *w['innovation'],*w['tags'],*w['topics'],*w['objects'],
                          *(a for ob in w['objects'] for a in objects[ob])])
        db.execute('INSERT INTO works_fts VALUES (?,?,?)',(key,header,body))
    db.execute("INSERT INTO works_fts(works_fts) VALUES('integrity-check')")


def export(db):
    """The web file is always an export of the persisted relational index."""
    db.row_factory=sqlite3.Row
    if db.execute('PRAGMA quick_check').fetchone()[0]!='ok' or db.execute('PRAGMA foreign_key_check').fetchone():
        raise ValueError('SQLite 文献库完整性校验失败')
    result={k:json.loads(v)for k,v in db.execute('SELECT * FROM metadata ORDER BY key')}
    result['objectAliases']={k:json.loads(v)for k,v in db.execute('SELECT * FROM objects ORDER BY name')}
    rows={}
    for row in db.execute('SELECT * FROM works ORDER BY date DESC,id'):
        w=dict(row)
        w.update(json.loads(w.pop('extra')))
        w.update(events=[],aliases=[],objects=[],topics=[],authorNames=[])
        rows[w['id']]=w
    if not rows or db.execute('SELECT count(*) FROM works_fts').fetchone()[0]!=len(rows):
        raise ValueError('全文索引缺失或与文献数量不一致')
    for field,table in [('objects','work_objects'),('topics','work_topics'),('authorNames','work_authors')]:
        for key,value in db.execute(f'SELECT * FROM {table} ORDER BY rowid'):
            rows[key][field].append(value)
    for value,key in db.execute('SELECT * FROM aliases ORDER BY rowid'):
        rows[key]['aliases'].append(value)
    for row in db.execute('SELECT * FROM events ORDER BY rowid'):
        e=dict(row)
        e['index']=e.pop('card_index')
        rows[e.pop('work_id')]['events'].append(e)
    result['works']=list(rows.values())
    if sum(len(w['events'])for w in rows.values())!=result['eventCount']:
        raise ValueError('文献事件计数不一致')
    return result


def js_bytes(obj):
    return ('window.SKY_CATALOG = '+compact(obj)+';\n').encode('utf-8')


def input_hash(root):
    h=sha256()
    inputs=[root/'data'/(s+'.json') for s in SOURCES]
    inputs.extend(root/'data'/name for name in coverage.FILES if (root/'data'/name).is_file())
    for path in inputs+[Path(__file__),Path(facets.__file__),Path(coverage.__file__)]:
        h.update(sha256(path.read_bytes()).digest())
    return h.hexdigest()


def targets(root):
    return root/'data/catalog.sqlite3',root/'catalog-data.js'


def install(pairs,td):
    # Stage on the same volume, replace atomically and restore on a failed
    # second rename. Read-only SQLite consumers can keep the previous inode.
    backups=[]
    try:
        for src,dst in pairs:
            backup=td/(dst.name+'.rollback') if dst.exists() else None
            if backup:shutil.copy2(dst,backup)
            os.replace(src,dst)
            backups.append((backup,dst))
    except BaseException:
        for backup,dst in reversed(backups):
            if backup:os.replace(backup,dst)
            else:dst.unlink(missing_ok=True)
        raise


def build(check=False,root=ROOT):
    root=Path(root).resolve()
    database,output=targets(root)
    fingerprint=input_hash(root)
    if check:
        if not database.is_file() or not output.is_file():
            raise ValueError('缺少 SQLite 文献目录或前端导出文件，请运行 build')
        with closing(sqlite3.connect(database.as_uri()+'?mode=ro',uri=True)) as db:
            obj=export(db)
        if fingerprint!=obj['inputHash'] or js_bytes(obj)!=output.read_bytes():
            raise ValueError('SQLite 文献库、原始数据与前端目录不同步，请运行 build')
    else:
        reports,moon,degrees=[json.loads((root/'data'/(name+'.json')).read_bytes()) for name in SOURCES]
        weeks=sorted(w['id'] for w in reports)
        archive=coverage.read(root,'periods.json')
        records=list(records_for(reports,lunar.compile_catalog(moon),theses.compile_catalog(degrees),
                                 archive['works'] if archive else []))
        works=[combine(labels,members) for labels,members in group_records(records)]
        meta=dict(inputHash=fingerprint,coverage=coverage.summary(reports,works,coverage.read(root,'coverage-evidence.json')),
                  weekCount=len(weeks),oldestWeek=weeks[0] if weeks else '',
                  newestWeek=weeks[-1] if weeks else '',eventCount=sum(len(w['events'])for w in works))
        with tempfile.TemporaryDirectory(prefix='.catalog-',dir=root) as name:
            td=Path(name)
            newdb,newjs=td/database.name,td/output.name
            with closing(sqlite3.connect(newdb)) as db:
                with db:
                    populate(db,works,meta)
                obj=export(db)
            newjs.write_bytes(js_bytes(obj))
            if fingerprint!=input_hash(root):
                raise ValueError('构建时输入数据发生变化，未替换旧版目录，请重试')
            install([(newdb,database),(newjs,output)],td)
    print(f"SQLite 目录 {len(obj['works'])} 项研究与资料，{obj['eventCount']} 条事件，{len(obj['objectAliases'])} 个天体")
    return obj


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check',action='store_true')
    build(check=parser.parse_args().check)
