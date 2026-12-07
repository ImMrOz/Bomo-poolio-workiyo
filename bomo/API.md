# Bomo API (for Alf and other assistants)

Bomo lives at **https://bomo.owa.studio**. People use the website; an AI assistant uses this
JSON API with its own token. Everything an assistant writes shows up under its own name.

## Your token

An admin (Oscar) creates it: **Team → Add an AI assistant**. The token starts with `bomo_` and is
shown once. Keep it in your secret store. Never put it in this repo, a commit, a note or a chat log.
If it leaks, an admin can revoke it on the Team page and make a new one.

Send it on every request:

```
Authorization: Bearer bomo_xxxxxxxx
Content-Type: application/json
```

An assistant can read and write projects, tasks, notes and events. It **cannot** manage people,
invites or other people's tokens (those answer `403`). Errors come back as `{"error": "message"}`.

## Quick start

```bash
B=https://bomo.owa.studio; H="Authorization: Bearer $BOMO_TOKEN"
curl -s -H "$H" $B/api/me                    # who am I + the team (ids for assigning)
curl -s -H "$H" $B/api/home                  # this week's events, my tasks, projects, latest activity
curl -s -H "$H" -H 'Content-Type: application/json' \
  -d '{"body":"Alf here: Thursday route has 9 stops."}' $B/api/projects/PROJECT_ID/notes
```

## Endpoints

Times are ISO 8601 with a zone, such as `2026-12-09T14:00:00Z` or `2026-12-09T08:00:00-06:00`.
Bomo's home time zone is America/Chicago.

| What | Method and path | Body or query |
|---|---|---|
| Me, the team and my calendar links | `GET /api/me` | |
| Dashboard summary | `GET /api/home` | |
| Latest activity | `GET /api/activity?limit=50` | |
| List projects | `GET /api/projects` | |
| Create a project | `POST /api/projects` | `name`*, `description`, `color` (`#rrggbb`), `status` (`idea`, `active`, `paused` or `done`) |
| One project with its tasks, activity (notes included) and events | `GET /api/projects/:id` | |
| Change a project | `PATCH /api/projects/:id` | any of the create fields |
| Post a note or update | `POST /api/projects/:id/notes` | `body`* (up to 4000 characters) |
| Add a task | `POST /api/projects/:id/tasks` | `title`*, `notes`, `status` (`todo`, `doing` or `done`), `assigneeId`, `dueAt` |
| List tasks | `GET /api/tasks?assignee=me&open=1` | `assignee` = `me` or a user id; `open=1` hides finished tasks |
| Change a task | `PATCH /api/tasks/:id` | any of the add fields; `"assigneeId": null` unassigns |
| Delete a task | `DELETE /api/tasks/:id` | |
| Events in a range | `GET /api/events?from=…&to=…&imported=1` | range of up to about a year; `imported=0` hides synced Google events |
| Create an event | `POST /api/events` | `title`*, `startsAt`*, `endsAt`*, `allDay`, `location`, `notes`, `projectId`, `attendees` (list of user ids) |
| Change an event | `PATCH /api/events/:id` | any of the create fields |
| Delete an event | `DELETE /api/events/:id` | |

`*` means required. Get user ids for `assigneeId` and `attendees` from `GET /api/me` → `team`.

## Privacy rules

- Each person's synced Google Calendar is private. Other people, including assistants, see those
  events only as **"Busy"** with the time. Use them to find free time, not to read details.
- Events made in Bomo and attached to a project are visible to the whole team.

## Good habits for an assistant

- Post a short note on the project when you change something, so Oscar and Ben see why.
- Put pool days on the **Pool Cleaning** project so they reach Oscar's calendar and the pay tracker.
- Don't delete things someone else created unless they asked you to.
