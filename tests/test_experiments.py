import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from omni_db import Database, Problem
from omni_experiments import Experiments, now
from omni_research import Research


class ExperimentTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Database(Path(tmp.name))
        self.research = Research(self.db)
        with self.db.connect(True) as conn:
            conn.execute("INSERT INTO accounts(id,username,password_hash,created_at) VALUES('two','two',X'01',1)")
        self.frames = []
        self.exp = Experiments(self.db, lambda data: self.frames.append(json.loads(data)))
        self.addCleanup(self.exp.stop.set)
        self.cred = self.create("owner")
        self.ts = now()
        self.run = dict(id="run-0001", name="demo", project="study", command="train", started=self.ts-1000,
                        updated=self.ts, status="running", step=4, total=20, eta=4, log="private log")
        self.ref = dict(device=self.cred["device"], id=self.run["id"])

    def create(self, uid):
        return self.exp.handle(uid, dict(action="create", name="machine", kind="local"))

    def report(self, cred=None, **change):
        return self.exp.report("Bearer "+(cred or self.cred)["token"],
                               dict(sampledAt=self.ts, gpu=[], run=dict(self.run, **change)))

    def test_scope_and_revocation(self):
        other = self.create("two")
        self.report(other, name="other run")
        self.assertEqual(self.frames, [])
        self.assertEqual(self.exp.snapshot("owner")["runs"], [])
        self.report()
        self.assertEqual(len(self.frames[-1]["runs"]), 1)
        self.assertNotIn("private", str(self.frames))
        self.assertNotIn(self.cred["token"], str(self.exp.snapshot("owner")))
        for action in ("revoke", "detail", "link", "delete"):
            with self.assertRaises(Problem):
                self.exp.handle("two", dict(action=action, **self.ref))
        self.exp.handle("owner", dict(action="revoke", **self.ref))
        self.assertTrue(self.frames[-1]["runs"][0]["offline"])
        with self.assertRaisesRegex(Problem, "invalid_device"):
            self.report()
        self.assertEqual(self.exp.handle("owner", dict(action="detail", **self.ref))["run"]["log"], "private log")

    def test_monotonic_snapshots_and_private_links(self):
        self.report()
        self.research.save("owner", "doc-owner", dict(kind="doc", title="results", body={}, version=0))
        self.research.save("two", "doc-other", dict(kind="doc", title="results", body={}, version=0))
        self.exp.handle("owner", dict(action="link", links=["doc-owner"], **self.ref))
        with self.assertRaises(Problem):
            self.exp.handle("owner", dict(action="link", links=["doc-other"], **self.ref))
        self.report(step=2, updated=self.ts-50)
        self.assertEqual(self.exp.snapshot("owner")["runs"][0]["step"], 4)
        self.report(status="failed", updated=self.ts+1)
        self.report(updated=self.ts+5)
        run = self.exp.snapshot("owner")["runs"][0]
        self.assertEqual((run["status"], run["links"]), ("failed", ["doc-owner"]))
        self.assertFalse(self.frames[-1]["runs"])
        self.exp.handle("owner", dict(action="delete", **self.ref))
        self.report()  # Late retry must not restore a deleted experiment.
        self.assertFalse(self.exp.snapshot("owner")["runs"])

    def test_invalid_or_oversized_fields_do_not_update_device(self):
        for fields in [dict(device="spoof"), dict(updated=self.ts+9999999), dict(status="complete"),
                       dict(history=[{}]), dict(metrics={"loss": float("nan")}), dict(log="a"*16001),
                       dict(links=["hidden"]), dict(step=-1), dict(alerts=[None]), dict(eta=True)]:
            with self.assertRaises(Problem):
                self.report(**fields)
        self.assertEqual(self.exp.snapshot("owner")["devices"][0]["lastSeen"], 0)
        with self.assertRaises(Problem):
            self.exp.handle("owner", dict(action="billing", rate=-1, budget=10, billingStart=1, billingEnd=2,
                                          expires=0, **self.ref))

    @patch("omni_experiments.cloud_read")
    def test_mirror_keeps_links_separate_and_never_leaks_to_members(self, read):
        ref = dict(device="remote-01", id=self.run["id"])
        cloud = dict(self.run, device=ref["device"], links=["remote-doc"])
        read.return_value = dict(devices=[dict(id=ref["device"], lastSeen=self.ts, revoked=False)], runs=[cloud])
        with patch.object(self.exp, "start"):
            self.exp.handle("owner", dict(action="mirror", token="a"*43))
        self.assertEqual(self.exp.snapshot("two")["runs"], [])
        mirrored = self.exp.snapshot("owner")["runs"][0]
        self.assertTrue(mirrored["remote"])
        self.assertEqual(mirrored["links"], [])
        self.assertNotIn("log", mirrored)
        for action in ("revoke", "delete", "billing"):
            with self.assertRaises(Problem):
                self.exp.handle("owner", dict(action=action, **ref))
        self.research.save("owner", "doc-owner", dict(kind="doc", title="results", body={}, version=0))
        self.exp.handle("owner", dict(action="link", links=["doc-owner"], **ref))
        read.return_value = {"run": cloud}
        full = self.exp.handle("owner", dict(action="detail", **ref))["run"]
        self.assertEqual(full["links"], ["doc-owner"])
        self.assertEqual(full["log"], self.run["log"])
        self.exp.handle("owner", dict(action="mirror", token=""))
        self.assertFalse(self.exp.snapshot("owner")["runs"])
        self.assertFalse(self.frames[-1]["runs"])
