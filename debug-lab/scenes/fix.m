// Lab-only dylib: landscape fixes for the one-scene build (N3), chosen by $BATONFIX (V1 newwin, V2 delay, V3 geom, V5 reset).
// Also logs "FIXLAB" lines: masks, status bar, geometry, safe areas, UNUserNotificationCenter delegate.
#import <UIKit/UIKit.h>
#import <UserNotifications/UserNotifications.h>
#import <objc/runtime.h>
#import <objc/message.h>

#define LOG(fmt, ...) NSLog(@"FIXLAB " fmt, ##__VA_ARGS__)
static NSString *V;
static NSDictionary *savedOptions;
static BOOL launchDeferred;
static IMP origLaunch;
static UIWindow *replacement;

static void dump(NSString *why) {
    UIApplication *app = UIApplication.sharedApplication;
    for (UIScene *sc in app.connectedScenes) {
        if (![sc isKindOfClass:UIWindowScene.class]) continue;
        UIWindowScene *ws = (UIWindowScene *)sc;
        for (UIWindow *w in ws.windows) {
            if (w.windowLevel != UIWindowLevelNormal) continue;
            UIViewController *vc = w.rootViewController;
            LOG(@"%@ %@ hid=%d key=%d frame=%@ safe=%@ orient=%ld sceneBounds=%@ vcMask=%lu appMask=%lu sbHidden=%d vcSb=%d unc=%@",
                why, NSStringFromClass(w.class), w.hidden, w.isKeyWindow, NSStringFromCGRect(w.frame), NSStringFromUIEdgeInsets(w.safeAreaInsets),
                (long)ws.effectiveGeometry.interfaceOrientation, NSStringFromCGRect(ws.coordinateSpace.bounds),
                (unsigned long)(vc ? vc.supportedInterfaceOrientations : 0),
                (unsigned long)[app.delegate respondsToSelector:@selector(application:supportedInterfaceOrientationsForWindow:)]
                    ? [app.delegate application:app supportedInterfaceOrientationsForWindow:w] : 999,
                ws.statusBarManager.isStatusBarHidden, vc.prefersStatusBarHidden,
                NSStringFromClass([UNUserNotificationCenter.currentNotificationCenter.delegate class]));
        }
    }
}

static UIInterfaceOrientationMask plist_mask(void) {
    UIInterfaceOrientationMask m = 0;
    for (NSString *o in NSBundle.mainBundle.infoDictionary[@"UISupportedInterfaceOrientations"]) {
        if ([o hasSuffix:@"PortraitUpsideDown"]) m |= UIInterfaceOrientationMaskPortraitUpsideDown;
        else if ([o hasSuffix:@"Portrait"]) m |= UIInterfaceOrientationMaskPortrait;
        else if ([o hasSuffix:@"LandscapeLeft"]) m |= UIInterfaceOrientationMaskLandscapeLeft;
        else if ([o hasSuffix:@"LandscapeRight"]) m |= UIInterfaceOrientationMaskLandscapeRight;
    }
    return m;
}

static UIWindow *main_window(UIWindowScene *ws) {
    for (UIWindow *w in ws.windows) if (w.windowLevel == UIWindowLevelNormal && w.rootViewController && w != replacement) return w;
    return nil;
}

static void after_connect(UIWindowScene *ws) {
    UIWindow *w = main_window(ws);
    LOG(@"after_connect V=%@ window=%@", V, w);
    if (!w) return;
    if ([V isEqualToString:@"V1"]) {
        UIViewController *vc = w.rootViewController;
        replacement = [[w.class alloc] initWithWindowScene:ws];
        w.rootViewController = nil;
        w.hidden = YES;
        replacement.rootViewController = vc;
        [replacement makeKeyAndVisible];
    } else if ([V isEqualToString:@"V3"]) {
        w.frame = ws.coordinateSpace.bounds;
        UIWindowSceneGeometryPreferencesIOS *p = [[UIWindowSceneGeometryPreferencesIOS alloc] initWithInterfaceOrientations:plist_mask()];
        [ws requestGeometryUpdateWithPreferences:p errorHandler:^(NSError *e) { LOG(@"geometry error %@", e); }];
        [w.rootViewController setNeedsUpdateOfSupportedInterfaceOrientations];
    } else if ([V isEqualToString:@"V5"]) {
        UIViewController *vc = w.rootViewController;
        w.rootViewController = nil;
        w.hidden = YES;
        w.windowScene = nil;
        w.windowScene = ws;
        w.rootViewController = vc;
        [w makeKeyAndVisible];
    }
    dump(@"after-fix");
}

static void hook_scene_delegate(void) {
    Class c = NSClassFromString(@"BatonSceneDelegate");
    SEL s = @selector(scene:willConnectToSession:options:);
    Method m = c ? class_getInstanceMethod(c, s) : NULL;
    if (!m) { LOG(@"no BatonSceneDelegate"); return; }
    IMP orig = method_getImplementation(m);
    method_setImplementation(m, imp_implementationWithBlock(^(id self, UIScene *scene, UISceneSession *session, UISceneConnectionOptions *o) {
        if (launchDeferred) {
            launchDeferred = NO;
            LOG(@"V2: running the deferred didFinishLaunching");
            ((BOOL (*)(id, SEL, id, id))origLaunch)(UIApplication.sharedApplication.delegate,
                @selector(application:didFinishLaunchingWithOptions:), UIApplication.sharedApplication, savedOptions);
        }
        ((void (*)(id, SEL, id, id, id))orig)(self, s, scene, session, o);
        dump(@"willConnect-end");
        after_connect((UIWindowScene *)scene);
    }));
}

__attribute__((constructor)) static void fix_init(void) {
    V = NSProcessInfo.processInfo.environment[@"BATONFIX"] ?: @"V0";
    // Tao's AppDelegate class is declared at runtime, so hook it when UIKit installs the delegate.
    Method sd = class_getInstanceMethod(UIApplication.class, @selector(setDelegate:));
    IMP sdOrig = method_getImplementation(sd);
    method_setImplementation(sd, imp_implementationWithBlock(^(UIApplication *app, id delegate) {
        static dispatch_once_t once;
        dispatch_once(&once, ^{
            hook_scene_delegate();
            if ([V isEqualToString:@"V2"]) {
                SEL ls = @selector(application:didFinishLaunchingWithOptions:);
                Method lm = class_getInstanceMethod([delegate class], ls);
                origLaunch = method_getImplementation(lm);
                method_setImplementation(lm, imp_implementationWithBlock(^BOOL(id d, UIApplication *a, NSDictionary *opts) {
                    savedOptions = opts; launchDeferred = YES;
                    LOG(@"V2: didFinishLaunching deferred to willConnect");
                    return YES;
                }));
            }
        });
        ((void (*)(id, SEL, id))sdOrig)(app, @selector(setDelegate:), delegate);
    }));
    if ([V isEqualToString:@"V2"]) {
        // A window created while a scene is connected gets it before its root view controller.
        Method rm = class_getInstanceMethod(UIWindow.class, @selector(setRootViewController:));
        IMP rOrig = method_getImplementation(rm);
        method_setImplementation(rm, imp_implementationWithBlock(^(UIWindow *w, UIViewController *vc) {
            if (!w.windowScene && w.windowLevel == UIWindowLevelNormal)
                for (UIScene *s in UIApplication.sharedApplication.connectedScenes)
                    if ([s isKindOfClass:UIWindowScene.class]) { w.windowScene = (UIWindowScene *)s; LOG(@"V2: scene before root"); break; }
            ((void (*)(id, SEL, id))rOrig)(w, @selector(setRootViewController:), vc);
        }));
    }
    dispatch_async(dispatch_get_main_queue(), ^{ [UIDevice.currentDevice beginGeneratingDeviceOrientationNotifications]; });
    [NSNotificationCenter.defaultCenter addObserverForName:UIDeviceOrientationDidChangeNotification object:nil
        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *n) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            dump([NSString stringWithFormat:@"rot dev=%ld", (long)UIDevice.currentDevice.orientation]);
        });
    }];
    [NSNotificationCenter.defaultCenter addObserverForName:UISceneDidActivateNotification object:nil
        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *n) { dump(@"didActivate"); }];
    LOG(@"loaded V=%@", V);
}
