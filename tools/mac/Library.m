// SPDX-License-Identifier: MIT
// Display the signed app's own snapshot. No server, directory browser or live script loader.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <CommonCrypto/CommonDigest.h>
#import <fcntl.h>
#import <sys/stat.h>
#import <unistd.h>

static NSString *const ReaderScheme = @"skylibrary";
static NSString *const Home = @"skylibrary://bundle/index.html?topic=library";

static BOOL libraryURL(NSURL *url) {
    return [url.scheme isEqual:ReaderScheme] && [url.host isEqual:@"bundle"] &&
           !url.user && !url.password && !url.port;
}

static BOOL externalURL(NSURL *url) {
    return ([url.scheme isEqual:@"https"] || [url.scheme isEqual:@"http"]) &&
           url.host.length && !url.user && !url.password;
}

#include "Notebook.inc"
#include "ReaderStore.inc"
#include "ResearchLibrary.inc"
#include "Updates.inc"
#include "Scholar.inc"
#include "WeeklyStore.inc"
#include "AppUpdate.inc"
#ifdef READER_TEST
#include "WeeklyTests.inc"
#endif

@interface Catalog : NSObject <WKURLSchemeHandler>
@property(nonatomic,copy) NSDictionary<NSString *, NSData *> *hashes;
@end

@implementation Catalog
- (instancetype)init {
    if ((self = [super init])) {
        _hashes = [NSBundle.mainBundle objectForInfoDictionaryKey:@"ReaderAssetHashes"];
    }
    return self;
}
- (NSData *)asset:(NSURL *)url {
    NSString *name = url.lastPathComponent;
    if (!libraryURL(url) || !name.length || ![url.path isEqual:[@"/" stringByAppendingString:name]]) return nil;
    NSData *expected = self.hashes[name];
    if (expected.length != CC_SHA256_DIGEST_LENGTH) return nil;
    int flags = O_RDONLY | O_NOFOLLOW | O_CLOEXEC;
    int dir = open(NSBundle.mainBundle.bundleURL.fileSystemRepresentation, flags | O_DIRECTORY);
    if (dir < 0) return nil;
    for (NSString *part in @[@"Contents", @"Resources", @"Library"]) {
        int next = openat(dir, part.fileSystemRepresentation, flags | O_DIRECTORY);
        close(dir);
        if (next < 0) return nil;
        dir = next;
    }
    int fd = openat(dir, name.fileSystemRepresentation, flags | O_NONBLOCK);
    close(dir);
    if (fd < 0) return nil;
    struct stat st;
    if (fstat(fd,&st) || !S_ISREG(st.st_mode) || st.st_size <= 0 || st.st_size > UINT32_MAX) {
        close(fd);
        return nil;
    }
    NSFileHandle *handle = [[NSFileHandle alloc] initWithFileDescriptor:fd closeOnDealloc:YES];
    NSData *bytes = [handle readDataToEndOfFileAndReturnError:nil];
    if ((off_t)bytes.length != st.st_size) return nil;
    unsigned char hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(bytes.bytes,(CC_LONG)bytes.length,hash);
    return [expected isEqualToData:[NSData dataWithBytes:hash length:sizeof hash]] ? bytes : nil;
}
- (void)webView:(WKWebView *)webView startURLSchemeTask:(id<WKURLSchemeTask>)task {
    NSURL *url = task.request.URL;
    NSData *bytes = [self asset:url];
    NSString *mime = @{@"html":@"text/html", @"css":@"text/css", @"js":@"text/javascript"}[url.pathExtension];
    if (!bytes || !mime) {
        [task didFailWithError:[NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorFileDoesNotExist userInfo:nil]];
        return;
    }
    NSURLResponse *response = [[NSURLResponse alloc] initWithURL:url MIMEType:mime
                                           expectedContentLength:bytes.length textEncodingName:@"utf-8"];
    [task didReceiveResponse:response];
    [task didReceiveData:bytes];
    [task didFinish];
}
- (void)webView:(WKWebView *)webView stopURLSchemeTask:(id<WKURLSchemeTask>)task {
    // The handler runs synchronously.
}
@end

// Export UTF-8 text only to a path the user chooses in the native panel.
// The calling page never receives the selected path.
static BOOL validTextExport(NSString *name, NSString *text) {
    return [name isKindOfClass:NSString.class] && [text isKindOfClass:NSString.class] &&
        name.length > name.pathExtension.length+1 && name.length <= 180 &&
        [name isEqual:name.lastPathComponent] && ![name hasPrefix:@"."] &&
        [name rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@":/\\"]].location == NSNotFound &&
        [name rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound &&
        [@[@"csv",@"ris",@"bib",@"json"] containsObject:name.pathExtension.lowercaseString] &&
        text.length && [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding] <= 32*1024*1024;
}

@interface TextExport : NSObject <WKScriptMessageHandlerWithReply>
@end
@implementation TextExport
- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(Response)reply {
    NSURL *url = message.frameInfo.request.URL;
    NSDictionary *request = message.body;
    NSWindow *window = message.webView.window;
    if (!message.frameInfo.isMainFrame || !libraryURL(url) || ![url.path isEqual:@"/index.html"] ||
        ![request isKindOfClass:NSDictionary.class] || !validTextExport(request[@"name"],request[@"text"])) {
        reply(nil,@"导出文件名、格式不正确或内容超过 32 MiB。"); return;
    }
    if (!window || window.attachedSheet) { reply(nil,@"请先关闭其他对话框。");return; }
    NSString *name = request[@"name"], *text = request[@"text"], *ext = name.pathExtension.lowercaseString;
    NSSavePanel *panel = NSSavePanel.savePanel;
    UTType *kind = [UTType typeWithFilenameExtension:ext];
    if (kind) panel.allowedContentTypes = @[kind];
    panel.nameFieldStringValue = name;
    [panel beginSheetModalForWindow:window completionHandler:^(NSModalResponse choice) {
        if (choice != NSModalResponseOK) {reply(@NO,nil);return;}
        BOOL ok = panel.URL.isFileURL && [panel.URL.pathExtension.lowercaseString isEqual:ext] &&
            [text writeToURL:panel.URL atomically:YES encoding:NSUTF8StringEncoding error:nil];
        if (ok) reply(@YES,nil);
        else reply(nil,@"文件未写入，请检查扩展名、目录权限和可用空间。");
    }];
}
@end

#ifdef READER_TEST
#include "AppUpdateTests.inc"
#endif

@interface Reader : NSObject <NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate>
@property(nonatomic,strong) NSWindow *window;
@property(nonatomic,strong) WKWebView *view;
@property(nonatomic,strong) Catalog *catalog;
@property(nonatomic) NSUInteger recoveryAttempts;
@end

static NSMenu *submenu(NSMenu *bar, NSString *title) {
    NSMenuItem *item = [bar addItemWithTitle:title action:NULL keyEquivalent:@""];
    item.submenu = [[NSMenu alloc] initWithTitle:title];
    return item.submenu;
}

@implementation Reader
- (void)webView:(WKWebView *)view runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))completion {
    NSURL *url = frame.request.URL;
    if (!frame.isMainFrame || !libraryURL(url) || ![url.path isEqual:@"/index.html"] ||
        !view.window || view.window.attachedSheet) { completion(nil);return; }
    NSOpenPanel *panel = NSOpenPanel.openPanel;
    panel.canChooseFiles = YES;
    panel.canChooseDirectories = NO;
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
    [panel beginSheetModalForWindow:view.window completionHandler:^(NSModalResponse choice) {
        completion(choice == NSModalResponseOK ? panel.URLs : nil);
    }];
}
- (void)navigate:(NSURL *)url {
    [self.view loadRequest:[NSURLRequest requestWithURL:url cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:15]];
}
- (void)refresh:(id)sender {
    [self navigate:libraryURL(self.view.URL) ? self.view.URL : [NSURL URLWithString:Home]];
}
- (void)goHome:(id)sender { [self navigate:[NSURL URLWithString:Home]]; }
- (void)previous:(id)sender { if (self.view.canGoBack) [self.view goBack]; }
- (void)next:(id)sender { if (self.view.canGoForward) [self.view goForward]; }
- (void)search:(id)sender {
    [self.view evaluateJavaScript:@"(document.querySelector('#deskSearch') || document.querySelector('#literatureSearchForm input[type=search]'))?.focus()"
               completionHandler:nil];
}
- (void)zoom:(NSMenuItem *)sender {
    CGFloat zoom = self.view.pageZoom;
    self.view.pageZoom = !sender.tag ? 1.0 : MAX(0.65, MIN(2.25, zoom + sender.tag * 0.1));
}
- (void)menu {
    NSMenu *bar = NSMenu.new;
    NSMenu *app = submenu(bar,@"天文文献库");
    [app addItemWithTitle:@"关于天文文献库" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
    [app addItemWithTitle:@"隐藏天文文献库" action:@selector(hide:) keyEquivalent:@"h"];
    [app addItemWithTitle:@"退出天文文献库" action:@selector(terminate:) keyEquivalent:@"q"];
    NSMenu *file = submenu(bar,@"文献库");
    [file addItemWithTitle:@"文献库首页" action:@selector(goHome:) keyEquivalent:@"1"].target = self;
    [file addItemWithTitle:@"重新载入当前栏目" action:@selector(refresh:) keyEquivalent:@"r"].target = self;
    [file addItem:NSMenuItem.separatorItem];
    [file addItemWithTitle:@"关闭窗口" action:@selector(performClose:) keyEquivalent:@"w"];
    NSMenu *edit = submenu(bar,@"编辑");
    [edit addItemWithTitle:@"撤销" action:@selector(undo:) keyEquivalent:@"z"];
    [edit addItemWithTitle:@"重做" action:@selector(redo:) keyEquivalent:@"Z"];
    [edit addItem:NSMenuItem.separatorItem];
    [edit addItemWithTitle:@"剪切" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"复制" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
    [edit addItemWithTitle:@"检索文献" action:@selector(search:) keyEquivalent:@"f"].target = self;
    NSMenu *view = submenu(bar,@"显示");
    [view addItemWithTitle:@"后退" action:@selector(previous:) keyEquivalent:@"["].target = self;
    [view addItemWithTitle:@"前进" action:@selector(next:) keyEquivalent:@"]"].target = self;
    for (NSInteger i = 0; i < 3; i++) {
        NSMenuItem *item = [view addItemWithTitle:@[@"放大",@"缩小",@"实际大小"][i]
                      action:@selector(zoom:) keyEquivalent:@[@"=",@"-",@"0"][i]];
        item.tag = (NSInteger[]){1,-1,0}[i];
        item.target = self;
    }
    NSMenu *window = submenu(bar,@"窗口");
    [window addItemWithTitle:@"最小化" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    [window addItemWithTitle:@"缩放" action:@selector(performZoom:) keyEquivalent:@""];
    NSApp.windowsMenu = window;
    NSApp.mainMenu = bar;
}
- (void)applicationDidFinishLaunching:(NSNotification *)note {
    [self menu];
    self.catalog = Catalog.new;
    WKWebViewConfiguration *config = WKWebViewConfiguration.new;
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    [config.userContentController addScriptMessageHandlerWithReply:TextExport.new contentWorld:WKContentWorld.pageWorld name:@"exportText"];
    [config.userContentController addScriptMessageHandlerWithReply:Notebook.new contentWorld:WKContentWorld.pageWorld name:@"reading"];
    [config.userContentController addScriptMessageHandlerWithReply:LibraryUpdates.new contentWorld:WKContentWorld.pageWorld name:@"libraryUpdates"];
    Scholar *scholar = Scholar.new;
    scholar.preferences = config.preferences;
    [config.userContentController addScriptMessageHandlerWithReply:scholar contentWorld:WKContentWorld.pageWorld name:@"scholar"];
    [config.userContentController addScriptMessageHandlerWithReply:WeeklyStore.new contentWorld:WKContentWorld.pageWorld name:@"weeklyStore"];
    [config.userContentController addScriptMessageHandlerWithReply:AppUpdate.new contentWorld:WKContentWorld.pageWorld name:@"appUpdate"];
    [config.userContentController addScriptMessageHandlerWithReply:ResearchLibrary.new contentWorld:WKContentWorld.pageWorld name:@"researchLibrary"];
    [WeeklyLaunch install:config.userContentController];
    [config setURLSchemeHandler:self.catalog forURLScheme:ReaderScheme];
    NSRect frame = NSScreen.mainScreen.visibleFrame;
    NSRect box = NSMakeRect(0, 0, MIN(1190,NSWidth(frame)*0.94), MIN(900, NSHeight(frame)*0.90));
    self.window = [[NSWindow alloc] initWithContentRect:box styleMask:NSWindowStyleMaskTitled |
        NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    self.window.releasedWhenClosed = NO;
    self.window.minSize = NSMakeSize(430,420);
    self.window.title = @"天文文献库";
    self.window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
    self.view = [[WKWebView alloc] initWithFrame:box configuration:config];
    self.view.navigationDelegate = self;
    self.view.UIDelegate = self;
    self.view.allowsLinkPreview = NO;
    self.view.allowsBackForwardNavigationGestures = YES;
    self.window.contentView = self.view;
    [self.window center];
#ifdef READER_TEST
    if (updateChannel()) { [self goHome:nil];return; }
    verifyAppUpdates();
    [self startTests];
#else
    [self.window setFrameAutosaveName:@"SkyLibraryMain"];
    if (!updateChannel()) {
        [self.window makeKeyAndOrderFront:nil];
        [NSApp activateIgnoringOtherApps:YES];
    }
    [self goHome:nil];
#endif
}
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)application {return YES;}
- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void(^)(WKNavigationActionPolicy))handler {
    NSURL *url = action.request.URL;
    if (libraryURL(url) && [url.path isEqual:@"/index.html"] && action.targetFrame.isMainFrame) {
        handler(WKNavigationActionPolicyAllow);
        return;
    }
    handler(WKNavigationActionPolicyCancel);
    if (action.navigationType == WKNavigationTypeLinkActivated &&
        action.sourceFrame.isMainFrame && externalURL(url)) {
        [NSWorkspace.sharedWorkspace openURL:url];
    }
}

- (void)webView:(WKWebView *)view didFinishNavigation:(WKNavigation *)navigation {
    self.recoveryAttempts = 0;
    announceUpdateWhenReady(view);
    self.window.title = @"天文文献库";
}
- (void)webView:(WKWebView *)view didFailProvisionalNavigation:(WKNavigation *)nav withError:(NSError *)error {
    if (error.code == NSURLErrorCancelled || error.code == 102) return;
    self.window.title = @"天文文献库 · 无法读取随附资料，请重新安装";
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {
    if (++self.recoveryAttempts == 1) [self refresh:nil];
    else self.window.title = @"天文文献库 · 请按 ⌘R 重新载入";
}
#ifdef READER_TEST
#include "ReaderTests.inc"
#endif
@end

int main(void) {
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
#ifdef READER_TEST
        [app setActivationPolicy:NSApplicationActivationPolicyAccessory];
#else
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
#endif
        Reader *reader = Reader.new;
        app.delegate = reader;
        [app run];
    }
    return 0;
}
