/* eslint-disable no-console -- a command-line script: its output is its job */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * MCP-05: the QuoteFlow intake skill, generated from `src/instructions.md` (`pnpm --filter @ccq/mcp
 * skill:build`). The same working instructions the MCP server serves, packaged as a skill for clients that
 * take a skill but not instructions from an MCP server. Never edit `SKILL.md` by hand: edit
 * `instructions.md` and run the script; `src/skill.test.ts` fails when the two drift.
 *
 * Front matter: only `name` and `description`, the two fields every place that takes a skill accepts
 * (claude.ai uploads accept `name`, `description`, `license`, `compatibility`, `metadata` and
 * `allowed-tools`, and refuse any other key).
 */
const INSTRUCTIONS = fileURLToPath(new URL('../src/instructions.md', import.meta.url));
export const SKILL_FILE = fileURLToPath(new URL('./quoteflow-intake/SKILL.md', import.meta.url));

export const SKILL_NAME = 'quoteflow-intake';
export const SKILL_DESCRIPTION =
  "Turn a customer's RFQ or project email (and its drawing or bid file) into a filled QuoteFlow intake draft for the user to review and submit. Use it when the user shares a customer request for a Pretium quote.";

/** The lines the skill adds around the instructions (the test lets these, and the front matter, differ). */
export const NEEDS_SERVER_LINES = [
  'This skill needs the QuoteFlow MCP server (`quoteflow-local`) connected: its tools start, fill and check the draft. Without it, say so and stop.',
  "When the server is connected, call `get_instructions` first. If its text and the text below differ, the server's text wins.",
];

/** The whole `SKILL.md` for the given instructions. */
export function buildSkill(instructions: string): string {
  const [title, ...rest] = instructions.replace(/\r\n/g, '\n').trimEnd().split('\n');
  return [
    '---',
    `name: ${SKILL_NAME}`,
    `description: ${JSON.stringify(SKILL_DESCRIPTION)}`,
    '---',
    '',
    '<!-- Generated from packages/mcp/src/instructions.md by `pnpm --filter @ccq/mcp skill:build`. Do not edit by hand. -->',
    '',
    title!,
    '',
    ...NEEDS_SERVER_LINES.map((l) => `> ${l}`),
    ...rest,
    '',
  ].join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(SKILL_FILE, buildSkill(readFileSync(INSTRUCTIONS, 'utf8')));
  console.log(`wrote ${SKILL_FILE}`);
}
