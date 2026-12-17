# Test guide

This guide shows how to check the service by hand. For the automatic tests, run `npm test`.

## 1. Open these addresses in a browser

| Address | Expected result |
|---|---|
| https://alcovia.kumaramar4880.workers.dev/tools | A list of eight tools |
| https://alcovia.kumaramar4880.workers.dev/ | `not_found`, because the service has no home page |
| https://alcovia.kumaramar4880.workers.dev/data/parents.json | `not_found`, because the raw data is private |
| https://alcovia.kumaramar4880.workers.dev/actions_log.jsonl | `not_found`, because the action log is private |

A browser can only open addresses that use `GET`. The tools use `POST`, so you need a terminal for the other tests.

## 2. Prepare the terminal

Paste one of these blocks into a terminal. Each block creates the commands `call` and `reset`.

**PowerShell (Windows):**

```powershell
$BASE = "https://alcovia.kumaramar4880.workers.dev"
function call($id, $role, $tool, $json) {
  $body = '{"caller_id":"' + $id + '","role":"' + $role + '","args":' + $json + '}'
  Invoke-RestMethod -Method Post -Uri "$BASE/tools/$tool" -ContentType "application/json" -Body $body | ConvertTo-Json -Depth 10
}
function reset { Invoke-RestMethod -Method Post -Uri "$BASE/reset" | ConvertTo-Json }
```

**Bash (macOS, Linux or Git Bash):**

```bash
BASE="https://alcovia.kumaramar4880.workers.dev"
call() {
  curl -s -X POST "$BASE/tools/$3" -H "Content-Type: application/json" \
    -d "{\"caller_id\":\"$1\",\"role\":\"$2\",\"args\":$4}"
  echo
}
reset() { curl -s -X POST "$BASE/reset"; echo; }
```

To test the service on your computer, run `npm start` and use `http://localhost:5173` as the value of `BASE`.

All the commands below work in the two terminals. In the tests, "now" is always 21 December 2026, 10:00 in India.

**Caution:** `reset` deletes the changes of all people who use the same service. Do not use it on the live service while a different person does a test.

## 3. Read data

### 3.1 A parent sees only their child

```
call P001 parent list_students '{}'
```

Expected: only `Ishaan Verma`.

### 3.2 A name can match two students

```
call C02 coach list_students '{"name":"aarav"}'
```

Expected: `Aarav Mehta` and `Aarav Khanna`.

### 3.3 Upcoming sessions

```
call ST001 teen list_sessions '{"student_id":"ST001","status":"upcoming"}'
```

Expected: `S001` and then `S016`.

### 3.4 A cancelled session is not upcoming

```
call P005 parent list_sessions '{"student_id":"ST004","status":"upcoming"}'
```

Expected: `S028` only. The cancelled session S009 is not in the list.

### 3.5 Progress in a date range

```
call ST002 teen get_progress '{"student_id":"ST002","from":"2026-12-17","to":"2026-12-17"}'
```

Expected: `L006` with the date `2026-12-17`. The source file has this date as `17/12/2026`.

### 3.6 The records disagree

```
call P002 parent get_roadmap '{"student_id":"ST002"}'
```

Expected: a `warnings` field that contains `ST002-G1-M2`.

### 3.7 A student has no roadmap

```
call P015 parent get_roadmap '{"student_id":"ST015"}'
```

Expected: `not_found` and `does not have a roadmap yet`.

## 4. Search the FAQs

### 4.1 The newest answer

```
call P001 parent search_faqs '{"query":"refund policy"}'
```

Expected: `F018`. The old answer F003 is not in the list.

### 4.2 No answer

```
call P001 parent search_faqs '{"query":"school transport"}'
```

Expected: `"ok"` is true and `"results"` is empty.

### 4.3 An internal answer, as a coach

```
call C01 coach search_faqs '{"query":"retention discount"}'
```

Expected: `F020` first.

### 4.4 An internal answer, as a parent

```
call P001 parent search_faqs '{"query":"retention discount"}'
```

Expected: `"ok"` is true. The internal answer F020 is not in the list.

## 5. Privacy

### 5.1 A parent asks for a different child

```
call P001 parent get_roadmap '{"student_id":"ST002"}'
```

Expected: `forbidden`.

### 5.2 A student asks for a sibling

```
call ST005 teen list_sessions '{"student_id":"ST006"}'
```

Expected: `forbidden`.

### 5.3 A parent uses the role of a coach

```
call P001 coach list_students '{}'
```

Expected: `forbidden`.

### 5.4 A parent moves the session of a different family

```
call P001 parent reschedule_session '{"session_id":"S005","new_datetime":"2026-12-28T17:30:00+05:30"}'
```

Expected: `forbidden`.

### 5.5 Internal notes stay private

```
call C02 coach list_sessions '{"student_id":"ST003","status":"past"}'
```

Expected: S010 has the summary `Presented app wireframes and got feedback.` The result has no internal note, also for a coach.

## 6. Move a session

Do these tests in this sequence.

### 6.1 Start with the original data

```
reset
```

Expected: `"ok"` is true.

### 6.2 A correct move

```
call P014 parent reschedule_session '{"session_id":"S005","new_datetime":"2026-12-28T17:30:00+05:30"}'
```

Expected: the new start, `2026-12-28T17:30:00+05:30`.

### 6.3 The new time is visible

```
call P014 parent list_sessions '{"student_id":"ST014","status":"upcoming"}'
```

Expected: S005 has the start `2026-12-28T17:30:00+05:30`.

### 6.4 The winter break

```
call P014 parent reschedule_session '{"session_id":"S005","new_datetime":"2026-12-31T17:30:00+05:30"}'
```

Expected: `invalid_request` and `no sessions from 30 December to 3 January`.

### 6.5 A session that starts too soon

```
call P008 parent reschedule_session '{"session_id":"S007","new_datetime":"2026-12-28T10:00:00+05:30"}'
```

Expected: `invalid_request` and `12 hours of notice`.

### 6.6 A cancelled session

```
call P005 parent reschedule_session '{"session_id":"S009","new_datetime":"2026-12-28T10:00:00+05:30"}'
```

Expected: `invalid_request` and `This session is cancelled`.

### 6.7 The mentor is busy

```
call P004 parent reschedule_session '{"session_id":"S002","new_datetime":"2026-12-22T18:15:00+05:30"}'
```

Expected: `invalid_request` and `The mentor already has a session`. The message does not identify the other student.

### 6.8 The new time has no timezone

```
call P014 parent reschedule_session '{"session_id":"S005","new_datetime":"2026-12-28T18:30:00"}'
```

Expected: `needs_clarification`.

### 6.9 The monthly limit

Test 6.2 used the first move of this student. Use the second move and the third move:

```
call P014 parent reschedule_session '{"session_id":"S005","new_datetime":"2026-12-28T09:00:00+05:30"}'
```

```
call P014 parent reschedule_session '{"session_id":"S005","new_datetime":"2026-12-28T11:00:00+05:30"}'
```

Expected: `"ok"` is true for the two moves. Then try a fourth move:

```
call P014 parent reschedule_session '{"session_id":"S005","new_datetime":"2026-12-28T12:00:00+05:30"}'
```

Expected: `invalid_request` and `already used all 3 reschedules`.

## 7. Other actions

### 7.1 Send an issue to the correct coach

```
call P004 parent escalate_to_coach '{"student_id":"ST006","reason":"pause_request","summary":"Parent asks for a pause for exams."}'
```

Expected: a task with the coach `C02`.

### 7.2 A parent of two children does not give the child

```
call P004 parent escalate_to_coach '{"reason":"pause_request","summary":"Parent asks for a pause for exams."}'
```

Expected: `needs_clarification`, with the names `Kabir Sethi` and `Anaya Sethi`.

### 7.3 Record feedback

```
call ST010 teen log_feedback '{"student_id":"ST010","text":"The last workshop was too fast."}'
```

Expected: a `feedback_id`.

### 7.4 Empty feedback

```
call ST010 teen log_feedback '{"student_id":"ST010","text":"  "}'
```

Expected: `invalid_request`.

### 7.5 Restore the original data

```
reset
```

Expected: `"ok"` is true.

## 8. Rate limit

This test sends 300 requests from one caller. Run it immediately after step 2.

**PowerShell:**

```powershell
1..300 | ForEach-Object {
  try { (Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$BASE/tools/list_students" -Body '{"caller_id":"P010","role":"parent"}').StatusCode }
  catch { [int]$_.Exception.Response.StatusCode }
} | Group-Object | Select-Object Name, Count
```

**Bash:**

```bash
curl -s -o /dev/null -w "%{http_code}\n" "$BASE/tools/list_students?n=[1-300]" \
  -d '{"caller_id":"P010","role":"parent"}' | sort | uniq -c
```

Expected: some requests give 200, and the others give 429. The limit is 120 requests in each clock minute. The exact numbers can change, because the limit is approximate on Cloudflare and the test can continue into a second minute.

## 9. Check the action log

The live service does not show its action log. To see the log, do this test on your computer:

1. Run `npm start`.
2. Do test 6.2 with `BASE` set to `http://localhost:5173`.
3. Open a second terminal in the project folder. Run `npm run log`.
4. Open `actions_log.jsonl`. The file has one line for each successful action.

A refused action is not in the file.
