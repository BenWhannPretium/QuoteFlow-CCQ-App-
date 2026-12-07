import { DEV_AGENT_CLIENTS } from '@ccq/contracts';
import { describe, expect, it } from 'vitest';

import { devClient, devIdentity } from './dev';
import { AuthError, UNKNOWN_CLIENT_MESSAGE } from './identity';

/** MCP-01: the dev `x-dev-client` header names the client app (AUTH_MODE=dev only). */
describe('devClient', () => {
  it('no header is the web app', () => {
    expect(devClient(undefined)).toEqual({ channel: 'web', clientApp: 'web' });
  });

  it('mcp-local is an assistant', () => {
    expect(DEV_AGENT_CLIENTS).toEqual(['mcp-local']);
    expect(devClient('mcp-local')).toEqual({ channel: 'agent', clientApp: 'mcp-local' });
  });

  it('refuses any other value (401 unknown_client), an empty one included', () => {
    for (const value of ['', 'web', 'agent', 'MCP-LOCAL', ' mcp-local', 'mcp-local, mcp-local']) {
      const err = (() => {
        try {
          devClient(value);
        } catch (e) {
          return e;
        }
        return expect.unreachable(`accepted ${JSON.stringify(value)}`);
      })();
      expect(err).toBeInstanceOf(AuthError);
      expect(err).toMatchObject({
        status: 401,
        reason: 'unknown_client',
        message: UNKNOWN_CLIENT_MESSAGE,
      });
    }
  });
});

describe('devIdentity', () => {
  it('carries the client on the persona identity', () => {
    expect(devIdentity('kam').client).toEqual({ channel: 'web', clientApp: 'web' });
    const agent = devIdentity('pricing', 'mcp-local');
    expect(agent.client).toEqual({ channel: 'agent', clientApp: 'mcp-local' });
    // The same person either way: only the client differs.
    expect({ ...agent, client: undefined }).toEqual({
      ...devIdentity('pricing'),
      client: undefined,
    });
  });

  it('refuses an unknown client before the persona', () => {
    expect(() => devIdentity('no-such-persona', 'other')).toThrow(UNKNOWN_CLIENT_MESSAGE);
    expect(() => devIdentity(undefined, 'other')).toThrow(UNKNOWN_CLIENT_MESSAGE);
  });
});
