// SPDX-License-Identifier: MIT
// Linked only into disposable --test builds. No existing notes are opened.
// The smoke test first opens the regular public reader, then exercises the
// native read channel directly on disposable files outside the app package.
- (void)prepareResearchProbe {
    NSURL *folder = researchFolder(), *file = [folder URLByAppendingPathComponent:ResearchName];
    NSFileManager *fm = NSFileManager.defaultManager;
    if (![folder.lastPathComponent isEqual:@"test-research"] ||
        ![folder.URLByDeletingLastPathComponent.lastPathComponent hasPrefix:@".reader-"] ||
        ![researchText() isEqual:@""] ||
        ![fm createDirectoryAtURL:folder withIntermediateDirectories:NO attributes:nil error:nil]) exit(70);
    if (![@"{}" writeToURL:file atomically:YES encoding:NSUTF8StringEncoding error:nil] ||
        ![researchText() isEqual:@"{}"] ||
        ![fm removeItemAtURL:file error:nil] ||
        ![fm createSymbolicLinkAtURL:file withDestinationURL:folder error:nil] ||
        researchText() || ![fm removeItemAtURL:file error:nil]) exit(71);
    int fd = open(file.fileSystemRepresentation, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC,0600);
    if (fd < 0 || ftruncate(fd,ResearchLimit+1) || close(fd) || researchText()) exit(72);
    if (![[NSData dataWithBytes:"\xff" length:1] writeToURL:file atomically:YES] || researchText()) exit(73);
    // Put a surrogate pair exactly across a chunk boundary.
    NSString *start = [@"{\"value\":\"" stringByPaddingToLength:ResearchChunk-1
                                                withString:@"x" startingAtIndex:0];
    NSString *json = [start stringByAppendingString:@"🌙测试\"}"];
    if (![json writeToURL:file atomically:YES encoding:NSUTF8StringEncoding error:nil]) exit(74);
}
- (void)startTests {
    NSURL *folder = NSBundle.mainBundle.bundleURL.URLByDeletingLastPathComponent;
    if (![folder.lastPathComponent hasPrefix:@".reader-"]) exit(2);
    verifyScholarURLs();
    for (NSString *url in @[@"skylibrary://bundle/unknown.js", @"skylibrary://bundle/inner/index.html",
                             @"skylibrary://live/index.html", @"skylibrary://bundle:42/index.html",
                             @"file:///index.html", @"https://bundle/index.html"]) {
        if ([self.catalog asset:[NSURL URLWithString:url]]) exit(3);
    }
    if (!externalURL([NSURL URLWithString:@"https://arxiv.org/"]) ||
        externalURL([NSURL URLWithString:@"file:///index.html"]) ||
        externalURL([NSURL URLWithString:@"https://user@example.org/path"])) exit(4);
    // A file installed alongside the app must never be read instead of the signed resource.
    if (![@"<title>Wrong page</title>" writeToURL:[folder URLByAppendingPathComponent:@"index.html"]
                                        atomically:YES encoding:NSUTF8StringEncoding error:nil]) exit(5);
    Notebook *book = Notebook.new;
    NSURL *pdf = [folder URLByAppendingPathComponent:@"test.pdf"];
    if (![book connect] || book.all.count ||
        ![@"%PDF-1.4" writeToURL:pdf atomically:YES encoding:NSUTF8StringEncoding error:nil] ||
        ![book rememberPDF:pdf key:@"smoke"] || ![book linkedPDF:@"smoke"] ||
        ![book execute:"DELETE FROM pdfs WHERE id=?" values:@[@"smoke"]]) exit(6);
    [self goHome:nil];
    [self performSelector:@selector(checkPage) withObject:nil afterDelay:0.1];
}

- (void)checkPage {
    BOOL live = [NSProcessInfo.processInfo.environment[@"SKY_LIVE_CHECK"] isEqual:@"1"];
    static BOOL previewed=NO;
    static int step = 0;
    static int wait = 0;
    // These checks use the actual bundled collection and do not pin paper IDs or dates.
    NSArray *conditions = @[
        [NSString stringWithFormat:
            @"!!q('.dk-detail h1') && !!q('.dk-row') && !!window.webkit.messageHandlers.reading && "
             "!!window.webkit.messageHandlers.libraryUpdates && !!window.webkit.messageHandlers.exportText && "
             "((ok)=>ok(window)&&!ok({libraryReady:true,skyStorageHealthy:false})&&"
             "!ok({libraryReady:true,skyStorageHealthy:true,SkyWeeklyLoadError:'test'}))(window=>(%@))",UpdateHealth],
        @"window.bridgeCheck==='passed' && q('#dkNote')?.value==='测试笔记' && q('#dkSaved')?.textContent==='已保存到本机'",
        (@"!!q('.dk-detail h1') && !q('#dkNote') && q('#dkDetail .dk-star')?.getAttribute('aria-pressed')==='true' && "
         "SKY_CATALOG.works[0].zhTitle.endsWith('【测试修订】')"),
        @"q('#dkNote')?.value==='测试笔记' && q('#dkTags')?.value==='测试'",
        @"!!q('#weekSelect')?.value && !!q('.week-tab')",
        @"!!q('.thesis-row')",
        @"!!q('.article') && q('#lunarLink')?.getAttribute('aria-current')==='page'",
        @"!!q('.article:not([hidden])') && q('#simLink')?.getAttribute('aria-current')==='page'",
        @"!!q('.sky-charts')",
        @"!!q('#dkDetail h1')",
        @"q('#updateDialog')?.open && !q('#rollbackUpdates').hidden && q('#updateSeq').textContent==='#1'",
        @"!q('#reloadUpdates').hidden && q('#updateSeq').textContent==='内置 #0'",
        (@"!q('#updateDialog').open && q('#dkDetail .dk-star')?.getAttribute('aria-pressed')==='true' && "
         "!SKY_CATALOG.works[0].zhTitle.endsWith('【测试修订】')"),
        (@"q('#updateDialog')?.open && !q('#checkUpdates').disabled && !q('#checkUpdates').hidden && "
         "q('#updateSeq').textContent==='内置 #0' && q('#updateCount').textContent===SKY_FEED_BASE.count.toLocaleString('zh-CN')+' 项'"),
        @"window.checkedApp && !q('#updateDialog').open && q('#dkNote')?.value==='测试笔记' && q('#dkTags')?.value==='测试'",
        (@"q('#scholarDialog')?.open && q('#srQuery').value==='lunar impact flashes' && !q('#srMessage').hidden && "
          "q('#srOutput').hidden && !!window.webkit.messageHandlers.scholar && window.badSearchRejected && "
          "q('#scholarButton').getBoundingClientRect().width>0 && document.documentElement.scrollWidth<=innerWidth"),
        @"!q('#scholarDialog').open && q('#dkNote')?.value==='测试笔记'",
        (@"q('#weeklyDialog')?.open && q('#wkKeywords')?.value && q('#wkGroup')?.options.length>0 && "
         "q('#wkDate')?.value && q('#wkRun') && q('#wkSave') && q('#wkReset')"),
        @"window.reviewed===true",
        @"!q('#weeklyDialog').open && window.weeklyCheck==='passed' && q('#dkNote')?.value==='测试笔记'",
        (@"q('#scholarDialog').dataset.state==='ready' && q('#srResults .sr-arxiv') && q('#srResults .sr-crossref') && "
         "q('#srResults summary') && q('#srResults h4 a')?.href.startsWith('https://') && q('#srMore button')"),
        @"q('#srNew').checked && !q('.sr-tags a') && document.querySelectorAll('.sr-card').length===window.unmatched",
        @"q('#scholarDialog').dataset.state==='ready' && document.querySelectorAll('.sr-card').length>window.oldArticles",
        @"!q('#scholarDialog').open && q('#dkNote')?.value==='测试笔记' && q('#dkTags')?.value==='测试'"
    ];
    NSString *js = [NSString stringWithFormat:
        @"(()=>{const q=s=>document.querySelector(s);return [!!(window.libraryReady && "
        "location.hostname==='bundle' && (%@)),location.href,q('#bootDetail')?.textContent||'',window.bridgeCheck||'',q('#srStatus')?.textContent||'',q('#srCount')?.textContent||'',window.testProblem||'',window.weeklyCheck||''];})()",
        conditions[step]];
    [self.view evaluateJavaScript:js completionHandler:^(id result, NSError *error) {
        if (error || ![result[0] boolValue]) {
            if (wait==12 && step>=18) NSLog(@"Search status %@",result);
            if (++wait > (step==22 ? 600 : step>=20 || step==14 ? 490 : 95) || ((step>=18 || step==14) && [result[6] length]>0)) {
                NSLog(@"WebKit step %d failed %@ %@",step,result,error);
                exit(7);
            }
            [self performSelector:@selector(checkPage) withObject:nil afterDelay:0.12];
            return;
        }
        // A screenshot for the public documentation, using only this disposable reader.
        if (step == (live ? 20 : 0) && [NSProcessInfo.processInfo.arguments containsObject:@"--preview"] && !previewed) {
            previewed=YES;
            WKSnapshotConfiguration *config = [WKSnapshotConfiguration new];
            config.snapshotWidth=@1200;
            [self.view takeSnapshotWithConfiguration:config completionHandler:^(NSImage *image, NSError *err) {
                if (!image || err) exit(9);
                NSBitmapImageRep *bitmap = [NSBitmapImageRep imageRepWithData:image.TIFFRepresentation];
                NSData *jpeg = [bitmap representationUsingType:NSBitmapImageFileTypeJPEG
                                                  properties:@{NSImageCompressionFactor: @0.86}];
                if (![jpeg writeToFile:(live ? @"docs/online-preview.jpg" : @"docs/preview.jpg") atomically:YES]) exit(10);
                [self checkPage];
            }];
            return;
        }
        NSLog(@"WebKit step %d passed",step);
        wait=0;
        NSString *instruction=nil;
        switch (step++) {
            case 0:
                [self prepareResearchProbe];
                instruction=@"document.querySelector('[data-tab=notes]').click();"
                    "document.querySelector('#dkNote').value='测试笔记';"
                    "document.querySelector('#dkTags').value='测试';"
                    "document.querySelector('[data-do=save]').click();"
                    "document.querySelector('#dkDetail .dk-star').click();"
                    // Every read opens a fresh database connection. Exercise disk persistence,
                    // stale-writer rejection and cleanup without network or real user state.
                    "(async()=>{"
                    "const send=(op,x={})=>window.webkit.messageHandlers.libraryUpdates.postMessage({op,...x});"
                    "const check=(ok,msg)=>{if(!ok)throw Error(msg)};"
                    "const fails=p=>p.then(()=>false,()=>true);"
                    "check(await fails(window.webkit.messageHandlers.exportText.postMessage({name:'../bad.json',text:'x'})),'unsafe export');"
                    "const local=window.webkit.messageHandlers.researchLibrary;"
                    "check(await fails(local.postMessage({path:'../index.html'})),'unexpected research path');"
                    "const transfer=await local.postMessage('read');"
                    "check(transfer.id && transfer.length>4194304, 'local catalogue size');"
                    "const chunk=offset=>local.postMessage({id:transfer.id,offset});"
                    "check(await fails(chunk(5)),'unexpected chunk offset');"
                    "let raw='';while(raw.length<transfer.length){const c=await chunk(raw.length);check(c,'short file');raw+=c;}"
                    "check(JSON.parse(raw).value.endsWith('🌙测试') && await fails(chunk(0)), 'local catalogue data');"
                    "const software=window.webkit.messageHandlers.appUpdate;"
                    "const pref=await software.postMessage('preference');"
                    "check(pref.enabled===false&&pref.last===0,'opt in only');"
                    "check((await software.postMessage('enable')).enabled===true,'enable preference');"
                    "const stamp=(await software.postMessage('checked')).last;"
                    "check(stamp>0&&(await software.postMessage('preference')).last===stamp,'check time');"
                    "const off=await software.postMessage('disable');"
                    "check(off.enabled===false&&off.last===stamp,'disable preference');"
                    "check((await software.postMessage('status')).state==='idle','status');"
                    "check((await software.postMessage('install')).state==='error','install without check');"
                    "check(await fails(software.postMessage({url:'https://example.invalid/'})),'invalid request');"
                    "check(await send('read')==='', 'initial read');"
                    "check(await send('sha256',{body:'文献库'})==="
                    "'9eb06853848a2343b93f5d565eb27619bc728a5f7e48d5b9e2d3c119058e1de1', 'utf8 hash');"
                    "for(const file of ['../manifest.json','https://example.invalid/x','a'.repeat(63)+'.json','G'.repeat(64)+'.json'])"
                    "check(await fails(send('fetch',{file})), 'unsafe filename');"
                    "check(await fails(send('write',{body:'missing expected'})), 'expected required');"
                    "check(await send('write',{expected:'',body:'文献库'}), 'write');"
                    "check(await fails(send('write',{expected:'',body:'stale'})), 'conflict');"
                    "check(await send('read')==='文献库', 'disk read');"
                    "check(await send('write',{expected:'文献库',body:''}), 'clear');"
                    "check(await send('read')==='', 'cleanup');"
                    // Make a real title correction confined to the disposable reader.
                    // Hash the complete post-update catalogue independently of updates.js.
                    "const b=SKY_FEED_BASE, copy=JSON.parse(JSON.stringify(SkyResearchCore.sourceCatalog()));"
                    "const row=copy.works[0];row.zhTitle+='【测试修订】';"
                    "const stable=v=>Array.isArray(v)?'['+v.map(stable).join(',')+']':"
                    "v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}':"
                    "JSON.stringify(v);"
                    "const after={...b.base,catalog:await send('sha256',{body:stable(copy)})};"
                    "const ops={catalog:[['set',['works',0,'zhTitle'],row.zhTitle]],reports:[],lunar:[],theses:[]};"
                    "const patch=JSON.stringify({format:'sky-patch-1',seq:1,before:b.base,ops});"
                    "const sha256=await send('sha256',{body:patch}), bytes=new TextEncoder().encode(patch).length;"
                    "const info={seq:1,sha256,bytes,added:0,changed:1,week:b.week,count:b.count,after};"
                    "const body=JSON.stringify({manifest:{...b,patches:[info]},packs:[patch],previous:0});"
                    "check(await send('write',{expected:'',body}), 'test state');"
                    "window.bridgeCheck='passed';"
                    "})().catch(e=>window.bridgeCheck=String(e));void 0";
                break;
            case 1:
                if (![NSFileManager.defaultManager removeItemAtURL:[researchFolder() URLByAppendingPathComponent:ResearchName]
                                                             error:nil] || ![researchText() isEqual:@""]) exit(75);
                [self refresh:nil];
                break;
            case 2: instruction=@"document.querySelector('[data-tab=notes]').click()"; break;
            case 3: instruction=@"document.querySelector('#cometLink').click()"; break;
            case 4: instruction=@"document.querySelector('#thesesLink').click()"; break;
            case 5: instruction=@"document.querySelector('#lunarLink').click()"; break;
            case 6: instruction=@"document.querySelector('#simLink').click()"; break;
            case 7: instruction=@"document.querySelector('#chartsLink').click()"; break;
            case 8: [self goHome:nil]; break;
            case 9: instruction=@"document.querySelector('#updateButton').click()"; break;
            case 10:
                instruction=@"document.querySelector('#rollbackUpdates').click();"
                    "document.querySelector('#confirmUpdateChange').click()";
                break;
            case 11: instruction=@"document.querySelector('#reloadUpdates').click()"; break;
            case 12:
                instruction=@"document.querySelector('[data-tab=notes]').click();"
                    "document.querySelector('#updateButton').click()";
                break;
            case 13:
                instruction=[NSString stringWithFormat:
                    @"(async()=>{const q=s=>document.querySelector(s);"
                    "async function wait(){for(let i=0;i<1000;++i){if(!q('#softwareCheck').disabled)return;"
                    "await new Promise(done=>setTimeout(done,50));}throw Error('app timeout');}"
                    "q('#softwareTab').click();await wait();"
                    "if(q('#softwareCheck').hidden||!q('#softwareInstall').hidden||q('#softwarePane').hidden||"
                    "q('#softwareCurrent').textContent!=='v%@'||window.SkySoftware.canRestart())throw Error('app status');"
                    "if(%@){q('#softwareCheck').click();await wait();if(q('#softwareMessage').dataset.kind!=='success')"
                    "throw Error(q('#softwareDetail').textContent);}"
                    "q('#dataTab').click();q('#closeUpdates').click();window.checkedApp=true;"
                    "})().catch(e=>window.testProblem=String(e));void 0",installedRelease(),
                    [NSProcessInfo.processInfo.environment[@"SKY_LIVE_SOFTWARE"] isEqual:@"1"] ? @"true" : @"false"];
                break;
            case 14:
                instruction=@"window.addEventListener('error',e=>window.testProblem=e.message+' '+e.lineno);"
                    "window.addEventListener('unhandledrejection',e=>window.testProblem=String(e.reason)+' '+e.reason?.stack);"
                    "document.querySelector('#scholarButton').click();"
                    "document.querySelector('#srExamples button').click();"
                    "document.querySelector('#srStart').value='2024-05-01';"
                    "document.querySelector('#srEnd').value='2024-04-01';"
                    "document.querySelector('#srForm').requestSubmit();"
                    "window.webkit.messageHandlers.scholar.postMessage({url:'https://example.invalid/blocked'})"
                    ".catch(()=>window.badSearchRejected=true);void 0";
                break;
            case 15:
                instruction=@"document.querySelector('#srReset').click();document.querySelector('#srAdvanced').open=false;"
                    "document.querySelector('#srClose').click()";
                break;
            case 16:
                instruction=@"document.querySelector('#weeklyButton').click()"; break;
            case 17: instruction=testWeeklyReview(); break;
            case 18:
                instruction=exerciseWeeklyStore(); break;
            case 19:
                if (!live) {NSLog(@"Reader WebKit verification passed.");exit(0);}
                instruction=@"document.querySelector('#scholarButton').click();document.querySelector('#srGo').click();void 0";
                break;
            case 20:
                NSLog(@"Online search %@",result);
                instruction=@"window.oldArticles=document.querySelectorAll('.sr-card').length;"
                    "window.unmatched=window.oldArticles-document.querySelectorAll('.sr-tags a').length;"
                    "document.querySelector('#srNew').click()";
                break;
            case 21:
                // Leave time between consecutive requests during the optional live check.
                instruction=@"document.querySelector('#srNew').click();"
                    "setTimeout(()=>document.querySelector('#srMore button:last-child').click(),15000);void 0"; break;
            case 22:
                NSLog(@"Online pagination %@",result);
                instruction=@"document.querySelector('#srClose').click()"; break;
            default: NSLog(@"Reader WebKit verification passed."); exit(0);
        }
        if (instruction) [self.view evaluateJavaScript:instruction completionHandler:^(id value,NSError *exception){
            if (exception) NSLog(@"Test instruction exception %@",exception);
        }];
        [self performSelector:@selector(checkPage) withObject:nil afterDelay:0.25];
    }];
}
