import AppKit

enum CalendarLink: String {
    case calendar = "/#/calendar"
    case new = "/#/calendar/new"
    case experiments = "/#/experiments"
    static let origin = "http://127.0.0.1:14173"
    var url: URL { URL(string: Self.origin + rawValue)! }
}

@MainActor
final class OmniServer {
    private var process: Process?

    private struct Health: Decodable {
        let app: String
        let ok: Bool
    }

    private func online() async throws -> Bool {
        let url = URL(string: CalendarLink.origin + "/api/health")!
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 1.5)
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard response.url == url, (response as? HTTPURLResponse)?.statusCode == 200,
                  let health = try? JSONDecoder().decode(Health.self, from: data),
                  health.ok, health.app == "omni-qa" else { throw ServerError.occupied }
            return true
        } catch URLError.cannotConnectToHost {
            return false
        }
    }

    // The app bundle contains the project path recorded by the local build.
    // Don't guess a path relative to where someone has copied the .app.
    func connect() async throws {
        if try await online() { return }
        if process?.isRunning != true {
            guard let path = Bundle.main.url(forResource: "Project", withExtension: "txt"),
                  let root = try? String(contentsOf: path, encoding: .utf8) else { throw ServerError.missing }
            let task = Process()
            task.currentDirectoryURL = URL(fileURLWithPath: root)
            task.executableURL = URL(fileURLWithPath: "/usr/bin/env")
            task.arguments = ["python3", "tools/dev_sandbox.py", "--widget"]
            do { try task.run() } catch { throw ServerError.missing }
            process = task
        }
        for _ in 0..<40 {
            try await Task.sleep(nanoseconds: 150_000_000)
            if try await online() { return }
            if process?.isRunning != true { break }
        }
        throw ServerError.unavailable
    }

    func stop() {
        if let process, process.isRunning { process.terminate() }
    }

    enum ServerError: Error {
        case occupied, missing, unavailable
        func message(_ language: InterfaceLanguage) -> String {
            switch self {
            case .occupied: return language.text("地址 127.0.0.1:14173 正被其他服务占用。", "Another service is running at 127.0.0.1:14173.")
            case .missing: return language.text("无法运行项目中的 tools/dev_sandbox.py。若已移动项目，请重新构建小组件。", "Could not run tools/dev_sandbox.py. Rebuild the widget if the project has moved.")
            case .unavailable: return language.text("请在项目目录执行 python3 tools/dev_sandbox.py --widget 检查启动信息。", "Run python3 tools/dev_sandbox.py --widget in the project folder to see why the server did not start.")
            }
        }
    }
}
