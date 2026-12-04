"""Build Oscar's monthly invoice: a styled .xlsx (uploaded to Google Drive as a
Google Sheet) and a matching HTML email body.

    python3 tools/make_invoice.py 2026-12            # real month from worklog.csv
    python3 tools/make_invoice.py 2026-12 --sample   # demo data, nothing saved to the log
"""
from __future__ import annotations

import argparse
import calendar
import html
from datetime import date
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from payroll import ROOT, Day, billed_minutes, days_for_month, load_config, raw_minutes, totals

NAVY, DEEP, AQUA, FOAM, SAND, INK, MUTED, WHITE = (
    "0B3954", "087E8B", "3FC1C9", "E6F7F8", "FFF8EC", "1F2933", "6B7C85", "FFFFFF")
HEAD = "Montserrat"
BODY = "Arial"


def fill(c):
    return PatternFill("solid", start_color=c, end_color=c)


def _font(size=10, bold=False, color=INK, name=BODY, italic=False):
    return Font(name=name, size=size, bold=bold, color=color, italic=italic)


def sample_days(month: str, cfg: dict) -> list[Day]:
    y, m = map(int, month.split("-"))
    demo = [(2, "08:05", "14:50", "Maple Ct", "Oak Ridge Dr"),
            (4, "07:55", "15:20", "Lakeview Ln", "Cedar Hollow"),
            (9, "08:10", "13:35", "Maple Ct", "Pine St"),
            (11, "08:00", "15:05", "Lakeview Ln", "Oak Ridge Dr"),
            (16, "07:50", "14:40", "Maple Ct", "Cedar Hollow")]
    out = []
    for d, i, o, f, l in demo:
        raw = raw_minutes(i, o)
        out.append(Day(date(y, m, d), i, o, f, l, "yes", "", raw,
                       billed_minutes(raw, cfg["rounding_minutes"]), float(cfg["hourly_rate"])))
    return out


def invoice_meta(month: str, cfg: dict) -> dict:
    y, m = map(int, month.split("-"))
    last = calendar.monthrange(y, m)[1]
    return {
        "number": f"{cfg['invoice_prefix']}-{y}{m:02d}",
        "month_name": f"{calendar.month_name[m]} {y}",
        "period": f"{calendar.month_name[m]} 1 – {last}, {y}",
        "issued": date.today().strftime("%B %-d, %Y"),
    }


def build_xlsx(days: list[Day], month: str, cfg: dict, path: Path) -> None:
    meta = invoice_meta(month, cfg)
    wb = Workbook()
    ws = wb.active
    ws.title = "Invoice"
    ws.sheet_view.showGridLines = False
    widths = {"A": 3, "B": 15, "C": 11, "D": 10, "E": 10, "F": 36, "G": 10, "H": 15, "I": 3}
    for col, w in widths.items():
        ws.column_dimensions[col].width = w

    def band(row, color, height=None):
        for c in range(1, 10):
            ws.cell(row=row, column=c).fill = fill(color)
        if height:
            ws.row_dimensions[row].height = height

    def put(ref, value, font=None, align=None, merge=None, fmt=None):
        if merge:
            ws.merge_cells(merge)
        c = ws[ref]
        c.value = value
        if font: c.font = font
        if align: c.alignment = align
        if fmt: c.number_format = fmt
        return c

    left = Alignment(horizontal="left", vertical="center", indent=1)
    right = Alignment(horizontal="right", vertical="center", indent=1)
    center = Alignment(horizontal="center", vertical="center", wrap_text=True)

    # Banner
    band(1, NAVY, 14); band(2, NAVY, 40); band(3, NAVY, 22); band(4, NAVY, 14)
    band(5, AQUA, 6); band(6, DEEP, 3)
    put("B2", cfg["worker_name"].upper(), _font(26, True, WHITE, HEAD), left, "B2:F2")
    put("G2", "INVOICE", _font(20, True, AQUA, HEAD), right, "G2:H2")
    put("B3", "Pool Cleaning Services  ·  Monthly Hours & Pay", _font(11, False, "BFE9EC", HEAD), left, "B3:F3")
    put("G3", meta["month_name"], _font(11, True, WHITE, HEAD), right, "G3:H3")

    # Bill to / invoice details
    ws.row_dimensions[7].height = 12
    label = _font(8, True, DEEP, HEAD)
    put("B8", "BILL TO", label, left, "B8:E8")
    put("F8", "INVOICE DETAILS", label, right, "F8:H8")
    put("B9", cfg["bill_to"], _font(13, True, NAVY, HEAD), left, "B9:E9")
    put("B10", f"Attn: {cfg['bill_to_attention']}", _font(10, color=MUTED), left, "B10:E10")
    put("B11", cfg["invoice_email_to"], _font(10, color=MUTED), left, "B11:E11")
    for r, (k, v) in zip((9, 10, 11), (("Invoice #", meta["number"]), ("Period", meta["period"]),
                                         ("Issued", meta["issued"]))):
        put(f"F{r}", f"{k}:  {v}", _font(10, k == "Invoice #", INK), right, f"F{r}:H{r}")

    # Stat cards
    first, last = 18, 18 + max(len(days), 1) - 1
    ws.row_dimensions[12].height = 14
    for r in (13, 14, 15):
        ws.row_dimensions[r].height = {13: 18, 14: 34, 15: 8}[r]
    cards = [("B", "C", "DAYS WORKED", f"=COUNTA(B{first}:B{last})", "0"),
             ("D", "F", "HOURS (ROUNDED UP)", f"=SUM(G{first}:G{last})", "0.00"),
             ("G", "H", "TOTAL DUE", f"=SUM(H{first}:H{last})", '"$"#,##0.00')]
    for a, b, title, formula, fmt in cards:
        is_total = title == "TOTAL DUE"
        bg = DEEP if is_total else FOAM
        for r in (13, 14, 15):
            for c in range(ws[f"{a}1"].column, ws[f"{b}1"].column + 1):
                ws.cell(row=r, column=c).fill = fill(bg)
        put(f"{a}13", title, _font(8, True, WHITE if is_total else DEEP, HEAD), center, f"{a}13:{b}13")
        put(f"{a}14", formula, _font(22, True, WHITE if is_total else NAVY, HEAD), center,
            f"{a}14:{b}14", fmt)
    ws.row_dimensions[16].height = 16

    # Table
    hdr = ["DATE", "DAY", "START", "FINISH", "JOBS (FIRST → LAST)", "HOURS", "AMOUNT"]
    for i, h in enumerate(hdr):
        c = ws.cell(row=17, column=2 + i, value=h)
        c.fill = fill(NAVY)
        c.font = _font(9, True, WHITE, HEAD)
        c.alignment = right if h in ("HOURS", "AMOUNT") else (left if i in (0, 4) else center)
    ws.row_dimensions[17].height = 24
    thin = Side(style="thin", color="D3E4E8")
    rows = days or [None]
    for n, d in enumerate(rows):
        r = first + n
        ws.row_dimensions[r].height = 22
        bg = FOAM if n % 2 else WHITE
        for c in range(2, 9):
            cell = ws.cell(row=r, column=c)
            cell.fill = fill(bg)
            cell.border = Border(bottom=thin)
            cell.font = _font(10)
        if d is None:
            put(f"B{r}", "No work days recorded this month", _font(10, color=MUTED, italic=True), left)
            continue
        jobs = " → ".join(x for x in (d.first_job, d.last_job) if x) or "—"
        vals = [(d.date, "mmm d, yyyy", left), (d.date.strftime("%A"), None, center),
                (_to12(d.clock_in), None, center), (_to12(d.clock_out), None, center),
                (jobs, None, left), (round(d.hours, 2), "0.00", right),
                (f"=G{r}*{d.rate}", '"$"#,##0.00', right)]
        for i, (v, fmt, al) in enumerate(vals):
            cell = ws.cell(row=r, column=2 + i, value=v)
            cell.alignment = al
            if fmt: cell.number_format = fmt

    # Total row
    t = last + 1
    ws.row_dimensions[t].height = 28
    for c in range(2, 9):
        ws.cell(row=t, column=c).fill = fill(SAND)
        ws.cell(row=t, column=c).border = Border(top=Side(style="medium", color=NAVY))
    put(f"B{t}", "TOTAL", _font(10, True, NAVY, HEAD), left, f"B{t}:F{t}")
    put(f"G{t}", f"=SUM(G{first}:G{last})", _font(11, True, NAVY, HEAD), right, None, "0.00")
    put(f"H{t}", f"=SUM(H{first}:H{last})", _font(12, True, DEEP, HEAD), right, None, '"$"#,##0.00')

    # Footer notes
    f = t + 2
    notes = [f"Rate: ${cfg['hourly_rate']:,.2f} per hour, from arrival at the first pool to finishing the last pool.",
             cfg["rounding_rule"],
             "Payable to Oscar Wehr. Thank you for the work!"]
    for i, line in enumerate(notes):
        put(f"B{f+i}", line, _font(9, i == 2, NAVY if i == 2 else MUTED, italic=i < 2), left, f"B{f+i}:H{f+i}")
    band(f + 4, AQUA, 6)

    ws.print_area = f"A1:I{f+4}"
    ws.page_setup.orientation = "portrait"
    ws.page_setup.fitToWidth = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True

    # Detail sheet
    d2 = wb.create_sheet("Time Log")
    d2.sheet_view.showGridLines = False
    cols = ["Date", "Clock in", "Clock out", "Minutes worked", "Minutes paid (rounded up)",
            "Hours paid", "Pay", "First job", "Last job", "Verified", "Notes"]
    for i, h in enumerate(cols, 1):
        c = d2.cell(row=1, column=i, value=h)
        c.fill, c.font = fill(NAVY), _font(9, True, WHITE, HEAD)
        c.alignment = Alignment(vertical="center", wrap_text=True)
        d2.column_dimensions[get_column_letter(i)].width = [13, 10, 10, 10, 14, 10, 11, 22, 22, 9, 30][i - 1]
    d2.row_dimensions[1].height = 30
    for n, d in enumerate(days, 2):
        row = [d.date, _to12(d.clock_in), _to12(d.clock_out), d.raw_minutes, d.billed_minutes,
               round(d.hours, 2), d.pay, d.first_job, d.last_job, d.verified, d.notes]
        for i, v in enumerate(row, 1):
            c = d2.cell(row=n, column=i, value=v)
            c.font = _font(10)
            if n % 2:
                c.fill = fill(FOAM)
        d2.cell(row=n, column=1).number_format = "yyyy-mm-dd"
        d2.cell(row=n, column=7).number_format = '"$"#,##0.00'
    d2.freeze_panes = "A2"

    path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(path)


def _to12(hhmm: str) -> str:
    h, m = map(int, hhmm.split(":"))
    return f"{(h % 12) or 12}:{m:02d} {'AM' if h < 12 else 'PM'}"


def build_html(days: list[Day], month: str, cfg: dict, sheet_url: str = "") -> str:
    meta, tot = invoice_meta(month, cfg), totals(days)
    e = html.escape
    rows = "".join(
        f'<tr style="background:{"#E6F7F8" if i % 2 else "#FFFFFF"}">'
        f'<td style="padding:8px 12px">{d.date.strftime("%a, %b %-d")}</td>'
        f'<td style="padding:8px 12px;text-align:center">{_to12(d.clock_in)} – {_to12(d.clock_out)}</td>'
        f'<td style="padding:8px 12px;color:#6B7C85">{e(" → ".join(x for x in (d.first_job, d.last_job) if x) or "—")}</td>'
        f'<td style="padding:8px 12px;text-align:right">{d.hours:.2f}</td>'
        f'<td style="padding:8px 12px;text-align:right">${d.pay:,.2f}</td></tr>'
        for i, d in enumerate(days)) or (
        '<tr><td colspan="5" style="padding:12px;color:#6B7C85;font-style:italic">'
        'No work days recorded this month.</td></tr>')
    link = (f'<p style="margin:20px 0 0"><a href="{e(sheet_url)}" style="background:#087E8B;color:#fff;'
            f'padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">'
            f'Open the invoice in Google Sheets</a></p>') if sheet_url else ""
    card = ('<td style="background:{bg};padding:14px;text-align:center;border-radius:8px">'
            '<div style="font-size:11px;letter-spacing:1px;color:{lc};font-weight:bold">{t}</div>'
            '<div style="font-size:26px;font-weight:bold;color:{vc};margin-top:4px">{v}</div></td>')
    return f"""<div style="font-family:Arial,Helvetica,sans-serif;color:#1F2933;max-width:640px;margin:0 auto">
<div style="background:#0B3954;padding:24px 28px;border-bottom:6px solid #3FC1C9">
  <div style="color:#3FC1C9;font-size:13px;font-weight:bold;letter-spacing:2px">INVOICE · {e(meta['month_name'].upper())}</div>
  <div style="color:#fff;font-size:28px;font-weight:bold;margin-top:4px">{e(cfg['worker_name'])}</div>
  <div style="color:#BFE9EC;font-size:13px">Pool Cleaning Services · Monthly Hours &amp; Pay</div>
</div>
<table style="width:100%;margin:18px 0;font-size:13px"><tr>
  <td style="vertical-align:top"><div style="color:#087E8B;font-size:11px;font-weight:bold">BILL TO</div>
    <b style="color:#0B3954">{e(cfg['bill_to'])}</b><br><span style="color:#6B7C85">Attn: {e(cfg['bill_to_attention'])}</span></td>
  <td style="vertical-align:top;text-align:right;color:#6B7C85">Invoice <b style="color:#1F2933">{meta['number']}</b><br>
    {e(meta['period'])}<br>Issued {e(meta['issued'])}</td></tr></table>
<table style="width:100%;border-spacing:8px 0;margin:0 -8px"><tr>
  {card.format(bg="#E6F7F8", lc="#087E8B", vc="#0B3954", t="DAYS WORKED", v=tot['days'])}
  {card.format(bg="#E6F7F8", lc="#087E8B", vc="#0B3954", t="HOURS", v=f"{tot['hours']:.2f}")}
  {card.format(bg="#087E8B", lc="#FFFFFF", vc="#FFFFFF", t="TOTAL DUE", v=f"${tot['pay']:,.2f}")}
</tr></table>
<table style="width:100%;border-collapse:collapse;margin-top:18px;font-size:13px">
  <tr style="background:#0B3954;color:#fff;font-size:11px;letter-spacing:1px">
    <th style="padding:9px 12px;text-align:left">DATE</th><th style="padding:9px 12px">HOURS WORKED</th>
    <th style="padding:9px 12px;text-align:left">JOBS</th><th style="padding:9px 12px;text-align:right">HRS</th>
    <th style="padding:9px 12px;text-align:right">AMOUNT</th></tr>
  {rows}
  <tr style="background:#FFF8EC;border-top:2px solid #0B3954;font-weight:bold">
    <td colspan="3" style="padding:10px 12px;color:#0B3954">TOTAL</td>
    <td style="padding:10px 12px;text-align:right">{tot['hours']:.2f}</td>
    <td style="padding:10px 12px;text-align:right;color:#087E8B;font-size:15px">${tot['pay']:,.2f}</td></tr>
</table>
<p style="font-size:12px;color:#6B7C85;margin-top:16px">Rate ${cfg['hourly_rate']:,.2f}/hour, from arrival at the first pool
to finishing the last pool. {e(cfg['rounding_rule'])}</p>
{link}
<p style="font-size:13px;color:#0B3954;margin-top:22px">Thank you!<br><b>{e(cfg['worker_name'])}</b></p>
</div>"""


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("month", help="YYYY-MM")
    p.add_argument("--sample", action="store_true", help="use demo days instead of worklog.csv")
    p.add_argument("--sheet-url", default="")
    a = p.parse_args()
    cfg = load_config()
    days = sample_days(a.month, cfg) if a.sample else days_for_month(a.month, cfg)
    stem = f"invoice-{a.month}" + ("-SAMPLE" if a.sample else "")
    xlsx = ROOT / "invoices" / f"{stem}.xlsx"
    html_path = ROOT / "invoices" / f"{stem}.html"
    build_xlsx(days, a.month, cfg, xlsx)
    html_path.write_text(build_html(days, a.month, cfg, a.sheet_url))
    t = totals(days)
    print(f"{xlsx}\n{html_path}\n{t['days']} days, {t['hours']:.2f} h, ${t['pay']:,.2f}")


if __name__ == "__main__":
    main()
