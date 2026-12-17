import { applyD1Migrations } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach } from 'vitest'
import { post } from './helpers'

type Migrations = Parameters<typeof applyD1Migrations>[1]
const { TEST_MIGRATIONS } = env as unknown as { TEST_MIGRATIONS: Migrations }
await applyD1Migrations(env.DB, TEST_MIGRATIONS)

beforeEach(async () => {
  await post('/reset')
})
