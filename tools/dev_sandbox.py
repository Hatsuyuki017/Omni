#!/usr/bin/env python3
"""Serve one disposable local Omni instance. Use a fresh browser profile for each run."""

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


if __name__ == "__main__":
    with sandbox() as http:
        print(f"Omni DEV  http://127.0.0.1:{http.server_port}/", flush=True)
        print("请用独立浏览器配置和模拟数据。Omni Cloud 链接仍通往正式站。", flush=True)
        print("Outlook 已禁用，按 Ctrl+C 停止并清除临时服务数据。", flush=True)
        try:
            http.serve_forever()
        except KeyboardInterrupt:
            pass
