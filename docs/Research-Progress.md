# Omni 科研模块进度

[返回 Omni](../README.md) · [待实现清单](Research-Roadmap.md) · [架构](Research-Architecture.md) · [测试](Research-Testing.md)

更新于 2026-12-14。只有通过 [测试](Research-Testing.md) 中对应场景的条目才在 Roadmap 勾选。

## 阶段状态

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| 0 | 现状梳理、数据模型、迁移与接口设计 | 完成 |
| 1 | 文献管理：PDF 拖入与批量导入、手动新建、DOI/arXiv 查询、项目（多级）、标签、收藏、状态、排序、搜索与组合筛选、重复检测与合并、BibTeX 导入导出、文献页、附件 | 完成 |
| 2 | PDF 阅读：目录、缩略图、跳页、缩放、全文搜索、高亮（5 色）、下划线、批注、阅读位置、分屏笔记与比例记忆、摘录插入笔记与跳回原文、专注与全屏 | 完成 |
| 3 | 阅读笔记：一篇多份、10 段模板（可自定义和设默认）、自动保存、草稿恢复、40 版历史、冲突处理、导出、全文搜索、交叉引用 | 完成 |
| 4 | Markdown 文档：新建、导入 .md/.zip、源码/分屏/预览/阅读四种模式、公式、代码高亮、图片粘贴拖入、表格、任务、目录、内部链接与引用、导出 .md 或含图片的 .zip | 完成 |
| 5 | 手写：PDF 上书写与独立手写页，画笔、荧光笔、橡皮擦、套索、撤销重做、颜色粗细、压感、仅 Pencil；Goodnotes 发送、批注版回传与对照、链接、`.goodnotes` 检查 | 完成（原生 `.goodnotes` 编辑不可行，见下） |
| 6 | Jupyter：新建、导入、编辑、重排、导出 .ipynb，真实 Python（Pyodide），运行/全部运行/中断/重启，富输出，NumPy/Pandas/Matplotlib，数据文件与结果归档，环境记录，与文献和笔记互链，沙箱隔离与时限 | 完成 |
| 7 | 云端兼容 | 本机与云端各自保存，可通过 ZIP 手动迁移。详见[云端兼容](Research-Architecture.md#云端兼容) |
| 8 | 测试与文档 | 完成：40 项应用测试、11 项云端科研测试、28 项 Node/浏览器测试通过 |
| 9 | 正式版验收缺陷修复（2026-12-14） | 云端集成验证通过，等待发布授权。详见[修复记录](Research-Fix-Plan.md)、[回归测试](Research-Regression-Testing.md)、[最新验收](Research-Acceptance-Latest.md) |

## 本次新增和修改的文件

新增：

- 服务端：[omni_research.py](../omni_research.py)、[omni_metadata.py](../omni_metadata.py)
- 前端：`public/research/` 下 19 个文件（`index.js`、`api.js`、`library.js`、`bibtex.js`、`pdf.js`、`reader.js`、`editor.js`、`markdown.js`、`ink.js`、`goodnotes.js`、`notebook.js`、`kernel.html`、`kernel-frame.js`、`kernel-worker.js`、`sanitize.js`、`manage.js`、`zip.js`、`ui.js`、`research.css`）
- 第三方：`public/vendor/pdfjs/`（PDF.js 6.5.438，Apache-2.0，含许可证）
- 工具：[tools/fetch_pyodide.py](../tools/fetch_pyodide.py)
- 测试：[tests/test_research.py](../tests/test_research.py)、[tests/research-bibtex.test.mjs](../tests/research-bibtex.test.mjs)、[tests/research.cjs](../tests/research.cjs)、[tests/make_pdf.py](../tests/make_pdf.py)
- 文档：本文件、[架构](Research-Architecture.md)、[测试](Research-Testing.md)

修改：

- [server.py](../server.py)：接入 `/api/research/*`，DELETE 方法，内核资源的跨源头，请求体大小参数
- [public/omni.js](../public/omni.js)：新增「科研」标签和按需加载
- [public/index.html](../public/index.html)：引入 `research/research.css`
- `.gitignore`：忽略 `public/vendor/pyodide/`
- [tests/test_research_ui.py](../tests/test_research_ui.py)：在现有 CI 中检查科研模块语法和 BibTeX 测试
- [README.md](../README.md)：科研模块入口说明
- [Research-Roadmap.md](Research-Roadmap.md)：勾选已验证条目

## 数据库迁移

首次启动时 `Research` 在现有 `omni.sqlite3` 中创建 `research_*` 表和 FTS 索引，写入 `research_meta.schema = 1`。迁移只新增表，不修改账户、会话、文档等已有表。重复启动是幂等的。数据库结构版本高于程序时拒绝启动。文件目录 `Omni/research/` 在首次启动时以 0700 权限创建。

## 本次测试中修复的问题

1. 阅读器在初始化标注前读取侧栏状态，第一次打开 PDF 报错。
2. 离开阅读器时视图已被移除，位置被记成第 1 页。改为记录最后一次可见位置。
3. 页面没有定位上下文，`offsetTop` 相对外层计算，跳页落到错误页面。
4. 先按默认缩放排版再恢复保存的缩放，旧缩放的渲染结果覆盖新排版。改为打开前读取缩放，并丢弃过时的渲染。
5. 登录后路由重复触发，两个阅读器同时构建。路由改为串行，过时请求直接跳过。
6. 用户正在输入页码时被滚动事件改回原值。
7. Chrome 不允许不透明源从 blob 启动模块 Worker，内核无法启动。改用经典 Worker。
8. 中断后单元格被重绘，错误信息写到了已移除的节点上。
9. PDF 页数被存成 BibTeX 的 `pages`（页码范围）字段；导出 BibTeX 时 `$\alpha$` 中的 `$` 被转义。
10. Pyodide 自带 Matplotlib 在保存图片时的弃用警告混入单元格输出。
11. 手机上沿用 iPad 的缩放导致页面过宽，窄屏默认先显示 PDF，打开笔记后再分屏。
12. 自动保存期间的连续修改以上次已保存的内容为基础，后一次修改会冲掉前一次（例如刚添加的数据文件、刚改的时限、快速连续书写的两页笔迹）。自动保存器现在提供包含未保存修改的最新状态。
13. 文献库侧栏的「新建项目」按钮没有响应。

## 2026-12-14 正式版缺陷修复

依据[原验收报告](Research-Acceptance-2026-12-14.md)完成了以下修复和扩展：

- **P0-1**：多窗口自动保存不再覆盖。
- **P0-2**：云端科研按钮不再触发练习模块。
- **P0-3**：BibTeX 按 DOI 和 arXiv 判重，疑似重复由用户审阅。
- **P0-4**：Notebook 运行中保存输出。
- **P0-5**：`.ipynb` 附件无损往返。
- **P1-1**：全局搜索修复。
- **P1-2**：分屏可以选择关联的 Markdown 文档。
- **P1-3**：PDF 阅读器全面检查。
- **P1-4**：上传失败不再留下空文献。
- **P2-1**：上限可配置、分段续传、存储面板。
- **P2-2**：局部擦除、防误触、套索缩放、导出批注版 PDF。
- **P2-3**：输出上限、stdout 限流、崩溃恢复。

数据库 schema 从 1 升到 3。schema 2 重建全文索引，schema 3 新增分段上传表。两次迁移都只新增，可重复执行。修复前后对比、测试数量、迁移与回滚、发布步骤见[最新验收](Research-Acceptance-Latest.md)。

## 已知限制

- `.goodnotes` 原生笔迹无法在 Omni 中编辑（格式未公开，官方说明只能在 Goodnotes 中打开）。Omni 能保存、下载并提取其中的 PDF 和图片。
- 中断 Python 等同于重启内核，内存中的变量需重新计算（WebAssembly 内核没有可用的中断信号）。
- Pyodide 只能使用纯 Python 包和 Pyodide 已编译的科学计算包，不能调用本机 CUDA、编译 C 扩展或访问网络和本机文件。需要完整本机环境时，可导出 .ipynb 在 JupyterLab 中运行。
- 任务列表在预览中显示为勾选符号，不能直接点击切换。
- Markdown 图片粘贴后存为账户文件；导出 .zip 时一并打包。
- 云端默认单个附件上限 16 MiB，每个账号的附件上限 32 MiB。宿主可以调整，单个附件最多 48 MiB。4 MiB 以上的文件分段续传。
- Notebook 运行中刷新时，尚未确认的最后一段输出可能丢失，界面会如实提示。
- PDF 正文不进入全局全文索引。

## 后续工作

1. 在 iPad 上人工验证 Apple Pencil 压感、防误触、发送到 Goodnotes 的系统共享流程，以及批注版 PDF 在 Goodnotes 中的显示。
2. 获得发布授权后，在正式版上在线复验（步骤见[最新验收](Research-Acceptance-Latest.md#发布准备)）。
3. 本机大 PDF（100 MB 以上）与上千篇文献的性能测试。
4. 可选：浏览器测试加入 CI（需要 Chrome 与 Pyodide 缓存）。
