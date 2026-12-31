// SPDX-License-Identifier: MIT
// Pure read-time corrections and user-initiated research checks. No network on load.
(function(g){
  "use strict";
  const R=g.SkyResults;
  const normalized=s=>String(s||"").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
  // Verified against publisher records and the Crossref published-online field.
  // Only enrich matching records. Never change the frozen public feed or stable IDs.
  const evidence=[
    ["10.3847/2041-8213/ae61b3","2026-05-14","The Astrophysical Journal Letters","2603.10350"],
    ["10.1093/pasj/psaf126","2025-12-17","Publications of the Astronomical Society of Japan","2601.05412"],
    ["10.1038/s41598-025-29033-y","2025-12-07","Scientific Reports","2511.11814"],
    ["10.3847/psj/ade990","2025-07-31","The Planetary Science Journal","2507.00753"],
    ["10.1186/s40623-025-02219-4","2025-06-18","Earth, Planets and Space","2505.12850"]
  ];
  const formal=(w,doi,date,journal)=>({
    ...w,doi,journal,status:"正式发表",publicationType:"journal-article",
    currentPublicationMetadata:{...w.currentPublicationMetadata,published:{date,precision:"day",source:"Crossref · 在线出版"}},
    links:{...w.links,doi:R.doiURL(doi)}
  });
  let original;
  function apply(part) {
    if(part==="catalog" && g.SKY_CATALOG){
      const base=g.SKY_CATALOG, years={...base.coverage?.years};
      original=base;
      const next=new Map();
      for(const w of base.works)for(const e of w.events)if(e.source==="comet"&&e.index>=0)
        next.set(e.week,Math.max(next.get(e.week)||0,e.index+1));
      let extra=0;
      const works=base.works.map(w=>{
        const proof=evidence.find(a=>a[0]===w.doi?.toLowerCase()&&a[3]===R.arxivKey(w.arxivId));
        if(!proof||w.events.some(e=>e.role==="formal")||!["preprint","accepted-manuscript"].includes(w.publicationType))return w;
        const [doi,date,journal,arxivId]=proof;
        const week=g.SkyWeeklyEngine.weekOf(date).id;
        const event={role:"formal",date,kind:"正式发表",doi,arxivId,source:"comet",week,index:-1};
        const events=w.events.slice();
        const pos=events.findIndex(e=>e.date===date&&e.role==="unknown");
        if(pos>=0) events[pos]={...events[pos],...event,index:events[pos].index};
        else {
          const year=week.slice(0,4);
          if(years[year]&&!events.some(e=>e.week===week)){
            const old=years[year];
            years[year]={...old,cards:old.cards+1,empty:old.empty?.filter(id=>id!==week)};
          }
          event.index=next.get(week)||0;next.set(week,event.index+1);events.push(event);extra++;
        }
        return {...formal(w,doi,date,journal),events};
      });
      g.SKY_CATALOG={...base,works,coverage:{...base.coverage,years},eventCount:base.eventCount+extra};
    }
    if(part!=="reports"||!g.COMET_REPORTS)return;
    const weeks=g.COMET_REPORTS.slice();
    for(const [doi,date,journal,arxivId] of evidence){
      const week=g.SkyWeeklyEngine.weekOf(date).id, i=weeks.findIndex(w=>w.id===week);
      if(i<0)continue;
      const target=weeks[i], cards=target.articles.slice();
      const pos=cards.findIndex(a=>R.doiKey(a.doi)===doi||R.arxivKey(a.arxivId)===arxivId);
      const old=pos>=0?cards[pos]:weeks.find(w=>w.articles.some(a=>R.arxivKey(a.arxivId)===arxivId))?.articles.find(a=>R.arxivKey(a.arxivId)===arxivId);
      if(!old || old.weekEvents?.some(e=>e.kind==="formal") || (pos>=0 && old.publicationType==="journal-article"))continue;
      if(pos<0&&weeks.some(w=>w.articles.some(a=>R.doiKey(a.doi)===doi&&a.publicationType==="journal-article")))continue;
      const event={date,kind:"formal",type:"正式发表",doi,arxivId,source:"Crossref · 在线出版",precision:"day"};
      const add=arr=>[...(arr||[]).filter(e=>!(e.date===date&&["formal","unknown"].includes(e.kind))),event];
      const card={...formal(old,doi,date,journal),date,datePrecision:"day",dateSource:event.source,
        eventType:"正式发表",url:R.doiURL(doi),arxivId,weekEvents:add(pos<0?[]:old.weekEvents),
        sourceEvents:add(old.sourceEvents),sources:[...new Set([...(old.sources||[]),R.doiURL(doi)])]};
      let stats=target.stats;
      if(pos>=0)cards[pos]=card;
      else{
        cards.push(card);
        const field=({interstellar:2,mainbelt:3,method:4})[card.category]||1;
        stats=stats.map(([v,k],j)=>[j===0||j===field?Number(v)+1:v,k]);
      }
      weeks[i]={...target,articles:cards,stats};
    }
    g.COMET_REPORTS=weeks;
  }
  function candidates(works) {
    return works.filter(w=>!w.events.some(e=>e.role==="formal") &&
      (["preprint","posted-content","accepted-manuscript"].includes(w.publicationType) ||
       w.events.some(e=>e.role==="unknown") && (!w.publicationType||w.publicationType==="unknown")) &&
      (R.arxivKey(w.arxivId)||R.doiKey(w.doi))).sort((a,b)=>Number(!!b.doi)-Number(!!a.doi)||b.date.localeCompare(a.date));
  }
  function diagnostics(rows,book){
    const counts={works:rows.length,events:0,notes:0,stars:0,pdfs:0,unmatched:0,unknown:0,review:0,missing:0,similar:0};
    const sets={doi:new Map(),arxiv:new Map(),title:new Map()},ids=new Set(),groups=[],missing=[],unknown=[];
    function add(field,key,w){
      if(!key)return;
      const map=sets[field];
      if(!map.has(key))map.set(key,[]);
      map.get(key).push(w);
    }
    for(const w of rows){
      const m=book.get(w.id);
      ids.add(w.id);for(const alias of w.aliases||[])ids.add(alias);
      counts.events+=w.events.length;
      if(m.star)counts.stars++;
      if(m.note)counts.notes++;
      if(m.pdf)counts.pdfs++;
      if(w.events.some(e=>e.role==="unknown"))unknown.push(w);
      const doi=R.doiKey(w.doi),arxiv=R.arxivKey(w.arxivId);
      if(!doi&&!arxiv&&!w.links?.source&&!w.url)missing.push(w);
      add("doi",doi,w);add("arxiv",arxiv,w);add("title",normalized(w.title),w);
    }
    for(const [field,set] of Object.entries(sets))for(const works of set.values())if(works.length>1)groups.push({field,works});
    counts.similar=groups.length;counts.missing=missing.length;counts.unknown=unknown.length;
    counts.unmatched=(book.ids?.()||[]).filter(id=>!ids.has(id)).length;
    counts.review=candidates(rows).length;
    return {counts,groups,missing,unknown};
  }
  function related(rows,w){
    const objects=new Set(w.objects),topics=new Set(w.topics);
    return rows.filter(x=>x.id!==w.id).map(x=>{
      const shared=x.objects.filter(v=>objects.has(v)),themes=x.topics.filter(v=>topics.has(v));
      return {work:x,shared:[...shared,...themes],score:shared.length*5+themes.length};
    }).filter(r=>r.score).sort((a,b)=>b.score-a.score||b.work.date.localeCompare(a.work.date)).slice(0,25);
  }
  const fetch=(source,url,current)=>g.SkyNetwork.queue(source,{current,fetch:()=>g.SkyNetwork.download(url)});
  async function crossref(doi,current){
    const raw=await fetch("crossref","https://api.crossref.org/works?"+new URLSearchParams({
      "query.bibliographic":doi,filter:"doi:"+doi,rows:1,offset:0}),current);
    if(!raw||!current())return null;
    const item=JSON.parse(raw)?.message?.items?.find(i=>R.doiKey(i.DOI)===doi);
    return item||null;
  }
  async function references(w,current){
    const item=await crossref(R.doiKey(w.doi),current);
    if(!item) throw Error("未取得该 DOI 的题录。");
    return [...new Set((item.reference||[]).map(x=>R.doiKey(x.DOI)).filter(Boolean))];
  }
  async function review(w,current){
    if(!current())return null;
    let doi=R.doiKey(w.doi);
    const arxivId=R.arxivKey(w.arxivId);
    if((!doi||R.arxivDOI(doi))&&arxivId){
      const text=await fetch("arxiv","https://export.arxiv.org/api/query?"+new URLSearchParams({id_list:arxivId,max_results:1}),current);
      if(!text||!current())return null;
      doi=R.arxiv(text).rows.find(r=>r.arxivId===arxivId)?.doi;
    }
    if(!doi||R.arxivDOI(doi))return null;
    const item=await crossref(doi,current);
    if(!item||item.type!=="journal-article"||item.subtype==="accepted-manuscript"||item["update-to"]?.length)return null;
    const row=g.SkyWeeklyEngine.crossrefPage(JSON.stringify({message:{items:[item]}})).rows[0];
    if(!row||row.publicationType!=="journal-article"||row.arxivId&&arxivId&&row.arxivId!==arxivId||
      row.dateLabel!=="在线出版"||!/^\d{4}-\d\d-\d\d$/.test(row.date)||!row.journal||
      !Number.isFinite(Date.parse(row.date))||new Date(row.date).toISOString().slice(0,10)!==row.date||Date.parse(row.date)>Date.now()||
      normalized(row.title)!==normalized(w.title)||/勘误|撤稿/.test(row.kind))return null;
    const topic=w.sources.includes("lunar")?"lunar":w.sources.includes("comet")?"comet":"custom";
    return {...row,topic,arxivId:arxivId||row.arxivId,kind:"正式发表",datePrecision:"day"};
  }
  g.SkyResearchCore=Object.freeze({sourceCatalog:()=>original,apply,candidates,diagnostics,related,review,references,normalized});
})(typeof window==="undefined"?globalThis:window);
