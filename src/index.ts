import { Hono } from 'hono'
const app = new Hono<{ Bindings: Env }>()
app.get('/', async (c) => c.json((await c.env.DB.prepare("select name from sqlite_master where type='table'").all()).results))
export default app
