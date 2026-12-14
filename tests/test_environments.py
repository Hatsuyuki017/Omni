"""Fail closed on accidental production configuration. No Quiz checkout required."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from tools.check_environments import check_quiz, load_profiles, validate


class EnvironmentTests(unittest.TestCase):
    def test_public_examples(self):
        validate(load_profiles())

    def test_reject_unsafe_overrides(self):
        examples = load_profiles()
        production = examples["production"]
        for stage, field, value in [
            ("test", "APP_ORIGIN", production["env"]["APP_ORIGIN"]),
            ("test", "PUBLIC_API_ORIGIN", production["env"]["PUBLIC_API_ORIGIN"]),
            ("test", "volume", production["volume"]),
            ("test", "secretScope", production["secretScope"]),
            ("test", "access", "public"),
            ("test", "outlook", "preserve"),
            ("development", "mail", "preserve"),
            ("development", "APP_ORIGIN", "http://0.0.0.0:8788"),
            ("production", "APP_ORIGIN", "https://omni-test-hatsuyuki017.onrender.com"),
            ("production", "DATA_DIR", "/tmp/data"),
        ]:
            with self.subTest(stage=stage, field=field):
                profiles = load_profiles()
                profile = profiles[stage]
                target = profile["env"] if field.isupper() else profile
                target[field] = value
                with self.assertRaises(ValueError):
                    validate(profiles)

    def test_credentials_and_deploy_hooks_cannot_enter_templates(self):
        for stage in load_profiles():
            for key in ("RENDER_DATA_SECRET", "DATA_KEY", "RENDER_DEPLOY_HOOK", "RESEND_API_KEY"):
                with self.subTest(stage=stage, key=key):
                    profiles = load_profiles()
                    profiles[stage]["env"][key] = "example-only"
                    with self.assertRaisesRegex(ValueError, "public runtime"):
                        validate(profiles)

    def test_mismatched_module_fails_without_overwriting_it(self):
        with TemporaryDirectory() as tmp:
            quiz = Path(tmp)
            (quiz / "tools").mkdir()
            (quiz / "tools/check-omni-environments.mjs").touch()
            packaged = quiz / "server/omni/service.mjs"
            packaged.parent.mkdir(parents=True)
            packaged.write_text("other revision")
            with self.assertRaisesRegex(ValueError, "differs"):
                check_quiz(quiz, load_profiles())
            self.assertEqual(packaged.read_text(), "other revision")
            self.assertEqual(list(packaged.parent.iterdir()), [packaged])
