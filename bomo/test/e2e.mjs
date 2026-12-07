// End-to-end check against a running Bomo (default http://localhost:8787).
//   node test/e2e.mjs <invite-url> [screenshot-dir]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); // uses the globally installed Playwright
import assert from 'node:assert/strict';

const invite = process.argv[2];
const shots = process.argv[3] || '.';
const base = new URL(invite).origin;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(e.message));
const step = (s) => console.log('✓', s);

// 1. accept invite
await page.goto(invite);
await page.getByText('Set up your account').waitFor();
await page.locator('input[type=password]').nth(0).fill('pool-time-2026!');
await page.locator('input[type=password]').nth(1).fill('pool-time-2026!');
await page.getByRole('button', { name: 'Set password and enter' }).click();
await page.getByText(/Good (morning|afternoon|evening), Oscar/).waitFor();
step('invite accepted, logged in');

// 2. project
await page.getByRole('button', { name: 'Project' }).click();
await page.locator('dialog input.i').first().fill('Pool Cleaning');
await page.locator('dialog textarea').fill('Oscar works with Dad on pool days. Hours tracked for the monthly invoice.');
await page.getByRole('button', { name: 'Create project' }).click();
await page.locator('h1', { hasText: 'Pool Cleaning' }).waitFor();
step('project created');

// 3. tasks
const quick = page.getByPlaceholder('+ Add a task and press Enter');
await quick.fill('Ask Byrd about Skimmer API access');
await quick.press('Enter');
await page.locator('.task', { hasText: 'Skimmer' }).click();
await page.locator('dialog select').nth(1).selectOption({ label: 'Oscar' });
await page.locator('dialog input[type=date]').fill('2026-12-20');
await page.locator('dialog select').nth(0).selectOption('doing');
await page.getByRole('button', { name: 'Save' }).click();
await page.locator('.col', { hasText: 'Doing' }).locator('.task', { hasText: 'Skimmer' }).waitFor();
step('task added, assigned and moved to Doing');

// 4. note
await page.getByPlaceholder(/Write an update/).fill('Alf: can you check Ben’s route for Thursday?');
await page.getByRole('button', { name: 'Post' }).click();
await page.locator('.note-body', { hasText: 'Thursday' }).waitFor();
step('note posted');

// 5. event
await page.getByRole('button', { name: 'Event' }).click();
await page.locator('dialog input.i').first().fill('Pools with Dad');
const start = new Date(Date.now() + 2 * 864e5); start.setHours(8, 0, 0, 0);
const pad = (n) => String(n).padStart(2, '0');
const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
await page.locator('dialog input[type=datetime-local]').nth(0).fill(local(start));
await page.locator('dialog input[type=datetime-local]').nth(0).dispatchEvent('change');
await page.locator('dialog input[type=datetime-local]').nth(1).fill(local(new Date(start.getTime() + 7 * 3600e3)));
await page.getByPlaceholder('Address or link').fill('Maple Ct, Tulsa');
await page.locator('dialog label.check', { hasText: 'Oscar' }).locator('input').check();
await page.getByRole('button', { name: 'Save' }).click();
await page.locator('.card', { hasText: 'Coming up' }).getByText('Pools with Dad').waitFor();
await page.screenshot({ path: `${shots}/project.png`, fullPage: true });
step('event scheduled on the project');

// 6. schedule
await page.getByRole('link', { name: 'Schedule' }).first().click();
await page.locator('.cal').waitFor();
await page.locator('.ev', { hasText: 'Pools with Dad' }).first().waitFor();
await page.screenshot({ path: `${shots}/schedule.png`, fullPage: true });
step('event visible on the month calendar');

// 7. calendar feed
await page.getByRole('link', { name: 'Settings' }).first().click();
const feedUrl = await page.locator('.copybox code').first().textContent();
assert.match(feedUrl, /\/ics\/[A-Za-z0-9_-]+\.ics$/);
const gHref = await page.getByRole('link', { name: 'Add to Google Calendar' }).getAttribute('href');
assert.match(gHref, /^https:\/\/calendar\.google\.com\/calendar\/r\?cid=webcal%3A%2F%2F/);
const ics = await (await page.request.get(base + new URL(feedUrl).pathname)).text();
assert.match(ics, /SUMMARY:Pools with Dad · Pool Cleaning/);
assert.match(ics, /SUMMARY:Due: Ask Byrd about Skimmer API access/);
await page.screenshot({ path: `${shots}/settings.png`, fullPage: true });
step('calendar feed + Google subscribe link work');

// 8. team: invite Ben, add Alf + API token
await page.getByRole('link', { name: 'Team' }).first().click();
await page.getByRole('button', { name: 'Add person' }).click();
await page.locator('dialog input.i').nth(0).fill('Ben');
await page.getByRole('button', { name: 'Create invite' }).click();
const benLink = await page.locator('dialog .copybox code').textContent();
assert.match(benLink, /#\/invite\/[A-Za-z0-9_-]{40,}/);
await page.getByRole('button', { name: 'Done' }).click();
await page.getByRole('button', { name: 'Add person' }).click();
await page.locator('dialog input.i').nth(0).fill('Alf');
await page.locator('dialog select').nth(0).selectOption('agent');
await page.getByRole('button', { name: 'Create invite' }).click();
await page.getByRole('button', { name: 'Done' }).click();
await page.locator('.li', { hasText: 'Alf' }).getByRole('button', { name: 'New API token' }).click();
const alfToken = await page.locator('dialog .copybox code').textContent();
await page.getByRole('button', { name: 'Done' }).click();
await page.screenshot({ path: `${shots}/team.png`, fullPage: true });
step('Ben invited, Alf added with an API token');

// 9. Alf uses the API
const auth = { Authorization: `Bearer ${alfToken}` };
const projects = await (await page.request.get(`${base}/api/projects`, { headers: auth })).json();
const pid = projects.projects[0].id;
let r = await page.request.post(`${base}/api/projects/${pid}/notes`, { headers: { ...auth, 'Content-Type': 'application/json' }, data: { body: 'Alf here: Thursday route has 9 stops.' } });
assert.equal(r.status(), 201);
r = await page.request.post(`${base}/api/projects/${pid}/tasks`, { headers: { ...auth, 'Content-Type': 'application/json' }, data: { title: 'Bring the long pole' } });
assert.equal(r.status(), 201);
r = await page.request.get(`${base}/api/users`, { headers: auth });
assert.equal(r.status(), 403, 'agent must not manage users');
step('Alf can read/write projects with its token, but not manage people');

// 10. security checks
r = await page.request.post(`${base}/api/projects`, { headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, data: { name: 'x' } });
assert.equal(r.status(), 403, 'cross-site write must be blocked');
r = await page.request.get(`${base}/api/projects`, { headers: { Authorization: 'Bearer bomo_nope' } });
assert.equal(r.status(), 401);
r = await page.request.get(`${base}/ics/not-a-real-token-123456789.ics`);
assert.equal(r.status(), 404);
step('cross-site write blocked, bad token refused, unknown feed 404');

// 11. logout / login
await page.getByRole('button', { name: 'Log out' }).click();
await page.getByText('Welcome back').waitFor();
await page.locator('input[name=username]').fill('oscar');
await page.locator('input[name=password]').fill('wrong-password-1');
await page.getByRole('button', { name: 'Log in' }).click();
await page.getByText('Wrong username or password').waitFor();
await page.screenshot({ path: `${shots}/login.png` });
await page.locator('input[name=password]').fill('pool-time-2026!');
await page.getByRole('button', { name: 'Log in' }).click();
await page.getByText(/Good (morning|afternoon|evening), Oscar/).waitFor();
await page.locator('.note-body', { hasText: '9 stops' }).first().waitFor();
await page.screenshot({ path: `${shots}/home.png`, fullPage: true });
step('logout, wrong password rejected, login works; Alf’s note on Home');

// 12. phone
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
await phone.context().addCookies(await page.context().cookies());
await phone.goto(`${base}/#/schedule`);
await phone.locator('.cal').waitFor();
await phone.screenshot({ path: `${shots}/phone-schedule.png`, fullPage: true });
step('phone layout renders');

await browser.close();
const real = problems.filter((p) => !/401|Please log in|Failed to load resource/.test(p));
if (real.length) { console.error('Console errors:', real); process.exit(1); }
console.log('ALL PASSED');
