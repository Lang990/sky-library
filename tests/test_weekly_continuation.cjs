// SPDX-License-Identifier: MIT
const test=require("node:test"),assert=require("node:assert/strict");
global.window=global;
for(const f of ["scholar-results","weekly-presets","weekly-engine","weekly-notices","weekly-special","weekly-ads","weekly-store"])
  require("../"+f+".js");
const W=require("../weekly.js"),E=SkyWeeklyEngine,week=E.weekOf("2026-12-16");
const job=(source="datacite",maxPages=0)=>W.create(week,{custom:["comet"]},{customOnly:true,sources:[source],maxPages});
const run=(r,fn,live=()=>true)=>W.execute(r,live,()=>{}, {backoff:()=>0,queue:(_,q)=>q.fetch(),download:url=>fn(new URL(url).searchParams)});
// Resume pre-upgrade jobs on their original 50-record grid.
function legacyJob(){
  const r=job(),t=r.pending[0],u=new URL(t.url);
  t.size=50;u.searchParams.set("page[size]",t.size);t.url=u.href;return r;
}
const page=(offset,size,total=127)=>JSON.stringify({meta:{total},data:Array.from({length:Math.min(total-offset,size)},(_,i)=>({
  id:"10.1234/test"+(offset+i),attributes:{titles:[{title:"Comet record "+(offset+i)}],types:{resourceTypeGeneral:"Dataset"},
    dates:[{dateType:"Issued",date:week.start}]}}))});
const position=p=>[(p.get("page[number]")-1)*p.get("page[size]"),Number(p.get("page[size]"))];
test("defaults include all eight sources, ADS batches keep every keyword and custom-only excludes directories",()=>{
  const r=W.create(week,SkyWeeklyPresets,{sources:E.providers,maxPages:0});
  assert.deepEqual(new Set(r.pending.map(x=>x.source)),new Set(E.providers));
  for(const task of r.pending)assert.equal(W.target(task),task.url);
  const terms=SkyWeeklyPresets.categories;
  const links=W.adsLinks(week,terms);
  assert.ok(links.length>10);
  for(const term of terms)assert.ok(links.some(p=>p.q.includes('"'+term+'"')));
  const custom=W.create(week,{custom:["galaxies"]},{sources:E.providers,customOnly:true,maxPages:0});
  assert.ok(custom.pending.every(t=>!E.moduleFor(t.source)));
});
test("split oversized first and subsequent DataCite pages without gaps or content duplication, even across a pause",async()=>{
  let r=legacyJob(), requests=[],seen=[];
  function get(p){
    const [a,n]=position(p);requests.push([a,n]);
    if(n===50&&a===0)throw Error("返回内容过大");
    if(n>5&&a===50)throw Error("服务暂不可用（413）。");
    for(let i=a;i<Math.min(127,a+n);i++)seen.push(i);
    return page(a,n);
  }
  await run(r,get,()=>requests.length<4);
  assert.ok(r.pending.length);
  r=JSON.parse(JSON.stringify(r));
  await run(r,get);
  assert.deepEqual(seen,Array.from({length:127},(_,i)=>i));
  assert.equal(r.rows.length,127);
  assert.deepEqual(r.splits.map(x=>x.to),[25,25,5]);
  assert.equal(r.pending.length+r.deferred.length,0);
});
test("a single oversized record stays retryable while the rest of the range and the next page proceed",async()=>{
  const r=job();
  await run(r,p=>{
    const [a,n]=position(p);
    if(a<=49&&a+n>49)throw Error("413");
    return page(a,n,63);
  });
  assert.equal(r.pending.length,1);assert.equal(r.pending[0].offset,49);
  assert.equal(r.rows.length,62);
  await run(r,p=>page(...position(p),63));
  assert.equal(r.rows.length,63);
});
test("short DataCite result is rechecked from the same offset, 429 is not split",async()=>{
  const r=legacyJob();
  await run(r,()=>{throw Error("429");});
  assert.equal(r.splits.length,0);assert.equal(r.pending.length,1);
  await run(r,p=>{
    const [a,n]=position(p);
    return page(a,a===0&&n===50?18:n,62);
  });
  assert.equal(r.rows.length,62);assert.equal(r.splits.length,1);
});
test("automatic paging follows raw totals past page two, can continue after the safety pause without replay",async()=>{
  for(const limit of [0,2]){
    let r=job("crossref",limit),hits=[];
    const get=p=>{
      hits.push(Number(p.get("offset")));
      return JSON.stringify({message:{"total-results":301,items:Array(Math.min(24,301-Number(p.get("offset")))).fill({title:["no matches"]})}});
    };
    await run(r,get);
    assert.equal(r.done.length,limit||12);assert.equal(r.deferred.length,1);
    while(r.deferred.length){
      r=JSON.parse(JSON.stringify(r));W.extend(r);await run(r,get);
    }
    assert.deepEqual(hits,Array.from({length:13},(_,i)=>24*i));assert.equal(r.rows.length,0);
  }
});
test("small body designations and Centaur astrometry survive, homonyms and unrelated lunar melts do not",()=>{
  for(const title of ["Astrometric Detection of an Unresolved Wide-Binary Companion to the Large Centaur (523727) 2014 NW65 in Gaia DR4",
    "Photometry of the Centaur 2024 AB123","Independent verification of outer dark-comet candidate 2010 LU108",
    "Catalogue of fracturing features on comet 67P/Churyumov–Gerasimenko","Disruption of P/2026 X7"])
    assert.equal(E.classify({title})?.topic,"comet",title);
  for(const title of ["CHIRON spectrograph observations of exoplanet orbits","Phaethon rubricauda occurrence download",
    "The Cellular Oxygen Metabolism (COMET) monitor","F-actin comets in filopodia","The double-comet conjecture for trees",
    "A short story about the Centaur Chiron","A lunar impact melt from Kamo'oalewa: laboratory measurements of spectra and light curves"])
    assert.equal(E.classify({title}),null,title);
});
test("revision DOI lookups allow a verified retitle, flag a missing Crossref DOI and never trust other hits",()=>{
  const t={...job("crossref").pending[0],checkDoi:"10.1234/a",relevance:{topic:"comet",reason:"DOI"}};
  const raw=doi=>JSON.stringify({message:{items:[{DOI:doi,title:["An entirely new title"],type:"journal-article",published:{"date-parts":[[2026,12,15]]}}]}});
  assert.equal(E.parse(t,raw("10.1234/a")).rows.length,1);
  const missing=E.parse(t,raw("10.1234/b"));
  assert.equal(missing.rows.length,0);assert.ok(missing.warning);
});
