# Omni · 公开源码与开发说明

> 本页说明公开仓库中的源码及较早的独立组件。当前 Mac 版安装、合并后的今日面板和功能演示见 [项目首页](README.md)。

Omni 把个人主页入口、学习日历、练习题库、科研工作区、Blog 和会议记录放在一起。界面直接使用 Quiz Ledger 的样式、字体排版、配色库和交互。

## 实验监控

登录 [Omni 实验监控](https://omnii.dev/omni/#experiments)，从「添加设备」获取仅显示一次的独立令牌。使用 Agent 启动训练、接入已有进程，或在 Python 训练循环中用 SDK 记录进度。只有进程状态时不会猜测百分比。日志可能包含隐私信息，可用 `omni run --no-log` 关闭命令参数和终端内容采集。

[使用说明](docs/Experiments.md) · [Python Agent 与 SDK](agent/README.md) · [Mac 桌面摘要](macos/README.md) · [版本下载](https://github.com/Hatsuyuki017/Omni/releases)

## 云端版

[打开 Omni](https://omnii.dev/omni/) · [注册或使用 Quiz 账号登录](https://account.hatsuyuki.app/omni/#account) · [共享数据库和部署说明](docs/Shared-Account.md)

Omni 和 Quiz Ledger 使用同一套账号、UID、登录会话及同一个 SQLite 数据库。云端版在同一个站点提供总览、日历、学习随笔、会议笔记、科研工作区、公共和私有题库及投稿审核。已有 Quiz 用户可直接登录。云端不会自动读取本机私人资料。

**个人主页**默认留空。登录后，点击总览顶部的「个人主页」或进入「我的账户」，填写自己的 `https://` 或 `http://` 网址并保存。此后点击「个人主页」会在新标签页打开该网址。可以随时在账户页修改或清除。链接仅对当前账号可见，本机和云端分别设置。

**重要邮件**位于云端总览的日程下方。站长[启用 Outlook](docs/Outlook.md) 后，每位用户可在「我的账户」绑定自己的邮箱。服务器每 15 分钟同步收件箱变更，按规则提取中文要点。点击标题可在 Outlook 中打开原信。

[Omni 持续集成](https://github.com/Hatsuyuki017/Omni/actions) 会测试 `main` 的推送和合并请求。[Quiz 发布流程](https://github.com/Hatsuyuki017/Quiz/actions) 定时拉取主分支，在临时环境里完成构建、测试和云端发布。

## 本机启动

在项目根目录运行以下命令。网站只需要 Python 3.9 或更高版本的标准库。

```sh
./start.sh
```

Mac 上会自动打开 [Omni 总览](http://127.0.0.1:4173/)。本机服务只监听 127.0.0.1，按 Control-C 可以停止。启动时加 `--no-open` 可取消自动打开。建议使用 127.0.0.1:4173，以便 Microsoft 授权返回同一浏览器会话。不同浏览器可通过登录同一个本机账户读取已保存的数据。

本机版的日历和刷题平台已包含在 `public/apps/`。如果还需要本机的私有会议记录，使用有 NeurIPS26 读取权限的 GitHub CLI 执行一次以下命令。

```sh
python3 tools/sync.py --notes
```

### 桌面小组件

这台 Mac 已构建 `macos/build/Omni Today.app`，可直接双击。换电脑或移动项目文件夹后，在安装了 Xcode 或 Command Line Tools 的 Mac 上重新构建。

```sh
./macos/build.sh --run
```

小组件采用 Study Ledger 的桌面面板方式，通过菜单栏日历图标管理。拖动日期可以移动位置，点图钉可以切换桌面和置顶。面板会显示今日计划数、时长、时间线、正在进行和下一项。点击「新建」或「打开日历」时，如本地网站未运行，面板会自动启动它。详见 [macOS 说明](macos/README.md)。

## 使用

进入「练习」，点击「导入题库 JSON」即可练习[包含 11 种题型的示例](public/apps/quiz/templates/all-types.zh.json)。本机账户的「我的题库」独立于练习备份。移除题库会保留历史记录和笔记，重新导入时沿用相同的题库 ID 和题号即可关联。

在制题页打开「题目模板」，可保存并复用默认题干、选项、答案、必填项和评分规则。将每道题加入题库后下载 JSON。考研等通用题库填写 `course.scope` 为 `general`，学校和学期可留空，考试年份 `course.year` 选填。

翻题自动保存草稿。选择单题提交可立即查看解析，结束本轮会统一提交草稿。简答、论述及无法自动确认的填空或计算答案可对照参考答案自评。数值默认精确比较，近似题需单独配置绝对或相对容差。

| 本机导航 | 内容 |
| --- | --- |
| [总览](http://127.0.0.1:4173/#/overview) | 由上至下依次为日程、重要邮件、学习记录和练习。选日期编辑计划，点击邮件标题打开 Outlook 中的原信。 |
| [日历](http://127.0.0.1:4173/#/calendar) | [Stylish-Calendar](https://github.com/Hatsuyuki017/Stylish-Calendar) 的日、周、月视图、热力图、统计、分类、配色与设置。 |
| [学习记录](http://127.0.0.1:4173/#/learning) | [Blog](http://127.0.0.1:4173/#/learning/blog) 支持 Markdown、公式预览、草稿自动保存、单篇导出及整库备份。[会议记录](http://127.0.0.1:4173/#/learning/conference) 从 [NeurIPS 2026](https://github.com/Hatsuyuki017/NeurIPS26) 私有副本读取中英文笔记和参会手册。 |
| [科研](http://127.0.0.1:4173/#/research) | 文献库、PDF 阅读与标注、阅读笔记、Markdown 文档、手写、Goodnotes 批注版和 Jupyter Notebook，按文献互相关联。 |
| [练习](http://127.0.0.1:4173/#/practice) | [Quizzz](https://github.com/Hatsuyuki017/Quizzz) 题库、公式和图形、自动保存草稿、统一交卷、错题集、笔记、统计、模板及备份。 |
| [自定义](http://127.0.0.1:4173/#/customize) | [配色](http://127.0.0.1:4173/#/palette) 在正式网页版提供 11 套 Deluxe 配色，开发和测试环境保留全部 242 套。[字体](http://127.0.0.1:4173/#/fonts) 提供简体中文和 English 各四套组合。日历、题库、Blog、会议笔记和手册均跟随 Omni，同一账户的其他窗口也会更新。 |
| [我的账户](http://127.0.0.1:4173/#/account) | 设置密码、登录、退出、添加本机成员，管理[个人主页](http://127.0.0.1:4173/#/profile)链接及个人 Outlook。保存链接后，可从导航上方的「个人主页」直接打开。 |

手机上横向滑动选项卡。网页字体按所选方案从 Google Fonts 加载，离线时使用本机候选字体。KaTeX、题库和题图随站点提供。

### 科研

「科研」把一篇文献作为入口：导入 PDF 或 BibTeX，在 Omni 中阅读、高亮和批注，把摘录插入阅读笔记（点击可跳回原文页），在 PDF 或手写页上书写，并从文献新建 Jupyter Notebook 复现结果。

本机资料保存在本机数据库和 `~/Library/Application Support/Omni/research/`。云端资料按登录账号加密存储，每个文件最多 16 MiB，每个账号的附件合计最多 32 MiB。本机和云端不会自动同步。在「科研 → 管理」下载整库备份，或在文献信息页下载单篇备份，然后登录目标账号，在「科研 → 管理 → 从备份恢复」中手动导入。导出的 ZIP 包含可直接读取的原件，请妥善保管。

Notebook 用浏览器沙箱中的 [Pyodide](https://pyodide.org/) 运行真实 Python，不在 Omni 服务进程中执行代码。本机版首次使用前可下载本地运行时（约 30 MB，含 NumPy、Pandas、Matplotlib），否则从 jsDelivr 加载：

```sh
python3 tools/fetch_pyodide.py
```

功能与限制见 [科研架构](docs/Research-Architecture.md)、[进度](docs/Research-Progress.md)、[测试](docs/Research-Testing.md) 和 [待实现清单](docs/Research-Roadmap.md)。

## 本机账户与邮件

1. 首次启动使用本机所有者 `jzshang`，没有预设密码。设置密码前，能访问此 Mac 回环地址的用户可以进入本机页面、读取日历和会议记录、设置首个密码。请在受信环境下完成首次设置。邮件接口和添加成员功能在此期间关闭。
2. 在[我的账户](http://127.0.0.1:4173/#/account)为所有者设置至少 12 个字符的密码。设置成功后自动回到总览。若已导入首批个人摘要，登录后可直接查看。账号没有远程密码找回服务，请使用密码管理器妥善保管。
3. 需要持续同步时，按 [Outlook 连接说明](docs/Outlook.md) 注册 Microsoft 公共客户端，在账户页填写应用程序 ID，按提示授权。Omni 用 Microsoft Graph 的委托读取权限筛选收件箱。总览可见时，服务约每 15 分钟更新一次，也能手动刷新。本机快照不自动更新，成功连接后由实时摘要替换。
4. 所有者可以创建成员。每位成员有独立的练习、笔记、日历、外观和邮箱。只有所有者可读取私有会议归档并更新桌面小组件。退出网页不会隐藏 Mac 桌面的所有者日程。

## 数据与迁移

- 本机日历与原 Study Ledger 应用共用 `~/Library/Application Support/Study Ledger/ledger.json`。首次保存才会创建文件。Omni 会检查写入版本并原子替换，组件只读。遇到并发修改提示，先导出正在编辑的记录，再刷新核对。避免同时在旧桌面应用和网页编辑。
- 以前用 GitHub Pages 或其他地址的日历时，请在原站「设置」中导出 JSON，再到 Omni 的日历「设置」中导入。刷题进度可通过两边的「备份与设置」迁移。导入前先备份目标站已有的记录。
- `~/Library/Application Support/Omni/omni.sqlite3` 包含账户、会话、外观、练习和 Blog。第一次使用时，所有者浏览器里已有的 Quizzz 和 Blog 数据按键迁入数据库。已有数据库记录优先。原版手册中的勾选仍由本机浏览器保存。旧浏览器或其他站点的数据请使用导出和导入功能迁移。
- 所有者的外观写入 `~/Library/Application Support/Study Ledger/omni-appearance.json`。小组件每 1.5 秒检查一次，找不到对应字体时使用本机候选字体。切换外观不会写入原日历。成员账簿位于 `~/Library/Application Support/Omni/<成员 ID>/ledger.json`。
- 邮件摘要及授权文件保存在本机 `Omni/mail/`，不在公开目录内。使用同一 macOS 用户权限运行的程序仍可读取数据。备份前请停止服务，并保护好包含个人信息的文件。
- 私有会议项目留在 `.upstream/NeurIPS26/`，已排除出 Git 和公开文件目录。要使用纯静态托管，只提供 `public/`。纯静态站点仅作为预览，数据保存在浏览器，无账户、邮件和 Mac 同步功能，会议记录保留私有仓库链接。不要把项目根目录或本机日历接口公开到网络。

### 数据库与 Cloudflare

本机 SQLite 表定义在 [omni_db.py](omni_db.py)。`accounts` 保存用户名、随机盐和 PBKDF2-HMAC-SHA256 密码摘要，`sessions` 只存储随机会话标识的摘要和七天有效期，修改密码会使原会话失效。`documents` 按用户 ID 与键名存储版本化 JSON，练习和 Blog 按版本提交，冲突时应先备份再刷新。

[Cloudflare 上线设计](docs/Cloudflare.md) 和 [D1 目标结构](docs/cloudflare-d1.sql) 给出了 Access 身份映射、Workers 路由、D1 和 R2 的数据分工、迁移与回滚方案。这是备用设计。当前云端服务使用 Quiz Ledger 所在的 Render 实例和 SQLite。

## 维护与测试

`tools/sync.py` 的 `REVISIONS` 固定日历、题库和私有会议记录的来源版本。运行 `python3 tools/sync.py` 可从日历和题库两个公开来源重新生成网页副本、集成改动和题量索引。升级时先更新对应的本机检出和版本号，核对集成改动后再运行。刷题模块由本仓库维护。同步 Quizzz 时仅刷新内置题库、第三方依赖与许可，保留本地编辑器、作答逻辑及账号接入。其他应用的上游副本仍可能被覆盖。Quizzz 的许可和字体许可随副本保留。

```sh
python3 -m unittest discover -s tests
./macos/build.sh --test
node --test tests/quiz-*.test.mjs
node --test --test-concurrency=1 tests/accounts.cjs tests/appearance.cjs tests/calendar.cjs tests/omni.cjs tests/quiz-*.cjs
node --test tests/research-bibtex.test.mjs
node --test --test-concurrency=1 tests/research.cjs
```

浏览器测试需要 Node.js、Playwright 和 Google Chrome，使用临时账簿与独立浏览器环境。完整的练习草稿测试需要 linkedom，Notebook 测试需要下载本地 Pyodide，步骤见[测试说明](docs/Research-Testing.md)。网页日常运行不依赖这些测试工具。
