// Lab-only dylib injected with DYLD_INSERT_LIBRARIES into the unchanged app27 simulator build.
// BATONLAB_MODE: none | destroy | redirect. BatonSceneDelegate is the single-scene candidate.
#import <UIKit/UIKit.h>
#import <UserNotifications/UserNotifications.h>
#import <objc/runtime.h>
#import <objc/message.h>

#define LOG(fmt, ...) NSLog(@"BATONLAB " fmt, ##__VA_ARGS__)

static NSHashTable<UIWindow *> *sceneless;
static NSString *mode(void) { return NSProcessInfo.processInfo.environment[@"BATONLAB_MODE"] ?: @"none"; }
static NSString *sid(UIScene *s) { return [s.session.persistentIdentifier substringToIndex:6]; }

static void dump(NSString *why) {
    UIApplication *app = UIApplication.sharedApplication;
    NSMutableString *o = [NSMutableString string];
    for (UIScene *sc in app.connectedScenes) {
        UIWindowScene *ws = (UIWindowScene *)sc;
        [o appendFormat:@"[scene %@ st=%ld del=%@ wins=%lu", sid(sc), (long)sc.activationState,
            NSStringFromClass([sc.delegate class]), (unsigned long)ws.windows.count];
        for (UIWindow *w in ws.windows) {
            UIView *v = w.rootViewController.view;
            BOOL skel = [v viewWithTag:0x5EE1] != nil;
            [o appendFormat:@" {%@ key=%d hid=%d frame=%@ skel=%d}", NSStringFromClass(w.class), w.isKeyWindow, w.hidden,
                NSStringFromCGSize(w.bounds.size), skel];
        }
        [o appendString:@"]"];
    }
    LOG(@"%@ multi=%d open=%lu scenes=%lu sceneless=%lu unc=%@ %@", why, app.supportsMultipleScenes,
        (unsigned long)app.openSessions.count, (unsigned long)app.connectedScenes.count, (unsigned long)sceneless.count,
        NSStringFromClass([UNUserNotificationCenter.currentNotificationCenter.delegate class]), o);
}

static void request_second(void) {
    UIApplication *app = UIApplication.sharedApplication;
    LOG(@"request second scene");
    [app activateSceneSessionForRequest:[UISceneSessionActivationRequest request]
                           errorHandler:^(NSError *e) { LOG(@"request error %@", e); }];
}

static void on_connect(UIWindowScene *ws) {
    NSString *m = mode();
    if (![m isEqualToString:@"destroy"] && ![m isEqualToString:@"redirect"]) return;
    // Tao attaches its window synchronously in willConnect; a scene still empty one turn later is unrequested.
    dispatch_async(dispatch_get_main_queue(), ^{
        if (ws.windows.count) return;
        UIApplication *app = UIApplication.sharedApplication;
        UISceneSession *keep = nil;
        for (UIScene *s in app.connectedScenes)
            if (s != ws && [s isKindOfClass:UIWindowScene.class] && ((UIWindowScene *)s).windows.count) keep = s.session;
        if (!keep) return;
        LOG(@"destroying extra scene %@ (keep %@)", sid(ws), [keep.persistentIdentifier substringToIndex:6]);
        UIWindowSceneDestructionRequestOptions *o = [UIWindowSceneDestructionRequestOptions new];
        o.windowDismissalAnimation = UIWindowSceneDismissalAnimationDecline;
        [app requestSceneSessionDestruction:ws.session options:o errorHandler:^(NSError *e) { LOG(@"destroy error %@", e); }];
        if ([m isEqualToString:@"redirect"])
            [app activateSceneSessionForRequest:[UISceneSessionActivationRequest requestWithSession:keep]
                                   errorHandler:^(NSError *e) { LOG(@"redirect error %@", e); }];
    });
}

// Single-scene candidate: adopt the window Tao created at didFinishLaunching, forward lifecycle to Tao's AppDelegate.
@interface BatonSceneDelegate : UIResponder <UIWindowSceneDelegate>
@end
@implementation BatonSceneDelegate
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
    LOG(@"BatonSceneDelegate willConnect %@ sceneless=%lu", sid(scene), (unsigned long)sceneless.count);
    for (UIWindow *w in sceneless.allObjects) {
        w.windowScene = (UIWindowScene *)scene;
        [w makeKeyAndVisible];
    }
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

__attribute__((constructor)) static void lab_init(void) {
    sceneless = [NSHashTable weakObjectsHashTable];
    Method m = class_getInstanceMethod(UIWindow.class, @selector(setRootViewController:));
    IMP orig = method_getImplementation(m);
    method_setImplementation(m, imp_implementationWithBlock(^(UIWindow *w, UIViewController *c) {
        ((void (*)(id, SEL, id))orig)(w, @selector(setRootViewController:), c);
        if (!w.windowScene) [sceneless addObject:w];
        LOG(@"setRootViewController %@ scene=%@", NSStringFromClass(w.class), w.windowScene ? sid(w.windowScene) : @"nil");
    }));
    NSNotificationCenter *nc = NSNotificationCenter.defaultCenter;
    NSDictionary *names = @{UISceneWillConnectNotification: @"willConnect", UISceneDidActivateNotification: @"didActivate",
        UISceneDidDisconnectNotification: @"didDisconnect", UISceneWillEnterForegroundNotification: @"willEnterFg",
        UISceneDidEnterBackgroundNotification: @"didEnterBg", UIApplicationDidFinishLaunchingNotification: @"appLaunched",
        UIApplicationWillEnterForegroundNotification: @"appWillEnterFg", UIApplicationDidEnterBackgroundNotification: @"appDidEnterBg"};
    for (NSString *n in names) {
        [nc addObserverForName:n object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
            NSString *s = [note.object isKindOfClass:UIScene.class] ? sid(note.object) : @"-";
            dump([NSString stringWithFormat:@"%@ %@", names[n], s]);
            if ([n isEqualToString:UISceneWillConnectNotification]) on_connect(note.object);
        }];
    }
    NSString *cmd = NSProcessInfo.processInfo.environment[@"BATONLAB_CMD"];
    if (cmd) {
        dispatch_source_t t = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
        dispatch_source_set_timer(t, DISPATCH_TIME_NOW, 100 * NSEC_PER_MSEC, 20 * NSEC_PER_MSEC);
        dispatch_source_set_event_handler(t, ^{
            NSString *c = [NSString stringWithContentsOfFile:cmd encoding:NSUTF8StringEncoding error:nil];
            if (!c.length) return;
            [NSFileManager.defaultManager removeItemAtPath:cmd error:nil];
            if ([c hasPrefix:@"request"]) request_second(); else dump(@"dump");
        });
        dispatch_resume(t);
        objc_setAssociatedObject(NSProcessInfo.processInfo, "t", t, OBJC_ASSOCIATION_RETAIN);
    }
    LOG(@"loaded mode=%@", mode());
}
