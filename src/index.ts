import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { studentsFor } from './access'
import { ToolError } from './errors'
import { loadNow, reset } from './seed'
import { tools } from './tools'

const envelope = z.object({
  caller_id: z.string().min(1),
  role: z.enum(['teen', 'parent', 'coach']),
  args: z.record(z.string(), z.unknown()).default({}),
})

/** Zod's issues as one line a model can act on. */
const explain = (error: z.ZodError) =>
  error.issues
    .map((issue) => (issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
    .join('. ')

const toolList = tools.map(({ name, description, args }) => {
  const { $schema: _, ...input_schema } = z.toJSONSchema(args, { io: 'input' })
  return { name, description, input_schema }
})

const app = new Hono<{ Bindings: Env }>()

const MAX_BODY_BYTES = 16 * 1024

app.use(
  bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: () => {
      throw new ToolError('invalid_request', 'The request is too large. Shorten the text.')
    },
  }),
)

class RateLimited extends Error {}

/** The limit and period are set on RATE_LIMITER in cloudflare.config.ts. */
async function limitRate(env: Env, key: string): Promise<void> {
  const { success } = await env.RATE_LIMITER.limit({ key })
  if (!success) throw new RateLimited()
}

app.get('/tools', (c) => c.json({ tools: toolList }))

app.post('/reset', async (c) => {
  await limitRate(c.env, `reset:${c.req.header('CF-Connecting-IP') ?? 'local'}`)
  await reset(c.env.DB)
  return c.json({ ok: true, data: { reset: true } })
})

app.post('/tools/:name', async (c) => {
  const tool = tools.find(({ name }) => name === c.req.param('name'))
  if (!tool) throw new ToolError('not_found', 'No such tool. GET /tools lists them.')

  const body = envelope.safeParse(await c.req.json().catch(() => undefined))
  if (!body.success) {
    throw new ToolError('invalid_request', `Bad request body. ${explain(body.error)}`)
  }
  const { caller_id: callerId, role } = body.data

  // Keyed by person, not IP: everyone reaches us through the assistant's few servers.
  await limitRate(c.env, `${role}:${callerId}`)

  // Identity is settled before the arguments are looked at.
  const db = c.env.DB
  const now = await loadNow(db)
  const students = await studentsFor(db, callerId, role)

  if ('student_id' in tool.args.shape && !body.data.args.student_id && students.length > 1) {
    const names = students.map((s) => `${s.name} (${s.student_id})`).join(', ')
    throw new ToolError('needs_clarification', `student_id is missing. Ask which student: ${names}.`)
  }
  const args = tool.args.safeParse(body.data.args)
  if (!args.success) throw new ToolError('invalid_request', explain(args.error))

  const data = await tool.run({ db, now, callerId, role, students }, args.data)
  return c.json({ ok: true, data })
})

app.notFound((c) =>
  c.json({ ok: false, error: { code: 'not_found', message: 'No such endpoint.' } }, 404),
)

// A refusal is a normal answer from a tool, so it is sent with HTTP 200.
app.onError((error, c) => {
  if (error instanceof ToolError) {
    return c.json({ ok: false, error: { code: error.code, message: error.message } })
  }
  if (error instanceof RateLimited) {
    const message = 'Too many requests. The service did nothing. Wait one minute, then try again.'
    return c.json({ ok: false, error: { code: 'rate_limited', message } }, 429, {
      'Retry-After': '60',
    })
  }
  console.error(JSON.stringify({ message: error.message, stack: error.stack }))
  return c.json(
    { ok: false, error: { code: 'internal_error', message: 'The service failed because of an internal error.' } },
    500,
  )
})

export default app
