"""Exercise the research frontend during unittest discovery with Node.js."""
from pathlib import Path
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(shutil.which("node"), "Node.js needed for the research frontend tests")
class ResearchUITests(unittest.TestCase):
    def test_module_syntax(self):
        modules = sorted((ROOT / "public" / "research").glob("*.js"))
        self.assertTrue(modules, "Missing research frontend modules")
        for module in modules:
            with self.subTest(module=module.name):
                subprocess.run(["node", "--check", module], cwd=ROOT, check=True)

    def test_bibtex(self):
        subprocess.run(["node", "--test", "tests/research-bibtex.test.mjs"], cwd=ROOT, check=True)
