# Omni 科研模块测试

[返回 Omni](../README.md) · [架构](Research-Architecture.md) · [进度](Research-Progress.md)

本机版测试使用临时数据库、临时账簿和独立浏览器环境，不读写 `~/Library/Application Support/Omni`。浏览器测试会拦截所有非 127.0.0.1 请求，因此不访问 Crossref、arXiv 或 CDN。

## 运行

```sh
python3 tools/fetch_pyodide.py          # 一次即可：Notebook 测试需要本地 Pyodide
python3 -B -m unittest discover -s tests -p 'test_*.py'
node --test tests/research-bibtex.test.mjs
npm i --no-save playwright linkedom      # 浏览器测试需要 Playwright 和 Google Chrome
export QL_TEST_DOM="$PWD/node_modules/linkedom/worker.js"   # 练习草稿的 DOM 测试
node --test --test-concurrency=1 tests/research.cjs
node --test --test-concurrency=1 tests/research-*.cjs   # 2026-12-14 修复新增的浏览器测试
```

云端研究后端测试需要 Python ≥ 3.11 并装有 `cryptography`。`.ipynb` 校验需要 `nbformat`，设置 `OMNI_REQUIRE_NBFORMAT=1` 后缺少时直接失败。`tests/research-notebook.cjs` 不会跳过，没有 Pyodide 时直接失败。完整命令和结果见[回归测试](Research-Regression-Testing.md)。

没有 `public/vendor/pyodide/` 时，`research.cjs` 会跳过 Notebook 步骤，其余照常运行。调试时设置 `RS_DEBUG=<目录>`，失败处会保存截图。测试用 PDF 由 [tests/make_pdf.py](../tests/make_pdf.py) 现场生成：十页带文字层和目录的合成论文（第 7 页有供高亮的句子，目录项 Results 指向第 7 页），或无文字层的「扫描件」。

## 覆盖范围

### 单元与接口（[tests/test_research.py](../tests/test_research.py)）

| 测试 | 验证内容 |
| --- | --- |
| 版本、历史与冲突 | 乐观锁 409、40 版历史、非法父条目、父子成环、正文大小上限 |
| 文件、分段与隔离 | 上传校验、PDF 文件头、Range 请求、MIME 白名单、其他账户 404 |
| 未登录与跨站 | 401、跨站 Origin 拒绝、`Origin: null` 只能读取内核资源 |
| 位置、搜索、回收站 | 阅读位置、FTS 中文子串、回收站恢复、彻底删除、文件清理 |
| 备份与恢复 | 单篇导出、跨账户恢复后 ID 和关联不变、重复导入跳过、坏 zip 与篡改文件被拒绝 |
| Goodnotes | `.goodnotes` 包内 PDF/图片提取、非 zip 拒绝 |
| 迁移 | 重复迁移幂等、数据库版本高于程序时拒绝启动 |
| 元数据 | Crossref 与 arXiv 响应解析、DOI/arXiv 规范化 |

### BibTeX（[tests/research-bibtex.test.mjs](../tests/research-bibtex.test.mjs)）

`@string`、`#` 拼接、注释、LaTeX 重音；导入导出往返；按 DOI、arXiv 和近似标题判重。

### 浏览器端到端（[tests/research.cjs](../tests/research.cjs)）

1. **主验收场景**：设置密码 → 导入 PDF（自动读出标题和 DOI）→ 编辑作者、年份、标签 → 打开 PDF，跳到第 7 页高亮一句 → 选中另一句「插入笔记」，自动创建笔记并写入带标注链接的引文 → 输入 LaTeX 公式并自动保存 → 用画笔在第 7 页书写 → 从文献新建关联 Notebook，运行 NumPy + Matplotlib 生成图表 → 退出登录再登录 → PDF 回到第 7 页，两处高亮和笔迹恢复，笔记预览渲染公式 → 翻到第 1 页后点击引文，跳回第 7 页并闪烁标注 → Notebook 的图表输出已保存，「重启并全部运行」重新生成图表。
2. **账户隔离**：所有者导入的文献对成员不可见，成员接口返回空列表。
3. **iPad 与手机**：820×1180、1180×820、375×812 三种尺寸下，九个科研页面均无横向溢出；切换配色后 PDF 正常渲染。
4. **工具链**：BibTeX 导入（同 DOI 合并到已有文献，新条目新增）与导出（保留 `$\alpha$`）；全局搜索；Markdown 任务、表格、公式预览；插入图片后导出 .zip 再导入，图片和公式仍然显示；独立手写页笔迹保存；Notebook 死循环可中断、中断后可继续运行、增删和重排单元格、导出标准 .ipynb；整库备份 zip。
5. **同名文献与其他格式**：重复导入同名 PDF 时选择「仍然新建」，第一篇的笔记不出现在第二篇；Goodnotes 批注版作为新版本保存并与原件并排对照；无文字层的扫描件可按页阅读，搜索提示无结果；导入 .ipynb 不自动运行。
6. **分类、检索与实验数据**：新建研究项目并批量加入文献，按项目、状态、DOI 组合筛选；PDF 目录跳到第 7 页，全文搜索命中第 7 页并标出结果；用空白模板为同一篇文献新建第二份笔记；Notebook 上传 CSV 到 `/data/`，Pandas 读取并把结果写入 `results/`，5 秒时限终止死循环，时限、数据来源和依赖版本随 Notebook 保存；笔记中的链接打开对应 Notebook。

### 2026-12-14 修复新增

| 文件 | 内容 |
| --- | --- |
| `tests/research-autosave.test.mjs` | 自动保存器：放弃旧稿、冲突期间不发请求、换账号停止、重试 |
| `tests/research-conflict.cjs` | 双窗口：载入新版本、覆盖与副本、关闭窗口后冲突仍在、笔迹合并 |
| `tests/research-reader.cjs` | 分屏选择关联的 Markdown 并写入摘录；阅读器各项控件 |
| `tests/research-library.cjs` | BibTeX 判重与审阅；全局搜索；上传失败回滚；分段续传、取消、去重、存储面板 |
| `tests/research-notebook.cjs` | 运行中保存（刷新、切页、退出登录、完成）；ipynb 附件；输出上限与超时 |
| `tests/research-ink.cjs` | 局部擦除、撤销重做、套索缩放、合成笔事件的压感与防误触（非实机）、批注版 PDF |
| `tests/test_ipynb_roundtrip.py` | ipynb 往返与 nbformat 校验 |
| `tests/research-service.test.mjs` | `service.mjs` 透传并约束容量变量 |
| Quiz `tests/browser/research.e2e.mjs`、`research-flow.e2e.mjs` | 云端宿主中的下载次数、练习隔离，以及全流程验收 |

### 回归

现有测试全部保留并通过：账户、外观、日历、总览、刷题、Blog 草稿（`tests/*.cjs`、`tests/quiz-*.test.mjs`、`tests/test_*.py`）。

## 最近一次结果

2026-12-14 修复后的结果见[回归测试](Research-Regression-Testing.md)：Python 50 项、云端后端 20 项、浏览器 33 项通过，Quiz 完整 CI 通过，云端浏览器测试 6 项通过。

### 修复前（2026-12-14，macOS，Chrome，Node 26，Python 3.9）

| 套件 | 结果 |
| --- | --- |
| `python3 -B -m unittest discover -s tests -p 'test_*.py'` | 40 项通过，另有 11 项云端科研后端测试通过 |
| `node --test --test-concurrency=1 tests/*.cjs tests/*.test.mjs` | 28 项通过，0 失败，跳过 1 项依赖 NeurIPS 私有检出的测试 |
| 其中 `tests/research.cjs` | 6 项通过（含真实 Pyodide 运行） |

现有 CI 通过 Python 测试发现机制运行[科研前端语法检查及 BibTeX 测试](../tests/test_research_ui.py)。浏览器测试依赖 Chrome 和 Pyodide，目前只在本机运行。

## 未自动化的项目

- 真实 Apple Pencil 压感、掌托防误触和 iPadOS 系统共享面板：需要在 iPad 上人工检查。`research-ink.cjs` 用合成的 pen 和 touch 事件验证逻辑，不算实机验收。
- 发送到 Goodnotes 后在 Goodnotes 中续写同一份笔迹：依赖 Goodnotes 应用本身。
- Crossref/arXiv 在线查询与 arXiv PDF 下载：测试只验证解析逻辑，不访问外网。
- 超过 100 MB 的大 PDF 性能：本机接口支持 512 MB 和分段读取，尚未做压力测试。
