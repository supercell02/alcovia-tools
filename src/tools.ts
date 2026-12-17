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

const text = (description: string) =>
  z.string().trim().min(1, 'must not be empty').describe(description)
const id = (description: string) =>
  z.string().trim().toUpperCase().min(1, 'must not be empty').describe(description)
const studentId = id(
  'The id of the student, for example "ST012". Get it from list_students. Do not guess it. Do not send a name.',
)
const date = (description: string) => z.iso.date().optional().describe(description)

const COMMON_ERRORS =
  'Errors: "forbidden" means that this person cannot access that student. Do not try again, and do ' +
  'not try other ids. "not_found" means that the id does not exist. "needs_clarification" means that ' +
  'you must ask the person which student they mean.'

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
            `progress entry from ${log.date} says: "${log.text}" Do not say that it is done. ` +
            'Tell the person that the records disagree and that the coach can confirm.',
        ),
    )
}

export const tools: Tool[] = [
  tool({
    name: 'list_students',
    description:
      'List the students that this person can act for. A teen gets their own record. A parent gets their ' +
      'children. A coach gets their assigned students.' +
      ' Use this tool first when you need a student_id. Use the name filter when the person says a name.' +
      ' If more than one student matches, ask the person which student they mean before you continue.' +
      ' An empty list means that none of their students has that name. Tell the person that. Do not say ' +
      'that the student exists in a different place.',
    args: z.strictObject({
      name: text(
        'First name, surname or both, for example "Aarav". Letter case is not important. Omit it to list all students.',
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
      'Get the goals and milestones of one student. Each milestone has a due date and a status: done, ' +
      'in_progress or not_started.' +
      ' Use this tool for questions such as "what is left?" or "what is due next?". For dated notes about ' +
      'recent work, use get_progress.' +
      ' If the response contains "warnings", two records disagree. Tell the person about the ' +
      'disagreement. Do not give the milestone status as a fact.' +
      ` ${COMMON_ERRORS}` +
      ' This tool also returns "not_found" when the student has no roadmap yet. The message tells you ' +
      'which case applies.',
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
      'List the mentor sessions of one student. The earliest session is first. All times are in India ' +
      'time (+05:30).' +
      ' For "when is my next session?", use status "upcoming" and read the first result. Also use ' +
      '"upcoming" to find the session_id for reschedule_session.' +
      ' The "upcoming" list does not contain cancelled sessions. If you omit status, the list contains ' +
      'every session, so read the status of each one.' +
      ' A past session can still have the status "scheduled" if nobody updated the record.' +
      ' The "summary" field is a note for the family. A null summary means that there is no note. An ' +
      'empty list means that there are no such sessions.' +
      ` ${COMMON_ERRORS}`,
    args: z.strictObject({
      student_id: studentId,
      status: z
        .enum(['upcoming', 'past'])
        .optional()
        .describe('Use "upcoming" or "past". Omit it to get all sessions, which include cancelled sessions.'),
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
      'Get the dated progress entries that the coach wrote for one student. The earliest entry is first.' +
      ' Use this tool for questions such as "how is she doing?" or "what happened in November?". For ' +
      'goals and unfinished work, use get_roadmap.' +
      ' An empty list means that there are no entries in that date range. Tell the person that. Do not ' +
      'guess how the student is doing.' +
      ` ${COMMON_ERRORS}` +
      ' "invalid_request" means that a date has the wrong format, or that "from" is after "to".',
    args: z.strictObject({
      student_id: studentId,
      from: date('The first day of the range, as YYYY-MM-DD. The range includes this day. Omit it for no start limit.'),
      to: date('The last day of the range, as YYYY-MM-DD. The range includes this day. Omit it for no end limit.'),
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
      'Search the programme FAQs. The topics include refunds, payments, session rules, breaks, workshops ' +
      'and support.' +
      ' Use this tool for general questions about Alcovia. Do not use it for facts about one student.' +
      ' The best match is first. The results contain only current answers. Make sure that a result ' +
      'answers the question before you use it.' +
      ' An empty list means that the FAQs do not answer the question. Tell the person that you do not ' +
      'know, and offer to ask the coach. Do not answer a policy question from memory.',
    args: z.strictObject({
      query: text('The question in a few common words, for example "refund policy". Send one topic in each call.'),
    }),
    async run({ db, role }, { query }) {
      const { results } = await db.prepare('SELECT * FROM faqs ORDER BY faq_id').all<Faq>()
      const matches = searchFaqs(results, query)
      const audiences = faqAudiences(role)
      // If the real answer is one this caller may not see, the next best match is only a guess.
      if (matches[0] && !audiences.includes(matches[0].audience)) return { results: [] }
      return {
        results: matches
          .filter((faq) => audiences.includes(faq.audience))
          .map(({ audience: _, ...faq }) => faq),
      }
    },
  }),

  tool({
    name: 'reschedule_session',
    description:
      'Move one upcoming session to a new time. This action changes the week of a real family. Before you ' +
      'use this tool, the person must confirm the session and the exact new time.' +
      ' Get the session_id from list_sessions.' +
      ' These rules apply. The current start and the new start must each be 12 hours or more from now. A ' +
      'student can have a maximum of 3 moves in each calendar month. There are no sessions from ' +
      '30 December to 3 January. The new time must not overlap a different session of the student or ' +
      'the mentor.' +
      ' This tool cannot cancel or create a session.' +
      ' Errors: "invalid_request" means that a rule prevents the move, or that the time is not valid. ' +
      'Tell the person the reason. Do not try a different time until the person chooses one. ' +
      '"needs_clarification" means that the time of day or the timezone is missing. Ask the person for ' +
      'it. "forbidden" means that this person cannot access that session. Do not try again. ' +
      '"not_found" means that the session_id does not exist.',
    args: z.strictObject({
      session_id: id('The id of the session, for example "S005". Get it from list_sessions.'),
      new_datetime: text(
        'The new start in ISO 8601 format with a timezone, for example "2026-12-28T17:30:00+05:30". ' +
          'Use India time (+05:30) unless the person gives a different timezone. Do not send words such ' +
          'as "Thursday evening".',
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
          'A different request changed the schedule first. This session did not move. Use list_sessions to ' +
            'see the current times.',
        )
      }
      return result
    },
  }),

  tool({
    name: 'escalate_to_coach',
    description:
      'Create a task for the coach of one student. The service selects the coach.' +
      ' Use this tool when the person asks for a human. Also use it for a request that no other tool can ' +
      'do. Examples are a mentor change, a pause, a cancellation, a refund, or a concern about the ' +
      'student.' +
      ' Do not use it for a question that a different tool can answer. For a comment that needs no action, ' +
      'use log_feedback.' +
      ' Use this tool one time for each issue. It only creates the task. Do not promise a result or a ' +
      'reply time.' +
      ` ${COMMON_ERRORS}`,
    args: z.strictObject({
      student_id: studentId,
      reason: text('A short label in snake_case, for example "mentor_change", "pause_request" or "wellbeing".'),
      summary: text(
        'The facts that the coach needs: who asked, what they want, and why. Include only what the ' +
          'person said. Do not add guesses.',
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
      'Record feedback or a complaint about the programme for one student.' +
      ' Use this tool when the person gives an opinion and does not need an action. If the person wants a ' +
      'reply or a change, use escalate_to_coach.' +
      ` ${COMMON_ERRORS}`,
    args: z.strictObject({
      student_id: studentId,
      text: text('The exact words of the person. Do not change or summarise them.'),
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
