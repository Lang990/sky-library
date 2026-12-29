// Exercise the non-WebKit update path in isolated Windows and portable windows.
// No requests or writes leave this test process.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {createHash, webcrypto} = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = name => new vm.Script(fs.readFileSync(path.join(__dirname,"..",name),"utf8"), {filename:name});
const updates = script("updates.js"), notebook = script("notebook.js");
const windows = "https://reader.sky-library.invalid/index.html";
const portable = "file:///SkyLibrary/index.html";
const origin = "https://raw.githubusercontent.com/Lang990/sky-library/main/updates/v1/";
const globals = {catalog:"SKY_CATALOG", reports:"COMET_REPORTS", lunar:"LUNAR_REPORTS", theses:"SMALL_BODY_THESES"};
const id = "w"+"a".repeat(32), alias = "w"+"b".repeat(32);
const week = "2026-w52";
const bundled = {
  catalog:{eventCount:1, newestWeek:week, weekCount:1, works:[
    {aliases:[alias], events:[{index:0}], id, sources:["comet"], title:"彗星"}]},
  reports:[{articles:[{title:"彗星"}], id:week}],
  lunar:[{articles:[], id:"all"}], theses:{works:[]}
};
// Fixture objects are declared in lexical key order to match the feed protocol.
const hash = text => createHash("sha256").update(text).digest("hex");
const hashes = data => Object.fromEntries(Object.entries(data).map(([part,v])=>[part,hash(JSON.stringify(v))]));
const base = {format:"sky-feed-1", week, count:1, base:hashes(bundled), patches:[]};
function feed(n, mutate) {
  const manifest = structuredClone(base), files = new Map(), data = structuredClone(bundled);
  for (let seq=1; seq<=n; seq++) {
    const title = "彗星修订" + seq;
    const packet = {format:"sky-patch-1", seq, before:hashes(data), ops:{
      catalog:[["set",["works",0,"title"],title]], reports:[["set",[0,"articles",0,"title"],title]],
      lunar:[], theses:[]
    }};
    data.catalog.works[0].title = data.reports[0].articles[0].title = title;
    if (seq===n) mutate?.(packet,data);
    const body=JSON.stringify(packet), sha256=hash(body);
    manifest.patches.push({seq,week,count:1,added:0,changed:1,after:hashes(data),sha256,bytes:Buffer.byteLength(body)});
    files.set(sha256+".json",body);
  }
  files.set("manifest.json", JSON.stringify(manifest));
  return {manifest,files};
}

// Serialize each transaction's get, put and completion as a single turn.
// An aborted transaction discards its tentative write, even after put succeeded.
function device() {
  const state = {active:"", commits:0, quota:false, opened:[], notes:new Map(), files:feed(1).files};
  state.indexedDB = {open(name,version) {
    state.opened.push(name);
    assert.equal(name, "sky-public-updates-v1");
    assert.equal(version, 1);
    const request = {result:{
      createObjectStore(key) {assert.equal(key,"feed");},
      close() {},
      transaction(key,mode) {
        assert.equal(key,"feed");
        let aborted=false, pending;
        const tx = {
          abort(){aborted=true;},
          objectStore:()=>({
            get(key) {
              assert.equal(key,"active");
              const req={};
              queueMicrotask(()=>{
                req.result=state.active;
                req.onsuccess();
                if (aborted || (pending!==undefined && state.quota)) return tx.onabort();
                if (pending!==undefined) {state.active=pending; state.commits++;}
                tx.oncomplete();
              });
              return req;
            },
            put(value,key) {
              assert.equal(key,"active");
              assert.equal(mode,"readwrite");
              pending=value;
            }
          })
        };
        return tx;
      }
    }};
    queueMicrotask(()=>{
      if (state.denied) return request.onerror();
      if (state.opened.length===1) request.onupgradeneeded();
      request.onsuccess();
    });
    return request;
  }};
  return state;
}

async function reader(device,url=windows) {
  const calls=[], {notes,indexedDB} = device;
  const env=vm.createContext({
    location:new URL(url), crypto:webcrypto, AbortController, TextEncoder, TextDecoder, setTimeout, clearTimeout,
    SKY_FEED_BASE:structuredClone(base), SKY_CATALOG:structuredClone(bundled.catalog), indexedDB,
    localStorage:{
      get length(){return notes.size;}, key:i=>[...notes.keys()][i], getItem:key=>notes.get(key),
      setItem:(key,value)=>notes.set(key,value), removeItem:key=>notes.delete(key)
    },
    document:{
      getElementById:()=>({}), createElement:()=>({remove(){}}),
      head:{append(tag) {
        const [,part] = tag.src.match(/^\.\/(catalog|lunar|reports|theses)-data\.js\?v=[\w.-]+$/);
        env[globals[part]]=structuredClone(bundled[part]);
        tag.onload();
      }}
    },
    async fetch(address,options) {
      calls.push({address,options});
      const file=device.files.get(address.slice(origin.length));
      return file instanceof Response ? file : new Response(file, {status:file ? 200 : 404});
    }
  });
  env.window=env;
  updates.runInContext(env);
  await env.SkyUpdates.mount("catalog");
  notebook.runInContext(env);
  const book=env.SkyNotebook.create(env.SKY_CATALOG.works);
  await book.open();
  return {api:env.SkyUpdates, catalog:env.SKY_CATALOG, book, calls};
}

for (const url of [windows,portable]) {
  test(url+" reads locally, downloads only missing data anonymously and preserves notes on rollback", async () => {
    const d=device(), first=await reader(d,url);
    assert.equal(first.calls.length,0);
    await first.book.save(id,{star:true,note:"本机笔记",pdf:"private.pdf",tags:["收藏"]});
    const saved=[...d.notes];
    assert.equal((await first.api.check()).pending,1);
    await first.api.install();
    assert.equal(first.catalog.works[0].title,"彗星"); // Explicit reload required.
    const second=await reader(d,url);
    assert.equal(second.catalog.works[0].title,"彗星修订1");
    const {files,manifest}=feed(2);
    d.files=files;
    assert.equal((await second.api.check()).pending,1);
    await second.api.install();
    assert.deepEqual(second.calls.map(c=>c.address),[origin+"manifest.json",origin+manifest.patches[1].sha256+".json"]);
    for (const {options} of [...first.calls,...second.calls]) {
      assert.equal(options.credentials,"omit");
      assert.equal(options.redirect,"error");
      assert.equal(options.cache,"no-store");
      assert.equal(options.referrerPolicy,"no-referrer");
      assert.equal(options.method??"GET","GET");
      assert.equal(options.headers,undefined);
      assert.equal(options.body,undefined);
    }
    const third=await reader(d,url);
    assert.equal(third.catalog.works[0].title,"彗星修订2");
    assert.equal(third.book.get(id).star,true);
    assert.equal(third.book.get(id).note,"本机笔记");
    await third.api.rollback();
    const reverted=await reader(d,url);
    assert.equal(reverted.catalog.works[0].title,"彗星修订1");
    assert.equal(reverted.book.get(id).pdf,"private.pdf");
    assert.deepEqual([...d.notes],saved);
    assert.ok(!d.active.includes("本机笔记") && !d.active.includes("private.pdf"));
    assert.deepEqual([...new Set(d.opened)],["sky-public-updates-v1"]);
  });
}

test("Damaged responses, untrusted paths and lost reading aliases leave the installed version untouched", async()=>{
  const d=device(), {api}=await reader(d);
  await api.check();
  await api.install();
  const old=d.active;
  for (const response of [body=>body.replace("修订2","非法2"), ()=>new Response("",{status:302}),
    ()=>new Response("{}",{headers:{"content-length":String(9*1024*1024)}})]) {
    const {files,manifest}=feed(2);
    const key=manifest.patches[1].sha256+".json";
    files.set(key,response(files.get(key)));
    d.files=files;
    await api.check();
    await assert.rejects(api.install(),/校验失败|未能从 GitHub 下载/);
    assert.equal(d.active,old);
  }
  for (const mutate of [
    p=>p.ops.catalog.push(["set",["__proto__","polluted"],true]),
    p=>p.ops.lunar.push(["set",[0,"id"],"bad"]),
    (p,data)=>{p.ops.catalog.push(["set",["works",0,"aliases"],[]]); data.catalog.works[0].aliases=[];}
  ]) {
    d.files=feed(2,mutate).files;
    await api.check();
    await assert.rejects(api.install(),/校验失败|标识发生冲突/);
    assert.equal(d.active,old);
  }
  assert.equal(d.commits,1);
  assert.equal((await reader(d)).catalog.works[0].title,"彗星修订1");
});

test("Storage denied or full leaves the previous library and personal database readable", async()=>{
  const d=device(), {api,book}=await reader(d);
  await book.save(id,{star:true,note:"待复核"});
  await api.check();
  await api.install();
  const old=d.active;
  d.files=feed(2).files;
  d.quota=true;
  await api.check();
  await assert.rejects(api.install(),/剩余空间/);
  assert.equal(d.active,old);
  assert.equal((await api.status()).seq,1);
  const offline=await reader(d);
  assert.equal(offline.book.get(id).note,"待复核");
  assert.equal(offline.catalog.works[0].title,"彗星修订1");
  d.denied=true;
  const denied=await reader(d);
  assert.equal(denied.catalog.works[0].title,"彗星");
  assert.equal(denied.book.get(id).star,true);
  await assert.rejects(denied.api.check(),/存储权限/);
  assert.equal(denied.calls.length,0);
  assert.equal(d.active,old);
});

test("Two windows checking the same snapshot cannot overwrite one another",async()=>{
  const d=device();
  const [a,b]=await Promise.all([reader(d),reader(d)]);
  await Promise.all([a.api.check(),b.api.check()]);
  const results=await Promise.allSettled([a.api.install(),b.api.install()]);
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
  assert.match(results.find(r=>r.status==="rejected").reason.message,/其他窗口/);
  assert.equal(d.commits,1);
  assert.equal((await reader(d)).catalog.works[0].title,"彗星修订1");
});

test("Recovery of corrupt local data touches only the update store",async()=>{
  const d=device(), first=await reader(d,portable);
  await first.book.save(id,{star:true,note:"保留我的阅读记录"});
  await first.api.check();
  await first.api.install();
  const notes=[...d.notes];
  d.active=d.active.replace("彗星修订1","错误修订1");
  const damaged=await reader(d,portable);
  assert.equal(damaged.catalog.works[0].title,"彗星");
  assert.equal((await damaged.api.status()).canReset,true);
  assert.equal(damaged.book.get(id).star,true);
  await damaged.api.reset();
  assert.equal(d.active,"");
  assert.deepEqual([...d.notes],notes);
  assert.equal(damaged.calls.length,0);
});
