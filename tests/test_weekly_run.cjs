// SPDX-License-Identifier: MIT
const test=require("node:test"),assert=require("node:assert/strict");
global.window=global;
require("../scholar-results.js");
require("../weekly-presets.js");
const E=require("../weekly-engine.js");
let saved="";
global.webkit={messageHandlers:{weeklyStore:{postMessage:async ({op,expected,body})=>{
  if(op==="read")return saved;
  if(expected!==saved) throw Error("conflict");
  saved=body;return true;
}}}};
require("../weekly-store.js");
const {create,execute,target}=require("../weekly.js");
const opt={customOnly:true,sources:["crossref"],maxPages:2};
const words={...SkyWeeklyPresets,custom:["cloud physics"]};
const week=E.weekOf("2026-12-23");
const hit={DOI:"10.1234/example",title:["Advances in cloud physics"],
  type:"journal-article","published-online":{"date-parts":[[2026,12,24]]}};
const page=JSON.stringify({message:{items:Array(24).fill(hit),"total-results":25}});
test("one failed page is retryable after reload, without replaying earlier pages",async()=>{
  const job=create(week,words,opt);
  assert.equal(job.pending.length,1);
  assert.ok(!job.pending[0].url.includes("comet"));
  await SkyLocal.edit(v=>{v.run=job;v.keywords=words;v.options=opt;});
  const urls=[];
  const net={queue:(_,job)=>job.fetch(),download:async u=>{
    urls.push(Number(new URL(u).searchParams.get("offset")));
    if(urls.length===2)throw Error("offline");
    return page;
  }};
  const save=r=>SkyLocal.edit(v=>{v.run=JSON.parse(JSON.stringify(r));});
  await execute(job,()=>true,save,net);
  let r=(await SkyLocal.read()).run;
  assert.equal(r.pending[0].error,"offline");
  assert.equal(r.done.length,1);assert.equal(r.rows.length,1);
  assert.equal(r.rows[0].topic,"custom");
  delete require.cache[require.resolve("../weekly-store.js")];
  require("../weekly-store.js");
  r=(await SkyLocal.read()).run;
  await execute(r,()=>true,save,net);
  assert.deepEqual(urls,[0,24,24]);assert.equal(r.pending.length,0);
  assert.equal(r.done.length,2);assert.equal(r.rows.length,1);
  assert.equal((await SkyLocal.read()).items.length,0);
  assert.equal(JSON.parse(saved).keywords.custom[0],"cloud physics");
});
test("pause keeps the outstanding page, no external origin in restored requests",async()=>{
  const job=create(week,words,opt);
  let live=true,changes=0;
  await execute(job,()=>live,()=>changes++,{queue:()=>{live=false;return page;}});
  assert.equal(job.pending.length,1);assert.equal(changes,0);
  for(const url of ["https://example.org/works","https://api.crossref.org/other","file:///tmp/works"])
    assert.throws(()=>target({url,source:"crossref"}));
  assert.throws(()=>create(week,SkyWeeklyPresets,opt));
});
test("persistence is serialized and refuses stale writes",async()=>{
  await Promise.all([SkyLocal.edit(s=>s.options.maxPages=5),SkyLocal.edit(s=>s.keywords.custom.push("rain"))]);
  assert.equal((await SkyLocal.read()).options.maxPages,5);
  assert.equal((await SkyLocal.read()).keywords.custom.at(-1),"rain");
  saved+=" ";
  await assert.rejects(SkyLocal.edit(s=>s.items.push(42)),/conflict/);
  assert.deepEqual(JSON.parse(saved).items,[]);
});
test("Codex handoff is explicit and only contains the selected search scope",()=>{
  const prompt=require("../weekly.js").brief(week,words,opt);
  assert.match(prompt,/cloud physics/);
  assert.match(prompt,/2026-12-21 至 2026-12-27/);
  assert.match(prompt,/Crossref/);
  assert.doesNotMatch(prompt,/Oort cloud|weekly-v1.sqlite3|www.github.com/);
});
