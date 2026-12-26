// Drives the shipped Baton.app from inside: signs in to UAT, previews an image and a deck, drops a file on the composer.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
static int crashes=0; static WKWebView *V; static NSString *OUT;
#define L(...) do{fprintf(stdout,"[app] %s\n",[[NSString stringWithFormat:__VA_ARGS__] UTF8String]);fflush(stdout);}while(0)
static void spin(double s){[[NSRunLoop mainRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:s]];}
static void find(NSView*v,NSMutableArray*a){if([v isKindOfClass:WKWebView.class])[a addObject:v];for(NSView*s in v.subviews)find(s,a);}
static IMP orig;
static void term(id self,SEL c,WKWebView*w){crashes++;L(@"*** WEB CONTENT PROCESS TERMINATED #%d url=%@",crashes,w.URL.path);if(orig)((void(*)(id,SEL,id))orig)(self,c,w);}
static NSString *js(NSString*s){__block BOOL d=NO;__block NSString*r=@"";
  [V evaluateJavaScript:[NSString stringWithFormat:@"(()=>{try{return String((()=>{%@})())}catch(e){return 'ERR '+e}})()",s] completionHandler:^(id x,NSError*e){r=x?[x description]:[NSString stringWithFormat:@"NSERR %@",e.localizedDescription];d=YES;}];
  NSDate*end=[NSDate dateWithTimeIntervalSinceNow:8];while(!d&&end.timeIntervalSinceNow>0)spin(0.05);return d?r:@"NO-REPLY";}
static BOOL until(NSString*c,double t){NSDate*e=[NSDate dateWithTimeIntervalSinceNow:t];int k=crashes;while(e.timeIntervalSinceNow>0){if([js([NSString stringWithFormat:@"return !!(%@)",c]) isEqual:@"true"])return YES;if(crashes>k){L(@"  crashed while waiting");return NO;}spin(0.4);}L(@"  timeout: %@",c);return NO;}
static void shot(NSString*n){__block BOOL d=NO;[V takeSnapshotWithConfiguration:nil completionHandler:^(NSImage*i,NSError*e){if(i){NSBitmapImageRep*r=[NSBitmapImageRep imageRepWithData:i.TIFFRepresentation];[[r representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:[NSString stringWithFormat:@"%@/%@.png",OUT,n] atomically:YES];}d=YES;}];NSDate*end=[NSDate dateWithTimeIntervalSinceNow:6];while(!d&&end.timeIntervalSinceNow>0)spin(0.05);}
@interface Drag:NSObject<NSDraggingInfo>
@property NSPasteboard*pb;@property NSPoint loc;@end
@implementation Drag
@synthesize draggingFormation,animatesToDestination,numberOfValidItemsForDrop;
-(NSWindow*)draggingDestinationWindow{return V.window;}
-(NSDragOperation)draggingSourceOperationMask{return NSDragOperationCopy|NSDragOperationGeneric|NSDragOperationLink|NSDragOperationMove;}
-(NSPoint)draggingLocation{return _loc;}-(NSPoint)draggedImageLocation{return _loc;}-(NSImage*)draggedImage{return nil;}
-(NSPasteboard*)draggingPasteboard{return _pb;}-(id)draggingSource{return nil;}-(NSInteger)draggingSequenceNumber{return 4242;}
-(void)slideDraggedImageTo:(NSPoint)p{}-(NSArray*)namesOfPromisedFilesDroppedAtDestination:(NSURL*)u{return nil;}
-(void)enumerateDraggingItemsWithOptions:(NSDraggingItemEnumerationOptions)o forView:(NSView*)v classes:(NSArray*)c searchOptions:(NSDictionary*)s usingBlock:(void(^)(NSDraggingItem*,NSInteger,BOOL*))b{}
-(NSSpringLoadingHighlight)springLoadingHighlight{return NSSpringLoadingHighlightNone;}-(void)resetSpringLoading{}
@end
static void drop(NSString*f){
  NSPasteboard*p=[NSPasteboard pasteboardWithName:[@"lab-" stringByAppendingString:f.lastPathComponent]];[p clearContents];[p writeObjects:@[[NSURL fileURLWithPath:f]]];
  NSArray*xy=[js(@"const r=document.getElementById('input-bar').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]") componentsSeparatedByString:@","];
  NSPoint q=NSMakePoint([xy[0] doubleValue],V.isFlipped?[xy[1] doubleValue]:V.bounds.size.height-[xy[1] doubleValue]);
  Drag*d=[Drag new];d.pb=p;d.loc=[V convertPoint:q toView:nil];
  NSView*h=[V.window.contentView.superview hitTest:d.loc];L(@"  hit=%@ class=%@ loc=%@ types=%@",h.class,V.class,NSStringFromPoint(d.loc),V.registeredDraggedTypes.count?@"registered":@"NONE");
  L(@"  entered=%lu",(unsigned long)[V draggingEntered:d]);for(int i=0;i<4;i++){spin(0.3);L(@"  updated=%lu active=%@",(unsigned long)[V draggingUpdated:d],js(@"return document.getElementById('input-bar').className"));}
  BOOL a=[V prepareForDragOperation:d];BOOL b=[V performDragOperation:d];L(@"  prepare=%d perform=%d",a,b);[V concludeDragOperation:d];
  for(int i=0;i<16;i++){spin(0.5);if(crashes)break;}
  L(@"  staged: %@",js(@"return [...document.querySelectorAll('#img-preview-row > *')].map(e=>e.className+' busy='+e.getAttribute('aria-busy')+' '+e.innerText.replace(/\\s+/g,' ')).join(' | ')||'(none)'"));
}
static void run(void){
  L(@"%@ WebKit %@ %@",NSProcessInfo.processInfo.operatingSystemVersionString,[NSBundle bundleForClass:WKWebView.class].bundlePath,[NSBundle bundleForClass:WKWebView.class].infoDictionary[@"CFBundleVersion"]);
  for(int i=0;i<40&&!V;i++){NSMutableArray*a=[NSMutableArray new];for(NSWindow*w in NSApp.windows)find(w.contentView,a);for(WKWebView*w in a)if(w.URL&&![w.URL.path containsString:@"tabs"])V=w;spin(0.25);}
  if(!V){L(@"no webview");exit(3);}
  Method m=class_getInstanceMethod(object_getClass(V.navigationDelegate),@selector(webViewWebContentProcessDidTerminate:));if(m){orig=method_setImplementation(m,(IMP)term);}L(@"delegate %@ hooked=%d",object_getClass(V.navigationDelegate),m!=nil);
  [V.window setContentSize:NSMakeSize(1200,800)];
  js(@"window.addEventListener('error',e=>{(window.__e??=[]).push(e.message)})");
  if(!until(@"document.querySelector('.start-url-form input')",20)){shot(@"00-start");exit(4);}
  js([NSString stringWithFormat:@"const i=document.querySelector('.start-url-form input');i.value='%s';i.dispatchEvent(new Event('input'));document.querySelector('.start-url-form .btn').click();return 1",getenv("LAB_LINK")]);
  if(!until(@"/index/.test(location.pathname)&&/Linux · \\d+ projects/.test(document.body.innerText)",40)){L(@"%@",js(@"return document.querySelector('.error')?.innerText"));shot(@"01-login");exit(5);}
  js(@"[...document.querySelectorAll('body *')].reverse().find(e=>/Linux · \\d+ projects/.test(e.textContent)&&e.children.length<3).click()");
  until(@"[...document.querySelectorAll('.project-item')].some(e=>e.textContent.includes('uat-notes'))",15);
  js(@"[...document.querySelectorAll('.project-item')].find(e=>e.textContent.includes('uat-notes')).click()");
  until(@"document.querySelector('.session-item')",15);spin(2);js(@"document.querySelector('.session-item').click()");if(!until(@"document.querySelector('.messages')&&document.getElementById('input-bar').offsetHeight>0",10)){L(@"  open by href");js(@"location.href=document.querySelector('.session-item').href");until(@"document.querySelector('.messages')&&document.getElementById('input-bar').offsetHeight>0",12);}spin(3);shot(@"02-session");
  NSString*dir=@"/home/ec2-user/projects/uat-notes/lab15/";
  for(NSString*step in [@(getenv("LAB_STEPS")?:"droptxt,dropimg,image,deck") componentsSeparatedByString:@","]){
    int k=crashes;L(@"== %@",step);
    if([step isEqual:@"droptxt"])drop([@(getenv("LAB_SRC")) stringByAppendingString:@"/b.txt"]);
    else if([step isEqual:@"dropimg"])drop([@(getenv("LAB_SRC")) stringByAppendingString:@"/a.png"]);
    else{
      NSString*f=[step isEqual:@"image"]?@"photo.png":@"deck.pptx";
      js([NSString stringWithFormat:@"openFile('%@%@');return 1",dir,f]);
      until([step isEqual:@"image"]?@"[...document.querySelectorAll('#fileOverlay img')].some(i=>i.naturalWidth>500)":@"document.querySelector('#fileOverlay canvas')",25);spin(5);
      L(@"  body: %@",js(@"const b=document.getElementById('fileOverlayBody');return b?.innerText.slice(0,150)+' img='+[...b.querySelectorAll('img')].map(i=>i.naturalWidth)+' canvas='+b.querySelectorAll('canvas').length"));
    }
    shot([@"step-" stringByAppendingString:step]);
    L(@"RESULT %@ crashes=%d url=%@ session=%@ errors=%@",step,crashes-k,V.URL.path,js(@"return !!document.querySelector('.messages')"),js(@"return JSON.stringify(window.__e||[])"));
    if(crashes>k){spin(15);L(@"  after 15 s: crashes=%d",crashes);shot([@"after-" stringByAppendingString:step]);}
    if([step isEqual:@"image"]||[step isEqual:@"deck"])js(@"window.closeFileOverlay?.()");spin(0.5);
  }
  exit(0);
}
__attribute__((constructor)) static void start(void){OUT=@(getenv("LAB_OUT")?:"/tmp");
  if(![NSBundle.mainBundle.bundleIdentifier isEqual:@"com.batonai.app"])return;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW,3e9),dispatch_get_main_queue(),^{[NSTimer scheduledTimerWithTimeInterval:0.1 repeats:NO block:^(NSTimer*t){run();}];});
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW,240e9),dispatch_get_global_queue(0,0),^{L(@"watchdog");_exit(9);});}
