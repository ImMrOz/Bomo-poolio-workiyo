import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
from payroll import billed_minutes, days_for_month, raw_minutes, totals, write_log  # noqa: E402

CFG = {"rounding_minutes": 15, "hourly_rate": 20.0}


@pytest.mark.parametrize("raw,billed", [(405, 405), (406, 420), (419, 420), (1, 15), (0, 0)])
def test_rounds_up_to_quarter_hour(raw, billed):
    assert billed_minutes(raw, 15) == billed


def test_raw_minutes():
    assert raw_minutes("07:55", "15:20") == 445


def test_clock_out_before_clock_in_rejected():
    with pytest.raises(ValueError):
        raw_minutes("15:00", "08:00")


def test_month_totals(tmp_path):
    log = tmp_path / "worklog.csv"
    write_log([
        {"date": "2026-12-02", "clock_in": "08:05", "clock_out": "14:50"},   # 405 -> 6.75 h
        {"date": "2026-12-04", "clock_in": "07:55", "clock_out": "15:20"},   # 445 -> 7.50 h
        {"date": "2026-11-30", "clock_in": "08:00", "clock_out": "09:00"},   # other month
    ], log)
    days = days_for_month("2026-12", CFG, log)
    assert [d.hours for d in days] == [6.75, 7.5]
    assert totals(days) == {"days": 2, "hours": 14.25, "pay": 285.0}
