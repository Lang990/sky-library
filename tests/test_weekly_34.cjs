// SPDX-License-Identifier: MIT
// Isolated, deterministic fixtures. No network, desktop store or notebook.
const test=require("node:test"),assert=require("node:assert/strict");
global.window=global;
for(const name of ["scholar-results","weekly-presets","weekly-engine","weekly-notices","weekly-special","weekly-ads","weekly-store"])
  require("../"+name+".js");
const S=SkyLocal,E=SkyWeeklyEngine,R=SkyResults,W=require("../weekly.js");
const week=E.weekOf("2026-12-09"),empty={works:[],weekCount:0,eventCount:0},clone=x=>JSON.parse(JSON.stringify(x));
const search=(w=week)=>W.create(w,{custom:["comet"],exclude:["comet assay"]},{customOnly:true,maxPages:0,sources:["datacite"]});
const page=(start,count,total,more=false)=>JSON.stringify({meta:{total},links:more?{next:"https://untrusted.invalid/"}:{},
  data:Array.from({length:count},(_,i)=>({id:"10.1234/t"+(start+i),attributes:{titles:[{title:"Comet "+(start+i)}],
    types:{resourceTypeGeneral:"Dataset"},dates:[{dateType:"Issued",date:week.start}]}}))});
const execute=(run,get)=>W.execute(run,()=>true,async()=>{},{backoff:()=>0,queue:(_,q)=>q.fetch(),download:url=>{
  const u=new URL(url);assert.equal(u.hostname,"api.datacite.org");
  const size=Number(u.searchParams.get("page[size]")),offset=(Number(u.searchParams.get("page[number]"))-1)*size;
  return get(offset,size);
}});
const pre={title:"Comet orbital activity at great distances",authors:"Dawn, A",arxivId:"2612.12345",doi:"10.1234/paper",
  source:"arxiv",sources:["arxiv"],topic:"comet",kind:"arXiv 预印本",publicationType:"preprint",
  submitted:week.start,date:week.start,datePrecision:"day"};
const paper={...pre,arxivId:"",submitted:"",source:"crossref",sources:["crossref"],kind:"期刊论文",
  publicationType:"journal-article",date:"2026-12-21"};
const items=(...rows)=>{const list=[];S.append(list,rows,[]);return list;};

test("title-only Centaur and lunar observing programmes survive without admitting unrelated material",()=>{
  for(const title of ["Centaur Activity, Outbursts and Explosions","Centaurs as Seen by the JWST",
    "Discovery of a Binary Centaur","The Dynamics of Known Centaurs","Light curves of ten Centaurs from K2 measurements"])
    assert.equal(E.classify({title})?.topic,"comet",title);
  for(const title of ["IAU374: Lunar Impact Events by Sharjah Lunar Impact Observatory (SLIO) in 2020",
    "Sharjah Lunar Impact Observatory (SLIO)","Taiwan University Lunar Investigation Project","SLIO observations of the Moon",
    "The observation of lunar impacts","月面撞击火球","月球撞击瞬变","月球短暫發光","月面撞擊火球"])
    assert.equal(E.classify({title})?.topic,"lunar",title);
  for(const title of ["A short story about the Centaur Chiron","Centaur rocket launch vehicle",
    "Clinical trial using the Centaur assay","Translation COMET metric","Lunar impact melt mineralogy",
    "Lunar impact basins with meteoroids","SLIO","A clinical comet assay","Centauri activity"])
    assert.equal(E.classify({title}),null,title);
  assert.equal(E.classify({title:"Sharjah Lunar Impact Observatory (SLIO)"},{custom:["protein"]}),null);
  const uncertain={...pre,title:"Centaurs: a first look"};
  assert.equal(W.classifyResult({...uncertain,...E.classify(uncertain)},[],SkyWeeklyPresets).type,"inspect");
});

test("reordered duplicate DataCite page remains resumable with original identifiers across restarts",async()=>{
  const r=search();
  await execute(r,offset=>{
    const p=JSON.parse(page(0,20,40));if(offset)p.data.reverse();return JSON.stringify(p);
  });
  assert.equal(r.done.length,1);assert.equal(r.pending.length,1);assert.equal(r.rows.length,20);
  assert.match(r.pending[0].error,/重复页/);assert.equal(r.pending[0].offset,20);
  const restored=clone(r);assert.equal(W.validRun(restored),true);
  await execute(restored,(offset,n)=>page(offset,n,40));
  assert.equal(restored.rows.length,40);assert.equal(restored.pending.length,0);
});

test("next hints continue through a conflicting or absent total without opening the supplied URL",async()=>{
  for(const total of [20,undefined]){
    const r=search(),visited=[];
    await execute(r,(offset,n)=>{visited.push(offset);return offset?page(offset,2,22):page(0,n,total,true);});
    assert.deepEqual(visited,[0,20]);assert.equal(r.rows.length,22);assert.equal(r.pending.length,0);
    assert.match(r.done[0].warning,/DataCite/);
  }
  const r=search();
  await execute(r,(offset,size)=>page(offset,size===20?3:Math.max(0,Math.min(size,14-offset)),14));
  assert.equal(r.rows.length,14);assert.equal(r.pending.length,0);assert.equal(r.splits.length,1);
});

test("screening totals separate invalid, excluded, outside-week and unmatched records",()=>{
  const r=search(),p=JSON.parse(page(0,5,5)),t=r.pending[0];
  p.data[0].attributes.titles=[];p.data[1].attributes.titles=[{title:"Medical comet assay"}];
  p.data[2].attributes.titles=[{title:"Unrelated study"}];p.data[3].attributes.dates[0].date="2019-01-01";
  W.accept(r,t,E.parse(t,JSON.stringify(p),r.keywords));
  assert.equal(r.done[0].retained,1);
  assert.deepEqual(W.exclusions(r.done),{metadata:1,excluded:1,topic:1,date:1,doi:0,later:0,otherType:0,other:0});
});

test("first arXiv DOI gets one confirmed Crossref date check and merges the journal card only when in week",()=>{
  const r=W.create(week,SkyWeeklyPresets,{sources:["arxiv","crossref"],maxPages:0});
  const t=r.pending.find(t=>t.source==="arxiv");r.pending=[t];
  W.accept(r,t,{rows:[pre,pre],updated:[],undated:[],scanned:2,total:2});
  assert.equal(r.pending.length,1);
  const check=r.pending[0];assert.equal(check.checkDoi,pre.doi);assert.match(check.label,/首投/);
  assert.equal(R.revisionChecks(r,[],[],[pre]).length,0);
  const parse=day=>E.parse(check,JSON.stringify({message:{"total-results":1,items:[
    {title:["Different title"],type:"journal-article",DOI:pre.doi,"published-online":{"date-parts":[[2026,12,day]]}}
  ]}}));
  assert.equal(parse(14).rows.length,0);W.accept(r,check,parse(10));
  assert.equal(r.rows.length,1);assert.equal(r.rows[0].publicationType,"journal-article");
  assert.equal(r.rows[0].submitted,week.start);
  assert.equal(S.catalogue(empty,items(r.rows[0])).eventCount,2);
  assert.equal(R.revisionChecks({...r,options:{sources:["arxiv"]}},[],[],[pre]).length,0);
});

test("ADS same DOI on an existing preprint is a publication lead until a formal event exists",()=>{
  const bib="@article{test,title={Comet observations},journal={Example Journal},doi={10.1234/PAPER},date={2026-12-11}}";
  const old={...pre,events:[{role:"arxiv",doi:pre.doi}]};
  const review=(raw,w)=>SkyAds.review(raw,week,SkyWeeklyPresets,[],[w]);
  assert.match(review(bib,old).items[0].reason,/可能正式发表/);
  assert.equal(review(bib,{...old,events:[...old.events,{role:"formal",doi:pre.doi}]}).matched,1);
  assert.equal(review(bib.replace("Example Journal","arXiv e-prints"),old).matched,1);
  assert.equal(review(bib.replace("@article","@phdthesis"),old).matched,1);
});

test("uncertain titles remain individually reviewable and cannot join select-all candidates",()=>{
  const title="Spectra light curves rotating nucleus remote dust distant study";
  const old={...pre,id:"old",doi:"",title};
  const match=W.classifyResult({...paper,title:title+" revisited"},[old],SkyWeeklyPresets);
  assert.equal(match.type,"inspect");assert.equal(match.possibleVersion.id,"old");
  assert.equal(W.classifyResult(paper,[],SkyWeeklyPresets).type,"new");
});

test("official journal update cannot hide earlier saved preprint; out-of-order weeks are counted once",()=>{
  const original=items(pre),later=items(paper),seed=S.catalogue(empty,later),reports=S.reports([],later,"comet");
  const saved=clone(seed);seed.works[0].summary="保留";saved.works[0].summary="保留";
  const updated=S.catalogue(seed,original),list=S.reports(reports,original,"comet");
  assert.deepEqual(seed,saved);
  assert.equal(updated.works.length,1);assert.equal(updated.works[0].id,seed.works[0].id);
  assert.equal(updated.works[0].summary,"保留");assert.equal(updated.works[0].publicationType,"journal-article");
  assert.ok(updated.works[0].aliases.includes(original[0].id));assert.equal(updated.eventCount,2);
  assert.equal(updated.weekCount,2);assert.equal(list.length,2);
  for(const event of updated.works[0].events){
    const a=list.find(x=>x.id===event.week).articles[event.index];assert.equal(a.date,event.date);
  }
  assert.deepEqual(S.catalogue(updated,original),updated);
  assert.equal(S.reports(list,original,"comet").length,2);
  const add=[];S.append(add,[pre,pre],seed.works);assert.equal(add.length,1);
  const extra=items(paper,pre,{...paper,date:"2026-12-14",doi:"10.1234/b",title:"Middle comet"},
    {...paper,date:"2026-12-15",doi:"10.1234/c",title:"Other comet"});
  assert.equal(S.catalogue(empty,extra).weekCount,3);
  assert.equal(S.reports([],extra,"comet").length,3);
  const coverage={years:{2026:{empty:["2026-w51"]}}};
  assert.equal(S.catalogue({...empty,coverage,weekCount:1},extra).weekCount,3);
});

test("same-day unresolved DOI can be enriched once without changing the old source or adding another card",()=>{
  const source=items(paper),base=S.catalogue(empty,source),reports=S.reports([],source,"comet");
  const w=base.works[0],a=reports[0].articles[0];
  w.publicationType="unknown";w.events[0].role="unknown";w.summary="原始中文";
  delete a.eventType;delete a.publicationType;delete a.sourceEvents;delete a.weekEvents;
  const add=[];
  S.append(add,[{...paper,date:"2026-12-22"}],base.works);assert.equal(add.length,0);
  S.append(add,[paper,paper],base.works);assert.equal(add.length,1);
  const library=S.catalogue(base,add),list=S.reports(reports,add,"comet");
  assert.equal(library.works[0].summary,"原始中文");assert.equal(library.works[0].publicationType,"journal-article");
  assert.deepEqual(library.works[0].events.map(e=>e.role),["formal"]);
  assert.equal(base.works[0].events[0].role,"unknown");assert.equal(library.eventCount,base.eventCount);
  assert.equal(list.length,1);assert.equal(list[0].articles.length,1);
  assert.equal(list[0].articles[0].publicationType,"journal-article");
});

test("queued jobs switch independently and history capacity changes never remove resumable jobs or items",()=>{
  const state=S.fresh(),first=search(),second=search(E.weekOf("2026-12-17"));
  first.pending[0].error="503";state.items=items(pre);const unchanged=clone(state.items);
  S.startRun(state,{},first);S.startRun(state,{},second);
  assert.equal(state.queue.length,1);assert.deepEqual(state.queue[0],first);
  S.switchRun(state,0);assert.equal(state.run.week.id,week.id);assert.deepEqual(state.queue[0],second);
  S.setHistoryLimits(state,1,1);S.startRun(state,{},search());
  assert.equal(state.history.length,1);assert.equal(state.queue.length,2);
  assert.throws(()=>S.setHistoryLimits(state,0,2));assert.throws(()=>S.setHistoryLimits(state,10,9));
  const saved=clone(state);assert.throws(()=>S.switchRun(state,7));assert.deepEqual(state,saved);
  S.switchRun(state,1,true);assert.equal(state.queue.length,1);
  assert.equal(state.history[0].week.id,second.week.id);assert.deepEqual(state.items,unchanged);
});

test("restored jobs allow all default sources, reject forged URLs and malformed result lists",()=>{
  const r=W.create(week,SkyWeeklyPresets,S.fresh().options);assert.equal(W.validRun(r),true);
  const bad=clone(r);bad.pending[0].url="https://untrusted.invalid";
  assert.equal(W.validRun(bad),false);
  assert.equal(W.validRun({...r,deferred:bad.pending}),false);
  assert.equal(W.validRun({...r,rows:[{title:"Injected"}]}),false);
  assert.equal(W.validRun({...r,week:{...week,id:"2025-w07"}}),false);
});

test("private citations preserve incomplete dates and deduplicate against local and public identifiers",()=>{
  const rows=[],personal=[
    {title:"Unrelated lunar paper",authors:["One","Two"],venue:"A&A",date:"2024-02",doi:"10.1234/ex"},
    {title:"Second work",year:2020,authors:[{family:"Ada",given:"E."}]},
    {title:"Missing date",arxiv:"2512.12345v1"},
    {title:"Repeat",doi:"https://doi.org/10.1234/EX"},{title:"Second work",year:2020,authors:["Ada, E."]},
    {title:"Different title",doi:paper.doi},{title:""}];
  const base=S.catalogue(empty,items({...paper,publicationType:"dataset"}));
  assert.deepEqual(S.importCitations(rows,personal,base.works),{added:3,duplicates:3,invalid:1});
  assert.equal(S.importCitations(rows,personal,base.works).added,0);
  assert.ok(rows.every(x=>x.week===null));
  const library=S.catalogue(empty,rows);
  assert.deepEqual(library.works.map(w=>w.date),["2024-02","2020",""]);
  assert.ok(library.works.every(w=>w.events[0].week===""));assert.equal(library.weekCount,0);
  assert.deepEqual(S.reports([],rows,"comet"),[]);
  const next={...paper,doi:"10.1234/ex"};S.append(rows,[next],[]);
  const enriched=S.catalogue(empty,rows);
  assert.equal(enriched.weekCount,1);assert.equal(enriched.works[0].id,rows[0].id);
  assert.equal(enriched.works[0].publicationType,"journal-article");
});

test("explicit DataCite page counts and partial overlaps keep a missing tail pending",async()=>{
  const r=search();
  await execute(r,(offset,size)=>{
    if(offset===0){
      const p=JSON.parse(page(0,size,20));p.meta.totalPages=3;return JSON.stringify(p);
    }
    if(offset===20)return page(19,size,41);
    throw Error("a repeated offset must be checked before advancing");
  });
  assert.equal(r.done.length,1);assert.equal(r.pending.length,1);
  assert.match(r.pending[0].error,/重叠/);
  await execute(r,(offset,size)=>page(offset,Math.min(size,41-offset),41));
  assert.equal(r.pending.length,0);assert.equal(r.rows.length,41);
  const z=search();await execute(z,()=>JSON.stringify({data:[],meta:{total:0,totalPages:1}}));
  assert.equal(z.done.length,1);assert.equal(z.pending.length,0);
});

test("a merged first submission can complete an existing journal card without creating another publication",()=>{
  const article={...paper,date:"2026-12-10"},merged=R.merge([pre,article])[0];
  const original=items(article),base=S.catalogue(empty,original),reports=S.reports([],original,"comet");
  const add=[];S.append(add,[merged,merged],base.works);assert.equal(add.length,1);
  const updated=S.catalogue(base,add),revised=S.reports(reports,add,"comet");
  assert.equal(updated.eventCount,2);assert.deepEqual(updated.works[0].events.map(e=>e.role),["formal","arxiv"]);
  assert.equal(revised[0].articles.length,1);assert.equal(revised[0].articles[0].weekEvents.length,2);
  assert.equal(revised[0].articles[0].publicationType,"journal-article");
});

test("imported links are discarded; zero network calls while restoring and reviewing a private paper",async()=>{
  const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
  function device(incoming){
    let weekly="",file;
    const notes=new Map();
    const ctx=vm.createContext({URL,URLSearchParams,TextEncoder,crypto:require("node:crypto").webcrypto,
      module:{exports:{}},location:new URL("skylibrary://bundle/index.html"),fetch:()=>assert.fail("unexpected request"),
      webkit:{messageHandlers:{
        reading:{postMessage:async({op,id,body})=>{
          if(op==="list")return clone([...notes.values()].filter(r=>!id||r.id===id));
          if(op==="save"){notes.set(id,{id,body,pdf:""});return true;}
          if(op==="export"){file=body;return true;}
          if(op==="import")return incoming;
          assert.fail("Unexpected operation: "+op);
        }},
        weeklyStore:{postMessage:async({op,body,expected})=>{
          if(op==="read")return weekly;
          assert.equal(op,"write");assert.equal(expected,weekly);weekly=body;return true;
        }}
      }}});
    ctx.window=ctx;
    for(const module of ["scholar-results","weekly-presets","weekly-engine","weekly-notices","weekly-special","weekly-store","weekly","notebook"])
      vm.runInContext(fs.readFileSync(path.join(__dirname,"..",module+".js"),"utf8"),ctx);
    return {ctx,file:()=>file};
  }
  const src=device(),s=src.ctx.SkyLocal;
  const state=await s.edit(v=>{
    s.importCitations(v.items,[{title:"Comet paper",doi:paper.doi,date:"2026-12",url:"https://untrusted.invalid/abc"},
      {title:"Another work",arxiv:"2307.10101",url:"javascript:injected()"}],[]);
    s.startRun(v,{},search());s.startRun(v,{},search(E.weekOf("2026-12-18")));
  });
  const id=state.items[0].id;
  const book=src.ctx.SkyNotebook.create(s.catalogue(empty,state.items).works);await book.open();
  await book.save(id,{star:true,note:"test note"});await book.backup({full:true});
  assert.doesNotMatch(src.file(),/untrusted\.invalid|injected/);
  const dst=device(src.file()),target=dst.ctx.SkyLocal,other=dst.ctx.SkyNotebook.create([]);
  await other.open();
  const result=await other.restore();assert.equal(result.weekly.added,2);assert.equal(result.weekly.tasks,2);
  const local=await target.read();assert.equal(local.queue.length,1);assert.equal(local.run.week.id,"2026-w51");
  assert.equal(local.items[0].week,null);assert.equal(local.items[1].week,null);
  const existing=target.catalogue(empty,local.items);
  const enriched=await target.edit(v=>target.append(v.items,[paper,paper],existing.works));
  assert.equal(enriched.items.length,3);
  const merged=target.catalogue(empty,enriched.items);
  assert.equal(merged.works.length,2);assert.equal(merged.works[0].id,id);assert.equal(merged.weekCount,1);
  assert.equal(merged.works[0].publicationType,"journal-article");assert.equal(merged.works[1].publicationType,"imported");
  assert.equal(target.reports([],enriched.items,"comet")[0].articles.length,1);
  const restored=dst.ctx.SkyNotebook.create(merged.works);await restored.open();
  assert.ok(restored.get(id).star);assert.equal(restored.get(id).note,"test note");
});
