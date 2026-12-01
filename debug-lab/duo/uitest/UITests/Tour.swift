import XCTest

// Drives the already running Baton app: rotation and the composer keyboard. Env (via TEST_RUNNER_): OUTDIR, TAG.
final class Tour: XCTestCase {
    let env = ProcessInfo.processInfo.environment
    lazy var out = env["OUTDIR"] ?? "/tmp"
    lazy var tag = env["TAG"] ?? "x"
    var app: XCUIApplication!

    override func setUp() {
        continueAfterFailure = true
        app = XCUIApplication(bundleIdentifier: "com.batonai.app")
        log("state=\(app.state.rawValue)")
        if env["NOACTIVATE"] != "1" && app.state != .runningForeground { app.activate() }
    }

    func log(_ s: String) {
        let line = "\(Date().timeIntervalSince1970) \(tag) \(s)\n"
        let url = URL(fileURLWithPath: "\(out)/\(tag)-ui.txt")
        if let h = try? FileHandle(forWritingTo: url) { h.seekToEndOfFile(); h.write(line.data(using: .utf8)!); h.closeFile() }
        else { try? line.write(to: url, atomically: true, encoding: .utf8) }
    }

    func save(_ n: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/\(tag)-\(n).png"))
        log("shot \(n) orient=\(XCUIDevice.shared.orientation.rawValue) win=\(app.windows.firstMatch.frame)")
    }

    func turn(_ o: UIDeviceOrientation, _ n: String) {
        XCUIDevice.shared.orientation = o
        sleep(3)
        save(n)
    }

    func rotate(_ s: String = "") {
        save("portrait\(s)")
        turn(.landscapeLeft, "landL\(s)")
        turn(.landscapeRight, "landR\(s)")
        turn(.portrait, "portrait2\(s)")
    }

    func testHome() { rotate() }

    // Sets the simulated device orientation (ORIENT = UIDeviceOrientation raw) without touching Baton.
    func testTurn() {
        if let o = env["ORIENT"], let v = Int(o), let d = UIDeviceOrientation(rawValue: v) { XCUIDevice.shared.orientation = d; sleep(2) }
        log("turned orient=\(XCUIDevice.shared.orientation.rawValue)")
    }

    // Keyboard clip: TARGET composer|terminal, optional ORIENT (UIDeviceOrientation raw), FLOAT=1 (pinch to the floating
    // keyboard), TAPX/TAPY (points, fallback when the target is not hittable). MARK lines carry epoch times for trimming.
    func mark(_ m: String) { log("MARK \(m) \(String(format: "%.3f", Date().timeIntervalSince1970))") }
    func testType() {
        if let o = env["ORIENT"], let v = Int(o), let d = UIDeviceOrientation(rawValue: v) { XCUIDevice.shared.orientation = d; sleep(3) }
        for (i, v) in app.textViews.allElementsBoundByIndex.enumerated() {
            log("tv[\(i)] label=\(v.label) ph=\(v.placeholderValue ?? "") frame=\(v.frame) hit=\(v.isHittable)")
        }
        let terminal = env["TARGET"] == "terminal"
        let el = terminal ? app.textViews.matching(NSPredicate(format: "label CONTAINS[c] 'terminal'")).firstMatch
            : app.textViews.matching(NSPredicate(format: "placeholderValue CONTAINS[c] 'message'")).firstMatch
        let kb = app.keyboards.firstMatch
        let sample = { (what: String) in
            for i in 0..<12 { usleep(100_000); self.log("\(what) t+\(i * 100)ms kb=\(kb.exists ? kb.frame : .zero) el=\(el.exists ? el.frame : .zero)") }
        }
        // The shell starts the screen recording once it sees "ready", then creates the GO file.
        mark("ready")
        if let go = env["GO"] {
            for _ in 0..<200 where !FileManager.default.fileExists(atPath: go) { usleep(100_000) }
        }
        sleep(1)
        mark("tap")
        if el.exists && el.isHittable { el.tap() }
        else if let x = Double(env["TAPX"] ?? ""), let y = Double(env["TAPY"] ?? "") {
            app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y)).tap(); log("tapped at \(x),\(y)")
        } else { log("target not found"); return }
        sample("open")
        if !kb.exists { log("no keyboard after tap; waiting for a scripted focus"); sleep(3); sample("open2") }
        if env["FLOAT"] == "1", kb.exists {
            kb.pinch(withScale: 0.4, velocity: -2); sleep(2); log("after pinch kb=\(kb.exists ? kb.frame : .zero)")
        }
        mark("up"); save("up")
        if !kb.exists { log("no keyboard: not typing") }
        else if terminal || !el.exists { app.typeText("hello lab") } else { el.typeText("hello lab") }
        sleep(1); mark("typed"); save("typed")
        let text = app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'commit this to'")).firstMatch
        mark("close")
        if text.exists && text.isHittable { text.tap() } else { app.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.3)).tap() }
        sample("close")
        sleep(1); mark("closed"); save("closed")
        log("end kb=\(kb.exists) el=\(el.exists ? el.frame : .zero)")
    }

    func testLand() { save("portrait"); turn(.landscapeLeft, "landL"); turn(.landscapeRight, "landR"); turn(.portrait, "portrait2") }

    func testRotate3() { rotate(); rotate("-r2"); rotate("-r3") }

    // Composer keyboard open, type, close (tap on the message list).
    func testKeyboard() {
        let input = app.textViews.firstMatch
        log("input exists=\(input.waitForExistence(timeout: 5)) frame=\(input.frame)")
        guard input.exists else { return }
        save("kb0")
        let kb = app.keyboards.firstMatch
        input.tap()
        for i in 0..<6 { usleep(100_000); log("open t+\(i * 100)ms kb=\(kb.exists ? kb.frame : .zero) input=\(input.frame)") }
        sleep(2)
        log("kb open frame=\(kb.exists ? kb.frame : .zero) input=\(input.frame)")
        save("kb-open")
        input.typeText("Hello from the lab")
        sleep(1)
        save("kb-typed")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)).tap()
        for i in 0..<6 { usleep(100_000); log("close t+\(i * 100)ms kb=\(kb.exists ? kb.frame : .zero) input=\(input.frame)") }
        sleep(2)
        log("kb closed exists=\(kb.exists) input=\(input.frame)")
        save("kb-closed")
    }

    func testSession() {
        rotate()
        rotate("-r2")
        rotate("-r3")
        let input = app.textViews.firstMatch
        log("input exists=\(input.waitForExistence(timeout: 5)) frame=\(input.frame)")
        guard input.exists else { return }
        let kb = app.keyboards.firstMatch
        input.tap()
        // Frames while the keyboard animates in (follow/synced scroll, #326/#344).
        for i in 0..<6 {
            usleep(100_000)
            log("t+\(i * 100)ms kb=\(kb.exists ? kb.frame : .zero) input=\(input.frame)")
        }
        sleep(2)
        log("kb exists=\(kb.exists) frame=\(kb.exists ? kb.frame : .zero) input=\(input.frame)")
        save("kb")
        input.typeText("Hello from the lab")
        sleep(1)
        save("kb-typed")
        turn(.landscapeLeft, "kb-landL")
        log("kb land frame=\(kb.exists ? kb.frame : .zero) input=\(input.frame)")
        turn(.portrait, "kb-portrait2")
        log("kb back frame=\(kb.exists ? kb.frame : .zero) input=\(input.frame)")
    }
}
