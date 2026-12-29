// SPDX-License-Identifier: MIT
const {test}=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const crypto=require("node:crypto").webcrypto;
const load=name=>fs.readFileSync(path.join(__dirname,"..",name+".js"),"utf8");
const window={};
const ctx={window,crypto,URL,URLSearchParams,TextEncoder};
for(const name of ["scholar-results","weekly-presets","weekly-engine","weekly-store"]) vm.runInNewContext(load(name),ctx);
const S=window.SkyLocal;
const plain=v=>JSON.parse(JSON.stringify(v));
const pre={title:"A study of a newly active comet",authors:"Snow, A",date:"2026-12-28",datePrecision:"day",
  arxivId:"2612.00001v2",publicationType:"preprint",kind:"arXiv 预印本",topic:"comet",source:"arxiv",doi:"",
  abstract:"Sample",reason:"彗星",url:"javascript:untrusted()"};
const pub={...pre,source:"crossref",date:"2027-01-04",kind:"期刊论文",doi:"10.1000/TEST.1",
  publicationType:"journal-article",journal:"Astronomy",arxivId:""};
const empty={works:[],eventCount:0,weekCount:0,newestWeek:"",oldestWeek:""};
const entries=(...rows)=>{const items=[];S.append(items,rows,[]);return items;};

test("repeated confirmations and arXiv versions are idempotent even against a stale base",()=>{
  const items=entries(pre,{...pre,arxivId:"2612.00001v4"}, {...pub,datePrecision:"year"});
  S.append(items,[pre],[]);
  assert.equal(items.length,1);
  assert.match(items[0].id,/^local-[a-f0-9]{32}$/);
  const a=S.catalogue(empty,items),b=S.catalogue(a,items);
  assert.equal(a.weekCount,1);
  assert.equal(a.works[0].arxivId,"2612.00001");
  assert.equal(a.works[0].events[0].index,0);
  assert.equal(a.works[0].links.arxiv,"https://arxiv.org/abs/2612.00001");
  assert.match(a.works[0].links.ads,/title%3A/);
  assert.deepEqual(plain(b),plain(a));
  assert.equal(S.classify(pre,a.works).add,false);
});

test("newly published DOI enriches an older preprint without overwriting its week or text",()=>{
  const seed=entries(pre), base=S.catalogue(empty,seed), reports=S.reports([],seed,"comet");
  const w=base.works[0], id=w.id;
  w.zhTitle=reports[0].articles[0].zhTitle="旧中文题名";
  w.summary=reports[0].articles[0].summary="保留原文";
  const saved=plain({base,reports});
  assert.equal(S.classify(pub,base.works).formal,true);
  const items=[];
  S.append(items,[pub,pub],base.works);
  assert.equal(items.length,1);
  const result=S.catalogue(base,items),week=S.reports(reports,items,"comet");
  assert.deepEqual(plain({base,reports}),saved);
  assert.equal(result.works.length,1);assert.equal(result.works[0].id,id);
  assert.equal(result.works[0].summary,"保留原文");assert.equal(result.eventCount,2);
  assert.deepEqual(plain(result.works[0].events.map(e=>e.role)),["arxiv","formal"]);
  assert.equal(result.works[0].links.doi,"https://doi.org/10.1000/test.1");
  assert.equal(week.length,2);
  assert.equal(week[0].id,"2027-w01");
  assert.match(week[0].articles[0].eventType,/正式发表/);
  assert.equal(week[0].articles[0].links.arxiv,"https://arxiv.org/abs/2612.00001");
  assert.equal(week[1].articles[0].summary,"保留原文");
  assert.equal(week[1].articles[0].date,pre.date);
  assert.equal(week[1].articles[0].currentPublicationMetadata.published.date,pub.date);
  assert.equal(week[1].stats[5][0],0);
  assert.equal(S.classify(pub,result.works).add,false);
});

test("same-week first posting and publication get one clickable card and two history events",()=>{
  const items=entries(pre,{...pub,date:"2026-12-31"});
  const report=S.reports([],items,"comet"),base=S.catalogue(empty,items);
  assert.equal(report.length,1);
  assert.equal(report[0].articles.length,1);
  assert.equal(report[0].stats[0][0],1);assert.equal(report[0].stats[5][0],0);
  assert.equal(report[0].articles[0].publicationType,"journal-article");
  assert.equal(report[0].articles[0].links.doi,"https://doi.org/10.1000/test.1");
  assert.equal(base.works[0].events.length,2);
  assert.ok(base.works[0].events.every(e=>e.index===0&&e.week===report[0].id));
  const combined=entries({...pub,date:"2027-01-01",arxivId:pre.arxivId,submitted:pre.date});
  assert.equal(S.catalogue(empty,combined).works[0].events.length,2);
  assert.equal(S.reports([],combined,"comet")[0].articles.length,1);
});

test("curated replacement preserves local ID aliases, private filters and no duplicate additions",()=>{
  const items=entries(pre), curated=S.catalogue(empty,entries(pre));
  const work=curated.works[0];
  work.id="curated-id";work.aliases=["a-previous-id"];work.sources=["comet"];
  work.zhTitle="中文题名";work.summary="人工核读";
  const overlay=S.catalogue(curated,items);
  assert.equal(overlay.works.length,1);
  assert.equal(overlay.works[0].id,"curated-id");
  assert.deepEqual(plain(overlay.works[0].aliases),["a-previous-id",items[0].id]);
  assert.equal(overlay.works[0].summary,"人工核读");
  assert.ok(overlay.works[0].sources.includes("personal"));
  assert.equal(overlay.eventCount,1);assert.equal(overlay.weekCount,1);
  const unmodified=S.reports([],entries(pre),"comet");
  assert.deepEqual(plain(S.reports(unmodified,items,"comet")),plain(unmodified));
});

test("moon all-years and week remain searchable after publication, personal-only work stays private",()=>{
  const seed={...pre,topic:"lunar",title:"Laboratory impact flashes on the Moon",simulation:true};
  const items=entries(seed,{...pub,title:seed.title,topic:"lunar",simulation:true},
    {...pub,title:"A private unrelated research topic",doi:"10.1000/other",topic:"custom"});
  const reports=S.reports([],items,"lunar");
  assert.deepEqual(plain(reports.map(p=>p.id)),["all","2027-w01","2026-w53"]);
  assert.equal(reports[0].articles.length,1);
  assert.equal(reports[0].articles[0].simulation[0],"lab");
  assert.ok(reports[0].articles[0].sourceEvents.some(e=>e.date.startsWith("2027")));
  assert.equal(reports[0].dateRange,"截至 2027-01-10");
  assert.equal(S.reports([],items,"comet").length,0);
  assert.equal(S.reports([],items,"theses").length,0);
  const c=S.catalogue(empty,items);
  assert.equal(c.works.length,2);
  assert.deepEqual(plain(c.works[1].sources),["personal"]);
  assert.equal(c.weekCount,0);
});

test("degree records use the thesis renderer with explicit unknown degree, language, and source",()=>{
  const items=entries({...pub,publicationType:"dissertation",kind:"学位论文"});
  const theses=S.reports([],items,"theses");
  const page=load("theses").split("\ninitTheses();")[0]+"\nwindow.html=thesisHTML(theses[0]);";
  const w={SMALL_BODY_THESES:{works:theses}};
  vm.runInNewContext(page,{window:w,location:{search:""},URLSearchParams});
  assert.match(w.html,/待核/);
  assert.doesNotMatch(w.html,/博士|undefined|javascript:/);
  assert.match(w.html,/https:\/\/doi.org\/10.1000\/test.1/);
  assert.match(w.html,/source=theses/);
  assert.equal(S.reports([],items,"comet").length,0);
});

test("overlay against the bundled catalog preserves card offsets, coverage and source data",()=>{
  const g={};
  for(const name of ["catalog-data","reports-data"])vm.runInNewContext(load(name),{window:g});
  const week=g.COMET_REPORTS[0], count=week.articles.length;
  const items=entries({...pre,date:week.dateRange.slice(0,10),arxivId:"9901.12345"});
  const result=S.catalogue(g.SKY_CATALOG,items),reports=S.reports(g.COMET_REPORTS,items,"comet");
  const link=result.works.at(-1).events[0];
  assert.equal(link.week,week.id);assert.equal(link.index,count);
  assert.equal(reports[0].articles[link.index].title,pre.title);
  assert.equal(week.articles.length,count);
  assert.equal(result.weekCount,g.SKY_CATALOG.weekCount);
  assert.equal(result.eventCount,g.SKY_CATALOG.eventCount+1);
});
