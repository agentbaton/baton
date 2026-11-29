// Lab-only dylib (DYLD_INSERT_LIBRARIES): rotation scroll probe + the single-scene candidate from debug/duo-scenes.
// Logs "ROTLAB" lines: native window/webview/scrollView geometry and #content scroll state + the scroll/resize/touch
// events since the last dump. Dumps on every orientation change (+0.1/0.6/1.5/3 s) and on "dump <tag>" in $ROTLAB_CMD.
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#import <objc/message.h>

#define LOG(fmt, ...) NSLog(@"ROTLAB " fmt, ##__VA_ARGS__)

static NSHashTable<UIWindow *> *sceneless;

static WKWebView *find_wv(UIView *v) {
    if ([v isKindOfClass:WKWebView.class]) return (WKWebView *)v;
    for (UIView *s in v.subviews) { WKWebView *w = find_wv(s); if (w) return w; }
    return nil;
}

static NSString *const JS = @"(function(){var c=document.getElementById('content');var b=document.getElementById('scroll-bottom-btn');var vv=visualViewport;"
    "if(!window.__rot){window.__rot=[];var rec=function(e){var c=document.getElementById('content');var t=e.target;"
    "window.__rot.push([Math.round(performance.now()),e.type,t===c?'content':(t&&(t.id||t.nodeName))||'win',c?Math.round(c.scrollTop):-1,c?c.scrollHeight:-1,c?c.clientHeight:-1,innerWidth,innerHeight,Math.round(vv.height)]);"
    "if(window.__rot.length>300)window.__rot.shift();};"
    "document.addEventListener('scroll',rec,true);window.addEventListener('resize',rec);vv.addEventListener('resize',rec);window.addEventListener('orientationchange',rec);"
    "['touchstart','touchmove','pointerdown','wheel'].forEach(function(n){document.addEventListener(n,rec,true);});}"
    "return JSON.stringify({t:Math.round(performance.now()),hash:location.hash.slice(0,12),iw:innerWidth,ih:innerHeight,vv:[vv.width,vv.height,vv.offsetTop],"
    "st:c&&Math.round(c.scrollTop),sh:c&&c.scrollHeight,ch:c&&c.clientHeight,gap:c&&Math.round(c.scrollHeight-c.clientHeight-c.scrollTop),"
    "btn:b&&b.className,body:[document.body.style.top,document.body.style.height,document.body.style.transform],ev:window.__rot.splice(0)});})()";

static void dump(NSString *tag) {
    for (UIScene *sc in UIApplication.sharedApplication.connectedScenes) {
        if (![sc isKindOfClass:UIWindowScene.class]) continue;
        for (UIWindow *w in ((UIWindowScene *)sc).windows) {
            WKWebView *wv = find_wv(w);
            if (!wv) continue;
            UIScrollView *sv = wv.scrollView;
            LOG(@"%@ native orient=%ld win=%@ safe=%@ addl=%@ wv=%@ wvsafe=%@ cs=%@ off=%@ inset=%@ adj=%@", tag,
                (long)((UIWindowScene *)sc).effectiveGeometry.interfaceOrientation, NSStringFromCGRect(w.bounds),
                NSStringFromUIEdgeInsets(w.safeAreaInsets), NSStringFromUIEdgeInsets(w.rootViewController.additionalSafeAreaInsets),
                NSStringFromCGRect(wv.frame), NSStringFromUIEdgeInsets(wv.safeAreaInsets), NSStringFromCGSize(sv.contentSize),
                NSStringFromCGPoint(sv.contentOffset), NSStringFromUIEdgeInsets(sv.contentInset), NSStringFromUIEdgeInsets(sv.adjustedContentInset));
            [wv evaluateJavaScript:JS completionHandler:^(id r, NSError *e) {
                NSString *s = [r isKindOfClass:NSString.class] ? r : [NSString stringWithFormat:@"err %@", e.localizedDescription];
                for (NSUInteger i = 0; i < s.length; i += 700)
                    LOG(@"%@ js[%lu] %@", tag, (unsigned long)(i / 700), [s substringWithRange:NSMakeRange(i, MIN(700, s.length - i))]);
            }];
        }
    }
}

// Single-scene candidate (copied from debug/duo-scenes lab.m): adopt Tao's window, forward lifecycle to its AppDelegate.
@interface BatonSceneDelegate : UIResponder <UIWindowSceneDelegate>
@end
@implementation BatonSceneDelegate
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
    LOG(@"BatonSceneDelegate willConnect sceneless=%lu", (unsigned long)sceneless.count);
    for (UIWindow *w in sceneless.allObjects) { w.windowScene = (UIWindowScene *)scene; [w makeKeyAndVisible]; }
    [sceneless removeAllObjects];
}
- (void)forward:(SEL)sel {
    id d = UIApplication.sharedApplication.delegate;
    if ([d respondsToSelector:sel]) ((void (*)(id, SEL, id))objc_msgSend)(d, sel, UIApplication.sharedApplication);
}
- (void)sceneWillResignActive:(UIScene *)s { [self forward:@selector(applicationWillResignActive:)]; }
- (void)sceneWillEnterForeground:(UIScene *)s { [self forward:@selector(applicationWillEnterForeground:)]; }
- (void)sceneDidEnterBackground:(UIScene *)s { [self forward:@selector(applicationDidEnterBackground:)]; }
@end

__attribute__((constructor)) static void rot_init(void) {
    sceneless = [NSHashTable weakObjectsHashTable];
    Method m = class_getInstanceMethod(UIWindow.class, @selector(setRootViewController:));
    IMP orig = method_getImplementation(m);
    method_setImplementation(m, imp_implementationWithBlock(^(UIWindow *w, UIViewController *c) {
        ((void (*)(id, SEL, id))orig)(w, @selector(setRootViewController:), c);
        if (!w.windowScene) [sceneless addObject:w];
    }));
    __block int n = 0;
    [NSNotificationCenter.defaultCenter addObserverForName:UIDeviceOrientationDidChangeNotification object:nil
        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        int k = ++n;
        LOG(@"orientation-change #%d device=%ld", k, (long)UIDevice.currentDevice.orientation);
        for (NSNumber *d in @[@0.1, @0.6, @1.5, @3.0])
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(d.doubleValue * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                dump([NSString stringWithFormat:@"rot%d+%.1f", k, d.doubleValue]);
            });
    }];
    NSString *cmd = NSProcessInfo.processInfo.environment[@"ROTLAB_CMD"];
    dispatch_source_t t = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(t, dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), 100 * NSEC_PER_MSEC, 20 * NSEC_PER_MSEC);
    dispatch_source_set_event_handler(t, ^{
        static BOOL armed = NO;
        if (!armed) { armed = YES; dump(@"arm"); }
        NSString *c = cmd ? [NSString stringWithContentsOfFile:cmd encoding:NSUTF8StringEncoding error:nil] : nil;
        if (!c.length) return;
        [NSFileManager.defaultManager removeItemAtPath:cmd error:nil];
        dump([c stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]);
    });
    dispatch_resume(t);
    objc_setAssociatedObject(NSProcessInfo.processInfo, "rot", t, OBJC_ASSOCIATION_RETAIN);
    LOG(@"loaded");
}
