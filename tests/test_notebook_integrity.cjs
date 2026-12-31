// SPDX-License-Identifier: MIT
// Only synthetic bibliographic records, notes and a memory-backed WebKit bridge.
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const crypto=require("node:crypto").webcrypto;
const copy=data=>JSON.parse(JSON.stringify(data));
const scripts=new Map();
for(const key of ["scholar-results","weekly-presets","weekly-engine","weekly-store","weekly","notebook","desk"]){
  scripts.set(key,new vm.Script(fs.readFileSync(path.join(__dirname,"..",key+".js"),"utf8"),{filename:key+".js"}));
}
function device(){
  const db=new Map(),pdfs=new Map(),output=[],text=new Map();
  const hardware={db,pdfs,output,incoming:null,store:"",text};
  const localStorage={
    get length(){return text.size;},
    key:n=>Array.from(text.keys())[n],getItem:key=>text.get(key)??null,
    setItem:(key,value)=>text.set(key,value),removeItem:key=>text.delete(key)
  };
  const reading={async postMessage({op,id,body,name,expected}){
    const row=db.get(id)||{id,body:"{}",pdf:""};
    switch(op){
      case "list":return copy(id?[...db.values()].filter(v=>v.id===id):[...db.values()]);
      case "save":
        if(hardware.beforeWrite){const f=hardware.beforeWrite;delete hardware.beforeWrite;f(row);}
        if(row.body!==expected)return false;
        assert.ok(!("pdf" in JSON.parse(body)));
        db.set(id,{...row,body});return true;
      case "copyPDF":
        assert.equal(pdfs.has(id),false);
        pdfs.set(id,body);db.set(id,{...row,pdf:name});return true;
      case "readPDF":return pdfs.get(id);
      case "export":output.push(body);return true;
      case "import":return hardware.incoming;
      default:assert.fail("Unexpected bridge operation "+op);
    }
  }};
  const weeklyStore={async postMessage({op,body,expected}){
    if(op==="read")return hardware.store;
    assert.equal(op,"write");assert.equal(expected,hardware.store);
    hardware.store=body;return true;
  }};
  return Object.assign(hardware,{localStorage,webkit:{messageHandlers:{reading,weeklyStore}}});
}
function launch(hw,mac=true){
  const ctx=vm.createContext({
    module:{exports:{}},URL,URLSearchParams,Blob,TextEncoder,crypto,atob,btoa,
    location:new URL(mac?"skylibrary://bundle/index.html":"https://reader.sky-library.invalid/index.html"),
    webkit:hw.webkit,localStorage:hw.localStorage
  });
  ctx.window=ctx;
  for(const [name,script] of scripts)if(name!=="desk")script.runInContext(ctx);
  return ctx;
}
const paper={id:"a",aliases:["former-a"],title:"The comet hypothesis",doi:"10.1000/Test.1",events:[],topics:[],objects:[],sources:["comet"]};
const rows=[paper,{...paper,id:"b",aliases:[],title:"A second result",doi:"",arxivId:"2402.12345"}];
const reading=records=>JSON.stringify({format:"sky-reading-v1",records});
async function opened(ctx,works=rows){
  const book=ctx.SkyNotebook.create(works);await book.open();return book;
}
for(const mac of [true,false])test((mac?"Mac":"browser")+" preserves other fields, surfaces conflicting drafts and bounds history",async()=>{
  const hw=device(),a=await opened(launch(hw,mac)),b=await opened(launch(hw,mac));
  await a.save("a",{note:"first",state:"done"});
  await b.save("a",{star:true});
  assert.equal(b.get("a").note,"first");
  await assert.rejects(b.save("a",{note:"second"}),e=>e.current.note==="first");
  await a.save("a",{tags:["project"]});
  assert.equal(a.get("a").star,true);
  await assert.rejects(b.save("a",{tags:["other"]}),e=>e.current.tags[0]==="project");
  const latest=await b.reload("a");
  await b.save("a",{note:"first + second"},{expected:latest,checkpoint:true});
  assert.equal(b.get("a").history[0].note,"first");
  for(let i=0;i<12;i++)await b.save("a",{note:"version "+i});
  assert.equal(b.get("a").history.length,8);
  const old=b.get("a").history[4].note;
  await b.save("a",{note:old},{checkpoint:true});
  assert.equal(b.get("a").history[0].note,"version 11");
  await b.save("a",{note:""});
  const reloaded=await opened(launch(hw,mac));
  assert.equal(reloaded.get("a").history[0].note,old);
  assert.equal(reloaded.get("a").state,"done");
  assert.equal(reloaded.get("a").star,true);
  assert.deepEqual(copy(reloaded.ids()),["a"]);
});
test("Mac retries stale conditional writes and refuses an import that races with a writer",async()=>{
  const hw=device(),book=await opened(launch(hw));
  await book.save("a",{star:true});
  hw.beforeWrite=row=>row.body=JSON.stringify({note:"other window",star:true});
  await book.save("a",{state:"todo"});
  assert.equal(book.get("a").note,"other window");
  hw.db.set("b",{id:"b",body:"{}",pdf:""});
  hw.beforeWrite=row=>row.body=JSON.stringify({note:"do not overwrite"});
  hw.incoming=reading([{id:"b",value:{note:"migrated"}}]);
  const res=await book.restore();
  assert.equal(res.skipped,1);
  assert.equal(JSON.parse(hw.db.get("b").body).note,"do not overwrite");
});
test("legacy exports match DOI, version-free arXiv, aliases and unique titles only",async()=>{
  const hw=device(),book=await opened(launch(hw),[...rows,{id:"c",title:"Unique Title"},
    {id:"d",title:"Ambiguous"},{id:"e",title:"Ambiguous"}]);
  hw.incoming=reading([
    {id:"old",doi:"https://doi.org/10.1000/test.1",value:{star:true}},
    {id:"old-b",arxivId:"arXiv:2402.12345v3",value:{state:"reading"}},
    {id:"random",title:"UNIQUE  title",value:{note:"my draft"}},
    {id:"ambiguous",title:"Ambiguous",value:{note:"review"}},
    {id:"old-id",title:"Unknown title",value:{state:"todo"}},
    {id:"former-a",value:{note:"duplicate"}},
    {id:"a",arxivId:"2402.12345",value:{note:"wrong DOI association"}}]);
  const res=await book.restore();
  assert.equal(res.count,3);assert.equal(res.skipped,4);
  assert.deepEqual(copy(res.unmatched),["Ambiguous","Unknown title","a"]);
  assert.equal(book.get("a").star,true);assert.equal(book.get("a").note,"");
  assert.equal(book.get("b").state,"reading");assert.equal(book.get("c").note,"my draft");
  assert.equal(hw.db.has("old-id"),false);
});
const row={title:"A local comet experiment",date:"2026-12-28",datePrecision:"day",authors:"Snow, A",doi:"10.1000/local",
  arxivId:"",topic:"comet",publicationType:"journal-article",source:"crossref",sources:["crossref"],kind:"期刊论文"};
async function populated(){
  const hw=device(),ctx=launch(hw),S=ctx.SkyLocal;
  const state=await S.edit(s=>{
    s.options={customOnly:true,sources:["crossref"],maxPages:3,searchVersion:2};
    s.keywords.custom=["novel comet"];
    s.historyLimit=30;s.historyMiB=3;
    const run=ctx.module.exports.create(ctx.SkyWeeklyEngine.weekOf(row.date),s.keywords,s.options);
    run.rows=[row];
    s.run=run;s.history=[S.historySnapshot(run)];
    S.append(s.items,[row],rows);
  });
  const works=S.catalogue({works:rows},state.items).works;
  const book=await opened(ctx,works),id=state.items[0].id;
  await book.save(id,{note:"reading" });await book.save(id,{note:"finished",star:true,tags:["项目/我的项目"]});
  const file=new Blob(["%PDF-1.7\nsynthetic"],{type:"application/pdf"});
  await book.batchAttach(id,file,"test.pdf");
  await assert.rejects(book.batchAttach(id,file,"other.pdf"),/已有/);
  await assert.rejects(book.batchAttach("a",new Blob(["invalid"]),"x.pdf"),/PDF/);
  const summary=await book.backup({full:true,attachments:true});
  assert.equal(summary.attachments,1);assert.equal(summary.count,1);
  return {hw,ctx,book,exported:hw.output[0],id};
}
test("private migration restores local works, settings, safe suspended jobs, history and optional PDF",async()=>{
  const source=await populated(),hw=device(),ctx=launch(hw),book=await opened(ctx);
  hw.incoming=source.exported;
  const res=await book.restore(),s=await ctx.SkyLocal.read();
  assert.equal(res.weekly.added,1);assert.equal(res.weekly.tasks,1);assert.equal(res.weekly.history,1);
  assert.equal(res.attachments,1);assert.equal(res.count,1);
  assert.equal(s.items.length,1);assert.equal(s.historyLimit,30);assert.equal(s.historyMiB,3);
  assert.equal(s.options.maxPages,3);
  assert.deepEqual(copy(s.keywords.custom),["novel comet"]);
  assert.equal(s.run.week.id,"2026-w53");assert.equal(s.queue.length,0);
  const id=s.items[0].id;
  assert.equal(book.get(id).note,"finished");assert.equal(book.get(id).history[0].note,"reading");
  assert.equal(await (await book.getPdf(id)).text(),"%PDF-1.7\nsynthetic");
  const again=await book.restore();
  assert.equal(again.count,0);assert.equal(again.weekly.added,0);assert.equal(again.weekly.history,0);
  assert.equal(again.weekly.tasks,0);assert.equal(again.pdfSkipped,1);
  assert.equal(hw.db.size,1);
  await book.backup();
  assert.doesNotMatch(hw.output[0],/test\.pdf|keywords|pending|JVBERi/);
});
test("existing settings, jobs and notes survive merge, unsafe requests skipped, invalid backups rejected",async()=>{
  const source=await populated(),hw=device(),ctx=launch(hw),book=await opened(ctx),data=JSON.parse(source.exported);
  await ctx.SkyLocal.edit(s=>{
    s.keywords.custom=["unchanged"];
    s.run=ctx.module.exports.create(ctx.SkyWeeklyEngine.weekOf("2026-01-05"),s.keywords,{sources:["arxiv"],customOnly:true,maxPages:1});
  });
  const invalid=copy(data.weekly.run);
  invalid.pending[0].url="https://bad.invalid/works";data.weekly.queue=[invalid];
  data.records.push({id:"a",value:{note:"unwanted"}});await book.save("a",{note:"existing"});
  hw.incoming=JSON.stringify(data);
  const result=await book.restore(),s=await ctx.SkyLocal.read();
  assert.equal(result.weekly.invalidTasks,1);assert.equal(result.weekly.settings,false);
  assert.equal(s.run.week.id,"2026-w02");assert.equal(s.queue.length,1);
  assert.deepEqual(copy(s.keywords.custom),["unchanged"]);assert.equal(book.get("a").note,"existing");
  const before=hw.store;
  data.weekly.items[0].week.id="forged";hw.incoming=JSON.stringify(data);
  await assert.rejects(book.restore());assert.equal(hw.store,before);
  data.records.push({id:"b",value:{note:"x".repeat(50001)}});hw.incoming=JSON.stringify(data);
  await assert.rejects(book.restore());assert.equal(hw.db.has("b"),false);
});
test("old files larger than 32 MiB restore without truncation and new exports are split at a checked boundary",async()=>{
  const hw=device(),ctx=launch(hw),book=await opened(ctx);
  hw.incoming=reading([{id:"a",value:{star:true}}])+" ".repeat(33*1024*1024);
  assert.equal((await book.restore()).count,1);
  hw.incoming=null;
  const note="文".repeat(50000),body=JSON.stringify({note});
  for(let i=0;i<425;i++)hw.db.set("unknown-"+i,{id:"unknown-"+i,body,pdf:""});
  const r=await book.backup();
  assert.equal(r.parts,2);
  let count=0;
  for(const [i,text] of hw.output.entries()){
    assert.ok(Buffer.byteLength(text)<61*1024*1024);
    const data=JSON.parse(text);assert.equal(data.part,i+1);assert.equal(data.last,i===1);
    count+=data.records.length;
  }
  assert.equal(count,426);
});
test("recycle tag only appears when explicitly selected, no notebook data removed",async()=>{
  const hw=device(),ctx=launch(hw);
  ctx.SKY_CATALOG={works:rows,objectAliases:{}};
  ctx.document={getElementById:()=>({})};
  scripts.get("desk").runInContext(ctx);
  const {book,filter}=ctx.SkyDesk;
  await book.open();await book.save("a",{star:true,tags:["系统/回收站","项目/我的项目"]});
  const visible=f=>copy(filter(rows,f,book,ctx.SKY_CATALOG).map(r=>r.id));
  assert.deepEqual(visible({}),["b"]);assert.deepEqual(visible({folder:"star"}),[]);
  assert.deepEqual(visible({tag:"系统/回收站"}),["a"]);assert.equal(book.get("a").star,true);
});
test("hand-entered citations without full dates survive a round trip without becoming weekly papers",async()=>{
  const src=device(),ctx=launch(src),S=ctx.SkyLocal;
  const s=await S.edit(s=>S.importCitations(s.items,[{title:"A pencil sketch",year:2021},{title:"Undated manual citation"}],rows));
  const book=await opened(ctx,S.catalogue({works:rows},s.items).works);
  await book.save(s.items[0].id,{note:"my private note"});
  await book.backup({full:true});
  const dst=device(),ctx2=launch(dst),other=await opened(ctx2);
  dst.incoming=src.output[0];
  const result=await other.restore(),restored=await ctx2.SkyLocal.read();
  assert.equal(result.weekly.added,2);assert.equal(result.count,1);
  assert.equal(other.get(restored.items[0].id).note,"my private note");
  assert.equal(restored.items[0].week,null);assert.equal(restored.items[1].week,null);
  const again=await other.restore();assert.equal(again.weekly.added,0);
  assert.equal((await ctx2.SkyLocal.read()).items.length,2);
});
test("unreadable notebook opens a read-only desk and blocks a healthy-start signal", async()=>{
  const hw=device(),ctx=launch(hw);
  hw.db.set("a",{id:"a",body:"{broken",pdf:""});
  let hint;
  const root={addEventListener(){},before(node){hint=node;}};
  ctx.SKY_CATALOG={works:rows,objectAliases:{}};
  ctx.SkyCoverage={render(){}};
  ctx.document={getElementById:()=>root,createElement:()=>({})};
  ctx.addEventListener=()=>{};
  ctx.location=new URL("skylibrary://bundle/index.html?topic=coverage");
  scripts.get("desk").runInContext(ctx);
  await ctx.SkyDesk.start();
  assert.equal(ctx.skyStorageFailed,true);assert.equal(hint.id,"storageWarning");
  assert.match(ctx.SkyNotebookLoadError,/仅可阅读/);assert.equal(hint.textContent,ctx.SkyNotebookLoadError);
  await assert.rejects(ctx.SkyDesk.book.save("a",{star:true}),/无法保存/);
  assert.equal(hw.db.get("a").body,"{broken");
});
test("Windows backup sends acknowledged chunks and never splits a surrogate pair", async()=>{
  const hw=device(),ctx=launch(hw,false),book=await opened(ctx);
  const listeners=new Set(),chunks=[];
  ctx.chrome={webview:{
    addEventListener(type,fn){listeners.add(fn);},
    removeEventListener(type,fn){listeners.delete(fn);},
    postMessage(message){
      assert.equal(listeners.size,1);
      assert.ok(message.text.length<=1024*1024);
      assert.doesNotMatch(message.text,/[\ud800-\udbff]$/);
      assert.equal(message.index,chunks.length+1);
      assert.match(message.name,/\.json$/);
      chunks.push(message);
      for(const fn of listeners)fn({data:{type:"sky-export-text",ok:true,error:""}});
    }
  }};
  const rendered="🌒".repeat(24999)+"\n";
  for(let i=0;i<24;i++)await book.save("local-"+i,{note:rendered});
  assert.equal(await book.backup(),24);
  assert.equal(chunks.length,2);assert.equal(chunks[0].total,2);
  assert.equal(listeners.size,0);
  assert.equal(JSON.parse(chunks.map(c=>c.text).join("")).records[23].value.note,rendered);
});
