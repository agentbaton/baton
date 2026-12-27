#include "bindings/bindings.h"
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <UserNotifications/UserNotifications.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import <libkern/OSByteOrder.h>
#import <Security/Security.h>
#import <StoreKit/StoreKit.h>

static int _baton_swizzle_attempts = 0;
static int _baton_cancel_swizzle_attempts = 0;
static char _baton_skeleton_installed_key;
static char _baton_skeleton_controller_key;
static char _baton_safe_area_script_installed_key;
static char _baton_appearance_installed_key;
static char _baton_page_load_observer_key;
static char _baton_scroll_lock_key;
static void baton_observe_page_loads(WKWebView *wv);
static void baton_layout_skeleton_content(UIWindow *window, UIViewController *containerController);

static NSDictionary *baton_saved_appearance(void) {
    return [[NSUserDefaults standardUserDefaults] dictionaryForKey:@"baton-appearance"] ?: @{};
}

// `preference` is system/light/dark; `mode` is the light/dark palette the page last applied.
static NSString *baton_preference(void) {
    NSString *value = baton_saved_appearance()[@"preference"] ?: baton_saved_appearance()[@"mode"];
    if (!value) return @"system"; // nothing saved yet: a new install follows the system
    return [@[@"system", @"light"] containsObject:value] ? value : @"dark";
}

static UIColor *baton_hex_color(NSString *hex) {
    unsigned int rgb = 0;
    [[NSScanner scannerWithString:[hex substringFromIndex:1]] scanHexInt:&rgb];
    return [UIColor colorWithRed:((rgb >> 16) & 255) / 255.0
                           green:((rgb >> 8) & 255) / 255.0
                            blue:(rgb & 255) / 255.0 alpha:1];
}

// Following the system resolves canvas/surface from the trait, so they flip with the system appearance.
static UIColor *baton_appearance_color(NSString *name, NSString *fallback) {
    if ([baton_preference() isEqual:@"system"]) {
        BOOL canvas = [name isEqual:@"canvas"];
        return [UIColor colorWithDynamicProvider:^UIColor *(UITraitCollection *traits) {
            BOOL dark = traits.userInterfaceStyle == UIUserInterfaceStyleDark;
            return baton_hex_color(canvas ? (dark ? @"#0d1117" : @"#ffffff") : (dark ? @"#161b22" : @"#f6f8fa"));
        }];
    }
    NSString *hex = baton_saved_appearance()[name] ?: fallback;
    if (![hex isKindOfClass:[NSString class]] || hex.length != 7) hex = fallback;
    return baton_hex_color(hex);
}

static void baton_apply_appearance(UIWindow *window) {
    NSString *preference = baton_preference();
    window.overrideUserInterfaceStyle = [preference isEqual:@"system"] ? UIUserInterfaceStyleUnspecified
        : [preference isEqual:@"light"] ? UIUserInterfaceStyleLight : UIUserInterfaceStyleDark;
    window.backgroundColor = baton_appearance_color(@"canvas", @"#0d1117");
    [window.rootViewController setNeedsStatusBarAppearanceUpdate];
}

// iOS draws the cold-start LaunchScreen from snapshots it renders for the light and dark system
// appearance (Library/SplashBoard, one per orientation). Copying the chosen appearance's snapshot
// over the other one keeps the launch skeleton in the app's theme whatever the system appearance.
// Returns @"dark"/@"light" from the snapshot's first ASTC void-extent block, or nil if unrecognised.
static NSString *baton_snapshot_style(NSData *file, uint32_t *width, uint32_t *height) {
    const uint8_t *bytes = (const uint8_t *)file.bytes;
    if (file.length < 16 || memcmp(bytes, "AAPL\r\n\x1a\n", 8) != 0) return nil;
    NSData *blocks = nil;
    for (NSUInteger p = 8; p + 8 <= file.length;) {
        uint32_t length = OSReadLittleInt32(bytes, p);
        if (p + 8 + length > file.length) return nil;
        NSData *body = [file subdataWithRange:NSMakeRange(p + 8, length)];
        if (memcmp(bytes + p + 4, "HEAD", 4) == 0 && length >= 32) {
            *width = OSReadLittleInt32(body.bytes, 24);
            *height = OSReadLittleInt32(body.bytes, 28);
        } else if (memcmp(bytes + p + 4, "astc", 4) == 0) {
            blocks = body;
        } else if (memcmp(bytes + p + 4, "LZFS", 4) == 0 && length > 4) {
            blocks = [[body subdataWithRange:NSMakeRange(4, length - 4)]
                decompressedDataUsingAlgorithm:NSDataCompressionAlgorithmLZFSE error:nil];
        }
        p += 8 + length;
    }
    const uint8_t marker[2] = {0xfc, 0xfd};
    NSRange found = blocks ? [blocks rangeOfData:[NSData dataWithBytes:marker length:2]
                                         options:0 range:NSMakeRange(0, blocks.length)] : NSMakeRange(NSNotFound, 0);
    if (found.location == NSNotFound || found.location + 14 > blocks.length || !*width) return nil;
    const uint8_t *rgba = (const uint8_t *)blocks.bytes + found.location;
    return rgba[9] + rgba[11] + rgba[13] < 300 ? @"dark" : @"light";
}

// Snapshots iOS draws for this process come after this; set when the binary loads.
static CFAbsoluteTime baton_process_start;
__attribute__((constructor)) static void baton_note_process_start(void) { baton_process_start = CFAbsoluteTimeGetCurrent(); }

static void baton_sync_launch_snapshots(void) {
    static dispatch_queue_t queue;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ queue = dispatch_queue_create("baton.launch-snapshots", DISPATCH_QUEUE_SERIAL); });
    dispatch_async(queue, ^{
        NSFileManager *fm = [NSFileManager defaultManager];
        NSString *library = NSSearchPathForDirectoriesInDomains(NSLibraryDirectory, NSUserDomainMask, YES).firstObject;
        NSString *group = [NSString stringWithFormat:@"%@ - {DEFAULT GROUP}", NSBundle.mainBundle.bundleIdentifier];
        NSString *live = [[library stringByAppendingPathComponent:@"SplashBoard/Snapshots"] stringByAppendingPathComponent:group];
        NSString *saved = [library stringByAppendingPathComponent:@"Application Support/BatonLaunchSnapshots"];
        NSArray<NSString *> *names = [[fm contentsOfDirectoryAtPath:live error:nil]
            filteredArrayUsingPredicate:[NSPredicate predicateWithFormat:@"self ENDSWITH '.ktx'"]];
        // The launch screen is localized: snapshots drawn before the last language change are dropped (and the copy
        // made from them), so iOS draws the next start in the new language.
        NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
        NSString *localization = NSBundle.mainBundle.preferredLocalizations.firstObject ?: @"";
        if (![[defaults stringForKey:@"baton-launch-localization"] isEqual:localization]) {
            if ([defaults stringForKey:@"baton-launch-localization"]) [defaults setObject:[NSDate dateWithTimeIntervalSinceReferenceDate:baton_process_start] forKey:@"baton-launch-language-at"];
            [defaults setObject:localization forKey:@"baton-launch-localization"];
        }
        NSDate *changed = [defaults objectForKey:@"baton-launch-language-at"];
        if ([changed isKindOfClass:[NSDate class]]) {
            BOOL stale = NO;
            for (NSString *name in names) {
                NSDate *drawn = [fm attributesOfItemAtPath:[live stringByAppendingPathComponent:name] error:nil].fileModificationDate;
                if (drawn && [drawn compare:changed] == NSOrderedAscending) stale = YES;
            }
            if (stale) {
                for (NSString *name in names) [fm removeItemAtPath:[live stringByAppendingPathComponent:name] error:nil];
                [fm removeItemAtPath:saved error:nil];
                return;
            }
        }
        if (!names.count) return;
        // Snapshots are kept as the system rendered them; a new set (app update) replaces the copy.
        NSString *manifestPath = [saved stringByAppendingPathComponent:@"manifest.plist"];
        NSDictionary<NSString *, NSArray *> *manifest = [NSDictionary dictionaryWithContentsOfFile:manifestPath];
        if (![[NSSet setWithArray:manifest.allKeys] isEqualToSet:[NSSet setWithArray:names]]) {
            NSMutableDictionary *next = [NSMutableDictionary dictionary];
            for (NSString *name in names) {
                NSData *data = [NSData dataWithContentsOfFile:[live stringByAppendingPathComponent:name]];
                uint32_t w = 0, h = 0;
                NSString *style = data ? baton_snapshot_style(data, &w, &h) : nil;
                if (!style) return;
                next[name] = @[style, @(w), @(h)];
            }
            [fm removeItemAtPath:saved error:nil];
            [fm createDirectoryAtPath:saved withIntermediateDirectories:YES attributes:nil error:nil];
            for (NSString *name in names) {
                if (![fm copyItemAtPath:[live stringByAppendingPathComponent:name]
                                 toPath:[saved stringByAppendingPathComponent:name] error:nil]) return;
            }
            if (![next writeToFile:manifestPath atomically:YES]) return;
            manifest = next;
        }
        // Following the system restores each snapshot to the one the system rendered.
        NSString *target = baton_preference();
        for (NSString *name in names) {
            NSArray *info = manifest[name];
            NSString *source = [target isEqual:@"system"] ? name : nil;
            for (NSString *other in manifest) {
                NSArray *candidate = manifest[other];
                if (!source && [candidate[0] isEqual:target] && [candidate[1] isEqual:info[1]] && [candidate[2] isEqual:info[2]]) source = other;
            }
            if (!source) continue;
            NSData *wanted = [NSData dataWithContentsOfFile:[saved stringByAppendingPathComponent:source]];
            NSString *path = [live stringByAppendingPathComponent:name];
            if (wanted && ![[NSData dataWithContentsOfFile:path] isEqualToData:wanted]) [wanted writeToFile:path atomically:YES];
        }
    });
}

// The language chosen in Baton becomes the app's AppleLanguages (iOS's per-app language), so the launch screen,
// permission prompts and system sheets use it from the next start. "system" removes only the value Baton wrote:
// a language picked in iOS Settings → Baton stays.
@interface BatonLocaleHandler : NSObject <WKScriptMessageHandler>
@end

// The notification extension words pushes in the chosen language; it reads this through the shared keychain group.
static void baton_share_push_language(NSString *language) {
    NSString *group = [NSBundle.mainBundle objectForInfoDictionaryKey:@"BatonKeychainGroup"] ?: @"";
    NSDictionary *item = @{(__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: @"com.batonai.push", (__bridge id)kSecAttrAccount: @"language",
        (__bridge id)kSecAttrAccessGroup: group};
    NSMutableDictionary *read = [item mutableCopy];
    read[(__bridge id)kSecReturnData] = @YES;
    CFTypeRef found = NULL;
    NSString *current = nil;
    if (SecItemCopyMatching((__bridge CFDictionaryRef)read, &found) == errSecSuccess && found) {
        current = [[NSString alloc] initWithData:(__bridge_transfer NSData *)found encoding:NSUTF8StringEncoding];
    }
    if ([(current ?: @"") isEqualToString:language]) return;
    SecItemDelete((__bridge CFDictionaryRef)item);
    if (!language.length) return;
    NSMutableDictionary *add = [item mutableCopy];
    add[(__bridge id)kSecValueData] = [language dataUsingEncoding:NSUTF8StringEncoding];
    add[(__bridge id)kSecAttrAccessible] = (__bridge id)kSecAttrAccessibleAfterFirstUnlock;
    SecItemAdd((__bridge CFDictionaryRef)add, NULL);
}

// What "System" means for the page: a language picked in iOS Settings → Baton, else the device's. The page's
// navigator.languages would report the language Baton itself applied.
static NSString *baton_system_languages_json(void) {
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    NSArray *languages = [defaults persistentDomainForName:NSBundle.mainBundle.bundleIdentifier][@"AppleLanguages"];
    if (!languages || [languages isEqual:[defaults arrayForKey:@"baton-applied-languages"]])
        languages = [defaults persistentDomainForName:NSGlobalDomain][@"AppleLanguages"];
    if (![languages isKindOfClass:[NSArray class]]) languages = @[];
    NSData *json = [NSJSONSerialization dataWithJSONObject:languages options:0 error:nil];
    return json ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] : @"[]";
}

static NSString *baton_system_languages_script(void) {
    return [NSString stringWithFormat:@"window.__BATON_SYSTEM_LANGUAGES__=%@;", baton_system_languages_json()];
}

@implementation BatonLocaleHandler
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (!message.frameInfo.isMainFrame || ![message.body isKindOfClass:[NSDictionary class]]) return;
    NSString *preference = ((NSDictionary *)message.body)[@"preference"];
    NSArray *known = @[@"system", @"en", @"zh-Hans", @"zh-Hant", @"ja", @"ko", @"es", @"pt-BR", @"de", @"fr"];
    if (![preference isKindOfClass:[NSString class]] || ![known containsObject:preference]) return;
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    NSArray *current = [defaults persistentDomainForName:NSBundle.mainBundle.bundleIdentifier][@"AppleLanguages"];
    NSArray *applied = [defaults arrayForKey:@"baton-applied-languages"];
    // A language picked in iOS Settings → Baton after Baton applied one is newer: the page follows it as "System".
    BOOL settingsChanged = applied && ![current isEqual:applied];
    if (settingsChanged) {
        [defaults removeObjectForKey:@"baton-applied-languages"];
        preference = @"system";
    } else if ([preference isEqual:@"system"]) {
        if (applied) {
            [defaults removeObjectForKey:@"baton-applied-languages"];
            [defaults removeObjectForKey:@"AppleLanguages"];
            [defaults setObject:[NSDate date] forKey:@"baton-launch-language-at"];
        }
    } else if (![current isEqual:@[preference]]) {
        // Only a value Baton writes is Baton's; one equal to the choice already (iOS Settings) stays the user's.
        [defaults setObject:@[preference] forKey:@"baton-applied-languages"];
        [defaults setObject:@[preference] forKey:@"AppleLanguages"];
        [defaults setObject:[NSDate date] forKey:@"baton-launch-language-at"];
    }
    baton_sync_launch_snapshots();
    // Pushes use the explicit choice, else a language picked in iOS Settings, else the device's (extension default).
    NSArray *own = [defaults persistentDomainForName:NSBundle.mainBundle.bundleIdentifier][@"AppleLanguages"];
    baton_share_push_language(![preference isEqual:@"system"] ? preference
        : (own.count && ![own isEqual:[defaults arrayForKey:@"baton-applied-languages"]] ? own.firstObject : @""));
    NSString *reply = [NSString stringWithFormat:@"window.__batonNativeLanguages&&window.__batonNativeLanguages(%@,%@);",
        baton_system_languages_json(), settingsChanged ? @"true" : @"false"];
    [message.webView evaluateJavaScript:reply completionHandler:nil];
}
@end


@interface BatonAppearanceHandler : NSObject <WKScriptMessageHandler>
@end

@implementation BatonAppearanceHandler
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (!message.frameInfo.isMainFrame || ![message.body isKindOfClass:[NSDictionary class]]) return;
    NSDictionary *value = message.body;
    if (![value[@"mode"] isEqual:@"light"] && ![value[@"mode"] isEqual:@"dark"]) return;
    if (value[@"preference"] && ![@[@"system", @"light", @"dark"] containsObject:value[@"preference"]]) return;
    NSRegularExpression *colorPattern = [NSRegularExpression regularExpressionWithPattern:@"^#[0-9a-fA-F]{6}$" options:0 error:nil];
    for (NSString *name in @[@"canvas", @"surface", @"strip"]) {
        NSString *color = value[name];
        if (![color isKindOfClass:[NSString class]] ||
            [colorPattern numberOfMatchesInString:color options:0 range:NSMakeRange(0, color.length)] != 1) return;
    }
    [[NSUserDefaults standardUserDefaults] setObject:value forKey:@"baton-appearance"];
    baton_sync_launch_snapshots();
    UIWindow *window = message.webView.window;
    baton_apply_appearance(window);
    UIColor *background = baton_appearance_color(@"canvas", @"#0d1117");
    message.webView.backgroundColor = background;
    message.webView.scrollView.backgroundColor = background;
    message.webView.scrollView.indicatorStyle = [baton_preference() isEqual:@"system"] ? UIScrollViewIndicatorStyleDefault
        : [value[@"mode"] isEqual:@"light"] ? UIScrollViewIndicatorStyleBlack : UIScrollViewIndicatorStyleWhite;
    if (@available(iOS 15.0, *)) message.webView.underPageBackgroundColor = background;
    [[NSNotificationCenter defaultCenter] postNotificationName:@"BatonAppearanceChanged" object:nil];
}
@end

// WebKit reveals the Session composer a few frames late; scrolled in the keyboard's animation it rises with it.
// On New Session (composer in mid-page) WebKit seems to centre it only for the first height a keyboard reports;
// one that grows after it appears (some third-party keyboards) needs it centred again.
static BOOL _baton_composer_focused = NO;
static CGFloat _baton_composer_center = 0, _baton_composer_bottom = 0; // New Session: fractions of the page height
static CGFloat _baton_composer_width = 0; // measured at this width; after a rotation WebKit alone places it
@interface BatonComposerHandler : NSObject <WKScriptMessageHandler>
@end

@implementation BatonComposerHandler
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (!message.frameInfo.isMainFrame) return;
    NSArray *place = [message.body isKindOfClass:NSArray.class] && [message.body count] == 2 ? message.body : nil;
    _baton_composer_focused = place || [message.body isEqual:@YES];
    _baton_composer_center = [place.firstObject doubleValue];
    _baton_composer_bottom = [place.lastObject doubleValue];
    _baton_composer_width = message.webView.bounds.size.width;
}
@end

static void baton_follow_keyboard(NSNotification *note, WKWebView *wv) {
    if (!_baton_composer_focused || !wv.window) return;
    CGRect end = [wv convertRect:[note.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue] fromView:nil];
    // iPad: only a docked keyboard; a floating or split one does not reach the window's bottom.
    if (CGRectGetMaxY(end) < CGRectGetMaxY([wv convertRect:wv.window.bounds fromView:wv.window]) - 0.5) return;
    UIScrollView *sv = wv.scrollView;
    CGFloat overlap = CGRectGetMaxY(wv.bounds) - CGRectGetMinY(end), pan = overlap;
    if (_baton_composer_center > 0) {
        if (wv.bounds.size.width != _baton_composer_width) return;
        CGFloat height = wv.bounds.size.height, visible = height - overlap;
        if (_baton_composer_bottom * height <= visible) return; // not covered
        pan = MIN(overlap, _baton_composer_center * height - visible / 2);
    }
    CGFloat target = pan - sv.adjustedContentInset.top;
    if (target <= 0 || sv.contentOffset.y >= target - 0.5) return;
    UIViewAnimationOptions curve = [note.userInfo[UIKeyboardAnimationCurveUserInfoKey] unsignedIntegerValue] << 16;
    [UIView animateWithDuration:[note.userInfo[UIKeyboardAnimationDurationUserInfoKey] doubleValue] delay:0
        options:curve | UIViewAnimationOptionBeginFromCurrentState animations:^{ sv.contentOffset = CGPointMake(sv.contentOffset.x, target); } completion:nil];
}

// Split layouts (a docked tool, tabletop pose) must not move as a whole: the chat column shrinks above
// the keyboard instead, so the docked tool stays put. The page reports them (batonSplit) and gets the
// keyboard's overlap and duration as it starts moving (ws.js __batonKeyboard); the root never pans.
static BOOL _baton_split = NO;
@interface BatonSplitHandler : NSObject <WKScriptMessageHandler>
@end

@implementation BatonSplitHandler
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (message.frameInfo.isMainFrame) _baton_split = [message.body isEqual:@YES];
}
@end

@interface BatonScrollLock : NSObject
@end

@implementation BatonScrollLock
- (void)observeValueForKeyPath:(NSString *)keyPath ofObject:(UIScrollView *)scrollView
                        change:(NSDictionary *)change context:(void *)context {
    if (_baton_split && scrollView.contentOffset.y != 0) scrollView.contentOffset = CGPointMake(scrollView.contentOffset.x, 0);
}
@end

static void baton_split_keyboard(NSNotification *note, WKWebView *wv, BOOL showing) {
    if (!wv.window) return;
    CGFloat overlap = 0;
    CGRect end = [wv convertRect:[note.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue] fromView:nil];
    // iPad: a floating or split keyboard does not reach the bottom and covers nothing to make room for.
    if (showing && CGRectGetMaxY(end) >= CGRectGetMaxY([wv convertRect:wv.window.bounds fromView:wv.window]) - 0.5) {
        overlap = MAX(0, CGRectGetMaxY(wv.bounds) - CGRectGetMinY(end));
    }
    double duration = [note.userInfo[UIKeyboardAnimationDurationUserInfoKey] doubleValue];
    [wv evaluateJavaScript:[NSString stringWithFormat:@"window.__batonKeyboard&&window.__batonKeyboard(%.1f,%.0f)",
        overlap, duration * 1000] completionHandler:nil];
}

// review-prompt.js decides when; iOS decides whether its rating dialog shows (never more than 3 times a year).
@interface BatonReviewHandler : NSObject <WKScriptMessageHandler>
@end

@implementation BatonReviewHandler
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    UIWindowScene *scene = message.webView.window.windowScene;
    if (!message.frameInfo.isMainFrame || !scene) return;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    [SKStoreReviewController requestReviewInScene:scene];
#pragma clang diagnostic pop
}
@end

static void baton_install_appearance_bridge(WKWebView *webview) {
    if (objc_getAssociatedObject(webview, &_baton_appearance_installed_key)) return;
    BatonAppearanceHandler *handler = [BatonAppearanceHandler new];
    [webview.configuration.userContentController addScriptMessageHandler:handler name:@"batonAppearance"];
    [webview.configuration.userContentController addScriptMessageHandler:[BatonComposerHandler new] name:@"batonComposer"];
    [webview.configuration.userContentController addScriptMessageHandler:[BatonSplitHandler new] name:@"batonSplit"];
    [webview.configuration.userContentController addScriptMessageHandler:[BatonLocaleHandler new] name:@"batonLocale"];
    [webview.configuration.userContentController addScriptMessageHandler:[BatonReviewHandler new] name:@"batonReview"];
    BatonScrollLock *lock = [BatonScrollLock new];
    [webview.scrollView addObserver:lock forKeyPath:@"contentOffset" options:0 context:NULL];
    objc_setAssociatedObject(webview.scrollView, &_baton_scroll_lock_key, lock, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    __weak WKWebView *weakWebview = webview;
    [[NSNotificationCenter defaultCenter] addObserverForName:UIKeyboardWillShowNotification object:nil
        queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *note) {
            if (_baton_split) baton_split_keyboard(note, weakWebview, YES);
            else baton_follow_keyboard(note, weakWebview);
        }];
    // A keyboard already up may only report its new height.
    [[NSNotificationCenter defaultCenter] addObserverForName:UIKeyboardWillChangeFrameNotification object:nil
        queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *note) {
            if (!_baton_split) baton_follow_keyboard(note, weakWebview);
        }];
    [[NSNotificationCenter defaultCenter] addObserverForName:UIKeyboardWillHideNotification object:nil
        queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *note) {
            if (_baton_split) baton_split_keyboard(note, weakWebview, NO);
        }];
    objc_setAssociatedObject(webview, &_baton_appearance_installed_key, handler, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    NSString *script = [NSString stringWithFormat:@"window.__BATON_NATIVE_THEME__='%@';%@", baton_preference(),
        baton_system_languages_script()];
    [webview.configuration.userContentController addUserScript:[[WKUserScript alloc]
        initWithSource:script injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    UIColor *background = baton_appearance_color(@"canvas", @"#0d1117");
    webview.backgroundColor = background;
    webview.scrollView.backgroundColor = background;
    [webview evaluateJavaScript:[script stringByAppendingString:
        @"window.dispatchEvent(new Event('baton-native-appearance-ready'));"] completionHandler:nil];
}

// Find the barcode-scanner Swift class. Its runtime name is mangled with the module
// prefix (e.g. "tauri_plugin_barcode_scanner.BarcodeScannerPlugin"), so iterate the
// runtime class list to locate it by suffix.
static Class baton_find_class_by_suffix(const char *suffix) {
    int count = objc_getClassList(NULL, 0);
    if (count <= 0) return NULL;
    Class *classes = (Class *)malloc(sizeof(Class) * count);
    objc_getClassList(classes, count);
    Class found = NULL;
    for (int i = 0; i < count; i++) {
        const char *name = class_getName(classes[i]);
        if (name && strstr(name, suffix)) { found = classes[i]; break; }
    }
    free(classes);
    return found;
}

// Plugin's cancel(_:) is called from a background dispatch queue (Tauri IPC) but
// internally calls UIView.removeFromSuperview, which requires the main thread.
// On iOS 17+, UIKit asserts on this and crashes (NSAssertion / SIGABRT).
// Fix by swizzling cancel(_:) to dispatch to main thread first.
static void baton_install_scanner_cancel_swizzle(void) {
    Class plugin = baton_find_class_by_suffix("BarcodeScannerPlugin");
    if (!plugin) {
        if (_baton_cancel_swizzle_attempts++ < 30) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.5 * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), ^{ baton_install_scanner_cancel_swizzle(); });
        }
        return;
    }
    SEL sel = @selector(cancel:);
    Method m = class_getInstanceMethod(plugin, sel);
    if (!m) return;
    IMP origImp = method_getImplementation(m);
    IMP newImp = imp_implementationWithBlock(^(id self_, id invoke) {
        if ([NSThread isMainThread]) {
            ((void (*)(id, SEL, id))origImp)(self_, sel, invoke);
        } else {
            dispatch_async(dispatch_get_main_queue(), ^{
                ((void (*)(id, SEL, id))origImp)(self_, sel, invoke);
            });
        }
    });
    method_setImplementation(m, newImp);
}

// Inject a native close (×) button when the barcode scanner shows its CameraView.
// We attach the button to the keyWindow (full-screen frame, immune to whatever frame
// CameraView's superview has) and pin it to the window's safeAreaLayoutGuide so it
// reliably appears at the top-right under the Dynamic Island / notch. We then poll
// every 200ms; once the CameraView is gone (scan finished or cancelled), we remove
// the button. Tapping the button evaluates window.__cancelScan() in the webview.
static void baton_install_scan_close_swizzle(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        SEL sel = @selector(didAddSubview:);
        Method orig = class_getInstanceMethod([UIView class], sel);
        IMP origImp = method_getImplementation(orig);
        IMP newImp = imp_implementationWithBlock(^(UIView *self, UIView *subview) {
            ((void (*)(id, SEL, UIView *))origImp)(self, sel, subview);

            // WKWebView is added after the root controller is installed. Keep the
            // startup skeleton above any newly inserted root-view child.
            UIView *startupSkeleton = nil;
            for (UIView *sibling in self.subviews) {
                if (sibling.tag == 0x5EE1) {
                    startupSkeleton = sibling;
                    break;
                }
            }
            if (startupSkeleton && startupSkeleton != subview) {
                [self bringSubviewToFront:startupSkeleton];
            }

            const char *clsName = object_getClassName(subview);
            if (!clsName || strstr(clsName, "CameraView") == NULL) return;

            // Find webview anywhere in the scene to evaluate JS on.
            __block WKWebView *webView = nil;
            for (UIView *sib in self.subviews) {
                if ([sib isKindOfClass:[WKWebView class]]) { webView = (WKWebView *)sib; break; }
            }
            if (!webView) {
                UIView *parent = self.superview;
                while (parent && !webView) {
                    for (UIView *sib in parent.subviews) {
                        if ([sib isKindOfClass:[WKWebView class]]) { webView = (WKWebView *)sib; break; }
                    }
                    parent = parent.superview;
                }
            }
            if (!webView) return;

            // Find the key window (button host).
            __block UIWindow *kw = nil;
            for (UIScene *s in [UIApplication sharedApplication].connectedScenes) {
                if ([s isKindOfClass:[UIWindowScene class]]) {
                    for (UIWindow *w in ((UIWindowScene *)s).windows) {
                        if (w.isKeyWindow) { kw = w; break; }
                    }
                }
                if (kw) break;
            }
            if (!kw) return;

            // Remove any leftover button from previous scan.
            for (UIView *v in [kw.subviews copy]) {
                if (v.tag == 0xC10E) [v removeFromSuperview];
            }

            UIButton *btn = [UIButton buttonWithType:UIButtonTypeSystem];
            btn.tag = 0xC10E;
            btn.translatesAutoresizingMaskIntoConstraints = NO;
            btn.backgroundColor = [UIColor colorWithWhite:0 alpha:0.5];
            btn.tintColor = [UIColor whiteColor];
            // SF Symbol "xmark" is centered by design — avoids the baseline offset
            // that the "×" Unicode glyph (U+00D7) has inside a UIButton.
            UIImageSymbolConfiguration *cfg = [UIImageSymbolConfiguration
                configurationWithPointSize:14 weight:UIImageSymbolWeightSemibold];
            UIImage *icon = [UIImage systemImageNamed:@"xmark" withConfiguration:cfg];
            [btn setImage:icon forState:UIControlStateNormal];
            btn.layer.cornerRadius = 22;

            __weak WKWebView *weakWeb = webView;
            __weak UIView *weakCam = subview;
            __weak UIButton *weakBtn = btn;
            [btn addAction:[UIAction actionWithTitle:@"" image:nil identifier:nil
                                             handler:^(UIAction *action) {
                [weakWeb evaluateJavaScript:@"window.__cancelScan && window.__cancelScan()" completionHandler:nil];
            }] forControlEvents:UIControlEventTouchUpInside];

            [kw addSubview:btn];
            [kw bringSubviewToFront:btn];

            UILayoutGuide *safe = kw.safeAreaLayoutGuide;
            [NSLayoutConstraint activateConstraints:@[
                [btn.topAnchor constraintEqualToAnchor:safe.topAnchor constant:8],
                [btn.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-12],
                [btn.widthAnchor constraintEqualToConstant:44],
                [btn.heightAnchor constraintEqualToConstant:44],
            ]];

            // Poll for cameraView removal — remove button when camera is gone.
            // Intentional retain cycle: tick holds itself via __block; broken by tick=nil on exit.
            __block void (^tick)(void) = nil;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Warc-retain-cycles"
            tick = ^{
                UIView *cam = weakCam;
                UIButton *b = weakBtn;
                if (!b || b.window == nil) { tick = nil; return; }
                if (!cam || cam.superview == nil) {
                    [b removeFromSuperview];
                    tick = nil;
                    return;
                }
                [b.superview bringSubviewToFront:b];
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.2 * NSEC_PER_SEC)),
                               dispatch_get_main_queue(), tick);
            };
#pragma clang diagnostic pop
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.2 * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), tick);
        });
        method_setImplementation(orig, newImp);
    });
}

// Disable iOS keyboard accessory toolbar (the prev/next/done bar above keyboard).
// WKContentView is a private class, so retry until WebKit registers it.
static void baton_install_kb_swizzle(void) {
    _baton_swizzle_attempts++;
    Class WKContentView = NSClassFromString(@"WKContentView");
    if (!WKContentView) {
        if (_baton_swizzle_attempts < 30) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.5 * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), ^{ baton_install_kb_swizzle(); });
        }
        return;
    }

    IMP assistantImp = imp_implementationWithBlock(^UITextInputAssistantItem *(id _self) {
        UITextInputAssistantItem *item = [[UITextInputAssistantItem alloc] init];
        item.leadingBarButtonGroups = @[];
        item.trailingBarButtonGroups = @[];
        return item;
    });
    SEL assistantSel = @selector(inputAssistantItem);
    Method assistantM = class_getInstanceMethod(WKContentView, assistantSel);
    if (assistantM) {
        method_setImplementation(assistantM, assistantImp);
    } else {
        class_addMethod(WKContentView, assistantSel, assistantImp, "@@:");
    }

    IMP accessoryImp = imp_implementationWithBlock(^UIView *(id _self) { return nil; });
    SEL accessorySel = @selector(inputAccessoryView);
    Method accessoryM = class_getInstanceMethod(WKContentView, accessorySel);
    if (accessoryM) {
        method_setImplementation(accessoryM, accessoryImp);
    } else {
        class_addMethod(WKContentView, accessorySel, accessoryImp, "@@:");
    }
}

// iOS 27.1 layout hints for the page: the edge where system bars go vertical (iPhone Duo outer
// display), where that edge's status/camera area ends, and an active fold. A division counts as
// a fold only when it spans the web view; the outer display's camera and status column are
// reserved regions too.
static NSArray *baton_window_regions(UIWindow *window);
typedef struct { NSString *vbar; CGFloat vbarTop; CGFloat vbarMid; NSString *fold; CGRect foldFrame; } BatonLayoutHints;

static BatonLayoutHints baton_layout_hints(WKWebView *wv) {
    BatonLayoutHints h = {@"", 0, 0, @"", CGRectZero};
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 270100
    if (@available(iOS 27.1, *)) {
        BOOL rtl = wv.effectiveUserInterfaceLayoutDirection == UIUserInterfaceLayoutDirectionRightToLeft;
        UIVerticalBarEdge edge = wv.traitCollection.verticalBarEdge;
        if (edge == UIVerticalBarEdgeTrailing) h.vbar = rtl ? @"left" : @"right";
        else if (edge == UIVerticalBarEdgeLeading) h.vbar = rtl ? @"right" : @"left";
        CGSize size = wv.bounds.size;
        CGRect column = CGRectNull;
        for (NSArray *entry in baton_window_regions(wv.window)) {
            BOOL division = [entry[0] boolValue];
            CGRect r = [wv convertRect:[entry[1] CGRectValue] fromView:nil];
            BOOL onBarEdge = [h.vbar isEqual:@"right"] ? CGRectGetMaxX(r) >= size.width - 1
                : [h.vbar isEqual:@"left"] && CGRectGetMinX(r) <= 1;
            if (onBarEdge && CGRectGetHeight(r) < size.height - 1) {
                h.vbarTop = MAX(h.vbarTop, CGRectGetMaxY(r));
                column = CGRectUnion(column, r);
            }
            if (h.fold.length || !division) continue;
            if (CGRectGetHeight(r) >= size.height - 1) h.fold = @"book";
            else if (CGRectGetWidth(r) >= size.width - 1) h.fold = @"tabletop";
            if (h.fold.length) h.foldFrame = r;
        }
        // The status items above it sit 7 pt inside the column's centre (both Duo displays measured).
        UIEdgeInsets insets = wv.window.safeAreaInsets;
        CGFloat width = !CGRectIsNull(column) ? CGRectGetWidth(column)
            : [h.vbar isEqual:@"right"] ? insets.right : insets.left;
        if (h.vbar.length) h.vbarMid = width / 2 + 7;
    }
#endif
    return h;
}

// WebKit bug (Bug 306465, 254868): viewport-fit=cover doesn't extend CSS viewport
// past safe area on some iOS versions. Workaround: negate safeAreaInsets via
// additionalSafeAreaInsets so WebKit calculates viewport = full screen. Then inject
// real inset values as CSS custom properties (--sat/--sab/--sal/--sar) since
// env() becomes 0.
// Only applies when WKContentView height < window height (bug is present).
static void baton_inject_safe_area(WKWebView *wv, UIEdgeInsets sa) {
    if (!wv) return;
    baton_install_appearance_bridge(wv);

    BatonLayoutHints h = baton_layout_hints(wv);
    // Values stored by an earlier launch may belong to another fold posture: page loads use this
    // launch's values (baked in at install) until this launch stores newer ones.
    static NSString *launch;
    if (!launch) launch = [[NSUUID UUID].UUIDString substringToIndex:8];
    NSString *values = [NSString stringWithFormat:@"%.0f,%.0f,%.0f,%.0f,%@,%.0f,%.1f,%@",
        sa.top, sa.bottom, sa.left, sa.right, h.vbar, h.vbarTop, h.vbarMid, launch];

    // Install one reload-safe bootstrap. The immediate update below stores the
    // latest values, and future page loads restore them before first paint
    // without accumulating one WKUserScript per change.
    if (!objc_getAssociatedObject(wv, &_baton_safe_area_script_installed_key)) {
        // Insets read before the window settled would be worse than an earlier launch's values.
        BOOL settled = sa.top > 0 || sa.left > 0 || sa.bottom > 0 || sa.right > 0;
        NSString *baked = settled ? values : @"";
        NSString *bootstrap = [NSString stringWithFormat:
            @"(function(){try{"
             "var v=localStorage.getItem('__baton_safe_area');"
             "var o=v,b='%@';if(b&&(!v||v.split(',')[7]!=='%@'))v=b;"
             "if(!v)return;"
             "var a=v.split(',');"
             // Reserved regions (the rail top) can arrive after the bake: reuse the stored top
             // for the same bar edge.
             "if(a[4]&&a[5]==='0'&&o){var p=o.split(',');if(p[4]===a[4])a[5]=p[5];}"
             "var d=document.documentElement,s=d.style;"
             "s.setProperty('--sat',a[0]+'px');"
             "s.setProperty('--sab',a[1]+'px');"
             "s.setProperty('--sal',a[2]+'px');"
             "s.setProperty('--sar',a[3]+'px');"
             "if(a[4]){s.setProperty('--vbar-top',a[5]+'px');s.setProperty('--vbar-mid',(a[6]||0)+'px');d.setAttribute('data-vbar',a[4]);}"
             "}catch(e){}})()", baked, launch];
        WKUserScript *script = [[WKUserScript alloc]
            initWithSource:bootstrap
            injectionTime:WKUserScriptInjectionTimeAtDocumentStart
            forMainFrameOnly:YES];
        [wv.configuration.userContentController addUserScript:script];
        objc_setAssociatedObject(
            wv, &_baton_safe_area_script_installed_key, @YES,
            OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }

    CGRect f = h.foldFrame;
    NSString *js = [NSString stringWithFormat:
        @"(function(){"
         "var v='%@';"
         "try{localStorage.setItem('__baton_safe_area',v);}catch(e){}"
         "var a=v.split(',');"
         "var d=document.documentElement,s=d.style;"
         "s.setProperty('--sat',a[0]+'px');"
         "s.setProperty('--sab',a[1]+'px');"
         "s.setProperty('--sal',a[2]+'px');"
         "s.setProperty('--sar',a[3]+'px');"
         "s.setProperty('--vbar-top',a[5]+'px');"
         "s.setProperty('--vbar-mid',a[6]+'px');"
         "a[4]?d.setAttribute('data-vbar',a[4]):d.removeAttribute('data-vbar');"
         "[%.1f,%.1f,%.1f,%.1f].forEach(function(n,i){s.setProperty('--fold-'+'xywh'[i],n+'px');});"
         "'%@'?d.setAttribute('data-fold','%@'):d.removeAttribute('data-fold');"
         "})()",
        values, f.origin.x, f.origin.y, f.size.width, f.size.height, h.fold, h.fold];
    [wv evaluateJavaScript:js completionHandler:nil];
}

static void baton_fix_viewport(void) {

    UIWindow *kw = nil;
    for (UIScene *s in [UIApplication sharedApplication].connectedScenes) {
        if ([s isKindOfClass:[UIWindowScene class]]) {
            for (UIWindow *w in ((UIWindowScene *)s).windows) {
                if (w.isKeyWindow) { kw = w; break; }
            }
        }
        if (kw) break;
    }
    if (!kw || !kw.rootViewController) {
        static int retries = 0;
        if (retries++ < 60) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.1 * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), ^{ baton_fix_viewport(); });
        }
        return;
    }

    UIViewController *skeleton = objc_getAssociatedObject(kw, &_baton_skeleton_controller_key);
    if (skeleton) baton_layout_skeleton_content(kw, skeleton);

    UIEdgeInsets sa = kw.safeAreaInsets;
    // Check if bug is present: find WKWebView scrollView contentSize < window height.
    WKWebView *checkWv = nil;
    for (UIView *sub in kw.rootViewController.view.subviews) {
        if ([sub isKindOfClass:[WKWebView class]]) { checkWv = (WKWebView *)sub; break; }
    }
    if (!checkWv) {
        static int retries2 = 0;
        if (retries2++ < 60) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.1 * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), ^{ baton_fix_viewport(); });
        }
        return;
    }
    // Keep the WKWebView root fixed; scrolling belongs to CSS overflow containers.
    checkWv.allowsBackForwardNavigationGestures = NO;
    checkWv.scrollView.scrollEnabled = NO;
    checkWv.scrollView.bounces = NO;
    checkWv.scrollView.alwaysBounceVertical = NO;
    // The iOS 27 SDK blurs content under the status bar; the page draws its own top bar.
    if (@available(iOS 26.0, *)) checkWv.scrollView.topEdgeEffect.hidden = YES;
    baton_observe_page_loads(checkWv);

    CGFloat contentH = checkWv.scrollView.contentSize.height;
    CGFloat windowH = kw.bounds.size.height;
    UIEdgeInsets current = kw.rootViewController.additionalSafeAreaInsets;
    BOOL fixAlreadyActive =
        current.top < 0 || current.left < 0 ||
        current.bottom < 0 || current.right < 0;
    BOOL hasSafeArea =
        sa.top > 0 || sa.left > 0 || sa.bottom > 0 || sa.right > 0;

    // Once the workaround is active, refresh all four edges on every rotation.
    // Otherwise landscape keeps the portrait negative top/bottom values and
    // WebKit can push the title/breadcrumb outside the visible viewport.
    if (fixAlreadyActive || (hasSafeArea && contentH < windowH - 1)) {
        kw.rootViewController.additionalSafeAreaInsets = hasSafeArea
            ? UIEdgeInsetsMake(-sa.top, -sa.left, -sa.bottom, -sa.right)
            : UIEdgeInsetsZero;
    }

    baton_inject_safe_area(checkWv, sa);
}

static void baton_schedule_viewport_refresh(void) {
    // UIKit posts orientation notifications before every safe-area consumer has
    // settled. Refresh immediately and twice after layout to cover both paths.
    baton_fix_viewport();
    dispatch_after(
        dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.12 * NSEC_PER_SEC)),
        dispatch_get_main_queue(), ^{ baton_fix_viewport(); });
    dispatch_after(
        dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.35 * NSEC_PER_SEC)),
        dispatch_get_main_queue(), ^{ baton_fix_viewport(); });
}

// Folding, rotation, Split View and Stage Manager all resize the window or change its insets
// without necessarily changing the device orientation, so a window-sized view reports them.
static BOOL _baton_refresh_pending = NO;
static void baton_request_viewport_refresh(void) {
    if (_baton_refresh_pending) return;
    _baton_refresh_pending = YES;
    dispatch_async(dispatch_get_main_queue(), ^{
        _baton_refresh_pending = NO;
        baton_schedule_viewport_refresh();
    });
}

@interface BatonLayoutSentinel : UIView
@property (nonatomic, readonly) NSArray *regions;
@end
@implementation BatonLayoutSentinel {
    CGSize _size;
}
// Active reserved regions in window coordinates, as [isDivision, rect]. Querying them during
// layout lets UIKit lay this view out again when they change (they also arrive after launch).
- (NSArray *)baton_queryRegions {
    NSMutableArray *found = [NSMutableArray array];
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 270100
    if (@available(iOS 27.1, *)) {
        for (UIViewReservedRegionKind *kind in @[UIViewReservedRegionKind.occlusionRegionKind,
                                                 UIViewReservedRegionKind.divisionRegionKind]) {
            for (UIViewReservedRegion *region in [self reservedRegionsOfKind:kind]) {
                if (!region.isActive) continue;
                [found addObject:@[@([kind isEqual:UIViewReservedRegionKind.divisionRegionKind]),
                                   [NSValue valueWithCGRect:[self convertRect:region.frame toView:nil]]]];
            }
        }
    }
#endif
    return found;
}
- (void)layoutSubviews {
    [super layoutSubviews];
    NSArray *regions = [self baton_queryRegions];
    if (CGSizeEqualToSize(_size, self.bounds.size) && [regions isEqualToArray:_regions ?: @[]]) return;
    _size = self.bounds.size;
    _regions = regions;
    baton_request_viewport_refresh();
}
- (void)safeAreaInsetsDidChange {
    [super safeAreaInsetsDidChange];
    [self setNeedsLayout];
    baton_request_viewport_refresh();
}
- (void)traitCollectionDidChange:(UITraitCollection *)previous {
    [super traitCollectionDidChange:previous];
    [self setNeedsLayout];
    baton_request_viewport_refresh();
}
@end

static char _baton_sentinel_key;
static void baton_install_layout_sentinel(UIWindow *window) {
    if (!window || objc_getAssociatedObject(window, &_baton_sentinel_key)) return;
    BatonLayoutSentinel *sentinel = [[BatonLayoutSentinel alloc] initWithFrame:window.bounds];
    sentinel.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    sentinel.userInteractionEnabled = NO;
    [window insertSubview:sentinel atIndex:0];
    objc_setAssociatedObject(window, &_baton_sentinel_key, sentinel, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

static NSArray *baton_window_regions(UIWindow *window) {
    BatonLayoutSentinel *sentinel = window ? objc_getAssociatedObject(window, &_baton_sentinel_key) : nil;
    return sentinel.regions ?: @[];
}

// A value evaluated before the page finished loading is lost with that document, so every load
// gets the current values again (the first launch has nothing in localStorage yet).
@interface BatonPageLoadObserver : NSObject
@end
@implementation BatonPageLoadObserver
- (void)observeValueForKeyPath:(NSString *)keyPath ofObject:(id)object
                        change:(NSDictionary *)change context:(void *)context {
    // A new document starts without a split layout or a focused composer until it reports one.
    if ([(WKWebView *)object isLoading]) _baton_split = _baton_composer_focused = NO;
    else baton_request_viewport_refresh();
}
@end

static void baton_observe_page_loads(WKWebView *wv) {
    if (objc_getAssociatedObject(wv, &_baton_page_load_observer_key)) return;
    BatonPageLoadObserver *observer = [BatonPageLoadObserver new];
    [wv addObserver:observer forKeyPath:@"loading" options:0 context:NULL];
    objc_setAssociatedObject(wv, &_baton_page_load_observer_key, observer, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

static void baton_install_viewport_refresh_observers(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidBecomeActiveNotification
                                                          object:nil
                                                           queue:[NSOperationQueue mainQueue]
                                                      usingBlock:^(__unused NSNotification *note) {
            baton_schedule_viewport_refresh();
        }];
    });
}

// Native skeleton overlay: keep the LaunchScreen view above the app's root view
// until the Web skeleton or cached content has completed layout.
static WKWebView *baton_find_webview_in_view(UIView *view) {
    if (!view) return nil;
    if ([view isKindOfClass:[WKWebView class]]) return (WKWebView *)view;
    for (UIView *subview in view.subviews) {
        WKWebView *found = baton_find_webview_in_view(subview);
        if (found) return found;
    }
    return nil;
}

static void baton_find_webview(UIWindow *kw, void (^cb)(WKWebView *)) {
    cb(kw.rootViewController
        ? baton_find_webview_in_view(kw.rootViewController.view)
        : nil);
}

static CGFloat baton_window_top_inset(UIWindow *window) {
    CGFloat top = window.safeAreaInsets.top;
    if (top <= 0 && window.rootViewController) {
        top = window.rootViewController.view.safeAreaInsets.top;
    }
    if (top <= 0 && window.windowScene.statusBarManager) {
        top = CGRectGetHeight(window.windowScene.statusBarManager.statusBarFrame);
    }
    return MAX(0, top);
}

// A foldable (vertical system bars, or a hinge even while flat) lays Home out unlike the phone-portrait
// LaunchScreen; its cover is plain canvas, so the page's own skeleton shows first.
static BOOL baton_is_foldable(UIWindow *window) {
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 270100
    if (@available(iOS 27.1, *)) {
        if (window.traitCollection.verticalBarEdge != UIVerticalBarEdgeUnspecified) return YES;
        return [window reservedRegionsOfKind:UIViewReservedRegionKind.divisionRegionKind
                                     options:UIViewReservedRegionQueryOptionsIncludeInactive].count > 0;
    }
#endif
    return NO;
}

static void baton_layout_skeleton_content(
    UIWindow *window, UIViewController *containerController) {
    UIView *container = containerController.view;
    UIViewController *launchController =
        containerController.childViewControllers.firstObject;
    if (!container || !launchController) return;

    BOOL plain = baton_is_foldable(window);
    launchController.view.hidden = plain;
    container.backgroundColor = plain ? baton_appearance_color(@"canvas", @"#0d1117")
                                      : baton_appearance_color(@"surface", @"#161b22");

    CGFloat top = baton_window_top_inset(window);
    CGRect bounds = container.bounds;
    launchController.view.frame = CGRectMake(
        0, top, CGRectGetWidth(bounds), MAX(0, CGRectGetHeight(bounds) - top));
}

static void baton_attach_skeleton_overlay(UIWindow *kw) {
    if (!kw || !kw.rootViewController) return;
    baton_apply_appearance(kw);
    UIViewController *hostController = kw.rootViewController;
    UIView *hostView = hostController.view;
    UIViewController *existing = objc_getAssociatedObject(
        kw, &_baton_skeleton_controller_key);
    if (existing) {
        UIView *existingView = existing.view;
        if (existing.parentViewController != hostController) {
            [existing willMoveToParentViewController:nil];
            [existingView removeFromSuperview];
            [existing removeFromParentViewController];
            [hostController addChildViewController:existing];
            [hostView addSubview:existingView];
            [existing didMoveToParentViewController:hostController];
        }
        existingView.frame = hostView.bounds;
        baton_layout_skeleton_content(kw, existing);
        [hostView bringSubviewToFront:existingView];
        return;
    }
    if (objc_getAssociatedObject(kw, &_baton_skeleton_installed_key)) {
        return;
    }

    // Reuse the LaunchScreen storyboard so the system launch snapshot and the
    // first app-owned frame have identical geometry.
    UIViewController *launchController = nil;
    @try {
        UIStoryboard *sb = [UIStoryboard storyboardWithName:@"LaunchScreen" bundle:nil];
        launchController = [sb instantiateInitialViewController];
    } @catch (__unused NSException *e) {}
    if (!launchController || !launchController.view) return;

    UIViewController *skeletonController = [UIViewController new];
    UIView *skel = [[UIView alloc] initWithFrame:hostView.bounds];
    skel.backgroundColor = baton_appearance_color(@"surface", @"#161b22");
    skel.autoresizingMask =
        UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    skeletonController.view = skel;

    UIView *launchView = launchController.view;
    launchView.autoresizingMask =
        UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    [skeletonController addChildViewController:launchController];
    [skel addSubview:launchView];
    [launchController didMoveToParentViewController:skeletonController];
    baton_layout_skeleton_content(kw, skeletonController);

    [hostController addChildViewController:skeletonController];
    [hostView addSubview:skel];
    [skeletonController didMoveToParentViewController:hostController];
    [hostView bringSubviewToFront:skel];

    objc_setAssociatedObject(kw, &_baton_skeleton_installed_key, @YES,
                             OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    objc_setAssociatedObject(kw, &_baton_skeleton_controller_key,
                             skeletonController,
                             OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    skel.tag = 0x5EE1;

    // Keep the overlay even before WKWebView exists. This is the cold-start gap
    // that otherwise exposes the root controller's plain background.
    __weak UIViewController *weakSkeletonController = skeletonController;
    __weak UIWindow *weakKw = kw;
    __block int ticks = 0;
    __block void (^poll)(void) = nil;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Warc-retain-cycles"
    poll = ^{
        UIViewController *controller = weakSkeletonController;
        UIView *cover = controller.view;
        if (!controller || !cover.superview) { poll = nil; return; }
        ticks++;
        BOOL timedOut = ticks > 750; // ~15s hard cap (20ms * 750)
        baton_find_webview(weakKw, ^(WKWebView *wv) {
            void (^removeOverlay)(void) = ^{
                // The native and Web skeletons are pixel-aligned. A direct
                // removal avoids cross-fading two different shimmer phases.
                [controller willMoveToParentViewController:nil];
                [cover removeFromSuperview];
                [controller removeFromParentViewController];
                objc_setAssociatedObject(weakKw, &_baton_skeleton_controller_key,
                                         nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
                poll = nil;
            };
            if (timedOut) { removeOverlay(); return; }
            if (!wv) {
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.02 * NSEC_PER_SEC)),
                               dispatch_get_main_queue(), ^{ if (poll) poll(); });
                return;
            }
            [wv evaluateJavaScript:@"window.__skelReady?1:0" completionHandler:^(id result, __unused NSError *err) {
                if ([result respondsToSelector:@selector(intValue)] && [result intValue] == 1) {
                    removeOverlay();
                } else {
                    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.02 * NSEC_PER_SEC)),
                                   dispatch_get_main_queue(), ^{ if (poll) poll(); });
                }
            }];
        });
    };
#pragma clang diagnostic pop
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.02 * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), poll);
}

static BOOL baton_is_main_window(UIWindow *window) {
    return window && window.windowLevel == UIWindowLevelNormal;
}

// iOS 27 SDK apps must use the scene life cycle. With one scene (no second window on iPad or
// iPhone Duo) Tao keeps its single-window path, which creates its window in didFinishLaunching.
// A window created before its scene exists never follows the scene's rotation or size, so Tao's
// launch runs once the scene connects and the window joins the scene before it gets its root.
static IMP _baton_tao_launch;
static NSDictionary *_baton_launch_options;

static void baton_defer_tao_launch(void) {
    Method method = class_getInstanceMethod([UIApplication class], @selector(setDelegate:));
    IMP original = method_getImplementation(method);
    method_setImplementation(method, imp_implementationWithBlock(^(UIApplication *app, id delegate) {
        static dispatch_once_t once;
        dispatch_once(&once, ^{
            Method launch = class_getInstanceMethod([delegate class], @selector(application:didFinishLaunchingWithOptions:));
            if (!launch) return;
            _baton_tao_launch = method_getImplementation(launch);
            method_setImplementation(launch, imp_implementationWithBlock(^BOOL(id d, UIApplication *a, NSDictionary *options) {
                _baton_launch_options = options;
                return YES;
            }));
        });
        ((void (*)(id, SEL, id))original)(app, @selector(setDelegate:), delegate);
    }));
}

// Tao's window, kept so a scene the system reconnects after discarding it in the background
// gets the same window back.
static UIWindow *_baton_main_window;

static void baton_adopt_window(UIWindow *window) {
    if (!_baton_main_window) _baton_main_window = window;
    if (window.windowScene) return;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if ([scene isKindOfClass:[UIWindowScene class]]) {
            window.windowScene = (UIWindowScene *)scene;
            return;
        }
    }
}

@interface BatonSceneDelegate : UIResponder <UIWindowSceneDelegate>
@end

@implementation BatonSceneDelegate
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session
      options:(UISceneConnectionOptions *)options {
    IMP launch = _baton_tao_launch;
    if (!launch) {
        _baton_main_window.windowScene = (UIWindowScene *)scene;
        [_baton_main_window makeKeyAndVisible];
        return;
    }
    _baton_tao_launch = NULL;
    UIApplication *app = UIApplication.sharedApplication;
    ((BOOL (*)(id, SEL, id, id))launch)(app.delegate, @selector(application:didFinishLaunchingWithOptions:),
                                        app, _baton_launch_options);
    _baton_launch_options = nil;
    // The push plugin sets the notification delegate during Tao's launch, after UIKit's launch
    // finished: hand it the tap that opened the app (it ignores one it already handled).
    UNNotificationResponse *response = options.notificationResponse;
    id<UNUserNotificationCenterDelegate> center = UNUserNotificationCenter.currentNotificationCenter.delegate;
    SEL tap = @selector(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:);
    if (response && [center respondsToSelector:tap]) {
        [center userNotificationCenter:UNUserNotificationCenter.currentNotificationCenter
            didReceiveNotificationResponse:response withCompletionHandler:^{}];
    }
}

// Tao's suspend/resume events come from these app-delegate callbacks, which scenes replace.
- (void)baton_forward:(SEL)selector {
    UIApplication *app = UIApplication.sharedApplication;
    if ([app.delegate respondsToSelector:selector]) {
        ((void (*)(id, SEL, id))objc_msgSend)(app.delegate, selector, app);
    }
}
- (void)sceneWillResignActive:(UIScene *)scene { [self baton_forward:@selector(applicationWillResignActive:)]; }
- (void)sceneWillEnterForeground:(UIScene *)scene { [self baton_forward:@selector(applicationWillEnterForeground:)]; }
- (void)sceneDidEnterBackground:(UIScene *)scene { [self baton_forward:@selector(applicationDidEnterBackground:)]; }
@end

// Install the app-owned skeleton through every UIWindow visibility path used by
// Tao. Tao resets rootViewController during startup, so each reset must also
// bring an existing overlay back above the new root view.
static void baton_install_window_skeleton_swizzle(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        SEL visibleSel = @selector(makeKeyAndVisible);
        Method visibleMethod = class_getInstanceMethod([UIWindow class], visibleSel);
        IMP visibleOriginal = method_getImplementation(visibleMethod);
        IMP visibleReplacement = imp_implementationWithBlock(^(UIWindow *window) {
            if (baton_is_main_window(window)) {
                baton_attach_skeleton_overlay(window);
            }
            ((void (*)(id, SEL))visibleOriginal)(window, visibleSel);
            if (baton_is_main_window(window)) {
                baton_attach_skeleton_overlay(window);
            }
        });
        method_setImplementation(visibleMethod, visibleReplacement);

        SEL hiddenSel = @selector(setHidden:);
        Method hiddenMethod = class_getInstanceMethod([UIWindow class], hiddenSel);
        IMP hiddenOriginal = method_getImplementation(hiddenMethod);
        IMP hiddenReplacement = imp_implementationWithBlock(^(UIWindow *window, BOOL hidden) {
            if (!hidden && baton_is_main_window(window)) {
                baton_attach_skeleton_overlay(window);
            }
            ((void (*)(id, SEL, BOOL))hiddenOriginal)(window, hiddenSel, hidden);
            if (!hidden && baton_is_main_window(window)) {
                baton_attach_skeleton_overlay(window);
            }
        });
        method_setImplementation(hiddenMethod, hiddenReplacement);

        SEL rootSel = @selector(setRootViewController:);
        Method rootMethod = class_getInstanceMethod([UIWindow class], rootSel);
        IMP rootOriginal = method_getImplementation(rootMethod);
        IMP rootReplacement = imp_implementationWithBlock(
            ^(UIWindow *window, UIViewController *controller) {
                if (baton_is_main_window(window)) baton_adopt_window(window);
                ((void (*)(id, SEL, UIViewController *))rootOriginal)(
                    window, rootSel, controller);
                if (baton_is_main_window(window)) {
                    baton_install_layout_sentinel(window);
                    baton_attach_skeleton_overlay(window);
                }
            });
        method_setImplementation(rootMethod, rootReplacement);

        [[NSNotificationCenter defaultCenter]
            addObserverForName:UIWindowDidBecomeVisibleNotification
                        object:nil
                         queue:[NSOperationQueue mainQueue]
                    usingBlock:^(NSNotification *note) {
                        UIWindow *window = [note.object isKindOfClass:[UIWindow class]]
                            ? (UIWindow *)note.object
                            : nil;
                        if (baton_is_main_window(window)) {
                            baton_attach_skeleton_overlay(window);
                        }
                    }];
    });
}

static UIWindow *baton_find_key_window(void) {
    UIApplication *app = [UIApplication sharedApplication];
    for (UIScene *scene in app.connectedScenes) {
        if (![scene isKindOfClass:[UIWindowScene class]]) continue;
        for (UIWindow *window in ((UIWindowScene *)scene).windows) {
            if (window.isKeyWindow) return window;
        }
    }
    for (UIWindow *window in app.windows) {
        if (window.isKeyWindow) return window;
    }
    for (UIWindow *window in app.windows) {
        if (baton_is_main_window(window) && !window.hidden) return window;
    }
    return nil;
}

static void baton_install_skeleton_overlay(void) {
    UIWindow *kw = baton_find_key_window();
    if (!kw) {
        static int retries = 0;
        if (retries++ < 750) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.02 * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), ^{ baton_install_skeleton_overlay(); });
        }
        return;
    }
    baton_attach_skeleton_overlay(kw);
}

int main(int argc, char * argv[]) {
	[WKWebView class]; // force-load WebKit framework
	baton_defer_tao_launch();
	baton_install_window_skeleton_swizzle();
	baton_install_scan_close_swizzle();
	dispatch_async(dispatch_get_main_queue(), ^{ baton_install_skeleton_overlay(); });
	dispatch_async(dispatch_get_main_queue(), ^{ baton_install_kb_swizzle(); });
	dispatch_async(dispatch_get_main_queue(), ^{ baton_install_scanner_cancel_swizzle(); });
	dispatch_async(dispatch_get_main_queue(), ^{ baton_install_viewport_refresh_observers(); });
	dispatch_async(dispatch_get_main_queue(), ^{ baton_fix_viewport(); });
	// The system writes or refreshes the launch snapshots during the first seconds after launch.
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(3 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{ baton_sync_launch_snapshots(); });
	ffi::start_app();
	return 0;
}
