# Omni Today

[返回 Omni](../README.md)

Omni Today 是一个 SwiftUI 和 AppKit 桌面面板，沿用 Study Ledger 的桌面小组件方式，通过菜单栏管理。它使用本机签名，无需开发者账号。直接打开应用即可使用，macOS 的「编辑小组件」图库中没有这个面板。

## 启动

在 macOS 13 或更新版本上，用 Xcode 或 Command Line Tools 提供的 Swift 和 Python 3，在 Omni 项目根目录执行以下命令。

```sh
./macos/build.sh --run
```

以后可双击 `macos/build/Omni Today.app`。也可以把这个应用复制到「应用程序」。如果移动了 Omni 项目，请重新构建，让应用找到新的 `start.sh`。构建只针对当前 Mac 的处理器架构。

## 便携发行包

执行 `./macos/build.sh --package`，Apple 芯片的 Mac 会生成 `macos/build/Omni-Today-macOS-arm64.zip`。解压后可以移动并打开 Omni Today.app，无需保留源码目录。应用需要 macOS 13 或更新版本和可由系统找到的 Python 3.9 或更新版本。该构建仅使用本机临时签名，未经 Apple 公证。

发行包内置本机服务和公开网页资源，不包含个人记录、设备令牌、私有笔记或项目路径。首次新建数据库时，默认用户名为 `owner`。已有账户及本机数据目录保持不变。若已有 Omni 服务占用 4173 端口，面板会复用该服务。

## 日常使用

- 拖动日期或标题移动面板。图钉可在固定到桌面和置于最前之间切换。下次启动会恢复上次的位置和层级。
- 顶部显示今日计划数和各时段合计时长。横条上的竖线表示当前时间。下方按开始时间排列，可滚动查看全天计划、进行中的事项和下一项。把指针停留在事项上可以查看完整文字。
- 「新建」和「打开日历」分别进入 Omni 的新建窗口和日历选项卡。若本机服务未启动，源码版小组件会运行 `./start.sh --no-open`，便携版会运行内置的 `server.py` 并检查 `http://127.0.0.1:4173/api/health`。退出小组件时会停止由它启动的服务。若需要独立使用网站，可先单独执行 `./start.sh`。
- 有运行中实验时，面板显示最近更新的两项及总数。有总步数时才显示进度条，有剩余时间估算时才显示倒计时。设备离线或超过 90 秒未更新时，显示上次进度和「数据过期」。点击实验区或菜单栏的「实验监控」打开[本机实验页](http://127.0.0.1:4173/#/experiments)。
- 通过菜单栏的日历图标显示、隐藏或退出小组件。隐藏后仍会刷新。

## 数据和外观

桌面只显示本机所有者的日程、外观与实验摘要。网页切换账号时，其他用户的数据不会出现在桌面。小组件不依赖浏览器登录状态，退出网页账号后仍会显示本机所有者的日程与实验名称。在共享屏幕或共用 Mac 时，可通过菜单栏隐藏面板。

小组件每隔约 1.5 秒检查 `~/Library/Application Support/Study Ledger/` 中的只读数据，在唤醒和跨日后更新。

- `ledger.json` 保存 Study Ledger 的日程。小组件只读当天条目。
- `omni-experiments.json` 由本机 Omni 服务写入。小组件读取这份摘要，不使用设备令牌，也不会自行访问云端。文件缺失或损坏时只隐藏实验区。
- `omni-appearance.json` 保存本机所有者的 Omni 外观。面板与菜单同步中英文，配色取自 `palette`，字体取自 `fonts`。语言 `zh` 使用 `zh-Hans` 的字体方案，`en` 使用英语方案。外观文件缺失或无法解析时，面板使用简体中文和原日历的配色、字体设置，日程仍可独立读取。

所有时间使用本地日历日期和从零时起的分钟数，和 Study Ledger 一致。已排时段的合计会累计重叠的条目。

本机服务和小组件共用这些文件。使用其他域名的浏览器版日历时，可先从原日历导出 JSON，再在本机 Omni 日历的设置中导入。导入前请备份已有日历。

构建时从 Quiz Ledger 提取内置色表，默认采用暖纸。回退到原日历设置时，配色取自 `settings.theme` 和自定义方案，字体按 `settings.lang` 选择 `settings.fonts[lang]`。面板优先使用本机已安装的方案字体，不联网下载。中文支持宋体、楷体、黑体和书法，日语支持明朝体、哥特体、圆体和笔书体，拉丁字母支持 Ledger、Didone、Renaissance 和 Grotesque。系统缺少原站字体时，会按方案选用宋体、楷体、苹方、行楷、Iowan Old Style、Georgia、Didot、Palatino 或 Helvetica Neue 等本机字体。

## 测试

```sh
./macos/build.sh --test
```

构建脚本校验应用签名，并使用临时账簿检查时间排序、当前和下一项、跨日、外观与语言同步、账户隔离、字体方案、坏文件与原子替换。测试将离屏渲染的示例保存为 `macos/build/today.png`、`empty.png`、`owner-zh.png` 和 `owner-en.png`，不会修改真实日程。

实验监控测试还检查实验筛选、总量未知、剩余时间估算和快照过期，并生成 `experiments-zh.png`、`experiments-en.png` 和 `experiments-only.png`。
