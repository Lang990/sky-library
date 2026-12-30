// SPDX-License-Identifier: MIT
// Settings and weekly records are private, independent of updates and reading notes.
@interface WeeklyStore : NSObject <WKScriptMessageHandlerWithReply>
@end

@implementation WeeklyStore
- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(Response)reply {
    NSURL *url = message.frameInfo.request.URL;
    NSDictionary *request = message.body;
    if (!message.frameInfo.isMainFrame || !libraryURL(url) || ![url.path isEqual:@"/index.html"] ||
        ![request isKindOfClass:NSDictionary.class] || ![request[@"op"] isKindOfClass:NSString.class]) {
        reply(nil, @"不支持的周报请求"); return;
    }
    BOOL writing = [request[@"op"] isEqual:@"write"] && request.count == 3;
    if (!writing && !([request[@"op"] isEqual:@"read"] && request.count == 1)) {
        reply(nil, @"周报参数无效"); return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        BOOL conflict = NO;
        id result = nil;
        NSString *error = @"周报数据格式无效或超过 50 MB";
        NSData *body = ReaderBytes(request[@"body"], WeeklyLimit);
        NSData *expected = ReaderBytes(request[@"expected"], WeeklyLimit);
        if (!writing || (expected && body.length &&
                [[NSJSONSerialization JSONObjectWithData:body options:0 error:nil] isKindOfClass:NSDictionary.class])) {
            result = ReaderStore(YES, expected, body, &conflict);
            error = conflict ? @"周报已在其他窗口更改，请重新载入后再试" : @"无法读写本机周报";
        }
        dispatch_async(dispatch_get_main_queue(), ^{ reply(result, result ? nil : error); });
    });
}
@end

// One-shot local command line entry. No URL scheme or page parameter can
// start a network search. Reloading the window must not replace another run.
@interface WeeklyLaunch : NSObject <WKScriptMessageHandlerWithReply>
@property(nonatomic,copy) NSString *day;
@property(nonatomic) BOOL resume;
@end
@implementation WeeklyLaunch
+ (void)install:(WKUserContentController *)controller {
    NSArray<NSString *> *args = NSProcessInfo.processInfo.arguments;
    if (args.count != 3 || ![@[@"--weekly-default",@"--weekly-resume"] containsObject:args[1]] || args[2].length != 10 ||
        [args[2] rangeOfString:@"^[0-9]{4}-[0-9]{2}-[0-9]{2}$" options:NSRegularExpressionSearch].length != 10) return;
    WeeklyLaunch *request = WeeklyLaunch.new;
    request.day = args[2];
    request.resume = [args[1] isEqual:@"--weekly-resume"];
    [controller addScriptMessageHandlerWithReply:request contentWorld:WKContentWorld.pageWorld name:@"weeklyLaunch"];
}
- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(Response)reply {
    NSURL *url = message.frameInfo.request.URL;
    if (!message.frameInfo.isMainFrame || !libraryURL(url) || ![url.path isEqual:@"/index.html"] ||
        ![message.body isEqual:@"take"]) { reply(nil,@"无效的本机周次请求"); return; }
    NSString *day = self.day;
    self.day = nil;
    reply(day ? @{@"day":day,@"resume":@(self.resume)} : @{},nil);
}
@end
