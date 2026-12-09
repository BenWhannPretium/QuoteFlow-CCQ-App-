import { describe, expect, it } from 'vitest';

import { canReadAttachmentKind, canReadModelSummaryKind } from './attachment-access';
import {
  AGENT_READ_PERMISSIONS,
  can,
  canSeeCommercialFields,
  hasPermission,
  holdsPermission,
  permissionsForActor,
  permissionsForRoles,
} from './can';
import { PERMISSION_MATRIX } from './matrix';
import { redact, redactEventPayload } from './redact';
import { COMMERCIAL_ATTACHMENT_KINDS, PAYBACK_ATTACHMENT_KINDS } from './sensitivity';
import { ATTACHMENT_KINDS } from '../attachments/file-types';
import { KAM_ID, makeActor, makeQuote } from '../test-utils';
import { isAgent, type Actor } from '../types/actor';
import { PERMISSIONS, type Permission } from '../types/permissions';
import { ROLES, type Role } from '../types/roles';

/**
 * MCP-06 (D-MCP, Ben, 2026-12-09; IT and D&A aware): an AI assistant's request (`channel: 'agent'`)
 * reads exactly what its user reads; only actions are limited (the API's route allow-list, the
 * person-only confirmations, rule 9). MCP-01's stripping for assistants (no figure, whatever the roles)
 * is superseded, and these tests replace the ones that asserted it.
 */
const agent = (roles: Role | Role[], over: Partial<Actor> = {}) =>
  makeActor(roles, { channel: 'agent', clientApp: 'mcp-local', ...over });
const web = (roles: Role | Role[], over: Partial<Actor> = {}) => makeActor(roles, over);
const quote = makeQuote('QUOTING', { kamUserId: KAM_ID });
const settings = [{ financeReadsCostingWorkbook: true }, { financeReadsCostingWorkbook: false }];

describe('isAgent', () => {
  it('reads the channel and nothing else', () => {
    expect(isAgent(agent('KAM'))).toBe(true);
    expect(isAgent(web('KAM'))).toBe(false);
    // The client name is not the test: a web actor with any client app is still web.
    expect(isAgent(makeActor('KAM', { clientApp: 'mcp-local' }))).toBe(false);
  });
});

describe('canSeeCommercialFields (MCP-06: the same as the user)', () => {
  it.each(ROLES)(
    'an assistant acting as %s sees the figures exactly when the person does',
    (role) => {
      expect(canSeeCommercialFields(agent(role))).toBe(canSeeCommercialFields(web(role)));
      expect(canSeeCommercialFields(agent(role))).toBe(
        PERMISSION_MATRIX['quote.read.commercialFields'][role] !== undefined,
      );
    },
  );

  it('every role but Finance sees the figures, through the web app or an assistant (rule 2)', () => {
    expect(ROLES.filter((r) => !canSeeCommercialFields(web(r)))).toEqual(['Finance']);
    expect(ROLES.filter((r) => !canSeeCommercialFields(agent(r)))).toEqual(['Finance']);
  });
});

describe('permissions (MCP-06: no permission is withheld from an assistant)', () => {
  it('every permission is the same for an assistant as for a person, every role, with and without a quote', () => {
    for (const role of ROLES) {
      for (const p of PERMISSIONS) {
        expect(hasPermission(agent(role), p), `${role} ${p}`).toBe(hasPermission(web(role), p));
        expect(can(agent(role), p), `${role} ${p}`).toBe(can(web(role), p));
        expect(can(agent(role), p, quote), `${role} ${p}`).toBe(can(web(role), p, quote));
        expect(can(agent(role, { userId: KAM_ID }), p, quote), `${role} ${p}`).toBe(
          can(web(role, { userId: KAM_ID }), p, quote),
        );
        expect(holdsPermission(agent(role), p)).toBe(holdsPermission(web(role), p));
      }
    }
  });

  it.each(ROLES)('a person acting as %s holds what the matrix grants outright', (role) => {
    for (const p of PERMISSIONS) {
      expect(hasPermission(web(role), p), p).toBe(PERMISSION_MATRIX[p][role] === true);
    }
  });

  it.each(ROLES)('an assistant acting as %s holds the figure reads its role grants', (role) => {
    for (const p of ['quote.read.commercialFields', 'roi.read', 'offer.read'] as const) {
      expect(hasPermission(agent(role), p), p).toBe(PERMISSION_MATRIX[p][role] === true);
    }
  });
});

describe('files and model summaries (MCP-06: the same as the user)', () => {
  const figureKinds = [...COMMERCIAL_ATTACHMENT_KINDS, ...PAYBACK_ATTACHMENT_KINDS];

  it('every kind, every role, the setting on and off: an assistant opens what the person opens', () => {
    for (const read of settings) {
      for (const role of ROLES) {
        for (const kind of ATTACHMENT_KINDS) {
          expect(canReadAttachmentKind(agent(role), kind, quote, read), `${role} ${kind}`).toBe(
            canReadAttachmentKind(web(role), kind, quote, read),
          );
          expect(canReadModelSummaryKind(agent(role), kind, quote), `${role} ${kind}`).toBe(
            canReadModelSummaryKind(web(role), kind, quote),
          );
        }
      }
    }
  });

  it('a Pricing assistant opens the price table, the offer letter and the payback model', () => {
    for (const kind of figureKinds) {
      expect(canReadAttachmentKind(agent('Pricing'), kind, quote, settings[0]!), kind).toBe(true);
    }
  });

  it("Finance's assistant keeps Finance's costing-workbook exception, only while it is on (FB-42)", () => {
    expect(canReadAttachmentKind(agent('Finance'), 'cost_model', quote, settings[0]!)).toBe(true);
    expect(canReadAttachmentKind(agent('Finance'), 'cost_model', quote, settings[1]!)).toBe(false);
    // And sees no costing figure on screen, as in the app.
    expect(canReadModelSummaryKind(agent('Finance'), 'cost_model', quote)).toBe(false);
  });
});

describe('redact (Finance only, through either client)', () => {
  const entity = { name: 'Bottle', prelim_capital_usd: 250_000, margin_pct: 22 };

  it.each(ROLES)('an assistant acting as %s reads what the person reads', (role) => {
    expect(redact(entity, agent(role))).toEqual(redact(entity, web(role)));
    const payload = { field: 'margin_pct', from: 20, to: 22, prelimCapitalUsd: 1 };
    expect(redactEventPayload(payload, agent(role))).toEqual(
      redactEventPayload(payload, web(role)),
    );
  });

  it("keeps a Pricing assistant's figures and strips Finance's assistant's", () => {
    expect(redact(entity, agent('Pricing'))).toEqual(entity);
    expect(redact(entity, agent('Finance'))).toEqual({ name: 'Bottle' });
  });
});

describe('permissionsForActor (MCP-06: what GET /me lists)', () => {
  /** What the ten routes open to assistants require on 2026-12-09 (the API test reads the real list). */
  const openRoutePermissions: Permission[] = ['quote.read', 'quote.create'];
  const usable = new Set<Permission>([...openRoutePermissions, ...AGENT_READ_PERMISSIONS]);

  it('names the read permissions behind the open routes', () => {
    expect([...AGENT_READ_PERMISSIONS].sort()).toEqual(
      ['offer.read', 'quote.read.commercialFields', 'roi.read'].sort(),
    );
  });

  it.each(ROLES)('a person acting as %s: every permission the role holds, as before', (role) => {
    expect(permissionsForActor(web(role), openRoutePermissions)).toEqual(
      permissionsForRoles([role]),
    );
  });

  it.each(ROLES)(
    'an assistant acting as %s: what it can use of what the role holds, and nothing else',
    (role) => {
      const listed = permissionsForActor(agent(role), openRoutePermissions);
      expect(listed).toEqual(permissionsForRoles([role]).filter((p) => usable.has(p)));
      for (const p of AGENT_READ_PERMISSIONS) {
        expect(listed.includes(p), p).toBe(holdsPermission({ roles: [role] }, p));
      }
      // No action permission whose routes are closed to assistants (submit shares quote.create, so the
      // route allow-list, not this list, refuses it).
      for (const p of listed) expect(usable.has(p), p).toBe(true);
      expect(listed).not.toContain('gate.G1.decide');
      expect(listed).not.toContain('outcome.record');
      expect(listed).not.toContain('config.manage');
      expect(listed).not.toContain('export.csv');
    },
  );

  it('holds every role at once: the five usable permissions, in matrix order', () => {
    expect(permissionsForActor(agent([...ROLES]), openRoutePermissions)).toEqual(
      PERMISSIONS.filter((p) => usable.has(p)),
    );
  });

  it('opens a permission to the list when a route that needs it is opened', () => {
    expect(permissionsForActor(agent('Admin'), [...openRoutePermissions, 'audit.read'])).toContain(
      'audit.read',
    );
    expect(permissionsForActor(agent('Admin'), openRoutePermissions)).not.toContain('audit.read');
  });
});
