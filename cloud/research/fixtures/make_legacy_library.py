"""Regenerate legacy-schema1-notebooks.sqlite.gz with the research backend of an OLD Omni checkout.

    git worktree add /tmp/omni-4d27706 4d27706
    python3 cloud/research/fixtures/make_legacy_library.py /tmp/omni-4d27706

The old backend writes a real encrypted library through its own request handler: 22 notebooks,
each with one ~250 KiB code cell (the case from the PR #2 review). The decrypted SQLite image
is stored gzipped; tests encrypt it into a fresh vault and open it with the current backend.
"""
import gzip
import json
import secrets
import sqlite3
import subprocess
import sys
import tempfile
from hashlib import sha256
from pathlib import Path

HERE = Path(__file__).resolve().parent
UID = '000000002'


def build(old):
    work = Path(tempfile.mkdtemp()) / 'research'
    key = secrets.token_hex(32)

    def call(path, method='GET', body=None):
        info = {'path': '/api/research/' + path, 'method': method, 'uid': UID, 'key': key,
                'headers': {'content-type': 'application/json'}}
        packet = json.dumps(info).encode() + b'\n' + (json.dumps(body).encode() if body is not None else b'')
        out = subprocess.run([sys.executable, '-B', str(old / 'cloud/research/research_backend.py'), str(work)],
                             input=packet, capture_output=True, timeout=120, check=True).stdout
        head, _, data = out.partition(b'\n')
        return json.loads(head)['status'], data

    for n in range(22):
        source = "\n".join(f"v_{k} = {k*k} * {k}" for k in range(10500))
        notebook = {'nbformat': 4, 'nbformat_minor': 5, 'metadata': {}, 'cells': [
            {'id': f'c{n}', 'cell_type': 'code', 'metadata': {}, 'execution_count': None, 'outputs': [], 'source': source}]}
        status, data = call(f'items/nb-legacy{n:04d}', 'PUT',
                            {'version': 0, 'kind': 'notebook', 'title': f'Legacy notebook {n}', 'body': {'notebook': notebook}})
        assert status == 200, data
    status, _ = call('items/note-legacy01', 'PUT', {'version': 0, 'kind': 'note', 'title': 'Legacy note',
                                                     'body': {'text': 'Krill swarms scatter sound 磷虾'}})
    assert status == 200
    assert call('items')[0] == 200 and call('export')[0] == 200
    sys.path.insert(0, str(old / 'cloud/research'))
    import research_backend as legacy  # the old module, for its decryption only
    account = work / 'production-v1' / sha256(b'omni/production/v1/' + UID.encode()).hexdigest()
    vault = legacy.Vault(account, UID, bytes.fromhex(key))
    image = vault.read(vault.index, b'index', legacy.DB_LIMIT)
    conn = sqlite3.connect(':memory:')
    conn.deserialize(image)
    assert conn.execute("SELECT value FROM research_meta WHERE key='schema'").fetchone()[0] == '1'
    return image


if __name__ == '__main__':
    image = build(Path(sys.argv[1]).resolve())
    (HERE / 'legacy-schema1-notebooks.sqlite.gz').write_bytes(gzip.compress(image, 9, mtime=0))
    print(len(image), 'bytes of SQLite')
