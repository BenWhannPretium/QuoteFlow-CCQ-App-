# MCP-05 · Demo kit and Claude skill: a made-up RFQ to demo with, a script to follow, a timing sheet, and the instructions packaged as a skill

**Run with:** Claude Code · **Sonnet 5.5** · **high** effort · **Wave 4.** It starts after MCP-04 merges · one draft PR · branch `claude/mcp-05-demo-and-skill`

**Ports:** Postgres `5485` · the API you start for the rehearsal uses **3362**

**Migration:** none.

**Plan items:** P0-5 (the skill packaging) and P0-6 (the demo) (`11-mcp-agents-plan.md`).

---

## Stop check
1. Follow `docs/build-guide/prompts/mcp/MCP-ground-rules.md` in full.
2. **Why.** Ben needs to show, in about 10 minutes and on synthetic data only, that an assistant turns a customer's RFQ into a reviewed intake draft faster than typing it. He also needs the same working instructions as a Claude skill, as a fallback for clients that do not take instructions from the MCP server.
3. **Scope:**
   - made-up demo inputs;
   - a scripted rehearsal that runs the whole flow through the MCP server;
   - a demo script and a timing sheet for Ben;
   - the skill, generated from `instructions.md`.

   Not in scope: any change to tools, routes, schema or screens. If the rehearsal finds a bug, write it up under "Waiting on" with the failing step, and fix it only if it is in `packages/mcp` and a few lines.
4. **You own:** `packages/mcp/demo/`, `packages/mcp/skill/`, a script in `packages/mcp/package.json`, and the README section on the demo.

## What the code does today (after MCP-01 to MCP-04: re-read everything)
- `packages/mcp` has the stdio server, the nine tools, `src/instructions.md` (served by `get_instructions` and the `fill_intake_from_rfq` prompt), and `update_intake_draft` with `sources`.
- `attach_to_draft` reads files only from `QUOTEFLOW_MCP_FILES_DIR`.
- The attachment kinds allowed on a draft are config (`attachment_kinds_by_place.intake`). The accepted file types are in `packages/domain/src/attachments/file-types.ts`: read them before choosing the drawing's format.
- `pnpm db:seed --synthetic` seeds personas and fake Salesforce opportunities.

## What to build

### 1. Demo inputs (`packages/mcp/demo/files/`), all made up
- **`rfq-email.txt`:** a customer's RFQ email of about 250 words, from an obviously fictional company (for example "Northwind Bottling"). It should hold:
  - a bottle request with height, diameter, gram weight, neck finish, resin and colour;
  - an annual volume and a target start date;
  - the ship-to city;
  - one thing it does **not** say (the cycle time) and one it says ambiguously (the colour, two shades). The demo then shows the assistant asking instead of guessing.

  Match the opportunity it refers to to one the synthetic seed creates: name the seed's account or opportunity, which you read from `sfFixture.ts` / `opportunities.ts`.
- **A one-page drawing** of the same bottle, in a type the draft accepts. Generate it with a small script that uses only dependencies already in the repo, or write a minimal file by hand, and commit the output. Label it "SAMPLE: not a real part".
- No real customer, person, part number, price or drawing (rule 8). Add a `README.md` in `files/` saying so.

### 2. The rehearsal (`pnpm --filter @ccq/mcp demo:rehearse`)
A script that starts the stdio server with `QUOTEFLOW_MCP_FILES_DIR` set to `demo/files` and a KAM persona, then acts as a scripted client:
1. `get_instructions`;
2. `find_opportunity` for the seeded opportunity;
3. `start_intake_draft`;
4. `update_intake_draft` with the values the email states, each with a source;
5. `attach_to_draft` for the drawing;
6. `check_intake_draft`.

It prints the draft link and what is still missing. It is a fixed script, not an AI: it proves the flow and the data line up. Run it once against a local API (port 3362, synthetic seed) and paste the output in the PR.

### 3. The demo script (`packages/mcp/demo/README.md`)
For Ben, in plain steps:
- **Before:** `pnpm dev`, the seed, the Claude Desktop config from the package README, a KAM persona.
- **Live:**
  1. paste the email into Claude Desktop with one sentence ("Start a QuoteFlow intake for this RFQ; the drawing is in the demo folder");
  2. what Claude should do;
  3. the two questions it should ask (cycle time, colour);
  4. open the link, show the "Filled by your assistant" markers, fix one answer, submit as the KAM in the app.
- **If something goes wrong:** the guard messages and what each means; resetting the database.
- **The timing sheet:** a table for Ben to fill:

  | Run | By hand: minutes | With the assistant: minutes | Answers filled by the assistant | Corrected by the KAM | Notes |
  |---|---|---|---|---|---|

  Put it in `packages/mcp/demo/timing.md`, empty.

### 4. The skill (`packages/mcp/skill/quoteflow-intake/SKILL.md`)
- Generated from `src/instructions.md` by a script (`pnpm --filter @ccq/mcp skill:build`), with YAML front matter: `name: quoteflow-intake`, and a one-line `description` saying when to use it (a customer RFQ or project email to turn into a QuoteFlow intake). **[unverified]** the current SKILL.md front-matter fields: check the current Claude skills docs and say which version you checked.
- The skill says it needs the QuoteFlow MCP server connected, and tells the assistant to call `get_instructions` when it is, since the server's text wins if they differ.
- A unit test fails when `SKILL.md` and `instructions.md` differ (apart from the front matter and the "needs the server" lines).

## Actions outside the code (Ben, in the PR as a checklist)
- [ ] Connect Claude Desktop with the README's config and run the live demo once.
- [ ] Time one intake by hand and one with the assistant on the same email; fill `timing.md`.
- [ ] Decide D-MCP (a), Claude or Copilot first, using the result.

## Done when
- [ ] made-up email and drawing committed, matching a seeded opportunity, marked as samples
- [ ] `demo:rehearse` runs the whole flow against a local API, and its output is in the PR
- [ ] the demo script and an empty timing sheet are in `packages/mcp/demo/`
- [ ] `SKILL.md` is generated from `instructions.md`, and a test keeps them equal
- [ ] `pnpm verify` passes; close-out done (ground rules), including the "Actions outside the code" list in the PR
