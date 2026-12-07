// iCalendar (RFC 5545) reading and writing: just enough for Google, Apple and
// Outlook calendar feeds. Handles time zones (TZID), all-day events, and the
// common recurrence rules (DAILY / WEEKLY / MONTHLY / YEARLY with INTERVAL,
// COUNT, UNTIL, BYDAY, EXDATE and RECURRENCE-ID overrides).

const DAY = 86_400_000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// ---------- reading ----------

function unfold(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

function unescapeText(v) {
  return v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
}

function parseLine(line) {
  // NAME;PARAM=VAL;PARAM="VAL":VALUE  (colon inside quotes is not the separator)
  let i = 0, inQuote = false;
  for (; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === ':' && !inQuote) break;
  }
  const head = line.slice(0, i), value = line.slice(i + 1);
  const [name, ...rawParams] = head.split(';');
  const params = {};
  for (const p of rawParams) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: name.toUpperCase(), params, value };
}

function parseDateProp(prop) {
  if (!prop) return null;
  const v = prop.value.trim();
  const isDate = prop.params.VALUE === 'DATE' || /^\d{8}$/.test(v);
  return { value: v, tzid: prop.params.TZID || null, isDate };
}

export function parseIcs(text) {
  const events = [];
  let cur = null, depth = 0;
  for (const line of unfold(text)) {
    if (!line) continue;
    const p = parseLine(line);
    if (p.name === 'BEGIN' && p.value.toUpperCase() === 'VEVENT') { cur = { exdates: [] }; depth = 0; continue; }
    if (!cur) continue;
    if (p.name === 'BEGIN') { depth++; continue; }          // e.g. VALARM inside VEVENT
    if (p.name === 'END' && depth > 0) { depth--; continue; }
    if (p.name === 'END' && p.value.toUpperCase() === 'VEVENT') { events.push(cur); cur = null; continue; }
    if (depth > 0) continue;
    switch (p.name) {
      case 'UID': cur.uid = p.value.trim(); break;
      case 'SUMMARY': cur.summary = unescapeText(p.value); break;
      case 'LOCATION': cur.location = unescapeText(p.value); break;
      case 'DESCRIPTION': cur.description = unescapeText(p.value); break;
      case 'STATUS': cur.status = p.value.trim().toUpperCase(); break;
      case 'DTSTART': cur.dtstart = parseDateProp(p); break;
      case 'DTEND': cur.dtend = parseDateProp(p); break;
      case 'DURATION': cur.duration = p.value.trim(); break;
      case 'RRULE': cur.rrule = p.value.trim(); break;
      case 'RECURRENCE-ID': cur.recurrenceId = parseDateProp(p); break;
      case 'EXDATE':
        for (const v of p.value.split(',')) cur.exdates.push(parseDateProp({ value: v, params: p.params }));
        break;
    }
  }
  return events;
}

// ---------- time zones ----------

const offsetFormatters = new Map();
function tzOffsetMs(utcMs, tz) {
  let f = offsetFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    offsetFormatters.set(tz, f);
  }
  const parts = Object.fromEntries(f.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

function validTz(tz) {
  if (!tz) return null;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return null; }
}

/** Wall-clock time in `tz` (ms as if UTC) -> real UTC ms. */
export function wallToUtc(wallMs, tz) {
  if (!tz) return wallMs;
  let utc = wallMs - tzOffsetMs(wallMs, tz);
  const second = wallMs - tzOffsetMs(utc, tz);
  if (second !== utc) utc = second; // DST edge
  return utc;
}

/** "20261207T083000" / "20261207T083000Z" / "20261207" -> wall ms (as if UTC) and flags */
function parseStamp(v) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  return { ms, utc: !!m[7], dateOnly: !m[4] };
}

function propToUtc(dp, fallbackTz) {
  const s = parseStamp(dp.value);
  if (!s) return null;
  if (s.utc || dp.isDate) return s.ms;
  return wallToUtc(s.ms, validTz(dp.tzid) || fallbackTz);
}

function parseDuration(d) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(d || '');
  if (!m) return null;
  const ms = ((+m[2] || 0) * 7 * DAY) + ((+m[3] || 0) * DAY) + ((+m[4] || 0) * 3600e3) + ((+m[5] || 0) * 60e3) + ((+m[6] || 0) * 1e3);
  return m[1] === '-' ? -ms : ms;
}

// ---------- recurrence ----------

function parseRrule(r) {
  const o = {};
  for (const part of r.split(';')) {
    const [k, v] = part.split('=');
    if (k && v) o[k.toUpperCase()] = v;
  }
  return {
    freq: o.FREQ, interval: Math.max(1, +(o.INTERVAL || 1)),
    count: o.COUNT ? +o.COUNT : null, until: o.UNTIL || null,
    byday: o.BYDAY ? o.BYDAY.split(',') : null,
    bymonthday: o.BYMONTHDAY ? o.BYMONTHDAY.split(',').map(Number) : null,
  };
}

/** Wall-clock start times (ms as if UTC) of each occurrence, up to `limitWall`. */
function occurrences(startWall, rule, limitWall, untilWall) {
  const out = [];
  const max = 5000;
  const d0 = new Date(startWall);
  const timeOfDay = startWall - Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate());
  const push = (t) => {
    if (t < startWall) return true;
    if (untilWall != null && t > untilWall) return false;
    if (t > limitWall) return false;
    if (rule.count != null && out.length >= rule.count) return false;
    out.push(t);
    return out.length < max;
  };
  const plainDays = rule.byday && rule.byday.every((d) => /^[A-Z]{2}$/.test(d));
  if (rule.freq === 'DAILY') {
    for (let t = startWall; ; t += rule.interval * DAY) if (!push(t)) break;
  } else if (rule.freq === 'WEEKLY') {
    const days = (plainDays ? rule.byday : [WEEKDAYS[d0.getUTCDay()]]).map((d) => WEEKDAYS.indexOf(d)).sort();
    const weekStart = startWall - d0.getUTCDay() * DAY - timeOfDay; // Sunday 00:00 of the first week
    for (let w = weekStart; ; w += rule.interval * 7 * DAY) {
      let go = true;
      for (const wd of days) { if (!push(w + wd * DAY + timeOfDay)) { go = false; break; } }
      if (!go || w > limitWall) break;
    }
  } else if (rule.freq === 'MONTHLY' || rule.freq === 'YEARLY') {
    const step = rule.freq === 'MONTHLY' ? rule.interval : rule.interval * 12;
    const days = rule.bymonthday || [d0.getUTCDate()];
    for (let i = 0; ; i += step) {
      const y = d0.getUTCFullYear(), mo = d0.getUTCMonth() + i;
      let go = true;
      for (const md of days) {
        const t = Date.UTC(y, mo, md) + timeOfDay;
        if (new Date(t).getUTCDate() !== md) continue; // e.g. Feb 30
        if (!push(t)) { go = false; break; }
      }
      if (!go || Date.UTC(y, mo, 1) > limitWall) break;
    }
  } else {
    push(startWall);
  }
  return out;
}

/**
 * Turn parsed VEVENTs into concrete event instances overlapping [fromMs, toMs).
 * Returns [{ uid, title, location, notes, startsAt, endsAt, allDay }] with ISO strings.
 */
export function expandEvents(vevents, fromMs, toMs, defaultTz = 'UTC') {
  const fallbackTz = validTz(defaultTz);
  const overrides = new Map();
  for (const ev of vevents) {
    if (ev.recurrenceId && ev.uid) overrides.set(`${ev.uid}|${propToUtc(ev.recurrenceId, fallbackTz)}`, ev);
  }
  const out = [];
  const emit = (ev, startUtc, allDay, durationMs, uid) => {
    const endUtc = startUtc + durationMs;
    if (endUtc <= fromMs || startUtc >= toMs) return;
    if (ev.status === 'CANCELLED') return;
    out.push({
      uid, title: ev.summary || '(no title)', location: ev.location || '', notes: ev.description || '',
      startsAt: new Date(startUtc).toISOString(), endsAt: new Date(endUtc).toISOString(), allDay,
    });
  };
  for (const ev of vevents) {
    if (!ev.dtstart || ev.recurrenceId) continue;
    const allDay = ev.dtstart.isDate;
    const tz = allDay ? null : (validTz(ev.dtstart.tzid) || (parseStamp(ev.dtstart.value)?.utc ? null : fallbackTz));
    const startUtc = propToUtc(ev.dtstart, fallbackTz);
    if (startUtc == null) continue;
    let duration;
    if (ev.dtend) duration = propToUtc(ev.dtend, fallbackTz) - startUtc;
    else if (ev.duration) duration = parseDuration(ev.duration);
    if (duration == null || duration < 0) duration = allDay ? DAY : 0;
    const uid = ev.uid || `${ev.summary}|${ev.dtstart.value}`;
    if (!ev.rrule) { emit(ev, startUtc, allDay, duration, uid); continue; }

    const rule = parseRrule(ev.rrule);
    const startWall = parseStamp(ev.dtstart.value).utc ? startUtc : parseStamp(ev.dtstart.value).ms;
    const toWall = (utcMs) => (tz ? utcMs + tzOffsetMs(utcMs, tz) : utcMs);
    let untilWall = null;
    if (rule.until) {
      const u = parseStamp(rule.until);
      if (u) untilWall = u.utc ? toWall(u.ms) : (u.dateOnly ? u.ms + DAY - 1 : u.ms);
    }
    const ex = new Set(ev.exdates.map((e) => propToUtc(e, validTz(ev.dtstart.tzid) || fallbackTz)));
    for (const wall of occurrences(startWall, rule, toWall(toMs) + DAY, untilWall)) {
      const occUtc = allDay || !tz ? wall : wallToUtc(wall, tz);
      if (ex.has(occUtc)) continue;
      const ov = overrides.get(`${ev.uid}|${occUtc}`);
      const instUid = `${uid}|${new Date(occUtc).toISOString()}`;
      if (ov) {
        const oStart = propToUtc(ov.dtstart || ov.recurrenceId, fallbackTz);
        const oDur = ov.dtend ? propToUtc(ov.dtend, fallbackTz) - oStart : (ov.duration ? parseDuration(ov.duration) : duration);
        emit({ ...ev, ...ov }, oStart, (ov.dtstart || ev.dtstart).isDate, oDur, instUid);
      } else {
        emit(ev, occUtc, allDay, duration, instUid);
      }
    }
  }
  return out;
}

// ---------- writing ----------

function escapeText(v) {
  return String(v || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
}

function fold(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const parts = [];
  let cur = '';
  let curLen = 0;
  for (const ch of line) {
    const l = new TextEncoder().encode(ch).length;
    if (curLen + l > (parts.length ? 74 : 75)) { parts.push(cur); cur = ''; curLen = 0; }
    cur += ch; curLen += l;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

const stamp = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const dateStamp = (iso) => iso.slice(0, 10).replace(/-/g, '');

/** events: [{ id, title, notes, location, startsAt, endsAt, allDay, updatedAt }] */
export function buildIcs(events, { name = 'Bomo', host = 'bomo.owa.studio' } = {}) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bomo//Schedule//EN', 'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH', `X-WR-CALNAME:${escapeText(name)}`, 'X-PUBLISHED-TTL:PT1H',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
  ];
  const now = stamp(new Date().toISOString());
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.id}@${host}`, `DTSTAMP:${e.updatedAt ? stamp(e.updatedAt) : now}`);
    if (e.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${dateStamp(e.startsAt)}`, `DTEND;VALUE=DATE:${dateStamp(e.endsAt)}`);
    } else {
      lines.push(`DTSTART:${stamp(e.startsAt)}`, `DTEND:${stamp(e.endsAt)}`);
    }
    lines.push(`SUMMARY:${escapeText(e.title)}`);
    if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
    if (e.notes) lines.push(`DESCRIPTION:${escapeText(e.notes)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
