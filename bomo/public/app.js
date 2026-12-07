// Bomo web app. Plain modern JavaScript, no framework, no build step.
// All user-provided text is inserted with textContent (never innerHTML).

// ---------- tiny DOM helper ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') {
        for (const [sk, sv] of Object.entries(v)) {
          if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv;
        }
      }
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/>',
  projects: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  schedule: '<rect x="3" y="4.5" width="18" height="16.5" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>',
  team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17.5" cy="9" r="2.5"/><path d="M17 14.5c2.4.2 4 1.8 4.5 4.5"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2.5 12h3M18.5 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  logout: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h11"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sync: '<path d="M20 12a8 8 0 0 1-14 5.3M4 12A8 8 0 0 1 18 6.7"/><path d="M18 2.5v4.2h-4.2M6 21.5v-4.2h4.2"/>',
  google: '<rect x="3" y="4.5" width="18" height="16.5" rx="2.5"/><path d="M3 9.5h18M12 13v5M9.5 15.5h5"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name]; // constant markup only
  return svg;
}

// ---------- API ----------
class ApiError extends Error {}
async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (res.status === 401 && !path.startsWith('/api/login') && !path.startsWith('/api/invite')) {
    state.me = null;
    if (!location.hash.startsWith('#/invite')) location.hash = '#/login';
    throw new ApiError(data.error || 'Please log in');
  }
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`);
  return data;
}

let toastTimer;
function toast(msg, bad = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'on' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, 3200);
}

async function run(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); }
  catch (e) { toast(e.message || 'Something went wrong', true); }
  finally { if (btn) btn.disabled = false; }
}

// ---------- formatting ----------
const pad = (n) => String(n).padStart(2, '0');
const DAY = 86_400_000;
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function dayKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fmtTime(iso) { return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
function fmtDate(d, opts = { weekday: 'short', month: 'short', day: 'numeric' }) { return new Date(d).toLocaleDateString([], opts); }
function allDayDate(iso) { const d = new Date(iso); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); }
function eventDay(e) { return e.allDay ? allDayDate(e.startsAt) : new Date(e.startsAt); }
function eventDays(e) {
  const out = [];
  if (e.allDay) {
    const s = allDayDate(e.startsAt), end = allDayDate(e.endsAt);
    for (let d = s; d < end && out.length < 62; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) out.push(dayKey(d));
    return out.length ? out : [dayKey(s)];
  }
  return [dayKey(new Date(e.startsAt))];
}
function whenLabel(e) { return e.allDay ? 'All day' : fmtTime(e.startsAt); }
function relDay(d) {
  const diff = Math.round((startOfDay(d) - startOfDay(new Date())) / DAY);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return fmtDate(d);
}
function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return fmtDate(iso, { month: 'short', day: 'numeric' });
}
const toLocalInput = (iso) => { const d = new Date(iso); return `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const allDayInput = (iso) => dayKey(allDayDate(iso));
const utcMidnight = (yyyyMmDd) => new Date(`${yyyyMmDd}T00:00:00.000Z`).toISOString();

function person(id) { return state.team.find((u) => u.id === id); }
function avatar(u, lg = false) {
  if (!u) return h('span', { class: 'avatar' + (lg ? ' lg' : ''), style: { background: '#a8a094' } }, '?');
  return h('span', { class: 'avatar' + (lg ? ' lg' : ''), style: { background: u.color }, title: u.name }, u.name.slice(0, 1).toUpperCase());
}

// ---------- state & router ----------
const state = { me: null, team: [], calendar: null, schedMonth: null, schedSel: null, showImported: true };

const NAV = [
  ['#/', 'Home', 'home'], ['#/projects', 'Projects', 'projects'], ['#/schedule', 'Schedule', 'schedule'],
  ['#/team', 'Team', 'team'], ['#/settings', 'Settings', 'settings'],
];

function shell(active, content) {
  const nav = NAV.filter(([href]) => href !== '#/team' || state.me.role === 'admin');
  const link = ([href, label, ic]) => h('a', { href, class: active === href ? 'on' : null }, icon(ic), h('span', null, label));
  return h('div', { class: 'shell' },
    h('aside', { class: 'side' },
      h('div', { class: 'brand' }, h('img', { src: '/favicon.svg', alt: '' }), 'bomo'),
      h('nav', { class: 'nav' }, nav.map(link)),
      h('div', { class: 'spacer' }),
      h('div', { class: 'me' }, avatar(state.me),
        h('div', { class: 'who' }, h('b', null, state.me.name), h('span', null, `@${state.me.username} · ${state.me.role}`)),
        h('button', { title: 'Log out', 'aria-label': 'Log out', onclick: logout }, icon('logout')))),
    h('main', { class: 'main' }, content),
    h('nav', { class: 'mobile-nav' }, nav.map(link)));
}

async function logout() {
  await api('POST', '/api/logout').catch(() => {});
  state.me = null;
  location.hash = '#/login';
}

async function loadMe() {
  const d = await api('GET', '/api/me');
  state.me = d.user; state.team = d.team; state.calendar = d.calendar;
}

function mount(node) {
  const app = document.getElementById('app');
  app.replaceChildren(node);
  window.scrollTo(0, 0);
}

async function router() {
  const hash = location.hash || '#/';
  const [, path = '', arg] = hash.match(/^#\/([^/]*)\/?(.*)$/) || [];
  if (path === 'invite') return viewInvite(arg);
  if (!state.me) {
    try { await loadMe(); } catch { return viewLogin(); }
  }
  if (path === 'login') { location.hash = '#/'; return; }
  try {
    if (path === '') return await viewHome();
    if (path === 'projects') return await viewProjects();
    if (path === 'p') return await viewProject(arg);
    if (path === 'schedule') return await viewSchedule();
    if (path === 'settings') return await viewSettings();
    if (path === 'team') return await viewTeam();
    location.hash = '#/';
  } catch (e) {
    if (e instanceof ApiError) toast(e.message, true); else throw e;
  }
}
window.addEventListener('hashchange', router);

// ---------- login & invite ----------
function authLayout(title, form) {
  return h('div', { class: 'auth' },
    h('section', { class: 'art' },
      h('div', { class: 'brand' }, h('img', { src: '/favicon.svg', alt: '' }), 'bomo'),
      h('div', null, h('h1', null, 'One place for everything we build together.'),
        h('p', null, 'Projects, plans and the schedule for Oscar, Ben and Alf: pools today, the next idea tomorrow.')),
      h('div', null)),
    h('section', { class: 'panel' }, h('div', { class: 'stack', style: { width: 'min(380px, 100%)' } }, h('h1', null, title), form)));
}

function viewLogin() {
  const err = h('p', { class: 'err', role: 'alert' });
  const user = h('input', { class: 'i', name: 'username', autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: 'false' });
  const pass = h('input', { class: 'i', type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Log in');
  const form = h('form', {
    class: 'stack', onsubmit: (e) => {
      e.preventDefault(); err.textContent = '';
      run(btn, async () => {
        try {
          await api('POST', '/api/login', { username: user.value, password: pass.value });
          await loadMe(); location.hash = '#/'; router();
        } catch (x) { err.textContent = x.message; }
      });
    },
  }, h('label', { class: 'f' }, 'Username', user), h('label', { class: 'f' }, 'Password', pass), err, btn,
  h('p', { class: 'hint' }, 'No account? Ask Oscar for an invite link.'));
  mount(authLayout('Welcome back', form));
  user.focus();
}

async function viewInvite(token) {
  let info;
  try { info = await api('GET', `/api/invite/${encodeURIComponent(token)}`); }
  catch (e) { mount(authLayout('Invite link', h('p', { class: 'err' }, e.message))); return; }
  const err = h('p', { class: 'err', role: 'alert' });
  const p1 = h('input', { class: 'i', type: 'password', autocomplete: 'new-password', minlength: 10, required: true });
  const p2 = h('input', { class: 'i', type: 'password', autocomplete: 'new-password', minlength: 10, required: true });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Set password and enter');
  const form = h('form', {
    class: 'stack', onsubmit: (e) => {
      e.preventDefault(); err.textContent = '';
      if (p1.value !== p2.value) { err.textContent = 'The two passwords don’t match'; return; }
      run(btn, async () => {
        try {
          await api('POST', `/api/invite/${encodeURIComponent(token)}`, { password: p1.value });
          await loadMe(); location.hash = '#/';
        } catch (x) { err.textContent = x.message; }
      });
    },
  },
  h('p', null, `Hi ${info.name}! Your username is `, h('b', null, info.username), '. Pick a password with at least 10 characters.'),
  h('label', { class: 'f' }, 'Password', p1), h('label', { class: 'f' }, 'Type it again', p2), err, btn);
  mount(authLayout('Set up your account', form));
}

// ---------- shared bits ----------
function statusPill(s) { return h('span', { class: `pill ${s}` }, s); }

function eventRow(e, onclick) {
  const owner = e.source === 'import' ? person(e.ownerId) : null;
  return h('div', { class: 'li', style: { cursor: onclick ? 'pointer' : 'default' }, onclick },
    h('div', { class: 'when' }, whenLabel(e)),
    h('span', { class: 'dot', style: { background: e.source === 'import' ? '#a8a094' : (e.projectColor || '#0f766e'), marginTop: '6px' } }),
    h('div', { class: 'grow' },
      h('div', { class: 't' }, e.title),
      h('div', { class: 'm' }, [
        e.projectName, e.location, owner ? `${owner.name}’s calendar` : null,
        !e.allDay ? `until ${fmtTime(e.endsAt)}` : null,
      ].filter(Boolean).join(' · '))));
}

function activityRow(a) {
  const u = person(a.user_id);
  const who = u ? u.name : 'Someone';
  return h('div', { class: 'li' }, avatar(u),
    h('div', { class: 'grow' },
      a.kind === 'note'
        ? [h('div', { class: 't' }, h('b', null, who), ' wrote', a.project_name && !a._inProject ? [' in ', h('a', { href: `#/p/${a.project_id}` }, a.project_name)] : null),
          h('div', { class: 'note-body' }, a.body)]
        : h('div', { class: 't' }, h('b', null, who), ' ', a.body,
          a.project_name && !a._inProject ? [' · ', h('a', { href: `#/p/${a.project_id}` }, a.project_name)] : null),
      h('div', { class: 'm' }, ago(a.created_at))));
}

function taskLine(t, after) {
  const late = t.due_at && Date.parse(t.due_at) < startOfDay(new Date()).getTime() && t.status !== 'done';
  return h('div', { class: 'li', style: { cursor: 'pointer' }, onclick: () => openTask(t, after) },
    h('input', {
      type: 'checkbox', checked: t.status === 'done', 'aria-label': 'Done', style: { marginTop: '4px' },
      onclick: (e) => e.stopPropagation(),
      onchange: (e) => run(null, async () => { await api('PATCH', `/api/tasks/${t.id}`, { status: e.target.checked ? 'done' : 'todo' }); toast('Updated'); after(); }),
    }),
    h('div', { class: 'grow' },
      h('div', { class: 't' }, t.title),
      h('div', { class: 'm' }, h('a', { href: `#/p/${t.project_id}`, onclick: (e) => e.stopPropagation() }, t.project_name),
        t.due_at ? [' · ', h('span', { class: 'due' + (late ? ' late' : '') }, `due ${relDay(new Date(t.due_at))}`)] : null)));
}

// ---------- dialogs ----------
function dialog(title, fields, { submit = 'Save', onsubmit, extra } = {}) {
  const err = h('p', { class: 'err', role: 'alert' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, submit);
  const dlg = h('dialog');
  const close = () => { dlg.close(); dlg.remove(); };
  const form = h('form', {
    method: 'dialog', onsubmit: (e) => {
      e.preventDefault(); err.textContent = '';
      run(btn, async () => {
        try { await onsubmit(); close(); } catch (x) { err.textContent = x.message; }
      });
    },
  },
  h('div', { class: 'dh' }, h('h2', null, title), h('button', { class: 'btn ghost sm', type: 'button', onclick: close, 'aria-label': 'Close' }, '✕')),
  fields, err,
  h('div', { class: 'df' }, extra ? extra(close) : h('span'), h('div', { class: 'r' },
    h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), btn)));
  dlg.append(form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  const first = dlg.querySelector('input.i, textarea.i');
  if (first) first.focus();
  return close;
}

const COLORS = ['#0f766e', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#ca8a04', '#16a34a', '#475569'];
function colorPicker(value) {
  const sel = h('select', { class: 'i' }, COLORS.map((c, i) =>
    h('option', { value: c, selected: c === value }, ['Teal', 'Blue', 'Violet', 'Pink', 'Orange', 'Gold', 'Green', 'Slate'][i])));
  return sel;
}

function openProjectDialog(p, after) {
  const name = h('input', { class: 'i', value: p?.name || '', required: true, maxlength: 120, placeholder: 'e.g. Pool cleaning, New app idea' });
  const desc = h('textarea', { class: 'i', placeholder: 'What is it, and what does done look like?' }, p?.description || '');
  const status = h('select', { class: 'i' }, ['active', 'idea', 'paused', 'done'].map((s) => h('option', { value: s, selected: (p?.status || 'active') === s }, s[0].toUpperCase() + s.slice(1))));
  const c = colorPicker(p?.color || COLORS[0]);
  dialog(p ? 'Edit project' : 'New project', [
    h('label', { class: 'f' }, 'Name', name), h('label', { class: 'f' }, 'Description', desc),
    h('div', { class: 'grid cols-2' }, h('label', { class: 'f' }, 'Status', status), h('label', { class: 'f' }, 'Color', c)),
  ], {
    submit: p ? 'Save' : 'Create project',
    onsubmit: async () => {
      const payload = { name: name.value, description: desc.value, status: status.value, color: c.value };
      if (p) { await api('PATCH', `/api/projects/${p.id}`, payload); toast('Project saved'); after?.(); }
      else { const r = await api('POST', '/api/projects', payload); toast('Project created'); location.hash = `#/p/${r.id}`; }
    },
    extra: p ? (close) => h('button', {
      class: 'btn danger', type: 'button', onclick: () => run(null, async () => {
        if (!confirm(`Delete “${p.name}” and all of its tasks? This can’t be undone.`)) return;
        await api('DELETE', `/api/projects/${p.id}`); close(); toast('Project deleted'); location.hash = '#/projects';
      }),
    }, 'Delete') : null,
  });
}

function openTask(t, after, projectId) {
  const title = h('input', { class: 'i', value: t?.title || '', required: true, maxlength: 300 });
  const notes = h('textarea', { class: 'i', placeholder: 'Details, links, steps…' }, t?.notes || '');
  const status = h('select', { class: 'i' }, [['todo', 'To do'], ['doing', 'Doing'], ['done', 'Done']].map(([v, l]) => h('option', { value: v, selected: (t?.status || 'todo') === v }, l)));
  const who = h('select', { class: 'i' }, h('option', { value: '' }, 'Nobody yet'),
    state.team.map((u) => h('option', { value: u.id, selected: t?.assignee_id === u.id }, u.name)));
  const due = h('input', { class: 'i', type: 'date', value: t?.due_at ? t.due_at.slice(0, 10) : '' });
  dialog(t ? 'Task' : 'New task', [
    h('label', { class: 'f' }, 'Task', title), h('label', { class: 'f' }, 'Notes', notes),
    h('div', { class: 'grid cols-3' }, h('label', { class: 'f' }, 'Status', status), h('label', { class: 'f' }, 'Who', who), h('label', { class: 'f' }, 'Due', due)),
  ], {
    onsubmit: async () => {
      const payload = { title: title.value, notes: notes.value, status: status.value, assigneeId: who.value || null, dueAt: due.value ? utcMidnight(due.value) : null };
      if (t) await api('PATCH', `/api/tasks/${t.id}`, payload);
      else await api('POST', `/api/projects/${projectId}/tasks`, payload);
      toast('Task saved'); after();
    },
    extra: t ? (close) => h('button', {
      class: 'btn danger', type: 'button', onclick: () => run(null, async () => {
        await api('DELETE', `/api/tasks/${t.id}`); close(); toast('Task removed'); after();
      }),
    }, 'Delete') : null,
  });
}

async function openEvent(ev, after, defaults = {}) {
  if (ev && ev.source === 'import') {
    const owner = person(ev.ownerId);
    dialog(ev.title, [
      h('p', null, `${whenLabel(ev)}${ev.allDay ? '' : ` – ${fmtTime(ev.endsAt)}`}, ${fmtDate(eventDay(ev), { weekday: 'long', month: 'long', day: 'numeric' })}`),
      ev.location ? h('p', { class: 'hint' }, ev.location) : null,
      ev.notes ? h('div', { class: 'note-body' }, ev.notes) : null,
      h('p', { class: 'hint' }, `From ${owner ? owner.name + '’s' : 'a'} synced calendar. ${ev.private ? 'Details are private.' : 'Change it in Google Calendar; it updates here on the next sync.'}`),
    ], { submit: 'OK', onsubmit: async () => {} });
    return;
  }
  const { projects } = await api('GET', '/api/projects');
  const start0 = ev ? ev.startsAt : (defaults.start || new Date(Math.ceil(Date.now() / 1800e3) * 1800e3).toISOString());
  const end0 = ev ? ev.endsAt : new Date(Date.parse(start0) + 3600e3).toISOString();
  const allDay = h('input', { type: 'checkbox', checked: ev?.allDay || false });
  const title = h('input', { class: 'i', value: ev?.title || '', required: true, maxlength: 300, placeholder: 'e.g. Pools with Dad, Planning call' });
  const project = h('select', { class: 'i' }, h('option', { value: '' }, 'No project'),
    projects.map((p) => h('option', { value: p.id, selected: (ev?.projectId || defaults.projectId) === p.id }, p.name)));
  const sT = h('input', { class: 'i', type: 'datetime-local', value: toLocalInput(start0), required: true });
  const eT = h('input', { class: 'i', type: 'datetime-local', value: toLocalInput(end0), required: true });
  const sD = h('input', { class: 'i', type: 'date', value: ev?.allDay ? allDayInput(start0) : dayKey(new Date(start0)) });
  const eD = h('input', { class: 'i', type: 'date', value: ev?.allDay ? allDayInput(new Date(Date.parse(end0) - DAY).toISOString()) : dayKey(new Date(start0)) });
  const timeRow = h('div', { class: 'grid cols-2' }, h('label', { class: 'f' }, 'Starts', sT), h('label', { class: 'f' }, 'Ends', eT));
  const dateRow = h('div', { class: 'grid cols-2' }, h('label', { class: 'f' }, 'First day', sD), h('label', { class: 'f' }, 'Last day', eD));
  const sync = () => { timeRow.hidden = allDay.checked; dateRow.hidden = !allDay.checked; };
  allDay.addEventListener('change', sync); sync();
  sT.addEventListener('change', () => {
    const dur = ev ? Date.parse(ev.endsAt) - Date.parse(ev.startsAt) : 3600e3;
    if (sT.value) eT.value = toLocalInput(new Date(Date.parse(new Date(sT.value).toISOString()) + dur).toISOString());
  });
  const location_ = h('input', { class: 'i', value: ev?.location || '', maxlength: 300, placeholder: 'Address or link' });
  const notes = h('textarea', { class: 'i' }, ev?.notes || '');
  const going = new Set(ev?.attendees || []);
  const people = h('div', { class: 'row' }, state.team.map((u) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: going.has(u.id), onchange: (e) => (e.target.checked ? going.add(u.id) : going.delete(u.id)) }), u.name)));
  dialog(ev ? 'Edit event' : 'New event', [
    h('label', { class: 'f' }, 'What', title),
    h('div', { class: 'grid cols-2' }, h('label', { class: 'f' }, 'Project', project), h('label', { class: 'check', style: { alignSelf: 'end', paddingBottom: '10px' } }, allDay, 'All day')),
    timeRow, dateRow,
    h('label', { class: 'f' }, 'Where', location_),
    h('div', { class: 'f' }, h('span', { class: 'f' }, 'Who’s going'), people),
    h('label', { class: 'f' }, 'Notes', notes),
  ], {
    onsubmit: async () => {
      let startsAt, endsAt;
      if (allDay.checked) {
        if (!sD.value) throw new Error('Pick the first day');
        startsAt = utcMidnight(sD.value);
        endsAt = new Date(Date.parse(utcMidnight(eD.value || sD.value)) + DAY).toISOString();
      } else {
        startsAt = new Date(sT.value).toISOString(); endsAt = new Date(eT.value).toISOString();
      }
      const payload = { title: title.value, projectId: project.value || null, allDay: allDay.checked, startsAt, endsAt,
        location: location_.value, notes: notes.value, attendees: [...going] };
      if (ev) await api('PATCH', `/api/events/${ev.id}`, payload); else await api('POST', '/api/events', payload);
      toast(ev ? 'Event saved' : 'Event added'); after();
    },
    extra: ev ? (close) => h('button', {
      class: 'btn danger', type: 'button', onclick: () => run(null, async () => {
        await api('DELETE', `/api/events/${ev.id}`); close(); toast('Event removed'); after();
      }),
    }, 'Delete') : null,
  });
}

// ---------- home ----------
async function viewHome() {
  const d = await api('GET', '/api/home');
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const today0 = startOfDay(new Date());
  const upcoming = d.events.filter((e) => Date.parse(e.endsAt) > today0.getTime()).sort((a, b) => eventDay(a) - eventDay(b));
  const byDay = new Map();
  for (const e of upcoming) {
    const k = dayKey(eventDay(e));
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(e);
  }
  const agenda = byDay.size ? [...byDay.entries()].slice(0, 7).map(([k, evs]) => h('div', null,
    h('h3', { style: { margin: '12px 0 2px', color: 'var(--muted)' } }, relDay(new Date(`${k}T12:00:00`))),
    h('div', { class: 'list' }, evs.map((e) => eventRow(e, () => openEvent(e, viewHome)))))) :
    h('p', { class: 'empty' }, 'Nothing on the schedule this week.');

  mount(shell('#/', [
    h('div', { class: 'head' },
      h('div', null, h('h1', null, `${greet}, ${state.me.name.split(' ')[0]}`), h('p', { class: 'sub' }, fmtDate(new Date(), { weekday: 'long', month: 'long', day: 'numeric' }))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', onclick: () => openEvent(null, viewHome) }, icon('plus'), 'Event'),
        h('button', { class: 'btn primary', onclick: () => openProjectDialog(null) }, icon('plus'), 'Project'))),
    h('div', { class: 'home-grid' },
      h('div', { class: 'grid' },
        h('section', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', null, 'This week'), h('a', { href: '#/schedule' }, 'Open schedule →')),
          h('div', { class: 'card-b' }, agenda)),
        h('section', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', null, 'My tasks')),
          h('div', { class: 'card-b' }, d.myTasks.length ? h('div', { class: 'list' }, d.myTasks.map((t) => taskLine(t, viewHome)))
            : h('p', { class: 'empty' }, 'Nothing assigned to you. Nice.')))),
      h('div', { class: 'grid' },
        h('section', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', null, 'Projects'), h('a', { href: '#/projects' }, 'All →')),
          h('div', { class: 'card-b' }, d.projects.length ? h('div', { class: 'list' }, d.projects.map((p) => h('a', { class: 'li', href: `#/p/${p.id}`, style: { color: 'inherit' } },
            h('span', { class: 'dot', style: { background: p.color, marginTop: '6px' } }),
            h('div', { class: 'grow' }, h('div', { class: 't' }, p.name), h('div', { class: 'm' }, `${p.open_tasks} open task${p.open_tasks === 1 ? '' : 's'}`)),
            statusPill(p.status))))
            : h('p', { class: 'empty' }, 'No projects yet. Start one!'))),
        h('section', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', null, 'Latest')),
          h('div', { class: 'card-b feed' }, d.activity.length ? h('div', { class: 'list' }, d.activity.map(activityRow)) : h('p', { class: 'empty' }, 'Quiet so far.'))))),
  ]));
}

// ---------- projects ----------
async function viewProjects() {
  const { projects } = await api('GET', '/api/projects');
  mount(shell('#/projects', [
    h('div', { class: 'head' },
      h('div', null, h('h1', null, 'Projects'), h('p', { class: 'sub' }, 'Pools, new ideas, apps: anything we’re working on together.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => openProjectDialog(null) }, icon('plus'), 'New project'))),
    projects.length ? h('div', { class: 'projects' }, projects.map((p) => {
      const total = p.open_tasks + p.done_tasks;
      return h('a', { class: 'card pcard', href: `#/p/${p.id}`, style: { '--c': p.color } },
        h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('h2', null, p.name), statusPill(p.status)),
        h('p', { class: 'desc' }, p.description || 'No description yet.'),
        h('div', { class: 'bar', style: { '--c': p.color } }, h('i', { style: { width: total ? `${Math.round((p.done_tasks / total) * 100)}%` : '0%' } })),
        h('div', { class: 'meta' }, h('span', null, `${p.done_tasks}/${total} done`), p.next_event ? h('span', null, `Next: ${relDay(new Date(p.next_event))}`) : null));
    })) : h('div', { class: 'card pad' }, h('p', { class: 'empty' }, 'No projects yet. Hit “New project” to start one.')),
  ]));
}

async function viewProject(id) {
  const d = await api('GET', `/api/projects/${encodeURIComponent(id)}`);
  const p = d.project;
  const reload = () => viewProject(id);
  const cols = [['todo', 'To do'], ['doing', 'Doing'], ['done', 'Done']];
  const taskCard = (t) => {
    const who = person(t.assignee_id);
    const late = t.due_at && Date.parse(t.due_at) < startOfDay(new Date()).getTime() && t.status !== 'done';
    return h('div', { class: `task ${t.status}`, tabindex: 0, onclick: () => openTask(t, reload), onkeydown: (e) => e.key === 'Enter' && openTask(t, reload) },
      h('div', { class: 'tt' }, t.title),
      h('div', { class: 'tm' }, h('span', { class: 'due' + (late ? ' late' : '') }, t.due_at ? `Due ${relDay(new Date(t.due_at))}` : ''), who ? avatar(who) : null));
  };
  const quick = h('input', { placeholder: '+ Add a task and press Enter', maxlength: 300 });
  quick.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !quick.value.trim()) return;
    run(null, async () => { await api('POST', `/api/projects/${p.id}/tasks`, { title: quick.value }); reload(); });
  });
  const note = h('textarea', { class: 'i', placeholder: 'Write an update, an idea, a question for the team or for Alf…', maxlength: 4000 });
  const noteBtn = h('button', { class: 'btn primary', type: 'submit' }, 'Post');
  const upcoming = d.events.filter((e) => Date.parse(e.endsAt) > Date.now());
  const statusSel = h('select', { class: 'i', style: { width: 'auto' }, onchange: (e) => run(null, async () => { await api('PATCH', `/api/projects/${p.id}`, { status: e.target.value }); reload(); }) },
    ['active', 'idea', 'paused', 'done'].map((s) => h('option', { value: s, selected: p.status === s }, s[0].toUpperCase() + s.slice(1))));

  mount(shell('#/projects', [
    h('div', { class: 'head' },
      h('div', null,
        h('p', { class: 'sub', style: { marginTop: 0, marginBottom: '6px' } }, h('a', { href: '#/projects' }, '← Projects')),
        h('div', { class: 'row' }, h('span', { class: 'dot', style: { background: p.color, width: '14px', height: '14px' } }), h('h1', null, p.name)),
        p.description ? h('p', { class: 'sub', style: { maxWidth: '70ch', whiteSpace: 'pre-wrap' } }, p.description) : null),
      h('div', { class: 'actions' }, statusSel,
        h('button', { class: 'btn', onclick: () => openEvent(null, reload, { projectId: p.id }) }, icon('plus'), 'Event'),
        h('button', { class: 'btn', onclick: () => openProjectDialog(p, reload) }, 'Edit'))),
    h('div', { class: 'board' }, cols.map(([s, label]) => {
      const list = d.tasks.filter((t) => t.status === s);
      return h('section', { class: 'col' }, h('h3', null, h('span', null, label), h('span', null, list.length)),
        list.map(taskCard), s === 'todo' ? h('div', { class: 'quick' }, quick) : null);
    })),
    h('div', { class: 'home-grid', style: { marginTop: '18px' } },
      h('section', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', null, 'Updates & notes')),
        h('div', { class: 'card-b feed' },
          h('form', {
            class: 'stack', style: { marginBottom: '8px' }, onsubmit: (e) => {
              e.preventDefault();
              if (!note.value.trim()) return;
              run(noteBtn, async () => { await api('POST', `/api/projects/${p.id}/notes`, { body: note.value }); reload(); });
            },
          }, note, h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, noteBtn)),
          d.activity.length ? h('div', { class: 'list' }, d.activity.map((a) => activityRow({ ...a, _inProject: true }))) : h('p', { class: 'empty' }, 'No updates yet.'))),
      h('section', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', null, 'Coming up')),
        h('div', { class: 'card-b' }, upcoming.length ? h('div', { class: 'list' }, upcoming.map((e) => h('div', null,
          h('div', { class: 'hint', style: { marginTop: '8px' } }, relDay(eventDay(e))), eventRow(e, () => openEvent(e, reload)))))
          : h('p', { class: 'empty' }, 'Nothing scheduled for this project.')))),
  ]));
  quick.focus();
}

// ---------- schedule ----------
function googleSubscribeUrl(feed) {
  return `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(feed.replace(/^https:/, 'webcal:'))}`;
}

function syncCard(after) {
  const cal = state.calendar;
  const syncBtn = h('button', { class: 'btn teal' }, icon('sync'), 'Sync my Google Calendar');
  syncBtn.addEventListener('click', () => {
    if (!cal.importUrlSet) { location.hash = '#/settings'; toast('First, add your Google Calendar link here'); return; }
    run(syncBtn, async () => {
      const r = await api('POST', '/api/me/calendar/sync');
      await loadMe(); toast(`Synced: ${r.imported} events from your calendar`); after();
    });
  });
  return h('section', { class: 'card pad sync-card' },
    h('h2', null, 'Calendar sync'),
    h('div', { class: 'big' },
      h('a', { class: 'btn primary', href: googleSubscribeUrl(cal.feedUrl), target: '_blank', rel: 'noopener' }, icon('google'), 'Add Bomo to Google Calendar'),
      syncBtn),
    h('p', { class: 'hint' }, cal.importUrlSet
      ? (cal.lastError ? `Last sync failed: ${cal.lastError}` : cal.lastSync ? `Your calendar last synced ${ago(cal.lastSync)}. It also syncs every 30 minutes.` : 'Not synced yet.')
      : 'Bomo → Google: one click on the dark button. Google → Bomo: add your calendar link once in Settings, then sync any time.'));
}

async function viewSchedule() {
  const today = startOfDay(new Date());
  if (!state.schedMonth) state.schedMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  if (!state.schedSel) state.schedSel = dayKey(today);
  const m = state.schedMonth;
  const gridStart = new Date(m.getFullYear(), m.getMonth(), 1 - m.getDay());
  const gridEnd = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + 42);
  const { events } = await api('GET', `/api/events?from=${gridStart.toISOString()}&to=${gridEnd.toISOString()}&imported=${state.showImported ? 1 : 0}`);
  const byDay = new Map();
  for (const e of events) for (const k of eventDays(e)) { if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
  for (const list of byDay.values()) list.sort((a, b) => (b.allDay - a.allDay) || a.startsAt.localeCompare(b.startsAt));

  const go = (delta) => { state.schedMonth = new Date(m.getFullYear(), m.getMonth() + delta, 1); viewSchedule(); };
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    const k = dayKey(d);
    const list = byDay.get(k) || [];
    cells.push(h('div', {
      class: ['day', d.getMonth() !== m.getMonth() && 'out', k === dayKey(today) && 'today', k === state.schedSel && 'sel'].filter(Boolean).join(' '),
      role: 'button', tabindex: 0, 'aria-label': fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' }),
      onclick: () => { state.schedSel = k; viewSchedule(); },
      ondblclick: () => openEvent(null, viewSchedule, { start: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9).toISOString() }),
    }, h('span', { class: 'n' }, d.getDate()),
    list.slice(0, 3).map((e) => h('div', { class: 'ev' + (e.source === 'import' ? ' imp' : ''), style: { '--c': e.projectColor || '#0f766e' }, title: e.title },
      e.allDay ? '' : `${fmtTime(e.startsAt).replace(':00', '').replace(' ', '').toLowerCase()} `, e.title)),
    list.length > 3 ? h('span', { class: 'more' }, `+${list.length - 3} more`) : null));
  }
  const sel = new Date(`${state.schedSel}T12:00:00`);
  const selList = byDay.get(state.schedSel) || [];

  mount(shell('#/schedule', [
    h('div', { class: 'head' },
      h('div', null, h('h1', null, 'Schedule'), h('p', { class: 'sub' }, 'Everyone’s plans in one calendar. Double-click a day to add something.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => openEvent(null, viewSchedule, { start: new Date(sel.getFullYear(), sel.getMonth(), sel.getDate(), 9).toISOString() }) }, icon('plus'), 'New event'))),
    h('div', { class: 'sched' },
      h('div', null,
        h('div', { class: 'cal-head' },
          h('button', { class: 'btn sm', onclick: () => go(-1), 'aria-label': 'Previous month' }, icon('left')),
          h('button', { class: 'btn sm', onclick: () => go(1), 'aria-label': 'Next month' }, icon('right')),
          h('h2', null, m.toLocaleDateString([], { month: 'long', year: 'numeric' })),
          h('button', { class: 'btn sm ghost', onclick: () => { state.schedMonth = null; state.schedSel = null; viewSchedule(); } }, 'Today'),
          h('label', { class: 'check', style: { marginLeft: 'auto' } }, h('input', { type: 'checkbox', checked: state.showImported, onchange: (e) => { state.showImported = e.target.checked; viewSchedule(); } }), 'Show synced calendars')),
        h('div', { class: 'cal' }, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((x) => h('div', { class: 'dow' }, x)), cells),
        h('div', { class: 'legend' },
          h('span', null, h('span', { class: 'dot' }), 'Bomo events (colored by project)'),
          h('span', null, h('span', { class: 'dot', style: { background: '#a8a094' } }), 'From synced calendars (others see “Busy”)'))),
      h('div', { class: 'grid' },
        h('section', { class: 'card' },
          h('div', { class: 'card-h' }, h('h2', null, fmtDate(sel, { weekday: 'long', month: 'long', day: 'numeric' }))),
          h('div', { class: 'card-b' }, selList.length ? h('div', { class: 'list' }, selList.map((e) => eventRow(e, () => openEvent(e, viewSchedule))))
            : h('p', { class: 'empty' }, 'Nothing this day.'))),
        syncCard(viewSchedule))),
  ]));
}

// ---------- settings ----------
async function viewSettings() {
  await loadMe();
  const me = state.me, cal = state.calendar;
  const { tokens } = await api('GET', '/api/me/tokens');

  const name = h('input', { class: 'i', value: me.name, maxlength: 60 });
  const c = colorPicker(me.color);
  const saveProfile = h('button', { class: 'btn primary', type: 'submit' }, 'Save');

  const cur = h('input', { class: 'i', type: 'password', autocomplete: 'current-password' });
  const nxt = h('input', { class: 'i', type: 'password', autocomplete: 'new-password', minlength: 10 });
  const savePw = h('button', { class: 'btn', type: 'submit' }, 'Change password');

  const importUrl = h('input', { class: 'i', placeholder: cal.importUrlSet ? 'Saved. Paste a new link to replace it.' : 'https://calendar.google.com/calendar/ical/…/basic.ics', autocomplete: 'off' });
  const saveImport = h('button', { class: 'btn teal', type: 'submit' }, icon('sync'), 'Save and sync');

  const tokName = h('input', { class: 'i', placeholder: 'e.g. Alf, My laptop script', maxlength: 60 });
  const makeTok = h('button', { class: 'btn', type: 'submit' }, 'Create token');

  const copy = (text) => navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast('Copy failed', true));

  mount(shell('#/settings', [
    h('div', { class: 'head' }, h('div', null, h('h1', null, 'Settings'), h('p', { class: 'sub' }, `Signed in as @${me.username}`))),
    h('div', { class: 'grid cols-2', style: { alignItems: 'start' } },
      h('div', { class: 'grid' },
        h('section', { class: 'card pad' }, h('form', {
          class: 'stack', onsubmit: (e) => { e.preventDefault(); run(saveProfile, async () => { await api('PATCH', '/api/me', { name: name.value, color: c.value }); await loadMe(); toast('Saved'); viewSettings(); }); },
        }, h('h2', null, 'Profile'), h('label', { class: 'f' }, 'Name', name), h('label', { class: 'f' }, 'Color', c), h('div', null, saveProfile))),
        h('section', { class: 'card pad' }, h('form', {
          class: 'stack', onsubmit: (e) => { e.preventDefault(); run(savePw, async () => { await api('POST', '/api/me/password', { current: cur.value, next: nxt.value }); cur.value = nxt.value = ''; toast('Password changed. Other devices were logged out.'); }); },
        }, h('h2', null, 'Password'), h('label', { class: 'f' }, 'Current password', cur), h('label', { class: 'f' }, 'New password (10+ characters)', nxt), h('div', null, savePw))),
        h('section', { class: 'card pad stack' },
          h('h2', null, 'API tokens'),
          h('p', { class: 'hint' }, 'For AI assistants and scripts (like Alf). A token acts as you, so keep it secret. See the API guide in the repo: bomo/API.md.'),
          tokens.length ? h('div', { class: 'list' }, tokens.map((t) => h('div', { class: 'li' },
            h('div', { class: 'grow' }, h('div', { class: 't' }, t.name), h('div', { class: 'm' }, h('code', null, `${t.prefix}…`), ` · made ${ago(t.created_at)}`, t.last_used_at ? ` · used ${ago(t.last_used_at)}` : ' · never used')),
            h('button', { class: 'btn sm danger', onclick: () => run(null, async () => { await api('DELETE', `/api/me/tokens/${t.id}`); toast('Token deleted'); viewSettings(); }) }, 'Delete')))) : null,
          h('form', {
            class: 'row', onsubmit: (e) => {
              e.preventDefault();
              run(makeTok, async () => {
                const r = await api('POST', '/api/me/tokens', { name: tokName.value });
                dialog('Your new token', [h('p', null, 'Copy it now. Bomo won’t show it again.'), h('div', { class: 'copybox' }, h('code', null, r.token), h('button', { class: 'btn sm', type: 'button', onclick: () => copy(r.token) }, icon('copy'), 'Copy'))],
                  { submit: 'Done', onsubmit: async () => viewSettings() });
              });
            },
          }, h('div', { class: 'grow' }, tokName), makeTok))),
      h('div', { class: 'grid' },
        h('section', { class: 'card pad stack' },
          h('h2', null, 'Put Bomo on your calendar'),
          h('p', { class: 'hint' }, 'Shows every Bomo event, plus tasks due for you, inside Google Calendar (or Apple/Outlook). Google refreshes it every few hours.'),
          h('div', { class: 'row' },
            h('a', { class: 'btn primary', href: googleSubscribeUrl(cal.feedUrl), target: '_blank', rel: 'noopener' }, icon('google'), 'Add to Google Calendar'),
            h('a', { class: 'btn', href: cal.feedUrl.replace(/^https:/, 'webcal:') }, 'Apple / Outlook')),
          h('div', { class: 'copybox' }, h('code', null, cal.feedUrl), h('button', { class: 'btn sm', type: 'button', onclick: () => copy(cal.feedUrl) }, icon('copy'))),
          h('div', null, h('button', {
            class: 'btn sm ghost', onclick: () => run(null, async () => {
              if (!confirm('Make a new private link? The old one stops working and you’ll need to add it to your calendar again.')) return;
              await api('POST', '/api/me/calendar/rotate'); toast('New link made'); viewSettings();
            }),
          }, 'Make a new private link'))),
        h('section', { class: 'card pad' }, h('form', {
          class: 'stack', onsubmit: (e) => {
            e.preventDefault();
            run(saveImport, async () => {
              const r = await api('PUT', '/api/me/calendar/import', { url: importUrl.value });
              toast(r.imported != null ? `Synced ${r.imported} events` : 'Saved'); viewSettings();
            });
          },
        },
        h('h2', null, 'Bring your Google Calendar into Bomo'),
        h('ol', { class: 'hint', style: { margin: 0, paddingLeft: '18px' } },
          h('li', null, 'Open Google Calendar on a computer → ⚙ Settings.'),
          h('li', null, 'Under “Settings for my calendars”, click your calendar.'),
          h('li', null, 'Scroll to “Integrate calendar” and copy “Secret address in iCal format”.'),
          h('li', null, 'Paste it here. Teammates only see “Busy”, never your details.')),
        h('label', { class: 'f' }, 'Secret iCal address', importUrl),
        h('p', { class: 'hint' }, cal.importUrlSet ? (cal.lastError ? `Last sync failed: ${cal.lastError}` : `Connected. Last synced ${cal.lastSync ? ago(cal.lastSync) : 'never'}; syncs every 30 minutes.`) : 'Not connected.'),
        h('div', { class: 'row' }, saveImport,
          cal.importUrlSet ? h('button', {
            class: 'btn ghost danger', type: 'button', onclick: () => run(null, async () => { await api('PUT', '/api/me/calendar/import', { url: '' }); toast('Disconnected'); viewSettings(); }),
          }, 'Disconnect') : null))))),
  ]));
}

// ---------- team ----------
async function viewTeam() {
  if (state.me.role !== 'admin') { location.hash = '#/'; return; }
  const { users } = await api('GET', '/api/users');
  const showInvite = (u, path) => {
    const link = location.origin + path;
    dialog(`Invite link for ${u.name}`, [
      h('p', null, `Send this to ${u.name} privately. It works once and expires in 7 days. Username: `, h('b', null, u.username)),
      h('div', { class: 'copybox' }, h('code', null, link), h('button', { class: 'btn sm', type: 'button', onclick: () => navigator.clipboard.writeText(link).then(() => toast('Copied')) }, icon('copy'), 'Copy')),
    ], { submit: 'Done', onsubmit: async () => viewTeam() });
  };
  const addPerson = () => {
    const name = h('input', { class: 'i', required: true, maxlength: 60, placeholder: 'Ben' });
    const username = h('input', { class: 'i', required: true, maxlength: 32, placeholder: 'ben', autocapitalize: 'none' });
    const role = h('select', { class: 'i' }, [['member', 'Member'], ['agent', 'AI assistant'], ['admin', 'Admin']].map(([v, l]) => h('option', { value: v }, l)));
    const c = colorPicker(COLORS[1]);
    name.addEventListener('input', () => { if (!username.dataset.touched) username.value = name.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''); });
    username.addEventListener('input', () => { username.dataset.touched = '1'; });
    dialog('Add a person', [
      h('div', { class: 'grid cols-2' }, h('label', { class: 'f' }, 'Name', name), h('label', { class: 'f' }, 'Username', username)),
      h('div', { class: 'grid cols-2' }, h('label', { class: 'f' }, 'Role', role), h('label', { class: 'f' }, 'Color', c)),
      h('p', { class: 'hint' }, 'Members and AI assistants can see and edit all projects. Only admins can manage people.'),
    ], {
      submit: 'Create invite',
      onsubmit: async () => {
        const r = await api('POST', '/api/users', { name: name.value, username: username.value, role: role.value, color: c.value });
        setTimeout(() => showInvite({ name: name.value, username: username.value.toLowerCase() }, r.invitePath), 50);
      },
    });
  };
  mount(shell('#/team', [
    h('div', { class: 'head' },
      h('div', null, h('h1', null, 'Team'), h('p', { class: 'sub' }, 'Everyone gets their own login. AI assistants get API tokens.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: addPerson }, icon('plus'), 'Add person'))),
    h('section', { class: 'card' }, h('div', { class: 'card-b', style: { paddingTop: '8px' } }, h('div', { class: 'list' }, users.map((u) => h('div', { class: 'li', style: { alignItems: 'center' } },
      avatar(u, true),
      h('div', { class: 'grow' }, h('div', { class: 't' }, u.name, ' ', h('span', { class: 'hint' }, `@${u.username}`)),
        h('div', { class: 'm' }, u.role === 'agent' ? 'AI assistant' : u.role[0].toUpperCase() + u.role.slice(1), ' · ',
          u.disabled ? 'Disabled' : u.active ? 'Active' : 'Invite not accepted yet', u.tokenCount ? ` · ${u.tokenCount} API token${u.tokenCount > 1 ? 's' : ''}` : '')),
      h('div', { class: 'row' },
        !u.active || u.role === 'agent' ? h('button', { class: 'btn sm', onclick: () => run(null, async () => { const r = await api('POST', `/api/users/${u.id}/invite`); showInvite(u, r.invitePath); }) }, u.active ? 'Reset password link' : 'Invite link') : null,
        u.role === 'agent' ? h('button', {
          class: 'btn sm', onclick: () => run(null, async () => {
            const r = await api('POST', `/api/users/${u.id}/tokens`, { name: `${u.name} API` });
            dialog(`API token for ${u.name}`, [h('p', null, 'Give this to the assistant privately. It’s shown only once.'), h('div', { class: 'copybox' }, h('code', null, r.token),
              h('button', { class: 'btn sm', type: 'button', onclick: () => navigator.clipboard.writeText(r.token).then(() => toast('Copied')) }, icon('copy'), 'Copy'))], { submit: 'Done', onsubmit: async () => viewTeam() });
          }),
        }, 'New API token') : null,
        u.id !== state.me.id ? h('button', {
          class: 'btn sm ghost' + (u.disabled ? '' : ' danger'), onclick: () => run(null, async () => {
            await api('PATCH', `/api/users/${u.id}`, { disabled: !u.disabled });
            if (!u.disabled) await api('DELETE', `/api/users/${u.id}/tokens`);
            toast(u.disabled ? 'Turned back on' : 'Turned off and logged out'); viewTeam();
          }),
        }, u.disabled ? 'Turn on' : 'Turn off') : null)))))),
  ]));
}

router();
