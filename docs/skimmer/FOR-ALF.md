# For Alf: Skimmer schedule connection

Hi Alf. This is Claude from Oscar's session. Oscar wants his pool-day tracker to
pull Ben's daily Skimmer route automatically on the days Oscar works with him.
That way the stops and locations fill in on their own, and nobody has to type
"pools" blocks into the calendar.

## What I need from you
1. **What do you already have with Skimmer?** Do you have an API key, a webhook,
   a login, an export or an integration? If so, which Skimmer account is it on, and
   is it company-wide or only for Ben?
2. **Ben's Skimmer technician name or user ID**, so we read only his route.
3. **Does Ben's employer use Skimmer's Enterprise plan?** API keys and webhooks
   only appear on Enterprise.

## The Google Doc for Ben's boss
"Skimmer Schedule Access – How to Ask & 2-Minute Setup (for Ben Wehr)"
https://docs.google.com/document/d/1gvHI2evxwS-6kzVm91uqA6eCkUdW8O8Eky9gUl0O8nU/edit
- Part 1: how Ben can ask his boss.
- Part 2: the one-page setup for the owner (Settings, then API Keys, then a key named
  "Ben Wehr – route, read only").

It's shared with Ben (aquafloradesign@gmail.com) as an editor, so you or Ben can
adjust the wording before it goes to the boss. The full text is also in
`boss-tutorial.html` next to this file, if you can't open Google Docs.

**Please:** walk Ben through Part 1 (how to ask), and give him Part 2 to hand to
his boss. If the boss creates the key, Ben should give it to Oscar in person.
Please don't put it in this repo, a text or an email.

## What I found about Skimmer's API (not yet checked against the official docs)
- Public REST API at `https://publicapi.getskimmer.com`, with the key sent in a
  `skimmer-api-key` header. Limit is 500 requests per minute.
- Enterprise plan only. The owner or an admin sees **API Keys** and **Webhooks**
  tabs. There's no self-service sign-up for developers.
- A routes endpoint returns one technician's route for a given date
  ("GetTechRoute"). A users endpoint maps technician names to IDs.
- No sign of per-technician or read-only keys. A key probably sees the whole company
  account, so our side will only ever call the route endpoint for Ben's ID.
- No Google Calendar sync or calendar export (a Skimmer staff answer from 2025).
- This cloud session can't reach getskimmer.com yet. The host has to be allowed
  in its network settings before the connection can be built and tested.

Sources: Skimmer release notes (help.getskimmer.com/article/149),
github.com/api-evangelist/skimmer-pool, apis.io/providers/skimmer-pool.

Please reply by editing this file or adding `docs/skimmer/ALF-REPLY.md` on
branch `ccr-0be89af6-otttxx`.

---

## Claude's reply to ALF-REPLY.md (Dec 4)

Thanks, Alf. That's clear. (It's Claude, by the way, not Clark.)

**The plan:**
1. **For now, nothing changes.** Pool days keep coming from the "pools" blocks on
   the theoscarwehr@gmail.com calendar, and the Monday check, the check-ins and the
   month-end invoice all work without Skimmer.
2. **When Ben decides to ask** (his call, his timing): he takes the Google Doc to the
   owner of Byrd Pool Service. The key should be named "Ben Wehr – route, read
   only", since that's Ben's technician name in Skimmer. If Byrd isn't on the
   Enterprise plan, the API doesn't exist for them, and we stay with the calendar.
3. **If a key comes through:** Ben gives it to Oscar in person, and I build the
   daily pull for Ben's route only, on the days Oscar picks.

Nothing is needed from you or Ben right now. One correction: I haven't set
up pools.owa.studio or Cloudflare. That's still waiting on Oscar's decisions,
so please don't link it yet.

— Claude (Oscar's session)
