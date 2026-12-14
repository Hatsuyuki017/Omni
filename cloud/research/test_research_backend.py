"""Offline tests for the encrypted production research protocol, with an isolated volume per test."""
from io import BytesIO
import json
import secrets
import shutil
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zipfile

import research_backend as backend

A, B = '000000002', '000000003'
PDF = b'%PDF-1.4\nQA fixture\x00\xff\n%%EOF'
NOTE = {'version': 0, 'kind': 'note', 'title': '精读', 'body': {'text': 'Synthesis 旧版本'}}
ITEM = 'items/note-00001'


class ResearchBackendTests(unittest.TestCase):
    def account_index(self, user=A):
        return ResearchSearchAndUpgradeTests.account_index(self, user)

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / 'research'
        self.keys = {uid:secrets.token_hex(32) for uid in (A, B, '000000004')}
        no_network = patch.object(backend, 'HTTPSConnection', side_effect=AssertionError('unexpected network'))
        self.network = no_network.start()
        self.addCleanup(no_network.stop)

    def call(self, path, method='GET', body=b'', user=A, status=200, headers=None, child=False, key=None):
        path = path if path.startswith('/') else backend.PREFIX + path
        headers = dict(headers or {})
        if isinstance(body, dict):
            headers['content-type'] = 'application/json'
            body = json.dumps(body).encode()
        info = {'path': path, 'method': method, 'uid': user, 'headers': headers, 'key': self.keys.get(user) if key is None else key}
        packet = json.dumps(info).encode() + b'\n' + body
        if child:
            result = subprocess.run([sys.executable, '-B', backend.__file__, str(self.root)],
                                    input=packet, capture_output=True, check=True, timeout=8)
            self.assertFalse(result.stderr)
            raw = result.stdout
        else:
            output = BytesIO()
            backend.main(self.root, BytesIO(packet), output)
            raw = output.getvalue()
        first, sep, data = raw.partition(b'\n')
        self.assertTrue(sep)
        response = json.loads(first)
        self.assertEqual(response['status'], status, (path, data[:150]))
        self.headers = response['headers']
        self.assertIn('no-store', response['headers']['cache-control'])
        if method == 'HEAD':
            self.assertFalse(data)
        else:
            self.assertEqual(int(response['headers']['content-length']), len(data))
        if response['headers'].get('content-type') == backend.JSON_TYPE and data:
            return json.loads(data)
        return data

    def upload(self, data=PDF, mime='application/pdf', **kwargs):
        return self.call('files', 'POST', data, headers={'content-type': mime}, **kwargs)

    def test_cli_isolates_accounts_and_revokes_deleted_ids(self):
        self.call(ITEM, 'PUT', NOTE, child=True)
        self.assertEqual(self.call(ITEM, child=True)['body'], NOTE['body'])
        self.call(ITEM, user=B, status=404)
        self.call(ITEM, 'PUT', dict(NOTE, title='other'), user=B)
        stored = self.upload(child=True)
        path = 'files/' + stored['sha256']
        self.call(path, user=B, status=404)
        self.call('/__internal/research', 'DELETE', status=404)
        self.call('items', 'PURGE', status=404)
        for _ in range(2):
            self.assertEqual(self.call('/__internal/research', 'PURGE', child=True), {'ok': True})
        self.assertEqual(len(list(self.root.rglob('*.enc'))), 1)
        self.call(ITEM, 'PUT', NOTE, status=401)
        self.assertEqual(self.call(ITEM, user=B)['title'], 'other')

    def test_history_positions_trash_and_search(self):
        self.call(ITEM, 'PUT', NOTE)
        self.call(ITEM, 'PUT', NOTE, status=409)
        self.call(ITEM, 'PUT', dict(NOTE, version=1, body={'text':'新版 FTS lookup'}))
        self.assertEqual(self.call(ITEM + '/history')[0]['version'], 1)
        self.assertEqual(self.call(ITEM + '/history/1')['body'], NOTE['body'])
        self.assertEqual(self.call('search?q=lookup&kinds=note')[0]['title'], '精读')
        self.assertEqual(self.call('search?q=lookup', user=B), [])
        self.call('positions/note-00001', 'PUT', {'page': 4})
        self.assertEqual(self.call('positions')['note-00001']['page'], 4)
        self.call(ITEM, 'DELETE')
        self.assertEqual(self.call('items')['items'], [])
        self.assertTrue(self.call('items?trash=1')['items'])
        self.call(ITEM + '/restore', 'POST', {})
        self.call(ITEM + '?purge=1', 'DELETE', status=409)
        self.call(ITEM, 'DELETE')
        self.call(ITEM + '?purge=1', 'DELETE')
        self.assertEqual(self.call('positions'), {})

    def test_binary_file_ranges_unsafe_types_and_collection(self):
        path = 'files/' + self.upload()['sha256']
        self.assertEqual(self.call(path, child=True), PDF)
        self.call(path, 'HEAD')
        self.assertEqual(int(self.headers['content-length']), len(PDF))
        part = self.call(path + '?name=%E4%B8%AD%0A.pdf', headers={'range':'bytes=1-6'}, status=206)
        self.assertEqual(part, PDF[1:7])
        self.assertEqual(self.headers['content-range'], 'bytes 1-6/' + str(len(PDF)))
        self.assertNotIn('\n', self.headers['content-disposition'])
        self.assertEqual(self.call(path, headers={'range':'bytes=-3'}, status=206), PDF[-3:])
        self.call(path, headers={'range':'bytes=100-'}, status=416)
        self.upload(b'not a pdf', status=422)
        html = self.upload(b'<body>QA</body>', 'text/html')
        self.call('files/' + html['sha256'])
        self.assertEqual(self.headers['content-type'], 'application/octet-stream')
        self.assertTrue(self.headers['content-disposition'].startswith('attachment'))
        # Unreferenced files uploaded within FILE_GRACE are kept (another window may be about to
        # save the item that uses them); older ones are removed.
        self.assertEqual(self.call('collect', 'POST', {}), {'removed': [], 'kept': 2})
        ResearchSearchAndUpgradeTests.edit_index(self, A, lambda conn: conn.execute(
            'UPDATE research_files SET created_at=created_at-?', (backend.FILE_GRACE + 1,)))
        self.assertEqual(len(self.call('collect', 'POST', {})['removed']), 2)
        self.call(path, status=404)

    def test_restore_and_rollback_bad_archives(self):
        package = BytesIO()
        with zipfile.ZipFile(package, 'w') as archive:
            archive.writestr('attachments/paper.pdf', PDF)
        stored = self.upload(package.getvalue(), 'application/octet-stream')
        inspected = self.call('files/' + stored['sha256'] + '/goodnotes', 'POST', {})
        sha = inspected['extracted'][0]['sha256']
        self.call('items/att-00001', 'PUT', {'kind':'attachment', 'version':0, 'body':{'sha256':sha}})
        archive = self.call('export?id=att-00001')
        ctype = {'content-type':'application/zip'}
        self.assertEqual(self.call('import', 'POST', archive, user=B, headers=ctype)['created'], 1)
        self.assertEqual(self.call('files/' + sha, user=B), PDF)
        broken = BytesIO()
        with zipfile.ZipFile(BytesIO(archive)) as source, zipfile.ZipFile(broken, 'w') as dest:
            manifest = json.loads(source.read('manifest.json'))
            manifest['items'].append({'id':'bad-id', 'kind':'bad'})
            dest.writestr('manifest.json', json.dumps(manifest))
            dest.writestr('files/' + sha, PDF)
        self.call('import', 'POST', broken.getvalue(), user='000000004', headers=ctype, status=422)
        self.assertEqual(self.call('items', user='000000004')['items'], [])
        self.assertEqual(len(list(self.root.rglob('research/*.enc'))), 3)
        self.call('import', 'POST', b'broken', headers=ctype, status=422)
        self.call('import', 'POST', b'broken', status=415)

    def test_rejects_wrong_identity_wrong_api_and_quota_overflows(self):
        for user in ('', 'guest', '../example', None):
            self.call('items', user=user, status=401)
        self.call('items', headers={'x-omni-user':B}, status=401)
        self.call('/api/mail/connect', 'POST', {}, status=404)
        with patch.object(backend, 'BODY_LIMIT', 8):
            self.upload(status=413)
        with patch.object(backend, 'FILES_LIMIT', 4096):
            self.assertEqual(self.upload(), self.upload())
            self.upload(PDF + b'2', status=507)
        with patch.object(backend, 'SITE_LIMIT', 1):
            self.call(ITEM, 'PUT', NOTE, user=B, status=507)
        with patch.object(backend, 'DB_LIMIT', 150000):
            self.call(ITEM, 'PUT', dict(NOTE, body={'text': 'a' * 200000}), status=507)
        self.assertEqual(self.call('items')['items'], [])
        with patch.object(backend, 'dispatch', side_effect=RuntimeError('confidential error')):
            self.assertEqual(self.call('items', status=500), {'error':'storage'})

    def test_metadata_and_pdf_use_only_fixed_https_targets(self):
        for identifier in ('nonsense', '10.1234/../private', 'https://foreign.invalid/10.1000/name'):
            self.call('metadata', 'POST', {'id':identifier}, status=422)
        for url in ('https://foreign.invalid/pdf/1706.03762', 'https://arxiv.org/pdf/1706.03762?extra=1'):
            self.call('fetch-pdf', 'POST', {'url':url}, status=422)
        self.network.assert_not_called()
        doi = b'{"message":{"title":["Sample"]}}'
        atom = b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Test</title></entry></feed>'
        with patch.object(backend, 'public_bytes', side_effect=[doi, atom, PDF]) as fetch:
            self.assertEqual(self.call('metadata', 'POST', {'id':'https://doi.org/10.1000/ABC'})['title'], 'Sample')
            self.assertEqual(self.call('metadata', 'POST', {'id':'arXiv:1706.03762v3'})['title'], 'Test')
            data = self.call('fetch-pdf', 'POST', {'url':'https://arxiv.org/pdf/1706.03762v3.pdf'})
            self.assertEqual(self.call('files/' + data['sha256']), PDF)
            self.assertEqual([call.args[:2] for call in fetch.call_args_list], [
                ('api.crossref.org', '/works/10.1000/abc'), ('export.arxiv.org', '/api/query?id_list=1706.03762v3'),
                ('arxiv.org', '/pdf/1706.03762v3')])
        self.network.side_effect = None
        response = self.network.return_value.getresponse.return_value.__enter__.return_value
        response.status = 302
        self.call('metadata', 'POST', {'id':'10.1000/sample'}, status=502)
        self.network.assert_called_once_with('api.crossref.org', timeout=8)
        response.status = 200
        response.getheader.return_value = backend.BODY_LIMIT + 1
        self.call('fetch-pdf', 'POST', {'url':'https://arxiv.org/pdf/1706.03762'}, status=413)
        response.read.assert_not_called()

    def test_disk_is_ciphertext_and_wont_open_with_the_wrong_key(self):
        marker = 'research-note-' + secrets.token_hex(16)
        self.call(ITEM, 'PUT', dict(NOTE, body={'text':marker}))
        binary = PDF + marker.encode()
        sha = self.upload(binary)['sha256']
        route = 'files/' + sha
        files = [p for p in self.root.rglob('*') if p.is_file() and p.stat().st_size]
        self.assertEqual(len(files), 2)
        for file in files:
            self.assertEqual(file.suffix, '.enc')
            raw = file.read_bytes()
            self.assertTrue(raw.startswith(backend.MAGIC))
            self.assertNotIn(b'SQLite format 3', raw)
            self.assertNotIn(marker.encode(), raw)
            self.assertNotIn(PDF, raw)
            self.assertNotIn(self.keys[A].encode(), raw)
            self.assertNotIn(sha, str(file))
        for key in [self.keys[B], '', 'invalid']:
            self.assertEqual(self.call(ITEM, key=key, status=500, child=True), {'error':'storage'})
        self.call('/__internal/research', 'PURGE', key=self.keys[B], status=500)
        self.assertEqual(self.call(route), binary)
        for file in files:
            raw = file.read_bytes()
            file.write_bytes(raw[:-1] + bytes([raw[-1] ^ 1]))
            self.assertEqual(self.call(route, status=500), {'error':'storage'})
            file.write_bytes(raw)
        self.assertEqual(self.call(route), binary)

    def test_retains_original_after_low_space_or_failed_publish(self):
        self.call(ITEM, 'PUT', NOTE)
        sha = self.upload()['sha256']
        image = next(self.root.rglob('library.enc'))
        original = image.read_bytes()
        low = shutil.disk_usage(self.root)._replace(free=backend.RESERVE)
        with patch.object(backend.shutil, 'disk_usage', return_value=low):
            self.call(ITEM, 'PUT', dict(NOTE, version=1), status=507)
            self.upload(PDF + b'second', status=507)
            self.assertEqual(self.call(ITEM)['version'], 1)
            self.assertEqual(self.call('files/' + sha), PDF)
            self.assertTrue(self.call('export'))
        replace = os.replace

        def interrupt(source, dest):
            if dest.name == 'library.enc':
                raise OSError('simulated fsync interruption')
            replace(source, dest)

        with patch.object(backend.os, 'replace', side_effect=interrupt):
            self.upload(PDF + b'new', status=500)
            self.call('collect', 'POST', {}, status=500)
        self.assertEqual(image.read_bytes(), original)
        self.assertFalse(list(self.root.rglob('.stage-*')))
        self.assertEqual(len(list(self.root.rglob('*.enc'))), 2)
        self.assertEqual(self.call('files/' + sha), PDF)

    def test_cross_process_conflicts_and_encrypted_volume_restore(self):
        self.call(ITEM, 'PUT', NOTE, child=True)

        def concurrent(label):
            req = {'path':backend.PREFIX + ITEM,'uid':A,'key':self.keys[A],
                   'headers':{'content-type':'application/json'}, 'method':'PUT'}
            data = dict(NOTE, version=1, title=label)
            raw = json.dumps(req).encode() + b'\n' + json.dumps(data).encode()
            proc = subprocess.run([sys.executable, '-B', backend.__file__, str(self.root)],
                                  input=raw, timeout=12, capture_output=True, check=True)
            self.assertFalse(proc.stderr)
            return json.loads(proc.stdout.split(b'\n', 1)[0])['status']

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(pool.map(concurrent, ('first', 'second')), [200, 409])
        entry = self.call(ITEM)
        self.assertEqual(entry['version'], 2)
        sha = self.upload()['sha256']
        backup = self.root.parent / 'offline-copy'
        shutil.copytree(self.root, backup)
        self.call('/__internal/research', 'PURGE')
        self.call(ITEM, status=401)
        self.root.rename(self.root.parent / 'retired')
        backup.rename(self.root)
        self.assertEqual(self.call(ITEM, child=True), entry)
        self.assertEqual(self.call('files/' + sha, child=True), PDF)

    def test_refuse_mixed_qa_volume_and_unexpected_archive_members(self):
        qa = self.root / 'qa-research-v1'
        qa.mkdir(parents=True)
        self.call('items', status=500)
        self.assertFalse((self.root / 'production-v1').exists())
        qa.rmdir()
        self.call(ITEM, 'PUT', NOTE)
        archive = BytesIO(self.call('export'))
        with zipfile.ZipFile(archive, 'a') as pkg:
            pkg.writestr('../unrelated', b'uncatalogued')
        self.call('import?overwrite=1', 'POST', archive.getvalue(), headers={'content-type':'application/zip'}, status=422)
        self.assertEqual(self.call(ITEM)['version'], 1)
        self.assertFalse((self.root / 'unrelated').exists())

    def test_portable_backup_repairs_damaged_attachment_and_rejects_wrong_hash(self):
        sha = self.upload()['sha256']
        self.call('items/attachment001', 'PUT', {'kind':'attachment', 'version':0, 'body':{'sha256':sha}})
        original = self.call('export')
        stored = next(self.root.rglob('research/*.enc'))
        stored.write_bytes(b'incomplete disk copy')
        self.call('files/' + sha, status=500)
        ctype = {'content-type':'application/zip'}
        self.call('import', 'POST', original, headers=ctype)
        self.assertEqual(self.call('files/' + sha), PDF)
        corrupt = BytesIO()
        with zipfile.ZipFile(BytesIO(original)) as archive, zipfile.ZipFile(corrupt, 'w') as output:
            output.writestr('manifest.json', archive.read('manifest.json'))
            output.writestr('files/' + sha, PDF + b'changed')
        self.call('import?overwrite=1', 'POST', corrupt.getvalue(), headers=ctype, status=422)
        self.assertEqual(self.call('files/' + sha), PDF)
        self.assertEqual(len(list(self.root.rglob('research/*.enc'))), 1)


SEARCH_ITEMS = {
    'paper-search01': {'kind': 'paper', 'title': 'Machine Learning for Krill Echoes', 'body': {
        'authors': ['Ada Lovelace'], 'year': 2024, 'doi': '10.5555/first', 'arxiv': '1706.03762v2',
        'tags': ['深度学习与声学'], 'abstract': '机器学习 方法。α 衰减 and a C++ toolkit reach 50% recall.'}},
    'note-search01': {'kind': 'note', 'title': 'Reading', 'body': {'text': 'Footnote about trigram matching'}},
    'nb-search0001': {'kind': 'notebook', 'title': 'Echo analysis', 'body': {'notebook': {'nbformat': 4, 'cells': [
        {'id': 'c1', 'cell_type': 'code', 'source': 'x = np.linspace(0, 1, 5)', 'outputs': []},
        {'id': 'c2', 'cell_type': 'markdown', 'source': ['## Spectral ', 'whitening']}]}}},
}
SEARCH_CASES = [('Machine', 'paper-search01'), ('Machine Learning', 'paper-search01'), ('机器学习', 'paper-search01'),
                ('深度学习与声学', 'paper-search01'), ('10.5555/first', 'paper-search01'),
                ('arXiv:1706.03762', 'paper-search01'), ('1706.03762', 'paper-search01'), ('linspace', 'nb-search0001'),
                ('C++', 'paper-search01'), ('α', 'paper-search01'), ('50% recall', 'paper-search01'),
                ('trigram', 'note-search01'), ('Spectral whitening', 'nb-search0001')]


class ResearchSearchAndUpgradeTests(unittest.TestCase):
    setUp, call, upload = ResearchBackendTests.setUp, ResearchBackendTests.call, ResearchBackendTests.upload

    def seed(self, user=A):
        for item_id, item in SEARCH_ITEMS.items():
            self.call('items/' + item_id, 'PUT', dict(item, version=0), user=user)

    def account_index(self, user=A):
        from hashlib import sha256
        account = self.root / 'production-v1' / sha256(b'omni/production/v1/' + user.encode()).hexdigest()
        return backend.Vault(account, user, bytes.fromhex(self.keys[user]))

    def edit_index(self, user, change):
        import sqlite3
        vault = self.account_index(user)
        conn = sqlite3.connect(':memory:')
        conn.deserialize(vault.read(vault.index, b'index', backend.DB_LIMIT))
        result = change(conn)
        conn.commit()
        vault.write(vault.index, b'index', conn.serialize())
        conn.close()
        return result

    def test_global_search_regressions_and_isolation(self):
        from urllib.parse import quote
        self.seed()
        for query, expected in SEARCH_CASES:
            hits = [h['id'] for h in self.call('search?q=' + quote(query))]
            self.assertIn(expected, hits, query)
            self.assertEqual(self.call('search?q=' + quote(query), user=B), [], query)
        self.assertEqual(self.call('search?q=' + quote('Machine zebra')), [])
        self.assertEqual(self.call('search?q=' + quote('100% recall')), [])
        self.assertEqual(self.call('search?q=' + quote('"Machine')), self.call('search?q=Machine'))

    def test_opening_a_schema_1_library_rebuilds_search_once(self):
        self.seed()
        def downgrade(conn):
            conn.execute("UPDATE research_fts SET content=title WHERE kind='notebook'")
            conn.execute("UPDATE research_meta SET value='1' WHERE key='schema'")
        self.edit_index(A, downgrade)
        schema = lambda conn: conn.execute("SELECT value FROM research_meta WHERE key='schema'").fetchone()[0]
        self.assertEqual(self.edit_index(A, schema), '1')
        # A read upgrades the library and keeps the result.
        self.assertEqual([h['id'] for h in self.call('search?q=linspace')], ['nb-search0001'])
        self.assertEqual(self.edit_index(A, schema), str(backend.SCHEMA_VERSION))
        self.assertEqual([h['id'] for h in self.call('search?q=linspace', child=True)], ['nb-search0001'])
        count = lambda conn: conn.execute('SELECT count(*) FROM research_fts').fetchone()[0]
        self.assertEqual(self.edit_index(A, count), len(SEARCH_ITEMS))
        # A library written by a newer program is refused, not downgraded.
        self.edit_index(A, lambda conn: conn.execute("UPDATE research_meta SET value='99' WHERE key='schema'"))
        self.call('items', status=500)
        self.assertEqual(self.edit_index(A, schema), '99')

    def test_usage_and_backups_from_schema_1(self):
        self.assertEqual(self.call('usage'), {'file_limit': backend.BODY_LIMIT, 'files_used': 0,
                                              'files_limit': backend.FILES_LIMIT, 'files': 0,
                                              'files_count_limit': backend.MAX_FILES, 'uploads_pending': 0,
                                              'chunk': backend.CHUNK_LIMIT})
        self.upload()
        self.assertEqual((self.call('usage')['files_used'], self.call('usage')['files']), (4096, 1))
        self.assertEqual(self.call('usage', user=B)['files'], 0)
        self.call(ITEM, 'PUT', NOTE)
        archive = self.call('export')
        ctype = {'content-type': 'application/zip'}
        for schema, status in ((1, 200), (backend.SCHEMA_VERSION, 200), (backend.SCHEMA_VERSION + 1, 422), ('2', 422)):
            changed = BytesIO()
            with zipfile.ZipFile(BytesIO(archive)) as source, zipfile.ZipFile(changed, 'w') as output:
                for name in source.namelist():
                    data = source.read(name)
                    if name == 'manifest.json':
                        data = json.dumps(dict(json.loads(data), schema=schema)).encode()
                    output.writestr(name, data)
            self.call('import', 'POST', changed.getvalue(), user=B, headers=ctype, status=status)


class LegacyLibraryUpgradeTests(unittest.TestCase):
    """P0-01 (PR #2 review): a 6 MiB library written by the 4d27706 backend (22 notebooks with
    ~250 KiB of code each, see fixtures/make_legacy_library.py) used to answer 507 to the list
    and the backup after the search index was rebuilt. The library must stay readable and
    exportable, and the index must not use the room the user's own data needs."""
    setUp, call, upload = ResearchBackendTests.setUp, ResearchBackendTests.call, ResearchBackendTests.upload
    account_index, edit_index = ResearchSearchAndUpgradeTests.account_index, ResearchSearchAndUpgradeTests.edit_index

    def install_legacy(self, user=A):
        import gzip, sqlite3
        image = gzip.decompress((Path(__file__).parent / 'fixtures' / 'legacy-schema1-notebooks.sqlite.gz').read_bytes())
        conn = sqlite3.connect(':memory:')
        conn.deserialize(image)
        conn.row_factory = sqlite3.Row
        self.assertEqual(conn.execute("SELECT value FROM research_meta WHERE key='schema'").fetchone()[0], '1')
        original = {r['id']: (r['version'], json.loads(r['body'])) for r in conn.execute(
            'SELECT id, version, body FROM research_items')}
        conn.execute('UPDATE accounts SET id=?', (user,))
        conn.execute('UPDATE research_items SET user_id=?', (user,))
        conn.execute('UPDATE research_fts SET user_id=?', (user,))
        conn.commit()
        vault = self.account_index(user)
        vault.root.mkdir(parents=True, exist_ok=True)
        (vault.root / 'research').mkdir(exist_ok=True)
        vault.write(vault.index, b'index', conn.serialize())
        conn.close()
        return original

    def assert_same(self, original, user=A):
        listed = {i['id']: i for i in self.call('items', user=user)['items']}
        self.assertEqual(set(listed), set(original))
        for item_id, (version, body) in original.items():
            item = self.call('items/' + item_id, user=user)
            self.assertEqual((item['version'], item['body']), (version, body), item_id)

    def test_legacy_library_opens_exports_restores_and_stays_writable(self):
        original = self.install_legacy()
        self.assertEqual(len(original), 23)
        # The list and the backup work (they answered 507 quota before the fix).
        listing = self.call('items')
        self.assertEqual(listing['schema'], backend.SCHEMA_VERSION)
        archive = self.call('export')
        self.assertEqual(archive[:2], b'PK')
        self.assert_same(original)
        # The upgrade was kept and is not repeated: the next process opens schema 3 directly.
        schema = lambda conn: conn.execute("SELECT value FROM research_meta WHERE key='schema'").fetchone()[0]
        self.assertEqual(self.edit_index(A, schema), str(backend.SCHEMA_VERSION))
        self.assertEqual(self.call('items', child=True)['schema'], backend.SCHEMA_VERSION)
        # The index stayed under its ceiling; what did not fit is reported and findable by title.
        size = lambda conn: conn.execute('PRAGMA page_count').fetchone()[0] * conn.execute('PRAGMA page_size').fetchone()[0]
        self.assertLessEqual(self.edit_index(A, size), backend.DB_LIMIT)
        state = self.call('search/state')
        self.assertEqual(state, listing['search'])
        self.assertGreater(state['missing'], 0)
        self.assertLess(state['missing'], 22, 'notebooks that fit stay fully searchable')
        self.assertEqual([h['id'] for h in self.call('search?q=' + 'Krill swarms')], ['note-legacy01'])
        self.assertEqual(len([h for h in self.call('search?q=Legacy notebook') if h['kind'] == 'notebook']), 22)
        self.assertTrue(any(h['kind'] == 'notebook' for h in self.call('search?q=v_5000 = 25000000')))
        # The library still accepts new work (the index left room for it).
        self.call('items/note-after001', 'PUT', {'version': 0, 'kind': 'note', 'title': 'After upgrade',
                                                 'body': {'text': 'written after the upgrade ' + 'x' * 200000}})
        self.call('items/note-after001')
        # The backup restores into a blank account with every item and body unchanged.
        self.call('import', 'POST', archive, user=B, headers={'content-type': 'application/zip'})
        self.assert_same(original, user=B)
        self.assertEqual(self.call('items', user=B, child=True)['schema'], backend.SCHEMA_VERSION)
        # Rebuilding on request is safe and keeps everything readable.
        # (the new 200 KiB note takes some of the room, so at least as many items are title-only).
        self.assertGreaterEqual(self.call('search/rebuild', 'POST', {})['missing'], state['missing'])
        self.assert_same({**original, 'note-after001': (1, self.call('items/note-after001')['body'])})


class NotebookRunHistoryTests(unittest.TestCase):
    """P1-07 (PR #2 review): a run that shows a 92 KiB figure every ~2 s saved the whole notebook
    each time and kept every save as a full revision; save 18 answered 507 although the outputs
    were only about 1.6 MiB. Saves of one run now replace one another, and history is bounded."""
    setUp, call = ResearchBackendTests.setUp, ResearchBackendTests.call
    account_index, edit_index = ResearchSearchAndUpgradeTests.account_index, ResearchSearchAndUpgradeTests.edit_index

    def figure(self, n):
        import base64
        return {'output_type': 'display_data', 'metadata': {},
                'data': {'image/png': base64.b64encode(bytes([n % 251]) * 69 * 1024).decode(), 'text/plain': f'<Figure {n}>'}}

    def saves_of(self, item, notebook, saves, run=None, version=1):
        for n in range(saves):
            notebook['cells'][0]['outputs'].append(self.figure(n))
            body = {'notebook': notebook, **({'saveRun': run} if run else {})}
            version = self.call(item, 'PUT', {'version': version, 'kind': 'notebook', 'title': 'Run', 'body': body})['version']
        return version

    def test_long_run_saves_every_output_within_the_account_quota(self):
        item = 'items/nb-longrun01'
        notebook = {'nbformat': 4, 'nbformat_minor': 5, 'metadata': {}, 'cells': [
            {'id': 'c1', 'cell_type': 'code', 'metadata': {}, 'execution_count': 1, 'outputs': [], 'source': 'plot()'}]}
        self.call(item, 'PUT', {'version': 0, 'kind': 'notebook', 'title': 'Run', 'body': {'notebook': notebook}})
        # 40 saves of one run (3.7 MiB of figures): all accepted, only the pre-run version in history.
        version = self.saves_of(item, notebook, 40, run='run-0001')
        history = self.call(item + '/history')
        self.assertEqual([h['version'] for h in history], [1])
        self.assertEqual(self.call(item + '/history/1')['body']['notebook']['cells'][0]['outputs'], [])
        saved = self.call(item, child=True)
        self.assertEqual(len(saved['body']['notebook']['cells'][0]['outputs']), 40)
        # The next edit (outputs cleared) keeps the run's final version; a second run keeps its
        # own pre-run version: pre-run 2, final of run 1, pre-run 1.
        notebook['cells'][0]['source'] = 'plot(2)'
        notebook['cells'][0]['outputs'] = []
        final1 = version
        version = self.call(item, 'PUT', {'version': version, 'kind': 'notebook', 'title': 'Run', 'body': {'notebook': notebook}})['version']
        version = self.saves_of(item, notebook, 10, run='run-0002', version=version)
        self.assertEqual([h['version'] for h in self.call(item + '/history')], [final1 + 1, final1, 1])
        self.assertEqual(len(self.call(item + f'/history/{final1}')['body']['notebook']['cells'][0]['outputs']), 40)
        # An older client that sends no run marker: history is trimmed by bytes, saving never fails.
        version = self.saves_of(item, notebook, 30, version=version)
        history = self.call(item + '/history')
        self.assertLessEqual(sum(h['size'] for h in history), backend.PrivateResearch.HISTORY_TOTAL_BYTES)
        self.assertGreaterEqual(len(history), 1)
        size = lambda conn: conn.execute('PRAGMA page_count').fetchone()[0] * conn.execute('PRAGMA page_size').fetchone()[0]
        self.assertLess(self.edit_index(A, size), backend.DB_LIMIT)
        self.assertEqual(len(self.call(item)['body']['notebook']['cells'][0]['outputs']), 40)
        # A backup of the account restores in a blank account with the final outputs.
        self.call('import', 'POST', self.call('export'), user=B, headers={'content-type': 'application/zip'})
        self.assertEqual(self.call(item, user=B)['body'], self.call(item)['body'])


class LargeLibraryBackupTests(unittest.TestCase):
    """P1-08 (Quiz PR #7 review): with OMNI_RESEARCH_ACCOUNT_MIB=64 an account may hold four
    14 MiB files, but a backup had to fit one 52 MiB request and the host killed any answer over
    53 MiB, so export answered 413 and the library could not be backed up or moved. Backups
    larger than one request are now split into volumes, every limit comes from the worker, and
    an invalid configuration stops the host from starting."""
    setUp, call, upload = ResearchBackendTests.setUp, ResearchBackendTests.call, ResearchBackendTests.upload

    def limits(self, **env):
        clean = {k: v for k, v in os.environ.items() if not k.startswith('OMNI_RESEARCH_')}
        # The host's start-up check; it needs neither the storage code nor its dependencies.
        script = Path(backend.__file__).with_name('research_limits.py')
        return subprocess.run([sys.executable, '-B', str(script), '--limits'], env={**clean, **env},
                              capture_output=True, text=True, timeout=10)

    def test_configuration_is_checked_before_start(self):
        result = self.limits(OMNI_RESEARCH_ACCOUNT_MIB='64')
        self.assertEqual(result.returncode, 0, result.stderr)
        limits = json.loads(result.stdout)
        self.assertEqual((limits['account'], limits['archive'], limits['body']), (64 << 20, 52 << 20, 16 << 20))
        self.assertLessEqual(limits['volume'], limits['archive'])
        # Local Omni splits backups at the same size, so a local backup restores in the cloud.
        import omni_research
        self.assertEqual(limits['volume'], omni_research.BACKUP_VOLUME_BYTES)
        for env, words in [({'OMNI_RESEARCH_ACCOUNT_MIB': '64MB'}, 'not a positive whole number'),
                           ({'OMNI_RESEARCH_FILE_MIB': '0'}, 'not a positive whole number'),
                           ({'OMNI_RESEARCH_FILE_MIB': '100'}, 'outside 1..48'),
                           ({'OMNI_RESEARCH_FILE_MIB': '32', 'OMNI_RESEARCH_ACCOUNT_MIB': '16'}, 'larger than'),
                           ({'OMNI_RESEARCH_ACCOUNT_MIB': '512', 'OMNI_RESEARCH_SITE_MIB': '256'}, 'larger than')]:
            result = self.limits(**env)
            self.assertEqual(result.returncode, 2, env)
            self.assertIn(words, result.stderr)
            self.assertFalse(result.stdout)

    def test_64_mib_account_backs_up_56_mib_in_volumes_and_restores_every_file(self):
        import hashlib
        clean = {k: v for k, v in os.environ.items() if not k.startswith('OMNI_RESEARCH_')}
        with patch.dict(os.environ, {**clean, 'OMNI_RESEARCH_ACCOUNT_MIB': '64'}, clear=True):
            blobs = [b'%PDF-1.4\n' + os.urandom((14 << 20) - 16) + b'\n%%EOF' for _ in range(4)]
            shas = [self.upload(blob, child=True)['sha256'] for blob in blobs]
            self.assertEqual(shas, [hashlib.sha256(b).hexdigest() for b in blobs])
            self.call('items/paper-big01', 'PUT', {'version': 0, 'kind': 'paper', 'title': 'Big',
                                                    'body': {'attachments': [{'sha256': s} for s in shas]}}, child=True)
            self.call(ITEM, 'PUT', NOTE, child=True)
            # One request cannot carry 56 MiB: the old answer was a bare 413. Now it says how many volumes.
            refused = self.call('export', status=413, child=True)
            self.assertEqual(refused['error'], 'size_limit')
            self.assertEqual(refused['volumes'], 2)
            plan = self.call('export/plan', child=True)
            self.assertEqual(plan['volumes'], 2)
            self.assertGreater(plan['bytes'], 56 << 20)
            volumes = [self.call(f'export?volume={n}&set={plan["set"]}', child=True) for n in (1, 2)]
            for blob in volumes:
                self.assertLessEqual(len(blob), backend.BACKUP_LIMIT)
                backend.check_archive(blob, backup=True)
            with zipfile.ZipFile(BytesIO(volumes[0])) as archive:
                first = json.loads(archive.read('manifest.json'))
            self.assertEqual((first['version'], first['volume'], first['volumes']), (2, 1, 2))
            self.assertEqual(sorted(first['library_files']), sorted(shas))
            self.assertEqual({i['id'] for i in first['items']}, {'paper-big01', 'note-00001'})
            # A change between two volume downloads is detected, never mixed into one backup.
            self.call(ITEM, 'PUT', dict(NOTE, version=1, title='changed'), child=True)
            changed = self.call(f'export?volume=2&set={plan["set"]}', status=409, child=True)
            self.assertEqual(changed['error'], 'export_changed')
            plan = self.call('export/plan', child=True)
            volumes = [self.call(f'export?volume={n}&set={plan["set"]}', child=True) for n in (1, 2)]
            zipped = {'content-type': 'application/zip'}
            # Restore into a blank account: the volume with the items waits for the file volumes.
            missing = self.call('import', 'POST', volumes[0], user=B, headers=zipped, status=422, child=True)
            self.assertEqual((missing['error'], missing['missing'], missing['volumes']), ('missing_volume', 1, 2))
            self.assertEqual(self.call('items', user=B, child=True)['items'], [])
            part = self.call('import', 'POST', volumes[1], user=B, headers=zipped, child=True)
            self.assertEqual((part['volume'], part['created']), (2, 0))
            done = self.call('import', 'POST', volumes[0], user=B, headers=zipped, child=True)
            self.assertEqual((done['created'], done['files']), (2, 4))
            for sha, blob in zip(shas, blobs):
                restored = self.call('files/' + sha, user=B, child=True)
                self.assertEqual(hashlib.sha256(restored).hexdigest(), sha)
                self.assertEqual(restored, blob)
            self.assertEqual(self.call(ITEM, user=B)['title'], 'changed')
            self.assertEqual(self.call('usage', user=B)['files'], 4)

    def test_small_backups_keep_the_single_file_format(self):
        stored = self.upload()
        self.call('items/paper-small1', 'PUT', {'version': 0, 'kind': 'paper', 'title': 'S',
                                                 'body': {'attachments': [{'sha256': stored['sha256']}]}})
        plan = self.call('export/plan')
        self.assertEqual(plan['volumes'], 1)
        blob = self.call('export')
        with zipfile.ZipFile(BytesIO(blob)) as archive:
            manifest = json.loads(archive.read('manifest.json'))
        # Version 1, as before: older Omni builds and older backups stay interchangeable.
        self.assertEqual(manifest['version'], 1)
        self.assertNotIn('volume', manifest)
        self.assertEqual(self.call('import', 'POST', blob, user=B, headers={'content-type': 'application/zip'})['files'], 1)


class ResearchUploadTests(unittest.TestCase):
    setUp, call, upload = ResearchBackendTests.setUp, ResearchBackendTests.call, ResearchBackendTests.upload
    account_index = ResearchSearchAndUpgradeTests.account_index
    edit_index = ResearchSearchAndUpgradeTests.edit_index

    def chunk(self, upload_id, offset, data, status=200, user=A):
        return self.call(f'uploads/{upload_id}?offset={offset}', 'PUT', data, user=user, status=status,
                         headers={'content-type': 'application/octet-stream'})

    def begin(self, data, user=A, status=200, sha=None, mime='application/pdf'):
        from hashlib import sha256
        return self.call('uploads', 'POST', {'sha256': sha or sha256(data).hexdigest(), 'size': len(data), 'mime': mime},
                         user=user, status=status)

    def send(self, session, data, user=A):
        offset = session['offset']
        while offset < len(data):
            offset = self.chunk(session['id'], offset, data[offset:offset + 1024], user=user)['offset']

    def small_chunks(self):
        import omni_research
        for target in (omni_research, backend):
            patcher = patch.object(target, 'CHUNK_LIMIT', 1024)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_configured_limits_default_to_production_values(self):
        mib = backend.MIB
        defaults = {'file': 16 * mib, 'account': 32 * mib, 'files': 512, 'site': 256 * mib, 'reserve': 128 * mib}
        self.assertEqual(backend.configured({}), defaults)
        self.assertEqual(backend.LIMITS, defaults)  # this test process sets none of the variables
        self.assertEqual(backend.configured({k: v for k, v in zip(
            ['OMNI_RESEARCH_FILE_MIB', 'OMNI_RESEARCH_ACCOUNT_MIB', 'OMNI_RESEARCH_ACCOUNT_FILES',
             'OMNI_RESEARCH_SITE_MIB', 'OMNI_RESEARCH_RESERVE_MIB'], ['', 'abc', '-1', '0', ' '])}), defaults)
        tuned = backend.configured({'OMNI_RESEARCH_FILE_MIB': '200', 'OMNI_RESEARCH_ACCOUNT_MIB': '1024',
                                    'OMNI_RESEARCH_ACCOUNT_FILES': '2000', 'OMNI_RESEARCH_SITE_MIB': '4096',
                                    'OMNI_RESEARCH_RESERVE_MIB': '1'})
        self.assertEqual(tuned, {'file': 48 * mib, 'account': 1024 * mib, 'files': 2000, 'site': 4096 * mib,
                                 'reserve': 16 * mib})
        # The worker process reads them from its environment and reports what is in effect.
        packet = json.dumps({'path': backend.PREFIX + 'usage', 'method': 'GET', 'uid': A, 'headers': {},
                             'key': self.keys[A]}).encode() + b'\n'
        env = {**os.environ, 'OMNI_RESEARCH_FILE_MIB': '2', 'OMNI_RESEARCH_ACCOUNT_MIB': '5',
               'OMNI_RESEARCH_ACCOUNT_FILES': '3'}
        result = subprocess.run([sys.executable, '-B', backend.__file__, str(self.root)], input=packet, env=env,
                                capture_output=True, check=True, timeout=8)
        usage = json.loads(result.stdout.partition(b'\n')[2])
        self.assertEqual((usage['file_limit'], usage['files_limit'], usage['files_count_limit']), (2 * mib, 5 * mib, 3))

    def test_resumable_upload_is_encrypted_isolated_and_deduplicated(self):
        self.small_chunks()
        marker = b'plaintext-marker-' + secrets.token_hex(8).encode()
        data = PDF + marker * 100
        session = self.begin(data)
        self.assertEqual((session['offset'], session['chunk'], session['complete']), (0, 1024, False))
        upload_id = session['id']
        self.assertEqual(self.chunk(upload_id, 0, data[:1024])['offset'], 1024)
        self.assertEqual(self.chunk(upload_id, 0, data[:1024], status=409), {'error': 'offset_mismatch', 'offset': 1024})
        self.assertEqual(self.chunk(upload_id, 2048, data[2048:3072], status=409)['offset'], 1024)
        self.chunk(upload_id, 1024, data[1024:2049], status=413)
        self.assertEqual(self.call('uploads/' + upload_id)['offset'], 1024)
        self.call('uploads/' + upload_id, user=B, status=404)
        self.chunk(upload_id, 1024, data[1024:2048], user=B, status=404)
        self.call(f'uploads/{upload_id}/complete', 'POST', {}, user=B, status=404)
        # Chunks are on disk only as ciphertext.
        parts = list(self.root.rglob('uploads/*.enc'))
        self.assertEqual(len(parts), 1)
        for file in self.root.rglob('*'):
            if file.is_file():
                self.assertNotIn(marker, file.read_bytes())
        self.assertEqual(self.call('usage')['uploads_pending'], len(data))
        again = self.begin(data)
        self.assertEqual((again['id'], again['offset']), (upload_id, 1024))
        self.call(f'uploads/{upload_id}/complete', 'POST', {}, status=409)
        self.send(again, data)
        stored = self.call(f'uploads/{upload_id}/complete', 'POST', {})
        self.assertEqual(self.call('files/' + stored['sha256']), data)
        self.assertEqual(list(self.root.rglob('uploads/*.enc')), [])
        self.call('uploads/' + upload_id, status=404)
        self.assertTrue(self.begin(data)['complete'])
        self.assertFalse(self.begin(data, user=B)['complete'])
        for file in self.root.rglob('*'):
            if file.is_file():
                self.assertNotIn(marker, file.read_bytes())
        # The old single-request upload is unchanged.
        self.assertEqual(self.upload()['size'], len(PDF))

    def test_tampered_or_fake_pdf_uploads_are_discarded(self):
        self.small_chunks()
        data = PDF + b'payload' * 300
        session = self.begin(data, sha='0' * 64)
        self.send(session, data)
        self.assertEqual(self.call(f"uploads/{session['id']}/complete", 'POST', {}, status=422),
                         {'error': 'checksum_mismatch'})
        self.call('uploads/' + session['id'], status=404)
        self.assertEqual(list(self.root.rglob('uploads/*.enc')), [])
        text = b'not a pdf at all ' * 100
        session = self.begin(text)
        self.send(session, text)
        self.call(f"uploads/{session['id']}/complete", 'POST', {}, status=422)
        self.call('uploads/' + session['id'], status=404)
        self.assertEqual(list(self.root.rglob('uploads/*.enc')), [])
        self.assertEqual(self.call('files'), [])

    def test_upload_quota_counts_unfinished_uploads_and_expiry_frees_them(self):
        self.small_chunks()
        first, second = PDF + b'a' * 5000, PDF + b'b' * 5000
        with patch.object(backend, 'FILE_LIMIT', 4000):
            self.begin(first, status=413)
        with patch.object(backend, 'FILES_LIMIT', 9000):
            session = self.begin(first)
            self.chunk(session['id'], 0, first[:1024])
            self.begin(second, status=507)  # the unfinished first upload is reserved
            with patch.object(backend, 'MAX_FILES', 1):
                self.begin(second, status=507)
            self.call('uploads/' + session['id'], 'DELETE')
            later = self.begin(second)
            self.chunk(later['id'], 0, second[:1024])
        # An upload left for more than a day disappears, chunks included, on the next write.
        self.assertEqual(len(list(self.root.rglob('uploads/*.enc'))), 1)
        self.edit_index(A, lambda conn: conn.execute('UPDATE research_uploads SET updated_at=updated_at-90000'))
        self.call(ITEM, 'PUT', NOTE)
        self.assertEqual(list(self.root.rglob('uploads/*.enc')), [])
        self.assertEqual(self.call('usage')['uploads_pending'], 0)
        self.assertEqual(self.edit_index(A, lambda conn: conn.execute(
            'SELECT count(*) FROM research_upload_parts').fetchone()[0]), 0)

    def test_file_list_shows_references_per_account(self):
        sha = self.upload()['sha256']
        self.call('items/att-00001', 'PUT', {'kind': 'attachment', 'version': 0, 'title': 'a.pdf', 'body': {'sha256': sha}})
        listing = self.call('files')
        self.assertEqual([(f['sha256'], [r['id'] for r in f['refs']]) for f in listing], [(sha, ['att-00001'])])
        self.assertEqual(self.call('files', user=B), [])


class ObjectStoreInterfaceTests(unittest.TestCase):
    def test_local_and_encrypted_stores_share_one_interface(self):
        from hashlib import sha256
        from omni_research import LocalObjects
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'acct/research').mkdir(parents=True)
            vault = backend.Vault(root / 'acct', A, secrets.token_bytes(32))
            data = PDF + b'object body'
            key = sha256(data).hexdigest()
            for store in (LocalObjects(root / 'local'), backend.VaultObjects(vault)):
                self.assertFalse(store.exists(A, key))
                store.put(A, key, data)
                store.put(A, key, data)  # idempotent
                self.assertTrue(store.exists(A, key))
                self.assertEqual(store.size(A, key), len(data))
                with store.get(A, key) as stream:
                    self.assertEqual(stream.read(), data)
                store.delete(A, key)
            self.assertFalse(LocalObjects(root / 'local').exists(A, key))
            self.assertNotIn(data, (vault.blob(key)).read_bytes())
            # Encrypted objects are removed only by prune, after a committed index no longer names them.
            self.assertTrue(backend.VaultObjects(vault).exists(A, key))
            vault.prune([])
            self.assertFalse(backend.VaultObjects(vault).exists(A, key))
