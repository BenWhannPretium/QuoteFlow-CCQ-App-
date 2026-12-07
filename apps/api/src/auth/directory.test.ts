import { describe, expect, it } from 'vitest';

import { devIdentity, devPersonas } from './dev';
import {
  createIdentityService,
  defaultScopeFrom,
  PROVISION_CACHE_MS,
  SIGN_IN_WINDOW_MS,
} from './directory';
import { AuthError } from './identity';
import { memoryDirectory } from '../test-utils';

const at = (ms: number) => () => new Date(Date.UTC(2026, 9, 20) + ms);

describe('identity service', () => {
  it('caches provisioning for 5 minutes per oid', async () => {
    const mem = memoryDirectory();
    let t = 0;
    const svc = createIdentityService(mem.directory, { now: () => at(t)() });
    const who = devIdentity('kam');
    await svc.resolve(who, {});
    t = PROVISION_CACHE_MS - 1;
    await svc.resolve(who, {});
    expect(mem.provisionCalls).toBe(1);
    t = PROVISION_CACHE_MS;
    await svc.resolve(who, {});
    expect(mem.provisionCalls).toBe(2);
  });

  it('checks the sign-in audit once per 8 hours per user', async () => {
    const mem = memoryDirectory();
    let t = 0;
    const calls: Date[] = [];
    const svc = createIdentityService(
      {
        ...mem.directory,
        recordSignIn: (u, since, meta) => {
          calls.push(since);
          return mem.directory.recordSignIn(u, since, meta);
        },
      },
      { now: () => at(t)() },
    );
    await svc.resolve(devIdentity('pricing'), { ip: '10.0.0.1' });
    t = SIGN_IN_WINDOW_MS - 1;
    await svc.resolve(devIdentity('pricing'), {});
    expect(calls).toHaveLength(1);
    t = SIGN_IN_WINDOW_MS;
    await svc.resolve(devIdentity('pricing'), {});
    expect(calls).toHaveLength(2);
    expect(calls[1]!.getTime()).toBe(at(0)().getTime());
    // MCP-02: the sign-in carries the request's client.
    expect(mem.signIns[0]!.meta).toEqual({ ip: '10.0.0.1', clientApp: 'web' });
  });
});

describe('identity service: sign-in per client (MCP-02)', () => {
  /** One identity service, as the app has; records which clients reached recordSignIn. */
  function service() {
    const mem = memoryDirectory();
    let t = 0;
    const reached: string[] = [];
    const svc = createIdentityService(
      {
        ...mem.directory,
        recordSignIn: (u, since, meta) => {
          reached.push(meta.clientApp);
          return mem.directory.recordSignIn(u, since, meta);
        },
      },
      { now: () => at(t)() },
    );
    return {
      mem,
      svc,
      reached,
      later: (ms: number) => {
        t += ms;
      },
    };
  }
  const web = () => devIdentity('kam');
  const agent = () => devIdentity('kam', 'mcp-local');

  it('web first, then the assistant on a warm provisioning cache: two sign-in rows', async () => {
    const s = service();
    await s.svc.resolve(web(), {});
    s.later(60_000);
    const user = await s.svc.resolve(agent(), {});
    // The cache served the assistant's request (provisioned once), and it still reached the directory.
    expect(s.mem.provisionCalls).toBe(1);
    expect(s.reached).toEqual(['web', 'mcp-local']);
    expect(s.mem.signIns.map((r) => [r.userId, r.meta.clientApp])).toEqual([
      [user.userId, 'web'],
      [user.userId, 'mcp-local'],
    ]);
  });

  it('the assistant first, then web: two sign-in rows, and the web row says web', async () => {
    const s = service();
    await s.svc.resolve(agent(), {});
    s.later(60_000);
    await s.svc.resolve(web(), {});
    expect(s.mem.provisionCalls).toBe(1);
    expect(s.mem.signIns.map((r) => r.meta.clientApp)).toEqual(['mcp-local', 'web']);
  });

  it('the same client twice in the window: one sign-in row, and the in-memory gate holds', async () => {
    const s = service();
    await s.svc.resolve(web(), {});
    await s.svc.resolve(agent(), {});
    s.later(SIGN_IN_WINDOW_MS - 1);
    await s.svc.resolve(web(), {});
    await s.svc.resolve(agent(), {});
    expect(s.reached).toEqual(['web', 'mcp-local']);
    expect(s.mem.signIns).toHaveLength(2);
  });

  it('a failed write is retried on the next request of that client only', async () => {
    const mem = memoryDirectory();
    let fail = true;
    const reached: string[] = [];
    const svc = createIdentityService(
      {
        ...mem.directory,
        recordSignIn: (u, since, meta) => {
          reached.push(meta.clientApp);
          if (fail && meta.clientApp === 'mcp-local') return Promise.reject(new Error('down'));
          return mem.directory.recordSignIn(u, since, meta);
        },
      },
      { now: at(0) },
    );
    await svc.resolve(web(), {});
    await expect(svc.resolve(agent(), {})).rejects.toThrow('down');
    fail = false;
    await svc.resolve(web(), {});
    await svc.resolve(agent(), {});
    expect(reached).toEqual(['web', 'mcp-local', 'mcp-local']);
    expect(mem.signIns.map((r) => r.meta.clientApp)).toEqual(['web', 'mcp-local']);
  });
});

describe('default scope setting', () => {
  it('only value-less scopes can be the default; anything else is all', () => {
    expect(defaultScopeFrom('all')).toEqual({ type: 'all' });
    expect(defaultScopeFrom('owner')).toEqual({ type: 'owner' });
    expect(defaultScopeFrom('region')).toEqual({ type: 'all' });
    expect(defaultScopeFrom(undefined)).toEqual({ type: 'all' });
  });
});

describe('dev personas', () => {
  it('one persona per role plus scoped and multi-role users, with stable fake oids', () => {
    const personas = devPersonas();
    const roles = new Set(personas.flatMap((p) => p.roles));
    for (const r of [
      'KAM',
      'SalesLeader',
      'EngLead',
      'Engineer',
      'Pricing',
      'Approver',
      'Leadership',
      'Admin',
    ]) {
      expect(roles.has(r)).toBe(true);
    }
    expect(personas.some((p) => p.roles.length > 1)).toBe(true);
    expect(personas.find((p) => p.key === 'kam-owner')?.scope).toEqual({ type: 'owner' });
    expect(devIdentity('kam').oid).toBe('00000000-0000-4000-8000-000000000001');
  });

  it('rejects a missing or unknown persona', () => {
    expect(() => devIdentity(undefined)).toThrow(AuthError);
    expect(() => devIdentity('nobody')).toThrow(/unknown persona/);
  });
});
