// SPDX-License-Identifier: MIT
// Synthetic replies exercise the production request plan and metadata filters.
const test=require("node:test"),assert=require("node:assert/strict");
global.window=global;
for(const name of ["scholar-results","weekly-presets","weekly-engine","weekly-store","research-core"])
  require("../"+name+".js");
const core=SkyResearchCore;
const paper={id:"work",title:"Comet dust beyond perihelion",doi:"10.1234/paper",arxivId:"2301.12345",
  publicationType:"preprint",sources:["comet"],events:[{role:"arxiv",date:"2023-01-03",doi:"10.1234/paper"}]};
const parts=(...values)=>({"date-parts":[values]});
const original={DOI:"10.1234/PAPER",title:["Comet Dust — Beyond Perihelion"],type:"journal-article",
  "container-title":["Example journal"],"published-online":parts(2023,5,17),"published-print":parts(2023,8,5)};
function network(item,visits=[],onDownload=()=>{}){
  global.SkyNetwork={
    queue:async(source,job)=>{assert.ok(["arxiv","crossref"].includes(source));return job.current()?job.fetch():null;},
    download:async url=>{
      const u=new URL(url);visits.push(u);onDownload();
      if(u.origin==="https://export.arxiv.org")return "mock atom";
      assert.equal(u.origin+u.pathname,"https://api.crossref.org/works");
      assert.equal(u.searchParams.get("filter"),"doi:"+paper.doi);
      assert.equal(u.searchParams.get("rows"),"1");
      return JSON.stringify({message:{items:item?[item]:[]}});
    }
  };
}
async function review(overrides={},work=paper){
  network({...original,...overrides});return core.review(work,()=>true);
}

test("only a dated online journal article with a matching DOI, title and arXiv reference is proposed",async()=>{
  const saved=JSON.stringify(paper),row=await review();
  assert.equal(row.kind,"正式发表");assert.equal(row.date,"2023-05-17");assert.equal(row.datePrecision,"day");
  assert.equal(row.topic,"comet");assert.equal(row.publicationType,"journal-article");
  assert.equal(row.arxivId,paper.arxivId);assert.equal(row.doi,paper.doi);
  assert.equal(SkyLocal.classify(row,[paper]).formal,true);assert.equal(JSON.stringify(paper),saved);
  assert.equal((await review({},{...paper,sources:["lunar"]})).topic,"lunar");
  for(const override of [
    {DOI:"10.1234/other"},{title:["Comet observations in a different band"]},{"container-title":[]},
    {"published-online":undefined},{"published-online":parts(2023,4)},{"published-online":parts(2023,2,29)},
    {"published-online":parts(2999,1,1)},{relation:{"has-preprint":[{id:"10.48550/arXiv.2301.12346"}]}}
  ])assert.equal(await review(override),null,JSON.stringify(override));
});

test("accepted manuscripts, telegrams, conference papers and corrections cannot masquerade as formal publication",async()=>{
  for(const override of [
    {subtype:"accepted-manuscript"},{license:[{"content-version":"am"}]},
    {link:[{"content-version":"AM"}]},{type:"proceedings-article"},{type:"posted-content"},
    {"container-title":["AAS Meeting Abstracts"]},{"container-title":["EPSC Abstracts"]},
    {"container-title":["The Astronomer's Telegram"]},{"container-title":["CBET"]},
    {"container-title":["Minor Planet Electronic Circulars"]},{"container-title":["天文电报"]},
    {"update-to":[{DOI:"10.1234/original",type:"correction"}]}
  ])assert.equal(await review(override),null,JSON.stringify(override));
  const vor=await review({license:[{"content-version":"am"}],link:[{"content-version":"vor"}]});
  assert.equal(vor?.publicationType,"journal-article");
  const title="Corrigendum: Comet Dust";
  assert.equal(await review({title:[title]},{...paper,title}),null);
});

test("arXiv discovery checks the base identifier first and verifies the journal independently",async()=>{
  const visits=[];
  network(original,visits);
  const atom=(localName,textContent)=>({localName,textContent,children:[]});
  global.DOMParser=class {
    parseFromString(raw){
      assert.equal(raw,"mock atom");
      return {documentElement:{localName:"feed",getElementsByTagName:()=>[],children:[
        {localName:"entry",children:[atom("id","https://arxiv.org/abs/"+paper.arxivId+"v3"),
          atom("title",paper.title),atom("doi",paper.doi),atom("published","2023-01-03T00:00:00Z")]}]}};
    }
  };
  try{
    const result=await core.review({...paper,doi:"",arxivId:paper.arxivId+"v2"},()=>true);
    assert.equal(result?.date,"2023-05-17");assert.equal(visits.length,2);
    assert.equal(visits[0].searchParams.get("id_list"),paper.arxivId);
    assert.equal(visits[1].hostname,"api.crossref.org");
    assert.equal(await core.review({...paper,doi:"",arxivId:"2301.00001"},()=>true),null);
    assert.equal(visits.length,3);
  } finally {delete global.DOMParser;}
});

test("a cancelled or empty publication check cannot produce an event",async()=>{
  const visits=[];let live=true;
  network(original,visits,()=>live=false);
  assert.equal(await core.review(paper,()=>false),null);assert.equal(visits.length,0);
  assert.equal(await core.review(paper,()=>live),null);assert.equal(visits.length,1);
  network(null);
  assert.equal(await core.review(paper,()=>true),null);
});
