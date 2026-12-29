const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const sandbox=vm.createContext({URL, URLSearchParams,location:new URL("file:///index.html"),
  document:{getElementById:()=>({})},SkyNotebook:{create:()=>({})}});
sandbox.window=sandbox;
for(const f of ["catalog-data.js","charts.js","desk.js"]){
  vm.runInContext(fs.readFileSync(path.join(__dirname,"..",f),"utf8"),sandbox,{filename:f});
}
const cat=sandbox.SKY_CATALOG, years=sandbox.SkyCoverage.annual(cat);
const ids=new Set(cat.works.map(w=>w.id));
assert.equal(cat.works.length,ids.size);
assert.equal(years.reduce((n,y)=>n+y.weeks,0),cat.weekCount);
assert.equal(years[0].year,cat.newestWeek.slice(0,4));
assert.equal(years.at(-1).year,cat.oldestWeek.slice(0,4));
assert.ok(years.length>0);
assert.ok(years.every(y=>y.weeks>=y.empty.length));
const select=filters=>sandbox.SkyDesk.filter(cat.works,{source:"archive",...filters},{get:()=>({tags:[]})},cat);
const archive=select({});
assert.ok(archive.length>0 && archive.every(w=>w.links.ads && w.period.evidence.length && w.period.dateSource));
assert.ok(archive.every(w=>w.events.filter(e=>e.source==="archive").every(e=>!e.week && e.date.length<=7)));
assert.equal(select({precision:"year"}).length+select({precision:"month"}).length,archive.length);
assert.deepEqual(select({precision:"conflict"}),archive.filter(w=>w.period.conflict));
const row=archive.find(w=>w.doi && w.period.date.length===7);
assert.ok(select({month:row.period.date.slice(-2),year:row.year,q:row.doi}).some(w=>w.id===row.id));
assert.equal(select({month:"00"}).length,0);
for(const y of years){
  assert.equal(y.total,cat.works.filter(w=>String(w.year)===y.year).length);
  assert.equal(y.archive,select({year:y.year}).length);
}
console.log("Annual distribution and period filters validated",years.length,archive.length);
const byTitle=sandbox.SkyDesk.resolveTitle;
const title="A shared publication title";
const fixtures=[{id:"a",sources:["theses"],title},{id:"b",sources:["comet"],title}];
assert.equal(byTitle(fixtures,title,""),"");
assert.equal(byTitle(fixtures,title,"theses"),"a");
assert.equal(byTitle(fixtures,title,"comet"),"b");
for(const [f,source] of [["theses.js","theses"],["script.js","lunar"]]){
  assert.ok(fs.readFileSync(path.join(__dirname,"..",f),"utf8").includes("source="+source+"&amp;fromTitle="));
}
const handlers={}, nodes={"#cvGrid":{querySelector:()=>null,querySelectorAll:()=>[]}, "#cvFocus":{}, "#cvLegend":{}};
const host={querySelector:id=>nodes[id], querySelectorAll:()=>[],addEventListener:(e,f)=>handlers[e]=f};
sandbox.SkyCoverage.render(host,cat,new URLSearchParams({year:String(row.year)}));
assert.match(host.innerHTML,/年度分布/);
assert.doesNotMatch(host.innerHTML+nodes["#cvFocus"].innerHTML,/待核|核查|补录|未决|检索进度/);
assert.match(nodes["#cvFocus"].innerHTML,/precision=month/);
assert.match(nodes["#cvGrid"].innerHTML,/期刊论文/);
handlers.click({target:{closest:()=>({dataset:{cvMode:"topic"}})}});
assert.match(nodes["#cvGrid"].innerHTML,/主带/);
handlers.change({target:{id:"cvOrder",value:"old"}});
assert.ok(nodes["#cvGrid"].innerHTML.includes('data-cv-year="'+years.at(-1).year+'"'));
sandbox.matchMedia=()=>({matches:false});
const emptyYear=years.find(y=>y.empty.length);
if(emptyYear){
  handlers.click({target:{closest:()=>({dataset:{cvYear:emptyYear.year}})}});
  assert.ok(nodes["#cvFocus"].innerHTML.includes("week="+emptyYear.empty[0]));
}
