# Omni 的 Cloudflare 上线设计

**当前仅有本机实现和云端设计，尚未部署。** 域名、Access 团队、身份提供方、Microsoft 应用和云端数据范围均待确认。下文用 `omni.example.com`、`notes.example.com` 表示占位地址。配套的 [D1 目标结构](cloudflare-d1.sql) 只适用于新的空库。

首期建议整个 Omni 都需要登录，保留 Quizzz 的选项卡、排版、配色和字体。现有对外学术主页可以继续使用原站。生产环境不暴露 Mac 的端口，也不通过隧道转发 `server.py`。

## 请求经过哪些服务

| 组件 | 职责 | 放入的数据 |
| --- | --- | --- |
| Cloudflare Access | 只允许受邀用户登录，分别保护主站和会议站 | 身份提供方和准入策略 |
| 主站 Worker | 验证身份、校验输入、处理 Omni API、按清单提供静态资源 | 经审查的 `public/` 前端、题库和字体资源 |
| D1 绑定 `DB` | 保存身份映射、带版本的个人文档、邮件授权密文与文件目录 | [目标表定义](cloudflare-d1.sql) |
| 私有 R2 绑定 `PRIVATE` | 存放超出行大小预算的 JSON 和经明确批准迁移的会议资料 | 只按服务端生成的对象名读写 |
| 会议站 Worker | 仅向所有者提供经批准的 NeurIPS26 页面和图片 | 独立 Access 应用、文档清单和受限的只读资源接口 |

未来发布只打包单独生成的静态目录。**不要把项目根目录、`.upstream/`、私有仓库、Mac 数据目录、SQLite 文件、邮箱缓存、令牌、备份或构建产物提交到 Git 或上传为静态资源。** 本设计默认不迁移私人档案。测试环境使用独立域名、Access 应用、D1 库、R2 桶和密钥，只放合成数据。

主站采用 [Worker 先执行](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/) 的 `assets.run_worker_first = true`。先验身份，再分别处理 API、私有路径和已批准的静态文件。未知 API 和私有路径直接返回 404，避免被前端首页回退规则接管。两个 Worker 都显式关闭 [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) 和[版本预览地址](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/)，对应配置为 `workers_dev = false`、`preview_urls = false`。

## 登录与隔离

1. Worker 读取 `Cf-Access-Jwt-Assertion`，用预配置团队域名下的公钥按 `kid` 验证 RS256 签名，校验 `iss`、当前应用的 `aud`、`exp`、`nbf` 和 `type=app`。拒绝缺失、无效或空 `sub` 的令牌。不得由请求提供认证服务器地址。详见 [Access 验签](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) 和[令牌字段](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)。
2. 使用下列查询取得唯一账号。令牌无效返回 401，未绑定或已停用返回 403。所有者由管理员在核对身份后预先绑定到固定的 `owner`。成员沿用本机随机 ID 或分配新的随机 ID。Access 用户删除后重新加入可能改变 `sub`，此时重新核验绑定。禁止按邮箱、用户名或首位访问者自动分配所有权。
3. 每次查询、写入和对象读取都使用已验证的账号。请求中的 `X-Omni-User` 只用于检测旧页面与当前身份冲突。切换账号时销毁旧 iframe、清空内存及待写队列，按账号隔离浏览器缓存。个人响应设置 `Cache-Control: private, no-store`，禁止共享缓存。
4. 浏览器写请求验证固定 HTTPS `Origin`、JSON 类型和防跨站请求令牌，不接受跨域凭据请求。邮件回调用独立的一次性 `state` 校验。参见 [OWASP 跨站请求防护](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)。

```sql
SELECT a.id, a.role, a.username
FROM access_identities AS i JOIN accounts AS a ON a.id = i.user_id
WHERE i.issuer = ?1 AND i.subject = ?2 AND a.disabled_at IS NULL;
```

云端保留 `GET /api/session` 的用户和外观返回格式。登录、退出改接 Access，关闭本机的密码初始化、密码修改和密码式成员注册入口。云端不复制 `sessions`、密码散列、盐值或本机未设置密码时的默认所有者逻辑。成员邀请和身份绑定须经过管理员核验。所有者可管理成员资格，不能通过普通 API 任意读取成员文档或邮箱。

## 文档、并发与大文件

| 本机来源 | 云端 `documents.key` | 接口约定 |
| --- | --- | --- |
| 所有者的 Study Ledger 文件、成员各自的 `ledger.json` | `ledger` | 保留 `/api/ledger` 的 ETag、If-Match 和 412 冲突提示 |
| 账户外观与所有者的 `omni-appearance.json` 副本 | `appearance` | `/api/appearance` 校验 `palette`、`lang` 及两套字体选择，云端增加版本前置条件 |
| Blog 文章和草稿 | `omni.blog.v1` | `/api/documents` 只允许个人 Blog 和刷题键 |
| 刷题数据 | `quiz-ledger.{stats,history,notes,daily,round,prefs}.v1` | 六个独立键，关联变更同批提交 |

所有者外观以本机数据库中的 `appearance` 为准。若只有文件副本，导入前先校验。若两者内容有差异，先保留两份并核对。统一外观优先于日历内置主题和刷题偏好。

使用 [D1 参数绑定](https://developers.cloudflare.com/d1/worker-api/prepared-statements/) 和 `(user_id, key)` 联合主键。数据库的[外键](https://developers.cloudflare.com/d1/sql-api/foreign-keys/)保证引用关系，Worker 负责逐行授权。不要提供按任意账号、表名或对象名查询的通用接口。读取 `/api/documents` 时按键白名单筛选，避免把日历、外观或令牌混进返回值。

写入前校验文档结构、字节数、键和旧版本。新建预期版本为 0。删除时保留版本和 `deleted_at`，清空正文和对象字段，避免旧设备把已删除的数据恢复。下例适用于小 JSON，依次绑定服务端账号 ID、键、客户端旧版本、JSON 文本。

```sql
INSERT INTO documents(user_id, key, version, body)
VALUES (?1, ?2,
    CASE WHEN COALESCE((SELECT version FROM documents
                         WHERE user_id = ?1 AND key = ?2), 0) = ?3
         THEN ?3 + 1 ELSE 0 END, ?4)
ON CONFLICT(user_id, key) DO UPDATE SET
    version = excluded.version, body = excluded.body, updated_at = unixepoch(),
    deleted_at = NULL, object_id = NULL, object_bytes = NULL, object_sha256 = NULL;
```

多键变更使用 [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/) 一次提交。旧版本不符时，上例用版本 0 触发表约束，使整批回滚。仅检查受影响行数会漏掉已经提交的其他键。失败后重新读取本人版本，确认冲突再返回 409 或日历的 412，其他异常单独处理。禁止用 `INSERT OR REPLACE` 绕过版本保护。

[D1 单行上限为 2,000,000 字节](https://developers.cloudflare.com/d1/platform/limits/)。此方案将 1,500,000 字节以内的 UTF-8 JSON 存在 `body`，更大的文档先写入私有 R2 的随机新对象，再按版本提交对象 ID、字节数和 SHA-256。最多接收 16 MiB，超限先拆分或导出，禁止截断。读取时从账号、键和清单构造路径并校验内容。R2 和 D1 分开提交，只有 D1 提交成功后才切换引用。保留旧对象至回滚窗口结束，再清理未被任何保留版本引用的对象。

## Outlook 只读授权

本机使用[桌面应用的公共客户端配置](Outlook.md)。云端另行注册 Microsoft Web 应用，独立配置密钥和 HTTPS 回调。

- 复用 `omni_mail.py` 的筛选逻辑。回调固定为 `https://omni.example.com/api/mail/callback`，正式域名确认后替换。通过 [授权码流程与 PKCE S256](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow) 请求委托权限 `Mail.Read` 和 `offline_access`。摘要使用 `bodyPreview`，基础读取权限不包含正文预览。只访问 [Graph 收件箱列表](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0)，不请求发送、写入或应用级邮箱权限。见 [Microsoft 权限说明](https://learn.microsoft.com/en-us/graph/permissions-reference#mailreadbasic)。
- `POST /api/mail/connect` 生成随机 `state`，将其摘要和加密的 PKCE verifier 绑定到当前账号，10 分钟内有效。回调同样通过 Access，用当前账号、摘要及有效期执行一次 `DELETE ... RETURNING`。没有匹配行就终止，禁止重放或跨账户绑定。成功后用 303 跳转到不带授权码的页面。
- Microsoft 客户端密钥和两类独立加密密钥放进 [Worker Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)，不放在前端、普通变量、代码库或 D1。用 [Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/) 的 AES-GCM 加密 verifier 和刷新令牌，绑定账号、用途与密钥版本作为附加认证数据，每次加密使用[不可复用的 96 位 IV](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams)。成功刷新后按版本替换旧密文，轮换密钥时先重加密再退役旧密钥。
- 访问令牌仅在服务端短暂使用。按需筛选最近 100 封，最多返回 12 条摘要。禁止记录回调查询串、令牌、主题或正文。断开时删除本人的待授权记录和刷新令牌，清空摘要，授权过期时提示重新连接。上线后每人重新授权，不迁移 Mac 邮件文件。

## 私有会议与 Mac

**NeurIPS26 默认只留本机。** 若以后明确批准迁移，按本机 `NOTE_FILE` 的规则和人工审核清单，仅接收指定首页、笔记页、手册和 `slides/*.jpg`。拒绝源码、隐藏目录、软链接和未列出的路径。大约 6.6 MB 的内嵌手册和照片都存放在[关闭公开访问的 R2 桶](https://developers.cloudflare.com/r2/buckets/public-buckets/)。禁止启用公开域名或 `r2.dev`。使用 [Worker R2 绑定](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) 读取，页面和每张图片都先验证所有者、发布版本和 `neurips_files` 清单。成员及未知文件返回 404。

会议站与主站分源。会议 Worker 验证自己的 Access 受众，向主站 Worker 上的内部只读接口转交原始 Access 令牌。内部接口再次验证会议站受众和所有者映射后才按清单取文件。会议 Worker 不绑定邮箱数据，也不允许浏览器直接调用内部接口。标签页内嵌时分别限制允许嵌入的来源，跨源仅传递已校验的外观参数，并核对消息来源和窗口。首次登录若受浏览器限制，可在单独窗口完成会议站认证。

**桌面组件始终只读本机所有者文件。** `~/Library/Application Support/Study Ledger/` 下的 `ledger.json` 与 `omni-appearance.json` 继续支持离线查看。首期云端不自动改动 Mac。以后可在本机服务增加用户主动启用的同步，先核验云端绑定为 `owner`，仅允许这两个键。通过系统浏览器授权，凭据进 macOS 钥匙串。只向外发起 HTTPS 请求，不开放本机端口。同步前保存上次云端版本与本地摘要，单边变更按版本更新，双边变更保留两份供核对。下载校验后原子替换文件，外观同步写回本机账户数据。成员数据永不写入桌面目录。

## 上线与回滚顺序

1. **本地验表。** 在项目根目录运行下列命令。使用内存库，要求 SQLite 支持 STRICT、JSON 函数和 `unixepoch()`。

   ```sh
   sqlite3 -bail :memory: <<'SQL'
   PRAGMA foreign_keys = ON;
   .read docs/cloudflare-d1.sql
   PRAGMA foreign_key_check;
   PRAGMA integrity_check;
   SQL
   ```

2. **隔离演练。** 在获准的测试环境实现 Worker 并应用空表。用两个虚构账户验证同名文档互不可见、旧版本整批回滚、禁用账户拒绝访问、非所有者无法直读会议图片、回调不能复用、预览域名关闭，以及离线和冲突恢复。
3. **选择性迁移。** 确认域名、管理员、保留期限和每个账户允许迁移的范围。冻结写入，分用户制作加密离线备份，记录版本、条数和校验值。只导入批准的账号元数据与 JSON，保留本机键、版本及删除标记。导入后重新建立 Access 绑定，核对抽样内容及校验值，先只读试运行，再逐账户切换写入。避免同一份数据在两处独立写入。
4. **回滚。** 每次发布前记录 Worker 版本、D1 [Time Travel 恢复书签](https://developers.cloudflare.com/d1/reference/time-travel/) 和 R2 发布版本，另存独立加密备份。发生异常先冻结写入、导出切换后增量，再恢复匹配的 Worker、库和对象版本。D1 整库恢复后重新核对禁用账号与身份绑定，清除恢复出来的旧授权并要求重新连接邮箱。若退回本机，先合并增量、核对版本和文件摘要，再解除本机只读状态。
