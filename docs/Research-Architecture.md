# Omni 科研模块架构

[返回 Omni](../README.md) · [待实现清单](Research-Roadmap.md) · [进度](Research-Progress.md) · [测试](Research-Testing.md)

科研模块把一篇文献作为入口，串起 PDF 阅读、标注、阅读笔记、Markdown 文档、手写、Goodnotes 批注版和 Jupyter 实验。它与 Omni 共用账户、会话和外观设置，前端沿用 Quiz Ledger 的样式变量，所以全部配色、深色纸张、字体和中英文切换都直接生效。

## 运行位置

| 部分 | 位置 | 说明 |
| --- | --- | --- |
| 数据与 API | 本机 `server.py` + [omni_research.py](../omni_research.py) | 只监听 127.0.0.1，每个请求按登录账户过滤 |
| 大文件 | `~/Library/Application Support/Omni/research/<账户 ID>/<sha 前两位>/<sha256>` | 按内容寻址，权限 0700，同一文件只存一份 |
| PDF 渲染 | 浏览器，PDF.js 6.5.438（`public/vendor/pdfjs/`） | 原 PDF 不被修改，批注和笔迹另存 |
| Python | 浏览器沙箱 iframe 中的 Web Worker，Pyodide 314.0.8（Python 3.14.2） | 不在 Omni 服务进程中执行任何用户代码 |
| 元数据查询 | 服务端代为请求 Crossref 或 arXiv | 只发送用户输入的 DOI 或 arXiv 编号 |

上表说明本机版。云端共用 Quiz Ledger 的登录会话，按账号独立保存科研资料，详见[云端兼容](#云端兼容)。

## 数据模型

所有条目存在 `research_items` 一张表中，主键为 `(user_id, id)`，正文是带版本号的 JSON。

| kind | 用途 | 主要字段 |
| --- | --- | --- |
| `paper` | 文献 | 作者、年份、期刊/会议、DOI、arXiv、摘要、标签、状态、收藏、项目、主 PDF |
| `project` | 研究项目，可多级嵌套 | 父项目、说明 |
| `attachment` | PDF、补充材料、Goodnotes 批注版或 `.goodnotes` 备份 | sha256、文件名、MIME、大小、角色、标签 |
| `annotation` | 高亮、下划线、批注 | 附件 ID、页码、页内矩形（PDF 单位）、引文、颜色、评论 |
| `note` | 单篇文献的阅读笔记 | Markdown 文本、模板、关联 |
| `doc` | 独立 Markdown 文档 | Markdown 文本、导入的图片 |
| `ink` | 手写：PDF 页面笔迹或独立手写页 | 模式、附件 ID、每页笔画（点坐标、压力、颜色、粗细、工具） |
| `notebook` | Jupyter Notebook | nbformat 4 JSON、关联、数据文件、运行环境记录、时限 |
| `template` | 笔记模板 | Markdown 文本、默认标记 |

辅助表：

- `research_revisions`：`paper`、`note`、`doc`、`ink`、`notebook` 每次保存前的版本，每条最多保留 40 个，可在编辑器「历史」中查看和恢复。
- `research_links`：由正文 `links` 字段生成的关联索引，用于反向链接（例如文献页列出引用它的 Notebook）。
- `research_files`：账户拥有的文件索引。上传时校验 sha256，PDF 还会检查文件头。
- `research_positions`：每份 PDF 的阅读位置（页码、页内偏移、缩放）。
- `research_fts`：FTS5 trigram 全文索引，支持中文子串搜索；少于 3 个字符时改用 LIKE。
- `research_meta`：记录结构版本。数据库版本高于程序版本时拒绝启动，避免旧程序写坏新数据。

### 一致性与并发

- 每次 `PUT /api/research/items/<id>` 必须带上读取时的 `version`。版本不符返回 409，编辑器显示冲突条，用户可复制自己的版本、采用对方版本或覆盖。
- 编辑器自动保存（默认 0.8–1.2 秒防抖），同时把草稿写入浏览器 localStorage（按账户和条目区分）。断网或服务停止时草稿保留，下次打开提示恢复。
- 自动保存器（`api.js` 的 `autosaver`）记录所属账号和一个 `epoch`。「载入新版本」「放弃草稿」会先等进行中的保存结束，再丢弃未保存的修改，被放弃的旧稿永远不会再发出请求。冲突期间继续输入只更新草稿，不发请求。账号变化后停止保存并保留草稿。基于旧版本的草稿在打开时单独提示，可另存为副本或放弃。
- 笔迹冲突按笔画 ID 做三方合并（`ink.js` 的 `mergeStrokes`），两个窗口各自新增的笔画都保留，删除以删除方为准。
- 云端里科研与练习模块共用一个 document。科研根节点、对话框和提示都带 `data-scope="research"`，`[data-act]` 点击不再冒泡；练习模块的全局处理也跳过其他范围（Quiz `js/app.js` 的 `foreign()`）。
- 删除先进入回收站（`deleted_at`），可恢复或彻底删除。删除文献会连带其子条目。未被任何条目或历史版本引用的文件需在「管理」中手动清理。
- 父子关系禁止成环，父条目必须属于同一账户。

## 接口

全部位于 `/api/research/`，需要登录。跨站请求按 `Origin`/`Sec-Fetch-Site` 拒绝。

| 方法与路径 | 作用 |
| --- | --- |
| `GET items[?trash=1]` | 列表。短条目带正文，长文档只带元数据和摘要 |
| `GET/PUT/DELETE items/<id>[?purge=1]` | 读取、保存、移入回收站或彻底删除 |
| `POST items/<id>/restore` | 从回收站恢复 |
| `GET items/<id>/history[/<v>]` | 历史版本 |
| `GET positions`，`GET/PUT positions/<id>` | 阅读位置 |
| `GET search?q=&kinds=` | 全文搜索：按空白逐词 AND，引号内为短语；3 个字符以上走 FTS5 trigram，较短走转义后的 LIKE；索引含 Notebook 源码、`arXiv:` 编号和 citekey，不含 PDF 正文与 Notebook 输出 |
| `POST files`，`GET files`，`GET files/<sha>` | 单次上传（原始字节），文件列表（大小与引用条目），下载（支持 Range） |
| `POST uploads`，`GET/PUT/DELETE uploads/<id>[?offset=N]`，`POST uploads/<id>/complete` | 分段续传：每段 ≤ 4 MiB，offset 不符返回 409 并给出当前位置，完成时校验 sha256；服务器已有相同内容时直接返回 |
| `GET usage` | 生效的容量上限、已用空间、未完成上传 |
| `POST files/<sha>/goodnotes` | 读取 `.goodnotes` 包内的 PDF 和图片 |
| `POST metadata`，`POST fetch-pdf` | DOI/arXiv 元数据，下载 arXiv PDF |
| `GET export[?id=<文献>]`，`POST import[?overwrite=1]` | 整库或单篇文献的 zip 备份与恢复 |
| `POST collect` | 清理未引用文件 |

下载只对 PDF、常见图片和纯文本返回原 MIME，其余一律 `application/octet-stream`，防止上传的 HTML 在 Omni 源下执行。

### 备份格式

zip 内含 `manifest.json`（格式名、结构版本、条目、阅读位置）和 `files/<sha256>`。恢复时按层级顺序写入并逐个校验 sha256，文件损坏即整体拒绝。保留原 ID，因此笔记中的页码引用和关联在恢复后仍然有效。默认跳过已存在的条目，选择覆盖时以备份为准。

## 前端

入口 [public/research/index.js](../public/research/index.js)，在 [omni.js](../public/omni.js) 的「科研」标签中按需加载。路由一次只运行一个视图：前一个视图先保存并退出，再打开下一个。

| 模块 | 内容 |
| --- | --- |
| `api.js` | 请求封装、缓存、草稿、自动保存器 |
| `library.js` | 文献库、项目树、筛选、批量操作、重复检测、BibTeX、文献页、附件 |
| `bibtex.js` | BibTeX 解析与导出、重复判断、引用键 |
| `pdf.js`、`reader.js` | PDF.js 封装、阅读器、标注、搜索、目录、缩略图、对照视图 |
| `editor.js`、`markdown.js` | 笔记与 Markdown 编辑器、模板、预览、目录、引用、历史、导入导出 |
| `ink.js` | 手写图层与独立手写页 |
| `goodnotes.js` | 发送、回传批注版、关联与 `.goodnotes` 检查 |
| `notebook.js`、`kernel*.js`、`sanitize.js` | Notebook 编辑与内核 |
| `manage.js` | 模板、备份恢复、回收站、文件清理 |
| `zip.js`、`ui.js` | zip 读写、对话框和通用组件 |

### 笔记引用

插入笔记的摘录写成 `[原文第 7 页](omni://<标注 ID>)`。点击时，如果该 PDF 正在分屏中打开，直接滚动到标注并闪烁提示，否则跳到文献阅读页再定位。`omni://<附件 ID>#p7` 指向某页，`[[标题]]` 链接同库条目，`[@citekey]` 显示为引用。

### 手写

笔画以 PDF 坐标保存（与缩放无关），包含压力，支持画笔、荧光笔、整笔橡皮擦、局部擦除（把笔画切开）、套索（移动、改色、删除、放大缩小）、撤销重做和「仅 Apple Pencil」防误触。即使没开「仅 Pencil」，笔落下时以及抬起后 600 ms 内的手指触摸也会被忽略。阅读器的「导出批注版」生成一份新 PDF，高亮写成 Highlight 批注，下划线和笔迹写成 Ink 批注，Goodnotes 和其他阅读器可直接打开；原 PDF 不改。PDF 笔迹按附件保存为一个 `ink` 条目，每页一组笔画；独立手写页可选空白、横线、方格、点阵背景，并导出 PNG 或 SVG。笔画始终是可编辑的矢量数据，原 PDF 不被改写。

### Notebook 隔离

1. 页面创建 `<iframe sandbox="allow-scripts">`，加载 `research/kernel.html`。沙箱为不透明源，没有 Cookie、存储、表单和弹窗权限，无法调用 Omni API。
2. `kernel-frame.js` 写入内容安全策略：脚本和网络只允许 `/research/`、`/vendor/pyodide/` 和 jsDelivr 的 Pyodide 目录。
3. Pyodide 在 iframe 内的经典 Worker 中运行（Chrome 不允许不透明源从 blob 启动模块 Worker）。
4. 服务端仅对内核资源允许 `Origin: null` 的 GET，并附加 CORP/CORS 头。
5. 中断和超时通过销毁并重建 iframe 实现。WebAssembly 内核没有可用的 SharedArrayBuffer 中断通道，因此中断后变量需重新计算。已保存的代码和输出不受影响。
6. 数据文件在启动内核时复制到 `/data/`，结果写入 `results/` 后可另存为文献附件。每次运行记录 Pyodide、Python 和已加载包的版本。
7. 运行中的输出分批保存（图像约 2 秒、文本约 10 秒、单元格结束时立即）。头部只在服务器确认后才显示「已保存」，运行中显示「已显示的输出已保存 / 尚未保存」。被刷新切断的单元格标为「运行已中断」。Matplotlib 使用 `module://_omni_mpl` 后端，`plt.show()` 立即出图。
8. 输出上限为每个单元格 2 MiB（文本 256 KiB），每个 Notebook 8 MiB，超出部分显示 `[Omni]` 标记。Worker 对 stdout 限流，内核崩溃后下次运行自动重建。
9. `.ipynb` 导入保留全部字段（包括附件和未知 metadata），导出时按 nbformat 规范清理，附件中的位图经校验后渲染。

`python3 tools/fetch_pyodide.py` 会把运行时和 NumPy、Pandas、Matplotlib 及依赖下载到 `public/vendor/pyodide/`（约 30 MB，已 gitignore，逐个核对 sha256）。没有本地副本时从 jsDelivr 加载。

## Goodnotes 兼容范围

- [Goodnotes 官方导出说明](https://support.goodnotes.com/hc/en-us/articles/7353742824975-Export-documents-or-pages)：`.goodnotes` 是只能在 Goodnotes 中打开的原生格式；PDF 导出分「可编辑」（笔迹保存为 PDF 批注）和「扁平化」。
- 社区要求开放格式的[建议帖](https://feedback.goodnotes.com/forums/191274-customer-suggestions-for-goodnotes/suggestions/40953457-open-data-format-for-goodnotes)至今未获官方采纳，没有公开的笔迹格式说明。
- Omni 支持：发送原 PDF（iPad 打开系统共享面板，Mac 下载文件）；把 Goodnotes 导出的 PDF 作为带编号和时间的新版本保存，与原件并排对照；保存 Goodnotes 分享链接；上传 `.goodnotes` 备份并提取其中的 PDF 和图片。
- 不支持：在 Omni 中直接编辑 `.goodnotes` 内的笔迹并写回。Roadmap 中该项保持未完成。

## 云端兼容

[构建脚本](../cloud/research/prepare.py)按照文件清单打包科研前端、PDF.js 和 Python 后端，共用本机版的文献与笔记格式。[云端接口](../cloud/research/service.mjs)从 Quiz Ledger 的登录会话取得 UID，核对请求中的账号后，再由[科研后端](../cloud/research/research_backend.py)处理 `/api/research/*`。Notebook 中的用户代码在浏览器沙箱内运行。

云端为每个账号单独维护 SQLite 索引。请求期间索引在内存里打开，保存时使用按 UID 派生的密钥，通过 AES-256-GCM 加密索引和附件。服务器先写入附件，再原子替换加密索引。云端科研库单独保存在持久盘上，备份账号数据库时还要备份科研目录，密钥另行保管。

| 云端限制 | 上限 |
| --- | --- |
| 单个附件 | 16 MiB |
| 每个账号的附件 | 合计 32 MiB，最多 512 个 |
| 每个账号的 SQLite 索引 | 16 MiB，最多 2,048 条科研条目 |
| 单次备份或恢复 | 52 MiB，恢复时还会检查解压大小及各附件的上限 |
| 全站科研资料 | 256 MiB，另保留 128 MiB 磁盘余量 |

上表是默认值。宿主可通过 `OMNI_RESEARCH_FILE_MIB`、`OMNI_RESEARCH_ACCOUNT_MIB`、`OMNI_RESEARCH_ACCOUNT_FILES`、`OMNI_RESEARCH_SITE_MIB`、`OMNI_RESEARCH_RESERVE_MIB` 调整，`service.mjs` 只把这 5 个变量传给后端。单个附件最多 48 MiB，因为文件要整体解密，受响应和内存上限约束。预留空间最少 16 MiB。分段上传的临时数据逐段 AES-GCM 加密，24 小时后清理，计入配额。

本机与云端分别保存。要迁移资料，在来源端导出单篇文献或整个科研库的 ZIP，确认登录了目标账号后，在「科研 → 管理 → 从备份恢复」手动导入。导出的 ZIP 包含可直接读取的资料。请妥善保管原件和备份，先确认导入的文献、关联笔记与附件均可打开，再清理源端副本。

## 可扩展存储

条目、版本、链接、全文索引、配额和上传会话需要事务和查询，所以放在 SQLite 里。附件按内容哈希寻址，写入后不再改，适合放对象存储。两者只通过 `research_files.sha256` 关联。文件读写已收敛为 `put/get/delete/exists/size` 接口：本机实现是 `omni_research.LocalObjects`，云端实现是 `research_backend.VaultObjects`。目前没有接入 S3/R2，也没有购买任何资源。

- **对象键**：
  - 本机：`research/<uid>/<sha[:2]>/<sha>`。
  - 云端加密卷：`production-v1/<sha256("omni/production/v1/"+uid)>/research/<HMAC(name_key, sha)>.enc`。
  - 分段：`…/uploads/<HMAC(name_key, "upload:<id>:<start>")>.enc`。
  - 将来接 S3 时建议用 `omni-research/v1/<账号哈希>/objects/<HMAC>`，键里不出现明文的 uid 和 sha。
- **加密**：
  - AES-256-GCM，每个账号一个密钥，由宿主从应用密钥和 uid 派生。
  - 每个对象用随机 96 位 nonce，格式为 `OMR1‖nonce‖密文+tag`。
  - associated data 标明用途：附件为 `file:<sha>`，分段为 `upload:<id>:<start>`，索引为 `index`。
  - 接 S3 时也先在客户端这样加密，存储服务自带的加密只作补充。
- **配置**：
  - 现有的 5 个 `OMNI_RESEARCH_*` 变量。
  - 将来可加 `OMNI_RESEARCH_STORE=vault|s3` 和 `OMNI_RESEARCH_S3_ENDPOINT/BUCKET/REGION`，默认 `vault`，凭据放在宿主的 secret 中。
- **迁移步骤**：
  1. 在共享锁下备份 `production-v1`，应用密钥另外保管。
  2. 部署包含新接口但仍用 vault 的版本，观察一段时间。
  3. 逐个账号把 `research/*.enc` 原样复制到对象存储（密文不变，不用重新加密），复制后核对数量和大小。
  4. 切换 `OMNI_RESEARCH_STORE`，读不到时回退到本地卷。
  5. 观察期结束后才清理本地卷。
- **回滚**：把 `STORE` 改回 `vault`，再把观察期内新写入的对象复制回本地卷。两边的键和格式相同，直接复制即可。数据库快照始终保存在本地卷。
- **接入 S3 前还需要**：多副本之间的锁和提交顺序（先写对象，再提交索引，最后清理），以及最终一致性下 `exists` 的语义。

