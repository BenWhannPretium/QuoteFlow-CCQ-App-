import { PERMISSION_MATRIX, hybridConfig, parseWorkflowConfig } from '@ccq/domain';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { seedConfig } from '../seeds/config/index';
import { QUOTE_STAGE_TARGETS, SF_STAGE_COUNTS, seedSynthetic } from '../seeds/synthetic/index';
import { getSetting, loadWorkflowConfigInput } from '../src/repos/index';
import { appSetting, valueList } from '../src/schema/index';

const { db } = testDb();
const q = <R extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  raw<R>(db as never, query);
const count = async (table: string, where = sql`true`) =>
  Number(
    (
      await q<{ n: number }>(
        sql`select count(*)::int as n from ${sql.identifier(table)} where ${where}`,
      )
    )[0]!.n,
  );

describe('config seeds', () => {
  it('the DB workflow is exactly the domain hybrid model (single source)', async () => {
    const fromDb = parseWorkflowConfig(await loadWorkflowConfigInput(db));
    const sortKeys = <T extends Record<string, unknown>>(xs: T[], key: (x: T) => string) =>
      [...xs].sort((a, b) => key(a).localeCompare(key(b)));
    expect(fromDb.stages).toEqual(hybridConfig.stages);
    expect(fromDb.gates).toEqual(hybridConfig.gates);
    expect(fromDb.outcomes).toEqual(hybridConfig.outcomes);
    expect(sortKeys(fromDb.transitions, (t) => t.gateKey + t.outcomeKey)).toEqual(
      sortKeys(hybridConfig.transitions, (t) => t.gateKey + t.outcomeKey),
    );
    expect(sortKeys(fromDb.reasonCodes, (r) => r.context + r.code)).toEqual(
      sortKeys(hybridConfig.reasonCodes, (r) => r.context + r.code),
    );
    expect(sortKeys(fromDb.segregation, (r) => r.id)).toEqual(
      sortKeys(hybridConfig.segregation, (r) => r.id),
    );
  });

  it('role_permission mirrors the policy matrix, qualifiers included', async () => {
    const expected = Object.values(PERMISSION_MATRIX).reduce(
      (n, grants) => n + Object.keys(grants).length,
      0,
    );
    expect(await count('role_permission')).toBe(expected);
    const [row] = await q<{ qualifier: unknown }>(
      sql`select qualifier from role_permission where role = 'Engineer' and permission = 'engReview.edit'`,
    );
    expect(row!.qualifier).toEqual({ kind: 'assigned' });
  });

  it('value lists match the ERF template counts', async () => {
    const rows = await q<{ list_key: string; n: number }>(
      sql`select list_key, count(*)::int as n from value_list group by 1`,
    );
    const counts = Object.fromEntries(rows.map((r) => [r.list_key, r.n]));
    expect(counts).toMatchObject({
      process_type: 8,
      resin: 8, // FB-09: Danielle Leu's list (PCR content moved to the PCR field); FB-46: MDPE; FB-51: Blend of resins (provisional)
      // FB-12 (F-020): Melanie Rasche's 8 markets + the 5 retired codes kept inactive; 30 sub-markets.
      market: 13,
      sub_market: 30,
      product_family: 7,
      component: 6, // FB-02 (F-013): + Decoration
      request_class: 5, // FB-24 (N17-03): + Concept / innovation
      drawing_status: 4,
      packaging_type: 7, // FB-24 (N17-04): + Soldier pack. FB-59 (N1210-20): + Customer accepts several
      plant: 25, // FB-13: Jim Zweifel's 22 locations + the 3 placeholders kept inactive
      machine_type: 21, // FB-13: his 14 types + the 7 placeholders kept inactive
      // FB-02: Jim Zweifel's neck lists (F-010), PCR (F-055), color (F-023), component follow-ups (F-013).
      neck_diameter: 29,
      neck_finish_type: 18,
      neck_special_feature: 5,
      pcr_level: 6, // FB-09: 0% / Virgin, 25, 30, 50, 100, Other
      // FB-09: None, UV, Barrier, Antistat, Impact Modifier, Other. FB-15 (W13-08): + Fluorination.
      additive: 7,
      color_type: 5, // FB-15 (W13-07): Natural, Stock white, Stock black, Custom color; FB-48: In-house colour (the three stock ones retired)
      labels_purchased_by: 2,
      decoration_type: 4,
    });
    // F-010: the old single list is kept for history, not pickable; "Custom" asks for a description.
    const neck = await q<{ active: boolean }>(
      sql`select active from value_list where list_key = 'neck_finish'`,
    );
    expect(neck.length).toBeGreaterThan(0);
    expect(neck.every((r) => !r.active)).toBe(true);
    const custom = await q<{ list_key: string; meta: unknown }>(
      sql`select list_key, meta from value_list where code = 'CUSTOM' order by list_key`,
    );
    expect(custom).toEqual([
      { list_key: 'color_type', meta: { freeText: true } },
      { list_key: 'neck_diameter', meta: { freeText: true } },
      { list_key: 'neck_finish_type', meta: { freeText: true } },
      { list_key: 'neck_special_feature', meta: { freeText: true } },
    ]);
    const [decoration] = await q<{ meta: unknown }>(
      sql`select meta from value_list where list_key = 'component' and code = 'DECORATION'`,
    );
    expect(decoration!.meta).toEqual({
      followUps: ['decoration_types', 'decoration_print_colors'],
    });
  });

  it('settings, scoring v1 and sf_stage_map are seeded', async () => {
    expect(await getSetting(db, 'validity_days_default')).toBe(30);
    expect(await getSetting(db, 'g1_enabled')).toBe(true);
    expect(await getSetting(db, 'min_opportunity_value_warning_usd')).toBeNull();
    expect(await getSetting(db, 'min_volume_warning_by_process')).toEqual({});
    expect(await getSetting(db, 'sla_hours_by_stage')).toBeNull();
    expect(await getSetting(db, 'kam_can_see_peer_scores')).toBe(true);
    const [model] = await q<{
      attributes: { key: string; weight: number }[];
      tier_thresholds: unknown;
    }>(sql`select attributes, tier_thresholds from scoring_model where model_version = 1`);
    expect(model!.attributes.map((a) => a.key)).toEqual([
      'revenue',
      'volume',
      'strategic_fit',
      'capital_exposure',
      'customer_risk',
      'product_fit',
      'timing',
    ]);
    // Provisional PRD weights (D-19) that sum to 1; the row parses back into the domain model.
    expect(model!.attributes.reduce((n, a) => n + a.weight, 0)).toBeCloseTo(1, 6);
    // FB-02 (F-009): v2 times on "Quote needed by"; nothing else changed.
    const [v2] = await q<{ attributes: { key: string; input: string; weight: number }[] }>(
      sql`select attributes from scoring_model where model_version = 2`,
    );
    expect(v2!.attributes.find((a) => a.key === 'timing')).toMatchObject({
      input: 'days_to_quote_needed',
      weight: 0.1,
    });
    // FB-02 settings (provisional).
    // FB-24 (N17-03): a concept / innovation request can be submitted too.
    expect(await getSetting(db, 'intake_allowed_request_classes')).toEqual(['CCQ', 'CONCEPT']);
    expect(await getSetting(db, 'intake_min_spec_exempt_classes')).toEqual(['CONCEPT']);
    expect(await getSetting(db, 'intake_variants_note_max_length')).toBe(300);
    expect(await getSetting(db, 'intake_min_spec_fields')).toEqual([
      'height',
      'widthOrDiameter',
      'depth',
      'gramWeight',
      'neck',
      'resin',
      'color',
    ]);
    expect(await getSetting(db, 'qualification_exception_note_outcomes')).toEqual(['G1:advance']);
    // The org's 14 active OpportunityStage rows (read 2026-10-24).
    expect(await count('sf_stage_map')).toBe(14);
    const [lostOther] = await q<{ requires_note: boolean }>(
      sql`select requires_note from reason_code where context = 'lost' and code = 'other'`,
    );
    expect(lostOther!.requires_note).toBe(true);
  });

  it('every config row is provisional', async () => {
    for (const table of [
      'stage_definition',
      'gate_definition',
      'gate_outcome_definition',
      'transition_rule',
      'segregation_rule',
      'reason_code',
      'role_permission',
      'value_list',
      'app_setting',
      'scoring_model',
      'sf_stage_map',
    ]) {
      // FB-09: Danielle Leu approved product family and resin; FB-12: Melanie Rasche approved the
      // 8 active markets (both 2026-11-09); FB-13: Jim Zweifel approved the plants and machine types
      // (2026-11-10). Nothing else is approved.
      const approved =
        table === 'value_list'
          ? sql`provisional = false and list_key not in ('product_family', 'resin', 'market', 'plant', 'machine_type')`
          : sql`provisional = false`;
      expect(await count(table, approved), table).toBe(0);
    }
    const approvedMarkets = await q<{ code: string; active: boolean; approved_at: Date | null }>(
      sql`select code, active, approved_at from value_list where provisional = false and list_key = 'market' order by sort`,
    );
    expect(approvedMarkets.map((r) => r.code)).toEqual([
      'FOOD',
      'BEVERAGE',
      'NUTRITION_WELLNESS',
      'OTC_HEALTH',
      'CLINICAL',
      'PERSONAL_CARE',
      'HOME_CARE',
      'AUTO_COMMERCIAL_CHEMICAL',
    ]);
    expect(approvedMarkets.every((r) => r.active && r.approved_at !== null)).toBe(true);
  });

  it('re-running is idempotent and never overwrites an approved value', async () => {
    const tables = [
      'stage_definition',
      'gate_outcome_definition',
      'reason_code',
      'role_permission',
      'value_list',
      'app_setting',
    ];
    const before = await Promise.all(tables.map((t) => count(t)));
    await db
      .transaction(async (tx) => {
        await tx
          .update(appSetting)
          .set({ value: 45, provisional: false, approvedAt: new Date() })
          .where(eq(appSetting.key, 'validity_days_default'));
        await tx
          .update(valueList)
          .set({ label: 'Edited while provisional' })
          .where(eq(valueList.code, 'BARRIER'));
        await seedConfig(tx);
        expect(await Promise.all(tables.map((t) => count(t)))).toEqual(before);
        expect(await getSetting(tx, 'validity_days_default')).toBe(45); // approved: kept
        const [barrier] = await tx.select().from(valueList).where(eq(valueList.code, 'BARRIER'));
        expect(barrier!.label).toBe('Barrier'); // provisional: refreshed from the seed
        tx.rollback();
      })
      .catch((err: Error) => {
        if (!/rollback/i.test(err.message)) throw err;
      });
  });
});

describe('synthetic data', () => {
  it('has 20 users (FB-07 added Finance, FB-16 the production scheduler, FB-35 the four hand-off personas, FB-42 the product engineer), ~70 customers (some not yet established) and 102 opportunities in the report mix', async () => {
    expect(await count('app_user')).toBe(20);
    expect(await count('customer')).toBe(70);
    expect(
      await count('customer', sql`status = 'not_yet_established' and sf_account_id is null`),
    ).toBeGreaterThan(0);
    const rows = await q<{ sf_stage: string; n: number }>(
      sql`select sf_stage, count(*)::int as n from sf_opportunity_snapshot group by 1`,
    );
    expect(Object.fromEntries(rows.map((r) => [r.sf_stage, r.n]))).toEqual(
      Object.fromEntries(SF_STAGE_COUNTS),
    );
    const [range] = await q<{ lo: number; hi: number }>(
      sql`select min(amount)::float as lo, max(amount)::float as hi from sf_opportunity_snapshot`,
    );
    expect(range!.lo).toBeGreaterThanOrEqual(1_000);
    expect(range!.hi).toBeLessThanOrEqual(1_400_000);
    const [bad] = await q<{ n: number }>(
      sql`select count(*)::int as n from sf_opportunity_snapshot where name !~ '^.+ / .+ / [0-9]+oz .+$'`,
    );
    expect(bad!.n).toBe(0);
  });

  it('has 150 quotes across every stage', async () => {
    const rows = await q<{ stage_key: string; n: number }>(
      sql`select stage_key, count(*)::int as n from quote group by 1`,
    );
    expect(Object.fromEntries(rows.map((r) => [r.stage_key, r.n]))).toEqual(
      Object.fromEntries(QUOTE_STAGE_TARGETS),
    );
    // B-26: every stage but "commitment not authorized", which the synthetic set never reaches.
    expect(new Set(rows.map((r) => r.stage_key))).toEqual(
      new Set(hybridConfig.stages.map((s) => s.key).filter((k) => k !== 'NOT_AUTHORIZED')),
    );
  });

  it('every quote carries an engine score; G1 rework quotes are back with the KAM', async () => {
    // FB-02: a new database scores with model v2 (timing on Quote needed by) from v1's date.
    const tiers = await q<{ priority_tier: string; n: number }>(
      sql`select priority_tier, count(*)::int as n from quote
          where priority_score is null or scoring_model_version is distinct from 2 group by 1`,
    );
    expect(tiers).toEqual([]);
    const keys = await q<{ priority_tier: string }>(sql`select distinct priority_tier from quote`);
    for (const k of keys)
      expect(['CRITICAL', 'HIGH', 'STANDARD', 'LOW']).toContain(k.priority_tier);
    // 3 INTAKE quotes were reworked at G1 and not resubmitted: submitted_at is cleared.
    expect(
      await count('quote', sql`stage_key = 'INTAKE' and submitted_at is null and version = 2`),
    ).toBe(3);
    expect(await count('quote', sql`submitted_at is null and stage_key <> 'INTAKE'`)).toBe(0);
  });

  it('history is consistent with each quote’s current state', async () => {
    // Exactly one open stage_history row, matching the quote's stage.
    const [mismatch] = await q<{ n: number }>(sql`
      select count(*)::int as n from quote q
      where (select count(*) from stage_history h where h.quote_id = q.id and h.exited_at is null) <> 1
         or (select h.stage_key from stage_history h where h.quote_id = q.id and h.exited_at is null) <> q.stage_key`);
    expect(mismatch!.n).toBe(0);
    // On-hold quotes have one open hold; others none.
    const [holds] = await q<{ n: number }>(sql`
      select count(*)::int as n from quote q
      where (q.status = 'on_hold') <> exists (select 1 from quote_hold h where h.quote_id = q.id and h.ended_at is null)`);
    expect(holds!.n).toBe(0);
    // Closed quotes carry outcome, reason, closure owner and date (CR-39; B-13: an award's reason is
    // its acceptance evidence). Customer outcomes are owned by the KAM, internal no-gos by the decider.
    expect(
      await count(
        'quote',
        sql`status = 'closed' and (outcome is null or outcome_reason_code is null or closure_owner_id is null or closed_at is null)`,
      ),
    ).toBe(0);
    expect(
      await count(
        'quote',
        sql`outcome in ('awarded', 'lost', 'expired') and closure_owner_id <> kam_user_id`,
      ),
    ).toBe(0);
    // Every award has its hand-off record, with the decision's evidence.
    expect(
      await count(
        'quote',
        sql`stage_key = 'AWARDED' and not exists (select 1 from handoff_record h where h.quote_id = quote.id and h.acceptance_evidence = quote.outcome_reason_code)`,
      ),
    ).toBe(0);
    // Version bumps are explained by return/rework/requote decisions.
    expect(await count('quote', sql`version > 1`)).toBeGreaterThan(0);
    // Every stage move left a gate decision, activity and audit trail.
    expect(await count('gate_decision')).toBeGreaterThan(300);
    expect(
      await count(
        'quote',
        sql`not exists (select 1 from audit_event a where a.quote_id = quote.id and a.action = 'create')`,
      ),
    ).toBe(0);
    // Awarded quotes have a hand-off record; quotes past G2 have capacity evidence.
    expect(
      await count(
        'quote',
        sql`stage_key = 'AWARDED' and not exists (select 1 from handoff_record h where h.quote_id = quote.id)`,
      ),
    ).toBe(0);
    expect(
      await count(
        'quote',
        sql`stage_key in ('QUOTING','FINAL_REVIEW','CUSTOMER_DECISION','AWARDED') and not exists (select 1 from capacity_evidence c where c.quote_id = quote.id)`,
      ),
    ).toBe(0);
    // Extras exist: overrides, holds and returns, attachments (metadata only).
    expect(await count('override')).toBeGreaterThan(5);
    expect(
      await count('gate_decision', sql`outcome_key in ('return','rework','requote')`),
    ).toBeGreaterThan(5);
    expect(await count('attachment', sql`sp_item_id is not null`)).toBe(0);
    // Quote numbers are chronological.
    const [order] = await q<{ n: number }>(
      sql`select count(*)::int as n from (select created_at, lag(created_at) over (order by quote_number) prev from quote) x where created_at < prev`,
    );
    expect(order!.n).toBe(0);
  });

  it('a re-run is a no-op', async () => {
    const before = await count('gate_decision');
    const result = await db.transaction((tx) => seedSynthetic(tx));
    expect(result.quotes).toBe('already-present');
    expect(await count('gate_decision')).toBe(before);
    expect(await count('app_user')).toBe(20);
  });
});
