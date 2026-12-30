// SPDX-License-Identifier: MIT
// Anonymous bibliographic endpoints and fixed public directory routes only.
// The bridge has no file, update channel, clipboard, or notebook operations.
static const NSUInteger ScholarByteLimit = 6 * 1024 * 1024;

static NSURL *ScholarURL(NSString *text) {
    if (![text isKindOfClass:NSString.class] || text.length > 8192) return nil;
    NSString *directory = @"^https://(?:"
        "www[.]minorplanetcenter[.]net/mpec/RecentMPECs[.]html|"
        "mpec[.]jostjahn[.]de/MPECS-LIST[.]tsv|"
        "cbat[.]eps[.]harvard[.]edu/cbet/RecentCBETs[.]html|"
        "www[.]astronomerstelegram[.]org/(?:[?]displayall)?|"
        "aero[.]cst[.]nihon-u[.]ac[.]jp/abe-s/[0-9]{4}/(?:0[1-9]|1[0-2])/(?:page/[1-9][0-9]{0,2}/)?|"
        "www[.]alpo-astronomy[.]org/Lunar/Programs/ImpactBlog[?]pg=[1-9][0-9]{0,2}|"
        "britastro[.]org/section_news_item/[a-z0-9][a-z0-9-]{0,180}|"
        "britastro[.]org/(?:page/[1-9][0-9]{0,2})?[?]s=impact[+]flashes&year=[0-9]{4}&monthnum=(?:[1-9]|1[0-2])|"
        "dataverse[.]jpl[.]nasa[.]gov/api/datasets/:persistentId/[?]persistentId=doi:10[.]48577/jpl[.][A-Z0-9]{6}|"
        "archive[.]stsci[.]edu/doi/resolve/resolve[.]html[?]doi=10[.]17909/[a-z0-9]{2,8}(?:-[a-z0-9]{2,8}){1,3}|"
        "api[.]figshare[.]com/v2/articles/[1-9][0-9]{0,11}/versions/[1-9][0-9]{0,5}|"
        "api[.]figshare[.]com/v2/articles[?]item_type=8&order=published_date&order_direction=asc&page_size=100&page=[1-9][0-9]{0,2}&published_since=[0-9]{4}-[0-9]{2}-[0-9]{2})$";
    if ([text rangeOfString:directory options:NSRegularExpressionSearch].length == text.length && text.length)
        return [NSURL URLWithString:text];
    BOOL arxiv = [text hasPrefix:@"https://export.arxiv.org/api/query?"];
    BOOL datacite = [text hasPrefix:@"https://api.datacite.org/dois?"];
    if (!arxiv && !datacite && ![text hasPrefix:@"https://api.crossref.org/works?"]) return nil;
    NSString *host = arxiv ? @"export.arxiv.org" : datacite ? @"api.datacite.org" : @"api.crossref.org";
    NSString *path = arxiv ? @"/api/query" : datacite ? @"/dois" : @"/works";
    NSURLComponents *parts = [NSURLComponents componentsWithString:text];
    if (!parts.URL || parts.user || parts.password || parts.port || parts.fragment ||
        ![parts.scheme isEqual:@"https"] || !parts.queryItems.count ||
        ![parts.host isEqual:host] ||
        ![parts.percentEncodedPath isEqual:path]) return nil;
    NSArray *fields = arxiv ?
        @[@"search_query",@"id_list",@"start",@"max_results",@"sortBy",@"sortOrder"] :
        datacite ? @[@"query",@"page[size]",@"page[number]"] :
        @[@"query",@"query.title",@"query.author",@"query.bibliographic",@"query.container-title",
          @"filter",@"select",@"rows",@"offset",@"cursor",@"sort",@"order"];
    NSMutableSet *seen = NSMutableSet.set;
    BOOL hasQuery = NO;
    for (NSURLQueryItem *item in parts.queryItems) {
        NSString *key = item.name, *value = item.value;
        if (![fields containsObject:key] || [seen containsObject:key] || !value.length ||
            [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound)
            return nil;
        [seen addObject:key];
        BOOL size = [key isEqual:@"rows"] || [key isEqual:@"max_results"] || [key isEqual:@"page[size]"];
        BOOL page = [key isEqual:@"page[number]"];
        if (size || page || [key isEqual:@"offset"] || [key isEqual:@"start"]) {
            if (value.length > 6 || (page && value.integerValue < 1) ||
                [value rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"0123456789"].invertedSet].location != NSNotFound ||
                (size && (value.integerValue < 1 || value.integerValue > 100))) return nil;
        }
        if ([key isEqual:@"search_query"] || [key isEqual:@"id_list"] || [key hasPrefix:@"query"])
            hasQuery = YES;
    }
    return hasQuery ? parts.URL : nil;
}

@interface ScholarDownload : NSObject <NSURLSessionDataDelegate>
@property(nonatomic,copy) Response reply;
@property(nonatomic,strong) NSMutableData *bytes;
@property(nonatomic,copy) NSString *failure;
@property(nonatomic) NSUInteger limit;
@end

@implementation ScholarDownload
- (void)start:(NSURL *)url reply:(Response)reply {
    self.reply = reply;
    self.bytes = NSMutableData.new;
    self.limit = ([url.absoluteString isEqual:@"https://mpec.jostjahn.de/MPECS-LIST.tsv"] ||
                  [url.absoluteString isEqual:@"https://www.astronomerstelegram.org/?displayall"])
        ? 16 * 1024 * 1024 : ScholarByteLimit;
    NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
    config.URLCache = nil;
    config.URLCredentialStorage = nil;
    config.HTTPCookieStorage = nil;
    config.HTTPShouldSetCookies = NO;
    config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    config.timeoutIntervalForRequest = 35;
    config.timeoutIntervalForResource = 50;
    NSURLSession *session = [NSURLSession sessionWithConfiguration:config delegate:self
                                                   delegateQueue:NSOperationQueue.mainQueue];
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
    [request setValue:@"SkyLibrary/0.3.2 (https://github.com/Lang990/sky-library)" forHTTPHeaderField:@"User-Agent"];
    [[session dataTaskWithRequest:request] resume];
    [session finishTasksAndInvalidate];
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request
    completionHandler:(void (^)(NSURLRequest *))completion {
    self.failure = @"检索来源要求跳转，已停止请求。可通过来源网页继续查阅。";
    completion(nil);
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task
    didReceiveResponse:(NSURLResponse *)response
    completionHandler:(void (^)(NSURLSessionResponseDisposition))completion {
    NSInteger code = [response isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)response).statusCode : 0;
    if (code == 429) self.failure = @"检索来源暂时限流（429），请稍后再试。";
    else if (code != 200 && !self.failure)
        self.failure = [NSString stringWithFormat:@"检索来源暂时无法返回结果（HTTP %ld）。",(long)code];
    else if (response.expectedContentLength > (int64_t)self.limit)
        self.failure = @"检索结果过大，请缩小查询范围。";
    completion(self.failure ? NSURLSessionResponseCancel : NSURLSessionResponseAllow);
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)chunk {
    if (chunk.length > self.limit - self.bytes.length) {
        self.failure = @"检索结果过大，请缩小查询范围。";
        [task cancel];
        return;
    }
    [self.bytes appendData:chunk];
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
    if (!self.failure && error) {
        self.failure = error.code == NSURLErrorTimedOut ? @"检索超时，请稍后重试。" : @"无法连接检索来源，请检查网络后重试。";
    }
    NSString *text = self.failure ? nil : [[NSString alloc] initWithData:self.bytes encoding:NSUTF8StringEncoding];
    if (!self.failure && !text.length) self.failure = @"检索来源未返回可读取的数据。";
    self.reply(self.failure ? nil : text, self.failure);
}
@end

@interface Scholar : NSObject <WKScriptMessageHandlerWithReply>
@property(nonatomic,strong) NSMutableSet<NSString *> *busy;
@property(nonatomic) NSTimeInterval nextArxiv;
@property(nonatomic,strong) WKPreferences *preferences;
@property(nonatomic,strong) id activity;
@property(nonatomic) NSInteger previousPolicy;
@property(nonatomic) NSUInteger generation;
@end
@implementation Scholar
- (instancetype)init {
    if ((self = [super init])) _busy = NSMutableSet.set;
    return self;
}
// Keep request callbacks and the page saver responsive in a background
// window. Do not keep the display or computer awake. The short grace period
// covers a final SQLite save and the normal delay before the next request.
- (void)beginSearchActivity {
    self.generation++;
    if (self.activity) return;
    self.activity = [NSProcessInfo.processInfo
        beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep
        reason:@"检索文献并保存分页进度"];
    if (@available(macOS 14.0, *)) {
        self.previousPolicy = self.preferences.inactiveSchedulingPolicy;
        self.preferences.inactiveSchedulingPolicy = WKInactiveSchedulingPolicyNone;
    }
}
- (void)releaseIfIdle:(NSUInteger)generation {
    if (generation != self.generation || self.busy.count || !self.activity) return;
    if (@available(macOS 14.0, *))
        self.preferences.inactiveSchedulingPolicy = (WKInactiveSchedulingPolicy)self.previousPolicy;
    [NSProcessInfo.processInfo endActivity:self.activity];
    self.activity = nil;
}
- (void)finishSearchActivityIfIdle {
    if (self.busy.count || !self.activity) return;
    NSUInteger generation = self.generation;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 8 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        [self releaseIfIdle:generation];
    });
}
- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(Response)reply {
    NSURL *source = message.frameInfo.request.URL;
    NSDictionary *body = message.body;
    if (!message.frameInfo.isMainFrame || !libraryURL(source) || ![source.path isEqual:@"/index.html"] ||
        ![body isKindOfClass:NSDictionary.class] || body.count != 1) {
        reply(nil,@"不支持的检索请求。"); return;
    }
    NSURL *url = ScholarURL(body[@"url"]);
    if (!url) { reply(nil,@"请检查检索地址和参数。"); return; }
    NSString *host = url.host;
    // Both WKScriptMessageHandler and the session callbacks run on the main queue.
    if ([self.busy containsObject:host]) { reply(nil,@"同一来源的上次检索仍在进行，请稍后再试。"); return; }
    if ([host isEqual:@"export.arxiv.org"]) {
        NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
        if (now < self.nextArxiv) { reply(nil,@"请间隔 3 秒再查询 arXiv。"); return; }
        self.nextArxiv = now + 3;
    }
    [self.busy addObject:host];
    [self beginSearchActivity];
    [ScholarDownload.new start:url reply:^(id text, NSString *error) {
        [self.busy removeObject:host];
        reply(text,error);
        [self finishSearchActivityIfIdle];
    }];
}
@end
