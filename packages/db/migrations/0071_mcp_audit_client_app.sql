-- MCP-02 (plan P0-4): which client made the request. `web`, `mcp-local` (the local MCP server, dev only), or an
-- Entra MCP client id (the token's azp). Null on rows written before MCP-02 and on rows written by jobs.
--
-- One nullable text column and nothing else. No backfill: audit rows are never updated (rule 3), and the
-- append-only trigger (0004) fires on UPDATE, DELETE and TRUNCATE only, so ALTER TABLE leaves every row as it is.
-- A text column is mirror-safe as it stands (rule 10): no `_json` companion, no change to audit_event_fabric.
-- Safe to re-run.
ALTER TABLE "audit_event" ADD COLUMN IF NOT EXISTS "client_app" text;
