// snapstyle <ktx...>: main.mm's baton_snapshot_style on each file (chunks, size, first void-extent RGBA, style).
import Foundation

for path in CommandLine.arguments.dropFirst() {
    guard let file = FileManager.default.contents(atPath: path) else { print("\(path) unreadable"); continue }
    let b = [UInt8](file)
    func u32(_ a: [UInt8], _ o: Int) -> Int { Int(a[o]) | Int(a[o+1]) << 8 | Int(a[o+2]) << 16 | Int(a[o+3]) << 24 }
    var info = "\((path as NSString).lastPathComponent) bytes=\(b.count)"
    guard b.count >= 16, Array(b[0..<8]) == [0x41, 0x41, 0x50, 0x4c, 0x0d, 0x0a, 0x1a, 0x0a] else { print(info + " magic=\(Array(b.prefix(8))) style=nil"); continue }
    var p = 8, w = 0, h = 0
    var blocks: [UInt8]? = nil
    var chunks: [String] = []
    while p + 8 <= b.count {
        let len = u32(b, p)
        let tag = String(bytes: b[(p+4)..<(p+8)], encoding: .ascii) ?? "?"
        chunks.append("\(tag):\(len)")
        if p + 8 + len > b.count { chunks.append("TRUNC"); break }
        let body = Array(b[(p+8)..<(p+8+len)])
        if tag == "HEAD" && len >= 32 { w = u32(body, 24); h = u32(body, 28) }
        else if tag == "astc" { blocks = body }
        else if tag == "LZFS" && len > 4 {
            blocks = (try? (Data(body[4...]) as NSData).decompressed(using: .lzfse)).map { [UInt8]($0 as Data) }
        }
        p += 8 + len
    }
    info += " chunks=\(chunks.joined(separator: ",")) w=\(w) h=\(h) astcBytes=\(blocks?.count ?? -1)"
    var style = "nil"
    if let bl = blocks, w > 0, let i = (0..<max(0, bl.count - 1)).first(where: { bl[$0] == 0xfc && bl[$0+1] == 0xfd }), i + 14 <= bl.count {
        let rgba = [bl[i+9], bl[i+11], bl[i+13]]
        style = Int(rgba[0]) + Int(rgba[1]) + Int(rgba[2]) < 300 ? "dark" : "light"
        info += " void@\(i) rgb=\(rgba)"
    }
    print(info + " style=\(style)")
}
