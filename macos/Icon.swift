// Render Omni's own vector mark at macOS icon sizes.
import AppKit

let icon = NSImage(contentsOfFile: "../public/icon.svg")!
let output = URL(fileURLWithPath: CommandLine.arguments[1])
for points in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let size = points * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        let c = NSGraphicsContext.current!.cgContext
        c.scaleBy(x: CGFloat(size) / 40, y: CGFloat(size) / 40)
        let square = CGRect(x: 4, y: 4, width: 32, height: 32)
        NSBezierPath(roundedRect: square, xRadius: 7, yRadius: 7).addClip()
        icon.draw(in: square)
        NSGraphicsContext.current = nil
        let suffix = scale == 2 ? "@2x" : ""
        let url = output.appendingPathComponent("icon_\(points)x\(points)\(suffix).png")
        try bitmap.representation(using: .png, properties: [:])!.write(to: url)
    }
}
