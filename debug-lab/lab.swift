import AppKit
import WebKit
let site=CommandLine.arguments[1], src=CommandLine.arguments[2]
func log(_ s:String){print("[lab] \(s)");fflush(stdout)}
final class Drag:NSObject,NSDraggingInfo{
  let pb:NSPasteboard;let loc:NSPoint;let win:NSWindow
  init(_ p:NSPasteboard,_ l:NSPoint,_ w:NSWindow){pb=p;loc=l;win=w}
  var draggingDestinationWindow:NSWindow?{win}
  var draggingSourceOperationMask:NSDragOperation{[.copy,.generic,.link,.move]}
  var draggingLocation:NSPoint{loc}
  var draggedImageLocation:NSPoint{loc}
  var draggedImage:NSImage?{nil}
  var draggingPasteboard:NSPasteboard{pb}
  var draggingSource:Any?{nil}
  var draggingSequenceNumber:Int{4242}
  func slideDraggedImage(to p:NSPoint){}
  var draggingFormation:NSDraggingFormation = .default
  var animatesToDestination=false
  var numberOfValidItemsForDrop=1
  func enumerateDraggingItems(options o:NSDraggingItemEnumerationOptions=[],for v:NSView?,classes c:[AnyClass],searchOptions s:[NSPasteboard.ReadingOptionKey:Any]=[:],using b:(NSDraggingItem,Int,UnsafeMutablePointer<ObjCBool>)->Void){}
  var springLoadingHighlight:NSSpringLoadingHighlight{.none}
  func resetSpringLoading(){}
}
final class Scheme:NSObject,WKURLSchemeHandler{
  func webView(_ v:WKWebView,start t:WKURLSchemeTask){
    let p=t.request.url!.path;let f=site+(p=="/" ? "/index.html":p)
    let d=FileManager.default.contents(atPath:f) ?? Data()
    let m=f.hasSuffix("html") ? "text/html":f.hasSuffix("js") ? "text/javascript":"application/octet-stream"
    t.didReceive(HTTPURLResponse(url:t.request.url!,statusCode:d.isEmpty ? 404:200,httpVersion:"HTTP/1.1",headerFields:["Content-Type":m,"Content-Length":"\(d.count)"])!)
    t.didReceive(d);t.didFinish()
  }
  func webView(_ v:WKWebView,stop t:WKURLSchemeTask){}
}
var last="",crashed=false,loaded=false
final class Del:NSObject,WKNavigationDelegate,WKScriptMessageHandler{
  func userContentController(_ c:WKUserContentController,didReceive m:WKScriptMessage){last="\(m.body)";log("  \(last)")}
  func webViewWebContentProcessDidTerminate(_ w:WKWebView){crashed=true;log("  *** WEB CONTENT PROCESS TERMINATED")}
  func webView(_ w:WKWebView,didFinish n:WKNavigation!){loaded=true}
}
func sleep(_ s:Double)async{try? await Task.sleep(nanoseconds:UInt64(s*1e9))}
let app=NSApplication.shared;app.setActivationPolicy(.regular)
let window=NSWindow(contentRect:NSRect(x:80,y:80,width:1000,height:800),styleMask:[.titled],backing:.buffered,defer:false)
let del=Del(),scheme=Scheme()
var view:WKWebView!
@MainActor func fresh()async{
  view?.removeFromSuperview()
  let c=WKWebViewConfiguration();c.setURLSchemeHandler(scheme,forURLScheme:"tauri");c.userContentController.add(del,name:"log")
  view=WKWebView(frame:window.contentView!.bounds,configuration:c);view.navigationDelegate=del
  window.contentView!.addSubview(view);window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true)
  crashed=false;loaded=false;last=""
  view.load(URLRequest(url:URL(string:"tauri://localhost/index.html")!))
  for _ in 0..<60{if loaded{break};await sleep(0.25)}
}
var summary:[String]=[]
@MainActor func waitEnd(_ n:String,_ s:Double=40)async{
  let e=Date().addingTimeInterval(s)
  while Date()<e && !crashed && !last.hasPrefix("END"){await sleep(0.1)}
  await sleep(1)
  summary.append("\(n): "+(crashed ? "CRASH":last.hasPrefix("END") ? last:"TIMEOUT (last \(last))"))
}
func pb(_ n:String)->NSPasteboard{let p=NSPasteboard(name:.init("lab-\(n)"));p.clearContents();return p}
@MainActor func paste(_ n:String,_ fill:(NSPasteboard)->Void)async{
  let p=NSPasteboard.general;p.clearContents();fill(p);last=""
  log("== paste \(n) \(p.types!.map(\.rawValue))")
  _=try? await view.evaluateJavaScript("t.value='';t.focus();1");window.makeFirstResponder(view)
  NSApp.sendAction(#selector(NSText.paste(_:)),to:view,from:nil);await sleep(1.5)
  log("  value: \(String(describing:try? await view.evaluateJavaScript("t.value")))")
}
Task{@MainActor in
  DispatchQueue.main.asyncAfter(deadline:.now()+600){log("watchdog");for s in summary{log("SUMMARY \(s)")};exit(2)}
  log(ProcessInfo.processInfo.operatingSystemVersionString)
  log("WebKit \(Bundle(for:WKWebView.self).bundlePath) \(Bundle(for:WKWebView.self).infoDictionary?["CFBundleVersion"] ?? "")")
  for t in ["env","estimate","aes","keyidb","bloburl","fetchblob","idbputbuf","idbputblob","idbreadbuf","idbreadimg","idbreadfetch","xhr","officemod","office"]{
    await fresh();log("== \(t)");_=try? await view.evaluateJavaScript("runT('\(t)');1");await waitEnd(t)
  }
  for m in ["noread","read","idb","reader"]{
    await fresh();log("== drop \(m)");_=try? await view.evaluateJavaScript("setMode('\(m)');1")
    let p=pb(m);p.writeObjects([URL(fileURLWithPath:src+"/a.png") as NSURL])
    let i=Drag(p,NSPoint(x:200,y:500),window)
    log("  entered \(view.draggingEntered(i).rawValue)");for _ in 0..<4{await sleep(0.3);log("  updated \(view.draggingUpdated(i).rawValue)")}
    log("  perform \(view.prepareForDragOperation(i)) \(view.performDragOperation(i))");view.concludeDragOperation(i)
    await waitEnd("drop \(m)",15)
  }
  await fresh()
  let png=FileManager.default.contents(atPath:src+"/a.png")!
  let s=NSAttributedString(string:"为零售电商企业智能体构建语义智能层",attributes:[.font:NSFont.systemFont(ofSize:24)])
  let rtf=s.rtf(from:NSRange(location:0,length:s.length),documentAttributes:[:])!
  await paste("ppt(rtf+plain+png)"){p in p.declareTypes([.rtf,.string,.png],owner:nil);p.setData(rtf,forType:.rtf);p.setString(s.string,forType:.string);p.setData(png,forType:.png)}
  await paste("ppt(html+rtf+plain+png)"){p in p.declareTypes([.html,.rtf,.string,.png],owner:nil);p.setString("<html><body><p><span style='color:#fff'>\(s.string)</span></p></body></html>",forType:.html);p.setData(rtf,forType:.rtf);p.setString(s.string,forType:.string);p.setData(png,forType:.png)}
  await paste("screenshot"){p in p.setData(png,forType:.png)}
  await paste("web image"){p in p.declareTypes([.html,.png,.URL,.string],owner:nil);p.setString("<img src='https://e.com/a.png' alt='alt words'>",forType:.html);p.setData(png,forType:.png);p.setString("https://e.com/a.png",forType:.string)}
  await paste("finder"){p in p.writeObjects([URL(fileURLWithPath:src+"/a.png") as NSURL]);p.addTypes([.string],owner:nil);p.setString("a.png",forType:.string)}
  await paste("finder two"){p in p.writeObjects([URL(fileURLWithPath:src+"/a.png") as NSURL,URL(fileURLWithPath:src+"/b.txt") as NSURL])}
  for s in summary{log("SUMMARY \(s)")};exit(0)
}
app.run()
