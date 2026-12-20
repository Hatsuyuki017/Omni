# Omni 科研模块缺陷修复记录（2026-12-14）

[返回 Omni](../README.md) · [回归测试](Research-Regression-Testing.md) · [最新验收](Research-Acceptance-Latest.md) · [原验收报告](Research-Acceptance-2026-12-14.md)

本轮依据[原验收报告](Research-Acceptance-2026-12-14.md)修复 9 项缺陷，并完成 3 项扩展。开发在独立分支 `claude/research-fixes` 上进行：

- Omni 基线 `4d27706`，修复后为 `bd5a3dd`。
- Quiz 基线 `6cf5d60`，修复后为 `b7cad1a`。

两个分支都没有推送，也没有发布。

## 状态说明

| 状态 | 含义 |
| --- | --- |
| 本机验证通过 | 本机版（`server.py`）的单元测试和浏览器测试通过。 |
| 云端集成验证通过 | 用本分支构建的 Quiz 宿主在本机临时进程中运行，云端单元测试和真实浏览器测试通过，Quiz 完整 CI 通过。 |
| 正式版验证通过 | 已发布到 https://account.hatsuyuki.app/omni/ 并在线复验。本轮没有任何一项达到这一状态。 |
| 等待外部条件 | 需要发布授权、真机或第三方应用才能继续验证。 |
| 当前不支持 | 现有条件下无法实现。 |

所有缺陷目前都是「云端集成验证通过」。线上复验处于「等待外部条件」，需要用户授权发布。

## 总表

| 编号 | 级别 | 问题 | 状态 | Omni 提交 |
| --- | --- | --- | --- | --- |
| P0-1 | 严重 | 多窗口自动保存覆盖笔记 | 云端集成验证通过 | 38f536a |
| P0-2 | 严重 | 云端科研按钮触发练习模块（多下载备份、翻题） | 云端集成验证通过 | f950d4d + Quiz 8202e49 |
| P0-3 | 严重 | BibTeX 合并不同 DOI 的同名论文 | 云端集成验证通过 | 1d1eb69 |
| P0-4 | 严重 | Notebook 运行中刷新丢失输出 | 云端集成验证通过 | 8ede990, 88adf55 |
| P0-5 | 严重 | `.ipynb` 附件往返丢失 | 云端集成验证通过 | 8ede990 |
| P1-1 | 重要 | 全局搜索失效 | 云端集成验证通过 | 1d1eb69 |
| P1-2 | 重要 | PDF 分屏选不到关联的 Markdown | 云端集成验证通过 | c7a66dc |
| P1-3 | 重要 | PDF 阅读器全面检查（含练习三种状态） | 云端集成验证通过 | c7a66dc + P0-2 |
| P1-4 | 重要 | 上传失败留下空文献 | 云端集成验证通过 | 1d1eb69 |
| P2-1 | 扩展 | 可扩展存储 | 云端集成验证通过（S3/R2 未接入） | 824f2a9 + Quiz c5cf51b |
| P2-2 | 扩展 | Goodnotes 与手写 | 部分：Omni 手写与批注版 PDF 云端集成验证通过；iPad/Pencil 等待外部条件（实机）；`.goodnotes` 原生编辑当前不支持 | fabb145 |
| P2-3 | 扩展 | Notebook 稳定性 | 云端集成验证通过 | 8ede990 |

## 逐项记录

### P0-1 多窗口自动保存覆盖笔记

- **根因**：
  - `autosaver.reload()` 只取回新版本并清除冲突标记，没有丢弃尚未保存的 `pending`，也没有取消计时器和进行中的保存。
  - 用户点了「载入新版本」后，旧窗口里被放弃的修改会以新版本号再次保存，把另一个窗口的内容覆盖掉。
  - 草稿只按条目保存，不区分账号。
  - 笔迹冲突时只能整页二选一。
- **文件**：
  - `public/research/api.js`：重写 autosaver，草稿按账号区分。
  - `public/research/editor.js`：冲突栏提供「另存为副本 / 载入新版本 / 用本页覆盖」三个按钮；旧草稿有单独提示；修正了笔记搜索。
  - `public/research/ink.js`：新增 `mergeStrokes` 和 `resolveInkConflict`。
  - `public/research/reader.js`：PDF 笔迹冲突时自动合并。
- **复现步骤**：
  1. 在 A、B 两个窗口打开同一份笔记。
  2. A 输入并保存。
  3. B 输入后出现冲突提示，点「载入新版本」。
  4. 旧代码会在约 1 秒后把 B 被放弃的内容保存回去，A 的内容丢失。
- **修复**：
  - autosaver 增加 `epoch`、`owner`、`stopped` 状态。
  - `discard()`、`reload()`、`overwrite()` 都会先等进行中的保存结束，然后丢弃旧修改。
  - 冲突期间继续输入不会发出请求。
  - 账号变化后停止保存，并保留草稿。
  - 覆盖或另存副本必须由用户明确选择。
  - 笔迹按笔画 ID 做三方合并。
- **测试**：
  - `tests/research-autosave.test.mjs` 8 项：修复前 7 项失败，核心断言为「reload 后仍为 dirty」。
  - `tests/research-conflict.cjs` 3 项：修复前「放弃旧稿后仍发生保存」。
  - 云端全流程测试的第 09 步：双窗口编辑后，服务器正文不含旧窗口内容。
- **本机 / 云端 / 正式版**：通过 / 通过 / 等待发布授权。
- **剩余限制**：Markdown 正文冲突只能整篇三选一，不做逐行合并。

### P0-2 云端科研按钮触发练习模块

- **根因**：
  - 本机版用 iframe 嵌入练习，云端两个模块共用一个 document。
  - 练习模块在 document 上委托处理所有 `[data-act]`，因此科研的 `export`、`copy`、`next`、`prev` 也被它执行。
  - 结果是多下载一个 `quiz-ledger-backup-*.json`，PDF 翻页会让题目翻页，控制台报 `Cannot read properties of null (reading 'index')`。
- **文件**：
  - Omni `public/research/ui.js`、`index.js`：科研根节点、对话框、提示和文件选择都标记 `data-scope="research"`，并阻止 `[data-act]` 点击继续冒泡。
  - Quiz `js/app.js`：新增 `foreign(node)` 守卫，用于点击、输入、change、预览和键盘处理。
- **复现步骤**：
  1. 在云端开始一轮练习。
  2. 打开科研里的 PDF，点「下一页」，或导出 Markdown。
- **修复**：双向隔离。只更新 Omni 资源而不改 Quiz，也能通过全部用例。
- **测试**：Quiz `tests/browser/research.e2e.mjs`，共 5 项：
  - 3 种导出各只产生 1 个文件。
  - 练习处于未开始、进行中、暂停三种状态时，PDF 翻页都不改变练习快照。
  - 练习快捷键仍然可用。
  - 修复前 4 项失败。
- **本机 / 云端 / 正式版**：本机不受影响 / 通过 / 等待发布授权。

### P0-3 BibTeX 合并不同 DOI 的同名论文

- **根因**：DOI 不同时仍继续比较标题，相似度超过 0.92 就静默合并到第一个命中。
- **文件**：`public/research/bibtex.js`、`library.js`、`research.css`。
- **修复**：
  - 判重规则：
    - DOI 或 arXiv 编号相同：确定重复。
    - DOI 或 arXiv 编号不同：不同论文。
    - 只靠标题或「预印本对正式版」：疑似重复。
  - 新增查重审阅对话框：
    - 左右对比两边元数据，不同字段高亮。
    - 每条可选「保留两条 / 合并 / 跳过」，支持批量操作。
    - 取消时整个导入不做改动。
  - 合并只补空白字段，论文 ID 和所有子项不变。
- **测试**：
  - `research-bibtex.test.mjs` 6 项。
  - `research-library.cjs` 中的 BibTeX 用例。
  - 云端全流程测试第 03 步。修复前云端全流程测试就在这一步失败。
- **本机 / 云端 / 正式版**：通过 / 通过 / 等待发布授权。
- **剩余限制**：升级不会回头拆开已经被错误合并的旧数据，需要用户从历史版本或备份中手动恢复。

### P0-4 Notebook 运行中刷新丢失输出

- **根因**：
  - 输出只在单元格结束时保存一次，运行中的头部状态仍显示「已保存」。
  - 第一次运行时 `plt.show()` 尚未接管，图要到单元格结束才显示。
  - 退出登录时不等待科研模块保存。
- **文件**：
  - `public/research/notebook.js`
  - `public/research/kernel-worker.js`
  - `public/omni.js`、`public/session.js`：退出登录前等待科研保存完成。
- **修复**：
  - 运行中节流保存：图像约 2 秒一次，文本约 10 秒一次，单元格结束时立即保存。
  - 头部状态区分「运行中 · 已显示的输出已保存 / 尚未保存」。
  - 运行被刷新切断的单元格标记为「运行已中断」。
  - 页面有未确认的输出时，刷新会弹出提示。
  - Matplotlib 后端 `module://_omni_mpl` 让图立即显示。
- **测试**：
  - `tests/research-notebook.cjs` 第 1 项，使用真实 Pyodide，覆盖刷新、切页、退出登录、正常完成四种情况。
  - 云端全流程测试第 17-19 步：运行中刷新后图仍在，单元格标为已中断。
  - 修复前 0/3 通过。
- **本机 / 云端 / 正式版**：通过 / 通过 / 等待发布授权。
- **剩余限制**：
  - 刷新瞬间尚未确认的最后一小段输出无法保证保存，界面会如实提示。
  - 每次增量保存都会产生一条修订，长时间运行会挤掉较早的历史（上限 40 条）。

### P0-5 `.ipynb` 附件往返丢失

- **根因**：
  - `parseNotebook` 只挑选少数字段重建单元格，`attachments` 和未知字段都被丢掉。
  - 导出时整体覆盖 `metadata.omni`。
- **文件**：`public/research/notebook.js`。
- **修复**：
  - 导入时保留所有字段。
  - 导出时按 nbformat 规范去掉不允许的字段，并与原有 metadata 合并。
  - 附件中的 png、jpeg、gif、webp 图片经 base64 校验后渲染；SVG 和 HTML 附件不渲染。
- **测试**：
  - `tests/test_ipynb_roundtrip.py` 5 项，设置 `OMNI_REQUIRE_NBFORMAT=1` 时用 nbformat 校验。
  - `research-notebook.cjs` 第 2 项。
  - 云端全流程测试：导出的 `.ipynb` 附件逐字节一致。
- **本机 / 云端 / 正式版**：通过 / 通过 / 等待发布授权。

### P1-1 全局搜索

- **根因**：
  - 云端路由参数被编码了两次。
  - Notebook 的索引读的是 `body.cells`，实际数据在 `body.notebook.cells`。
  - 多个词被当成一个短语匹配。
  - 索引里没有 `arXiv:` 前缀形式和 citekey。
- **文件**：`cloud/workspace.js`、`public/research/index.js`、`omni_research.py`、`cloud/research/research_backend.py`。
- **修复**：
  - 路由参数只解码一次。
  - 查询逐词 AND，引号内视为短语；不少于 3 个字符的词走 FTS5 trigram，更短的走转义后的 LIKE。
  - 补充 Notebook 源码、arXiv 和 citekey 的索引。
  - schema 2 迁移重建索引，可重复执行。
- **测试**：
  - `test_global_search_regressions`、`test_schema_2_rebuilds_the_search_index_once`。
  - 云端的 `ResearchSearchAndUpgradeTests`。
  - 浏览器测试「global search」。
  - 云端全流程测试第 02 步：中文、DOI、多词。
- **本机 / 云端 / 正式版**：通过 / 通过 / 等待发布授权。
- **剩余限制**：PDF 正文没有进入全文索引，只有 PDF 阅读器内的页内搜索。

### P1-2 PDF 分屏选不到关联的 Markdown

- **根因**：分屏选择器只列出 `kind = note` 的子条目，通过链接关联的 Markdown 文档（`kind = doc`）不在列表中。
- **文件**：`public/research/api.js`（`paperNotes`）、`reader.js`、`editor.js`、`library.js`。
- **修复**：
  - 选择器分组列出笔记和关联文档。
  - 切换文档前先保存当前文档。
  - 摘录写入所选文档。
- **测试**：
  - `tests/research-reader.cjs` 第 1 项。修复前选择器只显示「还没有笔记」。
  - 云端全流程测试第 11、07 步。
- **本机 / 云端 / 正式版**：通过 / 通过 / 等待发布授权。

### P1-3 PDF 阅读器

- **根因**：
  - 云端翻页问题同 P0-2。
  - 阅读器以容器宽度小于 700 判断是否为手机。分屏变窄时，用户手动设置的缩放被重置。
  - 标签路由被重复解码。
- **修复**：
  - 改用 `matchMedia('(max-width: 860px)')` 判断窄屏。
  - 修正路由解码。
  - 逐项检查了翻页、跳页、目录、缩放、搜索、高亮、下划线、笔迹、摘录、专注模式和布局恢复。
- **测试**：
  - `research-reader.cjs` 第 2 项。
  - 云端 `research.e2e.mjs` 中练习三种状态的用例。
- **本机 / 云端 / 正式版**：通过 / 通过 / 等待发布授权。

### P1-4 上传失败留下空文献

- **根因**：先建论文，再上传 PDF。上传失败后，论文条目留在库里。
- **文件**：`public/research/library.js`、`omni_research.py`、`server.py`、`research_backend.py`（新增 `usage` 接口）。
- **修复**：
  - 上传前预检大小、文件头和配额。
  - 上传成功后才创建论文。
  - 后续步骤失败时，只回滚本次新建的条目。
  - 批量导入显示进度，可停止，可重试失败的文件。
- **测试**：
  - 浏览器测试「failed PDF uploads leave no empty paper」。
  - 云端全流程测试第 22 步：17 MiB 的文件被拒，论文数不变。
- **本机 / 云端 / 正式版**：通过 / 通过 / 等待发布授权。
- **剩余限制**：回滚会触发一次账号内未引用文件清理，理论上可能清掉另一个标签页刚上传、尚未挂到条目上的文件。

### P2-1 可扩展存储

- **改动**：
  - 云端容量可配置：`OMNI_RESEARCH_FILE_MIB`、`ACCOUNT_MIB`、`ACCOUNT_FILES`、`SITE_MIB`、`RESERVE_MIB`。
    - 默认值与生产相同：16 MiB / 32 MiB / 512 个 / 256 MiB / 128 MiB。
    - 单个文件最多可配到 48 MiB。
  - 4 MiB 以上的文件走分段续传：
    - 上传前计算 sha256，服务器已有相同内容时跳过上传。
    - 云端每段单独 AES-GCM 加密，24 小时过期，计入配额。
  - 管理页新增「存储空间」面板。
  - 文件读写收敛为 `put/get/delete/exists/size` 接口，现有本地目录和加密卷各自实现。
  - Quiz 的路由策略放行 `uploads` 和 `usage`（c5cf51b）。没有这一步，云端 4 MiB 以上的文件会无法上传。
- **未做**：
  - 没有放宽生产限制。
  - 没有接入 S3/R2，也没有购买资源。
  - 对象存储方案、密钥、迁移和回滚步骤写在[架构](Research-Architecture.md#可扩展存储)中。
- **测试**：
  - Python：`test_resumable_uploads`。
  - 云端：`ResearchUploadTests` 和 `ObjectStoreInterfaceTests`。
  - Node：`research-service.test.mjs`。
  - 浏览器：9 MiB 文件中途断线后续传、取消、重复文件跳过。
  - 云端全流程测试：6 MiB 文件经宿主分 2 段上传。

### P2-2 Goodnotes 与手写

- **改动**：
  - 局部擦除：把笔画切开，剩下的部分各自保留。
  - 防误触：笔落下时或抬起后 600 ms 内，忽略手指触摸。
  - 短距离移动做轻微防抖。
  - 套索选中后可放大或缩小。
  - 「导出批注版」：把高亮、下划线和笔迹写成标准 PDF 批注（Highlight、Ink），生成新的 PDF；原文件不改。Goodnotes 和其他阅读器可以打开这份 PDF。
- **测试**：`tests/research-ink.cjs`。
  - 用 PDF.js 重新打开导出文件，第 7 页有 Highlight 和 4 个 Ink 批注，原文件没有批注。
  - 修复前该测试失败。
  - 压感和掌托用合成 pointer 事件测试，**不是实机验收**。
- **等待外部条件**：iPad + Apple Pencil 实机检查压感、防误触和系统共享到 Goodnotes。
- **当前不支持**：直接编辑 `.goodnotes` 原生笔迹。2026-12-14 检索时，Goodnotes 没有公开 API 或 SDK，文件格式未公开。

### P2-3 Notebook 稳定性

- **改动**：
  - 输出上限：每个单元格 2 MiB（其中文本 256 KiB），整个 Notebook 8 MiB。超出部分显示 `[Omni]` 标记。
  - Worker 端对 stdout 限流。
  - 内核崩溃后，下一次运行自动启动新内核。
  - 超时会保留超时前的输出。
- **测试**：`research-notebook.cjs` 第 3 项。
- **剩余限制**：
  - 中断仍然需要重启 WebAssembly 内核。
  - 内存受 Wasm 上限约束。
  - 崩溃恢复没有自动化测试。

## 数据完整性、迁移与回滚

- **数据库 schema 从 1 升到 3**：
  - schema 2 重建全文索引。
  - schema 3 新增 `research_uploads`、`research_upload_parts` 两张表。
  - 只新增表或重建索引，不改动已有条目和文件。
  - 迁移可重复执行。
  - 数据库版本比程序新时，程序拒绝启动。
- **云端**：每个账号的加密快照在第一次访问时升级，并在提交后生效。旧备份（schema 1–3）都能导入。
- **回滚**：
  - 先在共享锁下备份 `production-v1` 目录。
  - 回退到旧版本时，旧程序会拒绝已升级到 schema 3 的库，需要从升级前的备份恢复。
  - 因此发布前必须先备份。
- **未改动**：生产域名、账号、密钥、存储位置和磁盘保护阈值。
