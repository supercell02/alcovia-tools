# Operations

## Commands

| Command | Result |
|---|---|
| `npm start` | Creates the local database, builds the service and starts it on port 5173 |
| `npm run dev` | Starts the development server, which reloads after each change |
| `npm test` | Runs all the tests |
| `npm run typecheck` | Creates the types and checks them |
| `npm run log` | Exports the local action log to `actions_log.jsonl` |
| `npm run deploy` | Builds the service and deploys it to Cloudflare |

**Caution:** Do not let other people connect to `npm run dev`. That server also shows the project files, which include the raw data.

## Tests

The tests run in the Workers runtime with a local D1 database. Each test starts with the original data.

| File | What it tests |
|---|---|
| `test/contract.test.ts` | Sample calls, request format, `GET /tools` and `POST /reset` |
| `test/privacy.test.ts` | Each caller with each student, and private data in responses |
| `test/data.test.ts` | Data corrections, names, date ranges and FAQ search |
| `test/actions.test.ts` | Rules for a move, requests at the same time, and the action log |
| `test/abuse.test.ts` | Rate limit and request size |

## Action log

Each line of `actions_log.jsonl` is one successful action. The oldest action is first.

| Field | Value |
|---|---|
| `at` | The time of the action, which is always "now" from `data/meta.json` |
| `tool` | The name of the tool |
| `caller_id`, `role` | The person who did the action |
| `student_id` | The student |
| `args` | The arguments of the call |
| `result` | The data that the tool returned |

`npm run log` reads only the local database. It does not read the log of the live service.

## Deploy to your Cloudflare account

1. Sign in to Cloudflare.

   ```
   npx cf auth login
   ```

2. Create the database. Copy the `uuid` from the result.

   ```
   npx cf d1 create --name alcovia
   ```

3. Write the `uuid` in `cloudflare.config.ts`, as the value of `PRODUCTION_D1_ID`.

4. Create the tables. Replace `<uuid>` with your value.

   ```
   npx cf d1 migrations apply <uuid>
   ```

5. Deploy the service.

   ```
   npm run deploy
   ```

6. Open `/tools` at the address that the command shows. Make sure that the page shows eight tools.

The service can return HTTP status 404 for approximately one minute after the first deployment. If you add a migration later, do step 4 before step 5.

## Change the rate limit

1. Change `limit` in `cloudflare.config.ts`. The `period` must be 10 or 60 seconds.
2. Change `LIMIT` in `test/abuse.test.ts` to the same value.
3. Run `npm test`.
4. Deploy the service.

## Common problems

| Problem | Cause | Solution |
|---|---|---|
| `Invalid access token` | An old `CLOUDFLARE_API_TOKEN` variable replaces your login. | Remove the variable. Open a new terminal. |
| `Port 5173 is already in use` | A different program uses the port. | Stop that program. Run `npm start` again. |
| Each tool returns `internal_error` | The database has no tables. | For the local service, run `npm run migrate`. For the live service, do step 4. |
| The address `/` returns `not_found` | The service has no home page. | Open `/tools`. |
| `npm run log` writes 0 actions | No action was successful after the last reset. | Do an action, then run the command again. |
