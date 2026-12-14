import SwiftUI

private final class CardPanel: NSPanel {
    override var canBecomeKey: Bool { true }
}

private struct CardView: View {
    @ObservedObject var app: WidgetController
    var body: some View {
        AgendaCard(plan: app.agenda, floating: app.floating, loading: app.loading,
                   pin: app.toggleLevel, open: app.open)
    }
}

@main
@MainActor
private final class WidgetController: NSObject, NSApplicationDelegate, NSMenuDelegate, ObservableObject {
    static func main() {
        let app = NSApplication.shared
        let controller = WidgetController()
        app.setActivationPolicy(.accessory)
        app.delegate = controller
        withExtendedLifetime(controller) { app.run() }
    }

    @Published var agenda = Agenda(.empty, at: Date())
    @Published var floating = UserDefaults.standard.bool(forKey: "floating")
    @Published var loading = false

    private let ledger = LedgerReader()
    private let server = OmniServer()
    private let panel = CardPanel(contentRect: NSRect(origin: .zero, size: AgendaCard.size),
                                  styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    private let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)

    func applicationDidFinishLaunching(_ notification: Notification) {
        panel.contentView = NSHostingView(rootView: CardView(app: self))
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.isMovableByWindowBackground = true
        panel.becomesKeyOnlyIfNeeded = true
        panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenAuxiliary]
        if let screen = NSScreen.main?.visibleFrame {
            panel.setFrameTopLeftPoint(NSPoint(x: screen.maxX - panel.frame.width - 22, y: screen.maxY - 22))
        }
        panel.setFrameAutosaveName("OmniToday")
        applyLevel()
        panel.orderFrontRegardless()

        status.button?.image = NSImage(systemSymbolName: "calendar.day.timeline.left",
                                       accessibilityDescription: "Omni Today")
        status.button?.toolTip = "Omni Today"
        let menu = NSMenu()
        menu.delegate = self
        status.menu = menu

        refresh()
        let timer = Timer.scheduledTimer(timeInterval: 1.5, target: self, selector: #selector(refresh),
                                         userInfo: nil, repeats: true)
        timer.tolerance = 0.15
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(refresh),
            name: NSWorkspace.didWakeNotification, object: nil)
    }

    @objc private func refresh() {
        Task {
            let plan = await ledger.agenda()
            if agenda != plan { agenda = plan }
        }
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        let text = agenda.language.text
        menu.removeAllItems()
        func add(_ title: String, _ action: Selector, _ key: String = "") {
            menu.addItem(withTitle: title, action: action, keyEquivalent: key).target = self
        }
        add(text("打开 Omni 日历", "Open Omni Calendar"), #selector(calendar))
        add(text("新建计划…", "New Entry…"), #selector(newEntry), "n")
        add(text("实验监控", "Experiments"), #selector(experiments))
        menu.addItem(.separator())
        add(panel.isVisible ? text("隐藏小组件", "Hide Widget") : text("显示小组件", "Show Widget"), #selector(togglePanel))
        add(floating ? text("固定到桌面", "Pin to Desktop") : text("置于最前", "Float on Top"), #selector(toggleLevel))
        menu.addItem(.separator())
        add(text("退出 Omni Today", "Quit Omni Today"), #selector(quit), "q")
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        panel.orderFrontRegardless()
        return true
    }

    func applicationWillTerminate(_ notification: Notification) { server.stop() }

    @objc private func quit() { NSApp.terminate(nil) }
    @objc private func calendar() { open(.calendar) }
    @objc private func newEntry() { open(.new) }
    @objc private func experiments() { open(.experiments) }

    @objc private func togglePanel() {
        if panel.isVisible { panel.orderOut(nil) }
        else { panel.orderFrontRegardless() }
    }

    @objc func toggleLevel() {
        floating.toggle()
        UserDefaults.standard.set(floating, forKey: "floating")
        applyLevel()
    }

    private func applyLevel() {
        panel.level = floating ? .floating : NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)
    }

    func open(_ link: CalendarLink) {
        guard !loading else { return }
        loading = true
        Task {
            defer { loading = false }
            do {
                try await server.connect()
                NSWorkspace.shared.open(link.url)
            } catch {
                let alert = NSAlert()
                alert.messageText = agenda.language.text("无法打开 Omni", "Could not open Omni")
                alert.informativeText = (error as? OmniServer.ServerError)?.message(agenda.language) ?? error.localizedDescription
                alert.runModal()
            }
        }
    }
}
