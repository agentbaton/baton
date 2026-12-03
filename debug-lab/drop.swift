// A WKWebView window (the engine the Mac app uses, with WebKit's own drop handling) signs in to UAT,
// opens Files → docs, then gets native drops: real files and folders on an NSPasteboard handed to the
// view's NSDraggingDestination methods, as AppKit does when Finder drags over it.
import AppKit
import WebKit

let out = CommandLine.arguments[1]
let src = CommandLine.arguments[2]
let link = ProcessInfo.processInfo.environment["LAB_LINK"] ?? ""
let web = "https://web-uat.agentbaton.app"

final class Drag: NSObject, NSDraggingInfo {
  let pb: NSPasteboard; let loc: NSPoint; let win: NSWindow
  init(_ pb: NSPasteboard, _ loc: NSPoint, _ win: NSWindow) { self.pb = pb; self.loc = loc; self.win = win }
  var draggingDestinationWindow: NSWindow? { win }
  var draggingSourceOperationMask: NSDragOperation { [.copy, .generic, .link, .move] }
  var draggingLocation: NSPoint { loc }
  var draggedImageLocation: NSPoint { loc }
  var draggedImage: NSImage? { nil }
  var draggingPasteboard: NSPasteboard { pb }
  var draggingSource: Any? { nil }
  var draggingSequenceNumber: Int { 4242 }
  func slideDraggedImage(to screenPoint: NSPoint) {}
  func namesOfPromisedFilesDropped(atDestination dropDestination: URL) -> [String]? { nil }
  var draggingFormation: NSDraggingFormation = .default
  var animatesToDestination: Bool = false
  var numberOfValidItemsForDrop: Int = 1
  func enumerateDraggingItems(options enumOpts: NSDraggingItemEnumerationOptions = [], for view: NSView?, classes classArray: [AnyClass], searchOptions: [NSPasteboard.ReadingOptionKey: Any] = [:], using block: (NSDraggingItem, Int, UnsafeMutablePointer<ObjCBool>) -> Void) {}
  var springLoadingHighlight: NSSpringLoadingHighlight { .none }
  func resetSpringLoading() {}
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let window = NSWindow(contentRect: NSRect(x: 80, y: 80, width: 1280, height: 800), styleMask: [.titled, .resizable], backing: .buffered, defer: false)
let view = WKWebView(frame: window.contentView!.bounds, configuration: WKWebViewConfiguration())
view.autoresizingMask = [.width, .height]
window.contentView!.addSubview(view)
window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)

func log(_ s: String) { print("[lab] \(s)"); fflush(stdout) }
func sleep(_ s: Double) async { try? await Task.sleep(nanoseconds: UInt64(s * 1e9)) }
@MainActor func js(_ s: String) async -> String {
  do { return (try await view.evaluateJavaScript("JSON.stringify((() => { \(s) })())") as? String) ?? "" }
  catch { return "ERR \(error)" }
}
@MainActor func until(_ cond: String, _ timeout: Double = 60) async -> Bool {
  let end = Date().addingTimeInterval(timeout)
  while Date() < end { if await js("return !!(\(cond))") == "true" { return true }; await sleep(0.5) }
  log("timeout waiting for \(cond)"); return false
}
var shots = 0
@MainActor func shot(_ name: String) async {
  shots += 1
  let file = String(format: "%@/%02d-%@.png", out, shots, name)
  if let image = try? await view.takeSnapshot(configuration: nil),
     let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
     let png = rep.representation(using: .png, properties: [:]) { try? png.write(to: URL(fileURLWithPath: file)) }
  log("shot \(file)")
}
@MainActor func names() async -> String {
  await js("return [...document.querySelectorAll('#projectFilesPage .project-file-row:not(.project-upload-row) .project-file-name')].map(e => e.textContent)")
}
@MainActor func drop(_ paths: [String], _ name: String) async {
  let pb = NSPasteboard(name: NSPasteboard.Name("lab-\(name)"))
  pb.clearContents()
  pb.writeObjects(paths.map { URL(fileURLWithPath: $0) as NSURL })
  let rect = await js("const r = document.querySelector('#projectFilesPage .project-files-page-content').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]")
  let xy = (try? JSONSerialization.jsonObject(with: Data(rect.utf8))) as? [Double] ?? [640, 400]
  let point = NSPoint(x: xy[0], y: view.bounds.height - xy[1])
  let info = Drag(pb, point, window)
  log("drag \(paths.map { ($0 as NSString).lastPathComponent }) at \(point): entered=\(view.draggingEntered(info).rawValue)")
  for _ in 0..<4 { await sleep(0.3); log("  updated=\(view.draggingUpdated(info).rawValue)") }
  await shot("\(name)-over")
  log("  prepare=\(view.prepareForDragOperation(info)) perform=\(view.performDragOperation(info))")
  view.concludeDragOperation(info)
}
@MainActor func settle() async {
  await sleep(2)
  _ = await until("!document.querySelector('.project-upload-row') && !document.querySelector('[role=alertdialog]')", 120)
  await sleep(3)
}

Task { @MainActor in
  defer { exit(0) }
  DispatchQueue.main.asyncAfter(deadline: .now() + 600) { log("watchdog"); exit(2) }
  log(ProcessInfo.processInfo.operatingSystemVersionString)
  view.load(URLRequest(url: URL(string: link)!))
  await sleep(15)
  view.load(URLRequest(url: URL(string: "\(web)/index.html")!))
  guard await until("/Linux · \\d+ projects/.test(document.body.innerText)") else { await shot("home-fail"); return }
  _ = await js("const el = [...document.querySelectorAll('body *')].reverse().find(e => /Linux · \\d+ projects/.test(e.textContent) && e.children.length < 3); el.click(); return 1")
  _ = await until("[...document.querySelectorAll('.project-item')].some(e => e.textContent.includes('uat-notes'))")
  _ = await js("[...document.querySelectorAll('.project-item')].find(e => e.textContent.includes('uat-notes')).click(); return 1")
  _ = await until("document.querySelector('.session-item')")
  _ = await js("document.querySelector('.session-item').click(); return 1")
  _ = await until("document.querySelector('#msg-input')")
  await sleep(3)
  _ = await js("[...document.querySelectorAll('button[aria-label=\"Project files\"]')].find(b => b.offsetParent).click(); return 1")
  _ = await until("document.querySelector('.project-file-row[data-name=\"docs\"]')")
  _ = await js("document.querySelector('.project-file-row[data-name=\"docs\"]').click(); return 1")
  _ = await until("document.querySelector('.project-file-row[data-name=\"design.md\"]')")
  await sleep(2)
  await shot("docs")
  log("before: \(await names())")

  await drop(["\(src)/one/a.txt", "\(src)/one/pack"], "drop1")
  await sleep(1); await shot("drop1-uploading")
  await settle(); await shot("drop1-done")
  log("after drop 1: \(await names())")
  log("staged in chat: \(await js("return document.querySelectorAll('#img-preview-row > *').length"))")

  await drop(["\(src)/two/pack"], "drop2")
  _ = await until("document.querySelector('[role=alertdialog]')", 20)
  await shot("drop2-dialog")
  log("dialog: \(await js("return document.querySelector('[role=alertdialog]')?.innerText"))")
  _ = await js("[...document.querySelectorAll('[role=alertdialog] button')].find(b => b.textContent === 'Keep Both').click(); return 1")
  await settle(); await shot("drop2-done")
  log("after drop 2: \(await names())")
  _ = await js("document.querySelector('.project-file-row[data-name=\"pack\"]').click(); return 1")
  _ = await until("document.querySelector('.project-file-row[data-name=\"sub\"]')", 30)
  await sleep(1.5); await shot("pack-folder")
  log("inside pack: \(await names())")
}
app.run()
