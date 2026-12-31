// SPDX-License-Identifier: MIT
// Only the signed native reader selects the feed, version, download and install destination.
#import <Security/Security.h>
#import <notify.h>

static NSString *const AppFeed = @"https://raw.githubusercontent.com/Lang990/sky-library/main/software/v1.json";
static NSString *const UpdateReady = @"org.skylibrary.reader.update.";
static const NSUInteger ManifestLimit = 64 * 1024, PackageLimit = 100 * 1024 * 1024;

static BOOL matchesUpdate(NSString *s, NSString *pattern) {
    return [s isKindOfClass:NSString.class] && s.length &&
        [s rangeOfString:pattern options:NSRegularExpressionSearch].length == s.length;
}

static BOOL validRelease(NSString *s) {
    return matchesUpdate(s, @"(?:0|[1-9][0-9]{0,3})(?:[.](?:0|[1-9][0-9]{0,3})){2}");
}

static NSString *installedRelease(void) {
    return [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"];
}

static BOOL newerRelease(NSString *version, NSString *current) {
    return validRelease(version) && validRelease(current) &&
        [version compare:current options:NSNumericSearch] == NSOrderedDescending;
}

static NSData *updateKey(void) {
    return [NSBundle.mainBundle objectForInfoDictionaryKey:@"ReaderUpdateKey"];
}

static NSString *packageBase(NSString *version) {
    return [NSString stringWithFormat:@"SkyLibrary-%@-macOS-universal", version];
}

static NSURL *packageURL(NSString *version) {
    if (!validRelease(version)) return nil;
    return [NSURL URLWithString:[NSString stringWithFormat:
        @"https://github.com/Lang990/sky-library/releases/download/v%@/%@.zip",
        version, packageBase(version)]];
}

static BOOL assetRedirect(NSURL *url) {
    return [url.scheme isEqual:@"https"] && !url.user && !url.password && !url.port && !url.fragment &&
        [@[@"release-assets.githubusercontent.com", @"objects.githubusercontent.com",
           @"github-releases.githubusercontent.com"] containsObject:url.host.lowercaseString];
}

static NSDictionary *readAppManifest(NSData *data, NSData *key) {
    if (!data.length || data.length > ManifestLimit || ![key isKindOfClass:NSData.class]) return nil;
    NSDictionary *envelope = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![envelope isKindOfClass:NSDictionary.class] ||
        ![envelope[@"payload"] isKindOfClass:NSString.class] ||
        ![envelope[@"signature"] isKindOfClass:NSString.class]) return nil;
    NSData *body = [[NSData alloc] initWithBase64EncodedString:envelope[@"payload"] options:0];
    NSData *signature = [[NSData alloc] initWithBase64EncodedString:envelope[@"signature"] options:0];
    if (!body.length || !signature.length) return nil;
    NSDictionary *attributes = @{(__bridge id)kSecAttrKeyType:(__bridge id)kSecAttrKeyTypeRSA,
        (__bridge id)kSecAttrKeyClass:(__bridge id)kSecAttrKeyClassPublic};
    SecKeyRef rsa = SecKeyCreateWithData((__bridge CFDataRef)key, (__bridge CFDictionaryRef)attributes, NULL);
    if (!rsa) return nil;
    BOOL valid = SecKeyVerifySignature(rsa, kSecKeyAlgorithmRSASignatureMessagePKCS1v15SHA256,
        (__bridge CFDataRef)body, (__bridge CFDataRef)signature, NULL);
    CFRelease(rsa);
    if (!valid) return nil;
    NSDictionary *feed = [NSJSONSerialization JSONObjectWithData:body options:0 error:nil];
    if (![feed isKindOfClass:NSDictionary.class] || ![feed[@"schema"] isEqual:@1] ||
        !validRelease(feed[@"version"]) || ![feed[@"notes"] isKindOfClass:NSString.class] ||
        ![feed[@"notes"] length] || [feed[@"notes"] length] > 1500 || ![feed[@"macos"] isKindOfClass:NSDictionary.class]) return nil;
    NSDictionary *mac = feed[@"macos"];
    NSNumber *size = mac[@"size"];
    if (![size isKindOfClass:NSNumber.class] || size.longLongValue < 1 ||
        size.doubleValue != size.longLongValue || size.longLongValue > PackageLimit ||
        !matchesUpdate(mac[@"sha256"], @"[0-9a-f]{64}")) return nil;
    return @{@"version":feed[@"version"], @"notes":feed[@"notes"], @"size":size, @"sha256":mac[@"sha256"]};
}

// Separate from the data channel and any web cookies. Even an oversized
// chunked response is cancelled before it can exceed the signed length.
@interface AppFetch : NSObject <NSURLSessionDataDelegate>
@property(nonatomic) NSUInteger limit, redirects;
@property(nonatomic) BOOL archive;
@property(nonatomic,strong) NSMutableData *bytes;
@property(nonatomic,copy) void (^complete)(NSData *);
@end
@implementation AppFetch
- (void)get:(NSDictionary *)offer complete:(void (^)(NSData *))complete {
    NSURL *url = offer ? packageURL(offer[@"version"]) : [NSURL URLWithString:AppFeed];
    self.archive = offer != nil;
    self.limit = offer ? [offer[@"size"] unsignedIntegerValue] : ManifestLimit;
    self.bytes = NSMutableData.new;
    self.complete = complete;
    NSURLSessionConfiguration *cfg = NSURLSessionConfiguration.ephemeralSessionConfiguration;
    cfg.URLCache = nil;
    cfg.HTTPCookieStorage = nil;
    cfg.HTTPShouldSetCookies = NO;
    cfg.URLCredentialStorage = nil;
    cfg.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    cfg.timeoutIntervalForRequest = 30;
    cfg.timeoutIntervalForResource = offer ? 240 : 40;
    NSURLSession *session = [NSURLSession sessionWithConfiguration:cfg delegate:self
        delegateQueue:NSOperationQueue.mainQueue];
    [[session dataTaskWithURL:url] resume];
    [session finishTasksAndInvalidate];
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request
    completionHandler:(void (^)(NSURLRequest *))completion {
    self.redirects++;
    completion(self.archive && self.redirects <= 3 && assetRedirect(request.URL) ? request : nil);
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task
    didReceiveResponse:(NSURLResponse *)response completionHandler:(void (^)(NSURLSessionResponseDisposition))handler {
    BOOL ok = [response isKindOfClass:NSHTTPURLResponse.class] &&
        [(NSHTTPURLResponse *)response statusCode] == 200 &&
        response.expectedContentLength <= (int64_t)self.limit;
    handler(ok ? NSURLSessionResponseAllow : NSURLSessionResponseCancel);
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)data {
    if (data.length > self.limit - self.bytes.length) { [task cancel]; return; }
    [self.bytes appendData:data];
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
    self.complete(!error && self.bytes.length && (!self.archive || self.bytes.length == self.limit) ? self.bytes : nil);
    self.complete = nil;
}
@end

static NSString *archiveDigest(NSData *data) {
    unsigned char bytes[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, bytes);
    NSMutableString *sum = NSMutableString.string;
    for (NSUInteger i=0; i<sizeof bytes; i++) [sum appendFormat:@"%02x",bytes[i]];
    return sum;
}

static BOOL signedBundle(NSURL *bundle, NSString *version) {
    NSDictionary *info = [NSDictionary dictionaryWithContentsOfURL:[bundle URLByAppendingPathComponent:@"Contents/Info.plist"]
        error:nil];
    if (![info[@"CFBundleIdentifier"] isEqual:@"org.skylibrary.reader"] ||
        ![info[@"CFBundleShortVersionString"] isEqual:version] ||
        ![info[@"CFBundleExecutable"] isEqual:@"SkyLibrary"] ||
        ![info[@"ReaderUpdateKey"] isEqual:updateKey()]) return NO;
    SecStaticCodeRef code = NULL;
    if (SecStaticCodeCreateWithPath((__bridge CFURLRef)bundle,kSecCSDefaultFlags,&code) != errSecSuccess) return NO;
    OSStatus status = SecStaticCodeCheckValidity(code, kSecCSCheckAllArchitectures | kSecCSStrictValidate, NULL);
    CFRelease(code);
    return status == errSecSuccess;
}

// Pin each directory to its original (device,inode) across the confirmation
// prompt. Never replace a different app dragged into the same location.
static NSString *appIdentity(NSURL *url) {
    struct stat st;
    if (!url || lstat(url.fileSystemRepresentation,&st) || !S_ISDIR(st.st_mode) || st.st_uid != geteuid()) return nil;
    return [NSString stringWithFormat:@"%d:%llu",st.st_dev,(unsigned long long)st.st_ino];
}

@interface AppStage : NSObject
@property(nonatomic,strong) NSURL *home, *folder, *next;
@property(nonatomic,copy) NSString *homeID, *folderID, *nextID, *targetVersion;
@property(nonatomic) BOOL switched;
@end
@implementation AppStage
- (BOOL)prepare:(NSData *)bytes offer:(NSDictionary *)offer {
    self.targetVersion = offer[@"version"];
    if (!newerRelease(self.targetVersion,installedRelease()) ||
        !bytes.length || bytes.length != [offer[@"size"] unsignedIntegerValue] ||
        ![archiveDigest(bytes) isEqual:offer[@"sha256"]] || ![self.homeID isEqual:appIdentity(self.home)] ||
        [self.home.path containsString:@"/AppTranslocation/"]) return NO;
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *name = [@".sky-update-" stringByAppendingString:NSUUID.UUID.UUIDString];
    self.folder = [self.home.URLByDeletingLastPathComponent URLByAppendingPathComponent:name isDirectory:YES];
    if (![fm createDirectoryAtURL:self.folder withIntermediateDirectories:NO
        attributes:@{NSFilePosixPermissions:@0700} error:nil]) return NO;
    self.folderID = appIdentity(self.folder);
    NSURL *zip = [self.folder URLByAppendingPathComponent:@"reader.zip"];
    if (!self.folderID || ![bytes writeToURL:zip options:NSDataWritingWithoutOverwriting error:nil]) return NO;
    // macOS bsdtar refuses traversal and symlink escapes by default. Extract
    // only the signed app's own subtree; do not overwrite adjacent files.
    NSString *entry = [packageBase(self.targetVersion) stringByAppendingString:@"/天文文献库.app"];
    NSTask *unpack = NSTask.new;
    unpack.executableURL = [NSURL fileURLWithPath:@"/usr/bin/bsdtar"];
    unpack.arguments = @[@"-xf",zip.path,@"-C",self.folder.path,@"--no-same-owner",entry];
    unpack.environment = @{@"LANG":@"en_US.UTF-8"};
    if (![unpack launchAndReturnError:nil]) return NO;
    [unpack waitUntilExit];
    if (unpack.terminationStatus) return NO;
    [fm removeItemAtURL:zip error:nil];
    self.next = [self.folder URLByAppendingPathComponent:entry isDirectory:YES];
    self.nextID = appIdentity(self.next);
    return self.nextID && signedBundle(self.next,self.targetVersion);
}
- (BOOL)swap {
    NSString *installed = self.switched ? self.nextID : self.homeID;
    NSString *staged = self.switched ? self.homeID : self.nextID;
    if (![self.folderID isEqual:appIdentity(self.folder)] || ![installed isEqual:appIdentity(self.home)] ||
        ![staged isEqual:appIdentity(self.next)] || (!self.switched && !signedBundle(self.next,self.targetVersion))) return NO;
    if (renamex_np(self.home.fileSystemRepresentation,self.next.fileSystemRepresentation,RENAME_SWAP)) return NO;
    self.switched = !self.switched;
    return YES;
}
- (void)clean {
    if (![self.folderID isEqual:appIdentity(self.folder)]) return;
    // The previous app might contain extra files. Retain it in the user's
    // Trash on success. Never recursively remove a directory containing it.
    if (self.switched && (![self.homeID isEqual:appIdentity(self.next)] ||
        ![NSFileManager.defaultManager trashItemAtURL:self.next resultingItemURL:NULL error:nil])) return;
    [NSFileManager.defaultManager removeItemAtURL:self.folder error:nil];
    self.folderID = nil;
}
@end

// A successful Launch Services return is not proof that the catalogue opens.
// The replacement signals a random, single-use channel only once its UI loads.
static NSString *updateChannel(void) {
    NSArray *args = NSProcessInfo.processInfo.arguments;
    if (args.count != 3 || ![args[1] isEqual:@"--after-update"] ||
        ![[NSUUID alloc] initWithUUIDString:args[2]]) return nil;
    return [UpdateReady stringByAppendingString:args[2]];
}

// A rendered page may still be using fallback data. Do not acknowledge a
// replacement until the local catalogue, personal imports and notebook opened.
static NSString *const UpdateHealth =
    @"window.libraryReady === true && window.skyStorageHealthy === true && "
     "!window.skyStorageFailed && !window.SkyNotebookLoadError && !window.SkyWeeklyLoadError && "
     "!window.SkyFeedLoadError && !document.querySelector('#storageWarning') && "
     "!document.body.classList.contains('starting')";

static NSString *const RestartAllowed =
    @"window.SkySoftware?.canRestart?.() === true && window.skyStorageHealthy !== false && "
     "!window.skyStorageFailed && !window.SkyNotebookLoadError && !window.SkyWeeklyLoadError && "
     "!window.SkyFeedLoadError && !document.querySelector('#storageWarning')";

static void announceUpdateWhenReady(WKWebView *view) {
    static BOOL sent;
    static int checks;
    NSString *channel = updateChannel();
    if (!channel || sent || !libraryURL(view.URL)) return;
    if (++checks > 140) { [NSApp terminate:nil]; return; }
    [view evaluateJavaScript:UpdateHealth
           completionHandler:^(id ready,NSError *error) {
        if (!error && [ready isEqual:@YES]) {
            sent = YES;
            notify_post(channel.UTF8String);
#ifdef READER_TEST
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,NSEC_PER_SEC),dispatch_get_main_queue(),^{exit(0);});
#else
            [view.window makeKeyAndOrderFront:nil];
            [NSApp activateIgnoringOtherApps:YES];
#endif
        } else {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,250*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
                announceUpdateWhenReady(view);
            });
        }
    }];
}

@interface AppLaunch : NSObject
@property(nonatomic) int token;
@property(nonatomic) BOOL acknowledged, replied;
@property(nonatomic,strong) NSRunningApplication *child;
@property(nonatomic,copy) void (^complete)(BOOL);
@end
@implementation AppLaunch
- (void)finish:(BOOL)success {
    if (!self.complete) return;
    if (self.token >= 0) notify_cancel(self.token);
    if (!success && self.child.processIdentifier != getpid() && !self.child.terminated) [self.child terminate];
    self.complete(success);
    self.complete = nil;
}
- (void)poll:(int)remaining {
    if (!self.complete) return;
    if (self.replied && (!self.child || self.child.terminated || self.child.processIdentifier == getpid())) {
        [self finish:NO]; return;
    }
    if (self.replied && self.acknowledged) { [self finish:YES]; return; }
    if (remaining == 0) { [self finish:NO]; return; }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,250*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        [self poll:remaining-1];
    });
}
- (void)open:(NSURL *)target complete:(void (^)(BOOL))complete {
    NSString *nonce = NSUUID.UUID.UUIDString;
    NSString *channel = [UpdateReady stringByAppendingString:nonce];
    if (notify_register_dispatch(channel.UTF8String,&_token,dispatch_get_main_queue(),
          ^(int token){self.acknowledged = YES;}) != NOTIFY_STATUS_OK) { complete(NO);return; }
    self.complete = complete;
    NSWorkspaceOpenConfiguration *config = NSWorkspaceOpenConfiguration.configuration;
    config.createsNewApplicationInstance = YES;
    config.arguments = @[@"--after-update",nonce];
    [NSWorkspace.sharedWorkspace openApplicationAtURL:target configuration:config
        completionHandler:^(NSRunningApplication *app,NSError *error) {
            dispatch_async(dispatch_get_main_queue(),^{
                self.child = app; self.replied = YES;
                if (!self.complete && app.processIdentifier != getpid() && !app.terminated) [app terminate];
            });
        }];
    [self poll:180];
}
@end

static NSDictionary *appResult(NSString *state, NSDictionary *offer, NSString *message) {
    return @{@"state":state,@"current":installedRelease(),@"version":offer[@"version"] ?: @"",
        @"size":offer[@"size"] ?: @0,@"notes":offer[@"notes"] ?: @"",@"message":message ?: @""};
}

// The reader deliberately uses a nonpersistent WKWebsiteDataStore. Keep
// just the opt-in toggle and check timestamp in native preferences.
static NSDictionary *checkPreference(NSString *op) {
#ifdef READER_TEST
    static NSString *suite;
    if (!suite) suite = [@"org.skylibrary.test." stringByAppendingString:NSUUID.UUID.UUIDString];
    NSUserDefaults *prefs = [[NSUserDefaults alloc] initWithSuiteName:suite];
#else
    NSUserDefaults *prefs = NSUserDefaults.standardUserDefaults;
#endif
    NSString *enabled = @"SkyCheckSoftwareUpdates", *last = @"SkyLastSoftwareCheckMS";
    if ([op isEqual:@"enable"]) [prefs setBool:YES forKey:enabled];
    else if ([op isEqual:@"disable"]) [prefs setBool:NO forKey:enabled];
    else if ([op isEqual:@"checked"])
        [prefs setDouble:floor(NSDate.date.timeIntervalSince1970 * 1000.0) forKey:last];
    NSDictionary *value = @{@"enabled":@([prefs boolForKey:enabled]), @"last":@([prefs doubleForKey:last])};
#ifdef READER_TEST
    if ([op isEqual:@"disable"]) [prefs removePersistentDomainForName:suite];
#endif
    return value;
}

@interface AppUpdate : NSObject <WKScriptMessageHandlerWithReply>
@property(nonatomic,copy) NSString *originalID;
@property(nonatomic,copy) NSDictionary *offer;
@property(nonatomic) BOOL busy;
@end
@implementation AppUpdate
- (instancetype)init {
    if ((self=[super init])) _originalID = appIdentity(NSBundle.mainBundle.bundleURL);
    return self;
}
- (void)confirm:(AppStage *)stage view:(WKWebView *)view done:(void (^)(NSDictionary *))done {
    [view evaluateJavaScript:RestartAllowed completionHandler:^(id ready,NSError *error){
        if (![ready isEqual:@YES] || error || !view.window.isVisible) {
            [stage clean];
            done(appResult(@"error",nil,@"请先处理个人资料读取警告、保存笔记并完成检索和题录更新，再试一次。"));
            return;
        }
        NSAlert *alert = NSAlert.new;
        alert.messageText = [NSString stringWithFormat:@"安装天文文献库 v%@ 并重新打开？",stage.targetVersion];
        alert.informativeText = @"更新包已通过校验。个人收录、笔记、收藏和关键词将保留。新版启动成功后，旧应用会移至废纸篓。";
        [alert addButtonWithTitle:@"安装并重新打开"];
        [alert addButtonWithTitle:@"取消"];
        [alert beginSheetModalForWindow:view.window completionHandler:^(NSModalResponse choice){
            if (choice != NSAlertFirstButtonReturn) {
                [stage clean];
                done(appResult(@"available",self.offer,@"已取消安装。"));
                return;
            }
            // The page can change while the system confirmation sheet is open.
            [view evaluateJavaScript:RestartAllowed completionHandler:^(id readyAgain,NSError *changed){
                if (changed || ![readyAgain isEqual:@YES] || !view.window.isVisible) {
                    [stage clean];
                    done(appResult(@"error",nil,@"资料状态已改变，请检查并保存当前工作后再更新。"));
                    return;
                }
                if (![stage swap]) {
                    [stage clean];
                    done(appResult(@"error",nil,@"无法替换应用。请将应用放到自己可写的文件夹，再打开重试。"));
                    return;
                }
                [view.window orderOut:nil];
                [AppLaunch.new open:stage.home complete:^(BOOL success){
                    if (success) {
                        [stage clean];
                        done(appResult(@"restarting",self.offer,@"新版已启动。"));
                        [NSApp terminate:nil];
                    } else {
                        BOOL restored = [stage swap];
                        if (restored) [stage clean];
                        [view.window makeKeyAndOrderFront:nil];
                        [NSApp activateIgnoringOtherApps:YES];
                        NSString *message = restored ? @"新版未能正常启动，已恢复旧版。" :
                            [NSString stringWithFormat:@"自动恢复失败。已保留旧应用，请从此位置恢复：%@",stage.next.path];
                        done(appResult(@"error",nil,message));
                    }
                }];
            }];
        }];
    }];
}
- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(Response)reply {
    NSURL *url = message.frameInfo.request.URL;
    if (!message.frameInfo.isMainFrame || !libraryURL(url) || ![url.path isEqual:@"/index.html"] ||
        ![message.body isKindOfClass:NSString.class]) {
        reply(nil,@"不支持的软件更新操作。"); return;
    }
    if ([@[@"preference",@"enable",@"disable",@"checked"] containsObject:message.body]) {
        reply(checkPreference(message.body),nil); return;
    }
    if (![@[@"check",@"status",@"install"] containsObject:message.body]) {
        reply(nil,@"不支持的软件更新操作。"); return;
    }
    if ([message.body isEqual:@"status"]) {
        reply(appResult(self.offer?@"available":@"idle",self.offer,nil),nil); return;
    }
    if (self.busy) {reply(appResult(@"error",nil,@"正在处理软件更新，请稍候。"),nil);return;}
    BOOL install = [message.body isEqual:@"install"];
    if (install && (!self.offer || !newerRelease(self.offer[@"version"],installedRelease()))) {
        reply(appResult(@"error",nil,@"请先检查软件更新。"),nil); return;
    }
    if (!install) self.offer = nil;
    self.busy = YES;
    void (^done)(NSDictionary *) = ^(NSDictionary *result) {
        self.busy = NO;
        reply(result,nil);
    };
    WKWebView *view = message.webView;
    [AppFetch.new get:self.offer complete:^(NSData *bytes){
        if (!bytes) {
            done(appResult(@"error",nil,@"未能从 GitHub 获取完整的软件更新。请检查网络后重试。")); return;
        }
        if (!install) {
            NSDictionary *offer = readAppManifest(bytes,updateKey());
            if (!offer) {done(appResult(@"error",nil,@"软件更新清单签名或格式不正确。"));return;}
            BOOL newer = newerRelease(offer[@"version"],installedRelease());
            if (newer) self.offer = offer;
            NSString *detail = !newer && ![offer[@"version"] isEqual:installedRelease()] ?
                @"当前应用高于更新清单中的版本，无需回退。" : nil;
#ifdef READER_TEST
            NSLog(@"Verified live signed software release %@ (%@ bytes)",offer[@"version"],offer[@"size"]);
            if (detail) exit(55);
#endif
            done(appResult(newer?@"available":@"current",offer,detail));
            return;
        }
        AppStage *stage = AppStage.new;
        stage.home = NSBundle.mainBundle.bundleURL;
        stage.homeID = self.originalID;
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{
            BOOL ok = [stage prepare:bytes offer:self.offer];
            dispatch_async(dispatch_get_main_queue(),^{
                if (!ok || !view.window) {
                    [stage clean];
                    done(appResult(@"error",nil,@"更新包校验或解压失败，原应用未更改。请检查剩余空间和所在文件夹的写入权限。"));
                    return;
                }
                [self confirm:stage view:view done:done];
            });
        });
    }];
}
@end
