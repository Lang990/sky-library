// Verify index links against the files that actually run offline, including
// week-card order and records with only year/month precision.
const assert = require("node:assert/strict");
global.window = {};
for (const name of ["reports","lunar","theses","catalog"]) require("../"+name+"-data.js");
const {COMET_REPORTS:weeks, LUNAR_REPORTS:lunar, SMALL_BODY_THESES:theses, SKY_CATALOG:index} = window;
assert.equal(index.weekCount,weeks.length);
assert.equal(index.newestWeek,weeks[0].id);
assert.equal(index.oldestWeek,weeks.at(-1).id);
const identity = new Set(), published = new Set(), seen = new Set();
const sourceCards = new Map(weeks.flatMap(report => report.articles.map((p,i)=>[report.id+"/"+i,p])));
const moon = new Map(lunar.map(report => [report.id,report.articles]));
const byTitle=new Map();
let events=0, moonLinks=0;
for (const item of index.works) {
  for (const id of [item.id,...item.aliases]) {
    assert.ok(!identity.has(id),"Ambiguous reader bookmark "+id);
    identity.add(id);
  }
  const found = byTitle.get(item.title)||[];
  found.push(item);
  byTitle.set(item.title,found);
  assert.ok(item.events.length>0);
  for (const e of item.events) {
    events++;
    if(e.index<0) continue;
    assert.ok(item.sources.includes(e.source));
    if (e.source==="comet") {
      const key=e.week+"/"+e.index;
      assert.ok(!seen.has(key),"Two links to "+key);
      seen.add(key);
      assert.equal(sourceCards.get(key)?.date,e.date,key);
    } else if (e.source==="lunar") {
      moonLinks++;
      const paper=moon.get(e.week||"all")?.[e.index];
      assert.equal(paper?.title,item.title);
      assert.ok(paper.sourceEvents.some(v=>v.date===e.date));
    } else if(e.source==="theses"){
      const thesis=theses.works[e.index];
      assert.equal(thesis.title,item.title);
      if(e.role==="thesis")published.add(e.index);
    }
  }
}
assert.equal(seen.size,sourceCards.size);
assert.equal(published.size,theses.works.length);
assert.equal(events,index.eventCount);
for(const [source,collection] of [["theses",theses.works],["lunar",moon.get("all")]]) {
  for(const p of collection) {
    assert.equal(byTitle.get(p.title)?.filter(w=>w.sources.includes(source)).length,1,
      "Check direct reader link for "+source+" / "+p.title);
  }
}
console.log("Archive links verified across",weeks.length,"weeks,",seen.size,"weekly cards,",moonLinks,"lunar events and",published.size,"theses.");
