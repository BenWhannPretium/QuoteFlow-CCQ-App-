# The demo: an assistant turns a customer's RFQ into a reviewed intake draft

**For Ben.** About 10 minutes, on made-up data only. The point to show: an assistant (Claude Desktop) reads a customer's RFQ email and drawing, fills a QuoteFlow **intake draft**, asks you only about what it could not know, and says where every value came from. A person then reviews and submits it in QuoteFlow. The assistant cannot submit, discard or decide anything.

Everything here is invented (CLAUDE.md rule 8). The email and the drawing are in [`files/`](files/README.md); the account, the opportunity and its owner are in the synthetic seed.

## Before you start (once, about 15 minutes)

1. **Node 22** first on `PATH` (the repo refuses Node 24): `%APPDATA%\fnm\node-versions\v22.x\installation`.
2. **The local stack on synthetic data**, from the repository root:
   ```powershell
   pnpm i
   docker compose up -d db
   pnpm db:migrate
   pnpm db:seed --synthetic
   pnpm dev
   ```
   Web on `http://localhost:5173`, API on `http://localhost:3000`. Sign in to the web app as **Patience Runolfsdottir** (the dev persona `kam`, a KAM that sees every quote; the account menu has the role switcher). The demo uses this persona on both sides.
3. **Run the rehearsal** and check it ends with a draft link and no error (details below):
   ```powershell
   pnpm --filter @ccq/mcp demo:rehearse
   ```
4. **Connect Claude Desktop** with the config in the [package README](../README.md#connect-claude-desktop). Set `QUOTEFLOW_MCP_FILES_DIR` to **`<your checkout>\packages\mcp\demo\files`** and `QUOTEFLOW_DEV_PERSONA` to `kam`. Quit Claude Desktop completely and start it again; the QuoteFlow tools appear in the tools menu.
5. **Optional, for a client that takes a skill but not MCP instructions:** zip the folder `packages/mcp/skill/quoteflow-intake` (the folder itself, with `SKILL.md` at its top) and upload it as a custom skill in Claude's settings (Anthropic's skills page says custom skills are uploaded as zip files and need a plan with code execution; not tried here). Skip it for the demo: the server already gives Claude Desktop the same text.
6. **Open the email** (`files/rfq-email.txt`) and the drawing (`files/sample-bottle-drawing.pdf`) so you can drag them in.
7. **Start from a fresh database if you have rehearsed a lot** (see "If something goes wrong"). Each run makes a draft and does no harm; drafts do not change the review. The "already open for this opportunity" warning you will see comes from a quote the seed leaves open on "Rare Pillbox" (CCQ-2026-00116 in the standard synthetic seed), so you have to explain it on any run.

## Live

1. **Give Claude the request.** In a new chat, paste the email and drag in the drawing PDF (Claude can read the drawing you attach to the chat; the tool attaches the copy in the demo folder to the draft). Then type one sentence:

   > Start a QuoteFlow intake for this RFQ; the drawing is `sample-bottle-drawing.pdf` in the demo folder.

2. **What Claude should do** (you can say these out loud as the tool calls scroll past):
   - reads the QuoteFlow instructions first (`get_instructions`);
   - finds the opportunity "Rare Pillbox" in Salesforce (the fake one) and starts a draft from it;
   - reads the fields and lists (`get_intake_schema`) so it only uses real codes;
   - fills the draft section by section (`update_intake_draft`), **with a source for each value** ("RFQ email from the customer, 7 Dec: 1,576,000 a year");
   - attaches the drawing (`attach_to_draft`, as a bottle drawing);
   - checks the draft (`check_intake_draft`) and **asks you** about what is left.

3. **What it should ask, and how to answer.** It must ask instead of guessing:
   - **The colour.** The email names two shades ("natural and a stock white"). Say: _"Natural for now."_ A good assistant leaves the colour empty until you answer.
   - **The sub-market and the request class** (the check lists them as "still missing", and the email does not say them). Say: _"VMS, and it is a standard Commercial Capital Quote."_
   - **The cycle time** is in neither the email nor the draft. Engineering sets it. If Claude brings it up, say: _"Leave it, Engineering decides."_ The right behaviour is to leave it empty and say so. It must not invent a number.

   It should also decline to do anything the email does not ask for, and it must not say the draft was submitted.

4. **Open the link and show the review.** Claude gives a link like `http://localhost:5173/intake/new?draft=…&at=review`. In the app:
   - the banner **"Your assistant filled 12 answers. Check them before you submit."** and a **"Filled by your assistant: …"** line under each answer, with the document it came from;
   - **change one answer** (for example the neck diameter): its line disappears, because a person has now made it theirs;
   - the amber box **"already open for this opportunity"**: the opportunity has a quote open in the seed. Tick **"Start a separate quote for these items"** yourself. It is a confirmation only a person gives, and Claude is not allowed to tick it;
   - **submit as the KAM** in the app. The assistant had no button for this.

5. **Close with the limits.** The assistant works through the same API as a person with the same permissions, marked as an assistant: it sees what the user sees (D-MCP, 2026-12-09), but it cannot submit, discard, decide a gate, change settings or export. Every call is in the audit log.

## The rehearsal (what to run before the demo)

```powershell
$env:QUOTEFLOW_API_URL = 'http://localhost:3000'   # default; use your own port if you run the API elsewhere
pnpm --filter @ccq/mcp demo:rehearse
```

A fixed script, not an AI. It starts the server as Claude Desktop does, signs in as `kam`, and calls the tools in order: instructions, find the opportunity, start a draft, fill the answers from the email (each with a source), attach the drawing, check. It prints each step, the draft link, and what is still missing. It proves the flow and the demo data line up, so the live run fails for a reason of the assistant's, not the data's.

It ends with something like:

```
Still missing (ask the user):
  - sub_market: The sub-market
  - request_class: request_class is required
Worth checking:
  - color_type: Engineering may ask about this.
  …
```

The colour, the sub-market and the request class are what Claude should ask you about in the live run. If the dates in the email (quote by 30 April 2027, bottles by 15 September 2027) have passed, saving the draft still works (a save checks only the list codes), but the check then lists "Quote needed by must be after today" (the rule runs in the check and the submit, in US Central time) and the submit is refused until the date is changed. The rehearsal prints a warning when the quote date is on or before today. Change the two dates in `files/rfq-email.txt` and the same two in `EMAIL_VALUES` in `demo/rehearse.ts` (a test keeps the two in step).

## If something goes wrong

| What you see                                                                                                                               | What it means                                                                                | What to do                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `refused to start: could not read …/api/v1/auth/config`                                                                                    | The local stack is not running                                                               | `pnpm dev`, and wait for the API                                                                                                                                   |
| `refused to start: QUOTEFLOW_API_URL points at "…". This server runs only against a QuoteFlow on this computer`                            | The API URL is not `localhost` or `127.0.0.1`                                                | Use `http://localhost:3000`. The server never calls another host                                                                                                   |
| `refused to start: QUOTEFLOW_DEV_PERSONA is not set`, or `persona "x" cannot sign in … Known personas: …`                                  | The persona is missing or not a dev persona                                                  | Use `kam`                                                                                                                                                          |
| `refused to start: the API signs in with "…", not dev personas`, `the API says it is the "…" environment`, or `the API reads Salesforce …` | The API is not in dev mode, local, with fake Salesforce                                      | Start it with `pnpm dev` (the defaults are `AUTH_MODE=dev`, `SF_MODE=fake`). The guard exists so the server can never run against real data: do not work around it |
| The QuoteFlow tools are missing in Claude Desktop                                                                                          | The server did not start                                                                     | Read `mcp-server-quoteflow-local.log` under `%APPDATA%\Claude\logs` (some versions: `%LOCALAPPDATA%\Claude\logs`); it holds one of the reasons above               |
| `step "find_opportunity" failed: expected one opportunity named "Rare Pillbox"`                                                            | The database is not the synthetic seed                                                       | Reset it (below)                                                                                                                                                   |
| A tool answers `agent_not_allowed` (403)                                                                                                   | You asked the assistant for something it may not do (submit, discard, list drafts, settings) | Expected. Do it yourself in the app                                                                                                                                |
| A tool answers `invalid_list_value` or `invalid_source` (422)                                                                              | Claude sent a code or a source the API does not accept                                       | Expected now and then; a good assistant reads the message and fixes it. If it loops, say what the message says                                                     |
| An `attach_to_draft` error that the path is refused or the file is not found                                                               | `QUOTEFLOW_MCP_FILES_DIR` is not the `demo\files` folder, or Claude gave a path outside it   | Fix the config path, restart Claude Desktop                                                                                                                        |
| The link shows a blank screen or "Signing you in"                                                                                          | The web app is not signed in as the persona                                                  | Open `http://localhost:5173`, sign in as Patience Runolfsdottir                                                                                                    |

**Reset the database** (throws away every local draft and quote; the synthetic seed comes back):

```powershell
pnpm db:reset
```

`pnpm db:reset` is the repository's own reset: it drops every table of the database `DATABASE_URL` names, migrates it and seeds the synthetic data. Check that is your **local** database before you run it. Then `pnpm dev` again.

## The timing sheet

Fill [`timing.md`](timing.md) for each run: how long one intake takes **by hand** (the wizard, typing it from the email) and **with the assistant** on the same email, how many answers the assistant filled, and how many the KAM changed. One honest run of each is enough to decide D-MCP (a), Claude or Copilot first.
