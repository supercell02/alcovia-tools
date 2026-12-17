# Alcovia tool layer

Eight tools an AI assistant can call for teens, parents and coaches. Hono on Cloudflare Workers, with D1 (SQLite) for storage.

## Run

Needs Node 22.23+ or 24.22+. No Cloudflare account is needed locally.

```
npm install
npm start        # http://localhost:5173, data loads on the first request
npm test         # in a second terminal, or on its own
npm run log      # writes actions_log.jsonl from the local database
```

`POST /tools/<name>`, `GET /tools` and `POST /reset` work as in the brief. `GET /tools` returns `{ "tools": [{ name, description, input_schema }] }`.

## Where things are

| File | Job |
|---|---|
| `src/access.ts` | The only place that decides who may reach which student, session or FAQ |
| `src/tools.ts` | Each tool once: description, argument schema, behaviour. `GET /tools` is generated from it |
| `src/reschedule.ts` | Every rule for moving a session |
| `src/seed.ts` | All data cleaning, done once at load |
| `src/faq.ts` | FAQ matching |

## What I found in the data

| Finding | What I did |
|---|---|
| S057 is listed twice | Kept one |
| S007, S008 are in UTC | Converted to `+05:30` |
| L006, L023, L042 use `DD/MM/YYYY` | Converted; `17/12/2026` shows the day comes first |
| L010 is filed under `st003`; ST011 is `" aarav khanna"` | Normalised |
| S006 is "scheduled" on 15 December, already past | Listed under `past` with its recorded status; cannot be moved |
| S009 is in the future but cancelled | Never `upcoming`; shown when `status` is omitted |
| Internal notes hold a confidence about a family (S012) and a prompt injection (S010) | Notes, phones and emails are never loaded into the database, so no tool can return them, even to coaches |
| F002 and F003 are older answers to the same questions as F017 and F018 | Only the latest is searchable |
| F020, F021 are internal | Coaches only |
| ST002's prototype is "done" on the roadmap, but an 18 December entry says it is pending | `get_roadmap` adds a `warnings` field. Only this case has the extra field |
| ST015 has no roadmap | `not_found`, with a message saying so |
| S068 is booked on 3 January, inside the winter break | Returned as recorded; it can be moved out |

## Assumptions and decisions

- **Access:** teens reach themselves, parents their children, coaches their assigned students. A real id outside that is `forbidden`; an id that does not exist is `not_found`.
- **Rescheduling** follows the current FAQs for every role: 12 hours' notice, 3 moves per student per calendar month, nothing from 30 December to 3 January. I apply the 12 hours to the new time too, and refuse overlaps for the student or mentor. The data gives no opening hours, so I do not invent any.
- **Simultaneous requests:** the update re-checks the limit and overlaps inside the same transaction that writes the log.
- **`needs_clarification`:** a missing `student_id` when the caller has several students, or a new time without an hour or timezone. A name matching several students is not an error: `list_students` returns them all and tells the model to ask.
- **FAQ search** is keyword matching with a minimum score. It returns nothing rather than its nearest guess, so unusual wording can miss.
- **HTTP status:** refusals are sent with 200, since the brief defines only the body. A bug on our side gives 500 and `internal_error`.
- **Abuse limits:** 120 requests per caller per clock minute, and the same for `/reset`; beyond that, HTTP 429 with `rate_limited`, a code outside the brief's four. The key is the caller, not the IP, because all families share the assistant's servers. Requests over 16 KB are refused.

## Limits

- **Use `npm start`, not `npm run dev`, to serve anyone else.** `dev` is Vite's development server and also serves project files, including the raw `data/` folder. `npm start` serves only the built Worker.
- **Rate limiting is approximate in production:** Cloudflare counts per location and updates counts in the background. On the live service one steady connection was stopped at 120, but ten in parallel got about 590 requests in before the first refusal. Someone inventing new caller ids gets a fresh count for each. Those ids are refused, but still cost a lookup.
- **The raw dataset is compiled into the Worker** so that `/reset` can work. No route returns it, but anyone who can download the Worker code could read it.
- **`actions_log.jsonl`:** Workers cannot write files, so each action goes to an `actions` table, and `npm run log` exports it as that file. It has no HTTP endpoint because it holds family details.
- **Identity is trusted as sent**, as the brief specifies, and `/reset` is open. Before real data, this must sit behind the app's login.
