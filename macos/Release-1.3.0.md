## Omni for Mac 1.3.0

Omni Today 已并入 Omni。现在只需安装一个 `Omni.app`，从菜单栏或按 **⇧⌘T** 就能打开今日面板。

### 下载

**[下载 DMG](https://github.com/Hatsuyuki017/Omni/releases/download/v1.3.0/Omni-macOS-universal.dmg)** · [下载 ZIP](https://github.com/Hatsuyuki017/Omni/releases/download/v1.3.0/Omni-macOS-universal.zip) · [SHA-256 校验文件](https://github.com/Hatsuyuki017/Omni/releases/download/v1.3.0/SHA256SUMS.txt)

两个安装包包含相同的 Omni 1.3.0（构建 6），任选其一即可。支持 macOS 13 及以上版本，包含 Apple 芯片和 Intel 两种架构。运行测试在 Apple 芯片 Mac 上完成。

**签名提示**　此版本使用本机临时签名（ad hoc），尚未使用 Developer ID 签名或取得 Apple 公证。此构建未通过本机 Gatekeeper 分发评估，macOS 可能阻止首次打开。安装前请核对下载来源和校验值。如系统提示存在安全风险，请停止安装并查看 [Apple 的安全说明](https://support.apple.com/zh-cn/102445)。

### 这次更新

- 菜单栏图标只保留圆环和圆点，背景透明，随系统切换明暗。Dock 图标保持原样。
- 今日面板支持拖动、固定到桌面和置顶。可查看时间轴、当前日程、下一项安排和实验进度。
- 面板左下角可选择「跟随当前工作区」或「本机所有者」。选择后者即可沿用原 Omni Today 的本机日历、配色、字体和实验摘要。此模式在网页退出登录后仍会显示本机信息，共享屏幕前可隐藏面板。
- 菜单栏新增「启动时仅显示本机面板」和「登录 Mac 时启动 Omni」，两项默认关闭。

### 从旧版升级

1. 保存工作，退出旧版 Omni、Omni Today 和正在运行的旧版本机服务。可在「文件」中导出完整离线备份。
2. 打开 DMG 或解压 ZIP，将 Omni 拖到「应用程序」并替换旧版。旧的 Omni Today 可从「应用程序」移除，保留用户数据目录。
3. 打开 Omni。离线空间、云端与本机工作区依旧独立保存。查看本机面板无需 Python，启动本机工作区服务需要 Python 3.9 或更新版本。

实验 Agent 0.1.0 可继续使用。[下载 Agent](https://github.com/Hatsuyuki017/Omni/releases/download/v1.2.0/omni_agent-0.1.0-py3-none-any.whl) · [使用说明](https://github.com/Hatsuyuki017/Omni/blob/v1.3.0/agent/README.md)

在下载目录运行 `shasum -a 256 Omni-macOS-universal.dmg`，与校验文件中的同名记录比对。下载 ZIP 时将扩展名改为 `.zip`。GitHub 自动生成的 Source code 压缩包仅包含公开仓库和发布清单，未包含新版 Mac 应用的完整构建源码。

### SHA-256

```text
2a5d6c78317b196c4f1269efe4b7ab1211ca4383e2feb83602231a86bc281929  Omni-macOS-universal.dmg
39d0ffe919fef74def32d3fb774206b31ff46e2d6ae6f5357cd8add3a28078e1  Omni-macOS-universal.zip
```
