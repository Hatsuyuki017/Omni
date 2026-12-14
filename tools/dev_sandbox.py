#!/usr/bin/env python3
"""Serve one disposable local Omni instance. Use a fresh browser profile for each run."""

import argparse
import secrets
import sys
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from server import Handler, OmniServer


class DevHandler(Handler):
    def end_headers(self):
        # Keep browser API calls and form submissions on this disposable origin.
        self.send_header("Content-Security-Policy", "connect-src 'self'; form-action 'self'")
        super().end_headers()

    # Loopback ports share browser cookies. Forward only this instance's session.
    def identity(self):
        pairs = self.headers.get("Cookie", "").split(";")
        del self.headers["Cookie"]
        for pair in pairs:
            name, _, value = pair.strip().partition("=")
            if name == self.server.cookie_name:
                self.headers["Cookie"] = "omni=" + value
                break
        return super().identity()

    def send_header(self, keyword, value):
        if keyword.lower() == "set-cookie":
            if not value.startswith("omni="):
                return
            value = value.replace("omni=", self.server.cookie_name + "=", 1)
        super().send_header(keyword, value)

    def api(self, path, query):
        if path in ("/api/research/fetch-pdf", "/api/research/metadata"):
            return self.reply({"error": "offline"}, 403)
        if path.startswith("/api/mail"):
            return self.reply({"error": "outlook_unavailable"}, 403)
        return super().api(path, query)


@contextmanager
def sandbox():
    with TemporaryDirectory(prefix="omni-dev-") as tmp:
        root = Path(tmp).resolve()
        notes = root / "notes"
        notes.mkdir()
        with OmniServer(0, root / "ledger.json", notes=notes, data=root / "data") as http:
            http.cookie_name = "omni_dev_" + secrets.token_hex(8)
            http.RequestHandlerClass = DevHandler
            yield http


class WidgetHandler(DevHandler):
    app_name = "omni-qa"


@contextmanager
def widget_sandbox():
    # A stable path and port shared only by the QA build and its local server.
    root = Path.home() / "Library/Application Support/Omni QA"
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with OmniServer(14173, root / "ledger.json", notes=root / "notes", data=root / "data") as http:
        http.cookie_name = "omni_qa_widget"
        http.RequestHandlerClass = WidgetHandler
        yield http


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widget", action="store_true", help="Use the isolated, persistent QA widget folder")
    args = parser.parse_args()
    with (widget_sandbox() if args.widget else sandbox()) as http:
        print(f"Omni QA  http://127.0.0.1:{http.server_port}/", flush=True)
        print("请用独立浏览器配置和模拟数据。Omni Cloud 链接通往测试站。Outlook 已禁用。", flush=True)
        print("小组件测试数据会保留。" if args.widget else "按 Ctrl+C 停止并清除临时服务数据。", flush=True)
        try:
            http.serve_forever()
        except KeyboardInterrupt:
            pass
