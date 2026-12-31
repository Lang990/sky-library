// SPDX-License-Identifier: MIT
// Data only. The page never supplies a filename or a destination. Atomic
// replacements by the local publisher cannot mix revisions within one read.
#import <errno.h>
static const off_t ResearchLimit = 180LL * 1024 * 1024;
static const NSUInteger ResearchChunk = 4 * 1024 * 1024;
static NSString *const ResearchName = @"research-library-v1.json";

static NSURL *researchFolder(void) {
#ifdef READER_TEST
    return [NSBundle.mainBundle.bundleURL.URLByDeletingLastPathComponent
        URLByAppendingPathComponent:@"test-research" isDirectory:YES];
#else
    NSURL *base = [NSFileManager.defaultManager URLsForDirectory:NSApplicationSupportDirectory
                                                     inDomains:NSUserDomainMask].firstObject;
    return [base URLByAppendingPathComponent:NSBundle.mainBundle.bundleIdentifier isDirectory:YES];
#endif
}

// Empty string is reserved for the normal, no-local-snapshot case. A
// truncated, inaccessible or otherwise unsafe file fails the health check.
static NSString *researchText(void) {
    NSURL *folder = researchFolder();
    if (!folder.isFileURL) return nil;
    int flags = O_RDONLY | O_NOFOLLOW | O_CLOEXEC;
    int dir = open(folder.fileSystemRepresentation, flags | O_DIRECTORY);
    if (dir < 0) return errno == ENOENT ? @"" : nil;
    int fd = openat(dir, ResearchName.fileSystemRepresentation, flags | O_NONBLOCK);
    int status = errno;
    close(dir);
    if (fd < 0) return status == ENOENT ? @"" : nil;
    @try {
        struct stat st;
        if (fstat(fd, &st) || !S_ISREG(st.st_mode) || st.st_nlink != 1 || st.st_uid != geteuid() ||
            st.st_size <= 0 || st.st_size > ResearchLimit) return nil;
        NSMutableData *bytes = [NSMutableData dataWithLength:(NSUInteger)st.st_size];
        NSUInteger offset = 0;
        while (offset < bytes.length) {
            ssize_t n = read(fd, (uint8_t *)bytes.mutableBytes + offset, bytes.length - offset);
            if (n < 0 && errno == EINTR) continue;
            if (n <= 0) return nil;
            offset += n;
        }
        uint8_t tail;
        if (read(fd, &tail, 1) != 0) return nil;
        NSString *text = [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];
        return text.length ? text : nil;
    } @finally {
        close(fd);
    }
}

@interface ResearchLibrary : NSObject <WKScriptMessageHandlerWithReply> {
    dispatch_queue_t _queue;
    NSString *_snapshot;
    NSString *_token;
    NSUInteger _offset;
}
@end

@implementation ResearchLibrary
- (instancetype)init {
    if ((self = [super init])) {
        _queue = dispatch_queue_create("org.skylibrary.research.read", DISPATCH_QUEUE_SERIAL);
    }
    return self;
}

// Limit IPC payloads. The opaque token is specific to this web view and
// expires on completion or the next read. Offsets count JS UTF-16 units.
- (id)responseFor:(id)request {
    if ([request isEqual:@"read"]) {
        _snapshot = nil;
        _token = nil;
        _offset = 0;
        NSString *text = researchText();
        if (text.length <= ResearchChunk) return text;
        _snapshot = text;
        _token = NSUUID.UUID.UUIDString;
        return @{@"id":_token,@"length":@(text.length)};
    }
    if (!_snapshot || ![request isKindOfClass:NSDictionary.class] || [request count] != 2 ||
        ![_token isEqual:request[@"id"]] || ![request[@"offset"] isKindOfClass:NSNumber.class] ||
        ![@(_offset) isEqual:request[@"offset"]]) return nil;
    NSUInteger count = MIN(ResearchChunk, _snapshot.length - _offset);
    if (CFStringIsSurrogateHighCharacter([_snapshot characterAtIndex:_offset+count-1])) count--;
    NSString *piece = [_snapshot substringWithRange:NSMakeRange(_offset,count)];
    _offset += count;
    if (_offset == _snapshot.length) {
        _snapshot = nil;
        _token = nil;
    }
    return piece;
}

- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(Response)reply {
    NSURL *url = message.frameInfo.request.URL;
    if (!message.frameInfo.isMainFrame || !libraryURL(url) || ![url.path isEqual:@"/index.html"]) {
        reply(nil,@"不支持的本机研究库请求。");return;
    }
    id request = message.body;
    dispatch_async(_queue, ^{
        id result = [self responseFor:request];
        dispatch_async(dispatch_get_main_queue(), ^{
            reply(result, result ? nil : @"本机研究库读取失败，请检查文件、权限和大小后重试。");
        });
    });
}
@end
