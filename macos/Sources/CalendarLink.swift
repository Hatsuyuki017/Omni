import AppKit

enum CalendarLink: String {
    case calendar = "/#/calendar"
    case new = "/#/calendar/new"
    case experiments = "/#/experiments"
    static let origin = "http://127.0.0.1:4173"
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
                  health.ok, health.app == "omni" else { throw ServerError.occupied }
            return true
        } catch URLError.cannotConnectToHost {
            return false
        }
    }

    // Packaged builds include the local site. Source builds follow the checkout.
    func connect() async throws {
        if try await online() { return }
        if process?.isRunning != true {
            let task = Process()
            if let site = Bundle.main.resourceURL?.appendingPathComponent("LocalSite"),
               FileManager.default.fileExists(atPath: site.appendingPathComponent("server.py").path) {
                task.currentDirectoryURL = site
                task.executableURL = URL(fileURLWithPath: "/usr/bin/env")
                task.arguments = ["python3", "-B", "-E", "-s", site.appendingPathComponent("server.py").path]
            } else {
                guard let path = Bundle.main.url(forResource: "Project", withExtension: "txt"),
                      let root = try? String(contentsOf: path, encoding: .utf8) else { throw ServerError.missing }
                task.currentDirectoryURL = URL(fileURLWithPath: root)
                task.executableURL = task.currentDirectoryURL?.appendingPathComponent("start.sh")
                task.arguments = ["--no-open"]
            }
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
            if Bundle.main.url(forResource: "server", withExtension: "py", subdirectory: "LocalSite") != nil,
               self != .occupied {
                return language.text("无法启动本机 Omni 服务。请检查是否已安装 Python 3.9 或更新版本。", "Could not start the local Omni server. Check that Python 3.9 or later is installed.")
            }
            switch self {
            case .occupied: return language.text("地址 127.0.0.1:4173 正被其他服务占用。", "Another service is running at 127.0.0.1:4173.")
            case .missing: return language.text("无法运行项目中的 start.sh。若已移动项目，请重新构建小组件。", "Could not run start.sh. Rebuild the widget if the project has moved.")
            case .unavailable: return language.text("请在项目目录执行 ./start.sh 检查启动信息。", "Run ./start.sh in the project folder to see why the server did not start.")
            }
        }
    }
}
