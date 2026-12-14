"""Offline tests for the QA research protocol, with an isolated volume per test."""
from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zipfile

import research_backend as qa

A, B = '000000002', '000000003'
PDF = b'%PDF-1.4\nQA fixture\x00\xff\n%%EOF'
NOTE = {'version': 0, 'kind': 'note', 'title': '精读', 'body': {'text': 'Synthesis 旧版本'}}
ITEM = 'items/note-00001'


class ResearchBackendTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        no_network = patch.object(qa, 'HTTPSConnection', side_effect=AssertionError('unexpected network'))
        self.network = no_network.start()
        self.addCleanup(no_network.stop)

    def call(self, path, method='GET', body=b'', user=A, status=200, headers=None, child=False):
        path = path if path.startswith('/') else qa.PREFIX + path
        headers = dict(headers or {})
        if isinstance(body, dict):
            headers['content-type'] = 'application/json'
            body = json.dumps(body).encode()
        info = {'path': path, 'method': method, 'uid': user, 'headers': headers}
        packet = json.dumps(info).encode() + b'\n' + body
        if child:
            result = subprocess.run([sys.executable, '-B', qa.__file__, str(self.root)],
                                    input=packet, capture_output=True, check=True, timeout=8)
            self.assertFalse(result.stderr)
            raw = result.stdout
        else:
            output = BytesIO()
            qa.main(self.root, BytesIO(packet), output)
            raw = output.getvalue()
        first, sep, data = raw.partition(b'\n')
        self.assertTrue(sep)
        response = json.loads(first)
        self.assertEqual(response['status'], status, (path, data[:150]))
        self.headers = response['headers']
        self.assertIn('no-store', self.headers['cache-control'])
        if method == 'HEAD':
            self.assertFalse(data)
        else:
            self.assertEqual(int(self.headers['content-length']), len(data))
        if self.headers.get('content-type') == qa.JSON_TYPE and data:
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
        self.assertFalse(list(self.root.rglob(stored['sha256'])))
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
        self.assertEqual(len(list(self.root.rglob(sha))), 2)
        self.call('import', 'POST', b'broken', headers=ctype, status=422)
        self.call('import', 'POST', b'broken', status=415)

    def test_rejects_wrong_identity_wrong_api_and_quota_overflows(self):
        for user in ('', 'guest', '../example', None):
            self.call('items', user=user, status=401)
        self.call('items', headers={'x-omni-user':B}, status=401)
        self.call('/api/mail/connect', 'POST', {}, status=404)
        with patch.object(qa, 'BODY_LIMIT', 8):
            self.upload(status=413)
        with patch.object(qa, 'FILES_LIMIT', 4096):
            self.assertEqual(self.upload(), self.upload())
            self.upload(PDF + b'2', status=507)
        with patch.object(qa, 'SITE_LIMIT', 1):
            self.call('items', user=B, status=507)
        with patch.object(qa, 'DB_LIMIT', 150000):
            self.call(ITEM, 'PUT', dict(NOTE, body={'text': 'a' * 200000}), status=507)
        self.assertEqual(self.call('items')['items'], [])
        with patch.object(qa, 'dispatch', side_effect=RuntimeError('confidential error')):
            self.assertEqual(self.call('items', status=500), {'error':'storage'})

    def test_metadata_and_pdf_use_only_fixed_https_targets(self):
        for identifier in ('nonsense', '10.1234/../private', 'https://foreign.invalid/10.1000/name'):
            self.call('metadata', 'POST', {'id':identifier}, status=422)
        for url in ('https://foreign.invalid/pdf/1706.03762', 'https://arxiv.org/pdf/1706.03762?extra=1'):
            self.call('fetch-pdf', 'POST', {'url':url}, status=422)
        self.network.assert_not_called()
        doi = b'{"message":{"title":["Sample"]}}'
        atom = b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Test</title></entry></feed>'
        with patch.object(qa, 'public_bytes', side_effect=[doi, atom, PDF]) as fetch:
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
        response.getheader.return_value = qa.BODY_LIMIT + 1
        self.call('fetch-pdf', 'POST', {'url':'https://arxiv.org/pdf/1706.03762'}, status=413)
        response.read.assert_not_called()
