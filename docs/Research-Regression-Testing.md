# Omni 科研模块回归测试（2026-12-14，含第二轮）

[第二轮修复记录](Research-Fix-Round-2.md) · [修复记录](Research-Fix-Plan.md) · [最新验收](Research-Acceptance-Latest.md) · [测试说明](Research-Testing.md)

所有测试都使用临时数据库、临时目录和合成数据：程序生成的 PDF、BibTeX、CSV 和 Notebook。不访问生产数据库，不使用真实论文或笔记。

## 环境

- macOS，Google Chrome，Node 26，Playwright。
- Python 3.12 虚拟环境，装有 `cryptography` 和 `nbformat`。云端研究后端要求 Python ≥ 3.11：3.9 缺少 `sqlite3.Connection.serialize`，11 项云端测试会全部报 `invalid_data`。
- 真实 Pyodide 314.0.8 放在 `public/vendor/pyodide`，Quiz 侧放在 `server/research/assets/runtime`。Notebook 测试不会跳过。

## 命令

在 Omni 中运行：

```sh
P=<venv>/bin/python
OMNI_REQUIRE_NBFORMAT=1 $P -B -m unittest discover -s tests -p 'test_*.py'
$P -B -m unittest discover -s cloud/research -p 'test_*.py'
OMNI_RESEARCH_PYTHON_DIR=<venv>/bin node --test tests/*.test.mjs
OMNI_PYTHON=$P node --test --test-concurrency=1 tests/*.cjs
```

在 Quiz 中运行：

```sh
QL_TEST_DOM=<linkedom>/worker.js PATH=<venv>/bin:$PATH python tools/ci.py --omni ../Omni
PATH=<venv>/bin:$PATH OMNI=../Omni node --test --test-concurrency=1 tests/browser/research.e2e.mjs tests/browser/research-flow.e2e.mjs
```

`tools/ci.py --omni` 与 Quiz CI 一致，依次执行：

1. 用 `prepare.py --check` 核对科研资源与 Omni 一致。
2. 运行 Omni 的 Python 测试。
3. 重新构建 `server/omni`。
4. 运行 Quiz 全部 Python、Node 和 DOM 测试。

## 第二轮结果（Omni 代码 90e0b2a 之后只改文档；Quiz 资源由 Omni 分支构建）

| 套件 | 通过 | 失败 | 跳过 |
| --- | --- | --- | --- |
| Omni Python（`tests/test_*.py`） | 52 | 0 | 0 |
| 云端科研后端（`cloud/research/test_*.py`，含旧库升级、Notebook 长运行、分卷备份） | 25 | 0 | 0 |
| Omni Node 单元测试（`tests/*.test.mjs`） | 23 | 0 | 1（练习 DOM 测试，与科研无关） |
| Omni 浏览器测试（`tests/*.cjs`，科研 32 项） | 46 | 0 | 1（依赖 NeurIPS 私有检出，与科研无关） |
| Quiz 完整 CI（`tools/ci.py --omni ../Omni`） | Node 135、Python 12、Omni Python 52 | 0 | 0 |
| Quiz 云端浏览器测试（`research.e2e.mjs`、`research-flow.e2e.mjs`） | 6 | 0 | 0 |

合入 `main` 之后（ebe08e7）又跑了一遍：

| 套件 | 通过 | 失败 | 跳过 |
| --- | --- | --- | --- |
| Omni Python（含 `main` 新增的实验和 Agent 测试） | 67 | 0 | 0 |
| 云端科研后端 | 25 | 0 | 0 |
| Omni Node 单元测试 | 23 | 0 | 1 |
| Omni 浏览器测试（含 `main` 新增的实验监控） | 第 1 次 46，第 2 次 47 | 第 1 次 1，第 2 次 0 | 1 |

第 1 次失败的是 `research-notebook.cjs` 第 1 项（第一轮已有的用例），在 8 秒内等不到「运行中已保存」的状态。随后单独运行 3 次都通过，整组再跑一次也全部通过，暂记为与机器负载有关的偶发超时。

偶发问题：`research.cjs` 的「global search」在一次连续运行中失败过 1 次。之后单独运行 3 次、整组运行 2 次都通过。没有拿到失败输出，原因未查明，暂记为偶发。

### 第二轮新增测试

| 文件 / 测试 | 对应问题 | 内容 |
| --- | --- | --- |
| `LegacyLibraryUpgradeTests`（云端） | P0-01 | 用 4d27706 生成的旧库：升级、子进程重开、导出、恢复到空白账号、升级后可写、重建索引 |
| `test_search_index_never_blocks_saving_or_reading` | P0-01 | 索引超出预算时仍可保存和读取 |
| `research-ink-merge.cjs`（2 项） | P1-01、P1-02 | 手写页和 PDF：B→A→B 后 3 笔；撤销只撤本窗口 |
| `research-drafts.cjs`（3 项） | P1-03 | 笔记刷新、文档新窗口、Notebook 冲突 |
| `research-import-tx.cjs`（3 项） | P1-04、P1-05 | 回滚保留他窗 PNG；丢失文献或附件的响应后不重复 |
| `research-library.cjs`「round 2 P1-06」 | P1-06 | 链式合并保留两个 DOI |
| `NotebookRunHistoryTests`（云端） | P1-07 | 一次运行保存 40 次、两次运行、旧客户端、库大小、备份恢复 |
| `research-notebook.cjs`「round 2 P1-07」 | P1-07 | 真实 Pyodide 长运行、刷新、507 时不重试、导出、重试保存 |
| `LargeLibraryBackupTests`（云端，3 项） | P1-08 | 64 MiB 配额备份 56 MiB 并校验 SHA-256；配置校验；小备份仍为单文件 |
| `research-service.test.mjs` | P1-08 | 经真实宿主完成分卷导出和恢复；无效配置拒绝启动 |
| `research-backup-volumes.cjs` | P1-08 | 浏览器备份 60 MiB 共 2 卷，在空白 Omni 恢复 |
| Quiz `research-limits.test.mjs` | P1-08 | 路由限制与后端限制一致；配置校验 |
| `research-pdf-rotation.cjs` | P2-01 | 7 种页面：重新打开 PDF 比较坐标，并按像素检查渲染位置 |
| `research-pen-pointers.cjs` | P2-02 | 评审给出的场景、失去捕获、先落手掌、鼠标、刷新后保留 |

### 第二轮：先失败再修复

基线是第一轮代码 Omni `ce77293`：在 `Omni-r1` worktree 中放入新测试运行。

| 问题 | 基线结果 | 修复后 |
| --- | --- | --- |
| P0-01 | 旧库 items 和 export 都返回 507。4d27706 本身返回 200 | 200 / 200 |
| P1-01 | 手写页和 PDF 都只剩 2 笔，应为 3 笔 | 3 笔 |
| P1-02 | 关闭重定基做对照：手写页剩 4 笔，应为 5 笔；PDF 剩 1 笔，应为 2 笔 | 通过 |
| P1-03 | 笔记和文档：B 的草稿被删；Notebook 没有冲突栏 | 3/3 |
| P1-04 | B 的 PNG 返回 404 | 200 |
| P1-05 | 丢失文献的响应后出现 2 篇文献。丢失附件响应的用例在旧代码上也通过 | 1 篇 |
| P1-06 | 只剩一个 DOI | 两个 DOI 都在 |
| P1-07 | 云端第 18 次保存返回 507。浏览器用例在旧代码上超时，原因没有单独分析 | 通过 |
| P1-08 | 64 MiB 配额、4 个 14 MiB 文件，export 返回 413 | 2 卷，SHA-256 一致 |
| P2-01 | `/Rotate 90` 高亮导出到 `[100,672,200,692]`，应为 `[100,100,120,200]` | 7 页都正确 |
| P2-02 | x 为 `[10,20,300]`（按比例显示为 `[1,2,30]`）。为此基线临时修正了合成事件下合并事件列表为空的问题，测试后已撤销 | `[10,20,30]` |

### 五层持久化检查

| 层级 | 怎样检查 |
| --- | --- |
| 界面 | 保存状态、提示栏、toast |
| 重新读取后端 | 每项用例都直接请求 `/api/research/...` |
| 刷新后 | drafts、ink-merge、notebook、pen-pointers |
| 重新登录 / 子进程重开 | 云端 `child=True` 在新进程中读取；旧库升级后重开 |
| 空白环境恢复 | 云端恢复到账号 B；浏览器在第二个 Omni 进程中恢复分卷 |

## 第一轮结果（Omni bd5a3dd，Quiz b7cad1a）

| 套件 | 结果 |
| --- | --- |
| Omni Python（`tests/test_*.py`，含 ipynb 往返和 nbformat 校验） | 50 项通过 |
| 云端科研后端（`cloud/research/test_*.py`） | 20 项通过 |
| Omni Node 单元测试（autosave 8、BibTeX 6、service 1、练习草稿） | 19 项通过，1 项练习 DOM 测试跳过（与科研无关） |
| Omni 浏览器测试（`tests/*.cjs`，含科研 19 项） | 33 项通过，1 项跳过（依赖 NeurIPS 私有检出，与科研无关） |
| Quiz 完整 CI（`tools/ci.py --omni ../Omni`） | 通过：Quiz Node 测试 133 项、Python 12 项、Omni Python 50 项、DOM 流程 |
| Quiz 云端浏览器测试（`research.e2e.mjs` 5 项 + `research-flow.e2e.mjs` 1 项） | 6 项通过 |

科研浏览器测试分布：

| 文件 | 项数 | 覆盖 |
| --- | --- | --- |
| `research.cjs` | 6 | 原有的全部验收场景 |
| `research-conflict.cjs` | 3 | P0-1：旧稿、覆盖与副本、笔迹合并 |
| `research-reader.cjs` | 2 | P1-2、P1-3 |
| `research-library.cjs` | 4 | P0-3、P1-1、P1-4、P2-1 分段上传 |
| `research-notebook.cjs` | 3 | P0-4、P0-5、P2-3（真实 Pyodide） |
| `research-ink.cjs` | 1 | P2-2（合成 pointer 事件，非实机） |

## 先失败再修复的证据

新测试都先在基线代码上运行过：Omni `eb1b357`，即 `4d27706` 加上原验收报告；Quiz `6cf5d60`。

| 测试 | 基线结果 | 修复后 |
| --- | --- | --- |
| `research-autosave.test.mjs` | 7/8 失败，reload 后 dirty 仍为 true | 8/8 |
| `research-conflict.cjs` | 失败，放弃旧稿后仍发生保存（1 !== 0） | 3/3 |
| `research.e2e.mjs`（云端） | 4/5 失败：多出 `quiz-ledger-backup-2026-12-14.json`，出现 `reading 'index'` 错误，翻页影响练习 | 5/5 |
| `research-reader.cjs` | 2/2 失败：选择器显示「还没有笔记」，缩放被重置 | 2/2 |
| BibTeX、搜索、上传（Python、云端、浏览器） | 本机 3、云端 3、BibTeX 3、浏览器 3 失败 | 全部通过 |
| 分段上传（Python、云端、service、浏览器） | 本机 2、云端 7 失败，service 失败，浏览器超时 | 全部通过 |
| `research-notebook.cjs` / `test_ipynb_roundtrip` | 浏览器 0/3；unittest 1 项失败、1 项错误 | 3/3、5/5 |
| `research-ink.cjs` | 失败，没有局部擦除工具 | 1/1 |
| `research-flow.e2e.mjs`（云端） | 失败，同名不同 DOI 的两篇论文被合并 | 1/1 |

## 云端全流程测试覆盖（`Quiz/tests/browser/research-flow.e2e.mjs`）

两个账号，全部在临时进程中完成：

1. **文献入库**：导入英文 PDF，自动读出标题和 DOI；用中文论文验证中文、DOI 和多词搜索。
2. **BibTeX**：同名但 DOI 不同的两篇论文保持为两篇。
3. **Markdown 关联**：导入 Markdown 文档并关联到论文。
4. **PDF 批注**：第 7 页高亮和下划线，摘录写入分屏中的 Markdown 文档。
5. **批注版 PDF**：只下载 1 个文件；刷新后回到第 8 页。
6. **双窗口冲突**：旧窗口提示冲突，载入新版本后不会覆盖。
7. **Notebook**：
   - Pandas 读取 CSV，NumPy 和 Matplotlib 出图。
   - 运行中显示「已显示的输出已保存」，此时刷新后图仍在，单元格标为已中断。
   - 重新运行完成。
   - 导出的 `.ipynb` 附件不变。
8. **上传**：6 MiB 的 PDF 经宿主分 2 段上传；17 MiB 的 PDF 被拒，没有空条目。
9. **备份**：单篇和整库备份。
10. **隔离**：第二个账号看不到任何条目，用文件哈希读取返回 404。
11. **恢复**：单篇备份恢复到空白账号后，论文、批注类型、文档、PDF 和高亮都在。
12. **完整性**：第一个账号的条目在刷新前后一致，练习状态不变。
13. **下载**：只有批注版 PDF 和 `.ipynb` 两次下载，没有练习备份。

**测试工具的限制**：这套测试通过 `page.route` 在进程内应答请求。Chromium 在这种模式下会取消由 `<a download>` 导航触发的下载，所以两个备份按钮改为直接请求链接地址，检查文件名和内容。为让文件名不依赖响应头，备份链接的 `download` 属性现在写明了 `.zip` 文件名（bd5a3dd）。

## 未自动化 / 未覆盖

- iPad + Apple Pencil 实机的压感、掌托防误触、手掌和笔的 pointerId 切换（P2-02，只用合成事件验证），以及系统共享到 Goodnotes。
- Linux 256 MiB 地址空间上限下的分卷备份内存峰值。macOS 上实测峰值 RSS 约 108 MiB。
- 真实填满云端配额后的 Notebook 界面：浏览器用 `page.route` 模拟 507，真实配额由云端 Python 测试覆盖。
- 线上环境复验：需要发布授权。
- 内核崩溃恢复。崩溃很难稳定触发。
- 超过 100 MB 的 PDF 和上千篇文献的性能。
