"""Run with python3 -m unittest discover -s tests, no real ledger or repository needed."""

import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import server


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name).resolve()
        public, private = root / "public", root / "private"
        (public / "app").mkdir(parents=True)
        (public / "index.html").write_text("home")
        (public / "app/index.html").write_text("app")
        (public / "apps/profile/assets").mkdir(parents=True)
        (public / "apps/profile/index.html").write_text("old homepage")
        (public / "apps/profile/assets/portrait.jpg").write_bytes(b"old photo")
        (public / "old-profile").symlink_to(public / "apps/profile")
        (public / ".env").write_text("secret")
        (public / "alias").symlink_to(public / ".env")
        (public / "loop").symlink_to(public / "loop")
        (private / "talk/slides").mkdir(parents=True)
        (private / "talk/index.zh.html").write_text("note")
        (private / "talk/slides/photo.jpg").write_bytes(b"photo")
        (private / "talk/src").mkdir()
        (private / "talk/src/partial.html").write_text("source")
        (private / "talk/slides/alias.jpg").symlink_to(public / ".env")
        (private / ".git").mkdir()
        (private / ".git/config").write_text("secret")
        cls.ledger = root / "data/ledger.json"
        cls.http = server.OmniServer(0, cls.ledger, public, private, data=root / 'Omni')
        cls.thread = threading.Thread(target=cls.http.serve_forever)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.thread.join()
        cls.http.server_close()
        cls.tmp.cleanup()

    def setUp(self):
        self.ledger.unlink(missing_ok=True)

    def request(self, path="/api/ledger", method="GET", body=None, **headers):
        conn = HTTPConnection("127.0.0.1", self.http.server_port, timeout=5)
        try:
            conn.request(method, path, body, headers)
            response = conn.getresponse()
            return response.status, response.read(), response.headers
        finally:
            conn.close()

    def put(self, data, tag=None):
        headers = {"Content-Type": "application/json"}
        if tag:
            headers["If-Match"] = tag
        return self.request(method="PUT", body=data, **headers)

    def test_health_and_static(self):
        self.assertEqual(json.loads(self.request("/api/health")[1]), {"ok": True, "app": "omni"})
        self.assertEqual(self.request("/?view=home")[1], b"home")
        self.assertEqual(self.request("/app")[2]["Location"], "/app/")
        self.assertEqual(self.request("/app/")[1], b"app")
        self.assertEqual(self.request("/app/", "HEAD")[:2], (200, b""))
        self.assertEqual(self.request("/apps/neurips/talk/index.zh.html")[1], b"note")
        self.assertEqual(self.request("/apps/neurips/talk/slides/photo.jpg")[1], b"photo")

    def test_boundaries(self):
        for path in ("/.env", "/%2eenv", "/%2e%2e/private/talk/index.zh.html", "/alias", "/loop",
                     "/apps/neurips/.git/config", "/apps/neurips/talk/slides/",
                     "/apps/neurips/talk/src/partial.html", "/apps/neurips/talk/slides/alias.jpg"):
            with self.subTest(path=path):
                self.assertEqual(self.request(path)[0], 404)
        for path in ("/api/ledger", "/apps/neurips/talk/index.zh.html"):
            self.assertEqual(self.request(path, Host="example.com")[0], 403)
            self.assertEqual(self.request(path, Origin="https://example.com")[0], 403)
        self.assertEqual(self.request(method="PUT", Origin="null")[0], 403)
        self.assertNotIn("Access-Control-Allow-Origin", self.request()[2])

    def test_legacy_profile_files_are_never_served(self):
        for path in ("/apps/profile", "/apps/profile/", "/apps/profile/index.html",
                     "/apps/profile/assets/portrait.jpg", "/apps/%70rofile/index.html?lang=en",
                     "/apps%2Fprofile/assets/portrait.jpg", "/APPS/Profile/index.html", "/old-profile/"):
            with self.subTest(path=path):
                self.assertEqual(self.request(path)[0], 404)
                self.assertEqual(self.request(path, "HEAD", **{"Sec-Fetch-Dest": "document"})[0], 404)

    def test_roundtrip(self):
        status, body, headers = self.request()
        self.assertEqual((status, body), (200, b"null"))
        self.assertFalse(self.ledger.exists())
        payload = json.dumps({
            "v": 2, "categories": [{"name": "阅读"}],
            "entries": [{"day": "2026-12-12", "start": 1200, "end": 1440, "note": "笔记"}],
            "settings": {"lang": "zh-Hans"}, "custom": "preserve"
        }, ensure_ascii=False, indent=2).encode()
        status, _, updated = self.put(payload, headers["ETag"])
        self.assertEqual(status, 204)
        self.assertNotEqual(updated["ETag"], headers["ETag"])
        self.assertEqual(self.ledger.read_bytes(), payload)
        self.assertEqual(self.request()[1], payload)
        self.assertEqual(self.request(**{"If-None-Match": updated["ETag"]})[0], 304)
        self.assertEqual(self.put(payload, headers["ETag"])[0], 412)

    def test_concurrent_edits(self):
        tag = self.request()[2]["ETag"]
        data = [b'{"categories":[],"entries":[],"id":1}', b'{"categories":[],"entries":[],"id":2}']
        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = list(pool.map(lambda body: self.put(body, tag)[0], data))
        self.assertCountEqual(statuses, [204, 412])
        self.assertEqual(self.ledger.read_bytes(), data[statuses.index(204)])

    def test_bad_input_and_failed_write(self):
        payload = b'{"categories":[],"entries":[]}'
        self.assertEqual(self.put(payload)[0], 428)
        self.assertEqual(self.request(method="PUT", body=payload)[0], 415)
        self.ledger.parent.mkdir(exist_ok=True)
        self.ledger.write_bytes(payload)
        tag = self.request()[2]["ETag"]
        for body in (b"garbage", b'{"entries":[]}', b'{"categories":[],"entries":[null]}',
                     b'{"categories":[],"entries":[{"day":"2026-02-31","start":1,"end":10}]}',
                     b'{"categories":[],"entries":[{"day":"2026-12-12","start":8,"end":3}]}'):
            self.assertEqual(self.put(body, tag)[0], 422)
        with patch("server.os.replace", side_effect=OSError):
            self.assertEqual(self.put(payload + b" ", tag)[0], 500)
        self.assertEqual(self.ledger.read_bytes(), payload)
        self.assertEqual(list(self.ledger.parent.iterdir()), [self.ledger])
        self.ledger.write_bytes(b"broken")
        self.assertEqual(self.request()[0], 500)
        self.assertEqual(self.put(payload, tag)[0], 500)
        self.assertEqual(self.ledger.read_bytes(), b"broken")
