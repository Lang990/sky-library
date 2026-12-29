// SPDX-License-Identifier: MIT
// This bridge handles catalogue bytes only. The signed reader verifies and
// parses the feed. It never gets a file path or the ability to choose a host.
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
        NSData *body = ReaderBytes(request[@"body"], UpdateLimit);
        NSData *expected = ReaderBytes(request[@"expected"], UpdateLimit);
        if ([op isEqual:@"sha256"] && body) {
            unsigned char digest[CC_SHA256_DIGEST_LENGTH];
            CC_SHA256(body.bytes, (CC_LONG)body.length, digest);
            NSMutableString *hex = NSMutableString.new;
            for (NSUInteger i=0; i<sizeof digest; i++) [hex appendFormat:@"%02x", digest[i]];
            value = hex;
        } else if ([op isEqual:@"read"] || (writing && expected && body)) {
            value = ReaderStore(NO, writing ? expected : nil, writing ? body : nil, &conflict);
            error = conflict ? @"文献库已在其他窗口更新，请重新载入" : @"无法读写本机文献更新";
        }
        dispatch_async(dispatch_get_main_queue(), ^{ reply(value, value ? nil : error); });
    });
}
@end
