import SwiftUI

@main @MainActor
struct AgendaTests {
    static func main() async throws {
        let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: temp) }
        let file = temp.appendingPathComponent("ledger.json")
        let reader = LedgerReader(file: file)

        let zone = TimeZone(identifier: "Australia/Adelaide")!
        let now = ISO8601DateFormatter().date(from: "2026-12-13T00:00:00Z")!
        let empty = Agenda(await reader.read(), at: now, zone: zone)
        precondition(!empty.unreadable && empty.rows.isEmpty && empty.focus == nil)
        let sample = """
        {
          "settings":{"theme":"warm"},
          "categories":[{"id":"c","name":"研究笔记"}],
          "entries":[
            {"day":"2026-12-13","start":840,"end":930,"itemName":"NeurIPS 2026","activityName":"论文阅读","note":"Causal Representation Learning"},
            {"day":"2026-12-13","start":1350,"end":1440,"itemName":"整理笔记"},
            {"day":"2026-12-13","start":540,"end":630,"itemName":"Advanced Optimisation","activityName":"习题"},
            {"day":"2026-12-13","start":630,"end":690,"categoryId":"c","note":"因果表示学习"},
            {"day":"2026-12-14","start":0,"end":15,"itemName":"整理笔记"},
            {"day":"2026-12-14","start":0,"end":0}
          ]
        }
        """
        try Data(sample.utf8).write(to: file, options: .atomic)
        let ledger = await reader.read()
        let plan = Agenda(ledger, at: now, zone: zone)
        precondition(plan.date == "12月13日" && plan.weekday == "周日" && plan.minute == 630)
        precondition(plan.rows.count == 4 && plan.duration == "5 小时 30 分")
        precondition(plan.focus == 1 && plan.rows[1].title == "研究笔记")
        precondition(plan.rows.indices.map(plan.phase) == [.past, .current, .next, .later])
        precondition(Agenda.time(1440) == "24:00")
        let midnight = Agenda(ledger, at: now.addingTimeInterval(13.5 * 3600), zone: zone)
        precondition(midnight.rows.count == 1 && midnight.minute == 0 && midnight.phase(0) == .current)
        precondition(Agenda(ledger, at: now, zone: .gmt).phase(0) == .next)
        precondition(Ledger.Palette.builtins.contains { $0.id == "kyoto" && $0.ink == "#222842" })

        let appearance = temp.appendingPathComponent("omni-appearance.json")
        let config = #"{"palette":"turing","lang":"zh","fonts":{"zh-Hans":"hei","en":"didone"}}"#
        let other = temp.appendingPathComponent("other-user")
        try FileManager.default.createDirectory(at: other, withIntermediateDirectories: true)
        try Data(config.utf8).write(to: other.appendingPathComponent("omni-appearance.json"))
        let owner = await reader.agenda(at: now, zone: zone)
        precondition(owner == plan)

        let monitor = temp.appendingPathComponent("omni-experiments.json")
        let stamp = Int(now.timeIntervalSince1970 * 1000)
        let runs = """
        {"updated":\(stamp),"runs":[
            {"name":"Done","updated":\(stamp),"status":"completed","offline":false},
            {"name":"Ablation · an especially long experiment name","status":"running","updated":\(stamp - 30000),
                "step":31,"total":100,"eta":2400,"offline":true},
            {"name":"Baseline","project":"NeurIPS26","status":"running","updated":\(stamp),
                "step":82,"total":100,"eta":5040,"offline":false},
            {"name":"Unknown total","status":"running","updated":\(stamp - 60000),"offline":false}
        ]}
        """
        try Data(runs.utf8).write(to: other.appendingPathComponent("omni-experiments.json"))
        let isolated = await reader.agenda(at: now, zone: zone)
        precondition(isolated.experiments.isEmpty)
        try Data(runs.utf8).write(to: monitor, options: .atomic)
        let active = await reader.agenda(at: now, zone: zone)
        let activeOnly = await reader.agenda(at: now, zone: TimeZone(identifier: "America/Los_Angeles")!)
        precondition(activeOnly.rows.isEmpty && activeOnly.experiments.count == 3)
        precondition(active.experiments.count == 3 && active.rows == plan.rows)
        precondition(active.experiments[0].detail == "NeurIPS26 · Baseline")
        precondition(active.experiments[0].fraction == 0.82 && active.experiments[0].remaining == "约 1h 24m")
        precondition(active.experiments[1].stale && active.experiments[1].remaining == "数据过期")
        precondition(active.experiments[2].fraction == nil && active.experiments[2].remaining == "运行中")
        let stale = await reader.agenda(at: now.addingTimeInterval(91), zone: zone)
        precondition(stale.experiments.allSatisfy { $0.stale })
        try Data("{".utf8).write(to: monitor, options: .atomic)
        let invalid = await reader.agenda(at: now, zone: zone)
        precondition(invalid == plan)
        try FileManager.default.removeItem(at: monitor)
        precondition(CalendarLink.experiments.url.absoluteString == "http://127.0.0.1:14173/#/experiments")

        try Data(config.utf8).write(to: appearance, options: .atomic)
        let styled = await reader.agenda(at: now, zone: zone)
        precondition(styled.rows == plan.rows && styled.language == .zh)
        precondition(styled.palette.id == "turing" && styled.fonts.plan == "hei")
        let en = config.replacingOccurrences(of: #""lang":"zh""#, with: #""lang":"en""#)
        try Data(en.utf8).write(to: appearance, options: .atomic)
        let english = await reader.agenda(at: now, zone: zone)
        precondition(english.language == .en && english.fonts.plan == "didone")
        precondition(english.date == "13 Dec" && english.weekday == "Sun" && english.summary == "4 items · 5h 30m")
        try Data(runs.utf8).write(to: monitor, options: .atomic)
        let experimentsEN = await reader.agenda(at: now.addingTimeInterval(60), zone: zone)
        precondition(experimentsEN.experiments[0].remaining == "~1h 23m")
        precondition(experimentsEN.experiments[1].remaining == "Stale")
        try FileManager.default.removeItem(at: monitor)
        try Data("{".utf8).write(to: appearance, options: .atomic)
        let badPrefs = await reader.agenda(at: now, zone: zone)
        precondition(badPrefs == plan && !badPrefs.unreadable)
        try FileManager.default.removeItem(at: appearance)
        let restored = await reader.agenda(at: now, zone: zone)
        let calendarData = try Data(contentsOf: file)
        precondition(restored == plan && calendarData == Data(sample.utf8))
        try Data(en.utf8).write(to: appearance, options: .atomic)
        try Data("{".utf8).write(to: file, options: .atomic)
        let broken = await reader.read()
        precondition(broken == nil)
        let failed = await reader.agenda(at: now, zone: zone)
        precondition(failed.unreadable && failed.language == .en && failed.palette.id == "turing")
        try Data(##"{"settings":{"theme":"x"},"palettes":[{"id":"x","bg":"#112233","ink":"#eeeeee","cats":["#ffff00"]}],"entries":[]}"##.utf8)
            .write(to: file, options: .atomic)
        let updated = await reader.read()
        precondition(updated?.palette.id == "x")
        precondition(CalendarLink.new.url.absoluteString == "http://127.0.0.1:14173/#/calendar/new")

        _ = NSApplication.shared
        try render(plan, as: "today")
        try render(empty, as: "empty")
        try render(styled, as: "owner-zh")
        try render(english, as: "owner-en")
        try render(active, as: "experiments-zh")
        try render(activeOnly, as: "experiments-only")
        try render(experimentsEN, as: "experiments-en")
        let scripts = [
            "zh-Hans": ["song", "kai", "hei", "brush"],
            "zh-Hant": ["song", "kai", "hei", "brush"],
            "ja": ["mincho", "gothic", "maru", "fude"],
            "en": ["ledger", "didone", "renaissance", "grotesque"]
        ]
        precondition(plan.fonts.plan == "song")
        for (lang, choices) in scripts {
            for choice in choices + ["unknown"] {
                let prefs = #""lang":"\#(lang)","fonts":{"\#(lang)":"\#(choice)","fr":"didone"}"#
                let json = sample.replacingOccurrences(of: #""theme":"warm""#, with: prefs)
                let data = try JSONDecoder().decode(Ledger.self, from: Data(json.utf8))
                let updated = Agenda(data, at: now, zone: zone)
                precondition(updated.fonts.plan == (choice == "unknown" ? choices[0] : choice))
                precondition(updated.rows == plan.rows)
                if choice != "unknown" { try render(updated, as: "font-\(lang)-\(choice)") }
            }
        }
        print("Omni Today tests passed")
    }

    static func render(_ plan: Agenda, as name: String) throws {
        let card = AgendaCard(plan: plan, floating: false, loading: false, pin: {}, open: { _ in })
        let window = NSPanel(contentRect: NSRect(origin: .zero, size: AgendaCard.size),
                             styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        let view = NSHostingView(rootView: card)
        window.contentView = view
        view.layoutSubtreeIfNeeded()
        precondition(view.bounds.size == AgendaCard.size)
        let image = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
        view.cacheDisplay(in: view.bounds, to: image)
        try image.representation(using: .png, properties: [:])!
            .write(to: URL(fileURLWithPath: "build/\(name).png"))
    }
}
