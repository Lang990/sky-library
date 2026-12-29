// Called with a disposable feed from test_weekly_roundtrip.py. Never uses the network.
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {createHash}=require("node:crypto");
const {join}=require("node:path");
const vm=require("node:vm");
let saved="", broken=true, writes=0, gets=0;
const globals={catalog:"SKY_CATALOG",reports:"COMET_REPORTS",theses:"SMALL_BODY_THESES",lunar:"LUNAR_REPORTS"};
const bridge={async postMessage({op,body,expected,file}) {
  if(op==="read") return saved;
  if(op==="write"){assert.equal(saved,expected);writes++;saved=body;return true;}
  if(op==="sha256")return createHash("sha256").update(body).digest("hex");
  assert.equal(op,"fetch");
  assert.match(file,/^(?:[a-f0-9]{64}|manifest)\.json$/);
  if(broken && ++gets===3)throw new Error("interrupted");
  return readFileSync(join(process.argv[2],file),"utf8");
}};
async function open(part) {
  const ctx=vm.createContext({location:new URL("skylibrary://bundle/index.html"),TextEncoder,
    webkit:{messageHandlers:{libraryUpdates:bridge}},document:{createElement:()=>({remove(){}}),
      getElementById:()=>({}),head:{append(t){run(t.src.split("?")[0]);t.onload();}}}});
  const run=name=>vm.runInContext(readFileSync(name,"utf8"),ctx);
  ctx.window=ctx;
  run("feed-base.js");run("updates.js");run(part+"-data.js");
  await ctx.SkyUpdates.mount(part);
  return [ctx.SkyUpdates,ctx[globals[part]]];
}
(async()=>{
  const [r,base]=await open("catalog");
  const preview=await r.check();
  assert.equal(preview.added,1); assert.equal(preview.pending,2);
  await assert.rejects(r.install(),/GitHub/);
  assert.equal(writes,0); assert.equal(saved,"");
  broken=false;
  assert.equal((await r.install()).seq,2);assert.equal(writes,1);
  assert.equal((await r.check()).pending,0);
  const [app,cat]=await open("catalog");
  assert.equal(cat.works.length,base.works.length+1);
  assert.equal(cat.works[1].id,base.works[0].id);assert.equal(cat.works[1].summary,"第二批");
  assert.equal((await open("reports"))[1][0].id,"2026-w53");
  assert.equal((await open("lunar"))[1][0].articles[0].summary,"月闪核对");
  assert.equal((await open("theses"))[1].works[0].summary,"学位论文核对");
  assert.equal((await app.rollback()).seq,0);
  assert.equal((await open("catalog"))[1].works[0].id,base.works[0].id);
  console.log("Cross-language install, interruption, reload, identity retention and rollback passed.");
})().catch(e=>{console.error(e);process.exitCode=1;});
