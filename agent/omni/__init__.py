"""Omni SDK. Report to the wrapping CLI or start a standalone notebook run."""

import atexit
import json
import math
from numbers import Real
import os
from pathlib import Path
import sqlite3
import sys

from .client import AgentError, Client
from .record import Run, number
from .report import Reporter, warn

_active = None


class Session:
    def __init__(self, name, project, total):
        self.owner = os.getpid()
        self.reporter = None
        self.fd = os.getenv("OMNI_EVENT_FD")
        self.current = None
        self.closed = False
        if not self.fd:
            try:
                client = Client.load()
                label = name or Path(sys.argv[0]).name or "Python"
                self.reporter = Reporter(client, Run(label, project, "Python SDK", total))
            except (AgentError, OSError, sqlite3.Error) as exc:
                warn(f"{exc}，继续运行，未启用上报")
        elif total:
            self.log(step=0, total=total)

    def log(self, step=None, total=None, **metrics):
        if self.closed or self.owner != os.getpid():
            return
        step = self.current if step is None else step
        values = {}
        for key, value in metrics.items():
            if len(key) <= 48 and len(values) < 32 and isinstance(value, Real):
                if number(value) or (not isinstance(value, int) and not math.isfinite(value)):
                    values[key] = float(value)
        if self.reporter:
            self.reporter.run.progress(step, total, values)
        elif self.fd:
            # Nonblocking writes let a slow parent miss a point without stalling a GPU job.
            event = dict(step=step, total=total, metrics=values)
            try:
                raw = (json.dumps(event, ensure_ascii=False) + "\n").encode()
                if len(raw) <= 4096:
                    os.write(int(self.fd), raw)
            except (OSError, TypeError, ValueError):
                pass

    def finish(self, status="completed"):
        global _active
        if self.closed or self.owner != os.getpid():
            return
        self.closed = True
        if self.reporter:
            self.reporter.finish(status if status in ("failed", "completed", "cancelled", "ended") else "ended")
        if _active is self:
            _active = None

    def __enter__(self):
        return self

    def __exit__(self, err, value, traceback):
        self.finish("cancelled" if err is KeyboardInterrupt else "failed" if err else "completed")


def init(name=None, project="", total=None):
    """Start an explicit run. In a notebook prefer 'with omni.init(...) as run:'."""
    global _active
    if _active:
        _active.finish()
    _active = Session(name, project, total)
    return _active


def log(step=None, total=None, **metrics):
    (_active or init()).log(step, total, **metrics)


def track(iterable, total=None):
    """Like enumerate, progress counts completed iterations from one."""
    session = _active or init()
    if total is None:
        try:
            total = len(iterable)
        except TypeError:
            pass
    session.log(step=0, total=total)
    try:
        for i, item in enumerate(iterable, 1):
            session.current = i
            yield item
            session.log(step=i, total=total)
    finally:
        session.current = None


def finish(status="completed"):
    if _active:
        _active.finish(status)


# An implicit session can't infer interpreter exit status. Keep this distinct
# from a verified successful exit (CLI) or an explicit context manager.
atexit.register(finish, "ended")
