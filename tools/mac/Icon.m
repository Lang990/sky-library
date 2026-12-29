#import <Cocoa/Cocoa.h>
int main(int argc, const char *argv[]) {
    if (argc != 3) return 1;
    @autoreleasepool {
        NSImage *icon = [[NSImage alloc] initWithContentsOfFile:@(argv[1])];
        if (!icon) return 2;
        for (int n=16; n<=512; n*=2) {
            if (n==64) continue;
            for (int scale=1; scale<=2; scale++) {
                int px = n*scale;
                NSBitmapImageRep *rep=[[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
                    pixelsWide:px pixelsHigh:px bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO
                    colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
                [NSGraphicsContext saveGraphicsState];
                [NSGraphicsContext setCurrentContext:[NSGraphicsContext graphicsContextWithBitmapImageRep:rep]];
                [icon drawInRect:NSMakeRect(0,0,px,px)];
                [NSGraphicsContext restoreGraphicsState];
                NSString *file = [NSString stringWithFormat:@"%@/icon_%dx%d%@.png",@(argv[2]),n,n,scale==2?@"@2x":@""];
                NSData *data = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
                if (![data writeToFile:file atomically:YES]) return 3;
            }
        }
    }
    return 0;
}
