import faqs from '../data/faqs.json'
import meta from '../data/meta.json'
import progressLogs from '../data/progress_logs.json'
import roadmaps from '../data/roadmaps.json'
import sessions from '../data/sessions.json'
import students from '../data/students.json'
import { toIst } from './time'

// All cleaning of the messy source data happens in this file, once, at load time.
// Only the columns named in the SQL below are stored.

const cleanId = (id: string) => id.trim().toUpperCase()

const cleanName = (name: string) =>
  name.trim().replace(/(^|\s)[a-z]/g, (initial) => initial.toUpperCase())

/** Some logs use DD/MM/YYYY. "17/12/2026" shows that the day comes first. */
const cleanDate = (date: string) => date.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$2-$1')

/** When a question was answered more than once, keep only the latest answer. */
const currentFaqs = faqs.filter(
  (faq) =>
    !faqs.some((other) => other.question === faq.question && other.updated_at > faq.updated_at),
)

const TABLES: { table: string; insert: string; rows: unknown }[] = [
  {
    table: 'students',
    insert: `INSERT OR IGNORE INTO students (student_id, name, grade, coach_id, status)
      SELECT value->>'student_id', value->>'name', value->>'grade', value->>'coach_id', value->>'status'
      FROM json_each(?)`,
    rows: students.map((s) => ({ ...s, name: cleanName(s.name) })),
  },
  {
    table: 'student_parents',
    insert: `INSERT OR IGNORE INTO student_parents (student_id, parent_id)
      SELECT value->>'student_id', value->>'parent_id' FROM json_each(?)`,
    rows: students.flatMap((s) =>
      s.parent_ids.map((parent_id) => ({ student_id: s.student_id, parent_id })),
    ),
  },
  {
    table: 'roadmaps',
    insert: `INSERT OR IGNORE INTO roadmaps (student_id, updated_at, goals)
      SELECT value->>'student_id', value->>'updated_at', value->'goals' FROM json_each(?)`,
    rows: roadmaps,
  },
  {
    // The primary key plus OR IGNORE drops the repeated S057 row.
    table: 'sessions',
    insert: `INSERT OR IGNORE INTO sessions
        (session_id, student_id, type, mentor_name, start, start_ms, duration_min, status, summary)
      SELECT value->>'session_id', value->>'student_id', value->>'type', value->>'mentor_name',
        value->>'start', value->>'start_ms', value->>'duration_min', value->>'status', value->>'summary'
      FROM json_each(?)`,
    rows: sessions.map((s) => ({
      ...s,
      start: toIst(Date.parse(s.start)),
      start_ms: Date.parse(s.start),
      summary: s.summary_for_family || null,
    })),
  },
  {
    table: 'progress_logs',
    insert: `INSERT OR IGNORE INTO progress_logs (log_id, student_id, date, text)
      SELECT value->>'log_id', value->>'student_id', value->>'date', value->>'text' FROM json_each(?)`,
    rows: progressLogs.map((l) => ({
      ...l,
      student_id: cleanId(l.student_id),
      date: cleanDate(l.date),
    })),
  },
  {
    table: 'faqs',
    insert: `INSERT OR IGNORE INTO faqs (faq_id, question, answer, updated_at, audience)
      SELECT value->>'faq_id', value->>'question', value->>'answer', value->>'updated_at', value->>'audience'
      FROM json_each(?)`,
    rows: currentFaqs,
  },
  {
    table: 'meta',
    insert: `INSERT OR IGNORE INTO meta (key, value)
      SELECT value->>'key', value->>'value' FROM json_each(?)`,
    rows: [{ key: 'now', value: meta.now }],
  },
]

const inserts = (db: D1Database) =>
  TABLES.map(({ insert, rows }) => db.prepare(insert).bind(JSON.stringify(rows)))

/** Restore the original dataset and clear the action log. A batch is one transaction. */
export async function reset(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM actions'),
    ...TABLES.map(({ table }) => db.prepare(`DELETE FROM ${table}`)),
    ...inserts(db),
  ])
}

/** The dataset's "now", in ms. The first call on an empty database loads the data. */
export async function loadNow(db: D1Database): Promise<number> {
  const read = () => db.prepare(`SELECT value FROM meta WHERE key = 'now'`).first<string>('value')
  let now = await read()
  if (!now) {
    await db.batch(inserts(db))
    now = await read()
  }
  return Date.parse(now!)
}
