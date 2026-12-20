## Omni for Mac 1.4.0

[下载 DMG](https://github.com/Hatsuyuki017/Omni/releases/download/v1.4.0/Omni-macOS-universal.dmg) · [下载 ZIP](https://github.com/Hatsuyuki017/Omni/releases/download/v1.4.0/Omni-macOS-universal.zip) · [SHA-256 校验文件](https://github.com/Hatsuyuki017/Omni/releases/download/v1.4.0/SHA256SUMS.txt) · [安装指南](https://omnii.dev/download)

两个安装包都包含 Omni 1.4.0（构建 10），任选其一即可。支持 macOS 13 及以上版本，包含 Apple 芯片和 Intel 两种架构。运行测试在 Apple 芯片 Mac 上完成。

### 这次更新

- **专注阅读**　修复 Mac 上从文献库选择和导入 PDF 的问题。点击有 PDF 或 HTML 原文的文献可直接进入放大的阅读视图。点 ⓘ 查看文献信息和附件。
- **每份资料的时长**　文献、阅读笔记、手写笔记、Jupyter Notebook 和 Markdown 文档分别显示今日与累计时长。点击时长可逐年查看热力图，再选一天打开日历。已有资料从升级后开始计时。
- **日历自动记录**　刷题、阅读、记笔记和写文档时，Omni 统计当前正在使用的区域。切到后台暂停，连续 5 分钟无操作结束这一段。云端记录随账户保存，离线空间独立保存在 Mac 上。
- **跨模块合并**　同一段内的使用时间相加，不足 5 分钟不写入日历，其余就近取整到 10 分钟，正好居中时向上取整。日历只记用时最多的模块。例如读文献 4 分钟、记笔记 3 分钟、刷题 2 分钟，会生成一条 10 分钟的阅读记录。各资料的热力图仍按实际时长计算。
- **保持登录**　在个人 Mac 上登录时，保留默认勾选的「在这台 Mac 上保持登录」。新会话有效期为 365 天，使用中自动续期。旧会话可能仍需登录一次。退出账户、撤销设备或更改密码后需要重新登录。共用 Mac 请取消勾选。

跨重启保持登录需要 macOS 14 或更高版本。在 macOS 13 上，或为保护既有草稿而沿用旧存储时，完全退出后可能仍需重新登录。云端主站和备用入口各自登录。

### 安装或升级

1. 核对下载来源和 SHA-256。在「终端」进入下载目录，运行 `shasum -a 256 Omni-macOS-universal.dmg`。选择 ZIP 时将扩展名换为 `.zip`。校验值与下方不一致时请停止安装。
2. 保存工作并退出旧版 Omni。打开 DMG 或解压 ZIP，将 Omni.app 拖入「应用程序」，升级时替换旧应用。保留原有用户数据目录。
3. 此版本使用临时签名（ad hoc），未经 Apple 公证，未通过本机 Gatekeeper 分发评估。macOS 可能拦截首次打开。请参阅[官网安装指南](https://omnii.dev/download#install)和 [Apple 安全说明](https://support.apple.com/zh-cn/102445)。遇到文件损坏或恶意软件警告请停止安装。

[上个版本 1.3.1](https://github.com/Hatsuyuki017/Omni/releases/tag/v1.3.1)

### English

Omni 1.4.0 (build 10) runs on macOS 13 or later. The DMG and ZIP contain the same universal app for Apple silicon and Intel. Runtime tests were performed on Apple silicon.

- Import PDFs using the Mac file picker. Open a paper with a PDF or HTML attachment directly in the focused reader.
- Select the daily or total time on a paper, note, handwritten notebook, Jupyter notebook or Markdown document to see its annual heatmap. Tracking starts after the update.
- The calendar combines foreground practice, reading, note-taking and writing time into a single entry for the most-used activity. Sessions under five minutes are omitted. Longer sessions round to the nearest ten minutes, with ties rounded up. Per-item heatmaps keep actual time.
- Leave “Keep me signed in on this Mac” selected on a personal Mac. New sessions renew during use and expire after a year without renewal. Existing sessions may require one more sign-in. On macOS 13 or when the app retains older storage to protect drafts, you may need to sign in again after quitting. The main site and the fallback host have separate sessions.

Verify the checksum below, save your work and quit Omni before replacing the app in Applications. This build is ad hoc signed and has not been notarised by Apple. It did not pass the local Gatekeeper distribution assessment. See the [installation guide](https://omnii.dev/download?lang=en#install) and [Apple guidance](https://support.apple.com/en-us/102445) if macOS blocks it. Stop if macOS reports damage or malware.

### SHA-256

```text
e5f6a29a27c42331576cea24f779d1eec51e274a49963f60960e2abdd8d9bec9  Omni-macOS-universal.dmg
2efed58d5c4ddb55396499804e823fc7cbc76fdb3e6bea0d913c290e4d068cfc  Omni-macOS-universal.zip
```
