"""Checks for .ipynb round trips through Omni's notebook import and export.

Used by tests/test_ipynb_roundtrip.py (unittest) and by tests/research-notebook.cjs,
which exports a notebook from the browser and runs:

    python tests/ipynb_check.py ORIGINAL.ipynb EXPORTED.ipynb

The command line requires nbformat and validates both files against the official
schema. The structural checks below need only the standard library, so CI without
nbformat still verifies that nothing was lost (see test_ipynb_roundtrip.py).
"""
import base64
import json
import re
import struct
import sys
import zlib

CELL_ID = re.compile(r"^[a-zA-Z0-9-_]{1,64}$")
CELL_KEYS = {
    "code": {"id", "cell_type", "metadata", "source", "outputs", "execution_count"},
    "markdown": {"id", "cell_type", "metadata", "attachments", "source"},
    "raw": {"id", "cell_type", "metadata", "attachments", "source"},
}
OUTPUT_KEYS = {
    "stream": ({"output_type", "name", "text"}, set()),
    "display_data": ({"output_type", "data", "metadata"}, {"transient"}),
    "execute_result": ({"output_type", "data", "metadata", "execution_count"}, {"transient"}),
    "error": ({"output_type", "ename", "evalue", "traceback"}, set()),
}
# Keys Omni itself writes under the notebook's metadata.omni on export.
OMNI_EXPORT_KEYS = {"id", "links", "data", "environment"}


def png(width=3, height=2):
    """A small valid RGB PNG, built without third-party modules."""
    raw =b"".join(b"\x00" + b"".join(bytes((x * 80 % 256, y * 120 % 256, 200)) for x in range(width))
                   for y in range(height))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def build_rich_notebook():
    """nbformat 4.5 notebook exercising everything an import/export must keep."""
    image = base64.b64encode(png()).decode("ascii")
    return {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "kernelspec": {"name": "python3", "display_name": "Python 3", "language": "python"},
            "language_info": {"name": "python", "version": "3.12.4", "mimetype": "text/x-python",
                              "file_extension": ".py", "codemirror_mode": {"name": "ipython", "version": 3}},
            "jupytext": {"formats": "ipynb,py:percent"},
            "vendor.extension": {"nested": [1, 2.5, {"flag": None, "text": "保留"}]},
            "omni": {"foreign": "kept from the original file"},
        },
        "cells": [
            {"id": "md-attachment", "cell_type": "markdown",
             "metadata": {"tags": ["intro"], "vendor": {"x": 1}},
             "attachments": {"img.png": {"image/png": image}},
             "source": ["# Rich notebook\n", "\n", "![inline plot](attachment:img.png)\n"]},
            {"id": "md-unsafe", "cell_type": "markdown", "metadata": {},
             "attachments": {"evil.svg": {"image/svg+xml": "<svg xmlns=\"http://www.w3.org/2000/svg\" onload=\"window.__pwned=1\"/>"}},
             "source": "![svg](attachment:evil.svg) is not rendered"},
            {"id": "raw-latex", "cell_type": "raw",
             "metadata": {"raw_mimetype": "text/latex", "format": "text/latex"},
             "attachments": {"raw.png": {"image/png": image, "text/plain": "a raw attachment"}},
             "source": ["\\section{Raw}\n", "Kept verbatim."]},
            {"id": "code-ran", "cell_type": "code", "execution_count": 3,
             "metadata": {"collapsed": False, "scrolled": True, "tags": ["keep"],
                          "ExecuteTime": {"start_time": "2026-12-14T01:02:03.000Z", "end_time": "2026-12-14T01:02:04.000Z"}},
             "source": ["print('hello')\n", "6 * 7"],
             "outputs": [
                 {"output_type": "stream", "name": "stdout", "text": ["hello\n"]},
                 {"output_type": "display_data", "metadata": {"image/png": {"width": 3, "height": 2}},
                  "data": {"image/png": image, "text/plain": ["<Figure size 3x2>"]}},
                 {"output_type": "display_data", "metadata": {},
                  "data": {"text/html": ["<b>bold</b><script>window.__pwned=1</script>"], "text/plain": ["bold"]}},
                 {"output_type": "execute_result", "execution_count": 3, "metadata": {}, "data": {"text/plain": ["42"]}},
                 {"output_type": "error", "ename": "ValueError", "evalue": "kept", "traceback": ["Traceback\n", "ValueError: kept"]},
             ]},
            {"id": "code-not-run", "cell_type": "code", "execution_count": None, "metadata": {},
             "source": "import js\njs.window.__pwned = 1\nprint('SHOULD-NOT-RUN')", "outputs": []},
        ],
    }


def text(value):
    return "".join(value) if isinstance(value, list) else str(value)


def structural_errors(nb):
    """The nbformat 4.5 rules that matter for a round trip, without the schema package."""
    errors = []
    if not isinstance(nb, dict):
        return ["notebook is not an object"]
    if set(nb) - {"nbformat", "nbformat_minor", "metadata", "cells"}:
        errors.append("unexpected top-level keys %s" % sorted(set(nb) - {"nbformat", "nbformat_minor", "metadata", "cells"}))
    if nb.get("nbformat") != 4 or not isinstance(nb.get("nbformat_minor"), int) or nb["nbformat_minor"] < 5:
        errors.append("not nbformat 4.5+")
    if not isinstance(nb.get("metadata"), dict) or not isinstance(nb.get("cells"), list):
        return errors + ["metadata or cells missing"]
    ids = set()
    for index, cell in enumerate(nb["cells"]):
        where = "cell %d" % index
        kind = cell.get("cell_type")
        if kind not in CELL_KEYS:
            errors.append(where + ": bad cell_type")
            continue
        required = CELL_KEYS[kind] - {"attachments"}
        if required - set(cell):
            errors.append(where + ": missing %s" % sorted(required - set(cell)))
        if set(cell) - CELL_KEYS[kind]:
            errors.append(where + ": unexpected %s" % sorted(set(cell) - CELL_KEYS[kind]))
        cid = cell.get("id")
        if not isinstance(cid, str) or not CELL_ID.match(cid) or cid in ids:
            errors.append(where + ": bad or duplicate id %r" % cid)
        ids.add(cid)
        if not isinstance(cell.get("metadata"), dict):
            errors.append(where + ": metadata is not an object")
        if not isinstance(cell.get("source"), (str, list)):
            errors.append(where + ": bad source")
        if "attachments" in cell and not all(isinstance(v, dict) for v in cell["attachments"].values()):
            errors.append(where + ": attachment is not a mimebundle")
        if kind == "code":
            if cell.get("execution_count") is not None and not isinstance(cell["execution_count"], int):
                errors.append(where + ": bad execution_count")
            for n, out in enumerate(cell.get("outputs", [])):
                keys = OUTPUT_KEYS.get(out.get("output_type"))
                if not keys:
                    errors.append("%s output %d: bad output_type" % (where, n))
                elif keys[0] - set(out) or set(out) - keys[0] - keys[1]:
                    errors.append("%s output %d: keys %s" % (where, n, sorted(out)))
    return errors


def compare(original, exported):
    """Everything in the original must come back unchanged (Omni may add metadata.omni keys)."""
    diffs = []
    if exported.get("nbformat") != 4 or exported.get("nbformat_minor") != max(5, original.get("nbformat_minor", 0)):
        diffs.append("nbformat version changed")
    meta, out_meta = original.get("metadata", {}), exported.get("metadata", {})
    for key, value in meta.items():
        if key == "omni":
            for k, v in value.items():
                if k not in OMNI_EXPORT_KEYS and out_meta.get("omni", {}).get(k) != v:
                    diffs.append("metadata.omni.%s lost" % k)
        elif out_meta.get(key) != value:
            diffs.append("metadata.%s changed" % key)
    for key in set(original) - {"cells", "metadata", "nbformat", "nbformat_minor"}:
        if exported.get(key) != original[key]:
            diffs.append("top-level %s changed" % key)
    cells, out_cells = original.get("cells", []), exported.get("cells", [])
    if len(cells) != len(out_cells):
        return diffs + ["cell count %d -> %d" % (len(cells), len(out_cells))]
    for index, (a, b) in enumerate(zip(cells, out_cells)):
        for key in set(a) | set(b):
            if key == "source":
                if text(a["source"]) != text(b.get("source", "")):
                    diffs.append("cell %d source changed" % index)
            elif a.get(key) != b.get(key):
                diffs.append("cell %d (%s) field %r changed or lost" % (index, a.get("id"), key))
    return diffs


def main(argv):
    if len(argv) != 3:
        print(__doc__)
        return 2
    try:
        import nbformat
    except ImportError:
        print("nbformat is not installed for %s: run `%s -m pip install nbformat` or point OMNI_PYTHON at "
              "an interpreter that has it." % (sys.executable, sys.executable))
        return 3
    with open(argv[1], encoding="utf-8") as fh:
        original = json.load(fh)
    with open(argv[2], encoding="utf-8") as fh:
        exported = json.load(fh)
    problems = []
    for name, nb in (("original", original), ("exported", exported)):
        try:
            nbformat.validate(nbformat.from_dict(nb), version=4)
        except nbformat.ValidationError as error:
            problems.append("%s fails nbformat validation: %s" % (name, str(error).splitlines()[0]))
        problems += ["%s: %s" % (name, e) for e in structural_errors(nb)]
    problems += compare(original, exported)
    if problems:
        print("\n".join(problems))
        return 1
    print("ok: nbformat %s validates both files; %d cells preserved" % (nbformat.__version__, len(exported["cells"])))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
