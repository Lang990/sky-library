const test=require("node:test"),assert=require("node:assert/strict");
global.window=global;
for(const name of ["scholar-results","weekly-presets","weekly-engine","weekly-store","catalog-data","reports-data","research-core"])
  require("../"+name+".js");
const base=SKY_CATALOG, reports=COMET_REPORTS, C=SkyResearchCore;
test("read-time publisher evidence is idempotent, never changes the baseline, and round-trips every new card",()=>{
  const original=JSON.stringify(base),feed=JSON.stringify(reports);
  C.apply("catalog");C.apply("reports");
  assert.equal(JSON.stringify(base),original);
  assert.equal(JSON.stringify(reports),feed);
  assert.equal(SKY_CATALOG.works.length,base.works.length);
  const changed=SKY_CATALOG.works.filter((w,i)=>w!==base.works[i]);
  assert.equal(changed.length,5);
  assert.equal(SKY_CATALOG.eventCount,base.eventCount+4);
  assert.equal(COMET_REPORTS.length,reports.length);
  for(const w of changed){
    const previous=base.works.find(x=>x.id===w.id);
    assert.equal(w.zhTitle,previous.zhTitle);
    assert.equal(w.publicationType,"journal-article");
    assert.deepEqual(w.events.filter(e=>e.role==="arxiv"),previous.events.filter(e=>e.role==="arxiv"));
    const formal=w.events.filter(e=>e.role==="formal");
    assert.equal(formal.length,1);
    const event=formal[0];
    const week=COMET_REPORTS.find(x=>x.id===event.week);
    assert.equal(week.articles[event.index].doi,w.doi);
    assert.equal(week.articles[event.index].date,event.date);
    assert.equal(Number(week.stats[0][0]),week.articles.length);
    assert.equal(week.articles.filter(x=>x.doi===w.doi).length,1);
    assert.equal(week.articles[event.index].publicationType,"journal-article");
  }
  const a=JSON.stringify(SKY_CATALOG),b=JSON.stringify(COMET_REPORTS);
  C.apply("catalog");C.apply("reports");
  assert.equal(JSON.stringify(SKY_CATALOG)===a,true);
  assert.equal(JSON.stringify(COMET_REPORTS)===b,true);
});
test("diagnostics count only and never mutate notes or conflate similar titles",()=>{
  const book={ids:()=>["gone","alias","a"],get:id=>({note:id==="a"?"test":"",star:true,pdf:"file"})};
  const w={id:"a",title:"A soft collision",events:[],aliases:["alias"],objects:["67P"],topics:[]};
  const x={...w,id:"b",title:"A soft collision."};
  const result=C.diagnostics([w,x],book);
  assert.equal(result.counts.unmatched,1);assert.equal(result.counts.works,2);
  assert.equal(result.counts.similar,1);assert.equal(result.counts.notes,1);
  assert.equal(C.related([w,x],w)[0].work.id,"b");
  assert.ok(!JSON.stringify(result.counts).includes("test"));
});
