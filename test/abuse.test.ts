import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import app from '../src/index'
import { type Reply, actionLog, call, post } from './helpers'

const LIMIT = 120 // per clock minute, as set in cloudflare.config.ts

/** Repeat a request until it is blocked. A run may cross one minute mark, so allow two windows. */
async function untilBlocked(send: () => Promise<Reply>) {
  for (let accepted = 0; accepted <= 2 * LIMIT; accepted++) {
    const reply = await send()
    if (reply.error?.code === 'rate_limited') return accepted
  }
  throw new Error('never blocked')
}

describe('rate limit', () => {
  it('blocks one caller, does nothing for the blocked call, and leaves others alone', async () => {
    const args = { student_id: 'ST010', text: 'Hi' }
    const accepted = await untilBlocked(() => call('ST010', 'log_feedback', args))
    expect(accepted).toBeGreaterThanOrEqual(LIMIT)
    expect(await actionLog()).toHaveLength(accepted)
    expect((await call('ST011', 'list_students')).ok).toBe(true)
  })

  it('also limits ids that do not exist', async () => {
    expect(await untilBlocked(() => call('P999', 'list_students'))).toBeGreaterThanOrEqual(LIMIT)
  })

  it('limits resets, and answers with 429 and Retry-After', async () => {
    await untilBlocked(() => post('/reset'))
    const blocked = await app.request('/reset', { method: 'POST' }, env)
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBe('60')
  })
})

it('refuses an oversized request and stores nothing', async () => {
  const args = { student_id: 'ST010', text: 'x'.repeat(17_000) }
  expect((await call('ST010', 'log_feedback', args)).error?.message).toMatch(/too large/)
  expect(await actionLog()).toEqual([])
})
