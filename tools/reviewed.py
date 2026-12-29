"""Offline preview and explicit publication of editor-reviewed weekly events."""
from __future__ import annotations

import copy
from datetime import date, timedelta
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

import cometbot as cb


CATEGORIES = {"core": "彗星与奥尔特云", "interstellar": "星际天体",
              "mainbelt": "主带彗星与活跃小天体", "method": "观测方法与工具"}
TYPES = {
    "preprint": ("preprint", "预印本公开"),
    "journal-article": ("formal", "期刊正式发表"),
    "accepted-manuscript": ("accepted", "期刊已接收稿"),
    "conference-abstract": ("conference", "会议摘要公开"),
    "proceedings-article": ("formal", "会议论文集正式发表"),
    "report": ("report", "研究报告公开"),
    "dataset": ("dataset", "数据集公开"),
    "software": ("software", "软件版本发布"),
    "circular": ("circular", "天文通报发布"),
    "telegram": ("telegram", "天文电报发布"),
    "erratum": ("correction", "勘误发布"),
}
REQUIRED = {"title", "zhTitle", "authors", "journal", "date", "abstract", "summary",
            "category", "publicationType"}
OPTIONAL = {"doi", "arxivId", "recordUrl", "datePrecision"}


def reviewed_article(value: dict, start: date) -> dict:
    """Accept only public fields. Never copy an entire API response into the reader."""
    fields = REQUIRED | OPTIONAL | {"innovation", "tags"}
    if not isinstance(value, dict) or set(value) - fields:
        raise ValueError("文章字段不符合导入格式，详见 docs/engine.md")
    for key in REQUIRED | (OPTIONAL & value.keys()):
        if not isinstance(value.get(key), str) or not value[key].strip():
            raise ValueError(f"缺少或无效的字段 {key}")
    for key in ("innovation", "tags"):
        items = value.get(key)
        if not isinstance(items, list) or not items or not all(isinstance(i, str) and i.strip() for i in items):
            raise ValueError(f"{key} 应为非空字符串数组")
    p = value.copy()
    stamp = date.fromisoformat(p["date"])
    if (p["date"] != stamp.isoformat() or p.get("datePrecision", "day") != "day"
            or not start <= stamp <= start + timedelta(days=6)):
        raise ValueError("归周需要该周内已确证的日级日期")
    if p["category"] not in CATEGORIES or p["publicationType"] not in TYPES:
        raise ValueError("不支持的分类或文献类型")
    role, label = TYPES[p["publicationType"]]
    doi = cb.normalize_doi(p.get("doi"))
    aid = p.get("arxivId", "")
    url = p.get("recordUrl", "")
    if not any((doi, aid, url)):
        raise ValueError("至少需要 DOI、arXiv 编号、公开来源网址之一")
    if doi and not re.fullmatch(r"10\.\d{4,9}/[^\s<>\"\\]+", doi):
        raise ValueError("请填写已核实的 DOI")
    if aid and not re.fullmatch(r"(?:\d{4}\.\d{4,5}|astro-ph/\d{7})(?:v1)?", aid):
        raise ValueError("只接受 arXiv 基础编号或首发版本，不单列修订稿")
    if role == "formal" and not (doi or url):
        raise ValueError("正式发表事件需要出版 DOI 或机构链接")
    links = {"ads": cb.ads_search_link(doi, p["title"]),
             "arxiv": cb.arxiv_search_link(p["title"])}
    if url:
        parsed = urlsplit(url)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username is not None or re.search(r"[\s\\]", url):
            raise ValueError("来源需为不含账号凭据的公开 HTTPS 网址")
        links["record"] = url
    if doi:
        links["doi"] = cb.doi_link(doi)
    if aid:
        links["arxiv"] = "https://arxiv.org/abs/" + aid
        if role == "preprint":
            role, label = "arxiv", "arXiv首发"
            p["submittedDate"] = p["date"]
    source = "arXiv" if role == "arxiv" else p["journal"]
    event = dict(kind=role, type=label, date=p["date"], precision="day")
    p.update(doi=doi, arxivId=aid, source=source, sources=[source], links=links,
             sourceEvents=[event], eventType=label, datePrecision="day",
             categoryLabel=CATEGORIES[p["category"]])
    return p


def preview(data: dict, current: list[dict]) -> tuple[list[dict], int]:
    if not isinstance(data, dict) or set(data) != {"weekStart", "articles"}:
        raise ValueError("请按 docs/engine.md 提供 weekStart 和人工核读后的 articles")
    if not isinstance(data["weekStart"], str):
        raise ValueError("weekStart 应为周一日期")
    start = date.fromisoformat(data["weekStart"])
    if start.weekday() != 0 or not isinstance(data["articles"], list) or not data["articles"]:
        raise ValueError("weekStart 应为周一，articles 至少包含一条记录")
    end = start + timedelta(days=6)
    reports = copy.deepcopy(current)
    week_id = cb.report_id_for(start)
    week = next((w for w in reports if w["id"] == week_id), None)
    candidates = [reviewed_article(record, start) for record in data["articles"]]
    unique = []
    for item in candidates:
        if cb.find_article_match(item, [{"articles": unique}]):
            raise ValueError(f"同批中有重复记录，请先合并 {item['title']}")
        unique.append(item)
    events, _ = cb.prepare_week_events(unique, reports, start, preserve_identity=True)
    # Explicitly entering a week twice must be idempotent, including its notes.
    new = [p for p in events if not week or not cb.find_article_match(p, [week])]
    if new:
        if week:
            week["articles"].extend(new)
            week["stats"] = cb.report_stats(week["articles"])
        else:
            week = cb.build_report(start, end, new, ["按人工核读的来源导入，可能仍有遗漏。"])
            reports = cb.merge_report(reports, week)
    return reports, len(new)


def import_week(path: Path, apply: bool) -> int:
    data = json.loads(path.expanduser().read_text(encoding="utf-8-sig"))
    current = cb.load_reports()
    reports, count = preview(data, current)
    print(f"拟增加 {count} 张周报卡片")
    if reports == current:
        print("所有记录均已收录，没有更改。")
        return 0
    if not apply:
        print("仅预览，未写入数据库。确认后加 --apply 执行。")
        return 0
    cb.publish(reports)
    return 0
