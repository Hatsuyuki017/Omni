"""Account-scoped local runs, owner widget and optional read-only cloud mirror."""
import json
import re
import secrets
import sqlite3
import threading
import time
import uuid
from http.client import HTTPSConnection, HTTPException

from omni_db import Problem, digest

SCHEMA = """
CREATE TABLE IF NOT EXISTS experiment_devices(
  uid TEXT REFERENCES accounts(id) ON DELETE CASCADE, id TEXT, token_hash BLOB UNIQUE,
  payload TEXT NOT NULL, PRIMARY KEY(uid,id));
CREATE TABLE IF NOT EXISTS experiment_runs(
  uid TEXT, device TEXT, id TEXT, payload TEXT NOT NULL, PRIMARY KEY(uid,device,id),
  FOREIGN KEY(uid,device) REFERENCES experiment_devices(uid,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS experiment_removed_runs(
  uid TEXT, device TEXT, id TEXT, PRIMARY KEY(uid,device,id),
  FOREIGN KEY(uid,device) REFERENCES experiment_devices(uid,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS experiment_mirrors(
  uid TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, credential TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS experiment_links(
  uid TEXT, device TEXT, run TEXT, item TEXT, PRIMARY KEY(uid,device,run,item),
  FOREIGN KEY(uid,item) REFERENCES research_items(user_id,id) ON DELETE CASCADE);
"""
CLOUD = "omnii.dev"
ID = re.compile(r"[A-Za-z0-9_-]{8,64}")
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")


def now():
    return int(time.time()*1000)


def require(ok):
    if not ok:
        raise Problem("invalid_experiment", 400)


def number(n, maximum=1e9):
    return type(n) in (float, int) and 0 <= n <= maximum


def count(n):
    return type(n) is int and 0 <= n < 2**53


def stamp(n):
    return count(n) and n <= 4102444800000


def text(s, size):
    return isinstance(s, str) and len(s) <= size


def metrics(m):
    return isinstance(m, dict) and len(m) <= 32 and all(
        re.fullmatch(r"[A-Za-z][A-Za-z0-9_./-]{0,47}", k) and type(v) in (int, float)
        and -1.7976931348623157e308 <= v <= 1.7976931348623157e308 for k, v in m.items())


def validate(data):
    require(isinstance(data, dict) and set(data) <= {"sampledAt", "cpu", "ram", "gpu", "run"}
            and stamp(data.get("sampledAt")) and 0 < data["sampledAt"] <= now()+300000
            and number(data.get("cpu", 0), 100) and number(data.get("ram", 0), 100)
            and isinstance(data.get("gpu"), list) and len(data["gpu"]) <= 8)
    for gpu in data["gpu"]:
        require(isinstance(gpu, dict) and set(gpu) == {"name", "used", "total", "util"}
                and text(gpu["name"], 80) and number(gpu["used"]) and number(gpu["total"])
                and number(gpu["util"], 100))
    if "run" not in data:
        return
    r = data["run"]
    require(isinstance(r, dict) and set(r) <= {
        "id", "name", "project", "command", "started", "updated", "status", "step", "total",
        "eta", "metrics", "history", "log", "alerts", "exitCode", "git"})
    require(text(r.get("id"), 64) and ID.fullmatch(r["id"])
            and text(r.get("name"), 100) and r["name"].strip() and text(r.get("project"), 100)
            and text(r.get("command"), 1000) and stamp(r.get("started")) and stamp(r.get("updated"))
            and 0 < r["started"] <= r["updated"] <= now()+300000
            and r.get("status") in ("running", "completed", "failed", "cancelled", "ended")
            and count(r.get("step", 0)) and count(r.get("total", 1)) and r.get("total", 1)
            and number(r.get("eta", 0), 1e10) and type(r.get("exitCode", 0)) is int
            and text(r.get("log", ""), 16000) and text(r.get("git", ""), 100)
            and metrics(r.get("metrics", {})))
    alerts, history = r.get("alerts", []), r.get("history", [])
    require(isinstance(alerts, list) and len(alerts) <= 6 and all(text(a, 120) for a in alerts))
    require(isinstance(history, list) and len(history) <= 120)
    for p in history:
        require(isinstance(p, dict) and set(p) == {"step", "metrics"} and count(p["step"]) and metrics(p["metrics"]))


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def cloud_read(token, body):
    # Fixed host and no HTTP redirects. The viewer credential never goes to an agent.
    conn = HTTPSConnection(CLOUD, timeout=8)
    try:
        conn.request("POST", "/api/omni/agent", encode(body).encode(), {
            "Origin": "https://"+CLOUD, "Content-Type": "application/json", "Authorization": "Bearer "+token})
        response = conn.getresponse()
        if response.status in (400, 401, 403):
            raise Problem("invalid_viewer", 403)
        if response.status != 200:
            raise Problem("mirror_unavailable", 502)
        data = json.loads(response.read(9*1024*1024))
        if body["action"] == "read":
            if not isinstance(data.get("devices"), list) or not isinstance(data.get("runs"), list):
                raise ValueError()
        elif not isinstance(data.get("run"), dict):
            raise ValueError()
        return data
    except (HTTPException, OSError, ValueError, AttributeError):
        raise Problem("mirror_unavailable", 502)
    finally:
        conn.close()


class Experiments:
    def __init__(self, db, widget):
        self.db, self.widget = db, widget
        self.lock = threading.RLock()
        self.stop = threading.Event()
        self.cache = {}
        self.worker = None
        with db.connect() as conn:
            conn.executescript(SCHEMA)

    def start(self):
        with self.lock:
            if not self.worker:
                self.worker = threading.Thread(target=self.poll, daemon=True)
                self.worker.start()

    def poll(self):
        while not self.stop.is_set():
            try:
                with self.db.connect() as conn:
                    mirrors = conn.execute("SELECT uid,credential FROM experiment_mirrors").fetchall()
                for uid, token in mirrors:
                    if self.stop.is_set():
                        return
                    try:
                        data = cloud_read(token, {"action": "read"})
                    except Problem as exc:
                        data = None
                        revoked = exc.status == 403
                    with self.lock, self.db.connect() as conn:
                        if not self.stop.is_set() and token == self.credential(conn, uid):
                            if data is not None:
                                self.cache[uid] = (data, now(), "connected")
                            elif revoked:
                                self.cache[uid] = ({}, 0, "error")
                            else:
                                self.cache[uid] = (*self.cache.get(uid, ({}, 0))[:2], "error")
                if mirrors and not self.stop.is_set():
                    self.publish()
            except (OSError, ValueError, sqlite3.Error):
                pass
            self.stop.wait(30)

    @staticmethod
    def credential(conn, uid):
        row = conn.execute("SELECT credential FROM experiment_mirrors WHERE uid=?", (uid,)).fetchone()
        return row[0] if row else None

    def mirror(self, uid, token):
        require(isinstance(token, str) and (not token or TOKEN.fullmatch(token)))
        if token:
            data = cloud_read(token, {"action": "read"})
        with self.lock, self.db.connect(True) as conn:
            if token:
                conn.execute("INSERT OR REPLACE INTO experiment_mirrors VALUES(?,?)", (uid, token))
                self.cache[uid] = (data, now(), "connected")
            else:
                conn.execute("DELETE FROM experiment_mirrors WHERE uid=?", (uid,))
                self.cache.pop(uid, None)
        if token:
            self.start()
        return {"ok": True}

    def report(self, header, data):
        match = re.fullmatch(r"Bearer ([A-Za-z0-9_-]{43})", header)
        if not match:
            raise Problem("invalid_device", 401)
        with self.db.connect(True) as conn:
            row = conn.execute("SELECT uid,id,payload FROM experiment_devices WHERE token_hash=?",
                               (digest(match[1]),)).fetchone()
            if not row:
                raise Problem("invalid_device", 401)
            uid, device, raw = row
            validate(data)
            d = json.loads(raw)
            if data["sampledAt"] >= d["lastSeen"]:
                d.update(lastSeen=data["sampledAt"], gpu=data["gpu"], cpu=data.get("cpu"), ram=data.get("ram"))
                conn.execute("UPDATE experiment_devices SET payload=? WHERE uid=? AND id=?", (encode(d), uid, device))
            r = data.get("run")
            if r and not conn.execute("SELECT 1 FROM experiment_removed_runs WHERE uid=? AND device=? AND id=?",
                                      (uid, device, r["id"])).fetchone():
                ref = (uid, device, r["id"])
                old = conn.execute("SELECT payload FROM experiment_runs WHERE uid=? AND device=? AND id=?", ref).fetchone()
                prev = old and json.loads(old[0])
                if not prev and conn.execute("SELECT count(*) FROM experiment_runs WHERE uid=?", (uid,)).fetchone()[0] >= 500:
                    raise Problem("run_limit", 507)
                if not prev or (prev["status"] == "running" and prev["updated"] <= r["updated"]):
                    conn.execute("INSERT OR REPLACE INTO experiment_runs VALUES(?,?,?,?)",
                                 (*ref, encode(dict(r, device=device))))
        if uid == "owner":
            self.publish()
        return {"ok": True, "device": device}

    def snapshot(self, uid):
        with self.lock, self.db.connect() as conn:
            remote, updated, status = self.cache.get(uid, ({}, 0, "error" if self.credential(conn, uid) else ""))
            devices = [json.loads(row[0]) for row in conn.execute("SELECT payload FROM experiment_devices WHERE uid=?", (uid,))]
            devices.extend(dict(d, remote=True) for d in remote.get("devices", []))
            runs = [json.loads(row[0]) for row in conn.execute("SELECT payload FROM experiment_runs WHERE uid=?", (uid,))]
            runs.extend(dict(r, remote=True) for r in remote.get("runs", []))
            links = {}
            for device, run, item in conn.execute("""SELECT l.device,l.run,l.item FROM experiment_links l
                    JOIN research_items i ON i.user_id=l.uid AND i.id=l.item WHERE l.uid=? AND i.deleted_at IS NULL""", (uid,)):
                links.setdefault((device, run), []).append(item)
            for r in runs:
                for key in ("history", "command", "log"):
                    r.pop(key, None)
                r["links"] = links.get((r["device"], r["id"]), [])
            return dict(devices=devices, runs=sorted(runs, key=lambda r: -r["updated"]), mirror=status, mirrorUpdated=updated)

    def publish(self):
        with self.lock:
            data = self.snapshot("owner")
            stamp_ms = now()
            online = {d["id"] for d in data["devices"] if not d["revoked"] and stamp_ms-d["lastSeen"] <= 90000}
            runs = []
            for r in data["runs"]:
                if r["status"] == "running":
                    item = {k: r[k] for k in ("name", "project", "status", "step", "total", "eta", "updated") if k in r}
                    item["offline"] = r["device"] not in online or stamp_ms-r["updated"] > 90000
                    runs.append(item)
            try:
                self.widget(encode(dict(updated=stamp_ms, runs=runs)).encode())
            except OSError:
                pass  # The report is already committed, a later heartbeat retries the widget.

    def handle(self, uid, b):
        require(isinstance(b, dict))
        action = b.get("action")
        if action == "mirror":
            result = self.mirror(uid, b.get("token"))
        elif action == "create":
            require(text(b.get("name"), 80) and b["name"].strip() and b.get("kind") in ("ssh", "local", "cloud"))
            device, token = str(uuid.uuid4()), secrets.token_urlsafe(32)
            d = dict(id=device, name=b["name"].strip(), kind=b["kind"], lastSeen=0, gpu=[], revoked=False,
                     rate=0, budget=0, billingStart=0, billingEnd=0, expires=0)
            with self.db.connect(True) as conn:
                if conn.execute("SELECT count(*) FROM experiment_devices WHERE uid=? AND token_hash IS NOT NULL",
                                (uid,)).fetchone()[0] >= 32:
                    raise Problem("device_limit", 409)
                conn.execute("INSERT INTO experiment_devices VALUES(?,?,?,?)", (uid, device, digest(token), encode(d)))
            return {"token": token, "device": device}
        else:
            result = self.change(uid, b)
        if uid == "owner" and action in ("revoke", "delete", "mirror"):
            self.publish()
        return result

    def change(self, uid, b):
        action, device, rid = b.get("action"), b.get("device"), b.get("id")
        require(text(device, 64) and ID.fullmatch(device))
        with self.lock, self.db.connect(action != "detail") as conn:
            row = conn.execute("SELECT payload FROM experiment_devices WHERE uid=? AND id=?", (uid, device)).fetchone()
            if action in ("revoke", "billing"):
                if not row:
                    raise Problem("unknown_device", 404)
                d = json.loads(row[0])
                if action == "revoke":
                    conn.execute("UPDATE experiment_devices SET token_hash=NULL WHERE uid=? AND id=?", (uid, device))
                    d["revoked"] = True
                else:
                    require(number(b.get("rate")) and number(b.get("budget"))
                            and all(stamp(b.get(k)) for k in ("billingStart", "billingEnd", "expires"))
                            and (not b["billingEnd"] or 0 < b["billingStart"] <= b["billingEnd"]))
                    d.update({k: b[k] for k in ("rate", "budget", "billingStart", "billingEnd", "expires")})
                conn.execute("UPDATE experiment_devices SET payload=? WHERE uid=? AND id=?", (encode(d), uid, device))
                return {"ok": True}
            require(text(rid, 64) and ID.fullmatch(rid))
            ref = (uid, device, rid)
            run = conn.execute("SELECT payload FROM experiment_runs WHERE uid=? AND device=? AND id=?", ref).fetchone()
            if not run and not any(r["device"] == device and r["id"] == rid
                                   for r in self.cache.get(uid, ({},))[0].get("runs", [])):
                raise Problem("unknown_run", 404)
            if action == "detail":
                links = [x[0] for x in conn.execute("SELECT item FROM experiment_links WHERE uid=? AND device=? AND run=?", ref)]
                if run:
                    return {"run": dict(json.loads(run[0]), links=links)}
                token = self.credential(conn, uid)
            else:
                require(action == "link" or (action == "delete" and run))
                conn.execute("DELETE FROM experiment_links WHERE uid=? AND device=? AND run=?", ref)
                if action == "delete":
                    conn.execute("DELETE FROM experiment_runs WHERE uid=? AND device=? AND id=?", ref)
                    conn.execute("INSERT INTO experiment_removed_runs VALUES(?,?,?)", ref)
                    conn.execute("""DELETE FROM experiment_removed_runs WHERE rowid IN
                        (SELECT rowid FROM experiment_removed_runs WHERE uid=? ORDER BY rowid DESC LIMIT -1 OFFSET 1024)""", (uid,))
                else:
                    links = b.get("links")
                    require(isinstance(links, list) and len(links) <= 32)
                    for item in links:
                        require(text(item, 64) and conn.execute(
                            "SELECT 1 FROM research_items WHERE user_id=? AND id=? AND deleted_at IS NULL", (uid, item)).fetchone())
                        conn.execute("INSERT OR IGNORE INTO experiment_links VALUES(?,?,?,?)", (*ref, item))
                return {"ok": True}
        data = cloud_read(token, dict(action="detail", device=device, id=rid))
        with self.db.connect() as conn:
            if token != self.credential(conn, uid):
                raise Problem("invalid_viewer", 403)
        return {"run": dict(data["run"], remote=True, links=links)}
