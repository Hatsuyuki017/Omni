"""One private QA research request per process. Only the Node account service supplies uid."""
from contextlib import closing, contextmanager
import fcntl
from hashlib import sha256
from http.client import HTTPException, HTTPSConnection
import io
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import sys
from urllib.parse import parse_qsl, quote
import zipfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE if (HERE / 'omni_research.py').is_file() else HERE.parent))
import omni_metadata
from omni_db import Problem
from omni_research import ITEM_ID, Research

MIB = 1 << 20
BODY_LIMIT, BACKUP_LIMIT = 16 * MIB, 52 * MIB
DB_LIMIT, FILES_LIMIT, SITE_LIMIT = 16 * MIB, 32 * MIB, 256 * MIB
MAX_ITEMS, MAX_FILES = 2048, 512
PREFIX = '/api/research/'
PURGE = ('PURGE', '/__internal/research')
ARXIV = r'[0-9]{2}(?:0[1-9]|1[0-2])\.[0-9]{4,5}(?:v[1-9][0-9]{0,2})?'
JSON_TYPE = 'application/json; charset=utf-8'
INLINE = {'application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp',
          'text/plain', 'text/csv', 'application/json'}


def answer(value, status=200):
    return status, {'content-type': JSON_TYPE}, json.dumps(
        value, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode()


def public_bytes(host, target, accept, limit, failure):
    """Only called with a fixed HTTPS host and a path made from a validated identifier."""
    try:
        with closing(HTTPSConnection(host, timeout=8)) as client:
            client.request('GET', target, headers={'Accept': accept, 'User-Agent': omni_metadata.AGENT})
            with client.getresponse() as response:
                if response.status == 404 and failure == 'metadata_unavailable':
                    raise Problem('metadata_not_found', 404)
                if response.status != 200:  # Including redirects. No cookies, proxy or follow-up requests.
                    raise Problem(failure, 502)
                if int(response.getheader('Content-Length') or 0) > limit:
                    raise Problem('size_limit', 413)
                data = response.read(limit + 1)
                if len(data) > limit:
                    raise Problem('size_limit', 413)
                return data
    except (OSError, HTTPException, ValueError):
        raise Problem(failure, 502) from None


def metadata(value):
    value = value.strip().lower() if isinstance(value, str) else ''
    match = re.fullmatch(r'(?:arxiv:|10\.48550/arxiv\.|https://arxiv\.org/(?:abs|pdf)/)?(' +
                         ARXIV + r')(?:\.pdf)?', value.removeprefix('https://doi.org/'))
    if match:
        identifier = match[1]
        parser = omni_metadata.arxiv
        host, path, accept = 'export.arxiv.org', '/api/query?id_list=' + identifier, 'application/atom+xml'
    else:
        doi = re.fullmatch(r'(?:doi:\s*|https://doi\.org/)?(10\.[0-9]{4,9}/[a-z0-9._;()/:+-]{1,220})', value)
        if not doi or any(part in ('', '.', '..') for part in doi[1].split('/')):
            raise Problem('invalid_identifier', 422)
        identifier = doi[1]
        parser = omni_metadata.crossref
        host, path, accept = 'api.crossref.org', '/works/' + quote(identifier, safe='/'), 'application/json'

    def fetch(_request, timeout):
        return io.BytesIO(public_bytes(host, path, accept, 2 * MIB, 'metadata_unavailable'))

    try:
        return parser(identifier, fetch)
    except Problem:
        raise
    except Exception:
        raise Problem('metadata_unavailable', 502) from None


def usage(path):
    if path.is_symlink():
        raise Problem('storage', 500)
    total = 0
    for child in path.iterdir():
        if child.is_symlink():
            raise Problem('storage', 500)
        total += usage(child) if child.is_dir() else max(child.stat().st_size, 4096)
    return total


class AccountDB:
    """Research expects an accounts foreign key. No local accounts or credentials are imported."""
    def __init__(self, root, conn, uid, budget):
        self.root = root
        self.conn = conn
        self.created = []
        self.used = usage(root / 'research') if (root / 'research').exists() else 0
        page = conn.execute('PRAGMA page_size').fetchone()[0]
        db_limit = min(DB_LIMIT, budget - self.used)
        if db_limit < page:
            raise Problem('size_limit', 507)
        self.allowance = min(FILES_LIMIT, budget - db_limit)
        conn.execute('PRAGMA max_page_count=' + str(db_limit // page))
        conn.execute('PRAGMA foreign_keys=ON')
        conn.row_factory = sqlite3.Row
        conn.execute('BEGIN IMMEDIATE')
        conn.execute('CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY)')
        conn.execute('INSERT OR IGNORE INTO accounts VALUES (?)', (uid,))

    @contextmanager
    def connect(self, write=False):
        # One transaction covers the entire request, including every step in a ZIP restore.
        yield self.conn


class QAResearch(Research):
    # Keep whole-library backups within the same import and processing bounds.
    def save(self, uid, item_id, data):
        if data.get('version') == 0:
            count = self.db.conn.execute('SELECT count(*) FROM research_items').fetchone()[0]
            if count >= MAX_ITEMS:
                raise Problem('size_limit', 507)
        return super().save(uid, item_id, data)

    def store(self, uid, stream, size, mime):
        if not 0 < size <= BODY_LIMIT:
            raise Problem('size_limit', 413)
        data = stream.read(size)
        if len(data) != size:
            raise Problem('incomplete', 422)
        path = self.file_path(uid, sha256(data).hexdigest())
        if not path.exists():
            cost = max(4096, size)
            count = self.db.conn.execute('SELECT count(*) FROM research_files').fetchone()[0]
            if count >= MAX_FILES or self.db.used + cost > self.db.allowance:
                raise Problem('size_limit', 507)
            self.db.used += cost
            self.db.created.append(path)
        return super().store(uid, io.BytesIO(data), size, mime)


def check_archive(data, backup=False):
    # Reject oversized catalogues before ZipFile allocates an object for each member.
    if data.count(b'PK\x01\x02') > 2048:
        raise Problem('size_limit', 413)
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
            if len({e.filename for e in entries}) != len(entries):
                raise Problem('invalid_backup', 422)
            if sum(e.file_size for e in entries) > BACKUP_LIMIT:
                raise Problem('size_limit', 413)
            for e in entries:
                if e.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) or e.flag_bits & 1:
                    raise Problem('invalid_backup', 422)
                if e.file_size > (20 * MIB if backup and e.filename == 'manifest.json' else BODY_LIMIT):
                    raise Problem('size_limit', 413)
            if backup:
                manifest = json.loads(archive.read('manifest.json').decode())
                if (len(manifest.get('items', [])) > MAX_ITEMS or len(manifest.get('positions', {})) > MAX_ITEMS
                        or len(manifest.get('files', {})) > MAX_FILES):
                    raise Problem('size_limit', 413)
    except (zipfile.BadZipFile, KeyError, AttributeError, ValueError, TypeError):
        raise Problem('invalid_backup' if backup else 'not_goodnotes', 422) from None


def file_response(file, requested, name):
    path, size, mime = file
    start, end = 0, size - 1
    headers = {'accept-ranges': 'bytes', 'content-type': mime if mime in INLINE else 'application/octet-stream',
               'content-security-policy': "default-src 'none'; sandbox; frame-ancestors 'self'"}
    if name or mime not in INLINE:
        safe = re.sub(r'[^\w. ()\[\]-]+', '_', name)[:120] or 'download'
        mode = 'inline' if mime in INLINE else 'attachment'
        headers['content-disposition'] = mode + "; filename*=UTF-8''" + quote(safe)
    if requested:
        match = re.fullmatch(r'bytes=([0-9]{0,18})-([0-9]{0,18})', requested.strip())
        if not match or not any(match.groups()):
            return 416, {'content-range': f'bytes */{size}'}, b''
        if match[1]:
            start = int(match[1])
            if match[2]:
                end = min(end, int(match[2]))
        else:
            start = max(0, size - int(match[2]))
        if start > end:
            return 416, {'content-range': f'bytes */{size}'}, b''
        headers['content-range'] = f'bytes {start}-{end}/{size}'
    with path.open('rb') as stream:
        stream.seek(start)
        return (206 if requested else 200), headers, stream.read(end - start + 1)


def dispatch(store, uid, method, path, params, headers, body):
    parts = path.split('/')
    mime = headers.get('content-type', '').partition(';')[0].strip().lower()

    def payload(limit=BODY_LIMIT):
        if mime != 'application/json':
            raise Problem('json_required', 415)
        if len(body) > limit:
            raise Problem('size_limit', 413)
        value = json.loads(body.decode('utf-8'))
        if not isinstance(value, dict):
            raise Problem('invalid_data', 422)
        return value

    if path == 'items' and method == 'GET':
        return answer(store.list(uid, trash=params.get('trash') == '1'))
    if parts[0] == 'items' and len(parts) >= 2 and ITEM_ID.fullmatch(parts[1]):
        key = parts[1]
        if len(parts) == 2:
            if method == 'GET':
                return answer(store.get(uid, key))
            if method == 'PUT':
                return answer(store.save(uid, key, payload()))
            if method == 'DELETE':
                return answer(store.purge(uid, key) if params.get('purge') == '1' else store.trash(uid, key))
        if parts[2:] == ['restore'] and method == 'POST':
            return answer(store.trash(uid, key, restore=True))
        if parts[2:] == ['history'] and method == 'GET':
            return answer(store.history(uid, key))
        if len(parts) == 4 and parts[2] == 'history' and parts[3].isdigit() and method == 'GET':
            return answer(store.history(uid, key, int(parts[3])))
    if path == 'positions' and method == 'GET':
        return answer(store.positions(uid))
    if parts[0] == 'positions' and len(parts) == 2 and method in ('PUT', 'GET'):
        return answer(store.position(uid, parts[1], payload(65536) if method == 'PUT' else None))
    if path == 'search' and method == 'GET':
        kinds = set(params['kinds'].split(',')) if params.get('kinds') else None
        return answer(store.search(uid, params.get('q', ''), kinds))
    if path == 'files' and method == 'POST':
        return answer(store.store(uid, io.BytesIO(body), len(body), mime))
    if parts[0] == 'files' and len(parts) == 2 and method == 'GET':
        return file_response(store.open_file(uid, parts[1]), headers.get('range'), params.get('name', ''))
    if parts[0] == 'files' and len(parts) == 3 and parts[2] == 'goodnotes' and method == 'POST':
        file, _, _ = store.open_file(uid, parts[1])
        check_archive(file.read_bytes())
        return answer(store.inspect_goodnotes(uid, parts[1]))
    if path == 'export' and method == 'GET':
        key = params.get('id') or None
        if key and not ITEM_ID.fullmatch(key):
            raise Problem('invalid_id', 422)
        blob = store.export(uid, key)
        return 200, {'content-type': 'application/zip',
                     'content-disposition': f'attachment; filename="omni-research-{key or "library"}.zip"'}, blob
    if path == 'import' and method == 'POST':
        if mime != 'application/zip':
            raise Problem('zip_required', 415)
        check_archive(body, backup=True)
        return answer(store.restore(uid, body, overwrite=params.get('overwrite') == '1'))
    if path == 'collect' and method == 'POST':
        return answer({'removed': store.collect(uid)})
    raise Problem('not_found', 404)


def serve(directory, info, source):
    uid, method, target, headers = (info[k] for k in ('uid', 'method', 'path', 'headers'))
    if not isinstance(uid, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', uid) or uid == 'guest':
        raise Problem('signed_out', 401)
    if headers.get('x-omni-user', uid) != uid or headers.get('x-quiz-uid', uid) != uid:
        raise Problem('signed_out', 401)
    cleanup = (method, target) == PURGE
    if not cleanup and (method not in ('GET', 'HEAD', 'POST', 'PUT', 'DELETE') or not target.startswith(PREFIX)):
        raise Problem('not_found', 404)
    path, _, query = target[len(PREFIX):].partition('?')
    params = dict(parse_qsl(query, max_num_fields=20))
    limit = BACKUP_LIMIT if (method, path) == ('POST', 'import') else BODY_LIMIT
    body = source.read(limit + 1)
    if len(body) > limit:
        raise Problem('size_limit', 413)
    if method == 'POST' and path in ('metadata', 'fetch-pdf'):
        if headers.get('content-type', '').partition(';')[0].strip().lower() != 'application/json':
            raise Problem('json_required', 415)
        if len(body) > 2048:
            raise Problem('size_limit', 413)
        data = json.loads(body.decode())
        if path == 'metadata':
            return answer(metadata(data.get('id')))
        match = re.fullmatch(r'https://arxiv\.org/pdf/(' + ARXIV + r')(?:\.pdf)?', data.get('url') or '')
        if not match:
            raise Problem('unsupported_source', 422)
        # Do not hold the storage lock during an outbound request.
        body = public_bytes('arxiv.org', '/pdf/' + match[1], 'application/pdf', BODY_LIMIT, 'download_failed')
        path, headers = 'files', {'content-type': 'application/pdf'}

    root = directory / 'qa-research-v1'
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    if root.is_symlink():
        raise Problem('storage', 500)
    key = sha256(uid.encode()).hexdigest()
    account, retired = root / key, root / (key + '.deleted')
    # Serialize quota checks, writes and account removal across short-lived children.
    with (root / '.lock').open('ab') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if account.is_symlink():
            raise Problem('storage', 500)
        if cleanup:
            # Quiz user IDs are never recycled. Block a late request racing deletion.
            retired.touch(mode=0o600)
            if account.exists():
                shutil.rmtree(account)
            return answer({'ok': True})
        if retired.exists():
            raise Problem('signed_out', 401)
        budget = SITE_LIMIT - sum(usage(p) for p in root.iterdir() if p != account and p.is_dir())
        if budget < 128 * 1024 and not account.exists():
            raise Problem('size_limit', 507)
        account.mkdir(mode=0o700, exist_ok=True)
        usage(account)  # Reject symlinks before SQLite or the file store opens a path.
        with closing(sqlite3.connect(account / 'research.sqlite3')) as conn:
            database = AccountDB(account, conn, uid, budget)
            try:
                with conn:
                    result = dispatch(QAResearch(database), uid, 'GET' if method == 'HEAD' else method,
                                      path, params, headers, body)
                    if len(result[2]) > BACKUP_LIMIT:
                        raise Problem('size_limit', 413)
                    return result
            except Exception:
                for file in database.created:
                    file.unlink(missing_ok=True)
                raise


def main(directory, source, output):
    head = False
    try:
        line = source.readline(16385)
        if len(line) > 16384 or not line.endswith(b'\n'):
            raise Problem('invalid_request', 400)
        info = json.loads(line.decode('utf-8'))
        head = info.get('method') == 'HEAD'
        status, headers, body = serve(directory, info, source)
    except Problem as exc:
        status, headers, body = answer({'error': exc.code}, exc.status)
    except MemoryError:
        status, headers, body = answer({'error': 'size_limit'}, 413)
    except sqlite3.Error as exc:
        full = getattr(exc, 'sqlite_errorcode', None) == 13 or 'disk is full' in str(exc)
        status, headers, body = answer({'error': 'size_limit' if full else 'storage'}, 507 if full else 500)
    except (ValueError, TypeError, KeyError, OverflowError, AttributeError, RecursionError, zipfile.BadZipFile):
        status, headers, body = answer({'error': 'invalid_data'}, 422)
    except Exception:
        status, headers, body = answer({'error': 'storage'}, 500)
    headers.update({'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
                    'cross-origin-resource-policy': 'same-origin', 'content-length': str(len(body))})
    output.write(json.dumps({'status': status, 'headers': headers}).encode() + b'\n')
    if not head:
        output.write(body)


if __name__ == '__main__':
    os.umask(0o077)
    # Bound parser allocations from deeply nested JSON or unusually compressed ZIPs.
    if sys.platform == 'linux':
        import resource
        soft, hard = resource.getrlimit(resource.RLIMIT_AS)
        if soft == resource.RLIM_INFINITY or soft > 256 * MIB:
            resource.setrlimit(resource.RLIMIT_AS, (256 * MIB, hard))
    main(Path(sys.argv[1]), sys.stdin.buffer, sys.stdout.buffer)
