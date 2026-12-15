## Omni for Mac 1.2.0

**签名提示**　Omni 和 Omni Today 均采用本机临时签名（ad hoc），未使用 Developer ID 签名，未经 Apple 公证。两个应用均未通过本机 Gatekeeper 分发评估，macOS 可能阻止首次打开。请先确认来源并核对 SHA-256。如系统提示应用存在风险，请停止安装并参考 [Apple 的安全说明](https://support.apple.com/zh-cn/102445)。

### 下载和升级

- **[Omni 主应用 · DMG](https://github.com/Hatsuyuki017/Omni/releases/download/v1.2.0/Omni-macOS-universal.dmg)**　适用于 macOS 13 及以上的 Apple 芯片和 Intel Mac。将 Omni 拖入「应用程序」。也可以下载 [ZIP](https://github.com/Hatsuyuki017/Omni/releases/download/v1.2.0/Omni-macOS-universal.zip)，两种格式只需选一种。运行验收在 Apple 芯片 Mac 上完成。
- **[Omni Today · 可选菜单栏工具](https://github.com/Hatsuyuki017/Omni/releases/download/v1.2.0/Omni-Today-macOS-arm64.zip)**　适用于 Apple 芯片 Mac，需 macOS 13 及以上版本和 Python 3.9+。主应用已带今日面板，单独使用菜单栏工具时再下载此包。
- 升级前请保存工作并退出旧版应用和本机服务。旧版主应用可从「文件」导出完整离线备份。替换应用时保留用户数据目录。已安装的实验 Agent 0.1.0 可继续使用，无需重新绑定。

### 这次更新

- 在一个窗口里打开日历、题库、笔记、科研与实验监控。云端主入口改为 [omnii.dev](https://omnii.dev/omni/)，切换域名后可能需要重新登录。登录后可以设置自己的主页链接。
- 离线空间内置 5 门课程、919 道题。修复导入后题数未更新的问题，恢复备份时也能保留题目修改前的未评分答案。
- 通过「工作区」切换离线空间、云端和本机 Omni。各空间独立保存，切换时不会自动合并或上传数据。只有本机服务需要 Python 3.9+。本机版包含 Notebook 运行时。
- Omni Today 增加「打开 Omni 总览」，可从菜单栏直接进入本机总览、日历和实验监控。

[校验文件](https://github.com/Hatsuyuki017/Omni/releases/download/v1.2.0/SHA256SUMS.txt) · [实验 Agent 使用说明](https://github.com/Hatsuyuki017/Omni/blob/v1.2.0/agent/README.md)

在下载目录执行 `shasum -a 256 Omni-macOS-universal.dmg`，将结果与校验文件中的同名记录比对。下载其他包时请替换文件名。GitHub 自动生成的 Source code 压缩包是旧公开仓库和本次发布清单的快照，不含新版主应用的完整构建源码。

### SHA-256

```text
d3b6ecce9716b73903d88784b920ddfc6d652c41295eaa3ddd7df9d0d89c3cf4  Omni-macOS-universal.dmg
8efcfe8be9b510f6f5e7a66c58644a3c8c0053a5423edbccbd25d8360c6949dc  Omni-Today-macOS-arm64.zip
25abc8eb1d2720c5baf18a23b36c1f2367f2db2a62fe1f53e107cb24f32f813b  Omni-macOS-universal.zip
2f289a8f81676e84855d3e02d7365266629087f648d9827826c67d433443310d  omni_agent-0.1.0-py3-none-any.whl
```
