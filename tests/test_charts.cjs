const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname,"..");
const context = vm.createContext({window:{}});
const execute = f => vm.runInContext(fs.readFileSync(path.join(root,f),"utf8"),context);
execute("charts.js");
const {render} = context.window.SkyCharts;

// A tiny DOM adapter for the delegated controls. Test the same generated markup that appears in WebKit.
function mount(rows, filters={}, catalog={}) {
  const listeners={};
  const panel={
    querySelector(){return null;},
    addEventListener(name,fn){listeners[name]=fn;}
  };
  const container={querySelector(){return panel;}};
  let picked;
  render(container, rows, {catalog,filters,onPick:pick=>picked=pick});
  const click=(dataset,value)=>listeners.click({target:{closest:()=>({
    dataset,value,hasAttribute:attr=>attr==="data-clear" && !!dataset.clear
  })}});
  return {
    get html(){return panel.innerHTML;},
    select(field,value){listeners.change({target:{dataset:{field},matches:()=>true,value}});},
    tab(field,value){click({field},value);},
    reset(){click({clear:"1"});},
    pick(value){click({pick:String(value)}); return picked;},
    first(tag){const found=panel.innerHTML.match(tag); assert.ok(found,String(tag));return this.pick(found[1]);},
    ids(){return Array.from(this.first(/class="sc-view" data-pick="(\d+)"/).ids).sort();}
  };
}
const comet = {id:"a", sources:["comet"], year:2020, publicationType:"journal-article",
  events:[{role:"arxiv",date:"2020"},{role:"formal",date:"2022"},{role:"formal",date:"2021-03"}],
  objects:["67P","67P"], topics:["长周期彗星与奥尔特云","星际天体"],authorNames:["A","A","B"]};
const dual = {id:"b", sources:["comet","theses"], year:2020, authorNames:["B"],objects:["3I/ATLAS"],
  topics:["星际天体"],degree:"doctor", degreeYear:2023,institution:'Uni <&"ʼ>'};
const school = {id:"c",sources:["theses"],year:2021,degreeYear:2023,degree:"master",institution:"Uni",authorNames:["C"]};
const lunar = {id:"d",sources:["lunar"],year:2020,lunarCategory:"observation",
  topics:["月闪观测"],simulation:["physics","lab"],authorNames:["<script>"]};
const incomplete = {id:"e",sources:["comet"],year:2021,publicationType:"journal-article",events:[{role:"unknown",date:"2021"}],
  objects:["<img>"],topics:["尘埃与彗尾"]};
const works = [comet,dual,school,lunar,incomplete,comet];
const ui = mount(works);
assert.deepEqual(ui.ids(), ["a","b","c","d","e"]);
assert.match(ui.html, /Uni &lt;&amp;&quot;ʼ&gt;/);
assert.doesNotMatch(ui.html,/<img>|<script>|NaN|Infinity|undefined/);
assert.match(ui.html,/2020 年 · 合计 · 3 篇/);
assert.match(ui.html,/2020 年 · 67P · 1 \/ 3 篇/);
ui.select("source","comet");
assert.match(ui.html,/2020 年 · 星际天体 · 2 篇 \/ 2 篇（100%）/);
ui.tab("mode","share");
assert.match(ui.html,/height:50%/);
assert.match(ui.html,/分母为当前筛选中当年的独立文献/);
const year=ui.first(/data-pick="(\d+)" aria-label="2020 年 · 星际天体/);
assert.deepEqual(Array.from(year.ids),["a","b"]);
assert.match(year.label,/2020 年/);
ui.select("source","journal");
assert.deepEqual(ui.ids(),["a"]);
assert.match(ui.html,/2021 年 · 星际天体 · 1 篇/);
ui.select("source","theses");
assert.match(ui.html,/2023 年 · 博士 · 1 篇/);
assert.match(ui.html,/2023 年 · 硕士 · 1 篇/);
ui.select("source","lunar");
assert.match(ui.html,/2020 年 · 月闪观测事件 · 1 篇/);
assert.match(ui.html,/2020 年 · 月闪模拟 · 1 篇/);
ui.select("source","simulation");
assert.deepEqual(ui.ids(),["d"]);
assert.match(ui.html,/2020 年 · 实验室模拟 · 1 篇/);
assert.match(ui.html,/2020 年 · 物理建模 · 1 篇/);
ui.reset();
ui.select("end","2021");
ui.select("start","2020");
ui.select("object","67P");
assert.deepEqual(ui.ids(),["a"]);
const restored=mount(works);
assert.deepEqual(restored.ids(),["a"]);
ui.select("topic","月闪观测");
assert.match(ui.html,/没有可统计/);
ui.reset();
ui.select("start","2023");
ui.select("end","2020");
assert.deepEqual(ui.ids(),["a","b","d"]);
assert.deepEqual(mount(works,{object:"3I/ATLAS",topic:"charts"}).ids(), ["b"]);
assert.deepEqual(mount(works,{object:"3i"},{objectAliases:{"3I/ATLAS":["3I","C/2025 N1"]}}).ids(),["b"]);
assert.deepEqual(mount(works,{object:"67p"}).ids(),["a"]);
assert.deepEqual(mount(works,{direction:"星际天体",topic:"charts"}).ids(), ["a","b"]);
assert.deepEqual(mount(works,{source:"bogus",object:"typo"}).ids(), ["a","b","c","d","e"]);
assert.match(mount([]).html,/没有可统计/);
assert.match(mount([{id:"none"}]).html,/没有可确认的年份/);
const schools=mount([school,{...school,id:"f",institution:"Université Grenoble Alpes"},
  {...school,id:"g",institution:"Université Grenoble Alpes (ComUE)"}]);
const paired=schools.first(/title="Université Grenoble Alpes" data-pick="(\d+)"/);
assert.deepEqual(Array.from(paired.ids),["f","g"]);
console.log("Charts: version dates, overlapping groups, year ranges, filters, drill-down, escaping and return passed.");

if(fs.existsSync(path.join(root,"catalog-data.js"))) {
  execute("catalog-data.js");
  const catalog=context.window.SKY_CATALOG, rows=catalog.works;
  const real=mount(rows,{},catalog);
  assert.equal(real.ids().length,rows.length);
  for(const source of ["comet","archive","journal","theses","lunar","simulation","all"]){
    real.select("source",source);
    real.tab("mode","share");
    assert.doesNotMatch(real.html,/NaN|Infinity|undefined/);
    const ids=real.ids();
    const expect=rows.filter(row=>source==="all" || (source==="journal"
      ? row.sources.some(s=>s==="comet"||s==="archive") && ["journal-article","review"].includes(row.publicationType) &&
        row.events.some(e=>e.role==="formal" && /^\d{4}/.test(e.date))
      : source==="simulation" ? row.sources.includes("lunar") && row.simulation?.length
      : row.sources.includes(source)));
    assert.deepEqual(ids,Array.from(expect,r=>r.id).sort());
    console.log("Chart selection",source,ids.length);
  }
}
