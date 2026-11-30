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
        if app.state != .runningForeground { app.activate() }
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
