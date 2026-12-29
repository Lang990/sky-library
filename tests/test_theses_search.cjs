const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = name => fs.readFileSync(path.resolve(__dirname, "..", name), "utf8");
const script = read("theses.js");
const built={window:{}};
vm.runInNewContext(read("theses-data.js"),built);
const catalogue=built.window.SMALL_BODY_THESES;

// The fixtures also exercise a partial catalogue without the latest data build.
const example = {
  date:"2023",url:"https://example.org/record",sources:["https://example.org/record"],topic:"物理",dateSource:"存档年份",title:"古柏帶掩星", zhTitle:"古柏帶掩星", authors:"林忠義",
  abstract:"名录未提供摘要。", summary:"仅确认题名与学位。", tags:["光變曲線"],
  innovation:["待查"], institution:"国立中央大学", language:"zh", degree:"master",
  metadataOnly:true, languageInferred:true, doi:"", arxivId:null, reportWeek:null
};
const schools = [
  ["University of California, Los Angeles", "UCLA", "加州大学洛杉矶分校"],
  ["University of South Florida", "USF", "南佛罗里达大学"],
  ["California Institute of Technology", "Caltech", "加州理工学院"],
  ["Imperial College London", "ICL", "帝国理工学院"],
  ["Massachusetts Institute of Technology", "MIT", "麻省理工学院"],
  ["University of North Dakota", "UND", "北达科他大学"],
  ["Université de Liège / Cadi Ayyad University", "ULiege", "列日大学"],
  ["Technische Universität Braunschweig", "TU Braunschweig", "布伦瑞克工业大学"],
  ["University of Bern", "UniBE", "伯尔尼大学"],
  ["清华大学", "THU", "清華大學"],
];
const fixtures = [example,...schools.map(([institution])=>({
  ...example, institution, authors:"A. Smith", title:"Size limits and upper bounds",
  language:"en", languageInferred:false, metadataOnly:false, degree:"doctor",
  arxivId:institution==="清华大学"?"2208.12364":""
}))];

function load(href, works, onReplace) {
  const nodes = new Map();
  function get(id) {
    if (!nodes.has(id)) nodes.set(id,{
      dataset:{}, events:{}, value:"",
      addEventListener(type,f){this.events[type]=f;},
      setAttribute(k,v){this[k]=v;}, removeAttribute(k){delete this[k];}
    });
    return nodes.get(id);
  }
  const tabs=["","doctor","master"].map(degree=>{
    const tab=get("tab"+degree);
    tab.dataset.degree=degree;
    return tab;
  });
  const form=get("#literatureSearchForm");
  form.elements={namedItem:get};
  const ctx=vm.createContext({
    URL, URLSearchParams, location:new URL(href),
    window:{SMALL_BODY_THESES:{...catalogue,works},history:{replaceState:onReplace}},
    document:{querySelector:get,querySelectorAll:()=>tabs,body:{classList:{add(){}}}}
  });
  vm.runInContext(script,ctx);
  return {ctx,get,form};
}

const {ctx,get,form}=load("file:///index.html?topic=theses&school=NCU",fixtures,
  ()=>assert.fail("local file filtering must not update history"));
assert.equal(get("school").value,example.institution);
assert.match(get("#articles").innerHTML,/仅有题录/);
assert.match(get("#articles").innerHTML,/据主标题推断/);
assert.doesNotMatch(get("#articles").innerHTML,/研究要点|研究总结/);
assert.doesNotMatch(ctx.thesisHTML(fixtures[1]),/仅有题录|据主标题推断/);
assert.equal(ctx.filteredRows({q:"柯伊伯带 光变曲线 NCU",author:"林忠义"}).length,1);
assert.equal(ctx.filteredRows({q:"仅有题录"}).length,1);
assert.equal(ctx.filteredRows({q:"THU https://arxiv.org/pdf/2208.12364v2.pdf#page=2"}).length,1);
for (const [school,abbr,translation] of schools) {
  for (const q of [abbr,translation]) {
    const hits=ctx.filteredRows({q});
    assert.equal(hits.length,1,q);
    assert.equal(hits[0].institution,school,q);
  }
}
get("tabdoctor").events.click();
assert.match(get("#articles").innerHTML,/未找到/);
form.events.reset({preventDefault(){}});
assert.match(get("#searchCount").textContent,/显示 11 \/ 11 篇/);
get("q").value="UCLA";
form.events.input();
assert.match(get("#searchCount").textContent,/显示 1 \/ 11 篇/);

const embedded=load("https://example.org/?topic=theses",catalogue.works,()=>{
  throw Object.assign(new Error("history disabled"),{name:"SecurityError"});
});
embedded.get("q").value="清华";
embedded.form.events.input();
assert.match(embedded.get("#articles").innerHTML,/清华大学/);
const rows=catalogue.works;
for (const degree of ["master","doctor"]) {
  assert.equal(embedded.ctx.filteredRows({degree}).length,rows.filter(row=>row.degree===degree).length);
}
const withLink=rows.find(row=>row.arxivId && row.reportWeek);
assert.ok(withLink);
assert.ok(embedded.ctx.filteredRows({q:withLink.arxivId}).some(row=>row.title===withLink.title));
assert.ok(embedded.ctx.thesisHTML(withLink).includes(withLink.reportWeek));
assert.doesNotMatch(embedded.ctx.thesisHTML({...withLink,zhTitle:"<img>",authors:"<img>"}),/<img>/);
console.log("Thesis school aliases, metadata notices and local filtering passed");
