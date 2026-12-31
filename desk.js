/* The reader is a projection of catalog.sqlite3. No network or external libraries. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = v => String(v??"").replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const fmt = n => Number(n).toLocaleString("en-US");
  const url = (topic,extras={}) => "?"+new URLSearchParams({topic,...extras}).toString();
  const plain = v => String(v||"").normalize("NFKD").toLowerCase().replace(/主帶/g,"主带").replace(/長週期/g,"长周期")
    .replace(/閃/g,"闪").replace(/塵/g,"尘").replace(/觀測/g,"观测").replace(/學位/g,"学位").replace(/動力學/g,"动力学")
    .replace(/[^\p{L}\p{N}]/gu,"");
  const icon = (key,size=17) => {
    const d={
      library:"M4 4v16M9 4v16m5-15 5 14M3 8h7M3 16h7",
      star:"M12 2.8 15 9l6.7.8-5 4.8 1.3 6.6-6-3.3-6 3.3 1.3-6.6-5-4.8L9 9Z",
      todo:"M6 4h12v17l-6-4-6 4Z",
      reading:"M12 6Q6 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
      done:"M21 12a9 9 0 1 1-4-7M8 11l4 4 9-11",
      note:"M19 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7q0-2 2-2h7M9 15l1-4 9-9 3 3-9 9Z",
      pdf:"M8 13l7-7a2 2 0 0 1 3 3l-9 9a4 4 0 0 1-6-6l9-9a6 6 0 0 1 9 9l-9 9",
      search:"M18 10a7.8 7.8 0 1 1-15.6 0A7.8 7.8 0 0 1 18 10ZM16 16l5 5",
      arrow:"M5 12h14M14 7l5 5-5 5", back:"M19 12H5m6-6-6 6 6 6", out:"M6 18 18 6M7 6h11v11",
      chart:"M4 3v17h17M9 15V9m5 6V5m5 10v-3",
      tray:"M3 14v5h18v-5M12 3v12m-4-4 4 4 4-4",
      reset:"M4 10a8 8 0 1 1 1 7M4 4v6h6",
      filter:"M3 6h5m4 0h9M3 17h10m4 0h4M8 4h4v4H8ZM13 15h4v4h-4Z",
      tag:"M3 4h9l9 9-9 9-9-9ZM7 8h1",menu:"M4 5h16M4 12h16M4 19h16",
      info:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.5",
      layers:"M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"
    };
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${d[key]}"/></svg>`;
  };
  const countBy = (rows, fn) => {
    const map = new Map();
    for (const row of rows) for (const s of new Set(fn(row))) if(s) map.set(s,(map.get(s)||0)+1);
    return [...map].sort((a,b)=>b[1]-a[1] || String(a[0]).localeCompare(String(b[0]),"zh-CN"));
  };
  const sources={personal:"本机收录",comet:"彗星周报",archive:"年月归档",theses:"小天体学位论文",lunar:"月闪文献",simulation:"月闪模拟"};
  const presets={all:"全部文献",star:"我的收藏",todo:"待读",reading:"在读",done:"已读",note:"有笔记",pdf:"本地 PDF"};
  const kinds={review:"期刊综述","journal-article":"期刊论文",preprint:"预印本",dissertation:"学位论文","conference-abstract":"会议摘要","proceedings-article":"会议论文",
    "research-note":"研究简报",bulletin:"简报",telegram:"天文电报",circular:"通报",report:"报告",chapter:"章节","book-chapter":"图书章节",
    "white-paper":"白皮书","accepted-manuscript":"已接收稿",dataset:"数据集",software:"科研软件","posted-content":"预印本",erratum:"勘误"};
  const category=w=>w.degree?"学位论文":kinds[w.publicationType]||w.status||"其他资料";
  const status=w=>w.degree==="doctor"?"博士论文":w.degree==="master"?"硕士论文":w.status||category(w);
  const positive = raw => {
    try { const u=new URL(raw);return ["https:","http:"].includes(u.protocol) && !u.username && !u.password ? u.href : ""; }
    catch {return "";}
  };
  const typeName = (w) => w.degree ? status(w) : category(w);
  const tone = w => ({
    "学位论文":"degree","预印本":"preprint","会议摘要":"meeting","会议论文":"meeting",
    "期刊论文":"journal","已接收稿":"journal","数据集":"data","报告":"data",
    "天文电报":"alert","通报":"alert","勘误":"alert"
  })[category(w)] || "notice";
  const shortAuthors = w => w.authors?.length>46 ? w.authors.slice(0,42)+"…" : w.authors;
  const words = s => s.trim().replace(/(?:https?:\/\/(?:dx\.)?doi\.org\/|https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/|(?:doi|arxiv)\s*:\s*)/gi,"")
    .replace(/(\d{4}\.\d{4,5}|astro-ph\/\d{7})(v\d+)?(\.pdf)?(?:[?#]\S*)?(?=\s|$)/gi,"$1").split(/\s+/).map(plain).filter(Boolean);
  const trash="系统/回收站";
  function filter(rows,f,book,catalog,cache=new Map()) {
    const batch=f.batch?new Set(catalog.coverage?.editions?.[f.batch]||[]):null;
    const query=(f.q||"").trim();
    const designation=catalog===C && /\d/.test(query) && !/^\d{4}$/.test(query) && findObject(query);
    const requested=new Set();
    if(designation) requested.add(designation);
    const terms=designation?[]:words(query).filter(t=>{
      // Treat short numbered designations as a whole, so 1P does not match 101P.
      const name=catalog===C && /^\d+[pdi]$/.test(t) && findObject(t);
      if(name)requested.add(name);
      return !name;
    });
    return rows.filter(w=>{
      if((f.ids && !f.ids.has(w.id)) || (batch && !batch.has(w.id)))return false;
      for(const name of requested)if(!w.objects.includes(name))return false;
      if(f.source==="simulation"?!w.simulation?.length:f.source&&!w.sources.includes(f.source))return false;
      if(f.precision==="conflict" && !w.period?.conflict)return false;
      if(f.precision==="year" && w.period?.date.length!==4)return false;
      if(f.precision==="month" && w.period?.date.length!==7)return false;
      if(f.month && w.period?.date.slice(5)!==f.month)return false;
      if(f.object&&!w.objects.includes(f.object)||f.topic&&!w.topics.includes(f.topic))return false;
      if(f.year && String(w.year)!==String(f.year)||f.kind&&category(w)!==f.kind)return false;
      const m=book.get(w.id);
      if(f.tag!==trash && m.tags.includes(trash))return false;
      if(f.folder && f.folder!=="all" && !(["star","note","pdf"].includes(f.folder) ? m[f.folder] : m.state===f.folder))return false;
      if(f.tag&&!m.tags.includes(f.tag))return false;
      if(!terms.length)return true;
      if(!cache.has(w.id)) cache.set(w.id,[
        w.title,w.zhTitle,w.registryTitle,w.authors,...(w.authorNames||[]),w.journal,w.institution,w.doi,w.arxivId,w.abstract,w.summary,w.status,typeName(w),
        ...(w.versionTitles||[]),...(w.versionDois||[]),w.conceptDoi,w.correctsDoi,
        ...(w.innovation||[]),...w.objects,...w.objects.flatMap(k=>catalog.objectAliases[k]||[]),
        ...w.tags,...w.topics, ...w.events.flatMap(e=>[e.doi,e.arxivId])
      ].map(plain).join(" "));
      return terms.every(t=>cache.get(w.id).includes(t)||plain(m.note).includes(t)||m.tags.some(k=>plain(k).includes(t)));
    });
  }
  const C=window.SKY_CATALOG, rows=C.works, byId=new Map(rows.map(w=>[w.id,w]));
  const root=$("desk"), params=new URLSearchParams(location.search);
  const book=window.SkyNotebook.create(rows);
  const objects=countBy(rows,w=>w.objects);
  const topics=countBy(rows,w=>w.topics);
  const years=[...new Set(rows.map(w=>w.year).filter(Boolean))].sort((a,b)=>b-a);
  const categories=countBy(rows,w=>[category(w)]);
  // One article can span multiple weeks and appear in more than one catalogue.
  function countsView() {
    const counts={comet:0,lunar:0,theses:0,archive:0}, overlap={lunar:0,theses:0,archive:0};
    let cards=0,personal=0;
    for (const w of rows) {
      cards+=new Set(w.events.filter(e=>e.source==="comet"&&e.week&&e.index>=0).map(e=>e.week+"/"+e.index)).size;
      let seen=false;
      for (const s of Object.keys(counts)) if (w.sources.includes(s)) {
        counts[s]++;
        if(seen)overlap[s]++;
        seen=true;
      }
      if(!seen && w.sources.includes("personal")) personal++;
    }
    const extraMoon=counts.lunar-overlap.lunar,extraDegrees=counts.theses-overlap.theses,extraArchive=counts.archive-overlap.archive;
    const line=(name,n,desc)=>`<li><div><strong>${name}</strong><span>${desc}</span></div><b>${fmt(n)}</b></li>`;
    return `<form method="dialog"><button aria-label="关闭" class="dk-close">×</button></form>
      <h2 id="countsHeading">馆藏数量怎么算？</h2>
      <p>${fmt(C.weekCount)} 期彗星周报里有 <strong>${fmt(cards)} 张卡片</strong>。同一篇论文的预印本首发和期刊发表可分属不同周，在三栏阅读中合为一项。</p>
      <ul>${personal?line("本机收录",personal,"仅在本机的其他方向文献"):""}${line("彗星周报",counts.comet,fmt(cards)+" 张卡片按文献归并")}
        ${line("月闪文献",extraMoon,"共 "+fmt(counts.lunar)+" 项，与周报重合 "+fmt(overlap.lunar)+" 项")}
        ${line("小天体学位论文",extraDegrees,"共 "+fmt(counts.theses)+" 项，与前两库重合 "+fmt(overlap.theses)+" 项")}
        ${line("年月归档",extraArchive,"共 "+fmt(counts.archive)+" 项，与前三库重合 "+fmt(overlap.archive)+" 项")}</ul>
      <div class="dk-math"><span>独立文献与资料</span><strong>${fmt(counts.comet)} + ${fmt(extraMoon)} + ${fmt(extraDegrees)} + ${fmt(extraArchive)}${personal?" + "+fmt(personal):""} = ${fmt(rows.length)}</strong></div>
      <p>月闪模拟属于月闪文献。归并依据包括 arXiv 编号、DOI、ADS 编号、题名和作者。点击右侧「版本与来源」可查看原始周报卡片。</p>`;
  }
  const cache=new Map();
  const aliases = o => (C.objectAliases[o]||[]).filter(a=>a && a!==o);
  const objectIndex=objects.map(([name,count])=>({name,count,text:[name,...aliases(name)].map(plain).join(" ")}));
  const objectNames=new Map();
  for(const {name} of objectIndex)for(const alias of [name,...aliases(name)]) {
    const key=plain(alias);
    objectNames.set(key,objectNames.has(key)&&objectNames.get(key)!==name?null:name);
  }
  const findObject = value => objectNames.get(plain(value))||objects.find(([n])=>n===value)?.[0];
  let objectMode=params.get("topic")==="objects", activeID="", tab="read", results=[], shown=0, first=0;
  let noticeTimer, edits=Promise.resolve(), saving=0;
  const resetState=()=>({folder:"all",source:"",tag:"",topic:"",object:"",q:"",year:"",kind:"",order:"new",precision:"",month:"",batch:""});
  const batchName=k=>Number(k.slice(4,6))+"月"+Number(k.slice(6,8))+"日"+
    (/w\d\d$/.test(k)?"补录 · 第"+Number(k.slice(-2))+"周":"补录"+k.slice(8));
  let f=resetState();
  const selectOptions=(pairs,title)=>`<option value="">${title}</option>`+pairs.map(([key,n])=>`<option value="${esc(key)}">${esc(key)}${n?" · "+fmt(n):""}</option>`).join("");
  const titleBar = () => `<div class="dk-tools">
    <button class="dk-switch" data-do="shelf" aria-label="切换侧栏">${icon("menu")}</button>
    <label class="dk-query">${icon("search",19)}<input id="deskSearch" type="search" autocomplete="off" aria-label="检索文献库" placeholder="题名、天体、作者、DOI 或个人笔记"></label>
    <select id="dkTopic" aria-label="研究方向">${selectOptions(topics,"全部方向")}</select>
    <select id="dkYear" aria-label="文献年份">${selectOptions(years.map(v=>[v]),"全部年份")}</select>
    <select id="dkKind" aria-label="文献类型">${selectOptions(categories,"全部类型")}</select>
    <button class="dk-plain" data-do="clear" title="清除所有筛选">${icon("reset",15)}重置</button>
  </div>`;
  function pane(){
    root.innerHTML=`<div class="desk">${titleBar()}
      <div id="dkContext" hidden></div>
      <div class="dk-layout">
        <aside class="dk-rail" id="dkRail" aria-label="专题与个人分类"></aside>
        <section class="dk-list" aria-label="文献结果">
          <header><div><b id="dkScope"></b><span id="dkTotal" role="status"></span></div>
            <select id="dkOrder" aria-label="排序方式"><option value="new">最新优先</option><option value="old">最早优先</option><option value="modified">最近标记</option><option value="title">按题名</option></select></header>
          <div id="dkRows"></div>
        </section>
        <article class="dk-detail" id="dkDetail" aria-label="文献详情"></article>
      </div>
      <div role="status" id="dkToast" hidden></div>
      <dialog id="dkCounts" aria-labelledby="countsHeading"></dialog>
      <dialog id="dkDetach" aria-labelledby="dkDetachHeading">
        <h2 id="dkDetachHeading">解除 PDF 关联？</h2>
        <p>${book.native?"本应用将忘记文件位置。":"浏览器中保存的 PDF 副本将被移除。"}磁盘上的原文件会保留。</p>
        <div class="dk-actions"><button data-do="cancelDetach" autofocus>取消</button><button data-do="detach">解除关联</button></div>
      </dialog>
      <dialog id="dkConflict" aria-labelledby="dkConflictTitle">
        <h2 id="dkConflictTitle">另一窗口也编辑了这篇文献</h2>
        <p id="dkConflictPaper"></p>
        <h3>本机已保存</h3><pre id="dkOther"></pre>
        <h3>当前草稿</h3><pre id="dkMine"></pre>
        <p id="dkConflictMsg" role="status">合并会保留两份笔记和全部标签。若超出限制，请先复制需要保留的文字。</p>
        <div class="dk-actions"><button data-do="combine" autofocus>合并两份</button><button data-do="useOther">放弃草稿</button><button data-do="useMine">采用草稿</button></div>
      </dialog>
      <dialog id="dkVersions" aria-labelledby="dkVersionsTitle"><form method="dialog"><button aria-label="关闭" class="dk-close">×</button></form>
        <h2 id="dkVersionsTitle">笔记历史</h2>
        <p>连续输入会合并为一组。每篇最多保留 8 份旧笔记，合计 15 万字。恢复前也会保存当前笔记。</p>
        <select id="dkVersion" aria-label="选择旧笔记"></select><pre id="dkPreview"></pre>
        <div class="dk-actions"><button data-do="revert">恢复所选笔记</button></div>
      </dialog>
      <dialog id="dkTransfer" aria-labelledby="dkBackupTitle"><form method="dialog"><button aria-label="关闭" class="dk-close">×</button></form>
        <h2 id="dkBackupTitle">备份与迁移</h2>
        <p>阅读记录包括收藏、状态、标签、笔记和笔记历史。私人备份还包括本机题录、关键词、检索设置、任务和检索历史。</p>
        <label><input id="dkIncludePdfs" type="checkbox"> 私人备份中包含已关联的 PDF 原件</label>
        <p>备份文件未加密，请妥善保管。单份 PDF 最多 32 MiB。大备份会分卷，请保存所有分卷并按编号依次导入。</p>
        <div class="dk-actions"><button data-do="exportFull">导出私人备份</button><button data-do="export">仅导出阅读记录</button></div>
        <hr>
        <p>仅导入可信文件。保留已有阅读记录、PDF、当前任务和设置。在空库中一并恢复检索偏好。PDF 会以副本形式保存。</p>
        <div class="dk-actions"><button data-do="import">从 JSON 导入</button><button data-do="reload" hidden>重新载入文献库</button></div>
        <p id="dkTransferMsg" role="status"></p>
      </dialog></div>`;
    $("deskSearch").value=f.q;
    $("dkTopic").value=f.topic;
    $("dkKind").value=f.kind;
    $("dkYear").value=f.year;
    $("dkOrder").value=f.order;
    $("dkConflict").addEventListener("cancel",e=>e.preventDefault());
    $("dkTransfer").addEventListener("cancel",e=>{if(saving)e.preventDefault();});
    renderShelf(); refresh();
  }
  function alertUser(info) {
    const el=$("dkToast"); if(!el)return;
    el.textContent=info; el.hidden=false; clearTimeout(noticeTimer);
    noticeTimer=setTimeout(()=>el.hidden=true,4800);
  }
  const linkTrend=o=>url("charts",o?{object:o}:{});
  function objectChoices(){
    const q=plain($("objSearch").value);
    const subset=objectIndex.filter(x=>!q||x.text.includes(q));
    const exact=q&&findObject(q);
    if(exact)subset.sort((a,b)=>Number(b.name===exact)-Number(a.name===exact));
    $("objList").innerHTML=subset.map(({name,count})=>`<button class="dk-object" data-obj="${esc(name)}" aria-pressed="${f.object===name}"><span>${esc(name)}</span><small>${count}</small></button>`).join("")||'<p class="dk-fine">未识别该天体，可在「三栏阅读」中检索题名和摘要。</p>';
    if (!q) $("objList").querySelector("[aria-pressed=true]")?.scrollIntoView({block:"nearest"});
  }
  function renderShelf() {
    const el=$("dkRail");
    const top=el.scrollTop;
    if (objectMode) {
      el.innerHTML=`<div class="dk-obj-intro"><h2>天体专题</h2><span>已识别 ${objects.length} 个天体</span>
       <label><input type="search" id="objSearch" aria-label="查找天体" placeholder="编号或别名"></label></div>
       <div id="objList"></div>`;
      objectChoices();return;
    }
    const counter={all:rows.length}, bySource={}, tags=new Map();
    for(const w of rows) {
      const m=book.get(w.id);
      if(m.tags.includes(trash)){counter.all--;tags.set(trash,(tags.get(trash)||0)+1);continue;}
      for(const k of ["star","note","pdf"]) if(m[k])counter[k]=(counter[k]||0)+1;
      if (m.state)counter[m.state]=(counter[m.state]||0)+1;
      for(const k of w.sources)bySource[k]=(bySource[k]||0)+1;
      if (w.simulation?.length)bySource.simulation=(bySource.simulation||0)+1;
      for(const k of m.tags)tags.set(k,(tags.get(k)||0)+1);
    }
    const row=(key,label,n,type,svg)=>`<button data-${type}="${esc(key)}" aria-pressed="${f[type]===key && !(key==="all" && (f.source||f.tag||f.ids||f.batch))}">${svg}<span>${esc(label)}</span><small>${fmt(n||0)}</small></button>`;
    const batches=Object.keys(C.coverage?.editions||{}).sort().reverse().slice(0,3);
    el.innerHTML=`<button type="button" class="dk-collection" data-do="counts" title="查看周报卡片与独立文献的计数明细">
      <span>独立文献 ${icon("info",14)}</span><strong>${fmt(rows.length)}</strong>
      <span>${years.at(-1)} — ${years[0]} 年</span></button>
      <div class="dk-folders">${Object.entries(presets).map(([k,v])=>row(k,v,counter[k],"folder",icon(k==="all"?"library":k))).join("")}
      <h3>研究分库</h3>${Object.entries(sources).map(([k,v])=>row(k,k==="theses"?"学位论文":v,bySource[k],"source",'<i class="dk-dot '+k+'"></i>')).join("")}
      ${batches.length?'<h3>最近补录</h3>'+batches.map(k=>row(k,batchName(k),C.coverage.editions[k].length,"batch",icon("tray"))).join(""):""}
      ${tags.size?'<h3>个人标签</h3>'+[...tags].map(([k,n])=>row(k,k,n,"tag",icon("tag",14))).join(""):""}</div>
      <button class="dk-manage" data-do="transfer">${icon("tray")}备份与迁移</button>`;
    el.scrollTop=top;
  }
  function context(){
    const box=$("dkContext");
    const archive=f.source==="archive"&&!objectMode;
    box.hidden=!(objectMode||f.ids||archive);
    if(archive&&!f.ids){
      const months=[...new Set(rows.filter(w=>w.period?.date.length===7&&(!f.year||String(w.year)===f.year))
        .map(w=>w.period.date.slice(5)))].sort();
      box.innerHTML=`<strong>年月归档</strong>
        <select id="periodPrecision" aria-label="归档日期精度"><option value="">全部精度</option><option value="year">仅到年</option><option value="month">精确到月</option><option value="conflict">日期有分歧</option></select>
        <select id="periodMonth" aria-label="归档月份"><option value="">全部月份</option>${months.map(m=>`<option value="${m}">${Number(m)} 月</option>`).join("")}</select>
        <span>保留原始日期精度，未指定周次</span><a href="${esc(url('coverage',f.year?{year:f.year}:{}))}">年度分布 ${icon('arrow',14)}</a>`;
      $("periodPrecision").value=f.precision;
      $("periodMonth").value=f.month;
      $("periodMonth").disabled=f.precision==="year";
      return;
    }
    if(f.ids) {
      box.innerHTML=`<strong>${esc(f.label)}</strong><span>从统计图选取 · ${f.ids.size} 篇</span><button data-do="backchart">返回统计</button><button data-do="clear">取消选取</button>`;return;
    }
    if(!objectMode)return;
    const linked=rows.filter(w=>w.objects.includes(f.object));
    const dates=linked.map(x=>x.year).filter(Boolean);
    const popular=countBy(linked,w=>w.topics).slice(0,4);
    box.innerHTML=`<div class="dk-object-head"><div><strong>${esc(f.object)}</strong><span>${esc(aliases(f.object).slice(0,2).join(" · "))}</span></div>
      <small>${dates.length?Math.min(...dates)+"–"+Math.max(...dates)+" · ":""}共 ${linked.length} 篇，按题录关联</small></div>
      <div class="dk-hot">${popular.map(([v,n])=>`<button data-topic="${esc(v)}" aria-pressed="${f.topic===v}">${esc(v)} · ${n}</button>`).join("")}</div>
      <a href="${esc(linkTrend(f.object))}">${icon("chart",17)}年度趋势</a>`;
  }
  function scope(){
    return f.ids?"图表选取":objectMode?f.object:f.batch?batchName(f.batch):(f.tag||sources[f.source]||presets[f.folder]);
  }
  function updateUrl() {
    if(location.protocol==="file:"||f.ids)return;
    const u=new URL(location.href); u.search="";u.hash="";
    u.searchParams.set("topic",objectMode?"objects":"library");
    for(const [k,def] of Object.entries(resetState())) if(f[k]&&f[k]!==def)u.searchParams.set(k==="topic"?"direction":k,f[k]);
    if(activeID)u.searchParams.set("id",activeID);
    try{history.replaceState(null,"",u);}catch{}
  }
  function refresh(id=activeID) {
    results=filter(rows,f,book,C,cache);
    results.sort((a,b)=>f.order==="title"?(a.zhTitle||a.title).localeCompare(b.zhTitle||b.title,"zh-CN"):
      f.order==="modified"?book.get(b.id).updated-book.get(a.id).updated:
      (f.order==="old"?1:-1)*(String(a.date||a.year).localeCompare(String(b.date||b.year))));
    activeID=results.some(r=>r.id===id)?id:results[0]?.id||"";
    $("dkScope").textContent=scope();
    $("dkTotal").textContent=fmt(results.length)+(f.batch?" 项":" 篇");
    context();
    const list=$("dkRows");
    list.innerHTML="";list.scrollTop=0;
    const where=results.findIndex(w=>w.id===activeID);
    // A link to a historical paper opens at its position, preserving date order.
    first=shown=Math.max(0,where-1);
    if(first)list.innerHTML=previousButton();
    more();details();updateUrl();
  }
  const previousButton=()=>first?'<button id="dkPrevious" data-do="previous">显示前 '+Math.min(first,60)+' 篇</button>':"";
  function previous(){
    const end=first;
    first=Math.max(0,first-60);
    $("dkPrevious").outerHTML=previousButton()+results.slice(first,end).map(rowHTML).join("");
  }
  const starBtn = w => `<button type="button" class="dk-star" aria-pressed="${!!book.get(w.id).star}" data-star="${esc(w.id)}" title="${book.get(w.id).star?"取消收藏":"收藏"}" aria-label="${book.get(w.id).star?"取消收藏":"收藏"}">${icon("star",18)}</button>`;
  function rowHTML(w) {
    const m=book.get(w.id);
    return `<div class="dk-row" data-row="${esc(w.id)}" data-current="${w.id===activeID}">
      <button data-open="${esc(w.id)}" aria-pressed="${w.id===activeID}">
        <span class="dk-meta"><b data-tone="${tone(w)}">${esc(typeName(w))}</b><time>${esc(w.date||w.year)}</time>
        ${m.state?'<em>'+presets[m.state]+'</em>':""}${m.note?icon("note",13):""}${m.pdf?icon("pdf",13):""}</span>
        <strong>${esc(w.zhTitle||w.title)}</strong>
        <span class="dk-authors">${esc(shortAuthors(w))}</span>
      </button>${starBtn(w)}</div>`;
  }
  function more(){
    const list=$("dkRows");$("dkMore")?.remove();
    const page=results.slice(shown,shown+60);shown+=page.length;
    list.insertAdjacentHTML("beforeend",page.map(rowHTML).join("")+ (shown<results.length?
      '<button id="dkMore" data-do="more">继续显示 '+Math.min(60,results.length-shown)+' 篇</button>':""));
    if(!results.length) list.innerHTML='<div class="dk-none">没有匹配记录<button data-do="clear">清除筛选</button></div>';
  }
  function links(w,all=false){
    const urls={...(w.links||{})};
    if(!urls.doi&&w.doi)urls.doi="https://doi.org/"+w.doi;
    if(!urls.arxiv&&w.arxivId)urls.arxiv="https://arxiv.org/abs/"+w.arxivId;
    if(!urls.ads)urls.ads="https://ui.adsabs.harvard.edu/search/q="+encodeURIComponent((w.doi?"doi":"title")+':"'+(w.doi||w.title)+'"');
    const label={doi:"DOI 原文",pdf:"在线 PDF",arxiv:w.arxivId?"arXiv 原文":"arXiv 检索",source:"原始来源",ads:"ADS",publisher:"期刊官网",record:"机构题录",data:"配套数据",project:"项目",catalog:"观测表",preprint:"预印本",supplement:"附录",related:"相关版本",correction:"勘误",original:"原文",bookChapter:"图书章节",discussion:"讨论",response:"回应",dateSource:"日期依据"};
    const covered=new Set();
    const preferred=["doi","pdf",...(w.arxivId?["arxiv"]:[]),"source","record","publisher","ads"];
    return [...new Set([...preferred,...Object.keys(label),...Object.keys(urls)])].map(k=>{
      const link=positive(urls[k]);
      if (!link || covered.has(link) || (!all&&covered.size>=4))return "";
      covered.add(link);
      return `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(label[k]||"来源")}${icon("out",13)}</a>`;
    }).join("");
  }
  function historyRow(e,w){
    let href="";
    if(e.source==="comet" && e.week && e.index>=0)href=url("comet",{week:e.week})+"#paper-"+e.week+"-"+e.index;
    if(e.source==="lunar")href=e.index>=0?url("lunar",e.week?{week:e.week}:{})+"#paper-"+(e.week||"all")+"-"+e.index:url("lunar",{q:e.arxivId||e.doi||w.title});
    if(e.source==="theses")href=url("theses",{q:w.arxivId||w.doi||w.title});
    const precision=e.week && e.date && e.date.length<10 ? "日期仅精确到"+(e.date.length===4?"年":"月")+"，周次为原归档位置" : "";
    return `<li><time>${esc(e.date||"日期未核")}</time><div>${esc(e.kind||sources[e.source]||"收录")}<small>${esc([precision,e.arxivId,e.doi].filter(Boolean).join(" · "))}</small></div>
      ${href?'<a href="'+esc(href)+'">'+esc(e.source==="comet"?e.week:"原记录")+icon("arrow",14)+'</a>':""}</li>`;
  }
  function single(w){
    const mark={...book.get(w.id),...drafts.get(w.id)};
    const firstDate=w.date||w.year;
    const published=w.publicationType==="journal-article" && w.events.find(e=>e.role==="formal")?.date;
    const degreeDate=w.degree && w.events.find(e=>e.role==="thesis")?.date;
    const later=published&&published!==firstDate?"期刊发表 "+published:
      degreeDate&&degreeDate!==firstDate?"学位论文 "+degreeDate:"";
    const timing=later?"最早记录 "+firstDate+" · "+later:firstDate;
    const topics=w.topics.map(x=>`<button data-topic="${esc(x)}" aria-pressed="${x===f.topic}">${esc(x)}</button>`).join("");
    const objects=w.objects.map(x=>`<a href="${esc(url("objects",{object:x}))}">${esc(x)}${icon("arrow",13)}</a>`).join("");
    const pills=objects+topics;
    const events=w.events.map(e=>historyRow(e,w)).join("");
    const precision=w.period?`<div class="dk-period"><strong>${w.period.date.length===4?"仅到年":"精确到月"} · ${esc(w.period.date)}</strong>
      ${esc(w.period.dateSource)}${w.period.conflict?`<p>日期有分歧　${esc(w.period.conflict)}</p>`:""}
      <div>${w.period.evidence.filter(positive).map((v,i)=>`<a rel="noopener noreferrer" target="_blank" href="${esc(v)}">核查来源 ${i+1} ↗</a>`).join("　")}</div></div>`:"";
    const summarize = `${precision}<div class="dk-tags">${pills}</div>
      ${w.abstract?'<h3>'+(w.localOnly?'来源摘要':w.metadataOnly?'题录说明':'中文摘要')+'</h3><p>'+esc(w.abstract)+'</p>':""}
      ${w.summary?'<div class="dk-summary"><h3>研究总结</h3><p>'+esc(w.summary)+'</p></div>':""}
      ${w.innovation?.length&&!w.metadataOnly?'<h3>研究要点</h3><ul>'+w.innovation.map(i=>'<li>'+esc(i)+'</li>').join("")+'</ul>':""}
      ${w.tags.length?'<h3>原文标签</h3><p class="dk-fine">'+esc(w.tags.join("　·　"))+'</p>':""}`;
    const versions=`${precision}<h3>时间记录</h3><ol class="dk-events">${events}</ol>
      <h3>访问来源</h3><div class="dk-actions">${links(w,true)}</div>
      <p class="dk-fine">${esc([w.doi&&"DOI "+w.doi,w.arxivId&&"arXiv "+w.arxivId,w.dateSource].filter(Boolean).join(" · "))}</p>
      <p class="dk-fine">保留原库的日期精度。同一项研究可能有多条公开记录。</p>`;
    const editor=`<label for="dkNote">阅读笔记</label>
      <textarea id="dkNote" rows="6" maxlength="50000" spellcheck="false" placeholder="记下方法、疑问或后续可以尝试的观测…">${esc(mark.note)}</textarea>
      <div class="dk-save"><span class="dk-fine" id="dkSaved" role="status">${drafts.has(w.id)?"尚未保存":mark.updated?"已保存到本机":"输入后自动保存"}</span><button data-do="save">保存笔记</button></div>
      <label for="dkTags">个人标签</label>
      <input id="dkTags" maxlength="1500" placeholder="用逗号分隔，如 掩星，待复现" value="${esc(mark.tags.join("，"))}">
      <p class="dk-fine">可在左栏按标签查找。每篇最多 32 个标签，每个标签最多 48 字。</p>
      <button data-do="versions">笔记历史</button> <button data-do="transfer">备份与迁移</button>`;
    return `<div class="dk-reader-head">
      <div class="dk-actionline"><button class="dk-back" data-do="showlist">${icon("back")}列表</button>
        <span class="dk-type" data-tone="${tone(w)}">${esc(status(w))}</span><span class="dk-date">${esc(timing)}</span>
        <select id="dkProgress" aria-label="阅读状态"><option value="">未标记</option>
          ${["todo","reading","done"].map(s=>'<option value="'+s+'" '+(s===mark.state?"selected":"")+'>'+presets[s]+'</option>').join("")}</select>${starBtn(w)}</div>
      <h1>${esc(w.zhTitle||w.title)}</h1>${w.title!==w.zhTitle?'<p class="dk-en">'+esc(w.title)+'</p>':""}
      <p class="dk-people">${esc(w.authors)}</p><p class="dk-journal">${esc(w.institution||w.journal)}</p>
      <div class="dk-actions">${links(w)}
        ${mark.pdf?`<button data-do="open" title="${esc(mark.pdf)}">${icon("pdf",15)}打开 PDF</button>`:`<button data-do="attach">${icon("pdf",15)}关联 PDF</button>`}</div>
      ${mark.pdf?'<div class="dk-file"><span>'+esc(mark.pdf)+'</span><button data-do="askDetach">解除关联</button></div>':""}
      </div>
      <div class="dk-tabs">${[["read","研究解读"],["history","版本与来源 · "+w.events.length],["notes","笔记与标签"]].map(([key,v])=>
        `<button data-tab="${key}" aria-pressed="${tab===key}">${icon(({read:"reading",history:"layers",notes:"note"})[key],16)}${v}</button>`).join("")}</div>
      <div class="dk-content">${tab==="read"?summarize:tab==="notes"?editor:versions}</div>`;
  }
  function details() {
    const w=byId.get(activeID), panel=$("dkDetail");
    if(w && tab==="notes" && !drafts.has(w.id))book.markSeen(w.id);
    panel.innerHTML=w?single(w):'<div class="dk-none">调整筛选条件后，在左侧列表选择一篇文献。</div>';
    panel.scrollTop=0;
    if(tab==="notes" && w)panel.scrollTop=panel.querySelector(".dk-tabs").offsetTop-panel.offsetTop;
  }
  function syncSelected(id){
    const selected=byId.get(id);
    if(!selected)return;
    const row=[...$("dkRows").querySelectorAll("[data-row]")].find(el=>el.dataset.row===id);
    if(row) row.outerHTML=rowHTML(selected);
    if(activeID===id){
      const mark=book.get(id);
      const star=$("dkDetail").querySelector(".dk-star");
      if(star)star.outerHTML=starBtn(selected);
      if($("dkProgress"))$("dkProgress").value=mark.state;
      if($("dkSaved"))$("dkSaved").textContent=drafts.has(id)?"尚未保存":"已保存到本机";
    }
    if(!objectMode) renderShelf();
  }
  const drafts=new Map();
  let unresolved=null;
  function act(fn) {
    saving++;
    edits=edits.then(fn).catch(error=>{
      const msg=error?.message || String(error);
      if($("dkConflict")?.open)$("dkConflictMsg").textContent=msg;
      else if($("dkTransfer")?.open)$("dkTransferMsg").textContent=msg;
      else alertUser(msg);
    }).finally(()=>saving--);
    return edits;
  }
  function showConflict(id,current){
    unresolved={id,current};
    const mine={...book.get(id),...drafts.get(id)};
    const text=v=>(v.note||"（空笔记）")+"\n标签　"+(v.tags.filter(Boolean).join("，")||"无");
    $("dkConflictPaper").textContent=byId.get(id)?.title||id;
    $("dkOther").textContent=text(current);$("dkMine").textContent=text(mine);
    $("dkConflictMsg").textContent="合并会保留两份笔记和全部标签。若超出限制，请先复制需要保留的文字。";
    if(!$("dkConflict").open)$("dkConflict").showModal();
  }
  function resolveConflict(mode){
    act(async()=>{
      if(!unresolved)return;
      const {id,current}=unresolved;
      if(mode==="useOther")await book.reload(id);
      else {
        const patch={...drafts.get(id)};
        if(mode==="combine"){
          if("note" in patch && patch.note!==current.note)patch.note=[current.note,patch.note].filter(Boolean).join("\n\n");
          if(patch.tags)patch.tags=[...new Set([...current.tags,...patch.tags].map(t=>t.trim()).filter(Boolean))];
        }
        if(patch.note?.length>50000 || patch.tags?.length>32 || patch.tags?.some(t=>t.length>48))throw Error("超出笔记或标签长度限制，请先复制需要保留的文字，选择保留其中一份。");
        try{await book.save(id,patch,{expected:current,checkpoint:true});}
        catch(error){if(error.current){showConflict(id,error.current);return;}throw error;}
      }
      drafts.delete(id);unresolved=null;
      $("dkConflict").close();refreshAfterEdit();
    });
  }
  function edit(id,patch,reevaluate=false,typing=false) {
    const writing=typeof patch==="object" && ("note" in patch || "tags" in patch);
    const draft=writing?{...drafts.get(id),...patch}:null;
    if(writing)drafts.set(id,draft);
    if (id===activeID && $("dkSaved")) $("dkSaved").textContent="正在保存…";
    act(async()=>{
      if(writing && unresolved?.id===id)return;
      try{
        await book.save(id, typeof patch==="function" ? patch(book.get(id)) : draft||patch,{typing,checkpoint:writing&&!typing});
      }catch(error){
        if(id===activeID && $("dkSaved"))$("dkSaved").textContent="尚未保存";
        if(writing && error.current){showConflict(id,error.current);return;}
        throw error;
      }
      if(writing && drafts.get(id)===draft)drafts.delete(id);
      if(reevaluate && f.folder!=="all" || writing && patch.tags && (f.tag===trash || book.get(id).tags.includes(trash)))refresh();
      else syncSelected(id);
    });
  }
  function refreshAfterEdit(){
    if(!$("dkRows"))return;
    if(!objectMode)renderShelf();
    refresh();
  }
  function historyPreview(){
    $("dkPreview").textContent=book.get(activeID).history?.[Number($("dkVersion").value)]?.note||"";
  }
  function showHistory(){
    const history=book.get(activeID).history||[];
    if(!history.length){alertUser("还没有旧笔记。");return;}
    $("dkVersion").replaceChildren(...history.map((h,i)=>new Option((i+1)+"　"+(h.updated?new Date(h.updated).toLocaleString("zh-CN"):"早期记录")+" · "+h.note.length+" 字",String(i))));
    historyPreview();$("dkVersions").showModal();
  }
  function transfer(action){
    if(drafts.size||composing){alertUser("请先保存笔记。");return;}
    const dialog=$("dkTransfer"),message=$("dkTransferMsg");
    const buttons=dialog.querySelectorAll("button");
    buttons.forEach(b=>b.disabled=true);
    message.textContent="正在处理，请稍候…";
    act(async()=>{
      if(action!=="import"){
        const value=await book.backup({full:action==="exportFull",attachments:$("dkIncludePdfs").checked});
        if(value===undefined){message.textContent="已取消导出。";return;}
        const r=typeof value==="number"?{count:value,parts:1,attachments:0,skipped:[]}:value;
        message.textContent="已导出 "+r.count+" 条阅读记录，共 "+r.parts+" 个文件。"+
          (action==="exportFull"?"已包含本机周报资料及 "+r.attachments+" 个 PDF。":"")+
          (r.skipped.length?"\n以下 PDF 无法读取或超过限制，请单独保存。\n"+r.skipped.join("\n"):"");
        return;
      }
      const r=await book.restore();
      if(!r){message.textContent="已取消导入。";return;}
      const w=r.weekly;
      message.textContent="已导入 "+r.count+" 条阅读记录，跳过 "+r.skipped+" 条。"+
        (w?"\n新增题录 "+w.added+" 条，任务 "+w.tasks+" 项，历史 "+w.history+" 条。"+
          (w.settings?"已恢复检索设置。":"已保留本机设置。")+(w.invalidTasks?"另有 "+w.invalidTasks+" 项任务未通过来源或格式检查，已跳过。":""):"")+
        (r.attachments||r.pdfSkipped?"\n已恢复 PDF "+r.attachments+" 个，已有或无法保存 "+r.pdfSkipped+" 个。":"")+
        (r.unmatched?"\n以下 "+r.unmatched.length+" 项未能唯一匹配，已跳过。请保留原备份。\n"+r.unmatched.join("\n"):"")+
        (r.last===false?"\n请继续导入下一分卷。":"");
      if(w)dialog.querySelector("[data-do=reload]").hidden=false;
      if(!dialog.querySelector("[data-do=reload]").hidden)message.textContent+="\n全部分卷导入后请重新载入文献库。";
      refreshAfterEdit();
    }).finally(()=>buttons.forEach(b=>b.disabled=false));
  }
  function reset(){
    const current=f.object;
    f=resetState();activeID="";tab="read";
    if(objectMode)f.object=current||findObject("67P")||objects[0]?.[0]||"";
    pane();
  }
  function click(event){
    const el=event.target.closest("button");if(!el||!root.contains(el))return;
    const d=el.dataset;
    if (d.star){edit(d.star,m=>({star:!m.star}),true);return;}
    if(d.open) {
      const last=activeID;activeID=d.open;tab="read";
      for(const row of $("dkRows").querySelectorAll("[data-row]")){
        const chosen=row.dataset.row===activeID;
        if(chosen||row.dataset.row===last){
          row.dataset.current=String(chosen);
          row.querySelector("[data-open]").setAttribute("aria-pressed",String(chosen));
        }
      }
      root.classList.add("has-paper");details();updateUrl();return;
    }
    if(d.tab){tab=d.tab;details();return;}
    if(d.topic){
      f.topic=d.topic===f.topic?"":d.topic;$("dkTopic").value=f.topic;
      root.classList.remove("has-paper");refresh("");return;
    }
    if(d.obj){
      f=resetState();f.object=d.obj;activeID="";tab="read";
      root.classList.remove("show-shelf","has-paper");pane();return;
    }
    if(d.folder||d.source||d.tag||d.batch){
      const key=d.folder?"folder":d.source?"source":d.batch?"batch":"tag";
      f=resetState();f[key]=d[key];activeID="";tab="read";
      root.classList.remove("show-shelf","has-paper");pane();return;
    }
    const id=activeID;
    switch(d.do){
      case "counts":$("dkCounts").innerHTML=countsView();$("dkCounts").showModal();break;
      case "more":more();break;
      case "previous":previous();break;
      case "showlist":root.classList.remove("has-paper");break;
      case "shelf":root.classList.toggle("show-shelf");break;
      case "clear":root.classList.remove("show-shelf","has-paper");reset();break;
      case "transfer":$("dkTransferMsg").textContent="";$("dkTransfer").showModal();break;
      case "import":case "exportFull":case "export":transfer(d.do);break;
      case "reload":{
        const reason=window.SkyWeeklyActivity?.()||window.SkyResearch?.busy?.()||
          ($("scholarDialog")?.dataset.state==="loading"?"请等待联网检索完成。":"");
        if(reason)$("dkTransferMsg").textContent=reason;
        else if(!saving&&!drafts.size&&!composing)location.reload();
        break;
      }
      case "versions":act(showHistory);break;
      case "revert":{
        const note=$("dkPreview").textContent;
        $("dkVersions").close();
        if(note){$("dkNote").value=note;edit(id,{note});}
        break;
      }
      case "combine":case "useMine":case "useOther":resolveConflict(d.do);break;
      case "backchart":showCharts();break;
      case "save":edit(id,{note:$("dkNote").value,tags:$("dkTags").value.split(/[,，;；]/)});break;
      case "askDetach":$("dkDetach").showModal();break;
      case "cancelDetach":$("dkDetach").close();break;
      case "attach":case "detach":case "open":
        if(d.do==="detach")$("dkDetach").close();
        act(async()=>{
          await book.pdf(d.do,id);
          if(d.do!=="open"){if(!objectMode)renderShelf();refresh();}
        });break;
    }
  }
  let composing=false;
  function input(event) {
    if(event.isComposing||composing)return;
    const t=event.target;
    if(t.id==="deskSearch"){f.q=t.value;root.classList.remove("has-paper");refresh("");}
    if(t.id==="objSearch")objectChoices();
    if(t.id==="dkNote")edit(activeID,{note:t.value},false,true);
    if(t.id==="dkTags")edit(activeID,{tags:t.value.split(/[,，;；]/)},false,true);
  }
  function change(event) {
    const t=event.target;
    if(t.id==="dkVersion"){historyPreview();return;}
    if(t.id==="dkProgress"){edit(activeID,{state:t.value},true);return;}
    const key=({periodPrecision:"precision",periodMonth:"month",dkOrder:"order",dkYear:"year",dkTopic:"topic",dkKind:"kind"})[t.id];
    if(key){
      if(key==="year" || key==="precision")f.month="";
      f[key]=t.value;root.classList.remove("has-paper");refresh("");}
  }
  function showCharts() {
    document.title="统计分析 · 天文文献库";root.className="";
    root.innerHTML='<div id="dkFigures"></div>';
    window.SkyCharts.render($("dkFigures"),rows,{catalog:C,filters:Object.fromEntries(params),onPick:pick=>{
      f={...resetState(),...pick,ids:new Set(pick.ids)};
      activeID="";tab="read";objectMode=false;
      root.className="reader-grid";document.title="图表选取 · 天文文献库";pane();window.scrollTo(0,0);
    }});
  }
  function resolveTitle(rows,title,source){
    const matches=rows.filter(w=>w.title===title && (!source || w.sources.includes(source)));
    return matches.length===1 ? matches[0].id : "";
  }
  function prepare(){
    f=resetState();
    for (const k in f) {
      const key=k==="topic"?"direction":k;
      if(params.has(key))f[k]=params.get(key);
    }
    if (!Object.hasOwn(presets,f.folder))f.folder="all";
    if (!Object.hasOwn(sources,f.source))f.source="";
    if (objectMode||!Object.hasOwn(C.coverage?.editions||{},f.batch))f.batch="";
    if(f.source!=="archive"||!["year","month","conflict"].includes(f.precision))f.precision="";
    if(f.source!=="archive"||f.precision==="year"||!/^(0[1-9]|1[0-2])$/.test(f.month))f.month="";
    if (objectMode)f.object=findObject(f.object)||findObject("67P")||objects[0]?.[0]||"";
    else f.object="";
    if(params.has("id"))activeID=book.resolveId(params.get("id"));
    if(params.has("fromWeek"))activeID=rows.find(w=>w.events.some(e=>e.source==="comet"&&e.week===params.get("fromWeek")&&e.index===Number(params.get("card"))))?.id||"";
    if(params.has("fromTitle"))activeID=resolveTitle(rows,params.get("fromTitle"),f.source);
    if(!activeID && params.has("fromTitle"))f.q=params.get("fromTitle");
    root.className="reader-grid";
    if (activeID)root.classList.add("has-paper");
    pane();
  }
  async function start(){
    root.hidden=false;
    let warning="";
    try {await book.open();} catch(error) {warning=error.message;window.SkyNotebookLoadError=warning;window.skyStorageFailed=true;}
    root.addEventListener("click",click);
    root.addEventListener("input",input);
    root.addEventListener("change",change);
    root.addEventListener("compositionstart",()=>composing=true);
    root.addEventListener("compositionend",e=>{composing=false;input(e);});
    window.addEventListener("beforeunload",e=>{if(saving||drafts.size||composing){e.preventDefault();e.returnValue="";}});
    root.addEventListener("keydown",e=>{if(e.key==="Escape")root.classList.remove("show-shelf","has-paper");});
    if(params.get("topic")==="coverage"){
      root.className="";window.SkyCoverage.render(root,C,params);
    }else if(params.get("topic")==="charts")showCharts(); else prepare();
    if(warning) {
      const hint=document.createElement("div");hint.id="storageWarning";hint.textContent=warning;
      root.before(hint);
    }
    window.libraryReady=true;
  }
  window.SkyDesk={rows,refreshAfterEdit,busy:()=>saving>0||composing||drafts.size>0,start,filter,category,words,findObject,esc,positive,resolveTitle};
  Object.defineProperty(window.SkyDesk,"book",{value:book});
})();
