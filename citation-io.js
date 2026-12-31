// SPDX-License-Identifier: MIT
// Local bibliography interchange. Only the fields explicitly mapped here leave
// the reader. Attachments, annotations, URLs and raw metadata never pass through.
(function(g){
  "use strict";
  const text=value=>typeof value==="string" || typeof value==="number"?
    String(value).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ").replace(/\s+/g," ").trim():"";
  const plain=v=>g.SkyResults?.plain?g.SkyResults.plain(text(v)):text(v);
  const asList=value=>value==null?[]:Array.isArray(value)?value:[value];
  const first=value=>asList(value)[0];
  const ext=value=>{
    const key=text(value).toLowerCase().split(".").pop();
    return ({bibtex:"bib",biblatex:"bib",csl:"json","csl-json":"json",zotero:"json"})[key]||key;
  };
  const invalid=()=>{throw Error("未能识别题录，请检查文件格式及编码。");};
  function dateOf(value){
    const raw=value?.["date-parts"]?.[0];
    const s=Array.isArray(raw)?raw.map(text).join("-"):text(value?.raw||value?.literal||value);
    const hit=/^([1-9]\d{3})(?:[-/.年](\d{1,2})(?:[-/.月](\d{1,2}))?)?(?!\d)/.exec(s);
    if(!hit)return (s.match(/\b[1-9]\d{3}\b/)||[])[0]||"";
    const [,year,month,day]=hit;
    if(!month || +month<1 || +month>12)return year;
    const ym=year+"-"+month.padStart(2,"0");
    return day && +day>0 && +day<=new Date(Date.UTC(+year,+month,0)).getUTCDate()?ym+"-"+day.padStart(2,"0"):ym;
  }
  function doiKey(raw){
    const key=text(raw).replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,"").toLowerCase();
    if(g.SkyResults?.doiKey)return g.SkyResults.doiKey(key);
    return /^10\.\d{4,9}\/[^\s<>"\\]+$/.test(key) && !key.split("/").some(s=>s===".."||s===".")?key:"";
  }
  function arxivKey(raw){
    const key=text(raw).replace(/^(?:arxiv:\s*|https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/|10\.48550\/arxiv\.)/i,"").replace(/[?#].*$/,"");
    if(g.SkyResults?.arxivKey)return g.SkyResults.arxivKey(key);
    const m=/^(\d{4}\.\d{4,5}|[a-z][a-z.\-]*\/\d{7})(?:v\d+)?(?:\.pdf)?$/i.exec(key);
    return m?m[1].toLowerCase():"";
  }
  function names(value){
    return asList(value).filter(a=>!a?.creatorType||a.creatorType==="author").map(a=>{
      if(typeof a==="string")return text(a);
      return text(a?.literal||a?.name)||[text(a?.family||a?.lastName),text(a?.given||a?.firstName)].filter(Boolean).join(", ");
    }).filter(Boolean).join("; ");
  }
  function citation(item){
    const r=item?.data||item||{};
    const title=plain(first(r.title)||r.zhTitle);
    const authors=names(r.author||r.authors||r.creators);
    const date=dateOf(r.issued)||dateOf(r.date)||dateOf(r.publicationDate)||dateOf(r.year||r.publicationYear);
    const url=text(r.URL||r.url);
    const doi=doiKey(r.DOI||r.doi)||doiKey(url);
    const arxivId=arxivKey(r.arxivId||r.arxiv||r.arxivBaseId||r.eprint)||arxivKey(url)||arxivKey(doi)||
      arxivKey(text(r.extra).match(/\barxiv:\s*(\S+)/i)?.[1]);
    const venue=plain(first(r["container-title"])||r.publicationTitle||r.venue||r.journal||r.proceedingsTitle||r.university||r.institution);
    return {title,authors,year:date.slice(0,4),date,doi,arxivId,venue};
  }
  function json(input){
    let data;
    try { data=JSON.parse(input); }catch{invalid();}
    if(data?.format?.startsWith?.("sky-"))throw Error("请从「备份与迁移」导入阅读记录或私人备份。");
    return asList(data?.items||data?.references||data?.records||data)
      .filter(item=>!["attachment","note","annotation"].includes((item?.data||item)?.itemType)).map(citation);
  }
  const formula=/^[=+\-@＝＋－＠]/;
  const cell=s=>'"'+(formula.test(s)?"'":"")+s.replace(/"/g,'""')+'"';
  function csv(input){
    const header=input.split(/\r?\n/,1)[0];
    const separators=[",",";","\t"];
    const delimiter=separators.sort((a,b)=>header.split(b).length-header.split(a).length)[0];
    let quoted=false,field="",row=[],keys;
    const result=[];
    const fields={
      title:["title","papertitle","articletitle","documenttitle","题名","标题","论文标题","文献题名","文献标题","篇名"],
      authors:["authors","author","creators","作者","论文作者"],
      date:["date","issued","publicationdate","发表日期","出版日期","日期"],
      year:["year","publicationyear","年份","年","出版年","发表年份"],
      doi:["doi","doiurl"],arxivId:["arxiv","arxivid","eprint","arxiv编号"],
      venue:["venue","journal","publicationtitle","sourcetitle","container-title","期刊名","出版物","期刊","来源","来源出版物"],
      url:["url","网址"]
    };
    const aliases=new Map();
    for(const [key,values] of Object.entries(fields))for(const name of values)aliases.set(name.replace(/-/g,""),key);
    function push(){
      if(!keys){
        keys=row.map(s=>aliases.get(s.trim().toLowerCase().replace(/[\s._-]/g,"")));
        if(!keys.includes("title"))throw Error("CSV 需要含有 title 或题名列。");
      }else{
        const item=Object.create(null);
        keys.forEach((k,i)=>{
          if(!k||!row[i])return;
          const value=row[i];
          item[k]=value.startsWith("'")&&formula.test(value.slice(1))?value.slice(1):value;
        });
        if(item.title)result.push(citation(item));
      }
      row=[];
    }
    for(let i=0;i<=input.length;i++){
      const ch=input[i];
      if(quoted){
        if(ch==null)invalid();
        if(ch!=='"')field+=ch;
        else if(input[i+1]==='"'){field+='"';i++;}
        else quoted=false;
      }else if(ch==='"'&&!field)quoted=true;
      else if(ch===delimiter||ch==="\r"||ch==="\n"||ch==null){
        row.push(field);field="";
        if(ch!==delimiter){
          push();
          if(ch==="\r"&&input[i+1]==="\n")i++;
        }
      }else field+=ch;
    }
    return result;
  }
  function ris(input){
    const rows=[];
    let record=Object.create(null),active="";
    function emit(){
      const r=record,title=first(r.TI||r.T1||r.CT);
      if(title)rows.push(citation({title,authors:r.AU||r.A1,date:first(r.DA||r.Y1||r.PY),year:first(r.PY),
        venue:first(r.JF||r.JO||r.JA||r.T2||r.BT||r.PB),
        doi:first(r.DO)||(r.UR||[]).map(doiKey).find(Boolean),
        arxivId:[...(r.AN||[]),...(r.UR||[]),...(r.ID||[])].map(arxivKey).find(Boolean)}));
      record=Object.create(null);active="";
    }
    for(const line of input.split(/\r\n?|\n/)){
      const field=/^([A-Z0-9]{2})\s*-\s?(.*)$/.exec(line);
      if(!field){
        if(active && line.trim())record[active][record[active].length-1]+=" "+line.trim();
        continue;
      }
      const [,tag,value]=field;
      if(tag==="TY"||tag==="ER")emit();
      if(tag==="ER")continue;
      (record[tag]??=[]).push(value);active=tag;
    }
    emit();return rows;
  }
  const untex=value=>text(value).replace(/\\(?:textit|textbf|emph|mathrm|textrm|textsc|rm|it|bf)\b/g,"")
    .replace(/\\(?:textbackslash|textasciitilde|textasciicircum)\{\}|\\[{}&$%#_]|[{}]/g,s=>
      ({"\\textbackslash{}":"\\","\\textasciitilde{}":"~","\\textasciicircum{}":"^"})[s]||(s.length===2?s[1]:""));
  const tex=value=>text(value).replace(/[\\{}&$%#_~^]/g,s=>({"\\":"\\textbackslash{}","~":"\\textasciitilde{}","^":"\\textasciicircum{}"})[s]||"\\"+s);
  function bibNames(raw){
    if(!raw)return [];
    // "and" inside a braced institutional name is literal.
    const authors=[];
    let depth=0,start=0;
    for(let i=0;i<raw.length;i++){
      if(raw[i]==="\\"){i++;continue;}
      if(raw[i]==="{")depth++;
      if(raw[i]==="}" && depth)depth--;
      if(!depth && /^\sand\s$/i.test(raw.slice(i,i+5))){
        authors.push(untex(raw.slice(start,i)));start=i+5;i+=4;
      }
    }
    authors.push(untex(raw.slice(start)));
    return authors.filter(Boolean);
  }
  // A small iterative BibTeX scanner. Braced title groups, literal commas,
  // quoted fields and escaped delimiters must not split a record.
  function bib(input){
    const records=[],macros=new Map();
    let i=0,expanded=0;
    function skip(){
      while(i<input.length){
        if(/\s/.test(input[i]))i++;
        else if(input[i]==="%"){while(i<input.length&&input[i]!=="\n")i++;}
        else break;
      }
    }
    function group(open){
      const end=open==="{"?"}":open==="("?")":'"';
      const start=++i;
      let depth=0;
      while(i<input.length){
        const ch=input[i++];
        if(ch==="\\"){i++;continue;}
        if(ch===end && !depth)return input.slice(start,i-1);
        if(ch==="{")depth++;
        if(ch==="}" && depth)depth--;
      }
      invalid();
    }
    function value(key){
      const parts=[];
      let size=0;
      do{
        skip();
        const c=input[i];
        if(c==="{" || c==='"')parts.push(group(c));
        else{
          const start=i;
          while(i<input.length&&!/[\s,#})]/.test(input[i]))i++;
          if(start===i)invalid();
          const token=input.slice(start,i);
          parts.push(macros.get(token.toLowerCase())??token);
        }
        const length=parts.at(-1).length;
        // Bound expansion of chained @string macros before joining values.
        if((size+=length)>2*1024*1024 || (expanded+=length)>64*1024*1024)throw Error("BibTeX 字段过长，请检查缩写或拆分文件。");
        skip();
        if(input[i]!=="#")break;
        i++;
      }while(i<input.length);
      return key==="author"?parts.join(""):untex(parts.join(""));
    }
    while(i<input.length){
      skip();
      if(input[i]!=="@"){i++;continue;}
      const start=++i;
      while(i<input.length&&/[a-z]/i.test(input[i]))i++;
      const kind=input.slice(start,i).toLowerCase();
      skip();
      const open=input[i],close=open==="{"?"}":")";
      if(!kind||!["{","("].includes(open))continue;
      if(["comment","preamble"].includes(kind)){group(open);continue;}
      i++;
      if(kind!=="string"){
        while(i<input.length && input[i]!=="," && input[i]!==close)i++;
        if(input[i]===close){i++;continue;}
        i++;
      }
      const fields=Object.create(null);
      while(i<input.length){
        skip();
        if(input[i]===close)break;
        const begin=i;
        while(i<input.length&&/[\w:.-]/.test(input[i]))i++;
        const key=input.slice(begin,i).toLowerCase();skip();
        if(!key||input[i++]!=="=")invalid();
        fields[key]=value(key);
        if(kind==="string")macros.set(key,fields[key]);
        if(input[i]===close)break;
        if(input[i++]!==",")invalid();
      }
      if(input[i++]!==close)invalid();
      if(kind==="string"||!fields.title)continue;
      records.push(citation({...fields,authors:undefined,author:bibNames(fields.author),
        venue:fields.journal||fields.journaltitle||fields.booktitle||fields.school||fields.institution||fields.publisher}));
    }
    return records;
  }
  function parse(input,extension){
    if(typeof input!=="string")invalid();
    if(input.length>32*1024*1024)throw Error("请分批导入题录，每次不超过 32 MiB。");
    const key=ext(extension);
    const reader=({bib,ris,csv,json})[key];
    if(!["bib","ris","csv","json"].includes(key))invalid();
    const rows=reader(input.replace(/^\uFEFF/,"").trimStart()).filter(r=>r.title);
    if(!rows.length)throw Error("文件中未找到含题名的文献。");
    if(rows.length>50000)throw Error("请分批导入题录，每次不超过五万条。");
    return rows;
  }
  function exportKind(row){
    switch(row?.publicationType){
      case "journal-article":return ["article","JOUR","article-journal"];
      case "book":return ["book","BOOK","book"];
      case "book-chapter":case "chapter":return ["incollection","CHAP","chapter"];
      case "dissertation":return [row.degree==="master"?"mastersthesis":row.degree==="doctor"?"phdthesis":"misc","THES","thesis"];
      case "proceedings-article":case "conference-abstract":return ["inproceedings","CONF","paper-conference"];
      case "report":return ["techreport","RPRT","report"];
      case "dataset":return ["misc","DATA","dataset"];
      default:return ["misc","GEN","article"];
    }
  }
  function format(rows,extension){
    if(!Array.isArray(rows)||!rows.length)throw Error("请先选择文献。");
    const data=rows.map(citation),key=ext(extension);
    if(data.some(r=>!r.title))throw Error("有文献缺少题名，无法导出。");
    const authorList=r=>r.authors.split(/\s*;\s*/).filter(Boolean);
    if(key==="csv"){
      const keys=["title","authors","year","date","doi","arxivId","venue"];
      return "\uFEFF"+keys.join(",")+"\r\n"+data.map(r=>keys.map(k=>cell(r[k])).join(",")).join("\r\n")+"\r\n";
    }
    if(key==="json")return JSON.stringify(data.map((r,i)=>({
      id:"ref"+(i+1),type:exportKind(rows[i])[2],title:r.title,author:authorList(r).map(literal=>({literal})),
      ...(r.date?{issued:{"date-parts":[r.date.split("-").map(Number)]}}:{}),
      ...(r.venue?{"container-title":r.venue}:{}),...(r.doi?{DOI:r.doi}:{}),
      ...(r.arxivId?{URL:"https://arxiv.org/abs/"+r.arxivId}:{})
    })),null,2)+"\n";
    if(key==="ris")return data.map((r,i)=>["TY  - "+exportKind(rows[i])[1],"TI  - "+r.title,...authorList(r).map(a=>"AU  - "+a),
      r.venue&&"T2  - "+r.venue,r.year&&"PY  - "+r.year,r.date&&"DA  - "+r.date.replace(/-/g,"/"),
      r.doi&&"DO  - "+r.doi,r.arxivId&&"UR  - https://arxiv.org/abs/"+r.arxivId,"ER  - "].filter(Boolean).join("\r\n")).join("\r\n\r\n")+"\r\n";
    if(key==="bib")return data.map((r,i)=>{
      const [kind]=exportKind(rows[i]), venue=({mastersthesis:"school",phdthesis:"school",techreport:"institution",inproceedings:"booktitle",incollection:"booktitle"})[kind]||"journal";
      const fields={title:r.title,author:authorList(r).map(name=>/\sand\s/i.test(name)?"{"+tex(name)+"}":tex(name)).join(" and "),[venue]:r.venue,year:r.year,date:r.date,doi:r.doi,
        archivePrefix:r.arxivId?"arXiv":"",eprint:r.arxivId};
      return "@"+kind+"{ref"+(i+1)+",\n"+Object.entries(fields).filter(([,v])=>v).map(([k,v])=>"  "+k+" = {"+(k==="author"?v:tex(v))+"}").join(",\n")+"\n}";
    }).join("\n\n")+"\n";
    invalid();
  }
  g.SkyCitation=Object.freeze({parse,format});
})(typeof window==="undefined"?globalThis:window);
