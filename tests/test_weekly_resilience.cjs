// SPDX-License-Identifier: MIT
const test=require("node:test"), assert=require("node:assert/strict");
global.window=global;
for(const n of ["scholar-results","weekly-presets","weekly-engine","weekly-notices","weekly-special","weekly-store"])require("../"+n+".js");
const W=require("../weekly.js"),E=SkyWeeklyEngine,week=E.weekOf("2026-12-09");
const job=()=>W.create(week,{custom:["comet"]},{customOnly:true,maxPages:0,sources:["datacite"]});
const data=(offset,total,n)=>JSON.stringify({meta:{total},data:Array.from({length:n},(_,i)=>({
  id:"10.1234/item"+(i+offset),attributes:{titles:[{title:"Comet "+(i+offset)}],types:{resourceTypeGeneral:"Dataset"},dates:[{dateType:"Issued",date:week.start}]}
}))});
const run=(r,get)=>W.execute(r,()=>true,async()=>{}, {backoff:()=>0,queue:(_,q)=>q.fetch(),download:url=>{
  const p=new URL(url).searchParams,n=+p.get("page[size]"),start=(p.get("page[number]")-1)*n;
  return get(start,n,p);
}});
test("smaller DataCite defaults and online-only date supplement respect user source choices",()=>{
 const all=W.create(week,SkyWeeklyPresets,{sources:E.providers,maxPages:0});
 assert.equal(all.pending.find(t=>t.source==="datacite").size,20);
 assert.equal(all.pending.find(t=>t.api==="datacite").size,12);
 assert.ok(all.pending.some(t=>new URL(t.url).searchParams.get("filter")?.startsWith("from-online-pub-date:2026-12-07")));
 const only=job();assert.equal(only.pending.length,1);
});
test("legitimate zero results stay empty, nonzero final-page totals cannot mask empty responses",async()=>{
 let r=job();await run(r,()=>data(0,0,0));assert.equal(r.pending.length,0);assert.equal(r.retries.length,0);
 r=job();await run(r,()=>data(0,1,0));
 assert.equal(r.retries.length,2);assert.equal(r.done.length,0);assert.match(r.pending[0].error,/空页/);
});
test("falling totals do not hide a missing tail, including after an app restart",async()=>{
 const r=job();await run(r,(offset,n)=>offset?data(offset,9,0):data(0,22,n));
 assert.equal(r.pending.length,1);assert.equal(r.done.length,1);assert.equal(r.checks.length,1);
 const saved=JSON.parse(JSON.stringify(r));await run(saved,(offset,n)=>{assert.equal(offset,20);return data(20,22,2)});
 assert.equal(saved.rows.length,22);assert.equal(saved.pending.length,0);
});
test("a timeout cannot block other independent groups on the same service",async()=>{
 const r=job(),t=r.pending[0],ids=[];
 const u=new URL(t.url);u.searchParams.set("query","comet second");
 r.pending.push({...t,url:u.href,group:2,id:"datacite-2-1"});
 await run(r,(_,n,p)=>{const second=p.get("query")==="comet second";ids.push(second);if(!second)throw Error("检索超时");return data(0,1,1)});
 assert.equal(r.rows.length,1);assert.ok(ids.includes(true));assert.ok(r.pending.every(t=>t.error&&t.group===1));
});
test("503 transient, then empty last page, then successful retry counted only once",async()=>{
 const r=job();let count=0;
 await run(r,()=>{if(++count===1)throw Error("HTTP 503");return data(0,2,count===2?0:2)});
 assert.equal(count,3);assert.equal(r.done.length,1);assert.equal(r.rows.length,2);assert.equal(r.retries.length,2);
});
test("a visible change of total is checked and retained on full pages",async()=>{
 const r=job();await run(r,(offset,n)=>offset?data(offset,23,3):data(0,22,n));
 assert.equal(r.checks.length,1);assert.equal(r.done.length,2);assert.ok(r.done[1].warning);assert.equal(r.rows.length,23);
});
test("version-of-record links override accepted-only license metadata",()=>{
 const task=E.plan({...week,sources:["crossref"]})[0];
 const result=E.parse(task,JSON.stringify({message:{items:[{title:["Cometary comae"],DOI:"10.1234/test",type:"journal-article",license:[{"content-version":"am"}],link:[{"content-version":"vor"}],"published-online":{"date-parts":[[2026,12,8]]},issued:{"date-parts":[[2026,12,1]]}}]}}));
 assert.equal(result.rows[0].publicationType,"journal-article");assert.equal(result.rows[0].date,"2026-12-08");
});
test("a lower total on a complete middle page cannot drop a previously advertised tail",async()=>{
 const r=job(),offsets=[];
 await run(r,(o,n)=>{offsets.push(o);return data(o,o===20?40:42,Math.min(n,42-o))});
 assert.ok(offsets.includes(40));assert.equal(r.rows.length,42);
});
test("an unexplained empty result with no total is not normal zero",async()=>{
 for(const src of ["crossref","datacite"]) {
  const r=W.create(week,{custom:["comet"]},{customOnly:true,maxPages:0,sources:[src]});
  await run(r,()=>src==="crossref"?'{"message":{"items":[]}}':'{"data":[]}');
  assert.equal(r.done.length,0);assert.match(r.pending[0].error,/空页/);
 }
});
test("a 413 result count is not a 413 transport error",async()=>{
 const r=job();r.pending[0].maxPages=2;
 await run(r,(offset,n)=>data(offset,offset?413:412,n));
 assert.equal(r.splits.length,0);assert.equal(r.checks.length,1);assert.equal(r.retries.length,1);
});
test("Crossref short page is filled at exact offset without changing the next page",async()=>{
 const r=W.create(week,{custom:["comet"]},{customOnly:true,maxPages:0,sources:["crossref"]});
 let offsets=[];
 await run(r,(_,n,p)=>{
  const start=+p.get("offset"),rows=+p.get("rows");offsets.push(start);
  const items=Array.from({length:start===0?18:Math.min(rows,45-start)},(_,i)=>({
    title:["Comet "+(start+i)],type:"journal-article",DOI:"10.1234/test"+(start+i),published:{"date-parts":[[2026,12,8]]}}));
  return JSON.stringify({message:{items,"total-results":45}});
 });
 assert.deepEqual(offsets.sort((a,b)=>a-b),[0,18,24]);assert.equal(r.rows.length,45);
});

test("later arXiv uploads supply evidence for an earlier journal week only",()=>{
  const options={sources:["arxiv","crossref"],maxPages:0,customOnly:false};
  const r=W.create(week,SkyWeeklyPresets,options);
  const s=E.laterTask(r,"2026-12-30");
  assert.match(new URL(s.url).searchParams.get("search_query"),/202612140000 TO 202612272359/);
  assert.equal(E.laterTask(r,"2026-12-13"),undefined);
  assert.equal(E.laterTask(r,"2026-12-15").laterUntil,"2026-12-15");
  assert.equal(E.laterTask({...r,done:[s]},"2026-12-30"),undefined);
  for(const o of [{sources:["arxiv"]},{sources:["crossref"]},{...options,customOnly:true}])
    assert.equal(E.laterTask({...r,options:o},"2026-12-30"),undefined);
  const item={source:"arxiv",title:"Comet plasma diagnostics",doi:"10.1234/sample",arxivId:"2612.12345",
    submitted:"2026-12-17",date:"2026-12-17",updated:"2026-12-17",abstract:"",kind:"arXiv 预印本"};
  const R=SkyResults;
  try{
    global.SkyResults={...R,arxiv:()=>({total:3,rows:[item,{...item,doi:""},{...item,date:"2026-12-28"}]})};
    const p=E.parse(s,"");
    assert.equal(p.later.length,1);
    assert.equal(p.rows.length+p.updated.length+p.undated.length,0);
    const checks=R.revisionChecks(r,p.updated,[...p.later,...p.later,{...item,doi:"10.48550/arxiv.2612.12345"}]);
    assert.equal(checks.length,1);
    assert.equal(R.revisionChecks({...r,pending:checks},[],p.later).length,0);
    const journal=(when,type="journal-article",doi=item.doi)=>E.parse(checks[0],JSON.stringify({message:{items:[{
      title:["A new method"],DOI:doi,type,"published-online":{"date-parts":[when]}}]}}));
    const [match]=journal([2026,12,11]).rows;
    assert.equal(match.date,"2026-12-11");assert.equal(match.arxivId,item.arxivId);
    assert.equal(match.publicationType,"journal-article");assert.equal(match.source,"crossref");
    assert.equal(match.submitted,"");
    for(const x of [journal([2026,12]),journal([2026,12,17]),journal([2026,12,11],"posted-content"),
      journal([2026,12,11],"journal-article","10.1234/other")])assert.equal(x.rows.length+x.updated.length+x.undated.length,0);
  }finally{global.SkyResults=R;}
});

test("smaller physical pages keep the earlier automatic coverage and explicit manual limits",async()=>{
  const options={sources:["datacite","theses"],maxPages:0,customOnly:false};
  const r=W.create(week,SkyWeeklyPresets,options);
  const dc=r.pending.find(t=>t.source==="datacite"),thesis=r.pending.find(t=>t.api==="datacite");
  for(const [task,cap,records]of [[dc,30,600],[thesis,24,288]]){
    assert.equal(E.pageBudget(task),cap);
    assert.equal(E.pageBudget({...task,maxPages:2}),2);
    assert.equal(E.pageBudget({...task,size:1,baseSize:task.size}),cap);
    const next=E.pagination({...task,page:cap},{total:records+1,scanned:task.size});
    assert.equal(next.deferred.offset,records);assert.equal(next.deferred.stopAt,cap*2);
    assert.equal(E.pagination({...task,page:cap},{total:records,scanned:task.size}).truncated,false);
  }
  const extra={...dc,page:13,stopAt:24};
  const manual={...extra,maxPages:2};
  r.pending=[];r.deferred=[manual,extra];
  await W.execute(r,()=>false,async()=>{},{ });
  assert.deepEqual(r.deferred,[manual]);assert.equal(r.pending.length,1);assert.equal(r.pending[0].stopAt,30);
});

test("abstract evidence retains related studies and distinguishes explicit title hits",()=>{
  const record={source:"datacite",topic:"comet",title:"A study of distant objects",abstract:"We measure cometary dust."};
  assert.equal(E.abstractOnly(record),true);
  assert.equal(E.abstractOnly({...record,title:"A study of cometary dust"}),false);
  assert.equal(E.abstractOnly({...record,topic:"custom"}),false);
  assert.equal(E.abstractOnly({...record,abstract:"No relevant subject here"}),false);
});

test("503 gives the host a longer rest, pauses only that host and keeps every unattempted request",async()=>{
  assert.equal(W.retryDelay(1,false,true),30000);
  assert.equal(W.retryDelay(2,false,true),90000);
  const r=job(), first=r.pending[0];
  for(let i=2;i<=4;i++)r.pending.push({...first,id:"datacite-"+i+"-1",group:i});
  const cr=W.create(week,{custom:["comet"]},{customOnly:true,maxPages:0,sources:["crossref"]}).pending[0];
  r.pending.push(cr);
  let tries=0;
  await W.execute(r,()=>true,async()=>{}, {backoff:()=>0,queue:(_,q)=>q.fetch(),download:u=>{
    if(u.includes("api.crossref.org"))return JSON.stringify({message:{items:[],"total-results":0}});
    ++tries;throw Error("HTTP 503");
  }});
  assert.equal(tries,3);assert.equal(r.pending.length,4);
  assert.equal(r.done.length,1);assert.equal(r.done[0].source,"crossref");
  assert.equal(r.pending.filter(x=>x.error).length,1);
  assert.match(r.pending.find(x=>x.error).error,/暂停该站/);
  await run(r,()=>data(0,0,0));
  assert.equal(r.pending.length,0);assert.equal(r.done.length,5);
});

test("annual MPEC metadata augments the dated notice, preserving original and DOI, with no duplicate",()=>{
 const title="MPEC 2026-X184 : OBSERVATIONS AND ORBITS OF COMETS AND A/ OBJECTS";
 const notice={source:"mpec",sources:["mpec"],noticeId:"MPEC 2026-X184",title,date:"2026-12-11",
  datePrecision:"day",publicationType:"circular",doi:"",url:"https://www.minorplanetcenter.net/mpec/K26/K26XI4.html"};
 const record={source:"datacite",sources:["datacite"],doi:"10.48377/mpec/2026-x184",title,
  publicationType:"circular",date:"2026",datePrecision:"year",doiUrl:"https://doi.org/10.48377/mpec/2026-x184"};
 const r={rows:[notice],undated:[record]};W.reconcileNotices(r);W.reconcileNotices(r);
 assert.equal(r.undated.length,0);
 assert.equal(r.rows.length,1);assert.equal(r.rows[0].date,notice.date);
 assert.equal(r.rows[0].url,notice.url);assert.equal(r.rows[0].doiUrl,record.doiUrl);
 for(const candidate of [{date:"2025"},{date:"2026-09"},{title:title.replace("X184","X1845")},{doi:"10.48377/mpec/2026-x185"},{correctsDoi:"10.1234/other"}]){
  const v={rows:[notice],undated:[{...record,...candidate}]};
  W.reconcileNotices(v);assert.equal(v.undated.length,1);
 }
});

test("queued thesis searches respect the shared DataCite outage and resume without losing pages",async()=>{
  const r=W.create(week,SkyWeeklyPresets,{sources:["datacite","theses"],maxPages:0});
  r.pending=[r.pending.find(t=>t.source==="datacite"),r.pending.find(t=>t.api==="datacite")];
  const original=r.pending.map(t=>t.id);
  let tail=Promise.resolve(),hits=0;
  const queue=(_host,q)=>tail=tail.then(q.fetch,q.fetch);
  await W.execute(r,()=>true,async()=>{}, {backoff:()=>0,queue,download:async()=>{
    hits++; throw Error("HTTP 503");
  }});
  assert.equal(hits,3);
  assert.deepEqual(r.pending.map(t=>t.id),original);
  assert.equal(r.pending.filter(t=>t.error).length,1);
  assert.equal(r.retries.length,2);
  await W.execute(r,()=>true,async()=>{}, {backoff:()=>0,queue,download:()=>data(0,0,0)});
  assert.equal(r.pending.length,0);
  assert.deepEqual(r.done.map(t=>t.id).sort(),original.sort());
});
