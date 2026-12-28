## Omni for Mac 1.5.1（构建 13）

[下载 DMG](https://github.com/Hatsuyuki017/Omni/releases/download/v1.5.1/Omni-macOS-universal.dmg) · [下载 ZIP](https://github.com/Hatsuyuki017/Omni/releases/download/v1.5.1/Omni-macOS-universal.zip) · [校验文件](https://github.com/Hatsuyuki017/Omni/releases/download/v1.5.1/SHA256SUMS.txt) · [安装说明](https://omnii.dev/download#install)

### 从榜单选题组卷

在 Omni 的「题库」或 [Quiz Ledger](https://study.hatsuyuki.app/practice.html#home) 打开「知识点 & 榜单」，选择课程。

- **高频错题榜 Top 20** 按主动标为难题的账户数排序。答错不会自动上榜。每个账户对同一题只计一次，至少 3 个账户标记后才展示。榜单只显示题目和人数。服务端保存个人标记以便同步、去重和撤销。
- **历年高频真题 Top 20** 按相同题干出现的不同试卷数排序。同一份试卷只计一次。可查看原卷和题号，也可将上榜题目一键加入组卷篮，自动跳过重复题。
- 使用同一云端账户可在 Mac、Omni 网页和 Quiz 之间同步收藏、难题标记与组卷篮。切换到已经打开的设备时，可在个人主页或我的账户中点「同步 / 获取更新」后重新打开课程。访客和离线工作区保留独立数据，可浏览历年榜。

本版包含 1.5.0 的统一账户、长期登录和全课程试卷功能。邮件验证码和校园邮箱认证需要账户服务启用邮件投递。校园认证仅表示已验证相应邮箱的使用权。数学物理方程题库经授权收录自 [AndyRong921 的中国海洋大学题库](https://github.com/AndyRong921/ouc-pde-question-bank)。

### 本机学习记录

已移除依赖私有仓库的参会资料页。旧书签会打开学习随笔。此前保存在电脑上的资料仍在原处，云端和离线空间中的个人会议笔记也会保留。

### 安装与升级

支持 macOS 13 及以上版本，适用于 Apple 芯片和 Intel。两个下载包含相同应用，任选其一即可。运行测试在 Apple 芯片 Mac 上完成。请核对 SHA-256，保存工作并退出旧版，再替换原位置的 Omni.app，保留原数据目录。此版本使用临时签名，未经 Apple 公证，未通过本机 Gatekeeper 分发评估。macOS 可能拦截首次启动。若校验值不符，或系统提示文件损坏或包含恶意软件，请停止安装。

[上个版本 1.5.0](https://github.com/Hatsuyuki017/Omni/releases/tag/v1.5.0)

### English

In Omni or Quiz Ledger, open **Topics & charts** and choose a course. The difficulty chart counts voluntary marks on built-in questions, one per account. A question needs at least three accounts to appear. The chart shows questions and counts only. Individual marks stay linked to the account for syncing, deduplication and removal. Incorrect answers do not count automatically.

The past-paper chart counts distinct papers containing the same question. Open the original sources or add the ranked questions to your selection in one click. Duplicate questions are skipped. With the same cloud account, sync the receiving device before resuming an open session. Offline workspaces stay separate.

The legacy local conference archive has been retired. Old bookmarks open your posts. Local files and personal meeting notes in cloud and offline workspaces are preserved.

Omni 1.5.1 (build 13) supports macOS 13 or later. The DMG and ZIP contain the same universal app for Apple silicon and Intel. Runtime testing was on Apple silicon. Verify your download, save your work and quit Omni before replacing the app. This build is ad hoc signed and has not been notarised by Apple. It did not pass the local Gatekeeper distribution assessment. See the [installation guide](https://omnii.dev/download?lang=en#install).

### SHA-256

```text
14793f35caf2700501dea3e32373526dda899de254f47fbb0175b4a5e7e35685  Omni-macOS-universal.dmg
7f678f82490ca5187a9656cf84577f8a00374e5a2d7f41babd6e748c9ff1752f  Omni-macOS-universal.zip
```
