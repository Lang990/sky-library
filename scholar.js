// SPDX-License-Identifier: MIT
// A query is started only by submitting this separate form. No reading data goes into a request.
(() => {
  "use strict";
  const SIZE=12, CAP=6*1024*1024;
  const names={arxiv:"arXiv",crossref:"Crossref"};
  const clean=s=>String(s||"").replace(/\s+/g," ").trim();
  const phrase=s=>clean(s).replace(/["“”\\]/g," ").trim();
  const ads=q=>"https://ui.adsabs.harvard.edu/search/q="+encodeURIComponent(q)+"&sort=date%20desc";
  const day=s=>s.replaceAll("-","");
  function urlFor(source,f,offset=0) {
    if (!f.q || (f.start && f.end && f.end<f.start)) throw new Error("请检查关键词和日期范围。");
    const title=f.field==="title", newest=f.order==="date";
    if (source==="crossref") {
      const u=new URL("https://api.crossref.org/works");
      const p=u.searchParams;
      p.set(title?"query.title":"query.bibliographic",f.q);
      if(f.author) p.set("query.author",f.author);
      const dates=[f.start&&"from-pub-date:"+f.start,f.end&&"until-pub-date:"+f.end].filter(Boolean);
      if(dates.length) p.set("filter",dates.join(","));
      if(newest) {p.set("sort","published");p.set("order","desc");}
      p.set("rows",SIZE);p.set("offset",offset);
      p.set("select","DOI,title,author,container-title,published,published-online,published-print,type,abstract,URL");
      return u.href;
    }
    if(source!=="arxiv") throw new Error("未知检索来源。");
    const u=new URL("https://export.arxiv.org/api/query");
    const tokens=f.q.replace(/[“”]/g,'"').match(/"[^"]+"|[^"\s]+/gu)||[];
    const terms=tokens.map(t=>{
      const v=phrase(t);
      if (!v) return "";
      return (title?"ti:":"all:")+(/^"|\s|[():[\]{}]/u.test(t)?'"'+v+'"':v);
    }).filter(Boolean);
    if(!terms.length) throw new Error("请输入有效的检索词。");
    if(f.author) terms.push('au:"'+phrase(f.author)+'"');
    if(f.start||f.end) terms.push("submittedDate:["+day(f.start||"1991-01-01")+"0000 TO "+day(f.end||"9999-12-31")+"2359]");
    u.search=new URLSearchParams({search_query:terms.join(" AND "), start:offset, max_results:SIZE,
      sortBy:newest?"submittedDate":"relevance",sortOrder:"descending"}).toString();
    return u.href;
  }
  function external(key,q) {
    return key==="arxiv"?"https://arxiv.org/search/?searchtype=all&query="+encodeURIComponent(q)
      :"https://search.crossref.org/?q="+encodeURIComponent(q);
  }
  async function download(url) {
    if(location.protocol==="skylibrary:") return window.webkit.messageHandlers.scholar.postMessage({url});
    const windows=location.hostname==="reader.sky-library.invalid";
    const cap=["https://mpec.jostjahn.de/MPECS-LIST.tsv","https://www.astronomerstelegram.org/?displayall"].includes(url)?16*1024*1024:CAP;
    const endpoint=windows?"https://scholar.sky-library.invalid/search?url="+encodeURIComponent(url):url;
    // WebView2 can wait 30 s for a native slot before its 47 s download.
    const abort=new AbortController(), limit=setTimeout(()=>abort.abort(),windows?82000:49000);
    try {
      const res=await fetch(endpoint,{signal:abort.signal,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});
      if(!res.ok) throw new Error(res.status===429?"请求较多（429），请稍后重试。":"服务暂不可用（"+res.status+"）。");
      if(Number(res.headers.get("content-length"))>cap) {abort.abort();throw new Error("返回内容过大，请缩小搜索范围。");}
      const reader=res.body.getReader(), decoder=new TextDecoder();
      let size=0,text="";
      while(true) {
        const part=await reader.read();
        if(part.done) break;
        size+=part.value.byteLength;
        if(size>cap) {abort.abort(); throw new Error("返回内容过大，请缩小搜索范围。");}
        text+=decoder.decode(part.value,{stream:true});
      }
      return text+decoder.decode();
    } catch(err) {
      if(err.name==="AbortError") throw new Error("检索超时，请稍后重试。");
      if(err.name==="TypeError") throw new Error(windows?"连接失败，请检查网络。":"浏览器或网络限制了直连，可用桌面版或打开来源网页。");
      throw err;
    } finally {clearTimeout(limit);}
  }
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const tails={},next={};
  // A new submission supersedes queued pages. A slow source never holds up the other one.
  function queue(key,job) {
    const run=async()=>{
      if(!job.current()) return;
      const wait=(next[key]||0)-Date.now();
      if(wait>0) await sleep(wait);
      if(!job.current()) return;
      const interval=key==="arxiv"?3200:1300;
      try {
        const response=await job.fetch();
        next[key]=Date.now()+interval;
        return response;
      } catch(error) {
        next[key]=Date.now()+(/429/.test(error.message)?12000:interval);
        throw error;
      }
    };
    return tails[key]=(tails[key]||Promise.resolve()).then(run,run);
  }
  function ranked(pages,order) {
    const out=[];
    for(let i=0;i<Math.max(0,...pages.map(p=>p.rows.length));i++)
      for(const p of pages) if(p.rows[i]) out.push(p.rows[i]);
    const rows=window.SkyResults.merge(out,window.SKY_CATALOG?.works||[]);
    return order==="date"?rows.sort((a,b)=>b.date.localeCompare(a.date)):rows;
  }
  function refine(rows,query,unmatched,allWords) {
    const norm=v=>v.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]+/gu,"");
    const terms=allWords?query.split(/\s+/).map(norm).filter(Boolean):[];
    return rows.filter(r=>{
      if(unmatched&&r.localId) return false;
      if(!terms.length) return true;
      const title=norm(r.title);
      return terms.every(t=>title.includes(t));
    });
  }
  if(typeof document==="undefined") {
    if(typeof module!=="undefined") module.exports={urlFor,ranked,queue,download,refine};
    return;
  }
  window.SkyNetwork=Object.freeze({download,queue,matchCatalog});
  const $=id=>document.getElementById(id);
  const dialog=$("scholarDialog"), form=$("srForm"), results=$("srResults"), status=$("srStatus");
  const area=dialog.querySelector(".sr-body"), query=$("srQuery");
  let current=null, loadingCatalog;
  const el=(tag,text,cls)=>{
    const n=document.createElement(tag);
    if(text) n.textContent=text;
    if(cls) n.className=cls;
    return n;
  };
  function link(label,url) {
    const a=el("a",label);
    a.href=url;
    if(!url.startsWith("?")) {a.target="_blank";a.rel="noopener noreferrer";}
    return a;
  }
  function action(label,fn) {
    const b=el("button",label);b.type="button";b.addEventListener("click",fn);return b;
  }
  function matchCatalog() {
    if(loadingCatalog) return loadingCatalog;
    if(window.SKY_CATALOG?.works?.length) return Promise.resolve();
    // Weekly and lunar views normally don't load the unified index.
    loadingCatalog=new Promise(resolve=>{
      const script=el("script");
      script.src="./catalog-data.js?v=sky-0.3.5";
      script.onload=async()=>{
        try {
          await window.SkyUpdates?.mount("catalog");
          await window.SkyLibrarySource?.mount("catalog");
          window.SkyResearch?.apply("catalog");
          await window.SkyLocal?.mount("catalog");
        } catch { /* local index remains usable */ }
        resolve();
      };
      script.onerror=()=>{loadingCatalog=null;resolve();};
      document.head.append(script);
    });
    return loadingCatalog;
  }
  function card(r,expanded) {
    const item=el("article",null,"sr-card");
    const tag=el("div",null,"sr-tags");
    for(const src of r.sources) tag.append(el("span",names[src],"sr-"+src));
    tag.append(el("span",r.kind));
    if(r.localId) tag.append(link("库内已收录 →","?topic=library&id="+encodeURIComponent(r.localId)));
    const heading=el("h4");
    if(r.url) heading.append(link(r.title,r.url)); else heading.textContent=r.title;
    item.append(tag,heading);
    if(r.authors) item.append(el("p",r.authors,"sr-authors"));
    const meta=[r.journal!=="arXiv"?r.journal:r.journalRef,
      r.published&&(r.dateLabel||"出版")+" "+r.published,r.submitted&&"首投 "+r.submitted,
      r.updated&&r.updated!==r.submitted&&"修订 "+r.updated].filter(Boolean);
    if(meta.length) item.append(el("p",meta.join("  ·  "),"sr-meta"));
    if(r.abstract) {
      const d=el("details");
      d.dataset.paper=r.arxivId||r.doi||r.title;
      d.open=expanded.has(d.dataset.paper);
      d.append(el("summary","原文摘要"),el("p",r.abstract));item.append(d);
    }
    const links=el("div",null,"sr-links");
    if(r.arxivUrl) links.append(link("arXiv "+r.arxivId+" ↗",r.arxivUrl));
    if(r.doiUrl) links.append(link("DOI "+r.doi+" ↗",r.doiUrl));
    links.append(link("ADS 复核 ↗",ads(r.doi?'doi:"'+r.doi+'"':'title:"'+phrase(r.title)+'"')));
    item.append(links);
    return item;
  }
  function render(run) {
    if(current!==run) return;
    const pages=run.pages;
    const busy=pages.some(p=>p.busy),failed=pages.some(p=>p.error);
    const rows=ranked(pages,run.filter.order);
    const existing=rows.filter(r=>r.localId).length;
    $("srNew").disabled=!window.SKY_CATALOG?.works?.length;
    const visible=refine(rows,run.filter.q,$("srNew").checked&&!$("srNew").disabled,$("srExact").checked);
    $("srRefine").hidden=!rows.length;
    $("srEmpty").hidden=!rows.length||!!visible.length;
    const subtitle=rows.length?"已读 "+rows.length+" 条"+(!$("srNew").disabled?" · 匹配库内 "+existing+" 条":" · 未比对本地库")+
      (visible.length===rows.length?"":" · 筛选后 "+visible.length+" 条")
      :busy?"正在检索…":failed?"部分来源未能完成检索":"未找到结果，试试放宽条件";
    $("srCount").textContent="“"+run.filter.q+"”  "+subtitle;
    $("srOutput").setAttribute("aria-busy",String(busy));
    status.replaceChildren();$("srMore").replaceChildren();
    for(const p of pages) {
      const line=el("div",null,p.error?"sr-fail":p.busy?"sr-pending":"sr-done");
      line.append(el("strong",names[p.key]),el("span",p.busy?(next[p.key]>Date.now()+3500?"稍候继续检索…":"检索中…"):p.error||("已读取 "+p.rows.length+" 条")));
      if(p.error) line.append(action("重试",()=>load(run,p)),link("网页搜索 ↗",external(p.key,run.filter.q)));
      else if(p.more&&!p.busy) $("srMore").append(action("更多 "+names[p.key],()=>load(run,p)));
      if(p.offset && (p.error||p.busy)) {
        const notice=el("div",null,"sr-page-note");
        notice.append(el("span",names[p.key]+" · "+(p.error||"正在加载下一页…")));
        if(p.error) notice.append(action("重试此页",()=>load(run,p)));
        $("srMore").append(notice);
      }
      status.append(line);
    }
    const expanded=new Set([...results.querySelectorAll("details[open]")].map(e=>e.dataset.paper));
    const anchor=[...results.children].find(e=>e.getBoundingClientRect().bottom>area.getBoundingClientRect().top);
    const key=anchor?.querySelector("h4")?.textContent, before=anchor?.getBoundingClientRect().top;
    results.replaceChildren(...visible.map(r=>card(r,expanded)));
    if(key&&area.scrollTop>100) {
      const same=[...results.children].find(e=>e.querySelector("h4")?.textContent===key);
      if(same) area.scrollTop+=same.getBoundingClientRect().top-before;
    }
    dialog.dataset.state=busy?"loading":failed?"partial":"ready";
  }
  async function load(run,page) {
    if(run!==current||page.busy) return;
    page.busy=true;page.error="";render(run);
    try {
      const url=urlFor(page.key,run.filter,page.offset);
      const raw=await queue(page.key,{current:()=>current===run,fetch:()=>download(url)});
      if(current!==run) return;
      const data=window.SkyResults[page.key](raw);
      page.rows.push(...data.rows);
      page.offset+=SIZE;
      page.more=data.rows.length>0 && page.offset<data.total && page.offset<=(page.key==="crossref"?9990:29980);
    } catch(err) { page.error=err.message||"来源暂时无法访问。"; }
    finally { page.busy=false;render(run); }
  }
  $("srRefine").addEventListener("change",()=>{if(current) render(current);});
  $("scholarButton").addEventListener("click",()=>{
    dialog.showModal();query.focus({preventScroll:true});query.select();
  });
  $("srClose").addEventListener("click",()=>dialog.close());
  $("srExamples").addEventListener("click",event=>{
    if(event.target.tagName==="BUTTON") {query.value=event.target.textContent;query.focus();}
  });
  $("srReset").addEventListener("click",()=>{
    for(const id of ["srAuthor","srStart","srEnd"]) $(id).value="";
    $("srMessage").hidden=true;
  });
  form.addEventListener("submit",event=>{
    event.preventDefault();
    const f={q:clean(query.value),author:clean($("srAuthor").value),field:$("srField").value,
      order:$("srOrder").value,start:$("srStart").value,end:$("srEnd").value};
    const warning=$("srMessage");
    const badDate=[f.start,f.end].some(d=>d && !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(d));
    warning.textContent=!phrase(f.q)?"请输入关键词。":badDate?"请检查日期是否完整。":
      f.start&&f.end&&f.start>f.end?"起始日期不能晚于结束日期。":"";
    warning.hidden=!warning.textContent;
    if(!warning.hidden) {$("srAdvanced").open=!!phrase(f.q);return;}
    $("srNew").checked=false;
    $("srExact").checked=false;
    const source=$("srSource").value;
    const keys=source==="both"?Object.keys(names):[source];
    current={filter:f,pages:keys.map(key=>({key,offset:0,rows:[]}))};
    const run=current;
    $("srInitial").hidden=true;$("srOutput").hidden=false;
    $("srADS").href=ads(f.q);
    area.scrollTop=0;results.replaceChildren();
    matchCatalog().then(()=>{if(current===run) render(run);});
    for(const p of run.pages) load(run,p);
  });
})();
