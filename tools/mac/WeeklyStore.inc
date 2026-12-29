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
