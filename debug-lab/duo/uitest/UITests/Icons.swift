import XCTest

// Icon surfaces outside the app: home screen (optionally after Customize → STYLE), Settings → Apps → Baton, Spotlight.
// Env (via TEST_RUNNER_): OUTDIR, TAG, STYLE (Default|Dark|Clear|Tinted|Light; empty = leave as is).
final class Icons: XCTestCase {
    let env = ProcessInfo.processInfo.environment
    lazy var out = env["OUTDIR"] ?? "/tmp"
    lazy var tag = env["TAG"] ?? "x"
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    func log(_ s: String) {
        let line = "\(Date().timeIntervalSince1970) \(tag) \(s)\n"
        let url = URL(fileURLWithPath: "\(out)/\(tag)-ui.txt")
        if let h = try? FileHandle(forWritingTo: url) { h.seekToEndOfFile(); h.write(line.data(using: .utf8)!); h.closeFile() }
        else { try? line.write(to: url, atomically: true, encoding: .utf8) }
    }
    func save(_ n: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/\(tag)-\(n).png"))
        log("shot \(n)")
    }
    func dumpTree(_ app: XCUIApplication, _ n: String) {
        try? app.debugDescription.write(toFile: "\(out)/\(tag)-\(n)-tree.txt", atomically: true, encoding: .utf8)
    }
    func tapFirst(_ app: XCUIApplication, _ labels: [String], timeout: Double = 4) -> Bool {
        for l in labels {
            for q in [app.buttons[l], app.staticTexts[l], app.cells[l], app.otherElements[l]] where q.waitForExistence(timeout: timeout / Double(labels.count)) {
                if q.isHittable { q.tap(); log("tapped \(l)"); return true }
            }
        }
        log("none of \(labels) found"); return false
    }

    func testHome() {
        continueAfterFailure = true
        XCUIDevice.shared.press(.home); sleep(2); XCUIDevice.shared.press(.home); sleep(2)
        if let style = env["STYLE"], !style.isEmpty {
            // Long-press an empty area → Edit → Customize → style.
            springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.62)).press(forDuration: 1.6)
            sleep(1); dumpTree(springboard, "edit")
            if tapFirst(springboard, ["Edit"]) {
                sleep(1)
                if tapFirst(springboard, ["Customize"]) {
                    sleep(2); dumpTree(springboard, "customize"); save("customize")
                    _ = tapFirst(springboard, [style])
                    sleep(2); save("customize-\(style)")
                }
            }
            // Leave the editor.
            springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.15)).tap(); sleep(1)
            XCUIDevice.shared.press(.home); sleep(2)
        }
        let icon = springboard.icons["Baton"]
        log("icon exists=\(icon.waitForExistence(timeout: 5)) frame=\(icon.exists ? icon.frame : .zero)")
        save("home")
    }

    func testSettings() {
        continueAfterFailure = true
        let prefs = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
        prefs.terminate(); prefs.launch(); sleep(3)
        var found = false
        for _ in 0..<8 {
            if prefs.cells["Apps"].exists && prefs.cells["Apps"].isHittable { prefs.cells["Apps"].tap(); found = true; break }
            prefs.swipeUp(); sleep(1)
        }
        log("Apps found=\(found)"); sleep(2)
        let row = prefs.cells["Baton"]
        for _ in 0..<6 where !(row.exists && row.isHittable) { prefs.swipeUp(); sleep(1) }
        log("Baton row exists=\(row.exists) frame=\(row.exists ? row.frame : .zero)")
        if !row.exists { dumpTree(prefs, "settings") }
        save("settings-apps")
        if row.exists && row.isHittable { row.tap(); sleep(2); save("settings-baton") }
        prefs.terminate()
    }

    func testSpotlight() {
        continueAfterFailure = true
        XCUIDevice.shared.press(.home); sleep(2)
        springboard.swipeDown(); sleep(2)
        springboard.typeText("Baton"); sleep(3)
        save("spotlight")
        XCUIDevice.shared.press(.home); sleep(1)
    }
}
