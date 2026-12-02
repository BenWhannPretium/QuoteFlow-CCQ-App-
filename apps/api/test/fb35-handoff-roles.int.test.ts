import { QuoteListResponse } from '@ccq/contracts';
import type { DbClient } from '@ccq/db';
import { HANDOFF_ROLES, ROLES, holdsPermission, type Role } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-35 (N1201-13, provisional): the hand-off roles through the API, on real quotes in each stage.
 *
 * The NPI hand-off lead (NpiLead), a CSR lead (CsrLead), a CSR (Csr) and the NPI project engineer
 * (post-award) (PostAward) read a quote, its figures and its offer letters from the award on: Commit &
 * Hand Off and Closed – Won. They are refused a quote in any earlier stage and a closed-lost one, and
 * they edit nothing (a sample of the write routes, on a quote they can read). Every other role reads the
 * same quotes as before (permissions/matrix.int.test.ts sweeps every route for every role).
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
const quoteIn: Record<string, string> = {};

const READABLE = ['COMMIT_HANDOFF', 'AWARDED'] as const;
const REFUSED = [
  'INTAKE',
  'ENG_REVIEW',
  'QUOTING',
  'FINAL_REVIEW',
  'CUSTOMER_DECISION',
  'CLOSED_LOST',
] as const;

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb35');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url, RATE_LIMIT_MAX: '100000' }), { db });
  await app.ready();
  for (const stage of [...READABLE, ...REFUSED]) {
    const rows = await db.db.execute<{ quote_number: string }>(sql`
      SELECT quote_number FROM quote WHERE stage_key = ${stage} ORDER BY quote_number LIMIT 1`);
    const qn = rows[0]?.quote_number;
    expect(qn, stage).toBeDefined();
    quoteIn[stage] = qn!;
  }
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe.each(HANDOFF_ROLES)('%s', (role) => {
  const as = () => asRole(app, role);

  it.each(READABLE)(
    'reads a quote in %s, its figures, files, timeline and offer letters',
    async (stage) => {
      const qn = quoteIn[stage]!;
      const quote = await as().get(`/api/v1/quotes/${qn}`);
      expect(quote.statusCode, quote.body).toBe(200);
      expect(quote.json<{ quoteNumber: string; stageKey: string }>()).toMatchObject({
        quoteNumber: qn,
        stageKey: stage,
      });
      for (const path of ['attachments', 'offer-letter']) {
        const res = await as().get(`/api/v1/quotes/${qn}/${path}`);
        expect(res.statusCode, `${path}: ${res.body}`).toBe(200);
      }
    },
  );

  it.each(REFUSED)('is refused a quote in %s', async (stage) => {
    const qn = quoteIn[stage]!;
    for (const path of ['', '/attachments', '/offer-letter']) {
      const res = await as().get(`/api/v1/quotes/${qn}${path}`);
      expect([403, 404], `${path || 'quote'}: ${res.statusCode} ${res.body}`).toContain(
        res.statusCode,
      );
    }
  });

  it('sees only quotes from the award on in the Pipeline', async () => {
    const stages = new Set<string>();
    for (const status of ['', '&status=closed']) {
      const res = await as().get(`/api/v1/quotes?pageSize=200${status}`);
      expect(res.statusCode, res.body).toBe(200);
      const list = QuoteListResponse.parse(res.json());
      for (const q of list.items) stages.add(q.stageKey);
      expect(list.canExport).toBe(false);
    }
    expect([...stages].sort()).toEqual(['AWARDED', 'COMMIT_HANDOFF']);
  });

  it('edits nothing on a quote it can read', async () => {
    const qn = quoteIn.COMMIT_HANDOFF!;
    const writes: [method: 'POST' | 'PUT', path: string, body?: unknown][] = [
      ['POST', `/api/v1/quotes/${qn}/rework`],
      ['POST', `/api/v1/quotes/${qn}/gates/G6/decisions`, { outcomeKey: 'advance' }],
      ['POST', `/api/v1/quotes/${qn}/gates/G6/decisions`, { outcomeKey: 'hold' }],
      ['PUT', `/api/v1/quotes/${qn}/handoff`, { notes: 'x' }],
      ['POST', `/api/v1/quotes/${qn}/attachments`],
      ['PUT', `/api/v1/quotes/${qn}/terms`, { termsNotes: 'x' }],
      ['PUT', `/api/v1/quotes/${qn}/capital-flag`, { capitalLikely: true }],
      [
        'POST',
        `/api/v1/quotes/${qn}/offer-letter`,
        { attention: null, items: [], acknowledgedWarnings: [] },
      ],
      ['POST', `/api/v1/quotes/${qn}/requote`, { note: 'x' }],
      ['POST', `/api/v1/quotes/${qn}/escalations`, { code: 'process', note: 'x' }],
      ['POST', '/api/v1/feedback', { type: 'bug', severity: 3, description: 'x' }],
    ];
    for (const [method, path, body] of writes) {
      const res = await as().request(method, path, body);
      expect(res.statusCode, `${method} ${path}: ${res.body}`).toBe(403);
    }
    // Nothing changed on the quote.
    const [after] = await db.db.execute<{ stage_key: string }>(sql`
      SELECT stage_key FROM quote WHERE quote_number = ${qn}`);
    expect(after!.stage_key).toBe('COMMIT_HANDOFF');
  });
});

describe('the other roles are unchanged', () => {
  it('reads every stage as before: the roles that held quote.read without a stage qualifier still do', async () => {
    const others = ROLES.filter(
      (r) => !HANDOFF_ROLES.includes(r) && holdsPermission({ roles: [r] }, 'quote.read'),
    );
    expect(others.sort()).toEqual([
      'Admin',
      'Approver',
      'EngLead',
      'Engineer',
      'Finance',
      'KAM',
      'Leadership',
      'Pricing',
      'PricingLead',
      'ProductionScheduler',
      'SalesLeader',
    ] satisfies Role[]);
    for (const role of ['KAM', 'Finance', 'Leadership'] as const) {
      for (const stage of [...READABLE, ...REFUSED]) {
        const res = await asRole(app, role).get(`/api/v1/quotes/${quoteIn[stage]!}`);
        expect(res.statusCode, `${role} ${stage}: ${res.body}`).toBe(200);
      }
    }
  });
});
