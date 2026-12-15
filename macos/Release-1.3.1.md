## Omni for Mac 1.3.1

首次打开 Omni 时，可以跟着三步指引安排第一次学习。以后进入新功能时，页面上方会出现对应的操作提示。

### 下载

**[下载 DMG](https://github.com/Hatsuyuki017/Omni/releases/download/v1.3.1/Omni-macOS-universal.dmg)** · [下载 ZIP](https://github.com/Hatsuyuki017/Omni/releases/download/v1.3.1/Omni-macOS-universal.zip) · [SHA-256 校验文件](https://github.com/Hatsuyuki017/Omni/releases/download/v1.3.1/SHA256SUMS.txt)

两个安装包包含相同的 Omni 1.3.1（构建 7），任选其一即可。支持 macOS 13 及以上版本，包含 Apple 芯片和 Intel 两种架构。运行测试在 Apple 芯片 Mac 上完成。

**签名提示**　此版本使用本机临时签名（ad hoc），尚未使用 Developer ID 签名或取得 Apple 公证。此构建未通过本机 Gatekeeper 分发评估，macOS 可能阻止首次打开。安装前请核对下载来源和校验值。如系统提示存在安全风险，请停止安装并查看 [Apple 的安全说明](https://support.apple.com/zh-cn/102445)。

### 首次安装与打开

1. 从本页下载 **DMG 或 ZIP** 和 `SHA256SUMS.txt`。在「终端」进入下载目录（默认是 `cd ~/Downloads`），运行 `shasum -a 256 Omni-macOS-universal.dmg`。选 ZIP 时把扩展名改为 `.zip`。逐位核对校验文件中同名文件的 SHA-256，**不一致就停止安装**。
2. 打开 DMG，或双击 ZIP 解压。把 **Omni.app** 拖入「应用程序」，再从那里双击打开。能正常启动就无需更改设置。
3. 仅当 macOS 提示**无法验证开发者**或**Apple 无法验证 App 是否包含恶意软件**，且你已核对来源、信任此构建时，点「完成」或「好」关闭提示。打开 ** → 系统设置 → 隐私与安全性**，向下滚动到「安全性」。
4. 找到 **Omni** 对应的「仍要打开」（Open Anyway），按提示使用密码或触控 ID 验证，再点「打开」。以后通常可直接启动。按钮只在尝试打开后约一小时内显示，过时可再次双击应用。单位管理的 Mac 如不允许操作，请联系管理员。

> **如果看到「已损坏」「将损坏你的电脑」或恶意软件警告，请停止操作。** 文件损坏时从官方发布页重新下载并核对。无需关闭系统安全防护。参阅 [Apple 官方说明](https://support.apple.com/zh-cn/102445)。

### 这次更新

- **首次使用指南**　认识工作区、添加日程、打开今日面板，或用 ⌘K 找到想用的功能。可随时跳过。
- **按功能显示提示**　第一次打开日历、练习、科研、实验监控等功能时，直接在当前页面查看操作方法。已看过的提示会在这台 Mac 上记住，支持中英文。
- **随时重看**　在「帮助」菜单选择「首次使用指南」「当前功能提示」或「今日面板提示」。今日面板依旧和主窗口共用一个 App，按 ⇧⌘T 打开或隐藏。
- **安装说明**　[下载页](https://omnii.dev/download)和 [GitHub README](https://github.com/Hatsuyuki017/Omni#readme) 提供安装指南与功能演示。使用 1.3.0 的用户可以直接升级，原安装包和校验值保留在[上一个版本](https://github.com/Hatsuyuki017/Omni/releases/tag/v1.3.0)。

### 从旧版升级

1. 保存工作，退出旧版 Omni、Omni Today 和正在运行的旧版本机服务。可在「文件」中导出完整离线备份。
2. 打开 DMG 或解压 ZIP，将 Omni 拖到「应用程序」并替换旧版。旧的 Omni Today 可从「应用程序」移除，保留用户数据目录。
3. 打开 Omni。离线空间、云端与本机工作区依旧独立保存。查看本机面板无需 Python，启动本机工作区服务需要 Python 3.9 或更新版本。

实验 Agent 0.1.0 可继续使用。[下载 Agent](https://github.com/Hatsuyuki017/Omni/releases/download/v1.2.0/omni_agent-0.1.0-py3-none-any.whl) · [使用说明](https://github.com/Hatsuyuki017/Omni/blob/v1.3.1/agent/README.md)

GitHub 自动生成的 Source code 压缩包仅包含公开仓库和发布清单，未包含新版 Mac 应用的完整构建源码。

### SHA-256

```text
ced9e81dd426ca1ed339f48d39398ceade66fb7ed5257505a5db047b45ac41a5  Omni-macOS-universal.dmg
e5ee3ee0a92253ce7b8253e3a9ffca024b15cdd04e2d4a226f76e9584a89da3b  Omni-macOS-universal.zip
```
