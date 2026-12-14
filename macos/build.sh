#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
case "${1:-}" in
  ""|--test|--run|--package) ;;
  *) echo 'Usage: ./macos/build.sh [--test | --run | --package]' >&2; exit 2 ;;
esac

app="build/Omni Today.app"
if [[ "${1:-}" == --package ]]; then
    mkdir -p build
    stage=$(mktemp -d build/portable.XXXXXX)
    trap 'rm -rf "$stage"' EXIT
    app="$stage/Omni Today.app"
fi
res="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$res" build/AppIcon.iconset
cp Info.plist "$app/Contents/"
if [[ "${1:-}" == --package ]]; then
    # Only the local runtime and source-controlled static assets belong in the bundle.
    python3 - "$res/LocalSite" <<'PYTHON'
from pathlib import Path
import shutil, subprocess, sys

root = Path("..").resolve()
dest = Path(sys.argv[1])
runtime = {"server.py", "omni_db.py", "omni_mail.py", "omni_metadata.py",
           "omni_research.py", "omni_experiments.py"}
assets = subprocess.check_output(["git", "-C", str(root), "ls-files", "-z", "--", "public"])
paths = set(assets.decode().rstrip("\0").split("\0"))
paths.update({"public/experiment-page.js", "public/experiments.js", "public/experiments.css"})
extensions = {".bcmap", ".css", ".html", ".js", ".json", ".mjs", ".pfb", ".svg", ".ttf", ".wasm", ".woff2"}
for name in sorted(runtime | paths):
    src = root / name
    if (not src.is_file() or src.resolve() != src or b"/Users/" in src.read_bytes()
            or (name not in runtime and src.suffix not in extensions
                and not src.name.startswith("LICENSE") and src.name != "VERSION")):
        raise SystemExit(f"Unexpected file in portable build: {name}")
    target = dest / name
    target.parent.mkdir(parents=True, exist_ok=True)
    # New installations get a generic owner. Existing accounts are never renamed.
    if name == "omni_db.py":
        target.write_bytes(src.read_bytes().replace(b"'jzshang'", b"'owner'"))
    elif name == "public/account.js":
        target.write_bytes(src.read_bytes().replace(b"jzshang", b"' + h(user.username) + '"))
    else:
        shutil.copyfile(src, target)
PYTHON
else
    printf '%s' "$(cd .. && pwd -P)" > "$res/Project.txt"
fi

# Quiz Ledger includes all 25 Study Ledger palettes. Reuse the web app's tokens.
python3 - "$res/Palettes.json" <<'PY'
import json, sys
from pathlib import Path
source = Path("../public/apps/quiz/js/palettes.js").read_text(encoding="utf-8")
rows, _ = json.JSONDecoder().raw_decode(source.split(".PALETTES = ", 1)[1])
palettes = [{key: row[key] for key in ("id", "bg", "ink", "cats")} for row in rows]
Path(sys.argv[1]).write_text(json.dumps(palettes), encoding="utf-8")
PY

swift Icon.swift build/AppIcon.iconset
iconutil -c icns build/AppIcon.iconset -o "$res/AppIcon.icns"
target="$(uname -m)-apple-macosx13.0"
# Replace the executable atomically, including when an older copy is running.
swiftc -target "$target" -O Sources/*.swift -o build/OmniToday
mv build/OmniToday "$app/Contents/MacOS/OmniToday"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
if [[ "${1:-}" == --package ]]; then
    zip="build/Omni-Today-macOS-$(uname -m).zip"
    ditto -c -k --norsrc --keepParent "$app" "$zip"
    echo "$PWD/$zip"
else
    echo "$PWD/$app"
fi

if [[ "${1:-}" == --test ]]; then
    cp "$res/Palettes.json" build/
    swiftc -target "$target" Sources/{Agenda,AgendaCard,CalendarLink,WidgetFonts}.swift Tests/AgendaTests.swift -o build/AgendaTests
    build/AgendaTests
elif [[ "${1:-}" == --run ]]; then
    open "$app"
fi
