// Personal material is never embedded into a shared catalogue or sent to the web server.
(() => {
  "use strict";
  const bridge = location.protocol === "skylibrary:" && window.webkit?.messageHandlers?.reading;
  const call = (op, fields = {}) => bridge.postMessage({op, ...fields});
  const prefix = "sky.public.reading.v1.";
  const format = "sky-reading-v1", fullFormat = "sky-library-private-v2";
  const MiB=1024*1024, pdfLimit=32*MiB, importLimit=128*MiB, volumeLimit=60*MiB;
  const valid = id => typeof id === "string" && id.length > 0 && id.length <= 2048 && !/[\u0000-\u001f]/.test(id);
  const object = v => v && typeof v==="object" && !Array.isArray(v);
  const bytes = text => typeof TextEncoder==="function" ? new TextEncoder().encode(text).length : unescape(encodeURIComponent(text)).length;
  const equal = (a,b) => JSON.stringify(a)===JSON.stringify(b);
  const conflict = current => Object.assign(new Error("其他窗口修改了这篇文献，请核对后再保存。"),{current});
  function clean(input) {
    const v = object(input) ? input : {};
    const cleanValue = {
      star: v.star === true, state: ["todo","reading","done"].includes(v.state) ? v.state : "",
      note: typeof v.note==="string" ? v.note.slice(0,50000) : "",
      tags: Array.isArray(v.tags) ? [...new Set(v.tags.filter(t=>typeof t==="string").map(t=>t.trim().slice(0,48)).filter(Boolean))].slice(0,32) : [],
      updated: Number.isFinite(v.updated) ? v.updated : 0
    };
    // Keep snapshots inline so that reverting a note is itself an atomic edit.
    if(Array.isArray(v.history)){
      let budget=150000;
      cleanValue.history=[];
      for(const entry of v.history.slice(0,8)){
        if(!entry?.note || typeof entry.note!=="string" || entry.note.length>50000)continue;
        if((budget-=entry.note.length)<0)break;
        cleanValue.history.push({note:entry.note,updated:Number.isFinite(entry.updated)?entry.updated:0});
      }
    }
    return cleanValue;
  }
  // A malformed field must never be silently replaced with an empty value
  // when a user toggles another field, such as a favourite.
  const validValue=v=>object(v) &&
    (v.note==null || typeof v.note==="string" && v.note.length<=50000) &&
    (v.tags==null || Array.isArray(v.tags) && v.tags.length<=32 && v.tags.every(t=>typeof t==="string" && t.length<=48)) &&
    (v.star==null || typeof v.star==="boolean") &&
    (v.state==null || ["","todo","reading","done"].includes(v.state)) &&
    (v.history==null || Array.isArray(v.history) && v.history.length<=8 &&
      v.history.every(h=>typeof h?.note==="string" && h.note.length<=50000) &&
      v.history.reduce((n,h)=>n+h.note.length,0)<=150000);
  const used = v => !!(v?.star || v?.state || v?.note || v?.tags?.length || v?.history?.length);
  function decodeBackup(text) {
    const data = JSON.parse(text,(key,value)=>{
      if(["__proto__","prototype","constructor"].includes(key))throw Error("备份格式异常");
      return value;
    });
    if (![format,fullFormat].includes(data?.format) || !Array.isArray(data.records) || data.records.length>50000 ||
        data.records.some(r=>!valid(r?.id) || !validValue(r.value) ||
          ["title","doi","arxivId","sourceUrl"].some(k=>r[k]!=null && typeof r[k]!=="string"))) {
      throw new Error("请选择本应用导出的阅读记录或私人备份 JSON 文件");
    }
    if(data.format===fullFormat){
      if(!Array.isArray(data.attachments) || data.attachments.some(a=>!valid(a?.id) || typeof a.name!=="string" ||
        typeof a.body!=="string" || a.body.length>45*MiB || !a.body.startsWith("JVBERi0") || !/^[A-Za-z0-9+/]+={0,2}$/.test(a.body))){
        throw Error("备份中的 PDF 数据无效");
      }
      for(const a of data.attachments)pdfBlob(a.body);
    }
    return data;
  }
  const parseBackup=text=>decodeBackup(text).records;
  const doi=v=>typeof v==="string"?v.toLowerCase().trim().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/,""):"";
  const arxiv=v=>typeof v==="string"?v.toLowerCase().trim().replace(/^(?:arxiv:\s*|https?:\/\/arxiv\.org\/(?:abs|pdf)\/)/,"").replace(/(?:v\d+)?(?:\.pdf)?$/,""):"";
  const title=v=>typeof v==="string"?v.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]+/gu,""):"";
  function identifiers(w){
    const keys=new Set();
    for(const value of [w.doi,...(w.versionDois||[]),...(w.events||[]).map(e=>e.doi)]){
      if(doi(value))keys.add("doi:"+doi(value));
    }
    for(const value of [w.arxivId,w.arxivBaseId,...(w.events||[]).map(e=>e.arxivId)]){
      if(arxiv(value))keys.add("arxiv:"+arxiv(value));
    }
    const source=w.links?.source||w.sourceUrl;
    if(typeof source==="string" && source.startsWith("https://"))keys.add("source:"+source);
    return keys;
  }
  function matcher(rows,resolveId) {
    const indexes=new Map(), byId=new Map();
    const add=(key,id)=>indexes.set(key,indexes.has(key)&&indexes.get(key)!==id?null:id);
    for(const w of rows){
      byId.set(w.id,w);
      for(const k of identifiers(w))add(k,w.id);
      if(title(w.title))add("title:"+title(w.title),w.id);
    }
    return entry=>{
      const direct=resolveId(entry.id), known=byId.get(direct);
      const keys=identifiers({doi:entry.doi,arxivId:entry.arxivId,sourceUrl:entry.sourceUrl});
      const found=new Set([...keys].map(k=>indexes.get(k)).filter(Boolean));
      if(known)found.add(direct);
      if(found.size>1)return;
      if(found.size){
        const [id]=found, target=byId.get(id);
        // A different DOI on an unrelated record must not inherit the note.
        if(keys.size && identifiers(target).size && ![...keys].some(k=>identifiers(target).has(k)))return;
        if(known?.localOnly && !keys.size && entry.title && title(entry.title)!==title(known.title))return;
        return id;
      }
      // Older v1 exports carry only a random local id and the title.
      if(!keys.size && title(entry.title))return indexes.get("title:"+title(entry.title));
    };
  }
  async function encoded(blob){
    if(!blob || !blob.size || blob.size>pdfLimit)throw Error("单个 PDF 须小于等于 32 MiB");
    if((await blob.slice(0,5).text())!=="%PDF-")throw Error("请选择有效的 PDF 文档");
    const data=new Uint8Array(await blob.arrayBuffer()), parts=[];
    for(let pos=0;pos<data.length;pos+=24576)parts.push(btoa(String.fromCharCode(...data.subarray(pos,pos+24576))));
    return parts.join("");
  }
  function pdfBlob(body){
    const binary=atob(body);
    if(!binary.startsWith("%PDF-") || binary.length>pdfLimit)throw Error("无法读取 PDF 或文件超过 32 MiB");
    const bytes=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
    return new Blob([bytes],{type:"application/pdf"});
  }
  // WebView2 receives small acknowledged chunks. Avoid splitting a surrogate
  // pair because the native bridge validates each chunk as UTF-8.
  async function windowsExport(name,body){
    const view=window.chrome.webview,type="sky-export-text",offsets=[0];
    for(let start=0;start<body.length;){
      let end=Math.min(start+MiB,body.length);
      const last=body.charCodeAt(end-1);
      if(end<body.length && last>=0xd800 && last<=0xdbff)end--;
      offsets.push(end);start=end;
    }
    const total=offsets.length-1;
    for(let index=1;index<=total;index++){
      const text=body.slice(offsets[index-1],offsets[index]);
      const accepted=await new Promise((resolve,reject)=>{
        const reply=event=>{
          if(event.data?.type!==type)return;
          view.removeEventListener("message",reply);
          if(event.data.error)reject(Error(event.data.error));
          else resolve(event.data.ok===true);
        };
        view.addEventListener("message",reply);
        try{view.postMessage({type,name,text,index,total});}
        catch(error){view.removeEventListener("message",reply);reject(error);}
      });
      if(!accepted)return false;
    }
    return true;
  }
  function filePicker(accept) {
    return new Promise(resolve=>{
      const input=document.createElement("input");
      input.type="file";
      input.accept=accept;
      input.addEventListener("change",()=>resolve(input.files[0] || null));
      input.addEventListener("cancel",()=>resolve(null));
      input.click();
    });
  }
  // Store PDFs separately so rendering the list never loads the PDFs into memory.
  let db;
  function files(action, id, value) {
    if (!db) db = new Promise((resolve,reject)=>{
      const req=indexedDB.open("sky-public-pdfs",1);
      req.onupgradeneeded=()=>req.result.createObjectStore("files");
      req.onerror=()=>reject(new Error("浏览器未开放本地附件存储。可使用 Mac 应用关联文件。"));
      req.onsuccess=()=>resolve(req.result);
    });
    return db.then(handle=>new Promise((resolve,reject)=>{
      const tx=handle.transaction("files",action==="get"?"readonly":"readwrite");
      const store=tx.objectStore("files");
      const req=action==="put"||action==="add"?store[action](value,id):store[action](id);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error || new Error("附件写入失败"));
    }));
  }
  function weeklyStore(){
    const busy=window.SkyWeeklyActivity?.();
    if(busy)throw Error("请先暂停每周检索并保存设置，再备份或导入。");
    if(window.SkyWeeklyLoadError || !window.SkyLocal)throw Error("本机周报库未就绪，请重新载入。");
    return window.SkyLocal;
  }
  // Only accept a known schema. Nothing from a backup initiates a search.
  async function mergeWeekly(incoming,rows) {
    const S=weeklyStore(), E=window.SkyWeeklyEngine;
    const checkedWeek=week=>{
      const w=E.weekOf(week?.start);
      return w.id===week?.id && w.start===week.start && w.end===week.end;
    };
    const citation=r=>object(r) && typeof r.title==="string" && !!r.title.trim() &&
      ["versionTitles","versionDois"].every(k=>!r[k] || (Array.isArray(r[k]) && r[k].every(v=>typeof v==="string"))) &&
      ["date","doi","arxivId","journal","abstract","reason","kind","publicationType","authors","source","url","urlSource","institution","noticeId","sourceUrl"].every(k=>r[k]==null || typeof r[k]==="string");
    const o=incoming?.options;
    if(incoming?.version!==1 || !object(incoming.keywords) || !object(o) || !Array.isArray(o.sources) ||
       !o.sources.length || !o.sources.every(s=>E.providers.includes(s)) || typeof o.customOnly!=="boolean" ||
       !Number.isInteger(o.maxPages) || o.maxPages<0 || o.maxPages>10 ||
       !Array.isArray(incoming.items) || !Array.isArray(incoming.history||[]) || !Array.isArray(incoming.queue||[])){
      throw Error("备份中的周报设置或列表损坏，未导入。");
    }
    const keywords=E.normalize(incoming.keywords);
    if(o.customOnly && !keywords.custom?.length)throw Error("自定义检索词缺失，未导入。");
    const history=incoming.history||[], limit=incoming.historyLimit??20, mb=incoming.historyMiB??2;
    if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(mb)||mb<1||mb>8||
       history.some(h=>!checkedWeek(h?.week)||!Array.isArray(h.sources)||!object(h.counts)||
         !Array.isArray(h.issues)||!h.issues.every(object)||
         ["rows","updated","undated"].some(k=>!Array.isArray(h[k])||!h[k].every(citation)))){
      throw Error("检索历史格式异常，未导入。");
    }
    for(const item of incoming.items){
      const manual=item?.row?.source==="import" && item.week===null && item.row.topic==="custom" &&
        item.row.publicationType==="imported" && ["unknown","year","month","day"].includes(item.row.datePrecision) &&
        typeof item.row.date==="string" && /^(?:\d{4}(?:-\d{2}(?:-\d{2})?)?)?$/.test(item.row.date);
      if(!/^local-[0-9a-f]{32}$/.test(item?.id) || !citation(item.row) ||
          !manual && (item.row.source==="import" || !checkedWeek(item.week) ||
          E.weekOf(item.row.date).id!==item.week.id || !S.classify(item.row,[]).add)){
        throw Error("本机题录的标识、日期或来源无效，未导入。");
      }
    }
    const tasks=[...(incoming.run?[incoming.run]:[]),...(incoming.queue||[])];
    const safe=tasks.filter(r=>window.SkyWeeklyValidRun?.(r)===true);
    const stats={added:0,tasks:0,invalidTasks:tasks.length-safe.length,history:0,settings:false};
    let merged;
    await S.edit(s=>{
      const defaults=S.fresh(), previous=new Map(s.items.map(i=>[i.id,i]));
      const untouched=!s.run && !s.queue?.length && !s.history?.length && !s.items.length &&
        equal(s.options,defaults.options) && equal(s.keywords,defaults.keywords) &&
        (s.historyLimit??20)===(defaults.historyLimit??20) && (s.historyMiB??2)===(defaults.historyMiB??2);
      if(untouched){
        s.keywords=keywords;s.options={customOnly:o.customOnly,sources:[...new Set(o.sources)],maxPages:o.maxPages,searchVersion:2};
        s.historyLimit=limit;s.historyMiB=mb;stats.settings=true;
      }
      const ids=new Set(rows.flatMap(w=>[w.id,...(w.aliases||[])]));
      const newRows=[];
      for(const item of incoming.items){
        if(previous.has(item.id)){
          if(!equal(previous.get(item.id).row,item.row))throw Error("本机已有同编号的不同题录，未导入。");
          continue;
        }
        if(ids.has(item.id))throw Error("备份中的文献编号与本机冲突，未导入。");
        previous.set(item.id,item);
        newRows.push(item.row);
      }
      // Use the citation importer's extra title/author/year check for undated
      // works. Preserve unclaimed private IDs across migration, especially for
      // records that never had a DOI or arXiv identifier.
      const signature=r=>JSON.stringify([r.title,r.date,r.authors,r.doi,r.arxivId,r.source]);
      const originals=new Map(incoming.items.map(item=>[signature(item.row),item.id]));
      const before=s.items.length;
      const manual=newRows.filter(r=>r.source==="import");
      if(manual.length)S.importCitations(s.items,manual,rows);
      if(newRows.length>manual.length)S.append(s.items,newRows.filter(r=>r.source!=="import"),rows);
      const taken=new Set([...ids,...s.items.slice(0,before).map(item=>item.id)]);
      for(const item of s.items.slice(before)){
        const original=originals.get(signature(item.row));
        if(original && !taken.has(original))item.id=original;
        taken.add(item.id);
      }
      stats.added=s.items.length-before;
      merged=S.catalogue({works:rows},s.items).works;
      s.queue??=[];s.history??=[];
      const transferred=new Set([s.run,...s.queue].filter(Boolean).map(r=>JSON.stringify(r)));
      for(const r of safe){
        const identity=JSON.stringify(r);
        if(transferred.has(identity))continue;
        if(s.run)s.queue.push(r);else s.run=r;
        transferred.add(identity);stats.tasks++;
      }
      const archived=new Set(s.history.map(h=>JSON.stringify(h)));
      for(const h of history)if(!archived.has(JSON.stringify(h))){
        archived.add(JSON.stringify(h));s.history.push(h);stats.history++;
      }
      if(bytes(JSON.stringify(s))>50*MiB)throw Error("合并将超过本机 50 MiB 上限，已保留原库与检索历史。");
    });
    return {rows:merged,stats};
  }
  function create(rows) {
    const records=new Map(), keys=new Map(), byId=new Map(), names=new Map(), seen=new Map();
    const lastSnapshot=new Map();
    let writable = true, match;
    for (const w of rows) {
      byId.set(w.id,w);
      for (const alias of w.aliases || []) {
        if (!valid(alias) || alias===w.id) continue;
        if (names.has(alias) && names.get(alias)!==w.id) names.set(alias,null);
        else names.set(alias,w.id);
      }
    }
    const resolveId = id => byId.has(id) ? id : names.get(id) || id;
    function register(id, value) {
      const work=resolveId(id), previous=keys.get(work);
      records.set(id,value);
      if (!previous || !used(records.get(previous)) && used(value) || id===work && used(value)) keys.set(work,id);
    }
    function readRow(row) {
      const v=JSON.parse(row.body);
      if(!valid(row.id)||!validValue(v))throw Error("阅读记录损坏");
      return {...clean(v),pdf:row.pdf || (!bridge && v.pdf) || ""};
    }
    const get = id => records.get(keys.get(resolveId(id))||id) || clean();
    const markSeen = id => seen.set(resolveId(id),get(id));
    const protect = () => { if(!writable) throw new Error("当前环境无法保存个人资料，请使用桌面应用或本机网页"); };
    async function loadAll() {
      if(bridge)return call("list");
      const saved=[];
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);
        if(key?.startsWith(prefix))saved.push({id:key.slice(prefix.length),body:localStorage.getItem(key)});
      }
      return saved;
    }
    async function open() {
      try {
        if (!bridge) {
          const probe="sky-probe-"+Date.now();
          localStorage.setItem(probe,"1"); localStorage.removeItem(probe);
        }
        const all=(await loadAll()).map(row=>[row.id,readRow(row)]);
        records.clear();keys.clear();seen.clear();lastSnapshot.clear();
        for(const [id,v] of all)register(id,v);
        for(const work of keys.keys())markSeen(work);
        writable=true;
      } catch (error) {
        writable=false;
        throw new Error("未能打开个人资料，当前仅可阅读。请检查存储权限。");
      }
    }
    // Reads and writes are synchronous while holding a Web Lock on Windows.
    // On Mac, compare the original serialized body in the SQLite write itself.
    function lock(id,fn) {
      const locks=window.navigator?.locks;
      return !bridge && locks ? locks.request(prefix+id,fn) : fn();
    }
    async function save(work,patch,options={}) {
      protect();
      work=resolveId(work);
      const id=keys.get(work)||work;
      if(!valid(id))throw Error("无效文献标识");
      if(typeof patch.note==="string" && patch.note.length>50000)throw Error("每篇笔记上限 50,000 字，请分段保留。");
      if(Array.isArray(patch.tags)){
        const tags=[...new Set(patch.tags.map(t=>t.trim()).filter(Boolean))];
        if(tags.length>32 || tags.some(t=>t.length>48))throw Error("每篇最多 32 个标签，每个不超过 48 字。");
      }
      return lock(work,async()=>{
        for(let attempt=0;attempt<4;attempt++){
          const row=bridge?(await call("list",{id})).find(r=>r.id===id):{id,body:localStorage.getItem(prefix+id)||"{}"};
          const latest=row?readRow(row):{...clean(),pdf:""};
          if(options.emptyOnly && used(latest))return false;
          const base=options.expected||seen.get(work)||clean();
          let next=clean({...latest,...patch,updated:patch.updated||Date.now()});
          for(const key of ["note","tags"]){
            if(key in patch && !options.emptyOnly && !equal(latest[key],base[key]) && !equal(latest[key],next[key]))throw conflict(latest);
          }
          const changed=next.note!==latest.note, now=Date.now();
          const snapshot=changed && latest.note && (options.checkpoint || !options.typing || now-(lastSnapshot.get(id)||0)>120000);
          if(snapshot)next=clean({...next,history:[{note:latest.note,updated:latest.updated},...(latest.history||[])]});
          const pdf=bridge ? latest.pdf : patch.pdf ?? latest.pdf;
          if(bridge) {
            const ok=await call("save",{id,body:JSON.stringify(next),expected:row?.body||"{}"});
            if(ok===false)continue;
            if(!ok)throw Error("未能保存阅读记录");
          } else localStorage.setItem(prefix+id,JSON.stringify({...next,pdf}));
          if(snapshot)lastSnapshot.set(id,now);
          if(options.checkpoint)lastSnapshot.delete(id);
          register(id,{...next,pdf});
          const acknowledged={...base};
          for(const key of ["note","tags"])if(key in patch)acknowledged[key]=next[key];
          seen.set(work,acknowledged);
          return true;
        }
        throw Error("其他窗口正在保存，请稍后重试。");
      });
    }
    async function reload(work) {
      const id=keys.get(resolveId(work))||work;
      const row=bridge?(await call("list",{id})).find(r=>r.id===id):{id,body:localStorage.getItem(prefix+id)||"{}"};
      register(id,row?readRow(row):{...clean(),pdf:""});
      markSeen(work);return get(work);
    }
    async function getPdf(work){
      protect();
      const id=keys.get(resolveId(work))||work;
      if(!valid(id) || !byId.has(resolveId(work)))throw Error("未找到文献");
      const file=bridge?pdfBlob(await call("readPDF",{id})):await files("get",id);
      if(!file || file.size>pdfLimit || (await file.slice(0,5).text())!=="%PDF-")throw Error("未关联可读取的 PDF 或文件超过 32 MiB");
      return file;
    }
    async function batchAttach(work,file,label=file?.name){
      protect();
      const id=keys.get(resolveId(work))||work;
      if(!valid(id) || !byId.has(resolveId(work)))throw Error("未找到文献");
      if(get(work).pdf)throw Error("已有 PDF，保留原文件");
      const name=String(label||"附件.pdf").split(/[\\/]/).pop().replace(/[\u0000-\u001f]/g,"").slice(-255);
      if(!/\.pdf$/i.test(name)||!file || file.size>pdfLimit || (await file.slice(0,5).text())!=="%PDF-")throw Error("PDF 无效或超过 32 MiB");
      if(bridge){
        if(!await call("copyPDF",{id,name,body:await encoded(file)}))throw Error("未能保存 PDF");
        register(id,{...get(work),pdf:name});
      } else {
        await files("add",id,file.slice(0,file.size,"application/pdf"));
        try {await save(work,{pdf:name});}
        catch(error){await files("delete",id);throw error;}
      }
      return true;
    }
    async function pdf(op,work) {
      protect();
      const id=keys.get(work)||work;
      if (bridge) {
        const result=await call(op,{id});
        if (result && op!=="open") register(id,{...get(work),pdf:op==="attach"?result:""});
        return;
      }
      if (op==="open") {
        const blob=await files("get",id);
        if (!blob) throw new Error("浏览器找不到该附件，请重新关联");
        const url=URL.createObjectURL(blob);
        if (location.hostname === "reader.sky-library.invalid") {
          const dialog = document.createElement("dialog");
          dialog.className = "pdf-viewer";
          const button = document.createElement("button");
          button.className = "button secondary"; button.textContent = "关闭 PDF";
          const preview = document.createElement("iframe");
          preview.title = "本地 PDF"; preview.src = url;
          button.onclick = () => dialog.close();
          dialog.onclose = () => { dialog.remove(); URL.revokeObjectURL(url); };
          dialog.append(button, preview); document.body.append(dialog); dialog.showModal();
          return;
        }
        const a=document.createElement("a"); a.href=url; a.target="_blank"; a.rel="noopener"; a.click();
        setTimeout(()=>URL.revokeObjectURL(url),120000);
      } else if (op==="attach") {
        const file=await filePicker(".pdf,application/pdf"); if (!file) return;
        if ((await file.slice(0,5).text())!=="%PDF-") throw new Error("请选择有效的 PDF 文档");
        await files("put",id,file.slice(0,file.size,"application/pdf"));
        await save(work,{pdf:file.name});
      } else if (op==="detach") {
        await files("delete",id); await save(work,{pdf:""});
      }
    }
    function description(id){
      const w=byId.get(resolveId(id));
      return {id,title:w?.title||"",doi:w?.doi||"",arxivId:w?.arxivId||w?.arxivBaseId||"",sourceUrl:w?.links?.source||""};
    }
    async function backup({full=false,attachments=false}={}){
      protect();
      const created=new Date().toISOString();
      const base={format:full?fullFormat:format,created,records:[]};
      const details={count:0,parts:0,attachments:0,skipped:[]};
      if(full)base.attachments=[];
      let volume={...base}, size=0;
      if(full){
        const store=weeklyStore();
        volume.weekly=await (store.freshRead?.() || store.read());
        size=bytes(JSON.stringify(volume.weekly));
      }
      const outName=full?"私人备份":"阅读记录";
      async function flush(last=false){
        const part=(details.parts||!last)?details.parts+1:0;
        const body=JSON.stringify({...volume,part,last});
        if(bytes(body)>importLimit)throw Error("备份分卷过大，未能导出");
        const name="天文文献库-"+outName+(part?"-"+String(part).padStart(3,"0"):"")+".json";
        const win=location.hostname==="reader.sky-library.invalid" && window.chrome?.webview;
        if(bridge||win){
          const exported=bridge?await call("export",{body,part,full}):await windowsExport(name,body);
          if(!exported){
            if(details.parts)throw Error("备份已中断，仅导出 "+details.parts+" 个分卷。");
            return false;
          }
        }else{
          const url=URL.createObjectURL(new Blob([body],{type:"application/json"}));
          const a=document.createElement("a");a.href=url;a.download=name;a.click();
          setTimeout(()=>URL.revokeObjectURL(url),10000);
        }
        details.parts++;volume={...base,records:[],...(full?{attachments:[]}:{})};size=0;
        return true;
      }
      async function add(section,value){
        const n=bytes(JSON.stringify(value))+1;
        if((size+n>volumeLimit || volume[section].length>=50000) && !await flush())return false;
        volume[section].push(value);size+=n;return true;
      }
      const linked=[];
      for(const row of await loadAll()){
        const v=readRow(row);
        if(used(v)){
          if(!await add("records",{...description(row.id),value:clean(v)}))return;
          details.count++;
        }
        if(full && attachments && v.pdf)linked.push([row.id,v.pdf]);
      }
      for(const [id,name] of linked){
        let body;
        try{body=await encoded(await getPdf(id));}
        catch(error){
          if(/取消/.test(error.message||String(error)))throw error;
          details.skipped.push(name);continue;
        }
        if(!await add("attachments",{...description(id),name,body}))return;
        details.attachments++;
      }
      if(!await flush(true))return;
      return full||details.parts>1?details:details.count;
    }
    async function restore() {
      protect();
      let text;
      if (bridge) text=await call("import");
      else {
        const file=await filePicker(".json,application/json"); if(!file)return;
        if (file.size>importLimit) throw new Error("请选择不超过 128 MiB 的备份分卷");
        text=await file.text();
      }
      if (!text) return;
      const incoming=decodeBackup(text),full=incoming.format===fullFormat;
      const result={count:0,skipped:0}, unknown=[];
      if(full && incoming.weekly){
        const merged=await mergeWeekly(incoming.weekly,rows);
        for(const w of merged.rows) {
          byId.set(w.id,w);
          for(const k of w.aliases||[])if(valid(k))names.set(k,names.has(k)&&names.get(k)!==w.id?null:w.id);
        }
        match=null;
        result.weekly=merged.stats;
      }
      if(full || incoming.part)Object.assign(result,{part:incoming.part||0,last:incoming.last!==false,attachments:0,pdfSkipped:0});
      match??=matcher([...byId.values()],resolveId);
      // Guard aliases as well as the canonical ID if another window has
      // created a mark since this window opened.
      const occupied=new Set((await loadAll()).filter(row=>used(readRow(row))).map(row=>resolveId(row.id)));
      for(const entry of incoming.records){
        const v=clean(entry.value);
        if(!used(v))continue;
        const key=match(entry);
        if(!key){unknown.push(entry.title||entry.id);continue;}
        if(occupied.has(key) || used(get(key)))continue;
        if(await save(key,v,{emptyOnly:true}))result.count++;
      }
      result.skipped=incoming.records.length-result.count;
      for(const entry of full?incoming.attachments:[]){
        const key=match(entry);
        if(!key)unknown.push(entry.name);
        if(!key || get(key).pdf){result.pdfSkipped++;continue;}
        try{await batchAttach(key,pdfBlob(entry.body),entry.name);result.attachments++;}
        catch{result.pdfSkipped++;}
      }
      if(unknown.length)result.unmatched=unknown;
      return result;
    }
    const ids=()=>[...keys.keys()].filter(k=>used(get(k))||get(k).pdf);
    return {open,get,ids,save,pdf,backup,restore,resolveId,reload,markSeen,batchAttach,getPdf,native:!!bridge};
  }
  window.SkyNotebook={create,parseBackup,clean};
})();
