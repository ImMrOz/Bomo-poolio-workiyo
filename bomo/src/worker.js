// Bomo: shared workspace and scheduler for Oscar, Ben and Alf.
// Cloudflare Worker + D1. Static UI lives in /public (served by Workers Assets).

import { hashPassword, verifyPassword, randomToken, newId, sha256 } from './lib/crypto.js';
import { parseIcs, expandEvents, buildIcs } from './lib/ics.js';
import STATIC from './static.gen.js';

const SESSION_COOKIE = 'bomo_session';
const SESSION_DAYS = 30;
const INVITE_DAYS = 7;
const DAY = 86_400_000;
const nowIso = () => new Date().toISOString();

// ---------- HTTP helpers ----------

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...headers },
  });
}

async function body(request) {
  const ct = request.headers.get('Content-Type') || '';
  if (!ct.includes('application/json')) fail(415, 'Send JSON');
  try { return await request.json(); } catch { fail(400, 'Invalid JSON'); }
}

function str(v, field, { max = 2000, min = 0, required = false } = {}) {
  if (v == null || v === '') { if (required) fail(400, `${field} is required`); return v === '' ? '' : null; }
  if (typeof v !== 'string') fail(400, `${field} must be text`);
  const s = v.trim();
  if (s.length < min) fail(400, `${field} must be at least ${min} characters`);
  if (s.length > max) fail(400, `${field} is too long`);
  return s;
}

function isoDate(v, field, { required = false } = {}) {
  if (v == null || v === '') { if (required) fail(400, `${field} is required`); return null; }
  const t = Date.parse(v);
  if (Number.isNaN(t)) fail(400, `${field} is not a valid date`);
  return new Date(t).toISOString();
}

const oneOf = (v, field, options) => {
  if (v == null) return null;
  if (!options.includes(v)) fail(400, `${field} must be one of ${options.join(', ')}`);
  return v;
};

const color = (v) => (v == null ? null : /^#[0-9a-fA-F]{6}$/.test(v) ? v : fail(400, 'color must look like #12abef'));

function cookie(name, value, maxAgeSec) {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

function readCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

// ---------- auth ----------

const publicUser = (u) => u && ({ id: u.id, username: u.username, name: u.name, role: u.role, color: u.color, disabled: !!u.disabled });

async function authenticate(request, env) {
  const header = request.headers.get('Authorization') || '';
  if (header.startsWith('Bearer ')) {
    const tokenHash = await sha256(header.slice(7).trim());
    const row = await env.DB.prepare(
      `SELECT u.*, t.id AS token_id FROM api_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ? AND u.disabled = 0`).bind(tokenHash).first();
    if (!row) return null;
    await env.DB.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').bind(nowIso(), row.token_id).run();
    return { user: row, via: 'token' };
  }
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`).bind(await sha256(token), nowIso()).first();
  return row ? { user: row, via: 'cookie' } : null;
}

async function startSession(env, request, userId) {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * DAY).toISOString();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256(token), userId, nowIso(), expires, (request.headers.get('User-Agent') || '').slice(0, 200)).run();
  return cookie(SESSION_COOKIE, token, SESSION_DAYS * 86400);
}

async function tooManyAttempts(env, keys) {
  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  for (const [key, limit] of keys) {
    const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND at > ?').bind(key, since).first();
    if (r.n >= limit) return true;
  }
  return false;
}

async function createInvite(env, userId) {
  const token = randomToken();
  await env.DB.prepare('UPDATE invites SET used_at = ? WHERE user_id = ? AND used_at IS NULL').bind(nowIso(), userId).run();
  await env.DB.prepare('INSERT INTO invites (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(token), userId, new Date(Date.now() + INVITE_DAYS * DAY).toISOString()).run();
  return token;
}

async function createApiToken(env, userId, name) {
  const token = `bomo_${randomToken(30)}`;
  const id = newId('tok_');
  await env.DB.prepare('INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, userId, name, await sha256(token), token.slice(0, 10), nowIso()).run();
  return { id, token };
}

async function logActivity(env, projectId, userId, kind, text) {
  await env.DB.prepare('INSERT INTO activity (id, project_id, user_id, kind, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(newId('act_'), projectId, userId, kind, text.slice(0, 4000), nowIso()).run();
}

// ---------- calendar import ----------

function checkFeedUrl(raw) {
  let url;
  try { url = new URL(raw.replace(/^webcal:\/\//i, 'https://')); } catch { fail(400, 'That is not a valid link'); }
  if (url.protocol !== 'https:') fail(400, 'The calendar link must start with https://');
  if (/^[\d.]+$/.test(url.hostname) || url.hostname.includes(':') || url.hostname === 'localhost') fail(400, 'Use the calendar’s web address');
  return url.toString();
}

export async function syncUserCalendar(env, user) {
  if (!user.ics_import_url) return { imported: 0 };
  const stampError = (msg) => env.DB.prepare('UPDATE users SET ics_last_error = ?, ics_last_sync = ? WHERE id = ?')
    .bind(msg, nowIso(), user.id).run();
  let text;
  try {
    const res = await fetch(user.ics_import_url, { headers: { 'User-Agent': 'Bomo calendar sync' }, cf: { cacheTtl: 0 } });
    if (!res.ok) { await stampError(`Calendar answered ${res.status}`); return { error: `Calendar answered ${res.status}` }; }
    text = await res.text();
  } catch (e) {
    await stampError('Could not reach the calendar link');
    return { error: 'Could not reach the calendar link' };
  }
  if (text.length > 8_000_000) { await stampError('Calendar is too large'); return { error: 'Calendar is too large' }; }
  if (!text.includes('BEGIN:VCALENDAR')) { await stampError('That link is not an iCal calendar'); return { error: 'That link is not an iCal calendar' }; }

  const from = Date.now() - 31 * DAY, to = Date.now() + 180 * DAY;
  const instances = expandEvents(parseIcs(text), from, to, env.TIMEZONE || 'America/Chicago').slice(0, 3000);
  const now = nowIso();
  const stmts = [env.DB.prepare("DELETE FROM events WHERE source = 'import' AND owner_id = ?").bind(user.id)];
  // D1 allows 100 bound parameters per statement: 9 rows x 11 values.
  for (let i = 0; i < instances.length; i += 9) {
    const chunk = instances.slice(i, i + 9);
    const sql = `INSERT OR IGNORE INTO events (id, title, notes, location, starts_at, ends_at, all_day, source, owner_id, external_uid, created_at, updated_at)
      VALUES ${chunk.map(() => `(?, ?, ?, ?, ?, ?, ?, 'import', ?, ?, ?, ?)`).join(', ')}`;
    const params = chunk.flatMap((e) => [newId('evt_'), e.title.slice(0, 300), e.notes.slice(0, 2000), e.location.slice(0, 300),
      e.startsAt, e.endsAt, e.allDay ? 1 : 0, user.id, e.uid.slice(0, 500), now, now]);
    stmts.push(env.DB.prepare(sql).bind(...params));
  }
  stmts.push(env.DB.prepare('UPDATE users SET ics_last_sync = ?, ics_last_error = NULL WHERE id = ?').bind(now, user.id));
  await env.DB.batch(stmts);
  return { imported: instances.length };
}

// ---------- event shaping ----------

function shapeEvent(row, viewer) {
  const e = {
    id: row.id, projectId: row.project_id, title: row.title, notes: row.notes, location: row.location,
    startsAt: row.starts_at, endsAt: row.ends_at, allDay: !!row.all_day, source: row.source,
    ownerId: row.owner_id, createdBy: row.created_by, projectName: row.project_name || null,
    projectColor: row.project_color || null, attendees: row.attendees ? row.attendees.split(',') : [],
  };
  // Imported calendars are private: teammates only see that the person is busy.
  if (row.source === 'import' && row.owner_id !== viewer.id) {
    e.title = 'Busy'; e.notes = ''; e.location = ''; e.private = true;
  }
  return e;
}

const EVENT_SELECT = `SELECT e.*, p.name AS project_name, p.color AS project_color,
  (SELECT group_concat(user_id) FROM event_attendees a WHERE a.event_id = e.id) AS attendees
  FROM events e LEFT JOIN projects p ON p.id = e.project_id`;

async function listEvents(env, viewer, fromIso, toIso, { includeImported = true, projectId = null } = {}) {
  let sql = `${EVENT_SELECT} WHERE e.starts_at < ? AND e.ends_at > ?`;
  const params = [toIso, fromIso];
  if (!includeImported) sql += " AND e.source = 'bomo'";
  if (projectId) { sql += ' AND e.project_id = ?'; params.push(projectId); }
  sql += ' ORDER BY e.starts_at LIMIT 2000';
  const { results } = await env.DB.prepare(sql).bind(...params).all();
  return results.map((r) => shapeEvent(r, viewer));
}

async function eventInput(env, b, partial = false) {
  const out = {
    title: str(b.title, 'Title', { max: 300, required: !partial }),
    notes: str(b.notes, 'Notes', { max: 5000 }),
    location: str(b.location, 'Location', { max: 300 }),
    starts_at: isoDate(b.startsAt, 'Start', { required: !partial }),
    ends_at: isoDate(b.endsAt, 'End', { required: !partial }),
    all_day: b.allDay == null ? null : (b.allDay ? 1 : 0),
    project_id: b.projectId === undefined ? undefined : (b.projectId || null),
  };
  if (out.starts_at && out.ends_at && out.ends_at <= out.starts_at) fail(400, 'The end must be after the start');
  if (out.project_id) {
    const p = await env.DB.prepare('SELECT id FROM projects WHERE id = ?').bind(out.project_id).first();
    if (!p) fail(400, 'Unknown project');
  }
  return out;
}

async function setAttendees(env, eventId, ids) {
  if (!Array.isArray(ids)) return;
  const stmts = [env.DB.prepare('DELETE FROM event_attendees WHERE event_id = ?').bind(eventId)];
  for (const uid of ids.slice(0, 20)) {
    if (typeof uid === 'string') stmts.push(env.DB.prepare(
      'INSERT OR IGNORE INTO event_attendees (event_id, user_id) SELECT ?, id FROM users WHERE id = ?').bind(eventId, uid));
  }
  await env.DB.batch(stmts);
}

// ---------- routes ----------

const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler, auth: opts.auth !== false, admin: !!opts.admin });
};

// --- session & invites (no login needed) ---

route('POST', '/api/login', async ({ env, request }) => {
  const b = await body(request);
  const username = str(b.username, 'Username', { required: true, max: 64 }).toLowerCase();
  const password = typeof b.password === 'string' ? b.password : '';
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await tooManyAttempts(env, [[`u:${username}`, 8], [`ip:${ip}`, 30]])) {
    fail(429, 'Too many tries. Wait 15 minutes and try again.');
  }
  const user = await env.DB.prepare('SELECT * FROM users WHERE username = ? AND disabled = 0').bind(username).first();
  const ok = user && await verifyPassword(password, user.password_hash);
  if (!ok) {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO login_attempts (key, at) VALUES (?, ?)').bind(`u:${username}`, nowIso()),
      env.DB.prepare('INSERT INTO login_attempts (key, at) VALUES (?, ?)').bind(`ip:${ip}`, nowIso()),
    ]);
    fail(401, 'Wrong username or password');
  }
  await env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(`u:${username}`).run();
  return json({ user: publicUser(user) }, 200, { 'Set-Cookie': await startSession(env, request, user.id) });
}, { auth: false });

route('POST', '/api/logout', async ({ env, request }) => {
  const token = readCookie(request, SESSION_COOKIE);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(SESSION_COOKIE, '', 0) });
}, { auth: false });

async function findInvite(env, token) {
  const row = await env.DB.prepare(
    `SELECT i.token_hash, u.* FROM invites i JOIN users u ON u.id = i.user_id
     WHERE i.token_hash = ? AND i.used_at IS NULL AND i.expires_at > ? AND u.disabled = 0`).bind(await sha256(token), nowIso()).first();
  if (!row) fail(404, 'This invite link has expired or was already used. Ask Oscar for a new one.');
  return row;
}

route('GET', '/api/invite/:token', async ({ env, params }) => {
  const u = await findInvite(env, params.token);
  return json({ name: u.name, username: u.username });
}, { auth: false });

route('POST', '/api/invite/:token', async ({ env, request, params }) => {
  const u = await findInvite(env, params.token);
  const b = await body(request);
  const password = str(b.password, 'Password', { required: true, min: 10, max: 200 });
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(password), u.id),
    env.DB.prepare('UPDATE invites SET used_at = ? WHERE token_hash = ?').bind(nowIso(), u.token_hash),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id),
  ]);
  return json({ user: publicUser(u) }, 200, { 'Set-Cookie': await startSession(env, request, u.id) });
}, { auth: false });

// --- me ---

route('GET', '/api/me', async ({ env, user, request }) => {
  const { results: team } = await env.DB.prepare('SELECT * FROM users WHERE disabled = 0 ORDER BY name').all();
  const url = new URL(request.url);
  // Calendar apps need a public https address (wrangler dev reports http).
  const origin = url.hostname === 'localhost' ? url.origin : `https://${url.host}`;
  return json({
    user: publicUser(user), team: team.map(publicUser),
    calendar: {
      feedUrl: `${origin}/ics/${user.ics_token}.ics`,
      importUrlSet: !!user.ics_import_url,
      lastSync: user.ics_last_sync, lastError: user.ics_last_error,
    },
  });
});

route('PATCH', '/api/me', async ({ env, request, user }) => {
  const b = await body(request);
  const name = str(b.name, 'Name', { max: 60, min: 1 });
  const c = color(b.color);
  await env.DB.prepare('UPDATE users SET name = COALESCE(?, name), color = COALESCE(?, color) WHERE id = ?').bind(name, c, user.id).run();
  return json({ ok: true });
});

route('POST', '/api/me/password', async ({ env, request, user }) => {
  const b = await body(request);
  if (!(await verifyPassword(String(b.current || ''), user.password_hash))) fail(400, 'Your current password is not right');
  const next = str(b.next, 'New password', { required: true, min: 10, max: 200 });
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(next), user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
  ]);
  return json({ ok: true }, 200, { 'Set-Cookie': await startSession(env, request, user.id) });
});

route('GET', '/api/me/tokens', async ({ env, user }) => {
  const { results } = await env.DB.prepare('SELECT id, name, prefix, created_at, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC').bind(user.id).all();
  return json({ tokens: results });
});

route('POST', '/api/me/tokens', async ({ env, request, user }) => {
  const b = await body(request);
  const name = str(b.name, 'Name', { required: true, max: 60 });
  return json(await createApiToken(env, user.id, name), 201);
});

route('DELETE', '/api/me/tokens/:id', async ({ env, user, params }) => {
  await env.DB.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').bind(params.id, user.id).run();
  return json({ ok: true });
});

route('POST', '/api/me/calendar/rotate', async ({ env, user }) => {
  await env.DB.prepare('UPDATE users SET ics_token = ? WHERE id = ?').bind(randomToken(), user.id).run();
  return json({ ok: true });
});

route('PUT', '/api/me/calendar/import', async ({ env, request, user }) => {
  const b = await body(request);
  const raw = str(b.url, 'Calendar link', { max: 2000 });
  const url = raw ? checkFeedUrl(raw) : null;
  await env.DB.prepare('UPDATE users SET ics_import_url = ?, ics_last_error = NULL WHERE id = ?').bind(url, user.id).run();
  if (!url) {
    await env.DB.prepare("DELETE FROM events WHERE source = 'import' AND owner_id = ?").bind(user.id).run();
    return json({ ok: true, imported: 0 });
  }
  const result = await syncUserCalendar(env, { ...user, ics_import_url: url });
  if (result.error) fail(400, result.error);
  return json({ ok: true, ...result });
});

route('POST', '/api/me/calendar/sync', async ({ env, user }) => {
  if (!user.ics_import_url) fail(400, 'Add your calendar link in Settings first');
  const result = await syncUserCalendar(env, user);
  if (result.error) fail(502, result.error);
  return json({ ok: true, ...result });
});

// --- team (admin) ---

route('GET', '/api/users', async ({ env }) => {
  const { results } = await env.DB.prepare(
    `SELECT u.*, (SELECT COUNT(*) FROM api_tokens t WHERE t.user_id = u.id) AS token_count,
            (u.password_hash IS NOT NULL) AS active FROM users u ORDER BY u.created_at`).all();
  return json({ users: results.map((u) => ({ ...publicUser(u), active: !!u.active, tokenCount: u.token_count, createdAt: u.created_at })) });
}, { admin: true });

route('POST', '/api/users', async ({ env, request }) => {
  const b = await body(request);
  const username = str(b.username, 'Username', { required: true, min: 2, max: 32 }).toLowerCase();
  if (!/^[a-z0-9._-]+$/.test(username)) fail(400, 'Username can use letters, numbers, dots, dashes and underscores');
  const name = str(b.name, 'Name', { required: true, max: 60 });
  const role = oneOf(b.role || 'member', 'Role', ['admin', 'member', 'agent']);
  const exists = await env.DB.prepare('SELECT 1 FROM users WHERE username = ?').bind(username).first();
  if (exists) fail(409, 'That username is taken');
  const id = newId('usr_');
  await env.DB.prepare('INSERT INTO users (id, username, name, role, color, ics_token, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, username, name, role, color(b.color) || '#2563eb', randomToken(), nowIso()).run();
  const token = await createInvite(env, id);
  return json({ id, invitePath: `/#/invite/${token}` }, 201);
}, { admin: true });

route('POST', '/api/users/:id/invite', async ({ env, params }) => {
  const u = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(params.id).first();
  if (!u) fail(404, 'No such person');
  return json({ invitePath: `/#/invite/${await createInvite(env, u.id)}` });
}, { admin: true });

route('PATCH', '/api/users/:id', async ({ env, request, params, user }) => {
  const b = await body(request);
  const role = oneOf(b.role, 'Role', ['admin', 'member', 'agent']);
  const disabled = b.disabled == null ? null : (b.disabled ? 1 : 0);
  if (params.id === user.id && (disabled === 1 || (role && role !== 'admin'))) fail(400, 'You can’t remove your own admin access');
  await env.DB.prepare('UPDATE users SET role = COALESCE(?, role), disabled = COALESCE(?, disabled), name = COALESCE(?, name) WHERE id = ?')
    .bind(role, disabled, str(b.name, 'Name', { max: 60 }), params.id).run();
  if (disabled === 1) await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(params.id).run();
  return json({ ok: true });
}, { admin: true });

route('POST', '/api/users/:id/tokens', async ({ env, request, params }) => {
  const u = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(params.id).first();
  if (!u) fail(404, 'No such person');
  const b = await body(request);
  return json(await createApiToken(env, u.id, str(b.name, 'Name', { required: true, max: 60 })), 201);
}, { admin: true });

route('DELETE', '/api/users/:id/tokens', async ({ env, params }) => {
  await env.DB.prepare('DELETE FROM api_tokens WHERE user_id = ?').bind(params.id).run();
  return json({ ok: true });
}, { admin: true });

// --- projects ---

route('GET', '/api/projects', async ({ env }) => {
  const { results } = await env.DB.prepare(
    `SELECT p.*,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status != 'done') AS open_tasks,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS done_tasks,
      (SELECT MIN(starts_at) FROM events e WHERE e.project_id = p.id AND e.ends_at > ?) AS next_event
     FROM projects p ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'idea' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, p.updated_at DESC`)
    .bind(nowIso()).all();
  return json({ projects: results });
});

route('POST', '/api/projects', async ({ env, request, user }) => {
  const b = await body(request);
  const id = newId('prj_'), now = nowIso();
  const name = str(b.name, 'Name', { required: true, max: 120 });
  await env.DB.prepare('INSERT INTO projects (id, name, description, color, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, name, str(b.description, 'Description', { max: 5000 }) || '', color(b.color) || '#0f766e',
      oneOf(b.status || 'active', 'Status', ['idea', 'active', 'paused', 'done']), user.id, now, now).run();
  await logActivity(env, id, user.id, 'project', `started the project “${name}”`);
  return json({ id }, 201);
});

route('GET', '/api/projects/:id', async ({ env, params, user }) => {
  const project = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(params.id).first();
  if (!project) fail(404, 'Project not found');
  const [tasks, activity] = await Promise.all([
    env.DB.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY status, position, created_at').bind(params.id).all(),
    env.DB.prepare('SELECT * FROM activity WHERE project_id = ? ORDER BY created_at DESC LIMIT 100').bind(params.id).all(),
  ]);
  const events = await listEvents(env, user, new Date(Date.now() - 30 * DAY).toISOString(),
    new Date(Date.now() + 365 * DAY).toISOString(), { projectId: params.id });
  return json({ project, tasks: tasks.results, activity: activity.results, events });
});

route('PATCH', '/api/projects/:id', async ({ env, request, params, user }) => {
  const b = await body(request);
  const p = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(params.id).first();
  if (!p) fail(404, 'Project not found');
  const status = oneOf(b.status, 'Status', ['idea', 'active', 'paused', 'done']);
  await env.DB.prepare(`UPDATE projects SET name = COALESCE(?, name), description = COALESCE(?, description),
      color = COALESCE(?, color), status = COALESCE(?, status), updated_at = ? WHERE id = ?`)
    .bind(str(b.name, 'Name', { max: 120, min: 1 }), str(b.description, 'Description', { max: 5000 }), color(b.color), status, nowIso(), params.id).run();
  if (status && status !== p.status) await logActivity(env, p.id, user.id, 'project', `marked the project ${status}`);
  return json({ ok: true });
});

route('DELETE', '/api/projects/:id', async ({ env, params, user }) => {
  const p = await env.DB.prepare('SELECT created_by FROM projects WHERE id = ?').bind(params.id).first();
  if (!p) fail(404, 'Project not found');
  if (user.role !== 'admin' && p.created_by !== user.id) fail(403, 'Only the person who started it or an admin can delete a project');
  await env.DB.prepare('DELETE FROM projects WHERE id = ?').bind(params.id).run();
  return json({ ok: true });
});

route('POST', '/api/projects/:id/notes', async ({ env, request, params, user }) => {
  const p = await env.DB.prepare('SELECT id FROM projects WHERE id = ?').bind(params.id).first();
  if (!p) fail(404, 'Project not found');
  const b = await body(request);
  await logActivity(env, p.id, user.id, 'note', str(b.body, 'Note', { required: true, max: 4000 }));
  await env.DB.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').bind(nowIso(), p.id).run();
  return json({ ok: true }, 201);
});

// --- tasks ---

async function assignee(env, id) {
  if (!id) return null;
  const u = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
  if (!u) fail(400, 'Unknown person');
  return u.id;
}

route('GET', '/api/tasks', async ({ env, url, user }) => {
  let sql = `SELECT t.*, p.name AS project_name, p.color AS project_color FROM tasks t JOIN projects p ON p.id = t.project_id WHERE 1=1`;
  const params = [];
  const assignee = url.searchParams.get('assignee');
  if (assignee) { sql += ' AND t.assignee_id = ?'; params.push(assignee === 'me' ? user.id : assignee); }
  if (url.searchParams.get('open') === '1') sql += " AND t.status != 'done'";
  sql += ' ORDER BY t.due_at IS NULL, t.due_at, t.created_at LIMIT 500';
  const { results } = await env.DB.prepare(sql).bind(...params).all();
  return json({ tasks: results });
});

route('POST', '/api/projects/:id/tasks', async ({ env, request, params, user }) => {
  const p = await env.DB.prepare('SELECT id FROM projects WHERE id = ?').bind(params.id).first();
  if (!p) fail(404, 'Project not found');
  const b = await body(request);
  const id = newId('tsk_'), now = nowIso();
  const title = str(b.title, 'Task', { required: true, max: 300 });
  await env.DB.prepare(`INSERT INTO tasks (id, project_id, title, notes, status, assignee_id, due_at, position, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, p.id, title, str(b.notes, 'Notes', { max: 5000 }) || '', oneOf(b.status || 'todo', 'Status', ['todo', 'doing', 'done']),
      await assignee(env, b.assigneeId), isoDate(b.dueAt, 'Due date'), Date.now(), user.id, now, now).run();
  await logActivity(env, p.id, user.id, 'task', `added the task “${title}”`);
  return json({ id }, 201);
});

route('PATCH', '/api/tasks/:id', async ({ env, request, params, user }) => {
  const t = await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(params.id).first();
  if (!t) fail(404, 'Task not found');
  const b = await body(request);
  const status = oneOf(b.status, 'Status', ['todo', 'doing', 'done']);
  await env.DB.prepare(`UPDATE tasks SET title = COALESCE(?, title), notes = COALESCE(?, notes), status = COALESCE(?, status),
      assignee_id = CASE WHEN ? THEN ? ELSE assignee_id END, due_at = CASE WHEN ? THEN ? ELSE due_at END, updated_at = ? WHERE id = ?`)
    .bind(str(b.title, 'Task', { max: 300, min: 1 }), str(b.notes, 'Notes', { max: 5000 }), status,
      'assigneeId' in b ? 1 : 0, await assignee(env, b.assigneeId), 'dueAt' in b ? 1 : 0, isoDate(b.dueAt, 'Due date'), nowIso(), t.id).run();
  if (status && status !== t.status) {
    const verb = status === 'done' ? 'finished' : status === 'doing' ? 'started' : 'reopened';
    await logActivity(env, t.project_id, user.id, 'task', `${verb} “${t.title}”`);
  }
  return json({ ok: true });
});

route('DELETE', '/api/tasks/:id', async ({ env, params, user }) => {
  const t = await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(params.id).first();
  if (!t) fail(404, 'Task not found');
  await env.DB.prepare('DELETE FROM tasks WHERE id = ?').bind(t.id).run();
  await logActivity(env, t.project_id, user.id, 'task', `removed the task “${t.title}”`);
  return json({ ok: true });
});

// --- events ---

route('GET', '/api/events', async ({ env, url, user }) => {
  const from = isoDate(url.searchParams.get('from'), 'from', { required: true });
  const to = isoDate(url.searchParams.get('to'), 'to', { required: true });
  if (Date.parse(to) - Date.parse(from) > 400 * DAY) fail(400, 'Ask for at most about a year at a time');
  const events = await listEvents(env, user, from, to, { includeImported: url.searchParams.get('imported') !== '0' });
  return json({ events });
});

route('POST', '/api/events', async ({ env, request, user }) => {
  const b = await body(request);
  const e = await eventInput(env, b);
  const id = newId('evt_'), now = nowIso();
  await env.DB.prepare(`INSERT INTO events (id, project_id, title, notes, location, starts_at, ends_at, all_day, source, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'bomo', ?, ?, ?)`)
    .bind(id, e.project_id || null, e.title, e.notes || '', e.location || '', e.starts_at, e.ends_at, e.all_day || 0, user.id, now, now).run();
  await setAttendees(env, id, b.attendees);
  if (e.project_id) await logActivity(env, e.project_id, user.id, 'event', `scheduled “${e.title}”`);
  return json({ id }, 201);
});

route('PATCH', '/api/events/:id', async ({ env, request, params }) => {
  const ev = await env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(params.id).first();
  if (!ev) fail(404, 'Event not found');
  if (ev.source !== 'bomo') fail(400, 'Imported events are changed in their own calendar');
  const b = await body(request);
  const e = await eventInput(env, b, true);
  const start = e.starts_at || ev.starts_at, end = e.ends_at || ev.ends_at;
  if (end <= start) fail(400, 'The end must be after the start');
  await env.DB.prepare(`UPDATE events SET title = COALESCE(?, title), notes = COALESCE(?, notes), location = COALESCE(?, location),
      starts_at = ?, ends_at = ?, all_day = COALESCE(?, all_day),
      project_id = CASE WHEN ? THEN ? ELSE project_id END, updated_at = ? WHERE id = ?`)
    .bind(e.title, e.notes, e.location, start, end, e.all_day, e.project_id !== undefined ? 1 : 0, e.project_id ?? null, nowIso(), ev.id).run();
  await setAttendees(env, ev.id, b.attendees);
  return json({ ok: true });
});

route('DELETE', '/api/events/:id', async ({ env, params, user }) => {
  const ev = await env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(params.id).first();
  if (!ev) fail(404, 'Event not found');
  if (ev.source !== 'bomo') fail(400, 'Imported events are removed in their own calendar');
  await env.DB.prepare('DELETE FROM events WHERE id = ?').bind(ev.id).run();
  if (ev.project_id) await logActivity(env, ev.project_id, user.id, 'event', `cancelled “${ev.title}”`);
  return json({ ok: true });
});

// --- home & activity ---

route('GET', '/api/activity', async ({ env, url }) => {
  const limit = Math.min(200, Math.max(1, +(url.searchParams.get('limit') || 50)));
  const { results } = await env.DB.prepare(
    `SELECT a.*, p.name AS project_name, p.color AS project_color FROM activity a LEFT JOIN projects p ON p.id = a.project_id
     ORDER BY a.created_at DESC LIMIT ?`).bind(limit).all();
  return json({ activity: results });
});

route('GET', '/api/home', async ({ env, user }) => {
  const start = new Date(); start.setUTCHours(0, 0, 0, 0);
  const from = new Date(start.getTime() - DAY).toISOString(), to = new Date(start.getTime() + 8 * DAY).toISOString();
  const [events, myTasks, activity, projects] = await Promise.all([
    listEvents(env, user, from, to),
    env.DB.prepare(`SELECT t.*, p.name AS project_name, p.color AS project_color FROM tasks t JOIN projects p ON p.id = t.project_id
        WHERE t.assignee_id = ? AND t.status != 'done' ORDER BY t.due_at IS NULL, t.due_at LIMIT 50`).bind(user.id).all(),
    env.DB.prepare(`SELECT a.*, p.name AS project_name, p.color AS project_color FROM activity a LEFT JOIN projects p ON p.id = a.project_id
        ORDER BY a.created_at DESC LIMIT 25`).all(),
    env.DB.prepare(`SELECT p.*, (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status != 'done') AS open_tasks
        FROM projects p WHERE p.status IN ('active', 'idea') ORDER BY p.updated_at DESC LIMIT 8`).all(),
  ]);
  return json({ events, myTasks: myTasks.results, activity: activity.results, projects: projects.results });
});

// ---------- calendar feed ----------

async function icsFeed(env, token, request) {
  const user = await env.DB.prepare('SELECT * FROM users WHERE ics_token = ? AND disabled = 0').bind(token).first();
  if (!user) return new Response('Not found', { status: 404 });
  const from = new Date(Date.now() - 60 * DAY).toISOString(), to = new Date(Date.now() + 365 * DAY).toISOString();
  const events = await listEvents(env, user, from, to, { includeImported: false });
  const { results: tasks } = await env.DB.prepare(
    `SELECT t.*, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id
     WHERE t.due_at IS NOT NULL AND t.status != 'done' AND (t.assignee_id = ? OR t.assignee_id IS NULL)`).bind(user.id).all();
  const items = events.map((e) => ({
    id: e.id, title: e.projectName ? `${e.title} · ${e.projectName}` : e.title, notes: e.notes, location: e.location,
    startsAt: e.startsAt, endsAt: e.endsAt, allDay: e.allDay,
  }));
  for (const t of tasks) {
    const day = t.due_at.slice(0, 10);
    items.push({ id: t.id, title: `Due: ${t.title} · ${t.project_name}`, notes: t.notes, allDay: true,
      startsAt: `${day}T00:00:00.000Z`, endsAt: new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY).toISOString() });
  }
  return new Response(buildIcs(items, { name: `Bomo · ${user.name}`, host: new URL(request.url).hostname }), {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=300', ...SECURITY_HEADERS },
  });
}

// ---------- entry points ----------

async function handleApi(request, env) {
  const url = new URL(request.url);
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(url.pathname);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    let auth = null;
    if (r.auth) {
      auth = await authenticate(request, env);
      if (!auth) fail(401, 'Please log in');
      if (r.admin && auth.user.role !== 'admin') fail(403, 'Only an admin can do that');
    }
    // Cookie-authenticated writes must come from this site (CSRF protection).
    if (method !== 'GET' && (!auth || auth.via === 'cookie')) {
      const origin = request.headers.get('Origin');
      if (!origin || origin !== url.origin) fail(403, 'Request blocked: wrong origin');
    }
    return r.handler({ request, env, url, params, user: auth?.user });
  }
  fail(404, 'Not found');
}

const PAGE_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
};

// The app is a single page: known files are served as-is, every other GET path gets index.html.
function serveStatic(request, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const file = STATIC[url.pathname] || STATIC['/index.html'];
  const headers = { ...PAGE_HEADERS, 'Content-Type': file.type, ETag: file.etag, 'Cache-Control': 'no-cache' };
  if (request.headers.get('If-None-Match') === file.etag) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : file.body, { headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(request, env);
      const feed = /^\/ics\/([A-Za-z0-9_-]{20,})\.ics$/.exec(url.pathname);
      if (feed) return await icsFeed(env, feed[1], request);
      return serveStatic(request, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong on our side' }, 500);
    }
  },

  async scheduled(_event, env) {
    const { results } = await env.DB.prepare('SELECT * FROM users WHERE ics_import_url IS NOT NULL AND disabled = 0').all();
    for (const u of results) {
      try { await syncUserCalendar(env, u); } catch (e) { console.error('sync failed', u.username, e); }
    }
    const now = nowIso(), dayAgo = new Date(Date.now() - DAY).toISOString();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
      env.DB.prepare('DELETE FROM login_attempts WHERE at < ?').bind(dayAgo),
    ]);
  },
};
