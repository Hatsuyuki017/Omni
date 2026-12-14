# Omni 测试站 Agent 与 Python SDK

此版本仅供受邀测试，使用独立虚拟环境和模拟数据。不要连接真实训练任务或提交真实日志。支持 Linux、macOS 和 Python 3.9 以上版本，运行时只用 Python 标准库。每个 SSH 主机、云实例或本机各用一个设备令牌。

## 测试站访问

测试版仅接受测试站和回环地址。Agent 与本机服务默认读取 `~/.config/omni-cloud-test/invite.txt`，也可设置 `OMNI_TEST_INVITE_FILE` 指定只有本人可读的口令文件。文件仅含测试口令，不要加入 Git、打包或共享。设备令牌和访问口令分开管理，门禁会话仅在进程内存中缓存。会话过期后会自动重新验证。回环模式无需口令。请勿在装有正式版 `omni` 包的 Python 环境中混装。

## 绑定

1. 在 Omni 的「实验监控」中选「添加设备」，填写名称和类型，复制一次性显示的设备令牌。只读令牌用于云端镜像，不能用于 Agent 上报。
2. 在执行训练的 Python 环境中，从 Omni 项目根目录运行下列命令。也可以单独复制整个 `agent/` 目录到远端，在其上级目录安装。

```sh
python3 -m pip install ./agent
omni login
```

如果训练机不方便复制源码，也可从项目根目录运行 `python3 -m pip wheel --no-deps ./agent -w agent/dist`，将生成的 `.whl` 复制到训练机，用 `python3 -m pip install omni_agent_qa-0.1.0-py3-none-any.whl` 安装，再运行 `omni login`。

登录时粘贴设备令牌，输入不会回显。默认目标是 `https://omni-test-hatsuyuki017.onrender.com`，需要该站已部署实验 API。只发起出站连接，不要求 SSH 密码。使用本机测试服务时，请从项目根目录运行 `python3 tools/dev_sandbox.py --widget`，再在独立终端运行以下命令，并粘贴本机测试网页创建的令牌。

```sh
omni login --url http://127.0.0.1:14173
```

自动化环境可用 `omni login --token-stdin` 从标准输入读取单行令牌。不要把令牌写在命令行参数、共享脚本或代码仓库里。运行 `python3 -m omni` 与运行 `omni` 等效。

## 启动和接管

```sh
omni run --project NeurIPS26 --name baseline-v1 -- python train.py --epochs 100
omni run --no-log -- python train.py
omni ps
omni attach 12345 --name running-job
```

- `run` 执行一条命令并返回其退出码。正常退出标为完成，非零退出标为失败，常见中断信号标为取消。放在 tmux 或 nohup 中时，包裹整个 `omni run` 命令。
- 默认合并标准输出和错误输出，原样显示在终端。尝试从带换行或回车的 `Epoch [3/10]`、`Step 5/20`、tqdm 进度行和 `loss: 0.25` 等格式提取进度及指标。SDK 上报的步骤优先。没有总量时不会猜测百分比。日志中的 CUDA OOM、NaN、Inf 以及有明确总量但进度停滞 30 分钟都会触发提示。
- `--no-log` 不收集终端输出和命令参数，仍记录实验名、启动程序名、Git 版本、设备数据及 SDK 指标。普通模式会尝试隐藏常见的 password、token、API key 参数、Bearer 凭据和内嵌命令脚本。自动脱敏无法识别所有秘密，处理敏感数据时请用 `--no-log`，不要在名称、项目或指标中放入私密信息。
- `ps` 仅列出当前用户的 Python 和 Jupyter 相关进程。`attach` 进入前台观察指定 PID，从接入时开始计时。它无法读取此前输出、推断百分比或取得退出码。按 Ctrl+C 停止观察时原进程继续运行。进程消失或停止观察均标为「已结束 · 结果未知」。
- `run`、`attach` 和独立 SDK 会在实验期间上报整机数据。若希望实验结束后继续查看设备状态和补传记录，可另开终端持续运行 `omni monitor`。没有心跳表示最近没有收到采样，不能据此断定实例已关机或停止计费。

## 记录精确进度

使用 `omni run` 启动下列示例脚本即可验证。把训练循环换成实际代码，在每轮结束时传入数值指标。

```python
import time
import omni

for epoch in omni.track(range(10)):
    time.sleep(3)
    omni.log(loss=1 / (epoch + 1), accuracy=(epoch + 1) / 10)
```

`track` 按已完成的迭代数计步。对无法取长度的生成器，可传 `total=100`。若自行维护计数，可改为 `omni.log(step=epoch + 1, total=100, loss=loss)`。预计剩余时间依据截至当前的每步平均耗时计算，第一步完成前不会估算。双层循环建议仅跟踪外层，或手动传入全局步数和总步数。指标名以英文字母开头，最多 48 位，后续可用字母、数字、下划线、点、斜杠和短横线。张量请先取 `.item()`。

在服务器或本机原生 Jupyter 内核中也可以独立运行，无需 `omni run`。使用上下文管理器使结束状态明确。

```python
import omni

with omni.init(project="Demo", name="Notebook", total=3) as run:
    for i in range(3):
        run.log(step=i + 1, loss=1 / (i + 1))
```

上下文内异常会继续抛出，同时报告实验失败。单独使用 `omni.track` 或 `omni.log` 会创建隐式会话，完成后可调用 `omni.finish()`。仅靠解释器退出无法确认结果，将标为「已结束 · 结果未知」。在 `omni run` 下同一进程的 SDK 数据归入命令行创建的实验，其名称、项目和退出状态由启动命令决定。浏览器沙箱中的 Pyodide Notebook 没有宿主机进程和设备凭据，不能直接使用此安装方式。

## 数据、离线和排错

- 约每 15 秒采集整机 CPU、内存及前 8 块可读 NVIDIA GPU 的显存（MiB）和利用率。GPU 依赖 `nvidia-smi`，没有该程序时仍上报其他可用数据。Apple Silicon 暂无独立 GPU 采样。设备共享时这些数字代表整机。
- 数据以最新快照为准。每次最多保留 32 项指标、120 个历史采样点和末尾 16,000 字符日志，接近 128 KiB 上限时会进一步抽稀或截短。事件管道在高负载下可能跳过中间点。若需要完整日志，请另外保存在实验机。
- 设备配置和未发送的数据位于 `~/.omni-test/`，目录权限 700，设备令牌文件权限 600。可设置 `OMNI_HOME` 选择独立目录。配置和缓存保存在本机，未额外加密。不要将其加入镜像、共享盘或备份仓库。
- 网络请求放在后台线程。每个绑定最多缓存最近 256 条不同实验或设备的最新快照。运行中自动重试，结束时最多短暂等待上报。断线后可用 `omni sync` 手动补传。临时实例销毁前应先确认补传成功。本地目录被清除后无法恢复尚未发送的记录。
- HTTP 401 通常意味着令牌无效或已撤销，403 可能使用了只读令牌，404 请核对站点是否部署了实验 API，507 请检查账户实验容量。换绑令牌不会把旧设备缓存转给新设备。切换前请先同步，令牌泄露时请立即在 Omni 中撤销。
