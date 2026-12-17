# Design

## Code structure

| File | Function |
|---|---|
| `src/index.ts` | Receives requests, applies the request limits and sends responses |
| `src/access.ts` | Decides who can access each student, session and FAQ |
| `src/tools.ts` | Defines the description, the arguments and the function of each tool |
| `src/reschedule.ts` | Contains all the rules for a move |
| `src/faq.ts` | Finds the FAQs that match a question |
| `src/seed.ts` | Corrects the data and loads it into the database |
| `src/time.ts` | Changes and checks dates and times |
| `src/errors.ts` | Defines the error codes |

`GET /tools` uses the same definitions that check the arguments. Thus the schemas always agree with the code.

## How the service handles a tool call

1. The service refuses a request that is larger than 16 KB.
2. It finds the tool and checks the request body.
3. It applies the rate limit of the caller.
4. It gets the list of students that the caller can access. If the list is empty, it refuses the call.
5. It checks the arguments.
6. The tool makes sure that the student or session belongs to that list.
7. The tool reads the data or does the action.

The service checks the caller before it checks the arguments. Thus an unknown caller gets no information about the arguments.

## Privacy

- The access rules are in one file, `src/access.ts`.
- The database does not contain phone numbers, emails, internal notes, mentor ids or log authors. A tool cannot return data that the database does not contain.
- If a mentor is busy, the message does not identify the other student.
- The action log has no endpoint, because it contains family information.

## Data

"Now" is the time in `data/meta.json`. The service does not use the system clock.

`src/seed.ts` corrects the data one time, when it loads. If the database is empty, the first tool call loads the data. `POST /reset` deletes all rows and loads the data again in one transaction.

| Table | Contents |
|---|---|
| `students`, `student_parents` | Students, their coach and their parents |
| `roadmaps` | Goals and milestones, as JSON |
| `sessions` | Sessions, with start times in `+05:30` |
| `progress_logs` | Progress entries, with ISO dates |
| `faqs` | The newest answer to each question |
| `actions` | The action log |
| `meta` | The value of "now" |

## Rules for a move

The service checks these rules in this sequence:

1. The session has the status `scheduled`.
2. The session did not start.
3. The current start is 12 hours or more from now (F017).
4. The new start is 12 hours or more from now.
5. The new start is different from the current start.
6. The session is not in the winter break, from 30 December to 3 January (F016).
7. The student had fewer than 3 moves in this calendar month (F017).
8. The new time does not overlap a different session of the student or the mentor.

A cancelled session does not cause an overlap. One session can start at the moment when a different session ends.

The data does not give opening hours. Thus the service does not refuse an unusual hour.

### Two requests at the same time

Two requests can pass the checks at the same moment. To prevent an error, the database update checks rules 1, 7 and 8 again. It also makes sure that the session did not move after the first check.

The update and the log entry are in one transaction. The service writes the log entry only if the session moved.

## FAQ search

The search compares the words in the question with the words in each FAQ.

- Common words, such as "the", do not count.
- Rare words count more than frequent words.
- A word in the FAQ question counts more than a word in the FAQ answer.
- A short list connects words with the same meaning, such as "postpone" and "reschedule".

An FAQ must match half of the question or more, by weight. If no FAQ does, the result is empty. Thus an unusual question can get no result, but it does not get an incorrect guess.

If the best match is an internal FAQ and the caller is not a coach, the result is also empty.

## Request limits

Each caller can send 120 requests in each clock minute. `POST /reset` has the same limit for each IP address. A blocked request gets HTTP status 429 and does not change data.

The limit for tools uses the caller and not the IP address. All families use the servers of the assistant, so one IP address can have many callers.

## Known limits

- **No login check.** The service trusts `caller_id` and `role`, as the brief specifies. Any person who can send a request can use the id of a different person. `POST /reset` is also open.
- **The rate limit is approximate on Cloudflare.** Each Cloudflare location has its own count. In a test on the live service, one connection stopped at 120 requests. Ten parallel connections sent approximately 590 requests before the first refusal.
- **A new caller id gets a new count.** The service refuses unknown ids, but each refusal uses one database query.
- **The code contains the raw data.** `POST /reset` needs it. No endpoint returns it, but a person with access to the Worker code can read it.
- **A past session can have the status "scheduled".** The service returns the recorded status and does not guess the correct one.
