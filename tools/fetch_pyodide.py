#!/usr/bin/env python3
"""Download the Pyodide runtime and the scientific packages Omni notebooks use.

Files go to public/vendor/pyodide/ (ignored by Git) and are checked against the
SHA-256 values in Pyodide's own lock file. Without this local copy, notebooks load
the same pinned version from jsDelivr when the user first runs code.
"""

import argparse
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

VERSION = "314.0.8"
CDN = f"https://cdn.jsdelivr.net/pyodide/v{VERSION}/full/"
CORE = ["pyodide.mjs", "pyodide.js", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip",
        "pyodide-lock.json"]
PACKAGES = ["numpy", "pandas", "matplotlib"]
TARGET = Path(__file__).resolve().parents[1] / "public/vendor/pyodide"


def get(name):
    with urllib.request.urlopen(CDN + name, timeout=120) as response:
        return response.read()


def closure(lock, names):
    seen = set()

    def add(name):
        if name in seen:
            return
        seen.add(name)
        for dep in lock["packages"][name]["depends"]:
            add(dep)

    for name in names:
        add(name)
    return sorted(seen)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--packages", nargs="*", default=PACKAGES)
    args = parser.parse_args()
    TARGET.mkdir(parents=True, exist_ok=True)
    for name in CORE:
        path = TARGET / name
        if not path.exists():
            print("fetch", name, flush=True)
            path.write_bytes(get(name))
    lock = json.loads((TARGET / "pyodide-lock.json").read_text())
    for name in closure(lock, args.packages):
        info = lock["packages"][name]
        path = TARGET / info["file_name"]
        if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == info["sha256"]:
            continue
        print("fetch", info["file_name"], flush=True)
        data = get(info["file_name"])
        if hashlib.sha256(data).hexdigest() != info["sha256"]:
            sys.exit("checksum mismatch: " + info["file_name"])
        path.write_bytes(data)
    (TARGET / "VERSION").write_text(f"Pyodide {VERSION} (MPL-2.0) from {CDN}\n")
    print("Pyodide", VERSION, "ready in", TARGET)


if __name__ == "__main__":
    main()
