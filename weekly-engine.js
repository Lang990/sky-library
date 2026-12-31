// SPDX-License-Identifier: MIT
// Query planning, relevance, and date classification only. The caller owns
// network access, progress, duplicate matching and the user's local choices.
(function (root) {
  "use strict";
  const presets = root.SkyWeeklyPresets;
  const sources = ["arxiv","crossref","datacite"];
  const providers=[...sources,"mpec","cbet","atel","lunarweb","theses"];
  const moduleFor=s=>["mpec","cbet","atel"].includes(s)?root.SkyNotices:
    ["lunarweb","theses"].includes(s)?root.SkySpecial:null;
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
  function plan({start,end,keywords=presets,sources:allowed=providers,maxPages=0,customOnly=false}={}) {
    if(!dateOk(start)||!dateOk(end)||start>end) throw new Error("请选择有效的检索日期。");
    if(!Number.isInteger(maxPages)||maxPages<0||maxPages>10) throw new Error("请选择自动分页或每组 1 到 10 页。");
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
        if(group.length && (group.length>=limit || build([...group,term]).length>(source==="arxiv"?1900:3500))) {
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
    // Small physical pages keep large DataCite descriptions from stalling a
    // whole group. Restored jobs retain the size encoded in their own URL.
    const dcSize=20;
    const dc=(terms,titlesOnly=false)=>{
      const options=terms.map(s=>'"'+s+'"').join(" OR ");
      const match=titlesOnly?"titles.title:("+options+")":"(titles.title:("+options+") OR descriptions.description:("+options+"))";
      // Registration is only a discovery signal. Never assign its date to a paper.
      const when="(dates.date:["+start+" TO "+end+"] OR created:["+start+"T00:00:00Z TO "+end+"T23:59:59.999Z])";
      return fields("https://api.datacite.org/dois",{query:match+" AND "+when,"page[size]":dcSize,"page[number]":1});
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
      batch("datacite",label,reduced,dc,dcSize,45);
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
    // A print issue can precede the online publication date. Search the
    // online window independently and still require a precise date locally.
    if(!customOnly && astro){
      for(const [group,term] of [["categories","comet"],["categories","comets"],
          ["categories","cometary"],["categories","Centaur"],["lunar","lunar impact flash"]]){
        if(!includes(group,term))continue;
        const url=fields("https://api.crossref.org/works",{"query.title":term,
          filter:"from-online-pub-date:"+start+",until-online-pub-date:"+end,rows:24,offset:0});
        add("crossref","在线出版 · "+term,url,24);
      }
      // Mission and diagnostic studies may only mention comets in the
      // abstract. Avoid limiting these two fields of research to titles.
      for(const [group,term] of [["categories","Comet Interceptor"],["topics","cometary coma"]]){
        if(includes(group,term)&&kw.categories.length)add("crossref","任务与彗发 · "+term,
          fields("https://api.crossref.org/works",{query:'"'+term+'"',
            filter:"from-online-pub-date:"+start+",until-online-pub-date:"+end,rows:24,offset:0}),24);
      }
      // A title-only pass prevents broad description hits from crowding
      // out small-body studies. Do not add any terms the reader removed.
      const focus=["Centaur","Centaurs","active asteroid","dark comet","dark comets",
        "main-belt comet","active asteroids","asteroid activity","Oort cloud","彗星","主带彗星"]
        .filter(t=>includes("categories",t));
      if(focus.length)add("datacite","小天体题名补查",dc(focus,true),dcSize);
    }
    // An older v1 revised last week must stay out of the new-paper list.
    if(astro || kw.custom.length) {
      const anchors=["comet","comets","cometary","active asteroid","Oort cloud","interstellar object","Centaur"].filter(t=>includes("categories",t));
      const moon=["lunar impact flash","lunar impact flashes","NELIOTA","LUMIO"].filter(t=>includes("lunar",t));
      const update=[...anchors,...moon,...kw.custom.slice(0,5)];
      if(update.length && ax(aq(update),true).length<=3500) add("arxiv","近期修订核对",ax(aq(update),true),80,true);
    }
    if(!customOnly && astro) for(const mod of [root.SkyNotices,root.SkySpecial]) {
      if(mod) tasks.push(...mod.plan({start,end,keywords:kw,sources:allowed,maxPages}).filter(t=>enabled(t.source)));
    }
    return tasks;
  }

  // Some journal papers are uploaded to arXiv after publication. Only use
  // those later submissions as DOI hints, never as events of the earlier week.
  function laterTask(run,now=new Date()){
    const {week,keywords,options}=run, sources=options?.sources;
    if(!week||!keywords||options?.customOnly||!sources?.includes("crossref")||
        !sources.includes("arxiv")||!dateOk(week.end))return;
    const end=dayStamp(week.end), until=Math.min(end+14*day,dayStamp(now));
    if(until<=end)return;
    const group="later-v1", series="arxiv-"+group;
    if([...run.done,...run.pending,...(run.deferred||[])].some(t=>t.id.startsWith(series+"-")))return;
    // Reuse the exact enabled anchors and exclusions for this saved run.
    const base=plan({...week,keywords,sources:["arxiv"],maxPages:options.maxPages}).find(t=>t.revision);
    if(!base)return;
    const url=new URL(base.url), q=url.searchParams;
    const range=compactDate(iso(end+day))+"0000 TO "+compactDate(iso(until))+"2359";
    q.set("search_query","("+q.get("search_query")+") AND submittedDate:["+range+"]");
    q.set("sortBy","submittedDate");
    if(url.href.length>3500)return;
    return {...base,group,series,id:series+"-1",revision:false,laterUntil:iso(until),
      label:"后发预印本 · 仅核对当周期刊 DOI",url:url.href};
  }

  // Use exact words and phrases, not word fragments such as "thermometer"
  // or "centauri". Keep substring matching for scripts without word spaces.
  function matcher(items) {
    const terms=items.map(term=>[term,hasCJK(term),hasCJK(term)?key(term):tokens(term)]);
    return (s,words)=>terms.find(([,asian,value])=>value.trim() && (asian?s:words).includes(value))?.[0] || "";
  }
  // Source descriptions and linked works can mention "comets" even when the
  // record itself is about an ordinary asteroid or an unrelated star system.
  // Keep the full metadata on the row, but don't use these sections as evidence.
  function subjectText(row) {
    let body=(row.abstract||"").split(/\b(?:related (?:outputs|publications|datasets|works)|other works by the author|bibliography)\s*[:：]/i,1)[0];
    if(/^MPEC\b/i.test(row.title)||row.source==="mpec")
      body=body.replace(/(?:the )?minor planet electronic circulars contain information on [^.]*\./gi,"");
    return (row.title+" "+body).normalize("NFKC");
  }
  // Remove only incidental uses. An independent comet or exocomet observation
  // in the same work must still be able to match the user's terms.
  function cometEvidence(raw) {
    let text=raw.replace(/\bcomet(?:ary)?(?:[- ](?:like|shaped))? (?:disclinations?|nematic defects?)\b/gi," ")
      .replace(/\bno (?:catalogu?ed|known|listed) asteroids? or comets?\b/gi," ");
    if(/\b(?:exoplanets?|disintegrating planets?|evaporating planets?)\b/i.test(raw))
      text=text.replace(/\bcomet[-‐–−‑— ]like (?:dust )?tails?\b/gi," ");
    return text;
  }
  function classifier(kw) {
    const find=Object.fromEntries(Object.entries(kw).map(([k,v])=>[k,matcher(v)]));
    const customClasses=matcher(kw.categories.filter(s=>!presets.categories.includes(s)));
    const customLunar=matcher(kw.lunar.filter(s=>!presets.lunar.includes(s)));
    const general=kw.categories.some(s=>/^(?:comets?|cometary|彗星)$/i.test(s));
    const activity=kw.categories.some(s=>/asteroid|小行星/.test(s));
    const generalFlash=kw.lunar.some(s=>/^(?:lunar impact flashes|lunar impact flash|impact flashes?|月闪|月閃)$/i.test(s));
    return row=>{
      const raw=subjectText(row);
      let s=key(raw), words=tokens(s);
      if(find.exclude(s,words)) return null;
      const custom=find.custom(s,words);
      const hit=(topic,term,simulation=false)=>({topic,simulation,reason:term});
      const lunar=find.lunar(s,words), sim=find.simulation(s,words);
      const moon=/\b(?:lunar|moon|lunation|cislunar|lcross|smart 1|kaguya)\b|月球|月面|月表|月の|月探査機/.test(s);
      const impact=/\b(?:meteoroids?|meteoric|meteors?|meteorites?|impacts?|impacted|impacting|impactors?|leonids?|meteor shower|hypervelocity)\b|撞击|撞擊|碰撞|衝突|インパクト|撞月/.test(s);
      const project=/\b(?:neliota|pynaple|lumio (?:mission|cubesat|cam)|lunar meteoroid impacts? observer|twin impact lunar telescope|lunar flash investigation|lunar impact observatory|lcross lunar impactor mission|taiwan university lunar investigation project)\b/.test(s) ||
        /\bslio\b/.test(s)&&/\b(?:sharjah|lunar|moon|meteoroids?)\b/.test(s);
      const lunarMission=/\blumio\b/.test(s) && /\b(?:orbit|cubesat|radio science|mission|trajectory|spacecraft|satellite)\b/.test(s) ||
        /(?:equuleus.*delphinus|delphinus.*equuleus|月探査機搭載カメラ.*delphinus)/.test(s);
      const flash=/\b(?:flashes|flash|luminous efficiency|impact luminosity|impact light|light emission|optical emission|radiative efficiency|impact luminosities)\b|闪光|閃光|闪焰|閃焰|发光|發光|発光|フラッシュ|せん光|亮闪/.test(s);
      const lab=impact && flash && !/\b(?:jupiter|jovian|venus|martian)\b/.test(s) &&
        /\b(?:regolith simulant|hypervelocity|laboratory|experimental|hydrocode|impact experiments?|modeling|modelling)\b|超高速|衝突閃光/.test(s);
      // A number of conference catalogues provide only a title. Recognise
      // observation programmes without matching every lunar crater or melt.
      const moonWatch=moon && /\b(?:lunar impacts? (?:observations?|detections?|blasts?|events?|during eclipses)|observations? of (?:the )?lunar impacts?|bright lunar impacts?|lunar leonids|lunar meteoritic phenomena|meteoroids? impact the moon|meteoritic flashes on the moon|light flashes on the moon)\b/.test(s);
      const moonEvent=moon && impact && /\b(?:lunar impacts?|impact on the moon)\b/.test(s) &&
        /\b(?:optical|photometric|meteor shower|meteoroid stream|meteoroids?|upper stage|observation timelines?|spacecraft|lcross|smart 1|kaguya)\b/.test(s) &&
        !/\b(?:melts?|basins?|breccias?|stratigraphy)\b/.test(s);
      const cnFlash=/月闪|月閃|月面閃光|月面闪光|月面衝突せん光|流星[体體]撞月|月[球面表](?:撞[击擊]|碰撞)(?:瞬[变變]|火球)|月[球面表]短[暂暫][发發]光/.test(s);
      if (lunar && (project || lunarMission || customLunar(s,words) || cnFlash || moonWatch || moonEvent || /ay çarpma parlam/.test(s) ||
          (moon && flash && (impact || /\b(?:lunar|moon) flash(?:es)?\b/.test(s))) ||
          (moon && impact && /\b(?:lunar impact monitoring|monitoring lunar impacts|meteoroid impacts? on the moon|lunar meteoroid impacts?|lunar meteors?|fresh (?:lunar )?impact craters?)\b/.test(s)) ||
          (moon && /\b(?:lumio|equuleus)\b/.test(s)) || lab) ||
          (generalFlash && ((moon && impact && flash)||lunarMission||cnFlash||project))) {
        return hit("lunar","月闪 · "+(lunar||(lunarMission?"月闪任务":"月面撞击发光"))+(sim?" · "+sim:""),!!sim);
      }
      // Explicitly added words can describe any discipline. Astronomy-only
      // contextual filters apply below, never to the user's own subject.
      if(custom) return hit("custom","自定义 · "+custom);
      const evidence=cometEvidence(raw);
      if(evidence!==raw) {s=key(evidence);words=tokens(s);}
      const category=find.categories(s,words), topic=find.topics(s,words);
      const alias=find.aliases(s,words);
      const provisional=/\b(?:18|19|20)\d\d\s*[A-HJ-Y][A-HJ-Z]\s*\d{0,3}\b/.test(raw);
      const numbered=/\(\d{3,7}\)\s*(?:\d{4}|[A-Z][a-z]+)/.test(raw);
      const centaurContext=provisional || numbered ||
        /\b(?:centaur (?:activity|rings?|coma|region|nuclei|environment|population|impacts?|emitted dust|\d{3,7})|(?:binary|active) centaurs?|(?:population|dynamics|light curves?|colors|colours|origin|observations?) of (?:known |the )?centaurs?|pan starrs1?|kbo[s]?|jwst|jupiter|stellar occultation|water ice|interplanetary dust|regolith|transneptunian objects?|dynamical classes|source inclinations?|wide field surveys|surface transformation)\b/.test(s) ||
        /\bcentaurs?\b/.test(s)&&/\b(?:outbursts?|coma|tracklets?|occultations?|observational campaigns?|light curves?|orbital inclinations?|k2 measurements|subaru)\b/.test(s) ||
        /\b(?:tno|tnos|trojans|chiron|chariklo|echeclus|giant planets?|high inclination|uranus|neptune|saturn crossing|dynamical evolution|minor planets?|planetesimals?|astrometr(?:y|ic)|stellar occultations?|geometric albedo|transneptunian|scattered disk|ring systems?)\b/.test(s);
      const designation=/(?:^|[^\p{L}\p{N}])(?:[cdpxai]\/\s*(?:[12]\d{3})\s*[a-z]\d{1,3}|\d{1,4}[pi]\/\s*[\p{L}’‘ʻ']|\d{1,4}p\b(?=\s+(?:dust|nucleus|coma|jets?|outbursts?|activity)))/iu.test(raw);
      const astro=designation || row.source==="mpec" || row.source==="cbet" || /\b(?:comets|exocomets?|asteroids?|meteoroids?|kuiper belt|planetary|solar system|small bodies|trans neptunian|oort cloud|heliocentric|interstellar|aphelion|perihelion|orbital|orbits?|outgassing|dust tails?|rosetta mission|centaur object|sublimation)\b|彗星|小行星|太阳系|太陽系/i.test(s);
      if (customClasses(s,words)) return hit("comet","类别 · "+customClasses(s,words));
      // Muscular dystrophy subtypes, e.g. "2I/R9", resemble interstellar
      // designations. Require an independent astronomical signal in clinical text.
      const clinical=/\b(?:muscular dystroph(?:y|ies)|lgmd\w*|placebo controlled|randomi[sz]ed double blind|patients? with|dose escalation|treatment arms?|genetic disorders?|comet assays?)\b|肌营养不良|肌營養不良|安慰剂|安慰劑/.test(s);
      const ambiguousType=/\b\d+i\s*\/\s*[a-z]\d+\b/i.test(raw);
      if((clinical||ambiguousType) && !/\b(?:cometary nuclei|cometary dust|interstellar (?:comets?|objects?)|asteroids?|oort cloud|solar system|perihelion|exocomets?|outgassing|heliocentric|astrometry|orbital elements)\b|太阳系|太陽系|星际天体|星際天體/.test(s)) return null;
      if(/\b(?:threat intelligence|cybersecurity|malware analysis)\b/i.test(row.title) &&
         !/\b(?:astrometry|heliocentric|perihelion|outgassing|photometry|cometary|orbital elements)\b/.test(s)) return null;
      if(!designation && !numbered && !provisional) {
        if(/\b(?:cellular oxygen metabolism|f actin|filopodia|microtubules?|clonal observation from methylation|comet assay|comet metric|comet scores?|genotoxicity|comet tail (?:artifact|artefact)|double comet conjecture|gilbreath triangle|graph polynomials|prime partitions|comet growing full body|cometary (?:globules?|nebulae?|h ii|hii))\b/.test(s)) return null;
        if(/\b(?:mythology|greek myth|short story|mount pelion|roman literature)\b/.test(s) && /\b(?:chiron|phaethon|centaurs?)\b/.test(s))return null;
        if(!category && /\b(?:occurrence download|bycatch|tropicbirds?|phaethon (?:rubricauda|aethereus|lepturus)|seneca|mythology|chiron (?:echelle )?spectrograph|spectrograph chiron|kerr black holes?|atomic number|copper cu)\b/.test(s))return null;
        if(alias && !category && /\bCHIRON\b/.test(raw) && !/\b(?:centaur|asteroid|comet|2060)\b/.test(s))return null;
      }
      if (!astro && (/\b(?:cometary (?:globules?|nebulae?|h ii|hii|clouds?)|comet tails? (?:artifact|artefact)|comet scores?|llms?|translation|comet assay|assays?|ultrasound|lymphocytes?|protein|genotoxicity)\b/.test(s) ||
          (/\bCOMET\b/.test(raw) && !/\b(?:dust|tails?|nucleus|coma|jets?|ice|plasma|photometry|mission|activity|outbursts?|fragmentation)\b/.test(s)))) return null;
      if (category && (!/^(?:centaur|centaurs|jfc)$/i.test(category) || astro || centaurContext)) {
        return hit("comet","类别 · "+category+(topic?" · "+topic:""));
      }
      if(/^centaurs?$/i.test(category) && !row.abstract && /\bcentaurs?\b/i.test(row.title) &&
        !/\b(?:greek|myths?|mythical|fiction|fantasy|literature|zodiac|constellation|chess|rocket|launch vehicle|blood|assay|ai|machine learning|robot|patients?)\b/.test(s))
        return {...hit("comet","类别 · "+category),contextReview:"题名含 Centaur，缺少摘要和明确天文语境，请确认是否为半人马小天体。"};
      if (general && designation) return hit("comet","天体编号");
      if (activity && (/\b(?:asteroids?|minor planets?|near earth objects?|neos?)\b/.test(s)||provisional||numbered) &&
          (/\b(?:dust tails?|mass shedding|outgassing|dust emission|dust activity|(?:non ?gravitational|transverse) accelerations?|comae)\b/.test(s) ||
           /\b(?:(?:active |activity (?:of|on|in|from) (?:the |an? )?)(?:(?:main belt|near earth) )?(?:asteroids?|minor planets?)|asteroids? (?:showing|exhibiting|displaying|for) activity)\b/.test(s)))
        return hit("comet","小行星活动");
      if (alias && (astro || provisional || numbered || /\b(?:churyumov gerasimenko|oumuamua|chariklo|echeclus|elst pizarro|hale bopp|tsuchinshan atlas|67p)\b/.test(s) ||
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
      const versions=[...array(item.license),...array(item.link)].map(x=>plain(x?.["content-version"]).toLowerCase());
      const posted=item.type==="posted-content";
      const known=["journal-article","proceedings-article","dissertation","book-chapter","report","posted-content","dataset"];
      let type=known.includes(item.type)?item.type:"other";
      if(/勘误|撤稿/.test(row.kind)) type="erratum";
      else if(posted && (item.subtype==="preprint" || /research square|biorxiv|medrxiv|eartharxiv/i.test(row.journal))) {
        type="preprint";row.kind="预印本";
      } else if(item.type==="journal-article" && (item.subtype==="accepted-manuscript"||
        versions.includes("am")&&!versions.includes("vor"))) {
        type="accepted-manuscript";row.kind="已接收稿（待核正式版本）";
      } else if(/conference abstract|meeting abstract|abstracts? of the|epsc abstracts|egu general assembly|会议摘要|會議摘要/i.test(row.journal)) {
        type="conference-abstract";row.kind="会议摘要";
      } else if(/^10\.48377\/mpec\//i.test(row.doi) || /astronomer.s telegram|minor planet electronic circular|central bureau electronic telegram|^(?:ATel|MPEC|CBET)\b|天文电报|天文電報/i.test(row.journal)) {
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

  function dataCitePage(raw,task) {
    let data,meta,links;
    try {({data,meta,links}=JSON.parse(raw));} catch {}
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
      if(!a) continue;
      const title=plain(array(a.titles)[0]?.title), journal=plain(a.publisher?.name)||plain(a.publisher);
      const relations=array(a.relatedIdentifiers);
      if(!title || relations.some(v=>v?.relationType==="HasVersion" && /zenodo/i.test(journal))) continue;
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
      const related=types=>[...new Set(relations.filter(v=>types.includes(v?.relationType))
        .map(v=>root.SkyResults.doiKey(v.relatedIdentifier)).filter(ref=>ref&&ref!==doi))];
      // A concept DOI supports version matching but is not itself a new
      // publication. References, citations and supplements are independent.
      const concepts=related(["IsVersionOf"]);
      if(concepts.length===1) extra.conceptDoi=concepts[0];
      const versions=related(["IsIdenticalTo","IsPreprintOf","HasPreprint"]);
      if(versions.length) extra.versionDois=versions;
      const corrects=related(["IsCorrectionOf"]);
      if(corrects.length===1) {
        extra.correctsDoi=corrects[0];
        [publicationType,kind]=["erratum","勘误或更正"];
      }
      if(plain(a.version)) extra.version=plain(a.version);
      if(/^10\.48377\/mpec\//i.test(doi)) [publicationType,kind]=["circular","小行星电子通报"];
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
    const offset=task.offset??(task.page-1)*(task.baseSize||task.size);
    const known=Number.isSafeInteger(meta?.total)&&meta.total>=0;
    if(!data.length&&!known)throw Error("DataCite 返回空页且未给出有效总数。");
    // links.next is a coverage hint, never a request destination. Regenerate
    // the offset from the trusted query, including in split thesis searches.
    const pages=Number.isSafeInteger(meta?.totalPages)&&meta.totalPages>0&&meta.totalPages<=Number.MAX_SAFE_INTEGER/task.size?
      meta.totalPages:0;
    const minimum=Math.max(pages>1?(pages-1)*task.size+1:0,links?.next?offset+task.size+1:0,data.length?offset+data.length:0);
    const total=Math.max(known?meta.total:0,minimum);
    const warning=!known?"DataCite 未提供总数，按分页提示追查，覆盖范围待核。":
      minimum>meta.total?"DataCite 总数与分页提示不符，已按返回范围追查。":"";
    // Compare the unfiltered DOI set. This catches repeated pages even if
    // all hits were filtered out, returned in a different order, or resumed.
    const ids=data.map(x=>root.SkyResults.doiKey(x?.id||x?.attributes?.doi));
    const pageIds=ids.length&&ids.every(Boolean)?ids.sort().join("\n"):"";
    return {total,rows,scanned:data.length,warning,pageIds,estimatedTotal:!known||!!warning};
  }

  // A logical page keeps its original offset even after multiple size reductions.
  // DataCite has page numbers, so each child size must divide the parent exactly.
  function sliceTask(task,offset,size,page) {
    const source=task.api||task.source, base=task.baseSize||task.size;
    const u=new URL(task.url), params=u.searchParams;
    if(source==="datacite"){
      params.set("page[size]",size);params.set("page[number]",1+offset/size);
    }else{
      params.set(source==="arxiv"?"max_results":"rows",size);
      params.set(source==="arxiv"?"start":"offset",offset);
    }
    const prefix=task.series||task.source+"-"+task.group;
    const child={...task,page,baseSize:base,size,offset,url:u.href,
      id:prefix+"-"+page+(size===base?"":"-at"+offset+"x"+size)};
    delete child.error;
    return child;
  }
  function split(task) {
    if(!sources.includes(task.api||task.source)||!Number.isInteger(task.size)||task.size<=1||task.size>100)return [];
    const offset=task.offset??(task.page-1)*task.size;
    let size=Math.floor(task.size/2);
    while(task.size%size!==0)size--;
    return Array.from({length:task.size/size},(_,i)=>sliceTask(task,offset+i*size,size,task.page));
  }
  function remainder(task,scanned,expected) {
    if(!["crossref","arxiv"].includes(task.api||task.source)||!Number.isInteger(scanned)||
       scanned<=0||scanned>=expected||expected>task.size)return null;
    const start=task.offset??(task.page-1)*(task.baseSize||task.size);
    return sliceTask(task,start+scanned,expected-scanned,task.page);
  }
  function pageBudget(task){
    if(task.maxPages)return task.maxPages;
    // Preserve the previous 12 x 50 (12 x 24 for dissertations) record
    // window even when network requests are deliberately made smaller.
    const size=task.baseSize||task.size;
    if((task.api||task.source)==="datacite"){
      if(task.api==="datacite"&&size===12)return 24;
      if(!task.api&&size===20)return 30;
    }
    return 12;
  }
  function pagination(task,{total,scanned,exhausted=false}){
    const base=task.baseSize||task.size, boundary=task.page*base;
    if(exhausted)return {next:null,truncated:false};
    // Never silently jump past an empty response when the provider promises hits.
    if(!scanned && (task.offset??boundary-base)<total)
      throw Object.assign(Error("来源返回空页，仍有未读结果，请重试。"),{reportedTotal:total});
    // A falling total must not drop a previously advertised last page.
    if(Math.max(total,task.expectedTotal||0)<=boundary)return {next:null,truncated:false};
    const next=sliceTask(task,boundary,base,task.page+1);
    if((task.api||task.source)==="crossref" && boundary>=10000)
      return {next:null,truncated:true,warning:"已到 Crossref 偏移上限，请缩小检索范围。"};
    const budget=pageBudget(task),limit=task.stopAt||budget;
    return task.page<limit?{next,truncated:false}:
      {next:null,truncated:true,deferred:{...next,stopAt:limit+budget}};
  }
  function parse(task,raw,keywords=presets) {
    const mod=moduleFor(task?.source);
    if(mod)return mod.parse(task,raw,keywords);
    if (!sources.includes(task?.source)) throw new Error("请选择可用的文献来源。");
    const page=task.source==="arxiv"?root.SkyResults.arxiv(raw):
      task.source==="crossref"?crossrefPage(raw):dataCitePage(raw,task);
    const terms=normalize(keywords),classify=classifier(terms), excludes=matcher(terms.exclude);
    const rows=[],updated=[],undated=[],later=[];
    const scanned=page.scanned??page.rows.length;
    const rejected={metadata:Math.max(0,scanned-page.rows.length),excluded:0,topic:0,date:0,doi:0,later:0};
    const inside=date=>dateOk(date) && task.start<=date && date<=task.end;
    for (const item of page.rows) {
      if(task.checkDoi && item.doi!==task.checkDoi){rejected.doi++;continue;}
      const relevance=classify(item)||(task.checkDoi && task.relevance);
      if(!relevance) {
        const subject=key(subjectText(item));
        rejected[excludes(subject,tokens(subject))?"excluded":"topic"]++;
        continue;
      }
      const datePrecision=dateOk(item.date)?"day":item.date.length===7?"month":item.date.length===4?"year":"unknown";
      const publicationType=item.publicationType||(/勘误/.test(item.kind)?"erratum":"preprint");
      const row={...item,...relevance,datePrecision,publicationType};
      if(task.laterUntil){
        if(row.source==="arxiv"&&datePrecision==="day"&&row.date>task.end&&
           row.date<=task.laterUntil&&row.doi&&publicationType!=="erratum"){later.push(row);rejected.later++;}
        else rejected.date++;
        continue;
      }
      if(task.laterId){
        if(!task.checkDoi||row.source!=="crossref"||publicationType!=="journal-article"||
            !inside(row.date)||row.arxivId&&row.arxivId!==task.laterId){rejected.doi++;continue;}
        row.arxivId=task.laterId;
        row.arxivUrl=root.SkyResults.arxivURL(task.laterId);
        row.reason+=" · 后发预印本 DOI 核对";
      }
      if(inside(row.date)) rows.push(row);
      else if(row.source==="arxiv" && row.date<task.start && datePrecision==="day" && inside(row.updated)) updated.push(row);
      else if(datePrecision!=="day" && (!row.date || (row.date>=task.start.slice(0,row.date.length) && row.date<=task.end.slice(0,row.date.length)))) undated.push(row);
      else rejected.date++;
    }
    // Pages are counted against provider hits, never against survivors of the
    // local filter. Last-updated queries are sorted newest first.
    const exhausted=task.revision && page.rows.some(r=>dateOk(r.updated)&&r.updated<task.start);
    return {rows,updated,undated,later,total:page.total,scanned,exhausted,rejected,excluded:scanned-rows.length-updated.length-undated.length,
      ...(page.pageIds?{pageIds:page.pageIds}:{}),
      ...(page.warning?{warning:page.warning,estimatedTotal:page.estimatedTotal}:{}),
      ...(task.checkDoi&&!page.rows.some(r=>r.doi===task.checkDoi)?{warning:"未查到该 DOI 的出版元数据，请核对期刊页。"}:{}),
      ...pagination(task,{total:page.total,scanned,exhausted})};
  }
  const classify=(row,keywords=presets)=>classifier(normalize(keywords))(row);
  function abstractOnly(row,keywords=presets){
    if(!row.abstract||!sources.includes(row.source)||row.topic==="custom")return false;
    const check=classifier(normalize(keywords));
    return !!check(row)&&!check({...row,abstract:""});
  }
  // Ambiguous contexts are retained for individual review. Never silently
  // lose an interdisciplinary hit or select it in a bulk import.
  function reviewReason(row,keywords=presets){
    if(row.contextReview)return row.contextReview;
    if(row.topic!=="comet"||!sources.includes(row.source))return "";
    const body=subjectText(row), text=key(body), title=key(row.title);
    if(/\bfilenames?\b/i.test(body)&&/\b[^\s()]*comet[^\s()]*\.(?:epub|mobi|azw3?)\b/i.test(body))
      return "关键词出现在电子书文件名中，请核对是否有天文学研究内容。";
    if(!abstractOnly(row,keywords))return "";
    if(/\b(?:artist|author|illustrator|cartoonist|pseudonym)\b.{0,40}\b(?:dr )?comet\b/i.test(text)&&
        /\b(?:aka|comic|pen name|pseudonym)\b/.test(text))
      return "Comet 可能是作者名或艺名。";
    if(/\b(?:SMARTS[\s/]+CHIRON|CHIRON\s+(?:FITS|spectr\w+|radial velocities))\b/.test(body)
        &&!/\b(?:2060|95p|centaurs?|asteroids?|comets?|cometary)\b/.test(text))
      return "CHIRON 可能指光谱仪，请确认研究对象是否为凯龙。";
    if(/\b(?:cometary activity|dust production|cometary nuclei|cometary coma|cometary outbursts|cometary gas|outgassing|heliocentric distance|perihelion|stellar occultations?|non gravitational acceleration)\b/.test(text))return "";
    if(/\bcomet\b/.test(text)&&/\b(?:experiment tracking|training runs?|failed trainings?|mlflow|clearml|weights and biases)\b/.test(text))
      return "Comet 可能指实验跟踪软件，请核对是否包含天文观测。";
    if(/\bcometary style\b/.test(text)||/\bcomet rain\b/.test(text)&&/\b(?:fermi paradox|great filter|universe)\b/.test(title))
      return "摘要中的彗星可能只是类比或推演，请核对直接研究证据。";
    if(/\b(?:ufo group|religious movements?|collective suicide|biblical prophecy|religious beliefs?|archaeology|archaeological|ancient monument)\b/.test(text))
      return "文中可能仅将彗星作为历史或文化背景。";
    if(/\b(?:sungrazing|sun grazing)\b/.test(text)&&!/\b(?:comets?|cometary|kreutz|sungrazers?)\b/.test(text))
      return "掠日轨道也可能属于非彗星天体，请核对天体类型。";
    if(/\b(?:cosmological model|cosmic model|cosmic (?:\w+ )?framework|cosmology|unified field|whole universe|medicine|metaphysics|pyramids?|algebraic domains|metabolic)\b/.test(title)||
       /\b(?:asteroids and or comets|analogy with comets)\b/.test(text))
      return "摘要提及彗星或其储库，可能仅作背景、类比或举例。";
    return "";
  }
  root.SkyWeeklyEngine=Object.freeze({weekOf,lastWeek,normalize,plan,parse,crossrefPage,classify,abstractOnly,reviewReason,split,remainder,pagination,pageBudget,laterTask,moduleFor,providers:Object.freeze(providers)});
  if(typeof module==="object" && module.exports) module.exports=root.SkyWeeklyEngine;
})(typeof window!=="undefined"?window:globalThis);
