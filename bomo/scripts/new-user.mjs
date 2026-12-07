// Create a Bomo user and print a one-time invite link.
//   node scripts/new-user.mjs --username oscar --name Oscar --role admin [--remote] [--color #0f766e]
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomToken, sha256, newId } from '../src/lib/crypto.js';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean)
  .map((a) => { const [k, ...v] = a.trim().split(' '); return [k, v.join(' ') || true]; }));
const username = String(args.username || '').toLowerCase();
if (!/^[a-z0-9._-]{2,32}$/.test(username) || !args.name) {
  console.error('Usage: --username <name> --name "<Display Name>" [--role admin|member|agent] [--remote]');
  process.exit(1);
}
const role = args.role || 'member';
const color = args.color || (role === 'admin' ? '#0f766e' : role === 'agent' ? '#7c3aed' : '#2563eb');
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const id = newId('usr_'), token = randomToken();
const now = new Date().toISOString(), expires = new Date(Date.now() + 7 * 864e5).toISOString();
const sql = `INSERT INTO users (id, username, name, role, color, ics_token, created_at)
  VALUES (${q(id)}, ${q(username)}, ${q(args.name)}, ${q(role)}, ${q(color)}, ${q(randomToken())}, ${q(now)});
INSERT INTO invites (token_hash, user_id, expires_at) VALUES (${q(await sha256(token))}, ${q(id)}, ${q(expires)});`;
const file = join(mkdtempSync(join(tmpdir(), 'bomo-')), 'user.sql');
writeFileSync(file, sql);
execFileSync('npx', ['wrangler', 'd1', 'execute', 'bomo', args.remote ? '--remote' : '--local', `--file=${file}`, '--yes'], { stdio: ['ignore', 'ignore', 'inherit'] });
const origin = args.origin || (args.remote ? 'https://bomo.owa.studio' : 'http://localhost:8787');
console.log(`${args.name} (@${username}, ${role}) invite link, valid 7 days:\n${origin}/#/invite/${token}`);
