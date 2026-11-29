// objcdump <framework dir>: load it, print "Class -method" / "Class +method" for every ObjC class in its image.
import Foundation
import ObjectiveC

let path = CommandLine.arguments[1]
guard let b = Bundle(path: path), b.load(), let exe = b.executablePath else { print("load failed \(path)"); exit(1) }
let image = (exe as NSString).resolvingSymlinksInPath
var n: UInt32 = 0
guard let names = objc_copyClassNamesForImage(image, &n) else { print("no classes in \(image)"); exit(0) }
for i in 0..<Int(n) {
    let cn = String(cString: names[i])
    guard let c = objc_getClass(cn) as? AnyClass else { continue }
    for (cls, sign) in [(c, "-"), (object_getClass(c)!, "+")] {
        var mc: UInt32 = 0
        if let ms = class_copyMethodList(cls, &mc) {
            for j in 0..<Int(mc) { print("\(cn) \(sign)\(NSStringFromSelector(method_getName(ms[j])))") }
            free(ms)
        }
    }
    var pc: UInt32 = 0
    if let ps = class_copyPropertyList(c, &pc) {
        for j in 0..<Int(pc) { print("\(cn) @\(String(cString: property_getName(ps[j])))") }
        free(ps)
    }
}
