import type { MeResponse } from '@ccq/contracts';

import { isQuoteFlowApiError, type QuoteFlowClient } from './client';

/** The only hosts the local server talks to (the ground rules: synthetic only, and provably so). */
export const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1'];

export type GuardResult = { ok: true; me: MeResponse } | { ok: false; message: string };

export interface GuardInput {
  /** `QUOTEFLOW_API_URL`. */
  apiUrl: string;
  /** `QUOTEFLOW_DEV_PERSONA`. */
  persona: string | undefined;
  /** Builds the client once the URL and persona have passed (so a non-local host is never called). */
  client: (apiUrl: string, persona: string) => QuoteFlowClient;
}

const refuse = (message: string): GuardResult => ({
  ok: false,
  message: `QuoteFlow MCP server refused to start: ${message}`,
});

/**
 * The synthetic-data guard (`MCP-03`, plan P0-1). The server registers no tool unless:
 * 1. the API URL's host is `localhost` or `127.0.0.1`;
 * 2. `GET /api/v1/auth/config` says `authMode: 'dev'`, `environment: 'local'` and `sfMode: 'fake'`;
 * 3. `GET /api/v1/me` succeeds as the persona.
 *
 * It cannot see which database the API uses: the README says the local database must be the synthetic
 * seed (rule 8).
 */
export async function checkSyntheticGuard(input: GuardInput): Promise<GuardResult> {
  let url: URL;
  try {
    url = new URL(input.apiUrl);
  } catch {
    return refuse(`QUOTEFLOW_API_URL "${input.apiUrl}" is not a URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return refuse(`QUOTEFLOW_API_URL must be http(s); it is ${url.protocol}`);
  }
  if (url.username || url.password) {
    return refuse('QUOTEFLOW_API_URL must not carry a user name or password.');
  }
  if (!LOCAL_HOSTS.includes(url.hostname)) {
    return refuse(
      `QUOTEFLOW_API_URL points at "${url.hostname}". This server runs only against a QuoteFlow on this computer (localhost or 127.0.0.1) with synthetic data.`,
    );
  }
  const persona = input.persona?.trim();
  if (!persona) {
    return refuse(
      'QUOTEFLOW_DEV_PERSONA is not set. Set it to a dev persona key, for example "kam".',
    );
  }

  const client = input.client(url.origin, persona);
  let config;
  try {
    config = await client.authConfig();
  } catch (err) {
    return refuse(
      `could not read ${url.origin}/api/v1/auth/config (${describe(err)}). Start the local stack first (pnpm dev).`,
    );
  }
  if (config.authMode !== 'dev') {
    return refuse(
      `the API signs in with "${config.authMode}", not dev personas. This server runs only against a local API with AUTH_MODE=dev.`,
    );
  }
  if (config.environment !== 'local') {
    return refuse(
      `the API says it is the "${config.environment}" environment. This server runs only against a local one.`,
    );
  }
  if (config.sfMode !== 'fake') {
    return refuse(
      `the API reads Salesforce ${config.sfMode === undefined ? '(its sfMode is missing)' : `"${config.sfMode}"`}. This server runs only against the synthetic Salesforce fixture (SF_MODE=fake).`,
    );
  }

  try {
    const me = await client.me();
    return { ok: true, me };
  } catch (err) {
    const known = config.personas.map((p) => p.key).join(', ');
    return refuse(
      `persona "${persona}" cannot sign in (${describe(err)}). Known personas: ${known}.`,
    );
  }
}

const describe = (err: unknown): string =>
  isQuoteFlowApiError(err) ? err.detail : err instanceof Error ? err.message : String(err);
