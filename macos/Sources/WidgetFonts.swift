import SwiftUI

// Match the Study Ledger choices with installed faces. The first available Latin
// and CJK families are combined into a Core Text cascade for mixed-script titles.
struct WidgetFonts: Equatable {
    let plan: String
    private let region: String

    init(_ settings: Ledger.Settings?) {
        let lang = settings?.lang ?? "zh-Hans"
        let choices: [String]
        switch lang {
        case "zh-Hans", "zh-Hant": choices = ["song", "kai", "hei", "brush"]
        case "ja": choices = ["mincho", "gothic", "maru", "fude"]
        default: choices = ["ledger", "didone", "renaissance", "grotesque"]
        }
        plan = choices.first { $0 == settings?.fonts?[lang] } ?? choices[0]
        region = lang == "zh-Hant" ? "TC" : "SC"
    }

    private func latin(_ bold: Bool) -> [String] {
        switch plan {
        case "didone": return bold ? ["Playfair Display", "Didot", "Bodoni 72"] : ["Lora", "Georgia"]
        case "renaissance", "kai": return ["EB Garamond", "Adobe Garamond Pro", "Garamond", "Palatino"]
        case "grotesque" where bold: return ["Bricolage Grotesque", "Helvetica Neue", "Arial"]
        case "grotesque", "hei", "gothic", "maru": return ["Work Sans", "Helvetica Neue", "Arial"]
        default: return bold ? ["Fraunces", "Iowan Old Style", "Georgia"] : ["Spectral", "Georgia", "Iowan Old Style"]
        }
    }

    private func cjk(_ bold: Bool) -> [String] {
        let kai = ["LXGW WenKai TC", "Kaiti " + region, "STKaiti"]
        let mincho = ["Shippori Mincho", "Hiragino Mincho ProN", "Yu Mincho"]
        switch plan {
        case "kai": return (bold ? ["ZCOOL XiaoWei"] : []) + kai
        case "hei", "grotesque": return ["Noto Sans " + region, "PingFang " + region]
        case "brush" where bold: return ["Ma Shan Zheng", "Xingkai " + region] + kai
        case "mincho": return mincho
        case "gothic": return ["Zen Kaku Gothic New", "Hiragino Kaku Gothic ProN"]
        case "maru": return ["Zen Maru Gothic", "Hiragino Maru Gothic ProN", "Hiragino Kaku Gothic ProN"]
        case "fude": return (bold ? ["Yuji Syuku", "Xingkai SC"] : []) + mincho
        default: return ["Noto Serif " + region, "Songti " + region]
        }
    }

    private func local(_ families: [String], _ size: CGFloat, bold: Bool) -> NSFont? {
        for family in families {
            if let font = NSFontManager.shared.font(withFamily: family, traits: bold ? .boldFontMask : [],
                                                     weight: bold ? 9 : 5, size: size) { return font }
        }
        return nil
    }

    func text(_ size: CGFloat, bold: Bool = false) -> Font {
        let base = local(latin(bold), size, bold: bold) ?? NSFont.systemFont(ofSize: size)
        guard let east = local(cjk(bold), size, bold: bold) else { return Font(base) }
        let cascade = NSFontDescriptor(name: east.fontName, size: size)
        let descriptor = NSFontDescriptor(name: base.fontName, size: size).addingAttributes([.cascadeList: [cascade]])
        return Font(NSFont(descriptor: descriptor, size: size) ?? base)
    }

    func mono(_ size: CGFloat) -> Font {
        if let font = local([plan == "renaissance" ? "Cutive Mono" : "IBM Plex Mono"], size, bold: false) {
            return Font(font)
        }
        return .system(size: size, design: .monospaced)
    }
}
