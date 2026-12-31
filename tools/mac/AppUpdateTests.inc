// SPDX-License-Identifier: MIT
// Disposable installs and in-memory, short-lived test keys only.
static void verifyAppUpdates(void) {
    NSURL *folder = NSBundle.mainBundle.bundleURL.URLByDeletingLastPathComponent;
    if (![folder.lastPathComponent hasPrefix:@".reader-"]) exit(41);
    if (validTextExport(@"../测试.json",@"x") || validTextExport(@"测试.app",@"x") ||
        validTextExport(@"测试.csv",@"") || !validTextExport(@"文献.bib",@"中文")) exit(55);
    NSData *old = [NSData dataWithContentsOfFile:@"tests/fixtures/software-0.3.2.json"];
    NSDictionary *known = readAppManifest(old,updateKey());
    if (![known[@"version"] isEqual:@"0.3.2"] || newerRelease(known[@"version"],installedRelease()) ||
        newerRelease(installedRelease(),installedRelease()) || !newerRelease(@"0.10.0",@"0.9.6") ||
        validRelease(@"1.01.1") || validRelease(@"0.3.4/other") ||
        !assetRedirect([NSURL URLWithString:@"https://release-assets.githubusercontent.com/test"]) ||
        assetRedirect([NSURL URLWithString:@"https://github.com.example.invalid/asset"]) ||
        assetRedirect([NSURL URLWithString:@"http://objects.githubusercontent.com/download"])) exit(42);
    NSData *zip = [NSData dataWithContentsOfURL:[folder URLByAppendingPathComponent:@"mock-update.zip"]];
    if (!zip.length) exit(43);
    NSDictionary *mac = @{@"size":@(zip.length),@"sha256":archiveDigest(zip)};
    NSDictionary *feed = @{@"schema":@1,@"version":@"9999.0.0",@"notes":@"测试更新",@"macos":mac};
    NSData *payload = [NSJSONSerialization dataWithJSONObject:feed options:0 error:nil];
    NSDictionary *options = @{(__bridge id)kSecAttrKeyType:(__bridge id)kSecAttrKeyTypeRSA,
        (__bridge id)kSecAttrKeySizeInBits:@2048};
    SecKeyRef privateKey = SecKeyCreateRandomKey((__bridge CFDictionaryRef)options,NULL);
    if (!privateKey) exit(44);
    SecKeyRef publicKey = SecKeyCopyPublicKey(privateKey);
    NSData *pub = CFBridgingRelease(SecKeyCopyExternalRepresentation(publicKey,NULL));
    NSData *sig = CFBridgingRelease(SecKeyCreateSignature(privateKey,kSecKeyAlgorithmRSASignatureMessagePKCS1v15SHA256,
        (__bridge CFDataRef)payload,NULL));
    CFRelease(privateKey); CFRelease(publicKey);
    NSMutableDictionary *envelope = [@{@"payload":[payload base64EncodedStringWithOptions:0],
        @"signature":[sig base64EncodedStringWithOptions:0]} mutableCopy];
    NSData *raw = [NSJSONSerialization dataWithJSONObject:envelope options:0 error:nil];
    NSDictionary *offer = readAppManifest(raw,pub);
    if (!offer || readAppManifest(raw,updateKey()) || !newerRelease(offer[@"version"],installedRelease())) exit(45);
    envelope[@"signature"] = @"AA==";
    if (readAppManifest([NSJSONSerialization dataWithJSONObject:envelope options:0 error:nil],pub)) exit(46);
    AppStage *stage = AppStage.new;
    stage.home = [folder URLByAppendingPathComponent:@"disposable.app" isDirectory:YES];
    if (![NSFileManager.defaultManager copyItemAtURL:NSBundle.mainBundle.bundleURL toURL:stage.home error:nil]) exit(47);
    stage.homeID = appIdentity(stage.home);
    if ([stage prepare:[NSMutableData dataWithLength:zip.length] offer:offer] || [stage prepare:zip offer:known]) exit(48);
    if (![stage prepare:zip offer:offer]) {NSLog(@"Cannot stage test update");exit(49);}
    if (![stage swap] || !signedBundle(stage.home,@"9999.0.0")) exit(50);
    if ([NSProcessInfo.processInfo.environment[@"SKY_TEST_RELAUNCH"] isEqual:@"1"]) {
        __block BOOL complete = NO;
        [AppLaunch.new open:stage.home complete:^(BOOL success){
            if (!success) {NSLog(@"Updated reader failed to launch");exit(51);}
            complete = YES;
        }];
        while (!complete) [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.1]];
        [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:2]];
        NSLog(@"Disposable app relaunch confirmed");
    }
    if (![stage swap] || ![appIdentity(stage.home) isEqual:stage.homeID] ||
        !signedBundle(stage.home,installedRelease())) exit(52);
    NSString *expectedID = stage.homeID;
    stage.homeID = @"different file";
    if ([stage swap]) exit(53);
    stage.homeID = expectedID;
    if (![@"bad" writeToURL:[stage.next URLByAppendingPathComponent:@"Contents/Resources/Library/index.html"]
        atomically:YES encoding:NSUTF8StringEncoding error:nil] || [stage swap]) exit(54);
    [stage clean];
    NSLog(@"App update signatures, staged bundle, swap and recovery passed");
}
