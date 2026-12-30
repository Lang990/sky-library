// SPDX-License-Identifier: MIT
// Memory-only store. No native reader, external requests or user data.
const test=require("node:test"),assert=require("node:assert/strict");
global.window=global;
for(const f of ["scholar-results","weekly-presets","weekly-engine","weekly-notices","weekly-special"])
  require("../"+f+".js");
const week=SkyWeeklyEngine.weekOf("2026-12-09");
const fields={options:{sources:["datacite"],maxPages:0},keywords:{custom:["private search"]}};
const run=(rows=[],extra={})=>({week,rows,...fields,pending:[],done:[],updated:[],undated:[],...extra});
const entry=(title,id,extra={})=>({title,source:"datacite",doi:"10.1234/"+id,...extra});
let raw="";
global.webkit={messageHandlers:{weeklyStore:{postMessage:async msg=>{
  if(msg.op==="read")return raw;
  if(msg.expected!==raw)throw Error("conflict");
  raw=msg.body;
  return true;
}}}};
function reload(){
  delete require.cache[require.resolve("../weekly-store.js")];
  require("../weekly-store.js");
  return SkyLocal;
}
const S=reload(),snapshot=S.historySnapshot;

test("v1 migration archives a replaced run atomically, with coverage but no private payloads",async()=>{
  const prior=run([entry("Comet dust","old",{abstract:"private abstract",versionDois:["10.1234/old-v1"],
    localId:"private ID",note:"private note",url:"javascript:private"})],{
    pending:[{label:"A",page:2,error:"HTTP 503",url:"https://test.invalid/private",offset:51,size:1},{label:"B",page:3}],
    done:[{label:"C",page:1,warning:"总数波动"}],deferred:[{label:"C",page:13}],
    retries:[{url:"private"}],checks:[{url:"private"}],updated:[entry("Revision","update")],
    undated:[entry("Year only","undated")]
  });
  const items=[{id:"private item",row:{title:"saved"}}];
  raw=JSON.stringify({version:1,items,run:prior,...fields});
  const next=run();
  await S.edit(s=>S.startRun(s,fields,next));
  assert.ok(Date.parse(next.startedAt));
  const state=await reload().read(),[old]=state.history;
  assert.deepEqual(state.items,items);
  assert.equal(state.version,1);
  assert.deepEqual(state.run,next);
  assert.ok(Date.parse(old.archivedAt));
  assert.equal(old.startedAt,"");
  assert.equal(old.read,1);
  assert.equal(old.failed,1);
  assert.equal(old.pending,2);
  assert.equal(old.deferred,1);
  assert.equal(old.retries,1);
  assert.equal(old.checks,1);
  assert.equal(old.issues[0].part,"52–52");
  assert.deepEqual(old.issues.map(t=>t.type),["失败","未读","后续分页","待核"]);
  assert.deepEqual(old.counts,{rows:1,undated:1,updated:1});
  assert.deepEqual(old.rows[0].versionDois,["10.1234/old-v1"]);
  assert.doesNotMatch(JSON.stringify(state.history),/private|javascript/);
  await SkyLocal.edit(s=>{s.run.rows.push(entry("Additional page","new"));});
  assert.deepEqual((await SkyLocal.read()).history,state.history);
  raw+=" ";
  await assert.rejects(SkyLocal.edit(s=>S.startRun(s,fields,run())),/conflict/);
  assert.equal(JSON.parse(raw).run.rows.length,1);
  assert.equal(JSON.parse(raw).history.length,1);
});

test("same-week comparison resolves versions, arXiv base identifiers and normalized titles",()=>{
  const prior=snapshot(run([
    entry("Earlier title","v1"),entry("Later title","v2"),
    {title:"A study",arxivId:"2612.12345v1"},
    {title:"Dynamically new Comets — a survey of small bodies"},
    entry("Identical title","third"),entry("Only in the old results","missing")
  ],{undated:[entry("Earlier undated","undated")]}));
  const current=snapshot(run([
    entry("New title","v3",{versionDois:["10.1234/V1","10.1234/v2"]}),
    {title:"Different title",arxivId:"2612.12345v2",publicationType:"journal-article"},
    {title:"Dynamically new comets: a survey of small bodies."},
    entry("Identical title","fourth"),entry("Only in new results","new")
  ],{updated:[entry("Only in the old results","missing")]}));
  const diff=S.compareHistory(prior,current);
  assert.equal(diff.merged.length,1);
  assert.deepEqual(diff.merged[0].older,prior.rows.slice(0,2));
  assert.deepEqual(diff.added,current.rows.slice(-2));
  assert.deepEqual(diff.missing,prior.rows.slice(-2));
  assert.deepEqual(diff.shared,current.rows.slice(0,3));
  assert.throws(()=>S.compareHistory(prior,{...current,week:{id:"2026-w51"}}),/同一周/);
});

test("one split citation matches both later versions without counting a missed old record",()=>{
  const prior=snapshot(run([entry("One paper","main",{versionDois:["10.1234/v1","10.1234/v2"]})]));
  const current=snapshot(run([entry("Title A","v1"),entry("Title B","v2")]));
  const diff=S.compareHistory(prior,current);
  assert.equal(diff.added.length,0);
  assert.equal(diff.missing.length,0);
  assert.equal(diff.shared.length,2);
});

test("history retention is bounded and a summary cannot be compared as zero results",()=>{
  const state=S.fresh();
  for(let i=0;i<S.historyLimit+3;i++)S.startRun(state,fields,run([entry("Title "+i,i)]));
  assert.equal(state.history.length,S.historyLimit);
  assert.equal(state.history[0].rows[0].title,"Title "+(S.historyLimit+1));
  for(let i=0;i<4;i++)S.startRun(state,fields,run([entry("月".repeat(240000),i)]));
  assert.ok(Buffer.byteLength(JSON.stringify(state.history))<=2*1024*1024);
  S.startRun(state,fields,run([entry("月".repeat(750000),"long")]));
  S.startRun(state,fields,run());
  assert.ok(state.history[0].summaryOnly);
  assert.equal(state.history[0].counts.rows,1);
  assert.throws(()=>S.compareHistory(state.history[0],snapshot(run())),/仅保留摘要/);
  assert.ok(Buffer.byteLength(JSON.stringify(state.history))<=2*1024*1024);
});
