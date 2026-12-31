// SPDX-License-Identifier: MIT
// Public tables of contents only. No provider HTML is loaded into a document.
(function (root) {
  "use strict";
  const catalogs={
    mpec:{name:"MPEC",recent:"https://www.minorplanetcenter.net/mpec/RecentMPECs.html",
      archive:"https://mpec.jostjahn.de/MPECS-LIST.tsv",archiveName:"Jost Jahn 的 MPEC 历史索引"},
    cbet:{name:"CBET",recent:"https://cbat.eps.harvard.edu/cbet/RecentCBETs.html"},
    atel:{name:"ATel",recent:"https://www.astronomerstelegram.org/",
      archive:"https://www.astronomerstelegram.org/?displayall",archiveName:"ATel 历史目录"}
  };
  function allowed(url,source) {
    return typeof url==="string" && Object.hasOwn(catalogs,source) &&
      (url===catalogs[source].recent || url===catalogs[source].archive);
  }
  const packed="0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  function noticeId(url) {
    if(typeof url!=="string" || /\s/.test(url)) return "";
    // The final two characters encode the sequence number, with a base-62 tens digit.
    const m=url.match(/^https:\/\/www\.minorplanetcenter\.net\/mpec\/([JK]\d{2})\/\1([A-Z])([A-Za-z0-9])(\d)\.html$/);
    if(m) {
      const year=(m[1][0]==="J"?"19":"20")+m[1].slice(1);
      return "MPEC "+year+"-"+m[2]+packed.indexOf(m[3])+m[4];
    }
    const c=url.match(/^https:\/\/cbat\.eps\.harvard\.edu\/iau\/cbet\/(\d{4})00\/CBET\1(\d{2})\.txt$/);
    if(c && Number(c[1]+c[2])) return "CBET "+Number(c[1]+c[2]);
    const a=url.match(/^https:\/\/www\.astronomerstelegram\.org\/\?read=([1-9]\d{0,6})$/);
    return a?"ATel "+a[1]:"";
  }
  function valid(day) {
    return typeof day==="string" && /^[1-9]\d{3}-\d\d-\d\d$/.test(day) &&
      Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day;
  }
  function plan({start,end,keywords=root.SkyWeeklyPresets,sources=Object.keys(catalogs),maxPages=0,customOnly=false}={}) {
    if(!valid(start)||!valid(end)||start>end) throw Error("请选择有效的通报检索日期。");
    if(customOnly || !["categories","aliases","lunar"].some(k=>keywords?.[k]?.length)) return [];
    return Object.keys(catalogs).filter(s=>sources.includes(s)).map(source=>({
      source,id:source+"-1-1",label:catalogs[source].name+" 近期目录",url:catalogs[source].recent,
      page:1,group:1,start,end,maxPages
    }));
  }
  const months="jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  const pad=n=>String(n).padStart(2,"0");
  const calendar=(y,m,d)=>y+"-"+pad(months.indexOf(m.slice(0,3).toLowerCase())+1)+"-"+pad(d);
  const plain=v=>root.SkyResults.plain(v).slice(0,1500);
  const href=block=>block.match(/<a\b[^<>]*?\shref\s*=\s*["']?([^"'\s<>]+)/i)?.[1]||"";
  // Only site-relative links or verified absolute record links can leave this module.
  const link=(source,path)=>path.startsWith("/")?new URL(catalogs[source].recent).origin+path:path;

  function mpc(raw,add) {
    for(const block of raw.split(/<li>\s*(?=<a\b)/i)) {
      const number=block.match(/(?:<i>)?MPEC(?:<\/i>)?\s+(\d{4}-[A-Z]\d+)\s*<\/a>/i);
      if(!number) continue;
      const when=block.match(/<\/a>\s*\((\d{4})\s+([a-z]+)\s+(\d\d?)\)/i);
      const title=block.match(/<ul>\s*<li>([\s\S]*?)<\/ul>/i)?.[1];
      add("MPEC "+number[1],link("mpec",href(block)),when?calendar(...when.slice(1)):"",title);
    }
  }
  function mpcArchive(raw,add) {
    const [header,...lines]=raw.replace(/^\uFEFF/,"").split(/\r?\n/);
    const keys=header.split("\t"),columns=["MPEC","URL","Title","Issued"].map(k=>keys.indexOf(k));
    if(columns.includes(-1)) return;
    for(const line of lines) {
      if(!line) continue;
      const fields=line.split("\t"), [number,url,title,issued]=columns.map(i=>fields[i]||"");
      add("MPEC "+number,url,issued.split(" ")[0],title);
    }
  }
  function cbet(raw,add) {
    for(const block of raw.split(/<li>\s*CBET\s+/i).slice(1)) {
      const number=block.match(/^(\d+)\s*:/);
      const when=block.match(/:\s*(\d{4})(\d\d)(\d\d)\s*:/);
      const title=block.match(/<a\b[^<>]*>([\s\S]*?)<\/a>/i)?.[1];
      add("CBET "+number?.[1],link("cbet",href(block)),when?when.slice(1).join("-"):"",title);
    }
  }
  function atel(raw,add) {
    for(const block of raw.split(/<tr\b[^<>]*>/i)) {
      // Related stories in a sidebar repeat the links but lack an issuance date.
      const number=block.match(/^\s*<td\b[^<>]*\bclass=["']num["'][^<>]*>\s*(\d+)\s*<\/td>/i);
      if(!number) continue;
      const when=block.match(/<em>\s*(\d\d?)\s+([a-z]+)\s+(\d{4})\s*;/i);
      const title=block.match(/<a\b[^<>]*>([\s\S]*?)<\/a>/i)?.[1];
      const authors=block.match(/<td\b[^<>]*\bclass=["']author["'][^<>]*>([\s\S]*?)<br\b/i)?.[1];
      add("ATel "+number[1],link("atel",href(block)),when?calendar(when[3],when[2],when[1]):"",title,authors);
    }
  }
  function parse(task,raw,keywords=root.SkyWeeklyPresets) {
    const {source,url,start,end}=task;
    if(!allowed(url,source) || !valid(start) || !valid(end) || start>end) throw Error("通报来源或日期无效。");
    const catalog=catalogs[source], archive=url===catalog.archive;
    const read=source==="mpec"?(archive?mpcArchive:mpc):source==="cbet"?cbet:atel;
    const rows=[], seen=new Set(task.seen||[]), warnings=[];
    let first="", last="", total=0, scanned=0, rejected=0;
    function add(id,address,date,title,authors="") {
      if(!valid(date)) {rejected++;return;}
      if(!first||date<first) first=date;
      if(!last||date>last) last=date;
      total++;
      if(date<start || date>end || seen.has(id)) return;
      const subject=plain(title);
      if(noticeId(address)!==id || !subject) {rejected++;return;}
      seen.add(id);
      scanned++;
      // Match the subject, not the catalogue's own acronym or issue number.
      const hit=root.SkyWeeklyEngine.classify({title:subject,source},keywords);
      if(!hit) return;
      const circular=source==="mpec";
      rows.push({source,sources:[source],noticeId:id,title:id+" : "+subject,authors:plain(authors),
        journal:catalog.name,kind:(circular?"天文通报":"天文电报")+"（非同行评议）",
        publicationType:circular?"circular":"telegram",date,datePrecision:"day",
        dateLabel:archive&&circular?"索引签发日":"目录签发日",published:date,submitted:"",updated:"",
        url:address,doi:"",doiUrl:"",arxivId:"",arxivUrl:"",journalRef:"",abstract:"",localId:"",
        ...hit,reason:hit.reason+" · "+(archive?catalog.archiveName:catalog.name+" 目录")});
    }
    // Do not parse markup from script/style bodies or hidden comments as notices.
    const content=archive&&source==="mpec"?raw:
      raw.replace(/<(script|style)\b[^<>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi,"");
    read(content,add);
    if(!total) throw Error(catalog.name+" 未读到有效的目录日期，请检查来源后重试。");
    let next=null, deferred;
    if(first>=start && !archive && catalog.archive) {
      // A rolling list may end halfway through the first day. Check that day
      // again in the archive, keeping only record numbers not yet examined.
      const more={...task,url:catalog.archive,label:catalog.archiveName,id:source+"-1-2",page:2,seen:[...seen]};
      if((task.stopAt||task.maxPages||2)<2) deferred={...more,stopAt:2};
      else next=more;
    } else if(first>start || (!archive && first===start)) warnings.push("目录始于 "+first+"，起始日期可能未完整覆盖");
    if(last<end) warnings.push("最近一条为 "+last+"，至 "+end+" 的空档待确认");
    if(rejected) warnings.push(rejected+" 条目录记录的日期、编号或原文链接无法核实");
    return {rows,updated:[],undated:[],total,scanned,excluded:scanned-rows.length,rejected:{topic:scanned-rows.length},next,
      truncated:!!deferred||warnings.length>0,...(deferred?{deferred}:{}),
      ...(warnings.length?{warning:warnings.join("。")}:{})};
  }
  root.SkyNotices=Object.freeze({plan,allowed,parse,noticeId});
  if(typeof module==="object" && module.exports) module.exports=root.SkyNotices;
})(typeof window!=="undefined"?window:globalThis);
