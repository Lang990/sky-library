// SPDX-License-Identifier: MIT
// Synthetic metadata and page fragments. No personal library, credentials, network or DOM.
const {test}=require("node:test");
const assert=require("node:assert/strict");
global.window=global;
require("../scholar-results.js");
const presets=require("../weekly-presets.js");
const E=require("../weekly-engine.js");
const S=require("../weekly-special.js");
const span=E.weekOf("2024-02-27");
const tasks=E.plan({...span,sources:["lunarweb","theses"],maxPages:1});
const task=name=>tasks.find(t=>t.group===name);
const abe=task("abe-2024-02"), alpo=task("alpo"), baa=task("baa-2024-02");
const cr=task("cr0"),dc=task("dc1"),fig=task("figshare");
const json=JSON.stringify;
const story="https://britastro.org/section_news_item/test-observations";
const nihon="https://aero.cst.nihon-u.ac.jp/abe-s/2024/02/29/test-event/";
const archive=(date,url=nihon,topic="月面衝突閃光シミュレータ")=>
  '<article><time class="entry-date published" datetime="'+date+'T00:05:00+09:00"></time>'+
  '<time class="updated" datetime="2024-03-02T00:00:00+09:00"></time>'+
  '<h2 class="entry-title"><a href="'+url+'">A colloquium</a></h2><p>'+topic+'</p></article>';

test("cross-month plans use static discovery terms and never send private edits",()=>{
  assert.equal(tasks.length,10);
  assert.equal(new Set(tasks.map(t=>t.id)).size,tasks.length);
  assert.ok(task("abe-2024-03")&&task("baa-2024-03"));
  assert.ok(baa.url.endsWith("/?s=impact+flashes&year=2024&monthnum=2"));
  for(const t of tasks)assert.ok(S.allowed(t.url,t.source));
  const secret="my.private.alias";
  const keywords={...presets,lunar:[secret],aliases:[secret],custom:[secret]};
  const targets=S.plan({...span,keywords});
  assert.ok(!targets.some(t=>decodeURIComponent(t.url).includes(secret)));
  assert.ok(!S.manual(span).some(l=>!l.url.startsWith("https:")||l.url.includes(secret)));
  assert.deepEqual(S.plan({...span,keywords:{custom:[secret]}}),[]);
  assert.deepEqual(S.plan({...span,sources:[]}),[]);
  assert.throws(()=>S.plan({start:"2024-02-30",end:"2024-03-02"}));
  assert.ok(!S.plan({...span,keywords:{categories:["comet"]}}).some(t=>t.source==="lunarweb"||t.group==="dc1"));
});

test("external navigation, automatic fetches and saved task URLs are independently restricted",()=>{
  assert.ok(S.isLunarURL(nihon));
  assert.ok(!S.allowed(nihon,"lunarweb"));
  for(const url of [story+"?token=123",story+"#test",story+"/../bad",story.replace("https","http"),
    story.replace("britastro.org","britastro.org.evil.org"),"javascript:alert(1)","https://britastro.org@evil.org/section_news_item/test"])
    assert.ok(!S.isLunarURL(url)&&!S.allowed(url,"lunarweb"));
  for(const t of tasks) {
    assert.ok(!S.allowed(t.url+"?extra=foo",t.source));
    assert.ok(!S.allowed(t.url,t.source==="lunarweb"?"theses":"lunarweb"));
  }
  assert.ok(!S.allowed(dc.url.replace("LUMIO","private"),"theses"));
  assert.throws(()=>E.parse({...baa,url:"https://other.invalid/"},""));
});

test("Japanese university pages use published local date, not seminar day or edit timestamp",()=>{
  const report=E.parse(abe,archive("2024-02-29")+archive("2024-02-25")+archive("2024-02-30"));
  assert.equal(report.scanned,3);
  assert.equal(report.rows.length,1);
  assert.equal(report.rows[0].date,"2024-02-29");
  assert.equal(report.rows[0].simulation,true);
  assert.equal(report.rows[0].topic,"lunar");
  assert.equal(report.rows[0].url,nihon);
  assert.equal(report.undated.length,1);
  assert.equal(report.undated[0].date,"");
  assert.equal(E.parse(abe,archive("2024-02-29",nihon,"▶ 月面衝突閃光")).rows.length,0);
  assert.equal(E.parse(abe,archive("2024-02-29","https://other.invalid/")).rows.length,0);
  const more=E.parse(abe,archive("2024-02-29")+'<a href="'+abe.url+'page/2/">next</a>');
  assert.equal(more.next,null);
  assert.ok(more.deferred.url.endsWith("/page/2/"));
  assert.equal(more.deferred.stopAt,2);
});

test("BAA follows unique section posts only and verifies date and relevance on detail pages",()=>{
  const link='<a href="'+story+'">Observation notice</a>';
  const page=E.parse(baa,'<article>'+link+link+'<a href="https://britastro.org/forums/topic/foo">Other</a>'+
    '<a href="https://external.invalid/section_news_item/evil">Bad</a></article>'+
    '<script><article><a href="'+story+'-fake">Fake</a></article></script><a href="https://britastro.org/page/2?s=test">More</a>');
  assert.deepEqual(page.rows,[]);
  assert.equal(page.extra.length,1);
  assert.equal(page.extra[0].url,story);
  assert.ok(page.deferred.url.includes("/page/2?s=impact+flashes&year=2024&monthnum=2"));
  const raw='<div id="content"><span class="post-date">2024 February 27</span><h2>Observing the sky</h2>'+
    '<p class="post-author">A &amp; B</p><p>Modelling a meteor stream.</p><p>Watch lunar impact flashes.</p></div>';
  const result=E.parse(page.extra[0],raw);
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].authors,"A & B");
  assert.equal(result.rows[0].date,"2024-02-27");
  assert.equal(result.rows[0].simulation,false);
  assert.equal(E.parse(page.extra[0],raw.replace("27","24")).rows.length,0);
  assert.equal(E.parse(page.extra[0],raw.replace("lunar impact flashes","sunrise")).rows.length,0);
  assert.equal(E.parse(page.extra[0],raw.replace("2024 February 27","2024 February")).undated.length,1);
  assert.equal(E.parse(baa,"Sorry, but nothing matched your search terms.").rows.length,0);
  assert.throws(()=>E.parse(baa,"<title>Just a moment</title>"));
});

test("ALPO posts are dated at the heading, not the event table, and older archives can resume",()=>{
  const post=date=>'<span style="font-weight:600; font-size:1.1rem;">Update</span>'+
    '<span style="font-size:0.9rem; font-style: italic">'+date+'</span>'+
    '<p><strong>Example lunar flash report</strong></p><p>Lunar impact flashes</p>'+
    '<table><td>2024-01-18</td></table>';
  const older='<a href="/Lunar/Programs/ImpactBlog?pg=2">2</a>';
  const result=E.parse(alpo,post("4/1/2024")+post("2/29/2024")+older);
  assert.equal(result.scanned,2);
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].date,"2024-02-29");
  assert.equal(result.rows[0].title,"Example lunar flash report");
  assert.ok(result.deferred.url.endsWith("pg=2"));
  assert.equal(E.parse(alpo,post("2/25/2024")+older).truncated,false);
  assert.throws(()=>E.parse(alpo,"<td>2024-02-29</td>"));
});

test("Figshare feed uses time-ordered thesis posts, not approval dates or the modification clock",()=>{
  const item=(date,title="Unrelated")=>({defined_type:8,title,doi:"10.1234/example.v1",published_date:date,
    modified_date:"2024-02-28T12:00:00Z",url_public_html:"javascript:bad()"});
  const report=E.parse(fig,json([item("2024-02-27T09:21:00Z","月球撞击闪光模拟研究"),
    item("2024-02-24","Dust in comets"),item("2024","A study of cometary dust")]));
  assert.equal(report.rows.length,1);
  assert.equal(report.undated.length,1);
  const row=report.rows[0];
  assert.equal(row.publicationType,"dissertation");
  assert.equal(row.degreeYear,null);
  assert.equal(row.date,"2024-02-27");
  assert.equal(row.published,"");
  assert.equal(row.url,"https://doi.org/10.1234/example.v1");
  const page=Array(100).fill(item("2024-02-27"));
  assert.ok(E.parse(fig,json(page)).deferred.url.includes("page=2&"));
  page[99]=item("2024-03-08");
  assert.equal(E.parse(fig,json(page)).truncated,false);
  assert.throws(()=>E.parse(fig,json([{defined_type:1,title:"Asteroid"}])));
});

test("university Handles work without a DOI, but legacy migrations do not become new theses",()=>{
  const current={defined_type:8,title:"Cometary jets",handle:"1802/123",published_date:"2024-02-28T00:00:00Z",
    url_public_html:"https://untrusted.invalid/"};
  const archived={...current,handle:"1802/456",timeline:{firstOnline:"2020-03-05",publisherPublication:"2020-01-01T00:00:00"}};
  const report=E.parse(fig,json([current,archived]));
  assert.equal(report.scanned,2);
  assert.equal(report.rows.length,1);
  assert.equal(report.rows[0].url,"https://hdl.handle.net/1802/123");
  assert.ok(S.isThesisURL(report.rows[0].url));
  assert.equal(SkyResults.sourceURL(report.rows[0]),report.rows[0].url);
  assert.ok(!S.allowed(report.rows[0].url,"theses"));
  assert.ok(!S.isThesisURL("https://hdl.handle.net/1802/../bad"));
  assert.equal(E.parse(fig,json([{...current,handle:"../../bad"}])).rows.length,0);
});

test("bilingual DOI thesis searches retain thesis identity and obey engine page splitting",()=>{
  assert.ok(new URL(cr.url).searchParams.get("query.title").includes("彗星"));
  assert.ok(new URL(dc.url).searchParams.get("query").includes("月闪"));
  const data=[{type:"dissertation",DOI:"10.1234/example",title:["Dust in comets"],
    institution:[{name:"Example University"}],issued:{"date-parts":[[2024,2,27]]},degree:["PhD"]}];
  const result=E.parse(cr,json({message:{items:[...data,{...data[0],type:"journal-article"}],"total-results":30}}));
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].degree,"doctor");
  assert.equal(result.rows[0].institution,"Example University");
  assert.deepEqual(result.rows[0].sources,["crossref","theses"]);
  assert.equal(result.deferred.source,"theses");
  for(const t of E.split(result.deferred))assert.ok(S.allowed(t.url,t.source));
  const detail={id:"10.1234/lunar",attributes:{titles:[{title:"Lunar impact flash simulations"}],
    types:{resourceTypeGeneral:"Dissertation"},publicationYear:2024,
    dates:[{dateType:"Issued",date:"2024-02"},{dateType:"Created",date:"2024-02-29"}]}};
  const pending=E.parse(dc,json({data:[detail],meta:{total:50}}));
  assert.equal(pending.undated.length,1);
  assert.equal(pending.rows.length,0);
  assert.ok(S.allowed(pending.deferred.url,"theses"));
  for(const t of E.split(pending.deferred))assert.ok(S.allowed(t.url,t.source));
});

test("weekly run visits the detail page, resumes after interruption and preserves verified links",async()=>{
  require("../weekly-store.js");
  const {create,execute}=require("../weekly.js");
  const run=create(E.weekOf("2024-02-19"),presets,{sources:["lunarweb"],maxPages:1});
  let interrupted=true;
  const calls=[];
  const network={queue:(_,t)=>t.fetch(),download:async url=>{
    calls.push(url);
    if(url===baa.url)return '<article><a href="'+story+'">Details</a></article>';
    if(url===abe.url)return archive("2024-02-19",nihon.replace("/29/","/19/"));
    if(url===alpo.url)return '<span style="font-weight:600; font-size:1.1rem;">Update</span>'+
      '<span style="font-style: italic">2/11/2024</span><p>Lunar impact flashes</p>';
    assert.equal(url,story);
    if(interrupted)throw Error("offline");
    return '<span class="post-date">2024 February 22</span><h2>Lunar impact flashes in February</h2>';
  }};
  await execute(run,()=>true,()=>{},network);
  assert.equal(run.rows.length,1);
  assert.equal(run.pending.length,1);
  interrupted=false;
  const resumed=JSON.parse(json(run));
  await execute(resumed,()=>true,()=>{},network);
  assert.equal(calls.filter(u=>u===baa.url).length,1);
  assert.equal(calls.filter(u=>u===story).length,2);
  assert.equal(resumed.pending.length,0);
  assert.equal(resumed.rows.length,2);
  const local=[];
  SkyLocal.append(local,resumed.rows,[]);
  SkyLocal.append(local,resumed.rows,[]);
  assert.equal(local.length,2);
  const works=SkyLocal.catalogue({works:[]},local).works;
  assert.equal(works.length,2);
  assert.ok(works.every(w=>S.isLunarURL(w.links.source)));
});
