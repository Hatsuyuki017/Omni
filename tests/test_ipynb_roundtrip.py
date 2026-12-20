"""A .ipynb survives Omni's import and export unchanged (attachments, metadata, ids, outputs).

The round trip runs Omni's real parseNotebook/serializeNotebook under Node.js. Schema
validation uses nbformat when it is installed. Without it (as in the default CI image)
the structural nbformat 4.5 checks in ipynb_check.py still run and the schema test is
reported as skipped; set OMNI_REQUIRE_NBFORMAT=1 to make a missing nbformat a failure.
"""
import copy
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import ipynb_check  # noqa: E402

ROOT = HERE.parent
FIXTURE = HERE / "fixtures" / "rich-attachments.ipynb"

try:
    import nbformat
except ImportError:  # pragma: no cover - depends on the environment
    nbformat = None


def require_nbformat(test):
    if nbformat is None:
        if os.environ.get("OMNI_REQUIRE_NBFORMAT"):
            test.fail("nbformat is required (OMNI_REQUIRE_NBFORMAT is set) but not installed for " + sys.executable)
        test.skipTest("nbformat not installed; the structural nbformat 4.5 checks still ran")


class IpynbRoundTripTests(unittest.TestCase):
    def setUp(self):
        self.original = json.loads(FIXTURE.read_text(encoding="utf-8"))

    def test_fixture_is_reproducible_and_structurally_valid(self):
        self.assertEqual(self.original, ipynb_check.build_rich_notebook())
        self.assertEqual(ipynb_check.structural_errors(self.original), [])
        self.assertTrue(any("attachments" in c for c in self.original["cells"]))

    def test_fixture_validates_with_nbformat(self):
        require_nbformat(self)
        nbformat.validate(nbformat.from_dict(self.original), version=4)

    def test_checker_detects_lost_fields(self):
        broken = copy.deepcopy(self.original)
        del broken["cells"][0]["attachments"]
        broken["metadata"].pop("jupytext")
        broken["cells"][3]["outputs"].pop()
        diffs = ipynb_check.compare(self.original, broken)
        self.assertIn("cell 0 (md-attachment) field 'attachments' changed or lost", diffs)
        self.assertIn("metadata.jupytext changed", diffs)
        self.assertIn("cell 3 (code-ran) field 'outputs' changed or lost", diffs)

    @unittest.skipUnless(shutil.which("node"), "Node.js needed to run Omni's notebook module")
    def test_import_export_keeps_everything(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "exported.ipynb"
            subprocess.run(["node", str(HERE / "ipynb_roundtrip.mjs"), str(FIXTURE), str(out)], cwd=ROOT, check=True)
            exported = json.loads(out.read_text(encoding="utf-8"))
        self.assertEqual(ipynb_check.structural_errors(exported), [])
        self.assertEqual(ipynb_check.compare(self.original, exported), [])
        self.assertEqual(exported["metadata"]["omni"]["foreign"], "kept from the original file")
        self.assertEqual(exported["metadata"]["omni"]["id"], "not-r0undtrip")
        self.assertEqual([c["id"] for c in exported["cells"]], [c["id"] for c in self.original["cells"]])
        if nbformat is not None:
            nbformat.validate(nbformat.from_dict(exported), version=4)

    @unittest.skipUnless(shutil.which("node"), "Node.js needed to run Omni's notebook module")
    def test_old_notebooks_gain_unique_ids(self):
        old = copy.deepcopy(self.original)
        old["nbformat_minor"] = 4
        for cell in old["cells"]:
            del cell["id"]
        old["cells"].append(copy.deepcopy(old["cells"][0]))
        with tempfile.TemporaryDirectory() as tmp:
            src, out = Path(tmp) / "old.ipynb", Path(tmp) / "out.ipynb"
            src.write_text(json.dumps(old), encoding="utf-8")
            subprocess.run(["node", str(HERE / "ipynb_roundtrip.mjs"), str(src), str(out)], cwd=ROOT, check=True)
            exported = json.loads(out.read_text(encoding="utf-8"))
        self.assertEqual(exported["nbformat_minor"], 5)
        self.assertEqual(ipynb_check.structural_errors(exported), [])
        self.assertEqual(exported["cells"][-1]["attachments"], self.original["cells"][0]["attachments"])
        if nbformat is not None:
            nbformat.validate(nbformat.from_dict(exported), version=4)


if __name__ == "__main__":
    unittest.main()
