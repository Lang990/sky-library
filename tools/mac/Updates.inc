// SPDX-License-Identifier: MIT
// This bridge handles catalogue bytes only. The signed reader verifies and
// parses the feed. It never gets a file path or the ability to choose a host.
static const NSUInteger UpdateLimit = 64 * 1024 * 1024;
static NSString *const FeedRoot =
    @"https://raw.githubusercontent.com/Lang990/sky-library/main/updates/v1/";

@interface FeedDownload : NSObject <NSURLSessionDataDelegate>
@property(nonatomic,copy) Response reply;
@property(nonatomic,strong) NSMutableData *bytes;
@property(nonatomic) NSUInteger limit;
@end

@implementation FeedDownload
- (void)start:(NSString *)name reply:(Response)reply {
    if (![name isKindOfClass:NSString.class]) { reply(nil,@"缺少更新文件名"); return; }
    BOOL manifest = [name isEqual:@"manifest.json"];
    NSCharacterSet *hex = [NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"];
    if (!manifest && (name.length != 69 || ![name hasSuffix:@".json"] ||
        [[name substringToIndex:64] rangeOfCharacterFromSet:hex.invertedSet].location != NSNotFound)) {
        reply(nil,@"不支持的更新文件名");
        return;
    }
    self.limit = manifest ? 1024 * 1024 : 8 * 1024 * 1024;
    self.reply = reply;
    self.bytes = NSMutableData.new;
    NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
    config.URLCache = nil;
    config.URLCredentialStorage = nil;
    config.HTTPCookieStorage = nil;
    config.HTTPShouldSetCookies = NO;
    config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    config.timeoutIntervalForRequest = 15;
    config.timeoutIntervalForResource = 45;
    NSURLSession *session = [NSURLSession sessionWithConfiguration:config delegate:self
                                                   delegateQueue:NSOperationQueue.mainQueue];
    NSURL *url = [NSURL URLWithString:[FeedRoot stringByAppendingString:name]];
    [[session dataTaskWithURL:url] resume];
    [session finishTasksAndInvalidate];
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request
    completionHandler:(void (^)(NSURLRequest *))completion {
    completion(nil);
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task
    didReceiveResponse:(NSURLResponse *)response
    completionHandler:(void (^)(NSURLSessionResponseDisposition))completion {
    BOOL ok = [response isKindOfClass:NSHTTPURLResponse.class] &&
        ((NSHTTPURLResponse *)response).statusCode == 200 &&
        response.expectedContentLength <= (int64_t)self.limit;
    if (!ok) self.bytes = nil;
    completion(ok ? NSURLSessionResponseAllow : NSURLSessionResponseCancel);
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task
    didReceiveData:(NSData *)data {
    if (!self.bytes || data.length > self.limit - self.bytes.length) {
        self.bytes = nil;
        [task cancel];
        return;
    }
    [self.bytes appendData:data];
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
    NSString *text = !error && self.bytes.length ?
        [[NSString alloc] initWithData:self.bytes encoding:NSUTF8StringEncoding] : nil;
    self.reply(text, text ? nil : @"未能下载文献更新，请检查网络后重试");
}
@end

// One independent SQLite row per installation. A single conditional UPDATE
// checks the old state and commits the new state even across app instances.
static id FeedStore(NSData *expected, NSData *next, BOOL *conflict) {
    NSFileManager *manager = NSFileManager.defaultManager;
#ifdef READER_TEST
    NSURL *dir = [NSBundle.mainBundle.bundleURL.URLByDeletingLastPathComponent
                    URLByAppendingPathComponent:@"test-updates" isDirectory:YES];
#else
    NSURL *base = [manager URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
    NSURL *dir = [base URLByAppendingPathComponent:NSBundle.mainBundle.bundleIdentifier isDirectory:YES];
#endif
    NSNumber *link = nil;
    if (!dir || ![manager createDirectoryAtURL:dir withIntermediateDirectories:YES
        attributes:@{NSFilePosixPermissions:@0700} error:nil] ||
        ![dir getResourceValue:&link forKey:NSURLIsSymbolicLinkKey error:nil] || link.boolValue) return nil;
    NSURL *file = [dir URLByAppendingPathComponent:@"updates-v1.sqlite3"];
    sqlite3 *db = NULL;
    sqlite3_stmt *stmt = NULL;
    id result = nil;
    int flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_NOFOLLOW;
    if (sqlite3_open_v2(file.fileSystemRepresentation, &db, flags, NULL) == SQLITE_OK) {
        sqlite3_busy_timeout(db, 2000);
        const char *setup = "CREATE TABLE IF NOT EXISTS feed(id INTEGER PRIMARY KEY,body BLOB NOT NULL);"
                            "INSERT OR IGNORE INTO feed VALUES(1,X'');";
        const char *sql = next ? "UPDATE feed SET body=? WHERE id=1 AND body=?" :
                                 "SELECT body FROM feed WHERE id=1";
        if (sqlite3_exec(db, setup, NULL, NULL, NULL) == SQLITE_OK &&
            sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) == SQLITE_OK) {
            if (next) {
                // Use a non-null pointer for empty values, so SQLite stores a zero-byte blob.
                if (sqlite3_bind_blob(stmt, 1, next.bytes ?: "", (int)next.length, SQLITE_TRANSIENT) == SQLITE_OK &&
                    sqlite3_bind_blob(stmt, 2, expected.bytes ?: "", (int)expected.length, SQLITE_TRANSIENT) == SQLITE_OK &&
                    sqlite3_step(stmt) == SQLITE_DONE) {
                    if (sqlite3_changes(db) == 1) result = @YES;
                    else *conflict = YES;
                }
            } else if (sqlite3_step(stmt) == SQLITE_ROW) {
                int size = sqlite3_column_bytes(stmt, 0);
                if (size >= 0 && (NSUInteger)size <= UpdateLimit)
                    result = size ? [[NSString alloc] initWithBytes:sqlite3_column_blob(stmt, 0)
                                     length:size encoding:NSUTF8StringEncoding] : @"";
            }
        }
    }
    sqlite3_finalize(stmt);
    sqlite3_close(db);
    return result;
}

static NSData *FeedBytes(NSString *value) {
    if (![value isKindOfClass:NSString.class] || value.length > UpdateLimit) return nil;
    NSData *data = [value dataUsingEncoding:NSUTF8StringEncoding];
    return data.length <= UpdateLimit ? data : nil;
}

@interface LibraryUpdates : NSObject <WKScriptMessageHandlerWithReply>
@end
@implementation LibraryUpdates
- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(Response)reply {
    NSURL *url = message.frameInfo.request.URL;
    NSDictionary *request = message.body;
    if (!message.frameInfo.isMainFrame || !libraryURL(url) || ![url.path isEqual:@"/index.html"] ||
        ![request isKindOfClass:NSDictionary.class] || ![request[@"op"] isKindOfClass:NSString.class]) {
        reply(nil,@"不支持的更新请求"); return;
    }
    NSString *op = request[@"op"];
    if ([op isEqual:@"fetch"]) {
        [FeedDownload.new start:request[@"file"] reply:reply];
        return;
    }
    // Hashing and disk access stay off the main thread.
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        id value = nil;
        NSString *error = @"更新参数无效或超过大小限制";
        BOOL writing = [op isEqual:@"write"], conflict = NO;
        NSData *body = FeedBytes(request[@"body"]);
        NSData *expected = FeedBytes(request[@"expected"]);
        if ([op isEqual:@"sha256"] && body) {
            unsigned char digest[CC_SHA256_DIGEST_LENGTH];
            CC_SHA256(body.bytes, (CC_LONG)body.length, digest);
            NSMutableString *hex = NSMutableString.new;
            for (NSUInteger i=0; i<sizeof digest; i++) [hex appendFormat:@"%02x", digest[i]];
            value = hex;
        } else if ([op isEqual:@"read"] || (writing && expected && body)) {
            value = FeedStore(writing ? expected : nil, writing ? body : nil, &conflict);
            error = conflict ? @"文献库已在其他窗口更新，请重新载入" : @"无法读写本机文献更新";
        }
        dispatch_async(dispatch_get_main_queue(), ^{ reply(value, value ? nil : error); });
    });
}
@end
