import type { AuthConfigResponse } from '@ccq/contracts';
import { describe, expect, it, vi } from 'vitest';

import { QuoteFlowApiError } from './client';
import { createFakeQuoteFlowClient, fakeAuthConfig } from './fake-client';
import { checkSyntheticGuard } from './guard';

function guard(
  options: {
    apiUrl?: string;
    persona?: string | undefined;
    authConfig?: AuthConfigResponse;
    meError?: QuoteFlowApiError;
    authConfigError?: QuoteFlowApiError;
  } = {},
) {
  const fake = createFakeQuoteFlowClient(
    options.authConfig ? { authConfig: options.authConfig } : {},
  );
  if (options.meError) fake.fail('me', options.meError);
  if (options.authConfigError) fake.fail('authConfig', options.authConfigError);
  const factory = vi.fn(() => fake);
  const result = checkSyntheticGuard({
    apiUrl: options.apiUrl ?? 'http://localhost:3000',
    persona: 'persona' in options ? options.persona : 'kam',
    client: factory,
  });
  return { result, factory, fake };
}

const refused = async (g: ReturnType<typeof guard>) => {
  const result = await g.result;
  expect(result.ok).toBe(false);
  return result.ok ? '' : result.message;
};

describe('the synthetic-data guard', () => {
  it('passes a local, dev, fake-Salesforce API with a persona that signs in', async () => {
    const g = guard();
    const result = await g.result;
    expect(result.ok).toBe(true);
    expect(g.factory).toHaveBeenCalledWith('http://localhost:3000', 'kam');
    expect(g.fake.calls.map((c) => c.method)).toEqual(['authConfig', 'me']);
  });

  it('passes 127.0.0.1 too', async () => {
    expect((await guard({ apiUrl: 'http://127.0.0.1:3342' }).result).ok).toBe(true);
  });

  it.each([
    'https://quoteflow-test.azurewebsites.net',
    'http://localhost.example.com:3000',
    'http://10.0.0.5:3000',
    'http://[::1]:3000',
    'http://127.0.0.1.nip.io:3000',
  ])(
    'refuses a host that is not localhost or 127.0.0.1 (%s), without calling it',
    async (apiUrl) => {
      const g = guard({ apiUrl });
      expect(await refused(g)).toMatch(/only against a QuoteFlow on this computer/);
      expect(g.factory).not.toHaveBeenCalled();
    },
  );

  // `http://localhost@evil.com` reaches evil.com: "localhost" is the user name there.
  it.each([
    'http://localhost@evil.com',
    'http://localhost:3000@evil.com',
    'http://user:secret@localhost:3000',
  ])('refuses a URL with a user name or password (%s), without calling it', async (apiUrl) => {
    const g = guard({ apiUrl });
    expect(await refused(g)).toMatch(/user name or password/);
    expect(g.factory).not.toHaveBeenCalled();
  });

  it('refuses a URL that is not one', async () => {
    expect(await refused(guard({ apiUrl: 'not a url' }))).toMatch(/is not a URL/);
  });

  it('refuses a missing persona', async () => {
    const g = guard({ persona: undefined });
    expect(await refused(g)).toMatch(/QUOTEFLOW_DEV_PERSONA is not set/);
    expect(g.factory).not.toHaveBeenCalled();
  });

  it("refuses authMode 'entra'", async () => {
    const g = guard({
      authConfig: {
        authMode: 'entra',
        environment: 'local',
        tenantId: 't',
        spaClientId: 's',
        apiScope: 'api://x/access_as_user',
      },
    });
    expect(await refused(g)).toMatch(/signs in with "entra"/);
    expect(g.fake.calls.map((c) => c.method)).toEqual(['authConfig']);
  });

  it("refuses environment 'test'", async () => {
    const g = guard({ authConfig: { ...fakeAuthConfig(), environment: 'test' } });
    expect(await refused(g)).toMatch(/the "test" environment/);
  });

  it("refuses sfMode 'live'", async () => {
    const g = guard({ authConfig: { ...fakeAuthConfig(), sfMode: 'live' } });
    expect(await refused(g)).toMatch(/reads Salesforce "live"/);
  });

  it('refuses a dev /auth/config that does not report sfMode, saying it is missing', async () => {
    const { sfMode: _dropped, ...withoutSfMode } = fakeAuthConfig();
    const g = guard({ authConfig: withoutSfMode as AuthConfigResponse });
    const message = await refused(g);
    expect(message).toMatch(/sfMode is missing/);
    expect(message).not.toMatch(/undefined/);
    expect(g.fake.calls.map((c) => c.method)).toEqual(['authConfig']);
  });

  it('refuses an unknown persona, naming the known ones', async () => {
    const g = guard({
      persona: 'nobody',
      meError: new QuoteFlowApiError(
        401,
        'unknown_persona',
        'AUTH_MODE=dev: unknown persona "nobody"',
      ),
    });
    const message = await refused(g);
    expect(message).toMatch(/persona "nobody" cannot sign in/);
    expect(message).toMatch(/Known personas: kam/);
  });

  it('refuses when the API cannot be reached', async () => {
    const g = guard({
      authConfigError: new QuoteFlowApiError(0, 'unreachable', 'QuoteFlow did not answer'),
    });
    expect(await refused(g)).toMatch(/Start the local stack first/);
  });
});
