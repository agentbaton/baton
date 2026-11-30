// click check | click <x> <y> | click ax <pid>: permissions, a CGEvent left click (global points), or an AX tree probe.
import AppKit
import ApplicationServices

let a = CommandLine.arguments
func say(_ s: String) { print(s); fflush(stdout) }
say("AXIsProcessTrusted=\(AXIsProcessTrusted()) postEvent=\(CGPreflightPostEventAccess()) listen=\(CGPreflightListenEventAccess()) screen=\(CGPreflightScreenCaptureAccess())")
if a.count >= 4, let x = Double(a[2]), let y = Double(a[3]) {
    let p = CGPoint(x: x, y: y)
    let src = CGEventSource(stateID: .hidSystemState)
    for t in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
        let e = CGEvent(mouseEventSource: src, mouseType: t, mouseCursorPosition: p, mouseButton: .left)
        e?.post(tap: .cghidEventTap)
        usleep(80_000)
    }
    say("clicked \(x),\(y)")
} else if a.count >= 4, a[1] == "press", let pid = Int32(a[2]) {
    func find(_ e: AXUIElement, _ d: Int) -> AXUIElement? {
        var role: CFTypeRef?, desc: CFTypeRef?, kids: CFTypeRef?
        AXUIElementCopyAttributeValue(e, kAXRoleAttribute as CFString, &role)
        AXUIElementCopyAttributeValue(e, kAXDescriptionAttribute as CFString, &desc)
        if ["AXButton", "AXCheckBox"].contains((role as? String) ?? ""), (desc as? String) == a[3] { return e }
        guard d < 10, AXUIElementCopyAttributeValue(e, kAXChildrenAttribute as CFString, &kids) == .success,
              let ks = kids as? [AXUIElement] else { return nil }
        for k in ks { if let f = find(k, d + 1) { return f } }
        return nil
    }
    if let b = find(AXUIElementCreateApplication(pid), 0) {
        say("press \(a[3]): \(AXUIElementPerformAction(b, kAXPressAction as CFString).rawValue)")
    } else { say("press \(a[3]): NOT FOUND") }
} else if a.count >= 3, a[1] == "ax", let pid = Int32(a[2]) {
    let app = AXUIElementCreateApplication(pid)
    var v: CFTypeRef?
    for attr in [kAXWindowsAttribute, kAXMenuBarAttribute, kAXChildrenAttribute, kAXFocusedWindowAttribute] {
        let r = AXUIElementCopyAttributeValue(app, attr as CFString, &v)
        say("\(attr): err=\(r.rawValue) value=\(v.map { String(describing: $0).prefix(200) } ?? "nil")")
    }
    func walk(_ e: AXUIElement, _ d: Int) {
        guard d < 9 else { return }
        var role: CFTypeRef?, desc: CFTypeRef?, title: CFTypeRef?, help: CFTypeRef?, pos: CFTypeRef?, kids: CFTypeRef?
        AXUIElementCopyAttributeValue(e, kAXRoleAttribute as CFString, &role)
        AXUIElementCopyAttributeValue(e, kAXDescriptionAttribute as CFString, &desc)
        AXUIElementCopyAttributeValue(e, kAXTitleAttribute as CFString, &title)
        AXUIElementCopyAttributeValue(e, kAXHelpAttribute as CFString, &help)
        AXUIElementCopyAttributeValue(e, kAXPositionAttribute as CFString, &pos)
        var pt = CGPoint.zero
        if let pos { AXValueGetValue(pos as! AXValue, .cgPoint, &pt) }
        say(String(repeating: " ", count: d) + "\(role ?? "" as CFString) | \(title ?? "" as CFString) | \(desc ?? "" as CFString) | \(help ?? "" as CFString) | \(pt)")
        if AXUIElementCopyAttributeValue(e, kAXChildrenAttribute as CFString, &kids) == .success, let ks = kids as? [AXUIElement] {
            for k in ks { walk(k, d + 1) }
        }
    }
    walk(app, 0)
}
