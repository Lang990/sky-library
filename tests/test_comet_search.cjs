const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const location = new URL("https://reader.sky-library.invalid/index.html?topic=comet");
const nodes = new Map();
const get = selector => {
  if (!nodes.has(selector)) nodes.set(selector, {
    name: selector === "#searchSim" ? "sim" : selector === "#searchType" ? "type" : "lang", value: "", events: {},
    previousElementSibling: {}, setAttribute(){}, removeAttribute(){}, focus(){},
    addEventListener(e, fn) { this.events[e] = fn; },
    querySelectorAll(){return [];}, querySelector(){return null;}
  });
  return nodes.get(selector);
};
const window = {isLunar: false, location, history: {replaceState(_, __, uri) {location.href = uri;}}};
const ctx = vm.createContext({window, URL, URLSearchParams, location, document: {
  querySelector: get, body: {classList: {add(){}}}
}});
vm.runInContext(read("reports-data.js"), ctx);
const reports = window.COMET_REPORTS;
const sample = reports.slice(12).find(r=>r.articles.some(a=>a.doi && a.arxivId && /^\d{4}\.\d{4,5}/.test(a.arxivId)));
assert.ok(sample, "Expected a published work with an arXiv identifier in an earlier week");
const index = sample.articles.findIndex(a=>a.doi && a.arxivId && /^\d{4}\.\d{4,5}/.test(a.arxivId));
const paper = sample.articles[index];
location.searchParams.set("week", sample.id);
location.searchParams.set("q","https://doi.org/"+paper.doi);
vm.runInContext(read("script.js"), ctx);
const select = get("#weekSelect"), results = get("#searchResults"), field = get("#searchTitle");
assert.equal(window.libraryReady,true);
assert.equal(select.value,sample.id);
assert.equal((get("#weekTabs").innerHTML.match(/data-week=/g)||[]).length,reports.length);
assert.ok(get("#articles").innerHTML.includes("paper-"+sample.id+"-"+index));
const has = () => vm.runInContext("resultRows",ctx).some(x=>x.paper===paper);
assert.ok(has());
function search(q) {
  field.value=q;
  field.events.input();
}
search("arXiv:"+paper.arxivId.replace(/v\d+$/,"")+"v2");
assert.ok(has());
search("主帶彗星");
assert.match(results.innerHTML,/主带彗星/);
const before=results.innerHTML;
field.events.compositionstart();
search("模擬");
assert.equal(results.innerHTML,before);
field.events.compositionend();
assert.match(results.innerHTML,/模拟/);
const newest=reports[0];
select.events.change({target:{value:newest.id}});
assert.equal(select.value,newest.id);
assert.equal(location.searchParams.get("week"),newest.id);
let attempts=0;
window.history.replaceState=()=>{ attempts++;throw Object.assign(new Error("blocked"),{name:"SecurityError"}); };
search(paper.doi);
assert.equal(attempts,1);
assert.ok(has());
location.href="file:///index.html";
select.events.change({target:{value:sample.id}});
assert.equal(select.value,sample.id);
assert.equal(attempts,1);
const make = (r,e,d) => ({reportId:r,paper:{eventType:e,doi:d,arxivId:"1901.12345"}});
const entries = [make("2019-w01","arXiv首发","10.1234/a"),make("2019-w02","DOI正式上线","10.1234/b")];
assert.equal(ctx.buildVersionLinks(entries).size,0);
entries[1].paper.doi=entries[0].paper.doi;
assert.equal(ctx.buildVersionLinks(entries).size,2);
assert.equal(ctx.buildVersionLinks([...entries,entries[1]]).size,0);
console.log("Comet search, IME, version pairing and offline week links passed.");
