"""Device credentials and bounded snapshot outbox shared by local processes."""

import hashlib
import http.client
import json
import os
import re
from pathlib import Path
import sqlite3
import tempfile
from contextlib import closing
from urllib.parse import urlsplit


from .gate import ORIGIN as DEFAULT_URL, GateError, gate


class AgentError(Exception):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


def home():
    root = Path(os.getenv("OMNI_HOME", "~/.omni-test")).expanduser()
    root.mkdir(exist_ok=True, parents=True, mode=0o700)
    if root.stat().st_mode & 0o077:
        raise AgentError(f"请将 {root} 权限设为 700")
    return root


def encode(data):
    return json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def pack(snapshot):
    """Prefer current metrics and the log tail when histories grow large."""
    payload = encode(snapshot)
    if len(payload) > 128 * 1024 and "run" in snapshot:
        run = dict(snapshot["run"])
        while len(payload) > 128 * 1024 and run.get("history"):
            run["history"] = run["history"][::-2][::-1] if len(run["history"]) > 1 else []
            payload = encode(dict(snapshot, run=run))
        if len(payload) > 128 * 1024:
            run["log"] = run.get("log", "")[-4096:]
            payload = encode(dict(snapshot, run=run))
    return payload


class Client:
    def __init__(self, url, token):
        self.origin = url.rstrip("/")
        self.base = urlsplit(self.origin)
        if (not self.base.hostname or self.base.username is not None or not self.origin.isascii() or
                self.base.port == 0 or not self.origin.isprintable() or
                self.base.path or self.base.query or self.base.fragment or
                self.base.scheme not in ("http", "https") or
                (self.origin != DEFAULT_URL and self.base.hostname not in ("localhost", "127.0.0.1", "::1"))):
            raise AgentError("测试版仅支持 Omni 测试站和本机地址")
        if not isinstance(token, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{43}", token):
            raise AgentError("设备令牌无效")
        self.token = token
        # Rebinding a machine never forwards another device's snapshots.
        key = hashlib.sha256((self.origin + "\n" + token).encode()).hexdigest()
        self.outbox = home() / (key + ".sqlite3")

    @classmethod
    def load(cls):
        try:
            config = json.loads((home() / "device.json").read_text())
            return cls(config["url"], config["token"])
        except (FileNotFoundError, ValueError, KeyError, TypeError, AttributeError):
            raise AgentError("请先运行 omni login") from None

    def save(self):
        with tempfile.NamedTemporaryFile(dir=home(), delete=False) as file:
            file.write(encode({"url": self.origin, "token": self.token}))
        os.replace(file.name, home() / "device.json")

    def post(self, payload):
        if self.origin == DEFAULT_URL:
            try:
                status, raw = gate.post(self.token, payload)
                if status != 200:
                    raise AgentError(f"Omni HTTP {status}", status)
                return self.check_reply(raw)
            except GateError as exc:
                raise AgentError(str(exc)) from None
            except (OSError, http.client.HTTPException, ValueError):
                raise AgentError("无法连接测试站或响应无效") from None
        # Loopback never receives the QA invitation or a gate cookie.
        transport = http.client.HTTPSConnection if self.base.scheme == "https" else http.client.HTTPConnection
        conn = transport(self.base.hostname, self.base.port, timeout=5)
        try:
            conn.request("POST", "/api/omni/agent", payload, {
                "Content-Type": "application/json", "Origin": self.origin,
                "Authorization": "Bearer " + self.token,
            })
            response = conn.getresponse()
            if response.status != 200:
                raise AgentError(f"Omni HTTP {response.status}", response.status)
            return self.check_reply(response.read(4096))
        except (OSError, http.client.HTTPException, ValueError) as exc:
            raise AgentError("无法连接 Omni 或响应无效") from exc
        finally:
            conn.close()

    @staticmethod
    def check_reply(raw):
        result = json.loads(raw)
        if (not isinstance(result, dict) or result.get("ok") is not True
                or not isinstance(result.get("device"), str) or not result["device"]):
            raise AgentError("上报未获确认")
        return result

    def queue(self, snapshot):
        run = snapshot.get("run", {})
        self.outbox.touch(mode=0o600, exist_ok=True)
        with closing(sqlite3.connect(self.outbox, timeout=1)) as db, db:
            db.execute("CREATE TABLE IF NOT EXISTS queue(id TEXT PRIMARY KEY, ts INTEGER, body BLOB)")
            db.execute("INSERT INTO queue VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET "
                       "ts=excluded.ts,body=excluded.body WHERE excluded.ts>=queue.ts",
                       (run.get("id", ""), run.get("updated", snapshot["sampledAt"]), pack(snapshot)))
            db.execute("DELETE FROM queue WHERE id IN (SELECT id FROM queue ORDER BY ts DESC LIMIT -1 OFFSET 256)")

    def sync(self, limit=256):
        if not self.outbox.exists():
            return 0
        with closing(sqlite3.connect(self.outbox, timeout=1)) as db:
            rows = db.execute("SELECT id,body FROM queue ORDER BY ts DESC LIMIT ?", (limit,)).fetchall()
            failures = []
            for key, body in rows:
                try:
                    self.post(body)
                except AgentError as exc:
                    if exc.status not in (400, 413, 422):
                        raise
                    failures.append(exc)
                    continue
                # Another job may have updated the same snapshot while posting.
                with db:
                    db.execute("DELETE FROM queue WHERE id=? AND body=?", (key, body))
            if failures:
                raise failures[0]
            return len(rows)
