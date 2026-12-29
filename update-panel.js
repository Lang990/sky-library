// Manual update flow. Opening the panel reads local metadata only.
(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const dialog = byId("updateDialog"), trigger = byId("updateButton");
  const check = byId("checkUpdates"), install = byId("installUpdates");
  const rollback = byId("rollbackUpdates"), reset = byId("resetUpdates");
  const cancel = byId("cancelUpdateChange"), confirm = byId("confirmUpdateChange");
  const reload = byId("reloadUpdates"), progress = byId("updateProgress");
  const api = window.SkyUpdates;
  const format = n => n.toLocaleString("zh-CN");
  const week = value => value.replace(/^(\d{4})-w0?(\d+)$/i, "$1 年第 $2 周");
  const size = bytes => bytes < 1024 ? bytes + " B" : bytes < 1048576 ?
    Math.ceil(bytes/1024) + " KB" : (bytes/1048576).toFixed(1) + " MB";

  let local, working = false, needsReload = false;
  function feedback(message, detail = "", kind = "") {
    byId("updateMessage").textContent = message;
    byId("updateMessage").dataset.kind = kind;
    byId("updateDetail").textContent = detail;
  }
  function describe(status) {
    local = status;
    byId("updateWeek").textContent = week(status.week);
    byId("updateCount").textContent = format(status.count) + " 项";
    byId("updateSeq").textContent = status.seq ? "#" + status.seq : "内置 #0";
  }
  function actions(...visible) {
    for (const button of [check, install, rollback, reset, cancel, confirm, reload]) {
      button.hidden = !visible.includes(button);
      button.disabled = working;
    }
    if (!working && dialog.open) visible[0].focus({preventScroll:true});
  }
  function initial() {
    if (local?.warning || local?.canReset) {
      feedback("本机题录更新受限", local.warning || "请恢复内置题录后再检查更新。", "error");
    } else {
      feedback("按需更新文献库", "检查后可以预览新增和修订数量。离线时仍可查阅已保存的文献。");
    }
  }
  function controls() {
    if (needsReload) actions(reload);
    else if (local?.canReset) actions(reset);
    else actions(check, ...(local?.canRollback ? [rollback] : []));
  }

  // Closing the dialog does not cancel a write. Reopening it shows the same
  // progress or the pending reload, never a second concurrent operation.
  async function run(message, task) {
    if (working) return;
    working = true;
    feedback(message);
    progress.removeAttribute("value");
    progress.hidden = false;
    for (const button of dialog.querySelectorAll("footer button")) button.disabled = true;
    let next;
    try {
      if (!api) throw new Error("缺少文献更新组件，请重新解压完整的软件包。");
      next = await task();
    } catch (error) {
      feedback("未能完成操作", error?.message || "请检查网络和本机存储后重试。", "error");
    } finally {
      progress.hidden = true;
      working = false;
      if (next) actions(...next);
      else controls();
    }
  }
  trigger.addEventListener("click", () => {
    dialog.showModal();
    if (working || needsReload) return;
    run("正在读取本机版本…", async () => {
      describe(await api.status());
      initial();
    });
  });
  byId("closeUpdates").addEventListener("click", () => dialog.close());

  check.addEventListener("click", () => run("正在检查文献更新…", async () => {
    const offer = await api.check();
    if (!offer.pending) {
      feedback("本机文献已是最新版本", "已核对 GitHub 上的更新清单。", "success");
      return;
    }
    feedback(week(offer.week) + " · 更新后共 " + format(offer.count) + " 项",
      "新增 " + format(offer.added) + " 项，累计修订 " + format(offer.changed) +
      " 项次。需下载 " + format(offer.pending) + " 个更新包，共 " + size(offer.bytes) + "。", "success");
    return [install, cancel];
  }));
  function reportProgress(done, total) {
    if (!total) return;
    progress.max = total;
    progress.value = done;
    feedback(done === total ? "正在核对文献数据…" : "正在下载更新…",
      "已处理 " + done + " / " + total + " 个更新包");
  }
  function saved(status, message) {
    describe(status);
    needsReload = true;
    trigger.setAttribute("data-reload", "");
    byId("updateLabel").textContent = "载入新版本";
    feedback(message, "重新载入当前页面后，所有栏目将使用这版题录。", "success");
  }
  install.addEventListener("click", () => run("正在准备更新…", async () => {
    saved(await api.install(reportProgress), "文献库已更新");
  }));
  function ask() {
    const restore = local.canReset;
    confirm.textContent = restore ? "确认恢复" : "确认回退";
    feedback(restore ? "恢复软件内置的文献库？" : "回退到上一个数据版本？",
      "此后新增的文献将暂时隐藏，相关笔记和收藏仍会保留。再次更新即可查看。");
    actions(cancel, confirm);
  }
  rollback.addEventListener("click", ask);
  reset.addEventListener("click", ask);
  cancel.addEventListener("click", () => {initial(); controls();});
  confirm.addEventListener("click", () => run("正在切换文献库…", async () => {
    if (local.canReset) saved(await api.reset(), "已恢复内置题录");
    else saved(await api.rollback(), "已回退文献库");
  }));
  reload.addEventListener("click", () => {
    if (window.SkyDesk?.busy?.()) {
      feedback("请先确认笔记已保存", "检查当前笔记的保存状态，再重新载入文献库。", "error");
      return;
    }
    location.reload();
  });
})();
