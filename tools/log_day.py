"""Add or replace one work day in worklog.csv.

    python3 tools/log_day.py 2026-12-07 08:05 15:40 --first "Smith pool" \
        --last "Jones pool" --verified yes --notes "..."
"""
import argparse
from datetime import date

from payroll import load_config, raw_minutes, billed_minutes, read_log, write_log


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("date")
    p.add_argument("clock_in")
    p.add_argument("clock_out")
    p.add_argument("--first", default="")
    p.add_argument("--last", default="")
    p.add_argument("--verified", default="yes", choices=["yes", "no"])
    p.add_argument("--notes", default="")
    a = p.parse_args()

    date.fromisoformat(a.date)  # validate
    raw = raw_minutes(a.clock_in, a.clock_out)  # validates times
    cfg = load_config()
    rows = [r for r in read_log() if r["date"] != a.date]
    rows.append({"date": a.date, "clock_in": a.clock_in, "clock_out": a.clock_out,
                 "first_job": a.first, "last_job": a.last, "verified": a.verified,
                 "notes": a.notes})
    write_log(rows)
    billed = billed_minutes(raw, cfg["rounding_minutes"])
    pay = billed / 60 * cfg["hourly_rate"]
    print(f"{a.date}: {a.clock_in}-{a.clock_out} = {raw} min worked, "
          f"{billed} min billed ({billed/60:.2f} h) -> ${pay:,.2f}")


if __name__ == "__main__":
    main()
