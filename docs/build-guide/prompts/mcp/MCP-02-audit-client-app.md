# MCP-02 · Which client did it: `audit_event.client_app`, and view and sign-in debounces that keep a person's and an assistant's rows apart

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **Wave 2.** It starts after MCP-01 merges and runs **beside MCP-03** · one draft PR · branch `claude/mcp-02-audit-client-app`

**Ports:** Postgres `5482` · `E2E_PORT=3330` `E2E_DEV_API_PORT=3331` `E2E_WEB_PORT=4221`

**Migration:** `0071_mcp_audit_client_app.sql`, journal `when` **1795150000022**. This is a starting point: recompute it from `origin/main` per the ground rules.

**Plan item:** P0-4, the first two bullets (`11-mcp-agents-plan.md`).

**Running beside you:** MCP-03 builds `packages/mcp` (a new package) and touches no API or database file. If you find you need one of its files, stop and say so in the PR.

---

## Stop check
1. Follow `docs/build-guide/prompts/mcp/MCP-ground-rules.md` in full.
2. **Why.** Rule 3 says everything is audited. Once an assistant can act as a user, the audit must say **which client** did it: the web app, the local MCP server, or (later) a hosted assistant. And the existing debounces must not let a person's row hide an assistant's, or the reverse.
3. **Scope:**
   - one nullable text column on `audit_event`;
   - setting it on every row the API writes for a request;
   - the view and sign-in debounces keyed on the client.

   Not in scope: field provenance (MCP-04), any screen. Showing the client on the timeline is out too: list it as a question.
4. **You own:**
   - `packages/db/src/schema/events.ts` (the column);
   - migration 0071 with its journal entry and snapshot;
   - `packages/db/src/repos/audit.ts` (`hasQuoteAuditSince`) and `packages/db/src/repos/events.ts` (`hasAuditSince`, `insertAuditEvent` if needed);
   - `apps/api/src/plugins/audit.ts` (`AuditMeta`, `auditMeta`, `recordAudit`, `AuditRecorder.scheduleView`);
   - `apps/api/src/auth/directory.ts` (`recordSignIn`, and the `lastSignInCheck` gate in `createIdentityService.resolve`) and its caller's meta;
   - their tests; `docs/data-dictionary.md` (generated).

## What the code does today (read 2026-12-07 at `0e83b855`, before MCP-01: re-read everything)

**The table.**
- `audit_event` (`packages/db/src/schema/events.ts` ~53) has `actor_id`, `actor_roles`, `action`, `entity`, `entity_id`, `quote_id`, `before`, `after`, `change_reason`, `ip`, `user_agent` and `request_id`. Nothing records which client app made the request; `user_agent` is whatever the caller sends.
- It is append-only: UPDATE and DELETE are revoked from `ccq_app` and blocked by a trigger.
- Its `jsonb` and array columns are copied to `audit_event_fabric` by an AFTER INSERT trigger (migration 0022). A **text** column needs no companion (rule 10).

**Request metadata.** `AuditMeta` (`apps/api/src/plugins/audit.ts` ~22) is `{ ip, userAgent, requestId }`, built by `auditMeta(req)` (~28). `recordAudit(db, actor, meta, entry)` (~66) writes the row.

**View debounce.**
- `AuditRecorder.scheduleView` (~118) keys the in-memory debounce on `${actor.userId}:${target.quoteId}` for `viewDebounceMs` (10 minutes, ~110).
- It then takes an advisory lock on `audit-view:<key>` and skips if `hasQuoteAuditSince(tx, userId, quoteId, 'view', since)` (`packages/db/src/repos/audit.ts` ~12) finds any row. That query filters on actor, quote, action and time only.

**Sign-in debounce.** Two layers, both keyed on the user alone:
- **In memory, first.** `createIdentityService.resolve` (`apps/api/src/auth/directory.ts` ~137-175) keeps `lastSignInCheck`, a map keyed on `user.userId`, and calls `directory.recordSignIn` only when that user has no entry from the last `SIGN_IN_WINDOW_MS` (8 hours, ~126). One identity service serves the whole app (`apps/api/src/app.ts` ~344), web and agent requests alike, so today a person's browser request marks the user and the assistant's first request on that instance never reaches `recordSignIn`.
- **In the database, second.** `recordSignIn` (~90) locks `audit-sign-in:<userId>` and skips if `hasAuditSince(tx, userId, 'sign_in', since)` (`packages/db/src/repos/events.ts` ~15) finds a row.
- The same function's provisioning `cache` is keyed on `identity.oid` and holds the `ProvisionedUser`, which is the same for web and agent requests.

**After MCP-01** (check it merged): `Actor` and `Identity` carry `channel` and `clientApp` (`web`, `mcp-local`, or an Entra MCP client id).

## What to build
1. **The column.** `audit_event.client_app text NULL`, documented: "Which client made the request: `web`, `mcp-local`, or an Entra MCP client id. Null on rows written before MCP-02 and on rows written by jobs."
   - The migration adds the column (`ADD COLUMN IF NOT EXISTS`) and nothing else: **no backfill**, because audit rows are never updated (rule 3).
   - Confirm the append-only trigger does not fire on `ALTER TABLE`, and that `fabricCompat.test.ts` accepts the column.
2. **Set it on every request row.**
   - `AuditMeta` gains `clientApp`; `auditMeta(req)` takes it from `req.actor`; `recordAudit` writes it.
   - Sign-in rows get it from the identity.
   - Rows written by jobs (`apps/api/src/jobs/*`) and the system leave it null, unless the code shows a better value (record it as a deviation).
   - Find every other writer of `audit_event` (`grep -rn insertAuditEvent`) and say in the PR what each now writes.
3. **The debounces include the client.**
   - `scheduleView`: key `${userId}:${clientApp}:${quoteId}`, the lock key to match, and `hasQuoteAuditSince` gains a `clientApp` filter (`IS NOT DISTINCT FROM`, so null matches null).
   - `createIdentityService.resolve`: key `lastSignInCheck` on `${user.userId}:${clientApp}` (the rollback on a failed write uses the same key). Take `clientApp` from the **current request's** `Identity`, never from the oid-keyed provisioning `cache` or the `ProvisionedUser` it holds: a cache hit from a web request must not make an agent request look like web.
   - `recordSignIn`: receives the client, locks `audit-sign-in:<userId>:<clientApp>`, and `hasAuditSince` filtered the same way.
   - Every other caller of these two helpers keeps its behaviour: pass the client where it has one, or make the filter optional and say which you chose.

## Tests
- **Migration integration test** (as `fb34-migration.int.test.ts`):
  - on a database with existing audit rows, the column appears and old rows are null and unchanged;
  - re-running the migration is a no-op;
  - an UPDATE on `audit_event` is still refused.
- **Audit integration:**
  - a web request writes `client_app = 'web'`;
  - a dev request with `x-dev-client: mcp-local` writes `mcp-local`;
  - an Entra test token with a listed MCP `azp` writes that id.
- **Debounce:**
  - a web view and an agent `GET /quotes/:quoteNumber` of the same quote within 10 minutes write **two** view rows;
  - two web views in that window still write **one**;
  - a web and an agent sign-in in one window write two sign-in rows; two web sign-ins still write one. Test this **through `createIdentityService().resolve`** (and once through the API), not by calling `recordSignIn` directly, so the in-memory gate is covered: web first then agent, and agent first then web, on one identity service, with the provisioning cache warm.
- `pnpm build && pnpm release:upgrade-check`; the Fabric guard tests; `pnpm db:dictionary`.

## Questions for Ben (draft in the PR)
- Should the quote timeline or the audit export show the client ("via assistant")? Not built here.

## Done when
- [ ] `audit_event.client_app` exists, mirror-safe, with no backfill; migration 0071 passes `release:upgrade-check` and its own integration test
- [ ] every request-written audit row records the client (web, local MCP, Entra MCP id); job rows are null
- [ ] a person's view or sign-in never hides an assistant's, and the reverse; same-client debouncing is unchanged
- [ ] data dictionary regenerated; `01-architecture.md` §5 notes the column; `pnpm verify` passes; close-out done (ground rules)
