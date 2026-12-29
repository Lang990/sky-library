// SPDX-License-Identifier: MIT
// Local regressions from the three-week comparison. No live API calls.
const test=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const window={},ctx={window,crypto:require("node:crypto").webcrypto,URL,URLSearchParams,TextEncoder};
for(const name of ["scholar-results","weekly-presets","weekly-engine","weekly-notices","weekly-special","weekly-store","catalog-data","reports-data"])
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"..",name+".js"),"utf8"),ctx);
const {SkyResults:R,SkyLocal:S,SkyWeeklyEngine:E,SKY_CATALOG:library,COMET_REPORTS:reports}=window;
const plain=x=>JSON.parse(JSON.stringify(x));
const empty={works:[],eventCount:0,weekCount:0,newestWeek:"",oldestWeek:""};
const itemsFor=(rows,works=[])=>{const items=[];S.append(items,rows,works);return items;};
const task=(source,date)=>E.plan({...E.weekOf(date),sources:[source]})[0];
const published=(title,doi,extra={})=>E.parse(task("crossref","2026-12-24"),JSON.stringify({message:{items:[{
  title:[title],DOI:doi,author:[{given:"Colin Orion",family:"Chandler"}],type:"journal-article",
  "published-online":{"date-parts":[[2026,12,24]]},...extra
}]}})).rows[0];
const pre={title:"A new comet in archival observations",authors:"Colin Orion Chandler",topic:"comet",
  date:"2026-12-21",datePrecision:"day",doi:"",arxivId:"2612.11223",source:"arxiv",publicationType:"preprint",
  kind:"arXiv 预印本",submitted:"2026-12-21",updated:"2026-12-21"};
const paper=published(pre.title,"10.1234/comet");

test("Zenodo concept and versions match the curated DOI, not a changed series, correction, or dataset",()=>{
  const concept="10.5281/zenodo.25345699";
  const old=library.works.find(w=>w.doi===concept);
  const entry=(id,title=old.title,type="Preprint")=>({id:"10.5281/zenodo."+id,attributes:{
    titles:[{title}],creators:[{name:"Merchen, H W"}],publisher:"Zenodo",version:"2.4",types:{resourceTypeGeneral:type},
    dates:[{dateType:"Issued",date:"2026-12-17"}],
    relatedIdentifiers:[{relationType:"IsVersionOf",relatedIdentifier:concept},
      {relationType:"References",relatedIdentifier:paper.doi}]
  }});
  const data=[entry(25345700),entry(30000001),entry(30000002,"Observations of a long period comet"),
    entry(30000003,"Correction: "+old.title),entry(30000004,old.title,"Dataset")];
  const found=E.parse(task("datacite","2026-12-17"),JSON.stringify({data})).rows;
  assert.equal(found[0].conceptDoi,concept);
  assert.equal(found[0].version,"2.4");
  assert.equal(found[0].versionDois,undefined);
  assert.equal(S.classify(found[0],library.works).match,old.id);
  const merged=R.merge(found);
  assert.equal(merged.length,4);
  assert.deepEqual(plain(merged[0].versionDois),[found[1].doi]);
  const accepted=itemsFor(merged);
  const catalog=S.catalogue(empty,accepted);
  assert.equal(catalog.works.length,4);
  assert.equal(catalog.works[0].links.related,"https://doi.org/"+concept);
  assert.equal(R.lookup(catalog.works).match({doi:found[1].doi}).id,catalog.works[0].id);
  assert.equal(S.reports([],accepted,"comet")[0].articles.length,4);
  assert.equal(S.reports(reports,itemsFor([found[0]]),"comet").find(p=>p.id==="2026-w51").articles.length,
    reports.find(p=>p.id==="2026-w51").articles.length);
});

test("Rubin title change is a suggestion only until a revised arXiv record bridges the two titles",()=>{
  const old=library.works.find(w=>w.arxivId==="2609.30361");
  const title="Tails, Trails, and Transients: Comets, Near-Earth Objects, and Supernovae in Rubin Early Data Preview 2";
  const row=published(title,"10.3847/2041-8213/aec91d");
  const candidate=S.classify(row,library.works);
  assert.equal(candidate.match,"");assert.equal(candidate.possibleVersion.id,old.id);
  assert.equal(S.classify({...row,authors:"Colin Orion Smith"},library.works).possibleVersion,undefined);
  const revision={...pre,title:title.replace("Near-Earth Objects","NEOs"),arxivId:old.arxivId,
    submitted:old.date,date:old.date,updated:row.date};
  const [linked]=R.linkRevisions([row],[revision]);
  assert.equal(R.linkRevisions([], [revision]).length,0);
  assert.equal(linked.arxivId,old.arxivId);
  assert.equal(linked.date,row.date);
  assert.equal(linked.submitted,old.date);
  assert.equal(R.linkRevisions([row],[{...revision,doi:"10.5555/other"}])[0].arxivId,"");
  assert.equal(S.classify(linked,library.works).formal,true);
  const items=itemsFor([linked],library.works);
  const cat=S.catalogue(library,items), updated=S.reports(reports,items,"comet");
  const work=cat.works.find(w=>w.id===old.id);
  assert.equal(work.summary,old.summary);assert.equal(work.title,old.title);
  assert.ok(work.versionTitles.includes(row.title));
  assert.equal(cat.works.length,library.works.length);
  assert.equal(cat.eventCount,library.eventCount+1);
  for(const event of work.events){
    const a=updated.find(p=>p.id===event.week).articles[event.index];
    assert.equal(a.doi,row.doi);
    assert.equal(a.date,event.date);
  }
  assert.equal(old.doi,"");
  assert.equal(S.classify(row,cat.works).add,false);
});

test("formal before first arXiv submission is still a real event, and a later upload is not a new paper",()=>{
  const arxiv={...pre,date:"2026-12-17",submitted:"2026-12-17",arxivId:"2612.28831v2"};
  const earlier={...paper,date:"2026-12-11",doi:"10.1051/0004-6361/202663590"};
  assert.equal(S.classify(arxiv,library.works).add,false);
  const items=itemsFor([arxiv,earlier,earlier,arxiv]);
  const cat=S.catalogue(empty,items), weeks=S.reports([],items,"comet");
  assert.equal(cat.works.length,1);assert.equal(cat.eventCount,2);
  assert.equal(weeks.length,2);assert.equal(weeks[1].articles[0].date,earlier.date);
  assert.equal(weeks[0].articles[0].date,arxiv.date);
  assert.equal(itemsFor([earlier,arxiv]).length,1);
});

test("same-week merged result does not emit a third event when the first posting already exists",()=>{
  const combined=R.merge([paper,pre])[0];
  const items=itemsFor([pre,combined,combined]);
  const catalog=S.catalogue(empty,items), list=S.reports([],items,"comet");
  assert.equal(catalog.eventCount,2);
  assert.equal(catalog.works[0].events.length,2);
  assert.equal(list[0].articles.length,1);
  assert.equal(list[0].articles[0].sourceEvents.length,2);
  assert.equal(S.catalogue(catalog,items).eventCount,2);
});

test("explicit preprint relations preserve the old DOI, notebook identity and exact lookup after publication",()=>{
  const old={...pre,source:"crossref",doi:"10.1000/preprint",arxivId:""};
  const article=published("A comet with an entirely new title",paper.doi,{
    relation:{"has-preprint":[{id:"https://doi.org/10.1000/Preprint"}],"is-supplemented-by":[{id:"10.1000/data"}]}});
  const items=itemsFor([old,article]);
  assert.equal(items.length,2);
  const cat=S.catalogue(empty,items), current=cat.works[0];
  assert.equal(cat.works.length,1);assert.equal(current.id,items[0].id);
  assert.equal(current.links.preprint,"https://doi.org/"+old.doi);
  const lookup=R.lookup(cat.works);
  assert.equal(lookup.match({doi:old.doi}).id,current.id);
  assert.equal(lookup.match({doi:paper.doi}).id,current.id);
  assert.equal(lookup.match({doi:"10.1000/data"}),undefined);
  assert.equal(S.reports([],items,"comet")[0].articles.length,1);
  const cross=published("New comet observations","10.1234/other",{
    relation:{"has-preprint":[{id:"10.48550/arXiv.2612.11223v2"}]}});
  assert.equal(cross.arxivId,pre.arxivId);
});

test("a Crossref correction is a separate, reciprocally linked record regardless of arrival order",()=>{
  const note=published(pre.title,"10.1234/note",{"update-to":[{type:"correction",DOI:paper.doi}]});
  assert.equal(note.publicationType,"erratum");
  assert.equal(R.merge([note,paper]).length,2);
  for(const rows of [[paper,note],[note,paper]]){
    const items=itemsFor(rows);
    const catalog=S.catalogue(empty,items), list=S.reports([],items,"comet");
    for(const records of [catalog.works,list[0].articles]) {
      assert.equal(records.length,2);
      assert.equal(records.find(w=>w.doi===note.doi).links.original,paper.doiUrl);
      assert.equal(records.find(w=>w.doi===paper.doi).links.correction,note.doiUrl);
    }
  }
});

test("verified source links allow DOI-less notices and lunar bulletins, never arbitrary addresses",()=>{
  const url="https://www.astronomerstelegram.org/?read=18116";
  const row={...pre,title:"ATel 18116 : Different punctuation",source:"atel",arxivId:"",url,
    publicationType:"telegram",kind:"天文电报",noticeId:"ATel 18116"};
  assert.equal(S.classify(row,library.works).add,false);
  const moonURL="https://britastro.org/section_news_item/impact-flash";
  const moon={...row,title:"Transient lunar impact flash",topic:"lunar",url:moonURL,source:"lunarweb",publicationType:"report",noticeId:""};
  const items=itemsFor([row,moon,{...moon,url:"https://other.example/foo"},{...row,url:"javascript:unsafe()"},
    {...row,url:"https://www.astronomerstelegram.org/?read=123"}]);
  assert.equal(items.length,2);
  assert.equal(S.catalogue(empty,items).works[0].links.source,url);
  assert.equal(S.reports([],items,"comet")[0].articles[0].url,url);
  assert.equal(S.reports([],items,"lunar")[0].articles[0].links.source,moonURL);
  const abe=library.works.find(w=>w.links?.record?.includes("2026/12/23/colloquium"));
  assert.equal(S.classify({...moon,url:abe.links.record,title:"Revised institutional heading"},library.works).match,abe.id);
  const alpo={...moon,url:"https://www.alpo-astronomy.org/Lunar/Programs/ImpactBlog?pg=3",
    title:"Lunar Geminids Candidate and Confirmed Observations",date:"2026-12-26"};
  assert.equal(S.classify(alpo,library.works).add,false);
  assert.equal(S.classify({...alpo,date:"2026-12-27"},library.works).add,true);
  const thesis={...paper,publicationType:"dissertation",degreeYear:null,source:"theses"};
  assert.equal(S.reports([],itemsFor([thesis]),"theses")[0].degreeYear,null);
  const handle={...thesis,doi:"",doiUrl:"",url:"https://hdl.handle.net/1802/123"};
  const theses=itemsFor([handle,{...handle,title:"Alternate title"},{...handle,url:handle.url+"/../bad"}]);
  assert.equal(theses.length,1);
  assert.equal(S.reports([],theses,"theses")[0].url,handle.url);
});

test("official MPEC and DOI results preserve both working links in either order",()=>{
  const fromCatalog={...pre,title:"MPEC 2026-Y109 : COMET C/2026 X5 (Wright)",noticeId:"MPEC 2026-Y109",arxivId:"",
    publicationType:"circular",source:"mpec",url:"https://www.minorplanetcenter.net/mpec/K26/K26YA9.html"};
  const registry=published("Comet C/2026 X5","10.48377/mpec/2026-y109");
  for(const rows of [[fromCatalog,registry],[registry,fromCatalog]]){
    const merged=R.merge(rows);
    assert.equal(merged.length,1);
    assert.equal(merged[0].noticeId,fromCatalog.noticeId);
    assert.equal(merged[0].date,fromCatalog.date);
    assert.equal(merged[0].doi,registry.doi);
    assert.equal(S.classify(merged[0],library.works).add,false);
    const links=S.catalogue(empty,itemsFor(merged)).works[0].links;
    assert.equal(links.source,fromCatalog.url);
    assert.equal(links.doi,registry.doiUrl);
  }
});

test("only in-week arXiv revisions with a journal DOI get one exact Crossref check when selected",()=>{
  const week=E.weekOf("2026-12-24");
  const old={...pre,submitted:"2026-10-01",date:"2026-10-01",doi:"10.1051/0004-6361/202663590",updated:"2026-12-24"};
  const run={week,options:{sources:["arxiv","crossref"]},rows:[],pending:[],done:[]};
  const tasks=R.revisionChecks(run,[old,{...old,doi:"https://doi.org/"+old.doi},{...old,updated:"2027-01-04"},
    {...old,doi:"10.48550/arXiv.2612.11223"},pre,{...old,source:"datacite"},{...old,doi:"javascript:example()"}]);
  assert.equal(tasks.length,1);
  const [check]=tasks, u=new URL(check.url);
  assert.equal(check.checkDoi,old.doi);
  assert.equal(u.origin+u.pathname,"https://api.crossref.org/works");
  assert.equal(u.searchParams.get("query.bibliographic"),old.doi);
  assert.equal(u.searchParams.get("filter"),"doi:"+old.doi);
  const parsed=(parts,doi=old.doi)=>E.parse(check,JSON.stringify({message:{items:[{title:["A completely new title"],DOI:doi,
    type:"journal-article","published-online":{"date-parts":[parts]}}]}}));
  assert.equal(parsed([2026,12,11]).rows.length,0);
  assert.equal(parsed([2026,12]).undated.length,1);
  assert.match(parsed([2026,12,22],"10.1234/wrong").warning,/DOI/);
  assert.equal(parsed([2026,12,22],"10.1234/wrong").rows.length,0);
  const [formal]=R.linkRevisions(parsed([2026,12,22]).rows,[old]);
  assert.equal(formal.date,"2026-12-22");
  assert.equal(formal.arxivId,old.arxivId);
  for(const opts of [{done:tasks},{pending:tasks},{options:{sources:["arxiv"]}},{rows:[{...paper,doi:old.doi}]}])
    assert.equal(R.revisionChecks({...run,...opts},[old]).length,0);
});
