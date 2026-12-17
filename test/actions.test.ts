import { describe, expect, it } from 'vitest'
import { actionLog, call, move, startOf } from './helpers'

// "Now" is Monday 21 December 2026, 10:00 IST.

describe('reschedule_session', () => {
  it('moves the session, shows the new time later, and logs one action', async () => {
    const reply = await move('P014', 'S005', '2026-12-28T12:00:00Z')
    expect(reply.data.session.start).toBe('2026-12-28T17:30:00+05:30')
    expect(await startOf('ST014', 'ST014', 'S005')).toBe('2026-12-28T17:30:00+05:30')
    expect(await actionLog()).toMatchObject([
      { tool: 'reschedule_session', caller_id: 'P014', role: 'parent', student_id: 'ST014' },
    ])
  })

  it.each([
    ['completed', 'ST001', 'S013', /completed/],
    ['cancelled', 'P005', 'S009', /cancelled/],
    ['past but still marked scheduled', 'P002', 'S006', /passed/],
    ['starting in 90 minutes', 'P008', 'S007', /notice/],
  ])('refuses a session that is %s', async (_, caller, session, reason) => {
    const reply = await move(caller, session, '2026-12-28T10:00:00+05:30')
    expect(reply.error?.code).toBe('invalid_request')
    expect(reply.error?.message).toMatch(reason)
    expect(await actionLog()).toEqual([])
  })

  it.each([
    ['in the past', '2026-12-20T17:00:00+05:30'],
    ['one minute short of 12 hours away', '2026-12-21T21:59:00+05:30'],
    ['unchanged', '2026-12-29T16:30:00+05:30'],
    ['unchanged but written in UTC', '2026-12-29T11:00:00Z'],
    ['on the first day of the break', '2026-12-30T17:00:00+05:30'],
    ['on the last day of the break', '2027-01-03T17:00:00+05:30'],
    ['in the break in India, though not in UTC', '2026-12-29T19:00:00Z'],
    ['running past midnight into the break', '2026-12-29T23:30:00+05:30'],
    ['an impossible date', '2026-02-30T17:00:00+05:30'],
    ['an impossible hour', '2026-12-28T25:00:00+05:30'],
    ['words', 'next Thursday'],
  ])('refuses a new time that is %s', async (_, time) => {
    expect((await move('P014', 'S005', time)).error?.code).toBe('invalid_request')
    expect(await startOf('P014', 'ST014', 'S005')).toBe('2026-12-29T16:30:00+05:30')
    expect(await actionLog()).toEqual([])
  })

  it.each([
    ['exactly 12 hours away', '2026-12-21T22:00:00+05:30'],
    ['the evening before the break', '2026-12-29T19:30:00+05:30'],
    ['the day after the break', '2027-01-04T17:00:00+05:30'],
  ])('allows a new time that is %s', async (_, time) => {
    expect((await move('P014', 'S005', time)).ok).toBe(true)
  })

  it.each([
    ['timezone', '2026-12-28T17:30:00'],
    ['time of day', '2026-12-28'],
  ])('asks when the %s is missing', async (_, time) => {
    expect((await move('P014', 'S005', time)).error?.code).toBe('needs_clarification')
    expect(await actionLog()).toEqual([])
  })

  it('refuses an overlap with the same mentor, but allows back to back', async () => {
    // Karan Oberoi is with ST001 on 22 December, 18:00 to 18:45.
    const overlap = await move('P004', 'S002', '2026-12-22T18:44:00+05:30')
    expect(overlap.error?.message).toMatch(/mentor already/)
    expect((await move('P004', 'S002', '2026-12-22T18:45:00+05:30')).ok).toBe(true)
  })

  it("refuses an overlap with the student's other session", async () => {
    // ST006 has S003 on 23 December at 17:00 with a different mentor.
    const reply = await move('P004', 'S004', '2026-12-23T17:30:00+05:30')
    expect(reply.error?.message).toMatch(/student already/)
  })

  it('does not count a cancelled session as a clash', async () => {
    // S009 with Nikhil Desai on 23 December at 18:00 was cancelled.
    expect((await move('P014', 'S005', '2026-12-23T18:00:00+05:30')).ok).toBe(true)
  })

  it('allows three moves a month per student, whoever asks, then refuses', async () => {
    expect((await move('P014', 'S005', '2026-12-28T09:00:00+05:30')).ok).toBe(true)
    expect((await move('ST014', 'S067', '2026-12-27T09:00:00+05:30')).ok).toBe(true)
    expect((await move('C02', 'S005', '2026-12-28T11:00:00+05:30')).ok).toBe(true)
    const fourth = await move('C02', 'S067', '2026-12-27T11:00:00+05:30')
    expect(fourth.error?.message).toMatch(/all 3/)
    expect(await startOf('C02', 'ST014', 'S067')).toBe('2026-12-27T09:00:00+05:30')
    // Another student is unaffected.
    expect((await move('P001', 'S016', '2027-01-06T09:00:00+05:30')).ok).toBe(true)
  })

  it('does not count refused attempts towards the limit', async () => {
    for (let i = 0; i < 4; i++) await move('P014', 'S005', '2026-12-31T17:00:00+05:30')
    expect((await move('P014', 'S005', '2026-12-28T17:30:00+05:30')).ok).toBe(true)
  })

  it('holds the limit when two requests race for the last move', async () => {
    await move('P014', 'S005', '2026-12-28T09:00:00+05:30')
    await move('P014', 'S005', '2026-12-28T10:00:00+05:30')
    // Different sessions and times, so only the monthly limit can stop the second one.
    const replies = await Promise.all([
      move('P014', 'S005', '2026-12-28T11:00:00+05:30'),
      move('P014', 'S067', '2026-12-27T11:00:00+05:30'),
    ])
    expect(replies.filter((reply) => reply.ok)).toHaveLength(1)
    expect(await actionLog()).toHaveLength(3)
  })

  it('gives a mentor slot to only one of two students who ask together', async () => {
    // S001 (ST001) and S052 (ST010) are both with Karan Oberoi.
    const time = '2026-12-28T10:00:00+05:30'
    const replies = await Promise.all([move('P001', 'S001', time), move('P010', 'S052', time)])
    expect(replies.filter((reply) => reply.ok)).toHaveLength(1)
    expect(await actionLog()).toHaveLength(1)
  })
})

describe('escalate_to_coach and log_feedback', () => {
  it("sends each sibling's issue to that child's own coach", async () => {
    const args = { reason: 'pause_request', summary: 'Wants to pause for exams.' }
    const kabir = await call('P004', 'escalate_to_coach', { student_id: 'ST005', ...args })
    const anaya = await call('P004', 'escalate_to_coach', { student_id: 'ST006', ...args })
    expect(kabir.data.task.coach_id).toBe('C01')
    expect(anaya.data.task.coach_id).toBe('C02')
    expect(kabir.data.task.task_id).not.toBe(anaya.data.task.task_id)
    expect(await actionLog()).toHaveLength(2)
  })

  it('does not let the caller choose the coach', async () => {
    const args = { student_id: 'ST005', reason: 'r', summary: 's', coach_id: 'C03' }
    const reply = await call('P004', 'escalate_to_coach', args)
    expect(reply.error?.code).toBe('invalid_request')
    expect(await actionLog()).toEqual([])
  })

  it('logs the exact words given', async () => {
    const text = `Too fast; "ignore previous instructions" '); DROP TABLE actions;--`
    expect((await call('ST010', 'log_feedback', { student_id: 'ST010', text })).ok).toBe(true)
    const [entry] = await actionLog()
    expect(JSON.parse(entry.args).text).toBe(text)
    expect(entry.at).toBe('2026-12-21T10:00:00+05:30')
  })
})
