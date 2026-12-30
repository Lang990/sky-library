// SPDX-License-Identifier: MIT
// Synthetic public metadata only. Do not request real records in these tests.
const test=require("node:test"),assert=require("node:assert/strict");
global.window=global;
for(const f of ["scholar-results","weekly-presets","weekly-engine","weekly-special"])require("../"+f+".js");
const {evidenceTasks:tasks,parseEvidence:parse,evidenceURL:allowed}=SkySpecial;
const week={source:"datacite",start:"2026-12-07",end:"2026-12-13"};
const row=(doi,publicationType="dataset")=>({source:"datacite",title:"Comet studies",doi,publicationType,
  topic:"comet",date:"2026",datePrecision:"year",url:"https://invalid.example/",notes:"private"});
const jpl=row("10.48577/jpl.ab12cd"),mast=row("10.17909/abcd-1234");
const fig=row("10.6084/m9.figshare.123.v1","presentation");
const [a,b,c]=tasks(week,[jpl,mast,fig]);
const jplData={status:"OK",data:{authority:"10.48577",identifier:"jpl.AB12CD",persistentUrl:"https://doi.org/"+jpl.doi,
  publicationDate:"2026-12-07",latestVersion:{versionState:"RELEASED",datasetPersistentId:"doi:"+jpl.doi,
  productionDate:"2026-11-30",citationDate:"2027-12-07",metadataBlocks:{citation:{fields:[{typeName:"title",value:"Comet  studies"}]}}}}};
const html='<span id="contentPlaceHolder_doiHeader">10.17909/abcd-1234</span>'+
  '<div class="doi-value" id="contentPlaceHolder_doiTitle">Comet studies</div>'+
  '<div id="contentPlaceHolder_doiPubDate">2026-12-11 22:40:03 Z</div>'+
  '<div id="contentPlaceHolder_doiUpdateDate">2026-12-13 21:02:02 Z</div>';
const figData={is_public:true,status:"public",title:"Comet studies",doi:fig.doi,version:1,id:123,
  defined_type_name:"presentation",published_date:"2026-12-12T20:40:54Z",modified_date:"2026-12-13T00:37:38Z"};
const json=JSON.stringify;

test("only narrow public DOI identifiers generate canonical read-only targets",()=>{
  assert.deepEqual([a.url,b.url,c.url],[
    "https://dataverse.jpl.nasa.gov/api/datasets/:persistentId/?persistentId=doi:10.48577/jpl.AB12CD",
    "https://archive.stsci.edu/doi/resolve/resolve.html?doi=10.17909/abcd-1234",
    "https://api.figshare.com/v2/articles/123/versions/1"
  ]);
  const mixed=tasks(week,[jpl,mast,fig,jpl,row("10.6084/m9.figshare.123"),row("10.48577/jpl.abc123?x=y"),
    row("10.17909/abc-1234/../abcd"),row("10.6084/m9.figshare.1234567890123.v1"),row("10.6084/m9.figshare.1.v1000000"),
    row("10.6084/m9.figshare.12.v0"),row("10.48577/jpl.xyz456","dissertation"),{...mast,source:"crossref"}]);
  assert.deepEqual(mixed,[a,b,c]);
  assert.equal(tasks(week,[{...mast,date:"2026-12-09"}]).length,0);
  assert.equal(tasks(a,[jpl]).length,0);
  assert.equal(tasks({...week,source:"crossref"},[mast]).length,0);
  assert.doesNotMatch(json(mixed),/invalid\.example|private/);
  for(const t of mixed){
    assert.equal(allowed(t.url),true);
    for(const bad of [t.url+"#abc",t.url+"&redirect=1",t.url+"\n",t.url.replace("https:","http:"),
      t.url.replace("://","://u@"),t.url.replace("://","://untrusted.test/"),t.url+"/../"]){
      assert.equal(allowed(bad),false,bad);
    }
  }
  assert.throws(()=>parse({...a,url:b.url},json(jplData)),/无效/);
});
test("JPL uses repository publication day, never production, release metadata or journal citation",()=>{
  const [hit]=parse(a,json(jplData)).rows;
  assert.equal(hit.doi,jpl.doi);
  assert.equal(hit.date,"2026-12-07");
  assert.equal(hit.datePrecision,"day");
  assert.equal(hit.dateEvidenceUrl,a.url);
  assert.equal(hit.publicationType,"other");
  assert.match(hit.kind,/仓储资料/);
  for(const [key,value]of [["publicationDate","2026-12"],["publicationDate","2026-12-06"],
    ["identifier","jpl.FAILED"],["publicationDate",null],["persistentUrl","https://doi.org/10.1234/wrong"]]){
    const result=parse(a,json({...jplData,data:{...jplData.data,[key]:value}}));
    assert.ok(result.warning);
    assert.equal(result.rows.length,0);
  }
  assert.equal(parse(a,json(jplData).replace("RELEASED","DRAFT")).rows.length,0);
});
test("MAST date must match the DOI and title, including after script removal",()=>{
  const [hit]=parse(b,html).rows;
  assert.equal(hit.date,"2026-12-11");
  assert.equal(hit.publicationType,"dataset");
  for(const body of [html.replace("abcd","0000"),html.replace("Comet","New"),html+html,
    "<script>"+html+"</script>",html.replace("doiPubDate","doiOther"),
    html.replace("2026-12-11","2026-02-31"),html.replace("22:40:03","35:70:00")]){
    const result=parse(b,body);
    assert.equal(result.rows.length,0);
    assert.ok(result.warning);
  }
});
test("Figshare presentation is dated by version, revisions only go to updated",()=>{
  const [hit]=parse(c,json(figData)).rows;
  assert.equal(hit.conceptDoi,"10.6084/m9.figshare.123");
  assert.equal(hit.date,"2026-12-12");
  assert.equal(hit.publicationType,"presentation");
  assert.match(hit.kind,/会议演示/);
  for(const patch of [{doi:hit.conceptDoi},{version:2},{id:124},{is_public:false},{is_confidential:true},
    {status:"draft"},{is_embargoed:true},{published_date:null},{published_date:"2026-12-14T00:00:01Z"}]){
    assert.equal(parse(c,json({...figData,...patch})).rows.length,0);
  }
  const doi=hit.conceptDoi+".v2",[v2]=tasks(week,[{...fig,doi}]);
  const rev=parse(v2,json({...figData,doi,version:2}));
  assert.equal(rev.rows.length,0);
  assert.equal(rev.updated.length,1);
  assert.equal(rev.updated[0].published,"");
  assert.equal(rev.updated[0].updated,"2026-12-12");
});
