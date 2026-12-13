# 在 Omni 中连接 Outlook

## 云端版 · 由 Mac 上的 Codex 推送摘要

完成配对并启用每小时任务后，这台 Mac 上的 Codex 会从已连接的 Outlook 筛选重要邮件，生成中文摘要并推送到你的 Omni 账户。云端加密保存最近一批摘要，最多 12 条，仅该账户可见。此功能与注册、找回密码使用的验证邮箱相互独立。

### 配对这台 Mac

1. 在 Omni 项目根目录运行 `node tools/outlook-sync.mjs pair`。命令生成 Ed25519 设备密钥，只输出 43 个字符的公钥。私钥保存在 `~/Library/Application Support/Omni/outlook-sync/device.pem`，请勿复制到网页、聊天或代码仓库。
2. 打开[云端账户页](https://hatsuyuki-backend.onrender.com/omni/#account)，核对自己的九位 UID。在「重要邮件 · Outlook」的「设备公钥」栏粘贴这台 Mac 输出的公钥，选择「配对 Mac」。
3. 配对只授予设备写入权限。需在 Codex 中另行启用每小时任务，由任务调用 `node tools/outlook-sync.mjs publish`。命令从标准输入读取 JSON，只能写入与该设备配对的账户。输入包含九位字符串 `uid` 和数组 `items`，每项包含 `subject`、`sender`、`receivedDateTime`、`webLink` 和中文 `summary`。不要把邮件内容写进命令行参数或项目文件。

### 查看与停用

「总览」可见时，页面每分钟重新读取云端已保存的摘要。新邮件要等 Codex 下一次推送后才会出现。切换标签页或 Mac 休眠可能延迟更新。

要停用同步，在「重要邮件 · Outlook」中选择「断开配对」，清除服务器上的配对记录和摘要。还需在 Codex 中另行停用每小时任务。断开配对不会删除 Outlook 原信。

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
