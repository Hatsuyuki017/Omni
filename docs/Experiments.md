# 实验监控

[返回 Omni](../README.md) · [Agent 命令和 Python SDK](../agent/README.md) · [桌面小组件](../macos/README.md)

## 在正式站试跑

1. 登录[实验监控](https://omnii.dev/omni/#experiments)，点击「添加设备」。选择机器类型，复制只显示一次的上报令牌。每台机器单独绑定。测试站与正式站的令牌互不通用。
2. 在实验机的 Python 环境中，从 Omni 项目根目录执行下面的命令。在登录提示中粘贴设备令牌。示例约一分钟，无需 GPU 或训练数据。

```sh
python3 -m pip install ./agent
omni login
omni run --project Demo --name Baseline -- python3 agent/examples/demo.py
```

3. 从总览的「实验监控」或「科研」进入实验页，展开 Baseline 查看进度和曲线。试跑结束后可在设备页撤销令牌，历史记录会保留。删除记录需另外操作。

## 在 Mac 个人版上试跑

1. 从项目根目录运行 `./start.sh`。若本机服务还在运行旧版代码，先重启它。
2. 打开[实验监控](http://127.0.0.1:4173/#/experiments)，点击「添加设备」，填写名称，选择「本机」。复制只显示一次的令牌。
3. 在另一个终端，从 Omni 项目根目录运行下列命令。将令牌粘贴到登录提示中。示例用约一分钟拟合一个数值，无需 GPU 或训练数据。

```sh
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install ./agent
omni login --url http://127.0.0.1:4173
omni run --project Demo --name Baseline -- python agent/examples/demo.py
```

4. 在「实验」页展开 Baseline，查看步数、预计结束时间、loss、weight 和日志。也可以在「总览」查看最近三项。Agent 每约 15 秒上报，页面每约 20 秒刷新。手动刷新只读取已到达的数据。

在已有 Python 环境中可直接安装 `./agent`。如需为真实项目记录进度，把训练循环的 `range(epochs)` 换成 `omni.track(range(epochs))`，每轮结束调用 `omni.log(loss=loss)`。包装启动命令也可以读取已有的终端输出。只掌握进程状态时，页面不显示百分比。

## SSH 服务器和云 GPU

登录[云端实验页](https://omnii.dev/omni/#experiments)，为每台机器单独创建设备。把 `agent/` 复制到训练机，用运行实验的 Python 环境安装。在该机器的终端执行以下命令。

```sh
python3 -m pip install ./agent
omni login
omni run --project NeurIPS26 --name baseline-v1 -- python train.py
```

- **已启动的任务**可用 `omni ps` 查找，再用 `omni attach PID` 观察。计时从接入开始，进程退出后结果未知。没有历史日志时无法恢复过去的进度。
- **常驻监测**可在 tmux 的独立窗口运行 `omni monitor`，在训练结束后继续上报设备状态和补传缓存。只运行 `omni run` 时，训练结束后设备心跳也会停止。使用 `omni sync` 可主动补传。临时实例销毁前先检查上报结果。
- **硬件数据**包括可用的整机 CPU、内存和 NVIDIA GPU。显存和利用率依赖 `nvidia-smi`。Mac 暂不采集 Apple GPU 使用率。
- **连接到本机和桌面**时，在云端「添加设备」选择「只读令牌」。本机「实验监控 → 设备 → 连接云端」粘贴令牌。本机服务运行期间约每 30 秒读取一次云端摘要，展开时再读取日志。云端数据只能在云端修改，本机可另设科研关联。断开连接会清除本机的令牌和内存摘要，云端可独立撤销令牌。若账户或设备失去连接，旧数据会标为失联。桌面仅显示本机所有者的运行中摘要。
- **提醒**在实验页点击「本页通知」并授权。页面打开期间会针对完成、失败、异常、连接中断和费用变化发送浏览器通知。浏览器可能限制后台刷新。关闭页面或 Mac 休眠期间无推送。90 秒无心跳显示失联，不据此判定失败。训练停滞阈值为 30 分钟，GPU 持续空闲按页面观察到的 10 分钟计算。
- **费用**在「设备 → 计费设置」填写人民币时薪、预算、开始、结束和到期时间。每台实例按一个人工填写的计费区间计算，同时运行多项实验只累计一次。所有活动实验都有预计结束时间时，以最晚一项估算合计。实例停机后请填结束时间，撤销令牌、实验结束或失联不会自动停止估算。Omni 不会控制实例开关机，也不会向供应商查询实际账单。
- **科研关联和对比**在实验详情里选择「关联科研资料」。项目和论文页面有反向入口，命令行的项目名只用于分组。可勾选多项实验，在「对比」中查看最新指标和下载 LaTeX 表格。中文表格需要支持中文的排版环境。浏览器沙箱 Notebook 可关联实验记录，原生 Jupyter 可使用 Python SDK。

## 数据与授权

设备令牌仅允许向对应设备写入采样。云端只读令牌可以读取该账户全部实验摘要、命令和日志，不能修改数据。两者都无法登录 Quiz。Agent 无需入站端口或 SSH 凭据。日志和命令参数会尝试脱敏，涉及敏感内容请使用 `omni run --no-log -- python train.py`。

云端将设备密钥摘要和加密记录保存在共享 SQLite，沿用账号外键和存储上限。每个账户最多 32 个活动令牌、500 项实验，云端实验密文另限 8 MiB。单次上报上限 128 KiB，最多保留 120 个指标采样点和最近 16,000 字符日志，完整日志需自行保存。删除实验不会终止进程，最近 1,024 个删除标识用于阻止离线补传恢复记录。科研资料备份和 LaTeX 导出均不包含完整实验历史。

本机账号与云端账号独立。本机只监听回环地址，数据和只读同步凭据保存在本机 SQLite 中，依靠操作系统文件权限保护。若在共享电脑上使用，请先为本机账户设置密码。桌面摘要和本机 Agent 凭据不会随着网页登录退出而清除。只读同步使用固定地址 `https://omnii.dev`，不跟随重定向。

## 云端发布与验证

Quiz 账号服务的普通 Omni API 需要用户会话。Agent 使用独立的 `POST /api/omni/agent` 和 Bearer 令牌，同样要求 Origin 与服务地址一致。网页管理请求走 `/api/omni/experiments`，沿用会话和 UID 校验。设备令牌不应放入查询字符串或浏览器 Cookie。

在独立的临时 Quiz 后端副本中验证。使用包含上述设备接口和科研模块的版本，`QUIZ` 指向该副本。以下命令从 Omni 根目录运行，只更新临时副本的生成文件。不要使用生产数据库或部署凭据。

```sh
python3 cloud/build.py "$QUIZ/server/omni"
cp cloud/omni.test.mjs "$QUIZ/tests/omni.test.mjs"
(cd "$QUIZ" && node --test tests/omni.test.mjs tests/policy.test.mjs)
python3 -B -m unittest discover -s tests -p 'test_*.py'
node --test tests/experiments.cjs tests/experiments-ui.mjs
QUIZ="$QUIZ" node --test tests/cloud-experiments.mjs
./macos/build.sh --test
```

浏览器测试需要 Playwright 和 Chrome。云端端到端测试还需要账号宿主的科研模块、Python 3.12 和 cryptography。它在回环地址启动临时 Quiz 站点并使用临时数据库。GPU 测试提供模拟采样，实际利用率应在带驱动的训练机上核对。
