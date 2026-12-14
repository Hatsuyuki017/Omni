#!/usr/bin/env python3
"""Check Omni's public deployment templates offline. Never load a .env or deploy."""
import argparse
import gzip
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
ACCESS = {"development": "loopback", "test": "invited", "production": "public"}
ASSETS = ("service.mjs", "omni.js", "omni.css", "calendar.html.gz")


def load_profiles():
    return {name: json.loads((ROOT / "environments" / (name + ".json")).read_text(encoding="utf-8"))
            for name in ACCESS}


def validate(profiles):
    def require(ok, message):
        if not ok:
            raise ValueError(message)

    require(profiles.keys() == ACCESS.keys(), "Expected development, test and production")
    for name, access in ACCESS.items():
        profile = profiles[name]
        require(isinstance(profile, dict) and set(profile) ==
                {"access", "volume", "secretScope", "mail", "outlook", "env"},
                f"{name}: unexpected or missing profile field")
        require(profile["access"] == access, f"{name}: incorrect access policy")
        policy = "preserve" if name == "production" else "disabled"
        require(profile["mail"] == profile["outlook"] == policy, f"{name}: unsafe mail policy")
        env = profile["env"]
        fields = {"APP_ORIGIN", "PORT"} if name == "development" else {
            "APP_ORIGIN", "PUBLIC_API_ORIGIN", "DATA_DIR"}
        require(isinstance(env, dict) and set(env) == fields and all(isinstance(v, str) for v in env.values()),
                f"{name}: only the expected public runtime settings are allowed")
        if name == "development":
            port = env["PORT"]
            require(4 <= len(port) <= 5 and port.isascii() and port.isdigit() and 1024 <= int(port) <= 65535
                    and int(port) not in (4173, 8787) and port == str(int(port))
                    and env["APP_ORIGIN"] == "http://127.0.0.1:" + port,
                    "development: expected a separate loopback origin matching PORT")
            require(profile["volume"] == "temporary-per-run" and profile["secretScope"] == "ephemeral",
                    "development: use temporary storage and keys")
        else:
            # Keep the test disk on its own mount, distinct from the legacy service.
            mount = "/var/omni-test" if name == "test" else "/data"
            require(env["DATA_DIR"] == mount, f"{name}: incorrect mount path")
            if name == "test":
                require(env["APP_ORIGIN"] == env["PUBLIC_API_ORIGIN"] == "https://omni-test-hatsuyuki017.onrender.com",
                        "test: both origins must match the dedicated test host")
                require(profile["volume"] == profile["secretScope"] == "omni-test",
                        "test: use separate test storage and secrets")
            else:
                require(env["APP_ORIGIN"] == "https://account.hatsuyuki.app"
                        and env["PUBLIC_API_ORIGIN"] == "https://api.hatsuyuki.app",
                        "production: preserve the current origins")
                require(profile["volume"] == profile["secretScope"] == "existing-production",
                        "production: preserve the current volume and secrets")


def check_quiz(quiz, profiles):
    # Build only to a fresh directory. Never sync to another agent's server/omni.
    runner = quiz / "tools/check-omni-environments.mjs"
    if not runner.is_file():
        raise ValueError("Use the paired Quiz checkout with tools/check-omni-environments.mjs")
    with TemporaryDirectory(prefix="omni-build-") as tmp:
        clean = {"PATH": os.environ.get("PATH", os.defpath), "HOME": tmp, "TMPDIR": tmp}
        subprocess.run([sys.executable, "-I", "-B", str(ROOT / "cloud/build.py"), tmp],
                       env=clean, check=True)
        for name in ASSETS:
            generated = (Path(tmp) / name).read_bytes()
            packaged = (quiz / "server/omni" / name).read_bytes()
            if name.endswith(".gz"):
                generated, packaged = gzip.decompress(generated), gzip.decompress(packaged)
            if generated != packaged:
                raise ValueError(f"Quiz server/omni/{name} differs from this Omni build. "
                                 "Check the selected revisions. No files were replaced.")
        public = {stage: profile["env"] for stage, profile in profiles.items()}
        subprocess.run(["node", str(runner)], cwd=quiz, env=clean, check=True,
                       input=json.dumps(public), text=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--quiz", type=Path, help="Also check a matching Quiz module checkout")
    args = parser.parse_args()
    try:
        profiles = load_profiles()
        validate(profiles)
        print("Omni: development, test and production templates OK (offline)", flush=True)
        if args.quiz:
            check_quiz(args.quiz.resolve(), profiles)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        raise SystemExit(str(exc)) from exc


if __name__ == "__main__":
    main()
