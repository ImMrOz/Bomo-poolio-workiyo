# Bomo

> **Project ended on Dec 14, 2026.** Oscar cancelled it. The Monday pool check and the monthly invoice
> email are turned off, and Bomo (bomo.owa.studio) is offline. Its Cloudflare database `bomo` was kept,
> so it can be restored with `cd bomo && npm run deploy`. Nothing here runs automatically anymore.

The shared dashboard for Oscar, Ben and Alf: projects, tasks, notes and one schedule.
Live at **https://bomo.owa.studio**.

- **Accounts:** invite-only. An admin adds a person on the Team page and sends them the one-time link
  (valid 7 days); they pick their own password. Passwords use PBKDF2 hashing, sessions are HttpOnly cookies,
  and logins are rate-limited.
- **Assistants** such as Alf get an API token instead of a password. See [API.md](API.md).
- **Calendar sync:**
  - **Schedule → "Add Bomo to Google Calendar"** subscribes Google to your private Bomo feed in one click.
  - **Settings → Google Calendar** takes your Google "secret address in iCal format"; after that,
    **"Sync my Google Calendar"** pulls it in, and it also refreshes every 30 minutes on its own.

## Run and deploy

The stack is a Cloudflare Worker with a D1 database. The app in `public/` is bundled into the Worker at build time.

```bash
npm install
npm run migrate:local && npm run dev        # http://localhost:8787
node scripts/new-user.mjs --username oscar --name Oscar --role admin          # local invite
npm test                                    # unit tests
NODE_PATH=$(npm root -g) node test/e2e.mjs <invite-url> <screenshot-dir>      # browser test

# production (needs CLOUDFLARE_API_TOKEN)
npm run migrate:remote && npm run deploy
node scripts/new-user.mjs --username ben --name Ben --remote                  # invite from the command line
```
