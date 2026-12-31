// SPDX-License-Identifier: MIT
// A desktop research snapshot is data, never a source of executable resources.
// Build an in-memory view before applying publication evidence and personal edits.
(() => {
  "use strict";
  const globals = {catalog:"SKY_CATALOG",reports:"COMET_REPORTS",lunar:"LUNAR_REPORTS",theses:"SMALL_BODY_THESES"};
  const limit = 180*1024*1024;
  const object = x => x && typeof x==="object" && !Array.isArray(x);
  const ensure = x => { if(!x) throw Error("本机研究库格式或记录校验失败。"); };
  let reading, combined, active=false, revision="", error="";
  const status = () => ({active,revision,error});

  async function read() {
    if(location.pathname!=="/index.html")return "";
    if(location.protocol==="skylibrary:" && location.host==="bundle") {
      const bridge=window.webkit?.messageHandlers?.researchLibrary;
      ensure(bridge);
      const initial=await bridge.postMessage("read");
      if(typeof initial==="string")return initial;
      ensure(initial?.id && Number.isSafeInteger(initial.length) && initial.length>0 && initial.length<=limit);
      const chunks=[];
      for(let offset=0;offset<initial.length;) {
        const next=await bridge.postMessage({id:initial.id,offset});
        ensure(typeof next==="string" && next.length>0 && next.length<=initial.length-offset);
        chunks.push(next);
        offset+=next.length;
      }
      return chunks.join("");
    }
    if(location.origin==="https://reader.sky-library.invalid" && window.chrome?.webview) {
      // This fixed address is intercepted by the local WebView2 application.
      const response=await fetch("https://research.sky-library.invalid/library",{
        credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer"
      });
      if(response.status===204)return "";
      ensure(response.status===200 && Number(response.headers.get("content-length"))<=limit);
      return response.text();
    }
    return "";
  }

  function validate(data) {
    const {catalog,reports,lunar,theses}=data;
    ensure(data.schema===1 && typeof data.revision==="string" && data.revision.trim() &&
      data.revision.length<=180 && !/[\u0000-\u001f]/.test(data.revision));
    ensure(Array.isArray(catalog?.works) && catalog.works.length && Array.isArray(theses?.works));
    const validCard = row => {
      ensure(typeof row?.title==="string" && row.title.trim());
      for(const url of [row.url,...Object.values(row.links||{})]) {
        if(url)ensure(typeof url==="string" && /^https?:\/\//i.test(url));
      }
    };
    const weeks = (all,isLunar) => {
      ensure(Array.isArray(all) && all.length);
      const index=new Map();
      for(const r of all) {
        ensure((isLunar && r.id==="all" || /^\d{4}-w(0[1-9]|[1-4]\d|5[0-3])$/.test(r.id)) &&
          !index.has(r.id) && Array.isArray(r.articles) && typeof r.label==="string" && Array.isArray(r.stats));
        for(const pair of r.stats)ensure(Array.isArray(pair) && /^\d+$/.test(String(pair[0])) &&
          typeof pair[1]==="string" && !/[<>]/.test(pair[1]));
        r.articles.forEach(validCard);
        index.set(r.id,r.articles.length);
      }
      return index;
    };
    const counts={comet:weeks(reports,false),lunar:weeks(lunar,true),theses:new Map([["",theses.works.length]])};
    theses.works.forEach(validCard);
    ensure(lunar[0].id==="all" && reports[0].id===catalog.newestWeek &&
      reports.at(-1).id===catalog.oldestWeek && reports.length===catalog.weekCount);
    const ids=new Set();
    let eventCount=0;
    for(const w of catalog.works){
      validCard(w);
      ensure(["aliases","tags","sources","objects","topics","events","authorNames","simulation","innovation"].every(key=>Array.isArray(w[key])) &&
        w.events.length);
      for(const id of [w.id,...w.aliases]) {
        ensure(typeof id==="string" && /^w[0-9a-f]{32}$/.test(id) && !ids.has(id));
        ids.add(id);
      }
      for(const event of w.events) {
        ensure(typeof event.source==="string" && typeof event.role==="string" &&
          typeof event.week==="string" && typeof event.date==="string" &&
          Number.isInteger(event.index) && event.index>=-1);
        if(event.index>=0)ensure(Object.hasOwn(counts,event.source) &&
          event.index<counts[event.source].get(keyOf(event)));
        eventCount++;
      }
    }
    ensure(eventCount===catalog.eventCount);
    return data;
  }
  async function load() {
    const text=await read();
    if(text==="")return null;
    ensure(typeof text==="string" && text.length<=limit);
    return validate(JSON.parse(text,(key,value)=>{
      ensure(!["__proto__","constructor","prototype"].includes(key));
      if(typeof value==="string")ensure(!/(?:java|vb)script\s*:|<\s*\/?\s*(?:script|iframe|embed|img|svg)\b/i.test(value));
      return value;
    }));
  }
  const snapshot = () => reading ??= load();

  const conflict = () => { throw new Error("公开题录与本机文献标识冲突，已保留原库。"); };
  const union = (a = [], b = []) => [...new Set(a.concat(b))];
  const normalize = s => String(s || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const doi = w => String(w.doi || "").toLowerCase().trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, "");
  const arxiv = w => String(w.arxivId || "").toLowerCase().trim().replace(/^arxiv:/, "").replace(/v\d+$/, "");
  function identifiers(w, catalog) {
    const keys = catalog ? [w.id, ...w.aliases] : [];
    if (doi(w)) keys.push("doi:" + doi(w));
    if (arxiv(w)) keys.push("arxiv:" + arxiv(w));
    if (w.bibcode) keys.push("bib:" + w.bibcode);
    return keys;
  }
  function enrich(local, remote) {
    const extra = {};
    for (const key of ["doi", "arxivId", "bibcode"]) {
      if (!local[key] && remote[key]) extra[key] = remote[key];
    }
    if (Object.keys(extra).length && remote.links) {
      extra.links = {...remote.links, ...local.links};
    }
    // A later journal event may update the status, never the annotations,
    // original dates, author text, or the original work's canonical key.
    if (["accepted-manuscript","posted-content","preprint","unknown"].includes(local.publicationType) &&
        remote.publicationType==="journal-article" && remote.events?.some(e=>e.role==="formal")) {
      extra.publicationType="journal-article";
      extra.status=remote.status;
      if(remote.journal)extra.journal=remote.journal;
    }
    return Object.keys(extra).length ? {...local, ...extra} : local;
  }

  // Keep all private positions stable, including card URLs. A public card can
  // appear anywhere in the remote list, so retain its actual destination index.
  function rows(local, remote, catalog = false, matchesById) {
    const merged = local.slice(), byId = new Map(), byTitle = new Map();
    function remember(w, i) {
      for (const key of identifiers(w, catalog)) {
        if (byId.has(key) && byId.get(key) !== i) {
          if (catalog) conflict();
          byId.set(key, -1);
        } else byId.set(key, i);
      }
      if (!catalog) {
        const title = normalize(w.title);
        if (!byTitle.has(title)) byTitle.set(title, []);
        byTitle.get(title).push(i);
      }
    }
    local.forEach(remember);
    const indices = remote.map((w, index) => {
      const hits = new Set(identifiers(w, catalog).map(k => byId.get(k)).filter(i => i >= 0));
      const ownerIndex = matchesById?.get(index);
      if (ownerIndex !== undefined) {
        if (!local[ownerIndex]) conflict();
        hits.add(ownerIndex);
      }
      if (hits.size > 1) conflict();
      let [i] = hits;
      if (i === undefined && !catalog) {
        const matches = (byTitle.get(normalize(w.title)) || []).filter(j => {
          const old = merged[j];
          return (!doi(w) || !doi(old) || doi(w) === doi(old)) &&
            (!arxiv(w) || !arxiv(old) || arxiv(w) === arxiv(old)) &&
            normalize(old.authors) === normalize(w.authors) &&
            (!old.publicationType || !w.publicationType || old.publicationType === w.publicationType);
        });
        if (matches.length === 1) [i] = matches;
      }
      if (i === undefined) {
        i = merged.length;
        merged.push(w);
        remember(w, i);
      } else if (!catalog) merged[i] = enrich(merged[i], w);
      return i;
    });
    if (catalog && new Set(indices).size !== indices.length) conflict();
    return {merged, indices};
  }

  function stats(part, prior, cards) {
    const count = test => cards.filter(test).length;
    if (part === "lunar") {
      const categories = union((prior || []).slice(1).map(p => p[1]), cards.map(c => c.categoryLabel));
      return [[cards.length, "文献"], ...categories.map(k => [count(c => c.categoryLabel === k), k])];
    }
    const types = ["circular", "telegram", "conference-report", "conference-abstract", "meeting-report"];
    return [
      [String(cards.length), cards.some(c => types.includes(c.publicationType)) ? "条相关文献" : "篇相关论文"],
      ...["core", "interstellar", "mainbelt", "method"].map((k, i) =>
        [String(count(c => c.category === k)), prior?.[i + 1]?.[1] || ["彗星/Oort 云", "星际彗星", "主带/活跃小天体", "方法工具"][i]]),
      [String(count(c => (c.sources || [c.source]).includes("arXiv") && !c.doi)), "arXiv-only"]
    ];
  }
  // Even a correction to title, authors or the DOI cannot disconnect a card
  // whose catalogue id still belongs to the same work. Prefer its local index.
  const sources = {reports: "comet", lunar: "lunar", theses: "theses"};
  const keyOf = e => e.week || (e.source === "lunar" ? "all" : "");
  function align(local, remote) {
    const result = {comet: new Map(), lunar: new Map(), theses: new Map()};
    const catalog = rows(local.works, remote.works, true);
    remote.works.forEach((w, j) => {
      const old = local.works[catalog.indices[j]];
      if (!old) return;
      for (const e of w.events) {
        if (!Object.hasOwn(result, e.source) || e.index < 0) continue;
        const same = old.events.filter(x => x.source === e.source && x.index >= 0 && keyOf(x) === keyOf(e));
        const candidates = same.length === 1 ? same : same.filter(x => x.role === e.role && x.date === e.date);
        // Legacy weeks occasionally hold two versions for the same event. The
        // article's own DOI or arXiv id is more specific than an ambiguous owner.
        if (candidates.length !== 1) continue;
        const [candidate] = candidates;
        const list = result[e.source], week = keyOf(e);
        if (!list.has(week)) list.set(week, new Map());
        const links = list.get(week);
        if (links.has(e.index) && links.get(e.index) !== candidate.index) conflict();
        links.set(e.index, candidate.index);
      }
    });
    return {catalog, links: result};
  }
  function section(part, local, remote, links) {
    const positions = new Map();
    if (part === "theses") {
      const {merged, indices} = rows(local.works, remote.works, false, links?.get(""));
      positions.set("", indices);
      return {value: {...local, works: merged}, positions};
    }
    const weeks = new Map(local.map(w => [w.id, w]));
    for (const w of remote) {
      const old = weeks.get(w.id);
      // A wholly public week may contain multiple events for one work. Keep
      // their actual positions, including every following article's index.
      if (!old) {
        weeks.set(w.id, w);
        positions.set(w.id, w.articles.map((_, i) => i));
        continue;
      }
      const {merged, indices} = rows(old.articles, w.articles, false, links?.get(w.id));
      positions.set(w.id, indices);
      if (merged.length !== old.articles.length || merged.some((c, i) => c !== old.articles[i])) {
        weeks.set(w.id, {...old, articles: merged, stats: stats(part, old.stats, merged)});
      }
    }
    return {value: Array.from(weeks.values()).sort((a,b) => b.id.localeCompare(a.id)), positions};
  }

  function merge(localData, publicData) {
    const local=localData.catalog, remote=publicData.catalog;
    const view={};
    const {catalog, links} = align(local, remote);
    const {merged: works, indices} = catalog;
    const positions = {}, owners = new Map();
    let weeks;
    for (const [key, source] of Object.entries(sources)) {
      const result = section(key, localData[key], publicData[key], links[source]);
      view[key]=result.value;
      positions[source] = result.positions;
      if (key === "reports") weeks = result.value;
    }
    function event(e) {
      if (e.index < 0 || !Object.hasOwn(positions, e.source)) return e;
      const index = positions[e.source].get(keyOf(e))?.[e.index];
      if (index === undefined) conflict();
      return index === e.index ? e : {...e, index};
    }
    remote.works.forEach((w, j) => {
      const i = indices[j], old = works[i];
      owners.set(w.id, old.id);
      if (i >= local.works.length) {
        works[i] = {...w, events: w.events.map(event)};
        return;
      }
      const events = old.events.slice();
      for (const e of w.events.map(event)) {
        if (!events.some(x => x.source === e.source && x.role === e.role &&
          (x.date === e.date || (e.index >= 0 && x.week === e.week && x.index === e.index)))) events.push(e);
      }
      const aliases = union(old.aliases, [w.id, ...w.aliases]).filter(id => id !== old.id);
      works[i] = {...enrich(old, w), events, aliases, sources: union(old.sources, w.sources)};
    });
    // Recompute reader counts while retaining local audit evidence and open leads.
    const years = {...remote.coverage?.years, ...local.coverage?.years}, annual = new Map();
    for (const week of weeks) {
      const year = week.id.slice(0, 4);
      if (!annual.has(year)) annual.set(year, {weeks: 0, cards: 0, empty: []});
      const totals = annual.get(year);
      totals.weeks++;
      totals.cards += week.articles.length;
      if (!week.articles.length) totals.empty.push(week.id);
    }
    for (const [year, counts] of annual) years[year] = {rechecked: 0, ...years[year], ...counts};
    const editions = {...local.coverage?.editions};
    for (const [key, ids] of Object.entries(remote.coverage?.editions || {})) {
      editions[key] = union(editions[key], ids.map(id => owners.get(id) || id));
    }
    view.catalog={...local, works, eventCount: works.reduce((n,w) => n + w.events.length, 0),
      weekCount: weeks.length, newestWeek: weeks[0].id, oldestWeek: weeks.at(-1).id,
      coverage: {...local.coverage, years, editions}, objectAliases: {...remote.objectAliases, ...local.objectAliases}};
    return view;
  }

  // Reconcile against the verified *public* sections, never using the current
  // rendered catalogue (which can contain local-only records and corrections).
  async function project(source,part) {
    const remote={};
    for(const name of Object.keys(globals)) {
      remote[name]=name===part ? window[globals[part]] : await window.SkyUpdates.projected(name);
    }
    return merge(source,remote);
  }
  async function mount(part) {
    ensure(Object.hasOwn(globals,part));
    let source;
    try {
      source=await snapshot();
      if(!source)return;
      combined??=project(source,part);
      const view=await combined;
      window[globals[part]]=view[part];
      revision=source.revision;
      active=true;
    } catch {
      // No private paths or payloads appear in diagnostics. Allow read-only
      // recovery of the usable source but do not acknowledge a healthy upgrade.
      if(source)window[globals[part]]=source[part];
      error=source ? "本机研究库与公共题录无法合并。已显示本机研究库，请检查题录版本。" :
        "本机研究库未能读取。当前仅载入公共题录，请检查本机研究库后重新打开。";
      window.skyStorageFailed=true;
      window.skyStorageHealthy=false;
      const warning=document.getElementById("sourceWarning");
      if(warning){warning.textContent=error;warning.hidden=false;}
    }
  }
  async function preflight(checked) {
    let source;
    try { source=await snapshot(); }
    catch { throw Error("请先恢复本机研究库再安装公共题录。"); }
    if(source)merge(source,checked);
  }
  window.SkyLibrarySource=Object.freeze({mount,status,preflight});
})();
