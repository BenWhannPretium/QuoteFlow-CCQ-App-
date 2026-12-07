import { describe, expect, it } from 'vitest';

import { canReadAttachmentKind, canReadModelSummaryKind } from './attachment-access';
import {
  AGENT_WITHHELD_PERMISSIONS,
  can,
  canSeeCommercialFields,
  hasPermission,
  holdsPermission,
  permissionsForRoles,
} from './can';
import { PERMISSION_MATRIX } from './matrix';
import { redact } from './redact';
import { COMMERCIAL_ATTACHMENT_KINDS, PAYBACK_ATTACHMENT_KINDS } from './sensitivity';
import { ATTACHMENT_KINDS } from '../attachments/file-types';
import { KAM_ID, makeActor, makeQuote } from '../test-utils';
import { isAgent, type Actor } from '../types/actor';
import { PERMISSIONS } from '../types/permissions';
import { ROLES, type Role } from '../types/roles';

/**
 * MCP-01 (plan P0-3): an AI assistant's request (`channel: 'agent'`) never sees a figure, whatever the
 * user's roles. A person's request (`web`) is exactly as before.
 */
const agent = (roles: Role | Role[], over: Partial<Actor> = {}) =>
  makeActor(roles, { channel: 'agent', clientApp: 'mcp-local', ...over });
const web = (roles: Role | Role[]) => makeActor(roles);
const quote = makeQuote('QUOTING', { kamUserId: KAM_ID });
const allOn = { financeReadsCostingWorkbook: true };

describe('isAgent', () => {
  it('reads the channel and nothing else', () => {
    expect(isAgent(agent('KAM'))).toBe(true);
    expect(isAgent(web('KAM'))).toBe(false);
    // The client name is not the test: a web actor with any client app is still web.
    expect(isAgent(makeActor('KAM', { clientApp: 'mcp-local' }))).toBe(false);
  });
});

describe('canSeeCommercialFields (MCP-01)', () => {
  it.each(ROLES)('is false for an assistant acting as %s', (role) => {
    expect(canSeeCommercialFields(agent(role))).toBe(false);
  });

  it('is false for an assistant holding every role at once', () => {
    expect(canSeeCommercialFields(agent([...ROLES]))).toBe(false);
  });

  it.each(ROLES)('is unchanged for a person acting as %s', (role) => {
    expect(canSeeCommercialFields(web(role))).toBe(
      PERMISSION_MATRIX['quote.read.commercialFields'][role] !== undefined,
    );
  });

  it('every role but Finance sees the figures on the web (rule 2)', () => {
    expect(ROLES.filter((r) => !canSeeCommercialFields(web(r)))).toEqual(['Finance']);
  });
});

describe('the figure permissions (MCP-01)', () => {
  it('withholds exactly the figure reads', () => {
    expect([...AGENT_WITHHELD_PERMISSIONS].sort()).toEqual(
      ['offer.read', 'quote.read.commercialFields', 'roi.read'].sort(),
    );
  });

  it.each(ROLES)(
    'an assistant acting as %s holds none of them, with or without a quote',
    (role) => {
      for (const p of AGENT_WITHHELD_PERMISSIONS) {
        expect(hasPermission(agent(role), p), p).toBe(false);
        expect(can(agent(role), p), p).toBe(false);
        expect(can(agent(role), p, quote), p).toBe(false);
        expect(can(agent(role, { userId: KAM_ID }), p, quote), p).toBe(false);
      }
    },
  );

  it.each(ROLES)('a person acting as %s holds what the matrix grants outright', (role) => {
    for (const p of PERMISSIONS) {
      expect(hasPermission(web(role), p), p).toBe(PERMISSION_MATRIX[p][role] === true);
    }
  });

  it('every other permission is the same for an assistant as for a person', () => {
    for (const role of ROLES) {
      for (const p of PERMISSIONS.filter((x) => !AGENT_WITHHELD_PERMISSIONS.includes(x))) {
        expect(can(agent(role), p, quote), `${role} ${p}`).toBe(can(web(role), p, quote));
        expect(hasPermission(agent(role), p), `${role} ${p}`).toBe(hasPermission(web(role), p));
      }
    }
  });

  it('leaves the route gate (holdsPermission) and GET /me unchanged', () => {
    for (const role of ROLES) {
      for (const p of PERMISSIONS) {
        expect(holdsPermission(agent(role), p)).toBe(holdsPermission(web(role), p));
      }
      expect(permissionsForRoles(agent(role).roles)).toEqual(permissionsForRoles([role]));
    }
  });
});

describe('files and model summaries (MCP-01)', () => {
  const figureKinds = [...COMMERCIAL_ATTACHMENT_KINDS, ...PAYBACK_ATTACHMENT_KINDS];

  it.each(ROLES)('an assistant acting as %s opens no commercial or payback file', (role) => {
    for (const kind of figureKinds) {
      expect(canReadAttachmentKind(agent(role), kind, quote, allOn), kind).toBe(false);
      expect(canReadModelSummaryKind(agent(role), kind, quote), kind).toBe(false);
    }
  });

  it('Finance acting through an assistant loses the costing-workbook exception', () => {
    expect(canReadAttachmentKind(web('Finance'), 'cost_model', quote, allOn)).toBe(true);
    expect(canReadAttachmentKind(agent('Finance'), 'cost_model', quote, allOn)).toBe(false);
  });

  it('every other kind follows the quote, as for a person', () => {
    for (const role of ROLES) {
      for (const kind of ATTACHMENT_KINDS.filter((k) => !figureKinds.includes(k))) {
        expect(canReadAttachmentKind(agent(role), kind, quote, allOn)).toBe(
          canReadAttachmentKind(web(role), kind, quote, allOn),
        );
      }
    }
  });
});

describe('redact (MCP-01)', () => {
  it('strips the figures for an assistant acting as Pricing, keeps them for the person', () => {
    const entity = { name: 'Bottle', prelim_capital_usd: 250_000, margin_pct: 22 };
    expect(redact(entity, agent('Pricing'))).toEqual({ name: 'Bottle' });
    expect(redact(entity, web('Pricing'))).toEqual(entity);
  });
});
