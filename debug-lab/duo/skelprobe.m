// Lab-only dylib: logs "SKELLAB <epoch>" when the native skeleton overlay (tag 0x5EE1) / WKWebView / page state changes
// during the first 12 s, and runs "js:<code>" written to $SKEL_CMD.
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#include <sys/time.h>
#import <objc/runtime.h>
static double now(void) { struct timeval t; gettimeofday(&t, 0); return t.tv_sec + t.tv_usec / 1e6; }
#define LOG(fmt, ...) NSLog(@"SKELLAB %.3f " fmt, now(), ##__VA_ARGS__)
static WKWebView *find_wv(UIView *v) {
    if ([v isKindOfClass:WKWebView.class]) return (WKWebView *)v;
    for (UIView *s in v.subviews) { WKWebView *w = find_wv(s); if (w) return w; }
    return nil;
}
static WKWebView *wv0(UIWindow **win) {
    for (UIScene *sc in UIApplication.sharedApplication.connectedScenes) {
        if (![sc isKindOfClass:UIWindowScene.class]) continue;
        for (UIWindow *w in ((UIWindowScene *)sc).windows) { WKWebView *v = find_wv(w); if (win) *win = w; if (v) return v; }
    }
    return nil;
}
static NSString *const JS = @"(function(){var d=document.documentElement;return ['ready='+(window.__skelReady?1:0),'skel='+document.querySelectorAll('.skeleton-card').length,"
  "'cards='+document.querySelectorAll('.active-card:not(.skeleton-card)').length,'recent='+document.querySelectorAll('.recent-session:not(:has(.skel))').length,"
  "'vbar='+(d.dataset.vbar||''),'vw='+innerWidth+'x'+innerHeight,'hash='+location.hash.slice(0,24),'msgs='+document.querySelectorAll('.message').length].join(' ')})()";
static IMP origAdd, origLoad;
static void hAdd(id self, SEL c, WKUserScript *u) {
    NSString *src = u.source; NSRange r = [src rangeOfString:@"var b='"];
    LOG(@"addUserScript len=%lu safearea=%d %@", (unsigned long)src.length, [src containsString:@"__baton_safe_area"],
        r.location != NSNotFound ? [src substringWithRange:NSMakeRange(r.location, MIN((NSUInteger)110, src.length - r.location))] : @"");
    ((void (*)(id, SEL, id))origAdd)(self, c, u);
}
static id hLoad(id self, SEL c, NSURLRequest *q) { LOG(@"loadRequest %@", q.URL.absoluteString); return ((id (*)(id, SEL, id))origLoad)(self, c, q); }
static void hook(Class k, SEL s, IMP n, IMP *o) { Method m = class_getInstanceMethod(k, s); if (m) *o = method_setImplementation(m, n); }
__attribute__((constructor)) static void skel_init(void) {
    LOG(@"init");
    hook(WKUserContentController.class, @selector(addUserScript:), (IMP)hAdd, &origAdd);
    hook(WKWebView.class, @selector(loadRequest:), (IMP)hLoad, &origLoad);
    __block double lastOrigin = 0; __block NSUInteger seenP = 0;
    __block NSString *lastN = @"", *lastJ = @"";
    __block int ticks = 0;
    NSString *cmd = NSProcessInfo.processInfo.environment[@"SKEL_CMD"];
    dispatch_source_t t = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(t, DISPATCH_TIME_NOW, 16 * NSEC_PER_MSEC, 2 * NSEC_PER_MSEC);
    dispatch_source_set_event_handler(t, ^{
        ticks++;
        UIWindow *w = nil; WKWebView *wv = wv0(&w);
        if (!w) for (UIScene *sc in UIApplication.sharedApplication.connectedScenes)
            if ([sc isKindOfClass:UIWindowScene.class]) w = ((UIWindowScene *)sc).windows.firstObject;
        NSString *n = [NSString stringWithFormat:@"win=%@ overlay=%d wv=%d safe=%@", w ? NSStringFromCGSize(w.bounds.size) : @"-",
            [w viewWithTag:0x5EE1] != nil, wv != nil, w ? NSStringFromUIEdgeInsets(w.safeAreaInsets) : @"-"];
        if (![n isEqualToString:lastN]) { lastN = n; LOG(@"native %@", n); }
        if (wv && ticks <= 1250 && ticks % 3 == 0)
            [wv evaluateJavaScript:@"JSON.stringify({o:performance.timeOrigin,p:window.__p||[]})" completionHandler:^(id r, NSError *e) {
                if (![r isKindOfClass:NSString.class]) return;
                NSDictionary *j = [NSJSONSerialization JSONObjectWithData:[r dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
                double o = [j[@"o"] doubleValue]; NSArray *p = j[@"p"];
                if (o != lastOrigin) { lastOrigin = o; seenP = 0; LOG(@"webdoc origin=%.3f", o / 1000); }
                for (NSUInteger i = seenP; i < p.count; i++) LOG(@"webprobe %@", p[i]);
                seenP = MAX(seenP, p.count);
            }];
        if (wv && ticks <= 1250 && ticks % 3 == 0)
            [wv evaluateJavaScript:JS completionHandler:^(id r, NSError *e) {
                NSString *s = [r isKindOfClass:NSString.class] ? r : @"err";
                if (![s isEqualToString:lastJ]) { lastJ = s; LOG(@"page %@", s); }
            }];
        NSString *c = cmd ? [NSString stringWithContentsOfFile:cmd encoding:NSUTF8StringEncoding error:nil] : nil;
        if (c.length) {
            [NSFileManager.defaultManager removeItemAtPath:cmd error:nil];
            if ([c hasPrefix:@"js:"]) {
                LOG(@"cmd %@", c);
                [wv evaluateJavaScript:[c substringFromIndex:3] completionHandler:^(id r, NSError *e) { LOG(@"cmd-result %@ %@", r, e.localizedDescription); }];
            }
        }
    });
    dispatch_resume(t);
    static dispatch_source_t keep; keep = t;
}
