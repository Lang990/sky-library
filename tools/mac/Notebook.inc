// Private data lives outside the catalogue and app bundle. The web view never
// receives a path and can only open a PDF chosen previously through NSOpenPanel.
#import <sqlite3.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
NS_ASSUME_NONNULL_BEGIN
typedef void (^Response)(id _Nullable, NSString * _Nullable);

@interface Notebook : NSObject <WKScriptMessageHandlerWithReply> {
    sqlite3 *_db;
}
@end

@implementation Notebook
- (void)dealloc { if (_db) sqlite3_close(_db); }
- (BOOL)connect {
    if (_db) return YES;
    NSFileManager *manager = NSFileManager.defaultManager;
#ifdef READER_TEST
    NSURL *dir = [NSBundle.mainBundle.bundleURL.URLByDeletingLastPathComponent URLByAppendingPathComponent:@"test-private" isDirectory:YES];
#else
    NSURL *base = [manager URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
    NSURL *dir = [base URLByAppendingPathComponent:NSBundle.mainBundle.bundleIdentifier isDirectory:YES];
#endif
    if (!dir || ![manager createDirectoryAtURL:dir withIntermediateDirectories:YES
         attributes:@{NSFilePosixPermissions:@0700} error:nil]) return NO;
    NSNumber *isLink = nil;
    if (![dir getResourceValue:&isLink forKey:NSURLIsSymbolicLinkKey error:nil] || isLink.boolValue) return NO;
    NSURL *file = [dir URLByAppendingPathComponent:@"reading.sqlite3"];
    if (sqlite3_open_v2(file.fileSystemRepresentation,&_db,SQLITE_OPEN_READWRITE|SQLITE_OPEN_CREATE|SQLITE_OPEN_NOFOLLOW,NULL)==SQLITE_OK) {
        sqlite3_busy_timeout(_db,1200);
        if (sqlite3_exec(_db,
            "CREATE TABLE IF NOT EXISTS marks(id TEXT PRIMARY KEY,body TEXT NOT NULL);"
            "CREATE TABLE IF NOT EXISTS pdfs(id TEXT PRIMARY KEY,name TEXT NOT NULL,bookmark BLOB NOT NULL);",
            NULL,NULL,NULL)==SQLITE_OK) return YES;
    }
    if (_db) sqlite3_close(_db);
    _db=NULL;
    return NO;
}
- (BOOL)execute:(const char *)sql values:(NSArray *)values {
    sqlite3_stmt *stmt = NULL;
    if (sqlite3_prepare_v2(_db,sql,-1,&stmt,NULL)!=SQLITE_OK) return NO;
    int i=1;
    for (id value in values) {
        int rc;
        if ([value isKindOfClass:NSData.class]) {
            rc=sqlite3_bind_blob(stmt,i++,[value bytes],(int)[value length],SQLITE_TRANSIENT);
        } else {
            rc=sqlite3_bind_text(stmt,i++,[value UTF8String],-1,SQLITE_TRANSIENT);
        }
        if (rc!=SQLITE_OK) { sqlite3_finalize(stmt); return NO; }
    }
    BOOL ok=sqlite3_step(stmt)==SQLITE_DONE;
    sqlite3_finalize(stmt);
    return ok;
}
- (nullable NSArray *)all {
    sqlite3_stmt *stmt=NULL;
    const char *sql="SELECT a.id,coalesce(m.body,'{}'),coalesce(p.name,'') "
        "FROM (SELECT id FROM marks UNION SELECT id FROM pdfs) a "
        "LEFT JOIN marks m ON a.id=m.id LEFT JOIN pdfs p ON a.id=p.id";
    if (sqlite3_prepare_v2(_db,sql,-1,&stmt,NULL)!=SQLITE_OK) return nil;
    NSMutableArray *rows=NSMutableArray.new;
    int rc;
    while ((rc=sqlite3_step(stmt))==SQLITE_ROW) {
        [rows addObject:@{@"id":@((const char *)sqlite3_column_text(stmt,0)),
                          @"body":@((const char *)sqlite3_column_text(stmt,1)),
                          @"pdf":@((const char *)sqlite3_column_text(stmt,2))}];
    }
    sqlite3_finalize(stmt);
    return rc==SQLITE_DONE?rows:nil;
}
- (BOOL)isPDF:(NSURL *)url {
    if (!url.isFileURL || ![url.pathExtension.lowercaseString isEqual:@"pdf"]) return NO;
    NSNumber *regular=nil;
    if (![url getResourceValue:&regular forKey:NSURLIsRegularFileKey error:nil] || !regular.boolValue) return NO;
    NSFileHandle *file=[NSFileHandle fileHandleForReadingFromURL:url error:nil];
    NSData *header=[file readDataUpToLength:5 error:nil];
    [file closeFile];
    return [header isEqualToData:[@"%PDF-" dataUsingEncoding:NSASCIIStringEncoding]];
}
- (BOOL)rememberPDF:(NSURL *)pdf key:(NSString *)key {
    if (![self isPDF:pdf]) return NO;
    NSData *bm=[pdf bookmarkDataWithOptions:NSURLBookmarkCreationMinimalBookmark includingResourceValuesForKeys:nil relativeToURL:nil error:nil];
    return bm && [self execute:"INSERT OR REPLACE INTO pdfs VALUES(?,?,?)" values:@[key,pdf.lastPathComponent,bm]];
}
- (nullable NSURL *)linkedPDF:(NSString *)key {
    sqlite3_stmt *stmt=NULL;
    if (sqlite3_prepare_v2(_db,"SELECT bookmark FROM pdfs WHERE id=?",-1,&stmt,NULL)!=SQLITE_OK) return nil;
    sqlite3_bind_text(stmt,1,key.UTF8String,-1,SQLITE_TRANSIENT);
    NSData *bookmark=nil;
    if (sqlite3_step(stmt)==SQLITE_ROW)
        bookmark=[NSData dataWithBytes:sqlite3_column_blob(stmt,0) length:sqlite3_column_bytes(stmt,0)];
    sqlite3_finalize(stmt);
    if (!bookmark) return nil;
    NSURL *url=[NSURL URLByResolvingBookmarkData:bookmark
        options:NSURLBookmarkResolutionWithoutUI|NSURLBookmarkResolutionWithoutMounting
        relativeToURL:nil bookmarkDataIsStale:nil error:nil];
    return url && [self isPDF:url] ? url : nil;
}
- (void)userContentController:(WKUserContentController *)userContentController
       didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(Response)reply {
    NSURL *url=message.frameInfo.request.URL;
    NSDictionary *request=message.body;
    if (!message.frameInfo.isMainFrame || !libraryURL(url) || ![url.path isEqual:@"/index.html"]
        || ![request isKindOfClass:NSDictionary.class] || ![request[@"op"] isKindOfClass:NSString.class]) {
        reply(nil,@"不支持的请求");return;
    }
    NSString *op=request[@"op"], *key=request[@"id"], *body=request[@"body"];
    NSString *writeError=@"写入失败，修改尚未保存";
    if (![self connect]) {reply(nil,@"无法访问个人资料库");return;}
    if ([op isEqual:@"list"]) {
        NSArray *rows=self.all;
        reply(rows,rows?nil:@"无法读取个人资料");return;
    }
    if ([op isEqual:@"import"] || [op isEqual:@"export"]) {
        BOOL exporting=[op isEqual:@"export"];
        NSSavePanel *panel=exporting ? NSSavePanel.savePanel : NSOpenPanel.openPanel;
        panel.allowedContentTypes=@[UTTypeJSON];
        if (exporting) panel.nameFieldStringValue=@"Sky Library-阅读记录.json";
        [panel beginSheetModalForWindow:message.webView.window completionHandler:^(NSModalResponse result) {
            if (result!=NSModalResponseOK) {reply(nil,nil);return;}
            if (exporting) {
                BOOL ok=panel.URL.isFileURL && [panel.URL.pathExtension.lowercaseString isEqual:@"json"]
                    && [body isKindOfClass:NSString.class] && [body writeToURL:panel.URL atomically:YES encoding:NSUTF8StringEncoding error:nil];
                reply(@(ok),ok?nil:writeError);
            } else {
                if (!panel.URL.isFileURL || ![panel.URL.pathExtension.lowercaseString isEqual:@"json"]) {
                    reply(nil,@"请选择 JSON 备份文件");return;
                }
                NSNumber *size=nil;
                [panel.URL getResourceValue:&size forKey:NSURLFileSizeKey error:nil];
                NSString *text=(size && size.longLongValue<=32*1024*1024)?[NSString stringWithContentsOfURL:panel.URL encoding:NSUTF8StringEncoding error:nil]:nil;
                reply(text,text?nil:@"无法读取文件，请选择不超过 32 MB 的 JSON 备份");
            }
        }];
        return;
    }
    if (![key isKindOfClass:NSString.class] || !key.length || key.length>2048 || [key rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound) {
        reply(nil,@"没有有效的文献编号");return;
    }
    if ([op isEqual:@"attach"]) {
        NSOpenPanel *panel=NSOpenPanel.openPanel;
        panel.allowedContentTypes=@[UTTypePDF];
        [panel beginSheetModalForWindow:message.webView.window completionHandler:^(NSModalResponse result) {
            if (result!=NSModalResponseOK) {reply(nil,nil);return;}
            NSURL *pdf=panel.URL;
            BOOL ok=pdf && [self rememberPDF:pdf key:key];
            reply(ok?pdf.lastPathComponent:nil,ok?nil:@"未能关联，请选择可读取的 PDF 文件");
        }];
        return;
    }
    if ([op isEqual:@"open"]) {
        NSURL *target=[self linkedPDF:key];
        BOOL ok=target && [NSWorkspace.sharedWorkspace openURL:target];
        reply(@(ok),ok?nil:@"原文件无法打开，请重新关联 PDF");return;
    }
    BOOL ok=NO;
    if ([op isEqual:@"detach"]) ok=[self execute:"DELETE FROM pdfs WHERE id=?" values:@[key]];
    if ([op isEqual:@"save"] && [body isKindOfClass:NSString.class] && body.length<=500000 &&
        [[NSJSONSerialization JSONObjectWithData:[body dataUsingEncoding:NSUTF8StringEncoding]
                                        options:0 error:nil] isKindOfClass:NSDictionary.class])
        ok=[self execute:"INSERT OR REPLACE INTO marks VALUES(?,?)" values:@[key,body]];
    reply(@(ok),ok?nil:writeError);
}
@end
NS_ASSUME_NONNULL_END
