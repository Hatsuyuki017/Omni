"""Refresh public web assets from the owner's pinned repositories, without editing the checkouts."""
import argparse
import json
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE, APPS = ROOT / ".upstream", ROOT / "public/apps"
REVISIONS = {
    "Homepage": "18fc31a13ff2af383aafab5520baa6386912764c",
    "Stylish-Calendar": "8fb682d6805fbea55bd754835e1ed1d356cede02",
    "Quizzz": "e1d92ab84b15fa173c8a7f36fa3cacfc46605ad3",
    "NeurIPS26": "7b58c1990619680aa42d32bab66fa0fa992151cc",
}


def checkout(name):
    dest = SOURCE / name
    if not dest.exists():
        SOURCE.mkdir(exist_ok=True)
        repo = f"Hatsuyuki017/{name}"
        if name == "NeurIPS26":
            subprocess.run(["gh", "repo", "clone", repo, dest, "--", "--no-checkout"], check=True)
        else:
            subprocess.run(["git", "clone", "--no-checkout", f"https://github.com/{repo}.git", dest], check=True)
        subprocess.run(["git", "-C", dest, "checkout", "--detach", REVISIONS[name]], check=True)
    if subprocess.check_output(["git", "-C", dest, "rev-parse", "HEAD"], text=True).strip() != REVISIONS[name]:
        raise SystemExit(f"Unexpected revision in {dest}. Review and update REVISIONS before syncing.")
    return dest


def copy(repo, module, *files):
    source, dest = checkout(repo), APPS / module
    dest.mkdir(exist_ok=True, parents=True)
    for name in ("index.html", *files):
        src = source / name
        if src.is_dir():
            shutil.copytree(src, dest / name, dirs_exist_ok=True)
        else:
            (dest / name).parent.mkdir(exist_ok=True, parents=True)
            shutil.copy2(src, dest / name)
    return dest


def patch(path, *pairs):
    text = path.read_text()
    for old, new in pairs:
        if text.count(old) != 1:
            raise SystemExit(f"Review integration in {path} near {old!r}")
        text = text.replace(old, new)
    path.write_text(text)


def web():
    profile = copy("Homepage", "profile", "assets/fonts", "assets/portrait.jpg", "assets/tuna-figure.png",
                   "assets/data.js", "assets/fonts.js", "assets/home.js", "assets/style.css",
                   "assets/palette.css", "assets/palettes.js", "assets/picker.js", "assets/pool.js")
    # External academic references should open outside the working sheet.
    patch(profile / "index.html", ("</head>", '<script defer src="../../external.js"></script>\n</head>'))
    patch(profile / "assets/home.js", ("saved('profile-language') === 'zh' ? 'zh' : 'en'",
        "saved('profile-language') || saved('omni.lang') || 'zh'"))

    patch(profile / "assets/picker.js", ("  return {localize,toggleMode:",
          "  window.omniProfilePalette = p => { active = p; dark = p.dark; paint(p, dark); syncTheme(); };\n  return {localize,toggleMode:"))
    calendar = copy("Stylish-Calendar", "calendar", "css", "js")
    quiz = copy("Quizzz", "quiz", "banks", "css", "js", "templates", "vendor", "LICENSE")
    embed = '<script src="../../embed.js"></script>\n</head>'
    for dest in (calendar, quiz):
        # Loading web fonts must never block the offline calendar or question bank.
        page = dest / "index.html"
        page.write_text("\n".join(line for line in page.read_text().splitlines()
                                    if 'href="https://fonts.googleapis.com/css2' not in line) + "\n")
        patch(page, ("</head>", embed))
    patch(calendar / "index.html", ('<script src="js/store.js">',
        '<script src="../../ledger-bridge.js"></script>\n<script src="js/store.js">'))
    patch(calendar / "js/app.js",
        ("window.localStorage.getItem('study-ledger-v1')", "window.LedgerNative.initialData"),
        ("function boot() {", "async function boot() {\n    await window.LedgerNative?.ready;"),
        ("|| I18n.detect());", "|| (window.omniLang === 'en' ? 'en' : 'zh-Hans'));"),
        ("Store.subscribe(paintMeter);", "Store.subscribe(paintMeter);\n    window.dispatchEvent(new Event('calendar-ready'));"),
        ("Store.putEntry(Object.assign({}, base, { day: next,", "if (end > 0) Store.putEntry(Object.assign({}, base, { day: next,"),
        ("toast(T('msg.splitMidnight'));", "toast(T(end > 0 ? 'msg.splitMidnight' : (editingId ? 'msg.entryUpdated' : 'msg.entryAdded')));"),
        ("var base = { categoryId: catId, itemName: itemName,", "state.anchor = U.date(day);\n    var base = { categoryId: catId, itemName: itemName,"),
        ("var defStart = U.snap(now.getHours() * 60 + now.getMinutes(), Store.settings.snap || 15);",
         "var defStart = Math.min(1440 - (Store.settings.snap || 15), U.snap(now.getHours() * 60 + now.getMinutes(), Store.settings.snap || 15));"))
    # Prefer the exact local KaTeX build provided by Quizzz, also when offline.
    page = quiz / "index.html"
    html = page.read_text()
    page.write_text(html[:html.index("<!-- KaTeX")] + '<script src="vendor/katex/katex.min.js"></script>\n'
                    + html[html.index('<script src="js/i18n.js">'):])
    patch(quiz / "js/store.js", *[
        ("root.localStorage." + method, "(root.parent.omniStorage || root.localStorage)." + method)
        for method in ("getItem", "setItem", "removeItem")])
    patch(quiz / "js/app.js",
        ("nav.indexOf('zh') === 0 ? 'zh' : 'en'", "window.omniLang"),
        ("QL.lang = QL.store.pref('lang', window.omniLang);", """if (root.parent.omniStorage) {
      QL.langs.zh.dict['set.backupNote'] = '作答数据保存在 Omni 的本机账户中。';
      QL.langs.en.dict['set.backupNote'] = 'Your attempts are saved in your local Omni account.';
    }
    QL.lang = QL.store.pref('lang', window.omniLang);"""),
        ("QL.app = { init: init,", """QL.app = {
    setLanguage: function (lang) {
      if (QL.lang === lang || !QL.langs[lang]) return;
      QL.lang = lang;
      QL.store.setPref('lang', lang);
      shell();
      render(true);
      if ($('sheet').open && $('backupText')) settingsSheet();
    },
    init: init,"""),
        ("ready = true;", "ready = true;\n      root.dispatchEvent(new Event('quiz-ready'));"))
    patch(quiz / "index.html", ('<script src="../../embed.js">',
        '<script src="../calendar/js/fonts.js"></script>\n<script src="../../embed.js">'))
    # The overview needs counts, not the full contents of the banks.
    catalog = json.loads((quiz / "banks/catalog.json").read_text())
    for sem in catalog["semesters"]:
        for course in sem["courses"]:
            questions = json.loads((quiz / "banks" / course["bank"]).read_text())["questions"]
            course["counts"] = {key: sum(q["type"] == key for q in questions)
                                for key in ("true_false", "single_choice", "multiple_choice", "fill_blank")}
    (APPS / "courses.json").write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--notes", action="store_true", help="Fetch the private NeurIPS checkout only")
    if parser.parse_args().notes:
        checkout("NeurIPS26")
    else:
        web()
