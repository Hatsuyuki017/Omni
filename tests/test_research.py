"""Research store over real HTTP: items, versions, files, isolation, search, backup and restore."""

import io
import json
import sqlite3
import tempfile
import threading
import unittest
import zipfile
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import omni_metadata
from omni_db import Problem
from omni_research import FILE_GRACE, MAX_FILE, Research, SCHEMA_VERSION
from server import OmniServer

OWNER_PASSWORD = "test-only-owner-pass"
MEMBER = {"username": "reader", "password": "test-only-reader-pass"}
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


class ResearchTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        (self.root / "public/research").mkdir(parents=True)
        (self.root / "public/research/kernel.html").write_text("kernel")
        (self.root / "public/vendor/pyodide").mkdir(parents=True)
        (self.root / "public/vendor/pyodide/pyodide.mjs").write_text("runtime")
        self.http = OmniServer(0, self.root / "study/ledger.json", self.root / "public", self.root / "notes",
                               self.root / "data")
        self.addCleanup(self.http.server_close)
        thread = threading.Thread(target=self.http.serve_forever, args=(0.02,))
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.http.shutdown)
        self.owner = self.sign_in({"password": OWNER_PASSWORD}, "/api/password")
        self.call("/api/members", self.owner, MEMBER, method="POST", expect=204)
        self.member = self.sign_in(MEMBER)

    def call(self, path, cookie, data=None, *, method=None, expect=200, raw=None, ctype=None, headers=None):
        head = {"Cookie": cookie, **(headers or {})}
        body = None
        if data is not None:
            head["Content-Type"] = "application/json"
            body = json.dumps(data).encode()
        if raw is not None:
            head["Content-Type"] = ctype or "application/octet-stream"
            body = raw
        conn = HTTPConnection("127.0.0.1", self.http.server_port, timeout=10)
        try:
            conn.request(method or ("POST" if body is not None else "GET"), path, body, head)
            response = conn.getresponse()
            content = response.read()
            self.assertEqual(response.status, expect, (path, content[:200]))
            if content and response.headers.get_content_type() == "application/json":
                return json.loads(content), response.headers
            return content, response.headers
        finally:
            conn.close()

    def sign_in(self, data, path="/api/login"):
        conn = HTTPConnection("127.0.0.1", self.http.server_port, timeout=10)
        conn.request("POST", path, json.dumps(data), {"Content-Type": "application/json"})
        response = conn.getresponse()
        response.read()
        self.assertEqual(response.status, 204)
        return response.headers["Set-Cookie"].partition(";")[0]

    def put(self, cookie, item_id, kind, body, version=0, title="", parent=None, expect=200):
        return self.call("/api/research/items/" + item_id, cookie,
                         {"kind": kind, "title": title, "body": body, "version": version, "parent": parent},
                         method="PUT", expect=expect)[0]

    def upload(self, cookie, data=PDF, mime="application/pdf", expect=200):
        return self.call("/api/research/files", cookie, raw=data, ctype=mime, expect=expect)[0]

    def test_items_versions_history_and_conflicts(self):
        paper = self.put(self.owner, "paper-0001", "paper",
                         {"authors": ["Ada Lovelace"], "year": 1843, "doi": "10.1000/xyz", "tags": ["notes"]},
                         title="Sketch of the Analytical Engine")
        self.assertEqual(paper["version"], 1)
        note = self.put(self.owner, "note-00001", "note", {"text": "# 背景\n公式 $e^{i\\pi}+1=0$", "links": ["paper-0001"]},
                        title="精读", parent="paper-0001")
        self.put(self.owner, "note-00001", "note", {"text": "第二版"}, version=0, expect=409)
        second = self.put(self.owner, "note-00001", "note", {"text": "第二版", "links": ["paper-0001"]},
                          version=note["version"], title="精读")
        self.assertEqual(second["version"], 2)
        history = self.call("/api/research/items/note-00001/history", self.owner)[0]
        self.assertEqual([h["version"] for h in history], [1])
        old = self.call("/api/research/items/note-00001/history/1", self.owner)[0]
        self.assertIn("e^{i\\pi}", old["body"]["text"])
        listing = self.call("/api/research/items", self.owner)[0]
        kinds = {i["id"]: i for i in listing["items"]}
        self.assertIn("body", kinds["paper-0001"])
        self.assertNotIn("body", kinds["note-00001"])
        self.assertEqual(listing["links"], [["note-00001", "paper-0001"]])
        full = self.call("/api/research/items/paper-0001", self.owner)[0]
        self.assertEqual(full["backlinks"], ["note-00001"])
        # Invalid parents, kinds, cycles and oversize bodies are refused.
        self.put(self.owner, "note-00002", "note", {"text": ""}, parent="missing-0001", expect=422)
        self.put(self.owner, "note-00003", "spreadsheet", {}, expect=422)
        self.put(self.owner, "proj-00001", "project", {}, title="A")
        self.put(self.owner, "proj-00002", "project", {}, title="B", parent="proj-00001")
        self.put(self.owner, "proj-00001", "project", {}, version=1, title="A", parent="proj-00002", expect=422)
        self.put(self.owner, "paper-0001", "note", {}, version=1, expect=422)
        self.put(self.owner, "tmpl-00001", "template", {"text": "x" * 300_000}, expect=413)

    def test_files_ranges_and_isolation(self):
        stored = self.upload(self.owner)
        self.assertEqual(stored["size"], len(PDF))
        self.assertEqual(self.upload(self.owner)["sha256"], stored["sha256"])
        self.upload(self.owner, b"<html>not a pdf</html>", "application/pdf", expect=422)
        sha = stored["sha256"]
        body, headers = self.call("/api/research/files/" + sha, self.owner)
        self.assertEqual(body, PDF)
        self.assertEqual(headers["Content-Type"], "application/pdf")
        part, headers = self.call("/api/research/files/" + sha, self.owner, headers={"Range": "bytes=0-7"}, expect=206)
        self.assertEqual(part, b"%PDF-1.4")
        self.assertEqual(headers["Content-Range"], "bytes 0-7/%d" % len(PDF))
        html = self.upload(self.owner, b"<script>alert(1)</script>", "text/html")
        self.assertEqual(self.call("/api/research/files/" + html["sha256"], self.owner)[1]["Content-Type"],
                         "application/octet-stream")
        self.put(self.owner, "att-000001", "attachment", {"sha256": sha, "name": "a.pdf", "role": "pdf"})
        self.put(self.owner, "paper-0001", "paper", {}, title="Private paper")
        # Another account sees nothing and cannot use the owner's file hash or IDs.
        self.assertEqual(self.call("/api/research/items", self.member)[0]["items"], [])
        self.call("/api/research/files/" + sha, self.member, expect=404)
        self.call("/api/research/items/paper-0001", self.member, expect=404)
        self.put(self.member, "att-000002", "attachment", {"sha256": sha, "name": "a.pdf"}, expect=422)
        self.put(self.member, "paper-0001", "paper", {}, title="Same id, other account")
        self.assertEqual(self.call("/api/research/items/paper-0001", self.owner)[0]["title"], "Private paper")
        self.assertEqual(self.call("/api/research/search?q=Private", self.member)[0], [])
        self.call("/api/research/positions/paper-0001", self.member, {"page": 3}, method="PUT")
        self.assertEqual(self.call("/api/research/positions/paper-0001", self.owner)[0], {})

    def test_signed_out_and_cross_site(self):
        conn = HTTPConnection("127.0.0.1", self.http.server_port, timeout=5)
        conn.request("GET", "/api/research/items", headers={"Cookie": self.owner, "Sec-Fetch-Site": "cross-site"})
        self.assertEqual(conn.getresponse().status, 403)
        conn.close()
        conn = HTTPConnection("127.0.0.1", self.http.server_port, timeout=5)
        conn.request("PUT", "/api/research/items/paper-0001", b"{}",
                     {"Cookie": self.owner, "Origin": "null", "Content-Type": "application/json"})
        self.assertEqual(conn.getresponse().status, 403)
        conn.close()
        # The opaque-origin kernel frame may read only public runtime files.
        conn = HTTPConnection("127.0.0.1", self.http.server_port, timeout=5)
        conn.request("GET", "/vendor/pyodide/pyodide.mjs", headers={"Origin": "null"})
        response = conn.getresponse()
        self.assertEqual((response.status, response.read()), (200, b"runtime"))
        self.assertEqual(response.headers["Access-Control-Allow-Origin"], "*")
        conn.close()
        conn = HTTPConnection("127.0.0.1", self.http.server_port, timeout=5)
        conn.request("GET", "/api/research/items", headers={"Origin": "null", "Cookie": self.owner})
        self.assertEqual(conn.getresponse().status, 403)
        conn.close()

    def test_positions_search_trash_and_purge(self):
        self.put(self.owner, "paper-0001", "paper", {"abstract": "Krill acoustic scattering 南极磷虾"}, title="Echoes")
        self.put(self.owner, "note-00001", "note", {"text": "关于目标强度的疑问"}, parent="paper-0001", title="疑问")
        self.call("/api/research/positions/paper-0001", self.owner, {"page": 7, "zoom": 1.25, "evil": {"x": 1}},
                  method="PUT")
        self.assertEqual(self.call("/api/research/positions/paper-0001", self.owner)[0]["page"], 7)
        hits = self.call("/api/research/search?q=" + "scattering", self.owner)[0]
        self.assertEqual([h["id"] for h in hits], ["paper-0001"])
        hits = self.call("/api/research/search?q=%E7%9B%AE%E6%A0%87%E5%BC%BA%E5%BA%A6", self.owner)[0]
        self.assertEqual([h["id"] for h in hits], ["note-00001"])
        self.assertEqual(len(self.call("/api/research/search?q=%E7%A3%B7", self.owner)[0]), 1)  # short query
        self.call("/api/research/items/paper-0001", self.owner, method="DELETE")
        self.assertEqual(self.call("/api/research/items", self.owner)[0]["items"], [])
        self.assertEqual(len(self.call("/api/research/items?trash=1", self.owner)[0]["items"]), 2)
        self.assertEqual(self.call("/api/research/search?q=scattering", self.owner)[0], [])
        self.call("/api/research/items/paper-0001/restore", self.owner, {}, method="POST")
        self.assertEqual(len(self.call("/api/research/items", self.owner)[0]["items"]), 2)
        self.call("/api/research/items/paper-0001?purge=1", self.owner, method="DELETE", expect=409)
        self.call("/api/research/items/paper-0001", self.owner, method="DELETE")
        self.call("/api/research/items/paper-0001?purge=1", self.owner, method="DELETE")
        self.call("/api/research/items/note-00001", self.owner, expect=404)

    def test_backup_restore_roundtrip(self):
        sha = self.upload(self.owner)["sha256"]
        self.put(self.owner, "proj-00001", "project", {"color": 2}, title="Krill")
        self.put(self.owner, "paper-0001", "paper", {"projects": ["proj-00001"], "links": ["proj-00001"]}, title="P")
        self.put(self.owner, "att-000001", "attachment", {"sha256": sha, "name": "p.pdf", "role": "pdf"},
                 parent="paper-0001")
        self.put(self.owner, "ann-000001", "annotation", {"page": 7, "quote": "页码七", "type": "highlight",
                                                         "attachment": "att-000001"}, parent="paper-0001")
        self.put(self.owner, "note-00001", "note", {"text": "[@p7](omni://ann-000001)", "links": ["ann-000001"]},
                 parent="paper-0001", title="N")
        self.put(self.owner, "nb-0000001", "notebook", {"notebook": {"nbformat": 4, "cells": []},
                                                        "links": ["paper-0001"]}, title="Exp")
        self.call("/api/research/positions/att-000001", self.owner, {"page": 7}, method="PUT")
        archive, headers = self.call("/api/research/export?id=paper-0001", self.owner)
        self.assertEqual(headers["Content-Type"], "application/zip")
        names = zipfile.ZipFile(io.BytesIO(archive)).namelist()
        self.assertIn("files/" + sha, names)
        manifest = json.loads(zipfile.ZipFile(io.BytesIO(archive)).read("manifest.json"))
        self.assertEqual({i["id"] for i in manifest["items"]},
                         {"proj-00001", "paper-0001", "att-000001", "ann-000001", "note-00001", "nb-0000001"})
        # Restore into the other account, which has never seen these files.
        result = self.call("/api/research/import", self.member, raw=archive, ctype="application/zip")[0]
        self.assertEqual(result, {"created": 6, "kept": 0, "replaced": 0, "files": 1})
        self.assertEqual(self.call("/api/research/files/" + sha, self.member)[0], PDF)
        self.assertEqual(self.call("/api/research/positions/att-000001", self.member)[0]["page"], 7)
        restored = self.call("/api/research/items/ann-000001", self.member)[0]
        self.assertEqual(restored["backlinks"], ["note-00001"])
        again = self.call("/api/research/import", self.member, raw=archive, ctype="application/zip")[0]
        self.assertEqual(again["kept"], 6)
        self.call("/api/research/import", self.member, raw=b"not a zip", ctype="application/zip", expect=422)
        # A tampered file is refused rather than attached under the wrong hash.
        broken = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(archive)) as source, zipfile.ZipFile(broken, "w") as target:
            for name in source.namelist():
                target.writestr(name, b"tampered" if name.startswith("files/") else source.read(name))
        self.call("/api/research/import", self.member, raw=broken.getvalue(), ctype="application/zip", expect=422)

    def test_goodnotes_inspection(self):
        package = io.BytesIO()
        with zipfile.ZipFile(package, "w") as archive:
            archive.writestr("notes/page-1", b"\x0a\x03abc")
            archive.writestr("attachments/paper.pdf", PDF)
            archive.writestr("thumbnails/1.jpg", b"\xff\xd8\xff")
        sha = self.upload(self.owner, package.getvalue(), "application/octet-stream")["sha256"]
        result = self.call(f"/api/research/files/{sha}/goodnotes", self.owner, {}, method="POST")[0]
        self.assertFalse(result["strokes_editable"])
        self.assertEqual([e["type"] for e in result["entries"]], ["notes", "pdf", "image"])
        pdf = [x for x in result["extracted"] if x["mime"] == "application/pdf"][0]
        self.assertEqual(self.call("/api/research/files/" + pdf["sha256"], self.owner)[0], PDF)
        plain = self.upload(self.owner, b"plain bytes", "application/octet-stream")["sha256"]
        self.call(f"/api/research/files/{plain}/goodnotes", self.owner, {}, method="POST", expect=422)

    def test_migration_is_idempotent_and_versioned(self):
        db_path = self.root / "data/omni.sqlite3"
        Research(self.http.db)
        with sqlite3.connect(db_path) as db:
            self.assertEqual(db.execute("SELECT value FROM research_meta WHERE key='schema'").fetchone()[0],
                             str(SCHEMA_VERSION))
            db.execute("UPDATE research_meta SET value='99' WHERE key='schema'")
        with self.assertRaises(RuntimeError):
            Research(self.http.db)

    def seed_search(self, cookie):
        self.put(cookie, "paper-search01", "paper", {
            "authors": ["Ada Lovelace"], "year": 2024, "doi": "10.5555/first", "arxiv": "1706.03762v2",
            "tags": ["深度学习与声学"], "abstract": "机器学习 方法。α 衰减 and a C++ toolkit reach 50% recall."},
            title="Machine Learning for Krill Echoes")
        self.put(cookie, "note-search01", "note", {"text": "Footnote about trigram matching", "links": ["paper-search01"]},
                 parent="paper-search01", title="Reading")
        self.put(cookie, "ann-search001", "annotation", {"quote": "swarm density", "comment": "check 南极磷虾 counts",
                                                         "page": 2}, parent="paper-search01")
        self.put(cookie, "nb-search0001", "notebook", {"notebook": {"nbformat": 4, "metadata": {}, "cells": [
            {"id": "c1", "cell_type": "code", "source": "import numpy as np\nx = np.linspace(0, 1, 5)",
             "outputs": [{"output_type": "stream", "name": "stdout", "text": "secret-output-token"}]},
            {"id": "c2", "cell_type": "markdown", "source": ["## Spectral ", "whitening"]}]}}, title="Echo analysis")

    SEARCH_CASES = [
        ("Machine", "paper-search01"), ("Machine Learning", "paper-search01"), ("machine   learning", "paper-search01"),
        ("机器学习", "paper-search01"), ("深度学习与声学", "paper-search01"), ("10.5555/first", "paper-search01"),
        ("arXiv:1706.03762", "paper-search01"), ("1706.03762", "paper-search01"), ("linspace", "nb-search0001"),
        ("Spectral whitening", "nb-search0001"), ("C++", "paper-search01"), ("α", "paper-search01"),
        ("50% recall", "paper-search01"), ("trigram", "note-search01"), ("swarm density", "ann-search001"),
        ("南极磷虾", "ann-search001"), ("Lovelace Machine", "paper-search01"), ("机器 Krill", "paper-search01"),
    ]

    def test_global_search_regressions(self):
        from urllib.parse import quote
        self.seed_search(self.owner)
        search = lambda q, who=self.owner: [h["id"] for h in self.call("/api/research/search?q=" + quote(q), who)[0]]
        for query, expected in self.SEARCH_CASES:
            self.assertIn(expected, search(query), query)
            self.assertEqual(search(query, self.member), [], query)  # other account: no hits
        # AND semantics, no wildcards from %, _ or quotes, and outputs are not indexed.
        self.assertEqual(search("Machine zebra"), [])
        self.assertEqual(search("100% recall"), [])
        self.assertEqual(search("50_ recall"), [])
        self.assertEqual(search('"Machine'), ["paper-search01"])
        self.assertEqual(search('Machine" OR "zebra'), [])
        self.assertEqual(search("secret-output-token"), [])
        self.assertEqual(search("   "), [])

    def test_schema_2_rebuilds_the_search_index_once(self):
        self.seed_search(self.owner)
        self.seed_search(self.member)
        db_path = self.root / "data/omni.sqlite3"
        with sqlite3.connect(db_path) as db:
            # What schema 1 left behind: notebooks indexed by title only.
            db.execute("UPDATE research_fts SET content=title WHERE kind='notebook'")
            db.execute("UPDATE research_meta SET value='1' WHERE key='schema'")
            before = db.execute("SELECT count(*) FROM research_fts").fetchone()[0]
        self.assertEqual(self.call("/api/research/search?q=linspace", self.owner)[0], [])
        Research(self.http.db)
        Research(self.http.db)  # running it again changes nothing
        with sqlite3.connect(db_path) as db:
            self.assertEqual(db.execute("SELECT value FROM research_meta WHERE key='schema'").fetchone()[0],
                             str(SCHEMA_VERSION))
            self.assertEqual(db.execute("SELECT count(*) FROM research_fts").fetchone()[0], before)
        for cookie in (self.owner, self.member):
            hits = self.call("/api/research/search?q=linspace", cookie)[0]
            self.assertEqual([h["id"] for h in hits], ["nb-search0001"])
        self.assertGreaterEqual(SCHEMA_VERSION, 2)

    def test_search_index_never_blocks_saving_or_reading(self):
        """P0-01: the index is derived data. With no room for an item's text the item is still
        saved, readable and exported, found by title, and the gap is reported."""
        store = self.http.research
        original = type(store).INDEX_CEILING
        self.addCleanup(setattr, type(store), "INDEX_CEILING", original)
        type(store).INDEX_CEILING = 1  # no room at all for full text
        big = {"kind": "note", "title": "Gap note", "body": {"text": "zebra crossing " * 2000}, "version": 0}
        self.call("/api/research/items/note-gap0001", self.owner, big, method="PUT")
        self.assertEqual(self.call("/api/research/items/note-gap0001", self.owner)[0]["body"], big["body"])
        self.assertEqual(self.call("/api/research/search?q=zebra", self.owner)[0], [])
        self.assertEqual([h["id"] for h in self.call("/api/research/search?q=Gap%20note", self.owner)[0]], ["note-gap0001"])
        state = self.call("/api/research/search/state", self.owner)[0]
        self.assertEqual(state, {"missing": 1, "complete": False})
        self.assertEqual(self.call("/api/research/items", self.owner)[0]["search"], state)
        self.assertEqual(self.call("/api/research/search/state", self.member)[0]["missing"], 0)
        type(store).INDEX_CEILING = None  # room again: rebuilding indexes the full text
        self.assertEqual(self.call("/api/research/search/rebuild", self.owner, {})[0], {"missing": 0, "complete": True})
        self.assertEqual([h["id"] for h in self.call("/api/research/search?q=zebra", self.owner)[0]], ["note-gap0001"])

    def test_purge_and_cleanup_never_remove_other_fresh_uploads(self):
        """P1-04: purging one paper considers only the files it referred to; clean-up keeps
        unreferenced files for FILE_GRACE, since another window may be about to use them."""
        png = self.upload(self.owner, b"\x89PNG\r\n\x1a\nfresh image", "image/png")
        pdf = self.upload(self.owner)
        self.put(self.owner, "paper-tx0001", "paper", {"title": "Rolled back"})
        self.put(self.owner, "att-tx00001", "attachment", {"sha256": pdf["sha256"], "name": "a.pdf"}, parent="paper-tx0001")
        self.call("/api/research/items/paper-tx0001", self.owner, method="DELETE")
        self.call("/api/research/items/paper-tx0001?purge=1", self.owner, method="DELETE")
        files = lambda: {f["sha256"] for f in self.call("/api/research/files", self.owner)[0]}
        self.assertIn(png["sha256"], files(), "a fresh upload of another window survives the purge")
        self.assertIn(pdf["sha256"], files(), "a fresh file stays for FILE_GRACE even after its paper is purged")
        self.assertEqual(self.call("/api/research/collect", self.owner, {})[0], {"removed": [], "kept": 2})
        with sqlite3.connect(self.root / "data/omni.sqlite3") as db:
            db.execute("UPDATE research_files SET created_at=created_at-?", (FILE_GRACE + 1,))
        # Uploading the same bytes again renews the grace period.
        self.upload(self.owner, b"\x89PNG\r\n\x1a\nfresh image", "image/png")
        self.assertEqual(self.call("/api/research/collect", self.owner, {})[0], {"removed": [pdf["sha256"]], "kept": 1})
        self.assertEqual(files(), {png["sha256"]})
        self.call("/api/research/files/" + pdf["sha256"], self.owner, expect=404)

    def test_usage_reports_limits_and_use(self):
        usage = self.call("/api/research/usage", self.owner)[0]
        self.assertEqual((usage["file_limit"], usage["files_used"], usage["files"]), (MAX_FILE, 0, 0))
        self.upload(self.owner)
        self.upload(self.owner)
        usage = self.call("/api/research/usage", self.owner)[0]
        self.assertEqual((usage["files_used"], usage["files"]), (len(PDF), 1))
        self.assertEqual(self.call("/api/research/usage", self.member)[0]["files"], 0)

    def chunk(self, cookie, upload_id, offset, data, expect=200):
        return self.call(f"/api/research/uploads/{upload_id}?offset={offset}", cookie, raw=data, method="PUT",
                         expect=expect)[0]

    def test_resumable_uploads(self):
        import hashlib
        data = PDF + bytes(range(256)) * 12  # about 3.1 KiB, sent in 1 KiB chunks
        sha = hashlib.sha256(data).hexdigest()
        begin = lambda cookie=self.owner, **kw: self.call("/api/research/uploads", cookie, {
            "sha256": sha, "size": len(data), "mime": "application/pdf", **kw}, method="POST")[0]
        with patch("omni_research.CHUNK_LIMIT", 1024), patch("server.CHUNK_LIMIT", 1024):
            session = begin()
            self.assertEqual((session["offset"], session["chunk"], session["complete"]), (0, 1024, False))
            uid = session["id"]
            self.assertEqual(self.chunk(self.owner, uid, 0, data[:1024])["offset"], 1024)
            # Repeated and out-of-order chunks are refused with the offset the server has.
            self.assertEqual(self.chunk(self.owner, uid, 0, data[:1024], expect=409), {"error": "offset_mismatch", "offset": 1024})
            self.assertEqual(self.chunk(self.owner, uid, 2048, data[2048:3072], expect=409)["offset"], 1024)
            self.chunk(self.owner, uid, 1024, data[1024:2049], expect=413)  # larger than one chunk
            self.assertEqual(self.call("/api/research/uploads/" + uid, self.owner)[0]["offset"], 1024)
            # Another account cannot see, extend, finish or cancel it.
            self.call("/api/research/uploads/" + uid, self.member, expect=404)
            self.chunk(self.member, uid, 1024, data[1024:2048], expect=404)
            self.call(f"/api/research/uploads/{uid}/complete", self.member, {}, method="POST", expect=404)
            self.call("/api/research/uploads/" + uid, self.member, method="DELETE")
            # Starting again resumes the same upload; finishing early is refused.
            again = begin()
            self.assertEqual((again["id"], again["offset"]), (uid, 1024))
            self.assertEqual(self.call("/api/research/usage", self.owner)[0]["uploads_pending"], len(data))
            self.call(f"/api/research/uploads/{uid}/complete", self.owner, {}, method="POST", expect=409)
            offset = 1024
            while offset < len(data):
                offset = self.chunk(self.owner, uid, offset, data[offset:offset + 1024])["offset"]
            stored = self.call(f"/api/research/uploads/{uid}/complete", self.owner, {}, method="POST")[0]
            self.assertEqual(stored, {"sha256": sha, "size": len(data), "mime": "application/pdf"})
            self.assertEqual(self.call("/api/research/files/" + sha, self.owner)[0], data)
            self.call("/api/research/uploads/" + uid, self.owner, expect=404)
            self.assertFalse(list((self.root / "data/research").rglob("*.part")))
            # The same bytes again: recognised, nothing to send. The member has to send its own.
            self.assertEqual(begin(), {"complete": True, "sha256": sha, "size": len(data), "mime": "application/pdf"})
            self.assertFalse(begin(self.member)["complete"])
            usage = self.call("/api/research/usage", self.owner)[0]
            self.assertEqual((usage["files"], usage["files_used"], usage["uploads_pending"]), (1, len(data), 0))
            # Bytes that do not match the declared SHA-256 are refused and discarded.
            other = PDF + b"tampered" * 200
            fake = self.call("/api/research/uploads", self.owner, {"sha256": "0" * 64, "size": len(other),
                                                                   "mime": "application/pdf"}, method="POST")[0]
            for start in range(0, len(other), 1024):
                self.chunk(self.owner, fake["id"], start, other[start:start + 1024])
            self.assertEqual(self.call(f"/api/research/uploads/{fake['id']}/complete", self.owner, {}, method="POST",
                                       expect=422)[0]["error"], "checksum_mismatch")
            self.call("/api/research/uploads/" + fake["id"], self.owner, expect=404)
            self.call("/api/research/files/" + "0" * 64, self.owner, expect=404)
            # A file that claims to be a PDF but is not is refused at completion.
            text = b"plain text " * 100
            plain = self.call("/api/research/uploads", self.owner, {"sha256": hashlib.sha256(text).hexdigest(),
                              "size": len(text), "mime": "application/pdf"}, method="POST")[0]
            self.chunk(self.owner, plain["id"], 0, text[:1024])
            self.chunk(self.owner, plain["id"], 1024, text[1024:])
            self.call(f"/api/research/uploads/{plain['id']}/complete", self.owner, {}, method="POST", expect=422)
            self.assertFalse(list((self.root / "data/research").rglob("*.part")))
            # Bad requests.
            self.call("/api/research/uploads", self.owner, {"sha256": sha, "size": MAX_FILE + 1}, method="POST", expect=413)
            self.call("/api/research/uploads", self.owner, {"sha256": "xyz", "size": 3}, method="POST", expect=422)
            self.chunk(self.owner, "not-an-upload-id-0000", 0, b"x", expect=404)
            self.call(f"/api/research/uploads/{uid}?offset=-1", self.owner, raw=b"x", method="PUT", expect=422)
        # Expired uploads disappear with their chunks.
        stale = begin(self.member)
        self.chunk(self.member, stale["id"], 0, data[:1000])
        self.assertTrue(list((self.root / "data/research").rglob("*.part")))
        with sqlite3.connect(self.root / "data/omni.sqlite3") as db:
            db.execute("UPDATE research_uploads SET updated_at=updated_at-90000")
        self.call("/api/research/uploads/" + stale["id"], self.member, expect=404)
        self.call("/api/research/collect", self.member, {}, method="POST")
        self.assertFalse(list((self.root / "data/research").rglob("*.part")))
        with sqlite3.connect(self.root / "data/omni.sqlite3") as db:
            self.assertEqual(db.execute("SELECT count(*) FROM research_uploads").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM research_upload_parts").fetchone()[0], 0)
        # The original single-request upload still works.
        self.assertEqual(self.upload(self.member)["size"], len(PDF))

    def test_file_list_shows_sizes_and_references(self):
        sha = self.upload(self.owner)["sha256"]
        self.put(self.owner, "paper-0001", "paper", {}, title="P")
        self.put(self.owner, "att-000001", "attachment", {"sha256": sha, "name": "p.pdf"}, parent="paper-0001", title="p.pdf")
        listing = self.call("/api/research/files", self.owner)[0]
        self.assertEqual([(f["sha256"], f["size"]) for f in listing], [(sha, len(PDF))])
        self.assertEqual([r["id"] for r in listing[0]["refs"]], ["att-000001"])
        self.assertEqual(self.call("/api/research/files", self.member)[0], [])

    def test_metadata_parsers(self):
        crossref = json.dumps({"message": {"title": ["Deep Learning"], "author": [
            {"given": "Yann", "family": "LeCun"}, {"given": "Yoshua", "family": "Bengio"}],
            "issued": {"date-parts": [[2015, 5, 27]]}, "container-title": ["Nature"],
            "type": "journal-article", "abstract": "<jats:p>Deep learning allows…</jats:p>",
            "volume": "521", "page": "436-444", "URL": "https://doi.org/10.1038/nature14539"}}).encode()
        atom = b"""<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
          <entry><title>Attention Is All\n You Need</title><summary>The dominant models</summary>
          <published>2017-06-12T17:57:34Z</published><author><name>Ashish Vaswani</name></author>
          <arxiv:doi>10.48550/arXiv.1706.03762</arxiv:doi></entry></feed>"""

        class Reply(io.BytesIO):
            def __enter__(self):
                return self

        def opener(request, timeout):
            return Reply(crossref if "crossref" in request.full_url else atom)

        meta = omni_metadata.lookup("https://doi.org/10.1038/NATURE14539", opener)
        self.assertEqual((meta["title"], meta["year"], meta["venue"], meta["type"]),
                         ("Deep Learning", 2015, "Nature", "article"))
        self.assertEqual(meta["authors"], ["Yann LeCun", "Yoshua Bengio"])
        self.assertEqual(meta["abstract"], "Deep learning allows…")
        meta = omni_metadata.lookup("arXiv:1706.03762v5", opener)
        self.assertEqual((meta["title"], meta["year"], meta["arxiv"]), ("Attention Is All You Need", 2017, "1706.03762v5"))
        self.assertEqual(omni_metadata.normalize_arxiv("https://arxiv.org/pdf/1706.03762.pdf"), "1706.03762")
        with self.assertRaises(Problem):
            omni_metadata.lookup("not an id", opener)
        with patch("omni_metadata.lookup", side_effect=Problem("metadata_unavailable", 502)):
            self.call("/api/research/metadata", self.owner, {"id": "10.1/x"}, method="POST", expect=502)


if __name__ == "__main__":
    unittest.main()
