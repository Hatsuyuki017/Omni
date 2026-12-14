"""Exercise the packaged client through its CLI against an isolated collector."""

from contextlib import closing
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

PACKAGE = Path(__file__).resolve().parents[1] / "agent"
sys.path.insert(0, str(PACKAGE))
from omni.client import AgentError, Client, pack
from omni.gate import Invitation, GateError, HOST, ORIGIN
from omni.record import Run, command, now
from omni.resources import Sensors
sys.path.pop(0)

TOKEN = "A" * 43


class AgentTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.env = dict(os.environ, OMNI_HOME=tmp.name, PYTHONPATH=str(PACKAGE))
        self.samples = []
        self.status = 200
        self.response = b'{"ok":true,"device":"test-device"}'
        state = self

        class Receiver(BaseHTTPRequestHandler):
            def do_POST(self):
                payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                if (self.path != "/api/omni/agent" or self.headers["Authorization"] != "Bearer " + TOKEN or
                        self.headers["Origin"] != state.origin or self.headers["Content-Type"] != "application/json"):
                    self.send_error(403)
                    return
                if state.status == 200:
                    state.samples.append(payload)
                self.send_response(state.status)
                self.end_headers()
                self.wfile.write(state.response)

            def log_message(self, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Receiver)
        self.addCleanup(server.server_close)
        self.origin = f"http://127.0.0.1:{server.server_port}"
        thread = threading.Thread(target=server.serve_forever, args=(.02,))
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)

    def cli(self, *args, stdin="", expect=0):
        result = subprocess.run([sys.executable, "-m", "omni", *args], env=self.env, cwd=self.root,
                                capture_output=True, text=True, input=stdin, timeout=15)
        self.assertEqual(result.returncode, expect, result)
        self.assertNotIn(TOKEN, result.stdout + result.stderr)
        return result

    def bind(self):
        self.cli("login", "--url", self.origin, "--token-stdin", stdin=TOKEN + "\n")
        self.assertEqual((self.root / "device.json").stat().st_mode & 0o777, 0o600)
        self.assertNotIn("run", self.samples[-1])

    def test_rejected_login_redirect_and_invalid_ack(self):
        for status, response in ((401, b""), (302, b""), (200, b"<html>"), (200, b'{"ok":true}')):
            self.status, self.response = status, response
            self.cli("login", "--url", self.origin, "--token-stdin", stdin=TOKEN, expect=1)
            self.assertFalse((self.root / "device.json").exists())

    def test_login_and_wrapped_sdk(self):
        self.bind()
        script = """import omni
for i in omni.track(range(3)):
    omni.log(loss=3-i, accuracy=i/3)
print("Step 100/900")
print("token=topsecret")
"""
        result = self.cli("run", "--name", "Demo", "--project", "ABC", "--", sys.executable,
                          "-c", script, "--password", "hidden-arg", "--api-key=hidden-key")
        self.assertIn("Step 100/900", result.stdout)
        final = self.samples[-1]["run"]
        self.assertEqual((final["name"], final["project"]), ("Demo", "ABC"))
        self.assertEqual((final["step"], final["total"], final["status"]), (3, 3, "completed"))
        self.assertEqual(final["metrics"]["loss"], 1)
        self.assertEqual([p["step"] for p in final["history"]], [1, 2, 3])
        self.assertNotRegex(json.dumps(final), "hidden-arg|hidden-key|topsecret")
        self.assertEqual(final["exitCode"], 0)

    def test_logs_and_nonzero_exit(self):
        self.bind()
        self.cli("run", sys.executable, "-c",
                 "print('Epoch [3/5] loss: 2.3e-5'); print('CUDA out of memory'); raise SystemExit(7)", expect=7)
        final = self.samples[-1]["run"]
        self.assertEqual((final["step"], final["total"], final["status"], final["exitCode"]), (3, 5, "failed", 7))
        self.assertEqual(final["metrics"]["loss"], 2.3e-5)
        self.assertIn("CUDA OOM", final["alerts"])
        self.cli("run", "--no-log", sys.executable, "-c", "print('confidential')", "--name", "private")
        final = self.samples[-1]["run"]
        self.assertNotRegex(json.dumps(final), "confidential|private")
        self.assertNotIn("step", final)

    def test_retry_and_credential_isolation(self):
        self.bind()
        self.status = 503
        self.cli("run", sys.executable, "-c", "print('ok')")
        self.assertEqual(len(self.samples), 1)
        self.status = 200
        with patch.dict(os.environ, {"OMNI_HOME": str(self.root)}):
            self.assertEqual(Client(self.origin, "B" * 43).sync(), 0)
        self.cli("sync")
        self.cli("sync")
        self.assertEqual(len(self.samples), 2)
        self.assertEqual(self.samples[-1]["run"]["status"], "completed")

    def test_outbox_bounds_and_url(self):
        with patch.dict(os.environ, {"OMNI_HOME": str(self.root)}):
            for url in ("http://example.com", "https://user:pass@example.com", "https://account.hatsuyuki.app",
                        ORIGIN + ".example.org", "http://" + HOST, self.origin + "/path"):
                with self.assertRaises(AgentError):
                    Client(url, TOKEN)
            client = Client(self.origin, TOKEN)
            for i in range(260):
                client.queue({"sampledAt": i, "run": {"id": str(i), "updated": i}})
            with closing(sqlite3.connect(client.outbox)) as db:
                self.assertEqual(db.execute("SELECT count(*),min(ts) FROM queue").fetchone(), (256, 4))

    def test_qa_invitation_cache_and_renewal(self):
        from unittest.mock import MagicMock
        invitation = self.root / "invite.txt"
        invitation.write_text("synthetic-only")
        first, second = ("__Host-omni-test=" + letter * 43 for letter in "cd")
        def reply(status, body=b"", cookie=""):
            res = MagicMock(status=status)
            res.read.return_value = body
            res.getheader.side_effect = {"Location": "/omni/", "Set-Cookie": cookie + "; Secure"}.get
            return res
        with patch.dict(os.environ, {"OMNI_TEST_INVITE_FILE": str(invitation), "OMNI_HOME": str(self.root)}), \
                patch("omni.gate.http.client.HTTPSConnection") as transport:
            conn = transport.return_value
            conn.getresponse.side_effect = [
                reply(303, cookie=first), reply(200, self.response),
                reply(401, '{"error":"请先输入测试口令"}'.encode()), reply(303, cookie=second),
                reply(200, self.response), reply(401, b'{"error":"invalid_device"}')]
            client = Client(ORIGIN, TOKEN)
            with patch("omni.client.gate", Invitation()):
                client.post(b"{}")
                client.post(b"{}")
                with self.assertRaisesRegex(AgentError, "401"):
                    client.post(b"{}")
            self.assertTrue(all(call.args[0] == HOST for call in transport.call_args_list))
            calls = [call.args for call in conn.request.call_args_list]
            self.assertEqual([c[3].get("Cookie") for c in calls], [None, first, first, None, second, second])
            for _, path, body, headers in calls:
                if path == "/__gate":
                    self.assertNotIn("Authorization", headers)
                    self.assertEqual(body, "invite=synthetic-only")
                else:
                    self.assertEqual(path, "/api/omni/agent")
                    self.assertEqual(body, b"{}")
            self.assertEqual(list(self.root.iterdir()), [invitation])

    def test_missing_invitation_never_sends_device_data(self):
        with patch.dict(os.environ, {"OMNI_TEST_INVITE_FILE": str(self.root / "missing")}), \
                patch("omni.gate.http.client.HTTPSConnection") as transport:
            with self.assertRaises(GateError):
                Invitation().post(TOKEN, b"{}")
            transport.assert_not_called()

    def test_standalone_notebook(self):
        self.bind()
        script = """import omni
with omni.init(name="Notebook", total=10) as run:
    run.log(step=1, accuracy=.5)
try:
    with omni.init(name="Error") as run:
        run.log(loss=float('nan'))
        raise RuntimeError
except RuntimeError:
    pass
"""
        subprocess.run([sys.executable, "-c", script], env=self.env, cwd=self.root, timeout=15, check=True)
        runs = {sample["run"]["name"]: sample["run"] for sample in self.samples if "run" in sample}
        self.assertEqual((runs["Notebook"]["status"], runs["Notebook"]["step"]), ("completed", 1))
        self.assertEqual(runs["Error"]["status"], "failed")
        self.assertTrue(runs["Error"]["alerts"])

    def test_implicit_session_does_not_claim_success(self):
        self.bind()
        result = subprocess.run([sys.executable, "-c", "import omni; omni.log(step=1, loss=1)"],
                                env=self.env, cwd=self.root, timeout=15, check=True, capture_output=True)
        self.assertFalse(result.stderr)
        self.assertEqual(self.samples[-1]["run"]["status"], "ended")

    def test_attach_does_not_own_process(self):
        self.bind()
        with subprocess.Popen([sys.executable, "-c", "import time; time.sleep(1)"]) as child:
            self.assertIn(str(child.pid), self.cli("ps").stdout)
            self.cli("attach", str(child.pid), "--name", "Attached")
            self.assertEqual(child.wait(), 0)
        final = self.samples[-1]["run"]
        self.assertEqual(final["status"], "ended")
        self.assertNotIn("exitCode", final)

    def test_credential_headers_and_global_progress_override(self):
        safe = command(["python", "train.py", "-H", "Authorization: Bearer private",
                        "--url=https://alice:secret@example.org", "--access-key", "sensitive"])
        self.assertNotRegex(safe, "private|secret|sensitive")
        run = Run("SDK", "", "")
        run.line("Epoch 1/5")
        run.progress(step=10)
        sample = run.snapshot()
        self.assertEqual(sample["step"], 10)
        self.assertNotIn("total", sample)

    def test_sampling_progress_and_size_limit(self):
        with patch("omni.resources.output", return_value="A100, 5000, 80000, 60"):
            self.assertEqual(Sensors().sample()["gpu"], [{"name": "A100", "used": 5000, "total": 80000, "util": 60}])
        run = Run("Long", "", "")
        run.line(" 25%|##  | 25/100 [00:10<00:30]")
        run.started = now() - 10000
        self.assertAlmostEqual(run.snapshot()["eta"], 30, delta=1)
        run.changed -= 31 * 60 * 1000
        for i in range(7):
            run.alert(str(i))
        snapshot = run.snapshot()
        self.assertEqual(len(snapshot["alerts"]), 6)
        self.assertIn("停滞", snapshot["alerts"][-1])
        for step in range(1, 501):
            run.progress(step, 500, {f"metric_{k:040d}": 3.14 for k in range(32)})
        run.line("实" * 20000)
        payload = pack({"run": run.snapshot()})
        self.assertLessEqual(len(payload), 128 * 1024)
        self.assertEqual(len(json.loads(payload)["run"]["log"]), 16000)
        self.assertLessEqual(len(json.loads(payload)["run"]["history"]), 120)


if __name__ == "__main__":
    unittest.main()
