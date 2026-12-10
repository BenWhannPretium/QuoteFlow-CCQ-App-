# `@ccq/mcp`: QuoteFlow for AI assistants (local, Phase 0)

A local **MCP server** (Model Context Protocol) that lets an AI assistant on your computer (Claude Desktop or Claude Code) fill a QuoteFlow **intake draft** from a made-up customer request, through the QuoteFlow API. Plan: [`docs/build-guide/11-mcp-agents-plan.md`](../../docs/build-guide/11-mcp-agents-plan.md), step MCP-03.

The same tools are also served **hosted**, by the QuoteFlow API itself at `POST /mcp`, for Claude's custom connector (MCP-07): see [Hosted (Claude custom connector)](#hosted-claude-custom-connector). Everything else on this page is about the local server.

## What it is and is not

- **Local only.** It talks over stdio to an assistant on this computer, and over HTTP to a QuoteFlow API on `localhost` or `127.0.0.1`. Nothing is hosted, and there is no Entra sign-in: it signs in as a dev persona (`AUTH_MODE=dev`).
- **Synthetic data only.** It refuses to start unless the API says it is a local, dev, fake-Salesforce stack (the guard, below). The local database must be the synthetic seed (`pnpm db:seed --synthetic`, CLAUDE.md rule 8). The guard cannot see the database, so this part is up to you.
- **Drafts only.** Its tools start, fill and check an intake draft, attach files to it, and read opportunities, config and quotes. No tool submits, discards or lists drafts, decides a gate or changes anything else. The API enforces the same for every assistant request (MCP-01: `x-dev-client: mcp-local` marks it as an assistant, which reaches only ten routes; MCP-06: it refuses a confirmation only a person gives, and `GET /me` says the request is an assistant's). A person reviews and submits the draft in QuoteFlow.
- **It sees what the user sees** (D-MCP, 2026-12-09). On the routes it reaches, an assistant reads exactly what its user reads in the web app, prices, margins and capital figures included; Finance's assistant sees what Finance sees. MCP-01 stripped the figures from an assistant's reads; MCP-06 removed that. Only actions are limited.

## The tools

Each tool calls one API route as the persona, marked as an assistant.

| Tool                  | Route                                 | What it does                                                                                                                                                                                                                                                                          |
| --------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_instructions`    | none                                  | The working instructions ([`src/instructions.md`](src/instructions.md)). Every other tool says to call it first                                                                                                                                                                       |
| `get_intake_schema`   | `GET /config/public`                  | The draft's fields as JSON Schema (from the contracts), each list-backed field's **active** codes and labels, the intake settings and the file kinds a draft takes. It leaves out the fields the opportunity sets, the deprecated ones and the confirmations, and says so (`leftOut`) |
| `find_opportunity`    | `GET /salesforce/opportunities`       | Search the (fake) Salesforce opportunities                                                                                                                                                                                                                                            |
| `get_opportunity`     | `GET /salesforce/opportunities/:id`   | One opportunity, its account and product specifications, and the `prefill` a draft takes from it                                                                                                                                                                                      |
| `start_intake_draft`  | `POST /quotes/drafts`                 | A new draft (it needs `sfOpportunityId`, rule 6). Returns its id and its link                                                                                                                                                                                                         |
| `update_intake_draft` | `PATCH /quotes/drafts/:id`            | Sets the fields given (each replaces the stored one) and returns the check. MCP-04: optional `sources`, where each value from the customer's material came from (see below)                                                                                                           |
| `check_intake_draft`  | `GET /quotes/drafts/:id`              | The draft and its check: "still missing" and "worth checking"                                                                                                                                                                                                                         |
| `attach_to_draft`     | `POST /quotes/drafts/:id/attachments` | Uploads a file from `QUOTEFLOW_MCP_FILES_DIR` only                                                                                                                                                                                                                                    |
| `get_quote`           | `GET /quotes/:quoteNumber`            | A quote, read only: what the user reads in QuoteFlow, figures included (MCP-06)                                                                                                                                                                                                       |

The prompt **`fill_intake_from_rfq`** serves the same text as `get_instructions`.

The draft link is `<QUOTEFLOW_WEB_URL>/intake/new?draft=<id>&at=review`: the wizard opens the draft at its review step.

**Sources (MCP-04).** `update_intake_draft` takes `sources`: one `{ fieldKey, item or itemKey, kind, note }` per answer the same call sets from the customer's material, and none for a value the user typed in the chat (the tool's description and `instructions.md` say so). `fieldKey` is an answer from `get_intake_schema`'s `sources.answers` (e.g. `resin` covers `resin` and `resinCustomerSpecified`), `kind` a code from `sources.kinds` (the `intake_source_kind` value list, provisional). `item` is a position (1 = first) in the `items` sent in the same call, which the tool turns into that item's key, since the assistant does not know the key of an item it has just added. The API checks the rest (422 `invalid_source`). The draft's view returns the open sources, each item's with its `item` position. QuoteFlow marks those answers in the wizard until a person changes them (`01-architecture.md` §3.5).

The tools check what the assistant sends with the same contracts the web app uses, strictly: an unknown field name is refused, and so are the confirmations only a person gives (`separateQuoteConfirmed`, `estAnnualVolumeConfirmed`, `noChannelConflictConfirmed`). The API then checks everything again. When the API refuses something, the tool returns its `detail` and `code`, marked as an error, so the assistant can tell you.

## How to run it

1. **Node 22.** The repo refuses Node 24. On Ben's machine, put the fnm Node 22 first on `PATH` (`%APPDATA%\fnm\node-versions\v22.x\installation`; `fnm list` shows the versions installed).
2. **The local stack on synthetic data:**
   ```powershell
   pnpm i
   docker compose up -d db
   pnpm db:migrate
   pnpm db:seed --synthetic
   pnpm dev
   ```
   `pnpm dev` runs the API on `:3000` with `AUTH_MODE=dev` and `SF_MODE=fake` (the defaults outside production) and the web app on `:5173`.
3. **Try the server by hand** (it waits for an MCP client on stdin; `Ctrl+C` stops it):
   ```powershell
   $env:QUOTEFLOW_DEV_PERSONA = 'kam'; pnpm mcp:local
   ```
   It prints one line to stderr when it is ready, or why it refused.

### Settings (environment variables)

| Variable                  | Default                 | Meaning                                                                                                                                           |
| ------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `QUOTEFLOW_DEV_PERSONA`   | **required**            | The dev persona the assistant acts as. Use a KAM: `kam` (sees every quote), `kam-owner` or `kam-region`. `GET /api/v1/auth/config` lists them all |
| `QUOTEFLOW_API_URL`       | `http://localhost:3000` | The local API. Only `localhost` and `127.0.0.1` are accepted                                                                                      |
| `QUOTEFLOW_WEB_URL`       | `http://localhost:5173` | The web app, for the draft link                                                                                                                   |
| `QUOTEFLOW_MCP_FILES_DIR` | none (attaching is off) | The only folder `attach_to_draft` may read, by a path relative to it. See [Files](#files)                                                         |

### Files

`attach_to_draft` takes a path **relative to** `QUOTEFLOW_MCP_FILES_DIR`, such as `rfq/drawing.pdf`. The assistant chooses the path (and may be reading a customer's email), so:

1. it is refused from its text alone, before anything on disk is touched, when it is a network (UNC) or device path (`\\host\share\…`, `//host/…`, `\\?\…`, `\\.\…`; opening one on Windows can send your sign-in to that host), a drive-letter path (`C:\…`, `C:…`), any absolute path (even one inside the folder), holds `..` or a NUL character, or resolves outside the folder;
2. only then is it resolved through every link, and refused again if a link or junction leads out of the folder;
3. a file over QuoteFlow's 100 MB limit is refused before it is read.

## Connect Claude Desktop

Claude Desktop starts the server itself, so give it **absolute paths**: Node 22's `node.exe`, and the launcher `packages/mcp/quoteflow-mcp.mjs` in your checkout. The launcher loads tsx from this package, so it works from any folder. (Desktop's config takes `command`, `args` and `env`; no working-folder setting is documented.)

Open **Settings → Developer → Edit Config** (`%APPDATA%\Claude\claude_desktop_config.json` on Windows, `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS) and add:

```json
{
  "mcpServers": {
    "quoteflow-local": {
      "command": "C:\\Users\\<you>\\AppData\\Roaming\\fnm\\node-versions\\v22.23.3\\installation\\node.exe",
      "args": ["C:\\Users\\<you>\\code\\QuoteFlow\\packages\\mcp\\quoteflow-mcp.mjs"],
      "env": {
        "QUOTEFLOW_DEV_PERSONA": "kam",
        "QUOTEFLOW_API_URL": "http://localhost:3000",
        "QUOTEFLOW_WEB_URL": "http://localhost:5173",
        "QUOTEFLOW_MCP_FILES_DIR": "C:\\Users\\<you>\\code\\QuoteFlow\\packages\\mcp\\demo\\files"
      }
    }
  }
}
```

`packages/mcp/demo/files` holds the made-up RFQ and drawing (MCP-05); any folder of synthetic files works. Quit Claude Desktop completely and start it again. The QuoteFlow tools then appear in the chat's tools menu. If the server refused to start, its reason is in `mcp-server-quoteflow-local.log` under `%APPDATA%\Claude\logs` (some versions use `%LOCALAPPDATA%\Claude\logs`).

## Connect Claude Code

From the repository root (`--scope local`, the default, keeps it to you and this project):

```powershell
claude mcp add --transport stdio --env QUOTEFLOW_DEV_PERSONA=kam --env QUOTEFLOW_MCP_FILES_DIR="$PWD\packages\mcp\demo\files" quoteflow-local -- node "$PWD\packages\mcp\quoteflow-mcp.mjs"
```

`node` must be Node 22 in the shell Claude Code starts from (or give the absolute path to `node.exe`, as above). Check it with `claude mcp list`, or `/mcp` inside a session.

Checked against the Claude Code MCP page (`code.claude.com/docs/en/mcp`) and the MCP "Connect to local MCP servers" page (`modelcontextprotocol.io/docs/develop/connect-local-servers`) on 2026-12-07; neither page shows a version or date.

## Hosted (Claude custom connector)

MCP-07 (2026-12-10). The QuoteFlow API serves these tools itself at **`POST /mcp`** (Streamable HTTP, stateless, JSON responses), so Claude in the browser, the desktop app or a phone can fill a draft as the signed-in user. No new Azure resource: it is a route on the existing App Service (`apps/api/src/mcp/`). It exists only under `AUTH_MODE=entra`.

**Nothing works until Ben acts** (`docs/build-guide/12-mcp-entra-it-request.md` §2 and §6): IT registers `QuoteFlow-MCP-Claude`, Ben pre-authorizes it on `QuoteFlow-API` and lists its client id in `ENTRA_MCP_CLIENT_IDS` on **test**. With that setting empty (the default, and today on every environment), `/mcp` refuses every token. The Entra side has open points (the identifier URI, the RFC 8707 `resource`, below and in `11` "Claude's custom connector"), so the first sign-in is Ben's walk-through, not a user's.

### Set it up in Claude

Checked against Claude's docs on **2026-12-10** (`claude.com/docs/connectors/building`, its `authentication` and `troubleshooting` pages, and Claude support article 11175166; no version or date shown).

- **The MCP URL:** `https://quoteflow-test.azurewebsites.net/mcp` on test (or whatever `MCP_RESOURCE_URL` says; it must be typed exactly as the metadata's `resource`, no trailing slash).
- **Team or Enterprise plan:** the organization's **Owner** adds it once: **Organization settings › Connectors › Add › Custom › Web**, the URL above, **Continue**, sign-in method **OAuth**, **Your own OAuth client**: the `QuoteFlow-MCP-Claude` client id and secret (`12` §2; the secret is typed into Claude once and never stored in the repo, a chat or a ticket), **Add**. Members then open **Customize › Connectors**, choose QuoteFlow, **Connect**, and sign in with their own Pretium account.
- **Individual plan:** **Customize › Connectors › + Add › Add custom connector**, then the same URL and OAuth client.
- **What Claude does:** it calls `POST /mcp`, gets **401** with `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/mcp"` (no `scope=`, so Claude asks for `scopes_supported` plus `offline_access`, which should keep a refresh token: **[unverified]** until Ben's walk-through), reads the metadata (below), signs the user in at Entra with the authorization code flow and **PKCE S256**, redirect `https://claude.ai/api/mcp/auth_callback`, and sends the RFC 8707 `resource` parameter (the MCP URL). Its calls come from **`160.79.104.0/21`** on HTTPS port 443.
- **What the user sees:** the Microsoft sign-in page (and, the first time, a consent prompt unless IT granted admin consent), then QuoteFlow's tools in Claude. Each call acts as that user, with that user's roles and data, marked as an assistant.

### What the route serves

- **Tools:** the eight below, through an in-process client (`apps/api/src/mcp/in-process-client.ts`) that calls the API's own `/api/v1` routes with **the caller's own token** (never sent to another host), so every route check, the agent allow-list, RLS and the audit apply as for the local server. **`attach_to_draft` is not offered hosted**: the API has no files folder, so the instructions ask the user to attach the files to the draft in QuoteFlow (a question for Ben: attaching a file from the chat).
  `get_instructions`, `get_intake_schema`, `find_opportunity`, `get_opportunity`, `start_intake_draft`, `update_intake_draft`, `check_intake_draft`, `get_quote`, and the prompt `fill_intake_from_rfq`. The server is named `quoteflow`; its `initialize` instructions say it works on the signed-in user's QuoteFlow data (never "synthetic").
- **Metadata** (RFC 9728), at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`, the same body, cacheable for 5 minutes:
  `{ "resource": "<MCP_RESOURCE_URL>", "authorization_servers": ["https://login.microsoftonline.com/<ENTRA_TENANT_ID>/v2.0"], "scopes_supported": [<MCP_OAUTH_SCOPES>], "bearer_methods_supported": ["header"] }`.
- **Rate limits:** the inner requests sign in again with the caller's token and count against that user's normal API limit (`user:<id>`, 300 a minute), which the web app shares; the `/mcp` limit below comes first.
- **Refusals:** no token, or a token refused for any reason (expired, signature, audience, scope, an `azp` not in `ENTRA_MCP_CLIENT_IDS`): **401** with the challenge (`error="invalid_token"` when a token was sent). A **web app token: 403 `mcp_assistants_only`**. A user with no CCQ role: 403. Over the per-user limit: **429 `mcp_rate_limited`** with `Retry-After`. A batch whose requests share an id: 400 `mcp_duplicate_id`. A body over 1 MiB: 413. `GET` and `DELETE /mcp`: 405. A request with no token is not counted (the connector's routine probe); any other refused sign-in counts per address in `/mcp`'s own bucket (`auth-fail:mcp:<address>`, `RATE_LIMIT_MAX` a minute), not the one the web app's sign-ins share, because every connector user arrives from the assistant's shared addresses. Past it: 429.
- **Audit:** one `audit_event` row per `tools/call` and `prompts/get`, success or failure (`action` `tool_call`, `entity` `mcp_tool`, the tool name, or `(unknown)` for a name the server does not declare, `after` = `{ ok, code?, status?, innerRequestIds, argumentKeys, undeclaredArgumentCount? }`): the argument names the tool declares (at most 30), with a count of any others, never values or results. A call whose handler throws is still recorded (`not_answered`, 500). The routes the tool called write their own rows as usual, with the caller's address and user agent.

### Settings (API, all optional, none in `infra/`)

| Setting                | Default                                  | What it does                                                                                                                                                                                                                                                                                                                                              |
| ---------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MCP_RESOURCE_URL`     | `<APP_BASE_URL>/mcp`                     | The MCP URL exactly as entered in Claude; the metadata's `resource`. Path must be `/mcp`; https when `NODE_ENV=production` (http only on a loopback host). For a custom domain (option B in `11`).                                                                                                                                                        |
| `MCP_OAUTH_SCOPES`     | `<ENTRA_API_AUDIENCE>/<ENTRA_API_SCOPE>` | Comma-separated; the metadata's `scopes_supported` (the challenge carries no `scope`). Each must end with `/<ENTRA_API_SCOPE>`, so it can only name the existing scope by another prefix (e.g. `https://quoteflow-test.azurewebsites.net/mcp/access_as_user` if Entra wants the scope under the identifier URI Claude sends as `resource`; open point 3). |
| `MCP_RATE_LIMIT_MAX`   | `60`                                     | JSON-RPC requests a minute per user on `/mcp` (a batch counts each request in it).                                                                                                                                                                                                                                                                        |
| `ENTRA_MCP_CLIENT_IDS` | empty                                    | (MCP-01) The assistants' client ids. Empty: every token is refused at `/mcp`.                                                                                                                                                                                                                                                                             |

The open points (which identifier URI, the token's `aud`, RFC 8707 `resource`, Entra's discovery document) are written up in [`11-mcp-agents-plan.md`](../../docs/build-guide/11-mcp-agents-plan.md) under "Claude's custom connector".

## The guard

Before it registers a tool, `src/stdio.ts` checks, in this order, and exits with the reason on stderr unless:

1. `QUOTEFLOW_API_URL`'s host is `localhost` or `127.0.0.1` and it carries no user name or password (a non-local host is never called);
2. `QUOTEFLOW_DEV_PERSONA` is set;
3. `GET /api/v1/auth/config` answers `authMode: 'dev'`, `environment: 'local'` and `sfMode: 'fake'`;
4. `GET /api/v1/me` succeeds as the persona (the message lists the known personas otherwise).

Nothing is written to stdout except MCP messages.

## The code

- `src/client.ts`: the `QuoteFlowClient` interface (one method per route) and `QuoteFlowApiError` (the problem+json `status`, `code`, `detail`).
- `src/local-client.ts`: `createLocalQuoteFlowClient({ baseUrl, persona })`, HTTP with `x-dev-user` and always `x-dev-client: mcp-local`, following no redirect.
- `src/fake-client.ts`: `createFakeQuoteFlowClient()`, in memory, for unit tests.
- `src/guard.ts`, `src/files.ts`, `src/intake-schema.ts`, `src/opportunity.ts`, `src/server.ts` (the tools and the prompt), `src/stdio.ts` (the entry point), `quoteflow-mcp.mjs` (the launcher).
- The package depends on `@ccq/contracts` and the MCP SDK only, never on `@ccq/db`, `@ccq/domain` or the API. `LIST_FIELDS` mirrors the domain's `INTAKE_LIST_FIELDS`; `src/intake-schema.test.ts` reads the domain's source and fails when they drift.

## The demo and the skill (MCP-05)

- **The demo** is in [`demo/`](demo/README.md): a made-up RFQ email and a one-page drawing (`demo/files/`, marked as samples; point `QUOTEFLOW_MCP_FILES_DIR` there), a script for a 10-minute live run in Claude Desktop, what to do when a guard refuses, and an empty [timing sheet](demo/timing.md).
- **The rehearsal**: `pnpm --filter @ccq/mcp demo:rehearse` starts the server as Claude Desktop does and calls the tools in order on the made-up RFQ, with a source for each value, then prints the draft link and what is still missing. A fixed script, not an AI. It reads `QUOTEFLOW_API_URL` (default `http://localhost:3000`), `QUOTEFLOW_WEB_URL` and `QUOTEFLOW_DEV_PERSONA` (default `kam`).
- **The skill**: [`skill/quoteflow-intake/SKILL.md`](skill/quoteflow-intake/SKILL.md) is `src/instructions.md` packaged as a Claude skill, for a client that takes a skill but not instructions from an MCP server. It is generated: edit `instructions.md`, then run `pnpm --filter @ccq/mcp skill:build`; a unit test fails when the two differ. It says it needs this server connected and that the server's `get_instructions` wins. Its front matter holds only `name` and `description`, the fields every place that takes a skill accepts (checked on 2026-12-08 against Anthropic's Agent Skills overview and the Claude Code skills page; neither shows a version or date). To use it, zip the folder `quoteflow-intake` (with `SKILL.md` at its top).

## Tests

- `pnpm --filter @ccq/mcp test`: every tool against the fake (happy path and the API's error reaching the result), each guard refusal, the files folder (the text-only refusals of UNC, device, drive-letter and absolute paths and `..`, checked the same on every platform; a link out), the local client's headers on every method and that it follows no redirect, and (MCP-05) the demo files against each other and the synthetic seed, and `SKILL.md` against `instructions.md`.
- Hosted (MCP-07), in `apps/api`: `src/mcp/plugin.test.ts` (settings, metadata, every refusal, routing) and `test/mcp07-hosted-route.int.test.ts` (the SDK's Streamable HTTP client against the API on port **3384** (`MCP07_API_PORT`): every tool, the carry-over of actor, RLS and audit, the audit rows, the rate limit). `node --experimental-strip-types apps/api/test/mcp07-packaged-check.ts` (after `pnpm build`, with a throwaway `DATABASE_URL`) proves the App Service package boots and serves `/mcp`.
- `pnpm --filter @ccq/mcp test:integration`: builds its own database (`<TEST_DATABASE_URL>_mcp`, migrated and seeded with the synthetic data), starts the API in dev mode on port **3342**, and drives the server over stdio with the SDK's client: the seven-step flow (step 4 passes `sources` and reads them back; MCP-04), a draft submit with the same headers refused (403 `agent_not_allowed`), a persona without `quote.create` refused, two refusals at start-up, and (MCP-05) the demo rehearsal on the same API.
