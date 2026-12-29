const lunar = window.isLunar;
const reports = (lunar ? window.LUNAR_REPORTS : window.COMET_REPORTS) || [];

const select = document.querySelector("#weekSelect");
const jumpYear = document.querySelector("#jumpYear");
const tabs = document.querySelector("#weekTabs");
const weekTabsCount = document.querySelector("#weekTabsCount");
const weekTabsToggle = document.querySelector("#weekTabsToggle");
const subtitle = document.querySelector("#weekSubtitle");
const statsGrid = document.querySelector("#statsGrid");
const sourceNote = document.querySelector("#sourceNote");
const articles = document.querySelector("#articles");
const searchForm = document.querySelector("#literatureSearchForm");
const searchTitleInput = document.querySelector("#searchTitle");
const searchAuthorInput = document.querySelector("#searchAuthor");
const searchYearInput = document.querySelector("#searchYear");
const searchResults = document.querySelector("#searchResults");
const searchCount = document.querySelector("#searchCount");
const searchType = document.querySelector("#searchType");
const searchSim = document.querySelector("#searchSim");
const searchLang = document.querySelector("#searchLang");
const reviewFilters = document.querySelector("#reviewFilters");
const reviewDate = document.querySelector("#reviewDate");
const reviewDates = [...new Set(reports.flatMap(supplementKeys))].sort().reverse();
let reviewBatch = "";
const clearSearch = document.querySelector("#clearSearch");
const recentWeeks = reports.slice(0, 12);
let allWeeksVisible = lunar || recentWeeks.length === reports.length;
let pinnedWeek = null;
if (lunar) {
  document.title = "月闪文献周报";
  document.querySelector("#report-title").textContent = "月球撞击闪光文献周报";
  document.querySelector(".eyebrow").textContent = "LUNAR IMPACT FLASHES  ·  arXiv 与 DOI 核对";
  document.querySelector("#cometLink").removeAttribute("aria-current");
  document.querySelector("#scopeText").textContent = "月闪模拟与实验、月球撞击闪光、流星体通量、光变与光谱、闪光和撞击坑关联，以及地面和空间探测方法。";
  document.querySelector("#weekTabsHint").textContent = "显示已核查的周次，进行中的周次会标出截止日期。总览合并同一文献的不同版本，仅有年份或月份的文献只在总览中显示。";
  document.querySelector(".lunar-filters").hidden = false;
  document.querySelector("#literatureSearchTitle").textContent = "检索全部月闪文献";
  searchTitleInput.placeholder = "如 iSALE、发光效率、模拟月壤或 DOI";
  searchAuthorInput.placeholder = "曹莉 / Sheward";
  searchTitleInput.previousElementSibling.textContent = "题名、摘要、总结、创新点、标签或编号";
  weekTabsToggle.hidden = true;
  document.body.classList.add("lunar");
}

function renderWeekTabs(selected = reports[0]) {
  // Collapsing the picker must not change the paper the reader is looking at.
  pinnedWeek = !allWeeksVisible && !recentWeeks.includes(selected) ? selected : null;
  const visibleReports = allWeeksVisible ? reports : pinnedWeek ? [...recentWeeks, pinnedWeek] : recentWeeks;
  tabs.innerHTML = visibleReports
    .map(
      (report) =>
        `<button class="week-tab" type="button" role="tab" data-week="${report.id}" aria-selected="${report === selected}" aria-label="${escapeHtml(report.label)}" title="${escapeHtml(report.dateRange)}">${report.id === 'all' ? '全部年份' : escapeHtml(report.label.replace(/^(\d{4})年第(\d+)周$/, "$1 · $2周"))}</button>`
    )
    .join("");

  if (weekTabsCount) {
    const scope = allWeeksVisible ? "" : `最近 12 周${pinnedWeek ? "及所选周" : ""} · `;
    weekTabsCount.textContent = `${scope}全部 ${reports.length} 期周报 · 共 ${literatureIndex.length} 条周报记录（同一文献可跨周）`;
  }
  if (lunar) {
    const catalog = reports[0].articles;

    const chinese = catalog.filter(p => p.language === "zh").length;
    const degrees = catalog.filter(p => p.publicationType === "dissertation").length;
    weekTabsCount.textContent = `全库 ${catalog.length} 条 · 中文 ${chinese} 条 · 日文 ${catalog.filter(p => p.language === "ja").length} 条 · 土耳其语 ${catalog.filter(p => p.language === "tr").length} 条 · 学位与毕业论文 ${degrees} 篇 · ${reports.slice(1).filter(r => r.articles.length).length} 周有记录`;
    return;
  }
  if (weekTabsToggle) {
    weekTabsToggle.hidden = reports.length <= recentWeeks.length;
    weekTabsToggle.textContent = allWeeksVisible ? "收起周次" : `显示全部 ${reports.length} 周`;
    weekTabsToggle.setAttribute("aria-expanded", String(allWeeksVisible));
  }
}

function revealSelectedWeek() {
  const selected = tabs.querySelector('.week-tab[aria-selected="true"]');
  if (!selected) return;
  const viewport = tabs.getBoundingClientRect();
  const button = selected.getBoundingClientRect();
  // Scroll only the week picker, without moving the article or the whole page.
  if (button.top < viewport.top) {
    tabs.scrollTop += button.top - viewport.top;
  } else if (button.bottom > viewport.bottom) {
    tabs.scrollTop += button.bottom - viewport.bottom;
  }
}

// A browser can prohibit history writes for local files and embedded views.
// A failed URL update must never block rendering or filtering.
function keepLocation(url) {
  if (url.protocol === "file:") return;
  try {
    window.history.replaceState(null, "", url);
  } catch (error) {
    if (error.name !== "SecurityError") throw error;
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeSearchValue(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[łŁ]/g, "l")
    .replaceAll("閃","闪").replaceAll("擊","击").replaceAll("觀","观").replaceAll("測","测")
    .replaceAll("主帶","主带").replaceAll("長週期","长周期").replaceAll("長周期","长周期")
    .replaceAll("歐特雲","奥尔特云").replaceAll("奧爾特雲","奥尔特云").replaceAll("半人馬","半人马")
    .replaceAll("活躍","活跃").replaceAll("模擬","模拟")
    .replaceAll("星際","星际").replaceAll("天體","天体").replaceAll("活動","活动").replaceAll("學位","学位").replaceAll("論文","论文")
    .replaceAll("奧特雲","奥尔特云").replaceAll("奥特云","奥尔特云").replace(/oort[ -]*[雲云]/gi,"奥尔特云")
    .replaceAll("彗髮","彗发").replaceAll("彗發","彗发")
    .replace(/(\d+)\s*([pPiI])\s*\//g, "$1$2/")
    .replace(/([cCpPaAdDxX])\s*\/\s*(\d{4})\s*([a-zA-Z]{1,2})\s*(\d+)/g, "$1/$2 $3$4")
    .toLowerCase()
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function paperElementId(reportId, paperIndex) {
  return `paper-${reportId}-${paperIndex}`;
}

function paperYear(paper, report) {
  const value = `${paper.date || ""} ${report.dateRange || ""}`;
  const match = value.match(/\b(19|20)\d{2}\b/);
  return match ? match[0] : "";
}

function buildSearchIndex() {
  return (lunar ? reports.slice(0, 1) : reports).flatMap((report) =>
    (report.articles || []).map((paper, paperIndex) => ({
      reportId: report.id,
      reportLabel: report.label,
      reportDateRange: report.dateRange,
      paperIndex,
      paper,
      year: paperYear(paper, report)
    }))
  );
}

// Browsing a week or using a date filter does not require the entire text index.
function searchableText(paper) {
  return normalizeSearchValue([
    paper.title, paper.preprintTitle, paper.zhTitle, paper.batch, paper.batch==="20261222-continuation"?"12月22日补录":"",
    paper.doi, paper.dataDoi, paper.relatedDoi, paper.preprintDoi, paper.arxivId, paper.arxivBaseId, paper.bibcode,
    ...(paper.versionTitles||[]),...(paper.versionDois||[]),paper.conceptDoi,paper.correctsDoi,
    paper.links?.arxiv?.includes("/abs/") ? paper.links.arxiv.split("/abs/")[1] : "",
    paper.categoryLabel, paper.journal, paper.lunarStatus, paper.eventType,
    paper.abstract, paper.summary, paper.sourceAbstract,
    ...(paper.innovation || paper.innovationPoints || []), ...(paper.tags || [])
  ].join(" "));
}

const literatureIndex = buildSearchIndex();
const lunarIndex = lunar ? new Map(literatureIndex.map(item => [item.paper.title, item])) : null;

// Link only a unique pair with the same base arXiv identifier and DOI.
// Matching titles alone can conflate different papers in the same series.
function buildVersionLinks(entries) {
  const byID = new Map();
  const links = new Map();
  for (const item of entries) {
    const p = item.paper;
    const id = (p.arxivBaseId || p.arxivId || "").toLowerCase().replace(/v\d+$/, "");
    if (!id || !p.doi || p.withdrawn || !/^\d{4}-w\d{2}$/.test(item.reportId)) continue;
    const key = id + " " + p.doi.toLowerCase();
    if (!byID.has(key)) byID.set(key, []);
    byID.get(key).push(item);
  }
  for (const pair of byID.values()) {
    if (pair.length !== 2) continue;
    const first = pair.find(item => /arXiv\s*(?:首发|首次提交)/i.test(item.paper.eventType || ""));
    const last = pair.find(item => isFormalWeekEvent(item.paper));
    if (!first || !last || first.reportId >= last.reportId) continue;
    links.set(first.paper, {target:last, label:"查看正式发表周"});
    links.set(last.paper, {target:first, label:"查看首发周"});
  }
  return links;
}
const versionLinks = buildVersionLinks(lunar ? [] : literatureIndex);

function versionLink(paper) {
  const link = versionLinks.get(paper);
  if (!link) return "";
  const {target, label} = link;
  const id = paperElementId(target.reportId, target.paperIndex);
  return `<a class="button secondary" href="?week=${target.reportId}#${id}">${label} · ${escapeHtml(target.reportLabel)}</a>`;
}

function badgeClass(category) {
  if (["method","instrument","mission"].includes(category)) return "badge method";
  if (["mainbelt","flux"].includes(category)) return "badge note";
  if (category === "interstellar") return "badge core";
  return "badge core";
}

function renderLinks(links = {}) {
  // Earlier records kept literal slashes within the ADS search expression.
  // Encode only the query path segment. Leave bibcode links and old data intact.
  if (links.ads?.startsWith("https://ui.adsabs.harvard.edu/search/q=")) {
    links = {...links, ads:links.ads.replace(/(search\/q=)([^&?#]+)/,
      (_,prefix,expr)=>prefix+expr.replaceAll("/","%2F"))};
  }
  const items = [
    ["doi", "DOI 原文", "button"],
    ["catalog", "VizieR 观测表", "button secondary"],
    ["project", "项目介绍", "button secondary"],
    ["supplement", "配套资料", "button secondary"],
    ["data", "观测数据与代码", "button secondary"],
    ["related", "相关版本", "button secondary"],
    ["conference", "会议摘要", "button secondary"],
    ["program", "会议日程", "button secondary"],
    ["record", "机构来源", "button secondary"],
    ["preprint", "预印本原文", "button secondary"],
    ["ads", /\/abs\//.test(links.ads || "") ? "ADS 记录" : "ADS 检索", "button secondary"],
    ["arxiv", /\/abs\//.test(links.arxiv || "") ? "arXiv 原文" : "arXiv 检索", "button secondary"],
    ["publisher", "期刊官网", "button secondary"],
    ["source", "来源说明", "button secondary"],
    ["bookChapter", "图书章节", "button secondary"],
    ["pdf", "PDF 原文", "button secondary"],
    ["original", "通报原文", "button secondary"],
    ["correction", "勘误原文", "button secondary"],
    ["discussion", "相关评论", "button secondary"],
    ["response", "作者回应", "button secondary"]
  ];

  return items
    .filter(([key]) => /^https:\/\//.test(links[key] || "") ||
      (key === "original" && /^http:\/\/www\.cbat\.eps\.harvard\.edu\/iauc\/\d+\/\d+\.html(?:#.*)?$/.test(links[key] || "")))
    .map(
      ([key, label, className]) =>
        `<a class="${className}" href="${escapeHtml(links[key])}" target="_blank" rel="noopener noreferrer">${label}</a>`
    )
    .join("");
}

function publicationStatus(paper) {
  const source = String(paper.source || "");
  const journal = String(paper.journal || "");
  const event = String(paper.eventType || "");
  const publicationType = String(paper.publicationType || "").toLowerCase();
  const publicationSubtype = String(paper.publicationSubtype || "").toLowerCase();
  const combined = `${source} ${journal} ${event} ${publicationType} ${publicationSubtype}`.toLowerCase();
  const history = [...(paper.sourceEvents || []), ...(paper.publicationHistory || [])];
  if (publicationType === "accepted-manuscript" && source === "arXiv" && !paper.withdrawn) {
    return {label:"期刊已接收 · arXiv 版", kind:"accepted"};
  }
  if (paper.localOnly && !paper.withdrawn) {
    if (publicationType === "dissertation") return {label:"学位论文",kind:"thesis"};
    if (publicationType === "preprint" && !/arxiv/i.test(source)) return {label:"预印本 · 未核实同行评议",kind:"preprint"};
    if (["presentation","poster","proceedings"].includes(publicationType)) return {label:paper.status||"会议资料",kind:"conference"};
    if (publicationType === "posted-content") return {label:"平台发布稿 · 待核",kind:"preprint"};
    if (publicationType === "other") return {label:"出版状态待核实",kind:"unknown"};
  }
  if (paper.withdrawn) return {label:"已撤回", kind:"notice"};
  if (publicationType === "software") return {label:"科研软件 · 版本发布", kind:"notice"};
  if (publicationType === "telegram") return {label:"天文电报 · 非期刊论文", kind:"notice"};
  if (publicationType === "accepted-manuscript") return {label:"期刊已接收稿", kind:"accepted"};
  if (publicationType === "erratum" || publicationSubtype === "correction") return {label:"勘误 · 关联原文", kind:"notice"};
  if (publicationType === "dataset") return {label:paper.simulation?.length ? "模拟数据集" : "研究数据集", kind:"notice"};
  if (publicationType === "report") return {label:"研究报告 · 未核实同行评议", kind:"notice"};
  if (publicationType === "popular-article") {
    return { label: "科普评论 · 非研究论文", kind: "commentary" };
  }
  if (publicationType === "review" && paper.doi && history.some(e=>e.kind==="formal")) {
    return {label:"期刊综述", kind:"published"};
  }
  if (publicationType === "conference-abstract") {
    return { label: "会议摘要 · 非完整期刊论文", kind: "conference" };
  }
  if (publicationType === "conference-report" || publicationSubtype === "meeting-report") {
    return { label: "会议报道 · 非原创研究论文", kind: "conference" };
  }
  if (publicationType === "research-note") {
    return { label: "研究简报（RNAAS）", kind: "notice" };
  }
  if (/circular|telegram|天文通报|iau通报/.test(combined)) {
    return { label: "天文通报 · 非期刊论文", kind: "notice" };
  }
  if (/research square|essoar|预印本上传|未同行评议|posted-content/.test(combined)) {
    return { label: "平台预印本 · 未同行评议", kind: "preprint" };
  }
  if (publicationType === "journal-article") {
    return { label: publicationSubtype === "proceedings-supplement" ? "期刊增刊正式发表" : "期刊正式发表", kind: "published" };
  }
  if (/proceedings|conference|会议|spie|epsc/.test(combined)) {
    return { label: "会议／论文集", kind: "conference" };
  }
  if (/dissertation|doctoral thesis|学位论文/.test(combined)) {
    return { label: "学位论文 · arXiv 版", kind: "thesis" };
  }
  if (publicationType === "white-paper") {
    return { label: "科学白皮书 · arXiv 版", kind: "whitepaper" };
  }
  if (/^book(?:-chapter|-part|-section)?$/.test(publicationType)) {
    return { label: "图书／章节", kind: "published" };
  }
  if (/accepted|已接收|接受稿/.test(combined)) {
    return { label: /arxiv/.test(combined) ? "期刊已接收 · arXiv 版" : "期刊已接收稿", kind: "accepted" };
  }
  const formalEvent = history.some((item) => item.kind === "formal") || /正式发表|正式上线|正式卷期|最终卷期/.test(event);
  if (formalEvent || publicationType === "journal-article" || (/crossref|doi/.test(source.toLowerCase()) && paper.doi)) {
    return { label: "期刊正式发表", kind: "published" };
  }
  if (/arxiv/.test(combined) && /期刊状态待核/.test(journal)) {
    return { label: "arXiv 版 · 出版状态待核", kind: "unknown" };
  }
  if (/arxiv/.test(combined)) {
    return { label: /更新|修订|v2/.test(combined) ? "arXiv 修订版" : "arXiv 预印本", kind: "preprint" };
  }
  return { label: "发表状态待核实", kind: "unknown" };
}

function isFormalWeekEvent(paper) {
  // Only this card's weekly event matters; an older arXiv card may now have
  // formal publication metadata without ceasing to represent its first upload.
  return /会议论文集上线|正式上线|正式发表|正式公开|正式卷期|最终卷期|期刊官网公开/.test(paper.eventType || "");
}

function weeklyTags(paper) {
  return (paper.tags || []).filter((tag) => !isFormalWeekEvent(paper) || tag !== "arXiv首发");
}

function renderPublicationMeta(paper) {
  if (paper.lunarStatus) {
    return renderLunarMeta(paper);
  }
  const status = publicationStatus(paper);
  const latestUpdate = (paper.sourceEvents || [])
    .filter(e => e.kind === "arxiv" && /更新|修订/.test(e.type || "") && e.date > paper.date)
    .sort((a,b) => b.date.localeCompare(a.date))[0];
  const event = paper.eventType || (String(paper.source || "").includes("arXiv") ? "arXiv 收录" : "本周收录");
  const metadata = paper.currentPublicationMetadata || {};
  const formal = metadata["published-online"] || metadata.published || metadata["published-print"];
  const formalDate = formal?.date
    ? formal.precision === "year" ? formal.date.slice(0, 4) : formal.precision === "month" ? formal.date.slice(0, 7) : formal.date
    : "";
  const versionNote = isFormalWeekEvent(paper) && /按首次提交日期归周/.test(paper.sourceVersionNote || "")
    ? "本条按已核实的期刊公开事件日期归周；arXiv首次上传另按其原日期保留。"
    : paper.sourceVersionNote;
  return `<div class="publication-meta">
    <span class="publication-status ${status.kind}">${escapeHtml(status.label)}</span>
    <span class="publication-event">本周记录：${escapeHtml(event)}</span>
    ${latestUpdate ? `<span class="publication-event">后续修订　${escapeHtml(latestUpdate.date)} · ${escapeHtml(latestUpdate.arxivId || "arXiv")}</span>` : ""}
    ${formalDate ? `<span class="publication-event">出版日期：${escapeHtml(formalDate)}${formal.precision === "year" ? "（精确到年）" : formal.precision === "month" ? "（精确到月）" : ""}</span>` : ""}
    ${versionNote ? `<span class="publication-event">历史补查说明：${escapeHtml(versionNote)}</span>` : ""}
  </div>`;
}

function supplementKeys(report) {
  return Object.keys(report.searchAudit || {}).filter(key => /^continuation\d{8}[b-z]?$/.test(key));
}

function latestSupplement(report) {
  const latest = supplementKeys(report).sort().pop();
  return latest && report.searchAudit[latest];
}

function renderSourceNote(report) {
  const supplements = report.searchAudit?.supplementAudits || [];
  const latest = supplements[supplements.length - 1];
  const ads = latest?.sourceAudit?.ads;
  const adsUnavailable = ads === "missing-token" || ads?.unavailable === "missing-token";
  const updateLabel = latest?.addedArticles > 0 ? `本轮新增 ${latest.addedArticles} 篇` : "元数据已复核";
  const coverageLabel = latest?.sourceAudit?.coverageStatus === "partial-sources" ? "部分来源补查" : "arXiv 已复核";
  const brief = latestSupplement(report)?.summary || report.searchAudit?.screeningSummary || report.searchAudit?.followup20261222?.summary || report.searchAudit?.review20261222?.summary || (report.reverseRechecks?.length
    ? "公开来源已补漏 · 仍有候选待核，尚未查全"
    : report.completenessReviews?.length
    ? "ADS 公开来源已补漏 · 本周仍在复核，尚未查全"
    : latest?.sourceAudit?.reviewId
    ? `${coverageLabel} · ${updateLabel} · ADS ${adsUnavailable ? "未启用" : ads === "ok" || ads?.available === true ? "已检查" : "未核实"}`
    : "查看本周检索与来源记录");
  return `<details class="source-details">
    <summary><strong>检索状态</strong><span>${escapeHtml(brief)}</span></summary>
    ${latestSupplement(report) ? "<p>本次只补入核到具体日期的记录。ADS 公开分页尚未查完，以下保留先前核查说明。</p>" : ""}
    <p>${escapeHtml(report.sourceNote || "暂无检索说明")}</p>
  </details>`;
}

function renderLunarMeta(paper) {
  const labels = {dataset:"数据发布",edition:"早期版本",year:"题录",thesis:paper.lunarStatus?.includes("本科")?"本科毕业论文":"学位论文",meeting:"会议",report:"报告",issue:"卷期",arxiv:"arXiv 首发",formal:"正式出版",conference:"会议摘要公开",preprint:"预印本公开"};
  const dates = paper.sourceEvents.map(e => {
    const current = paper.weekEvents?.some(x => x.kind === e.kind);
    return `<span class="publication-event">${current ? "本周 · " : ""}${labels[e.kind]} ${escapeHtml(e.date)} · ${escapeHtml(e.source)}</span>`;
  });
  if (paper.lastRevision) dates.push(`<span class="publication-event">最近修订 ${escapeHtml(paper.lastRevision)}（不另计）</span>`);
  return `<div class="publication-meta"><span class="publication-status ${publicationStatus(paper).kind}">${escapeHtml(paper.lunarStatus)}</span>${dates.join("")}</div>`;
}

function renderInnovation(points = []) {
  if (!points.length) return "";

  return `
    <div class="innovation">
      <strong>创新点：</strong>
      <ul>
        ${points.map((point) => `<li>${escapeHtml(point)}</li>`).join("")}
      </ul>
    </div>
  `;
}

function renderStats(stats) {
  statsGrid.innerHTML = stats.map(([value, label]) =>
    `<div class="stat"><strong>${value}</strong><span>${label}</span></div>`).join("");
}

function renderWeek(reportId) {
  const report = reports.find((item) => item.id === reportId) || reports[0];

  if (!report) {
    articles.innerHTML =
      '<div class="empty-state"><strong>还没有周报数据</strong><span>运行机器人后会自动生成第一期。</span></div>';
    return;
  }

  if (!allWeeksVisible && (pinnedWeek || !recentWeeks.includes(report))) {
    allWeeksVisible = !recentWeeks.includes(report);
    renderWeekTabs(report);
  }
  select.value = report.id;
  if (jumpYear) jumpYear.value = report.id === "all" ? "all" : report.id.slice(0, 4);
  const coverageSubtitle = latestSupplement(report)?.summary || (report.reverseRechecks?.length
    ? "ADS 公开网页补漏 · arXiv 首发与 DOI 日期核对 · 仍有候选待核"
    : report.subtitle);
  subtitle.textContent = `${report.label} · ${report.dateRange} · ${coverageSubtitle}`;
  sourceNote.innerHTML = renderSourceNote(report);
  if (lunar) {
    sourceNote.innerHTML = `<details class="source-details"><summary><strong>检索状态</strong><span>初筛 · ADS 公开页待核</span></summary><p>${escapeHtml(report.sourceNote)}</p></details>`;
  }

  if (!lunar) renderStats(report.stats);

  tabs.querySelectorAll(".week-tab").forEach((button) => {
    button.setAttribute("aria-selected", button.dataset.week === report.id ? "true" : "false");
  });
  revealSelectedWeek();

  if (lunar && !report.articles.length) {
    renderSearchResults();
    articles.innerHTML = '<div class="empty-state"><strong>本周暂未核实到月闪文献</strong><span>仍有来源待查，未收录不代表没有新论文。</span><a class="button" href="?topic=lunar">查看全部月闪文献</a></div>';
    return;
  }
  if (!report.articles.length) {
    articles.innerHTML =
      '<div class="empty-state"><strong>本周暂无已核实条目</strong><span>本轮已核查来源中未确认符合范围的条目；ADS和其他未覆盖来源仍可能有遗漏。这不代表该周没有相关论文。</span></div>';
    return;
  }

  articles.innerHTML = report.articles
    .map(
      (paper, paperIndex) => `
        <article class="article" id="${paperElementId(report.id, paperIndex)}" tabindex="-1">
          <div class="article-header">
            <div>
              <h2>${escapeHtml(paper.title)}</h2>
              ${paper.title === paper.zhTitle ? "" : `<p class="zh-title">${escapeHtml(paper.zhTitle)}</p>`}
            </div>
            <span class="${badgeClass(paper.category)}">${escapeHtml(paper.categoryLabel)}</span>
          </div>
          ${renderPublicationMeta(paper)}
          <p class="meta">${escapeHtml(paper.authors)} · ${escapeHtml(paper.journal)} · ${escapeHtml(lunar ? [({zh:"中文",en:"英文",ja:"日文",de:"德文摘要",tr:"土耳其语"})[paper.language], paper.arxivId && "arXiv " + paper.arxivId, paper.doi && "DOI " + paper.doi].filter(Boolean).join(" · ") : paper.date + " · DOI: " + (paper.doi || "未标注"))}</p>
          <div class="tag-row">
            ${weeklyTags(paper).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}
          </div>
          <p class="abstract">${escapeHtml(paper.abstract)}</p>
          <p class="summary">${paper.localOnly && !paper.summary ? "本机收录 · 仅展示来源题录，尚未补充中文解读。" : '<strong>周报总结：</strong>'+escapeHtml(paper.summary)}</p>
          ${renderInnovation(paper.innovation || paper.innovationPoints || [])}
          <div class="actions">
            <a class="button secondary" href="?topic=library&amp;${lunar?"source=lunar&amp;fromTitle="+encodeURIComponent(paper.title):"fromWeek="+encodeURIComponent(report.id)+"&amp;card="+paperIndex}">三栏阅读与笔记</a>
            ${renderLinks(paper.links)}
            ${versionLink(paper)}
            ${!lunar && paper.publicationType === "dissertation" && paper.arxivId
              ? `<a class="button secondary" href="?topic=theses&amp;q=${encodeURIComponent(paper.arxivId)}">查看学位题录</a>` : ""}
          </div>
        </article>
      `
    )
    .join("");
  if (lunar) renderSearchResults();
}

function currentSearchQuery() {
  return {
    review: reviewBatch,
    sim: lunar && searchSim.value,
    lang: lunar && searchLang.value,
    type: lunar && searchType.value,
    title: normalizeSearchValue((searchTitleInput?.value || "").trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|https?:\/\/arxiv\.org\/(?:abs|pdf)\/|(?:doi|arxiv)\s*:\s*)/i,"").replace(/^(astro-ph[ /]\d{7}|\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?$/i,"$1")),
    author: normalizeSearchValue(searchAuthorInput?.value || ""),
    year: normalizeSearchValue(searchYearInput?.value || "")
  };
}

function hasSearchQuery(query) {
  return Boolean(query.review || query.title || query.author || query.year || query.lang || query.type || query.sim);
}

function matchesSearch(item, query) {
  if (query.review && item.supplement !== query.review) return false;
  if (query.sim === "all" && !item.paper.simulation?.length) return false;
  if (query.sim && query.sim !== "all" && !item.paper.simulation?.includes(query.sim)) return false;
  if (query.lang && item.paper.language !== query.lang) return false;
  if (query.type) {
    const groups = {"conference-abstract":"conference", "proceedings-article":"conference", "posted-content":"preprint"};
    const type = item.paper.publicationType;
    if ((groups[type] || type) !== query.type) return false;
  }
  if (query.year && !(lunar ? item.paper.sourceEvents.some(e => e.date.startsWith(query.year)) : item.year.startsWith(query.year))) return false;
  if (query.author) {
    item.authorSearch ??= normalizeSearchValue(item.paper.authors);
    if (!item.authorSearch.includes(query.author)) return false;
  }
  if (query.title) {
    item.titleSearch ??= searchableText(item.paper);
    if (!item.titleSearch.includes(query.title)) return false;
  }
  return true;
}

const resultPageSize = 120;
let resultRows = [];
let resultOffset = 0;

function renderSearchResults() {
  if (!searchResults || !searchCount) return;

  const query = currentSearchQuery();
  const active = hasSearchQuery(query);
  const matches = active && !query.sim ? literatureIndex.filter(item => matchesSearch(item, query)) : [];
  resultRows = matches;
  resultOffset = 0;
  searchResults.scrollTop = 0;
  if (lunar && !select.value) return;
  if (lunar) {
    const sim = document.querySelector("#simLink");
    const catalog = document.querySelector("#lunarLink");
    (query.sim ? sim : catalog).setAttribute("aria-current", "page");
    (query.sim ? catalog : sim).removeAttribute("aria-current");
    document.querySelector("#literatureSearchTitle").textContent =
      query.sim ? (searchSim.selectedOptions?.[0]?.textContent || "月闪模拟") : "检索全部月闪文献";
    const report = reports.find(r => r.id === select.value);
    const full = select.value === "all";
    const scoped = Boolean(query.sim);
    const cards = report.articles;
    const visiblePapers = scoped ? cards.filter(p => matchesSearch(lunarIndex.get(p.title), query)) : cards;
    const title = scoped ? "月闪模拟" : "月球撞击闪光文献周报";
    document.title = title;
    document.querySelector("#report-title").textContent = title;
    subtitle.textContent = scoped
      ? `${full ? "全部年份" : report.label} · ${report.dateRange} · 当前筛选 ${visiblePapers.length} 条 · 同一研究可涉及多种方法`
      : `${report.label} · ${report.dateRange} · ${report.subtitle}`;
    const stats = scoped ? [
      [visiblePapers.length, "筛选结果"],
      ...[["physics", "物理建模"], ["lab", "实验室模拟"], ["observing", "观测仿真"]].map(
        ([key, label]) => [visiblePapers.filter(p => p.simulation.includes(key)).length, label]),
      [visiblePapers.filter(p => p.publicationType === "dissertation").length, "学位与毕业论文"],
      [visiblePapers.filter(p => p.publicationType === "dataset").length, "模拟数据集"]
    ] : report.stats;
    renderStats(stats);
    if (scoped) {
      const visibleTitles = new Set(visiblePapers.map(p => p.title));
      articles.querySelectorAll(".article").forEach((card, i) => {
        card.hidden = !visibleTitles.has(cards[i]?.title);
      });
      searchCount.textContent = `${full ? "全库" : "本周"}匹配 ${visiblePapers.length} 条`;
      searchResults.innerHTML = visiblePapers.length || !cards.length ? "" :
        '<div class="search-empty">当前范围内没有匹配的模拟研究。可切换到<a href="?topic=lunar&amp;sim=all">全部月闪模拟</a>或清空筛选。</div>';
      return;
    }
    const visible = new Set(matches.map(item => item.paperIndex));
    articles.querySelectorAll(".article").forEach((card, i) => {
      card.hidden = full && active && !visible.has(i);
    });
  }
  if (!active) {
    searchCount.textContent = "输入条件后显示结果";
    searchResults.innerHTML = "";
    return;
  }

  if (!matches.length) {
    searchCount.textContent = "没有匹配结果";
    searchResults.innerHTML =
      '<div class="search-empty"><strong>没有找到匹配文献</strong><span>可以放宽题目、作者或年份条件后再查。</span></div>';
    return;
  }
  renderNextResults();
}

function renderNextResults(moreButton) {
  const page = resultRows.slice(resultOffset, resultOffset + resultPageSize);
  resultOffset += page.length;
  const remaining = resultRows.length - resultOffset;
  searchCount.textContent = `找到 ${resultRows.length} 条记录` + (remaining ? ` · 已显示 ${resultOffset} 条` : "");
  const html = page
    .map(({ paper, reportId, reportLabel, reportDateRange, paperIndex }) => {
      const doiText = paper.doi ? ` · DOI: ${paper.doi}` : "";
      return `
        <article class="search-result">
          <div>
            <h3>${escapeHtml(paper.title)}</h3>
            <p>${escapeHtml(paper.zhTitle || "")}</p>
            <span>${escapeHtml(paper.authors || "未标注作者")} · ${escapeHtml(lunar ? paper.lunarStatus : [reportLabel, paper.eventType].filter(Boolean).join(" · "))} · ${escapeHtml(lunar ? paper.sourceEvents.map(e => e.date).join(" / ") : paper.date || reportDateRange)}${escapeHtml(doiText)}</span>
          </div>
          <button class="button locate-button" type="button" data-report-id="${escapeHtml(reportId)}" data-paper-index="${paperIndex}">定位</button>
        </article>
      `;
    })
    .join("") + (remaining
      ? `<button class="button secondary more-results" type="button">继续显示 ${Math.min(resultPageSize, remaining)} 条（还剩 ${remaining} 条）</button>`
      : "");
  // Replace only the paging control, leaving the reader's existing rows in place.
  if (moreButton) moreButton.outerHTML = html;
  else searchResults.innerHTML = html;
}

function locatePaper(reportId, paperIndex) {
  const id = paperElementId(reportId, paperIndex);
  if (select.value !== reportId || !document.getElementById(id)) renderWeek(reportId);

  window.requestAnimationFrame(() => {
    const target = document.getElementById(id);
    if (!target) return;

    document.querySelectorAll(".article.is-located").forEach((item) => {
      item.classList.remove("is-located");
    });
    target.classList.add("is-located");
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    target.focus({ preventScroll: true });
    const url = new URL(location.href);
    if (lunar) url.searchParams.delete("week");
    else url.searchParams.set("week", reportId);
    url.hash = target.id;
    keepLocation(url);
  });
}

function parseLocationHash() {
  const match = window.location.hash.match(/^#paper-(.+)-(\d+)$/);
  if (!match) return null;
  return { reportId: match[1], paperIndex: Number(match[2]) };
}

function setupSearch() {
  if (!searchForm || !searchResults) return;

  const params = new URLSearchParams(location.search);
  const controls = !lunar && reviewFilters ? [...reviewFilters.querySelectorAll("[data-review]")] : [];
  function changeReview(value) {
    reviewBatch = ["new", "publication"].includes(value) ? value : "";
    for (const button of controls) {
      button.setAttribute("aria-pressed", String(button.dataset.review === reviewBatch));
    }
  }
  if (controls.length && reviewDates.length && reviewDate) {
    const batches = reviewDates.map(key => key.slice("continuation".length));
    reviewDate.innerHTML = batches.map(d =>
      `<option value="${d}">${d.slice(0,4)} 年 ${Number(d.slice(4,6))} 月 ${Number(d.slice(6,8))} 日补录${d.length > 8 ? ` · 第 ${d.charCodeAt(8) - 96} 批` : ""}</option>`
    ).join("");
    // Bookmarks created before the date selector used only ?review=new or ?review=publication.
    const requested = params.get("batch") || (params.has("review") ? "20261222" : "");
    reviewDate.value = batches.includes(requested) ? requested : batches[0];
    const labels = controls.map(button => button.textContent);
    function selectBatch() {
      const key = "continuation" + reviewDate.value;
      const counts = {new:0, publication:0};
      const byWeek = new Map(reports.map(r => [r.id, r.searchAudit?.[key]?.records || []]));
      for (const item of literatureIndex) {
        item.supplement = byWeek.get(item.reportId).find(r => r.index !== undefined
          ? r.index === item.paperIndex && r.doi === item.paper.doi
          : r.doi && r.doi === item.paper.doi)?.kind;
        if (item.supplement in counts) counts[item.supplement]++;
      }
      reviewFilters.hidden = !(counts.new + counts.publication);
      controls.forEach((button,i) => {
        const type = button.dataset.review;
        if (type) button.textContent = labels[i] + " · " + counts[type];
      });
    }
    function filterBatch(type) {
      changeReview(type);
      const url = new URL(location.href);
      if (reviewBatch) {
        url.searchParams.set("review", reviewBatch);
        url.searchParams.set("batch", reviewDate.value);
      } else {
        url.searchParams.delete("review");
        url.searchParams.delete("batch");
      }
      url.hash = "";
      keepLocation(url);
      renderSearchResults();
    }
    selectBatch();
    reviewDate.addEventListener("change", () => {
      selectBatch();
      filterBatch(reviewBatch || "new");
    });
    for (const button of controls) {
      button.addEventListener("click", () => filterBatch(button.dataset.review));
    }
    changeReview(params.get("review"));
  }
  const fields = [["q", searchTitleInput], ["author", searchAuthorInput], ["year", searchYearInput]];
  const cleanYear = value => value.replace(/\D/g, "").slice(0, 4);
  const committed = new Map();
  for (const [name, field] of fields) {
    const initial = params.get(name) || "";
    field.value = name === "year" ? cleanYear(initial) : initial;
    committed.set(name, field.value);
    let composing = false;
    function updateField() {
      if (name === "year") field.value = cleanYear(field.value);
      // Some IMEs send a second input event after compositionend.
      if (committed.get(name) === field.value) return;
      committed.set(name, field.value);
      const url = new URL(location.href);
      if (field.value) url.searchParams.set(name, field.value);
      else url.searchParams.delete(name);
      url.hash = "";
      keepLocation(url);
      renderSearchResults();
    }
    field.addEventListener("compositionstart", () => { composing = true; });
    field.addEventListener("compositionend", () => {
      composing = false;
      updateField();
    });
    field.addEventListener("input", event => {
      if (!composing && !event?.isComposing) updateField();
    });
  }
  if (lunar) {
    for (const field of [searchLang, searchType, searchSim]) {
      field.value = params.get(field.name) || "";
      field.addEventListener("change", () => {
        const url = new URL(location.href);
        if (field.value) url.searchParams.set(field.name, field.value);
        else url.searchParams.delete(field.name);
        url.hash = "";
        keepLocation(url);
        renderSearchResults();
      });
    }
  }
  searchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    renderSearchResults();
  });

  clearSearch?.addEventListener("click", () => {
    const selectedBatch = reviewDate?.value;
    searchForm.reset();
    if (reviewDate) reviewDate.value = selectedBatch;
    committed.clear();
    changeReview("");
    const url = new URL(location.href);
    url.searchParams.delete("review");
    url.searchParams.delete("batch");
    url.searchParams.delete("sim");
    url.searchParams.delete("type");
    url.searchParams.delete("lang");
    for (const [name] of fields) url.searchParams.delete(name);
    url.hash = "";
    keepLocation(url);
    renderSearchResults();
    searchTitleInput?.focus();
  });

  searchResults.addEventListener("click", (event) => {
    const more = event.target.closest(".more-results");
    if (more) return renderNextResults(more);
    const button = event.target.closest(".locate-button");
    if (!button) return;
    locatePaper(button.dataset.reportId, Number(button.dataset.paperIndex));
  });

  renderSearchResults();
}

function init() {
  select.innerHTML = reports
    .map((report) => `<option value="${report.id}">${report.label}</option>`)
    .join("");

  renderWeekTabs();

  function chooseWeek(id) {
    const url = new URL(location.href);
    if (id === "all") url.searchParams.delete("week");
    else url.searchParams.set("week", id);
    url.hash = "";
    keepLocation(url);
    renderWeek(id);
  }
  select.addEventListener("change", (event) => chooseWeek(event.target.value));
  if (jumpYear) {
    // Jump directly to a year without restricting the full list of weeks.
    const newest = new Map();
    for (const {id} of reports) {
      const year = id.slice(0, 4);
      if (!newest.has(year)) newest.set(year, id);
    }
    jumpYear.innerHTML = Array.from(newest.keys(), year =>
      `<option value="${year}">${year === "all" ? "全部年份" : year + " 年"}</option>`
    ).join("");
    jumpYear.addEventListener("change", event => {
      const id = newest.get(event.target.value);
      if (id) chooseWeek(id);
    });
  }
  tabs.addEventListener("click", (event) => {
    const button = event.target.closest(".week-tab");
    if (button) chooseWeek(button.dataset.week);
  });
  weekTabsToggle?.addEventListener("click", () => {
    allWeeksVisible = !allWeeksVisible;
    const selected = reports.find(item => item.id === select.value);
    renderWeekTabs(selected);
    revealSelectedWeek();
  });

  setupSearch();

  const hashTarget = parseLocationHash();
  if (hashTarget && reports.some(r => r.id === hashTarget.reportId && r.articles[hashTarget.paperIndex])) {
    locatePaper(hashTarget.reportId, hashTarget.paperIndex);
  } else {
    renderWeek(new URLSearchParams(location.search).get("week") || reports[0]?.id);
  }
}

init();
window.libraryReady = true;
