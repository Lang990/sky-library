// Run with node tests/test_desk.cjs. No DOM renderer, local attachments or actual WebKit bridge needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = name => new vm.Script(fs.readFileSync(path.join(__dirname, "..", name), "utf8"), {filename:name});
const globalData = {window:{}};
script("catalog-data.js").runInNewContext(globalData);
const catalog = globalData.window.SKY_CATALOG;
const {works} = catalog;
const notebook = script("notebook.js"), desk = script("desk.js");
const ids = rows => Array.from(rows, w => w.id);
const plain = value => JSON.parse(JSON.stringify(value));

function load(localStorage, reading, protocol="file:///index.html") {
  const context = vm.createContext({
    URL, URLSearchParams, location:new URL(protocol), document:{getElementById:()=>({})},
    webkit:{messageHandlers:{reading}}, localStorage, SKY_CATALOG:catalog
  });
  context.window = context;
  notebook.runInContext(context);
  desk.runInContext(context);
  const book = context.SkyNotebook.create(works);
  const cache = new Map();
  const select = f => context.SkyDesk.filter(works, f, book, catalog, cache);
  return {book, select, ...context.SkyDesk, ...context.SkyNotebook};
}

function storage() {
  const data = new Map([["other-app", "not JSON"]]);
  return {
    get length(){return data.size;},
    key:index=>Array.from(data.keys())[index],
    getItem:key=>data.get(key) ?? null,
    removeItem:key=>data.delete(key),
    setItem:(key,value)=>data.set(key,value)
  };
}

const paper = works.find(w => w.objects.includes("67P") && w.doi && /^\d{4}\.\d{4,5}$/.test(w.arxivId) &&
  w.aliases.length && w.events.length>1 && w.publicationType==="journal-article");
assert.ok(paper, "Expected a 67P journal article linked to its preprint");
const alias = paper.aliases[0];
const lunar = works.find(w => w.sources.includes("lunar") && w.simulation.length);
const thesis = works.find(w => w.sources.includes("theses") && w.degree);
assert.ok(lunar && thesis, "Need a simulation and a thesis");

function checkSearch({select,category,findObject,positive}) {
  function expect(f, matches) {
    const expected = works.filter(matches);
    assert.ok(expected.length, JSON.stringify(f));
    assert.deepEqual(ids(select(f)), ids(expected), JSON.stringify(f));
  }
  assert.equal(new Set(ids(select({}))).size, works.length);
  for (const source of ["comet","theses","lunar"]) expect({source}, w=>w.sources.includes(source));
  expect({source:"simulation"}, w=>w.sources.includes("lunar") && w.simulation.length);
  expect({source:"lunar",topic:"月闪观测"}, w=>w.sources.includes("lunar") && w.lunarCategory==="observation");
  expect({kind:"学位论文"}, w=>!!w.degree || w.publicationType==="dissertation");
  assert.equal(category(thesis),"学位论文");
  for (const [publicationType,label] of Object.entries({
    "journal-article":"期刊论文", "conference-abstract":"会议摘要", "proceedings-article":"会议论文",
    telegram:"天文电报", preprint:"预印本", erratum:"勘误"
  })) assert.equal(category({publicationType}),label);
  for (const object of ["1P","67P","3I/ATLAS"]) {
    expect({q:object.toLowerCase()},w=>w.objects.includes(object));
  }
  assert.equal(findObject("丘留莫夫-格拉西缅科"),"67P");
  expect({q:"67P/Churyumov-Gerasimenko"},w=>w.objects.includes("67P"));
  expect({source:"comet",object:"67P",kind:"期刊论文",year:String(paper.year)}, w=>
    w.sources.includes("comet") && w.objects.includes("67P") && w.year===paper.year &&
    !w.degree && w.publicationType==="journal-article");
  const query = q => ids(select({q}));
  for (const q of ["https://doi.org/"+paper.doi.toUpperCase(), "arXiv:"+paper.arxivId+"v2",
                   "https://arxiv.org/pdf/"+paper.arxivId+"v3.pdf?download=1", "67p doi:"+paper.doi]) {
    assert.deepEqual(query(q),[paper.id],q);
  }
  assert.deepEqual(ids(select({ids:new Set([paper.id,lunar.id]),source:"simulation"})), [lunar.id]);
  for (const raw of ["javascript:alert(1)", "file:///example.pdf", "https://user@example.org/"]) assert.equal(positive(raw),"");
  assert.equal(positive("https://arxiv.org/"),"https://arxiv.org/");
}

async function checkBrowser() {
  const local = storage();
  const originalTitle = paper.title;
  const originalEvents = JSON.stringify(paper.events);
  const blocked = {postMessage:()=>assert.fail("A web page cannot use the Mac bridge")};
  const api = load(local, blocked,"https://reader.sky-library.invalid/index.html");
  assert.equal(api.book.native,false);
  await api.book.open();
  checkSearch(api);
  // A previously single-source record now has a different primary identifier.
  const old = api.create([{id:alias}]);
  await old.open();
  await old.save(alias,{star:true,state:"todo",tags:[" 归档 ","归档",""],note:"核对光谱 甲乙丙"});
  const {book,select,create} = load(local,blocked);
  await book.open();
  assert.equal(book.resolveId(alias),paper.id);
  assert.deepEqual(Array.from(book.get(paper.id).tags),["归档"]);
  for (const folder of ["star","note","todo"]) assert.deepEqual(ids(select({folder})),[paper.id]);
  assert.deepEqual(ids(select({tag:"归档",q:"67p 甲乙丙"})),[paper.id]);
  assert.deepEqual(ids(select({q:"归档 甲乙丙"})),[paper.id]);
  await book.save(paper.id,{state:"reading",star:false,note:"复核完成"});
  assert.equal(select({q:"甲乙丙"}).length,0);
  assert.deepEqual(ids(select({folder:"reading",q:"复核完成"})),[paper.id]);
  const next = load(local,blocked);
  await next.book.open();
  assert.deepEqual(ids(next.select({folder:"reading",tag:"归档"})),[paper.id]);
  assert.equal(next.select({folder:"star"}).length,0);
  assert.equal(next.book.get(paper.id).note,"复核完成");
  assert.equal(paper.title,originalTitle);
  assert.equal(JSON.stringify(paper.events),originalEvents);
  assert.equal(local.length,2,"Editing through an alias must not fork the saved record");
  const ambiguous = create([{id:"a",aliases:["old"]},{id:"b",aliases:["old"]}]);
  assert.equal(ambiguous.resolveId("old"),"old");
  const denied = load({setItem(){throw new Error("disabled");}},blocked,"https://example.org/index.html");
  await assert.rejects(denied.book.open(), /仅可阅读/);
  await assert.rejects(denied.book.save(paper.id,{star:true}), /无法保存/);
  assert.ok(denied.select({object:"67P"}).includes(paper));
}

async function checkMac() {
  const db = new Map();
  let exported, incoming;
  const reading = {
    async postMessage({op,id,body}) {
      const row = db.get(id) || {id,body:"{}",pdf:""};
      switch(op) {
        case "list": return [...db.values()];
        case "save":
          assert.equal("pdf" in JSON.parse(body),false);
          db.set(id,{...row,body});
          return true;
        case "attach": db.set(id,{...row,pdf:"本地资料.pdf"}); return "本地资料.pdf";
        case "open": assert.equal(row.pdf,"本地资料.pdf"); return true;
        case "detach": db.set(id,{...row,pdf:""}); return true;
        case "export": exported=body; return true;
        case "import": return incoming;
        default: assert.fail(op);
      }
    }
  };
  const launch = () => load(undefined,reading,"skylibrary://live/index.html");
  const {book,parseBackup} = launch();
  assert.equal(book.native,true);
  await book.open();
  await book.pdf("attach",paper.id);
  await book.pdf("open",paper.id);
  await book.save(paper.id,{note:"原有笔记",state:"done"});
  await book.pdf("attach",lunar.id);
  assert.equal(await book.backup(),1,"A PDF alone is not a reading record");
  assert.doesNotMatch(exported,/本地资料|"pdf"/i);
  const [entry] = parseBackup(exported);
  assert.equal(entry.id,paper.id);
  assert.equal(entry.title,paper.title);
  assert.equal(entry.value.note,"原有笔记");
  const backup = records => JSON.stringify({format:"sky-reading-v1",records});
  assert.throws(()=>parseBackup('{"format":"other","records":[]}'));
  for (const bad of [{id:""}, {id:"bad\nid",value:{}}, {id:"empty",value:null}]) {
    incoming = backup([{id:thesis.id,value:{star:true}},bad]);
    await assert.rejects(book.restore());
    assert.equal(db.has(thesis.id),false,"Malformed backup must not partially import");
  }
  incoming = backup([
    {id:alias,value:{note:"不应覆盖"}},
    {id:paper.id,value:{state:"todo"}},
    {id:thesis.id,value:{state:"todo",tags:["方法"],pdf:"外部.pdf"}},
    {id:lunar.id,value:{note:"月闪记录",pdf:"外部.pdf"}},
    {id:"empty",value:{pdf:"外部.pdf"}}
  ]);
  assert.deepEqual(plain(await book.restore()),{count:2,skipped:3});
  assert.deepEqual(plain(await book.restore()),{count:0,skipped:5});
  const fresh = launch();
  await fresh.book.open();
  assert.equal(fresh.book.get(paper.id).note,"原有笔记");
  assert.equal(fresh.book.get(lunar.id).pdf,"本地资料.pdf");
  assert.equal(fresh.book.get(lunar.id).note,"月闪记录");
  assert.equal(fresh.book.get(thesis.id).pdf,"");
  assert.deepEqual(ids(fresh.select({folder:"todo",tag:"方法",source:"theses"})),[thesis.id]);
  assert.deepEqual(ids(fresh.select({folder:"done"})),[paper.id]);
  await fresh.book.pdf("detach",paper.id);
  assert.deepEqual(ids(fresh.select({folder:"pdf"})),[lunar.id]);
  assert.equal(fresh.book.get(paper.id).note,"原有笔记");
  assert.equal(await fresh.book.backup(),3);
  assert.doesNotMatch(exported,/本地资料|外部\.pdf|"pdf"/i);
}

(async () => {
  await checkBrowser();
  await checkMac();
  console.log("Desk and notebook tests passed for "+works.length+" works (browser and simulated Mac bridge).");
})().catch(error=>{console.error(error);process.exitCode=1;});
