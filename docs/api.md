# API reference

## Endpoints

| Endpoint | Result |
|---|---|
| `POST /tools/<tool_name>` | Runs one tool |
| `GET /tools` | Returns the name, description and argument schema of each tool |
| `POST /reset` | Restores the original data and clears the action log |

## Request

Send a JSON body to `POST /tools/<tool_name>`.

```json
{
  "caller_id": "P012",
  "role": "parent",
  "args": { "student_id": "ST012", "status": "upcoming" }
}
```

| Field | Required | Value |
|---|---|---|
| `caller_id` | Yes | The id of the person, for example `ST001`, `P001` or `C01` |
| `role` | Yes | `teen`, `parent` or `coach` |
| `args` | No | The arguments of the tool. The default is an empty object. |

The role must match the id. For example, `P001` with the role `coach` gives `forbidden`.

The service refuses an argument that the tool does not define. The maximum size of a request is 16 KB.

## Response

A successful call returns `data`:

```json
{ "ok": true, "data": { "students": [] } }
```

A refused call returns `error`:

```json
{ "ok": false, "error": { "code": "forbidden", "message": "This caller cannot access that student." } }
```

## Errors

| Code | HTTP status | Meaning | What to do |
|---|---|---|---|
| `forbidden` | 200 | The caller cannot access this student or session, or the caller id does not match the role. | Do not try again. |
| `not_found` | 200 | The id or the tool does not exist, or the student has no roadmap. | Read the message. |
| `invalid_request` | 200 | An argument is not valid, or a rule prevents the action. | Read the message. Tell the person the reason. |
| `needs_clarification` | 200 | The request can have more than one meaning. | Ask the person. |
| `rate_limited` | 429 | The caller sent too many requests. | Wait one minute. |
| `internal_error` | 500 | The service failed. | Try again later. |

An unknown endpoint gives `not_found` with HTTP status 404.

The brief defines the first four codes. It does not define an HTTP status. A refusal is a normal result, so its status is 200.

## Tools that read data

### `list_students`

This tool returns the students that the caller can act for.

| Argument | Required | Value |
|---|---|---|
| `name` | No | First name, surname or both. Letter case is not important. |

- Each word must match the start of a name. For example, `aar` matches "Aarav".
- If more than one student matches, the result contains all of them.
- If no student matches, the list is empty.

### `get_roadmap`

This tool returns the goals and milestones of one student.

| Argument | Required | Value |
|---|---|---|
| `student_id` | Yes | For example `ST012` |

The result has a `warnings` field only when a later progress entry disagrees with a "done" milestone. In the supplied data, this occurs only for ST002.

### `list_sessions`

This tool returns the sessions of one student. The earliest session is first.

| Argument | Required | Value |
|---|---|---|
| `student_id` | Yes | For example `ST012` |
| `status` | No | `upcoming` or `past` |

- `upcoming` contains scheduled sessions that start after "now".
- `past` contains sessions that started at or before "now".
- Without `status`, the result contains all sessions. This includes cancelled sessions.

### `get_progress`

This tool returns the progress entries of one student. The earliest entry is first.

| Argument | Required | Value |
|---|---|---|
| `student_id` | Yes | For example `ST012` |
| `from` | No | The first day, as `YYYY-MM-DD` |
| `to` | No | The last day, as `YYYY-MM-DD` |

The range includes the two limits. If `from` is after `to`, the result is `invalid_request`.

### `search_faqs`

This tool returns the FAQs that answer a question. The best match is first.

| Argument | Required | Value |
|---|---|---|
| `query` | Yes | The question in a few common words |

If no FAQ is a good match, the list is empty. Only coaches receive internal FAQs.

## Tools that do an action

The service writes each successful action to the action log. It does not log a refused action. It does not send a message to a person.

### `reschedule_session`

This tool moves one session to a new time.

| Argument | Required | Value |
|---|---|---|
| `session_id` | Yes | For example `S005` |
| `new_datetime` | Yes | ISO 8601 with a timezone, for example `2026-12-28T17:30:00+05:30` |

The [design document](design.md#rules-for-a-move) lists the rules. A time without an hour or a timezone gives `needs_clarification`.

### `escalate_to_coach`

This tool creates a task for the coach of one student. The service selects the coach.

| Argument | Required | Value |
|---|---|---|
| `student_id` | Yes | For example `ST009` |
| `reason` | Yes | A short label, for example `mentor_change` |
| `summary` | Yes | The facts that the coach needs |

### `log_feedback`

This tool records feedback or a complaint.

| Argument | Required | Value |
|---|---|---|
| `student_id` | Yes | For example `ST010` |
| `text` | Yes | The exact words of the person |

## Example

```
curl -X POST http://localhost:5173/tools/list_sessions \
  -H "Content-Type: application/json" \
  -d '{"caller_id":"P012","role":"parent","args":{"student_id":"ST012","status":"upcoming"}}'
```

The file `data/sample_calls.json` has one example for each tool.
