"""Best-effort device metrics. An unavailable sensor is never reported as zero."""

import csv
from pathlib import Path
import os
import re
import subprocess
import sys


def output(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.DEVNULL, timeout=2).strip()


def revision():
    try:
        return output("git", "rev-parse", "--verify", "HEAD")
    except (OSError, subprocess.SubprocessError):
        return ""


def percent(value):
    return round(max(0, min(100, value * 100)), 1)


class Sensors:
    previous = None

    def sample(self):
        data = {"gpu": []}
        try:
            if sys.platform == "darwin":
                load = output("ps", "-A", "-o", "%cpu=")
                data["cpu"] = percent(sum(map(float, load.split())) / 100 / (os.cpu_count() or 1))
                vm = output("vm_stat")
                pages = dict(re.findall(r"Pages (free|inactive|speculative):\s+(\d+)", vm))
                page_size = int(re.search(r"page size of (\d+)", vm)[1])
                data["ram"] = percent(1 - sum(map(int, pages.values())) * page_size / int(output("sysctl", "-n", "hw.memsize")))
            elif sys.platform.startswith("linux"):
                values = list(map(int, Path("/proc/stat").read_text().splitlines()[0].split()[1:9]))
                total, idle = sum(values), sum(values[3:5])
                if self.previous and total > self.previous[0]:
                    data["cpu"] = percent(1 - (idle - self.previous[1]) / (total - self.previous[0]))
                self.previous = total, idle
                mem = dict(re.findall(r"(MemTotal|MemAvailable):\s+(\d+)", Path("/proc/meminfo").read_text()))
                data["ram"] = percent(1 - int(mem["MemAvailable"]) / int(mem["MemTotal"]))
        except (OSError, ValueError, KeyError, TypeError, ZeroDivisionError, subprocess.SubprocessError):
            pass
        try:
            rows = output("nvidia-smi", "--query-gpu=name,memory.used,memory.total,utilization.gpu",
                          "--format=csv,noheader,nounits")
            for row in csv.reader(rows.splitlines(), skipinitialspace=True):
                if len(data["gpu"]) == 8:
                    break
                try:
                    name, used, total, util = row
                    used, total, util = int(used), int(total), int(util)
                    if 0 <= used <= 1e9 and 0 <= total <= 1e9 and 0 <= util <= 100:
                        data["gpu"].append(dict(name=name[:80], used=used, total=total, util=util))
                except ValueError:
                    continue
        except (OSError, subprocess.SubprocessError):
            pass
        return data
