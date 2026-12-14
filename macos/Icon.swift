// The app icon has a system margin. The 18 pt menu icon uses the full tile.
import AppKit

let source = URL(fileURLWithPath: "../public/icon.svg")
let output = URL(fileURLWithPath: CommandLine.arguments[1])
guard let icon = NSImage(contentsOf: source) else { fatalError("Cannot load Omni icon") }

// Use one physical pixel per grid line. Fewer cells keep the grid distinct
// from the ring at menu-bar and small Dock sizes.
func compactIcon(side: Int, width: Int) throws -> NSImage {
    let svg = try XMLDocument(contentsOf: source)
    guard let grid = try svg.nodes(forXPath: "//*[@id='grid']").first as? XMLElement else {
        fatalError("Omni icon is missing its grid")
    }
    let cells = width < 16 ? 4 : width < 40 ? 5 : 8
    let pixel = 256.0 / Double(width)
    let edge = cells == 8 ? 10 : 5
    let lines = (1..<cells).map { i -> String in
        let x = (Double(i * width / cells) + 0.5) * pixel
        return "M\(x) \(edge)V\(256 - edge)M\(edge) \(x)H\(256 - edge)"
    }
    grid.attribute(forName: "d")?.stringValue = lines.joined()
    grid.attribute(forName: "stroke-width")?.stringValue = String(pixel)
    grid.attribute(forName: "opacity")?.stringValue = side < 24 ? "0.29" : "0.36"
    guard let result = NSImage(data: svg.xmlData) else { fatalError("Invalid compact Omni icon") }
    return result
}

func render(side: Int, inset: Int, to url: URL) throws {
    let width = side - 2 * inset
    let art = side <= 64 ? try compactIcon(side: side, width: width) : icon
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    art.draw(in: CGRect(x: inset, y: inset, width: width, height: width))
    NSGraphicsContext.current = nil
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
}

for scale in [1, 2] {
    let suffix = scale == 2 ? "@2x.png" : ".png"
    for points in [16, 32, 128, 256, 512] {
        let side = points * scale
        try render(side: side, inset: Int((Double(side) / 10).rounded()),
            to: output.appendingPathComponent("icon_\(points)x\(points)\(suffix)"))
    }
    if CommandLine.arguments.count > 2 {
        let resources = URL(fileURLWithPath: CommandLine.arguments[2])
        try render(side: 18 * scale, inset: 0, to: resources.appendingPathComponent("OmniMenu" + suffix))
    }
}
