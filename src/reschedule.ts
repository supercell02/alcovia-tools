import type { Session } from './access'
import { ToolError } from './errors'
import { HOUR_MS, MINUTE_MS, isRealDate, toIst } from './time'

// Programme rules, from the current FAQ entries.
const NOTICE_HOURS = 12 // F017
const MAX_PER_MONTH = 3 // F017
const BREAK_STARTS = '12-30' // F016
const BREAK_ENDS = '01-03' // F016

/** Parse a requested time, asking rather than guessing when the hour or timezone is missing. */
export function parseNewStart(input: string): number {
  const match = input.match(
    /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(:\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/i,
  )
  if (!match || !isRealDate(match[1]!)) {
    throw new ToolError(
      'invalid_request',
      'new_datetime must be a real ISO 8601 date and time with a timezone, for example 2026-12-28T17:30:00+05:30.',
    )
  }
  const [, date, time, seconds, zone] = match
  if (!time) {
    throw new ToolError('needs_clarification', 'new_datetime has no time of day. Ask the person for the time.')
  }
  if (!zone) {
    throw new ToolError(
      'needs_clarification',
      'new_datetime has no timezone. Ask the person if the time is India time. If it is, send it with +05:30.',
    )
  }
  const ms = Date.parse(`${date}T${time}${seconds ?? ':00'}${zone.toUpperCase()}`)
  if (Number.isNaN(ms)) {
    throw new ToolError('invalid_request', 'new_datetime is not a valid time of day or timezone.')
  }
  return ms
}

function inWinterBreak(ms: number): boolean {
  const monthDay = toIst(ms).slice(5, 10)
  return monthDay >= BREAK_STARTS || monthDay <= BREAK_ENDS
}

const OVERLAPPING = `SELECT student_id FROM sessions
  WHERE session_id <> ?1 AND status <> 'cancelled'
    AND (student_id = ?2 OR mentor_name = ?3)
    AND start_ms < ?5 AND start_ms + duration_min * ${MINUTE_MS} > ?4`

const USED_THIS_MONTH = `SELECT COUNT(*) FROM actions
  WHERE tool = 'reschedule_session' AND student_id = ?1 AND substr(at, 1, 7) = ?2`

/** Refuse with a specific reason if any rule is broken. Writes nothing. */
export async function checkReschedule(
  db: D1Database,
  session: Session,
  newStart: number,
  now: number,
): Promise<void> {
  const refuse = (message: string): never => {
    throw new ToolError('invalid_request', message)
  }
  const newEnd = newStart + session.duration_min * MINUTE_MS

  if (session.status !== 'scheduled') {
    refuse(`This session is ${session.status}, so it cannot be moved.`)
  }
  if (session.start_ms <= now) refuse('This session has already started or passed.')
  if (session.start_ms - now < NOTICE_HOURS * HOUR_MS) {
    refuse(`A move needs ${NOTICE_HOURS} hours of notice. This session starts too soon.`)
  }
  if (newStart <= now) refuse('The new time is in the past.')
  if (newStart - now < NOTICE_HOURS * HOUR_MS) {
    refuse(`The new time must be at least ${NOTICE_HOURS} hours from now.`)
  }
  if (newStart === session.start_ms) refuse('The session is already at that time.')
  if (inWinterBreak(newStart) || inWinterBreak(newEnd)) {
    refuse('There are no sessions from 30 December to 3 January. Ask the person for a different date.')
  }

  const used = await db
    .prepare(USED_THIS_MONTH)
    .bind(session.student_id, toIst(now).slice(0, 7))
    .first<number>('COUNT(*)')
  if (used! >= MAX_PER_MONTH) {
    refuse(`This student has already used all ${MAX_PER_MONTH} reschedules for this month.`)
  }

  const clash = await db
    .prepare(OVERLAPPING)
    .bind(session.session_id, session.student_id, session.mentor_name, newStart, newEnd)
    .first<{ student_id: string }>()
  if (clash) {
    // Say who is busy, never which other student the mentor is with.
    const who = clash.student_id === session.student_id ? 'student' : 'mentor'
    refuse(`The ${who} already has a session at that time. Ask the person for a different time.`)
  }
}

/**
 * The move itself. It re-checks everything another request could have changed since
 * checkReschedule, so two simultaneous requests cannot both pass. Run it in a batch
 * directly followed by the log insert, which depends on changes().
 */
export function moveStatement(db: D1Database, session: Session, newStart: number, now: number) {
  return db
    .prepare(
      `UPDATE sessions SET start = ?6, start_ms = ?4
       WHERE session_id = ?1 AND status = 'scheduled' AND start_ms = ?7
         AND NOT EXISTS (${OVERLAPPING})
         AND (SELECT COUNT(*) FROM actions
              WHERE tool = 'reschedule_session' AND student_id = ?2
                AND substr(at, 1, 7) = ?8) < ${MAX_PER_MONTH}`,
    )
    .bind(
      session.session_id,
      session.student_id,
      session.mentor_name,
      newStart,
      newStart + session.duration_min * MINUTE_MS,
      toIst(newStart),
      session.start_ms,
      toIst(now).slice(0, 7),
    )
}
