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

function setup(status = base, overrides = {}) {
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
    SkyUpdates:{}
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
  return {ui, state, click};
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
