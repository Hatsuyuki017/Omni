# Omni 科研功能最新验收（修复后，2026-12-14）

[原验收报告](Research-Acceptance-2026-12-14.md)（保留原文）· [修复记录](Research-Fix-Plan.md) · [回归测试](Research-Regression-Testing.md)

## 结论

- 原报告列出的 9 项缺陷都已修复。
- 本机版和云端构建都已用自动化测试验证。云端构建指用本分支生成 Quiz 宿主后，在本机临时进程中运行。
- 生产环境 https://account.hatsuyuki.app/omni/ **尚未发布，也没有在线复验**。推送 Quiz `hatsuyuki-backend` 会自动发布，需要用户授权。
- 两类项目受外部条件限制：
  - iPad + Apple Pencil 实机项目：等待外部条件。
  - `.goodnotes` 原生编辑：当前不支持。

验证范围：

- Omni `claude/research-fixes` 分支（bd5a3dd）。
- Quiz `claude/research-fixes` 分支（b7cad1a，包含由 bd5a3dd 构建的资源；之后的提交只把 `source.txt` 更新为文档提交）。
- 全部使用合成数据和临时库。

## 23 项目标复验

「修复前」引自原报告。「本机」和「云端」指本轮的自动化验证。「正式版」一列都是「等待发布授权」，表中省略。

| # | 目标 | 修复前 | 修复后 | 依据 |
| --- | --- | --- | --- | --- |
| 01 | 文献入库与元数据 | 通过 | 本机、云端通过 | research.cjs；云端全流程第 01 步 |
| 02 | 项目、标签和筛选 | 通过，全局搜索有缺陷 | 本机、云端通过；全局搜索已修复 | research.cjs 第 6 项；global search；云端全流程第 02 步 |
| 03 | BibTeX 与重复处理 | 部分 | 本机、云端通过 | research-library BibTeX；云端全流程第 03 步 |
| 04 | 文献与资源关联 | 通过 | 本机、云端通过 | research.cjs；云端恢复后关联完整 |
| 05 | PDF 阅览 | 部分（云端翻页出错） | 本机、云端通过 | research-reader；云端练习三种状态 |
| 06 | 恢复阅读位置 | 通过 | 本机、云端通过 | 云端刷新后回到第 8 页 |
| 07 | 高亮、摘录及回跳 | 通过 | 本机、云端通过 | research.cjs；云端第 7 页摘录写入文档 |
| 08 | 单篇独立笔记 | 通过 | 本机通过 | research.cjs 第 5 项 |
| 09 | 分屏与自动保存 | 部分（双窗口覆盖） | 本机、云端通过 | research-conflict；云端双窗口冲突 |
| 10 | 阅读笔记模板 | 通过 | 本机通过 | research.cjs 第 6 项 |
| 11 | 独立 Markdown 及论文关联 | 部分（分屏选不到） | 本机、云端通过 | research-reader 第 1 项；云端全流程 |
| 12 | Markdown 编辑与渲染 | 通过 | 本机通过 | research.cjs 第 4 项 |
| 13 | Markdown 导出及恢复 | 部分（云端多下载练习备份） | 本机、云端通过 | research.e2e.mjs 导出用例；云端只产生 1 个文件 |
| 14 | 发送至 Goodnotes 并续写 | 待实机 | 等待外部条件（实机）。新增「导出批注版 PDF」，用标准 PDF 批注 | research-ink；需 iPad 验证 |
| 15 | 批注版 PDF 回传与对照 | 通过 | 本机、云端通过；新增导出方向 | research.cjs 第 5 项；research-ink；云端导出 |
| 16 | 原生 Goodnotes 编辑 | 未支持 | 当前不支持（格式和 API 未公开） | 2026-12-14 检索 |
| 17 | Notebook 导入、编辑和导出 | 部分（附件丢失、多下载） | 本机、云端通过 | research-notebook 第 2 项；test_ipynb_roundtrip；云端 |
| 18 | 执行、绘图、中断与重启 | 通过 | 本机、云端通过（真实 Pyodide） | research.cjs；云端 Pandas/NumPy/Matplotlib |
| 19 | 保存输出、依赖和实验关联 | 部分（运行中刷新丢图） | 本机、云端通过 | research-notebook 第 1 项；云端运行中刷新 |
| 20 | 导入不执行、隔离及用量限制 | 部分 | 本机通过：导入不执行、5 秒时限、输出上限。内存硬上限仍受 Wasm 约束，未单独验证 | research-notebook 第 2、3 项 |
| 21 | 账户隔离 | 通过 | 本机、云端通过 | research.cjs 第 2 项；云端第二个账号读取文件返回 404 |
| 22 | 存储位置、配额和重试 | 部分（超限留下空条目） | 本机、云端通过：分段续传、可配置上限、存储面板 | research-library；云端 6 MiB 分段、17 MiB 被拒 |
| 23 | 单篇备份恢复 | 通过 | 本机、云端通过 | 云端单篇备份恢复到空白账号 |

## 修复前后对比

| 方面 | 修复前 | 修复后 |
| --- | --- | --- |
| 双窗口编辑 | 放弃的旧稿会覆盖新版本 | 冲突栏三选一；旧稿永不自动保存；笔迹自动合并 |
| 云端导出 / 翻页 | 多下载练习备份；翻页同时翻题 | 每次只下载 1 个文件；练习状态不变 |
| BibTeX | 同名不同 DOI 被静默合并 | 按标识符判重；疑似重复由用户审阅 |
| 全局搜索 | 中文、DOI、多词、Notebook 搜不到 | 逐词 AND、trigram；索引 Notebook、arXiv、citekey |
| Notebook | 运行中刷新丢图；ipynb 附件丢失 | 运行中增量保存，状态如实显示；ipynb 无损往返 |
| 上传 | 失败留下空文献；单次请求，上限硬编码 | 先上传后建条目；分段续传；上限可配置；存储面板 |
| 手写 | 整笔擦除，无防误触 | 局部擦除、防误触、套索缩放、导出标准批注 PDF |

## 本机与云端兼容

- 两端使用同一套前端模块，云端由 `cloud/research/prepare.py` 生成。CI 会运行 `--check`，确认两端一致。
- 两端的数据分开保存，不会自动同步，靠备份文件迁移。管理页的存储面板写明了这一点。
- 云端需要 Quiz 两处配合：
  - `js/app.js` 的 `foreign()` 守卫。只更新 Omni 也能修复 P0-2，这处是双保险。
  - 路由策略放行 `uploads` 和 `usage`。没有它，云端 4 MiB 以上的文件无法上传。

## 发布准备

- **当前状态**：
  - 两个仓库的修复都只提交在 `claude/research-fixes` 分支，没有推送，也没有合并。
  - Quiz `tools/ci.py --omni` 本地全部通过。
  - `server/omni/source.txt` 指向 Omni 分支的最新提交，即本文档所在的提交。代码最后一次改动在 bd5a3dd，之后只提交了文档。
- **发布顺序（需要授权）**：
  1. 在共享锁下备份生产的 `production-v1` 科研目录和数据库。应用密钥另外保管。
  2. 把 Omni 分支合入 `main`。在 Quiz 合入之前，Quiz 的定时 CI 会因为科研资源与新的 Omni 不一致而在 `prepare.py --check` 处失败，不会发布。
  3. 紧接着把 Quiz 分支合入 `hatsuyuki-backend`，自动触发 Render + Pages 发布（包括数据库迁移）。此时 `source.txt` 与 Omni `main` 一致，CI 不再重建。反过来先合 Quiz 不行：CI 会用旧的 Omni `main` 重建，校验失败。
     Omni 必须以快进方式合入，使 `main` 正好等于 `source.txt` 记录的提交。如果产生新的合并提交，要在 Quiz 中重新运行 `tools/ci.py --omni` 并提交新的 `source.txt`。Omni 自己的 CI 会用当时的 Quiz `hatsuyuki-backend` 运行 `cloud/omni.test.mjs`，这一步在本地没有用旧版 Quiz 单独验证过。
  4. 发布后在线复验：
     - 两个测试账号。
     - 第 7 页批注、双窗口冲突、Notebook 运行中刷新。
     - 下载次数。
     - 6 MiB 文件上传。
     - 单篇备份恢复到空白账号。
- **回滚**：
  - 回退两个分支并重新部署。
  - 已升级到 schema 3 的账号库，旧程序会拒绝打开，需要从第 1 步的备份恢复。
  - 也可以保留新版本，只回退前端。
- **默认不变**：容量上限、域名、密钥、存储位置和磁盘保护都保持原值。

## 剩余限制

- **Markdown**：正文冲突只能整篇选择，不能逐行合并。
- **PDF 搜索**：正文没有进入全局全文索引。
- **Notebook**：
  - 刷新瞬间尚未确认的最后一段输出可能丢失，界面会提示。
  - 中断需要重启内核，内存受 Wasm 约束。
- **存储**：
  - 云端单个文件最多可配到 48 MiB。
  - 云端读取文件时整个解密。
  - 没有接入对象存储。
- **上传回滚**：可能清掉另一个标签页刚上传、尚未挂到条目上的文件。
- **实机**：iPad、Apple Pencil 和 Goodnotes 续写需要人工检查。
