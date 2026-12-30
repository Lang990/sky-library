// SPDX-License-Identifier: MIT
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const js=fs.readFileSync(path.join(__dirname,'../scholar.js'),'utf8');
function units(opts={}) {
  const ctx={URL,URLSearchParams,Promise,TextDecoder,AbortController,setTimeout,clearTimeout,module:{},...opts};
  vm.runInNewContext(js,ctx);
  return ctx.module.exports;
}
const f={q:'"main belt" comet',author:'Henry Hsieh',field:'title',start:'2024-01-01',end:'2024-12-31',order:'date',note:"LOCAL-ONLY",pdf:"private.pdf"};
test("Only explicit conditions, with separate date fields and aligned pagination",()=>{
  const {urlFor}=units();
  const a=new URL(urlFor('arxiv',f,12)),c=new URL(urlFor('crossref',f,12));
  assert.equal(a.origin+a.pathname,'https://export.arxiv.org/api/query');
  assert.equal(a.searchParams.get("search_query"),'ti:"main belt" AND ti:comet AND au:"Henry Hsieh" AND submittedDate:[202401010000 TO 202412312359]');
  assert.equal(a.searchParams.get("sortBy"),'submittedDate');
  assert.equal(a.searchParams.get("start"),'12');
  assert.equal(c.origin+c.pathname,'https://api.crossref.org/works');
  assert.equal(c.searchParams.get("filter"),'from-pub-date:2024-01-01,until-pub-date:2024-12-31');
  assert.equal(c.searchParams.get("query.title"),f.q);
  assert.equal(c.searchParams.get("query.author"),f.author);
  assert.equal(c.searchParams.get("sort"),'published');
  assert.equal(c.searchParams.get("offset"),'12');
  assert.doesNotMatch(a.href+c.href,/LOCAL-ONLY|private/);
  assert.throws(()=>urlFor('arxiv',{...f,start:'2025-02-01'}));
  const long=new URL(urlFor('arxiv',{q:'月闪 C/2023 A3 &start=99 + "impact flashes"'}));
  assert.equal(long.searchParams.get('start'),'0');
  assert.match(long.searchParams.get('search_query'),/all:月闪 AND all:C\/2023.*all:"impact flashes"/);
  assert.match(new URL(urlFor('crossref',{q:"藻类"})).searchParams.get("query.bibliographic"),/藻类/);
});
test("An outdated request never starts, sources run independently, and a failed queue can be reused",async()=>{
  const {queue}=units({setTimeout:fn=>fn()});
  let first,stale=false;
  const start=queue('arxiv',{current:()=>true,fetch:()=>new Promise(resolve=>first=resolve)});
  const skip=queue('arxiv',{current:()=>false,fetch:()=>{stale=true}});
  assert.equal(await queue('crossref',{current:()=>true,fetch:()=>2}),2);
  first(1);assert.equal(await start,1);
  await skip;assert.equal(stale,false);
  await assert.rejects(queue('arxiv',{current:()=>true,fetch:()=>{throw new Error("offline")}}),/offline/);
  assert.equal(await queue('arxiv',{current:()=>true,fetch:()=>3}),3);
});
test('Windows local relay and browser requests use anonymous GET without redirects',async()=>{
  const url=units().urlFor('arxiv',f);
  for(const platform of ['reader.sky-library.invalid','localhost']) {
    const {download}=units({location:{hostname:platform},fetch:async (uri,opts)=>{
      assert.equal(uri,platform==='localhost'?url:'https://scholar.sky-library.invalid/search?url='+encodeURIComponent(url));
      assert.equal(opts.credentials,'omit');assert.equal(opts.referrerPolicy,'no-referrer');assert.equal(opts.redirect,'error');
      return new Response('题录');
    }});
    assert.equal(await download(url),'题录');
  }
  for(const [response,pattern] of [[new Response(null,{status:429}),/稍后重试/],
    [new Response(null,{headers:{'Content-Length':7*1024*1024}}),/过大/]]) {
    const {download}=units({location:{hostname:'localhost'},fetch:async()=>response});
    await assert.rejects(download(url),pattern);
  }
});
test('Display interleaves provider ranks and optionally sorts by newest, without modifying raw pages',()=>{
  const {ranked}=units({window:{SkyResults:{merge:out=>out}}});
  const pages=[{rows:[{date:'2020'},{date:'2022'}]},{rows:[{date:'2021'}]}];
  assert.equal(ranked(pages,'score').map(x=>x.date).join(','),'2020,2021,2022');
  assert.equal(ranked(pages,'date').map(x=>x.date).join(','),'2022,2021,2020');
  assert.equal(pages[0].rows[0].date,'2020');
});
test('Refine only the loaded pages by all title words and unmatched records',()=>{
  const {refine}=units();
  const all=[{title:'Main-belt Comet 133P',localId:'paper1'},{title:'Main belt comet dynamics'}, {title:'Dynamics of a main sequence star'}];
  assert.equal(refine(all,'main belt comet',false,true).length,2);
  assert.equal(refine(all,'main belt comet',true,true)[0],all[1]);
  assert.equal(refine(all,'main belt comet',true,false).length,2);
  assert.equal(refine(all,'main belt comet',false,false).length,3);
});

test("Windows allows for the local queue before timing out the download",async()=>{
  for(const [hostname,limit] of [["reader.sky-library.invalid",82000],["localhost",49000]]){
    let delay,cleared=false;
    const {download}=units({location:{hostname},setTimeout:(_,ms)=>{delay=ms;return 12;},
      clearTimeout:id=>{cleared=id===12;},fetch:async()=>new Response("content")});
    assert.equal(await download("https://api.crossref.org/works?query=comet"),"content");
    assert.equal(delay,limit);
    assert.equal(cleared,true);
  }
});
