// Exercise the offline entry point with a fake script loader for all three origins.
// The other tests load the actual data exports and exercise their application logic.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = name => fs.readFileSync(path.join(root,name),"utf8");
const entry = new vm.Script(read("boot.js"), {filename:"boot.js"});
const assets = new Set(JSON.parse(read("tools/reader-assets.json")));
const html = read("index.html");
for (const name of assets) assert.ok(fs.statSync(path.join(root,name)).isFile(), name);

function launch(href, broken="") {
  const nodes = new Map();
  const loaded = [];
  const get = id => {
    assert.ok(html.includes('id="'+id+'"'), id);
    if (!nodes.has(id)) nodes.set(id, {
      textContent:id, classList:{add(){}}, addEventListener(){},
      setAttribute(k,v){this[k]=v;}
    });
    return nodes.get(id);
  };
  const ready = () => { context.libraryReady=true; };
  const inspect = address => {
    assert.match(address,/^\.\/[\w.-]+\?v=/, "Only local reader assets should be loaded");
    const name=address.split("?")[0].slice(2);
    assert.ok(assets.has(name),name);
    loaded.push(name);
    return name;
  };
  const body={
    classList:{add(){},remove(){}},
    append(node) {
      const name=inspect(node.src);
      if (broken===name) return node.onerror();
      const sample = [{articles:[]}];
      switch(name) {
        case "catalog-data.js": context.SKY_CATALOG={works:sample};break;
        case "reports-data.js": context.COMET_REPORTS=sample;break;
        case "lunar-data.js": context.LUNAR_REPORTS=sample;break;
        case "theses-data.js": context.SMALL_BODY_THESES={works:sample};break;
        case "theses.js":case "script.js": ready();break;
        case "desk.js":
          context.SkyDesk={start:()=>({then(resolve){ready();resolve();}})};
          break;
      }
      node.onload();
    }
  };
  const context=vm.createContext({
    URLSearchParams,location:new URL(href),setTimeout(){},clearTimeout(){},
    addEventListener(){},removeEventListener(){},
    document:{getElementById:get, createElement:()=>({}),body,
      head:{append:node=>inspect(node.href)},querySelector:()=>({querySelector:()=>null})}
  });
  context.window=context;
  entry.runInContext(context);
  return {get,loaded};
}
const urls = [
  ["https://reader.sky-library.invalid/index.html","应用内资料"],
  ["skylibrary://bundle/index.html","应用内资料"],
  ["file:///index.html","离线阅读"]
];
const desk=["catalog-data.js","notebook.js","desk.js"];
const chart=["charts.css","catalog-data.js","notebook.js","charts.js","desk.js"];
const weekly=["reports-data.js","script.js"];
const moon=["lunar-data.js","script.js"];
for(const [url,label] of urls) {
  for(const [query,topic,files] of [
    ["","library",desk],["?topic=objects","objects",desk],["?topic=charts","charts",chart],
    ["?topic=coverage","coverage",chart],["?topic=lunar","lunar",moon],
    ["?topic=lunar&sim=all","sim",moon],["?topic=theses","theses",["theses-data.js","theses.js"]],
    ["?topic=comet","comet",weekly],["?week=2008-w09","comet",weekly]
  ]) {
    const {get,loaded}=launch(url+query);
    assert.deepEqual(loaded,files);
    assert.equal(get("readMode").textContent,label);
    assert.equal(get(topic+"Link")["aria-current"],"page");
    assert.equal(get("bootState").hidden,true);
  }
  const failed=launch(url,"catalog-data.js");
  assert.equal(failed.get("retryBoot").hidden,false);
  assert.match(failed.get("bootDetail").textContent,/catalog-data\.js/);
  assert.deepEqual(failed.loaded,["catalog-data.js"]);
}
console.log("Offline routes and missing-asset recovery verified for Windows, Mac and portable URL schemes.");
