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
  const unique = values => [...new Set(values.filter(Boolean))];
  // These relations identify a version of the same work. Do not treat a
  // reference, supplement, dataset or a correction target as a DOI alias.
  function crossrefRelations(item,doi) {
    const versions=[], ids=[];
    for(const key of ["has-preprint","is-preprint-of","is-identical-to"]) {
      for(const entry of list(item.relation?.[key])) {
        const ref=doiKey(entry?.id), id=arxivDOI(ref)||arxivKey(entry?.id);
        if(id) ids.push(id);
        else if(ref&&ref!==doi) versions.push(ref);
      }
    }
    const result={};
    if(unique(ids).length===1) result.arxivId=ids[0];
    if(versions.length) result.versionDois=unique(versions);
    const targets=list(item["update-to"]).filter(e=>/^(correction|erratum|corrigendum|retraction)$/i.test(text(e?.type)))
      .map(e=>doiKey(e?.DOI)).filter(d=>d&&d!==doi);
    if(unique(targets).length===1) result.correctsDoi=targets[0];
    return result;
  }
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
      const doi=doiKey(item.DOI), relations=crossrefRelations(item,doi), arxivId=arxivDOI(doi)||relations.arxivId||"";
      const authors=list(item.author).map(a=>text(a?.name) || [text(a?.given),text(a?.family)].filter(Boolean).join(" ")).filter(Boolean).join(", ");
      const journal=first(item["container-title"])||first(item.institution?.[0]?.name)||first(item.publisher);
      const preprint=item.type==="posted-content" && item.subtype==="preprint";
      const kind=correction(title)||relations.correctsDoi ? (/^(retraction|撤稿)/i.test(title)?"撤稿通知":"勘误") :
        preprint ? "预印本" : types.get(item.type)||"文献资料";
      let date="", dateLabel="";
      const fields=[["published-online","在线出版"],["published-print","印刷出版"],["published","出版"],["issued","发行"]];
      if (item.type==="posted-content") fields.unshift(["posted","发布"]);
      for (const [key,label] of fields) {
        date=dateParts(item[key]?.["date-parts"]?.[0]);
        if (date) { dateLabel=item.type==="posted-content"?"发布":label; break; }
      }
      const doiUrl=doiURL(doi), arxivUrl=arxivURL(arxivId);
      rows.push({...relations,source:"crossref",sources:["crossref"],title,authors,journal,date,dateLabel,
        submitted:"",published:date,updated:"",doi,arxivId,abstract:plain(item.abstract),kind,
        url:doiUrl||arxivUrl,doiUrl,arxivUrl,journalRef:"",localId:""});
      if (typeof annotate==="function") annotate(rows[rows.length-1],item);
    }
    if (!m.items.length && number(m["total-results"],-1)<0) throw new Error("Crossref 返回空页且未给出有效总数。");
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
  const titleKey = s=>normalize(text(s).replace(/\bnear[-‐‑–\s]earth objects?\b/gi, m=>/s$/i.test(m)?"NEOs":"NEO"));
  const primary = row => row.publicationType==="erratum" || /勘误|撤稿/.test(row.kind||"") || correction(text(row.title));
  const noticeSources=["mpec","cbet","atel"];
  function sourceURL(row) {
    const url=text(row.url);
    if(!/^https:\/\//i.test(url)) return "";
    if(row.source==="lunarweb" && window.SkySpecial?.isLunarURL(url)) return url;
    if(row.source==="theses" && window.SkySpecial?.isThesisURL?.(url)) return url;
    if(noticeSources.includes(row.source)) {
      const id=window.SkyNotices?.noticeId(url);
      if(id && id.toLowerCase().startsWith(row.source+" ") && (!row.noticeId||row.noticeId===id)) return url;
    }
    return "";
  }
  function notice(row) {
    const url=row.links?.original||row.links?.source||row.links?.record||row.url;
    const parsed=url && /minorplanetcenter|cbat\.eps\.harvard|astronomerstelegram/.test(url) && window.SkyNotices?.noticeId(url);
    if(parsed) return normalize(parsed);
    const title=/^(?:MPEC\s+\d{4}-[A-Z]\d+|(?:CBET|ATel)\s*#?\s*\d+)\b/i.exec(text(row.title));
    const mpec=/^10\.48377\/mpec\/(\d{4}-[a-z]\d+)$/i.exec(doiKey(row.doi));
    return normalize(title?.[0]||(mpec?"MPEC "+mpec[1]:""));
  }
  function family(row) {
    if (primary(row)) return "correction";
    if (row.degree || row.publicationType==="dissertation" || row.kind==="学位论文") return "thesis";
    if (row.publicationType==="dataset" || row.kind==="数据集") return "dataset";
    if (row.publicationType==="software" || row.kind==="软件") return "software";
    if (["circular","telegram","bulletin"].includes(row.publicationType)) return "notice";
    if (["conference-abstract","proceedings-article","presentation","poster"].includes(row.publicationType)) return "meeting";
    return "paper";
  }
  function identity(row) {
    const dois=new Set(), arxivs=new Set(), external=new Set();
    for (const record of [row,...list(row.events)]) {
      const doi=doiKey(record?.doi), id=arxivKey(record?.arxivId)||arxivKey(record?.arxivBaseId)||arxivDOI(doi);
      if (doi && !arxivDOI(doi)) dois.add(doi);
      if (id) arxivs.add(id);
    }
    for(const ref of [...list(row.versionDois),row.preprintDoi]) {
      const doi=doiKey(ref);
      if(arxivDOI(doi)) arxivs.add(arxivDOI(doi));
      else if(doi) dois.add(doi);
    }
    const bulletin=notice(row);
    if(bulletin) external.add(bulletin);
    const url=row.links?.source||row.links?.record||row.url;
    const lunarPage=url && window.SkySpecial?.isLunarURL(url);
    if(lunarPage) {
      // ALPO's running list moves to subsequent pages over time.
      external.add(url.includes("alpo-astronomy.org/")?"alpo:"+text(row.date)+":"+titleKey(row.title):url);
    }
    if(url && window.SkySpecial?.isThesisURL?.(url)) external.add(url);
    const titles=new Set([row.title,row.registryTitle,row.preprintTitle,...list(row.versionTitles)].map(titleKey).filter(Boolean));
    const concept=doiKey(row.conceptDoi);
    return {row,dois,arxivs,external,titles,concept,group:bulletin?"notice":lunarPage?"lunarweb":family(row)};
  }
  function keys(record) {
    const out=[...Array.from(record.dois,x=>"d:"+x),...Array.from(record.arxivs,x=>"a:"+x),
      ...Array.from(record.external,x=>"e:"+x),...Array.from(record.titles,x=>"t:"+x)];
    if(record.concept) out.push("d:"+record.concept);
    return out;
  }
  function index(map,record) {
    for (const key of keys(record)) {
      if (!map.has(key)) map.set(key,new Set());
      map.get(key).add(record);
    }
  }
  const common=(a,b)=>Array.from(a).some(v=>b.has(v));
  const clash=(a,b)=>a.size && b.size && !common(a,b);
  const authorTokens=r=>new Set(text(r.authors).split(/[,;，、\s]+/).slice(0,3).map(normalize).filter(s=>s.length>1));
  function score(a,b) {
    if (clash(a.arxivs,b.arxivs)) return 0;
    if (a.group!==b.group) {
      // Citation imports may omit the publication type. Match these across
      // categories only by an explicit identifier, never by the title.
      if(a.row.publicationType==="imported"||b.row.publicationType==="imported")
        return common(a.dois,b.dois)||common(a.arxivs,b.arxivs)?3:0;
      return 0;
    }
    if (common(a.dois,b.dois) || common(a.arxivs,b.arxivs) || common(a.external,b.external)) return 3;
    // A concept DOI can span an entire changing survey. Do not use it as
    // an unconditional alias across different titles or correction notices.
    const concept=(a.concept && (a.concept===b.concept || b.dois.has(a.concept))) || (b.concept && a.dois.has(b.concept));
    if(!common(a.titles,b.titles) || clash(a.external,b.external)) return 0;
    if(concept) return 2;
    if(clash(a.dois,b.dois)) return 0;
    const length=Math.max(...Array.from(a.titles,v=>v.length));
    const left=authorTokens(a.row), right=authorTokens(b.row);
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
  function versions(a,b,main) {
    const conceptDoi=doiKey(main.conceptDoi)||doiKey(a.conceptDoi)||doiKey(b.conceptDoi);
    const versionDois=unique([a.doi,b.doi,...list(a.versionDois),...list(b.versionDois)].map(doiKey))
      .filter(d=>d!==doiKey(main.doi) && d!==conceptDoi && !arxivDOI(d));
    const versionTitles=unique([a.title,b.title,...list(a.versionTitles),...list(b.versionTitles)].map(text))
      .filter(t=>t!==main.title);
    return {...(conceptDoi?{conceptDoi}:{}),...(versionDois.length?{versionDois}:{}),...(versionTitles.length?{versionTitles}:{})};
  }
  function combine(a,b) {
    const priority=r=>(r.noticeId && sourceURL(r)?20:r.publicationType==="journal-article"||r.kind==="期刊论文"?10:0)
      +(r.source==="crossref"?4:r.source==="arxiv"?1:2);
    const [main,other]=priority(a)>=priority(b)?[a,b]:[b,a];
    const result={...main,sources:unique([...(a.sources||[a.source]),...(b.sources||[b.source])])};
    for (const k of ["authors","abstract","submitted","published","updated","journalRef","arxivId","arxivUrl","doi","doiUrl","url"]) {
      result[k]=main[k]||other[k]||"";
    }
    Object.assign(result,versions(a,b,result));
    if(!result.correctsDoi && other.correctsDoi) result.correctsDoi=other.correctsDoi;
    if(!sourceURL(result) && (sourceURL(other)||other.sourceUrl)) {
      result.sourceUrl=sourceURL(other)||other.sourceUrl;
      result.urlSource=sourceURL(other)?other.source:other.urlSource;
    }
    if (a.source==="arxiv" && b.source==="arxiv") {
      result.updated=[a.updated,b.updated].sort().at(-1)||"";
      result.submitted=result.date=[a.date,b.date].filter(Boolean).sort()[0]||"";
    }
    return result;
  }
  // The current title of a revised arXiv submission may be the only bridge
  // between a differently titled old card and this week's journal record.
  // Never turn the revision itself into another first-submission event.
  function linkRevisions(rows,updated) {
    if(!updated?.length) return rows;
    const revisions=new Map();
    for(const r of updated) if(r.source==="arxiv" && arxivKey(r.arxivId)) index(revisions,identity(r));
    return rows.map(row=>{
      if(row.publicationType!=="journal-article" || !doiKey(row.doi) || row.arxivId) return row;
      const pre=find(revisions,identity(row))?.row;
      if(!pre || (doiKey(pre.doi) && doiKey(pre.doi)!==doiKey(row.doi))) return row;
      return combine(row,pre);
    });
  }
  // A revised submission may supply a new DOI before the publication is
  // discoverable in a weekly title search. Check its publication metadata,
  // without putting the arXiv revision date into the publication filter.
  function revisionChecks(run,updated=[],later=[],current=[]) {
    if(!run.options?.sources?.includes("crossref") || !(updated?.length||later?.length||current?.length)) return [];
    const {start,end}=run.week;
    const seen=new Set([...run.pending,...run.done,...(run.deferred||[])].map(t=>t.id));
    const known=new Set(run.rows.filter(r=>r.publicationType==="journal-article").map(r=>doiKey(r.doi)));
    const result=[];
    for(const row of [...(updated||[]),...(later||[]),...(current||[])]) {
      const doi=doiKey(row.doi), id="crossref-doi-"+doi;
      const post=later?.includes(row),first=current?.includes(row);
      const valid=first?run.options.sources.includes("arxiv")&&row.submitted>=start&&row.submitted<=end:
        post ? run.options.sources.includes("arxiv") && row.submitted>end &&
        Date.parse(row.submitted)<=Date.parse(end)+14*86400000 :
        row.submitted<start && row.updated>=start && row.updated<=end;
      if(row.source!=="arxiv" || !arxivKey(row.arxivId) || !doi || arxivDOI(doi) || doi.includes(",") ||
        !row.submitted || !valid ||
        seen.has(id) || known.has(doi)) continue;
      const url="https://api.crossref.org/works?"+new URLSearchParams({
        "query.bibliographic":doi,filter:"doi:"+doi,rows:1,offset:0});
      if(url.length>3500) continue;
      seen.add(id);
      const kind=first?"首投稿":post?"后发预印本":"修订稿";
      result.push({id,source:"crossref",label:kind+" DOI 核对 · "+doi,url,page:1,size:1,group:id,
        start,end,maxPages:1,revision:false,checkDoi:doi,
        ...(post?{laterId:arxivKey(row.arxivId)}:{}),
        relevance:{topic:row.topic,reason:kind+" DOI · "+row.arxivId,simulation:!!row.simulation}});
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
  // A changed title with a similar first author is a hint for the reader,
  // never a key for automatic deduplication or a change to an existing work.
  const words=s=>new Set(text(s).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)
    ?.filter(w=>!/^(?:and|the|for|from|with|that|this|are|into|using|new|study|comet|comets|cometary)$/.test(w)));
  const firstFamily=w=>normalize(text(w.authors).split(/[,;，、]/)[0].trim().split(/\s+/).at(-1));
  function possibleVersion(row,works) {
    if(row.publicationType!=="journal-article" || row.arxivId || !doiKey(row.doi)) return;
    const author=firstFamily(row), title=words(row.title);
    if(author.length<3 || title.size<5) return;
    const catalog=cache.get(works);
    if(!catalog) return;
    catalog.preprints??=works.filter(w=>w.arxivId && ["preprint","accepted-manuscript"].includes(w.publicationType))
      .map(w=>({w,author:firstFamily(w),title:words(w.title)}));
    let found;
    for(const p of catalog.preprints) {
      if(p.w.date>row.date || p.author!==author) continue;
      const n=[...title].filter(t=>p.title.has(t)).length;
      if(n<5 || n/Math.min(title.size,p.title.size)<0.55) continue;
      if(found) return {...found,multiple:true};
      const {id,title:earlier,arxivId,doi}=p.w;
      found={id,title:earlier,arxivId,doi};
    }
    return found;
  }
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
        for (const key of ["dois","arxivs","titles","external"]) for (const val of item[key]) match[key].add(val);
        if(!match.concept) match.concept=item.concept;
        index(online,match);
      } else {grouped.push(item);index(online,item);}
    }
    return grouped.map(item=>({...item.row,localId:find(library.map,item)?.row.id||""}));
  }
  window.SkyResults=Object.freeze({crossref,arxiv,merge,lookup,plain,doiKey,doiURL,arxivDOI,arxivKey,arxivURL,
    linkRevisions,revisionChecks,possibleVersion,sourceURL,versions});
})();
