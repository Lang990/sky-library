// SPDX-License-Identifier: MIT
// Offline tests compiled only in --test, with the same origins as the deployed reader.
static void verifyScholarURLs(void) {
    for (NSString *text in @[
        @"https://www.minorplanetcenter.net/mpec/RecentMPECs.html",
        @"https://mpec.jostjahn.de/MPECS-LIST.tsv",
        @"https://cbat.eps.harvard.edu/cbet/RecentCBETs.html",
        @"https://www.astronomerstelegram.org/?displayall",
        @"https://aero.cst.nihon-u.ac.jp/abe-s/2026/12/page/2/",
        @"https://www.alpo-astronomy.org/Lunar/Programs/ImpactBlog?pg=1",
        @"https://britastro.org/?s=impact+flashes&year=2026&monthnum=12",
        @"https://britastro.org/section_news_item/lunar-news",
        @"https://api.figshare.com/v2/articles?item_type=8&order=published_date&order_direction=asc&page_size=100&page=1&published_since=2026-12-07",
        @"https://api.datacite.org/dois?query=creators.name%3Achen&page%5Bsize%5D=50&page%5Bnumber%5D=1",
        @"https://api.crossref.org/works?query.title=comet&rows=24&offset=0",
        @"https://export.arxiv.org/api/query?search_query=ti%3Acomet&max_results=100&start=0"
    ]) if (!ScholarURL(text)) { NSLog(@"Rejected valid search: %@", text); exit(13); }
    for (NSString *text in @[
        @"https://www.minorplanetcenter.net/mpec/RecentMPECs.html?other",
        @"https://mpec.jostjahn.de/other.tsv",
        @"https://www.astronomerstelegram.org/?read=1",
        @"https://britastro.org/section_news_item/../page",
        @"https://api.figshare.com/v2/articles?item_type=1",
        @"https://api.datacite.org/dois?query=comet&page%5Bsize%5D=101",
        @"https://api.datacite.org/dois?query=comet&page%5Bnumber%5D=0",
        @"https://api.datacite.org/dois?query=comet&query=asteroid",
        @"https://api.datacite.org/dois?query=comet&rows=20",
        @"https://api.datacite.org/dois?page%5Bsize%5D=10",
        @"https://api.datacite.org/dois?query=comet%0A",
        @"https://api.datacite.org/dois?query=comet#fragment",
        @"https://api.datacite.org/users?query=comet",
        @"https://api.datacite.org.example.org/dois?query=comet",
        @"https://api.crossref.org/works?query=comet&rows=101",
        @"http://export.arxiv.org/api/query?search_query=comet"
    ]) if (ScholarURL(text)) { NSLog(@"Unexpectedly allowed search: %@", text); exit(14); }
}

// Run after the dialog is initialised, within a disposable application. Re-read
// both stores on fresh connections and ensure a stale writer cannot clobber data.
static NSString *exerciseWeeklyStore(void) {
    return @"document.querySelector('#wkClose').click();"
        "(async()=>{"
        "const h=window.webkit.messageHandlers;"
        "const read=()=>h.weeklyStore.postMessage({op:'read'});"
        "const write=(expected,body)=>h.weeklyStore.postMessage({op:'write',expected,body});"
        "const rejected=p=>p.then(()=>false,()=>true);"
        "const updates=()=>h.libraryUpdates.postMessage({op:'read'});"
        "const before=await read(),feed=await updates();"
        "const body=JSON.stringify({...JSON.parse(before||'{}'),version:1,keywords:{test:['月闪','Oort cloud']}});"
        "if(!await rejected(write(before,'[]'))||!await rejected(write(before,'invalid'))||"
        "!await rejected(h.weeklyStore.postMessage({op:'write',body}))||"
        "!await rejected(h.weeklyStore.postMessage({op:'read',path:'invalid'})))throw Error('input validation');"
        "if(await write(before,body)!==true||await read()!==body)throw Error('roundtrip');"
        "if(!await rejected(write(before,'{}'))||await read()!==body)throw Error('concurrent update');"
        "if(await updates()!==feed)throw Error('shared store');"
        "window.weeklyCheck='passed';"
        "})().catch(e=>window.weeklyCheck=String(e));void 0";
}

// Exercise the *actual* weekly controls with one offline failure and a retry.
// Simulated data never leaves this disposable application's temporary directory.
static NSString *testWeeklyReview(void) {
    return @"(async()=>{const q=s=>document.querySelector(s);"
      "const wait=async fn=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,40));}"
      "throw Error(q('#wkNote').textContent+' '+q('#wkLog').textContent);};"
      "await wait(()=>!q('#wkRun').disabled);"
      "if(q('#wkLimit').value!=='0'||document.querySelectorAll('#wkSources input:checked').length!==8||"
      "!window.SkySpecial||!window.SkyNotices||!window.SkyAds||document.querySelectorAll('#wkADS a').length<2)throw Error('new sources');"
      "q('#wkBib').value='@article{probe,title={Comet SkyReaderDemo123},year={'+q('#wkDate').value.slice(0,4)+'}}';"
      "q('#wkCompare').click();if(!q('#wkCompared').textContent.includes('SkyReaderDemo123'))throw Error('ADS comparison');q('#wkClear').click();"
      "const real=window.SkyNetwork;let calls=0;"
      "window.SkyNetwork={...real,queue:async(k,job)=>job.fetch(),download:async url=>{"
      "if(!calls++)throw Error('offline');"
      "return JSON.stringify({message:{items:[{title:['Photometry of skytestquasar'],type:'journal-article',"
      "DOI:'10.1234/weekly-test',published:{'date-parts':[[2026,12,22]]}}],'total-results':1}});}};"
      "q('#wkDate').value='2026-12-23';q('#wkOnly').click();q('#wkKeywords').value='skytestquasar';"
      "for(const n of document.querySelectorAll('#wkSources input'))n.checked=n.value==='crossref';"
      "q('#wkRun').click();await wait(()=>!q('#wkResume').hidden&&!q('#wkResume').disabled);"
      "q('#wkResume').click();await wait(()=>q('#wkRows input')&&!q('#wkRun').disabled);"
      "q('#wkRows input').click();q('#wkAdd').click();await wait(()=>!q('#wkView').hidden&&!q('#wkView').disabled);"
      "window.SkyNetwork=real;const v=await SkyLocal.read();"
      "if(v.items.length!==1||v.items[0].week.id!=='2026-w52'||v.keywords.custom[0]!=='skytestquasar'||calls!==2)"
      "throw Error('weekly save');window.reviewed=true;"
      "})().catch(e=>window.testProblem=String(e));void 0";
}
