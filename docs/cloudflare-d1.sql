-- Omni 云端目标结构 v1，供空的 SQLite / D1 数据库验证。
-- 不包含种子用户、密码、本机会话、密钥或导入数据。不要对本机业务库执行。
-- D1 默认启用外键。用 SQLite 自测时先执行 PRAGMA foreign_keys = ON。
-- 时间为 Unix 秒。Worker 必须从已验证的 Access 令牌确定 user_id。
-- 外键只约束引用关系，不能阻止遗漏 WHERE user_id 的查询。

CREATE TABLE accounts (
    id           TEXT PRIMARY KEY NOT NULL
                 CHECK (length(id) BETWEEN 1 AND 128 AND id NOT GLOB '*[^A-Za-z0-9_-]*'),
    username     TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(username)) BETWEEN 1 AND 128),
    role         TEXT NOT NULL DEFAULT 'member',
    created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
    disabled_at  INTEGER,
    CHECK ((id = 'owner' AND role = 'owner') OR (id <> 'owner' AND role = 'member'))
) STRICT;

-- 一个账号绑定一个 Access 身份。变更绑定需要管理员核对并显式更新。
CREATE TABLE access_identities (
    issuer      TEXT NOT NULL CHECK (issuer LIKE 'https://%' AND length(issuer) <= 255),
    subject     TEXT NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 255),
    user_id     TEXT NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
    bound_at    INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (issuer, subject)
) STRICT;

-- 小文档直接存 JSON，大文档存私有 R2 的清单记录。
-- 对象路径由 Worker 拼为 users/{user_id}/documents/{key}/{object_id}。
-- 删除保留版本号和 deleted_at，以便离线客户端辨别删除与尚未创建。
CREATE TABLE documents (
    user_id        TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    key            TEXT NOT NULL CHECK (key IN (
                       'ledger', 'appearance', 'omni.blog.v1',
                       'quiz-ledger.stats.v1', 'quiz-ledger.history.v1', 'quiz-ledger.notes.v1',
                       'quiz-ledger.daily.v1', 'quiz-ledger.round.v1', 'quiz-ledger.prefs.v1'
                   )),
    version        INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    updated_at     INTEGER NOT NULL DEFAULT (unixepoch()),
    deleted_at     INTEGER,
    body           TEXT CHECK (body IS NULL OR
                       (json_valid(body) AND length(CAST(body AS BLOB)) <= 1500000)),
    object_id      TEXT CHECK (length(object_id) = 32 AND object_id NOT GLOB '*[^0-9a-f]*'),
    object_bytes   INTEGER CHECK (object_bytes BETWEEN 1500001 AND 16777216),
    object_sha256  TEXT CHECK (length(object_sha256) = 64 AND object_sha256 NOT GLOB '*[^0-9a-f]*'),
    PRIMARY KEY (user_id, key),
    CHECK (
        (deleted_at IS NULL AND body IS NOT NULL AND object_id IS NULL
         AND object_bytes IS NULL AND object_sha256 IS NULL)
        OR
        (deleted_at IS NULL AND body IS NULL AND object_id IS NOT NULL
         AND object_bytes IS NOT NULL AND object_sha256 IS NOT NULL)
        OR
        (deleted_at IS NOT NULL AND body IS NULL AND object_id IS NULL
         AND object_bytes IS NULL AND object_sha256 IS NULL)
    )
) STRICT;

-- 守住更新的主键和版本步长。并发前置条件仍由 Worker 的 WHERE version = ? 检查。
CREATE TRIGGER documents_update_guard BEFORE UPDATE ON documents
WHEN NEW.user_id <> OLD.user_id OR NEW.key <> OLD.key OR NEW.version <> OLD.version + 1
BEGIN
    SELECT RAISE(ABORT, 'document identity or version mismatch');
END;

-- 一人最多一个未完成的 Microsoft 授权请求。新请求使旧请求失效。
-- state 仅存 SHA-256，PKCE verifier 和 refresh token 采用不同密钥加密。
CREATE TABLE outlook_pending (
    user_id        TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    state_sha256   TEXT NOT NULL UNIQUE
                   CHECK (length(state_sha256) = 64 AND state_sha256 NOT GLOB '*[^0-9a-f]*'),
    verifier_box   BLOB NOT NULL CHECK (length(verifier_box) > 16),
    iv             BLOB NOT NULL CHECK (length(iv) = 12),
    key_version    INTEGER NOT NULL CHECK (key_version >= 1),
    created_at     INTEGER NOT NULL DEFAULT (unixepoch()),
    expires_at     INTEGER NOT NULL CHECK (expires_at > created_at AND expires_at <= created_at + 600)
) STRICT;

CREATE INDEX outlook_pending_expiry ON outlook_pending(expires_at);

CREATE TABLE outlook_grants (
    user_id         TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    refresh_box     BLOB NOT NULL CHECK (length(refresh_box) > 16),
    iv              BLOB NOT NULL CHECK (length(iv) = 12),
    key_version     INTEGER NOT NULL CHECK (key_version >= 1),
    version         INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    updated_at      INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- NeurIPS26 仅归 owner。每次发布用独立 release_id，切换版本不覆盖旧文件。
-- 对象路径为 users/owner/neurips26/{release_id}/{sha256}，客户端只传清单内相对路径。
CREATE TABLE neurips_files (
    user_id        TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE CHECK (user_id = 'owner'),
    release_id     TEXT NOT NULL CHECK (length(release_id) = 32 AND release_id NOT GLOB '*[^0-9a-f]*'),
    relative_path  TEXT NOT NULL CHECK (
                       length(relative_path) BETWEEN 1 AND 512
                       AND relative_path NOT GLOB '*[^A-Za-z0-9_./-]*'
                       AND relative_path NOT LIKE '/%' AND relative_path NOT LIKE '%.%/%'
                       AND relative_path NOT LIKE '%..%' AND relative_path NOT LIKE '%//%'
                   ),
    content_type   TEXT NOT NULL CHECK (
                       (content_type = 'text/html' AND relative_path LIKE '%.html')
                       OR (content_type = 'image/jpeg' AND relative_path LIKE '%.jpg')
                   ),
    byte_length    INTEGER NOT NULL CHECK (byte_length > 0),
    sha256         TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
    PRIMARY KEY (user_id, release_id, relative_path)
) STRICT;
