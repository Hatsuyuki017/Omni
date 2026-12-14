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
        self.assertEqual(len(self.call('collect', 'POST', {})['removed']), 2)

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
