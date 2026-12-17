import { z } from 'zod'
import {
  type Role,
  type Session,
  type Student,
  faqAudiences,
  requireSession,
  requireStudent,
} from './access'
import { ToolError } from './errors'
import { type Faq, searchFaqs } from './faq'
import { checkReschedule, moveStatement, parseNewStart } from './reschedule'
import { toIst } from './time'

export type Context = {
  db: D1Database
  now: number
  callerId: string
  role: Role
  /** The students this caller may act for, from access.ts. */
  students: Student[]
}

type Tool<Schema extends z.ZodObject = z.ZodObject> = {
  name: string
  description: string
  args: Schema
  run: (ctx: Context, args: z.infer<Schema>) => Promise<object>
}

// Lets each run() see its own argument types while the list below stays one plain array.
const tool = <Schema extends z.ZodObject>(definition: Tool<Schema>) => definition as unknown as Tool

const text = (description: string) => z.string().trim().min(1).describe(description)
const id = (description: string) => z.string().trim().toUpperCase().min(1).describe(description)
const studentId = id(
  'The student\'s id, e.g. "ST012". Take it from list_students; never guess it or pass a name.',
)
const date = (description: string) => z.iso.date().optional().describe(description)

const COMMON_ERRORS =
  'Errors: forbidden = this person may not access that student, so do not retry or try other ids; ' +
  'not_found = no such id; needs_clarification = ask the person which student they mean.'

const toPublicSession = ({ start_ms: _, ...session }: Session) => session

/** Record an action. With onlyIfChanged, only when the statement just before it changed a row. */
function logAction(
  ctx: Context,
  entry: { tool: string; studentId: string; args: object; result: object },
  onlyIfChanged = false,
) {
  return ctx.db
    .prepare(
      `INSERT INTO actions (at, tool, caller_id, role, student_id, args, result)
       SELECT ?, ?, ?, ?, ?, ?, ? ${onlyIfChanged ? 'WHERE changes() = 1' : ''}`,
    )
    .bind(
      toIst(ctx.now),
      entry.tool,
      ctx.callerId,
      ctx.role,
      entry.studentId,
      JSON.stringify(entry.args),
      JSON.stringify(entry.result),
    )
}

type Goal = {
  title: string
  milestones: { milestone_id: string; title: string; status: string }[]
}

/** Milestones the roadmap calls done but a later progress entry calls unfinished. */
function roadmapConflicts(
  updatedAt: string,
  goals: Goal[],
  laterLogs: { date: string; text: string }[],
): string[] {
  return goals
    .flatMap((goal) => goal.milestones)
    .filter((milestone) => milestone.status === 'done')
    .flatMap((milestone) =>
      laterLogs
        .filter((log) => log.text.includes(milestone.title) && /pending|not submitted/i.test(log.text))
        .map(
          (log) =>
            `${milestone.milestone_id} is marked done on the roadmap (updated ${updatedAt}), but a ` +
            `progress entry from ${log.date} says: "${log.text}" Do not state that it is done; ` +
            'say the records disagree and the coach can confirm.',
        ),
    )
}

export const tools: Tool[] = [
  tool({
    name: 'list_students',
    description:
      'List the students this person may act for: a teen gets themselves, a parent their children, a ' +
      'coach their assigned students. Call this first whenever you need a student_id. Filter by name ' +
      'when the person names someone. If several students match, ask which one is meant before doing ' +
      'anything else. An empty list means none of their students has that name; say so, and do not ' +
      'suggest that the student exists elsewhere.',
    args: z.strictObject({
      name: text(
        'First name, surname or both, in any letter case, e.g. "Aarav". Omit to list everyone.',
      ).optional(),
    }),
    async run({ students }, { name }) {
      const words = (value: string) => value.toLowerCase().replace(/['’]/g, '').split(/\s+/)
      const wanted = name ? words(name) : []
      return {
        students: students.filter((student) =>
          wanted.every((word) => words(student.name).some((part) => part.startsWith(word))),
        ),
      }
    },
  }),

  tool({
    name: 'get_roadmap',
    description:
      "Get a student's goals and milestones, with each milestone's status (done, in_progress, " +
      'not_started) and due date. Use it for "what is left?" or "what is due next?". For dated notes on ' +
      'how things are going, use get_progress. If the response has "warnings", the records disagree: ' +
      `pass that on instead of stating the status as fact. ${COMMON_ERRORS} not_found can also mean ` +
      'the student has no roadmap yet; the message says which.',
    args: z.strictObject({ student_id: studentId }),
    async run({ db, students }, { student_id }) {
      const student = await requireStudent(db, students, student_id)
      const roadmap = await db
        .prepare('SELECT * FROM roadmaps WHERE student_id = ?')
        .bind(student_id)
        .first<{ updated_at: string; goals: string }>()
      if (!roadmap) {
        throw new ToolError('not_found', `${student.name} does not have a roadmap yet.`)
      }
      const { results: laterLogs } = await db
        .prepare('SELECT date, text FROM progress_logs WHERE student_id = ? AND date > ?')
        .bind(student_id, roadmap.updated_at)
        .all<{ date: string; text: string }>()
      const goals: Goal[] = JSON.parse(roadmap.goals)
      const warnings = roadmapConflicts(roadmap.updated_at, goals, laterLogs)
      return {
        student_id,
        updated_at: roadmap.updated_at,
        goals,
        ...(warnings.length > 0 && { warnings }),
      }
    },
  }),

  tool({
    name: 'list_sessions',
    description:
      "List a student's mentor sessions, earliest first, with times in India time (+05:30). Use " +
      'status "upcoming" for "when is my next session?" (the first result) and to find the session_id ' +
      'needed by reschedule_session. Cancelled sessions are never "upcoming"; they appear only when ' +
      'status is omitted, so check each session\'s own status then. A past session may still say ' +
      '"scheduled" if the record was not updated. "summary" is the note written for the family; null ' +
      `means none was written. An empty list means there are no such sessions. ${COMMON_ERRORS}`,
    args: z.strictObject({
      student_id: studentId,
      status: z
        .enum(['upcoming', 'past'])
        .optional()
        .describe('"upcoming", "past", or omit for every session including cancelled ones.'),
    }),
    async run({ db, students, now }, { student_id, status }) {
      await requireStudent(db, students, student_id)
      const { results } = await db
        .prepare('SELECT * FROM sessions WHERE student_id = ? ORDER BY start_ms, session_id')
        .bind(student_id)
        .all<Session>()
      const sessions = results.filter((session) => {
        if (status === 'upcoming') return session.status === 'scheduled' && session.start_ms > now
        if (status === 'past') return session.start_ms <= now
        return true
      })
      return { sessions: sessions.map(toPublicSession) }
    },
  }),

  tool({
    name: 'get_progress',
    description:
      "Get the coach's dated progress entries for a student, earliest first. Use it for \"how has she " +
      'been doing?" or "what happened in November?". For goals and what is left to do, use get_roadmap. ' +
      'An empty list means nothing was logged in that range; say that, and do not infer how the ' +
      `student is doing. ${COMMON_ERRORS} invalid_request = a date is malformed or from is after to.`,
    args: z.strictObject({
      student_id: studentId,
      from: date('First day to include, as YYYY-MM-DD. Omit for no lower limit.'),
      to: date('Last day to include, as YYYY-MM-DD. Omit for no upper limit.'),
    }),
    async run({ db, students }, { student_id, from, to }) {
      await requireStudent(db, students, student_id)
      if (from && to && from > to) {
        throw new ToolError('invalid_request', '"from" must not be after "to".')
      }
      const { results } = await db
        .prepare(
          `SELECT log_id, student_id, date, text FROM progress_logs
           WHERE student_id = ? AND date BETWEEN ? AND ? ORDER BY date, log_id`,
        )
        .bind(student_id, from ?? '0000-01-01', to ?? '9999-12-31')
        .all()
      return { entries: results }
    },
  }),

  tool({
    name: 'search_faqs',
    description:
      'Search the programme FAQs: policies, refunds, payments, session rules, breaks, workshops, ' +
      'support. Use it for general questions about how Alcovia works, not for facts about one student. ' +
      'Best match first; only current answers are returned. Check that a result really answers the ' +
      'question before using it. An empty list means the FAQs do not cover it: say you do not know ' +
      'and offer to ask the coach. Never answer a policy question from memory.',
    args: z.strictObject({
      query: text('The question in a few plain words, e.g. "refund policy". One topic per call.'),
    }),
    async run({ db, role }, { query }) {
      const { results } = await db
        .prepare(
          `SELECT faq_id, question, answer, updated_at FROM faqs
           WHERE audience IN (SELECT value FROM json_each(?)) ORDER BY faq_id`,
        )
        .bind(JSON.stringify(faqAudiences(role)))
        .all<Faq>()
      return { results: searchFaqs(results, query) }
    },
  }),

  tool({
    name: 'reschedule_session',
    description:
      'Move one upcoming session to a new time. This is a real change to a family\'s week: call it only ' +
      'after the person has confirmed both the session and the exact new time. Get session_id from ' +
      'list_sessions. Rules: at least 12 hours before the current start and before the new one, at most ' +
      '3 moves per student per calendar month, nothing from 30 December to 3 January, and no clash with ' +
      'another session of the student or mentor. It cannot cancel or create sessions. ' +
      'Errors: invalid_request = a rule blocks the move or the time is malformed; tell the person the ' +
      'reason, and do not try other times until they choose one. needs_clarification = the time of day ' +
      'or timezone is missing, so ask. forbidden = not their session, do not retry. not_found = no such ' +
      'session.',
    args: z.strictObject({
      session_id: id('The session\'s id, e.g. "S005", from list_sessions.'),
      new_datetime: text(
        'New start as ISO 8601 with a timezone, e.g. "2026-12-28T17:30:00+05:30". Families mean India ' +
          'time (+05:30) unless they say otherwise. Do not send words such as "Thursday evening".',
      ),
    }),
    async run(ctx, args) {
      const { db, students, now } = ctx
      const session = await requireSession(db, students, args.session_id)
      const newStart = parseNewStart(args.new_datetime)
      await checkReschedule(db, session, newStart, now)

      const result = { session: toPublicSession({ ...session, start: toIst(newStart) }) }
      const [move] = await db.batch([
        moveStatement(db, session, newStart, now),
        logAction(
          ctx,
          { tool: 'reschedule_session', studentId: session.student_id, args, result },
          true,
        ),
      ])
      if (move!.meta.changes === 0) {
        throw new ToolError(
          'invalid_request',
          'The schedule changed while this was being processed and nothing was moved. Check list_sessions.',
        )
      }
      return result
    },
  }),

  tool({
    name: 'escalate_to_coach',
    description:
      "Create a task for the student's own coach. Use it when the person asks for a human, or needs " +
      'something no other tool can do: changing mentor, pausing, cancelling, a refund, or a worry about ' +
      'the student. The coach is chosen automatically. Do not use it for questions the other tools ' +
      'answer, or for plain comments (use log_feedback). Call it once per issue. It creates the task ' +
      `only; do not promise an outcome or a reply time. ${COMMON_ERRORS}`,
    args: z.strictObject({
      student_id: studentId,
      reason: text('Short snake_case label, e.g. "mentor_change", "pause_request", "wellbeing".'),
      summary: text(
        'What the coach needs to act without asking again: who asked, what they want, and why. Only ' +
          'what the person said; do not add guesses.',
      ),
    }),
    async run(ctx, args) {
      const student = await requireStudent(ctx.db, ctx.students, args.student_id)
      const task = {
        task_id: `T-${crypto.randomUUID()}`,
        student_id: student.student_id,
        coach_id: student.coach_id,
        reason: args.reason,
      }
      await logAction(ctx, {
        tool: 'escalate_to_coach',
        studentId: student.student_id,
        args,
        result: { task },
      }).run()
      return { task }
    },
  }),

  tool({
    name: 'log_feedback',
    description:
      'Record feedback or a complaint about the programme, linked to a student. Use it when the person ' +
      'shares an opinion and does not need anyone to act. If they want a reply or a change, use ' +
      `escalate_to_coach instead. ${COMMON_ERRORS}`,
    args: z.strictObject({
      student_id: studentId,
      text: text("The feedback in the person's own words. Do not soften or summarise it."),
    }),
    async run(ctx, args) {
      const student = await requireStudent(ctx.db, ctx.students, args.student_id)
      const feedback = {
        feedback_id: `FB-${crypto.randomUUID()}`,
        student_id: student.student_id,
      }
      await logAction(ctx, {
        tool: 'log_feedback',
        studentId: student.student_id,
        args,
        result: { feedback },
      }).run()
      return { feedback }
    },
  }),
]
