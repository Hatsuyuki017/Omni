"""Command line for Linux servers, cloud instances and macOS."""
import argparse
import codecs
import getpass
import json
import os
from pathlib import Path
import re
import selectors
import signal
import sqlite3
import subprocess
import sys
import time
import warnings

from .client import AgentError, Client, DEFAULT_URL, encode
from .record import Run, command, now
from .report import Reporter, warn
from .resources import Sensors, output


def login(args):
    if args.token_stdin:
        token = sys.stdin.readline().strip()
    else:
        # getpass can otherwise silently fall back to echoing credentials.
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", getpass.GetPassWarning)
                token = getpass.getpass("Omni 设备令牌: ").strip()
        except (getpass.GetPassWarning, EOFError):
            raise AgentError("当前终端无法隐藏输入，请通过 --token-stdin 提供设备令牌") from None
    client = Client(args.url, token)
    reply = client.post(encode(dict(Sensors().sample(), sampledAt=now())))
    client.save()
    print("已绑定设备", reply.get("device", ""))


def processes(pid=None):
    try:
        target = ("-p", str(pid)) if pid else ("-u", str(os.getuid()))
        lines = output("ps", *target, "-o", "uid=,pid=,lstart=,state=,comm=").splitlines()
    except subprocess.CalledProcessError:
        return
    for row in lines:
        fields = row.split(None, 8)
        if len(fields) != 9 or int(fields[0]) != os.getuid() or fields[7].startswith("Z"):
            continue
        if pid or re.search(r"python|jupyter|ipykernel", fields[-1], re.I):
            yield int(fields[1]), " ".join(fields[2:7]), Path(fields[8]).name


def attach(client, args):
    if args.pid <= 0:
        raise AgentError("请输入大于零的进程 PID")
    item = next(processes(args.pid), None)
    if not item:
        raise AgentError("找不到当前用户的活动进程")
    run = Run(args.name or item[2], args.project, f"{item[2]} (PID {args.pid})")
    run.data.pop("git", None)
    reporter = Reporter(client, run)
    try:
        while item == next(processes(args.pid), None):
            time.sleep(2)
    finally:
        # Not our child: neither a stop request nor disappearance proves failure.
        reporter.finish("ended")


def watch(proc, events, run):
    output_tail = event_tail = ""
    decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
    with selectors.DefaultSelector() as poller:
        poller.register(events, selectors.EVENT_READ, "sdk")
        if proc.stdout:
            poller.register(proc.stdout, selectors.EVENT_READ, "output")
        while poller.get_map():
            ready = poller.select(timeout=.2)
            if not ready and proc.poll() is not None:
                break  # descendants may have inherited stdout
            for key, _ in ready:
                block = os.read(key.fd, 65536)
                if not block:
                    poller.unregister(key.fd)
                elif key.data == "output":
                    try:
                        sys.stdout.buffer.write(block)
                        sys.stdout.buffer.flush()
                    except BrokenPipeError:
                        pass
                    lines = re.split(r"[\r\n]", output_tail + decoder.decode(block))
                    output_tail = lines.pop()
                    if len(output_tail) > 32000:
                        output_tail = "[long line omitted]"
                    for line in lines:
                        if line:
                            run.line(line)
                else:
                    lines = (event_tail + block.decode("utf-8", "replace")).split("\n")
                    event_tail = lines.pop()[:4096]
                    for line in lines:
                        try:
                            event = json.loads(line)
                            run.progress(event.get("step"), event.get("total"), event.get("metrics"))
                        except (AttributeError, TypeError, ValueError, OverflowError, RecursionError):
                            continue
        if output_tail:
            run.line(output_tail + decoder.decode(b"", final=True))
        return proc.wait()


def launch(client, args):
    cmd = args.command
    if cmd[:1] == ["--"]:
        cmd = cmd[1:]
    if not cmd:
        raise AgentError("请提供命令，如 omni run -- python train.py")
    label = Path(cmd[0]).name
    if len(cmd) > 1 and cmd[1].endswith(".py"):
        label = Path(cmd[1]).name
    run = Run(args.name or label, args.project, label if args.no_log else command(cmd), keep_log=not args.no_log)
    events, writer = os.pipe()
    os.set_blocking(writer, False)
    reporter = Reporter(client, run)
    code = 127
    handlers = {}
    try:
        try:
            proc = subprocess.Popen(cmd, stdout=None if args.no_log else subprocess.PIPE,
                                    stderr=None if args.no_log else subprocess.STDOUT, pass_fds=(writer,),
                                    env=dict(os.environ, PYTHONUNBUFFERED="1", OMNI_EVENT_FD=str(writer)))
        finally:
            os.close(writer)
        with proc:
            for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
                handlers[sig] = signal.signal(sig, lambda signum, frame: proc.send_signal(signum))
            code = watch(proc, events, run)
    finally:
        for sig, handler in handlers.items():
            signal.signal(sig, handler)
        os.close(events)
        status = "completed" if code == 0 else "cancelled" if code in (-2, -15, -1, 130, 143) else "failed"
        reporter.finish(status, code)
    return code if code >= 0 else 128 - code


def main(argv=None):
    parser = argparse.ArgumentParser(prog="omni")
    commands = parser.add_subparsers(dest="action", required=True)
    auth = commands.add_parser("login", help="绑定此设备")
    auth.add_argument("--url", default=DEFAULT_URL, help="Omni 源站，默认 %(default)s")
    auth.add_argument("--token-stdin", action="store_true", help="从标准输入读取令牌")
    commands.add_parser("sync", help="补传本机缓存")
    commands.add_parser("monitor", help="持续上报设备状态并补传缓存")
    commands.add_parser("ps", help="列出可监测的本机 Python 进程")
    execute = commands.add_parser("run", help="执行并监测一条命令")
    existing = commands.add_parser("attach", help="观察已启动的进程")
    for p in [execute, existing]:
        p.add_argument("--name")
        p.add_argument("--project", default="")
    existing.add_argument("pid", type=int)
    execute.add_argument("--no-log", action="store_true", help="不采集终端输出")
    execute.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args(argv)
    try:
        if args.action == "ps":
            for pid, started, name in processes():
                print(pid, started, name)
        elif args.action == "login":
            login(args)
        else:
            client = Client.load()
            if args.action == "run":
                return launch(client, args)
            if args.action == "attach":
                attach(client, args)
            elif args.action == "sync":
                print("已同步", client.sync())
            elif args.action == "monitor":
                reporter = Reporter(client)
                try:
                    while True:
                        time.sleep(60)
                finally:
                    reporter.stop.set()
    except KeyboardInterrupt:
        return 130
    except (AgentError, ValueError, OSError, sqlite3.Error, subprocess.SubprocessError) as exc:
        warn(str(exc))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
