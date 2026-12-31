// Synthetic research snapshots and the real public update reader. No tests
// access application storage, private paths, or any public network endpoint.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const {createHash}=require("node:crypto");
const script=name=>new vm.Script(fs.readFileSync(path.resolve(__dirname,"..",name),"utf8"),{filename:name});
const source=script("local-library.js"),updates=script("updates.js");
const mac="skylibrary://bundle/index.html",win="https://reader.sky-library.invalid/index.html";
const globals={catalog:"SKY_CATALOG",reports:"COMET_REPORTS",lunar:"LUNAR_REPORTS",theses:"SMALL_BODY_THESES"};
const id=i=>"w"+i.toString(16).padStart(32,"0");
const week="2026-w12",later="2026-w13";
const card=i=>({title:"Example paper "+i,authors:"A. Example",doi:"10.1234/paper"+i,abstract:"Public",category:"core"});
const report=(key,articles)=>({id:key,articles,label:"Week "+key,stats:[[articles.length,"篇相关论文"]]});
const event=(week,index,role="arxiv")=>({source:"comet",week,index,role,date:week===later?"2026-03-24":"2026-03-18"});
const work=(i,index,sourceWeek=week)=>({...card(i),id:id(i),aliases:[],tags:[],sources:["comet"],objects:[],topics:[],
  authorNames:[],simulation:[],innovation:[],publicationType:"preprint",events:[event(sourceWeek,index)]});
const library=()=>({
  catalog:{newestWeek:week,oldestWeek:week,weekCount:1,eventCount:2,works:[work(1,0),work(2,1)]},
  reports:[report(week,[card(1),card(2)])],lunar:[report("all",[])],theses:{works:[]}
});
function personal(){
  const data=library();
  data.schema=1;data.revision="r1";
  data.catalog.works[0].abstract="Research only 🌒";
  data.reports[0].articles[0].abstract="Local details";
  data.reports[0].searchAudit={lead:"Private review"};
  return data;
}
function batch(){
  const data=library();
  data.reports.unshift(report(later,[card(1),card(3)]));
  const w=data.catalog.works[0];
  w.events.push(event(later,0,"formal"));w.status="正式发表";w.publicationType="journal-article";
  data.catalog.works.push(work(3,1,later));
  Object.assign(data.catalog,{newestWeek:later,weekCount:2,eventCount:4});
  return data;
}
const sha=text=>createHash("sha256").update(text).digest("hex");
const canonical=v=>Array.isArray(v)?"["+v.map(canonical).join(",")+"]":
  v&&typeof v==="object"?"{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}":JSON.stringify(v);
const hashes=sections=>Object.fromEntries(Object.keys(globals).map(part=>[part,sha(canonical(sections[part]))]));
function reader({href=mac,local=personal(),remote=library(),read,fetch,stored="",next}={}){
  const hint={hidden:true},data=typeof local==="string"?local:JSON.stringify(local),nativeCalls=[];
  const files=new Map(),base={format:"sky-feed-1",base:hashes(remote),week,count:2,patches:[]};
  const state={stored,writes:0};
  if(next){
    const operations=Object.fromEntries(Object.keys(globals).map(k=>[k,[["set",[],next[k]]]]));
    const packet=JSON.stringify({format:"sky-patch-1",seq:1,before:base.base,ops:operations});
    const key=sha(packet);
    files.set(key+".json",packet);
    files.set("manifest.json",JSON.stringify({...base,patches:[{seq:1,sha256:key,bytes:Buffer.byteLength(packet),
      week:later,count:3,added:1,changed:1,after:hashes(next)}]}));
  }
  const ctx=vm.createContext({location:new URL(href),TextEncoder,SKY_FEED_BASE:base,
    chrome:{webview:{}},fetch:fetch||(()=>{throw Error("Unexpected request");}),
    document:{createElement(){return {remove(){}};},getElementById(){return hint;},
      head:{append(tag){
        const part=tag.src.match(/^\.\/(\w+)-data\.js\?v=/)[1];
        assert.ok(Object.hasOwn(globals,part));
        ctx[globals[part]]=structuredClone(remote[part]);tag.onload();
      }}},
    webkit:{messageHandlers:{
      researchLibrary:{postMessage:async v=>{nativeCalls.push(v);return read?read(v,data):data;}},
      libraryUpdates:{postMessage:async req=>{
        if(req.op==="read")return state.stored;
        if(req.op==="write"){
          if(req.expected!==state.stored)return false;
          state.stored=req.body;state.writes++;return true;
        }
        if(req.op==="sha256")return sha(req.body);
        if(req.op==="fetch")return files.get(req.file);
        throw Error("unexpected feed operation");
      }}
    }}
  });
  ctx.window=ctx;
  if(href===mac)updates.runInContext(ctx);
  else ctx.SkyUpdates={projected:async k=>remote[k]};
  source.runInContext(ctx);
  async function mount(part="catalog"){
    ctx[globals[part]]=structuredClone(remote[part]);
    if(href===mac)await ctx.SkyUpdates.mount(part);
    await ctx.SkyLibrarySource.mount(part);
    return ctx[globals[part]];
  }
  return {ctx,mount,state,hint,nativeCalls,status:()=>ctx.SkyLibrarySource.status()};
}

test("no snapshot keeps native public data, portable readers never probe local data",async()=>{
  for(const href of [mac,"file:///index.html","http://127.0.0.1:4173/index.html","skylibrary://live/index.html"]){
    const page=reader({href,local:""});
    assert.deepEqual(await page.mount(),library().catalog);
    assert.deepEqual(page.nativeCalls,href===mac?["read"]:[]);
    assert.equal(page.status().active,false);assert.equal(page.status().error,"");
  }
});
test("Mac reads chunks once across routes, preserving local fields and historical positions",async()=>{
  const page=reader({read:(req,text)=>req==="read"?{id:"token",length:text.length}:text.slice(req.offset,req.offset+31)});
  const reports=await page.mount("reports"),catalog=await page.mount(),snapshot=personal();
  assert.deepEqual(JSON.parse(JSON.stringify(reports)),snapshot.reports);
  assert.equal(catalog.works[0].abstract,snapshot.catalog.works[0].abstract);
  assert.equal(catalog.works[0].events[0].index,0);
  assert.equal(page.nativeCalls.filter(i=>i==="read").length,1);
  assert.ok(page.nativeCalls.slice(1).every((v,i)=>v.offset===31*i&&v.id==="token"));
  assert.equal(page.status().active,true);assert.equal(page.status().revision,"r1");assert.equal(page.status().error,"");
  assert.equal(page.state.writes,0);
  assert.equal((await page.ctx.SkyUpdates.projected("catalog")).works[0].abstract,"Public");
  await assert.rejects(page.ctx.SkyUpdates.projected("../outside"));
});
test("WebView2 uses one fixed local endpoint, no credentials, no upload or redirect",async()=>{
  for(const code of [200,204,500]){
    let calls=0;
    const page=reader({href:win,fetch:async(url,options)=>{
      calls++;assert.equal(url,"https://research.sky-library.invalid/library");
      assert.equal(options.redirect,"error");assert.equal(options.credentials,"omit");
      assert.equal(options.body,undefined);assert.equal(options.referrerPolicy,"no-referrer");
      return new Response(code===200?JSON.stringify(personal()):null,{status:code});
    }});
    const catalog=await page.mount();await page.mount("lunar");
    assert.equal(calls,1);
    assert.equal(catalog.works[0].abstract,code===200?"Research only 🌒":"Public");
    assert.equal(page.status().active,code===200);
    assert.equal(!!page.status().error,code===500);
  }
});
test("malformed, truncated or unsafe snapshots never execute, leak diagnostics or pass the upgrade health gate",async()=>{
  const invalid=personal();invalid.catalog.works[0].events[0].index=20;
  const duplicate=personal();duplicate.catalog.works[1].id=id(1);
  const unsafe=personal();unsafe.catalog.works[0].links={bad:"javascript:window.executed=true"};
  for(const options of [{local:invalid},{local:duplicate},{local:unsafe},{local:"{broken"},
     {local:"window.executed=true"},{read:()=>{throw Error("private path");}},
     {read:q=>q==="read"?{id:"x",length:100}:""}]){
    const p=reader(options);p.ctx.skyStorageHealthy=true;
    const catalog=await p.mount();
    assert.equal(p.ctx.executed,undefined);
    assert.equal(catalog.works[0].abstract,"Public");
    assert.equal(p.status().active,false);assert.equal(p.hint.hidden,false);
    assert.doesNotMatch(p.hint.textContent,/private path|window.executed/);
    assert.equal(p.ctx.skyStorageHealthy,false);assert.equal(p.state.writes,0);
    await assert.rejects(p.ctx.SkyLibrarySource.preflight(batch()));
  }
});
test("a new public week merges without overwriting private text, including after restart and rollback",async()=>{
  const device=reader({next:batch()});
  await device.mount();
  assert.equal((await device.ctx.SkyUpdates.check()).pending,1);
  await device.ctx.SkyUpdates.install();
  assert.equal(device.state.writes,1);
  assert.doesNotMatch(device.state.stored,/Research only|Local details|Private review/);
  const next=reader({stored:device.state.stored});
  const cat=await next.mount(),reports=await next.mount("reports");
  assert.equal(cat.works.length,3);assert.equal(cat.eventCount,4);
  assert.equal(cat.weekCount,2);assert.equal(cat.newestWeek,later);
  assert.equal(cat.works[0].abstract,"Research only 🌒");
  assert.equal(cat.works[0].publicationType,"journal-article");
  assert.equal(cat.works[0].events.length,2);
  assert.equal(reports[0].id,later);assert.equal(reports[1].searchAudit.lead,"Private review");
  assert.equal(reports[1].articles[0].abstract,"Local details");
  assert.equal((await next.ctx.SkyUpdates.projected("catalog")).works[0].abstract,"Public");
  await next.ctx.SkyUpdates.rollback();
  const back=reader({stored:next.state.stored}),old=await back.mount();
  assert.equal(old.works.length,2);assert.equal(old.works[0].abstract,"Research only 🌒");
});
test("new local weeks remain visible while the public feed lags behind",async()=>{
  const local={...batch(),schema:1,revision:"next"};
  const page=reader({local});
  const cat=await page.mount();
  assert.equal(cat.weekCount,2);
  assert.equal(cat.works[0].publicationType,"journal-article");
  assert.equal(cat.works[0].events.length,2);
  assert.equal((await page.mount("reports"))[0].id,later);
});
test("a public week with multiple events for a work keeps distinct article positions",async()=>{
  const remote=batch();
  remote.reports[0].articles.splice(1,0,{...card(1),title:"Second event"});
  remote.catalog.works[0].events.push(event(later,1,"correction"));
  remote.catalog.works[2].events[0].index=2;
  remote.catalog.eventCount++;
  const page=reader({remote});
  const cat=await page.mount(),reports=await page.mount("reports");
  const target=(i,j)=>reports[0].articles[cat.works[i].events[j].index].title;
  assert.equal(target(0,1),card(1).title);
  assert.equal(target(0,2),"Second event");
  assert.equal(target(2,0),card(3).title);
  assert.equal(page.status().active,true);
});
test("a conflicting public ID cannot disconnect an existing card or a notebook",async()=>{
  const next=batch();
  next.catalog.works[0].doi=card(2).doi;
  const page=reader({next});await page.mount();await page.ctx.SkyUpdates.check();
  await assert.rejects(page.ctx.SkyUpdates.install(),/冲突/);
  assert.equal(page.state.writes,0);
  const old=personal();old.catalog.works[1].doi=card(1).doi;
  const conflict=reader({local:old});
  const cat=await conflict.mount();
  assert.equal(cat.works[0].abstract,"Research only 🌒");
  assert.ok(conflict.status().error);
  assert.equal(conflict.ctx.skyStorageHealthy,false);
  assert.equal(conflict.hint.hidden,false);
});
test("different stable IDs for one DOI preserve a local canonical owner and the other alias",async()=>{
  const local=personal();
  local.catalog.works[0].id=id(8);
  const page=reader({local});
  const cat=await page.mount();
  assert.equal(cat.works.length,2);
  assert.equal(cat.works[0].id,id(8));
  assert.ok(cat.works[0].aliases.includes(id(1)));
});
