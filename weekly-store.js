// SPDX-License-Identifier: MIT
// The local overlay never writes through to the signed-off library or the notebook.
(function (g) {
  "use strict";
  const engine=g.SkyWeeklyEngine, defaults=g.SkyWeeklyPresets;
  const fresh=()=>({version:1,keywords:engine.normalize(defaults),options:{customOnly:false,
    sources:[...engine.providers],maxPages:0,searchVersion:2},items:[],run:null,history:[],queue:[],
    historyLimit,historyMiB:2});
  const bridge=g.webkit?.messageHandlers?.weeklyStore;
  let database, serial=Promise.resolve(), snapshot;
  const clone=v=>JSON.parse(JSON.stringify(v));
  function db() {
    if(!database) database=new Promise((resolve,reject)=>{
      const req=indexedDB.open("sky-library-weekly-v1",1);
      req.onupgradeneeded=()=>req.result.createObjectStore("local");
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>resolve(req.result);
    });
    return database;
  }
  async function exchange(expected,body) {
    const writing=body!==undefined;
    if(bridge) return bridge.postMessage(writing?{op:"write",body,expected}:{op:"read"});
    const database=await db();
    return new Promise((resolve,reject)=>{
      const tx=database.transaction("local",writing?"readwrite":"readonly"), store=tx.objectStore("local");
      const read=store.get("v1");
      let raw="", conflict=false;
      read.onsuccess=()=>{
        raw=read.result||"";
        if(writing) {
          if(raw!==expected){conflict=true;tx.abort();return;}
          store.put(body,"v1");
        }
      };
      tx.onabort=()=>reject(conflict?Error("其他窗口已更新，请重新载入。"):tx.error);
      tx.oncomplete=()=>resolve(writing?true:raw);
    });
  }
  async function init(){
    if(!snapshot) snapshot=(async()=>{
      const raw=await exchange()||"", value=raw?JSON.parse(raw):fresh();
      if(value.version!==1||!Array.isArray(value.items)||!value.options||!value.keywords)
        throw new Error("本机周报格式无法识别，已停止写入，原数据保留。");
      // Migrate the old untouched defaults only. A saved search keeps its own
      // options, page offsets and keywords until the reader starts a new one.
      const o=value.options;
      if(value.queue===undefined)value.queue=[];
      if(!Array.isArray(value.queue))throw Error("本机续查队列格式无法识别，已停止写入，原数据保留。");
      value.historyLimit??=historyLimit;
      value.historyMiB??=2;
      if(!o.searchVersion&&!o.customOnly&&o.maxPages===2&&o.sources?.join(",")==="arxiv,crossref,datacite"
        &&JSON.stringify(value.keywords)===JSON.stringify(engine.normalize(defaults)))value.options=fresh().options;
      return {raw,value};
    })().catch(e=>{snapshot=null;throw e;});
    return snapshot;
  }
  async function read(){await serial;return clone((await init()).value);}
  // An export should include writes from other windows. Don't replace our
  // CAS snapshot or a stale editor could overwrite them on its next write.
  async function freshRead(){
    await serial;
    const raw=await exchange()||"";
    return raw?JSON.parse(raw):fresh();
  }
  function edit(change) {
    const action=serial.then(async()=>{
      const prev=await init(), value=clone(prev.value);
      change(value);
      let raw=JSON.stringify(value);
      // Prefer evicting old, read-only comparisons over losing a new page.
      while(bytes(raw)>50*1024*1024 && value.history?.length>1){
        value.history.pop();
        raw=JSON.stringify(value);
      }
      if(bytes(raw)>50*1024*1024)
        throw Error("本机检索数据超过 50 MiB，未保存本次变更。可先备份，再归档不需要续查的任务。");
      if(raw!==prev.raw && await exchange(prev.raw,raw)!==true) throw Error("未能保存本机周报。");
      snapshot=Promise.resolve({raw,value});
      return clone(value);
    });
    serial=action.catch(()=>{});
    return action;
  }
  // A compact comparison is separate from a queued job. Only the latter
  // needs the provider's pending requests and the original search terms.
  const bytes=s=>new TextEncoder().encode(s).length;
  const historyLimit=20;
  function setHistoryLimits(state,limit,mib){
    if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(mib)||mib<1||mib>8)
      throw Error("请填写 1 到 100 次和 1 到 8 MiB 的整数。");
    state.historyLimit=limit;
    state.historyMiB=mib;
    const history=(state.history||[]).slice(0,limit);
    const capacity=mib*1024*1024;
    while(history.length>1&&bytes(JSON.stringify(history))>capacity)history.pop();
    if(history.length&&bytes(JSON.stringify(history))>capacity){
      history[0]={...history[0],summaryOnly:true,rows:[],updated:[],undated:[]};
    }
    state.history=history;
  }
  function historyRow(row){
    const R=g.SkyResults, url=R.sourceURL(row), out={};
    for(const k of ["source","date","datePrecision","title","kind","publicationType","version","noticeId"]){
      if(typeof row[k]==="string" && row[k])out[k]=row[k];
    }
    if(row.authors)out.authors=String(row.authors).slice(0,180);
    for(const k of ["doi","conceptDoi","preprintDoi","correctsDoi"]){
      const d=R.doiKey(row[k]); if(d)out[k]=d;
    }
    const id=R.arxivKey(row.arxivId||row.arxivBaseId);
    if(id)out.arxivId=id;
    if(url)out.url=url;
    if(row.versionDois?.length)out.versionDois=unique(row.versionDois.map(R.doiKey));
    if(row.versionTitles?.length)out.versionTitles=unique(row.versionTitles.filter(t=>typeof t==="string"));
    return out;
  }
  function historySnapshot(run){
    const {week,options={},keywords={},done=[],pending=[],deferred=[]}=run;
    const issues=[];
    function issue(t,type,why){
      const part=t.part||(Number.isInteger(t.offset)&&t.size?t.offset+1+"–"+(t.offset+t.size):"");
      issues.push({type,source:t.source,label:t.label,page:t.page,part,why:String(why||"").slice(0,200)});
    }
    for(const t of pending) issue(t,t.error?"失败":"未读",t.error);
    for(const t of deferred) issue(t,"后续分页");
    for(const t of done) if(t.warning||t.truncated)issue(t,"待核",t.warning);
    const saved={week:{id:week.id,start:week.start,end:week.end},startedAt:run.startedAt||"",
      sources:(options.sources||[]).filter(k=>!options.customOnly||!engine.moduleFor(k)),
      terms:Object.values(keywords).reduce((n,v)=>n+(Array.isArray(v)?v.length:0),0),
      customOnly:!!options.customOnly,maxPages:options.maxPages||0,read:done.length,
      failed:pending.filter(t=>t.error).length,pending:pending.length,deferred:deferred.length,
      checks:run.checks?.length||0,retries:run.retries?.length||0,
      issueCount:issues.length,issues:issues.slice(0,200),counts:{}};
    for(const key of ["rows","undated","updated"]){
      saved[key]=(run[key]||[]).map(historyRow);
      saved.counts[key]=saved[key].length;
    }
    return saved;
  }
  function archive(state,run){
    const entry=historySnapshot(run);
    entry.archivedAt=new Date().toISOString();
    state.history=[entry,...(state.history||[])];
    setHistoryLimits(state,state.historyLimit??historyLimit,state.historyMiB??2);
  }
  function startRun(state,fields,next){
    if(state.run){
      archive(state,state.run);
      if(state.run.pending?.length||state.run.deferred?.length)(state.queue??=[]).unshift(state.run);
    }
    next.startedAt ||= new Date().toISOString();
    Object.assign(state,fields,{run:clone(next)});
  }
  function switchRun(state,index,archiveOnly=false){
    if(!Number.isInteger(index)||index<0||!state.queue?.[index])throw Error("请重新选择续查任务。");
    const [selected]=state.queue.splice(index,1);
    if(archiveOnly){archive(state,selected);return;}
    // Swapping must preserve even completed but not yet collected results.
    if(state.run)state.queue.unshift(state.run);
    state.run=selected;
  }
  function compareHistory(previous,current){
    if(previous.week.id!==current.week.id)throw Error("只能比较同一周的检索。");
    if(previous.summaryOnly||current.summaryOnly)throw Error("该次检索仅保留摘要，无法逐条对比。");
    const index=rows=>g.SkyResults.lookup(rows.map((r,id)=>({...r,id})));
    const after=index(current.rows), before=index(previous.rows);
    const byNew=current.rows.map(()=>[]), missing=[], added=[], merged=[], shared=[];
    // A former list can contain several versions now represented by one
    // citation. Resolve old to new first and check the reverse for splits.
    const oldSeen=new Set();
    previous.rows.forEach((row,i)=>{
      const match=after.match(row);
      if(match){byNew[match.id].push(row);oldSeen.add(i);}
    });
    current.rows.forEach((row,i)=>{
      const older=byNew[i];
      if(!older.length){
        const match=before.match(row);
        if(!match){added.push(row);return;}
        older.push(previous.rows[match.id]);oldSeen.add(match.id);
      }
      shared.push(row);
      if(older.length>1)merged.push({row,older});
    });
    previous.rows.forEach((row,i)=>{if(!oldSeen.has(i))missing.push(row);});
    return {added,missing,merged,shared};
  }
  function group(r){
    if(r.topic==="custom") return "personal";
    if(r.topic==="lunar") return "lunar";
    return r.publicationType==="dissertation"?"theses":"comet";
  }
  const unique=xs=>[...new Set(xs.filter(Boolean))];
  const roleOf=r=>({
    "journal-article":"formal",dissertation:"thesis",dataset:"dataset",imported:"imported",
    "conference-abstract":"conference","proceedings-article":"meeting",
    "accepted-manuscript":"accepted",preprint:r.source==="arxiv"?"arxiv":"preprint",
    "posted-content":"posted-content",software:"software",erratum:"correction",circular:"circular",telegram:"telegram"
  })[r.publicationType]||"report";
  function linksFor(title,doi,arxivId) {
    const subject=doi?'doi:"'+doi+'"':'title:"'+title.replaceAll('"',"")+'"';
    return {
      doi:g.SkyResults.doiURL(doi),
      arxiv:g.SkyResults.arxivURL(arxivId)||"https://arxiv.org/search/?query="+encodeURIComponent(title)+"&searchtype=title",
      ads:"https://ui.adsabs.harvard.edu/search/q="+encodeURIComponent(subject)+"&sort=date%20desc"
    };
  }
  function toWork({row:r,id,week}){
    const source=group(r), doi=g.SkyResults.doiKey(r.doi), arxivId=g.SkyResults.arxivKey(r.arxivId);
    const year=Number(r.date.slice(0,4))||null, thesis=r.publicationType==="dissertation";
    const degree=thesis?(["master","doctor"].includes(r.degree)?r.degree:"unknown"):"";
    const role=roleOf(r), kind=role==="formal"?"正式发表":role==="arxiv"?"arXiv 首次提交":r.kind;
    const event={date:r.date,kind,role,source,week:source==="theses"||role==="imported"?"":week.id,doi,arxivId,index:-1};
    const events=[event];
    // Provider hits for the same paper can be merged before confirmation.
    // Keep both dated events without counting the weekly card twice.
    if(role==="formal" && arxivId && r.submitted>=week.start && r.submitted<=week.end && /^\d{4}-\d\d-\d\d$/.test(r.submitted)) {
      events.push({...event,date:r.submitted,role:"arxiv",kind:"arXiv 首次提交"});
    }
    const simulation=[];
    if(source==="lunar" && r.simulation){
      const text=r.title+" "+(r.reason||"");
      if(/laboratory|\blab\b|experiment|simulant|实验|實驗/i.test(text)) simulation.push("lab");
      if(/detection|camera|telescope|synthetic image|instrument|仪器|观测|觀測/i.test(text)) simulation.push("observing");
      if(!simulation.length||/hydro|radiative|ejecta|luminous efficiency|流体|辐射/i.test(text)) simulation.push("physics");
    }
    const lunarCategory=source!=="lunar"?"":/mission|cubesat|spacecraft|任务/i.test(r.title)?"mission":
      /instrument|detection|telescope|camera|instrumentation|仪器/i.test(r.title)?"instrument":
      /flux|population|通量/i.test(r.title)?"flux":simulation.length?"physics":"observation";
    const language=String(r.language||"").split(/[-_]/)[0].toLowerCase();
    const external=g.SkyResults.sourceURL(r)||g.SkyResults.sourceURL({source:r.urlSource,url:r.sourceUrl});
    const links=linksFor(r.title,doi,arxivId), details=g.SkyResults.versions(r,{},r);
    if(external) links.source=external;
    if(external && r.noticeId) details.noticeId=r.noticeId;
    if(r.version) details.version=r.version;
    if(r.correctsDoi && role==="correction") {
      details.correctsDoi=g.SkyResults.doiKey(r.correctsDoi);
      links.original=g.SkyResults.doiURL(details.correctsDoi);
    }
    const related=details.conceptDoi||details.versionDois?.[0];
    if(related && related!==doi) links.related=g.SkyResults.doiURL(related);
    return {id,title:r.title,zhTitle:"",authors:r.authors||"",journal:r.journal||"",doi,arxivId,year,date:r.date,...details,
      ...(role==="imported"?{datePrecision:r.datePrecision}:{}),
      publicationType:r.publicationType,status:r.kind,degree,degreeYear:degree&&r.degreeYear!==null?year:null,institution:degree?r.institution||"待核":"",
      language:["zh","en","ja","fr","de","tr"].includes(language)?language:"",
      abstract:r.abstract||"",summary:"",innovation:[],tags:unique(["本机收录",r.reason]),sources:unique([source,"personal"]),
      simulation,lunarCategory,links,events,aliases:[],objects:[],topics:[],authorNames:[],localOnly:true};
  }
  const isImport=row=>row.source==="import"&&row.topic==="custom"&&row.publicationType==="imported";
  const eligible=row=>row.title && (isImport(row)||row.datePrecision==="day" && !!(g.SkyResults.doiKey(row.doi) ||
    g.SkyResults.arxivKey(row.arxivId) || g.SkyResults.sourceURL(row)));
  function classify(row,works,confirmed=false){
    const old=Array.isArray(works)?(()=>{
      const id=g.SkyResults.merge([row],works)[0].localId;
      return id && works.find(w=>w.id===id);
    })():works.match(row);
    const history=old?.events||[];
    const sameDoi=!!old&&!!g.SkyResults.doiKey(row.doi)&&g.SkyResults.doiKey(row.doi)===g.SkyResults.doiKey(old.doi);
    const unknown=sameDoi&&history.some(e=>(!e.role||e.role==="unknown")&&e.date===row.date&&
      (!e.doi||g.SkyResults.doiKey(e.doi)===g.SkyResults.doiKey(row.doi)));
    const formal=old && row.datePrecision==="day" && row.publicationType==="journal-article" && !!g.SkyResults.doiKey(row.doi) &&
      (unknown||["preprint","posted-content","accepted-manuscript"].includes(old.publicationType) ||
       history.some(e=>["arxiv","preprint","accepted"].includes(e.role))) &&
      !history.some(e=>e.role==="formal");
    // A catalogue refresh may deliver the journal card before a previously
    // confirmed local first submission. Keep that earlier week's event, but
    // never import a later upload as a new paper or treat a revision as v1.
    const published=history.find(e=>e.role==="formal")?.date||
      (old?.publicationType==="journal-article"?old.date:"");
    const firstDate=row.source==="arxiv"&&row.publicationType==="preprint"&&(!row.submitted||row.submitted===row.date)?
      row.date:published&&row.publicationType==="journal-article"&&row.datePrecision==="day"&&row.date===published&&row.submitted&&
        row.submitted>=engine.weekOf(row.date).start&&row.submitted<=engine.weekOf(row.date).end?row.submitted:"";
    const first=!!published&&!!firstDate&&!!g.SkyResults.arxivKey(row.arxivId)&&row.datePrecision==="day"&&
      (confirmed||firstDate<=published)&&!history.some(e=>e.role==="arxiv"||e.role==="preprint"&&e.date===firstDate);
    const possibleVersion=!old && Array.isArray(works) && g.SkyResults.possibleVersion(row,works);
    const promote=old?.publicationType==="imported"&&!isImport(row);
    return {match:old?.id||"",formal:!!formal,add:!!eligible(row)&&(!old||!!formal||first||promote),...(first?{first}:{}),
      ...(promote?{promote}:{}),
      ...(possibleVersion?{possibleVersion}:{})};
  }
  function publication(old,w){
    const doi=w.doi||old.doi, arxivId=g.SkyResults.arxivKey(old.arxivId||old.arxivBaseId||w.arxivId);
    const links={...old.links,...linksFor(old.title,doi,arxivId)};
    if(old.doi && g.SkyResults.doiKey(old.doi)!==doi)
      links.preprint=old.links?.preprint||g.SkyResults.doiURL(g.SkyResults.doiKey(old.doi));
    return {...g.SkyResults.versions(old,w,{...old,doi}),doi,arxivId,links,journal:w.journal||old.journal,
      currentPublicationMetadata:{...old.currentPublicationMetadata,published:{date:w.date,precision:"day"}}};
  }
  function freshEvents(history,events){
    return events.filter(e=>!history.some(old=>(old.role||old.kind)===(e.role||e.kind) &&
      (e.date===old.date || (e.role||e.kind)==="arxiv")));
  }
  function mergeEvents(history,events){
    const merged=history.slice();
    for(const event of freshEvents(history,events)){
      // "unknown" is an existing event without a verified type. Resolve the
      // same day in the overlay while preserving its position and provenance.
      const index=(event.role||event.kind)==="formal"?merged.findIndex(e=>
        (e.role==="unknown"||!e.role&&e.kind==="unknown")&&e.date===event.date&&
        (!e.doi||g.SkyResults.doiKey(e.doi)===event.doi)):-1;
      if(index<0)merged.push(event);
      else merged[index]={...merged[index],...event};
    }
    return merged;
  }
  function preprint(old,w){
    const arxivId=g.SkyResults.arxivKey(w.arxivId);
    return {...g.SkyResults.versions(old,w,old),arxivId,
      links:{...old.links,arxiv:g.SkyResults.arxivURL(arxivId)}};
  }
  function combine(old,w,{formal,first,promote}){
    if(!old) return w;
    // Never replace a curated title, abstract, Chinese text, or notebook ID.
    const aliases=unique([...(old.aliases||[]),w.id]).filter(id=>id!==old.id);
    const sources=unique([...(old.sources||[]),"personal"]);
    if(promote)return {...w,id:old.id,aliases,...g.SkyResults.versions(old,w,w),
      authors:w.authors||old.authors,events:[...old.events,...w.events]};
    if(!formal&&!first) return {...old,...g.SkyResults.versions(old,w,old),aliases,sources};
    const meta=first?preprint(old,w):publication(old,w), history=old.events||[];
    return {...old,...meta,aliases,sources:unique([...sources,...w.sources]),
      ...(formal?{publicationType:w.publicationType,status:w.status}:{}),
      events:mergeEvents(history,w.events.map(e=>({...e,arxivId:meta.arxivId})))};
  }
  const newId=()=>"local-"+Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
  function itemIndex(items,works){
    const index=g.SkyResults.lookup(works);
    // Other tabs and repeated actions may have passed a view without these
    // local additions. Reconcile against both the curated and the private set.
    for(const item of items){
      const old=index.match(item.row);
      if(old?.id===item.id||old?.aliases?.includes(item.id)) continue;
      index.put(combine(old,toWork(item),classify(item.row,index,true)));
    }
    return index;
  }
  function append(items,rows,works){
    const index=itemIndex(items,works);
    for(const row of rows){
      const state=classify(row,index);
      if(!state.add) continue;
      const item={id:newId(),week:isImport(row)?null:engine.weekOf(row.date),row:{...row}};
      items.push(item);
      index.put(combine(index.match(row),toWork(item),state));
    }
  }
  // Imported citations describe a private reader's collection. A citation
  // date alone doesn't establish a first posting or a journal publication.
  function importCitations(items,citations,works=[]){
    const R=g.SkyResults,index=itemIndex(items,works);
    const result={added:0,duplicates:0,invalid:0};
    const clean=v=>R.plain(v).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ").replace(/[\ud800-\udfff]/gu," ").trim();
    const name=v=>typeof v==="string"?clean(v):clean(v?.literal)||[clean(v?.family),clean(v?.given)].filter(Boolean).join(", ");
    const identity=row=>clean(row.title).normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"")+
      "|"+(row.date||"").slice(0,4)+"|"+clean(row.authors).toLowerCase();
    const plainTitles=new Set();
    for(const w of [...works,...items.map(item=>item.row)])if(!w.doi&&!w.arxivId)plainTitles.add(identity(w));
    for(const c of citations){
      const title=clean(c?.title);
      if(!title){result.invalid++;continue;}
      const doi=R.doiKey(c.doi),arxivId=R.arxivKey(c.arxiv||c.arxivId)||R.arxivDOI(doi);
      const authors=Array.isArray(c.authors)?c.authors.map(name).filter(Boolean).join("; "):clean(c.authors);
      let date=String(c.date||c.year||"").trim();
      if(!/^[1-9]\d{3}(?:-(?:0[1-9]|1[0-2])(?:-\d\d)?)?$/.test(date)||
        date.length===10&&(!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))
        date=/^[1-9]\d{3}$/.test(String(c.year))?String(c.year):"";
      const datePrecision=({10:"day",7:"month",4:"year"})[date.length]||"unknown";
      const row={title,authors,journal:clean(c.venue||c.journal),date,datePrecision,doi,arxivId,
        source:"import",sources:["import"],topic:"custom",publicationType:"imported",kind:"本机导入"};
      const titleOnly=!doi&&!arxivId;
      if(index.match(row)||titleOnly&&plainTitles.has(identity(row))){result.duplicates++;continue;}
      const item={id:newId(),week:null,row};
      items.push(item);
      index.put(toWork(item));
      if(titleOnly)plainTitles.add(identity(row));
      result.added++;
    }
    return result;
  }
  function catalogue(base,items) {
    const works=base.works.slice(), indexes=new Map(works.map((w,i)=>[w.id,i]));
    const index=g.SkyResults.lookup(works), positions=new Map();
    const weeks=new Set(Object.values(base.coverage?.years||{}).flatMap(y=>y.empty||[]));
    for(const w of works) for(const e of w.events||[]) {
      if(e.source==="comet"&&e.week)weeks.add(e.week);
      if(e.index>=0) {
        const key=e.source+"|"+e.week;
        positions.set(key,Math.max(positions.get(key)||0,e.index+1));
      }
    }
    let eventCount=base.eventCount||0, weekCount=base.weekCount||0, newestWeek=base.newestWeek, oldestWeek=base.oldestWeek;
    for(const item of items) {
      const w=toWork(item), old=index.match(item.row), state=classify(item.row,index,true);
      if(!old && !state.add) continue;
      if(state.add){
        const event=w.events[0], key=event.source+"|"+event.week;
        const prior=old?.events?.find(e=>e.source===event.source&&e.week===event.week&&e.index>=0);
        // Match the card positions in reports(). Both publication events may
        // link to the same card when submitted and published in one week.
        const slot=prior?.index??(positions.get(key)||0);
        if(!prior) positions.set(key,slot+1);
        for(const e of w.events) e.index=slot;
        const history=old?.events||[];
        eventCount+=mergeEvents(history,w.events).length-history.length;
        if(event.source==="comet" && !weeks.has(event.week)) {
          weeks.add(event.week);
          weekCount++;
          if(!newestWeek||event.week>newestWeek)newestWeek=event.week;
          if(!oldestWeek||event.week<oldestWeek)oldestWeek=event.week;
        }
      }
      const result=combine(old,w,state);
      if(old) works[indexes.get(old.id)]=result;
      else {indexes.set(w.id,works.length);works.push(result);}
      index.put(result);
    }
    for(const {row} of items) {
      const correction=correctionLink(row,index);
      if(!correction) continue;
      const i=indexes.get(correction.id);
      works[i]=withCorrection(works[i],correction.url);
    }
    return {...base,works,weekCount,newestWeek,oldestWeek,eventCount};
  }
  function correctionLink(row,index){
    const doi=g.SkyResults.doiKey(row.correctsDoi);
    if(!doi || row.publicationType!=="erratum") return;
    const original=index.match({doi}), note=index.match(row);
    if(original && note?.doi && original.id!==note.id)
      return {id:original.id,url:g.SkyResults.doiURL(g.SkyResults.doiKey(note.doi))};
  }
  function withCorrection(w,url){
    return !url||w.links?.correction?w:{...w,links:{...w.links,correction:url}};
  }
  const categoryLabels={observation:"观测事件",flux:"通量与来源",physics:"光变与物理",instrument:"仪器与算法",mission:"任务与联测",
    interstellar:"星际天体",mainbelt:"主带与活跃小天体",core:"彗星与小天体",method:"方法工具"};
  function card(item) {
    const w=toWork(item),r=item.row;
    const category=w.lunarCategory||(/interstellar|ʻ?Oumuamua|Borisov|[123]I\/|星际|星際/i.test(r.title)?"interstellar":
      /main.belt|active asteroids?|asteroid activity|主带|活跃小行星/i.test(r.title)?"mainbelt":
      /instrument|software|algorithm|仪器|算法/i.test(r.title)?"method":"core");
    const source=({arxiv:"arXiv",crossref:"Crossref",datacite:"DataCite",mpec:"MPEC",cbet:"CBET",atel:"ATel",
      lunarweb:r.journal||"月闪机构网站",theses:"学位论文库"})[r.source]||"来源待核";
    const sourceEvents=w.events.map(e=>({kind:e.role,doi:e.doi,arxivId:e.arxivId,
      type:e.kind,date:e.date,precision:"day",source:e.role==="arxiv"?"arXiv 首次提交":source+" · "+(r.dateLabel||"发行日期")}));
    const url=w.links.source||w.links.doi||(w.arxivId?w.links.arxiv:"");
    return {...w,zhTitle:w.title,category,categoryLabel:categoryLabels[category],
      datePrecision:"day",dateSource:source+" · "+(r.dateLabel||"发行日期"),source,sources:[url].filter(Boolean),
      eventType:unique(w.events.map(e=>e.kind)).join(" · "),sourceEvents,weekEvents:sourceEvents,
      lunarStatus:w.lunarCategory?r.kind:"",topic:categoryLabels[category],url,metadataOnly:!!w.degree,
      summary:w.degree?"本机收录，学位与授予单位以来源题录为准。":""};
  }
  const lunarStats=["文献","观测事件","通量与来源","光变与物理","仪器与算法","任务与联测"];
  const cometStats=["条相关文献","彗星/Oort 云","星际彗星","主带/活跃小天体","方法工具","arXiv-only"];
  function reviseStats(p,a,lunar,before) {
    const categoryIndex=lunar?lunarStats.indexOf(a.categoryLabel):({core:1,interstellar:2,mainbelt:3,method:4})[a.category];
    const arxivOnly=x=>!!(x?.arxivId&&!x.doi);
    return (p.stats||[]).map(([value,name],i)=>{
      const diff=i===5&&!lunar?Number(arxivOnly(a))-Number(arxivOnly(before)):
        !before&&(i===0||i===categoryIndex)?1:0;
      if(!diff||!Number.isFinite(Number(value))) return [value,name];
      const n=Math.max(0,Number(value)+diff);
      return [typeof value==="string"?String(n):n,name];
    });
  }
  function reports(base,items,section) {
    const copy=base.slice(), lunar=section==="lunar", standalone=section==="theses";
    const index=g.SkyResults.lookup(), locations=new Map(), positions=new Map();
    function register(a,report,position){
      const prior=index.match(a), id=prior?.id||"ref-"+locations.size;
      if(!locations.has(id)) locations.set(id,[]);
      locations.get(id).push({report,position});
      const formal=a.publicationType==="journal-article" && !/arxiv\s*首/i.test(a.eventType||"") ||
        /正式发表|正式上线/.test(a.eventType||"");
      // sourceEvents can describe events in several weeks. Determine which
      // weekly cards actually exist using the events specific to this card.
      const role=formal?"formal":a.arxivId&&(!a.doi||/arxiv\s*首/i.test(a.eventType||""))?"arxiv":
        !a.publicationType||a.publicationType==="unknown"?"unknown":roleOf(a);
      const current=copy[report]?.id;
      const linked=(a.weekEvents?.length?a.weekEvents:a.sourceEvents||[]).filter(e=>
        !current||current==="all"||e.date===a.date||
        /^\d{4}-\d\d-\d\d$/.test(e.date)&&Number.isFinite(Date.parse(e.date))&&engine.weekOf(e.date).id===current);
      const events=linked.map(e=>({...e,role:e.role||e.kind}));
      if(!events.length)events.push({role,arxivId:a.arxivId,doi:a.doi,date:a.date});
      index.put({...a,id,events:[...(prior?.events||[]),...events]});
    }
    copy.forEach((p,i)=>{
      if(standalone) register(p,-1,i);
      else {
        positions.set(p.id,i);
        p.articles.forEach((a,j)=>register(a,i,j));
      }
    });
    function ensureReport(id,week) {
      if(!positions.has(id)){
        positions.set(id,copy.length);
        const label=id==="all"?"全部月闪文献":id.slice(0,4)+"年第"+Number(id.slice(-2))+"周";
        copy.push({id,label,dateRange:id==="all"?"截至 "+week.end:week.start+" 至 "+week.end,
          subtitle:"本机收录 · 来源题录，待精读",sourceNote:"仅包含手动确认的检索结果。",
          articles:[],stats:(lunar?lunarStats:cometStats).map(name=>[0,name])});
      }
      return positions.get(id);
    }
    function write(i,a,j){
      const p=copy[i],articles=p.articles.slice(),before=articles[j];
      articles[j]=a;
      copy[i]={...p,articles,stats:reviseStats(p,a,lunar,before)};
    }
    for(const item of items) {
      if(group(item.row)!==section)continue;
      const state=classify(item.row,index,true);
      if(!state.add)continue;
      const a=card(item), week=item.week;
      if(standalone){register(a,-1,copy.length);copy.push(a);continue;}
      const done=new Set();
      if(state.formal||state.first) {
        for(const {report,position} of locations.get(state.match)) {
          const p=copy[report], prior=p.articles[position];
          const same=p.id===week.id, aggregate=p.id==="all";
          const meta=state.first?preprint(prior,a):publication(prior,a), history=prior.sourceEvents||[];
          if(state.first&&prior.doi){
            a.doi||=prior.doi;
            a.currentPublicationMetadata=prior.currentPublicationMetadata||
              {published:{date:prior.date,precision:"day"}};
          }
          a.arxivId=meta.arxivId;
          a.links={...a.links,...linksFor(a.title,a.doi,a.arxivId)};
          if(meta.links.preprint) a.links.preprint=meta.links.preprint;
          Object.assign(a,g.SkyResults.versions(prior,a,a));
          const enriched={...prior,...meta,sourceEvents:mergeEvents(history,a.sourceEvents)};
          if(same||aggregate){
            done.add(p.id);
            const thisWeek=prior.weekEvents||history;
            Object.assign(enriched,{...(state.first?{}:{publicationType:a.publicationType,status:a.status,lunarStatus:a.lunarStatus}),
              eventType:unique([prior.eventType,a.eventType].flatMap(x=>x?.split(" · ")||[])).join(" · "),
              weekEvents:same?mergeEvents(thisWeek,a.sourceEvents):[]});
          }
          write(report,enriched,position);
          if(aggregate&&week.end>p.dateRange.slice(-10))copy[report].dateRange="截至 "+week.end;
        }
        const old=index.match(item.row);
        index.put(combine(old,toWork(item),state));
      }
      for(const id of lunar?["all",week.id]:[week.id]){
        if(done.has(id))continue;
        const i=ensureReport(id,week), j=copy[i].articles.length;
        write(i,id==="all"?{...a,weekEvents:[]}:a,j);
        register(a,i,j);
        if(id==="all"&&week.end>copy[i].dateRange.slice(-10))copy[i].dateRange="截至 "+week.end;
      }
    }
    if(!standalone) for(const {row} of items) {
      if(group(row)!==section) continue;
      const correction=correctionLink(row,index);
      if(!correction) continue;
      for(const {report,position} of locations.get(correction.id)||[]) {
        const prior=copy[report].articles[position];
        const next=withCorrection(prior,correction.url);
        if(next!==prior) write(report,next,position);
      }
    }
    return standalone?copy.sort((a,b)=>b.date.localeCompare(a.date)):
      copy.sort((a,b)=>a.id===b.id?0:a.id==="all"?-1:b.id==="all"?1:b.id.localeCompare(a.id));
  }
  const seen=new WeakSet();
  async function mount(part){
    // Keep the source reader available even when the private store is unavailable.
    try {
      const {items}= (await init()).value;
      if(!items.length)return;
      const key=({catalog:"SKY_CATALOG",reports:"COMET_REPORTS",lunar:"LUNAR_REPORTS",theses:"SMALL_BODY_THESES"})[part];
      const base=g[key];
      if(!base||seen.has(base))return;
      const next=part==="catalog"?catalogue(base,items):part==="theses"?{...base,works:reports(base.works,items,part)}:
        reports(base,items,part==="reports"?"comet":part);
      seen.add(next);g[key]=next;
    } catch(e) {g.SkyWeeklyLoadError=String(e.message||e);}
  }
  g.SkyLocal=Object.freeze({read,freshRead,edit,mount,append,importCitations,classify,catalogue,reports,fresh,
    historySnapshot,compareHistory,startRun,switchRun,setHistoryLimits,historyLimit});
})(typeof window==="undefined"?globalThis:window);
