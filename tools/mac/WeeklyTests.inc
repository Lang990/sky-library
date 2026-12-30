// SPDX-License-Identifier: MIT
// Offline tests compiled only in --test, with the same origins as the deployed reader.
static void verifyScholarURLs(void) {
    Scholar *gate = Scholar.new;
    gate.preferences = WKPreferences.new;
    if (@available(macOS 14.0, *)) gate.preferences.inactiveSchedulingPolicy = WKInactiveSchedulingPolicyThrottle;
    [gate beginSearchActivity];
    NSUInteger earlier = gate.generation;
    if (@available(macOS 14.0, *)) {
        if (gate.preferences.inactiveSchedulingPolicy != WKInactiveSchedulingPolicyNone) exit(41);
    }
    [gate beginSearchActivity];
    [gate releaseIfIdle:earlier];
    if (!gate.activity) exit(42);
    [gate.busy addObject:@"active"];
    [gate releaseIfIdle:gate.generation];
    if (!gate.activity) exit(43);
    [gate.busy removeAllObjects];
    [gate releaseIfIdle:gate.generation];
    if (gate.activity) exit(44);
    if (@available(macOS 14.0, *)) {
        if (gate.preferences.inactiveSchedulingPolicy != WKInactiveSchedulingPolicyThrottle) exit(45);
    }
    for (NSString *text in @[
        @"https://dataverse.jpl.nasa.gov/api/datasets/:persistentId/?persistentId=doi:10.48577/jpl.ABC123",
        @"https://archive.stsci.edu/doi/resolve/resolve.html?doi=10.17909/abcd-xy12",
        @"https://api.figshare.com/v2/articles/12345/versions/1",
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
        @"https://api.figshare.com/v2/articles/12345/versions/0",
        @"https://archive.stsci.edu/doi/resolve/resolve.html?doi=10.17909/abc-xyz&more",
        @"https://dataverse.jpl.nasa.gov/api/datasets/:persistentId/?persistentId=doi:10.48577/jpl.ABC123&more",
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
        "if(!document.querySelector('#wkFilter option[value=inspect]')||"
        "!SkyWeeklyEngine.reviewReason({source:'datacite',topic:'comet',title:'New exoplanet orbit',"
        "abstract:'A 2026 AB orbit uses SMARTS/CHIRON FITS spectra.'}))throw Error('review filter');"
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

// The test builder runs this isolated app with the repository as its cwd.
static NSString *testWeeklyReview(void) {
    NSString *script = [NSString stringWithContentsOfFile:@"tests/weekly_desktop.js"
                                                 encoding:NSUTF8StringEncoding error:nil];
    if (!script.length) exit(7);
    return script;
}
