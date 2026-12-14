# Omni 与 Quiz Ledger 共用账号

[Omni 总览](https://hatsuyuki-backend.onrender.com/omni/) · [账户](https://hatsuyuki-backend.onrender.com/omni/#account) · [题库](https://hatsuyuki-backend.onrender.com/#home)

账号站在同一个 HTTPS 主机上提供两个入口。使用同一主机时，登录一次即可进入两边，退出也会一起生效。主域名是 [account.hatsuyuki.app/omni/](https://account.hatsuyuki.app/omni/)，Render 地址是同一服务的备用入口。浏览器会按域名保存会话。换域名时需要重新登录，原账号、UID 和数据不变。

## 用户与数据

- 两个入口都调用同一套注册、登录、账号资料、双重验证、投稿审核和练习同步逻辑。Quiz 已有用户可直接登录。站长沿用 UID 000000001，不会再次初始化。当前邮件投递功能仍取决于账号服务的邮件配置。
- 共用 Render 实例、1 GB 持久盘及其中的 `ledger.sqlite`。沿用 `users`、`sessions`、`practice`、题库和审核表。同一账户的刷题记录无需复制或迁移。
- 新表 `omni_documents` 的主键为 `(uid, kind)`，外键指向同库的 `users.uid`。内容使用现有数据密钥加密，认证上下文包含 UID、类别和版本。删除共享账号会级联删除该 UID 的 Omni 文档。请先分别导出日历、随笔、会议笔记和练习记录。Quiz 的清空练习操作只处理练习数据。
- 服务按当前会话确定 UID。普通用户和站长均只能读取自己的 Omni 文档。原题库的站长审核权限与 Omni 私人内容分开。未登录时，日历和学习记录只供当前页面临时体验，登录或刷新前请导出。
- 线上 API 为同源 `GET` 和 `POST /api/omni/{calendar|blog|conference|homepage}`。两种请求都需当前会话和匹配的 `X-Quiz-Uid`。写入还需同源 Origin 和 JSON 正文，包含读取时取得的 `revision` 和完整的 `data`。数据没创建时版本为 0。版本过期返回 409，先导出未同步内容，再刷新核对。不会自动覆盖另一设备的修改。
- 可选主页链接按 UID 加密保存在 `omni_homepages` 中，计入共享容量，注销账号时级联删除。此链接只供本人使用。保存时 `data` 仅含 `url`，接受最长 2048 个字符的 HTTP 或 HTTPS 网址，空字符串表示清除。
- 每位用户的日历、随笔、会议笔记分别以 2 MiB、2 MiB、1 MiB 的 JSON 为上限。全部 Omni 文档的密文总上限为 128 MiB。按需使用，未预占磁盘，未购买新资源。SQLite 索引、事务日志、题库及备份另占空间，运维时需要检查可用容量。

## 云端与本机

云端使用 Quiz Ledger 的布局、主题、字体、语言、导航和账户表单。学习日历沿用 Omni 编辑器，使用浏览器隔离框架，不直接接触账号会话。学习随笔与会议笔记各自提供 Markdown、公式、草稿和导入导出。「个人主页」打开当前账号保存的外部网址，尚未设置时显示填写入口。Outlook 通过 [Microsoft Graph 授权](Outlook.md)提供每个账户独立的邮件摘要。

### 邮件摘要

- 登录后，`GET /api/omni/mail` 按 UID 返回连接状态、更新时间和当前摘要。同一路径的 POST 接受 connect、sync 和 disconnect。站长在首次开通时可用 configure 登记应用 ID，服务器会复核密码和已启用的双重验证。
- 授权回调位于 `/api/omni/outlook/callback`。服务器验证一次性 state、登录会话和回调域名，再用 PKCE 与证书签名向微软换取令牌。公钥证书可从 `/api/omni/outlook/certificate.cer` 下载。旧的签名上传入口已关闭。
- `omni_outlook` 的主键是 UID，删除账户时级联删除。表内加密存储刷新令牌、增量游标和候选摘要，密文计入共享容量。服务在原有 Render 进程中按数据库的下次同步时间执行，重启会继续处理到期任务。总览每分钟检查更新。

原本机程序和桌面小组件仍可在 Mac 上使用。旧的本机用户、密码、日历文件、Outlook 授权、邮件摘要及私有会议归档不会自动上传，也不会按同名账号合并。需要迁移时，先核对登录的 UID，然后用原日历和 Blog 的导出功能保存备份，在 Omni 云端对应模块导入。请单独保管原 Mac 副本。

## 维护

源码在 [Omni](https://github.com/Hatsuyuki017/Omni) 的 `cloud/` 和 `public/`。账号、数据库连接、权限检查和界面外壳在 [Quiz Ledger 后端分支](https://github.com/Hatsuyuki017/Quiz/tree/hatsuyuki-backend)。推送到 `main` 后，Omni CI 会在临时数据库上测试并构建云端模块。Quiz 的默认分支每 15 分钟检查一次新版本，重新构建并通过集成测试后更新共享后端。可在 [Quiz Actions](https://github.com/Hatsuyuki017/Quiz/actions) 手动运行以提前检查。GitHub 的定时任务可能排队。云端只同步公开源码生成的文件，禁止上传本机数据库、密钥、邮件和私人笔记。

手动构建时，从 Omni 仓库根目录运行，`QUIZ` 指向该后端分支的工作目录。

```sh
python3 cloud/build.py "$QUIZ/server/omni"
cp cloud/omni.test.mjs "$QUIZ/tests/omni.test.mjs"
cd "$QUIZ"
node --test tests/*.test.mjs
node tests/ui.mjs
```

界面测试需要 linkedom。构建只读取指定的公开编辑器源码与样式，生成宿主模块、页面脚本、样式和隔离日历。部署后核对两个入口、账号登录状态、记录版本和数据库持久化。日常备份仍只需对共享 SQLite 做一致性备份，另行保管原密钥。回滚应用时保留新表及原数据密钥。
