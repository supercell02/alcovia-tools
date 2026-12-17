import { ToolError } from './errors'

// The only file that decides who may see or act on what.

export type Role = 'teen' | 'parent' | 'coach'

export type Student = {
  student_id: string
  name: string
  grade: number
  coach_id: string
  status: string
}

export type Session = {
  session_id: string
  student_id: string
  type: string
  mentor_name: string
  start: string
  start_ms: number
  duration_min: number
  status: string
  summary: string | null
}

const LINKED_TO_CALLER: Record<Role, string> = {
  teen: 'student_id = ?',
  parent: 'student_id IN (SELECT student_id FROM student_parents WHERE parent_id = ?)',
  coach: 'coach_id = ?',
}

/**
 * The students this caller may act for. Every other check builds on this list.
 * An unknown id, or a real id under the wrong role, has no students and is refused.
 */
export async function studentsFor(db: D1Database, callerId: string, role: Role): Promise<Student[]> {
  const { results } = await db
    .prepare(`SELECT * FROM students WHERE ${LINKED_TO_CALLER[role]} ORDER BY student_id`)
    .bind(callerId)
    .all<Student>()
  if (results.length === 0) {
    throw new ToolError('forbidden', `No ${role} account matches this caller_id.`)
  }
  return results
}

export async function requireStudent(
  db: D1Database,
  allowed: Student[],
  studentId: string,
): Promise<Student> {
  const student = allowed.find((s) => s.student_id === studentId)
  if (student) return student

  const exists = await db
    .prepare('SELECT 1 FROM students WHERE student_id = ?')
    .bind(studentId)
    .first()
  if (exists) throw new ToolError('forbidden', 'This caller cannot access that student.')
  throw new ToolError(
    'not_found',
    'No student has that student_id. Use list_students to find the correct id. Do not guess ids.',
  )
}

export async function requireSession(
  db: D1Database,
  allowed: Student[],
  sessionId: string,
): Promise<Session> {
  const session = await db
    .prepare('SELECT * FROM sessions WHERE session_id = ?')
    .bind(sessionId)
    .first<Session>()
  if (!session) {
    throw new ToolError(
      'not_found',
      'No session has that session_id. Use list_sessions to find the correct id. Do not guess ids.',
    )
  }
  if (!allowed.some((s) => s.student_id === session.student_id)) {
    throw new ToolError('forbidden', 'This caller cannot access that session.')
  }
  return session
}

/** FAQs marked internal are for staff, and coaches are the only staff role. */
export function faqAudiences(role: Role): string[] {
  return role === 'coach' ? ['all', 'internal'] : ['all']
}
