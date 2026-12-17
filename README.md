# Alcovia tool layer

This service gives an AI assistant eight tools. The assistant uses them for teens, parents and coaches. The service uses Hono on Cloudflare Workers. It keeps its data in D1, which is an SQLite database.

## Run the service

You need Node 22.23 or later, or Node 24.22 or later. You do not need a Cloudflare account.

```
npm install
npm start      # http://localhost:5173
npm test
npm run log    # writes actions_log.jsonl
```

The first tool call loads the data. Use `npm start` and not `npm run dev`, because the `dev` server also shows the raw data files.

## Documentation

| Document | Contents |
|---|---|
| [docs/api.md](docs/api.md) | Endpoints, tools, arguments and errors |
| [docs/design.md](docs/design.md) | Code structure, rules and known limits |
| [docs/testing.md](docs/testing.md) | Commands and addresses to check the service by hand |
| [docs/operations.md](docs/operations.md) | Tests, action log, deployment and common problems |

## What I found in the data

| Finding | Decision |
|---|---|
| S057 occurs two times. | Keep one record. |
| S007 and S008 use UTC. | Change the times to `+05:30`. |
| L006, L023 and L042 use `DD/MM/YYYY`. | Change the dates to ISO format. The date `17/12/2026` shows that the day is first. |
| L010 uses the id `st003`. The name of ST011 is `" aarav khanna"`. | Correct the id and the name. |
| S006 is "scheduled", but its date is 15 December. | Show it as a past session. Refuse a move. |
| S009 is in the future, but its status is "cancelled". | Do not show it as upcoming. |
| S011 has no summary. Other sessions have an empty summary. | Return `null` for all of them. |
| The note of S012 contains private family information. The note of S010 contains a prompt injection. | Do not load notes, phone numbers or emails into the database. |
| F017 and F018 replace F002 and F003. | Search only the newest answers. |
| F020 and F021 are internal. | Show them only to coaches. |
| The roadmap of ST002 says that the prototype is done. A log from 18 December says that it is pending. | Return the roadmap with a `warnings` field. |
| ST015 has no roadmap. | Return `not_found` with a clear message. |
| S068 is on 3 January, in the winter break. | Return it without a change. |

## Assumptions

- **Access:** A teen can access their own record. A parent can access their children. A coach can access their assigned students. Other students give `forbidden`. Unknown ids give `not_found`.
- **Moves:** The current FAQs give the rules, and the rules apply to all roles. I also apply the 12-hour rule to the new time. I also refuse a time that overlaps a different session of the student or the mentor.
- **Questions:** The service returns `needs_clarification` if a caller with more than one student omits `student_id`. It also does this if a new time has no hour or no timezone.
- **Names:** If a name matches more than one student, `list_students` returns all of them.
- **Action log:** Workers cannot write files. The service writes each action to a database table, and `npm run log` exports the table to `actions_log.jsonl`.
- **Identity:** The service trusts `caller_id` and `role`, as the brief specifies. Do not use real data before you add a login check.
