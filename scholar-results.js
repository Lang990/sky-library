// SPDX-License-Identifier: MIT
// Parse two untrusted metadata formats into plain text. Never load provider markup or provider URLs.
(() => {
  "use strict";
  const list = x => Array.isArray(x) ? x : [];
  const text = x => typeof x === "string" ? x.replace(/\s+/g, " ").trim() : "";
  const number = (v, fallback) => /^\d+$/.test(String(v)) && Number.isSafeInteger(+v) ? +v : fallback;
  const entities = {amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:" ",ndash:"–",mdash:"—",times:"×",minus:"−"};
  // JATS titles and abstracts may include block markup and encoded symbols.
  function plain(v) {
    return text(text(v).replace(/&(#(?:x[\da-f]+|\d+)|[a-z]+);/gi, (all,name) => {
      if (!name.startsWith("#")) return Object.hasOwn(entities,name) ? entities[name] : all;
      const n = /^#x/i.test(name) ? parseInt(name.slice(2),16) : Number(name.slice(1));
      return n>0 && n<=0x10ffff && !(n>=0xd800 && n<=0xdfff) ? String.fromCodePoint(n) : " ";
    }).replace(/<\/?(?:[\w-]+:)?(?:p|title|sec|br|abstract|list-item)\b[^<>]*>/gi, " ")
      .replace(/<\/?[a-z][\w:.-]*(?:\s[^<>]*)?\/?>/gi, ""));
  }
  const first = v => plain(Array.isArray(v) ? v[0] : v);
  function doiKey(raw) {
    const v=text(raw).replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,"").toLowerCase();
    if (!/^10\.\d{4,9}\/[^\s\x00-\x1f<>"\\]+$/.test(v) || v.split("/").some(k=>k===".."||k===".")) return "";
    try {encodeURIComponent(v);} catch {return "";}
    return v;
  }
  function arxivKey(raw) {
    const v=text(raw).replace(/^(?:arxiv:\s*|https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/)/i,"");
    const m=/^([0-9]{4}\.[0-9]{4,5}|[a-z][a-z.\-]*\/[0-9]{7})(?:v\d+)?(?:\.pdf)?$/i.exec(v);
    return m?m[1].toLowerCase():"";
  }
  const doiURL = doi => doi ? "https://doi.org/"+doi.split("/").map(encodeURIComponent).join("/") : "";
  const arxivURL = id => id ? "https://arxiv.org/abs/"+id : "";
  const arxivDOI = doi => /^10\.48550\/arxiv\./i.test(doi) ? arxivKey(doi.slice(15)) : "";
  const correction = v => /^(?:(?:erratum|errata|corrigendum|corrigenda|correction|author correction|publisher correction|retraction)\b|勘误|更正|撤稿)/i.test(v);
  function dateParts(parts) {
    if (!Array.isArray(parts) || !parts.length || parts.length>3 || !parts.every(Number.isInteger)) return "";
    const [y,m=1,d=1]=parts;
    if (y<1000 || y>9999 || m<1 || m>12 || d<1 || d>new Date(Date.UTC(y,m,0)).getUTCDate()) return "";
    return parts.map(n=>String(n).padStart(2,"0")).join("-");
  }
  function atomDate(raw) {
    const m=/^(\d{4}-\d\d-\d\d)(?:T|$)/.exec(raw);
    return m ? dateParts(m[1].split("-").map(Number)) : "";
  }
  const types = new Map(Object.entries({
    "journal-article":"期刊论文","proceedings-article":"会议论文","proceedings":"会议论文集",
    "dissertation":"学位论文","dataset":"数据集","report":"研究报告","posted-content":"发布稿",
    "book-chapter":"书籍章节","monograph":"专著","book":"图书","peer-review":"同行评议记录",
    "reference-entry":"参考条目","component":"附属资料","standard":"标准","journal-issue":"期刊卷期"
  }));
  function crossref(raw,annotate) {
    let m;
    try {m=JSON.parse(raw)?.message;} catch {}
    if (!Array.isArray(m?.items)) throw new Error("Crossref 未返回可用的文献列表。");
    const rows=[];
    for (const item of m.items) {
      const title=first(item?.title) || first(item?.["original-title"]);
      if (!title) continue;
      const doi=doiKey(item.DOI), arxivId=arxivDOI(doi);
      const authors=list(item.author).map(a=>text(a?.name) || [text(a?.given),text(a?.family)].filter(Boolean).join(" ")).filter(Boolean).join(", ");
      const journal=first(item["container-title"])||first(item.institution?.[0]?.name)||first(item.publisher);
      const preprint=item.type==="posted-content" && item.subtype==="preprint";
      const kind=correction(title) ? (/^(retraction|撤稿)/i.test(title)?"撤稿通知":"勘误") :
        preprint ? "预印本" : types.get(item.type)||"文献资料";
      let date="", dateLabel="";
      const fields=[["published-online","在线出版"],["published-print","印刷出版"],["published","出版"],["issued","发行"]];
      if (item.type==="posted-content") fields.unshift(["posted","发布"]);
      for (const [key,label] of fields) {
        date=dateParts(item[key]?.["date-parts"]?.[0]);
        if (date) { dateLabel=item.type==="posted-content"?"发布":label; break; }
      }
      const doiUrl=doiURL(doi), arxivUrl=arxivURL(arxivId);
      rows.push({source:"crossref",sources:["crossref"],title,authors,journal,date,dateLabel,
        submitted:"",published:date,updated:"",doi,arxivId,abstract:plain(item.abstract),kind,
        url:doiUrl||arxivUrl,doiUrl,arxivUrl,journalRef:"",localId:""});
      if (typeof annotate==="function") annotate(rows[rows.length-1],item);
    }
    return {total:number(m["total-results"],m.items.length), rows, scanned:m.items.length};
  }
  function arxiv(raw) {
    const invalid=()=>{throw new Error("arXiv 未返回可用的 Atom 文献列表，请稍后重试。");};
    if (typeof raw!=="string" || /<!\s*(?:DOCTYPE|ENTITY)|<\?xml-stylesheet/i.test(raw)) invalid();
    const root=new DOMParser().parseFromString(raw,"application/xml").documentElement;
    if (root?.localName!=="feed" || root.getElementsByTagName("parsererror").length) invalid();
    const children=(node,name)=>Array.from(node.children).filter(x=>x.localName===name);
    const field=(node,name)=>text(children(node,name)[0]?.textContent);
    const entries=children(root,"entry"), rows=[];
    for(const node of entries) {
      const id=field(node,"id"), title=field(node,"title");
      if (title.toLowerCase()==="error" || id.includes("/api/errors")) throw new Error("arXiv 无法处理此次查询，请调整关键词或日期。");
      const arxivId=arxivKey(id);
      if (!title || !arxivId) continue;
      const doi=doiKey(field(node,"doi")), doiUrl=doiURL(doi), arxivUrl=arxivURL(arxivId);
      const authors=children(node,"author").map(a=>field(a,"name")).filter(Boolean).join(", ");
      const date=atomDate(field(node,"published")), updated=atomDate(field(node,"updated"));
      rows.push({source:"arxiv",sources:["arxiv"],title,authors,journal:"arXiv",date,dateLabel:"首次提交",
        submitted:date,published:"",updated,doi,arxivId,abstract:field(node,"summary"),
        kind:correction(title)?"勘误预印本":"arXiv 预印本",url:arxivUrl,doiUrl,arxivUrl,
        journalRef:field(node,"journal_ref"),localId:""});
    }
    const total=field(root,"totalResults");
    if ((entries.length && !rows.length) || (!entries.length && total==="")) invalid();
    return {total:number(total,entries.length),rows,scanned:entries.length};
  }

  const normalize = value => text(value).normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
  const primary = row => row.publicationType==="erratum" || /勘误|撤稿/.test(row.kind||"") || correction(text(row.title));
  function family(row) {
    if (primary(row)) return "correction";
    if (row.degree || row.publicationType==="dissertation" || row.kind==="学位论文") return "thesis";
    if (row.publicationType==="dataset" || row.kind==="数据集") return "dataset";
    if (row.publicationType==="software" || row.kind==="软件") return "software";
    return "paper";
  }
  function identity(row) {
    const dois=new Set(), arxivs=new Set();
    for (const record of [row,...list(row.events)]) {
      const doi=doiKey(record?.doi), id=arxivKey(record?.arxivId)||arxivKey(record?.arxivBaseId)||arxivDOI(doi);
      if (doi && !arxivDOI(doi)) dois.add(doi);
      if (id) arxivs.add(id);
    }
    const titles=new Set([row.title,row.registryTitle,row.preprintTitle].map(normalize).filter(Boolean));
    return {row,dois,arxivs,titles,group:family(row)};
  }
  function keys(record) {
    return [...Array.from(record.dois,x=>"d:"+x),...Array.from(record.arxivs,x=>"a:"+x),
            ...Array.from(record.titles,x=>"t:"+x)];
  }
  function index(map,record) {
    for (const key of keys(record)) {
      if (!map.has(key)) map.set(key,new Set());
      map.get(key).add(record);
    }
  }
  const common=(a,b)=>Array.from(a).some(v=>b.has(v));
  const clash=(a,b)=>a.size && b.size && !common(a,b);
  function score(a,b) {
    if (a.group!==b.group || clash(a.dois,b.dois) || clash(a.arxivs,b.arxivs)) return 0;
    if (common(a.dois,b.dois) || common(a.arxivs,b.arxivs)) return 2;
    if (!common(a.titles,b.titles)) return 0;
    const length=Math.max(...Array.from(a.titles,v=>v.length));
    // A title alone is unreliable for very short notices. Compare author
    // tokens even when an index represents "Family, Given" in reverse order.
    const tokens=r=>new Set(text(r.authors).split(/[,;，、\s]+/).slice(0,3).map(normalize).filter(s=>s.length>1));
    const left=tokens(a.row), right=tokens(b.row);
    if (clash(left,right) || (!common(left,right) && length<18)) return 0;
    return 1;
  }
  function find(map,entry) {
    const candidates=new Set();
    for (const k of keys(entry)) for (const item of map.get(k)||[]) candidates.add(item);
    let best=0, found=null;
    for (const item of candidates) {
      const confidence=score(entry,item);
      if (confidence>best) {best=confidence;found=item;}
      else if (confidence===best) found=null;
    }
    return found;
  }
  function combine(a,b) {
    const [main,other]=a.source==="crossref"?[a,b]:[b,a];
    const result={...main,sources:[...new Set([...a.sources,...b.sources])]};
    for (const k of ["authors","abstract","submitted","published","updated","journalRef","arxivId","arxivUrl","doi","doiUrl","url"]) {
      result[k]=main[k]||other[k]||"";
    }
    if (a.source==="arxiv" && b.source==="arxiv") {
      result.updated=[a.updated,b.updated].sort().at(-1)||"";
      result.submitted=result.date=[a.date,b.date].filter(Boolean).sort()[0]||"";
    }
    return result;
  }
  // Mutable lookup for an in-memory overlay only. Keep the shared, cached
  // library index immutable when attaching a newly confirmed publication.
  function lookup(works=[]) {
    const map=new Map(), byId=new Map();
    function put(row) {
      const previous=byId.get(row.id);
      if(previous) for(const key of keys(previous)) map.get(key)?.delete(previous);
      const entry=identity(row);
      index(map,entry);
      byId.set(row.id,entry);
    }
    for(const w of works) put(w);
    return {put,match:row=>find(map,identity(row))?.row};
  }
  // Avoid re-indexing thousands of unmodified local records when paging.
  const cache=new WeakMap();
  function merge(rows,works=[]) {
    let library=cache.get(works);
    if (!library || library.length!==works.length) {
      library={map:new Map(),length:works.length};
      for (const w of works) index(library.map,identity(w));
      cache.set(works,library);
    }
    const online=new Map(), grouped=[];
    for (const row of rows) {
      const item=identity({...row,sources:row.sources||[row.source]});
      const match=find(online,item);
      if (match) {
        match.row=combine(match.row,item.row);
        for (const key of ["dois","arxivs","titles"]) for (const val of item[key]) match[key].add(val);
        index(online,match);
      } else {grouped.push(item);index(online,item);}
    }
    return grouped.map(item=>({...item.row,localId:find(library.map,item)?.row.id||""}));
  }
  window.SkyResults=Object.freeze({crossref,arxiv,merge,lookup,plain,doiKey,doiURL,arxivDOI,arxivKey,arxivURL});
})();
