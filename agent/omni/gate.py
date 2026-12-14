"""Test-only HTTPS transport. No production hosts or browser cookies."""
from contextlib import closing
import http.client
import json
import os
from pathlib import Path
import re
import threading
from urllib.parse import urlencode

HOST = "omni-test-hatsuyuki017.onrender.com"
ORIGIN = "https://" + HOST


class GateError(Exception):
    pass


class Invitation:
    def __init__(self):
        self.cookie = None
        self.lock = threading.Lock()

    def session(self, expired=None):
        # Concurrent uploads share one gate session. A restart invalidates it.
        with self.lock:
            if self.cookie and self.cookie != expired:
                return self.cookie
            self.cookie = None
            try:
                path = Path(os.getenv("OMNI_TEST_INVITE_FILE", "~/.config/omni-cloud-test/invite.txt")).expanduser()
                invite = path.read_text(encoding="utf-8").strip()
            except (OSError, ValueError, RuntimeError):
                raise GateError("请通过 OMNI_TEST_INVITE_FILE 指定测试口令文件") from None
            if not invite or len(invite) > 1024:
                raise GateError("请检查测试口令文件")
            with closing(http.client.HTTPSConnection(HOST, timeout=8)) as conn:
                conn.request("POST", "/__gate", urlencode({"invite": invite}), {
                    "Origin": ORIGIN, "Content-Type": "application/x-www-form-urlencoded"})
                response = conn.getresponse()
                cookie = response.getheader("Set-Cookie", "").partition(";")[0]
                if (response.status != 303 or response.getheader("Location") != "/omni/"
                        or not re.fullmatch(r"__Host-omni-test=[A-Za-z0-9_-]{43}", cookie)):
                    raise GateError("未通过测试站门禁，请检查口令或稍后重试")
                self.cookie = cookie
                return cookie

    def post(self, token, payload, limit=4096):
        expired = None
        for _ in range(2):
            cookie = self.session(expired)
            with closing(http.client.HTTPSConnection(HOST, timeout=8)) as conn:
                conn.request("POST", "/api/omni/agent", payload, {
                    "Origin": ORIGIN, "Content-Type": "application/json",
                    "Authorization": "Bearer " + token, "Cookie": cookie})
                response = conn.getresponse()
                raw = response.read(limit)
                # A revoked device credential is not an expired gate session.
                if response.status == 401 and json.loads(raw) == {"error": "请先输入测试口令"}:
                    expired = cookie
                    continue
                return response.status, raw
        raise GateError("测试站会话已失效")


gate = Invitation()
