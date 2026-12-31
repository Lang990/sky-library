// Drive the shipped update dialog with the real element IDs and a fake feed.
// The feed tests exercise storage and validation separately.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const html = read("index.html");
const panel = new vm.Script(read("update-panel.js"), {filename:"update-panel.js"});
const base = {seq:0, week:"2026-w03", count:5600, canRollback:false, canReset:false};
const offer = {pending:2, week:"2026-w05", count:5623, added:23, changed:6, bytes:14000};
const latest = {...base, seq:2, week:offer.week, count:offer.count, canRollback:true};

function setup(status = base, overrides = {}, native = {}) {
  const state = {busy:false, reloads:0, focus:"", calls:[]};
  const ui = {};
  const footer = html.match(/<dialog id="updateDialog"[^]*?<footer>([^]*?)<\/footer>/)[1];
  for (const [,id] of html.matchAll(/ id="([^"]+)"/g)) {
    assert.ok(!ui[id], "Duplicate ID " + id);
    ui[id] = {
      id, dataset:{},
      addEventListener(event, listener) { this[event] = listener; },
      focus() { state.focus = id; },
      setAttribute(key, value) { this[key] = value; },
      removeAttribute(key) { delete this[key]; },
      showModal() { this.open = true; },
      close() { this.open = false; },
      querySelectorAll(selector) {
        assert.equal(selector, "footer button");
        return Object.values(ui).filter(el => footer.includes('id="' + el.id + '"'));
      }
    };
  }
  const api = {
    status:async()=>status, check:async()=>offer, install:async()=>latest,
    rollback:async()=>base, reset:async()=>base, ...overrides
  };
  const env = {
    document:{getElementById:id=>ui[id]},
    location:{reload(){state.reloads++;}},
    SkyDesk:{busy:()=>state.busy},
    SkyUpdates:{}, setTimeout, clearTimeout, ...native
  };
  for (const [op, handler] of Object.entries(api)) {
    env.SkyUpdates[op] = (...args) => {
      state.calls.push(op);
      return handler(...args);
    };
  }
  env.window = env;
  panel.runInNewContext(env);
  async function click(id) {
    const button = ui[id];
    assert.ok(!button.disabled && !button.hidden, "Unavailable action " + id);
    await button.click();
    await new Promise(resolve => setImmediate(resolve));
  }
  return {ui, state, click, env};
}

test("Opening is offline. Checking previews the changes without installing them", async () => {
  const {ui, state, click} = setup();
  await click("updateButton");
  assert.deepEqual(state.calls, ["status"]);
  assert.equal(ui.updateWeek.textContent, "2026 年第 3 周");
  assert.equal(ui.updateCount.textContent, "5,600 项");
  assert.equal(ui.updateSeq.textContent, "内置 #0");
  assert.equal(ui.rollbackUpdates.hidden, true);
  await click("checkUpdates");
  assert.equal(state.focus, "installUpdates");
  assert.match(ui.updateDetail.textContent, /新增 23 项.*修订 6 项.*2 个更新包.*14 KB/);
  await click("cancelUpdateChange");
  assert.deepEqual(state.calls, ["status", "check"]);
  assert.equal(state.focus, "checkUpdates");
});

test("Reopening during a download cannot start a second write. Reload waits for saved notes", async () => {
  let complete;
  const {ui, state, click} = setup(base, {
    install(progress) {
      progress(1, 2);
      return new Promise(resolve => {complete = () => {progress(2, 2); resolve(latest);};});
    }
  });
  await click("updateButton");
  await click("checkUpdates");
  const installing = click("installUpdates");
  assert.equal(ui.updateProgress.value, 1);
  assert.equal(ui.updateProgress.max, 2);
  await click("closeUpdates");
  await click("updateButton");
  assert.equal(ui.installUpdates.disabled, true);
  complete();
  await installing;
  assert.equal(ui.updateSeq.textContent, "#2");
  assert.equal(ui.updateWeek.textContent, "2026 年第 5 周");
  assert.equal(ui.updateCount.textContent, "5,623 项");
  assert.equal(ui.updateProgress.hidden, true);
  await click("closeUpdates");
  await click("updateButton");
  assert.deepEqual(state.calls, ["status", "check", "install"]);
  state.busy = true;
  await click("reloadUpdates");
  assert.equal(state.reloads, 0);
  assert.match(ui.updateMessage.textContent, /笔记/);
  state.busy = false;
  await click("reloadUpdates");
  assert.equal(state.reloads, 1);
});

test("An up-to-date library can roll back only after explicit confirmation", async () => {
  const {ui, state, click} = setup(latest, {check:async()=>({pending:0})});
  await click("updateButton");
  await click("checkUpdates");
  assert.match(ui.updateMessage.textContent, /最新版本/);
  assert.equal(ui.installUpdates.hidden, true);
  await click("rollbackUpdates");
  assert.equal(state.focus, "cancelUpdateChange");
  await click("cancelUpdateChange");
  assert.deepEqual(state.calls, ["status", "check"]);
  await click("rollbackUpdates");
  await click("confirmUpdateChange");
  assert.deepEqual(state.calls, ["status", "check", "rollback"]);
  assert.equal(ui.updateSeq.textContent, "内置 #0");
  assert.equal(state.reloads, 0);
});

test("Damaged update data offers a separate confirmed reset", async () => {
  const {ui, state, click} = setup({...base, canReset:true, warning:"缓存损坏"});
  await click("updateButton");
  assert.equal(ui.updateDetail.textContent, "缓存损坏");
  assert.equal(ui.checkUpdates.hidden, true);
  await click("resetUpdates");
  assert.deepEqual(state.calls, ["status"]);
  await click("confirmUpdateChange");
  assert.deepEqual(state.calls, ["status", "reset"]);
  assert.match(ui.updateMessage.textContent, /恢复/);
});

test("Offline failure remains plain text and checking can be retried", async () => {
  const message = "连接超时 <img src=x/>";
  let offline = true;
  const {ui, state, click} = setup(base, {
    async check() {
      if (offline) throw new Error(message);
      return offer;
    }
  });
  await click("updateButton");
  await click("checkUpdates");
  assert.equal(ui.updateDetail.textContent, message);
  assert.equal(state.focus, "checkUpdates");
  assert.equal(ui.reloadUpdates.hidden, true);
  offline = false;
  await click("checkUpdates");
  assert.equal(ui.installUpdates.hidden, false);
  assert.deepEqual(state.calls, ["status", "check", "check"]);
});

const promo={state:"available",current:"0.3.3",version:"0.3.4",size:8388608,notes:"优化检索\n<img src=x>"};
const macStub=handler=>({location:{protocol:"skylibrary:"},webkit:{messageHandlers:{appUpdate:{postMessage:handler}}}});
test("Mac checks on demand and shows signed notes as text. Busy edits, searches and data reloads prevent restart",async()=>{
  const ops=[];
  const {ui,state,click,env}=setup(base,{},macStub(async op=>{
    ops.push(op);
    return op==="status"?{state:"idle",current:"0.3.3"}:promo;
  }));
  await click("updateButton");
  assert.deepEqual(ops,[]);
  await click("softwareTab");
  assert.deepEqual(ops,["status"]);
  assert.equal(ui.softwareCurrent.textContent,"v0.3.3");
  assert.equal(ui.dataPane.hidden,true);
  assert.equal(env.SkySoftware.canRestart(),false);
  await click("softwareCheck");
  assert.deepEqual(ops,["status","check"]);
  assert.equal(ui.softwareDetail.textContent,promo.notes);
  assert.match(ui.softwareMessage.textContent,/0\.3\.4.*8\.0 MB/);
  state.busy=true;
  await click("softwareInstall");
  assert.match(ui.softwareDetail.textContent,/笔记/);
  state.busy=false;
  env.SkyWeeklyActivity=()=>"每周检索尚未保存";
  await click("softwareInstall");
  assert.match(ui.softwareDetail.textContent,/每周/);
  env.SkyWeeklyActivity=()=>"";
  await click("dataTab");
  await click("checkUpdates");
  await click("installUpdates");
  await click("softwareTab");
  await click("softwareInstall");
  assert.match(ui.softwareDetail.textContent,/重新载入/);
  assert.deepEqual(ops,["status","check"]);
});
test("Installation waits for native confirmation, prevents concurrent writes, and offers retry on cancellation",async()=>{
  let reply,attempts=0;
  const {ui,env,click,state}=setup(base,{},macStub(async op=>{
    if(op==="install"){attempts++;return new Promise(resolve=>{reply=resolve;});}
    return op==="status"?{state:"idle",current:promo.current}:promo;
  }));
  await click("updateButton");await click("softwareTab");await click("softwareCheck");
  const installing=click("softwareInstall");
  assert.equal(ui.closeUpdates.disabled,true);
  assert.equal(env.SkySoftware.canRestart(),true);
  assert.equal(ui.dataTab.disabled,true);
  let blocked=false;
  ui.updateDialog.cancel({preventDefault(){blocked=true;}});
  assert.equal(blocked,true);
  await ui.softwareInstall.click();
  await ui.checkUpdates.click();
  assert.deepEqual(state.calls,["status"]);
  assert.equal(attempts,1);
  reply({...promo,message:"取消安装"});
  await installing;
  assert.match(ui.softwareDetail.textContent,/取消安装/);
  assert.equal(ui.closeUpdates.disabled,false);
  assert.equal(env.SkySoftware.canRestart(),false);
  const next=click("softwareInstall");
  reply({state:"error",message:"签名验证失败"});
  await next;
  assert.match(ui.softwareDetail.textContent,/签名验证失败/);
  assert.equal(ui.softwareInstall.hidden,true);
  assert.equal(ui.softwareCheck.disabled,false);
});
test("WebView2 accepts only same-operation responses and sends no local content",async()=>{
  const requests=[],listeners=new Set();
  const host={addEventListener:(_,f)=>listeners.add(f),removeEventListener:(_,f)=>listeners.delete(f),
    postMessage:msg=>{
      requests.push(JSON.parse(JSON.stringify(msg)));
      for (const f of listeners) {
        f({data:{type:"sky-app-update",op:"other",state:"error"}});
        f({data:{type:"sky-app-update",op:msg.op,current:promo.current,state:msg.op==="status"?"idle":"current"}});
      }
    }};
  const {ui,click}=setup(base,{}, {location:{hostname:"reader.sky-library.invalid"},chrome:{webview:host}});
  await click("updateButton");await click("softwareTab");await click("softwareCheck");
  assert.equal(ui.softwareMessage.textContent,"已是最新版本");
  assert.equal(ui.softwareInstall.hidden,true);
  assert.equal(listeners.size,0);
  assert.deepEqual(requests,["status","check"].map(op=>({type:"sky-app-update",op})));
});
test("Browser does not offer native updates",async()=>{
  const {ui,click}=setup(base,{},{location:{protocol:"file:"}});
  await click("updateButton");await click("softwareTab");
  assert.equal(ui.softwareCheck.hidden,true);
  assert.equal(ui.softwareInstall.hidden,true);
  assert.match(ui.softwareMessage.textContent,/浏览器/);
});

test("A local research collection uses the same desktop updater and safe reload", async()=>{
  const calls=[];
  const {ui,state,click,env}=setup(base,{},{
    ...macStub(async op=>{calls.push(op);return op==="status"?{state:"idle",current:"0.3.4"}:promo;}),
    SkyLibrarySource:{status:()=>({active:true,revision:"2026-w52-test",error:""})}
  });
  await click("updateButton");
  env.location.reload=()=>{state.reloads++;};
  assert.equal(ui.localResearch.hidden,false);
  assert.match(ui.localResearchStatus.textContent,/2026 年第 52 周/);
  assert.equal(ui.updateCount.textContent,"5,600 项");
  env.SkyWeeklyActivity=()=>"保存中";
  await click("reloadResearch");
  assert.equal(state.reloads,0);
  env.SkyWeeklyActivity=()=>"";
  await click("softwareTab");
  await click("softwareCheck");
  assert.deepEqual(calls,["status","check"]);
  assert.equal(ui.softwareInstall.hidden,false);
  await click("dataTab");await click("reloadResearch");
  assert.equal(state.reloads,1);
});

test("Reload protects pending weekly searches, keywords, research and scholar activity", async () => {
  const {click,ui,state,env}=setup();
  for(const id of ["updateButton","checkUpdates","installUpdates"])await click(id);
  for(const message of ["关键词尚未保存","周检索未完成"]){
    env.SkyWeeklyActivity=()=>message;
    await click("reloadUpdates");
    assert.equal(ui.updateMessage.textContent,message);
  }
  env.SkyWeeklyActivity=()=>null;
  ui.scholarDialog.dataset.state="loading";
  await click("reloadUpdates");
  ui.scholarDialog.dataset.state="";
  env.SkyResearch={busy:()=>"PDF 未保存"};
  await click("reloadUpdates");
  assert.equal(state.reloads,0);
  env.SkyResearch=null;
  await click("reloadUpdates");
  assert.equal(state.reloads,1);
});
