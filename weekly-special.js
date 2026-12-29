// SPDX-License-Identifier: MIT
// Public institutional notices and dissertations. The caller controls all I/O.
// Never execute page markup, request an embedded asset or follow an arbitrary URL.
(function (g) {
  "use strict";
  const E=g.SkyWeeklyEngine, R=g.SkyResults;
  const abe="https://aero.cst.nihon-u.ac.jp/abe-s/";
  const alpo="https://www.alpo-astronomy.org/Lunar/Programs/ImpactBlog?pg=";
  const baa="https://britastro.org/";
  const fig="https://api.figshare.com/v2/articles?";
  const cr="https://api.crossref.org/works?", dc="https://api.datacite.org/dois?";
  const baaStory=/^https:\/\/britastro\.org\/section_news_item\/[a-z0-9][a-z0-9-]{0,180}$/;
  const abeStory=/^https:\/\/aero\.cst\.nihon-u\.ac\.jp\/abe-s\/\d{4}\/(?:0[1-9]|1[0-2])\/(?:0[1-9]|[12]\d|3[01])\/[a-zA-Z0-9_-]{1,180}\/$/;
  const plain=s=>R.plain(s).trim();
  const two=n=>String(n).padStart(2,"0");
  const valid=d=>typeof d==="string" && /^[1-9]\d{3}-\d\d-\d\d$/.test(d) &&
    Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
  const field=(s,re)=>plain(re.exec(s)?.[1]||"");
  const unique=arr=>[...new Set(arr)];
  const urlOf=(base,params)=>base+new URLSearchParams(params).toString();
  const feed=(start,page)=>urlOf(fig,{item_type:8,order:"published_date",order_direction:"asc",
    page_size:100,page,published_since:start});
  const search=(month,page)=>baa+(page===1?"":"page/"+page)+"?s=impact+flashes&year="+month.slice(0,4)+"&monthnum="+Number(month.slice(5));
  const archive=(month,page)=>abe+month.replace("-","/")+"/"+(page===1?"":"page/"+page+"/");
  // Only these public vocabulary groups are transmitted from this module.
  // Personal edits and exclusions are applied locally by the shared classifier.
  const topics=[
    ["小天体",["comet","comets","cometary","asteroid","Centaurs","Oort cloud","interstellar objects","彗星","小行星","半人马","半人馬","星际天体","星際天體"]],
    ["月闪",["lunar impact flash","lunar impact flashes","lunar flashes","impact flash","NELIOTA","LUMIO","月闪","月閃","月面衝突閃光","月球撞击闪光","月球撞擊閃光"]]
  ];
  function thesisQuery(terms,start,end) {
    const any=terms.map(t=>'"'+t+'"').join(" OR ");
    const kind="(types.resourceTypeGeneral:Dissertation OR types.resourceType:(thesis OR dissertation))";
    const match="(titles.title:("+any+") OR descriptions.description:("+any+"))";
    // Include year-only candidates for review. The engine only accepts a precise
    // Issued day for a weekly entry, never the record's creation timestamp.
    return kind+" AND "+match+" AND (dates.date:["+start+" TO "+end+"] OR publicationYear:["+
      start.slice(0,4)+" TO "+end.slice(0,4)+"])";
  }
  function isLunarURL(url) {
    return typeof url==="string" && (baaStory.test(url)||abeStory.test(url)||
      url==="https://www.alpo-astronomy.org/Lunar/Programs/Impacts"||
      url.startsWith(alpo) && /^[1-9]\d{0,2}$/.test(url.slice(alpo.length)));
  }
  // Many university deposits have Handles rather than DOIs. Build a trusted
  // resolver URL from the identifier. Never open the API's supplied HTML URL.
  function isThesisURL(url) {
    return typeof url==="string" && /^https:\/\/hdl\.handle\.net\/\d{1,12}(?:\.\d{1,12})?\/[a-zA-Z0-9][\w.-]{0,160}$/.test(url);
  }
  function allowed(url,source) {
    if(typeof url!=="string"||url.length>3500||/[\s\\#]/.test(url))return false;
    if(source==="lunarweb")return baaStory.test(url)||
      url.startsWith(abe)&&/^\d{4}\/(?:0[1-9]|1[0-2])\/(?:page\/[1-9]\d{0,2}\/)?$/.test(url.slice(abe.length))||
      url.startsWith(alpo)&&isLunarURL(url)||
      url.startsWith(baa)&&/^(?:page\/[1-9]\d{0,2})?\?s=impact\+flashes&year=\d{4}&monthnum=(?:[1-9]|1[0-2])$/.test(url.slice(baa.length));
    if(source!=="theses"||![fig,cr,dc].some(base=>url.startsWith(base)))return false;
    const q=new URL(url).searchParams;
    if(url.startsWith(fig))return valid(q.get("published_since"))&&/^[1-9]\d{0,2}$/.test(q.get("page"))&&
      url===feed(q.get("published_since"),Number(q.get("page")));
    const cross=url.startsWith(cr);
    const size=q.get(cross?"rows":"page[size]"), offset=q.get(cross?"offset":"page[number]");
    if(!/^[1-9]\d?$/.test(size)||!/^\d{1,6}$/.test(offset))return false;
    if(cross) {
      const filter=q.get("filter"),title=q.get("query.title");
      return /^type:dissertation,from-pub-date:\d{4}-\d\d-\d\d,until-pub-date:\d{4}-\d\d-\d\d$/.test(filter)&&
        topics.some(([,terms])=>terms.join(" ")===title)&&url===urlOf(cr,{"query.title":title,filter,rows:size,offset});
    }
    const query=q.get("query")||"", range=/dates\.date:\[(\d{4}-\d\d-\d\d) TO (\d{4}-\d\d-\d\d)\]/.exec(query);
    return !!range && topics.some(([,terms])=>query===thesisQuery(terms,range[1],range[2]))&&
      url===urlOf(dc,{query,"page[size]":size,"page[number]":offset});
  }
  function plan({start,end,keywords,sources=["lunarweb","theses"],maxPages=0}={}) {
    if(!valid(start)||!valid(end)||end<start||Date.parse(end)-Date.parse(start)>6*86400000)
      throw Error("专项检索需要有效的一周日期。");
    const kw=E.normalize(keywords),tasks=[];
    function add(source,group,label,url,fields={}) {
      const series=source+"-"+group;
      if(!allowed(url,source))throw Error("专项检索地址无效。");
      tasks.push({source,group,series,id:series+"-1",page:1,label,url,start,end,maxPages,...fields});
    }
    const moon=kw.lunar.length>0, small=kw.categories.length>0||kw.aliases.length>0;
    if(moon&&sources.includes("lunarweb")) {
      for(const month of unique([start.slice(0,7),end.slice(0,7)])) {
        add("lunarweb","abe-"+month,"日本大学阿部研究室 · "+month,archive(month,1),{month});
        add("lunarweb","baa-"+month,"BAA 分会消息 · "+month,search(month,1),{month});
      }
      add("lunarweb","alpo","ALPO 月面撞击观测通报",alpo+1);
    }
    if((small||moon)&&sources.includes("theses")) {
      add("theses","figshare","Figshare 高校及公共仓储 · 学位论文题名",feed(start,1),{size:100});
      topics.forEach(([label,terms],i)=>{
        if(!(i?moon:small))return;
        add("theses","cr"+i,"Crossref 学位论文 · "+label,urlOf(cr,{"query.title":terms.join(" "),
          filter:"type:dissertation,from-pub-date:"+start+",until-pub-date:"+end,rows:24,offset:0}),{size:24,api:"crossref"});
        add("theses","dc"+i,"DataCite 学位论文 · "+label,urlOf(dc,{query:thesisQuery(terms,start,end),
          "page[size]":24,"page[number]":1}),{size:24,api:"datacite"});
      });
    }
    return tasks;
  }
  function manual({start,end}={}) {
    const links=[];
    for(const month of unique([start,end].filter(valid).map(d=>d.slice(0,7)))) {
      links.push({label:"阿部研究室 "+month,url:archive(month,1)},{label:"BAA "+month,url:search(month,1)});
    }
    return links.concat([
      {label:"ALPO 月面撞击观测",url:alpo+1},
      {label:"北京大学学位论文库",url:"https://thesis.lib.pku.edu.cn/"},
      {label:"臺灣博碩士論文",url:"https://ndltd.ncl.edu.tw/"},
      {label:"日本 CiNii 月面衝突閃光",url:"https://cir.nii.ac.jp/all?q="+encodeURIComponent("月面衝突閃光")},
      {label:"米兰理工大学 LUMIO",url:"https://www.politesi.polimi.it/simple-search?query=LUMIO"}
    ]);
  }

  function doiPage(task,raw,keywords) {
    if(task.api!==(task.url.startsWith(cr)?"crossref":"datacite"))throw Error("学位论文来源不匹配。");
    const result=E.parse({...task,source:task.api},raw,keywords);
    for(const k of ["rows","undated","updated"]) {
      result[k]=result[k].filter(row=>row.publicationType==="dissertation");
      for(const row of result[k])row.sources=unique([...(row.sources||[]),"theses"]);
    }
    for(const k of ["next","deferred"])if(result[k])result[k].source=task.source;
    result.excluded=result.scanned-result.rows.length-result.undated.length-result.updated.length;
    return result;
  }
  // Match only explicitly labelled publication dates, never years in a title,
  // timestamps of observations, conference dates or last-modified metadata.
  function englishDate(s) {
    const match=/^(\d{4}) ([a-z]+) (\d{1,2})$/i.exec(s);
    if(!match)return "";
    const m="jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(match[2].toLowerCase().slice(0,3))+1;
    return match[1]+"-"+two(m)+"-"+two(match[3]);
  }
  const links=(html,test)=>unique(Array.from(html.matchAll(/<a\b[^<>]*?\shref=["']([^"'<>]+)["']/gi),m=>m[1]).filter(url=>test.test(url)));
  const articles=html=>Array.from(html.matchAll(/<article\b[^<>]*>[\s\S]*?<\/article>/gi),m=>m[0]);
  function parse(task,raw,keywords) {
    if(!allowed(task?.url,task?.source)||typeof raw!=="string")throw Error("专项检索来源无效。");
    if(task.url.startsWith(cr)||task.url.startsWith(dc))return doiPage(task,raw,keywords);
    const result={rows:[],updated:[],undated:[],scanned:0,total:0,excluded:0,truncated:false,next:null,extra:[]};
    const next=task.page+1;
    function follow(url) {
      if(!allowed(url,task.source)) {
        result.truncated=true;
        result.warning="已到公开目录的分页范围，请到来源页继续核实。";
        return;
      }
      const t={...task,id:task.series+"-"+next,page:next,url};
      delete t.error;
      const limit=task.stopAt||task.maxPages||12;
      if(next<=limit)result.next=t;
      else {
        result.truncated=true;
        result.deferred={...t,stopAt:limit+(task.maxPages||12)};
      }
    }
    function add({title,url,date,journal,authors="",abstract="",doi="",...fields}) {
      result.scanned++;
      const institution=task.source==="lunarweb";
      const accurate=valid(date);
      if(accurate&&(date<task.start||date>task.end))return;
      const match=E.classify({title,abstract},keywords);
      if(!match||institution&&match.topic!=="lunar")return;
      if(!title||!url||institution&&!isLunarURL(url)) {
        result.warning="部分记录缺少可核实的题名或原文地址，请查看原始目录。";
        return;
      }
      const row={source:task.source,sources:[task.source],title,journal,authors,url,
        date:accurate?date:"",datePrecision:accurate?"day":"unknown",dateLabel:"机构发布",submitted:"",
        published:"",updated:"",doi,doiUrl:R.doiURL(doi),arxivId:"",arxivUrl:"",journalRef:"",localId:"",
        kind:"机构动态",publicationType:"bulletin",...fields,...match,abstract:""};
      // Full HTML and article text are discarded after local relevance matching.
      (accurate?result.rows:result.undated).push(row);
    }
    function figshare() {
      const items=JSON.parse(raw);
      if(!Array.isArray(items)||items.some(x=>!x||x.defined_type!==8||typeof x.title!=="string"))
        throw Error("Figshare 未返回学位论文列表。");
      let pastEnd=false;
      for(const item of items) {
        const doi=R.doiKey(item.doi), handle="https://hdl.handle.net/"+item.handle;
        const url=R.doiURL(doi)||(isThesisURL(handle)?handle:"");
        const day=v=>/^(\d{4}-\d\d-\d\d)(?:T|$)/.exec(v)?.[1]||"";
        const posted=day(item.published_date);
        if(valid(posted)&&posted>task.end)pastEnd=true;
        // A university may migrate a whole archive in a day. Do not turn
        // older theses into this week's new papers. Order by posting, not
        // firstOnline, and do not infer a degree date from either field.
        const original=[day(item.timeline?.firstOnline),day(item.timeline?.publisherPublication)]
          .filter(valid).sort()[0];
        const date=original&&original<=posted?original:posted;
        const title=plain(item.title);
        const degree=/博士|\b(?:doctor(?:al)?|ph\.?d)\b/i.test(title)?"doctor":
          /[硕碩]士|修士|\bmaster'?s?\b/i.test(title)?"master":"unknown";
        add({title,doi,url,date,journal:"Figshare",degree,degreeYear:null,
          publicationType:"dissertation",kind:"学位论文",
          dateLabel:date&&date===original?"仓储记录的原始发布日（非授予日）":"仓储发布（非授予日）"});
      }
      // The feed is ordered by publication time, independent of local matches.
      if(items.length>=task.size&&!pastEnd)follow(feed(task.start,next));
    }
    function alpoPage(html) {
      const parts=html.split(/<span\b[^<>]*style=["'][^"']*font-weight:\s*600;[^"']*font-size:\s*1\.1rem[^<>]*>/i).slice(1);
      if(!parts.length)throw Error("ALPO 未返回月面撞击通报目录。");
      let pastStart=false;
      for(const part of parts) {
        const heading=field(part,/^([^<>]+)<\/span>/i);
        const m=/<span\b[^<>]*font-style:\s*italic[^<>]*>\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*<\/span>/i.exec(part);
        const date=m?m[3]+"-"+two(m[1])+"-"+two(m[2]):"";
        if(valid(date)&&date<task.start)pastStart=true;
        const subtitle=field(part,/<strong\b[^<>]*>([\s\S]*?)<\/strong>/i);
        const body=plain(part.split(/<nav\b|<footer\b/i)[0].replace(/<table\b[^<>]*>[\s\S]*?<\/table>/gi," "));
        add({title:subtitle&&/lunar|flash|impact/i.test(subtitle)?subtitle:heading,
          url:task.url,date,journal:"ALPO · Lunar Meteoritic Impacts Program",abstract:body});
      }
      if(!pastStart&&html.includes("/Lunar/Programs/ImpactBlog?pg="+next+'"'))follow(alpo+next);
    }
    function abePage(html) {
      const entries=articles(html);
      if(!entries.length&&!/nothing found|no posts found|見つかりません/i.test(html))
        throw Error("日本大学未返回可识别的月度归档。");
      for(const entry of entries) {
        const h=/<h2\b[^<>]*entry-title[^<>]*>([\s\S]*?)<\/h2>/i.exec(entry)?.[1]||"";
        const url=links(h,abeStory)[0];
        const date=field(entry,/<time\b[^<>]*\bpublished\b[^<>]*datetime=["'](\d{4}-\d\d-\d\d)(?:T|["'])/i);
        // Ignore navigation and blocks of related links at the end of the story.
        const body=Array.from(entry.matchAll(/<p\b[^<>]*>([\s\S]*?)<\/p>/gi),p=>plain(p[1]))
          .filter(p=>!p.startsWith("▶")).join(" ");
        add({title:plain(h),date,url,abstract:body,journal:"日本大学 · 阿部研究室"});
      }
      const url=archive(task.month,next);
      if(html.includes(url))follow(url);
    }
    function baaPage(html) {
      if(baaStory.test(task.url)) {
        const body=html.split(/<!--\s*#content\s*-->|<aside\b|<footer\b/i)[0];
        const date=englishDate(field(body,/<span\b[^<>]*class=["']post-date["'][^<>]*>([^<>]+)<\/span>/i));
        const main=body.split(/<div\b[^<>]*id=["']content["'][^<>]*>/i).pop();
        const title=field(main,/<h2\b[^<>]*>([\s\S]*?)<\/h2>/i);
        if(!title)throw Error("BAA 分会未返回可识别的消息详情。");
        // A meteor stream model elsewhere in a long observing guide does not
        // imply a simulation of the lunar flashes themselves.
        const paragraphs=Array.from(main.matchAll(/<p\b[^<>]*>([\s\S]*?)<\/p>/gi),p=>plain(p[1]));
        const relevant=paragraphs.filter(p=>/\b(?:lunar|moon|lumio|neliota|flash(?:es)?|LIFs?)\b/i.test(p));
        add({title,date,url:task.url,authors:field(main,/<p\b[^<>]*class=["']post-author["'][^<>]*>([\s\S]*?)<\/p>/i),
          journal:"British Astronomical Association",abstract:relevant.join(" ")});
        return;
      }
      const entries=articles(html);
      if(!entries.length&&!/nothing found|nothing matched|no results|no posts|could not find/i.test(plain(html)))
        throw Error("BAA 未返回可识别的检索列表。");
      // WordPress search also mixes in forum replies. Only section-news
      // permalinks can generate a request. Recheck title, body and date there.
      const urls=links(entries.join(" "),baaStory);
      if(urls.length>20)result.warning="BAA 详情页超过本页读取上限，请核查其余消息。";
      for(const url of urls.slice(0,20)) {
        const series="lunarweb-baa-"+url.split("/").pop();
        result.extra.push({...task,id:series+"-1",series,group:series,label:"BAA 分会消息 · 日期核实",url,page:1});
      }
      if(html.includes(baa+"page/"+next+"?"))follow(search(task.month,next));
    }
    if(task.url.startsWith(fig))figshare();
    else {
      const html=raw.replace(/<!--(?!\s*#content\s*-->)[\s\S]*?-->/g," ")
        .replace(/<(script|style|noscript)\b[^<>]*>[\s\S]*?<\/\1>/gi," ");
      if(task.url.startsWith(alpo))alpoPage(html);
      else if(task.url.startsWith(abe))abePage(html);
      else baaPage(html);
    }
    result.total=result.scanned;
    result.excluded=result.scanned-result.rows.length-result.undated.length;
    return result;
  }
  g.SkySpecial=Object.freeze({plan,allowed,isLunarURL,isThesisURL,parse,manual});
  if(typeof module==="object"&&module.exports)module.exports=g.SkySpecial;
})(typeof window!=="undefined"?window:globalThis);
