"""Exercise actual HTTP sessions against an isolated Omni database and fake notes."""

import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

from server import OmniServer


OWNER_PASSWORD = "test-only-owner-pass"
MEMBER = {"username": "reader", "password": "test-only-reader-pass"}
BLOG = "omni.blog.v1"
STATS = "quiz-ledger.stats.v1"
APPEARANCE = {"lang": "zh", "palette": "warm", "fonts": {"zh-Hans": "song", "en": "ledger"}}


class AccountTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name).resolve()
        notes = root / "notes"
        (notes / "talk/slides").mkdir(parents=True)
        (notes / "talk/index.zh.html").write_bytes(b"owner note")
        (notes / "talk/slides/photo.jpg").write_bytes(b"owner image")
        (root / "public").mkdir()
        self.http = OmniServer(0, root / "study/ledger.json", root / "public", notes, root / "data")
        self.addCleanup(self.http.server_close)
        thread = threading.Thread(target=self.http.serve_forever, args=(0.02,))
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.http.shutdown)

    def request(self, path, cookie="", data=None, *, method=None, expect=200, uid=None, tag=None):
        headers = {"Cookie": cookie}
        if uid is not None:
            headers["X-Omni-User"] = uid
        if tag is not None:
            headers["If-Match"] = tag
        body = None
        if data is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(data).encode()
        conn = HTTPConnection("127.0.0.1", self.http.server_port, timeout=8)
        try:
            conn.request(method or ("POST" if body else "GET"), path, body, headers)
            response = conn.getresponse()
            raw = response.read()
            self.assertIn(response.status, (expect,) if isinstance(expect, int) else expect, path)
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            if raw and response.headers.get_content_type() == "application/json":
                return json.loads(raw), response.headers
            return raw, response.headers
        finally:
            conn.close()

    def session(self, cookie=""):
        return self.request("/api/session", cookie)[0]

    def sign_in(self, data, path="/api/login", cookie=""):
        _, headers = self.request(path, cookie, data, expect=204)
        header = headers["Set-Cookie"]
        self.assertIn("HttpOnly", header)
        self.assertIn("SameSite=Lax", header)
        return header.partition(";")[0]

    def protect(self):
        return self.sign_in({"password": OWNER_PASSWORD}, "/api/password")

    def pair(self):
        owner = self.protect()
        self.request("/api/members", owner, MEMBER, expect=204)
        member = self.sign_in(MEMBER)
        return owner, member

    def test_bootstrap_password_change_and_session_invalidation(self):
        initial = self.session()["user"]
        self.assertTrue(initial["owner"])
        self.assertFalse(initial["protected"])
        self.request("/api/mail", expect=403)
        self.request("/api/members", data=MEMBER, expect=403)
        self.request("/api/password", data={"password": "short"}, expect=400)
        self.assertFalse(self.session()["user"]["protected"])
        owner = self.protect()
        self.assertTrue(self.session(owner)["user"]["protected"])
        self.assertIsNone(self.session()["user"])
        login = {"username": initial["username"], "password": OWNER_PASSWORD}
        sibling = self.sign_in(login)
        self.assertNotEqual(owner, sibling)
        new_password = "test-replacement-only"
        self.request("/api/password", owner, {"current": "wrong", "password": new_password}, expect=401)
        updated = self.sign_in({"current": OWNER_PASSWORD, "password": new_password}, "/api/password", owner)
        for stale in (owner, sibling, ""):
            self.assertIsNone(self.session(stale)["user"])
            for route in ("/api/ledger", "/api/documents", "/api/mail"):
                self.request(route, stale, expect=401)
        self.request("/api/login", data=login, expect=401)
        other = self.sign_in({**login, "password": new_password})
        _, headers = self.request("/api/logout", updated, {}, expect=204)
        self.assertIn("Max-Age=0", headers["Set-Cookie"])
        self.assertIsNone(self.session(updated)["user"])
        self.assertEqual(self.session(other)["user"]["id"], initial["id"])

    def test_roles_private_material_and_stale_tab(self):
        owner, member = self.pair()
        uid = self.session(member)["user"]["id"]
        self.assertNotEqual(uid, "owner")
        self.assertFalse(self.session(member)["user"]["owner"])
        self.request("/api/members", member, {**MEMBER, "username": "third"}, expect=403)
        self.request("/api/members", owner, {**MEMBER, "username": "READER"}, expect=409)
        for path in ("/apps/neurips/talk/index.zh.html", "/apps/neurips/talk/slides/photo.jpg"):
            self.assertTrue(self.request(path, owner)[0].startswith(b"owner"))
            for other in ("", member):
                self.assertEqual(self.request(path, other, expect=404)[0], b"")
        # The active cookie changed in another tab. Reads and writes from
        # the previous account's UI must fail before it touches this account.
        for cookie, previous in ((member, "owner"), (owner, uid)):
            for path in ("/api/ledger", "/api/documents", "/api/mail"):
                self.request(path, cookie, uid=previous, expect=401)
            for path in ("/api/ledger", "/api/documents", "/api/appearance"):
                self.request(path, cookie, {}, method="PUT", uid=previous, expect=401)
            self.request("/api/logout", cookie, {}, uid=previous, expect=401)
            self.assertIsNotNone(self.session(cookie)["user"])

    def test_ledgers_appearance_and_desktop_files_are_isolated(self):
        owner, member = self.pair()
        _, initial = self.request("/api/ledger", owner)
        for cookie, note in ((owner, "owner plan"), (member, "member plan")):
            ledger = {"categories": [], "entries": [
                {"day": "2026-12-13", "start": 90, "end": 150, "note": note}
            ]}
            self.assertIsNone(self.request("/api/ledger", cookie)[0])
            self.request("/api/ledger", cookie, ledger, method="PUT", tag=initial["ETag"], expect=204)
            self.request("/api/ledger", cookie, ledger, method="PUT", tag=initial["ETag"], expect=412)
        self.assertEqual(json.loads(self.http.ledger.read_text())["entries"][0]["note"], "owner plan")
        for cookie, note in ((owner, "owner plan"), (member, "member plan")):
            self.assertEqual(self.request("/api/ledger", cookie)[0]["entries"][0]["note"], note)
        member_prefs = {**APPEARANCE, "lang": "en"}
        self.request("/api/appearance", member, member_prefs, method="PUT", expect=204)
        self.assertFalse(self.http.appearance_file.exists())
        self.request("/api/appearance", owner, APPEARANCE, method="PUT", expect=204)
        self.request("/api/appearance", member, member_prefs, method="PUT", expect=204)
        self.assertEqual(self.session(owner)["appearance"], APPEARANCE)
        self.assertEqual(self.session(member)["appearance"], member_prefs)
        self.assertEqual(json.loads(self.http.appearance_file.read_text()), APPEARANCE)
        self.assertIsNone(self.session()["appearance"])

    def test_document_versions_batches_and_tombstones(self):
        owner, member = self.pair()
        path = "/api/documents"

        def put(cookie, changes, expect=200):
            return self.request(path, cookie, changes, method="PUT", expect=expect)[0]

        document = {"body": json.dumps(["private blog"]), "version": 0}
        self.assertEqual(put(owner, {BLOG: document}), {BLOG: 1})
        self.assertEqual(self.request(path, member)[0], {})
        put(member, {BLOG: {"body": "[]", "version": 0}})
        self.assertEqual(self.request(path, owner)[0][BLOG]["body"], document["body"])
        put(owner, {"appearance": document}, 422)
        put(owner, {STATS: document, BLOG: document}, 409)
        self.assertNotIn(STATS, self.request(path, owner)[0], "A stale batch must roll back all changes")

        def competing_write(value):
            change = {STATS: {"body": json.dumps({"attempts": value}), "version": 0}}
            return put(owner, change, (200, 409))

        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = list(pool.map(competing_write, (1, 2)))
        self.assertCountEqual(replies, [{STATS: 1}, {"error": "conflict"}])
        saved = self.request(path, owner)[0][STATS]
        self.assertEqual(json.loads(saved["body"])["attempts"], replies.index({STATS: 1}) + 1)
        self.assertEqual(put(owner, {BLOG: {"body": None, "version": 1}}), {BLOG: 2})
        put(owner, {BLOG: document}, 409)
        self.assertEqual(self.request(path, owner)[0][BLOG], {"body": None, "version": 2})
        self.assertEqual(self.request(path, member)[0][BLOG], {"body": "[]", "version": 1})

    def test_mail_and_callback_are_bound_to_the_authenticated_user(self):
        owner, member = self.pair()
        self.http.mail.import_snapshot("owner", [{"subject": "Owner mail"}])
        self.assertEqual(self.request("/api/mail", member)[0]["items"], [])
        self.request("/api/mail/disconnect", member, {})
        self.assertEqual(self.request("/api/mail", owner)[0]["items"][0]["subject"], "Owner mail")
        # Live authorization starts only on the registered port. Seed a local
        # pending flow directly, then exercise its real HTTP callback.
        url = self.http.mail.start("owner", "7342ce41-35ae-4f47-bb2e-d9463620ad4d")
        state = parse_qs(urlsplit(url).query)["state"][0]
        callback = "/api/mail/callback?" + urlencode({"code": "test-only", "state": state})
        with patch("omni_mail._request", return_value={"access_token": "fake", "refresh_token": "fake-r"}) as send:
            for cookie, result in (("", "signed_out"), (member, "invalid_state"), (owner, "connected")):
                _, headers = self.request(callback, cookie, expect=303)
                self.assertEqual(headers["Location"], "/#/account/" + result)
            send.assert_called_once()
            self.assertFalse(self.request("/api/mail", member)[0]["connected"])
            self.assertEqual(self.request("/api/mail/disconnect", owner, {})[0]["source"], "none")
