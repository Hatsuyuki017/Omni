"""Build self-contained snapshots, including when the dashboard is offline."""

import copy
import math
from numbers import Real
import re
import shlex
import threading
import time
import uuid

from .resources import revision


def now():
    return time.time_ns() // 1_000_000


_SECRET = r"(?:password|passwd|passphrase|secret|token|api[-_]?key|access[-_]?key|auth(?:orization)?|cookie|credential|private[-_]?key)"
_SENSITIVE = re.compile(_SECRET, re.I)
# Hide the remainder of a matching line, including quoted / multi-word values.
_SECRET_LINE = re.compile(_SECRET + r"""["']?\s*(?:[:=]|\s).*""", re.I)
_BEARER = re.compile(r"\b(?:bearer|basic)\s+\S+|https?://[^/\s]+:[^/\s]+@", re.I)
_PROGRESS = re.compile(r"\b(?:epoch|step|iteration|iter)\s*[:=]?\s*[\[(]?(\d+)\s*/\s*(\d+)", re.I)
_TQDM = re.compile(r"\d{1,3}%\|.*?\|\s*(\d+)\s*/\s*(\d+)")
_METRICS = re.compile(r"\b(loss|accuracy|acc|lr|val_loss|val_acc|val_accuracy)\s*[:=]\s*"
                      r"([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)", re.I)
_KEY = re.compile(r"[A-Za-z][A-Za-z0-9_./-]{0,47}")


def redact(text):
    return _BEARER.sub("[redacted]", _SECRET_LINE.sub("[redacted]", text))


def command(args):
    result = []
    hide = False
    for arg in args:
        if hide:
            result.append("[redacted]")
            hide = False
        elif arg in ("-c", "--eval"):
            # Inline code can contain arbitrary credentials.
            result.append(arg)
            hide = True
        elif _SENSITIVE.search(arg.partition("=")[0]):
            key, separator, _ = arg.partition("=")
            result.append(redact(key) + ("=[redacted]" if separator else ""))
            hide = not separator and key.startswith("-")
        else:
            result.append(redact(arg))
    return shlex.join(result)[:1000]


def number(value):
    return isinstance(value, Real) and not isinstance(value, bool) and abs(value) < 1e100


class Run:
    def __init__(self, name, project, cmd, total=None, keep_log=True):
        self.lock = threading.Lock()
        self.keep_log = keep_log
        self.manual = False
        self.changed = self.started = now()
        self.data = dict(id=str(uuid.uuid4()), started=self.started, updated=self.started, name=name.strip()[:100] or "Experiment",
                         project=project[:100], command=cmd[:1000], status="running", metrics={},
                         history=[], alerts=[], log="")
        git = revision()
        if git:
            self.data["git"] = git[:100]
        if total:
            self.progress(0, total)

    def alert(self, text):
        if text not in self.data["alerts"]:
            self.data["alerts"] = (self.data["alerts"] + [text])[-6:]

    def progress(self, step=None, total=None, metrics=None, manual=True):
        with self.lock:
            state = self.data
            if manual and not self.manual and type(step) is int:
                # An inferred per-epoch total must not constrain a global SDK counter.
                state.pop("total", None)
            if type(total) is int and 0 < total <= 2**53 - 1 and (manual or not self.manual):
                state["total"] = total
            if type(step) is int and 0 <= step <= min(state.get("total", 2**53 - 1), 2**53 - 1):
                if manual or not self.manual:
                    self.manual |= manual
                    if step != state.get("step"):
                        self.changed = now()
                    state["step"] = step
            if not isinstance(metrics, dict):
                return
            changes = {}
            for key, value in metrics.items():
                if not _KEY.fullmatch(key) or _SENSITIVE.search(key):
                    continue
                if isinstance(value, Real) and not isinstance(value, int) and not math.isfinite(value):
                    self.alert("指标出现 NaN / Inf")
                if number(value) and (key in state["metrics"] or len(state["metrics"]) < 32):
                    changes[key] = state["metrics"][key] = float(value)
            if changes:
                history = state["history"]
                point = state.get("step", history[-1]["step"] + 1 if history else 1)
                if history and history[-1]["step"] == point:
                    history[-1]["metrics"].update(changes)
                else:
                    if len(history) == 120:
                        history[:] = history[::2]
                    history.append({"step": point, "metrics": changes})

    def line(self, line):
        if not self.keep_log:
            return
        clean = redact(line)
        with self.lock:
            self.data["log"] = (self.data["log"] + clean + "\n")[-16000:]
            if re.search(r"cuda.*out of memory|cuda.*\boom\b", clean, re.I):
                self.alert("CUDA OOM")
            if re.search(r"\b(?:nan|inf)\b", clean, re.I):
                self.alert("日志出现 NaN / Inf")
        match = _PROGRESS.search(clean) or _TQDM.search(clean)
        step, total = None, None
        if match and max(map(len, match.groups())) <= 15:
            step, total = map(int, match.groups())
            if step > total or total == 0:
                step, total = None, None
        self.progress(step, total, {key.lower(): float(value) for key, value in _METRICS.findall(clean)}, manual=False)

    def snapshot(self, status="running", code=None):
        with self.lock:
            data = copy.deepcopy(self.data)
            data["status"] = status if status in ("running", "failed", "completed", "cancelled", "ended") else "ended"
            data["updated"] = self.data["updated"] = max(now(), self.data["updated"] + 1)
            if code is not None:
                data["exitCode"] = code
            if status == "running" and "step" in data and "total" in data:
                if data["step"] < data["total"] and now() - self.changed >= 30 * 60 * 1000:
                    data["alerts"] = (data["alerts"] + ["进度已停滞 30 分钟"])[-6:]
                if data["step"]:
                    elapsed = data["updated"] - self.started
                    eta = elapsed * (data["total"] - data["step"]) / (1000 * data["step"])
                    if 0 <= eta <= 1e10:
                        data["eta"] = round(eta)
            return data
