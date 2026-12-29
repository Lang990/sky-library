const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const html = read("index.html");
const location = new URL("https://example.org/?topic=lunar&type=dissertation");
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
const window = {isLunar: true, location, history: {replaceState(_, __, uri) {location.href = uri;}}};
const ctx = vm.createContext({window, URL, URLSearchParams, location, document: {
  querySelector: get, body: {classList: {add(){}}}
}});
vm.runInContext(read("lunar-data.js"), ctx);
const works = window.LUNAR_REPORTS[0].articles;
const cards = works.map(() => ({}));
get("#articles").querySelectorAll = () => cards;
vm.runInContext(read("script.js"), ctx);
const visible = () => works.filter((_, i) => !cards[i].hidden);
const change = (key, val) => {
  const el = get("#search"+key);
  el.value = val;
  el.events.change();
};
assert.ok(visible().length > 0 && visible().every(w => w.publicationType === "dissertation"));
assert.match(get("#articles").innerHTML,/机构来源/);
change("Type","");
const languages=Array.from(html.split('id="searchLang"')[1].split("</select>")[0].matchAll(/value="([^"]+)"/g), m=>m[1]);
for(const language of languages){
  change("Lang",language);
  assert.deepEqual(visible(),works.filter(w=>w.language===language));
}
assert.ok(works.every(w=>languages.includes(w.language)), "Each publication language needs a filter");
change("Lang","zh");
change("Type","journal-article");
const journal=works.find(w=>w.language==="zh" && w.publicationType==="journal-article");
const year=journal.sourceEvents[0].date.slice(0,4);
get("#searchYear").value=year;
get("#searchYear").events.input();
assert.deepEqual(visible(),works.filter(w=>w.language==="zh" && w.publicationType==="journal-article" &&
  w.sourceEvents.some(e=>e.date.startsWith(year))));
get("#searchYear").value = "";
change("Lang", "");
const counts = [];
for (const [, type] of html.split('id="searchType"')[1].split("</select>")[0].matchAll(/value="([^"]+)"/g)) {
  change("Type", type);
  counts.push(visible().length);
}
assert.equal(counts.reduce((sum,n)=>sum+n,0),works.length);
change("Type","");
assert.equal(visible().length,works.length);
console.log("Lunar language, year, type, linked search and catalog checks passed", counts);

const simWorks = works.filter(w => w.simulation?.length);
change("Sim", "all");
assert.equal(location.searchParams.get("sim"),"all");
assert.deepEqual(visible(),simWorks);
assert.ok(!visible().some(w=>w.withdrawn));
for(const method of ["physics","lab","observing"]){
  change("Sim",method);
  assert.deepEqual(visible(),simWorks.filter(w=>w.simulation.includes(method)));
  assert.ok(visible().length > 0);
}
change("Type","dataset");
assert.deepEqual(visible(),simWorks.filter(w=>w.simulation.includes("observing") && w.publicationType==="dataset"));
change("Type","dissertation");
change("Lang","ja");
assert.deepEqual(visible(),simWorks.filter(w=>w.simulation.includes("observing") && w.publicationType==="dissertation" && w.language==="ja"));
change("Sim","");
change("Type","");
change("Lang","");
for (const [field, value] of [["abstract","通量"],["summary","观测"],["innovation","模型"]]) {
  const input=get("#searchTitle");
  input.value = value;
  input.events.input();
  const expected=works.filter(w=>String(w[field]).includes(value));
  assert.ok(expected.length && expected.every(w=>visible().includes(w)));
}
console.log("Lunar simulation filters and content search passed", simWorks.length);
const dataRecord = works.find(w => w.dataDoi);
assert.ok(dataRecord);
get("#searchTitle").value = dataRecord.dataDoi;
get("#searchTitle").events.input();
assert.ok(visible().includes(dataRecord));
assert.ok(get("#articles").innerHTML.includes(dataRecord.links.data));
