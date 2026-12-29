#!/usr/bin/env python3
from __future__ import annotations

import argparse
import calendar
import copy
import datetime as dt
import difflib
import html
import unicodedata
from http.client import IncompleteRead
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from tools import library_backups


ROOT = Path(__file__).resolve().parent
DATA_PATH = ROOT / "data" / "reports.json"
REPORTS_JS_PATH = ROOT / "reports-data.js"

APP_NAME = "SkyLibrary"
DEFAULT_TIMEZONE = "Asia/Shanghai"

# Primary discovery vocabulary. These are object *classes*, not a priority list
# of a few named targets. Every paper matching one of these classes is eligible
# for the broad-protection set, even when none of the topic phrases appears.
CATEGORY_TERMS = [
    "comet",
    "cometary",
    "exocomet",
    "exocomets",
    "long-period comet",
    "long period comet",
    "near-parabolic comet",
    "nearly parabolic comet",
    "Oort spike",
    "Oort cloud",
    "Oort Cloud comet",
    "Oort cloud comets",
    "dynamically new comet",
    "periodic comet",
    "short-period comet",
    "short period comet",
    "Jupiter-family comet",
    "Jupiter family comet",
    "Encke-type comet",
    "JFC",
    "Halley-type comet",
    "Centaur comet",
    "active Centaur",
    "Centaur",
    "Centaurs",
    "Centaur population",
    "Centaur dynamics",
    "interstellar comet",
    "interstellar object",
    "interstellar asteroid",
    "interstellar visitor",
    "main-belt comet",
    "main belt comet",
    "active asteroid",
    "active small body",
    "active small bodies",
    "active minor planet",
    "asteroidal activity",
    "dormant comet",
    "extinct comet",
    "Manx comet",
    "quasi-Hilda comet",
    "sungrazing comet",
    "sungrazer",
    "Kreutz comet",
    "split comet",
    "fragmenting comet",
    "cometary meteoroid stream",
    "cometary meteor stream",
    "dark comet",
    "rock comet",
    "damocloid",
    "damocloids",
    "comets", "exocometary", "active main-belt asteroid", "active main belt asteroid",
    "active asteroids", "asteroid activity", "disrupted asteroid", "dust-emitting asteroid",
    "activity on asteroid", "asteroid outgassing", "asteroid mass shedding",
    "sungrazing", "sunskirting comet", "Kreutz group", "Oort-cloud", "comet-like asteroid",
    "彗星", "彗核", "彗发", "彗尾", "奥尔特云", "奥特云", "活跃小行星", "活动小行星",
    "星际天体", "半人马小天体", "半人马族小行星",
    "彗髮", "奧爾特雲", "奧特雲", "活躍小行星", "活動小行星", "星際天體",
    "半人馬小天體", "半人馬族小行星", "彗星核", "暗彗星",
    "dormant comet", "extinct comet", "dark comet",
]

# Supplemental aliases are not the discovery universe. Some active/transition
# bodies are described only by their name (e.g. Phaethon polarimetry), without
# the words 'comet' or 'active asteroid'. Class queries and category sweeps
# remain primary; these aliases recover that demonstrated blind spot.
OBJECT_SUPPLEMENT_TERMS = [
    "Chiron", "Chariklo", "Echeclus", "Schwassmann", "Phaethon",
    "Don Quixote", "Wilson-Harrington", "Scheila", "Elst-Pizarro",
    "Pholus", "Asbolus", "Bienor", "Gault", "Borisov", "Oumuamua",
    "Churyumov-Gerasimenko", "Tempel-Tuttle", "Wild 2", "Tempel 1",
    "2003 RM", "1998 KY26", "2003 EH1", "Hartley 2", "Encke",
    "Giacobini-Zinner", "Hale-Bopp", "Machholz", "McNaught-Hartley",
    "Borrelly", "Tsuchinshan-ATLAS",
]

# A short phrase set for historical arXiv submission searches.  The complete
# astro-ph.EP weekly record remains the primary historical set; this query
# supplements it with directly relevant papers filed in another arXiv class.
# Keeping the expression short avoids arXiv search backend failures.
HISTORICAL_ARXIV_TERMS = [
    "comet",
    "Oort cloud",
    "interstellar object",
    "main-belt comet",
    "active asteroid",
    "Jupiter-family comet",
    "short-period comet",
    "active Centaur",
    "sungrazing comet",
]

# Separate small query: class words that do not necessarily contain the token
# "comet". Keep its receipt distinct from the older cached keyword query.
HISTORICAL_CLASS_SUPPLEMENT_TERMS = [
    "cometary", "exocomet", "exocomets", "Centaur", "Centaurs",
    "damocloid", "sungrazer", "interstellar asteroid",
    "active main-belt asteroid", "exocometary", "sungrazing", "comets",
    "asteroidal activity", "disrupted asteroid", "dust-emitting asteroid",
    "asteroid mass shedding", "active asteroids", "dark comets",
]

# Topic words are used to distinguish the high-priority category+topic set
# from the category-only broad-protection set. They are never queried as a
# standalone discovery universe, because phrases such as "water production"
# and "volatile composition" are overwhelmingly non-astronomical by themselves.
TOPIC_TERMS = [
    "cometary activity",
    "comet activity",
    "comet outburst",
    "comet fragmentation",
    "comet splitting",
    "comet fading",
    "comet disintegration",
    "cometary dust",
    "comet dust",
    "comet tail",
    "dust tail comet",
    "dust tail",
    "ion tail",
    "comet coma",
    "cometary coma",
    "comet nucleus",
    "cometary nucleus",
    "water production",
    "OH production",
    "CN production",
    "CO production",
    "CO2 production",
    "volatile composition",
    "non-gravitational acceleration",
    "nongravitational acceleration",
    "outgassing",
    "Finson-Probstein",
    "Comet Interceptor",
    "Oort Cloud dynamics",
    "technosignature",
    "Loeb Scale",
    "alien technology",
    "spectroscopy",
    "spectroscopic",
    "photometry",
    "photometric",
    "polarimetry",
    "polarimetric",
    "thermophysical",
    "morphology",
    "plasma",
    "trajectory",
    "orbit",
    "dynamics",
    "mission",
    "rendezvous",
    "meteoroid stream",
    "meteor stream",
]

# Bare designations also receive category-sweep protection; the alias
# supplement above is never a prerequisite for admitting a newly named body.

EDGE_TERMS = ["technosignature", "Loeb Scale", "alien technology"]

# Crossref does not support reliable Boolean phrase logic in query.bibliographic.
# Use a compact class-first set for discovery, then perform strict local context
# scoring. Generic "comet" is intentionally first because it catches numbered,
# periodic, long-period and mission papers without privileging any one object.
CROSSREF_CATEGORY_TERMS = [
    "comet",
    "Oort Cloud",
    "long-period comet",
    "near-parabolic comet",
    "Oort spike",
    "short-period comet",
    "Jupiter-family comet",
    "interstellar object",
    "interstellar comet",
    "active asteroid",
    "main-belt comet",
    "active Centaur",
    "Centaur dynamics",
    "active small body",
    "sungrazing comet",
    "dormant comet",
    "Comet Interceptor",
]

MEDICAL_EXCLUDE_TERMS = [
    "comet assay",
    "single cell gel electrophoresis",
    "dna damage",
    "genotoxic",
    "clinical trial",
    "randomized trial",
    "oncology",
    "cancer",
    "comet tail artifact",
    "ophthalmological",
]

NON_ASTRO_CONTEXT_TERMS = [
    "comet score",
    "comet metric",
    "comet dataset",
    "comet datasets",
    "comet-planner",
    "actin comet",
    "comet-tail motility",
    "translation feature", "translation metric", "neural translation",
    "machine translation",
    "moomin",
]

ASTRONOMY_CONTEXT_TERMS = [
    "astronomy",
    "astronomical",
    "astrophysical",
    "solar system",
    "planetary",
    "perihelion",
    "aphelion",
    "heliocentric",
    "coma",
    "nucleus",
    "asteroid",
    "meteoroid",
    "orbit",
    "telescope",
    "spectro",
    "photometr",
    "polarimetr",
    "rosetta",
    "outgassing",
    "sublimation",
    "minor planet",
    "hyperbolic trajectory",
]

SMALL_BODY_CONTEXT_TERMS = [
    "solar system",
    "small body",
    "minor planet",
    "comet",
    "asteroid",
    "centaur",
    "perihelion",
    "heliocentric",
    "hyperbolic trajectory",
    "non-gravitational",
    "nongravitational",
]

ASTRONOMY_JOURNAL_TERMS = [
    "astronomy",
    "astrophysics",
    "astronomical journal",
    "astrophysical journal",
    "monthly notices",
    "icarus",
    "planetary and space science",
    "planetary science journal",
    "publications of the astronomical",
    "celestial mechanics",
    "solar system research",
    "research notes of the aas",
]

def clean_text(value: object) -> str:
    if isinstance(value, list):
        value = " ".join(str(item) for item in value if item)
    text = str(value or "")
    # Strip actual markup, not a scientific inequality spanning from '<' to
    # a later '>'. arXiv abstracts often contain both bounds in TeX prose.
    text = re.sub(
        r"</?[A-Za-z][A-Za-z0-9:_.-]*(?:\s+[A-Za-z_:][A-Za-z0-9:_.-]*\s*=\s*(?:\"[^\"]*\"|'[^']*'))*\s*/?>",
        " ", text,
    )
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def request_json(url: str, headers: dict[str, str] | None = None) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": user_agent(), "Accept": "application/json"})
    # A redirected API request must never forward the ADS bearer token.
    for key, value in (headers or {}).items():
        req.add_unredirected_header(key, value)
    try:
        with urllib.request.urlopen(req, timeout=45) as response:
            return json.loads(response.read().decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise RuntimeError("来源未返回有效 JSON，记录为未完成") from exc
    except urllib.error.HTTPError as exc:
        exc.close()
        raise RuntimeError(compact_http_error(exc.code)) from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(compact_network_error(exc.reason)) from exc
    except (TimeoutError, OSError, IncompleteRead) as exc:
        raise RuntimeError(compact_network_error(exc)) from exc


def request_text(url: str, headers: dict[str, str] | None = None) -> str:
    final_headers = {
        "User-Agent": user_agent(),
        "Accept": "application/atom+xml,text/xml;q=0.9,*/*;q=0.8",
    }
    if headers:
        final_headers.update(headers)
    req = urllib.request.Request(url, headers=final_headers)
    try:
        with urllib.request.urlopen(req, timeout=45) as response:
            return response.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        exc.close()
        raise RuntimeError(compact_http_error(exc.code)) from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(compact_network_error(exc.reason)) from exc
    except (TimeoutError, OSError, IncompleteRead) as exc:
        raise RuntimeError(compact_network_error(exc)) from exc


def request_json_retry(
    url: str,
    headers: dict[str, str] | None = None,
    attempts: int = 3,
) -> dict:
    last_error: RuntimeError | None = None
    for attempt in range(attempts):
        try:
            return request_json(url, headers=headers)
        except RuntimeError as exc:
            last_error = exc
            if "429" in str(exc) or attempt + 1 >= attempts or not any(code in str(exc) for code in ["502", "503", "504", "网络", "超时"]):
                raise
            time.sleep(2 ** attempt)
    raise last_error or RuntimeError("请求失败")


def request_text_retry(url: str, headers: dict[str, str] | None = None, attempts: int = 3) -> str:
    last_error: RuntimeError | None = None
    for attempt in range(attempts):
        try:
            return request_text(url, headers=headers)
        except RuntimeError as exc:
            last_error = exc
            if "429" in str(exc) or attempt + 1 >= attempts or not any(code in str(exc) for code in ["网络","超时","502","503","504"]):
                raise
            time.sleep(max(3.2,2 ** attempt))
    raise last_error or RuntimeError("请求失败")


def user_agent() -> str:
    contact = os.getenv("COMET_BOT_CONTACT", "").strip()
    if contact:
        return f"{APP_NAME}/1.0 ({contact})"
    return f"{APP_NAME}/1.0"


def compact_http_error(code: int) -> str:
    # Server error bodies can echo credentials. Do not store them in reports.
    if code == 429:
        return "HTTP 429 接口限流，请稍后重试"
    if code in {401, 403}:
        return f"HTTP {code} 接口需要授权或权限不足"
    return f"HTTP {code} 请求失败"


def compact_network_error(reason: object) -> str:
    reason_text = clean_text(reason)
    if "nodename nor servname" in reason_text or "Name or service not known" in reason_text:
        return "网络解析失败：本次接口不可达"
    return "网络请求失败，请检查连接后重试"


def ads_search_link(doi: str = "", title: str = "") -> str:
    query = f'doi:"{doi}"' if doi else f'title:"{title}"'
    return "https://ui.adsabs.harvard.edu/search/q=" + urllib.parse.quote(query, safe="") + "&sort=date%20desc"


def arxiv_search_link(title: str) -> str:
    params = {
        "query": title,
        "searchtype": "all",
        "source": "header",
    }
    return "https://arxiv.org/search/?" + urllib.parse.urlencode(params)


def doi_link(doi: str) -> str:
    return f"https://doi.org/{doi}" if doi else ""


def base_arxiv_id(value: str) -> str:
    raw = clean_text(value).lower()
    raw = re.sub(r"^https?://[^/]+/(?:abs|pdf)/", "", raw)
    raw = raw.removeprefix("arxiv:").split("?", 1)[0].split("#", 1)[0].removesuffix(".pdf")
    return re.sub(r"v\d+$", "", raw)


def archive_id(paper: dict) -> str:
    """Some curated cards only have a link. Never treat a search URL as an ID."""
    raw = paper.get("arxivId") or paper.get("arxivBaseId") or ""
    if not raw:
        url = (paper.get("links") or {}).get("arxiv", "")
        if re.match(r"^https?://(?:www\.)?arxiv\.org/(abs|pdf)/", url or ""):
            raw = url
    return base_arxiv_id(raw)


def date_parts_info(value: dict | None) -> dict:
    """Return an honest date representation without inventing a day."""
    if not value:
        return {}
    parts = value.get("date-parts") or []
    if not parts or not parts[0]:
        return {}
    try:
        bits = [int(part) for part in parts[0]]
        if not 1 <= len(bits) <= 3:
            return {}
        dt.date(*(bits + [1]*(3-len(bits))))
    except (TypeError, ValueError, OverflowError):
        return {}
    if len(bits) >= 3:
        day = dt.date(bits[0], bits[1], bits[2])
        return {"date": day.isoformat(), "precision": "day", "start": day, "end": day}
    if len(bits) == 2:
        first = dt.date(bits[0], bits[1], 1)
        last = dt.date(bits[0], bits[1], calendar.monthrange(bits[0], bits[1])[1])
        return {
            "date": f"{bits[0]:04d}-{bits[1]:02d}",
            "precision": "month",
            "start": first,
            "end": last,
        }
    first = dt.date(bits[0], 1, 1)
    last = dt.date(bits[0], 12, 31)
    return {"date": f"{bits[0]:04d}", "precision": "year", "start": first, "end": last}


def date_from_parts(value: dict | None) -> str:
    return date_parts_info(value).get("date", "")


def date_overlaps(info: dict, start: dt.date, end: dt.date) -> bool:
    return bool(info and info["start"] <= end and info["end"] >= start)


def crossref_date_evidence(item: dict, start: dt.date, end: dt.date) -> list[dict]:
    evidence: list[dict] = []
    for field in ["published-online", "published-print", "published", "issued"]:
        info = date_parts_info(item.get(field))
        if not info:
            continue
        evidence.append(
            {
                "field": field,
                "date": info["date"],
                "precision": info["precision"],
                "inRange": date_overlaps(info, start, end),
            }
        )
    return evidence


def choose_crossref_event(evidence: list[dict]) -> dict:
    priority = {"published-online": 0, "published-print": 1, "published": 2, "issued": 3}
    in_range = [event for event in evidence if event.get("inRange")]
    if not in_range:
        return {}
    return sorted(in_range, key=lambda event: (priority.get(event["field"], 9), event["date"]))[0]


def normalize_date(value: str) -> str:
    value = (value or "").strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}$", value):
        return value
    if re.match(r"^\d{4}-\d{2}$", value):
        return value + "-01"
    if re.match(r"^\d{4}$", value):
        return value + "-01-01"
    return value[:10] if len(value) >= 10 else value


def ads_date_info(value: str) -> dict:
    """Preserve ADS date precision instead of silently inventing a day."""
    value = clean_text(value)
    match = re.match(r"^(\d{4})-(\d{2})(?:-(\d{2}))?", value)
    if not match:
        return {"date": value, "precision": "unknown"}
    year, month = int(match.group(1)), int(match.group(2))
    day_text = match.group(3)
    if month == 0:
        return {"date": f"{year:04d}", "precision": "year"}
    if not 1 <= month <= 12:
        return {"date": value, "precision": "unknown"}
    if day_text and int(day_text) > 0:
        try:
            day = dt.date(year, month, int(day_text))
        except ValueError:
            return {"date": value, "precision": "unknown"}
        return {"date": day.isoformat(), "precision": "day"}
    return {"date": f"{year:04d}-{month:02d}", "precision": "month"}


def format_authors(authors: list[dict] | list[str] | None) -> str:
    if not authors:
        return "未标注作者"
    names: list[str] = []
    for author in authors:
        if isinstance(author, str):
            names.append(author)
            continue
        given = author.get("given", "")
        family = author.get("family", "")
        literal = author.get("name", "")
        name = " ".join(part for part in [given, family] if part).strip() or literal
        if name:
            names.append(name)
    return ", ".join(names) or "未标注作者"


def crossref_item_to_paper(item: dict, start: dt.date, end: dt.date) -> dict:
    title = clean_text((item.get("title") or [""])[0])
    evidence = crossref_date_evidence(item, start, end)
    event = choose_crossref_event(evidence)
    if not title or not event:
        return {}
    doi = clean_text(item.get("DOI")).lower()
    journal = clean_text((item.get("container-title") or ["Crossref"])[0])
    labels = {
        "published-online": "DOI正式上线",
        "published-print": "DOI正式卷期发表",
        "published": "DOI正式发表",
        "issued": "DOI正式发表",
    }
    source_event = {
        "kind": "formal",
        "type": labels[event["field"]],
        "field": event["field"],
        "date": event["date"],
        "precision": event["precision"],
        "doi": doi,
    }
    return {
        "source": "Crossref",
        "title": title,
        "authors": format_authors(item.get("author") or []),
        "journal": journal or "Crossref",
        "date": event["date"],
        "datePrecision": event["precision"],
        "eventType": source_event["type"],
        "doi": doi,
        "sourceAbstract": clean_text(item.get("abstract")),
        "subjects": [clean_text(subject) for subject in item.get("subject") or [] if clean_text(subject)],
        "publicationEvents": evidence,
        "sourceEvents": [source_event],
        "links": {
            "doi": doi_link(doi) or item.get("URL", ""),
            "ads": ads_search_link(doi=doi, title=title),
            "arxiv": arxiv_search_link(title),
        },
    }


def fetch_crossref(
    start: dt.date,
    end: dt.date,
    limit: int,
    status: list[str],
    audit: dict | None = None,
    max_pages: int = 3,
    terms: list[str] | None = None,
    date_filter_names: tuple[str, ...] | None = None,
) -> list[dict]:
    """Build independent publication-date sets from broad object classes."""
    audit = audit if audit is not None else {}
    source_audit = audit.setdefault(
        "crossref",
        {"queries": 0, "successfulQueries": 0, "failedQueries": [], "rawMatches": 0},
    )
    rows = min(max(limit * 10, 100), 1000)
    mailto = os.getenv("COMET_BOT_CONTACT", "").strip()
    date_filters = {
        "published": ("from-pub-date", "until-pub-date"),
        "published-online": ("from-online-pub-date", "until-online-pub-date"),
        "published-print": ("from-print-pub-date", "until-print-pub-date"),
    }
    query_plan: list[tuple[str, str, str]] = []
    for term in terms or CROSSREF_CATEGORY_TERMS:
        for filter_name in date_filter_names or tuple(date_filters):
            query_plan.append(("category", term, filter_name))
    # Crossref has no astronomy category sweep. Do not enumerate 1I, 2I, ...
    # here: that would silently privilege a finite set of already-known
    # interstellar designations and fail for future numbers. The arXiv
    # astro-ph.EP sweep and ADS astronomy sweep provide the generic
    # designation-protection route; Crossref remains class-first for formal
    # records (comet/interstellar object/active asteroid/etc.).
    papers: list[dict] = []
    for route, term, filter_name in query_plan:
        source_audit["queries"] += 1
        from_key, until_key = date_filters[filter_name]
        query_succeeded = False
        for page in range(max_pages):
            query_field = "query.title" if route == "designation-sweep" else "query.bibliographic"
            params = {
                query_field: term,
                "filter": f"{from_key}:{start.isoformat()},{until_key}:{end.isoformat()}",
                "rows": str(rows),
                "offset": str(page * rows),
                "select": "DOI,title,author,published-print,published-online,published,issued,container-title,abstract,URL,type,subject",
            }
            if mailto:
                params["mailto"] = mailto
            url = "https://api.crossref.org/works?" + urllib.parse.urlencode(params)
            try:
                data = request_json_retry(url)
            except RuntimeError as exc:
                source_audit["failedQueries"].append(
                    {"route": route, "term": term, "dateFilter": filter_name, "error": str(exc)}
                )
                break
            query_succeeded = True
            items = data.get("message", {}).get("items", [])
            source_audit["rawMatches"] += len(items)
            for item in items:
                paper = crossref_item_to_paper(item, start, end)
                if not paper:
                    continue
                paper["discoveryRoutes"] = [route]
                paper["matchedQueries"] = [
                    {"source": "Crossref", "route": route, "term": term, "dateFilter": filter_name}
                ]
                papers.append(paper)
            total = int(data.get("message", {}).get("total-results", 0) or 0)
            if not items or (page + 1) * rows >= total:
                break
            time.sleep(0.15)
        if query_succeeded:
            source_audit["successfulQueries"] += 1
        time.sleep(0.12)

    status.append(
        "Crossref 类别检索共 "
        f"{source_audit['successfulQueries']}/{source_audit['queries']} 组成功，"
        f"三个日期过滤集合原始命中 {source_audit['rawMatches']} 条。"
    )
    if source_audit["failedQueries"]:
        status.append(f"Crossref 有 {len(source_audit['failedQueries'])} 组失败，详见检索审计。")
    return papers


def verify_candidate_dois(papers: list[dict], status: list[str], audit: dict) -> None:
    """Check DOI metadata only for papers already discovered by arXiv or ADS.

    Crossref's bibliographic keyword search is intentionally absent here.
    Its DOI record can clarify journal, proceedings or posted preprint type,
    but it does not by itself prove that a work was peer reviewed.
    """
    doi_audit = audit.setdefault("doiVerification", {"checked": 0, "found": 0, "failed": []})
    cache: dict[str, dict | None] = {}
    for paper in papers:
        doi = normalize_doi(paper.get("doi"))
        if not doi:
            continue
        if doi not in cache:
            if doi_audit.get("rateLimited"):
                doi_audit.setdefault("deferred", []).append(doi)
                continue
            doi_audit["checked"] += 1
            url = "https://api.crossref.org/works/" + urllib.parse.quote(doi, safe="")
            try:
                response = request_json_retry(url, attempts=1)
                item = response.get("message") if isinstance(response, dict) else None
                if not isinstance(item, dict) or not item.get("title"):
                    raise RuntimeError("Crossref 未返回可核对的题录题名")
                cache[doi] = item
                doi_audit["found"] += 1
            except RuntimeError as exc:
                cache[doi] = None
                doi_audit["failed"].append({"doi": doi, "error": str(exc)})
                if "429" in str(exc):
                    doi_audit["rateLimited"] = True
                    audit["coverageStatus"] = "partial-sources"
        item = cache[doi]
        if not item:
            continue
        if normalize_doi(item.get("DOI",doi)) != doi or (
                item.get("title") and not titles_equivalent(item["title"][0], paper.get("title", ""))):
            doi_audit.setdefault("needsReview", []).append({"doi": doi, "title": item.get("title"), "candidate": paper.get("title")})
            # Do not propagate a disputed identifier to a different historical work.
            paper["unverifiedDoi"] = doi
            paper["doi"] = ""
            paper.pop("doiMetadata", None)
            links = paper.setdefault("links", {})
            links.pop("doi", None)
            links["ads"] = ads_search_link(title=paper.get("title", ""))
            continue
        paper["publicationType"] = clean_text(item.get("type"))
        paper["publicationSubtype"] = clean_text(item.get("subtype"))
        title = item.get("container-title") or []
        if title and paper.get("journal") in {"", "arXiv", "NASA ADS"}:
            paper["journal"] = clean_text(title[0])
        paper["doiMetadata"] = {
            key: {k: v for k, v in date_parts_info(item[key]).items() if k in ("date","precision")}
            for key in ("published-online", "published-print", "published")
            if item.get(key) and date_parts_info(item[key]).get("date")
        }
    if doi_audit["checked"]:
        status.append(
            f"已发现论文的 DOI 元数据核对 {doi_audit['found']}/{doi_audit['checked']} 条成功；"
            "不通过 Crossref 关键词发现新论文。"
        )


def arxiv_entry_to_paper(entry: ET.Element, start: dt.date, end: dt.date, route: str) -> dict:
    ns = {"atom": "http://www.w3.org/2005/Atom", "arxiv": "http://arxiv.org/schemas/atom"}
    title = clean_text(entry.findtext("atom:title", default="", namespaces=ns))
    abstract = clean_text(entry.findtext("atom:summary", default="", namespaces=ns))
    authors = [
        clean_text(author.findtext("atom:name", default="", namespaces=ns))
        for author in entry.findall("atom:author", ns)
    ]
    arxiv_url = clean_text(entry.findtext("atom:id", default="", namespaces=ns))
    arxiv_id = arxiv_url.split("/abs/", 1)[-1]
    doi = clean_text(entry.findtext("arxiv:doi", default="", namespaces=ns)).lower()
    published = normalize_date(clean_text(entry.findtext("atom:published", default="", namespaces=ns)))
    updated = normalize_date(clean_text(entry.findtext("atom:updated", default="", namespaces=ns)))
    published_day = dt.date.fromisoformat(published) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", published) else None
    updated_day = dt.date.fromisoformat(updated) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", updated) else None
    if published_day and start <= published_day <= end:
        event_date, event_type = published, "arXiv首发"
    elif updated_day and start <= updated_day <= end:
        event_date, event_type = updated, "arXiv更新"
    else:
        return {}
    journal_ref = clean_text(entry.findtext("arxiv:journal_ref", default="", namespaces=ns))
    categories = [node.attrib.get("term", "") for node in entry.findall("atom:category", ns)]
    source_event = {
        "kind": "arxiv",
        "type": event_type,
        "date": event_date,
        "arxivId": arxiv_id,
    }
    return {
        "source": "arXiv",
        "title": title,
        "authors": format_authors(authors),
        "journal": journal_ref or "arXiv",
        "date": event_date,
        "datePrecision": "day",
        "eventType": event_type,
        "doi": doi,
        "arxivId": arxiv_id,
        "arxivBaseId": base_arxiv_id(arxiv_id),
        "submittedDate": published,
        "updatedDate": updated,
        "arxivCategories": categories,
        "sourceAbstract": abstract,
        "sourceEvents": [source_event],
        "discoveryRoutes": [route],
        "links": {
            "doi": doi_link(doi),
            "ads": ads_search_link(doi=doi, title=title),
            "arxiv": re.sub(r"v\d+$", "", arxiv_url).replace(
                "http://arxiv.org/", "https://arxiv.org/", 1
            ),
        },
    }


def fetch_arxiv(
    start: dt.date,
    end: dt.date,
    limit: int,
    status: list[str],
    audit: dict | None = None,
    max_pages: int = 5,
) -> list[dict]:
    """Retrieve class-first and no-watchlist designation sets for submissions and updates.

    arXiv's API date-range search is not dependable enough to be the only
    coverage layer: it can return an empty set despite records appearing in the
    weekly category listing.  We instead request the most recent records for
    each query sorted by the relevant timestamp, then apply the exact weekly
    date window locally.  The full ``astro-ph.EP`` sweep is especially
    important for titles that name only an object designation or use a class
    alias absent from an individual author's title and abstract.
    """
    audit = audit if audit is not None else {}
    source_audit = audit.setdefault(
        "arxiv",
        {
            "queries": 0,
            "successfulQueries": 0,
            "failedQueries": [],
            "rawMatches": 0,
            "incompleteHistoricalCoverage": [],
        },
    )
    # Every arXiv submission receives an ``updated`` timestamp at first
    # submission.  A single newest-first lastUpdatedDate sweep therefore
    # covers both first versions and later revisions, while halving the number
    # of calls needed for a long historical re-audit.
    date_modes = [("lastUpdatedDate", "submitted-or-updated")]
    # A single OR clause containing the entire vocabulary can cause arXiv's
    # search backend to return HTTP 500.  Small independent groups remain
    # auditable and keep any one failure from losing all keyword coverage.
    query_plan = [
        (
            f"category-{index // 6 + 1}",
            " OR ".join(f'all:"{term}"' for term in CATEGORY_TERMS[index : index + 6]),
        )
        for index in range(0, len(CATEGORY_TERMS), 6)
    ]
    # The complete astronomy category sweep catches titles that only name a
    # designation such as 67P, 28P or 3I.
    query_plan.append(("designation-sweep", "cat:astro-ph.EP"))
    query_plan.append(("activity-supplement", '(ti:asteroid OR ti:asteroids) AND (ti:activity OR ti:outgassing OR ti:"mass shedding" OR ti:"dust emission")'))
    query_plan.extend(
        ("object-alias-supplement", " OR ".join(f'all:"{term}"' for term in group))
        for group in chunk_terms(OBJECT_SUPPLEMENT_TERMS, 6)
    )
    page_size = min(max(limit * 2, 100), 200)
    papers: list[dict] = []
    atom_ns = {"atom": "http://www.w3.org/2005/Atom", "open": "http://a9.com/-/spec/opensearch/1.1/"}

    def entry_date(entry: ET.Element, date_field: str) -> dt.date | None:
        element = "atom:published" if date_field == "submittedDate" else "atom:updated"
        value = normalize_date(clean_text(entry.findtext(element, default="", namespaces=atom_ns)))
        return dt.date.fromisoformat(value) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) else None

    for route, term_query in query_plan:
        if any("429" in x.get("error", "") for x in source_audit["failedQueries"]):
            source_audit["deferredQueries"] = len(query_plan) - source_audit["queries"]
            break
        for date_field, date_label in date_modes:
            source_audit["queries"] += 1
            # Filter the window after retrieval rather than asking the API to
            # interpret a submittedDate/lastUpdatedDate range.  This avoids a
            # silent zero-result failure that disproportionately misses named
            # long-period, main-belt and Centaur papers.
            search_query = f"({term_query})"
            succeeded = False
            reached_week_boundary = False
            last_seen_date: dt.date | None = None
            total = 0
            seen_ids = set()
            for page in range(max_pages):
                params = {
                    "search_query": search_query,
                    "start": str(len(seen_ids)),
                    "max_results": str(page_size),
                    "sortBy": date_field,
                    "sortOrder": "descending",
                }
                url = "https://export.arxiv.org/api/query?" + urllib.parse.urlencode(params)
                try:
                    xml_text = request_text_retry(url)
                    root = ET.fromstring(xml_text)
                    total = int(root.findtext("open:totalResults", default="-1", namespaces=atom_ns))
                    if total < 0:
                        raise ValueError("未返回有效的结果总数")
                    entries = root.findall("atom:entry", atom_ns)
                    ids = {item.findtext("atom:id", "", atom_ns) for item in entries}
                    if "" in ids or len(ids) != len(entries) or ids.intersection(seen_ids):
                        raise ValueError("arXiv 返回重复页或缺少编号，分页待核")
                    if not entries and len(seen_ids) < total:
                        raise ValueError("返回空页，部分结果尚未读取")
                except (RuntimeError, ET.ParseError, ValueError) as exc:
                    succeeded = False
                    source_audit["failedQueries"].append(
                        {"route": route, "query": term_query, "offset":len(seen_ids),
                         "dateMode": date_label, "error": str(exc)}
                    )
                    break
                seen_ids.update(ids)
                source_audit["rawMatches"] += len(entries)
                for entry in entries:
                    paper = arxiv_entry_to_paper(entry, start, end, route)
                    if paper:
                        paper["matchedQueries"] = [
                            {"source": "arXiv", "route": route, "dateMode": date_label}
                        ]
                        papers.append(paper)
                oldest_entry = entry_date(entries[-1], date_field) if entries else None
                last_seen_date = oldest_entry or last_seen_date
                # Results are newest first.  Once the final entry on the page
                # predates this week's beginning, later pages cannot contribute
                # to the selected event type.
                if oldest_entry is not None and oldest_entry < start:
                    reached_week_boundary = True
                if len(seen_ids) >= total or reached_week_boundary:
                    succeeded = True
                    break
                time.sleep(3.1)
            else:
                source_audit["incompleteHistoricalCoverage"].append(dict(
                    route=route, dateMode=date_label, query=term_query,
                    oldestRetrieved=last_seen_date.isoformat() if last_seen_date else None,
                    requestedEnd=end.isoformat(), totalResults=total, retrieved=len(seen_ids)))
            if succeeded:
                source_audit["successfulQueries"] += 1
            time.sleep(3.1)

    status.append(
        "arXiv 类别主集与 astro-ph.EP 无名单编号保护（近期结果本地日期筛选） "
        f"{source_audit['successfulQueries']}/{source_audit['queries']} 组成功，"
        f"原始命中 {source_audit['rawMatches']} 条。"
    )
    if source_audit["failedQueries"]:
        status.append(f"arXiv 有 {len(source_audit['failedQueries'])} 组失败，详见检索审计。")
    if source_audit["incompleteHistoricalCoverage"]:
        status.append(
            "arXiv 最新记录窗口尚未回溯到本周，不能把 arXiv 的零结果解读为‘没有论文’；"
            "该周标记为待补充历史来源复核。"
        )
    return papers


def fetch_arxiv_historical_submissions(
    start: dt.date,
    end: dt.date,
    status: list[str],
    audit: dict | None = None,
    page_size: int = 200,
    pause_seconds: float = 3.1,
) -> list[dict]:
    """Fetch an exact historical arXiv submission week.

    submittedDate is cross-checked locally. Missing or repeated pages and API
    errors are tracked separately. Revision dates need a separate archive.
    """
    audit = audit if audit is not None else {}
    source_audit = audit.setdefault(
        "arxiv",
        {
            "queries": 0,
            "successfulQueries": 0,
            "failedQueries": [],
            "rawMatches": 0,
            "historicalMode": "submittedDate",
            "incompleteQueries": [],
        },
    )
    lower = start.strftime("%Y%m%d0000")
    upper = end.strftime("%Y%m%d2359")
    broad_query = " OR ".join(f'all:"{term}"' for term in HISTORICAL_ARXIV_TERMS)
    query_plan = [
        ("astro-ph.EP-week", "cat:astro-ph.EP" if start >= dt.date(2009,4,1) else "cat:astro-ph"),
        ("activity-supplement", '((ti:asteroid OR ti:asteroids) AND (ti:activity OR ti:outgassing OR ti:"mass shedding" OR ti:"dust emission"))'),
        ("keyword-supplement", f"({broad_query})"),
        ("class-supplement", '(' + ' OR '.join(f'all:"{term}"' for term in HISTORICAL_CLASS_SUPPLEMENT_TERMS) + ')'),
        *[("object-alias-supplement", "(" + " OR ".join(f'all:"{term}"' for term in group) + ")")
          for group in chunk_terms(OBJECT_SUPPLEMENT_TERMS, 6)],
    ]
    atom_ns = {"atom": "http://www.w3.org/2005/Atom", "open": "http://a9.com/-/spec/opensearch/1.1/"}
    papers: list[dict] = []
    for route, base_query in query_plan:
        if any("429" in x.get("error", "") for x in source_audit["failedQueries"]):
            source_audit["deferredQueries"] = len(query_plan) - source_audit["queries"]
            break
        source_audit["queries"] += 1
        search_query = f"{base_query} AND submittedDate:[{lower} TO {upper}]"
        params = {
            "search_query": search_query,
            "start": "0",
            "max_results": str(page_size),
            "sortBy": "submittedDate",
            "sortOrder": "ascending",
        }
        seen = set()
        total = None
        for page in range(20):
            params["start"] = str(len(seen))
            url = "https://export.arxiv.org/api/query?" + urllib.parse.urlencode(params)
            try:
                root = ET.fromstring(request_text_retry(url))
                total = int(root.findtext("open:totalResults", default="-1", namespaces=atom_ns))
                if total < 0:
                    raise ValueError("未返回结果总数")
            except (RuntimeError, ET.ParseError, ValueError) as exc:
                source_audit["failedQueries"].append({"route": route, "page": page+1, "error": str(exc)})
                time.sleep(pause_seconds)
                break
            entries = root.findall("atom:entry", atom_ns)
            before = len(seen)
            source_audit["rawMatches"] += len(entries)
            for entry in entries:
                entry_id = entry.findtext("atom:id", "", atom_ns)
                if not entry_id or entry_id in seen:
                    continue
                seen.add(entry_id)
                paper = arxiv_entry_to_paper(entry, start, end, route)
                if paper and paper["eventType"] == "arXiv首发":
                    paper["matchedQueries"] = [{"source":"arXiv", "route":route, "dateMode":"submittedDate"}]
                    papers.append(paper)
            time.sleep(pause_seconds)
            if len(seen) >= total:
                source_audit["successfulQueries"] += 1
                break
            if len(seen) == before:
                break
        if total is not None and len(seen) < total:
            source_audit["incompleteQueries"].append(
                {"route": route, "totalResults": total, "retrieved": len(seen), "query": search_query})
    status.append(
        f"arXiv 历史首发检索 {source_audit['successfulQueries']}/{source_audit['queries']} 组成功，"
        f"原始命中 {source_audit['rawMatches']} 条。"
    )
    if source_audit["failedQueries"]:
        status.append(f"arXiv 有 {len(source_audit['failedQueries'])} 组失败；本周不作为空结果处理。")
    if source_audit["incompleteQueries"]:
        status.append("arXiv 单周分页未完成，需核对缺页、重复页和请求上限。")
    return papers


def chunk_terms(terms: list[str], size: int = 5) -> list[list[str]]:
    return [terms[index : index + size] for index in range(0, len(terms), size)]


def fetch_public_ads(start, end, status, audit, max_pages=3):
    """Public ADS results are review leads. Never assign a week from a bibcode."""
    review = audit["adsPublicSearch"] = dict(resultPagesRead=0, abstractPagesRead=0,
        paginationComplete=False, requests=[], candidates=[], failed=[])
    query = (f'pubdate:[{start:%Y-%m} TO {end:%Y-%m}] '
             '(abs:comet* OR abs:exocomet* OR abs:centaur* OR abs:"Oort cloud" '
             'OR abs:"active asteroid" OR abs:"active main belt" OR abs:"interstellar object" '
             'OR abs:"asteroidal activity" OR abs:damocloid* OR abs:sungraz* '
             'OR abs:"interstellar asteroid" OR abs:"main-belt comet" OR abs:"active asteroids" '
             'OR abs:"asteroid outgassing" OR abs:"disrupted asteroid" OR abs:"dark comet")')
    seen = set()
    for page in range(1, max_pages+1):
        url = "https://ui.adsabs.harvard.edu/search/q="+urllib.parse.quote(query,safe="")+f"&sort=date%20desc&p={page}"
        review["requests"].append(url)
        try:
            raw = request_text_retry(url, headers={"Accept":"text/html"}, attempts=1)
        except RuntimeError as exc:
            review["failed"].append(str(exc))
            break
        if re.search(r"<title[^>]*>\s*(?:Human Verification|Just a moment|Access Denied)", raw, re.I):
            review["failed"].append("SciX 需要人工验证，本页没有计作检索结果")
            break
        before = len(seen)
        for href, title in re.findall(r"""<a\b[^>]*href=["'](?:https://(?:ui\.adsabs\.harvard\.edu|scixplorer\.org))?#?(/abs/[^/"'?#]+(?:/abstract)?)/?(?:[?#][^"']*)?["'][^>]*>(.*?)</a>""",raw,re.I|re.S):
            bib = urllib.parse.unquote(href.split("/")[2])
            if bib in seen or not re.fullmatch(r"\d{4}[^/\s]{10,24}",bib) or not clean_text(title):
                continue
            seen.add(bib)
            review["candidates"].append(dict(bibcode=bib,title=clean_text(title),url="https://ui.adsabs.harvard.edu"+href))
        if len(seen)==before:
            reason = ("重复结果页" if seen else
                      "SciX 页面未加载检索结果" if re.search(r"<title[^>]*>\s*Science Explorer", raw, re.I)
                      else "未解析到可核读的 ADS 结果")
            review["failed"].append(reason)
            break
        review["resultPagesRead"] += 1
        if not re.search(r"""(?:rel=["']next["']|[?&;]p="""+str(page+1)+r"""\b)""",raw):
            break
        time.sleep(1)
    status.append(f"ADS API 未启用，公开检索实际读取 {review['resultPagesRead']} 页、{len(seen)} 条题名。摘要、日期与分页待核。")


def fetch_ads(
    start: dt.date,
    end: dt.date,
    limit: int,
    status: list[str],
    audit: dict | None = None,
    max_pages: int = 3,
) -> list[dict]:
    """Use bounded class and supplement query chunks to avoid oversized ADS URLs."""
    audit = audit if audit is not None else {}
    source_audit = audit.setdefault(
        "ads",
        {"queries": 0, "successfulQueries": 0, "failedQueries": [], "rawMatches": 0},
    )
    token = os.getenv("ADS_API_TOKEN", "").strip()
    if not token:
        source_audit["unavailable"] = "missing-token"
        fetch_public_ads(start, end, status, audit, max_pages)
        return []

    query_plan: list[tuple[str, list[str]]] = []
    query_plan.extend(("category", group) for group in chunk_terms(CATEGORY_TERMS, 5))
    query_plan.extend(("object-alias-supplement", group) for group in chunk_terms(OBJECT_SUPPLEMENT_TERMS, 5))
    # The astronomy database sweep provides the same no-watchlist protection
    # for bare object designations in formally published ADS records.
    query_plan.append(("designation-sweep", ["__ADS_ASTRONOMY_SWEEP__"]))
    rows = min(max(limit * 2, 50), 200)
    # ADS commonly stores unknown days as 00. Day-bounded queries silently
    # omit those papers. Retrieve whole months, then classify dates locally.
    date_query = f"pubdate:[{start:%Y-%m} TO {end:%Y-%m}]"
    source_audit["dateQuery"] = date_query
    source_audit["dateResolution"] = "month retrieval; exact-day records filtered locally; unresolved dates queued"
    source_audit["coverageStatus"] = "partial-sources"
    source_audit["yearOnlyDatesNotCovered"] = True
    unresolved = source_audit.setdefault("dateUnresolvedRecords", [])
    incomplete = source_audit.setdefault("incompleteQueries", [])
    papers: list[dict] = []
    stop_source = False
    for route, terms in query_plan:
        if stop_source:
            source_audit["deferredQueries"] = len(query_plan) - source_audit["queries"]
            break
        source_audit["queries"] += 1
        if terms == ["__ADS_ASTRONOMY_SWEEP__"]:
            query = f"database:astronomy {date_query}"
        else:
            term_query = " OR ".join(f'title:"{term}" OR abs:"{term}"' for term in terms)
            query = f"({term_query}) {date_query}"
        succeeded = False
        exhausted = False
        fetched = 0
        total = None
        for page in range(max_pages):
            params = {
                "q": query,
                "fl": "title,author,pubdate,bibcode,doi,abstract,pub,keyword,doctype",
                "rows": str(rows),
                "start": str(page * rows),
                "sort": "date desc",
            }
            url = "https://api.adsabs.harvard.edu/v1/search/query?" + urllib.parse.urlencode(params)
            try:
                data = request_json_retry(url, headers={"Authorization": f"Bearer {token}"})
            except RuntimeError as exc:
                source_audit["failedQueries"].append(
                    {"route": route, "terms": terms, "error": str(exc)}
                )
                if any(code in str(exc) for code in ("401", "403", "429")):
                    stop_source = True
                break
            succeeded = True
            response = data.get("response", {})
            docs = response.get("docs", [])
            source_audit["rawMatches"] += len(docs)
            fetched += len(docs)
            for doc in docs:
                title = clean_text((doc.get("title") or [""])[0])
                doi = clean_text(
                    (doc.get("doi") or [""])[0]
                    if isinstance(doc.get("doi"), list)
                    else doc.get("doi", "")
                ).lower()
                bibcode = clean_text(doc.get("bibcode"))
                pubdate_info = ads_date_info(clean_text(doc.get("pubdate")))
                pubdate = pubdate_info["date"]
                paper = {
                        "source": "ADS",
                        "title": title,
                        "authors": format_authors(doc.get("author") or []),
                        "journal": clean_text(doc.get("pub")) or "NASA ADS",
                        "date": pubdate,
                        "datePrecision": pubdate_info["precision"],
                        "eventType": "ADS发表记录",
                        "doi": doi,
                        "bibcode": bibcode,
                        "adsDocumentType": clean_text(doc.get("doctype")),
                        "sourceAbstract": clean_text(doc.get("abstract")),
                        "sourceEvents": [
                            {"kind": "ads", "type": "ADS发表记录", "date": pubdate, "doi": doi}
                        ],
                        "discoveryRoutes": [route],
                        "matchedQueries": [
                            {"source": "ADS", "route": route, "terms": terms}
                        ],
                        "links": {
                            "doi": doi_link(doi),
                            "ads": f"https://ui.adsabs.harvard.edu/abs/{urllib.parse.quote(bibcode)}/abstract"
                            if bibcode
                            else ads_search_link(doi=doi, title=title),
                            "arxiv": arxiv_search_link(title),
                        },
                    }
                if pubdate_info["precision"] != "day":
                    # Keep the full source candidate for publisher/CBAT date
                    # resolution; never manufacture day 01 or count it in
                    # every overlapping weekly report.
                    if not any(p.get("bibcode") == bibcode and bibcode for p in unresolved):
                        unresolved.append(paper)
                elif start.isoformat() <= pubdate <= end.isoformat():
                    papers.append(paper)
            total = int(response.get("numFound", 0) or 0)
            if not docs or (page + 1) * rows >= total:
                exhausted = True
                break
            time.sleep(0.25)
        if succeeded:
            source_audit["successfulQueries"] += 1
        if succeeded and not exhausted:
            incomplete.append({"route": route, "terms": terms, "fetched": fetched, "numFound": total})
        time.sleep(0.15)

    status.append(
        f"ADS 分块查询 {source_audit['successfulQueries']}/{source_audit['queries']} 组成功，"
        f"原始命中 {source_audit['rawMatches']} 条。"
    )
    if source_audit["failedQueries"]:
        status.append(f"ADS 有 {len(source_audit['failedQueries'])} 组失败，详见检索审计。")
    if incomplete:
        status.append(f"ADS 有 {len(incomplete)} 组分页未取完，不能视为完整检索。")
    if unresolved:
        status.append(f"ADS 有 {len(unresolved)} 条日期精度不足的候选待核实具体发表日，未强行归周。")
    status.append("ADS 本轮月份窗口未覆盖仅有年份的记录，仍需单独核查。")
    return papers


def normalized_title(title: str) -> str:
    text = html.unescape(clean_text(title)).lower()
    text = text.replace("–", "-").replace("—", "-").replace("’", "'")
    text = re.sub(r"\\(?:mathrm|textrm|textit|textbf|mathit|mathbf|rm)\s*\{([^{}]*)\}", r"\1", text)
    text = re.sub(r"\\[a-z]+", " ", text)
    text = text.replace("{", " ").replace("}", " ").replace("$", " ")
    return re.sub(r"[\W_]+", " ", unicodedata.normalize("NFKC",text)).strip()


def titles_equivalent(left: str, right: str) -> bool:
    a, b = normalized_title(left), normalized_title(right)
    if not a or not b:
        return False
    if a == b:
        return True
    # Long titles of a series can differ only in I/II and a short molecule
    # name. A high character similarity is not evidence of paper identity.
    def series_parts(value: str) -> set[str]:
        return set(re.findall(r"\b(?:[Pp]art\s+)?([IVXLC]+)[.:](?:\s|$)", clean_text(value)))
    left_parts, right_parts = series_parts(left), series_parts(right)
    if left_parts and right_parts and left_parts != right_parts:
        return False
    # One changed digit can identify an entirely different comet or fragment.
    if re.findall(r"\d+",a) != re.findall(r"\d+",b):
        return False
    for pattern in (r"\b[cpdaxi] ?\d{4} ?[a-z]+\d+(?: [a-z]\b)?", r"\b\d+[pi] [a-z]\b"):
        if re.findall(pattern,a) != re.findall(pattern,b):
            return False
    if min(len(a), len(b)) < 30:
        return False
    return difflib.SequenceMatcher(None, a, b).ratio() >= 0.97


def normalize_doi(value: str) -> str:
    return re.sub(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", "", clean_text(value).lower())


def paper_matches(left: dict, right: dict) -> bool:
    left_bibcode = clean_text(left.get("bibcode"))
    right_bibcode = clean_text(right.get("bibcode"))
    if left_bibcode and left_bibcode == right_bibcode:
        return True
    left_doi = normalize_doi(left.get("doi"))
    right_doi = normalize_doi(right.get("doi"))
    if left_doi and right_doi and left_doi == right_doi:
        return True
    left_arxiv = archive_id(left)
    right_arxiv = archive_id(right)
    if left_arxiv and right_arxiv and left_arxiv == right_arxiv:
        return True
    if left_doi and right_doi and left_doi != right_doi:
        return False
    if left_arxiv and right_arxiv and left_arxiv != right_arxiv:
        # Exact matching titles may be re-submissions; merely similar titles
        # attached to two explicit archive identities need manual review.
        return normalized_title(left.get("title", "")) == normalized_title(right.get("title", ""))
    if left_bibcode and right_bibcode and any(
        marker in code for marker in ("IAUC.", "CBET.", "MPEC.", "YamC.")
        for code in (left_bibcode, right_bibcode)
    ):
        # Many distinct circulars share only an object's generic title.
        return False
    return titles_equivalent(left.get("title", ""), right.get("title", ""))


def append_unique(target: list, values: list) -> None:
    for value in values:
        if value and value not in target:
            target.append(value)


def merge_paper_records(existing: dict, incoming: dict) -> dict:
    existing.setdefault("sources", [existing.get("source", "unknown")])
    append_unique(existing["sources"], incoming.get("sources", [incoming.get("source", "unknown")]))
    for list_field in [
        "sourceEvents",
        "publicationEvents",
        "discoveryRoutes",
        "matchedQueries",
        "subjects",
        "arxivCategories",
    ]:
        existing.setdefault(list_field, [])
        append_unique(existing[list_field], incoming.get(list_field, []))
    for field in [
        "doi",
        "arxivId",
        "arxivBaseId",
        "bibcode",
        "publicationType",
        "publicationSubtype",
        "submittedDate",
        "updatedDate",
        "eventType",
        "datePrecision",
    ]:
        if not existing.get(field) and incoming.get(field):
            existing[field] = incoming[field]
    if len(incoming.get("sourceAbstract", "")) > len(existing.get("sourceAbstract", "")):
        existing["sourceAbstract"] = incoming["sourceAbstract"]
    if incoming.get("doiMetadata"):
        existing.setdefault("doiMetadata", {}).update(incoming["doiMetadata"])
    if existing.get("journal") in {"", "arXiv", "Crossref", "NASA ADS"} and incoming.get("journal"):
        existing["journal"] = incoming["journal"]
    existing_links = existing.setdefault("links", {})
    for link_key, link_value in incoming.get("links", {}).items():
        if link_value and (not existing_links.get(link_key) or link_key == "arxiv" and "/abs/" in link_value):
            existing_links[link_key] = link_value
    # A formal event is the primary event when it occurs in the report week;
    # otherwise retain the arXiv event date that brought the paper into scope.
    if incoming.get("source") == "Crossref" and incoming.get("date"):
        existing["date"] = incoming["date"]
        existing["datePrecision"] = incoming.get("datePrecision", existing.get("datePrecision"))
        existing["eventType"] = incoming.get("eventType", existing.get("eventType"))
        existing["source"] = "Crossref"
    return existing


def dedupe_papers(papers: list[dict]) -> list[dict]:
    """Merge identities in near-linear time; fuzzy matching stays in tiny title buckets."""
    unique: list[dict] = []
    doi_index: dict[str, int] = {}
    arxiv_index: dict[str, int] = {}
    bibcode_index: dict[str, int] = {}
    title_index: dict[str, int] = {}
    title_buckets: dict[tuple[str, ...], list[int]] = {}

    def index_record(index: int) -> None:
        record = unique[index]
        doi = normalize_doi(record.get("doi"))
        arxiv = archive_id(record)
        title = normalized_title(record.get("title", ""))
        if record.get("bibcode"):
            bibcode_index[record["bibcode"]] = index
        if doi:
            doi_index[doi] = index
        if arxiv:
            arxiv_index[arxiv] = index
        if title:
            title_index[title] = index
            bucket = tuple(title.split()[:4])
            if index not in title_buckets.setdefault(bucket, []):
                title_buckets[bucket].append(index)

    for paper in papers:
        title = normalized_title(paper.get("title", ""))
        if not title:
            continue
        doi = normalize_doi(paper.get("doi"))
        arxiv = archive_id(paper)
        match_index = doi_index.get(doi) if doi else None
        if match_index is None and arxiv:
            match_index = arxiv_index.get(arxiv)
        if match_index is None and paper.get("bibcode"):
            match_index = bibcode_index.get(paper["bibcode"])
        if match_index is None:
            match_index = title_index.get(title)
            if match_index is not None and not paper_matches(unique[match_index], paper):
                match_index = None
        if match_index is None:
            bucket = tuple(title.split()[:4])
            for candidate_index in title_buckets.get(bucket, []):
                if paper_matches(unique[candidate_index], paper):
                    match_index = candidate_index
                    break
        if match_index is None:
            paper.setdefault("sources", [paper.get("source", "unknown")])
            unique.append(paper)
            index_record(len(unique) - 1)
        else:
            merge_paper_records(unique[match_index], paper)
            index_record(match_index)
    return unique


def search_normalize(value: str) -> str:
    text = unicodedata.normalize("NFKC", clean_text(value))
    text = re.sub(r"[‐‑‒–—−]", "-", text)
    text = re.sub(r"\\(?:mathrm|textrm|text|rm)\s*\{([^{}]*)\}", r"\1", text)
    return re.sub(r"[~\s]+", " ", text.replace("$", "")).strip()


def paper_search_text(paper: dict) -> str:
    values = [
        paper.get("title", ""),
        paper.get("sourceAbstract", ""),
        paper.get("journal", ""),
        " ".join(paper.get("subjects", [])),
        " ".join(paper.get("arxivCategories", [])),
    ]
    return search_normalize(" ".join(v or "" for v in values)).lower()


def matching_terms(text: str, terms: list[str]) -> list[str]:
    return [term for term in terms if term.lower() in text]


def object_alias_hits(text: str) -> list[str]:
    return [term for term in OBJECT_SUPPLEMENT_TERMS
            if re.search(r"(?<!\w)" + re.escape(term.lower()) + r"(?!\w)", text.lower())]


def has_numbered_small_body(title: str, abstract: str = "") -> bool:
    """Recognize astronomical designations without confusing 440p or SGLT-2i."""
    title = search_normalize(title)
    combined = search_normalize(f"{title} {abstract}")
    qualified_patterns = [
        # A comparison paper may identify the measured object only as
        # "comet 67P" in its abstract, without a slash or a title designation.
        r"\b[Cc]omet\s+[1-9]\d{0,3}[PD](?:-[A-Z])?\b",
        r"\b[CPAXDI]\s*/\s*\d{4}\s*[A-Z]{1,2}\d{1,3}(?:-[A-Z])?\b",
        r"\b\d{1,4}[PD](?:-[A-Z])?\s*/\s*[^\W_]",
        r"\b\d{1,4}P/[A-Za-z0-9'’._+-]+(?:-[A-Za-z0-9'’._+-]+)*\b",
        r"\b\d{1,3}I/[A-Za-z0-9'’._+-]+(?:-[A-Za-z0-9'’._+-]+)*\b",
    ]
    bare_title_patterns = [r"(?<!-)\b\d{1,4}P\b", r"(?<!-)\b\d{1,3}I\b"]
    return (
        any(re.search(pattern, combined) for pattern in qualified_patterns)
        or any(re.search(pattern, title) for pattern in bare_title_patterns)
        or bool(re.search(r"\b(?:Oumuamua|Borisov)\b", combined, flags=re.IGNORECASE))
    )


def relevance_assessment(paper: dict) -> tuple[bool, int, list[str]]:
    text = paper_search_text(paper)
    title = search_normalize(paper.get("title", "")).lower()
    abstract = search_normalize(paper.get("sourceAbstract", "")).lower()
    journal = clean_text(paper.get("journal", "")).lower()
    reasons: list[str] = []

    medical_hits = matching_terms(text, MEDICAL_EXCLUDE_TERMS)
    if medical_hits:
        return False, -100, [f"医学/遗传毒理排除：{medical_hits[0]}"]

    designation = has_numbered_small_body(
        paper.get("title", ""), paper.get("sourceAbstract", "")
    )
    if not designation and re.search(r"\bcomet station\b", abstract):
        # A station credit is not evidence of activity on the observed asteroid.
        independent = dict(paper, sourceAbstract=re.sub(r"\bcomet station\b", "station", abstract))
        return relevance_assessment(independent)
    category_hits = matching_terms(text, CATEGORY_TERMS)
    topic_hits = matching_terms(text, TOPIC_TERMS)
    astro_context = any(term in text for term in ASTRONOMY_CONTEXT_TERMS)
    astro_journal = any(term in journal for term in ASTRONOMY_JOURNAL_TERMS)
    arxiv_astro = any(value.startswith("astro-ph") for value in paper.get("arxivCategories", []))
    non_astro_hits = matching_terms(text, NON_ASTRO_CONTEXT_TERMS)
    small_body_context = any(term in text for term in SMALL_BODY_CONTEXT_TERMS)
    aliases = object_alias_hits(text)
    alias_anchor = bool(aliases) and (astro_journal or arxiv_astro or small_body_context)
    centaur_anchor = bool(re.search(r"\b(?:centaurs?|damocloids?)\b", text)) and (astro_journal or arxiv_astro or "solar system" in text)

    # A discovery may say "activity on main-belt asteroid ..." without naming a class.
    paired_activity = bool(re.search(
        r"\b(?:asteroids?|minor planets?)\b.{0,80}\b(?:dust (?:tail|activity|emission)|mass (?:loss|shedding)|outgassing|sublimation|nongravitational acceleration|non-gravitational acceleration|activity)\b"
        r"|\b(?:dust (?:tail|activity|emission)|outgassing|mass shedding|sublimation-driven|activity (?:of|on|from)|active)\b.{0,55}\b(?:asteroids?|minor planets?)\b", title))
    chinese = bool(re.search(r"彗星|彗核|彗[发髮尾]|[奥奧][尔爾]?特[云雲]|星[际際]天[体體]|活[跃躍动動]小行星|半人[马馬](?:族小行星|小天[体體])", title+" "+abstract))
    if re.search(r"彗星(?:[实實试試][验驗](?!室)|[检檢][测測]法|[电電]泳)|[单單][细細]胞凝[胶膠][电電]泳|[机機]器翻[译譯]|comet experiment|comet cosmic.ray|batyrev.borisov|chiron (?:spectrograph|spectroscopy|investigation)|cometary compact hii|cometary blue compact|cometary dwarf|european strategy for particle", text):
        return False, -100, ["同名实验、仪器或其他非小天体语境"]
    if re.search(r"\b(?:comet|chiron)\b", title) and re.search(
            r"language models?|machine translation|computer vision|data compression|neural networks?|runtime monitoring|cosmic.ray veto|full.body motion|egocentric observations|driving decisions|compositional memory|world models?", title):
        if not re.search(r"asteroids?|cometary|comets\b|perihelion|彗星",title):
            return False, -30, ["同名指标或算法"]
    if re.search(r"\bcentaurus\b",text) and not re.search(r"\bcentaurs?\b",text):
        category_hits = [t for t in category_hits if t.lower() != "centaur"]
    if re.search(r"\b(?:jfc|lpc|mbc|htc)s?\b", title) and (arxiv_astro or astro_journal or small_body_context):
        category_hits.append("comet class abbreviation")
    if re.search(r"\b(?:interstellar (?:objects?|visitors?)|exocomets?|exocometary)\b", title) and (
            astro_journal or arxiv_astro or re.search(r"velocity|capture|trajectory|stellar encounter|planetary|transit|debris disk|kinematic", text)):
        small_body_context = True
    # "Cometary" also describes gas-cloud morphology, not a small body.
    # New cross-category class queries must not admit those by astronomy alone.
    content = f"{title} {abstract}"
    morphological_cometary = re.search(
        r"\bcometary(?:[- ]like)?\s+(?:globules?|(?:ultra[- ]?compact\s+)?h\s*ii|uchii|nebulae?|(?:molecular\s+)?clouds?|morpholog|starburst|filaments?|knots?)", content)
    explicit_body = re.search(r"\b(?:exo)?comets?\b|\boort\b|\b(?:centaurs?|damocloids?)\b", content)
    if morphological_cometary and not (explicit_body or designation or alias_anchor):
        return False, -30, ["cometary仅描述星云/星系气体形态，未绑定彗星小天体"]

    if designation and not (small_body_context or astro_journal or arxiv_astro):
        return False, -20, ["编号形态未绑定天文/太阳系小天体语境"]

    score = 0
    if chinese or paired_activity:
        score += 6
        reasons.append("中文小天体类别" if chinese else "小行星活动与释尘语境")
    if re.search(r"\b(?:exocomets?|exocometary|sungrazers?|sungrazing|damocloids?)\b",title) and not non_astro_hits:
        score += 5
        reasons.append("专属小天体类别")
    if alias_anchor:
        score += 6
        reasons.append(f"小天体别名补漏：{aliases[0]}")
    if centaur_anchor:
        score += 5
        reasons.append("半人马/达摩克型小天体类别；非Centaurus恒星或星系")
    if designation:
        score += 6
        reasons.append("含彗星/星际天体规范编号")
    multiword_categories = [term for term in category_hits if " " in term or "-" in term]
    if multiword_categories:
        score += 5
        reasons.append(f"类别短语：{multiword_categories[0]}")
    if re.search(r"\b(?:exo)?comets?\b|\bcometary\b", title):
        score += 4
        reasons.append("题名明确出现 comet/cometary")
    elif re.search(r"\b(?:exo)?comets?\b|\bcometary\b", abstract):
        score += 2
        reasons.append("摘要明确出现 comet/cometary")
    if astro_context or astro_journal or arxiv_astro:
        score += 2
        reasons.append("天文/行星科学语境")
    if topic_hits:
        score += 1
        reasons.append(f"研究主题：{topic_hits[0]}")
    if non_astro_hits and not (designation or astro_journal or arxiv_astro):
        score -= 8
        reasons.append(f"非天文同名语境：{non_astro_hits[0]}")

    # A topic by itself is never sufficient. Broad protection requires a class
    # term or a numbered object plus an astronomical context signal.
    generic_interstellar = {"interstellar object", "interstellar visitor"}
    only_generic_interstellar = bool(category_hits) and set(category_hits).issubset(generic_interstellar)
    if only_generic_interstellar and not (designation or small_body_context):
        return False, score, reasons + ["interstellar object 未绑定太阳系小天体语境"]

    has_class_anchor = bool(category_hits or designation or alias_anchor or centaur_anchor or paired_activity or chinese)
    relevant = has_class_anchor and score >= 5
    return relevant, score, reasons


def has_relevance(paper: dict) -> bool:
    relevant, score, reasons = relevance_assessment(paper)
    paper["relevanceScore"] = score
    paper["relevanceReasons"] = reasons
    text = paper_search_text(paper)
    edge_hit = any(term.lower() in text for term in EDGE_TERMS)
    interstellar_designation = bool(
        re.search(r"\b\d{1,3}I(?:/|\b)", paper.get("title", ""))
    )
    interstellar_anchor = interstellar_designation or any(
        term in text
        for term in ["interstellar comet", "interstellar object", "interstellar asteroid", "interstellar visitor"]
    )
    if edge_hit and not interstellar_anchor:
        paper["relevanceReasons"].append("争议主题未绑定星际天体，排除")
        return False
    designation_hit = has_numbered_small_body(
        paper.get("title", ""), paper.get("sourceAbstract", "")
    )
    category_hit = bool(matching_terms(text, CATEGORY_TERMS) or designation_hit or object_alias_hits(text))
    topic_hit = bool(matching_terms(text, TOPIC_TERMS))
    routes = paper.setdefault("discoveryRoutes", [])
    if category_hit and topic_hit:
        append_unique(routes, ["category-topic"])
    elif category_hit:
        append_unique(routes, ["category-broad"])
    if designation_hit and "designation-sweep" in routes:
        append_unique(routes, ["designation-protection"])
    if object_alias_hits(text):
        append_unique(routes, ["object-alias-supplement"])
    return relevant


def category_for(paper: dict) -> tuple[str, str]:
    text = paper_search_text(paper)
    if (
        "星际天体" in text or "星际彗星" in text or "oumuamua" in text
        or "interstellar comet" in text
        or "interstellar object" in text
        or "interstellar asteroid" in text
        or "interstellar visitor" in text
        or re.search(r"\b\d{1,3}i(?:/|\b)", text)
    ):
        return "interstellar", "星际彗星 / 星际天体"
    if (re.search(r"main[ -]belt comet|active (?:main[ -]belt )?(?:asteroid|minor planet)|活[跃动]小行星|主带彗星|dark comet|rock comet", text)
            or re.search(r"\b(?:phaethon|gault|scheila|elst-pizarro|(?:133|238|288|311|331)p)\b", text)
            or ("asteroid" in text and any("小行星活动" in reason for reason in paper.get("relevanceReasons", [])))):
        return "mainbelt", "主带彗星 / 活跃小行星"
    method_anchors = [
        "comet interceptor",
        "rendezvous",
        "mission concept",
        "trajectory design",
        "guidance, navigation",
        "software",
        "pipeline",
        "instrument onboard",
        "lidar",
    ]
    if any(term in text for term in method_anchors):
        return "method", "任务与方法"
    if "oort cloud" in text or "long-period" in text or "long period" in text or "dynamically new" in text:
        return "core", "长周期彗星 / Oort 云"
    if "jupiter-family" in text or re.search(r"\bjfc\b", text):
        return "core", "木星族彗星"
    if "半人马" in text or re.search(r"\bcentaurs?\b",text) and "active centaur" not in text:
        return "core", "半人马小天体"
    if "halley" in text:
        return "core", "哈雷型彗星"
    if "active centaur" in text or "centaur comet" in text or "活跃半人马" in text:
        return "core", "活跃半人马"
    if re.search(r"\b\d{1,4}p(?:/|\b)", text) or "periodic comet" in text:
        return "core", "周期彗星"
    return "core", "彗星科学"


def tags_for(paper: dict, category: str) -> list[str]:
    text = f"{paper.get('title', '')} {paper.get('sourceAbstract', '')}".lower()
    tags: list[str] = []
    comet_names = sorted(set(re.findall(r"\bC/\d{4}\s+[A-Z0-9]+(?:\s*\([^)]+\))?", paper.get("title", "") + " " + paper.get("sourceAbstract", ""))))
    tags.extend(comet_names[:3])
    if re.search(r"\b\d{1,3}i(?:/|\b)", text) or "interstellar object" in text or "interstellar asteroid" in text:
        tags.append("星际彗星")
    if "main-belt comet" in text or "active asteroid" in text:
        tags.append("主带彗星")
    if "periodic comet" in text:
        tags.append("周期彗星")
    if "jupiter-family comet" in text or re.search(r"\bjfc\b", text):
        tags.append("JFC")
    if "halley-type comet" in text:
        tags.append("哈雷型彗星")
    if "centaur comet" in text or "active centaur" in text:
        tags.append("半人马")
    if "long-period" in text or "long period" in text:
        tags.append("长周期彗星")
    if "oort cloud" in text or "dynamically new" in text:
        tags.append("Oort 云")
    if "outburst" in text:
        tags.append("爆发")
    if "fragmentation" in text or "disintegration" in text:
        tags.append("碎裂")
    if "non-gravitational" in text or "nongravitational" in text:
        tags.append("非引力加速度")
    if "volatile" in text or "water production" in text or "oh production" in text:
        tags.append("挥发物")
    if "dust" in text:
        tags.append("尘埃")
    if "ion tail" in text:
        tags.append("离子尾")
    if "spectros" in text:
        tags.append("光谱")
    if "polar" in text:
        tags.append("偏振")
    if "photometr" in text:
        tags.append("测光")
    if "finson" in text or "probstein" in text:
        tags.append("Finson-Probstein")
    if "comet interceptor" in text:
        tags.append("Comet Interceptor")
    if "technosignature" in text:
        tags.append("technosignature")
    if "loeb scale" in text or "alien technology" in text:
        tags.append("争议假说")
    if not tags:
        tags.append({"method": "工具方法", "mainbelt": "主带彗星", "interstellar": "星际彗星"}.get(category, "长周期彗星"))
    return list(dict.fromkeys(tags))[:8]


def timezone_for(name: str) -> dt.tzinfo:
    # Python on Windows often has no IANA timezone database. The daily
    # default is current Shanghai civil time. Historical weeks use dates.
    try:
        return ZoneInfo(name)
    except ZoneInfoNotFoundError as exc:
        if name == DEFAULT_TIMEZONE:
            return dt.timezone(dt.timedelta(hours=8))
        if name in {"UTC", "Etc/UTC"}:
            return dt.timezone.utc
        raise ValueError("时区不可用。可选 UTC 或安装 tzdata 后重试") from exc


def week_range(args: argparse.Namespace) -> tuple[dt.date, dt.date]:
    if args.start or args.end:
        if not (args.start and args.end):
            raise ValueError("请同时指定 --start 和 --end")
        start, end = dt.date.fromisoformat(args.start), dt.date.fromisoformat(args.end)
        if start > end or report_id_for(start) != report_id_for(end):
            raise ValueError("请指定同一个 ISO 周内的起止日期，周一至周日")
        return start, end
    if args.weeks_back < 0:
        raise ValueError("--weeks-back 不能为负数")
    tz = timezone_for(args.timezone)
    run_date = dt.date.fromisoformat(args.run_date) if args.run_date else dt.datetime.now(tz).date()
    this_monday = run_date - dt.timedelta(days=run_date.weekday())
    start = this_monday - dt.timedelta(weeks=args.weeks_back)
    end = start + dt.timedelta(days=6)
    return start, end


def report_id_for(start: dt.date) -> str:
    iso = start.isocalendar()
    return f"{iso.year}-w{iso.week:02d}"


def report_label_for(start: dt.date) -> str:
    iso = start.isocalendar()
    return f"{iso.year}年第{iso.week}周"


def build_report(
    start: dt.date,
    end: dt.date,
    papers: list[dict],
    status: list[str],
    audit: dict | None = None,
) -> dict:
    articles = sorted(papers, key=lambda item: item.get("date", ""), reverse=True)

    return {
        "id": report_id_for(start),
        "label": report_label_for(start),
        "dateRange": f"{start.isoformat()} 至 {end.isoformat()}",
        "subtitle": "按已核实的首发、出版与通报日期归周",
        "sourceNote": "；".join(status) if status else "检索完成。",
        "searchAudit": audit or {},
        "stats": report_stats(articles),
        "articles": articles,
    }


def report_stats(articles: list[dict]) -> list[list[str]]:
    """Return the display statistics without changing any article content."""
    long_count = sum(1 for item in articles if item.get("category") == "core")
    interstellar_count = sum(1 for item in articles if item.get("category") == "interstellar")
    mainbelt_count = sum(1 for item in articles if item.get("category") == "mainbelt")
    method_count = sum(1 for item in articles if item.get("category") == "method")
    arxiv_only_count = sum(
        1
        for item in articles
        if "arXiv" in item.get("sources", [item.get("source", "")]) and not item.get("doi")
    )
    return [
        [str(len(articles)), "条相关文献" if any(a.get("publicationType") in {"circular", "telegram", "conference-report", "conference-abstract", "meeting-report"} for a in articles) else "篇相关论文"],
        [str(long_count), "彗星/Oort 云"],
        [str(interstellar_count), "星际彗星"],
        [str(mainbelt_count), "主带/活跃小天体"],
        [str(method_count), "方法工具"],
        [str(arxiv_only_count), "arXiv-only"],
    ]


def load_reports(path: Path = DATA_PATH) -> list[dict]:
    if not path.exists():
        return []
    return json.loads(path.read_text(encoding="utf-8"))


def save_reports(reports: list[dict], path: Path | None = None, *,
                 backup_label: str = "周报写入前") -> int | None:
    """Checkpoint the production library before replacing its source, never a scratch export."""
    path = DATA_PATH if path is None else path
    version = None
    if path.absolute() == DATA_PATH.absolute() and path.exists():
        version = library_backups.checkpoint(ROOT, backup_label)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        tmp.write_bytes((json.dumps(reports, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)
    return version


def write_reports_js(reports: list[dict], path: Path = REPORTS_JS_PATH) -> None:
    # Publish the whole file in one rename so a live reader never sees partial JS.
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        tmp.write_bytes(("window.COMET_REPORTS = " + json.dumps(reports, ensure_ascii=False, indent=2) + ";\n").encode("utf-8"))
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def merge_report(existing: list[dict], report: dict) -> list[dict]:
    merged = [item for item in existing if item.get("id") != report.get("id")]
    merged.append(report)
    merged.sort(key=lambda item: item.get("dateRange", ""), reverse=True)
    return merged


def supplement_report(
    existing_report: dict,
    reviewed_week_events: list[dict],
    status: list[str],
    audit: dict,
) -> dict:
    """Safely add a re-search result to an existing week without replacing its baseline.

    A historical re-search is inherently incomplete when a public source has a gap.
    Therefore this function starts from the published report and only merges metadata
    into an existing article or appends a fully reviewed new article.  It deliberately
    never constructs the week from the latest source response alone.
    """
    updated = copy.deepcopy(existing_report)
    articles = updated.setdefault("articles", [])
    added = 0
    metadata_updates = 0
    for incoming in reviewed_week_events:
        match = find_article_match(incoming, [{"articles": articles}])
        if match:
            _, article = match
            before = copy.deepcopy(article)
            backfill_history_entry(article, incoming)
            if article != before:
                metadata_updates += 1
            continue
        # Reviewed entries are validated before merging.
        articles.append(copy.deepcopy(incoming))
        added += 1

    # Matching above only applies to incoming rows. Never collapse historic cards on rerun.
    updated["articles"] = articles
    updated["stats"] = report_stats(updated["articles"])
    supplement_audit = {
        "checkedAt": dt.datetime.now(timezone_for(DEFAULT_TIMEZONE)).isoformat(timespec="seconds"),
        "candidatesAfterHistoryDiff": len(reviewed_week_events),
        "addedArticles": added,
        "metadataUpdates": metadata_updates,
        "sourceAudit": audit,
    }
    search_audit = updated.setdefault("searchAudit", {})
    search_audit.setdefault("supplementAudits", []).append(supplement_audit)
    window = audit.get("dateRange")
    if updated.get("partialWeek") and isinstance(window, dict) and window.get("end"):
        monday = report_start_date(updated)
        end = dt.date.fromisoformat(window["end"])
        if (monday and window.get("start") == monday.isoformat()
                and updated["dateRange"][-10:] < end.isoformat()
                and end <= monday + dt.timedelta(days=6)):
            updated["dateRange"] = f"{monday} 至 {end}"
            updated["partialWeek"] = end.weekday() != 6
            updated["subtitle"] = ("本周进行中" if updated["partialWeek"] else "周一至周日") + " · 保留本周已核实的文献和发表事件"
            search_audit.setdefault("initialDateRange", search_audit.get("dateRange"))
            search_audit["dateRange"] = window.copy()
            search_audit.pop("screeningSummary", None)
    note = (
        f"补漏复核：候选 {len(reviewed_week_events)} 篇，新增 {added} 篇，"
        f"元数据回填 {metadata_updates} 篇；原有条目均保留。"
    )
    updated["sourceNote"] = "；".join(
        part for part in [updated.get("sourceNote", ""), *status, note] if part
    )
    return updated


def report_start_date(report: dict) -> dt.date | None:
    match = re.match(r"^(\d{4}-\d{2}-\d{2})", report.get("dateRange", ""))
    return dt.date.fromisoformat(match.group(1)) if match else None


def reports_before(reports: list[dict], start: dt.date) -> list[dict]:
    return [report for report in reports if report_start_date(report) and report_start_date(report) < start]


def find_article_match(paper: dict, reports: list[dict]) -> tuple[dict, dict] | None:
    for report in reports:
        for article in report.get("articles", []):
            if paper_matches(paper, article):
                return report, article
    return None


def append_event(entry: dict, field: str, event: dict) -> None:
    events = entry.setdefault(field, [])
    if event and event not in events:
        events.append(event)


def backfill_history_entry(article: dict, paper: dict, *, preserve_identity: bool = True) -> None:
    if paper.get("doi") and not article.get("doi"):
        article["doi"] = paper["doi"]
    if not preserve_identity and paper.get("arxivId") and not article.get("arxivId"):
        article["arxivId"] = paper["arxivId"]
    if paper.get("bibcode") and not article.get("bibcode"):
        article["bibcode"] = paper["bibcode"]
    sources = article.setdefault("sources", [article.get("source", "unknown")])
    append_unique(sources, paper.get("sources", [paper.get("source", "unknown")]))
    links = article.setdefault("links", {})
    if archive_id(paper) and not archive_id(article):
        links["arxiv"] = "https://arxiv.org/abs/" + archive_id(paper)
    for key, value in paper.get("links", {}).items():
        if value and (not links.get(key) or key == "arxiv" and "/abs/" in value):
            links[key] = value
    for event in paper.get("sourceEvents", []):
        append_event(article, "publicationHistory", event)
    metadata = paper.get("currentPublicationMetadata") or paper.get("doiMetadata")
    if metadata and paper.get("doi") and normalize_doi(article.get("doi")) == normalize_doi(paper.get("doi")):
        article.setdefault("currentPublicationMetadata", {}).update(copy.deepcopy(metadata))
        if paper.get("publicationType") in {"journal-article", "proceedings-article"}:
            article["publicationType"] = paper["publicationType"]
            if paper.get("journal") and paper["journal"] not in {"arXiv", "Crossref", "NASA ADS"}:
                article["journal"] = paper["journal"]


def historical_entry_has_formal_publication(article: dict) -> bool:
    # Publication metadata on a preprint is not a separate publication card.
    if any(e.get("kind") == "formal" and e.get("date") == article.get("date")
           for e in article.get("sourceEvents", [])):
        return True
    if "arXiv" in article.get("eventType", "") or article.get("source") == "arXiv":
        return False
    return bool(article.get("source") in ("Crossref","DOI") or
                re.search("正式发表|正式上线|正式卷期|期刊上线", article.get("eventType","")))


def resolve_publication_event(paper: dict, start: dt.date) -> dict:
    """Promote only a dated journal event, never a deposited or month-only date."""
    if paper.get("publicationType") not in {"journal-article","proceedings-article"} or not paper.get("doi"):
        return paper
    meta = paper.get("doiMetadata", {})
    online = meta.get("published-online") or {}
    day = online.get("date", "")
    if online.get("precision") != "day" or not start.isoformat() <= day <= (start+dt.timedelta(days=6)).isoformat():
        return paper
    item = copy.deepcopy(paper)
    item.update(date=day, datePrecision="day", eventType="DOI正式上线",
                currentPublicationMetadata=meta, source="Crossref")
    append_unique(item.setdefault("sources",[paper.get("source")]), ["Crossref"])
    append_event(item,"sourceEvents",dict(kind="formal",type="DOI正式上线",date=day,
                 field="published-online",precision="day",doi=item["doi"]))
    return item


def formal_event_from_history(article: dict, paper: dict, historical_report: dict) -> dict:
    event_article = copy.deepcopy(article)
    event_article["date"] = paper.get("date", event_article.get("date", ""))
    event_article["datePrecision"] = paper.get("datePrecision", "day")
    event_article["eventType"] = paper.get("eventType", "DOI正式发表")
    event_article["source"] = paper.get("source", "Crossref")
    for field in [
        "doi",
        "publicationType",
        "currentPublicationMetadata",
        "journal",
        "sourceAbstract",
        "publicationEvents",
        "sourceEvents",
        "discoveryRoutes",
        "matchedQueries",
        "relevanceScore",
        "relevanceReasons",
    ]:
        if paper.get(field):
            event_article[field] = copy.deepcopy(paper[field])
    event_article["sources"] = list(dict.fromkeys(article.get("sources", []) + paper.get("sources", [])))
    event_article["links"] = {**article.get("links", {}), **{k: v for k, v in paper.get("links", {}).items() if v}}
    tags = list(article.get("tags", []))
    append_unique(tags, [paper.get("eventType", "DOI正式发表")])
    event_article["tags"] = tags[:10]
    prefix = (
        f"该论文此前已在 {historical_report.get('id', '历史周次')} 收录；"
        f"本周出现 {paper.get('eventType', 'DOI正式发表')} 记录并补入 DOI/期刊元数据。"
    )
    if not event_article.get("summary", "").startswith("该论文此前已在"):
        event_article["summary"] = prefix + event_article.get("summary", "")
    return event_article


def reuse_current_curated_content(paper: dict, current_report: dict | None) -> dict:
    if not current_report:
        return paper
    match = find_article_match(paper, [current_report])
    if not match:
        return paper
    _, article = match
    for field in ["zhTitle", "abstract", "summary", "innovation", "tags", "category", "categoryLabel"]:
        if article.get(field):
            paper[field] = copy.deepcopy(article[field])
    return paper


def prepare_week_events(
    candidates: list[dict],
    reports: list[dict],
    start: dt.date,
    *,
    preserve_identity: bool = False,
) -> tuple[list[dict], dict]:
    current_id = report_id_for(start)
    current_report = next((report for report in reports if report.get("id") == current_id), None)
    prior_reports = reports_before(reports, start)
    selected: list[dict] = []
    audit = {"newRecords": 0, "formalPublicationEvents": 0, "historyBackfills": 0}
    for raw in candidates:
        if raw.get("unverifiedDoi"):
            audit.setdefault("pendingIdentity", []).append({"title":raw["title"],"doi":raw["unverifiedDoi"]})
            continue
        candidate = resolve_publication_event(raw, start)
        day = candidate.get("date", "")
        if (candidate.get("datePrecision", "day") != "day" or
                not re.fullmatch(r"\d{4}-\d{2}-\d{2}",day) or
                not start.isoformat() <= day <= (start+dt.timedelta(days=6)).isoformat()):
            audit.setdefault("pendingDates", []).append({"title":candidate.get("title"),"date":day})
            continue
        if (candidate.get("eventType") == "arXiv更新" or
                (candidate.get("source") == "arXiv" and candidate.get("submittedDate") and candidate["submittedDate"] < start.isoformat())):
            audit.setdefault("revisionOnly", []).append({"arxivId":candidate.get("arxivId"),"date":day,
                                                        "submittedDate":candidate.get("submittedDate")})
            continue
        current_match = find_article_match(candidate, [current_report]) if current_report else None
        candidate = reuse_current_curated_content(candidate, current_report)
        if current_match:
            selected.append(candidate)
            audit.setdefault("retainedCurrentRecords", 0)
            audit["retainedCurrentRecords"] += 1
            continue
        history_match = find_article_match(candidate, prior_reports)
        formal_now = any(event.get("kind") == "formal" for event in candidate.get("sourceEvents", []))
        if not history_match:
            selected.append(candidate)
            audit["newRecords"] += 1
            continue
        historical_report, historical_article = history_match
        had_formal = historical_entry_has_formal_publication(historical_article)
        if formal_now and not had_formal:
            had_formal = any(historical_entry_has_formal_publication(a) and paper_matches(a,candidate)
                             for w in prior_reports for a in w["articles"])
        backfill_history_entry(historical_article, candidate, preserve_identity=preserve_identity)
        historical_report["stats"] = report_stats(historical_report["articles"])
        audit["historyBackfills"] += 1
        if formal_now and not had_formal:
            selected.append(formal_event_from_history(historical_article, candidate, historical_report))
            audit["formalPublicationEvents"] += 1
        # A later arXiv upload of an already formally published paper is only a
        # metadata backfill; it is not repeated as a new weekly article.
    selected = dedupe_papers(selected)
    # Previously recorded publication dates should be surfaced even if the
    # preprint was not revised this week and the online searches missed it.
    present = [dict(articles=(current_report or {}).get("articles", []) + selected)]
    seen = set()
    for previous in prior_reports:
        for old in previous["articles"]:
            meta = old.get("currentPublicationMetadata") or old.get("doiMetadata") or {}
            entry = meta.get("published-online") or {}
            date = entry.get("date", "")
            doi = normalize_doi(old.get("doi"))
            if not doi or doi in seen or entry.get("precision") != "day" or not re.fullmatch(r"\d{4}-\d{2}-\d{2}",date):
                continue
            try:
                day = dt.date.fromisoformat(date)
            except ValueError:
                continue
            if not start <= day <= start + dt.timedelta(days=6):
                continue
            if historical_entry_has_formal_publication(old) or find_article_match(old, present):
                continue
            if any(historical_entry_has_formal_publication(p) and paper_matches(p,old)
                   for w in prior_reports for p in w["articles"]):
                continue
            seen.add(doi)
            audit.setdefault("publicationLeads", []).append(dict(doi=doi, title=old["title"],
                firstWeek=previous["id"], onlineDate=date, arxivId=archive_id(old)))
    return selected, audit


def registry_supplement(start, end, status, audit, max_pages=5):
    """Look up candidate arXiv deposits independently of the Atom API.

    DataCite registration/creation dates are not submission dates. These rows
    are only leads: the abstract and the arXiv version history still need review.
    """
    terms = [
        "comet", "comets", "cometary", "exocomet", "exocomets", "Kreutz",
        "active asteroid", "active asteroids", "main belt comet", "active main belt",
        "asteroid activity", "Oort cloud", "interstellar object", "interstellar objects",
        "centaur", "centaurs", "sungrazer", "sungrazing", "Phaethon", "Chiron",
        "Chariklo", "Echeclus", "Oumuamua", "Borisov", "Gault",
    ]
    expr = " OR ".join(f'"{x}"' for x in terms)
    query = f"prefix:10.48550 AND publicationYear:[{start.year} TO {end.year}] AND titles.title:({expr})"
    receipt = audit["registrySupplement"] = dict(query=query, pagesRead=0, complete=False,
        candidates=[], undated=[], errors=[], source="DataCite / arXiv")
    seen = set()
    for page in range(1, max_pages+1):
        url = "https://api.datacite.org/dois?" + urllib.parse.urlencode({
            "query":query, "page[size]":250, "page[number]":page, "sort":"-published",
            "fields[dois]":"doi,titles,dates,publicationYear"})
        try:
            data = request_json_retry(url, attempts=1)
            total = int(data["meta"]["total"])
            rows = data["data"]
            if not isinstance(rows, list):
                raise ValueError("invalid DataCite response")
        except (KeyError, RuntimeError, TypeError, ValueError) as exc:
            receipt["errors"].append(str(exc))
            break
        before = len(seen)
        receipt.update(total=total, pagesRead=page)
        for row in rows:
            aid = row.get("id","").lower().removeprefix("10.48550/arxiv.")
            if aid in seen or not re.fullmatch(r"(?:[a-z.-]+/\d{7}|\d{4}\.\d{4,5})",aid):
                continue
            seen.add(aid)
            meta = row.get("attributes") or {}
            dates = [x["date"][:10] for x in meta.get("dates",[]) if
                     x.get("dateType") == "Submitted" and x.get("dateInformation") in (None,"","v1")
                     and re.fullmatch(r"\d{4}-\d{2}-\d{2}(?:T.*)?", x.get("date") or "")]
            title = clean_text((meta.get("titles") or [{}])[0].get("title"))
            lead = dict(arxivId=aid, title=title, url="https://arxiv.org/abs/"+aid)
            if len(set(dates)) != 1:
                receipt["undated"].append(lead)
            elif start.isoformat() <= dates[0] <= end.isoformat():
                receipt["candidates"].append(dict(lead, submittedDate=dates[0]))
        if len(seen) == total:
            receipt["complete"] = True
            break
        if len(seen) == before or page*250 >= total:
            break
        time.sleep(1)
    receipt["uniqueRead"] = len(seen)
    progress = "已读取全部返回页" if receipt["complete"] else "检索未完成，空结果不代表没有文献"
    status.append(f"DataCite 独立核对 arXiv 的提交日，{progress}。本周 {len(receipt['candidates'])} 条题名线索待核读，未自动入库。")


def is_historical(end: dt.date) -> bool:
    return end < dt.datetime.now(timezone_for(DEFAULT_TIMEZONE)).date() - dt.timedelta(days=21)


def collect_papers(
    start: dt.date,
    end: dt.date,
    limit: int,
    status: list[str],
    historical: bool = False,
) -> tuple[list[dict], dict]:
    audit: dict = {
        "dateRange": {"start": start.isoformat(), "end": end.isoformat()},
        "queryPolicy": {
            "primary": "arXiv and NASA ADS keyword search; no fixed object-name watchlist",
            "crossref": "DOI metadata verification only; not a broad discovery source",
            "broadProtection": "category match without a topic match remains eligible",
            "designationProtection": "weekly astronomy-category sweep recovers bare designations such as 67P, 28P and 3I",
        },
    }
    papers: list[dict] = []
    print("[1/2] 正在检索 arXiv 关键词与 astro-ph.EP 类别……", flush=True)
    if historical:
        papers.extend(fetch_arxiv_historical_submissions(start, end, status, audit=audit))
        audit["arxiv"]["revisionCoverage"] = "historical-first-submissions-only"
    else:
        papers.extend(fetch_arxiv(start, end, limit, status, audit=audit))
    if any(audit.get("arxiv", {}).get(key) for key in
           ("failedQueries", "incompleteHistoricalCoverage", "incompleteQueries")):
        audit["coverageStatus"] = "partial-sources"
    print("[2/2] 正在检索 NASA ADS 天文学文献……", flush=True)
    papers.extend(fetch_ads(start, end, limit, status, audit=audit))
    if any(audit.get("ads", {}).get(key) for key in ("unavailable", "failedQueries", "incompleteQueries", "dateUnresolvedRecords")):
        audit["coverageStatus"] = "partial-sources"
    if audit.get("coverageStatus") == "partial-sources":
        registry_supplement(start, end, status, audit)
    print("[合并] 正在按 DOI、arXiv 基础编号与规范化题名去重并做语境筛选……", flush=True)
    # A shared but incorrect DOI can otherwise erase a distinct preprint
    # before its title can be checked against the registry.
    verify_candidate_dois([p for p in papers if p.get("doi") and relevance_assessment(p)[0]], status, audit)
    unique = dedupe_papers(papers)
    relevant = [paper for paper in unique if has_relevance(paper)]
    for lead in audit.get("registrySupplement",{}).get("candidates", []):
        lead["alsoInPrimary"] = any(archive_id(p) == lead["arxivId"] for p in relevant)
    audit["deduplicatedCandidates"] = len(unique)
    audit["relevantCandidates"] = len(relevant)
    audit["routeCounts"] = {
        route: sum(route in paper.get("discoveryRoutes", []) for paper in relevant)
        for route in ["category-topic", "category-broad", "designation-protection"]
    }
    status.append(
        f"arXiv/ADS 合并去重后 {len(unique)} 条，语境评分确认相关 {len(relevant)} 条；"
        f"类别+主题 {audit['routeCounts']['category-topic']}，"
        f"类别广搜保护 {audit['routeCounts']['category-broad']}，"
        f"无名单编号保护 {audit['routeCounts']['designation-protection']}。"
    )
    return relevant, audit


def collect_command(args: argparse.Namespace) -> int:
    """Export an auditable candidate set without modifying the weekly reports."""
    start, end = week_range(args)
    if args.limit < 1:
        raise ValueError("--limit 必须大于零")
    # Keep research drafts outside all published source directories. Refuse
    # accidental replacement of previously curated drafts, even via symlinks.
    output = Path(args.output).expanduser() if args.output else ROOT / "drafts" / f"{start}_{end}.json"
    if output.suffix.lower() != ".json" or output.exists() or output.is_symlink():
        raise ValueError("请指定尚不存在的候选 JSON 文件")
    output = output.resolve()
    if any((ROOT / folder) in output.parents for folder in ("data", ".git", ".library-backups")):
        raise ValueError("候选文件不能写入数据源、Git 或备份目录")
    status: list[str] = []
    candidates, audit = collect_papers(start, end, args.limit, status, historical=is_historical(end))
    reports = load_reports()
    preview_reports = copy.deepcopy(reports)
    week_events, event_audit = prepare_week_events(candidates, preview_reports, start - dt.timedelta(days=start.weekday()))
    audit["historyComparison"] = event_audit
    payload = {
        "dateRange": {"start": start.isoformat(), "end": end.isoformat()},
        "status": status,
        "audit": audit,
        "relevantCandidates": candidates,
        "weekEventsAfterHistoryDiff": week_events,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    # Some Crossref records expose a parsed ``date`` object in their metadata.
    # Candidate export is an audit boundary, so normalize that rare value here
    # instead of losing an otherwise successful weekly search.
    with output.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(payload, stream, ensure_ascii=False, indent=2, default=str)
        stream.write("\n")
    print(f"已导出 {len(candidates)} 条候选，含历史对照后的 {len(week_events)} 项周事件。文件位于 {output}")
    if audit.get("coverageStatus") == "partial-sources":
        print("部分来源未完成。请查看 JSON 中的 audit 和 status，空结果不能证明没有文献。")
    return 0


def publish(reports: list[dict] | None = None) -> None:
    """Build as a single transaction. Preserve previous exports if validation fails."""
    import library_catalog, lunar, theses
    targets = [REPORTS_JS_PATH, lunar.OUTPUT, theses.OUTPUT, *library_catalog.targets(ROOT)]
    if reports is not None:
        targets.insert(0, DATA_PATH)
    backups = []
    with tempfile.TemporaryDirectory(prefix=".build-", dir=ROOT) as name:
        for path in targets:
            if path.is_symlink():
                raise ValueError(f"拒绝替换符号链接 {path}")
            previous = None
            if path.exists():
                previous = shutil.copy2(path, Path(name) / path.name)
            backups.append((path, previous))
        try:
            if reports is not None:
                save_reports(reports, backup_label="导入前")
            theses.build()
            lunar.build()
            write_reports_js(load_reports())
            library_catalog.build()
            if validate_command(None):
                raise ValueError("构建校验失败")
            library_backups.checkpoint(ROOT, "构建完成")
        except BaseException:
            for path, previous in reversed(backups):
                if previous is None:
                    path.unlink(missing_ok=True)
                elif not path.is_file() or path.read_bytes() != previous.read_bytes():
                    os.replace(previous, path)
            raise


def build_command(_: argparse.Namespace) -> int:
    publish()
    return 0


def validate_command(_: argparse.Namespace) -> int:
    import lunar, theses, library_catalog
    theses.build(check=True)
    lunar.build(check=True)
    library_catalog.build(check=True)
    reports = load_reports()
    errors: list[str] = []
    expected = "window.COMET_REPORTS = " + json.dumps(reports, ensure_ascii=False, indent=2) + ";\n"
    if not REPORTS_JS_PATH.is_file() or REPORTS_JS_PATH.read_text(encoding="utf-8") != expected:
        errors.append("彗星周报数据与网页不一致，请重新构建")
    for report in reports:
        for field in ["id", "label", "dateRange", "stats", "articles"]:
            if field not in report:
                errors.append(f"{report.get('id', 'unknown')} 缺少 {field}")
        for article in report.get("articles", []):
            for field in ["title", "zhTitle", "abstract", "summary", "innovation", "links"]:
                if field not in article:
                    errors.append(f"{report.get('id')} / {article.get('title', 'unknown')} 缺少 {field}")
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"数据校验通过：{len(reports)} 期周报")
    return 0


def import_week_command(args: argparse.Namespace) -> int:
    from tools.reviewed import import_week
    return import_week(args.input, args.apply)


def make_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="彗星、星际天体与活跃小天体文献周报机器人")
    subparsers = parser.add_subparsers(dest="command", required=True)

    collect = subparsers.add_parser("collect", help="只检索和导出候选审计，不修改正式周报")
    collect.add_argument("--start", help="检索开始日期，YYYY-MM-DD")
    collect.add_argument("--end", help="检索结束日期，YYYY-MM-DD")
    collect.add_argument("--run-date", help="用于计算上一周的运行日期，YYYY-MM-DD")
    collect.add_argument("--weeks-back", type=int, default=1, help="相对运行日期向前第几周，默认 1")
    collect.add_argument("--timezone", default=DEFAULT_TIMEZONE, help="运行日期时区，默认 Asia/Shanghai")
    collect.add_argument("--limit", type=int, default=100, help="分页大小基数，不限制最终候选总数")
    collect.add_argument("--output", help="不存在的 JSON 路径，默认保存在 drafts/")
    collect.set_defaults(func=collect_command)

    reviewed = subparsers.add_parser("import-week", help="预览已核读的单周记录。加 --apply 才会入库")
    reviewed.add_argument("--input", type=Path, required=True, help="核读后的 JSON，格式见 docs/engine.md")
    reviewed.add_argument("--apply", action="store_true", help="合并、构建并校验")
    reviewed.set_defaults(func=import_week_command)

    build = subparsers.add_parser("build", help="生成各专题数据与本机统一目录")
    build.set_defaults(func=build_command)

    validate = subparsers.add_parser("validate", help="校验周报数据结构")
    validate.set_defaults(func=validate_command)

    library_backups.configure(subparsers.add_parser("backup", help="本机增量备份、恢复和缓存维护"), ROOT)
    return parser


def main() -> int:
    parser = make_parser()
    args = parser.parse_args()
    write = (args.command == "build" or
             args.command == "import-week" and args.apply or
             args.command == "backup" and (args.action == "create" or
             args.action == "maintain" and not args.dry_run))
    try:
        if write:
            from tools.write_lock import exclusive_writer
            with exclusive_writer(ROOT):
                return args.func(args)
        return args.func(args)
    except (ValueError, RuntimeError, OSError, sqlite3.Error) as exc:
        print(f"操作未完成，{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    # Redirected Windows output can use a legacy ANSI encoding, including
    # under continuous integration. Keep logs and diagnostics Unicode-safe.
    for stream in (sys.stdout, sys.stderr):
        if stream and not stream.isatty() and hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    raise SystemExit(main())
