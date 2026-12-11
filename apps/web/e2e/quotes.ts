import { expect, type APIRequestContext, type Page } from '@playwright/test';

// Quotes created through the API as the KAM persona, for specs that start from a submitted quote
// (the intake UI has its own spec). The e2e database is config-seeded only.

export const DEV_USER_HEADER = 'x-dev-user';
export const asKam = { [DEV_USER_HEADER]: 'kam' };

/** YYYY-MM-DD `days` from today (UTC), for the intake's need-by dates. */
export const isoDaysFromNow = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The opportunities the KAM persona has an open intake draft on. The wizard creates the draft the
 * moment a spec clicks "Use this opportunity", so these are taken even though they have no quote yet:
 * a second spec quoting one would make the first one's submit meet "already open" (FB-19).
 */
async function draftedOpportunities(request: APIRequestContext): Promise<Set<string>> {
  const res = await request.get('/api/v1/quotes/drafts', { headers: asKam });
  expect(res.ok(), await res.text()).toBe(true);
  const { items } = (await res.json()) as { items: { sfOpportunityId: string | null }[] };
  return new Set(items.flatMap((d) => (d.sfOpportunityId ? [d.sfOpportunityId] : [])));
}

const shuffled = <T>(xs: T[]) =>
  xs
    .map((x) => ({ x, k: Math.random() }))
    .sort((a, b) => a.k - b.k)
    .map(({ x }) => x);

/**
 * Opportunities handed out although they already have an active quote, because the free ones ran out.
 * The specs share 87 open synthetic opportunities; since the UX specs (2026-11-17) a full run asks for
 * more than that, and the specs that ran last failed with "no free Salesforce opportunity". A quote
 * built through the API does not need an opportunity of its own: the workflow setting
 * `opportunity_active_quotes` (seeded `warn`) lets a KAM put a separate quote on the same opportunity
 * after confirming, and `submitQuote` confirms for these.
 */
const sharedOpportunities = new Set<string>();

export async function freeOpportunities(
  request: APIRequestContext,
  count: number,
  /**
   * FB-39: a spec whose quote is built through the API and never needs the intake picker can take
   * opportunities that already have a quote first, leaving the free ones (a fixed pool of 87) to the
   * specs that pick one in the intake UI. Free ones are used only when none is taken yet.
   *
   * `freeOnly`: never hand out one that already has a quote (fewer than `count`, or none, when the free
   * ones have run out), for a spec whose quote must be the only one on its opportunity (fb29).
   */
  opts: { preferShared?: boolean; freeOnly?: boolean } = {},
): Promise<string[]> {
  const found = new Set<string>();
  const taken = new Set<string>();
  // A search returns at most 50 rows, ranked the same way every time, so a few broad words alone stop
  // reaching free opportunities once the specs have quoted the top 50. The synthetic names carry the
  // size ("16oz HDPE Boston Round"), so the sizes split the pool into small, reachable groups.
  const sizes = ['2oz', '4oz', '8oz', '12oz', '16oz', '24oz', '32oz', '64oz', '128oz'];
  for (const q of ['Bottle', 'Jar', 'Closure', 'Preform', 'Tub', 'Pack', 'Container', ...sizes]) {
    const res = await request.get(
      `/api/v1/salesforce/opportunities?q=${q}&mine=false&openOnly=true&limit=50`,
      { headers: asKam },
    );
    expect(res.ok(), await res.text()).toBe(true);
    const body = (await res.json()) as {
      items: { id: string; accountId: string | null; activeQuote: unknown }[];
    };
    for (const o of body.items) {
      if (!o.accountId) continue;
      if (!o.activeQuote) found.add(o.id);
      else taken.add(o.id);
    }
    if (found.size >= count + 5) break;
    if (opts.preferShared && taken.size >= count + 5) break;
  }
  // An opportunity with an open KAM intake draft is held by the spec that drafted it, free or not: a
  // free one would meet "already open" at that spec's submit, and a quoted one would get a second quote
  // beside the one that spec needs alone (fb29 holds its opportunity this way while it records an
  // outcome). Read after the searches: a spec drafts before it submits, so any quote the searches saw
  // on a held opportunity was submitted after its draft, which this read then lists.
  const drafted = await draftedOpportunities(request);
  for (const id of drafted) {
    found.delete(id);
    taken.delete(id);
  }
  if (opts.freeOnly) return shuffled([...found]).slice(0, count + 5);
  if (opts.preferShared && taken.size >= count) {
    const shared = shuffled([...taken]).slice(0, count + 5);
    for (const id of shared) sharedOpportunities.add(id);
    return shared;
  }
  // Shuffle so parallel / repeated runs don't race for the same opportunity.
  const free = shuffled([...found]).slice(0, count + 5);
  if (free.length >= count) return free;
  // Not enough free ones left: make up the number with opportunities that already have a quote.
  const shared = shuffled([...taken]).slice(0, count + 5 - free.length);
  for (const id of shared) sharedOpportunities.add(id);
  return [...free, ...shared];
}

/**
 * Picks a free opportunity in the intake picker and starts its intake (step 2). It prefers one that
 * `word` finds, as a KAM would search; when every one of those already has a quote, it takes any free
 * opportunity. The specs share 87 open synthetic opportunities and create about 65 quotes a run, so one
 * word's handful (17 jars) can be used up by the API-built quotes before the spec that searches for it
 * runs. An opportunity another spec has an intake draft on counts as taken, and the word's matches
 * are shuffled so specs searching the same word don't reach for the same one. Each candidate is found
 * by its exact name and picked by its id; one that a parallel spec quoted a moment ago (no "Use"
 * button any more) is skipped.
 */
export async function pickOpportunity(
  page: Page,
  request: APIRequestContext,
  word: string,
): Promise<void> {
  const drafted = await draftedOpportunities(request);
  const res = await request.get(
    `/api/v1/salesforce/opportunities?q=${encodeURIComponent(word)}&mine=false&openOnly=true&limit=50`,
    { headers: asKam },
  );
  expect(res.ok(), await res.text()).toBe(true);
  const { items } = (await res.json()) as {
    items: { id: string; name: string; accountId: string | null; activeQuote: unknown }[];
  };
  const byWord = shuffled(items.filter((o) => !o.activeQuote && o.accountId && !drafted.has(o.id)));

  if (await pickFirstFree(page, byWord)) return;
  // Only when the word has nothing free left: any free opportunity (a few more requests).
  const anyFree = [];
  for (const id of await freeOpportunities(request, 5)) {
    const detail = await request.get(`/api/v1/salesforce/opportunities/${id}`, { headers: asKam });
    expect(detail.ok(), await detail.text()).toBe(true);
    const { opportunity } = (await detail.json()) as { opportunity: { name: string } };
    anyFree.push({ id, name: opportunity.name });
  }
  if (await pickFirstFree(page, anyFree)) return;
  throw new Error(`no free Salesforce opportunity for the intake picker (searched "${word}")`);
}

/**
 * In the intake picker (on /intake/new), picks the first of `candidates` that is still free and starts
 * its intake (step 2): each is found by its exact name and picked by its id, and one a parallel spec
 * quoted a moment ago (no "Use" button any more) is skipped. Returns the picked id, or null.
 */
export async function pickFirstFree(
  page: Page,
  candidates: readonly { id: string; name: string }[],
): Promise<string | null> {
  await page.getByRole('button', { name: 'All', exact: true }).click();
  for (const { id, name } of candidates) {
    await page.getByLabel('Find the Salesforce opportunity').fill(name);
    const card = page.locator(`[data-testid="opportunity-card"][data-opportunity-id="${id}"]`);
    await expect(card).toBeVisible({ timeout: 15_000 });
    const use = card.getByRole('button', { name: /^Use / });
    if (!(await use.isVisible())) continue;
    await use.click();
    await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', '2');
    return id;
  }
  return null;
}

/** Creates and submits an intake as the KAM; returns the quote number (waiting for G1). */
export async function submitQuote(
  request: APIRequestContext,
  candidates: string[],
  over: Record<string, unknown> = {},
  /** The persona who submits (and so becomes the quote's KAM): `kam` unless a spec needs another. */
  persona = 'kam',
): Promise<string> {
  while (candidates.length > 0) {
    const quoteNumber = await submitQuoteOn(request, candidates.shift()!, over, persona);
    if (quoteNumber) return quoteNumber;
  }
  throw new Error('no free Salesforce opportunity for the e2e spec');
}

/**
 * As `submitQuote`, on this one opportunity: the quote number, or null when another spec's quote took
 * the opportunity first (the submit's 409).
 */
export async function submitQuoteOn(
  request: APIRequestContext,
  id: string,
  over: Record<string, unknown> = {},
  persona = 'kam',
): Promise<string | null> {
  const asSubmitter = { [DEV_USER_HEADER]: persona };
  const draftId = await createDraftOn(request, id, over, persona);
  const submit = await request.post(`/api/v1/quotes/drafts/${draftId}/submit`, {
    headers: asSubmitter,
  });
  if (submit.status() === 409) return null; // someone else took this opportunity
  expect(submit.status(), await submit.text()).toBe(201);
  return ((await submit.json()) as { quoteNumber: string }).quoteNumber;
}

/** A complete intake draft on this opportunity, not submitted (FB-58: a spec finishes it in the wizard). */
export async function createDraftOn(
  request: APIRequestContext,
  id: string,
  over: Record<string, unknown> = {},
  persona = 'kam',
): Promise<string> {
  const asSubmitter = { [DEV_USER_HEADER]: persona };
  const detail = await request.get(`/api/v1/salesforce/opportunities/${id}`, { headers: asKam });
  const sf = (await detail.json()) as {
    opportunity: {
      name: string;
      accountId: string;
      accountName: string;
      closeDate: string | null;
    };
    account: { id: string; name: string } | null;
  };
  const shipTo = {
    line1: '1 Test Way',
    city: 'St. Louis',
    state: 'MO',
    postal: '63101',
    country: 'US',
  };
  const draft = await request.post('/api/v1/quotes/drafts', {
    headers: asSubmitter,
    data: {
      data: {
        sfOpportunityId: id,
        sfOpportunityName: sf.opportunity.name,
        customer: {
          status: 'existing',
          sfAccountId: sf.account?.id ?? sf.opportunity.accountId,
          name: sf.account?.name ?? sf.opportunity.accountName,
        },
        shipTo,
        shipToDefault: shipTo,
        requestClass: 'CCQ',
        productFamily: 'BOTTLE',
        components: ['CONTAINER'],
        market: 'FOOD',
        subMarket: 'FOOD_SNACKS', // FB-15 (W13-02): required
        resin: 'HDPE',
        // FB-02 (F-010, F-055, F-023, F-016): the product facts and the minimum spec (no drawing file).
        neckDiameter: '28',
        neckFinishType: '410',
        pcrLevel: '0',
        heightMm: 180,
        widthOrDiameterMm: 65,
        depthMm: 65,
        gramWeightG: 24,
        packagingType: 'BULK',
        estAnnualVolume: 750_000,
        estAnnualRevenue: 150_000,
        // FB-02 (F-009): the need-by dates replace the close date (after today; product on or after).
        quoteNeededBy: isoDaysFromNow(30),
        productNeededBy: isoDaysFromNow(120),
        drawingStatus: 'HAVE_DRAWING',
        // An opportunity handed out although it has a quote: the KAM's "separate quote" confirmation.
        ...(sharedOpportunities.has(id) ? { separateQuoteConfirmed: true } : {}),
        ...over,
      },
    },
  });
  expect(draft.status(), await draft.text()).toBe(201);
  return ((await draft.json()) as { id: string }).id;
}

/**
 * FB-39 (N1203-12): only the production scheduler assigned to the quote signs capacity off (the
 * engineering lead no longer can). Setups that need a signed-off capacity call this: the lead assigns the
 * seeded production scheduler (keeping the engineer already assigned, else the seeded engineer), and the
 * scheduler signs off.
 */
export async function signOffCapacity(
  request: APIRequestContext,
  quoteNumber: string,
  data: Record<string, unknown> = { status: 'approved' },
) {
  const headers = (persona: string) => ({ [DEV_USER_HEADER]: persona });
  const idOf = async (persona: string) => {
    const me = await request.get('/api/v1/me', { headers: headers(persona) });
    return ((await me.json()) as { user: { id: string } }).user.id;
  };
  const quote = await request.get(`/api/v1/quotes/${quoteNumber}`, {
    headers: headers('eng-lead'),
  });
  expect(quote.status(), await quote.text()).toBe(200);
  const eng = (
    (await quote.json()) as {
      engineering: { assignedEngineerId: string | null; assignedSchedulerId: string | null };
    }
  ).engineering;
  const schedulerId = await idOf('production-scheduler');
  if (eng.assignedSchedulerId !== schedulerId) {
    const assigned = await request.post(`/api/v1/quotes/${quoteNumber}/assignment`, {
      headers: headers('eng-lead'),
      data: { engineerId: eng.assignedEngineerId ?? (await idOf('engineer')), schedulerId },
    });
    expect(assigned.status(), await assigned.text()).toBe(200);
  }
  // FB-44 (N1204-27): approving needs a capacity evidence row on every item (the seed, 1).
  if (data.status === 'approved') await addCapacityEvidence(request, quoteNumber);
  const res = await request.put(`/api/v1/quotes/${quoteNumber}/capacity-signoff`, {
    headers: headers('production-scheduler'),
    data,
  });
  expect(res.status(), await res.text()).toBe(200);
  return res;
}

/**
 * FB-44 (N1204-27): one capacity evidence row on every item of the quote that has none, as the
 * assigned production scheduler (who must already be assigned). Items with rows are left alone.
 */
export async function addCapacityEvidence(request: APIRequestContext, quoteNumber: string) {
  const headers = { [DEV_USER_HEADER]: 'production-scheduler' };
  const me = await request.get('/api/v1/me', { headers });
  const analystId = ((await me.json()) as { user: { id: string } }).user.id;
  const quote = await request.get(`/api/v1/quotes/${quoteNumber}`, { headers });
  expect(quote.status(), await quote.text()).toBe(200);
  const eng = (
    (await quote.json()) as {
      engineering: {
        review: { plantCode: string | null };
        capacityEvidence: unknown[];
        items: { id: string; capacityEvidence: unknown[] }[];
      };
    }
  ).engineering;
  const items =
    eng.items.length > 0
      ? eng.items.map((i) => ({ itemId: i.id, rows: i.capacityEvidence.length }))
      : [{ itemId: undefined, rows: eng.capacityEvidence.length }];
  for (const { itemId, rows } of items) {
    if (rows > 0) continue;
    const res = await request.put(`/api/v1/quotes/${quoteNumber}/capacity-evidence`, {
      headers,
      data: {
        ...(itemId ? { itemId } : {}),
        rows: [
          {
            site: eng.review.plantCode ?? 'AURORA',
            lineAsset: 'Line 1',
            assumedEffectivenessPct: 70,
            cycleTimeS: 14.5,
            utilizationBeforePct: 50,
            analysisDate: '2026-11-14',
            analystId,
          },
        ],
      },
    });
    expect(res.status(), await res.text()).toBe(200);
  }
}
