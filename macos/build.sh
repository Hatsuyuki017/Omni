#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
case "${1:-}" in
  ""|--test|--run) ;;
  *) echo 'Usage: ./macos/build.sh [--test | --run]' >&2; exit 2 ;;
esac

app="build/Omni Today.app"
res="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$res" build/AppIcon.iconset
cp Info.plist "$app/Contents/"
printf '%s' "$(cd .. && pwd -P)" > "$res/Project.txt"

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
echo "$PWD/$app"

if [[ "${1:-}" == --test ]]; then
    cp "$res/Palettes.json" build/
    swiftc -target "$target" Sources/{Agenda,AgendaCard,CalendarLink,WidgetFonts}.swift Tests/AgendaTests.swift -o build/AgendaTests
    build/AgendaTests
elif [[ "${1:-}" == --run ]]; then
    open "$app"
fi
