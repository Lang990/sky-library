// SPDX-License-Identifier: MIT
// Synthetic records only. No network or private catalog required.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const window={};
for (const name of ["scholar-results","weekly-presets","weekly-engine"]) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"..",name+".js"),"utf8"),{window,URL,URLSearchParams});
}
const engine=window.SkyWeeklyEngine,presets=window.SkyWeeklyPresets;
const span={start:"2026-12-28",end:"2027-01-03"};
const list=engine.plan(span);
const task=(source,revision=false)=>list.find(x=>x.source===source && x.revision===revision);
const json=v=>JSON.parse(JSON.stringify(v));
const cross=(items,total=items.length)=>JSON.stringify({message:{items,"total-results":total}});
const parts=(...values)=>({"date-parts":[values]});
const item=(title,fields={})=>({title:[title],type:"journal-article","published-online":parts(2026,12,30),...fields});
const datacite=(items,total=items.length)=>JSON.stringify({data:items,meta:{total}});
const entry=(when,fields={})=>({id:"10.5281/zenodo.42",attributes:{
  titles:[{title:"Thermal simulation of impact flashes on the Moon"}],
  creators:[{name:"Doe, Sam"}],types:{resourceTypeGeneral:"Dataset"},
  dates:[{dateType:"Issued",date:when}],publicationYear:2026,created:"2026-12-29T00:00:00.000Z",
  publisher:"Zenodo",url:"javascript:ignored()",...fields}});
const parseCross=(...items)=>engine.parse(task("crossref"),cross(items));
const qs=t=>new URL(t.url).searchParams;

test("ISO weeks respect local dates, year boundaries and daylight saving",()=>{
  assert.deepEqual(json(engine.lastWeek(new Date(2021,0,4,0,0,1))),{start:"2020-12-28",end:"2021-01-03",id:"2020-w53"});
  assert.deepEqual(json(engine.weekOf("2027-01-03")),{...span,id:"2026-w53"});
  assert.equal(engine.lastWeek("2027-01-03").id,"2026-w52");
  assert.equal(engine.weekOf(new Date(2026,2,8,23,0)).start,"2026-03-02");
  assert.throws(()=>engine.weekOf("2026-02-29"));
  assert.throws(()=>engine.plan({start:span.end,end:span.start}));
  assert.throws(()=>engine.plan({...span,maxPages:-1}));
});

test("editable groups preserve defaults, limit URLs and use each source's search syntax",()=>{
  assert.ok(Object.isFrozen(presets.categories));
  for(const [key,example] of Object.entries({categories:"Oort cloud",topics:"dust tail",aliases:"3I/ATLAS",
    lunar:"月球撞击闪光",simulation:"regolith simulant",exclude:"comet assay"})) {
    assert.ok(presets[key].includes(example));
  }
  const edited=engine.normalize();edited.categories.length=0;
  assert.ok(engine.normalize().categories.length);
  assert.ok(list.length<40);
  assert.equal(new Set(list.map(t=>t.id)).size,list.length);
  for(const t of list) {
    assert.ok(t.url.length<=3500);
    const p=qs(t);
    if(t.source==="arxiv") {
      if(!t.revision) assert.match(p.get("search_query"),/submittedDate:\[202612280000 TO 202701032359\]/);
      else assert.equal(p.get("sortBy"),"lastUpdatedDate");
    }
    if(t.source==="crossref"){
      assert.doesNotMatch(p.get("query.title")||p.get("query"),/\b(?:AND|OR)\b/);
      const field=/^(在线出版|任务与彗发)/.test(t.label)?"online-pub-date":"pub-date";
      assert.equal(p.get("filter"),"from-"+field+":2026-12-28,until-"+field+":2027-01-03");
    }
    if(t.source==="datacite") {
      assert.match(p.get("query"),/dates.date:\[2026-12-28 TO 2027-01-03\]/);
      assert.equal(p.get("page[number]"),"1");
    }
  }
  assert.equal(engine.plan({...span,keywords:{}}).length,0);
});

test("other disciplines work alone, without any astronomy terms",()=>{
  const keywords={custom:" DNA damage\nDNA DAMAGE，C++ ; 影像处理",exclude:"mouse"};
  assert.deepEqual(json(engine.normalize(keywords).custom),["DNA damage","C++","影像处理"]);
  const custom=engine.plan({...span,keywords});
  assert.ok(custom.length>=3);
  for(const t of custom) assert.doesNotMatch(decodeURIComponent(t.url),/astro-ph|comet|neliota|mouse/i);
  const result=engine.parse(custom.find(t=>t.source==="crossref"),cross([
    item("DNA damage in skin"),item("Mouse DNA damage"),item("Using C++ for video"),
    item("彗星的影像处理方法"),item("A comet nucleus"),item("Using C for video")
  ]),keywords);
  assert.equal(result.rows.length,3);
  assert.ok(result.rows.every(r=>r.topic==="custom"));
  assert.throws(()=>engine.normalize({custom:"字".repeat(151)}));
  assert.equal(engine.plan({...span,sources:["crossref"],keywords:{custom:"A & B? #C"}}).length,1);
});

test("require direct evidence, handle unknown objects and preserve lunar simulations",()=>{
  const rows=parseCross(
    ...["DNA damage in comet assay","COMET score for machine translation","COMET: an LLM pipeline",
      "Microbial assays using MIDAS","Cometary globules in a nebula","Modeling the lunar surface",
      "LROC lunar surface mineralogy","A Centaur in mythology","Borisov reconstruction",
      "Orbital elements of asteroid 80000"].map(t=>item(t)),
    item("Dust production of C/2026 X7"),item("Activity and mass shedding by asteroid 80000"),
    item("Long-period comets and the Oort cloud"),item("An occultation by Chariklo"),
    item("Nongravitational acceleration of 3I/ATLAS"),item("月球撞击闪光模拟方法"),
    item("Modeling luminous efficiency of hypervelocity impact flashes"),
    item("NELIOTA lunar impact flashes"),item("Shock hydrodynamics",{abstract:"Lunar impact flash simulations."})
  );
  assert.equal(rows.rows.length,9);
  assert.equal(rows.excluded,10);
  assert.equal(rows.rows.filter(x=>x.topic==="lunar").length,4);
  assert.equal(rows.rows.filter(x=>x.simulation).length,3);
  assert.ok(rows.rows.every(x=>x.reason));
});

test("classify Crossref publications, with no invented dates and no registrations",()=>{
  const result=parseCross(
    {},item("A comet study",{type:"dissertation"}),
    item("Erratum: A comet study"),item("Comet ice",{type:"posted-content",subtype:"preprint",posted:parts(2026,12,28)}),
    item("Comet outbursts",{license:[{"content-version":"am"}]}),
    item("Comet orbits",{"container-title":["EPSC Abstracts"]}),
    item("Comet tails",{"published-online":parts(2026,12),"published-print":parts(2026,12,29)}),
    item("Comet dust",{"published-online":null,created:parts(2026,12,29)}),
    item("A comet",{"published-online":parts(2026,12,27),"published-print":parts(2026,12,28)}),
    item("A new comet",{"published-online":parts(2027,1,3)}));
  assert.deepEqual(json(result.rows.map(r=>r.publicationType)),["dissertation","erratum","preprint","accepted-manuscript","conference-abstract","journal-article"]);
  assert.equal(result.rows[2].published,"");
  assert.equal(result.rows[3].published,"");
  assert.deepEqual(json(result.undated.map(x=>x.datePrecision)),["month","unknown"]);
  assert.equal(result.scanned,10);
  assert.equal(result.excluded,2);
});

test("DataCite requires Issued date, retains uncertain years for review, strips unsafe URLs",()=>{
  const t=task("datacite");
  const result=engine.parse(t,datacite([
    entry("2026-12-28T05:25:00Z"),entry("2026-12"),entry("2026-12-38"),
    entry("2026-12-27"),entry("2026-12-29",{dates:[{dateType:"Collected",date:"2026-12-29"}]}),
    entry("2026-12-28",{doi:"javascript:ignored()"}),entry("2026-12-29",{doi:"10.48550/arXiv.2601.00001"}),
    entry("2026-12-29",{relatedIdentifiers:[{relationType:"HasVersion"}]})
  ],57));
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].publicationType,"dataset");
  assert.equal(result.rows[0].date,span.start);
  assert.equal(result.rows[0].url,"https://doi.org/10.5281/zenodo.42");
  assert.equal(result.undated.length,3);
  assert.equal(qs(result.next).get("page[number]"),"2");
  assert.throws(()=>engine.parse(t,"not json"));
});

test("old revisions stay separate, and descending revision scans stop at the week boundary",()=>{
  // Atom parsing and untrusted-XML checks run in test_scholar_results.cjs.
  // Inject the normalized page to isolate date semantics.
  const old=window.SkyResults;
  try {
    const record=(date,updated)=>({source:"arxiv",date,submitted:date,updated,title:"Dynamics of comet nuclei",kind:"arXiv 预印本"});
    window.SkyResults={...old,arxiv:()=>({rows:[record(span.start,span.end),record("2026-10-01",span.start),
      record("2026-10-15","2026-12-27")],total:300})};
    const revision=engine.parse(task("arxiv",true),"");
    assert.equal(revision.rows.length,1);assert.equal(revision.rows[0].publicationType,"preprint");
    assert.equal(revision.updated.length,1);assert.equal(revision.updated[0].submitted,"2026-10-01");
    assert.equal(revision.next,null);assert.equal(revision.truncated,false);
    const normal=engine.parse(task("arxiv"),"");
    assert.equal(qs(normal.next).get("start"),"80");
  } finally {window.SkyResults=old;}
});

test("paginate provider results even if all items are excluded and disclose truncation",()=>{
  const t={...task("crossref"),maxPages:2};
  const raw=cross(Array.from({length:t.size},()=>item("unrelated")),t.size*4);
  const first=engine.parse(t,raw);
  assert.equal(first.rows.length,0);
  assert.equal(first.truncated,false);
  assert.equal(qs(first.next).get("offset"),String(t.size));
  assert.notEqual(first.next.id,t.id);
  const second=engine.parse(first.next,raw);
  assert.equal(second.next,null);
  assert.equal(second.truncated,true);
  assert.equal(engine.parse(t,cross([item("Comet physics")])).truncated,false);
  const repeat=engine.plan(span);
  assert.deepEqual(json(repeat),json(list));
});

test("lunar project abbreviations and multilingual flash signatures require relevant context",()=>{
  const r=parseCross(...[
    "LUMIO Radio Science Experiment","月球碰撞閃焰觀察系統","月面閃光シミュレータの製作",
    "超小型探査機EQUULEUS搭載カメラDELPHINUSの性能評価","The experimental study of the impact flash",
    "Modeling impact flashes on Jupiter","2D/Fluid flow reconstruction","TANGO: virtual learning"
  ].map(t=>item(t)));
  assert.equal(r.rows.length,5);
  assert.ok(r.rows.every(v=>v.topic==="lunar"));
  assert.equal(r.excluded,3);
  assert.equal(r.rows[2].simulation,true);
});
