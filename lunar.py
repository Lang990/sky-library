"""Build the independent lunar impact flash catalog and dated weekly events."""
from datetime import date, timedelta
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import quote, urlencode

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "data/lunar.json"
OUTPUT = ROOT / "lunar-data.js"

def week(day):
    monday = day - timedelta(days=day.weekday())
    year, number, _ = monday.isocalendar()
    return dict(id=f"{year}-w{number:02d}", label=f"{year}年第{number}周",
                dateRange=f"{monday} 至 {monday + timedelta(days=6)}", articles=[])

def compile_catalog(data):
    cutoff = date.fromisoformat(data["through"])
    if cutoff.weekday() != 6:
        raise ValueError("月闪截止日必须为周日")
    latest = week(cutoff)
    weeks = {latest["id"]:latest}
    complete = cutoff
    # A midweek check is separate from the completed Sunday ledger. Once the
    # Sunday advances, the intermediate date must not shorten a completed week.
    partial = date.fromisoformat(data.get("partialThrough") or data["through"])
    pending_id = None
    if partial > complete:
        if (partial - complete).days >= 7:
            raise ValueError("周中检索日期必须在下一周的周一至周六之间")
        pending = week(partial)
        pending_id = pending["id"]
        pending.update(dateRange=f"{complete + timedelta(days=1)} 至 {partial}", partialWeek=True)
        weeks[pending_id] = pending
        cutoff = partial
    # Keep previously screened empty weeks selectable after the cutoff advances.
    for end in data.get("checkedWeekEnds", []):
        day = date.fromisoformat(end)
        if day.weekday() != 6 or day > complete:
            raise ValueError("已检索周的结束日须为截止日或此前的周日")
        target = week(day)
        weeks.setdefault(target["id"], target)
    seen = set()
    works = []
    for item in data["works"]:
        p = item.copy()
        for field in ("title","zhTitle","authors","journal","categoryLabel","abstract","summary","innovation","tags","lunarStatus","publicationType","events"):
            if not p.get(field):
                raise ValueError(f"月闪缺少 {field}: {p.get('title')}")
        doi = p.get("doi","").lower()
        aid = re.sub(r"v\d+$", "", p.get("arxivId",""))
        title = re.sub(r"[\W_]", "", unicodedata.normalize("NFKD",p["title"]).casefold())
        record = p.get("recordUrl", "")
        if record and not re.fullmatch(r'https://[^/\s]+/[^\s]+', record):
            raise ValueError("来源地址无效")
        if p.get("language") not in ("zh", "en", "ja", "de", "tr"):
            raise ValueError("缺少原文语种")
        methods = p.get("simulation", [])
        if (not isinstance(methods, list) or
                any(m not in ("physics", "lab", "observing") for m in methods) or
                len(set(methods)) != len(methods)):
            raise ValueError("月闪模拟分类无效")
        if methods:
            labels = {"physics": "物理建模与数值模拟", "lab": "实验室模拟", "observing": "观测与图像仿真"}
            p["tags"] = list(dict.fromkeys(["月闪模拟", *(labels[m] for m in methods), *p["tags"]]))
        related = p.get("relatedDoi","").lower()
        if related and (not related.startswith("10.") or related == doi):
            raise ValueError("关联 DOI 无效")
        data_doi = p.get("dataDoi", "").lower()
        if data_doi and (not re.fullmatch(r"10\.\d{4,9}/\S+", data_doi) or data_doi in (doi, related)):
            raise ValueError("配套数据 DOI 无效")
        # A departmental bibliography can list multiple theses on a single page.
        if p.get("sharedRecord") and (not record or p["publicationType"] != "dissertation"):
            raise ValueError("共享题录仅用于机构学位论文列表")
        record_key = record if not (doi or aid or p.get("sharedRecord")) else ""
        keys = {s for s in (related, data_doi, doi, aid, title, record_key, p.get("preprintDoi","").lower()) if s}
        if keys & seen:
            raise ValueError(f"月闪重复文献 {keys & seen}")
        seen.update(keys)
        if not (aid or doi or record) or (aid and not re.fullmatch(r"(?:\d{4}\.\d{4,5}|astro-ph/\d{7})",aid)) or (doi and not doi.startswith("10.")):
            raise ValueError("月闪标识符无效")
        p["arxivId"] = aid
        query = f'doi:"{doi}"' if doi else 'title:"'+p["title"]+'"'
        p["links"] = {
            "ads":"https://ui.adsabs.harvard.edu/search/q="+quote(query,safe="")+"&sort=date%20desc",
            "arxiv":"https://arxiv.org/abs/"+aid if aid else "https://arxiv.org/search/?"+urlencode({"query":p["title"],"searchtype":"title"})
        }
        if data_doi:
            p["links"]["data"] = "https://doi.org/"+data_doi
        if p.get("dataKind") == "catalog":
            if not data_doi:
                raise ValueError("配套星表缺少 DOI")
            p["links"]["catalog"] = p["links"].pop("data")
        for label in ("supplement", "project"):
            if p.get(label + "Url"):
                url = p[label + "Url"]
                if not re.fullmatch(r'https://[^/\s]+/[^\s]+', url):
                    raise ValueError("附属资料链接无效")
                p["links"][label] = url
        if related:
            p["links"]["related"] = "https://doi.org/"+related
        if record:
            p["links"]["record"] = record
        if doi:
            p["links"]["doi"] = "https://doi.org/"+doi
        if p.get("preprintDoi"):
            p["links"]["preprint"] = "https://doi.org/"+p["preprintDoi"]
        if p.get("pdf"):
            p["links"]["pdf"] = p["pdf"]
        if aid:
            p["links"]["pdf"] = "https://arxiv.org/pdf/"+aid
        events = sorted(p.pop("events"),key=lambda e:e["date"], reverse=True)
        byweek = {}
        kinds = set()
        for event in events:
            if event["kind"] in ("issue", "year", "meeting", "thesis", "report", "preprint") and len(event["date"]) < 10:
                value = event["date"]
                if (len(events) != 1 or not event.get("source")
                    or not re.fullmatch(r"\d{4}(?:-\d{2})?", value)
                    or date.fromisoformat(value+"-01" if len(value)==7 else value+"-01-01") > cutoff):
                    raise ValueError(f"年月信息无效 {event}")
                continue
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", event["date"]):
                raise ValueError("日期格式无效")
            if event["kind"] == "dataset" and (not doi or p["publicationType"] != "dataset"):
                raise ValueError("模拟数据集需有 DOI 和数据集类型")
            day = date.fromisoformat(event["date"])
            kind = event["kind"]
            if (day > cutoff or kind in kinds or kind not in ("arxiv","formal","conference","preprint","edition","meeting","thesis","report","dataset")
                or not event.get("source") or (kind=="arxiv" and not aid) or (kind=="formal" and not doi)):
                raise ValueError(f"月闪事件无效 {event}")
            kinds.add(kind)
            target = week(day)
            weeks.setdefault(target["id"],target)
            byweek.setdefault(target["id"],[]).append(dict(event,precision="day"))
        if bool(aid) != ("arxiv" in kinds):
            raise ValueError("缺少 arXiv 首次提交日期")
        p["sourceEvents"] = [e for group in byweek.values() for e in group] or [dict(events[0],precision="month" if len(events[0]["date"])==7 else "year")]
        p["date"] = events[0]["date"]
        works.append(p)
        for key, group in byweek.items():
            weeks[key]["articles"].append(dict(p,date=group[0]["date"],weekEvents=group))
    works.sort(key=lambda p:p["date"], reverse=True)
    reports = [dict(id="all",label="全部月闪文献",dateRange=f'截至 {cutoff}',articles=works)]
    reports += [weeks[k] for k in sorted(weeks,reverse=True)]
    for r in reports:
        cards = r["articles"]
        cards.sort(key=lambda p:p["date"], reverse=True)
        r["subtitle"] = "按最新事件排列，同一文献只列一次" if r["id"]=="all" else "按首发、出版、报告或论文题名页所载日期归周"
        r["sourceNote"] = data["coverage"]
        if pending_id and r["id"] in ("all", pending_id):
            if r["id"] == pending_id:
                r["subtitle"] = "本周进行中，按已核实的公开日期归周"
            r["sourceNote"] = (data.get("partialNote", "") + " " + data["coverage"]).strip()
        r["stats"] = [[len(cards),"文献"],*[ [sum(p["categoryLabel"]==cat for p in cards),cat] for cat in data["categories"] ]]
        if sum(i[0] for i in r["stats"][1:])!=len(cards):
            raise ValueError("月闪分类有误")
    return reports

def build(check=False):
    reports = compile_catalog(json.loads(SOURCE.read_text(encoding="utf-8")))
    result = "window.LUNAR_REPORTS = "+json.dumps(reports,ensure_ascii=False,indent=2)+";\n"
    if check:
        if OUTPUT.read_text(encoding="utf-8") != result:
            raise ValueError("月闪数据未同步，请运行 build")
    else:
        tmp = OUTPUT.with_suffix(".js.tmp")
        tmp.write_text(result, encoding="utf-8")
        tmp.replace(OUTPUT)
    dated = [r for r in reports[1:] if r['articles']]
    print(f"月闪 {len(reports[0]['articles'])} 篇，{len(dated)} 个有记录周，{sum(len(r['articles']) for r in dated)} 张周卡")

if __name__ == "__main__":
    build()
