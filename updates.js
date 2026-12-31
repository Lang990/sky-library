// SPDX-License-Identifier: MIT
// Only the bundled reader executes. The network supplies JSON, never HTML or scripts.
(() => {
  "use strict";
  const base = window.SKY_FEED_BASE;
  const origin = "https://raw.githubusercontent.com/Lang990/sky-library/main/updates/v1/";
  const names = {catalog:"SKY_CATALOG", reports:"COMET_REPORTS", lunar:"LUNAR_REPORTS", theses:"SMALL_BODY_THESES"};
  const sections = Object.keys(names);
  const mac = location.protocol === "skylibrary:";
  const send = (op, args = {}) => window.webkit.messageHandlers.libraryUpdates.postMessage({op, ...args});
  const MiB = 1024 * 1024, encoder = new TextEncoder();
  const safe = key => !["__proto__", "prototype", "constructor"].includes(key);
  const natural = v => Number.isSafeInteger(v) && v >= 0;
  const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
  const digest = v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
  const equal = (a,b) => sections.every(s => digest(a?.[s]) && a[s] === b?.[s]);
  const conflict = "其他窗口已更新文献库，请重新载入后再试。";
  const storageError = "本机无法保存文献更新，请检查存储权限和剩余空间。";
  const invalid = "更新数据校验失败。请稍后重新检查，或向维护者反馈。";
  function ensure(test, message = invalid) { if (!test) throw new Error(message); }
  function decode(text) {
    try {
      return JSON.parse(text, (key,value) => {
        ensure(safe(key) && (typeof value !== "number" || Number.isSafeInteger(value)));
        if (typeof value==="string") ensure(!/(?:java|vb)script\s*:|<\s*\/?\s*(?:script|iframe|embed|img|svg)\b/i.test(value));
        return value;
      });
    } catch { throw new Error(invalid); }
  }
  async function sha(text) {
    if (mac) return send("sha256", {body:text});
    ensure(window.crypto?.subtle, "浏览器不支持完整性校验，请使用桌面版或更新浏览器。");
    const bytes = await crypto.subtle.digest("SHA-256",encoder.encode(text));
    return Array.from(new Uint8Array(bytes), n=>n.toString(16).padStart(2,"0")).join("");
  }
  // Emit sorted keys directly. JSON.stringify alone reorders integer-like keys.
  function canonical(value) {
    if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
    if (!object(value)) return JSON.stringify(value);
    return "{" + Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",") + "}";
  }
  function manifest(m) {
    ensure(m?.format === "sky-feed-1" && equal(m.base,base.base) &&
      m.week === base.week && m.count === base.count && Array.isArray(m.patches),
      "更新清单与此版本不兼容，请检查软件版本。");
    let prior=m;
    for (const [i,p] of m.patches.entries()) {
      ensure(p?.seq === i+1 && digest(p.sha256) && natural(p.bytes) && p.bytes>0 && p.bytes<=8*MiB &&
        natural(p.added) && natural(p.changed) && p.changed<=prior.count && p.count===prior.count+p.added &&
        typeof p.week==="string" && /^\d{4}-w(0[1-9]|[1-4]\d|5[0-3])$/.test(p.week) &&
        p.week>=prior.week && equal(p.after,p.after));
      prior=p;
    }
    return m;
  }
  async function unpack(m, texts) {
    ensure(Array.isArray(texts) && texts.length === m.patches.length);
    let before=m.base;
    const patches=[];
    for (const [i,info] of m.patches.entries()) {
      const text=texts[i];
      ensure(typeof text==="string" && encoder.encode(text).length===info.bytes && await sha(text)===info.sha256);
      const p=decode(text);
      ensure(p?.format==="sky-patch-1" && p.seq===info.seq && equal(p.before,before) &&
        object(p.ops) && Object.keys(p.ops).length===sections.length && sections.every(s=>Array.isArray(p.ops[s])));
      patches.push(p);
      before=info.after;
    }
    return patches;
  }
  function modify(value, ops) {
    // Work only on a disposable copy. Paths may replace existing fields or splice real arrays.
    const root=[value];
    for (const op of ops) {
      ensure(Array.isArray(op) && Array.isArray(op[1]) && op[1].length<=64);
      let parent=root, key=0;
      for (const k of op[1]) {
        parent=parent[key];
        ensure(Array.isArray(parent) ? natural(k) && k<parent.length :
          object(parent) && typeof k==="string" && safe(k) && Object.hasOwn(parent,k));
        key=k;
      }
      if (op[0]==="set" && op.length===3) parent[key]=op[2];
      else {
        const list=parent[key], [, ,start,n,insert]=op;
        ensure(op[0]==="splice" && op.length===5 && Array.isArray(list) && natural(start) &&
          natural(n) && start+n<=list.length && Array.isArray(insert));
        parent[key]=list.slice(0,start).concat(insert,list.slice(start+n));
      }
    }
    return root[0];
  }
  // Keep personal data entirely outside this transaction and this database.
  function local(expected, body) {
    const writing=body!==undefined;
    if (mac) return send(writing?"write":"read",writing?{expected,body}:{});
    return new Promise((resolve,reject)=>{
      const open=indexedDB.open("sky-public-updates-v1",1);
      open.onupgradeneeded=()=>open.result.createObjectStore("feed");
      open.onerror=open.onblocked=()=>reject(new Error(storageError));
      open.onsuccess=()=>{
        const db=open.result;
        try {
          const tx=db.transaction("feed",writing?"readwrite":"readonly");
          const store=tx.objectStore("feed");
          const req=store.get("active");
          let mismatch=false, value="";
          tx.oncomplete=()=>{db.close();resolve(writing?true:value);};
          tx.onabort=()=>{db.close();reject(new Error(mismatch?conflict:storageError));};
          req.onsuccess=()=>{
            value=req.result??"";
            if (!writing) return;
            if (value!==expected) { mismatch=true; tx.abort(); }
            else store.put(body,"active");
          };
        } catch { db.close();reject(new Error(storageError)); }
      };
    });
  }
  async function download(file) {
    ensure(file==="manifest.json" || /^[a-f0-9]{64}\.json$/.test(file));
    const limit=(file==="manifest.json"?1:8)*MiB;
    try {
      if (mac) return await send("fetch",{file});
      const control=new AbortController();
      const timer=setTimeout(()=>control.abort(),45000);
      try {
        const res=await fetch(origin+file,{credentials:"omit",redirect:"error",cache:"no-store",
          referrerPolicy:"no-referrer",signal:control.signal});
        ensure(res.status===200 && Number(res.headers.get("content-length"))<=limit);
        const reader=res.body.getReader(), decoder=new TextDecoder("utf-8",{fatal:true});
        let size=0, text="";
        while (true) {
          const {value,done}=await reader.read();
          if (done) return text+decoder.decode();
          if ((size+=value.byteLength)>limit) {control.abort();throw new Error(invalid);}
          text+=decoder.decode(value,{stream:true});
        }
      } finally {clearTimeout(timer);}
    } catch {throw new Error("未能从 GitHub 下载文献更新。请检查网络，稍后重试。本机数据保持不变。");}
  }
  // Preserve an immutable reference to the bundled data. Loading another local
  // section for validation must not replace a reader's currently visible work.
  const originals={};
  async function bundled(part) {
    if (originals[part]) return originals[part];
    const name=names[part], old=window[name];
    const tag=document.createElement("script");
    try {
      await new Promise((resolve,reject)=>{
        tag.src="./"+part+"-data.js?v=sky-0.2.0";
        tag.onload=resolve;
        tag.onerror=()=>reject(new Error("未能读取内置题录，请确认下载包已完整解压。"));
        document.head.append(tag);
      });
      ensure(window[name] && window[name]!==old);
      return originals[part]=window[name];
    } finally {tag.remove();window[name]=old;}
  }
  function identities(works) {
    const ids=new Map();
    for(const w of works) {
      ensure(/^w[0-9a-f]{32}$/.test(w.id) && Array.isArray(w.aliases) && typeof w.title==="string" &&
        Array.isArray(w.events) && w.events.length && Array.isArray(w.sources));
      for(const id of [w.id,...w.aliases]) {
        ensure(/^w[0-9a-f]{32}$/.test(id) && !ids.has(id));
        ids.set(id,w.id);
      }
    }
    return ids;
  }
  function shape(part,data,info,prior) {
    if (part==="catalog") {
      ensure(data.newestWeek===info.week && data.works?.length===info.count &&
        data.eventCount===data.works.reduce((n,w)=>n+w.events.length,0));
      const next=identities(data.works);
      for(const [id,owner] of prior) ensure(next.get(id)===owner,"文献标识发生冲突，已停止更新以保护阅读记录。");
      return next;
    }
    if (part==="theses") {
      ensure(Array.isArray(data.works) && data.works.every(w=>typeof w?.title==="string") && data.works.length>=prior);
      return data.works.length;
    }
    ensure(Array.isArray(data) && data[0]?.id===(part==="reports"?info.week:"all"));
    const ids=new Set();
    for (const r of data) {
      ensure(typeof r.id==="string" && !ids.has(r.id) && Array.isArray(r.articles));
      ids.add(r.id);
    }
    for (const id of prior) ensure(ids.has(id));
    return ids;
  }
  async function replay(part,record,packets,verifyAll,installed=0) {
    const original=await bundled(part);
    if (!packets.length) return original;
    let value=JSON.parse(JSON.stringify(original)), mark;
    if (verifyAll) {
      ensure(await sha(canonical(original))===base.base[part],"内置题录与更新清单不符，请使用官方版本。");
      mark=shape(part,value,base,part==="theses"?0:[]);
    }
    for (const [i,patch] of packets.entries()) {
      const info=record.manifest.patches[i];
      value=modify(value,patch.ops[part]);
      // Each intermediate update must be usable independently. On normal
      // offline startup, only verify the final projection of this section.
      if ((verifyAll && i>=installed-1) || i===packets.length-1) {
        ensure(await sha(canonical(value))===info.after[part]);
        mark=shape(part,value,info,mark??(part==="theses"?0:[]));
      }
    }
    return value;
  }
  function empty() {return {manifest:base,packs:[],previous:0};}
  let current=empty(), raw="", packets=[], warning="", damaged=false, offer=null;
  const fallback=()=>{
    damaged=true; current=empty(); packets=[];
    warning="本地更新未通过校验，已打开内置题录。恢复内置题录后可重新检查更新。";
    document.getElementById("updateLabel").textContent="修复更新";
  };
  const startup=(async()=>{
    try { raw=await local(); }
    catch {warning=storageError;return;}
    if (!raw) return;
    try {
      const r=decode(raw);
      const items=await unpack(manifest(r.manifest),r.packs);
      ensure(natural(r.previous) && r.previous<items.length);
      current=r; packets=items;
    } catch { fallback(); }
  })();
  async function mount(part) {
    const name=names[part];
    originals[part]=window[name];
    await startup;
    if (!packets.length) return;
    try {window[name]=await replay(part,current,packets,false);}
    catch { fallback(); }
  }
  // Additional public sections needed to reconcile card links in a local
  // catalogue. This only reads bundled resources and the verified local feed.
  async function projected(part) {
    ensure(Object.hasOwn(names, part));
    await startup;
    return replay(part, current, packets, false);
  }
  async function status() {
    await startup;
    const last=current.manifest.patches.at(-1) || base;
    return {seq:current.packs.length,week:last.week,count:last.count,canRollback:current.packs.length>0,
      warning,canReset:damaged};
  }
  async function check() {
    await startup; offer=null;
    ensure(!warning,warning);
    const m=manifest(decode(await download("manifest.json")));
    const old=current.manifest.patches;
    ensure(old.every((p,i)=>m.patches[i] && canonical(m.patches[i])===canonical(p)),
      "远端清单暂未同步或历史版本不一致，已保留本机版本，请稍后再试。");
    const next=m.patches.slice(old.length), last=m.patches.at(-1)||m;
    ensure(m.patches.reduce((total,p)=>total+p.bytes,0)<=30*MiB,"数据更新通道超过容量，请联系维护者。");
    const sum=field=>next.reduce((n,p)=>n+p[field],0);
    if (next.length) offer={manifest:m,expected:raw};
    return {pending:next.length,week:last.week,count:last.count,added:sum("added"),changed:sum("changed"),bytes:sum("bytes")};
  }
  async function commit(r,expected,items) {
    const body=r.packs.length?JSON.stringify(r):"";
    ensure(encoder.encode(body).length<=64*MiB,"本机增量空间已满，请联系维护者。");
    try {ensure(await local(expected,body),conflict);}
    catch (error) {
      const message=String(error?.message||error);
      throw new Error(message.includes("其他窗口")?conflict:storageError);
    }
    current=r; raw=body; packets=items; warning=""; damaged=false; offer=null;
    return status();
  }
  async function install(progress=()=>{}) {
    ensure(offer && offer.expected===raw, "请先检查可用更新。");
    const {manifest:m,expected}=offer;
    const packs=current.packs.slice(), previous=packs.length, todo=m.patches.slice(previous);
    progress(0,todo.length);
    for (const [i,info] of todo.entries()) {
      const text=await download(info.sha256+".json");
      ensure(encoder.encode(text).length===info.bytes && await sha(text)===info.sha256);
      packs.push(text);
      progress(i+1,todo.length);
    }
    const r={manifest:m,packs,previous};
    const items=await unpack(m,packs);
    // Validate all sections, including those not open on the current page.
    const checked={};
    for (const part of sections) checked[part]=await replay(part,r,items,true,previous);
    ensure(checked.catalog.weekCount===checked.reports.length);
    // Never commit a public batch that would disconnect the active research library.
    await window.SkyLibrarySource?.preflight(checked);
    return commit(r,expected,items);
  }
  async function rollback() {
    await startup;
    ensure(!warning && current.packs.length,"没有可回退的版本。");
    const previous=current.previous, expected=raw;
    const r={manifest:{...current.manifest,patches:current.manifest.patches.slice(0,previous)},
      packs:current.packs.slice(0,previous),previous:Math.max(0,previous-1)};
    const items=await unpack(r.manifest,r.packs);
    for (const part of sections) if(items.length) await replay(part,r,items,false);
    return commit(r,expected,items);
  }
  async function reset() {
    await startup;
    ensure(damaged,"本机更新状态正常。");
    return commit(empty(),raw,[]);
  }
  window.SkyUpdates=Object.freeze({mount,projected,status,check,install,rollback,reset});
})();
