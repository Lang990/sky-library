// SPDX-License-Identifier: MIT
// Query planning, relevance, and date classification only. The caller owns
// network access, progress, duplicate matching and the user's local choices.
(function (root) {
  "use strict";
  const presets = root.SkyWeeklyPresets;
  const sources = ["arxiv","crossref","datacite"];
  const day = 86400000;
  const iso = ms=>new Date(ms).toISOString().slice(0,10);
  const lines = v=>Array.isArray(v) ? v : typeof v==="string" ? v.split(/[\n,，;；]+/) : [];
  const plain = v=>root.SkyResults.plain(v);
  const array = v=>Array.isArray(v)?v:[];
  const unquote = v=>v.replace(/[\\“”"]/g," ").replace(/\s+/g," ").trim();
  const key = v=>v.normalize("NFKC").toLowerCase().replace(/['ʻ’‘]/gu,"").replace(/[-‐–−‑—_/~\s]+/gu," ").trim();
  const tokens = s=>" "+key(s).replace(/[^\p{L}\p{N}+#]+/gu," ")+" ";
  const hasCJK = s=>/[\u3040-\u9fff]/u.test(s);
  const dateOk = s=>typeof s==="string" && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) && iso(Date.parse(s))===s;
  function dayStamp(value) {
    if (typeof value==="string" && dateOk(value)) return Date.parse(value);
    if (value && typeof value.getTime==="function" && Number.isFinite(value.getTime())) {
      // Local civil dates, with UTC arithmetic so daylight saving never changes the span.
      return Date.UTC(value.getFullYear(),value.getMonth(),value.getDate());
    }
    throw new Error("请选择有效日期。");
  }
  function weekOf(value=new Date()) {
    const stamp=dayStamp(value);
    const monday=stamp-((new Date(stamp).getUTCDay()+6)%7)*day;
    const thursday=new Date(monday+3*day), year=thursday.getUTCFullYear();
    const week=1+Math.floor((thursday.getTime()-Date.UTC(year,0,1))/(day*7));
    return {start:iso(monday),end:iso(monday+6*day),id:year+"-w"+String(week).padStart(2,"0")};
  }
  function lastWeek(now=new Date()) {return weekOf(iso(dayStamp(now)-7*day));}
  function normalize(input=presets) {
    const out={};
    for(const k of Object.keys(presets)) {
      const seen=new Set();
      out[k]=[];
      for(const v of lines(input?.[k])) {
        if(typeof v!=="string") continue;
        const term=unquote(v.replace(/[\u0000-\u001f\u007f]/g," ")), id=term.toLowerCase();
        if(!term || seen.has(id)) continue;
        if(term.length>150) throw new Error("单个关键词最长 150 个字符，请将多个词组分行填写。");
        out[k].push(term);
        seen.add(id);
      }
    }
    return out;
  }

  // Reduce redundant OR clauses when a broader term already covers a phrase.
  // The local relevance pass still uses the user's complete vocabulary.
  function reduceTerms(items) {
    const ordered=[...new Set(items)].sort((a,b)=>a.length-b.length), kept=[];
    for(const term of ordered) {
      const s=tokens(term);
      if(!kept.some(t=>s.includes(tokens(t)))) kept.push(term);
    }
    return kept;
  }
  const compactDate=s=>s.replace(/-/g,"");
  function plan({start,end,keywords=presets,sources:allowed=sources,maxPages=2}={}) {
    if(!dateOk(start)||!dateOk(end)||start>end) throw new Error("请选择有效的检索日期。");
    if(!Number.isInteger(maxPages)||maxPages<1||maxPages>10) throw new Error("分页数应为 1 到 10 页。");
    const kw=normalize(keywords),tasks=[],counts={arxiv:0,crossref:0,datacite:0};
    function enabled(source){return Array.isArray(allowed)&&allowed.includes(source);}
    function add(source,label,url,size,revision=false) {
      if(!enabled(source)) return;
      if(url.length>3500) throw new Error("检索地址太长，请分批填写关键词。");
      const group=++counts[source];
      tasks.push({id:source+"-"+group+"-1",source,label,url,page:1,size,group,start,end,maxPages,revision});
    }
    // Measure the *encoded* URL. CJK terms and punctuation take more than one byte.
    function batch(source,label,terms,build,size,limit) {
      if(!enabled(source)||!terms.length) return;
      let group=[],part=1;
      for(const term of terms) {
        if(group.length && (group.length>=limit || build([...group,term]).length>3500)) {
          add(source,label+" · "+part++,build(group),size);
          group=[];
        }
        group.push(term);
      }
      if(group.length) add(source,label+(part>1?" · "+part:""),build(group),size);
    }
    const fields=(endpoint,params)=>endpoint+"?"+new URLSearchParams(params).toString();
    const ax=(query,revision=false)=>fields("https://export.arxiv.org/api/query",{
      search_query:revision?query:"("+query+") AND submittedDate:["+compactDate(start)+"0000 TO "+compactDate(end)+"2359]",
      start:0,max_results:80,sortBy:revision?"lastUpdatedDate":"submittedDate",sortOrder:"descending"});
    const aq=terms=>terms.map(t=>'all:"'+t+'"').join(" OR ");
    // Query.title is a relevance search, not Boolean syntax. Use short separate
    // queries for the main classes, then require local phrase or context evidence.
    const cr=text=>fields("https://api.crossref.org/works",{
      "query.title":text,filter:"from-pub-date:"+start+",until-pub-date:"+end,rows:24,offset:0});
    const dc=terms=>{
      const options=terms.map(s=>'"'+s+'"').join(" OR ");
      const match="(titles.title:("+options+") OR descriptions.description:("+options+"))";
      // Registration is only a discovery signal. Never assign its date to a paper.
      const when="(dates.date:["+start+" TO "+end+"] OR created:["+start+"T00:00:00Z TO "+end+"T23:59:59.999Z])";
      return fields("https://api.datacite.org/dois",{query:match+" AND "+when,"page[size]":50,"page[number]":1});
    };
    const groups=[
      ["类别与活动",kw.categories],["月闪与观测",kw.lunar],["自定义",kw.custom],["对象与别名",kw.aliases]
    ];
    const astro=kw.categories.length||kw.lunar.length||kw.aliases.length;
    const core=reduceTerms(kw.categories);
    const includes=(k,t)=>kw[k].some(v=>key(v)===key(t));
    if(astro) add("arxiv","行星科学分类补漏",ax("cat:astro-ph.EP"),80);
    for (const [label,terms] of groups) {
      const reduced=reduceTerms(terms);
      batch("arxiv",label,reduced,t=>ax(aq(t)),80,65);
      batch("datacite",label,reduced,dc,50,45);
    }
    // Broad single terms such as "orbit" or "simulation" are meaningful only
    // in combination with appropriate astronomical or optical signatures.
    if(kw.topics.length&&kw.categories.length) {
      const anchors=core.filter(s=>!hasCJK(s)).slice(0,8);
      const topics=kw.topics.filter(t=>!kw.categories.some(c=>tokens(t).includes(tokens(c))));
      if (anchors.length) batch("arxiv","研究主题",reduceTerms(topics),
        t=>ax("("+aq(anchors)+") AND ("+aq(t)+")"),80,55);
    }
    if(kw.simulation.length&&kw.lunar.length) {
      const anchors=kw.lunar.filter(v=>/^(impact flashes?|lunar flash|lunar impact flash|lumio|luminous efficiency|月闪|月閃)$/i.test(v));
      batch("arxiv","月闪模拟",reduceTerms(kw.simulation),t=>ax("("+aq(anchors.length?anchors:kw.lunar.slice(0,4))+") AND ("+aq(t)+")"),80,55);
    }
    for(const [label,k,standard] of [
      ["小天体","categories",["comet","comets","cometary","Oort cloud","active asteroid","interstellar object","Centaur"]],
      ["月闪","lunar",["lunar impact flash","NELIOTA","LUMIO"]]
    ]) {
      for(const term of standard.filter(t=>includes(k,t))) add("crossref",label+" · "+term,cr(term),24);
      const others=reduceTerms(kw[k]).filter(s=>!standard.some(t=>key(t)===key(s)));
      // Do not lose user-added terms when the list is narrowed or extended.
      const extra=others.filter(s=>!presets[k].includes(s));
      const remaining=others.filter(s=>!extra.includes(s));
      if(remaining.length) batch("crossref",label+"补检",remaining,t=>cr(t.join(" ")),24,84);
      if(extra.length) batch("crossref",label+"增补词",extra,t=>cr(t.join(" ")),24,extra.length<=6?1:8);
    }
    batch("crossref","自定义",kw.custom,t=>cr(t.join(" ")),24,kw.custom.length<=8?1:8);
    batch("crossref","对象与别名",kw.aliases,t=>cr(t.join(" ")),24,38);
    // An older v1 revised last week must stay out of the new-paper list.
    if(astro || kw.custom.length) {
      const anchors=["comet","comets","cometary","active asteroid","Oort cloud","interstellar object","Centaur"].filter(t=>includes("categories",t));
      const moon=["lunar impact flash","lunar impact flashes","NELIOTA","LUMIO"].filter(t=>includes("lunar",t));
      const update=[...anchors,...moon,...kw.custom.slice(0,5)];
      if(update.length && ax(aq(update),true).length<=3500) add("arxiv","近期修订核对",ax(aq(update),true),80,true);
    }
    return tasks;
  }

  // Use exact words and phrases, not word fragments such as "thermometer"
  // or "centauri". Keep substring matching for scripts without word spaces.
  function matcher(items) {
    const terms=items.map(term=>[term,hasCJK(term),hasCJK(term)?key(term):tokens(term)]);
    return (s,words)=>terms.find(([,asian,value])=>value.trim() && (asian?s:words).includes(value))?.[0] || "";
  }
  function classifier(kw) {
    const find=Object.fromEntries(Object.entries(kw).map(([k,v])=>[k,matcher(v)]));
    const customClasses=matcher(kw.categories.filter(s=>!presets.categories.includes(s)));
    const customLunar=matcher(kw.lunar.filter(s=>!presets.lunar.includes(s)));
    const general=kw.categories.some(s=>/^(?:comets?|cometary|彗星)$/i.test(s));
    const activity=kw.categories.some(s=>/asteroid|小行星/.test(s));
    const generalFlash=kw.lunar.some(s=>/^(?:lunar impact flashes|lunar impact flash|impact flashes?|月闪|月閃)$/i.test(s));
    return row=>{
      const raw=(row.title+" "+(row.abstract||"")).normalize("NFKC");
      const s=key(raw), words=tokens(s);
      if(find.exclude(s,words)) return null;
      const custom=find.custom(s,words);
      const hit=(topic,term,simulation=false)=>({topic,simulation,reason:term});
      const lunar=find.lunar(s,words), sim=find.simulation(s,words);
      const moon=/\b(?:lunar|moon|lunation|cislunar|lcross|smart 1|kaguya)\b|月球|月面|月表|月の|月探査機/.test(s);
      const light=/\b(?:flashes|flash|luminous efficiency|optical emission|light emission|radiative efficiency|transient light|impact light|light curves?)\b|发光|發光|発光|闪光|閃光|閃焰|闪焰|フラッシュ/.test(s);
      const impact=/\b(?:meteoroids?|meteoric|meteors?|meteorites?|impacts?|impacted|impacting|impactors?|leonids?|meteor shower|hypervelocity)\b|撞击|撞擊|碰撞|衝突/.test(s);
      const project=/\b(?:neliota|pynaple|lumio (?:mission|cubesat|cam)|lunar meteoroid impacts? observer|twin impact lunar telescope|lunar flash investigation)\b/.test(s);
      const lunarMission=/\blumio\b/.test(s) && /\b(?:orbit|cubesat|radio science|mission|trajectory|spacecraft|satellite)\b/.test(s) ||
        /(?:equuleus.*delphinus|delphinus.*equuleus|月探査機搭載カメラ.*delphinus)/.test(s);
      const lab=impact && light && !/\b(?:jupiter|jovian|venus|martian)\b/.test(s) &&
        /\b(?:regolith simulant|hypervelocity|laboratory|experimental|hydrocode|impact experiments?|modeling|modelling)\b|超高速|衝突閃光/.test(s);
      if (lunar && (project || lunarMission || customLunar(s,words) || /月闪|月閃|月面閃光|月面闪光|月面衝突せん光|流星[体體]撞月|ay çarpma parlam/.test(s) ||
          (moon && light && (impact || /\b(?:lunar|moon) flash(?:es)?\b/.test(s))) ||
          (moon && impact && /\b(?:monitoring|observations?|observatory|photometric|detections?|lumio|telescope|lroc|meteoroid impacts?|lunar meteors?)\b/.test(s)) ||
          (moon && /\b(?:lumio|equuleus|delphinus)\b/.test(s)) || lab) ||
          (generalFlash && ((moon && impact && light)||lunarMission))) {
        return hit("lunar","月闪 · "+(lunar||(lunarMission?"月闪任务":"月面撞击发光"))+(sim?" · "+sim:""),!!sim);
      }
      // Explicitly added words can describe any discipline. Astronomy-only
      // contextual filters apply below, never to the user's own subject.
      if(custom) return hit("custom","自定义 · "+custom);
      const category=find.categories(s,words), topic=find.topics(s,words);
      const alias=find.aliases(s,words);
      const designation=/(?:^|[^\p{L}\p{N}])(?:[cdpxai]\/\s*(?:[12]\d{3})\s*[a-z]\d{1,3}|\d{1,4}[pi]\/\s*[\p{L}’‘ʻ']|\d{1,4}p\b(?=\s+(?:dust|nucleus|coma|jets?|outbursts?|activity)))/iu.test(raw);
      const astro=designation || /\b(?:comets|exocomets?|asteroids?|meteoroids?|kuiper belt|planetary|solar system|small bodies|trans neptunian|oort cloud|heliocentric|interstellar|aphelion|perihelion|orbital|orbits?|outgassing|dust tails?|rosetta mission|centaur object|sublimation)\b|彗星|小行星|太阳系|太陽系/i.test(s);
      if (customClasses(s,words)) return hit("comet","类别 · "+customClasses(s,words));
      if (!astro && (/\b(?:cometary (?:globules?|nebulae?|h ii|hii|clouds?)|comet tails? (?:artifact|artefact)|comet scores?|llms?|translation|comet assay|assays?|ultrasound|lymphocytes?|protein|genotoxicity)\b/.test(s) ||
          (/\bCOMET\b/.test(raw) && !/\b(?:dust|tails?|nucleus|coma|jets?|ice|plasma|photometry|mission|activity|outbursts?|fragmentation)\b/.test(s)))) return null;
      if (category && (!/^(?:centaur|centaurs|jfc)$/i.test(category) || astro || /\b(?:chiron|chariklo|echeclus|giant planets?|high inclination|uranus|neptune|tno|dynamical evolution)\b/.test(s))) {
        return hit("comet","类别 · "+category+(topic?" · "+topic:""));
      }
      if (general && designation) return hit("comet","天体编号");
      if (activity && /\basteroids?\b/.test(s) && /\b(?:dust tails?|mass shedding|outgassing|activity|active|dust emission)\b/.test(s))
        return hit("comet","小行星活动");
      if (alias && (astro || /\b(?:churyumov gerasimenko|oumuamua|chariklo|echeclus|elst pizarro|hale bopp|tsuchinshan atlas|phaethon|67p|29p)\b/.test(s) ||
          /\b(?:light curves?|spectrum|photometry|reflectance|occultation|albedo|coma|jets?|rings?|rosetta|perihelion)\b/.test(s)))
        return hit("comet","对象 · "+alias+(topic?" · "+topic:""));
      return null;
    };
  }

  function degree(raw){
    return /doctor|ph\.?\s*d\b|博士/i.test(raw)?"doctor":/master|硕士|碩士|修士/i.test(raw)?"master":"unknown";
  }
  function crossrefPage(raw) {
    return root.SkyResults.crossref(raw,(row,item)=>{
      const versions=array(item.license).map(x=>x?.["content-version"]);
      const posted=item.type==="posted-content";
      const known=["journal-article","proceedings-article","dissertation","book-chapter","report","posted-content","dataset"];
      let type=known.includes(item.type)?item.type:"other";
      if(/勘误|撤稿/.test(row.kind)) type="erratum";
      else if(posted && (item.subtype==="preprint" || /research square|biorxiv|medrxiv|eartharxiv/i.test(row.journal))) {
        type="preprint";row.kind="预印本";
      } else if(item.type==="journal-article" && versions.includes("am") && !versions.includes("vor")) {
        type="accepted-manuscript";row.kind="已接收稿（待核正式版本）";
      } else if(/conference abstract|meeting abstract|abstracts? of the|epsc abstracts|egu general assembly/i.test(row.journal)) {
        type="conference-abstract";row.kind="会议摘要";
      } else if(/astronomer.s telegram|minor planet electronic circular|central bureau electronic telegram/i.test(row.journal)) {
        type="circular";row.kind="电报或通报";
      }
      row.publicationType=type;
      if(type==="dissertation") {
        row.degree=degree(array(item.degree).map(plain).join(" ")||plain(item.degree));
        row.institution=plain(item.institution?.[0]?.name);
      }
      row.language=plain(item.language);
      if(posted || type==="accepted-manuscript") row.published="";
    });
  }

  function dataCitePage(raw) {
    let data,meta;
    try {({data,meta}=JSON.parse(raw));} catch {}
    if(!Array.isArray(data)) throw new Error("DataCite 未返回可用的文献列表。");
    const rows=[];
    const names=new Map([
      ["journalarticle",["journal-article","期刊论文"]],["preprint",["preprint","预印本"]],
      ["conferencepaper",["proceedings-article","会议论文"]],["conferenceproceeding",["proceedings","会议论文集"]],
      ["dataset",["dataset","数据集"]],["dissertation",["dissertation","学位论文"]],
      ["software",["software","软件"]],["report",["report","研究报告"]],["bookchapter",["book-chapter","书籍章节"]],
      ["presentation",["presentation","会议报告"]],["poster",["poster","会议海报"]]
    ]);
    for(const entry of data) {
      const a=entry?.attributes;
      if(!a || array(a.relatedIdentifiers).some(v=>v?.relationType==="HasVersion" && /zenodo/i.test(a.publisher))) continue;
      const title=plain(array(a.titles)[0]?.title), journal=plain(a.publisher?.name)||plain(a.publisher);
      if(!title) continue;
      // Reuse the same DOI validation and URL builder as the DOI search.
      const doi=root.SkyResults.doiKey(a.doi||entry.id), arxivId=root.SkyResults.arxivDOI(doi);
      const doiUrl=root.SkyResults.doiURL(doi), arxivUrl="";
      if(!doi || arxivId) continue;
      const authors=array(a.creators).map(c=>plain(c?.name)||[plain(c?.givenName),plain(c?.familyName)].filter(Boolean).join(" ")).filter(Boolean).join(", ");
      const abstract=plain(array(a.descriptions).find(d=>d?.descriptionType==="Abstract")?.description);
      const type=plain(a.types?.resourceTypeGeneral).toLowerCase(), subtype=plain(a.types?.resourceType);
      let [publicationType,kind]=names.get(type)||["other","资料（待核）"];
      if(/^(?:erratum|corrigendum|correction|retraction)\b|^(?:勘误|更正)/i.test(title)) [publicationType,kind]=["erratum","勘误或更正"];
      else if(/\b(?:conference abstract|meeting abstract)\b/i.test(subtype)) [publicationType,kind]=["conference-abstract","会议摘要"];
      else if(/\b(?:thesis|dissertation)\b/i.test(subtype)) [publicationType,kind]=["dissertation","学位论文"];
      else if(/\bpreprint\b/i.test(subtype)) [publicationType,kind]=["preprint","预印本"];
      const extra=publicationType==="dissertation"?{degree:degree(subtype)}:{};
      const issued=array(a.dates).filter(v=>v?.dateType==="Issued").map(v=>plain(v.date).replace(/^(\d{4}-\d\d-\d\d)T\d\d:.+$/,"$1"));
      // Never use a deposit, creation, acceptance, or last-modified timestamp
      // as a publication date. Conflicting Issued dates need human review.
      const exact=[...new Set(issued.filter(dateOk))];
      const date=(exact.length===1?exact[0]:"")||issued.find(v=>/^[1-9]\d{3}(?:-(?:0[1-9]|1[0-2]))?$/.test(v))||
        (/^[1-9]\d{3}$/.test(String(a.publicationYear))?String(a.publicationYear):"");
      rows.push({source:"datacite",sources:["datacite"],title,authors,journal,date,dateLabel:date.length===4?"出版年":"发行",
        submitted:"",published:publicationType==="preprint"?"":date,updated:"",doi,arxivId,abstract,kind,publicationType,
        ...extra,language:plain(a.language),url:doiUrl,doiUrl,arxivUrl,journalRef:"",localId:""});
    }
    const total=Number.isSafeInteger(meta?.total)&&meta.total>=0?meta.total:data.length;
    return {total,rows,scanned:data.length};
  }

  function parse(task,raw,keywords=presets) {
    if (!sources.includes(task?.source)) throw new Error("请选择可用的文献来源。");
    const page=task.source==="arxiv"?root.SkyResults.arxiv(raw):
      task.source==="crossref"?crossrefPage(raw):dataCitePage(raw);
    const classify=classifier(normalize(keywords)), rows=[],updated=[],undated=[];
    const scanned=page.scanned??page.rows.length;
    const inside=date=>dateOk(date) && task.start<=date && date<=task.end;
    for (const item of page.rows) {
      const relevance=classify(item);
      if(!relevance) continue;
      const datePrecision=dateOk(item.date)?"day":item.date.length===7?"month":item.date.length===4?"year":"unknown";
      const publicationType=item.publicationType||(/勘误/.test(item.kind)?"erratum":"preprint");
      const row={...item,...relevance,datePrecision,publicationType};
      if(inside(row.date)) rows.push(row);
      else if(row.source==="arxiv" && row.date<task.start && datePrecision==="day" && inside(row.updated)) updated.push(row);
      else if(datePrecision!=="day" && (!row.date || (row.date>=task.start.slice(0,row.date.length) && row.date<=task.end.slice(0,row.date.length)))) undated.push(row);
    }
    // Pages are counted against provider hits, never against survivors of the
    // local filter. Last-updated queries are sorted newest first.
    const exhausted=task.revision && page.rows.some(r=>dateOk(r.updated)&&r.updated<task.start);
    const more=!exhausted && page.total>task.page*task.size;
    let next=null;
    if(more && scanned>0 && task.page<task.maxPages) {
      const url=new URL(task.url), p=task.page+1;
      if(task.source==="datacite") url.searchParams.set("page[number]",String(p));
      else url.searchParams.set(task.source==="arxiv"?"start":"offset",String((p-1)*task.size));
      next={...task,page:p,url:url.href,id:task.source+"-"+task.group+"-"+p};
    }
    return {rows,updated,undated,total:page.total,scanned,excluded:scanned-rows.length-updated.length-undated.length,
      next,truncated:more&&!next};
  }
  root.SkyWeeklyEngine=Object.freeze({weekOf,lastWeek,normalize,plan,parse});
  if(typeof module==="object" && module.exports) module.exports=root.SkyWeeklyEngine;
})(typeof window!=="undefined"?window:globalThis);
