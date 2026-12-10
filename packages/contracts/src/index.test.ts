import { describe, expect, it } from 'vitest';

import { AuthConfigResponse, HealthResponse, MeResponse, ProblemDetails, ScopeDto } from './index';

describe('@ccq/contracts', () => {
  it('parses a health response', () => {
    const parsed = HealthResponse.parse({
      status: 'ok',
      version: 'abc123',
      db: 'up',
      time: new Date().toISOString(),
    });
    expect(parsed.db).toBe('up');
  });

  it('rejects an unknown db state', () => {
    expect(
      HealthResponse.safeParse({ status: 'ok', version: 'x', db: 'maybe', time: 'now' }).success,
    ).toBe(false);
  });

  it('accepts a problem with extension members', () => {
    const p = ProblemDetails.parse({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      foo: 1,
    });
    expect(p.status).toBe(404);
  });
});

describe('auth contracts', () => {
  it('parses both auth config shapes', () => {
    expect(
      AuthConfigResponse.parse({
        authMode: 'entra',
        environment: 'test',
        tenantId: 't',
        spaClientId: 'c',
        apiScope: 'api://x/access_as_user',
      }).authMode,
    ).toBe('entra');
    expect(
      AuthConfigResponse.parse({
        authMode: 'dev',
        environment: 'local',
        personas: [{ key: 'kam', roles: ['KAM'], scope: { type: 'all' } }],
        sfMode: 'fake',
      }).authMode,
    ).toBe('dev');
    expect(
      AuthConfigResponse.safeParse({
        authMode: 'dev',
        environment: 'staging',
        personas: [],
        sfMode: 'fake',
      }).success,
    ).toBe(false);
    // MCP-01: dev reports SF_MODE (the local MCP server's synthetic-data guard reads it).
    expect(
      AuthConfigResponse.safeParse({ authMode: 'dev', environment: 'local', personas: [] }).success,
    ).toBe(false);
    expect(
      AuthConfigResponse.safeParse({
        authMode: 'dev',
        environment: 'local',
        personas: [],
        sfMode: 'cloud',
      }).success,
    ).toBe(false);
  });

  it('requires values on region scopes', () => {
    expect(ScopeDto.safeParse({ type: 'region' }).success).toBe(false);
    expect(ScopeDto.safeParse({ type: 'region', values: ['West'] }).success).toBe(true);
  });

  it('parses a /me response', () => {
    const me = MeResponse.parse({
      user: {
        id: '0192f0c0-0000-7000-8000-000000000001',
        displayName: 'A',
        upn: 'a@example.com',
        email: null,
      },
      roles: ['KAM'],
      permissions: ['quote.read'],
      client: { channel: 'agent', clientApp: 'mcp-local' },
      scope: { type: 'all' },
      featureFlags: { g1Enabled: true },
      authMode: 'dev',
      devPersona: 'kam',
    });
    expect(me.roles).toEqual(['KAM']);
    expect(me.client).toEqual({ channel: 'agent', clientApp: 'mcp-local' });
  });

  it('MCP-06: /me says which client sent the request (required, web or agent only)', () => {
    const base = {
      user: { id: '0192f0c0-0000-7000-8000-000000000001', displayName: 'A', upn: 'a', email: null },
      roles: [],
      permissions: [],
      scope: { type: 'all' },
      featureFlags: {},
      authMode: 'entra',
    };
    expect(MeResponse.safeParse(base).success).toBe(false);
    expect(
      MeResponse.safeParse({ ...base, client: { channel: 'web', clientApp: 'web' } }).success,
    ).toBe(true);
    expect(
      MeResponse.safeParse({ ...base, client: { channel: 'robot', clientApp: 'x' } }).success,
    ).toBe(false);
  });
});

describe('MCP-06: the person-only intake confirmations', () => {
  it('lists the three, each at the level the wizard asks it', async () => {
    const { INTAKE_PERSON_ONLY_FIELDS } = await import('./intake');
    expect(INTAKE_PERSON_ONLY_FIELDS).toEqual([
      { field: 'separateQuoteConfirmed', level: 'request' },
      { field: 'estAnnualVolumeConfirmed', level: 'item' },
      { field: 'noChannelConflictConfirmed', level: 'item' },
    ]);
  });

  it('finds each one set to true, at the top level and on every item, and nothing else', async () => {
    const { personOnlyConfirmationsSet } = await import('./intake');
    const key = '0192f0c0-0000-7000-8000-0000000000a1';
    expect(
      personOnlyConfirmationsSet({
        separateQuoteConfirmed: true,
        estAnnualVolumeConfirmed: true,
        items: [
          { key, estAnnualVolumeConfirmed: true, noChannelConflictConfirmed: true },
          { estAnnualVolumeConfirmed: false, noChannelConflictConfirmed: null },
          { separateQuoteConfirmed: true },
        ],
      }),
    ).toEqual([
      { field: 'separateQuoteConfirmed', path: '/data/separateQuoteConfirmed' },
      { field: 'estAnnualVolumeConfirmed', path: '/data/estAnnualVolumeConfirmed' },
      {
        field: 'estAnnualVolumeConfirmed',
        itemKey: key,
        path: '/data/items/0/estAnnualVolumeConfirmed',
      },
      {
        field: 'noChannelConflictConfirmed',
        itemKey: key,
        path: '/data/items/0/noChannelConflictConfirmed',
      },
    ]);
  });

  it('accepts false, null, absent and no data', async () => {
    const { personOnlyConfirmationsSet } = await import('./intake');
    expect(personOnlyConfirmationsSet(undefined)).toEqual([]);
    expect(personOnlyConfirmationsSet({})).toEqual([]);
    expect(
      personOnlyConfirmationsSet({
        separateQuoteConfirmed: false,
        noChannelConflictConfirmed: null,
        items: [{ estAnnualVolumeConfirmed: false }],
      }),
    ).toEqual([]);
  });
});

describe('intake contracts', () => {
  it('maps a draft to the domain values (FB-02 neck, resin, color; blank text is null)', async () => {
    const { intakeValues, IntakeDraftData } = await import('./intake');
    const data = IntakeDraftData.parse({
      sfOpportunityId: '006SYN000000000001',
      // A typed location from an old draft is dropped (F-007: nothing about the customer is typed).
      customer: { status: 'not_yet_established', name: 'New Co', location: 'Austin, TX' },
      neckDiameter: '53',
      neckFinishType: 'CUSTOM',
      neckFinishTypeCustom: '  lug ',
      resinCustomerSpecified: true,
      resinGrade: ' Pro-fax 6331 ',
      colorType: 'NATURAL',
      colorDescription: '   ',
      components: ['CONTAINER'],
    });
    expect(data.customer).toEqual({ status: 'not_yet_established', name: 'New Co' });
    const values = intakeValues(data);
    expect(values).toMatchObject({
      sf_opportunity_id: '006SYN000000000001',
      customer: { status: 'not_yet_established', name: 'New Co', sf_account_id: null },
      ship_to: null,
    });
    // FB-19: a draft without items (saved before FB-19) is one item holding its product fields.
    expect(values.items).toHaveLength(1);
    expect(values.items[0]).toMatchObject({
      neck_diameter: '53',
      neck_finish_type: 'CUSTOM',
      neck_finish_type_custom: 'lug',
      resin_customer_specified: true,
      resin_grade: 'Pro-fax 6331',
      color_type: 'NATURAL',
      color_description: null,
      components: ['CONTAINER'],
      est_annual_volume_confirmed: false,
    });
    expect(values).not.toHaveProperty('neck_diameter');
    expect(intakeValues({}).items[0]!.resin_customer_specified).toBe(false);
  });

  it('rejects a malformed opportunity id or date in a draft', async () => {
    const { IntakeDraftData } = await import('./intake');
    expect(IntakeDraftData.safeParse({ sfOpportunityId: 'nope' }).success).toBe(false);
    expect(IntakeDraftData.safeParse({ quoteNeededBy: '10/23/2026' }).success).toBe(false);
  });
});
