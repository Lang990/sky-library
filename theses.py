"""Compile the independent small-body degree bibliography from verified records."""
from datetime import date
from pathlib import Path
import json, os, re, unicodedata
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / 'data/theses.json'
OUTPUT = ROOT / 'theses-data.js'
TOPICS = ('彗星','小行星','外太阳系','星际天体','流星体','观测与任务')

def key(text):
    return ''.join(i for i in unicodedata.normalize("NFKC",text).casefold() if i.isalnum())

def compile_catalog(catalog):
    limit = date.fromisoformat(catalog['asOf'])
    seen = set()
    result = []
    for item in catalog['works']:
        p = dict(item)
        for field in ('title','zhTitle','authors','institution','degree','date','dateSource','language','topic',
                      'abstract','summary','url'):
            if not isinstance(p.get(field),str) or not p[field].strip():
                raise ValueError(f"学位论文缺少 {field}")
        for field in ('tags','innovation','sources'):
            if not isinstance(p.get(field),list) or not p[field] or not all(isinstance(v,str) and v.strip() for v in p[field]):
                raise ValueError(f"学位论文缺少 {field}")
        if p['topic'] not in TOPICS or p['language'] not in ('zh','en','ja','fr') or p['degree'] not in ('doctor','master'):
            raise ValueError(f"待确认的学位、语种或主题 {p['title']}")
        extra=p.get('additionalLanguages',[])
        if (not isinstance(extra,list) or any(lang not in ('zh','en','ja','fr') for lang in extra)
                or len(set(extra))!=len(extra) or p['language'] in extra):
            raise ValueError('重复或未知的补充语种')
        stamp=p['date']
        if not re.fullmatch(r"\d{4}(?:-\d{2}(?:-\d{2})?)?",stamp):
            raise ValueError(f"日期格式错误 {stamp}")
        parts=stamp.split('-')
        if date.fromisoformat(stamp+'-01'*(3-len(parts))) > limit:raise ValueError(f"尚未发生的日期 {stamp}")
        p.update(publicationType='dissertation',datePrecision=('year','month','day')[len(parts)-1])
        for link in [p['url'],*p['sources']]:
            parsed=urlsplit(link)
            if parsed.scheme!='https' or not parsed.hostname or parsed.username or re.search(r'[\s"<>]',link):
                raise ValueError(f"无效的学位来源 {link}")
        doi=(p.get('doi') or '').strip().lower()
        if doi and not re.fullmatch(r'10\.\d{4,9}/[^\s<>"]+',doi):
            raise ValueError(f"学位论文 DOI 待核实 {doi}")
        p['doi']=doi
        arxiv=re.sub('v[0-9]+$','',p.get('arxivId',''))
        if arxiv and not re.fullmatch(r'(?:\d{4}\.\d{4,5}|astro-ph/\d{7})',arxiv):
            raise ValueError('无效的 arXiv 编号')
        if p.get('reportWeek'):
            stamp = p.get('arxivDate','')
            if not arxiv or not re.fullmatch(r"\d{4}-\d{2}-\d{2}",stamp):
                raise ValueError("缺少可回查的周报编号和首发日")
            year,week,_ = date.fromisoformat(stamp).isocalendar()
            if p['reportWeek'] != f"{year}-w{week:02d}":
                raise ValueError("周报链接与首次提交日期不符")
        ids={('url',p['url'].rstrip('/')),('title',key(p['title']),key(p['authors']))}
        if 'registryTitle' in p:
            if not isinstance(p['registryTitle'],str) or not key(p['registryTitle']):
                raise ValueError('无效的学位库题名')
            ids.add(('title',key(p['registryTitle']),key(p['authors'])))
        if doi:ids.add(('doi',doi))
        if arxiv:ids.add(('arxiv',arxiv))
        if seen.intersection(ids):raise ValueError(f"重复的学位论文 {p['title']}")
        seen.update(ids)
        result.append(p)
    return sorted(result,key=lambda p:p['date'],reverse=True)

def build(check=False):
    data=json.loads(SOURCE.read_text(encoding='utf-8'))
    rows=compile_catalog(data)
    data['works']=rows
    js='window.SMALL_BODY_THESES = '+json.dumps(data,ensure_ascii=False,indent=2)+';\n'
    if check:
        if not OUTPUT.exists() or js!=OUTPUT.read_text(encoding='utf-8'):
            raise ValueError("学位论文数据与页面不一致，请重新构建")
    else:
        tmp = OUTPUT.with_name(f'.{OUTPUT.name}.{os.getpid()}.tmp')
        tmp.write_text(js,encoding='utf-8')
        tmp.replace(OUTPUT)
    print(f"小天体学位论文 {len(rows)} 篇，博士 {sum(r['degree']=='doctor' for r in rows)} 篇，硕士 {sum(r['degree']=='master' for r in rows)} 篇")
