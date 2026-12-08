import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { loadInstructions } from './server';
import {
  buildSkill,
  NEEDS_SERVER_LINES,
  SKILL_DESCRIPTION,
  SKILL_FILE,
  SKILL_NAME,
} from '../skill/build';

/** MCP-05: `SKILL.md` is generated from `instructions.md`; these fail when the two drift. */
const skill = readFileSync(SKILL_FILE, 'utf8').replace(/\r\n/g, '\n');
const instructions = loadInstructions().replace(/\r\n/g, '\n');

/** The skill without its front matter, its generated-file comment and its "needs the server" lines. */
function body(text: string): string {
  const afterFrontMatter = text.replace(/^---\n[\s\S]*?\n---\n/, '');
  return afterFrontMatter
    .split('\n')
    .filter(
      (l) =>
        !l.startsWith('<!-- Generated from') && !NEEDS_SERVER_LINES.some((n) => l === `> ${n}`),
    )
    .join('\n')
    .replace(/\n{2,}/g, '\n\n')
    .trim();
}

describe('the QuoteFlow intake skill', () => {
  it('is what `pnpm --filter @ccq/mcp skill:build` writes from instructions.md', () => {
    expect(skill).toBe(buildSkill(instructions));
  });

  it('holds instructions.md word for word, apart from the front matter and the "needs the server" lines', () => {
    expect(body(skill)).toBe(instructions.replace(/\n{2,}/g, '\n\n').trim());
  });

  it('says it needs the MCP server and to call get_instructions, whose text wins', () => {
    expect(skill).toContain('needs the QuoteFlow MCP server');
    expect(skill).toContain('call `get_instructions` first');
    expect(skill).toContain("the server's text wins");
  });

  it('has front matter with only name and description, within the documented limits', () => {
    const match = /^---\n([\s\S]*?)\n---\n/.exec(skill);
    expect(match).not.toBeNull();
    const keys = match![1]!
      .split('\n')
      .map((l) => /^([a-z-]+):/.exec(l)?.[1])
      .filter(Boolean);
    expect(keys).toEqual(['name', 'description']);
    expect(skill).toContain(`name: ${SKILL_NAME}`);
    // Platform docs (checked 2026-12-08): name <= 64 chars, lower-case letters, digits and hyphens, not
    // containing "anthropic" or "claude"; description non-empty, <= 1,024 chars, no XML tags.
    expect(SKILL_NAME).toMatch(/^[a-z0-9-]{1,64}$/);
    expect(SKILL_NAME).not.toMatch(/anthropic|claude/);
    expect(SKILL_DESCRIPTION.length).toBeGreaterThan(0);
    expect(SKILL_DESCRIPTION.length).toBeLessThanOrEqual(1024);
    expect(SKILL_DESCRIPTION).not.toMatch(/[<>]/);
  });

  it('never tells the assistant it may skip a check or submit', () => {
    expect(skill).toContain('You only prepare a draft');
    expect(skill).not.toMatch(/you may (skip|submit)/i);
  });
});
