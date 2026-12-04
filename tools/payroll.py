"""Hours and pay calculations for Oscar's pool-cleaning work log.

The work log (worklog.csv) is the source of truth. One row per work day:
    date        YYYY-MM-DD
    clock_in    HH:MM (24h, Central time) - arrival at the first job
    clock_out   HH:MM (24h, Central time) - finished the last job
    first_job   free text (optional)
    last_job    free text (optional)
    verified    yes/no - Ben confirmed the last job / finish time
    notes       free text (optional)
"""
from __future__ import annotations

import csv
import json
import math
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "config.json"
LOG_PATH = ROOT / "worklog.csv"
FIELDS = ["date", "clock_in", "clock_out", "first_job", "last_job", "verified", "notes"]


def load_config(path: Path = CONFIG_PATH) -> dict:
    return json.loads(Path(path).read_text())


def parse_hhmm(value: str) -> int:
    """'07:45' -> minutes after midnight."""
    t = datetime.strptime(value.strip(), "%H:%M")
    return t.hour * 60 + t.minute


def raw_minutes(clock_in: str, clock_out: str) -> int:
    start, end = parse_hhmm(clock_in), parse_hhmm(clock_out)
    if end <= start:
        raise ValueError(f"clock_out {clock_out} is not after clock_in {clock_in}")
    return end - start


def billed_minutes(minutes: int, step: int = 15) -> int:
    """Round UP to the next `step` minutes, in Oscar's favor."""
    return int(math.ceil(minutes / step) * step)


@dataclass
class Day:
    date: date
    clock_in: str
    clock_out: str
    first_job: str
    last_job: str
    verified: str
    notes: str
    raw_minutes: int
    billed_minutes: int
    rate: float

    @property
    def hours(self) -> float:
        return self.billed_minutes / 60

    @property
    def pay(self) -> float:
        return round(self.hours * self.rate, 2)


def read_log(path: Path = LOG_PATH) -> list[dict]:
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def write_log(rows: list[dict], path: Path = LOG_PATH) -> None:
    rows = sorted(rows, key=lambda r: r["date"])
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, "") for k in FIELDS})


def days_for_month(month: str, config: dict | None = None, path: Path = LOG_PATH) -> list[Day]:
    """month is 'YYYY-MM'."""
    config = config or load_config()
    step, rate = config["rounding_minutes"], float(config["hourly_rate"])
    out = []
    for r in read_log(path):
        if not r["date"].startswith(month):
            continue
        raw = raw_minutes(r["clock_in"], r["clock_out"])
        out.append(Day(
            date=date.fromisoformat(r["date"]),
            clock_in=r["clock_in"], clock_out=r["clock_out"],
            first_job=r.get("first_job", ""), last_job=r.get("last_job", ""),
            verified=r.get("verified", ""), notes=r.get("notes", ""),
            raw_minutes=raw, billed_minutes=billed_minutes(raw, step), rate=rate,
        ))
    return sorted(out, key=lambda d: d.date)


def totals(days: list[Day]) -> dict:
    hours = sum(d.billed_minutes for d in days) / 60
    return {"days": len(days), "hours": hours, "pay": round(sum(d.pay for d in days), 2)}
