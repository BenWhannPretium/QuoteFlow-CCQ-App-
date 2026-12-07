# MCP-04 · Where each value came from: field provenance for assistant-filled intake answers, shown in the wizard and cleared when a person edits the field

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **Wave 3.** It starts after MCP-02 **and** MCP-03 merge · one draft PR · branch `claude/mcp-04-field-provenance`

**Ports:** Postgres `5484` · `E2E_PORT=3350` `E2E_DEV_API_PORT=3351` `E2E_WEB_PORT=4241`

**Migration:** `0072_mcp_field_provenance.sql`, journal `when` **1795150000023**. This is a starting point: recompute it from `origin/main` per the ground rules (MCP-02's 0071 lands first).

**Plan item:** P0-4, the provenance bullet (`11-mcp-agents-plan.md`).

---

## Stop check
1. Follow `docs/build-guide/prompts/mcp/MCP-ground-rules.md` in full.
2. **Why.** Engineers and pricers will trust an assistant-filled answer only if they can see where it came from ("from the RFQ email, 11/3") and that a person has looked at it. The KAM needs to see at a glance which answers the assistant filled, so they review those first.
3. **Scope:**
   - one table;
   - an optional `sources` list on the draft PATCH, accepted from agent requests only;
   - clearing a field's source when a person edits it;
   - carrying the sources over on submit;
   - a marker in the intake wizard;
   - the `sources` argument on MCP-03's `update_intake_draft` tool.

   Not in scope: markers anywhere but the wizard (list it as a question), engineering or capacity fields (later phases), any change to who may edit or submit.
4. **You own:**
   - the new table in `packages/db/src/schema/workflow.ts` (append), migration 0072 with journal and snapshot, RLS;
   - `PatchIntakeDraftBody` in `packages/contracts/src/intake.ts` (an optional field) and the draft response;
   - the intake service's `patch` and `submitInTx` (`apps/api/src/services/intake.ts` ~536, ~732);
   - `apps/web/src/intake/marks.tsx` (a third mark) and where the wizard builds its marks;
   - `update_intake_draft` in `packages/mcp`;
   - their tests; `docs/data-dictionary.md` (generated).

## What the code does today (read 2026-12-07 at `0e83b855`, before MCP-01 to MCP-03: re-read everything)

**Drafts.**
- `quote_draft` (`packages/db/src/schema/workflow.ts` ~1235) holds a KAM's draft. It is visible only to its creator (plus Admin, read-only), enforced by RLS.
- `PATCH /quotes/drafts/:id` replaces the given top-level fields (`PatchIntakeDraftBody`) and returns the draft with its evaluation. The web wizard autosaves through it (`apps/web/src/intake/useIntakeDraft.ts`, `draft-save.ts`).
- Submit (`intake.ts` `submit` ~632, `submitInTx` ~732) creates the quote and its items. Draft items have item keys (UUIDs, `ITEM_KEY` in contracts).

**A precedent: FB-38's field flags.**
- `quote_field_flag` (`workflow.ts` ~2648) keys a flag on `field_key` (the wizard field key, snake_case, `FLAGGABLE_INTAKE_FIELDS` in `packages/domain/src/field-flags`) and `item_key` (null for a request-level field).
- The wizard shows flags through `IntakeMarksContext` (`apps/web/src/intake/marks.tsx`): marks keyed by element id `intake-<field>`, rendered by `FieldMarks` on the enclosing `[data-field]` element.

Follow both: the same field keys, the same marks mechanism.

**Discarding a draft.** `DELETE /quotes/drafts/:id` runs `IntakeService.remove` (`apps/api/src/services/intake.ts` ~606): it removes the draft's files (`attachments.removeDraftFiles`), then **hard-deletes** the open draft row (`deleteOpenQuoteDraft`, `packages/db/src/repos/intake.ts` ~53), then writes an audit row. Submitted drafts are never deleted. `attachment.draft_id` survives this with `onDelete: 'set null'` (`packages/db/src/schema/workflow.ts` ~1946) and a CHECK that the row still has a quote, a draft or `removed_at`. Follow the same pattern.

**After MCP-01 to MCP-03** (check they merged):
- `actor.channel` and `actor.clientApp` exist, and `audit_event.client_app` is written.
- `update_intake_draft` in `packages/mcp` calls the PATCH.

## What to build

### 1. The table `intake_field_source`
Name it differently if the code suggests a better one; say so.

| Column | Type | Note |
|---|---|---|
| `id` | uuid v7 | |
| `draft_id` | → `quote_draft`, `onDelete: 'set null'` | kept after submit (the draft row stays as the intake record); null only after the draft is discarded |
| `quote_id` | → `quote`, set on submit | |
| `field_key` | text | the wizard field key, as `quote_field_flag` |
| `item_key` | text, null | for an item field |
| `source_kind` | text | one of a **config** list (rule 4): seed `email`, `drawing`, `bid_file`, `salesforce`, `other`, provisional |
| `source_note` | text, ≤ 200 chars | e.g. "RFQ email from the customer, 3 Nov" |
| `client_app` | text | from the actor |
| `filled_by` | → user | the person the assistant acted for |
| `filled_at` | timestamptz | |
| `cleared_at`, `cleared_by` | | set when a person edits the field, an agent re-sets it without a source, or the draft is discarded |
| `cleared_reason` | text, null | `edited`, `replaced` or `discarded` (a CHECK); set with `cleared_at` |

- Mirror-safe: no jsonb, no arrays, no unbounded numeric (rule 10).
- **RLS:** a draft's rows are visible as the draft is (creator, Admin read-only); after submit, as the quote is (`app_quote_visible`).
- Rows are only inserted, and cleared by setting `cleared_*`; never deleted.
- A CHECK, as on `attachment`: `quote_id is not null or draft_id is not null or cleared_at is not null`, so a row orphaned by a discard is always a cleared one.

### 2. Writing it
- `PatchIntakeDraftBody` gains optional `sources: { fieldKey, itemKey?, kind, note }[]`. Each must name a field that the same request also sets.
- **Accept it only from an agent request** (`actor.channel === 'agent'`). From a web request it is a 422 with a plain detail; the web app never sends it.
- In the same transaction as the patch:
  - insert the rows;
  - for an agent patch that sets a field **without** a source, clear any open source on that field;
  - for a **web** patch that changes a field's value, clear its open source (`cleared_by` = the person). A web autosave that resends an unchanged value clears nothing. Compare the stored value, not the request.
- **Submit** copies the open rows to the quote (`quote_id` set, `draft_id` kept for history) and maps draft item keys to the quote's items, as FB-38 maps flags. Cleared rows stay with the draft.
- **Discard keeps working.** In `IntakeService.remove`, in the same transaction and **before** `deleteOpenQuoteDraft`, clear the draft's open rows (`cleared_reason = 'discarded'`, `cleared_by` = the person). The delete then sets their `draft_id` to null; no row is deleted and the discard never fails on the new table. After a discard, the rows are visible to Admin only (no draft or quote to follow); say so in the RLS policy and `01-architecture.md` §5.
- **Audit:** each insert and clear is in the draft's audit `after` (or its own `audit_event` row): pick one, say which.
- The draft `GET`/`PATCH` response gains `sources`: the open rows, for the wizard.

### 3. The marker in the wizard
- `IntakeMarks` gains `assisted: Map<elementId, { kind, note }>`, filled from the draft's open sources. `FieldMarks` shows a small, quiet line under the field: **"Filled by your assistant: <note>"**, with an icon and a `data-assisted` attribute on the field. It must be visually distinct from a missing (red) or flagged mark, and it is not an error: no `aria-invalid`.
- When the KAM edits the field, the marker goes as soon as the autosave returns.
- At the top of the review step, one line when any open source exists: "Your assistant filled N answers. Check them before you submit." It links to the first one.
- Words are short and plain (the FB ground rules, "Words on screen").

### 4. The tool
`update_intake_draft` gains an optional `sources` argument with the same shape. Its description and `instructions.md` say to give a source for every value taken from the customer's material, and none for a value the user typed in the chat.

## Tests
- **Migration integration:** a fresh database and one with drafts in place; a re-run; RLS (another KAM cannot see the rows; Admin reads; after submit, scope as the quote).
- **Service and route integration:**
  - an agent patch with sources inserts rows;
  - a web patch with `sources` is 422;
  - a web change clears and an unchanged autosave does not;
  - an agent re-set without a source clears;
  - submit carries open rows to the quote, items mapped;
  - **discard:** an agent-filled draft with open sources is discarded by its KAM: 204 (not 500), the rows remain with `draft_id` null, `cleared_reason = 'discarded'`, and only Admin can read them;
  - the permission matrix is unchanged (the route already exists).
- **Unit:** the mark mapping from sources to element ids (request and item fields).
- **Playwright:**
  1. seed a draft with two sources through the API as an agent;
  2. open it as the KAM: two markers and the review-step line;
  3. edit one field: its marker goes and the line says 1;
  4. check at 1366 × 768 and 390 px, light and dark, axe clean.
- **MCP:** the integration test from MCP-03 passes `sources` and reads them back.

## Questions for Ben (draft in the PR)
- Should the marker also show on the quote page after submit, for Engineering and Pricing? Not built here.
- Are the seeded source kinds right?

## Done when
- [ ] `intake_field_source` exists, mirror-safe, with RLS like drafts then quotes; migration 0072 passes `release:upgrade-check` and its own integration test
- [ ] only agent requests can write sources; a person's real edit clears the field's source; an unchanged autosave does not
- [ ] submit carries open sources to the quote; discarding an assistant-filled draft works and keeps its sources as cleared history
- [ ] the wizard marks assistant-filled answers and counts them on the review step; the Playwright path passes in both themes and sizes
- [ ] `update_intake_draft` sends sources, and the instructions say when; `pnpm verify` passes; close-out done (ground rules)
