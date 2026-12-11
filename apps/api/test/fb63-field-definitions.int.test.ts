/**
 * FB-63 (N1210-26; Bailey Schmitt; provisional): "Show field definitions" and the glossary.
 *
 * - The switch is a `user_preference` row (`ui.show_field_definitions`), a missing row meaning on. It is
 *   read with the session (`GET /me`, so the first paint is right) and on the preferences page, written
 *   through the existing `PUT /me/preferences` (permission `authenticated`, unchanged) and audited with
 *   the email switches. It is per user.
 * - The glossary is the setting `glossary_terms`, served with the public config (permission
 *   `quote.read`, unchanged): no new route, so no new permission-matrix rows. Every role in ROLES reads
 *   it, checked here. A malformed entry is refused by the settings editor.
 *
 * Synthetic data only.
 */
import {
  AdminSettingsResponse,
  MeResponse,
  PreferencesResponse,
  PublicConfigResponse,
} from '@ccq/contracts';
import type { DbClient } from '@ccq/db';
import { GLOSSARY_TERMS_SEED, ROLES, SHOW_FIELD_DEFINITIONS_PREFERENCE } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
const clock = new Date('2026-12-11T15:00:00Z');

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb63_definitions');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url, RATE_LIMIT_MAX: '100000' }), {
    db,
    now: () => clock,
  });
  await app.ready();
}, 120_000);
afterAll(async () => {
  await app.close();
});

const me = async (role: Parameters<typeof asRole>[1]) => {
  const res = await asRole(app, role).get('/api/v1/me');
  expect(res.statusCode, res.body).toBe(200);
  return MeResponse.parse(res.json());
};

describe('FB-63: show field definitions, per user', () => {
  it('is on by default, saved per user, read back with the next session, and audited', async () => {
    expect((await me('KAM')).uiPreferences).toEqual({ showFieldDefinitions: true });
    const prefs = await asRole(app, 'KAM').get('/api/v1/me/preferences');
    expect(PreferencesResponse.parse(prefs.json()).ui).toEqual({ showFieldDefinitions: true });

    const off = await asRole(app, 'KAM').put('/api/v1/me/preferences', {
      ui: { showFieldDefinitions: false },
    });
    expect(off.statusCode, off.body).toBe(200);
    expect(PreferencesResponse.parse(off.json()).ui.showFieldDefinitions).toBe(false);

    // The next session (a fresh GET /me) reads it back; another user is untouched.
    expect((await me('KAM')).uiPreferences).toEqual({ showFieldDefinitions: false });
    expect((await me('Engineer')).uiPreferences).toEqual({ showFieldDefinitions: true });

    const kamId = (await me('KAM')).user.id;
    const stored = await db.db.execute<{ value: unknown }>(
      sql`select value from user_preference where user_id = ${kamId} and key = ${SHOW_FIELD_DEFINITIONS_PREFERENCE}`,
    );
    expect(stored.map((r) => r.value)).toEqual([false]);
    const audits = await db.db.execute<{ before: unknown; after: unknown }>(
      sql`select before, after from audit_event where entity = 'user_preference' and entity_id = ${kamId}`,
    );
    expect(audits.map((a) => a.after)).toEqual([{ [SHOW_FIELD_DEFINITIONS_PREFERENCE]: false }]);
    expect(audits[0]!.before).toEqual({ [SHOW_FIELD_DEFINITIONS_PREFERENCE]: true });

    // The same value again changes nothing and writes no audit; switching back on is one more.
    await asRole(app, 'KAM').put('/api/v1/me/preferences', { ui: { showFieldDefinitions: false } });
    await asRole(app, 'KAM').put('/api/v1/me/preferences', { ui: { showFieldDefinitions: true } });
    const after = await db.db.execute<{ n: number }>(
      sql`select count(*)::int as n from audit_event where entity = 'user_preference' and entity_id = ${kamId}`,
    );
    expect(after[0]!.n).toBe(2);
    expect((await me('KAM')).uiPreferences).toEqual({ showFieldDefinitions: true });
  });

  it('leaves the email switches as they were, and refuses an unknown screen preference', async () => {
    const email = await asRole(app, 'Pricing').put('/api/v1/me/preferences', {
      email: { 'comment.posted': false },
    });
    expect(email.statusCode, email.body).toBe(200);
    expect(PreferencesResponse.parse(email.json()).ui.showFieldDefinitions).toBe(true);
    const unknown = await asRole(app, 'Pricing').put('/api/v1/me/preferences', {
      ui: { compactMode: true },
    });
    expect(unknown.statusCode).toBe(400);
  });

  it('every role reads and writes its own switch', async () => {
    for (const role of ROLES) {
      const res = await asRole(app, role).get('/api/v1/me/preferences');
      expect(res.statusCode, `${role} ${res.body}`).toBe(200);
      expect(PreferencesResponse.parse(res.json()).ui, role).toEqual({
        showFieldDefinitions: true,
      });
      // PUT with the ui part: allowed for every role, on the caller's own row only.
      const off = await asRole(app, role).put('/api/v1/me/preferences', {
        ui: { showFieldDefinitions: false },
      });
      expect(off.statusCode, `${role} ${off.body}`).toBe(200);
      expect(PreferencesResponse.parse(off.json()).ui, role).toEqual({
        showFieldDefinitions: false,
      });
      const on = await asRole(app, role).put('/api/v1/me/preferences', {
        ui: { showFieldDefinitions: true },
      });
      expect(on.statusCode, `${role} ${on.body}`).toBe(200);
    }
  });

  it('refuses a caller who is not signed in (GET and PUT)', async () => {
    const get = await app.inject({ method: 'GET', url: '/api/v1/me/preferences' });
    expect(get.statusCode).toBe(401);
    const put = await app.inject({
      method: 'PUT',
      url: '/api/v1/me/preferences',
      payload: { ui: { showFieldDefinitions: false } },
    });
    expect(put.statusCode).toBe(401);
  });
});

describe('FB-63: the glossary', () => {
  it('every role reads the seeded terms with the public config', async () => {
    for (const role of ROLES) {
      const res = await asRole(app, role).get('/api/v1/config/public');
      expect(res.statusCode, `${role} ${res.body}`).toBe(200);
      const terms = PublicConfigResponse.parse(res.json()).settings.glossary_terms as {
        key: string;
      }[];
      expect(
        terms.map((t) => t.key),
        role,
      ).toEqual(GLOSSARY_TERMS_SEED.map((t) => t.key));
    }
  });

  it('the settings editor refuses a malformed entry and keeps a good one', async () => {
    const list = await asRole(app, 'Admin').get('/api/v1/admin/config/settings');
    const current = AdminSettingsResponse.parse(list.json()).items.find(
      (s) => s.key === 'glossary_terms',
    )!;
    const patch = (value: unknown, version = current.version) =>
      asRole(app, 'Admin').patch('/api/v1/admin/config/settings/glossary_terms', {
        version,
        changeReason: 'FB-63 integration test',
        value,
      });
    const bad = await patch([{ key: 'PCR!', term: 'PCR', plain: 'x', whenToUse: '' }]);
    expect(bad.statusCode, bad.body).toBe(422);
    const dangling = await patch([
      { key: 'pcr', term: 'PCR', plain: 'x', whenToUse: '', relatedKeys: ['nope'] },
    ]);
    expect(dangling.statusCode, dangling.body).toBe(422);
    const good = await patch([
      ...GLOSSARY_TERMS_SEED,
      { key: 'sku', term: 'SKU', plain: 'Definition to come.', whenToUse: '' },
    ]);
    expect(good.statusCode, good.body).toBe(200);
  });
});
