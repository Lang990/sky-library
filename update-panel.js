// Opening the panel reads local metadata. A daily software check is opt-in.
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
    const source = window.SkyLibrarySource?.status?.();
    byId("localResearch").hidden = !source?.active && !source?.error;
    if (source?.active || source?.error) {
      const label = String(source.revision || "").match(/^(\d{4}-w\d{2})(?:-|$)/i);
      byId("localResearchStatus").textContent = source.error ? "本机研究库未载入，请检查数据后重试。" :
        "已连接本机研究库" + (label ? " · " + week(label[1]) : "") + "。应用升级保留此连接。";
    }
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
    if (working || appBusy) return;
    working = true;
    appControls();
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
      appControls();
      if (next) actions(...next);
      else controls();
    }
  }

  // Native code selects the host, verifies the signed offer and requires a
  // separate system confirmation. No URLs, paths or version data are sent by the page.
  const dataTab = byId("dataTab"), softwareTab = byId("softwareTab");
  const softwareCheck = byId("softwareCheck"), softwareInstall = byId("softwareInstall");
  const close = byId("closeUpdates");
  const mac = location.protocol === "skylibrary:" && window.webkit?.messageHandlers?.appUpdate;
  const win = location.hostname === "reader.sky-library.invalid" && window.chrome?.webview;
  const desktop = !!(mac || win);
  let appBusy = false, installing = false, appReady = false, appOffer = null;
  const version = v => typeof v === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v);

  function busyReason() {
    if (window.SkyDesk?.busy?.()) return "请先确认当前笔记和标签已保存。";
    if (byId("scholarDialog")?.dataset.state === "loading") return "请先等待联网搜索完成。";
    return window.SkyWeeklyActivity?.() || window.SkyResearch?.busy?.() || "";
  }
  function restartBlock() {
    if (working || needsReload) return "请先完成公共题录更新并重新载入。";
    return busyReason();
  }
  window.SkySoftware = Object.freeze({canRestart:() => desktop && installing && dialog.open && !restartBlock()});
  function native(op) {
    if (mac) return mac.postMessage(op);
    if (!win) throw Error("请从桌面应用打开软件更新。");
    return new Promise((resolve, reject) => {
      function finish() {
        clearTimeout(timer);
        win.removeEventListener("message", receive);
      }
      function receive(event) {
        const value = event.data;
        if (value?.type !== "sky-app-update" || value.op !== op) return;
        finish();
        resolve(value);
      }
      // Installation has a native confirmation sheet. Do not unfreeze the
      // page while waiting for the user to decide or the host to finish.
      const timer = op === "install" ? null : setTimeout(() => {
        finish();
        reject(Error("未收到桌面应用的响应，请稍后再试。"));
      }, op === "status" ? 8000 : 90000);
      win.addEventListener("message", receive);
      try { win.postMessage({type:"sky-app-update", op}); }
      catch (e) { finish(); reject(e); }
    });
  }
  function appFeedback(message, detail = "", kind = "") {
    byId("softwareMessage").textContent = message;
    byId("softwareMessage").dataset.kind = kind;
    byId("softwareDetail").textContent = detail;
  }
  function appControls() {
    close.disabled = installing;
    softwareTab.disabled = working || appBusy;
    dataTab.disabled = appBusy;
    byId("reloadResearch").disabled = working || appBusy;
    byId("publicationTab").disabled = appBusy || working;
    softwareCheck.hidden = !desktop || installing;
    softwareCheck.disabled = appBusy;
    softwareCheck.textContent = appOffer ? "重新检查" : "检查软件更新";
    softwareCheck.className = appOffer ? "" : "update-primary";
    softwareInstall.hidden = !appOffer || installing;
    softwareInstall.disabled = appBusy;
    byId("softwareProgress").hidden = !appBusy;
    byId("softwareManual").hidden = installing;
  }
  function renderApp(info) {
    if (!info || typeof info !== "object") throw Error("未收到有效的软件更新信息。");
    if (version(info.current)) byId("softwareCurrent").textContent = "v" + info.current;
    appOffer = null;
    if (!needsReload && info.state === "current") byId("updateLabel").textContent = "更新中心";
    if (info.state === "restarting") {
      appFeedback("正在重新启动天文文献库…", "请等待新版本打开。");
      return;
    }
    if (info.state === "available" && version(info.version) && Number.isSafeInteger(info.size) && info.size > 0) {
      appOffer = info;
      if (!needsReload) byId("updateLabel").textContent = "新版 v" + info.version;
      appFeedback("发现新版 v" + info.version + " · " + size(info.size),
        [info.message, info.notes].filter(Boolean).join("\n"), "success");
    } else if (info.state === "current") {
      appFeedback("已是最新版本", info.message || "当前版本与已签名的软件更新清单一致。", "success");
    } else if (info.state === "idle") {
      appFeedback("检查天文文献库的新版本", info.message || "检查后可先查看更新内容和下载大小，再决定是否安装。");
    } else {
      appFeedback("未能完成软件更新", info.message || "请检查网络后重试。当前版本仍可继续使用。", "error");
    }
  }
  async function appAction(op) {
    if (!desktop || working || appBusy) return;
    if (op === "install") {
      if (!appOffer) return;
      const reason = restartBlock();
      if (reason) { appFeedback("暂时无法安装", reason, "error"); return; }
    }
    appBusy = true;
    installing = op === "install";
    appControls();
    appFeedback(installing ? "正在准备安装…" : op === "status" ? "正在读取本机版本…" : "正在检查软件更新…",
      installing ? "请按系统提示确认。下载和校验期间请保持应用打开。" : "");
    let restarting = false;
    try {
      const reply = await native(op);
      if (op !== "install" && reply?.state === "restarting") throw Error("软件状态异常，请重新检查。");
      renderApp(reply);
      restarting = reply.state === "restarting";
      appReady = true;
    } catch (error) {
      appOffer = null;
      appFeedback("未能完成软件更新", String(error?.message || error || "请检查网络后重试。").slice(0,400), "error");
    } finally {
      appBusy = installing = restarting;
      appControls();
    }
  }
  function selectPane(software) {
    byId("dataPane").hidden = software;
    byId("softwarePane").hidden = !software;
    dataTab.setAttribute("aria-pressed", String(!software));
    softwareTab.setAttribute("aria-pressed", String(software));
    appControls();
  }
  dataTab.addEventListener("click", () => {if (!appBusy) selectPane(false);});
  softwareTab.addEventListener("click", () => {
    if (appBusy || working) return;
    selectPane(true);
    byId("softwarePlatform").textContent = mac ? "macOS 通用版" :
      win ? "Windows x64" : "便携网页版";
    if (appReady) return;
    if (desktop) return appAction("status");
    byId("softwareCurrent").textContent = "v0.3.5";
    appFeedback("浏览器无法替换本地程序",
      "可在发布记录中获取新版。希望直接在应用中安装后续更新，请使用 Mac 或 Windows 桌面版。");
    byId("softwarePrivacy").textContent = "公共题录可在相邻栏目独立更新。请保留原来的个人资料和阅读记录。";
    appReady = true;
  });
  byId("publicationTab").addEventListener("click", () => {
    if (appBusy || working || !window.SkyResearch) return;
    if (needsReload) { selectPane(false); controls(); return; }
    dialog.close();
    window.SkyResearch.open("review");
  });
  // Opt in on this device only. Only check a signed offer. Never start a download.
  const auto = byId("autoSoftware"), key = "sky.notify.v1";
  if (desktop && auto) (async () => {
    const pref = async op => {
      if (mac) return native(op);
      if (op === "enable" || op === "disable") localStorage.setItem(key, op);
      if (op === "checked") localStorage.setItem(key+".last", String(Date.now()));
      return {enabled:localStorage.getItem(key)==="enable", last:Number(localStorage.getItem(key+".last"))};
    };
    try {
      if (!window.addEventListener) return;
      const setting = await pref("preference");
      auto.checked = setting.enabled;
      byId("autoSoftwareRow").hidden = false;
      auto.addEventListener("change", async () => {
        try { await pref(auto.checked ? "enable" : "disable"); }
        catch { auto.checked = !auto.checked; appFeedback("无法保存提醒偏好", "仍可手动检查更新。", "error"); }
      });
      if (setting.enabled) setTimeout(async () => {
        try {
          if (!auto.checked || appBusy || working || dialog.open || needsReload || !window.skyStorageHealthy) return;
          const current = await pref("preference"), elapsed = Date.now() - current.last;
          if (!current.enabled || (elapsed >= 0 && elapsed < 86400000)) return;
          await pref("checked");
          byId("softwarePlatform").textContent = mac ? "macOS 通用版" : "Windows x64";
          await appAction("check");
        } catch { /* manual update remains available */ }
      }, 9000);
    } catch { /* No preferences available. Stay manual. */ }
  })();
  softwareCheck.addEventListener("click", () => appAction("check"));
  softwareInstall.addEventListener("click", () => appAction("install"));
  dialog.addEventListener("cancel", event => { if (installing) event.preventDefault(); });

  trigger.addEventListener("click", () => {
    dialog.showModal();
    if (appBusy) { if (!installing) selectPane(true); return; }
    selectPane(false);
    if (working || needsReload) return;
    run("正在读取本机版本…", async () => {
      describe(await api.status());
      initial();
    });
  });
  byId("closeUpdates").addEventListener("click", () => { if (!installing) dialog.close(); });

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
    byId("updateLabel").textContent = "载入新题录";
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
  function reloadSafely() {
    if (appBusy || working) return;
    const blocked = busyReason();
    if (blocked) {
      feedback(blocked, "已保留新题录，请完成当前操作后再重新载入。", "error");
      return;
    }
    location.reload();
  }
  reload.addEventListener("click", reloadSafely);
  byId("reloadResearch").addEventListener("click", reloadSafely);
})();
