// SPDX-License-Identifier: MIT
// Linked only into disposable --test builds. No existing notes are opened.
- (void)startTests {
    NSURL *folder = NSBundle.mainBundle.bundleURL.URLByDeletingLastPathComponent;
    if (![folder.lastPathComponent hasPrefix:@".reader-"]) exit(2);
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
    static BOOL previewed=NO;
    static int step = 0;
    static int wait = 0;
    // These checks use the actual bundled collection and do not pin paper IDs or dates.
    NSArray *conditions = @[
        @"!!q('.dk-detail h1') && !!q('.dk-row') && !!window.webkit.messageHandlers.reading",
        @"q('#dkNote')?.value==='测试笔记' && q('#dkSaved')?.textContent==='已保存到本机'",
        @"!!q('.dk-detail h1') && !q('#dkNote')",
        @"q('#dkNote')?.value==='测试笔记' && q('#dkTags')?.value==='测试'",
        @"!!q('#weekSelect')?.value && !!q('.week-tab')",
        @"!!q('.thesis-row')",
        @"!!q('.article') && q('#lunarLink')?.getAttribute('aria-current')==='page'",
        @"!!q('.article:not([hidden])') && q('#simLink')?.getAttribute('aria-current')==='page'",
        @"!!q('.sky-charts')",
        @"!!q('#dkDetail h1')"
    ];
    NSString *js = [NSString stringWithFormat:
        @"(()=>{const q=s=>document.querySelector(s);return [!!(window.libraryReady && "
        "location.hostname==='bundle' && (%@)),location.href,q('#bootDetail')?.textContent||''];})()",
        conditions[step]];
    [self.view evaluateJavaScript:js completionHandler:^(id result, NSError *error) {
        if (error || ![result[0] boolValue]) {
            if (++wait > 55) {
                NSLog(@"WebKit step %d failed %@ %@",step,result,error);
                exit(7);
            }
            [self performSelector:@selector(checkPage) withObject:nil afterDelay:0.12];
            return;
        }
        // A screenshot for the public documentation, using only this disposable reader.
        if (step == 0 && [NSProcessInfo.processInfo.arguments containsObject:@"--preview"] && !previewed) {
            previewed=YES;
            WKSnapshotConfiguration *config = [WKSnapshotConfiguration new];
            config.snapshotWidth=@1200;
            [self.view takeSnapshotWithConfiguration:config completionHandler:^(NSImage *image, NSError *err) {
                if (!image || err) exit(9);
                NSBitmapImageRep *bitmap = [NSBitmapImageRep imageRepWithData:image.TIFFRepresentation];
                NSData *jpeg = [bitmap representationUsingType:NSBitmapImageFileTypeJPEG
                                                  properties:@{NSImageCompressionFactor: @0.86}];
                if (![jpeg writeToFile:@"docs/preview.jpg" atomically:YES]) exit(10);
                [self checkPage];
            }];
            return;
        }
        NSLog(@"WebKit step %d passed",step);
        wait=0;
        NSString *instruction=nil;
        switch (step++) {
            case 0:
                instruction=@"document.querySelector('[data-tab=notes]').click();"
                    "document.querySelector('#dkNote').value='测试笔记';"
                    "document.querySelector('#dkTags').value='测试';"
                    "document.querySelector('[data-do=save]').click()";
                break;
            case 1: [self refresh:nil]; break;
            case 2: instruction=@"document.querySelector('[data-tab=notes]').click()"; break;
            case 3: instruction=@"document.querySelector('#cometLink').click()"; break;
            case 4: instruction=@"document.querySelector('#thesesLink').click()"; break;
            case 5: instruction=@"document.querySelector('#lunarLink').click()"; break;
            case 6: instruction=@"document.querySelector('#simLink').click()"; break;
            case 7: instruction=@"document.querySelector('#chartsLink').click()"; break;
            case 8: [self goHome:nil]; break;
            default: NSLog(@"Reader WebKit verification passed."); exit(0);
        }
        if (instruction) [self.view evaluateJavaScript:instruction completionHandler:nil];
        [self performSelector:@selector(checkPage) withObject:nil afterDelay:0.25];
    }];
}
