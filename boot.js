// Load the original sections independently of the cross-catalogue reader. No fetch or remote service is needed for local reading.
(() => {
  const byId = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const route = params.get("topic") || (params.has("week") || params.has("q") || location.hash.startsWith("#paper-") ? "comet" : "library");
  const modern = ["library","objects","charts","coverage"].includes(route);
  if (modern) document.body.classList.add("deskview");
  const thesis = params.get("topic") === "theses";
  window.isLunar = params.get("topic") === "lunar";
  const label = modern ? byId(route+"Link").textContent : thesis ? "小天体学位论文" : window.isLunar ? "月闪文献" : "彗星周报";
  const data = thesis ? "theses-data.js" : window.isLunar ? "lunar-data.js" : "reports-data.js";
  const app = thesis ? "theses.js" : "script.js";
  const native = location.protocol === "skylibrary:" || location.hostname === "reader.sky-library.invalid";
  const state = byId("bootState");
  const message = byId("bootMessage");
  const detail = byId("bootDetail");
  const retry = byId("retryBoot");
  const mode = byId("readMode");
  const active = modern ? route+"Link" : thesis ? "thesesLink" : window.isLunar ? (params.get("sim") ? "simLink" : "lunarLink") : "cometLink";
  byId(active).setAttribute("aria-current", "page");
  document.title = label + " · 天文文献库";
  // WebKit may otherwise reuse a previous local script after a weekly update.
  const version = native || location.protocol === "file:" ? Date.now() : "sky-0.3.5";
  mode.textContent = native ? "应用内资料" : location.protocol === "file:" ? "离线阅读" : "网页阅读";
  message.textContent = "正在载入" + label + "…";
  retry.addEventListener("click", () => location.reload());
  let file = data, finished = false;
  const slow = setTimeout(() => {
    message.textContent = "正在等待" + label + "加载";
    detail.textContent = "如果长时间没有响应，可以重新载入，或先查看其他栏目。";
    retry.hidden = false;
  }, 8000);
  function finish() {
    finished = true;
    clearTimeout(slow);
    window.removeEventListener("error", fail);
  }
  function fail() {
    if (finished) return;
    finish();
    message.textContent = label + "未能打开";
    detail.textContent = "未能读取或运行 " + file + "。可以先查看其他栏目。" +
      (native ? "请重新打开 天文文献库 或重新解压完整安装包。" :
       "请解压完整文件夹，检查 index.html 旁的数据脚本，或执行构建命令。");
    retry.hidden = false;
    state.classList.add("boot-error");
  }
  // Script load fires even for an empty file or a syntax/runtime error.
  window.addEventListener("error", fail);
  function load(name, onload) {
    file = name;
    const script = document.createElement("script");
    script.src = "./" + name + "?v=" + version;
    script.onerror = fail;
    script.onload = async () => {
      if (finished) return;
      try {
        if (name.endsWith("-data.js")) {
          const part=name.split("-")[0];
          if (window.SkyUpdates) await window.SkyUpdates.mount(part);
          if (window.SkyLibrarySource) {
            await window.SkyLibrarySource.mount(part);
            if (window.SkyLibrarySource.status().active) mode.textContent="本机研究库";
          } else if (native && window.SkyUpdates) {
            window.skyStorageFailed=true;
            const hint=byId("sourceWarning");
            hint.textContent="本机研究库组件未能载入。请检查应用是否完整。";
            hint.hidden=false;
          }
          window.SkyResearch?.apply(part);
          if (window.SkyLocal) await window.SkyLocal.mount(part);
        }
        if (!finished) onload();
      } catch { fail(); }
    };
    document.body.append(script);
  }
  function ready() {
    if (window.libraryReady !== true) return fail();
    finish();
    state.hidden = true;
    document.body.classList.remove("starting");
    // The updater may retire the previous installation only after loading
    // every store. Ordinary use stays available for recovery on read errors.
    if (modern && window.SkyUpdates && window.SkyNotebook && window.SkyLocal) {
      window.SkyUpdates.status().then(info => {
        window.skyStorageHealthy = !!(window.SkyDesk?.book && window.SkyResearch &&
          (!native || (window.SkyLibrarySource && !window.SkyLibrarySource.status().error)) &&
          !info.warning && !info.canReset && !window.skyStorageFailed &&
          !window.SkyNotebookLoadError && !window.SkyWeeklyLoadError && !byId("storageWarning"));
        window.SkyResearch?.onReady?.();
      }).catch(() => { window.skyStorageHealthy = false; });
    }
    // Keep the selected section in view in the narrow, scrollable navigation.
    const nav=document.querySelector(".library-bar .topics");
    const current=nav.querySelector('[aria-current="page"]');
    if(current && nav.scrollWidth>nav.clientWidth){
      nav.scrollLeft+=current.getBoundingClientRect().left - nav.getBoundingClientRect().left -
        (nav.clientWidth-current.offsetWidth)/2;
    }
  }
  if (modern) {
    if (route === "charts" || route === "coverage") {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = "./charts.css?v=" + version;
      document.head.append(css);
    }
    const dependencies = ["catalog-data.js","notebook.js",...(["charts","coverage"].includes(route)?["charts.js"]:[]),"desk.js"];
    function next() {
      if (dependencies.length) return load(dependencies.shift(), next);
      if (!window.SKY_CATALOG?.works?.length) {file="catalog-data.js";return fail();}
      window.SkyDesk.start().then(ready, fail);
    }
    next();
    return;
  }
  load(data, () => {
    const rows = thesis ? window.SMALL_BODY_THESES?.works :
      window.isLunar ? window.LUNAR_REPORTS : window.COMET_REPORTS;
    if (!Array.isArray(rows) || !rows.length || (!thesis && !rows.every(w => Array.isArray(w?.articles)))) {
      fail();
      return;
    }
    load(app, ready);
  });
})();
