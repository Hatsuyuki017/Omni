"""Exercise two local development instances with synthetic data on loopback."""

import json
import threading
import unittest
from contextlib import contextmanager
from http.client import HTTPConnection

from tools.dev_sandbox import sandbox


@contextmanager
def running():
    with sandbox() as http:
        thread = threading.Thread(target=http.serve_forever, args=(0.02,))
        thread.start()
        try:
            yield http
        finally:
            http.shutdown()
            thread.join()


def request(http, path, data=None, cookie=""):
    conn = HTTPConnection("127.0.0.1", http.server_port, timeout=5)
    try:
        headers = {"Content-Type": "application/json", "Cookie": cookie}
        if data is None:
            conn.request("GET", path, headers=headers)
        else:
            conn.request("POST", path, json.dumps(data), headers)
        response = conn.getresponse()
        return response.status, response.read(), response.headers
    finally:
        conn.close()


class DevSandboxTests(unittest.TestCase):
    def test_isolated_storage_and_cleanup(self):
        with running() as a, running() as b:
            self.assertNotEqual(a.server_port, b.server_port)
            self.assertNotEqual(a.cookie_name, b.cookie_name)
            self.assertNotEqual(a.ledger.parent, b.ledger.parent)
            for http in (a, b):
                self.assertEqual(http.server_address[0], "127.0.0.1")
                root = http.ledger.parent
                for path in (http.db.path, http.notes, http.mail.directory, http.appearance_file):
                    self.assertTrue(path.is_relative_to(root))
                self.assertEqual(list(http.notes.iterdir()), [])
                for route in ("/", "/apps/quiz/index.html"):
                    status, _, headers = request(http, route)
                    self.assertEqual(status, 200)
                    self.assertIn("connect-src 'self'; form-action 'self'",
                                  headers.get_all("Content-Security-Policy"))
            a.ledger.write_bytes(b'{"categories":[],"entries":[]}')
            self.assertEqual(request(a, "/api/ledger")[1], a.ledger.read_bytes())
            self.assertEqual(request(b, "/api/ledger")[:2], (200, b"null"))
        for http in (a, b):
            self.assertFalse(http.ledger.parent.exists())

    def test_cookie_boundary_and_disabled_outlook(self):
        with running() as http:
            status, _, headers = request(http, "/api/password", {"password": "dummy-dev-only"})
            self.assertEqual(status, 204)
            session = headers["Set-Cookie"].split(";")[0]
            name, token = session.split("=", 1)
            self.assertEqual(name, http.cookie_name)
            self.assertIsNone(json.loads(request(http, "/api/session", cookie="omni=" + token)[1])["user"])
            mixed = "omni=personal; " + session
            self.assertTrue(json.loads(request(http, "/api/session", cookie=mixed)[1])["user"]["protected"])
            for path, data in (("", None), ("/connect", {}), ("/refresh", {}), ("/callback?code=fake", None)):
                status, body, headers = request(http, "/api/mail" + path, data, mixed)
                self.assertEqual(status, 403)
                self.assertEqual(json.loads(body)["error"], "outlook_unavailable")
                self.assertNotIn("Location", headers)
            status, _, headers = request(http, "/api/logout", {}, mixed)
            self.assertEqual(status, 204)
            self.assertTrue(headers["Set-Cookie"].startswith(name + "=; Max-Age=0"))
