// Read-only local statistics. All counts and drill-downs use the same work IDs.
(() => {
  "use strict";
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const fmt = n => n.toLocaleString("en-US");
  const span = (a, b) => a === b ? String(a) : `${a}–${b}`;
  const share = (n, base) => !base ? "—" : !n ? "0%" : n === base ? "100%" :
    n * 1000 < base ? "<0.1%" : (n * 100 / base).toFixed(1) + "%";
  const yearOf = date => Number(/^(?:1\d{3}|2\d{3})(?=-|$)/.exec(String(date))?.[0]) || 0;
  const has = (key, value) => row => row[key]?.includes(value);
  const source = key => has("sources", key);
  const isThesis = row => row.sources?.includes("theses") && ["doctor","master"].includes(row.degree);
  const isSim = row => row.sources?.includes("lunar") && Boolean(row.simulation?.length);
  const previous = new WeakMap();
  const topic = value => has("topics", value);
  const cometSeries = [
    ["长周期与奥尔特云", topic("长周期彗星与奥尔特云")],
    ["主带彗星与活跃小行星", topic("主带彗星与活跃小行星")],
    ["星际天体", topic("星际天体")]
  ];
  const scopes = {
    all: {name:"全部文献", include:() => true, series:[
      ["小天体周报",source("comet")], ["年月归档",source("archive")], ["月闪文献",source("lunar")], ["小天体学位论文",isThesis]
    ]},
    archive: {name:"年月归档", include:source("archive"), series:cometSeries},
    comet: {name:"小天体周报", include:source("comet"), series:cometSeries},
    journal: {name:"小天体期刊发表", include:row =>
      row.sources?.some(s=>s==="comet"||s==="archive") && ["journal-article","review"].includes(row.publicationType) && formalYear(row),
      series:cometSeries},
    lunar: {name:"月闪文献", include:source("lunar"), series:[
      ["月闪观测事件",row => row.lunarCategory === "observation"], ["月闪模拟",isSim]
    ]},
    simulation: {name:"月闪模拟",include:isSim, series:[
      ["物理建模",has("simulation","physics")],["实验室模拟",has("simulation","lab")],["观测仿真",has("simulation","observing")]
    ]},
    theses: {name:"小天体学位论文",include:isThesis,series:[
      ["博士",r => r.degree === "doctor"],["硕士",r => r.degree === "master"]
    ]}
  };
  function formalYear(row) {
    const years = (row.events || []).filter(e => e.role === "formal").map(e => yearOf(e.date)).filter(Boolean);
    return years.length ? Math.min(...years) : 0;
  }
  // Mirror the known variant labels from the separate thesis catalogue.
  // Don't strip a generic university suffix or join similarly named schools.
  function school(name) {
    if (/^Université Côte d['’]Azur(?: \(ComUE\))?$/.test(name)) return "Université Côte d’Azur";
    if (/^(?:Université Paris sciences et lettres|Paris Sciences et Lettres \(ComUE\))$/.test(name))
      return "Université Paris Sciences et Lettres";
    if (name==="Université Grenoble Alpes (ComUE)") return "Université Grenoble Alpes";
    return name;
  }
  function objectFromLink(value, names, catalog) {
    if (!value || names.has(value)) return value || "";
    const norm = s => String(s).normalize("NFKC").toLowerCase().replace(/\s+/g,"");
    const key = norm(value);
    const matches = [...names.keys()].filter(name => norm(name)===key ||
      catalog.objectAliases?.[name]?.some(alias=>norm(alias)===key));
    return matches.length===1 ? matches[0] : "";
  }
  function group(rows, keys) {
    const buckets = new Map();
    for (const row of rows) {
      for (const key of new Set(keys(row))) {
        if (!key) continue;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(row);
      }
    }
    return buckets;
  }
  function top(buckets, limit = 8) {
    return Array.from(buckets).sort((a,b) => b[1].length - a[1].length ||
      (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0,limit);
  }
  function years(first,last) {
    return Array.from({length:last-first+1}, (_,i) => first+i);
  }
  function select(field,label,choices,current) {
    return `<label><span>${label}</span><select data-field="${field}">${choices.map(([v,name]) =>
      `<option value="${esc(v)}"${current === v ? " selected" : ""}>${esc(name)}</option>`).join("")}</select></label>`;
  }
  function tabs(field,label,choices,current) {
    return `<div class="sc-tabs" role="group" aria-label="${label}">${choices.map(([value,name]) =>
      `<button type="button" data-field="${field}" value="${value}" aria-pressed="${current===value}">${name}</button>`
    ).join("")}</div>`;
  }
  const paths = {
    annual:"M3 3v18h18M8 16V11m5 5V5m5 11V8",
    matrix:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    direction:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM16 8l-2.5 5.5L8 16l2.5-5.5Z",
    bodies:"M8 19a8.2 8.2 0 1 0-4-7M4 14C.4 17 .5 19.7 7.8 17.8c8.4-2.3 19-11.3 11.8-11.3",
    authors:"M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM3 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M17 4a3.5 3.5 0 0 1 0 6.6M18 14a5 5 0 0 1 3.5 5v2",
    universities:"M2 8l10-5 10 5H2Zm3 3v7m5-7v7m4-7v7m5-7v7M3 21h18",
    simulation:"M2 12h4l4-9 4 18 4-9h4",
    reset:"M3 4v6h6M3.4 9.5A9 9 0 1 1 5 17.6",
    arrow:"M4 12h16m-6-6 6 6-6 6",
    pointer:"M4 4l6 16 2.4-7.6L20 10 4 4Zm9 9 7 7"
  };
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="${paths[name]}"/></svg>`;
  const heading = (name,title) => `<h2>${icon(name)}${title}</h2>`;

  // Use a common vertical scale. Each coloured column navigates to its exact records.
  function annual(rows, state, year, pick) {
    const axis = years(state.start,state.end);
    const {series} = scopes[state.source];
    const byYear = group(rows,r=>[year(r)]);
    const compare = state.mode !== "total", fraction = state.mode === "share";
    const measures = compare ? series : [["合计",() => true]];
    let peak = 0;
    const bars = axis.map(y => {
      const bucket = byYear.get(y) || [];
      const stripes = measures.map(([label,matches],i) => {
        const list = compare ? bucket.filter(matches) : bucket;
        const value = fraction ? (bucket.length ? 100*list.length/bucket.length : 0) : list.length;
        peak = Math.max(peak,value);
        return {label, list, value, color:i+1};
      });
      return {y, total:bucket.length, stripes};
    });
    const pow = 10 ** Math.floor(Math.log10(Math.max(1,peak/4)));
    const step = fraction ? 25 : Math.ceil([1,1.5,2,2.5,3,4,5,6,8,10].find(n=> n*pow*4>=peak) * pow);
    const height = step*4;
    const tick = Math.max(1,Math.ceil(axis.length/15));
    // Keep room for the first and last ticks even on narrow windows.
    const width = axis.length * Math.max(Math.ceil(48/tick),24,measures.length*10);
    const legend = measures.map(([label],i) => {
      const n=bars.reduce((sum,bar)=>sum+bar.stripes[i].list.length,0);
      return `<span class="sc-key sc-c${i+1}">${label} <b>${fmt(n)}</b> 篇</span>`;
    }).join("");
    const chart = bars.map(({y,total,stripes},index)=>{
      const showYear = index===axis.length-1 || (index%tick===0 && axis.length-index>tick);
      const barsHtml = stripes.map(({label,list,value,color})=>{
        const caption = `${y} 年 · ${label} · ${fmt(list.length)} 篇` +
          (compare ? ` / ${fmt(total)} 篇（${share(list.length,total)}）` : "");
        const attr = list.length ? pick(list, `${y} 年`,compare ? label : "") : "disabled";
        const valueLabel = !compare && list.length
          ? ` data-total="${fmt(list.length)}"${showYear ? " data-tick" : ""}` : "";
        return `<button type="button" class="sc-col sc-c${color}" ${attr} aria-label="${esc(caption)}" title="${esc(caption)}">
          <i style="height:${value*100/height}%"${valueLabel}></i></button>`;
      }).join("");
      return `<div class="sc-year">${barsHtml}<span>${showYear?y:""}</span></div>`;
    }).join("");
    const chartUnit = fraction ? "占比" : "篇数";
    const note = !peak ? "所选文献未命中这些分组，可切换「合计」查看。": fraction
      ? "分母为当前筛选中当年的独立文献。无收录年份不计算比例。"
      : "空白栏表示该组当年未命中。";
    const bounds = state.source === "journal" ? "可核实的最早正式发表年" :
      state.source === "theses" ? "学位年份" : "库内最早公开年";
    return `<section class="sc-card sc-annual">
      <div class="sc-flex">${heading("annual","年度分布")}
       ${tabs("mode","统计方式",[["total","合计"],["compare","分组篇数"],["share","分组占比"]],state.mode)}
      </div>
      <div class="sc-flex sc-guide"><div class="sc-legend">${legend}</div><span class="sc-readout">${icon("pointer")}<span data-readout>点击柱形查看文献</span></span></div>
      <div class="sc-plot" role="group" aria-label="年度${chartUnit}，按${bounds}统计">
        <div class="sc-axis" aria-hidden="true">${[4,3,2,1,0].map(k=>`<span>${fmt(k*step)}${fraction?"%":""}</span>`).join("")}</div>
        <div class="sc-scroll" tabindex="0" aria-label="${chartUnit}，可横向滚动浏览各年">
          <div class="sc-bars" style="min-width:${width}px">${chart}</div>
        </div>
      </div>
      <p class="sc-note">按${bounds}统计。${note}${compare && state.source!=="theses" ? "分组可重叠，未必覆盖所有文献。" : ""}</p>
    </section>`;
  }

  function heatmap(rows, state, year, groups, pick) {
    const field = state.matrix;
    const cells = top(groups[field]);
    const size = state.end-state.start+1;
    const count = Math.min(size,6);
    const boundary = i => state.start+Math.floor(i*size/count);
    const periods = Array.from({length:count}, (_,i)=>{
      const a = boundary(i), b = boundary(i+1)-1;
      const inside = row => year(row)>=a && year(row)<=b;
      return {label:span(a,b),inside,total:rows.filter(inside).length};
    });
    const lines = cells.map(([name,list])=>({name,list,parts:periods.map(p=>list.filter(p.inside))}));
    const maximum = Math.max(0, ...lines.flatMap(line =>
      line.parts.map((part,i)=>part.length / (periods[i].total || 1))));
    function cell(items,period,name) {
      if (!period.total) return '<td title="该时段没有收录"><span>—</span></td>';
      const fraction = items.length/period.total;
      const caption = `${period.label} 年 · ${name} · ${fmt(items.length)} / ${fmt(period.total)} 篇（${share(items.length,period.total)}）`;
      if (!items.length) return `<td title="${esc(caption)}"><span>0</span></td>`;
      const strength = Math.ceil(fraction / maximum * 5);
      return `<td><button type="button" class="sc-level-${strength}" aria-label="${esc(caption)}" title="${esc(caption)}"
        ${pick(items,period.label+" 年",name)}>${fmt(items.length)}</button></td>`;
    }
    const label = field==="objects" ? "天体" : "方向";
    return `<section class="sc-card">
      <div class="sc-flex">${heading("matrix","研究热点变化")}
        ${tabs("matrix","热点类型",[["objects","天体"],["topics","研究方向"]],field)}</div>
      ${cells.length ? `<div class="sc-grid-scroll" role="region" tabindex="0" aria-label="${label}随年份变化">
        <table class="sc-heat"><thead><tr><th scope="col">${label} · 前 ${cells.length} 项</th>
        ${periods.map(p=>`<th scope="col">${p.label}<small>共 ${fmt(p.total)} 篇</small></th>`).join("")}
        </tr></thead><tbody>${lines.map(line=>`<tr>
          <th scope="row"><button type="button" ${pick(line.list,line.name)}>${esc(line.name)}</button></th>
          ${line.parts.map((part,i)=>cell(part,periods[i],line.name)).join("")}</tr>`).join("")}</tbody></table>
        </div>
      <div class="sc-flex sc-note"><span>数字为篇数。颜色越深，该项在对应时段内的占比越高。横线表示该段无收录。</span>
          <span class="sc-scale">低 ${[1,2,3,4,5].map(n=>`<i class="sc-level-${n}"></i>`).join("")} ${esc(share(maximum,1))}</span>
        </div>` : `<p class="sc-note">暂无明确${label}标注，可切换分组。</p>`}
    </section>`;
  }

  function ranking(name,title,buckets,base,note,pick) {
    const entries = top(buckets);
    if (!entries.length) return "";
    return `<section class="sc-card">
      <div class="sc-flex">${heading(name,title)}<small>${buckets.size>entries.length?"前 "+entries.length+" 项 · ":""}共 ${fmt(buckets.size)} 项</small></div>
      <div class="sc-ranking">${entries.map(([name,items],i)=>
        `<button type="button" title="${esc(name)}" ${pick(items,name)}>
        <span class="sc-position" aria-hidden="true">${String(i+1).padStart(2,"0")}</span>
        <span class="sc-name">${esc(name)}</span><span class="sc-track"><i style="width:${100*items.length/entries[0][1].length}%"></i></span>
        <b>${fmt(items.length)}</b><span class="sc-pct">${esc(share(items.length,base))}</span></button>`).join("")}
      </div><p class="sc-note">${note}</p>
    </section>`;
  }

  function render(element, rows, options = {}) {
    const catalog = options.catalog || {};
    const works = [...new Map(rows.map(r=>[r.id,r])).values()];
    element.innerHTML = '<div class="sky-charts"></div>';
    const panel = element.querySelector(".sky-charts");
    if (!works.length) {
      panel.innerHTML='<p class="sc-card">当前没有可统计的文献。</p>';
      return;
    }
    const init = options.filters || {};
    const available = Object.entries(scopes).filter(([,scope]) => works.some(scope.include));
    const allYears = works.flatMap(r=>[yearOf(r.year),yearOf(r.degreeYear),formalYear(r)]).filter(Boolean);
    if (!allYears.length) {
      panel.innerHTML='<p class="sc-card">当前文献中没有可确认的年份。</p>';
      return;
    }
    const first = Math.min(...allYears), last = Math.max(...allYears);
    const optionsYear = years(first,last).reverse().map(y=>[y,y+" 年"]);
    const objectKeys = group(works,r=>r.objects), topicKeys = group(works,r=>r.topics);
    const order = new Intl.Collator("zh-Hans",{numeric:true,sensitivity:"base"});
    const optionsObject = [["","全部天体"], ...Array.from(objectKeys.keys()).sort(order.compare).map(k=>[k,k])];
    const optionsTopic = [["","全部方向"], ...Array.from(topicKeys.keys()).sort(order.compare).map(k=>[k,k])];
    const initialSource = available.some(([k])=>k===init.source) ? init.source : "all";
    const defaults = () => ({source:"all",start:first,end:last,object:"",topic:"",mode:"total",matrix:"objects"});
    const object = objectFromLink(init.object,objectKeys,catalog);
    const direction = topicKeys.has(init.direction || init.topic) ? (init.direction || init.topic) : "";
    const initial = JSON.stringify([initialSource,object,direction]);
    const saved = previous.get(rows);
    previous.delete(rows);
    const restore = saved && saved.initial === initial;
    const state = restore ? saved.state : {
      ...defaults(), source:initialSource, mode:initialSource==="all" || object || direction ? "total" : "compare",
      object, topic:direction,
      matrix:object || ["lunar","simulation"].includes(initialSource) ? "topics" : "objects"
    };
    const targets = [];
    const year = row => state.source==="journal" ? formalYear(row) :
      state.source==="theses" ? yearOf(row.degreeYear) : yearOf(row.year);
    function pick(list, ...labels) {
      const scope = scopes[state.source].name;
      const period = state.start>first || state.end<last ? span(state.start,state.end)+" 年" : "";
      const tag = [...new Set([scope, state.object, state.topic, period, ...labels].filter(Boolean))].join(" · ");
      const id = targets.push({label:tag, ids:list.map(r=>r.id)})-1;
      return `data-pick="${id}"`;
    }
    function draw() {
      targets.length=0;
      const scope = scopes[state.source];
      const pool = works.filter(r=>scope.include(r) && (!state.topic || r.topics?.includes(state.topic))
        && (!state.object || r.objects?.includes(state.object)));
      const range = pool.filter(r=>year(r)>=state.start && year(r)<=state.end);
      const undated = pool.filter(r=>!year(r)).length;
      const endpoints = catalog.oldestWeek && catalog.newestWeek
        ? `小天体周报 ${esc(catalog.oldestWeek)} 至 ${esc(catalog.newestWeek)}，共 ${fmt(catalog.weekCount || 0)} 期。` : "";
      const head = `<section class="sc-header">
         <div class="sc-flex sc-hero"><div><h1>文献统计<span>${span(state.start,state.end)} 年</span></h1>
          <p>预印本与对应发表记录合计一篇，统计仅反映本库收录情况。</p></div>
          <button type="button" class="sc-view" ${range.length ? pick(range,span(state.start,state.end)+" 年") : "disabled"}>
            <span aria-live="polite"><strong>${fmt(range.length)}</strong> 篇独立文献</span><span>查看文献 ${icon("arrow")}</span></button></div>
         <div class="sc-controls">
           ${select("source","统计范围",available.map(([k,v])=>[k,v.name]),state.source)}
           ${select("start","起始年份",optionsYear,state.start)}${select("end","结束年份",optionsYear,state.end)}
           ${select("object","研究天体",optionsObject,state.object)}
           ${select("topic","研究方向",optionsTopic,state.topic)}
           <button type="button" class="sc-reset" data-clear>${icon("reset")}重置</button>
         </div>
      </section>`;
      const info = `<details class="sc-info"><summary>统计口径与来源覆盖</summary>
        <p>${endpoints}月闪和学位论文有独立的收录范围。各年资料覆盖程度不同，首尾年份可能未覆盖全年。收录较少不能单独证明研究减少。</p>
        <p>按库内最早公开年汇总。选择「小天体期刊发表」时，仅计期刊条目中有正式发表年份的研究，按最早正式发表年归入。选择「小天体学位论文」时，采用学位年份。未能确定年份的资料不进入年度统计。</p>
        <p>月闪观测取自「观测事件」分类。模拟分类包含物理建模、实验室模拟和观测仿真。天体与研究方向来自题录和关键词，可同时命中多项。作者按收录的署名统计，缩写、同名与不同拼法可能影响排序。院校仅统计小天体硕博士论文的授予单位。</p>
      </details>`;
      if (!range.length) {
        panel.innerHTML=head+'<section class="sc-card">此范围内没有可统计的条目。可放宽年份、天体或研究方向。</section>'+info;
        return;
      }
      const groups = {objects:group(range,r=>r.objects),topics:group(range,r=>r.topics)};
      const degrees = range.filter(isThesis);
      const authors = group(range,r=>r.authorNames);
      const universities = group(degrees,r=>[school(r.institution)]);
      const headings = {lab:"实验室模拟",physics:"物理建模",observing:"观测仿真"};
      const simulation = group(range,r=>(r.simulation || []).map(key=>headings[key]));
      const total = range.length;
      const ranks = [
        ranking("direction","研究方向",groups.topics,total,"各方向占所选文献的比例。一篇可归入多个方向。",pick),
        ranking("bodies","天体专题",groups.objects,total,"各天体占所选文献的比例。一篇可涉及多个天体。",pick),
        ranking("authors","作者署名",authors,total,"按署名统计，不区分作者顺序。同名与缩写可能影响结果。",pick),
        ranking("universities","学位授予院校",universities,degrees.length,`占所选 ${fmt(degrees.length)} 篇小天体硕博士论文的比例。`,pick),
        ranking("simulation","月闪模拟方法",simulation,range.filter(isSim).length,"分母为选中范围内的月闪模拟文献。方法可重叠。",pick)
      ].filter(Boolean);
      panel.innerHTML=head+annual(range,state,year,pick)+
        (undated ? `<p class="sc-note">另有 ${fmt(undated)} 条缺少年份，未列入统计。</p>` : "")+
        heatmap(range,state,year,groups,pick)+
        `<div class="sc-ranks">${ranks.join("")}</div>`+info;
    }

    function change(field,value) {
      if (field==="start" || field==="end") {
        state[field] = Number(value);
        if (state.start>state.end) state[field==="start"?"end":"start"] = Number(value);
      } else if (field==="reset") Object.assign(state,defaults());
      else {
        state[field] = value;
        if (field==="source" || field==="topic" || field==="object")
          state.mode = state.source==="all" || state.object || state.topic ? "total" : "compare";
        if (field==="source" || field==="object")
          state.matrix = state.object || ["lunar","simulation"].includes(state.source) ? "topics" : "objects";
      }
      draw();
      const focus = field==="reset" ? "[data-clear]" :
        `[data-field="${field}"]${["mode","matrix"].includes(field)?'[aria-pressed="true"]':""}`;
      panel.querySelector(focus)?.focus({preventScroll:true});
    }
    panel.addEventListener("change",e=>{
      if (e.target.matches("select[data-field]")) change(e.target.dataset.field, e.target.value);
    });
    panel.addEventListener("click", e=>{
      const button = e.target.closest("button");
      if (!button || button.disabled) return;
      if (button.dataset.pick !== undefined) {
        previous.set(rows,{initial,state:{...state},top:window.scrollY,focus:button.dataset.pick});
        options.onPick?.(targets[button.dataset.pick]);
      }
      else if (button.dataset.field) change(button.dataset.field,button.value);
      else if (button.hasAttribute("data-clear")) change("reset");
    });
    function readout(e) {
      const field = e.target.closest(".sc-col");
      if (field) panel.querySelector("[data-readout]").textContent = field.getAttribute("aria-label");
    }
    function endReadout(e) {
      if (e.target.closest(".sc-col") && !e.relatedTarget?.closest?.(".sc-col")) {
        const text = panel.querySelector("[data-readout]");
        if (text) text.textContent="点击柱形查看文献";
      }
    }
    panel.addEventListener("pointerover",readout);
    panel.addEventListener("pointerout",endReadout);
    panel.addEventListener("focusin",readout);
    panel.addEventListener("focusout",endReadout);
    draw();
    if (restore) {
      panel.querySelector(`[data-pick="${saved.focus}"]`)?.focus({preventScroll:true});
      window.scrollTo?.(0,saved.top||0);
    }
  }
  window.SkyCharts = {render};
})();


// Library records and weekly reports are grouped by calendar and ISO years respectively.
(() => {
  "use strict";
  const h = v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const fmt = n=>Number(n).toLocaleString("en-US");
  const directions=["长周期彗星与奥尔特云","主带彗星与活跃小行星","星际天体","周期彗星","半人马与海王星外天体"];
  const link = (text,filter={},cls="")=>`<a class="${h(cls)}" href="?topic=library${Object.entries(filter).map(([k,v])=>"&amp;"+k+"="+encodeURIComponent(v)).join("")}">${h(text)}</a>`;
  function annual(catalog) {
    const years = Object.entries(catalog.coverage?.years||{}).map(([year,item])=>
      ({year, weeks:item.weeks, cards:item.cards, empty:item.empty, works:[]}));
    const index = new Map(years.map(v=>[v.year,v]));
    for(const w of catalog.works) index.get(String(w.year))?.works.push(w);
    for (const y of years) {
      y.total=y.works.length;
      y.archive=y.works.filter(w=>w.period).length;
      y.lunar=y.works.filter(w=>w.sources.includes("lunar")).length;
      y.theses=y.works.filter(w=>w.sources.includes("theses")).length;
      y.journal=y.works.filter(w=>["journal-article","review"].includes(w.publicationType)&&!w.degree).length;
      y.conference=y.works.filter(w=>w.publicationType==="conference-abstract").length;
      y.preprint=y.works.filter(w=>["preprint","posted-content"].includes(w.publicationType)).length;
    }
    return years.reverse();
  }
  function render(root,catalog,params){
    const all=annual(catalog);
    if(!all.length){root.innerHTML='<p>暂无年度分布数据，请重新构建本机目录。</p>';return;}
    const count=k=>all.reduce((n,v)=>n+v[k],0);
    const focused=all.find(v=>v.year===params.get("year"))||all[0];
    const book=catalog.works.filter(w=>w.period);
    let selected=focused,order="recent",mode="type";
    const metric=(label,number,note)=>`<div><span>${label}</span><strong>${fmt(number)}</strong><small>${h(note)}</small></div>`;
    const max=Math.max(1,...all.map(x=>x.total));
    const span=all.at(-1).year+"–"+all[0].year;
    root.innerHTML=`<div class="sky-charts cv">
      <div class="sc-header"><div class="sc-hero sc-flex"><div><h1>年度分布<span>${span} 年</span></h1>
      <p>按文献类型或小天体方向比较各年馆藏，选择年份查看条目与周报。</p></div>
      ${link("查看年月归档　↗",{source:"archive"},"cv-go cv-archive")}</div></div>
      <div class="cv-summary">${metric("全库独立资料",catalog.works.length,"跨周版本合并计数")}
      ${metric("已有周报",count("weeks"),fmt(count("cards"))+" 张小天体周卡")}
      ${metric("空周",all.reduce((n,y)=>n+y.empty.length,0),"周报中未收录小天体条目的周数")}
      ${metric("小天体年月归档",book.length,book.filter(w=>w.period.date.length===4).length+" 项到年 · "+book.filter(w=>w.period.date.length===7).length+" 项到月")}
      </div></div>
      <div class="cv-layout">
        <section class="cv-box"><div class="cv-head sc-flex"><div class="cv-modes" role="group" aria-label="按类别查看">
        <button data-cv-mode="type">文献类型</button><button data-cv-mode="topic">小天体方向</button></div>
        <select id="cvOrder" aria-label="排序"><option value="recent">最新年份优先</option><option value="old">最早年份优先</option><option value="gaps">空周多的优先</option></select></div>
        <div id="cvGrid" tabindex="0" aria-label="年度明细，可上下或横向滚动"></div>
        <p id="cvLegend"></p></section>
        <aside class="cv-box" id="cvFocus" aria-label="选中年份的馆藏与空周"></aside>
      </div>
      <details class="cv-box cv-note"><summary>统计口径</summary>
        <p>年度馆藏按目录内最早有证据的年份归组，周报按 ISO 周年归组。年份范围之外的馆藏仅在全库总数中计入。各类和主题可重叠，预印本按现有类型统计。研究方向依据题名与标签归类。</p>
        <p>空周表示该周没有小天体周报卡片。只确定到年或月的资料单独归档，不指定周次。</p>
      </details></div>`;
    const grid=root.querySelector("#cvGrid"), side=root.querySelector("#cvFocus");
    function draw(reset=false){
      const rows=all.slice();
      if(order==="old")rows.reverse();
      if(order==="gaps")rows.sort((a,b)=>b.empty.length-a.empty.length);
      root.querySelectorAll("[data-cv-mode]").forEach(el=>el.setAttribute("aria-pressed",String(el.dataset.cvMode===mode)));
      const names=mode==="type"?["期刊论文","预印本","会议摘要","学位论文","月闪","年月归档"]:
        ["长周期 / Oort","主带 / 活跃","星际","周期","半人马 / 外海王星"];
      const heading=`<thead><tr><th>年份</th><th>独立资料</th>${names.map(n=>`<th>${n}</th>`).join("")}</tr></thead>`;
      const old=grid.scrollTop;
      grid.innerHTML=`<table>${heading}<tbody>${rows.map(y=>{
        const n=mode==="type"?[y.journal,y.preprint,y.conference,y.theses,y.lunar,y.archive]:
          directions.map(t=>y.works.filter(w=>w.topics.includes(t)).length);
        return `<tr data-cv-year="${y.year}" class="${selected===y?'cv-active':''}"><th scope="row"><button aria-pressed="${selected===y}" aria-label="查看 ${y.year} 年">${y.year}</button></th>
        <td><span class="cv-value"><i><b style="width:${100*y.total/max}%"></b></i>${fmt(y.total)}</span></td>
        ${n.map(x=>`<td class="${x===0?'cv-zero':''}">${h(x)}</td>`).join("")}</tr>`;
      }).join("")}</tbody></table>`;
      grid.scrollTop=reset?0:old;
      root.querySelector("#cvLegend").textContent=
        mode==="type"?"按每项最早记录年计。各栏目可能交叉，同一篇文献仅计入总量一次。":"方向由题名和标签提取，可重叠。0 表示当前目录未标记该方向。";
    }
    function detail(){
      const y=selected, year=y.year;
      const chips=directions.map(t=>[t,y.works.filter(w=>w.topics.includes(t)).length]).filter(([,n])=>n);
      const months=y.works.filter(w=>w.period?.date.length===7).length;
      const precision=[[months,"按月","month"],[y.archive-months,"按年","year"]]
        .filter(([n])=>n).map(([n,label,precision])=>link(label+" "+n,{year,source:"archive",precision},"cv-period")).join("");
      side.innerHTML=`<div class="cv-title sc-flex"><h2>${year} 年</h2>${link("读这年 "+y.total+" 项 ↗",{year})}</div>
        <div class="cv-facts">${y.weeks} 期周报　·　${y.cards} 张周卡　·　${y.empty.length} 个空周</div>
        <div class="cv-chips">${precision}
         ${chips.map(([t,n])=>link(t+" "+n,{year,direction:t})).join("")}</div>
        ${y.empty.length?`<details class="cv-empty"><summary>${y.empty.length} 个空周</summary><div class="cv-chips">${y.empty.map(id=>`<a href="?topic=comet&amp;week=${encodeURIComponent(id)}">第 ${Number(id.slice(-2))} 周</a>`).join("")}</div></details>`:""}
        ${y.total?`<h4>本年馆藏选览</h4><ol>${y.works.slice(0,5).map(w=>`<li>${link(w.zhTitle||w.title,{id:w.id})}</li>`).join("")}</ol>`:""}`;
      side.scrollTop=0;
    }
    root.addEventListener("click",ev=>{
      const el=ev.target.closest("[data-cv-year],[data-cv-mode]");
      if(!el)return;
      if(el.dataset.cvMode){ mode=el.dataset.cvMode;draw();grid.scrollLeft=0;return; }
      selected=all.find(y=>y.year===el.dataset.cvYear);
      grid.querySelectorAll("[data-cv-year]").forEach(row=>{
        const on=row===el;row.classList.toggle("cv-active",on);row.querySelector("button").setAttribute("aria-pressed",String(on));
      });
      detail();
      if(location.protocol!=="file:"){
        try{const u=new URL(location.href);u.searchParams.set("year",selected.year);history.replaceState(null,"",u);}catch{}
      }
      if(matchMedia("(max-width:960px)").matches)side.scrollIntoView({block:"start"});
    });
    root.addEventListener("change",ev=>{
      if(ev.target.id==="cvOrder"){order=ev.target.value;draw(true);}
    });
    draw();detail();
    const row=grid.querySelector(".cv-active");
    if(row && row.offsetTop>grid.clientHeight-44)grid.scrollTop=row.offsetTop-85;
  }
  window.SkyCoverage={annual,render};
})();
