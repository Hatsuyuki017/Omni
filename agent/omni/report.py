"""Sampling and transport stay off the training thread."""
import sqlite3
import sys
import threading

from .client import AgentError
from .record import now
from .resources import Sensors

INTERVAL = 15


def warn(message):
    print("Omni:", message, file=sys.stderr)


class Reporter:
    def __init__(self, client, run=None):
        self.client, self.run = client, run
        self.stop = threading.Event()
        self.ready = threading.Event()
        self.latest = {"gpu": []}
        self.state = threading.Lock()
        self.sensors = Sensors()
        self.error = None
        self.thread = threading.Thread(target=self.loop, daemon=True)
        self.thread.start()

    def publish(self, status="running", code=None):
        # Do not let an in-flight sample overwrite a terminal snapshot.
        with self.state:
            if self.stop.is_set():
                return False
            snapshot = dict(self.latest, sampledAt=now())
            if self.run:
                snapshot["run"] = self.run.snapshot(status, code)
            try:
                self.client.queue(snapshot)
                return True
            except (sqlite3.Error, ValueError, OSError) as exc:
                warn(f"本次采样未写入缓存 ({type(exc).__name__})")
                return False
            finally:
                if status != "running":
                    self.stop.set()

    def sync(self):
        try:
            self.client.sync(limit=8)
            self.error = None
        except (AgentError, sqlite3.Error, OSError) as exc:
            if str(exc) != self.error:
                self.error = str(exc)
                warn(f"{exc}，记录暂存本机，稍后运行 omni sync 补传")

    def loop(self):
        while not self.stop.is_set():
            self.latest = self.sensors.sample()
            self.ready.set()
            if self.publish():
                self.sync()
            self.stop.wait(INTERVAL)
        if self.run:
            self.sync()

    def finish(self, status, code=None):
        # Reuse the existing network thread, including from an atexit hook.
        self.ready.wait(.2)
        self.publish(status, code)
        self.thread.join(3)
        if self.thread.is_alive():
            warn("结束状态已缓存，稍后运行 omni sync 补传")
