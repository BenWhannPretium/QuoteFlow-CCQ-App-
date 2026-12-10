-- MCP-07: one audit row per tool call or prompt read through the hosted `/mcp` route (`action = 'tool_call'`,
-- entity `mcp_tool`, rule 3). The first change to audit_event_action_check since 0002: dropped and added again
-- with the list in AUDIT_ACTIONS, in the one transaction the migrator runs pending migrations in (so a
-- NOT VALID / VALIDATE split buys nothing). It only widens the list: every existing row passes it.
--
-- No column changes (rule 10), no row is touched (rule 3: ADD CONSTRAINT reads the rows to validate them, it
-- updates none), and neither the append-only trigger (0004) nor audit_event_fabric is touched. Safe to re-run.
ALTER TABLE "audit_event" DROP CONSTRAINT IF EXISTS "audit_event_action_check";--> statement-breakpoint
ALTER TABLE "audit_event" ADD CONSTRAINT "audit_event_action_check" CHECK ("audit_event"."action" in ('view', 'create', 'update', 'stage_change', 'gate_decision', 'override_requested', 'override_approved', 'override_rejected', 'override_applied', 'override_reverted', 'upload', 'download', 'export', 'config_change', 'sign_in', 'tool_call'));