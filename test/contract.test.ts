import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import samples from '../data/sample_calls.json'
import app from '../src/index'
import { actionLog, call, move, post, startOf } from './helpers'

describe('sample calls', () => {
  it.each(samples)('$tool returns the documented response', async ({ tool, request, response }) => {
    const reply = await post(`/tools/${tool}`, JSON.stringify(request))
    // Ids of new records may be any unique string.
    if (reply.data.task?.task_id) reply.data.task.task_id = 'T-0001'
    if (reply.data.feedback?.feedback_id) reply.data.feedback.feedback_id = 'FB-0001'
    if (tool === 'search_faqs') {
      expect(reply.data.results[0]).toEqual((response.data as any).results[0])
    } else {
      expect(reply).toEqual(response)
    }
  })
})

describe('request format', () => {
  const invalid: [string, string][] = [
    ['not JSON', '{'],
    ['an empty body', ''],
    ['a JSON array', '[]'],
    ['no caller_id', '{"role":"teen","args":{}}'],
    ['an unknown role', '{"caller_id":"ST001","role":"admin","args":{}}'],
    ['args that are not an object', '{"caller_id":"ST001","role":"teen","args":"ST001"}'],
  ]
  it.each(invalid)('refuses %s', async (_, body) => {
    expect((await post('/tools/list_students', body)).error?.code).toBe('invalid_request')
  })

  it('accepts a request with no args when none are required', async () => {
    const reply = await post('/tools/list_students', '{"caller_id":"ST001","role":"teen"}')
    expect(reply.ok).toBe(true)
  })

  it('refuses arguments the tool does not define', async () => {
    const reply = await call('P001', 'list_students', { include_all: true })
    expect(reply.error?.code).toBe('invalid_request')
  })

  it.each([
    ['get_roadmap', {}],
    ['get_roadmap', { student_id: 1 }],
    ['list_sessions', { student_id: 'ST001', status: 'cancelled' }],
    ['search_faqs', { query: '  ' }],
    ['reschedule_session', { session_id: 'S001' }],
    ['escalate_to_coach', { student_id: 'ST001', reason: 'pause' }],
    ['log_feedback', { student_id: 'ST001', text: '   ' }],
  ])('%s refuses bad arguments %j and logs nothing', async (tool, args) => {
    expect((await call('ST001', tool, args)).error?.code).toBe('invalid_request')
    expect(await actionLog()).toEqual([])
  })

  it('says in plain words that a blank argument is the problem', async () => {
    const reply = await call('ST010', 'log_feedback', { student_id: 'ST010', text: '  ' })
    expect(reply.error?.message).toBe('text: must not be empty')
  })

  it('answers an unknown tool with not_found', async () => {
    expect((await call('C01', 'delete_student')).error?.code).toBe('not_found')
  })
})

describe('GET /tools', () => {
  it('describes all eight tools with schemas that match what is enforced', async () => {
    const response = await app.request('/tools', {}, env)
    const { tools } = await response.json<any>()
    expect(tools.map((t: any) => t.name).sort()).toEqual(samples.map((s) => s.tool).sort())
    for (const tool of tools) {
      expect(tool.description.length).toBeGreaterThan(100)
      expect(tool.input_schema).toMatchObject({ type: 'object', additionalProperties: false })
      for (const property of Object.values<any>(tool.input_schema.properties)) {
        expect(property.description).toBeTruthy()
      }
    }
    const required = Object.fromEntries(
      tools.map((t: any) => [t.name, t.input_schema.required ?? []]),
    )
    expect(required).toMatchObject({
      list_students: [],
      list_sessions: ['student_id'],
      get_progress: ['student_id'],
      reschedule_session: ['session_id', 'new_datetime'],
    })
  })
})

describe('POST /reset', () => {
  it('undoes a move and clears the action log', async () => {
    await move('P014', 'S005', '2026-12-28T17:30:00+05:30')
    expect(await startOf('P014', 'ST014', 'S005')).toBe('2026-12-28T17:30:00+05:30')
    expect(await actionLog()).toHaveLength(1)

    expect((await post('/reset')).ok).toBe(true)
    expect(await startOf('P014', 'ST014', 'S005')).toBe('2026-12-29T16:30:00+05:30')
    expect(await actionLog()).toEqual([])
  })

  it('is not needed first: an empty database loads itself', async () => {
    await env.DB.batch([env.DB.prepare('DELETE FROM meta'), env.DB.prepare('DELETE FROM students')])
    expect((await call('P001', 'list_students')).data.students).toHaveLength(1)
  })
})
