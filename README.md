# Bomo Poolio Workiyo

> **Project ended on Dec 14, 2026.** Oscar cancelled it. The Monday pool check and the monthly invoice
> email are turned off, and Bomo (bomo.owa.studio) is offline. Its Cloudflare database `bomo` was kept,
> so it can be restored with `cd bomo && npm run deploy`. Nothing here runs automatically anymore.

> **New: [Bomo](bomo/README.md)** at https://bomo.owa.studio is the shared dashboard for Oscar, Ben and Alf:
> projects, tasks, notes and one schedule with one-click Google Calendar sync. Alf: see [bomo/API.md](bomo/API.md).

Automatic work check-ins, hours tracking and monthly invoices for **Oscar Wehr**,
who cleans pools with Ben a couple of days a week at **$20/hour**, billed to
**Aqua Flora Design LLC**.

## How it works

1. **Ben puts work days on the calendar.** He blocks off the time on the
   `theoscarwehr@gmail.com` Google Calendar with an event titled **"pools"**.
2. **Monday morning**, Claude reads that week's "pools" blocks and schedules
   check-ins for each one.
3. **At the start of each block**, Claude asks what time they got to the first job.
4. **At the end of each block**, Claude asks "All finished with work?", then
   "Did you finish your last job at <location>?", and records the day.
5. **On the 1st of each month**, Claude builds the invoice for the previous
   month as a styled Google Sheet and emails it to aquafloradesign@gmail.com.

The full routine is in [PLAYBOOK.md](PLAYBOOK.md).

## Pay rules

- Paid from arrival at the first pool to finishing the last pool, with nothing
  taken out (driving between pools included).
- Each day's total is rounded **up** to the next 15 minutes, in Oscar's favor.
- $20.00 per hour. Settings are in [config.json](config.json).

## Files

| Path | What it is |
|---|---|
| `worklog.csv` | One row per work day: the source of truth |
| `config.json` | Rate, rounding, names, emails, time zone, calendar |
| `tools/log_day.py` | Add or fix one day in the log |
| `tools/make_invoice.py` | Build the monthly invoice (`.xlsx` and email `.html`) |
| `tools/payroll.py` | Hours, rounding and pay math |
| `invoices/` | Invoices that have been sent (the `-SAMPLE` files are a demo) |

```bash
python3 tools/log_day.py 2026-12-08 08:05 14:50 --first "Maple Ct" --last "Oak Ridge Dr"
python3 tools/make_invoice.py 2026-12
python3 -m pytest -q tests
```

## Limits

- **No GPS.** Claude runs in the cloud and can't see phone locations, so clock-in
  and clock-out times come from Ben or Oscar answering the check-ins.
- Check-ins arrive as Claude app notifications, not text messages.
