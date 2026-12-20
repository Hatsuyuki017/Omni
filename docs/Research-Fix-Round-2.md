# Omni 科研模块第二轮缺陷修复（2026-12-14）

[最新验收](Research-Acceptance-Latest.md) · [回归测试](Research-Regression-Testing.md) · [第一轮修复记录](Research-Fix-Plan.md) · [原验收报告](Research-Acceptance-2026-12-14.md)（原文保留）

本轮处理 Omni PR #2 的 10 条评审意见和 Quiz PR #7 的 1 条评审意见，共 11 项。

每一项都按同一流程处理：

1. 先在第一轮代码（Omni `ce77293`）上复现，并记录失败。
2. 找出根因，写回归测试，再修复。
3. 修复后重新读取后端，确认数据真的保存了。
4. 运行相关回归测试。

全部测试使用临时库和合成数据。失败记录对应 `ce77293`；P1-02 另外关闭新加的撤销重定基做了对照。

## 总览

| 编号 | 严重度 | 问题 | 修复提交 | 新增或修改的测试 |
| --- | --- | --- | --- | --- |
| P0-01 | P0 | 旧云端库升级时重建 FTS 超出 16 MiB，items 和 export 都返回 507 | 1552b20 | `LegacyLibraryUpgradeTests`、`ResearchSearchAndUpgradeTests`、`test_search_index_never_blocks_saving_or_reading` |
| P1-01 | P1 | B→A→B 轮流保存后，第三笔在「已合并」后消失 | 5fc3d84 | `research-ink-merge.cjs`（手写页、PDF） |
| P1-02 | P1 | 合并后撤销一次，会清掉另一窗口的笔画 | 5fc3d84 | `research-ink-merge.cjs` |
| P1-03 | P1 | 另一窗口保存成功后，会删除本窗口未处理的冲突草稿 | 5fc3d84 | `research-drafts.cjs`（笔记、文档、Notebook）、`research-autosave.test.mjs` |
| P1-04 | P1 | 导入失败回滚时，会删掉其他窗口刚上传、尚未保存的文件 | 89e0c85 | `research-import-tx.cjs` 第 1 项、`test_purge_and_cleanup_never_remove_other_fresh_uploads`、云端清理测试 |
| P1-05 | P1 | 创建文献的响应丢失后，重试会生成重复文献 | 89e0c85 | `research-import-tx.cjs` 第 2、3 项 |
| P1-06 | P1 | 同批 BibTeX 经无 DOI 的记录链式合并，丢失其中一个 DOI | 663b014 | `research-library.cjs`「round 2 P1-06」、`research-bibtex.test.mjs` |
| P1-07 | P1 | Notebook 每次保存输出都生成完整历史版本，云端第 18 次保存返回 507 | f41b392 | `NotebookRunHistoryTests`、`research-notebook.cjs`「round 2 P1-07」、`research-autosave.test.mjs` |
| P1-08 | P1 | 账户配额调到 64 MiB 后，整库 56 MiB 无法备份（413） | 17eb4cd、1cfcd65 | `LargeLibraryBackupTests`、`research-service.test.mjs`、`research-backup-volumes.cjs`、Quiz `research-limits.test.mjs` |
| P2-01 | P2 | 旋转页导出的高亮和笔迹位置错误 | 90e0b2a | `research-pdf-rotation.cjs` |
| P2-02 | P2 | 落笔后手掌的移动会画入笔迹，抬掌会提前结束书写 | 90e0b2a | `research-pen-pointers.cjs` |

---

## P0-01 旧版云端库升级失败

- **复现**：
  - 用 `4d27706` 的云端后端生成旧库（`cloud/research/fixtures/make_legacy_library.py`）：schema 1，22 份 Notebook，加密前约 5.7 MiB。
  - 旧程序读取 items 和 export 都返回 200。
  - `ce77293` 读取 items 和 export 都返回 507。
- **根因**：
  - 迁移 2 在同一事务里把全部正文写入 FTS5 trigram 索引。索引体积约为正文的 3 倍，超出了云端库 16 MiB 的 `max_page_count`。
  - 迁移失败后整个请求回滚，所以读取和导出也一起失败，而且每次请求都重试同一个注定失败的迁移。
- **修复**（`omni_research.py`、`cloud/research/research_backend.py`）：
  - 搜索索引改为派生数据：
    - 迁移按正文从小到大建索引。
    - 单条超出预算（云端为库上限的 60%）或遇到 `SQLITE_FULL` 时，只索引标题，并在 `research_search_gaps` 记录缺口。
    - 迁移本身一定能完成，可以恢复，重复执行结果相同。
  - 新增 `GET search/state` 和 `POST search/rebuild`。
    - 搜索页在索引不完整时提示「部分资料只能按标题搜到」。
    - 存储页可以在清理空间后重建索引。
  - 只读请求触发的升级会尝试写回。写不回时不影响本次读取，下次请求结果相同。
- **结果**：
  - 修复后 items 和 export 返回 200，备份恢复到空白账号后正文一致。
  - 升级后可以继续写入，重新打开（子进程）结果一致。
- **剩余风险**：
  - 升级后的库是 schema 3，`4d27706` 打开会返回 500。回滚需要第 1 步的备份。
  - 超出预算的正文只能按标题搜索，直到空间足够时重建。

## P1-01 / P1-02 手写合并与撤销

- **复现**（`ce77293`）：
  - 手写页和 PDF 笔迹在 B→A→B 后，服务器上只剩 2 笔，应为 3 笔。
  - 关闭撤销重定基做对照：合并后撤销一次，手写页剩 4 笔（应为 5 笔），PDF 剩 1 笔（应为 2 笔）。
- **根因**：
  - 合并结果直接写回了 InkLayer 的 `strokes` 数组，和保存器共用同一个对象。下一次 `commit` 时，旧数组被当作「上次保存的内容」，于是合并进来的笔画被视为本窗口删除的。
  - 撤销栈保存的是合并前的快照，撤销一次就回到了没有对方笔画的状态。
- **修复**（`ink.js`、`reader.js`）：
  - 笔画在 InkLayer 和保存器之间只传深拷贝（`copyStrokes`）。
  - 新增 `replaceStrokes`：合并后把撤销和重做栈中的每个快照都在新结果上重定基，撤销只撤本窗口的笔画。
  - PDF 只创建一个笔迹条目（`creatingInk`）。
- **结果**：服务器上保留 3 笔；撤销后只少本窗口最后一笔。重新打开后结果相同。
- **剩余风险**：两个窗口同时擦除同一笔时，以后保存的一方为准。

## P1-03 草稿只属于一个窗口

- **复现**（`ce77293`）：笔记和文档中，A 保存成功后 B 的冲突草稿被删除（断言「B's draft survived A's save」失败）；Notebook 等不到冲突栏。
- **根因**：草稿按「账号 + 条目」存放，所有窗口共用一份。任何窗口保存成功都会清除这份草稿。
- **修复**（`api.js`、`editor.js`、`notebook.js`）：
  - 草稿键加上标签页 ID（`sessionStorage`，复制标签页会换新 ID），并用心跳标记标签页是否还在。
  - 只读取本窗口的草稿。已关闭标签页留下的草稿作为「孤儿」恢复。
  - 与服务器不一致的旧草稿先另存，不会被清掉。
  - Notebook 补上草稿恢复提示和三选一冲突栏（另存副本、载入服务器版本、覆盖）。
- **结果**：笔记（刷新）、文档（新窗口）、Notebook 三种情况，B 的草稿都在，冲突可以处理。
- **剩余风险**：浏览器清除站点数据时草稿也会被清除。

## P1-04 / P1-05 PDF 导入事务

- **复现**（`ce77293`）：
  - 回滚后，B 刚上传的 PNG 返回 404。
  - 丢弃创建文献的响应后重试，出现 2 篇文献。
- **根因**：
  - 回滚调用的是整个账号范围的 `collect`，会删除所有暂未被引用的文件，包括其他窗口刚上传、尚未保存的文件。
  - 前端把「没收到响应」当作「没有创建」，重试时生成了新 ID。
- **修复**（`omni_research.py`、`research_backend.py`、`library.js`）：
  - 文件有 24 小时保护期。重复上传同一文件会刷新保护期。
  - `purge` 只回收被删除条目自己引用的文件。
  - `collect` 返回 `{removed, kept}`，界面说明有多少新文件暂时保留。
  - 一次导入使用固定的操作记录（paperId、attachmentId、`importOp`）。重试时先读回已保存的条目再继续，不会再建一份。断网时不回滚。
- **结果**：B 的 PNG 返回 200；丢失文献或附件的响应后，都只有 1 篇文献和 1 个可读附件。
- **剩余风险**：24 小时内未被引用的文件会暂时占用配额，可在存储页清理。

## P1-06 BibTeX 链式合并

- **复现**（`ce77293`）：三条同名同年的记录，依次为无 DOI、DOI A、DOI B。导入后只剩一个 DOI。
- **根因**：判重只在批次开始时读取一次。第二条合并进第一条以后，目标已经带有 DOI A，第三条仍按旧状态合并进来。
- **修复**（`bibtex.js`、`library.js`）：
  - 每次合并前重新读取目标。
  - DOI 或 arXiv 编号不同就另建条目，并在结果中说明数量。
  - 版本冲突最多重试 3 次。
- **结果**：两个 DOI 都保留，提示「1 条因 DOI 或 arXiv 编号与目标不同未合并」。

## P1-07 Notebook 输出保存与历史

- **复现**（`ce77293`，云端）：每次新增一张 92 KiB 的图就保存一次整份 Notebook，第 18 次保存返回 507。此时输出只有约 1.6 MiB。
- **根因**：
  - 每次保存都把上一版完整写入历史，一次运行就产生几十份完整副本。
  - 历史只按条数（50）限制，不限字节。
  - 507 之后前端会按退避不断重试。
- **修复**（`omni_research.py`、`research_backend.py`、`api.js`、`notebook.js`、`ui.js`）：
  - **运行保存点**：同一次运行的保存带上 `body.saveRun`，后端在同一运行内原地更新，只保留运行前的版本。运行结束后的最终版本在下一次修改时进入历史。
  - **按字节限制历史**：本机每条最多 64 MiB。云端每条 4 MiB、整个账号 6 MiB，从最旧的开始删，但每条最新的一版一定保留。
  - **配额用尽（507 或 413）**：
    - 不再自动重试，修改保留在本地草稿中。
    - 运行中产生的新输出也不会触发重试，只有用户的修改或「重试保存」才会。
    - Notebook 顶部显示红色提示，提供「导出 .ipynb」「清除输出」「重试保存」。导出不等待保存。
- **结果**：
  - 云端：一次运行保存 40 次全部成功，历史只有 1 条（运行前）。第二次运行后历史为 [运行前 2, 运行 1 最终版, 运行前 1]。不带标记的旧客户端连续保存 30 次也不超预算。库小于 16 MiB，备份恢复后正文一致。
  - 浏览器（真实 Pyodide）：12 张图的长运行只新增 1 条历史，刷新后 12 张图都在。模拟 507 后只尝试 1 次、6 秒内没有重试，提示可见，导出的 `.ipynb` 含 2 张图，「重试保存」后服务器上有新输出。
- **剩余风险**：
  - 旧客户端（没有运行标记）仍会每次保存生成历史，但会按字节预算裁剪。
  - 浏览器测试用 `page.route` 模拟 507，并没有真正把云端配额填满。云端真实配额由 Python 测试覆盖。

## P1-08 云端配额与备份

- **复现**（`ce77293`，`OMNI_RESEARCH_ACCOUNT_MIB=64`）：4 个 14 MiB 文件都能上传，export 返回 413（`size_limit`）。
- **根因**：
  - 备份必须装进一次请求：Python 收发都限 52 MiB，宿主在输出超过 53 MiB 时终止进程。
  - 账户配额却可以独立调大，于是允许保存的数据无法整库备份。
  - 两侧限制是分别写死的，配置无效时各自静默改值。
- **修复**：
  - **分卷备份**（`omni_research.py`、`research_backend.py`、`server.py`）：
    - 超过 51 MiB 的备份分成多卷：`GET export/plan` 返回卷数和集合 ID，`GET export?volume=N&set=S` 下载各卷。
    - 第 1 卷含全部条目并列出全部文件，每卷带自己那部分文件。
    - 两次下载之间科研库有变化，返回 409 `export_changed`，不会混出不一致的备份。
    - 只有一卷时仍是原来的 version 1 单文件格式。
  - **恢复**：
    - 各卷顺序不限。只含文件的卷先存入，受 24 小时保护。
    - 含条目的卷要等它列出的文件都到齐才恢复，否则返回 422 `missing_volume`。
    - 旧备份照常恢复。
  - **限制统一**（`cloud/research/research_limits.py`、`service.mjs`）：
    - 所有限制只在 `research_limits.py` 定义。
    - 宿主启动时运行 `research_limits.py --limits` 读取，请求体上限和输出上限都由它决定。
    - 配置无效（非数字、0、超出范围、单文件大于账户、账户大于站点）时拒绝启动，并写明是哪个变量。以前是静默改值。
  - 本机也按同样大小分卷，所以本机备份可以恢复到云端。
  - 界面：两个备份按钮都会下载全部分卷，并提示卷数；恢复可以一次选择多个文件。
- **结果**：
  - 64 MiB 配额、4 个 14 MiB 文件（约 56 MiB）分成 2 卷，每卷不超过 52 MiB。
  - 先恢复第 1 卷返回 `missing_volume`；先恢复第 2 卷再恢复第 1 卷后，4 个文件的 SHA-256 全部一致。经真实宿主（`service.mjs`）验证同样通过。
  - 浏览器：60 MiB 本机库下载 2 卷，在空白 Omni 中倒序选择两卷恢复，3 个文件逐字节一致。
  - 内存：macOS 上导出第 1 卷（42 MiB）时子进程峰值 RSS 约 94 MiB，恢复约 108 MiB。Linux 的 256 MiB 地址空间上限未在 Linux 上实测。
- **剩余风险**：
  - 发布前需要确认 Render 上 `OMNI_RESEARCH_*` 的取值有效，否则新版本会拒绝启动（Render 会保留旧版本运行）。
  - 旧版 Omni 不认识 version 2 的分卷，只能恢复单文件备份。
  - 条目清单（manifest）在云端仍限 20 MiB。

## P2-01 旋转页导出坐标

- **复现**（`ce77293`）：612 × 792、`/Rotate 90` 的页面，在显示坐标 (100, 100) 画 100 × 20 的高亮，导出到 `[100, 672, 200, 692]`，应为 `[100, 100, 120, 200]`。`/Rotate 0` 的页面正确。
- **根因**：导出时用 `x + view[0]`、`view[3] − y` 换算，没有考虑 `/Rotate` 和 `/UserUnit`。
- **修复**（`ink.js`）：每个点都用 `page.getViewport({scale: 1}).convertToPdfPoint` 换算。高亮的四个角分别换算。
- **测试**：
  - 覆盖 7 种页面：0、90、180、270 度；带 CropBox；起点不在原点的 MediaBox；`/UserUnit` 2 和 1.5。
  - 每页都有高亮、下划线和笔迹。
  - 导出后用 PDF.js 重新打开，与一套按旋转角度单独写出的换算公式逐点比较。
  - 渲染页面后检查高亮位置有颜色、镜像位置为白色、笔迹位置为蓝色。
- **剩余风险**：iPad 上 Goodnotes 打开导出文件的效果需要人工检查。

## P2-02 笔与手指的 pointerId

- **复现**（`ce77293`）：笔 7 从 x=10 写到 20，手指 9 落下、移到 300 并抬起，笔 7 再写到 30。保存结果为 `[10, 20, 300]`，并且笔画在手指抬起时就结束了。
  - 为了复现，基线临时打了一个补丁：合成事件的 `getCoalescedEvents()` 返回空数组，旧代码因此一个点都记不到。补丁只改这一处，测试后已撤销。
- **根因**：`pointermove`、`pointerup`、`pointercancel` 不检查 pointerId，任何指针都能给当前笔画加点或结束它。
- **修复**（`ink.js`）：
  - 笔画属于开始它的 pointerId，其他指针的事件一律忽略。
  - 触摸正在画时笔落下，视为手掌：丢弃这段触摸笔画，由笔继续画。
  - `lostpointercapture` 时用已有的点结束笔画。
  - `getCoalescedEvents()` 返回空数组时改用事件本身。
- **结果**：保存为 `[10, 20, 30]`；失去捕获后的移动不再加点；先落手掌再落笔，只保留笔的笔画；鼠标照常；刷新后 4 笔都在。
- **剩余风险**：测试用的是 Chrome 合成的 pointer 事件。**iPad + Apple Pencil 实机未验证，状态为「待实机」**。

---

## 与 main 的合并（ebe08e7）

修复期间，Omni `main` 新增了实验监控和科研导航重构（fbbde77、193b525），Quiz `hatsuyuki-backend` 发布了这两个版本（e3e972b、923b714），两个 PR 因此出现冲突。处理方式如下：

- **Omni**：把 `main` 合入本分支，冲突有 3 处。
  - `cloud/workspace.js`：采用 `main` 的 `showResearch`，保留第一轮的路由段只解码一次。
  - `public/omni.js`：采用 `main` 的 `researchNavigation` 和 `exitResearch`。退出登录仍会等科研视图先保存（`window.omniResearchLeaving`）。
  - `public/research/index.js`：采用 `main` 去掉视图内子导航后的 `frame`，科研根节点仍带 `data-scope`。移到 `navigation.js` 的导航栏也加上同样的 scope（P0-2）。
- **Quiz**：把 `hatsuyuki-backend` 合入本分支。冲突都在生成文件中，用官方脚本按合并后的 Omni 重新生成，没有手改。

合并后的回归结果见[回归测试](Research-Regression-Testing.md)。

## 合并顺序与 CI

1. **Omni**：PR #2 以快进方式合入 `main`。
2. **Quiz**：PR #7 合入 `hatsuyuki-backend`。这一步会自动发布 Render 和 Pages，需要用户授权。

Quiz Actions 的工作方式：

- `source.txt` 与 Omni `main` 不一致时，Actions 会检出 Omni `main` 并运行 `tools/ci.py --omni`。
- 所以在 Omni 合入之前，Quiz PR 的检查会在 `prepare.py --check` 处失败。这是预期的依赖关系，不能跳过这项检查。
- Omni 合入后重新运行 Quiz 的检查即可。如果 Omni 合入时产生了新的合并提交，要在 Quiz 重新运行 `tools/ci.py --omni` 并提交新的 `source.txt`。

## 迁移与回滚

- **迁移**：
  - 旧库第一次被访问时升级到 schema 3。
  - 搜索索引按预算建立，可能留有缺口，搜索页会提示。
  - 新增表 `research_search_gaps`。
- **回滚**：
  - 已升级的库，旧程序无法打开。必须先在共享锁下备份 `production-v1` 目录，回滚时恢复这份备份。
  - 前端可以单独回退。
  - 分卷备份只能由新版恢复。
