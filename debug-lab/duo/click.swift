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

// menus <pid>: every menu item title; menu <pid> <substring>: AXPress the first enabled menu item whose title contains it;
// pressany <pid> <substring>: AXPress the first button/checkbox whose description or title contains it.
func attr(_ e: AXUIElement, _ k: String) -> String {
    var v: CFTypeRef?; AXUIElementCopyAttributeValue(e, k as CFString, &v); return (v as? String) ?? ""
}
func kids(_ e: AXUIElement) -> [AXUIElement] {
    var v: CFTypeRef?; AXUIElementCopyAttributeValue(e, kAXChildrenAttribute as CFString, &v); return (v as? [AXUIElement]) ?? []
}
func walkAll(_ e: AXUIElement, _ d: Int, _ f: (AXUIElement) -> Bool) -> Bool {
    if f(e) { return true }
    guard d < 14 else { return false }
    for k in kids(e) where walkAll(k, d + 1, f) { return true }
    return false
}
if a.count >= 3, ["menus", "menu", "pressany"].contains(a[1]), let pid = Int32(a[2]) {
    let app = AXUIElementCreateApplication(pid)
    var mb: CFTypeRef?; AXUIElementCopyAttributeValue(app, kAXMenuBarAttribute as CFString, &mb)
    let needle = a.count >= 4 ? a[3].lowercased() : ""
    if a[1] == "menus", let bar = mb {
        _ = walkAll(bar as! AXUIElement, 0) { e in
            if attr(e, kAXRoleAttribute) == "AXMenuItem" { let t = attr(e, kAXTitleAttribute); if !t.isEmpty { say("MENU \(t)") } }
            return false
        }
    } else if a[1] == "menu", let bar = mb {
        let hit = walkAll(bar as! AXUIElement, 0) { e in
            guard attr(e, kAXRoleAttribute) == "AXMenuItem", attr(e, kAXTitleAttribute).lowercased().contains(needle) else { return false }
            say("menu \(attr(e, kAXTitleAttribute)): \(AXUIElementPerformAction(e, kAXPressAction as CFString).rawValue)"); return true
        }
        if !hit { say("menu \(needle): NOT FOUND") }
    } else if a[1] == "pressany" {
        let hit = walkAll(app, 0) { e in
            let r = attr(e, kAXRoleAttribute)
            guard ["AXButton", "AXCheckBox", "AXMenuButton"].contains(r),
                  (attr(e, kAXDescriptionAttribute) + " " + attr(e, kAXTitleAttribute) + " " + attr(e, kAXHelpAttribute)).lowercased().contains(needle) else { return false }
            say("pressany \(attr(e, kAXDescriptionAttribute)): \(AXUIElementPerformAction(e, kAXPressAction as CFString).rawValue)"); return true
        }
        if !hit { say("pressany \(needle): NOT FOUND") }
    }
}

// win <pid>: first window frame (points) and the main screen (points, scale); fit <pid>: the window fills the visible screen.
func firstWindow(_ pid: Int32) -> AXUIElement? {
    var v: CFTypeRef?
    AXUIElementCopyAttributeValue(AXUIElementCreateApplication(pid), kAXWindowsAttribute as CFString, &v)
    return (v as? [AXUIElement])?.first
}
if a.count >= 3, a[1] == "win" || a[1] == "fit", let pid = Int32(a[2]), let w = firstWindow(pid) {
    if a[1] == "fit", let vis = NSScreen.main?.visibleFrame, let full = NSScreen.main?.frame {
        var p = CGPoint(x: vis.minX, y: full.height - vis.maxY), s = CGSize(width: vis.width, height: vis.height)
        let r1 = AXUIElementSetAttributeValue(w, kAXPositionAttribute as CFString, AXValueCreate(.cgPoint, &p)!)
        let r2 = AXUIElementSetAttributeValue(w, kAXSizeAttribute as CFString, AXValueCreate(.cgSize, &s)!)
        say("fit pos=\(r1.rawValue) size=\(r2.rawValue)")
    }
    var pv: CFTypeRef?, sv: CFTypeRef?
    AXUIElementCopyAttributeValue(w, kAXPositionAttribute as CFString, &pv)
    AXUIElementCopyAttributeValue(w, kAXSizeAttribute as CFString, &sv)
    var p = CGPoint.zero, s = CGSize.zero
    if let pv { AXValueGetValue(pv as! AXValue, .cgPoint, &p) }
    if let sv { AXValueGetValue(sv as! AXValue, .cgSize, &s) }
    let sc = NSScreen.main!
    say("WIN \(Int(p.x)) \(Int(p.y)) \(Int(s.width)) \(Int(s.height)) SCREEN \(Int(sc.frame.width)) \(Int(sc.frame.height)) \(sc.backingScaleFactor)")
}
