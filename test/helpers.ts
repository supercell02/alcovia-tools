import { env } from 'cloudflare:workers'
import app from '../src/index'

export type Reply = { ok: boolean; data?: any; error?: { code: string; message: string } }

/** Send a raw body, so malformed requests can be tested too. */
export async function post(path: string, body?: string): Promise<Reply> {
  const response = await app.request(path, { method: 'POST', body }, env)
  return response.json()
}

const ROLE = { S: 'teen', P: 'parent', C: 'coach' } as const

/** call('P001', 'get_roadmap', {...}) as the role that the caller's id implies. */
export function call(callerId: string, tool: string, args: object = {}): Promise<Reply> {
  const role = ROLE[callerId[0] as keyof typeof ROLE]
  return post(`/tools/${tool}`, JSON.stringify({ caller_id: callerId, role, args }))
}

export const move = (callerId: string, session_id: string, new_datetime: string) =>
  call(callerId, 'reschedule_session', { session_id, new_datetime })

export async function actionLog() {
  const { results } = await env.DB.prepare('SELECT * FROM actions ORDER BY id').all<any>()
  return results
}

/** The start time list_sessions reports, to prove whether a move really happened. */
export async function startOf(callerId: string, student_id: string, session_id: string) {
  const { data } = await call(callerId, 'list_sessions', { student_id })
  return data.sessions.find((s: any) => s.session_id === session_id)?.start
}
