// Personal material is never embedded into a shared catalogue or sent to the web server.
(() => {
  "use strict";
  const bridge = location.protocol === "skylibrary:" && window.webkit?.messageHandlers?.reading;
  const call = (op, fields = {}) => bridge.postMessage({op, ...fields});
  const prefix = "sky.public.reading.v1.";
  const format = "sky-reading-v1";
  const valid = id => typeof id === "string" && id.length > 0 && id.length <= 2048 && !/[\u0000-\u001f]/.test(id);
  function clean(input) {
    const v = input && typeof input === "object" ? input : {};
    return {
      star: v.star === true, state: ["todo","reading","done"].includes(v.state) ? v.state : "",
      note: typeof v.note==="string" ? v.note.slice(0,50000) : "",
      tags: Array.isArray(v.tags) ? [...new Set(v.tags.filter(t=>typeof t==="string").map(t=>t.trim().slice(0,48)).filter(Boolean))].slice(0,32) : [],
      updated: Number.isFinite(v.updated) ? v.updated : 0
    };
  }
  const used = v => !!(v?.star || v?.state || v?.note || v?.tags?.length);
  function parseBackup(text) {
    const data = JSON.parse(text);
    if (data?.format !== format || !Array.isArray(data.records) || data.records.length>50000 ||
        data.records.some(r=>!valid(r?.id) || !r.value || typeof r.value!=="object")) {
      throw new Error("请选择本应用导出的阅读记录 JSON 文件");
    }
    return data.records;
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
      const req=action==="put"?store.put(value,id):store[action](id);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error || new Error("附件写入失败"));
    }));
  }
  function create(rows) {
    const records=new Map(), keys=new Map(), byId=new Map(), names=new Map();
    let writable = true;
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
      if (!previous || id===work || !used(records.get(previous)) && used(value)) keys.set(work,id);
    }
    function ingest(row) {
      const v=JSON.parse(row.body);
      register(row.id,{...clean(v),pdf:row.pdf || (!bridge && v.pdf) || ""});
    }
    const get = id => records.get(keys.get(id)||id) || clean();
    const protect = () => { if(!writable) throw new Error("当前环境无法保存个人资料，请使用 Mac 应用或本机网页"); };
    async function open() {
      try {
        if (bridge) {
          for (const row of await call("list")) ingest(row);
        } else {
          const probe="sky-probe-"+Date.now();
          localStorage.setItem(probe,"1"); localStorage.removeItem(probe);
          for (let i=0;i<localStorage.length;i++) {
            const key=localStorage.key(i);
            if (key?.startsWith(prefix)) ingest({id:key.slice(prefix.length),body:localStorage.getItem(key)});
          }
        }
      } catch (error) {
        writable=false;
        throw new Error("未能打开个人资料，当前仅可阅读。请检查存储权限。");
      }
    }
    async function save(work, patch) {
      protect();
      const id=keys.get(work)||work;
      if (!valid(id)) throw new Error("无效文献标识");
      const next=clean({...get(work), ...patch, updated:patch.updated||Date.now()});
      const pdf=patch.pdf ?? get(work).pdf ?? "";
      if (bridge) await call("save",{id,body:JSON.stringify(next)});
      else localStorage.setItem(prefix+id,JSON.stringify({...next,pdf}));
      register(id,{...next,pdf});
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
    async function backup() {
      const data = [...records].filter(([,v])=>used(v)).map(([id,v])=>({
        id,title:byId.get(resolveId(id))?.title||"",value:clean(v)
      }));
      const body=JSON.stringify({format,created:new Date().toISOString(),records:data},null,2);
      if (bridge) { if(!await call("export",{body}))return; }
      else {
        const url=URL.createObjectURL(new Blob([body],{type:"application/json"}));
        const a=document.createElement("a");a.href=url;a.download="天文文献库-阅读记录.json";a.click();
        setTimeout(()=>URL.revokeObjectURL(url),10000);
      }
      return data.length;
    }
    async function restore() {
      protect();
      let text;
      if (bridge) text=await call("import");
      else {
        const file=await filePicker(".json,application/json"); if(!file)return;
        if (file.size>32*1024*1024) throw new Error("备份文件超过 32 MB");
        text=await file.text();
      }
      if (!text) return;
      const incoming=parseBackup(text);
      let count=0;
      for(const {id,value} of incoming) {
        const key=resolveId(id);
        if (!used(clean(value)) || used(get(key))) continue;
        await save(key,clean(value)); count++;
      }
      return {count,skipped:incoming.length-count};
    }
    return {open,get,save,pdf,backup,restore,resolveId,native:!!bridge};
  }
  window.SkyNotebook={create,parseBackup,clean};
})();
