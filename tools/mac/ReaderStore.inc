// SPDX-License-Identifier: MIT
// Each channel uses an independent SQLite file. A single conditional UPDATE
// checks the old state and commits the new state even across app instances.
static const NSUInteger UpdateLimit = 64 * 1024 * 1024;
static const NSUInteger WeeklyLimit = 50 * 1024 * 1024;

static id ReaderStore(BOOL weekly, NSData *expected, NSData *next, BOOL *conflict) {
    NSUInteger limit = weekly ? WeeklyLimit : UpdateLimit;
    if (next && (!expected || expected.length > limit || next.length > limit)) return nil;
    NSFileManager *manager = NSFileManager.defaultManager;
#ifdef READER_TEST
    NSURL *dir = [NSBundle.mainBundle.bundleURL.URLByDeletingLastPathComponent
                    URLByAppendingPathComponent:(weekly ? @"test-weekly" : @"test-updates") isDirectory:YES];
#else
    NSURL *base = [manager URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
    NSURL *dir = [base URLByAppendingPathComponent:NSBundle.mainBundle.bundleIdentifier isDirectory:YES];
#endif
    NSNumber *link = nil;
    if (!dir || ![manager createDirectoryAtURL:dir withIntermediateDirectories:YES
        attributes:@{NSFilePosixPermissions:@0700} error:nil] ||
        ![dir getResourceValue:&link forKey:NSURLIsSymbolicLinkKey error:nil] || link.boolValue) return nil;
    NSURL *file = [dir URLByAppendingPathComponent:(weekly ? @"weekly-v1.sqlite3" : @"updates-v1.sqlite3")];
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
                if (size >= 0 && (NSUInteger)size <= limit)
                    result = size ? [[NSString alloc] initWithBytes:sqlite3_column_blob(stmt, 0)
                                     length:size encoding:NSUTF8StringEncoding] : @"";
            }
        }
    }
    sqlite3_finalize(stmt);
    sqlite3_close(db);
    return result;
}

static NSData *ReaderBytes(NSString *value, NSUInteger limit) {
    if (![value isKindOfClass:NSString.class] || value.length > limit) return nil;
    NSData *data = [value dataUsingEncoding:NSUTF8StringEncoding];
    return data.length <= limit ? data : nil;
}
