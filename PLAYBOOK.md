# Oscar's Pool Work Tracker: Playbook

This is the step-by-step routine Claude follows on each scheduled run. Any
collaborator (Ben's muse included) should follow the same steps so the
records stay consistent. **`worklog.csv` is the single source of truth.**
Commit and push it after every change, because the cloud container is
temporary.

| Setting | Value |
|---|---|
| Worker | Oscar Wehr, $20.00/hour |
| Bill to | Aqua Flora Design LLC (Attn: Ben Wehr), aquafloradesign@gmail.com |
| Time zone | America/Chicago (Central) |
| Schedule source | Google Calendar `theoscarwehr@gmail.com`, events titled **"pools"** |
| Paid time | From arrival at the first pool to finishing the last pool, all of it (driving between pools included) |
| Rounding | Each day's total rounded **up** to the next 15 minutes (Oscar's favor) |
| Invoices | Google Drive account `oscarwehr67@gmail.com` |

## 1. Monday morning check (scheduled weekly, about 6:36 AM CT)

1. List the events on calendar `theoscarwehr@gmail.com` that match "pools",
   from Monday 00:00 through Sunday 23:59 of this week (time zone America/Chicago).
2. If there are none: send a push notification saying no pool days are on the
   calendar this week and asking Ben to add any. Stop.
3. For each "pools" block:
   - Schedule a reminder (`send_later`) for the block's **start** time:
     "Clock-in check for <date>".
   - Schedule a reminder for the block's **end** time: "End-of-day check for <date>".
4. Post a short summary in chat and send a push notification: "This week:
   Tue 8:00–3:00, Thu 8:00–2:00. I'll check in at each start and end."

## 2. Clock-in check (at the start of a "pools" block)

Location tracking isn't available (Claude runs in the cloud, not on a phone), so ask:

> "Pool day! What time did you get to the first job, and which pool was it?"

- If they answer, record the time as `clock_in` (keep it as a pending entry in
  the conversation; the row is written at the end of the day).
- If there's no answer, ask again at the end-of-day check.
- Ben or Oscar can also just say "arrived 8:05" at any time.

## 3. End-of-day check (at the end of a "pools" block)

1. Ask: **"All finished with work?"**
   - If **no**: ask roughly when they expect to finish and schedule another check then.
2. If **yes**: ask **"Did you finish your last job at <last pool / location> for
   verification? What time did you finish?"**
   - If **yes**: use the finish time they give.
   - If **no**: ask where and when the last job actually ended.
3. Record the day:
   ```bash
   python3 tools/log_day.py YYYY-MM-DD HH:MM HH:MM --first "<first pool>" \
       --last "<last pool>" --verified yes --notes "<anything useful>"
   ```
   Times are 24-hour Central time (`15:20` = 3:20 PM).
4. Commit and push `worklog.csv` (`git add worklog.csv && git commit -m "Log pool day YYYY-MM-DD" && git push`).
5. Reply with the day's tally: "Logged: 7:55 AM to 3:20 PM = 7.50 h, $150.00.
   Month so far: X h, $Y."

## 4. Month-end invoice (scheduled on the 1st of each month, about 7:40 AM CT, for the previous month)

1. Check that every "pools" calendar block last month has a row in
   `worklog.csv`. If any are missing, ask Ben for those times **before** sending.
2. Build the invoice:
   ```bash
   python3 tools/make_invoice.py YYYY-MM
   ```
   This writes `invoices/invoice-YYYY-MM.xlsx` and `invoices/invoice-YYYY-MM.html`.
3. Upload the `.xlsx` to the `oscarwehr67@gmail.com` Google Drive (it converts
   to a Google Sheet), titled `Oscar Wehr Pool Cleaning Invoice – <Month YYYY>`.
4. Rebuild the HTML with the Sheet link:
   `python3 tools/make_invoice.py YYYY-MM --sheet-url "<view url>"`.
5. Email **aquafloradesign@gmail.com**:
   subject `Invoice OW-YYYYMM – Oscar Wehr – <Month YYYY> – $<total>`, HTML body from the
   `.html` file, with the `.xlsx` attached.
6. Commit and push the `invoices/` files. Tell Ben the email went out and give
   him the Sheet link.

## Corrections

If Ben says a time was wrong, run `tools/log_day.py` again for that date (it
replaces the row), then commit and push. If the month's invoice has already
been sent, build it again and send a corrected copy marked "(corrected)".
