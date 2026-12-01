// Lab-only dylib (DYLD_INSERT_LIBRARIES): verification probe. Logs "ROTLAB" lines: native window/webview geometry,
// skeleton overlay, scene state, and the page's #content scroll state, data-* hints, --sa* values, __skelReady,
// plus the scroll/resize/touch events since the last dump. Dumps every 0.5 s for the first 15 s, on every orientation
// change (+0.1/0.6/1.5/3 s) and on "<tag>" in $ROTLAB_CMD ("request" asks for a second scene instead).
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

#define LOG(fmt, ...) NSLog(@"ROTLAB " fmt, ##__VA_ARGS__)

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
    "var de=document.documentElement,tb=document.querySelector('.top-bar');"
    "return JSON.stringify({t:Math.round(performance.now()),ready:!!window.__skelReady,path:location.pathname+location.hash.slice(0,10),"
    "ds:Object.assign({},de.dataset),sa:['--sat','--sab','--sal','--sar','--vbar-top'].map(function(k){return de.style.getPropertyValue(k)||'-';}),"
    "tbTop:tb?Math.round(tb.getBoundingClientRect().top):null,tbPad:tb?getComputedStyle(tb).paddingTop:null,iw:innerWidth,ih:innerHeight,vv:[vv.width,vv.height,vv.offsetTop],"
    "st:c&&Math.round(c.scrollTop),sh:c&&c.scrollHeight,ch:c&&c.clientHeight,gap:c&&Math.round(c.scrollHeight-c.clientHeight-c.scrollTop),"
    "btn:b&&b.className,ev:window.__rot.splice(0)});})()";

static void dump(NSString *tag) {
    UIApplication *app = UIApplication.sharedApplication;
    for (UIScene *sc in app.connectedScenes) {
        if (![sc isKindOfClass:UIWindowScene.class]) continue;
        for (UIWindow *w in ((UIWindowScene *)sc).windows) {
            WKWebView *wv = find_wv(w);
            if (!wv) continue;
            UIScrollView *sv = wv.scrollView;
            BOOL edge = NO;
            if (@available(iOS 26.0, *)) edge = !sv.topEdgeEffect.hidden;
            LOG(@"%@ native skel=%d multi=%d scenes=%lu state=%ld orient=%ld win=%@ safe=%@ addl=%@ wv=%@ wvsafe=%@ cs=%@ off=%@ topEdge=%d",
                tag, [w viewWithTag:0x5EE1] != nil, app.supportsMultipleScenes, (unsigned long)app.connectedScenes.count,
                (long)sc.activationState, (long)((UIWindowScene *)sc).effectiveGeometry.interfaceOrientation, NSStringFromCGRect(w.bounds),
                NSStringFromUIEdgeInsets(w.safeAreaInsets), NSStringFromUIEdgeInsets(w.rootViewController.additionalSafeAreaInsets),
                NSStringFromCGRect(wv.frame), NSStringFromUIEdgeInsets(wv.safeAreaInsets), NSStringFromCGSize(sv.contentSize),
                NSStringFromCGPoint(sv.contentOffset), edge);
            // Reserved regions per view, only with ROTLAB_REGIONS=1 (querying them may change what the app sees).
            if (NSProcessInfo.processInfo.environment[@"ROTLAB_REGIONS"].boolValue) if (@available(iOS 27.1, *)) {
                for (UIView *v in @[wv, w.rootViewController.view ?: w, w]) {
                    NSMutableString *r = [NSMutableString string];
                    for (UIViewReservedRegionKind *k in @[UIViewReservedRegionKind.occlusionRegionKind, UIViewReservedRegionKind.divisionRegionKind])
                        for (NSNumber *opt in @[@0, @(UIViewReservedRegionQueryOptionsIncludeInactive)])
                            for (UIViewReservedRegion *g in [v reservedRegionsOfKind:k options:opt.unsignedIntegerValue])
                                [r appendFormat:@"%@%@ %@ active=%d; ", k == UIViewReservedRegionKind.occlusionRegionKind ? @"occ" : @"div",
                                    opt.integerValue ? @"(+inactive)" : @"", NSStringFromCGRect(g.frame), g.isActive];
                    LOG(@"%@ regions %@ vbar=%ld %@", tag, NSStringFromClass(v.class), (long)v.traitCollection.verticalBarEdge, r);
                }
            }
            [wv evaluateJavaScript:JS completionHandler:^(id r, NSError *e) {
                NSString *s = [r isKindOfClass:NSString.class] ? r : [NSString stringWithFormat:@"err %@", e.localizedDescription];
                for (NSUInteger i = 0; i < s.length; i += 700)
                    LOG(@"%@ js[%lu] %@", tag, (unsigned long)(i / 700), [s substringWithRange:NSMakeRange(i, MIN(700, s.length - i))]);
            }];
        }
    }
}

static void request_second(void) {
    UIApplication *app = UIApplication.sharedApplication;
    LOG(@"request second scene multi=%d scenes=%lu open=%lu", app.supportsMultipleScenes, (unsigned long)app.connectedScenes.count,
        (unsigned long)app.openSessions.count);
    [app activateSceneSessionForRequest:[UISceneSessionActivationRequest request]
                           errorHandler:^(NSError *e) { LOG(@"request error %@", e); }];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        LOG(@"after request scenes=%lu open=%lu", (unsigned long)app.connectedScenes.count, (unsigned long)app.openSessions.count);
    });
}

// Lab fallbacks for a window that keeps portrait safe areas in landscape: re-set its root view controller,
// or ask UIKit to re-evaluate the supported orientations.
static void fallback(NSString *how) {
    for (UIScene *sc in UIApplication.sharedApplication.connectedScenes) {
        if (![sc isKindOfClass:UIWindowScene.class]) continue;
        for (UIWindow *w in ((UIWindowScene *)sc).windows) {
            if (!find_wv(w)) continue;
            if ([how isEqualToString:@"reroot"]) {
                UIViewController *c = w.rootViewController;
                w.rootViewController = nil;
                w.rootViewController = c;
            } else {
                [UIViewController attemptRotationToDeviceOrientation];
                if (@available(iOS 16.0, *)) [w.rootViewController setNeedsUpdateOfSupportedInterfaceOrientations];
            }
            LOG(@"fallback %@ done safe=%@", how, NSStringFromUIEdgeInsets(w.safeAreaInsets));
        }
    }
}

static WKWebView *main_wv(void) {
    for (UIScene *sc in UIApplication.sharedApplication.connectedScenes)
        if ([sc isKindOfClass:UIWindowScene.class])
            for (UIWindow *w in ((UIWindowScene *)sc).windows) { WKWebView *wv = find_wv(w); if (wv) return wv; }
    return nil;
}

static void eval_js(NSString *code) {
    [main_wv() evaluateJavaScript:code completionHandler:^(id r, NSError *e) {
        LOG(@"js-eval %@ -> %@ %@", [code substringToIndex:MIN(80, code.length)], r ?: @"", e ? e.localizedDescription : @"");
    }];
}

// Compact layout sample: composer, docked panel, terminal, visual viewport, #content gap, body offsets, focus, fold.
static NSString *const TJS = @"(function(){var r=function(s){var e=typeof s==='string'?document.querySelector(s):s;if(!e)return null;var b=e.getBoundingClientRect();"
    "return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)];};"
    "var c=document.getElementById('content'),vv=visualViewport,ae=document.activeElement,"
    "p=document.querySelector('body.side-dock #projectFilesPage:not([hidden]), body.side-dock #projectTerminalPage, body.side-dock #gitStatusPage:not([hidden])');"
    "return JSON.stringify({t:Math.round(performance.now()),bar:r('#input-bar'),inp:r('#msg-input'),panel:p?[p.id].concat(r(p)):null,"
    "term:r('#projectTerminalPage .xterm-screen'),kbar:r('[aria-label=\"Terminal keys\"]'),vv:[Math.round(vv.width),Math.round(vv.height),Math.round(vv.offsetTop),Math.round(vv.offsetLeft)],"
    "iw:innerWidth,ih:innerHeight,gap:c?Math.round(c.scrollHeight-c.clientHeight-c.scrollTop):null,"
    "body:[document.body.style.top,document.body.style.height,document.body.style.transform],cls:document.body.className.slice(0,90),"
    "ae:ae?String(ae.id||ae.className||ae.nodeName).slice(0,30):null,fold:document.documentElement.dataset.fold||'',vbar:document.documentElement.dataset.vbar||''});})()";

static void trace_for(NSInteger secs) {
    __block NSInteger left = MAX(1, secs) * 10;
    dispatch_source_t t = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(t, DISPATCH_TIME_NOW, 100 * NSEC_PER_MSEC, 10 * NSEC_PER_MSEC);
    __block dispatch_source_t keep = t;
    dispatch_source_set_event_handler(t, ^{
        if (left-- <= 0) { dispatch_source_cancel(keep); keep = nil; return; }
        WKWebView *wv = main_wv();
        UIColor *bg = wv.backgroundColor ?: UIColor.clearColor; CGFloat r = 0, g = 0, b = 0, al = 0; [bg getRed:&r green:&g blue:&b alpha:&al];
        LOG(@"wsize win=%@ wv=%@ scene=%ld bg=#%02x%02x%02x/%.2f", NSStringFromCGRect(wv.window.bounds), NSStringFromCGRect(wv.frame),
            (long)wv.window.windowScene.activationState, (int)(r * 255), (int)(g * 255), (int)(b * 255), al);
        [main_wv() evaluateJavaScript:TJS completionHandler:^(id r, NSError *e) { LOG(@"trace %@", r ?: e.localizedDescription); }];
    });
    dispatch_resume(t);
}

__attribute__((constructor)) static void rot_init(void) {
    __block int n = 0;
    dispatch_async(dispatch_get_main_queue(), ^{ [UIDevice.currentDevice beginGeneratingDeviceOrientationNotifications]; });
    [NSNotificationCenter.defaultCenter addObserverForName:UIDeviceOrientationDidChangeNotification object:nil
        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        int k = ++n;
        LOG(@"orientation-change #%d device=%ld", k, (long)UIDevice.currentDevice.orientation);
        for (NSNumber *d in @[@0.1, @0.6, @1.5, @3.0])
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(d.doubleValue * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                dump([NSString stringWithFormat:@"rot%d+%.1f", k, d.doubleValue]);
            });
    }];
    for (NSString *name in @[UISceneWillConnectNotification, UISceneDidDisconnectNotification, UISceneDidEnterBackgroundNotification,
                             UISceneWillEnterForegroundNotification])
        [NSNotificationCenter.defaultCenter addObserverForName:name object:nil queue:NSOperationQueue.mainQueue
            usingBlock:^(NSNotification *note) { LOG(@"scene %@ scenes=%lu", name, (unsigned long)UIApplication.sharedApplication.connectedScenes.count); }];
    NSString *cmd = NSProcessInfo.processInfo.environment[@"ROTLAB_CMD"];
    dispatch_source_t t = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(t, dispatch_time(DISPATCH_TIME_NOW, 100 * NSEC_PER_MSEC), 100 * NSEC_PER_MSEC, 20 * NSEC_PER_MSEC);
    dispatch_source_set_event_handler(t, ^{
        static int ticks = 0;
        if (++ticks % 5 == 0 && ticks <= 150) dump([NSString stringWithFormat:@"boot%02d", ticks / 5]);
        NSString *c = cmd ? [NSString stringWithContentsOfFile:cmd encoding:NSUTF8StringEncoding error:nil] : nil;
        if (!c.length) return;
        [NSFileManager.defaultManager removeItemAtPath:cmd error:nil];
        c = [c stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        if ([c isEqualToString:@"request"]) request_second();
        else if ([c isEqualToString:@"reroot"] || [c isEqualToString:@"attempt"]) fallback(c);
        else if ([c hasPrefix:@"js:"]) eval_js([c substringFromIndex:3]);
        else if ([c hasPrefix:@"trace:"]) trace_for(c.integerValue ?: [[c substringFromIndex:6] integerValue]);
        else dump(c);
    });
    // Keyboard frames in window coordinates.
    for (NSString *name in @[UIKeyboardWillShowNotification, UIKeyboardDidShowNotification, UIKeyboardWillHideNotification,
                             UIKeyboardDidHideNotification, UIKeyboardWillChangeFrameNotification])
        [NSNotificationCenter.defaultCenter addObserverForName:name object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
            UIWindow *w = nil;
            for (UIScene *sc in UIApplication.sharedApplication.connectedScenes)
                if ([sc isKindOfClass:UIWindowScene.class]) for (UIWindow *x in ((UIWindowScene *)sc).windows) if (find_wv(x)) w = x;
            CGRect end = [note.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue];
            CGRect inWin = w ? [w convertRect:end fromCoordinateSpace:w.screen.coordinateSpace] : end;
            LOG(@"kbnote %@ end=%@ win=%@ dur=%@ local=%@", [name stringByReplacingOccurrencesOfString:@"UIKeyboard" withString:@""],
                NSStringFromCGRect(end), NSStringFromCGRect(inWin), note.userInfo[UIKeyboardAnimationDurationUserInfoKey],
                note.userInfo[UIKeyboardIsLocalUserInfoKey]);
        }];
    dispatch_resume(t);
    objc_setAssociatedObject(NSProcessInfo.processInfo, "rot", t, OBJC_ASSOCIATION_RETAIN);
    LOG(@"loaded");
}
