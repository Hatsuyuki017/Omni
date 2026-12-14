import Foundation

// Study Ledger stores wall-clock minutes, even on daylight-saving transition days.
struct Ledger: Decodable, Equatable {
    struct Category: Decodable, Equatable {
        let id: String?
        let name: String
    }

    struct Entry: Decodable, Equatable {
        let day: String
        let start, end: Int
        let categoryId, itemName, activityName, note: String?
    }

    struct Settings: Decodable, Equatable {
        let theme, lang: String?
        let fonts: [String: String]?
    }

    struct Palette: Decodable, Equatable {
        let id, bg, ink: String
        let cats: [String]

        static let warm = Palette(id: "warm", bg: "#f5f0eb", ink: "#2C2C2C", cats: ["#8b1a1a"])
        static let builtins: [Palette] = {
            guard let url = Bundle.main.url(forResource: "Palettes", withExtension: "json"),
                  let data = try? Data(contentsOf: url),
                  let palettes = try? JSONDecoder().decode([Palette].self, from: data) else { return [.warm] }
            return palettes
        }()
    }

    let settings: Settings?
    let palettes: [Palette]?
    var palette: Palette {
        palettes?.first { $0.id == settings?.theme }
            ?? Palette.builtins.first { $0.id == settings?.theme }
            ?? .warm
    }

    let entries: [Entry]
    let categories: [Category]?
    static let empty = Ledger(settings: nil, palettes: nil, entries: [], categories: nil)
}

enum InterfaceLanguage: String, Decodable {
    case zh, en

    func text(_ chinese: String, _ english: String) -> String {
        self == .en ? english : chinese
    }
}

// Only Omni's local owner writes this file. Other profiles live outside this directory.
struct OmniAppearance: Decodable {
    let palette: String
    let lang: InterfaceLanguage
    let fonts: [String: String]

    var settings: Ledger.Settings {
        Ledger.Settings(theme: palette, lang: lang == .zh ? "zh-Hans" : "en", fonts: fonts)
    }
}

// Owner-only snapshot. Terminal runs never displace a running experiment.
struct ExperimentSummary: Decodable {
    struct Run: Decodable {
        let name, status: String
        let project: String?
        let step, total, eta: Double?
        let updated: Double
        let offline: Bool
    }

    let updated: Double
    let runs: [Run]

    struct Row: Equatable {
        let name, detail, remaining: String
        let fraction: Double?
        let stale: Bool
    }

    func rows(at date: Date, language: InterfaceLanguage) -> [Row] {
        let now = date.timeIntervalSince1970
        let snapshotAge = now - updated / 1000
        return runs.filter { $0.status == "running" }.sorted { $0.updated > $1.updated }.map { run in
            let age = now - run.updated / 1000
            let stale = run.offline || !(-90...90).contains(snapshotAge) || !(-90...90).contains(age)
            var fraction: Double?
            if let total = run.total, let step = run.step, total > 0, step >= 0 {
                fraction = min(1, step / total)
            }
            let remaining: String
            if stale {
                remaining = language.text("数据过期", "Stale")
            } else if let eta = run.eta, eta >= 0, eta < 315_360_000 {
                let minutes = Int(ceil((eta - max(0, age)) / 60))
                let time = minutes >= 60 ? "\(minutes / 60)h \(minutes % 60)m" : "\(minutes)m"
                remaining = minutes > 0 ? language.text("约 \(time)", "~\(time)") : language.text("估算中", "Estimating")
            } else {
                remaining = language.text("运行中", "Running")
            }
            let detail = [run.project?.nonblank, run.name].compactMap { $0 }.joined(separator: " · ")
            return Row(name: run.name, detail: detail, remaining: remaining, fraction: fraction, stale: stale)
        }
    }
}

struct Agenda: Equatable {
    enum Phase { case past, current, next, later }

    struct Row: Equatable {
        let start, end: Int
        let title, detail: String
    }

    let language: InterfaceLanguage
    let fonts: WidgetFonts
    let palette: Ledger.Palette
    let date: String
    let weekday: String
    let minute: Int
    let rows: [Row]
    let experiments: [ExperimentSummary.Row]
    let unreadable: Bool

    init(_ ledger: Ledger?, at date: Date, zone: TimeZone = .autoupdatingCurrent,
         appearance: OmniAppearance? = nil, experiments: ExperimentSummary? = nil) {
        let language = appearance?.lang ?? .zh
        self.language = language
        self.experiments = experiments?.rows(at: date, language: language) ?? []
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        calendar.locale = Locale(identifier: "en_AU")
        let parts = calendar.dateComponents([.year, .month, .day, .weekday, .hour, .minute], from: date)
        let day = String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
        fonts = WidgetFonts(appearance?.settings ?? ledger?.settings)
        palette = Ledger.Palette.builtins.first { $0.id == appearance?.palette } ?? ledger?.palette ?? .warm
        let month = calendar.shortMonthSymbols[parts.month! - 1]
        self.date = language.text("\(parts.month!)月\(parts.day!)日", "\(parts.day!) \(month)")
        let index = parts.weekday! - 1
        weekday = language.text("周" + ["日", "一", "二", "三", "四", "五", "六"][index],
                                calendar.shortWeekdaySymbols[index])
        minute = parts.hour! * 60 + parts.minute!
        unreadable = ledger == nil

        rows = (ledger?.entries ?? [])
            .filter { $0.day == day && 0 <= $0.start && $0.start < $0.end && $0.end <= 1440 }
            .sorted { ($0.start, $0.end) < ($1.start, $1.end) }
            .map { entry in
                let category = ledger?.categories?.first { $0.id != nil && $0.id == entry.categoryId }?.name
                let title = entry.itemName?.nonblank ?? category?.nonblank ?? language.text("未命名计划", "Untitled")
                let detail = [entry.activityName?.nonblank, entry.note?.nonblank]
                    .compactMap { $0 }.joined(separator: " · ")
                return Row(start: entry.start, end: entry.end, title: title, detail: detail)
            }
    }

    var summary: String {
        guard !rows.isEmpty else { return "" }
        let unit = language.text("项", rows.count == 1 ? "item" : "items")
        return "\(rows.count) \(unit) · \(duration)"
    }

    var duration: String {
        let total = rows.reduce(0) { $0 + $1.end - $1.start }
        if language == .en {
            if total < 60 { return "\(total)m" }
            return "\(total / 60)h" + (total % 60 == 0 ? "" : " \(total % 60)m")
        }
        if total < 60 { return "\(total) 分钟" }
        return "\(total / 60) 小时" + (total % 60 == 0 ? "" : " \(total % 60) 分")
    }

    var focus: Int? { rows.firstIndex { $0.end > minute } ?? rows.indices.last }

    func phase(_ index: Int) -> Phase {
        if rows[index].end <= minute { return .past }
        if rows[index].start <= minute { return .current }
        return rows.firstIndex(where: { $0.start > minute }) == index ? .next : .later
    }

    static func time(_ minute: Int) -> String {
        String(format: "%02d:%02d", minute / 60, minute % 60)
    }
}

private extension String {
    var nonblank: String? {
        let text = trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }
}

/// Keep independent caches so a preference write never invalidates the calendar.
private struct CachedFile<Value: Decodable> {
    let url: URL
    private struct Signature: Equatable {
        let inode, size: NSNumber?
        let modified: Date?
    }
    private var signature: Signature?
    private var cache: Value?

    init(_ url: URL) { self.url = url }

    mutating func read() throws -> Value {
        let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
        let stamp = Signature(inode: attributes[.systemFileNumber] as? NSNumber,
                              size: attributes[.size] as? NSNumber,
                              modified: attributes[.modificationDate] as? Date)
        if let cache, signature == stamp { return cache }
        let result = try JSONDecoder().decode(Value.self, from: Data(contentsOf: url))
        cache = result
        signature = stamp
        return result
    }
}

actor LedgerReader {
    private var ledger: CachedFile<Ledger>
    private var appearance: CachedFile<OmniAppearance>
    private var experiments: CachedFile<ExperimentSummary>

    init(file: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Study Ledger/ledger.json")) {
        ledger = CachedFile(file)
        appearance = CachedFile(file.deletingLastPathComponent().appendingPathComponent("omni-appearance.json"))
        experiments = CachedFile(file.deletingLastPathComponent().appendingPathComponent("omni-experiments.json"))
    }

    func read() -> Ledger? {
        do { return try ledger.read() }
        catch CocoaError.fileReadNoSuchFile, CocoaError.fileNoSuchFile { return .empty }
        catch { return nil }
    }

    func agenda(at date: Date = Date(), zone: TimeZone = .autoupdatingCurrent) -> Agenda {
        Agenda(read(), at: date, zone: zone, appearance: try? appearance.read(), experiments: try? experiments.read())
    }
}
