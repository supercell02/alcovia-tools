import { bindings, defineConfig } from 'cf/config'
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' }

// `cf d1 ... --local` addresses databases by id, so local runs need a fixed one.
// It is not a real database; the same id is used by the scripts in package.json.
const LOCAL_D1_ID = '00000000-0000-4000-8000-000000000001'
const PRODUCTION_D1_ID = 'c30e388c-9c29-45e2-89cd-75ff4d3ef3d2'

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'alcovia',
    compatibilityDate: '2026-12-17',
    entrypoint,
    observability: { enabled: true, traces: { enabled: true } },
    env: {
      DB: bindings.d1({
        name: 'alcovia',
        id: mode === 'production' ? PRODUCTION_D1_ID : LOCAL_D1_ID,
      }),
      // Per caller, see src/index.ts. The namespace is any integer unique to the account.
      RATE_LIMITER: bindings.rateLimit({ namespace: '1001', simple: { limit: 120, period: 60 } }),
    },
  },
}))
