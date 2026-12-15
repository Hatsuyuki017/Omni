<h1 align="center">
  <a href="https://omnii.dev/"><img src="public/icon.svg" alt="Omni" width="62" valign="middle" /></a> Omni
</h1>

<p align="center"><strong>把日程、练习、阅读笔记与实验进度放在同一个工作区。</strong></p>

<h3 align="center"><a href="https://omnii.dev/">访问 Omni 官网 · omnii.dev ↗</a></h3>

<p align="center">
  <a href="https://github.com/Hatsuyuki017/Omni/releases/tag/v1.3.1"><img alt="Omni 1.3.1" src="https://img.shields.io/badge/Omni-1.3.1-006853?style=flat" /></a>
  <img alt="macOS 13+" src="https://img.shields.io/badge/macOS-13%2B-164445?style=flat" />
  <img alt="Apple 芯片与 Intel" src="https://img.shields.io/badge/Apple_Silicon_%2B_Intel-325e5b?style=flat" />
  <a href="https://github.com/Hatsuyuki017/Omni/releases"><img alt="GitHub 下载量" src="https://img.shields.io/github/downloads/Hatsuyuki017/Omni/total?color=006853&amp;label=Downloads" /></a>
</p>

<p align="center">
  <strong><a href="https://omnii.dev/download">下载 Omni for Mac</a></strong>　·　
  <a href="https://omnii.dev/omni/">打开网页版</a>　·　
  <a href="#install">首次安装</a>　·　
  <a href="#demos">功能演示</a>　·　
  <a href="https://github.com/Hatsuyuki017/Omni/releases/tag/v1.3.1">更新说明</a>
</p>

<p align="center"><a href="docs/demos/overview-mac.webp"><img src="docs/demos/overview-mac.webp" width="100%" alt="Omni 的今日总览。左边切换功能，右边选择日期查看学习安排、最近笔记和本轮练习。" /></a></p>

<a id="install"></a>
## 首次安装

**macOS 13 或更新版本** · [下载 DMG](https://github.com/Hatsuyuki017/Omni/releases/download/v1.3.1/Omni-macOS-universal.dmg) · [下载 ZIP](https://github.com/Hatsuyuki017/Omni/releases/download/v1.3.1/Omni-macOS-universal.zip) · [SHA-256 校验文件](https://github.com/Hatsuyuki017/Omni/releases/download/v1.3.1/SHA256SUMS.txt)

两个安装包任选其一。Omni Today 已并入 Omni，安装一个 App 就能使用主窗口和今日面板。1.3.1 使用临时签名，尚未取得 Apple 公证。

1. **校验文件。** 如果安装包在「下载」，在终端运行 `cd ~/Downloads && shasum -a 256 Omni-macOS-universal.dmg`。下载 ZIP 时把扩展名换成 `.zip`。与校验文件的同名记录逐位比对。
2. **安装。** 打开 DMG 或解压 ZIP，将 Omni.app 拖入「应用程序」，从那里双击打开。能正常启动就可以开始使用。
3. **首次打开被拦截时。** 仅当提示无法验证开发者或 Apple 无法验证是否含恶意软件，且已核对来源并信任此版本时，关闭提示。在「系统设置 → 隐私与安全性」底部找到 Omni，点「仍要打开」，验证身份并确认「打开」。按钮通常在尝试打开后一小时内可见。

> **校验不符、文件已损坏或出现恶意软件警告时，请停止安装。** 不要关闭系统安全防护。参阅 [Apple 的安全说明](https://support.apple.com/zh-cn/102445) 和 [完整安装指南](https://omnii.dev/download#install)。使用旧版本请查看 [1.3.0 的独立校验文件和安装步骤](https://github.com/Hatsuyuki017/Omni/releases/tag/v1.3.0)。

**第一次试用**　打开「题库」选一门课，做一道题，在解析旁写下笔记。按 **⌘N** 安排明天的复习，按 **⇧⌘T** 查看今天剩下的安排。

| 工作区 | 适合做什么 | 资料保存在哪里 |
| --- | --- | --- |
| 离线空间 | 直接使用内置题库、学习日历、随笔与会议笔记 | 当前 Mac 用户的独立存档 |
| Omni 云端 | 跨设备练习、投稿、科研和实验监控 | 登录后的云端账户。可沿用 Quiz 账号 |
| 本机 Omni | 使用已有的本机日历与科研资料，连接本机实验 | 本机服务的数据目录。启动服务需要 Python 3.9+ |

切换工作区不会自动上传、合并或覆盖数据。云端访客请先登录再长期保存日历和文章。今日面板若选「本机所有者」，退出云端后仍会显示本机日程和实验名称，共享屏幕前可按 ⇧⌘T 隐藏。

<a id="demos"></a>
## 功能演示

[从今天开始](#start) · [从选课到复盘](#practice) · [随笔与会议](#writing) · [科研工作区](#research) · [实验与设备](#experiments) · [账户、外观与数据](#preferences)

以下 40 段循环演示取自 Mac 版和网页版，使用模拟账户和资料。点图可以放大，图旁也有完整的操作步骤。各工作区的可用功能以实际入口为准。

<a id="start"></a>
### 从今天开始

<table>
<tr>
  <td width="38%"><h4>首次使用</h4><p>第一次打开会看到三步指引。可点「跳过」，也可以直接开始操作。想再看一遍，选「帮助 → 首次使用指南」。</p></td>
  <td width="62%"><a href="docs/demos/first-run.webp"><img width="100%" src="docs/demos/first-run.webp" alt="认识三个工作区 → 安排第一次学习 → 按 ⌘K 查找功能 → 查看当前页面的提示" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>切换工作区</h4><p>从左上角选择离线、云端或本机 Omni。离线可直接练习，科研与实验请切到云端登录或启动本机服务。切换不会搬移数据。</p></td>
  <td width="62%"><a href="docs/demos/spaces.webp"><img width="100%" src="docs/demos/spaces.webp" alt="打开离线空间 → 查看工作区说明 → 选择云端并登录" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>今日总览</h4><p>点一周中的日期切换计划。点日程修改安排，点最近的随笔继续阅读。选「今天」回到当前日期。</p></td>
  <td width="62%"><a href="docs/demos/overview.webp"><img width="100%" src="docs/demos/overview.webp" alt="查看安排与最近记录 → 切换日期 → 回到今天" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>学习日历</h4><p>按 ⌘N 选择事项、类别和起止时间，保存后去日历核对。已有日程也可从总览打开修改。</p></td>
  <td width="62%"><a href="docs/demos/calendar.webp"><img width="100%" src="docs/demos/calendar.webp" alt="从总览开始 → 按 ⌘N 填写日程 → 打开日历核对时段 → 回到总览查看安排" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>今日面板</h4><p>按 ⇧⌘T 或点菜单栏的圆环图标。拖动日期移动面板，点图钉切换置顶，左下角切换数据源。菜单栏可开启日程提醒、登录 Mac 时启动或仅启动本机面板。</p></td>
  <td width="62%"><a href="docs/demos/today.webp"><img width="100%" src="docs/demos/today.webp" alt="核对当前与下一项安排 → 查看运行进度与剩余时间 → 切换本机面板外观" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>快速跳转与专注模式</h4><p>按 ⌘K 输入页面名，回车打开。用 ⌘F 查找页内文字，按 ⇧⌘F 收起或恢复侧栏与工具栏。</p></td>
  <td width="62%"><a href="docs/demos/navigate.webp"><img width="100%" src="docs/demos/navigate.webp" alt="从总览按 ⌘K → 输入名称并回车 → 回到常规布局 → 用 ⇧⌘F 切换专注模式" /></a></td>
</tr>
</table>

<a id="practice"></a>
### 从选课到复盘

<table>
<tr>
  <td width="38%"><h4>题库与组卷</h4><p>打开「题库」，选课程、题型和题量后开始。Mac 离线内置 5 门课程，共 919 题。</p></td>
  <td width="62%"><a href="docs/demos/courses.webp"><img width="100%" src="docs/demos/courses.webp" alt="进入题库 → 选择课程和本轮范围 → 开始第一题" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>搜题</h4><p>在有「搜题」入口的工作区先选课程，再输入关键词按回车。点结果旁的练习按钮直接作答。</p></td>
  <td width="62%"><a href="docs/demos/search.webp"><img width="100%" src="docs/demos/search.webp" alt="打开练习中的搜题页 → 输入关键词 → 回车查看匹配题目 → 进入单题练习" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>本轮练习与笔记</h4><p>选择答案并提交，核对解析，在题目下方补充自己的解题思路。离开后从「本轮练习」继续。</p></td>
  <td width="62%"><a href="docs/demos/quiz.webp"><img width="100%" src="docs/demos/quiz.webp" alt="阅读题干 → 选择并提交答案 → 对照答案和笔记 → 继续下一题" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>错题集</h4><p>选一门课，点错题行回看上次作答和正确答案。重新练习前，先看看自己记下的易错点。</p></td>
  <td width="62%"><a href="docs/demos/wrong.webp"><img width="100%" src="docs/demos/wrong.webp" alt="选择有错题的课程 → 打开错题列表 → 核对答案与笔记" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>学习统计</h4><p>提交几道题后，打开「学习统计」。比较各科完成量与正确率，再回到错题集选下一轮要复习的课程。</p></td>
  <td width="62%"><a href="docs/demos/stats.webp"><img width="100%" src="docs/demos/stats.webp" alt="看已做题数 → 比较各科练习情况 → 找到需要复习的课程" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>作答记录</h4><p>选课程后在按题汇总和逐次作答之间切换。点一条记录查看当时的答案。</p></td>
  <td width="62%"><a href="docs/demos/history.webp"><img width="100%" src="docs/demos/history.webp" alt="按题汇总 → 切换到逐次作答 → 打开一道题的详情" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>排行榜</h4><p>在云端练习中打开「排行榜」。可切换题库正确率和全站刷题量，在此页或账户中检查参榜状态。</p></td>
  <td width="62%"><a href="docs/demos/rankings.webp"><img width="100%" src="docs/demos/rankings.webp" alt="阅读参榜说明 → 查看题库正确率 → 切换到全站刷题量" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>题目反馈</h4><p>云端登录后，在题目下方点「纠错与举报」，选择类别并附上依据。提交后在「我的账户」查看处理状态。</p></td>
  <td width="62%"><a href="docs/demos/feedback.webp"><img width="100%" src="docs/demos/feedback.webp" alt="打开题目下方的反馈入口 → 填写具体问题 → 在账户页查看状态" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>制作题目模板</h4><p>打开「编辑题目模板」，选择示例题型，改写题干、选项与答案。逐题点「加入题库」，关闭前下载 JSON。常用格式可以保存为模板。</p></td>
  <td width="62%"><a href="docs/demos/templates.webp"><img width="100%" src="docs/demos/templates.webp" alt="进入制题页 → 选择题型示例 → 编辑题干和答案 → 加入题库并下载 JSON" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>离线题库导入</h4><p>在离线空间按 ⌘O 选择符合模板的 JSON。查看校验结果，点「加入本机题库」，回到课程列表开始练习。</p></td>
  <td width="62%"><a href="docs/demos/local-banks.webp"><img width="100%" src="docs/demos/local-banks.webp" alt="打开导入题库 → 选择 JSON 并校验 → 查看新增的课程" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>私有题库与投稿</h4><p>登录后选择 JSON 文件，校验通过再保存到私有题库。确认有权公开分享时，在「我的私有题库」提交审核并查看反馈。</p></td>
  <td width="62%"><a href="docs/demos/publish.webp"><img width="100%" src="docs/demos/publish.webp" alt="选择题库文件 → 核对校验结果 → 在账户中管理私有题库" /></a></td>
</tr>
</table>

<a id="writing"></a>
### 随笔与会议

<table>
<tr>
  <td width="38%"><h4>学习随笔</h4><p>按 ⇧⌘N 写随笔，填写标题与正文，支持 Markdown 和数学公式。保存后可在新窗口阅读，或从文内菜单下载 Markdown。</p></td>
  <td width="62%"><a href="docs/demos/blog.webp"><img width="100%" src="docs/demos/blog.webp" alt="从总览开始写随笔 → 输入标题、正文和公式 → 保存后阅读排版结果" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>会议笔记</h4><p>进入「会议笔记」新建记录。用标题写明会议主题，在正文中分条记录结论和待办，保存后从总览重新打开。</p></td>
  <td width="62%"><a href="docs/demos/conference.webp"><img width="100%" src="docs/demos/conference.webp" alt="写下会议主题与结论 → 回看保存的笔记 → 从总览找回最近记录" /></a></td>
</tr>
</table>

<a id="research"></a>
### 科研工作区

<table>
<tr>
  <td width="38%"><h4>科研总览</h4><p>在云端登录或进入本机 Omni，打开「科研」。顶部标签可以在文献、阅读笔记、手写本、Notebook 和实验间切换。</p></td>
  <td width="62%"><a href="docs/demos/research.webp"><img width="100%" src="docs/demos/research.webp" alt="核对科研库概况 → 进入文献库 → 切到阅读笔记" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>文献库与导入</h4><p>在文献库选择导入 PDF 或 BibTeX，打开文献卡片核对标题、作者和 DOI。在详情页管理附件并补充阅读笔记。</p></td>
  <td width="62%"><a href="docs/demos/library.webp"><img width="100%" src="docs/demos/library.webp" alt="选择导入 PDF → 查看新文献卡片 → 核对文献信息" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>项目与文件夹</h4><p>在文献库进入项目，创建文件夹。可关联已有文献和笔记，把同一课题的文件集中在一起。</p></td>
  <td width="62%"><a href="docs/demos/folders.webp"><img width="100%" src="docs/demos/folders.webp" alt="进入项目 → 填写文件夹名称 → 打开新建的文件夹" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>跨资料搜索</h4><p>在科研顶部搜索框输入关键词或 DOI 并回车，点结果回到原文。资料有变动时，可在「管理」重建索引。</p></td>
  <td width="62%"><a href="docs/demos/research-search.webp"><img width="100%" src="docs/demos/research-search.webp" alt="从科研项目开始 → 输入关键词 → 查看匹配的文献" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>PDF 阅读与批注</h4><p>从文献详情打开 PDF。输入页码并回车跳转，选中文字做高亮或下划线，右侧可对照阅读笔记。</p></td>
  <td width="62%"><a href="docs/demos/pdf.webp"><img width="100%" src="docs/demos/pdf.webp" alt="从文献进入阅读器 → 查看 PDF 与笔记栏 → 输入页码跳到第 7 页" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>阅读笔记</h4><p>在文献的笔记页创建精读、组会或复现记录。同一文献可以关联多篇笔记，在「阅读笔记」中重新找到它们。</p></td>
  <td width="62%"><a href="docs/demos/reading.webp"><img width="100%" src="docs/demos/reading.webp" alt="找到文献笔记 → 查看文献关联的笔记 → 打开并继续编辑" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>Markdown 文档</h4><p>新建或导入 Markdown 文档。用标题生成大纲，在编辑区写内容，在预览中检查公式与排版。</p></td>
  <td width="62%"><a href="docs/demos/markdown.webp"><img width="100%" src="docs/demos/markdown.webp" alt="从科研总览打开文档 → 选择 Markdown 文档 → 对照大纲、原文与预览" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>手写笔记</h4><p>在「手写笔记」新建手写本或导入 PDF。选择封面与内页，点工具栏选笔、颜色或橡皮，左侧缩略图可换页。</p></td>
  <td width="62%"><a href="docs/demos/ink.webp"><img width="100%" src="docs/demos/ink.webp" alt="选择新建手写本 → 选择封面和纸张 → 打开新手写本 → 用笔画出变化趋势" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>Jupyter Notebook</h4><p>新建 Notebook 或导入 .ipynb，输入 Python 代码，点「运行」或「全部运行」。首次启动内核需要加载资源，仅运行可信代码。</p></td>
  <td width="62%"><a href="docs/demos/notebook.webp"><img width="100%" src="docs/demos/notebook.webp" alt="打开 Notebook 列表 → 输入代码并运行 → 检查输出和保存状态" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>科研备份与恢复</h4><p>打开「科研 → 管理」，下载整库 ZIP，到目标工作区选择「从备份恢复」。这里也能管理阅读模板、回收站和搜索索引。</p></td>
  <td width="62%"><a href="docs/demos/manage.webp"><img width="100%" src="docs/demos/manage.webp" alt="打开科研总览 → 核对空间用量和模板 → 找到备份与恢复入口" /></a></td>
</tr>
</table>

<a id="experiments"></a>
### 实验与设备

<table>
<tr>
  <td width="38%"><h4>接入实验设备</h4><p>点「添加设备」，输入名称并选择环境。妥善保存只显示一次的令牌，按下方 Agent 说明登录。每台设备使用独立令牌。</p></td>
  <td width="62%"><a href="docs/demos/device.webp"><img width="100%" src="docs/demos/device.webp" alt="打开实验监控 → 输入名称并选择环境 → 查看已接入的设备" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>进度与日志</h4><p>用 Agent 启动任务或接入已有进程，在运行列表展开一项，检查进度、指标和日志。未上报总量时只显示已知状态。</p></td>
  <td width="62%"><a href="docs/demos/runs.webp"><img width="100%" src="docs/demos/runs.webp" alt="打开运行列表 → 展开查看指标和日志 → 检查运行设备" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>设备计费</h4><p>在「设备」中打开计费设置，填写小时费率、预算和计费时间。费用按实例估算，设备断线后仍可能继续计费。</p></td>
  <td width="62%"><a href="docs/demos/billing.webp"><img width="100%" src="docs/demos/billing.webp" alt="选择需要跟踪的设备 → 设置费率、预算与时段" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>实验对比与导出</h4><p>在「实验」列表勾选两次运行，打开「对比」核对指标。点击「导出 LaTeX」保存表格。</p></td>
  <td width="62%"><a href="docs/demos/compare.webp"><img width="100%" src="docs/demos/compare.webp" alt="找到两次运行 → 勾选要比较的记录 → 比较指标并导出表格" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>关联科研资料</h4><p>展开实验记录，选「关联科研资料」并勾选项目或文献。回到对应资料页，打开「关联实验」筛选相关记录。</p></td>
  <td width="62%"><a href="docs/demos/link.webp"><img width="100%" src="docs/demos/link.webp" alt="展开一条运行记录 → 选择项目并保存 → 打开关联的科研资料 → 从项目筛选实验" /></a></td>
</tr>
</table>

**在实验机上接入 Agent**　先在「实验监控 → 添加设备」创建令牌。在训练所用的 Python 环境执行下列命令，登录时粘贴令牌，将最后一行的脚本名换成自己的文件。

```sh
python3 -m pip install "https://github.com/Hatsuyuki017/Omni/releases/download/v1.2.0/omni_agent-0.1.0-py3-none-any.whl"
omni login --url https://omnii.dev
omni run --project Demo --name Baseline -- python train.py
```

需要避免收集命令参数和终端输出时使用 `omni run --no-log`。接入已有进程、在 Python 中记录指标或设置只读镜像，见 [Agent 与 Python SDK](agent/README.md) 和 [实验监控手册](docs/Experiments.md)。

<a id="preferences"></a>
### 账户、外观与数据

<table>
<tr>
  <td width="38%"><h4>登录与同步</h4><p>点击左下角「登录 Omni 云端」，使用原有 Quiz 账号。通过「我的账户」管理个人资料、练习同步和安全设置。访客的云端日历与文章只在当前页面保留。</p></td>
  <td width="62%"><a href="docs/demos/account.webp"><img width="100%" src="docs/demos/account.webp" alt="登录或注册 → 查看账户资料 → 核对练习同步与安全设置" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>个人主页</h4><p>登录后从「我的账户」填写完整的 https 网址并保存。下次点「个人主页」即可打开，地址也可在账户中修改。</p></td>
  <td width="62%"><a href="docs/demos/homepage.webp"><img width="100%" src="docs/demos/homepage.webp" alt="找到个人主页设置 → 打开主页表单 → 填写地址后保存" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>Outlook 摘要</h4><p>在「我的账户」查看站点配置。已启用时点「绑定 Outlook」，确认只读授权后从总览查看摘要。仅站点管理员能配置服务，个人用户可在账户中断开连接。</p></td>
  <td width="62%"><a href="docs/demos/outlook.webp"><img width="100%" src="docs/demos/outlook.webp" alt="打开账户页面 → 检查 Outlook 服务状态 → 管理员可展开配置说明" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>配色与图标</h4><p>打开「配色」点选色卡。菜单栏始终保留单色圆环与圆点，窗口和侧栏图标会随配色变化。</p></td>
  <td width="62%"><a href="docs/demos/palette.webp"><img width="100%" src="docs/demos/palette.webp" alt="浏览配色库 → 选择新配色 → 回到总览检查效果" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>字体与语言</h4><p>在「字体」里为当前语言选字体。点右上角更多菜单切换中英文，随时可以切回。</p></td>
  <td width="62%"><a href="docs/demos/fonts.webp"><img width="100%" src="docs/demos/fonts.webp" alt="预览字体样张 → 选择新字体 → 切换到英语 → 回到简体中文" /></a></td>
</tr>
<tr>
  <td width="38%"><h4>离线备份与迁移</h4><p>按 ⌘, 打开「备份与设置」导出练习。要保存全部离线数据，请选「文件 → 导出完整离线备份」。从完整备份恢复会替换当前离线空间，请先保留副本。</p></td>
  <td width="62%"><a href="docs/demos/backup.webp"><img width="100%" src="docs/demos/backup.webp" alt="确认当前工作区 → 按 ⌘, 打开备份与设置 → 导出练习记录" /></a></td>
</tr>
</table>

## 更多资料

[使用与开发说明](README.development.md) · [科研工作区](docs/Research-Architecture.md) · [账户与数据](docs/Shared-Account.md) · [实验 Agent](agent/README.md) · [报告问题](https://github.com/Hatsuyuki017/Omni/issues)

本仓库保留公开的 Web、Agent 及较早的桌面组件代码。GitHub 自动生成的 Source code 压缩包不含当前 Mac 版的完整构建源码。安装请使用 Releases 中的 DMG 或 ZIP。
