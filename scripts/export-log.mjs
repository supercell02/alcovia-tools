// Writes the action log in the local database to actions_log.jsonl, oldest first.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const LOCAL_D1_ID = '00000000-0000-4000-8000-000000000001' // as in cloudflare.config.ts
const COLUMNS = ['at', 'tool', 'caller_id', 'role', 'student_id', 'args', 'result']
const sql = `SELECT ${COLUMNS.join(', ')} FROM actions ORDER BY id`

const output = execSync(`npx cf d1 raw ${LOCAL_D1_ID} --local --sql "${sql}"`, { encoding: 'utf8' })
const [{ results }] = JSON.parse(output)
const lines = results.rows.map((row) => {
  const entry = Object.fromEntries(COLUMNS.map((column, i) => [column, row[i]]))
  return JSON.stringify({ ...entry, args: JSON.parse(entry.args), result: JSON.parse(entry.result) })
})
writeFileSync('actions_log.jsonl', lines.map((line) => `${line}\n`).join(''))
console.log(`Wrote ${lines.length} action(s) to actions_log.jsonl`)
