# 在 Omni 中连接 Outlook

## 云端版

### 绑定自己的邮箱

1. 登录[云端 Omni](https://account.hatsuyuki.app/omni/#account)，在「重要邮件 · Outlook」选择「绑定 Outlook」。也可以从总览直接绑定。若提示尚未启用，请站长完成下方的一次性设置。
2. 在微软页面确认应用和要连接的邮箱，再授予只读邮件和离线访问权限。请在同一浏览器、同一域名内完成授权。工作或学校账户可能受组织审批限制。
3. 回到 Omni，在「总览」的日程下方查看邮件摘要。点击标题会在新标签页打开 Outlook 原信。如果 Outlook 同时登录了多个账户，请选择绑定的邮箱。

每个 Omni 账户可绑定一个邮箱，与注册或找回密码的邮箱相互独立。服务器在授权后立即同步，随后每 15 分钟检查一次。关掉浏览器、退出 Omni 或关闭电脑后仍会更新。打开总览时，页面每分钟检查新结果。需要时可选择「立即同步」。

### 站长首次启用

整个站点只需注册一个 Web 应用。普通用户无需注册应用、提供客户端 ID 或安装软件。

1. 打开 [Microsoft Entra 应用注册](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade)，新建名为 Omni 的应用，选择[任何组织目录和个人 Microsoft 账户](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app)。权限不足时需请有权注册应用的租户管理员协助。
2. 在「身份验证」中选择 **Web** 平台，完整登记下面两个回调 URI。每行单独添加，路径末尾不加斜杠。

   ```text
   https://account.hatsuyuki.app/api/omni/outlook/callback
   https://hatsuyuki-backend.onrender.com/api/omni/outlook/callback
   ```

3. 在「API 权限」添加 Microsoft Graph 的委托权限 [Mail.Read](https://learn.microsoft.com/en-us/graph/permissions-reference#mailread) 和 [offline_access](https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc#the-offline_access-scope)。可移除新应用默认的 User.Read。无需应用程序权限、发信权限或写入权限。
4. 以站长身份打开[我的账户](https://account.hatsuyuki.app/omni/#account)或[备用入口](https://hatsuyuki-backend.onrender.com/omni/#account)。展开「启用全站 Outlook」，[下载服务器公钥证书](https://account.hatsuyuki.app/api/omni/outlook/certificate.cer)，上传至应用的「证书和密码 → 证书」。文件名为 Omni-Outlook.cer。**只上传证书，无需创建客户端密码**。
5. 从 Entra「概述」复制**应用程序（客户端）ID**，在 Omni 站长表单中填写，用当前 Omni 密码和已启用的动态码确认。微软密码只在微软登录页输入。首次绑定验证前可重新提交以修改应用 ID。
6. 选择「绑定 Outlook」，完成站长自己的微软授权。服务器成功换取令牌后自动向其他用户开放入口。其他用户均需独立授权。站长随后可以单独断开自己的邮箱，不影响网站的授权配置。

### 同步与隐私

- [授权码流程](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)采用 PKCE S256 和一次性 state，有效期 10 分钟，绑定发起时的 Omni 登录会话与域名。浏览器不会收到 Microsoft 访问令牌或刷新令牌。授权失效后需重新绑定。
- Mail.Read 授权可以读取登录用户邮箱内的邮件。Omni 实际只调用 [Graph 收件箱增量接口](https://learn.microsoft.com/en-us/graph/delta-query-messages)，选择 ID、主题、发件人、收件时间、重要性、标记、已读状态、正文预览和原信链接。不会请求完整正文或附件，不修改已读状态。初次读取近七天，微软对带时间筛选的增量查询有 5,000 封上限。
- 优先展示有旗标、高重要性、含截止日期、会议、评审结果或需要回复的邮件。促销、验证码和登录链接会尽量过滤。中文要点由服务端规则生成，可能含原文时间和短摘录。没有外接 AI 服务。筛选可能误判，重要事项请核对原信。
- 每个账户最多缓存 36 条候选摘要，总览显示近七天排名最高的 12 条。刷新令牌与游标、摘要分开加密，关联当前 UID 和本次绑定。访问令牌只用在当次任务。同步失败保留上次结果并自动重试。连续一周没有成功更新时会清除旧快照。
- 在「重要邮件」选择「断开连接」会终止该账户的任务，并从活动数据库删除令牌、同步进度和摘要。注销账户时也会清除。原信保留在 Outlook。若还需撤销微软侧的同意，请在微软账户的应用权限中移除 Omni。
- 旧设备上传入口已关闭。曾配对设备的账户可以断开旧连接，或授权成功后自动替换旧摘要。本机数据和其他应用的 Outlook 登录状态不会自动迁入云端。

### 运维与排错

- 看到回调地址不匹配时，核对正在使用的域名、Web 平台以及两条地址的路径。拒绝授权或切换账户后，请从 Omni 重新发起绑定。
- 站长回到 Omni 后提示绑定失败时，核对客户端 ID、证书指纹、有效期及委托权限。请勿在工单或聊天里发送含授权码的完整回调地址。
- 服务使用 OpenSSL 生成独立的 RSA 应用密钥和 730 天有效的自签名公钥证书，用于[微软应用身份验证](https://learn.microsoft.com/en-us/entra/identity-platform/certificate-credentials)。私钥由现有数据库密钥加密保存，重启后复用。证书用于客户端签名，站点 HTTPS 仍由托管服务提供。请在到期前安排新凭据的上传、切换与验证。微软对正式部署[建议使用受信 CA 签发的证书和托管密钥服务](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials)。备份需保护原有数据库和独立保管的数据密钥。
- 测试采用模拟的 Microsoft 令牌与 Graph 响应。构建方法见[共享账户与部署说明](Shared-Account.md)。真实邮箱验收要先完成应用配置，再分别登录两个 Omni 账户，确认各自只能查看自己的邮件。

## 本机版 · 快照与 Microsoft Graph

本机版支持两种来源。**快照**只显示导入时选定的邮件摘要，无法自动拉取新邮件。**Outlook 连接**由本机服务直接通过 Microsoft Graph 读取当前 Microsoft 账号的收件箱。浏览器里的其他登录会话、聊天工具中的 Outlook 连接都不会自动授权给 Omni。

### 首次配置

先在 [Omni 账户](http://127.0.0.1:4173/#/account) 设置本机密码。登录后即可查看已有的本机摘要。以下步骤用于启用自动更新。

1. 在 [Microsoft Entra 管理中心](https://entra.microsoft.com/) 进入「应用注册」，创建一个供自己使用的应用。Omni 使用 Microsoft 的 `common` 登录入口。若要同时支持工作、学校和个人邮箱，可在[注册应用](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app)时选择支持任意组织目录和个人 Microsoft 账号。若组织限制应用注册或授权，请联系管理员。
2. 在「概述」复制**应用程序（客户端）ID**。Omni 使用公共客户端和 [PKCE 授权码流程](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)。无需创建客户端密码，也无需在 Omni 输入 Microsoft 密码。
3. 将回调 URI 注册为「移动和桌面应用程序」的公共客户端地址。Microsoft 对 `http` 和 `127.0.0.1` 的组合有[专门的注册要求](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url#prefer-127001-over-localhost)。若验证页面不接受该 URI，在「清单」中将下面的地址加入 [Microsoft Graph 格式的 `publicClient.redirectUris`](https://learn.microsoft.com/en-us/graph/api/resources/publicclientapplication?view=graph-rest-1.0)。保留其他配置。若清单中只有 `replyUrlsWithType`，请按[旧版字段对应关系](https://learn.microsoft.com/en-us/entra/identity-platform/azure-active-directory-graph-app-manifest-deprecation)编辑同一平台的回调项。

   ```json
   {
     "publicClient": {
       "redirectUris": ["http://127.0.0.1:4173/api/mail/callback"]
     }
   }
   ```

4. 在「API 权限」选择 Microsoft Graph 的**委托权限** `Mail.Read`。Omni 还请求 `offline_access` 以便刷新授权。微软的 [Mail.Read 权限说明](https://learn.microsoft.com/en-us/graph/permissions-reference#mailread)涵盖整个已登录邮箱，Omni 实际只请求下文列出的字段。应用不需要 `Mail.Send`、`Mail.ReadWrite` 或后台应用程序权限。
5. 打开 [Omni 本机站点](http://127.0.0.1:4173/)，使用当前 Omni 账号发起 Outlook 连接。填写上面的客户端 ID，或在启动服务前设置环境变量 `OMNI_OUTLOOK_CLIENT_ID`。在 Microsoft 的页面核对应用和权限，选择要关联的 Outlook 账号并完成授权。

请使用同一浏览器和 `127.0.0.1:4173` 完成授权。切换到 `localhost` 或另一个端口可能丢失当前登录会话。每次连接会生成一个有效期十分钟、仅能使用一次的校验值。发起新连接、重启服务或断开连接会使先前的回调失效。

### 摘要与刷新

- 每次查询读取[收件箱最新的 100 封邮件](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0)的主题、发件人、收件时间、正文预览、重要性、标记、已读状态和 Outlook 链接。不会请求附件、完整正文或修改已读状态。
- 优先显示已标记、高重要性、含截止日期或需要回复的邮件，以及登录和授权提醒、付款回执，最多 12 条。摘要从预览中提取句子。验证码、一次性登录链接、促销和群发通知由中英文规则尽量排除，可能有遗漏和误判。完整内容和准确期限请核对原邮件。
- 仅使用指向 Outlook 受信域名的 HTTPS 链接。缺失或不符合要求的链接会被移除。
- 打开摘要时，若距上一次成功同步已满 15 分钟，会请求新数据。手动刷新会跳过缓存。服务没有在后台定时轮询。暂时无法连接时会保留上一次的摘要和更新时间。授权失效时请重新连接。

### 数据和断开连接

访问令牌和授权校验值只保留在本机服务内存。刷新令牌、客户端 ID 与摘要默认写入 `~/Library/Application Support/Omni/mail/`，按 Omni 用户 ID 的 SHA-256 值分别命名。目录权限为 `0700`，文件权限为 `0600`，更新时原子替换。文件采用明文 JSON，使用同一 macOS 用户权限运行的程序仍可能读取。请勿将这部分数据提交至代码仓库、放到公开站点或发送给他人。

断开连接会删除当前用户的本地令牌、待完成授权和摘要。该操作不会删除邮箱邮件。若还需撤销 Microsoft 侧的授权，请在 Microsoft 账号中管理应用访问权限。

### 开发与离线测试

通过 `MailService(data_directory).import_snapshot(user_id, items, updated_at=None)` 可以导入经过筛选的一次性快照。使用已认证的 Omni 用户 ID。每一项包含 `subject`、`sender`、`summary`、`receivedDateTime`、`webLink`、`reason` 和 `isRead`。时间使用含时区的 ISO 8601 格式。该方法不会覆盖已关联的 Outlook 账号。实际邮件内容应经受保护的输入传入，避免出现在命令行参数、日志或项目文件里。

```sh
python3 -m unittest discover -s tests -p test_mail.py
```

测试使用模拟 Microsoft 接口和临时存储，可离线执行。完成实际应用注册和用户授权后，才能验证真实邮箱同步。
