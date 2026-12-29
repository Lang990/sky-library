// Independent, static degree catalogue. No server-side API or network access.
const catalogue = window.SMALL_BODY_THESES;
const theses = catalogue.works;
const pick = s => document.querySelector(s);
const escapeText = s => String(s ?? "").replace(/[&<>"']/g,
  ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
const degreeName = code => code === "master" ? "硕士" : code === "doctor" ? "博士" : "待核";
const langName = code => ({zh:"中文",en:"英文",ja:"日文",fr:"法文"})[code] || "待核";
// Normalize common title and author variants only in the search index.
const variants = {
  鄭:"郑",賴:"赖",譚:"谭",蘇:"苏",葉:"叶",劉:"刘",謝:"谢",孫:"孙",許:"许",黃:"黄",
  張:"张",吳:"吴",陳:"陈",儲:"储",義:"义",鍾:"钟",凱:"凯",鴻:"鸿",嫻:"娴",傑:"杰",
  曄:"晔",碩:"硕",彥:"彦",賢:"贤",爭:"争",陽:"阳",亞:"亚",鏡:"镜",遠:"远",與:"与",
  計:"计",劃:"划",畫:"画",變:"变",線:"线",數:"数",據:"据",尋:"寻",統:"统",轉:"转",
  調:"调",顏:"颜",測:"测",觀:"观",偵:"侦",過:"过",處:"处",論:"论",學:"学",應:"应",
  臺:"台",國:"国",體:"体",帶:"带",爾:"尔",週:"周",恆:"恒",塵:"尘",動:"动",軌:"轨",
  閃:"闪",馬:"马",雙:"双",長:"长",奧:"奥",歐:"欧",躍:"跃",擬:"拟",發:"发",髮:"发",
  華:"华",際:"际",東:"东",衝:"冲",衛:"卫",號:"号",類:"类",雲:"云",灣:"湾",僅:"仅",
  題:"题",錄:"录",蘭:"兰",羅:"罗",裡:"里",倫:"伦",薩:"萨",愛:"爱",達:"达",聖:"圣"
};
const flatten = s => String(s ?? "").normalize("NFKD").toLowerCase()
  .replace(/[^\p{L}\p{N}]/gu,"")
  .replace(/[\u4e00-\u9fff]/g,ch=>variants[ch] || ch)
  .replace(/古[柏伯]带/g,"柯伊伯带").replaceAll("计画","计划").replaceAll("欧特云","奥尔特云");
const uniqueList = value => [...new Set(theses.map(value))].sort((a,b)=>a.localeCompare(b,"zh-CN"));
const options = values => values.map(v=>'<option value="'+escapeText(v)+'">'+escapeText(v)+'</option>').join("");
const formatYear = p => p.date.slice(0,4);
const years=[...new Set(theses.map(formatYear))].sort().reverse();
const degreeCount = k => theses.filter(p=>p.degree===k).length;
const params = new URLSearchParams(location.search);
const names = ["degree","q","author","year","topicArea","school","lang","sort"];
const areaNames = uniqueList(p=>p.topic);
const schoolAliases = {
  "国立台湾师范大学":["National Taiwan Normal University","台师大","台湾师大","國立臺灣師範大學","NTNU"],
  "東京大学":["东京大学","University of Tokyo","The University of Tokyo","UTokyo","東大"],
  "総合研究大学院大学":["综合研究大学院大学","SOKENDAI","The Graduate University for Advanced Studies"],
  "University of Cambridge":["剑桥大学","Cambridge"],
  "University of Massachusetts Amherst":["马萨诸塞大学阿默斯特分校","麻省大学阿默斯特分校","UMass Amherst"],
  "Universidad Autónoma de Madrid":["马德里自治大学","UAM","Autonomous University of Madrid"],
  "Leiden University":["莱顿大学","Universiteit Leiden"],
  "Université Claude Bernard Lyon 1":["里昂第一大学","里昂一大","Lyon 1","UCBL"],
  "Université Paris-Saclay":["巴黎萨克雷大学","巴黎萨克莱大学","Paris-Saclay"],
  "Université de Lorraine":["洛林大学","Lorraine"],
  "Sorbonne Université":["索邦大学","Sorbonne Université","Sorbonne University"],
  "Université Côte d’Azur":["Université Côte d'Azur","Université Côte d'Azur (ComUE)","蔚蓝海岸大学","Université Côte d’Azur (ComUE)"],
  "Université Paris Sciences et Lettres":["Paris Sciences et Lettres (ComUE)","Université Paris sciences et lettres","巴黎文理研究大学","PSL"],
  "Université Paris Cité":["巴黎西岱大学","巴黎大学"],
  "Aix-Marseille":["艾克斯马赛大学","Aix-Marseille Université"],
  "Université Paris-Est":["巴黎东大学","Paris Est"],
  "Université Bourgogne Franche-Comté":["勃艮第弗朗什孔泰大学","UBFC"],
  "Paris 6":["巴黎第六大学","巴黎六大","UPMC"],
  "Lyon":["里昂大学","Université de Lyon"],
  "Clermont-Ferrand 2":["克莱蒙费朗第二大学","Université Blaise Pascal"],
  "Paris, Muséum national d'histoire naturelle":["法国国家自然历史博物馆","MNHN"],
  "Université Bourgogne Europe":["勃艮第欧洲大学"],
  "Université de Rennes":["雷恩大学"],
  "Université de Nice":["尼斯大学"],
  "Université Grenoble Alpes":["Université Grenoble Alpes (ComUE)","格勒诺布尔阿尔卑斯大学","格勒诺布尔大学","UGA"],
  "Toulouse, ISAE":["图卢兹航空航天高等学院","ISAE-SUPAERO"],
  "Toulouse 3":["图卢兹第三大学","Université Toulouse III","Paul Sabatier"],
  "Sorbonne Paris Cité":["索邦巴黎西岱大学","USPC"],
  "国立中央大学":["National Central University","NCU","中央大学","台湾中央大学"],
  "清华大学":["Tsinghua University","THU","清华"], "香港大学":["University of Hong Kong","HKU","港大"],
  "University of Edinburgh":["爱丁堡大学"], "University of Central Florida":["中佛罗里达大学","中佛州大学","UCF"],
  "University of Oxford":["牛津大学"], "Massachusetts Institute of Technology":["麻省理工学院","MIT"],
  "University of Canterbury":["坎特伯雷大学"], "Queen’s University Belfast":["贝尔法斯特女王大学","QUB"],
  "Universität Bern":["伯尔尼大学","伯恩大学","University of Bern","UniBE"],
  "University of Groningen":["格罗宁根大学","Rijksuniversiteit Groningen"],
  "Northern Arizona University":["北亚利桑那大学","NAU"],
  "Delft University of Technology":["代尔夫特理工大学","TU Delft","Technische Universiteit Delft"],
  "The University of Western Ontario":["西安大略大学","Western University","UWO"],
  "Missouri University of Science and Technology":["密苏里科技大学","Missouri S&T"],
  "Western Michigan University":["西密歇根大学","WMU"],
  "California Polytechnic State University, San Luis Obispo":["加州州立理工大学圣路易斯奥比斯波分校","加州理工州立大学","Cal Poly SLO"],
  "Georg-August-Universität Göttingen":["哥廷根大学","University of Göttingen"],
  "Western Kentucky University":["西肯塔基大学","WKU"],
  "Universität Heidelberg":["海德堡大学","Heidelberg University"],
  "Clausthal University of Technology":["克劳斯塔尔工业大学","TU Clausthal"],
  "Università degli Studi di Roma Tor Vergata":["罗马第二大学","罗马二大","罗马托尔维加塔大学","University of Rome Tor Vergata"],
  "University of North Dakota":["北达科他大学","UND"],
  "Queen’s University, Canada":["加拿大女王大学","金斯顿女王大学","Queen's University Kingston"],
  "Freie Universität Berlin":["柏林自由大学","Free University of Berlin","FU Berlin"],
  "UNSW Sydney":["University of New South Wales","新南威尔士大学","新南威爾士大學","UNSW"],
  "University of Warwick":["华威大学","沃里克大学"],
  "Université de Liège / Cadi Ayyad University":["列日大学","卡迪阿亚德大学","Université de Liège","University of Liège","ULiège","Cadi Ayyad University"],
  "Uppsala University":["乌普萨拉大学","Uppsala universitet"],
  "University of California, Los Angeles":["加州大学洛杉矶分校","加利福尼亚大学洛杉矶分校","UCLA"],
  "University of South Florida":["南佛罗里达大学","南佛州大学","USF"],
  "Imperial College London":["伦敦帝国理工学院","帝国理工学院","ICL"],
  "Luleå University of Technology":["吕勒奥理工大学","吕勒奥技术大学","Luleå tekniska universitet","LTU"],
  "The Open University":["英国开放大学","开放大学"],
  "University of Missouri–St. Louis":["密苏里大学圣路易斯分校","UMSL"],
  "Technische Universität Braunschweig":["布伦瑞克工业大学","不伦瑞克工业大学","TU Braunschweig"],
  "University of Maryland, College Park":["马里兰大学帕克分校","马里兰大学学院公园分校","UMD"],
  "California Institute of Technology":["加州理工学院","Caltech"]
};
const schoolLookup = new Map();
for (const [school, aliases] of Object.entries(schoolAliases)) {
  for (const alias of [school,...aliases]) schoolLookup.set(flatten(alias),school);
}
const schoolKey = name => schoolLookup.get(flatten(name)) || name;
const universities=uniqueList(p=>schoolKey(p.institution));
const metadataOnly = p => p.metadataOnly ?? p.innovation.some(note=>note.includes("仅载题录"));
const textFor = p => [p.batch==="20261222-continuation"?"12月22日补录":"",p.institution,...(schoolAliases[schoolKey(p.institution)] || []),
  p.title,p.registryTitle,p.zhTitle,p.authors,p.topic,...p.tags,p.abstract,p.summary,...p.innovation,
  p.batch,p.doi,p.arxivId,p.date,p.reportWeek,degreeName(p.degree)+"学位论文",metadataOnly(p)?"仅有题录":""]
  .map(flatten).join(" ");
const index = new Map(theses.map(p => [p,{text:textFor(p),school:schoolKey(p.institution),author:flatten(p.authors)}]));
function searchTerms(filter) {
  const query=(filter.q||"").trim().replace(/(?:https?:\/\/(?:dx\.)?doi\.org\/|https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/|(?:doi|arxiv)\s*:\s*)/gi,"");
  const terms=schoolLookup.has(flatten(query)) ? [query] : query.split(/\s+/);
  return {
    school:schoolKey(filter.school),
    author:(filter.author || "").trim().split(/\s+/).map(flatten).filter(Boolean),
    keywords:terms.map(term=>flatten(term.replace(/^((?:\d{4}\.\d{4,5}|astro-ph\/\d{7}))(?:v\d+)?(?:\.pdf)?(?:[?#].*)?$/i,"$1"))).filter(Boolean)
  };
}
function matchesThesis(p, filter, terms=searchTerms(filter)) {
  if (filter.degree && filter.degree!==p.degree) return false;
  if (filter.topicArea && filter.topicArea!==p.topic) return false;
  if (filter.lang && filter.lang!==p.language && !(p.additionalLanguages || []).includes(filter.lang)) return false;
  if (filter.year && filter.year!==formatYear(p)) return false;
  const row=index.get(p);
  if (terms.school && terms.school!==row.school) return false;
  if (terms.author.some(term=>!row.author.includes(term))) return false;
  return terms.keywords.every(key=>{
    // Short institution codes such as MIT and UND also occur inside ordinary words.
    const school=schoolLookup.get(key);
    return school ? row.school===school : row.text.includes(key);
  });
}
function filteredRows(filter) {
  const terms=searchTerms(filter);
  const matches = theses.filter(p=>matchesThesis(p,filter,terms));
  if (filter.sort==="old") matches.sort((a,b)=>a.date.localeCompare(b.date));
  if (filter.sort==="school") matches.sort((a,b)=>index.get(a).school.localeCompare(index.get(b).school,"zh-CN"));
  return matches;
}
function external(link,label) {
  if(!/^https:\/\//.test(link)) return "";
  return '<a class="button secondary" href="'+escapeText(link)+'" target="_blank" rel="noopener noreferrer">'+escapeText(label)+'</a>';
}
function thesisHTML(p) {
  const e=escapeText;
  const hasAltTitle=p.title!==p.zhTitle;
  const limited=metadataOnly(p);
  const language=[p.language,...(p.additionalLanguages || [])].map(langName).join("、")+(p.languageInferred?"（据主标题推断）":"");
  const dates = e(p.date)+" · "+e(p.dateSource)+(p.arxivDate?" · arXiv 首次提交 "+e(p.arxivDate):"");
  const links=[external(p.url,p.url.includes("arxiv.org")?"arXiv 论文":(p.url.includes("zenodo.")||p.url.includes("doi.org/"))?"存档题录":"学校题录")];
  links.push('<a class="button secondary" href="?topic=library&amp;source=theses&amp;fromTitle='+encodeURIComponent(p.title)+'">三栏阅读与笔记</a>');
  const seen=new Set([p.url]);
  if(p.doi) {
    seen.add("https://doi.org/"+p.doi);
    if(!p.url.includes("doi.org/")) links.push(external("https://doi.org/"+p.doi,"DOI"));
  }
  for(const url of p.sources) {
    if(!seen.has(url)) links.push(external(url,url.includes(".pdf")||url.includes("arxiv.org/pdf/")?"论文或佐证 PDF":"核对来源"));
    seen.add(url);
  }
  if(p.reportWeek)links.push('<a class="button secondary" href="?topic=comet&amp;week='+encodeURIComponent(p.reportWeek)+'&amp;q='+encodeURIComponent(p.arxivId)+'">原周报 · '+e(p.reportWeek)+'</a>');
  const query=p.doi?'doi:"'+p.doi+'"':'title:"'+p.title.replaceAll('"','')+'"';
  links.push(external("https://ui.adsabs.harvard.edu/search/q="+encodeURIComponent(query)+"&sort=date%20desc","ADS 检索"));
  return `<details class="thesis-row">
    <summary>
      <span class="thesis-name"><strong>${e(p.zhTitle)}</strong>${hasAltTitle?'<span lang="'+e(p.language)+'">'+e(p.title)+'</span>':""}
        <small>${e(p.authors)} · ${e(p.topic)}${limited?" · 仅有题录":""}</small></span>
      <span class="thesis-level ${p.degree==='doctor'?'doctoral':p.degree==='master'?'masters':''}">${degreeName(p.degree)}</span>
      <span class="thesis-institution">${e(p.institution)}</span>
      <span class="thesis-year">${formatYear(p)}</span>
    </summary>
    <div class="thesis-body">
      <p class="meta">${dates} · 题录语种 ${language}</p>
      ${p.registryTitle?'<p class="meta"><strong>学位库题名　</strong>'+e(p.registryTitle)+'</p>':""}
      <div class="tag-row">${p.tags.map(t=>'<span class="tag">'+e(t)+'</span>').join("")}</div>
      <p class="abstract">${limited?"<strong>题录说明　</strong>":""}${e(p.abstract)}</p>
      <p class="summary"><strong>${limited?"核对说明":"研究总结"}　</strong>${e(p.summary)}</p>
      ${limited?"":'<div class="innovation"><strong>研究要点</strong><ul>'+p.innovation.map(t=>'<li>'+e(t)+'</li>').join("")+'</ul></div>'}
      <div class="actions">${links.join("")}</div>
    </div>
  </details>`;
}
function initTheses() {
  document.title="小天体学位论文";
  document.body.classList.add("thesis-view");
  pick("#cometLink").removeAttribute("aria-current");
  pick("#thesesLink").setAttribute("aria-current","page");
  const stats = [[theses.length,"学位论文"], [degreeCount("doctor"),"博士论文"],[degreeCount("master"),"硕士论文"],[universities.length,"授予院校"]];
  pick(".report-header").innerHTML=`<div class="header-top">
      <div><h1 id="report-title">小天体学位论文</h1>
      <p class="subtitle">${years[years.length-1] || ""}—${years[0] || ""} 年 · 独立汇总，按论文年份检索</p></div>
    </div><div class="stats-grid" aria-label="学位论文全库统计">${stats.map(([n,label])=>'<div class="stat"><strong>'+n+'</strong><span>'+label+'</span></div>').join("")}</div>`;
  pick(".toolbar").hidden=true;
  pick(".literature-search").removeAttribute("aria-labelledby");
  pick(".literature-search").setAttribute("aria-label","筛选学位论文");
  pick(".literature-search").innerHTML=`
    <div class="search-heading"><div class="degree-tabs" role="group" aria-label="按学位筛选">
      <button type="button" data-degree="">全部</button><button type="button" data-degree="doctor">博士论文</button><button type="button" data-degree="master">硕士论文</button>${degreeCount("unknown")?'<button type="button" data-degree="unknown">学位待核</button>':""}
    </div><span id="searchCount" aria-live="polite"></span></div>
    <form class="search-form" id="literatureSearchForm">
      <label><span>关键词</span><input type="search" name="q" placeholder="题名、天体、院校简称或 DOI"></label>
      <label><span>作者</span><input name="author" type="search" placeholder="作者姓名"></label>
      <label><span>年份</span><select name="year"><option value="">全部年份</option>${options(years)}</select></label>
      <label><span>研究方向</span><select name="topicArea"><option value="">全部方向</option>${options(areaNames)}</select></label>
      <label><span>授予院校</span><select name="school"><option value="">全部院校</option>${options(universities)}</select></label>
      <label><span>题录语种</span><select name="lang"><option value="">全部语种</option><option value="zh">中文（含繁体）</option><option value="en">英文</option>${["ja","fr"].filter(k=>theses.some(p=>p.language===k || p.additionalLanguages?.includes(k))).map(k=>'<option value="'+k+'">'+langName(k)+'</option>').join("")}</select></label>
      <label><span>排序</span><select name="sort"><option value="">年份从新到旧</option><option value="old">年份从旧到新</option><option value="school">按院校</option></select></label>
      <button class="button secondary" type="reset">清空筛选</button>
    </form>
    <p class="thesis-hint">点题名查看来源与摘要。空格组合检索，如「NCU 掩星」。双语论文只计一次，「仅有题录」表示摘要待核。更新至 ${escapeText(catalogue.asOf)}。</p>`;
  const form=pick("#literatureSearchForm");
  const degreeTabs=[...document.querySelectorAll("[data-degree]")];
  let degree=["doctor","master"].includes(params.get("degree"))?params.get("degree"):"";
  for(const name of names.slice(1)) {
    const value=params.get(name)||"";
    form.elements.namedItem(name).value=name==="school"?schoolKey(value):value;
  }
  function render(sync=true) {
    const f={degree};
    for(const name of names.slice(1))f[name]=form.elements.namedItem(name).value;
    if(sync && /^(https?|skylibrary):$/.test(location.protocol)) {
      const u=new URL(location.href);
      for(const name of names) f[name]?u.searchParams.set(name,f[name]):u.searchParams.delete(name);
      // Some embedded webviews also prohibit URL updates. Keep filtering functional.
      try { window.history.replaceState(null,"",u); }
      catch(error) { if(error.name!=="SecurityError") throw error; }
    }
    for(const button of degreeTabs) button.setAttribute("aria-pressed",String(button.dataset.degree===degree));
    const rows=filteredRows(f);
    pick("#searchCount").textContent="显示 "+rows.length+" / "+theses.length+" 篇";
    pick("#articles").innerHTML=rows.length?
      '<div class="thesis-head" aria-hidden="true"><span>题名与作者</span><span>学位</span><span>授予院校</span><span>年份</span></div>'+rows.map(thesisHTML).join(""):
      '<div class="search-empty">未找到匹配的学位论文，请调整条件或清空筛选。</div>';
  }
  for(const btn of degreeTabs)btn.addEventListener("click",()=>{degree=btn.dataset.degree;render()});
  form.addEventListener("input",e=>{if(!e?.isComposing)render()});
  form.addEventListener("submit",e=>{e.preventDefault();render()});
  form.addEventListener("reset",event=>{
    // A native reset may run after the event listener returns. Clear before reading.
    event.preventDefault();
    degree="";
    for(const name of names.slice(1))form.elements.namedItem(name).value="";
    render();
  });
  render(false);
}
initTheses();
window.libraryReady = true;
