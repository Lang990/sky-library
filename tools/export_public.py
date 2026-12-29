"""Export a read-only public snapshot from an editorial workspace.

The source is never executed. Input files and fields are allowlisted. Review
editorial notes and data rights before publishing any newly exported snapshot.
"""
from __future__ import annotations

import argparse
import json
import re
import tempfile
from pathlib import Path
from urllib.parse import parse_qsl, quote, unquote, urlencode, urlsplit, urlunsplit

FILES = ('reports', 'lunar', 'theses', 'periods')
BASE = 'title zhTitle authors journal doi arxivId publicationType date datePrecision'
WEEK = ('category categoryLabel source arxivBaseId submittedDate updatedDate '
        'eventType publicationSubtype bibcode relatedDoi formalPublicationDate '
        'correctionDoi correctionDate originalLanguageDoi withdrawn')
MOON = ('category categoryLabel lunarStatus language dataDoi dataKind preprintDoi '
        'relatedDoi lastRevision sharedRecord withdrawn')
THESIS = ('degree institution dateSource language languageInferred topic reportWeek '
          'arxivDate metadataOnly registryTitle distinctFromDoi')
ROLES = ('doi ads arxiv record original related pdf correction source data publisher '
         'discussion preprint conference program bookChapter dateSource response').split()
META = ('published-online accepted published-print published issued publisher-first-online '
        'publisher-pdf-published').split()
# Some registries require a publication identifier in the query string.
PUBLIC_ARGS = set(('article_seq type session_no sequence isAllowed locale urn dbCode sysId '
                   'group link semid agnumber pid JGLOBAL_ID no script tlng read ISBN').split())
PRIVATE = re.compile(
    r'(?i)(?:/Users/|/home/|/private/|/tmp/|\b[A-Z]:[\\/]|file://|localhost|127\.0\.0\.1|'
    r'\b(?:ADS_API_TOKEN|OPENAI_API_KEY|Bearer\s+\S+|gh[pousr]_\w{15,}|sk-[\w-]{18,})|'
    r'\b(?:password|secret|token|api[_-]?key)\s*[=:]|[\w.+-]+@[\w.-]+\.[a-z]{2,}|'
    r'</?script\b|javascript:)')
ZH = re.compile('[一-鿿]')


def pick(row, fields):
    """Only select scalar values. Do not trust arbitrary nested dictionaries."""
    result = {}
    for key in fields.split():
        if key in row and row[key] is not None:
            value = row[key]
            if not isinstance(value, (str, bool, int)):
                raise ValueError(f'Expected scalar field {key}')
            result[key] = value
    return result


def public_url(link):
    if not isinstance(link, str) or not link:
        return ''
    if re.search(r'[\s<>"\\]', link):
        return ''
    parts = urlsplit(link)
    host = parts.hostname or ''
    if (parts.scheme not in ('http', 'https') or not host or parts.username is not None
            or not re.fullmatch(r'[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}', host)
            or parts.netloc.lower() != host):
        return ''
    if host in ('ui.adsabs.harvard.edu', 'scixplorer.org', 'arxiv.org') and parts.path.startswith('/search'):
        return ''
    if PRIVATE.search(unquote(parts.path)):
        return ''
    args = parse_qsl(parts.query, keep_blank_values=True)
    # This registrar uses an exact work identifier inside a search form.
    if host == 'ndltd.ncl.edu.tw' and re.fullmatch(r'id="[a-zA-Z0-9._-]+"\.', dict(args).get('s', '')):
        args = [('o', 'dnclcdr'), ('s', dict(args)['s']), ('searchmode', 'basic')]
    else:
        args = [(k, v) for k, v in args if k in PUBLIC_ARGS and not PRIVATE.search(v)]
    query = parts.query if args == parse_qsl(parts.query, keep_blank_values=True) else urlencode(args)
    fragment = parts.fragment if re.fullmatch(r'page=\d+', parts.fragment) else ''
    return urlunsplit(('https', host, parts.path, query, fragment))


def texts(items):
    if not isinstance(items, list) or not all(isinstance(x, str) for x in items):
        raise ValueError('Expected a list of text fields')
    return list(items)


def editorial(row):
    """Keep short Chinese editorial notes, never the upstream abstract."""
    source = re.sub(r'\s+', '', row.get('sourceAbstract') or '').casefold()

    def safe(value):
        if not isinstance(value, str) or not ZH.search(value) or len(value) > 320:
            return False
        if PRIVATE.search(value) or '://' in value or re.search(r'[A-Za-z][A-Za-z ,.-]{86,}', value):
            return False
        text = re.sub(r'\s+', '', value).casefold()
        if source and (text in source or source in text):
            return False
        if source and any(text[i:i+26] in source for i in range(len(text)-25)):
            return False
        return True

    # Where the original work itself is in Chinese, omit the abstract field's
    # contents as a precaution against reproducing source prose.
    intro = row.get('abstract', '')
    if ZH.search(row['title']) or not safe(intro):
        intro = '本条提供题录及来源链接，摘要请查阅原始文献。'
    summary = row.get('summary', '')
    if not safe(summary):
        summary = '请通过来源链接核对研究内容和版本。'
    points = [item for item in row.get('innovation', []) if safe(item)]
    return dict(abstract=intro, summary=summary, innovation=points or ['请以原文为准。'])


def work(row, section):
    result = pick(row, BASE)
    result.update(editorial(row))
    result['tags'] = texts(row['tags'])
    if section == 'reports':
        result.update(pick(row, WEEK))
        result['sources'] = [public_url(s) if '://' in s else s for s in texts(row['sources'])]
        links = {k: public_url(row.get('links', {}).get(k)) for k in ROLES}
        links = {k: v for k, v in links.items() if v}
        doi, title = result.get('doi'), result['title']
        if doi:
            links['doi'] = 'https://doi.org/' + quote(doi, safe='/():;+-._')
        query = f'doi:"{doi}"' if doi else f'title:"{title}"'
        links.setdefault('ads', 'https://ui.adsabs.harvard.edu/search/q=' +
                         quote(query, safe='') + '&sort=date%20desc')
        aid = result.get('arxivBaseId') or result.get('arxivId')
        links.setdefault('arxiv', ('https://arxiv.org/abs/' + aid if aid else
                                   'https://arxiv.org/search/?' + urlencode(dict(query=title, searchtype='title'))))
        result['links'] = links
        for key in ('sourceEvents', 'publicationHistory'):
            if row.get(key):
                result[key] = [pick(e, 'kind type date doi arxivId precision bibcode') for e in row[key]]
        pub = row.get('currentPublicationMetadata') or row.get('doiMetadata') or {}
        if pub:
            result['currentPublicationMetadata'] = {
                k: pick(pub[k], 'date precision') for k in META if k in pub}
        for key in ('recordUrl', 'sourceUrl'):
            if public_url(row.get(key)):
                result[key] = public_url(row[key])
    elif section == 'lunar':
        result.update(pick(row, MOON))
        result['events'] = [pick(e, 'kind date source') for e in row['events']]
        if row.get('simulation'):
            result['simulation'] = texts(row['simulation'])
        for key in ('recordUrl', 'pdf', 'supplementUrl', 'projectUrl'):
            if public_url(row.get(key)):
                result[key] = public_url(row[key])
    elif section in ('periods', 'theses'):
        key = 'recordUrl' if section == 'periods' else 'url'
        result.update(pick(row, THESIS if section == 'theses' else 'dateSource conflict'))
        result[key] = public_url(row[key])
        if not result[key]:
            raise ValueError(f'Invalid public {key}')
        if row.get('additionalLanguages'):
            result['additionalLanguages'] = texts(row['additionalLanguages'])
        result['sources'] = list(dict.fromkeys([result[key], *(
            url for url in map(public_url, texts(row['sources'])) if url)]))
    else:
        raise ValueError('Unknown collection')
    return result


def prepare(section, data):
    if section == 'reports':
        result = []
        for week in data:
            record = pick(week, 'id label dateRange partialWeek')
            if not all(isinstance(pair, list) and len(pair)==2 and
                       all(isinstance(x, (str,int)) for x in pair) for pair in week['stats']):
                raise ValueError('Invalid statistics')
            record.update(stats=week['stats'], subtitle='按周归档 · 公开题录与中文导读',
                          sourceNote='同一研究可能跨周记录不同版本。检索范围有限，空周表示当周暂无收录。',
                          articles=[work(p, section) for p in week['articles']])
            result.append(record)
        return result
    result = dict(works=[work(p, section) for p in data['works']])
    if section == 'lunar':
        result.update(pick(data, 'through partialThrough'))
        result.update(categories=texts(data['categories']),
                      checkedWeekEnds=texts(data.get('checkedWeekEnds', [])),
                      coverage='仅有年份或月份的文献保留在总览。模拟研究按物理建模、实验和观测仿真分类。')
    if section == 'theses':
        result.update(pick(data, 'asOf'))
    return result


def coverage(data):
    result = dict(editions={})
    if re.fullmatch(r'\d{4}-\d\d-\d\d', data.get('asOf', '')):
        result['asOf'] = data['asOf']
    for key, ids in data.get('editions', {}).items():
        if re.fullmatch(r'\d{8}(?:[a-z]|w\d\d)?', key) and isinstance(ids, list):
            result['editions'][key] = [k for k in ids if isinstance(k, str) and re.fullmatch('w[0-9a-f]{32}', k)]
    return result


def export(source, output):
    src = (source / 'data').resolve(strict=True)
    dest = output.resolve()
    if src == dest or src in dest.parents:
        raise ValueError('Choose a destination outside the source data directory')
    dest.mkdir(parents=True, exist_ok=True)
    if any(dest.iterdir()):
        raise ValueError('Choose an empty output directory')
    with tempfile.TemporaryDirectory(dir=dest) as folder:
        for name in (*FILES, 'coverage-evidence'):
            path = src / (name + '.json')
            if path.is_symlink():
                raise ValueError('Symlinked input refused')
            if name == 'coverage-evidence' and not path.exists():
                continue
            raw = json.loads(path.read_text(encoding='utf-8'))
            result = coverage(raw) if name == 'coverage-evidence' else prepare(name, raw)
            body = json.dumps(result, ensure_ascii=False, indent=1) + '\n'
            if PRIVATE.search(body):
                raise ValueError(f'Check possible private content in {name} before sharing')
            (Path(folder)/path.name).write_bytes(body.encode())
        for item in list(Path(folder).iterdir()):
            item.replace(dest / item.name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, required=True, help='Editorial project root, read only')
    parser.add_argument('--output', type=Path, required=True, help='Empty public data directory')
    args = parser.parse_args()
    export(args.source, args.output)
