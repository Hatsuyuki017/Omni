#!/usr/bin/env python3
"""Serve Omni on loopback, sharing one Study Ledger file with the macOS widget."""

import argparse
import hashlib
import json
import mimetypes
import os
import re
import shutil
import sqlite3
import tempfile
import threading
from datetime import date
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, quote, unquote

from omni_db import Database, Problem, SESSION_TTL, appearance
from omni_mail import MailService, MailError
from omni_research import Research, ITEM_ID, MAX_FILE, CHUNK_LIMIT
import omni_metadata
from omni_experiments import Experiments

ROOT = Path(__file__).resolve().parent
LEDGER = Path.home() / "Library/Application Support/Study Ledger/ledger.json"
DATA = LEDGER.parents[1] / "Omni"
MAX_BODY = 16 * 1024 * 1024
RESEARCH_BODY = 32 * 1024 * 1024
# Static assets the sandboxed (opaque-origin) Notebook kernel frame may load with CORS.
KERNEL_ASSET = re.compile(r"/(?:vendor/pyodide/[\w.+-]+|research/kernel(?:\.html|-worker\.js|-frame\.js))")
ARXIV_PDF = re.compile(r"https://arxiv\.org/pdf/((?:\d{4}\.\d{4,5}|[a-z.-]+/\d{7})(?:v\d+)?)(?:\.pdf)?", re.I)
# Only the published pages and their photos from the private checkout.
NOTE_FILE = re.compile(r"(?:(?:[\w-]+/)?index(?:\.zh)?\.html|[\w-]+/slides/[\w-]+\.jpg)")


def validate_ledger(body):
    """Accept Study Ledger v1/v2, preserving unknown fields and original bytes."""
    def require(valid):
        if not valid:
            raise ValueError("Invalid Study Ledger data")

    def named_list(rows):
        return isinstance(rows, list) and all(
            isinstance(row, dict) and isinstance(row.get("name"), str) for row in rows
        )

    data = json.loads(body.decode("utf-8"), parse_constant=lambda _: require(False))
    require(isinstance(data, dict) and isinstance(data.get("settings", {}), dict))
    require(named_list(data.get("categories")) and isinstance(data.get("entries"), list))
    for category in data["categories"]:
        require(named_list(category.get("items", [])) and named_list(category.get("activities", [])))
    for entry in data["entries"]:
        require(isinstance(entry, dict) and isinstance(entry.get("day"), str))
        require(date.fromisoformat(entry["day"]).isoformat() == entry["day"])
        start, end = entry.get("start"), entry.get("end")
        require(type(start) is int and type(end) is int)
        # Older versions may include a zero-length second half at midnight.
        require(0 <= start < end <= 1440 or start == end == 0)
        for key in ("id", "categoryId", "itemName", "activityName", "note"):
            require(isinstance(entry.get(key, ""), str))


def read_ledger(path):
    try:
        body = path.read_bytes()
    except FileNotFoundError:
        return b"null"
    validate_ledger(body)
    return body


def write_ledger(path, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    try:
        with tmp:
            tmp.write(body)
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def etag(body):
    return '"' + hashlib.sha256(body).hexdigest() + '"'


class OmniServer(ThreadingHTTPServer):
    request_queue_size = 64

    def __init__(self, port, ledger, public=ROOT / "public", notes=ROOT / ".upstream/NeurIPS26", data=None):
        if data is None:
            data = DATA if ledger == LEDGER else ledger.with_suffix(".omni")
        self.db = Database(data)
        self.mail = MailService(data)
        self.research = Research(self.db)
        self.experiments = Experiments(self.db, lambda body: write_ledger(ledger.with_name("omni-experiments.json"), body))
        self.appearance_file = ledger.with_name("omni-appearance.json")
        self.appearance_lock = threading.Lock()
        self.ledger = ledger
        self.ledger_lock = threading.Lock()
        self.public = public
        self.notes = notes
        super().__init__(("127.0.0.1", port), Handler)
        with self.db.connect() as conn:
            if conn.execute("SELECT 1 FROM experiment_mirrors LIMIT 1").fetchone():
                self.experiments.start()

    def server_close(self):
        self.experiments.stop.set()
        super().server_close()


class Handler(BaseHTTPRequestHandler):
    timeout = 10

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if self.kernel_asset():
            # Public runtime files only: the sandboxed kernel has an opaque origin.
            self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
            self.send_header("Access-Control-Allow-Origin", "*")
        else:
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "frame-ancestors 'self'; base-uri 'self'; object-src 'none'")
        super().end_headers()

    def allowed(self):
        # Reject DNS rebinding and foreign origins even for simple requests.
        host = self.headers.get("Host")
        port = self.server.server_port
        suffix = f":{port}" if port != 80 else ""
        if host not in ("127.0.0.1" + suffix, "localhost" + suffix):
            return False
        origin = self.headers.get("Origin", "http://" + host)
        if origin == "null" and self.command in ("GET", "HEAD") and self.kernel_asset():
            return True
        return origin == "http://" + host

    def kernel_asset(self):
        return bool(KERNEL_ASSET.fullmatch(self.path.partition("?")[0]))

    def respond(self, status, body=b"", tag=None):
        self.send_response(status)
        if body:
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
        if hasattr(self, "new_token"):
            age = SESSION_TTL if self.new_token else 0
            self.send_header("Set-Cookie", f"omni={self.new_token}; Max-Age={age}; Path=/; HttpOnly; SameSite=Lax")
        if tag:
            self.send_header("ETag", tag)
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def reply(self, value, status=200):
        return self.respond(status, json.dumps(value, ensure_ascii=False).encode())

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not self.allowed():
            return self.respond(403)
        path, _, query = self.path.partition("?")
        if path == "/api/health":
            return self.respond(200, b'{"ok":true,"app":"omni"}')
        if path.startswith("/api/"):
            if path != "/api/mail/callback" and self.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site"):
                return self.respond(403)
            return self.dispatch(path, query)
        try:
            self.serve_file(unquote(path, errors="strict"))
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (OSError, ValueError, RuntimeError):
            self.respond(404)

    def do_POST(self):
        if not self.allowed() or self.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site"):
            return self.respond(403)
        path, _, query = self.path.partition("?")
        self.dispatch(path, query)

    do_PUT = do_POST
    do_DELETE = do_POST

    def identity(self):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
        except CookieError:
            cookie.clear()
        self.token = cookie["omni"].value if "omni" in cookie else ""
        return self.server.db.user(self.token)

    def dispatch(self, path, query=""):
        try:
            self.api(path, query)
        except (MailError, Problem) as exc:
            self.reply({"error": exc.code, **getattr(exc, "detail", {})}, exc.status)
        except (ValueError, RecursionError):
            self.reply({"error": "invalid_data"}, 422)
        except (sqlite3.Error, OSError):
            self.reply({"error": "storage"}, 500)

    def body_size(self, limit):
        if "Transfer-Encoding" in self.headers or "Content-Length" not in self.headers:
            raise Problem("size_required", 411)
        size = int(self.headers["Content-Length"])
        if not 0 < size <= limit:
            raise Problem("size_limit", 413)
        return size

    def read_body(self, limit=MAX_BODY):
        if self.headers.get_content_type() != "application/json":
            raise Problem("json_required", 415)
        size = self.body_size(limit)
        body = self.rfile.read(size)
        if len(body) != size:
            raise Problem("incomplete")
        return body

    def api(self, path, query):
        db, mail = self.server.db, self.server.mail
        if path == "/api/omni/agent" and self.command == "POST":
            return self.reply(self.server.experiments.report(
                self.headers.get("Authorization", ""), json.loads(self.read_body(128 * 1024))))
        user = self.identity()
        method = "GET" if self.command == "HEAD" else self.command
        action = (method, path)
        if action == ("GET", "/api/session"):
            return self.reply({"user": user, "appearance": db.get_appearance(user["id"]) if user else None})
        if action == ("GET", "/api/mail/callback"):
            result = "signed_out"
            if user and user["protected"] and self.command == "GET":
                values = dict(parse_qsl(query, max_num_fields=20))
                try:
                    mail.callback(user["id"], values.get("state"), values.get("code"), values.get("error"))
                    result = "connected"
                except MailError as exc:
                    result = exc.code
            self.send_response(303)
            self.send_header("Location", "/#/account/" + result)
            return self.end_headers()
        if action != ("POST", "/api/login"):
            if not user or self.headers.get("X-Omni-User", user["id"]) != user["id"]:
                raise Problem("signed_out", 401)
            uid = user["id"]
            if path.startswith("/api/mail") and not user["protected"]:
                raise Problem("password_required", 403)
            if path == "/api/omni/experiments":
                if self.headers.get("X-Omni-User") != uid:
                    raise Problem("signed_out", 401)
                if method == "GET":
                    return self.reply(self.server.experiments.snapshot(uid))
                if method == "POST":
                    return self.reply(self.server.experiments.handle(uid, json.loads(self.read_body(8192))))
                raise Problem("method", 405)
            if path == "/api/ledger":
                ledger = self.server.ledger if user["owner"] else db.root / uid / "ledger.json"
                if method == "GET":
                    return self.get_ledger(ledger)
                if method == "PUT":
                    return self.put_ledger(ledger, self.read_body())
            if action == ("GET", "/api/documents"):
                return self.reply(db.documents(uid))
            if path == "/api/homepage":
                if self.headers.get("X-Omni-User") != uid:
                    raise Problem("signed_out", 401)
                if method == "GET":
                    return self.reply(db.get_homepage(uid))
                if method == "PUT":
                    data = json.loads(self.read_body(32 * 1024).decode("utf-8"))
                    return self.reply(db.save_homepage(uid, data))
                return self.respond(404)
            if action == ("GET", "/api/mail"):
                return self.reply(mail.summary(uid))
            if path.startswith("/api/research/"):
                return self.research_api(uid, method, path[len("/api/research/"):], query)
        if method not in ("POST", "PUT"):
            return self.respond(404)
        data = json.loads(self.read_body().decode("utf-8"))
        if not isinstance(data, dict):
            raise Problem("invalid_data")
        if action == ("POST", "/api/login"):
            self.new_token = db.authenticate(data.get("username"), data.get("password"), self.token)
        elif action == ("POST", "/api/password"):
            if not data.get("password"):
                raise Problem("invalid_password")
            self.new_token = db.authenticate(user["username"], data.get("current", ""), self.token,
                                             data.get("password", ""), uid)
        elif action == ("POST", "/api/logout"):
            db.logout(self.token)
            self.new_token = ""
        elif action == ("POST", "/api/members"):
            db.create_member(user, data.get("username"), data.get("password"))
        elif action == ("PUT", "/api/documents"):
            return self.reply(db.save(uid, data))
        elif action == ("PUT", "/api/appearance"):
            body = json.dumps(appearance(data))
            with self.server.appearance_lock:
                db.save(uid, {"appearance": {"body": body}}, settings=True)
                if user["owner"]:
                    write_ledger(self.server.appearance_file, body.encode())
        elif action == ("POST", "/api/mail/connect"):
            if self.headers["Host"] != "127.0.0.1:4173":
                raise Problem("callback_host")
            return self.reply({"url": mail.start(uid, data.get("clientId", ""))})
        elif action == ("POST", "/api/mail/refresh"):
            return self.reply(mail.summary(uid, refresh=True))
        elif action == ("POST", "/api/mail/disconnect"):
            return self.reply(mail.disconnect(uid))
        else:
            return self.respond(404)
        self.respond(204)

    def research_api(self, uid, method, path, query):
        """Literature, notes, ink, notebooks and files. Every call is scoped to the signed-in account."""
        store = self.server.research
        params = dict(parse_qsl(query, max_num_fields=20))
        parts = path.split("/")
        json_body = lambda: json.loads(self.read_body(RESEARCH_BODY).decode("utf-8"))
        if method == "GET" and path == "items":
            return self.reply(store.list(uid, trash=params.get("trash") == "1"))
        if parts[0] == "items" and len(parts) >= 2 and ITEM_ID.fullmatch(parts[1]):
            item_id = parts[1]
            if len(parts) == 2:
                if method == "GET":
                    return self.reply(store.get(uid, item_id))
                if method == "PUT":
                    data = json_body()
                    if not isinstance(data, dict):
                        raise Problem("invalid_item", 422)
                    return self.reply(store.save(uid, item_id, data))
                if method == "DELETE":
                    if params.get("purge") == "1":
                        return self.reply(store.purge(uid, item_id))
                    return self.reply(store.trash(uid, item_id))
            if parts[2:] == ["restore"] and method == "POST":
                return self.reply(store.trash(uid, item_id, restore=True))
            if parts[2:] == ["history"] and method == "GET":
                return self.reply(store.history(uid, item_id))
            if len(parts) == 4 and parts[2] == "history" and parts[3].isdigit() and method == "GET":
                return self.reply(store.history(uid, item_id, int(parts[3])))
        if path == "positions" and method == "GET":
            return self.reply(store.positions(uid))
        if parts[0] == "positions" and len(parts) == 2:
            if method == "GET":
                return self.reply(store.position(uid, parts[1]))
            if method == "PUT":
                return self.reply(store.position(uid, parts[1], json.loads(self.read_body(64 * 1024).decode())))
        if path == "search" and method == "GET":
            kinds = set(params["kinds"].split(",")) if params.get("kinds") else None
            return self.reply(store.search(uid, params.get("q", ""), kinds))
        if path == "search/state" and method == "GET":
            return self.reply(store.search_state(uid))
        if path == "search/rebuild" and method == "POST":
            return self.reply(store.rebuild_search(uid))
        if path == "usage" and method == "GET":
            return self.reply(store.usage(uid))
        if path == "files" and method == "GET":
            return self.reply(store.file_list(uid))
        if path == "uploads" and method == "POST":
            return self.reply(store.upload_begin(uid, self.json_object()))
        if parts[0] == "uploads" and len(parts) in (2, 3):
            if len(parts) == 3 and parts[2] == "complete" and method == "POST":
                return self.reply(store.upload_complete(uid, parts[1]))
            if len(parts) == 2 and method == "GET":
                return self.reply(store.upload_status(uid, parts[1]))
            if len(parts) == 2 and method == "PUT":
                offset = params.get("offset", "")
                if not offset.isdigit():
                    raise Problem("invalid_offset", 422)
                size = self.body_size(CHUNK_LIMIT)
                return self.reply(store.upload_append(uid, parts[1], int(offset), self.rfile, size))
            if len(parts) == 2 and method == "DELETE":
                return self.reply(store.upload_cancel(uid, parts[1]))
        if path == "files" and method == "POST":
            size = self.body_size(MAX_FILE)
            return self.reply(store.store(uid, self.rfile, size, self.headers.get_content_type()))
        if parts[0] == "files" and len(parts) == 2 and method == "GET":
            return self.send_research_file(*store.open_file(uid, parts[1]), params.get("name", ""))
        if parts[0] == "files" and len(parts) == 3 and parts[2] == "goodnotes" and method == "POST":
            return self.reply(store.inspect_goodnotes(uid, parts[1]))
        if path == "metadata" and method == "POST":
            data = self.json_object()
            return self.reply(omni_metadata.lookup(data.get("id", "")))
        if path == "fetch-pdf" and method == "POST":
            data = self.json_object()
            match = ARXIV_PDF.fullmatch(str(data.get("url", "")))
            if not match:
                raise Problem("unsupported_source", 422)
            return self.reply(self.fetch_arxiv_pdf(uid, match.group(1)))
        if path == "export/plan" and method == "GET":
            return self.reply(store.export_plan(uid, params.get("id") or None))
        if path == "export" and method == "GET":
            volume = params.get("volume")
            if volume is not None and not re.fullmatch(r"[1-9][0-9]{0,3}", volume):
                raise Problem("invalid_data", 422)
            blob = store.export(uid, params.get("id") or None, int(volume) if volume else None, params.get("set"))
            name = "omni-research-" + (params.get("id") or "library") + (f".part{volume}" if volume else "") + ".zip"
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Length", str(len(blob)))
            self.send_header("Content-Disposition", f'attachment; filename="{name}"')
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(blob)
            return
        if path == "import" and method == "POST":
            if self.headers.get_content_type() != "application/zip":
                raise Problem("zip_required", 415)
            size = self.body_size(MAX_FILE)
            blob = self.rfile.read(size)
            if len(blob) != size:
                raise Problem("incomplete")
            return self.reply(store.restore(uid, blob, overwrite=params.get("overwrite") == "1"))
        if path == "collect" and method == "POST":
            return self.reply(store.collect_report(uid))
        return self.respond(404)

    def json_object(self):
        data = json.loads(self.read_body().decode("utf-8"))
        if not isinstance(data, dict):
            raise Problem("invalid_data")
        return data

    def fetch_arxiv_pdf(self, uid, identifier):
        """Download an open arXiv PDF the user asked for into their own file store."""
        import urllib.request
        request = urllib.request.Request("https://arxiv.org/pdf/" + identifier,
                                         headers={"User-Agent": omni_metadata.AGENT})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                size = int(response.headers.get("Content-Length") or 0)
                if size:
                    return self.server.research.store(uid, response, size, "application/pdf")
                data = response.read(MAX_FILE + 1)
        except OSError:
            raise Problem("download_failed", 502) from None
        import io
        return self.server.research.store(uid, io.BytesIO(data), len(data), "application/pdf")

    def send_research_file(self, path, size, mime, name):
        """Serve a stored file with byte ranges so large PDFs open quickly."""
        start, end = 0, size - 1
        ranged = self.headers.get("Range", "")
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", ranged.strip())
        if match and (match.group(1) or match.group(2)):
            if match.group(1):
                start = int(match.group(1))
                end = min(int(match.group(2)), size - 1) if match.group(2) else size - 1
            else:
                start = max(0, size - int(match.group(2)))
            if start > end or start >= size:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                return self.end_headers()
        safe = re.sub(r'[^\w. ()\[\]-]+', "_", name)[:120]
        # Uploaded HTML or SVG must never run as a page on this origin.
        if mime not in ("application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp",
                        "text/plain", "text/csv", "application/json"):
            mime = "application/octet-stream"
        with path.open("rb") as source:
            source.seek(start)
            self.send_response(206 if match and ranged else 200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Accept-Ranges", "bytes")
            if match and ranged:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            if safe:
                self.send_header("Content-Disposition", f'inline; filename="{safe}"')
            self.end_headers()
            if self.command != "HEAD":
                remaining = end - start + 1
                while remaining:
                    chunk = source.read(min(1 << 20, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)

    def get_ledger(self, path):
        try:
            body = read_ledger(path)
        except (OSError, ValueError, RecursionError):
            return self.respond(500, b'{"error":"unreadable_ledger"}')
        tag = etag(body)
        if self.headers.get("If-None-Match") == tag:
            return self.respond(304, tag=tag)
        return self.respond(200, body, tag)

    def serve_file(self, path):
        if not path.startswith("/") or "//" in path or "\\" in path or "\x00" in path:
            return self.respond(404)
        parts = path.strip("/").split("/") if path != "/" else []
        if any(not part or part.startswith(".") for part in parts):
            return self.respond(404)
        # A previous install may still contain the old shared homepage and its assets.
        if [part.casefold() for part in parts[:2]] == ["apps", "profile"]:
            return self.respond(404)
        if self.headers.get("Sec-Fetch-Dest") == "document" and parts[:2] in (
                ["apps", "calendar"], ["apps", "quiz"]) and parts[2:] in ([], ["index.html"]):
            self.send_response(302)
            self.send_header("Location", "/#/" + parts[1])
            return self.end_headers()
        private = parts[:2] == ["apps", "neurips"]
        root = self.server.notes if private else self.server.public
        if private:
            user = self.identity()
            if not user or not user["owner"]:
                return self.respond(404)
            parts = parts[2:]
        target = root.joinpath(*parts)
        directory = target.is_dir()
        if directory:
            target /= "index.html"
        elif path.endswith("/"):
            return self.respond(404)
        # Reject symlinks, including aliases for hidden directories.
        if target.resolve(strict=True) != target or not target.is_file():
            return self.respond(404)
        if private and not NOTE_FILE.fullmatch(str(target.relative_to(root))):
            return self.respond(404)
        if directory and not path.endswith("/"):
            self.send_response(301)
            self.send_header("Location", quote(path) + "/")
            return self.end_headers()
        with target.open("rb") as source:
            self.send_response(200)
            self.send_header("Content-Type", mimetypes.guess_type(target.name)[0] or "application/octet-stream")
            self.send_header("Content-Length", str(os.fstat(source.fileno()).st_size))
            self.end_headers()
            if self.command != "HEAD":
                shutil.copyfileobj(source, self.wfile)

    def put_ledger(self, path, body):
        if "If-Match" not in self.headers:
            return self.respond(428)
        try:
            validate_ledger(body)
        except (ValueError, RecursionError):
            return self.respond(422, b'{"error":"invalid_ledger"}')
        try:
            with self.server.ledger_lock:
                current = read_ledger(path)
                if self.headers["If-Match"] != etag(current):
                    return self.respond(412, b'{"error":"conflict"}', etag(current))
                write_ledger(path, body)
        except (OSError, ValueError, RecursionError):
            return self.respond(500, b'{"error":"ledger_io"}')
        self.respond(204, tag=etag(body))

    def log_request(self, code="-", size="-"):
        if int(code) >= 400:
            self.log_message("%s %s %s", self.command, self.path.partition("?")[0], code)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4173)
    parser.add_argument("--ledger-file", type=Path, default=LEDGER)
    args = parser.parse_args()
    with OmniServer(args.port, args.ledger_file.expanduser()) as server:
        print(f"Omni  http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
