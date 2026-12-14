"""Check the desktop catalog and exercise the embedded quiz with the installed Node runtime."""
from collections import Counter
import json
from pathlib import Path
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
APPS = ROOT / "public" / "apps"


class QuizIntegration(unittest.TestCase):
    def test_overview_counts_match_every_bank(self):
        index = json.loads((APPS / "courses.json").read_text(encoding="utf-8"))
        for semester in index["semesters"]:
            for entry in semester["courses"]:
                with self.subTest(bank=entry["id"]):
                    raw = (APPS / "quiz" / "banks" / entry["bank"]).read_text(encoding="utf-8")
                    bank = json.loads(raw)
                    self.assertEqual(entry["id"], bank["id"])
                    self.assertEqual(entry["counts"], dict(Counter(q["type"] for q in bank["questions"])))

    @unittest.skipUnless(shutil.which("node"), "Node.js needed for the quiz engine tests")
    def test_practice_engine(self):
        subprocess.run(["node", "--test", "tests/quiz-drafts.test.mjs"], cwd=ROOT, check=True)
