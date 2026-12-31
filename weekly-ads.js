// SPDX-License-Identifier: MIT
// Read-only comparison of a pasted ADS/SciX BibTeX export. No network, storage,
// TeX evaluation or HTML rendering. Use only application-generated outbound links.
(function(root){
  "use strict";
  const array=x=>Array.isArray(x)?x:[];
  const digit=n=>String(n).padStart(2,"0");
  const months="january february march april may june july august september october november december".split(" ");
  const accents={'"':"\u0308","'":"\u0301","^":"\u0302","~":"\u0303"};
  function plain(raw,max=1500) {
    const text=(raw||"").replace(/\\href\s*\{[^{}]*\}/gi,"")
      .replace(/\\(?:input|include|url|write\d*)\s*\{[^{}]*\}/gi,"")
      .replace(/\\(["'^~])\{?([a-z])\}?/gi,(match,accent,letter)=>
        accent==='"'&&!/[aeiouy]/i.test(letter)?match:letter+accents[accent])
      .replace(/\\(?:textit|textbf|textsc|textrm|textnormal|textsubscript|textsuperscript|emph|mathrm|rm|it|bf)\b/g,"")
      .replace(/\\([&_%#])/g,"$1").replace(/[\\{}$]/g,"").replace(/~/g," ")
      .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ");
    return root.SkyResults.plain(text).replace(/<[^<>]*>/g," ").replace(/\s+/g," ").trim().normalize("NFC")
      .slice(0,max).replace(/[\uD800-\uDFFF]/gu," ");
  }

  // Read an entry in linear time. Braces can nest, including within a quoted
  // value. Escaped delimiters do not end fields. Never expand user macros.
  function fields(block,opening) {
    const close=opening==="{"?"}":")", out=Object.create(null);
    let i=0;
    function space() {
      while(i<block.length) {
        if(/\s/.test(block[i])) i++;
        else if(block[i]==="%") while(i<block.length&&!/[\r\n]/.test(block[i])) i++;
        else break;
      }
    }
    function value() {
      const opener=block[i];
      if(opener!=="{" && opener!=='"') {
        const start=i;
        while(i<block.length&&!/[\s,#})]/.test(block[i])) i++;
        if(i===start) return null;
        return block.slice(start,i);
      }
      const start=++i;
      let nested=0;
      while(i<block.length) {
        const c=block[i++];
        if(c==="\\") {i++;continue;}
        if(c==="{") nested++;
        else if(c==="}" && nested) nested--;
        else if(!nested && c===(opener==="{"?"}":'"')) return block.slice(start,i-1);
      }
      return null;
    }
    const comma=block.indexOf(",");
    if(comma<0 || comma>300) return null;
    const key=block.slice(0,comma).trim();
    i=comma+1;
    while(i<block.length) {
      space();
      if(block[i]===close) return {key,out};
      const start=i;
      while(i<block.length&&/[\w.-]/.test(block[i])) i++;
      const field=block.slice(start,i).toLowerCase();
      space();
      if(!field || block[i++]!=="=") return null;
      let text="";
      do {
        space();
        const part=value();
        if(part===null) return null;
        text+=part;
        space();
        if(block[i]!=="#") break;
        i++;
      } while(i<block.length);
      out[field]=text;
      if(block[i]===",") i++;
      else if(block[i]!==close) return null;
    }
    return null;
  }
  function dateOf(f) {
    const stamp=plain(f.date||f.pubdate||f.publicationdate,60)
      .match(/^([1-9]\d{3})(?:-(\d\d?)(?:-(\d\d?))?)?$/);
    const year=stamp?.[1]||plain(f.year,12);
    if(!/^[1-9]\d{3}$/.test(year)) return "";
    const token=(stamp?.[2]||plain(f.month,24)).toLowerCase().replace(/\.$/,"");
    const month=/^\d\d?$/.test(token)?Number(token):months.findIndex(m=>token===m||token===m.slice(0,3))+1;
    if(month<1||month>12) return year;
    const partial=year+"-"+digit(month);
    // In particular, ADS's issue number, page number, bibcode and import
    // timestamp are not evidence of a publication day.
    const tokenDay=stamp?stamp[3]:plain(f.day,6);
    if(!/^\d\d?$/.test(tokenDay)) return partial;
    const day=Number(tokenDay);
    if(day<1||day>new Date(Date.UTC(+year,month,0)).getUTCDate()) return partial;
    return partial+"-"+digit(day);
  }
  function bibcode(value) {
    if(typeof value!=="string") return "";
    const url=value.match(/^https?:\/\/(?:ui\.adsabs\.harvard\.edu|adsabs\.harvard\.edu|scixplorer\.org)\/abs\/([^/?#]+)(?:[/?#]|$)/i);
    let code=url?url[1]:value;
    try {code=decodeURIComponent(code);} catch {return "";}
    code=code.replace(/\\&/g,"&");
    return /^[1-9]\d{3}[a-z0-9.&:+_-]{15}$/i.test(code)?code:"";
  }
  function unpack(record,type) {
    const S=root.SkyResults, f=record.out;
    const title=plain(f.title), authors=plain(f.author,4096).replace(/\s+and\s+/gi,"; ");
    if(!title) return null;
    const doi=S.doiKey((f.doi||"").replace(/\\([_%#&])/g,"$1"));
    const prefix=plain(f.archiveprefix||f.eprinttype);
    const arxivId=S.arxivKey(f.arxivid||f.arxiv_id)||S.arxivKey(f.arxiv)||S.arxivDOI(doi)||
      (!prefix || /^arxiv$/i.test(prefix)?S.arxivKey(f.eprint):"");
    const code=bibcode(f.bibcode)||bibcode(f.adsurl)||bibcode(record.key);
    const date=dateOf(f), datePrecision=({10:"day",7:"month",4:"year"})[date.length]||"unknown";
    const url=S.doiURL(doi)||S.arxivURL(arxivId)||(code?
      "https://ui.adsabs.harvard.edu/abs/"+encodeURIComponent(code)+"/abstract":
      "https://ui.adsabs.harvard.edu/search/q="+encodeURIComponent('title:"'+title.replace(/"/g,"")+'"'));
    const publicationType=/^(?:phdthesis|mastersthesis|thesis)$/.test(type)?"dissertation":
      /^(?:inproceedings|conference|proceedings)$/.test(type)?"conference-abstract":
      /^(?:dataset|software)$/.test(type)?type:/^\d{4}(?:ATel|CBET|MPEC)/i.test(code)?"telegram":"";
    const article=type==="article"&&!publicationType&&!/arxiv|e-prints?|preprint/i.test(plain(f.journal)+" "+code);
    return {title,authors,abstract:plain(f.abstract,12000),bibcode:code,date,datePrecision,doi,arxivId,url,publicationType,article};
  }
  function known(rows,works) {
    const S=root.SkyResults, codes=new Map(),dois=new Map();
    const formal=item=>item?.publicationType==="journal-article"||array(item?.events).some(e=>e.role==="formal");
    // Give pending rows their own temporary IDs; lookup() treats shared or
    // missing IDs as updates to one record. Never mutate the caller's objects.
    const indices=[array(rows),array(works)].map(batch=>S.lookup(batch.map((item,id)=>{
      for(const v of [item.bibcode,item.links?.ads,...array(item.events).map(e=>e.bibcode)]) {
        const code=bibcode(v);
        if(code) codes.set(code,item);
      }
      // ADS exports sometimes use @MISC or @ARTICLE even for software and
      // data releases. A verified identical DOI is stronger than that type.
      for(const v of [item.doi,...array(item.versionDois),...array(item.events).map(e=>e.doi)]) {
        const doi=S.doiKey(v);
        if(doi&&!formal(dois.get(doi)))dois.set(doi,item);
      }
      return {...item,id};
    })));
    return row=>dois.get(row.doi)||codes.get(row.bibcode)||indices[0].match(row)||indices[1].match(row);
  }
  function review(raw,week,keywords,rows=[],works=[]) {
    if(typeof raw!=="string" || !raw.trim()) throw Error("请先粘贴 ADS 或 SciX 导出的 BibTeX。");
    if(raw.length>4194304 || new TextEncoder().encode(raw).length>4194304)
      throw Error("每批最多 4 MiB，请分批粘贴。");
    const {start,end}=week;
    const result={scanned:0,matched:0,outside:0,invalid:0,duplicates:0,items:[]};
    const S=root.SkyResults, seen=new Set(), entries=[];
    // Separate records before reading fields, so a missing closing brace in
    // one pasted entry cannot swallow all following well-formed entries.
    for(const m of raw.matchAll(/(^|[})])[ \t]*@([a-z][a-z0-9_-]{0,40})\s*([{(])/gim)) {
      if(entries.length>=2000) throw Error("每批最多核对 2,000 条，请分批粘贴。");
      entries.push({at:m.index+m[1].length,body:m.index+m[0].length,type:m[2].toLowerCase(),opening:m[3]});
    }
    if(!entries.length) throw Error("未找到 BibTeX 题录，请粘贴包含 @ARTICLE 等条目的完整导出文本。");
    const match=known(rows,works);
    for(const [i,entry] of entries.entries()) {
      if(["string","comment","preamble"].includes(entry.type)) continue;
      result.scanned++;
      const record=fields(raw.slice(entry.body,entries[i+1]?.at),entry.opening);
      const row=record && unpack(record,entry.type);
      if(!row) {result.invalid++;continue;}
      const {date,doi,arxivId,title,bibcode:code}=row;
      if(date && (date<start.slice(0,date.length)||date>end.slice(0,date.length))) {result.outside++;continue;}
      const key=doi?"doi:"+JSON.stringify([doi,row.article]):code?"ads:"+code:arxivId?"ax:"+arxivId:JSON.stringify([title,row.authors,date]);
      if(seen.has(key)) {result.duplicates++;continue;}
      seen.add(key);
      const old=match(row);
      const events=array(old?.events);
      const possiblePublication=old && row.article && doi && !S.arxivDOI(doi) &&
        (old.arxivId||["preprint","accepted-manuscript","posted-content"].includes(old.publicationType)||
         events.some(e=>["arxiv","preprint","accepted"].includes(e.role))) &&
        old.publicationType!=="journal-article"&&!events.some(e=>e.role==="formal"||
          !e.role&&S.doiKey(e.doi)===doi&&S.doiKey(old.doi)!==doi);
      if(old && !possiblePublication) {result.matched++;continue;}
      const hit=root.SkyWeeklyEngine.classify(row,keywords);
      const evidence={day:"日期落在本周，待核原文",month:"仅有月份，需核具体日期",year:"仅有年份，需核具体日期",unknown:"缺少日期，需核原文"};
      const reason=[possiblePublication?"已有预印本可能正式发表":"",hit?.reason||"未命中本机关键词，需人工判断",evidence[row.datePrecision]];
      result.items.push({...row,reason:reason.filter(Boolean).join(" · ")});
    }
    return result;
  }
  root.SkyAds=Object.freeze({review});
  if(typeof module==="object" && module.exports) module.exports=root.SkyAds;
})(typeof window!=="undefined"?window:globalThis);
