import { describe, expect, it } from 'vitest';

import { FakeSalesforceReader } from './fake';
import { loadSyntheticFixture } from './fixtures/index';
import type { SalesforceReader } from './reader';

/** FB-60 (N1210-23): the like-item finder's product search, through the interface, over synthetic products. */
const reader = (): SalesforceReader => new FakeSalesforceReader(loadSyntheticFixture());

describe('FakeSalesforceReader.searchProducts', () => {
  it('serves synthetic products only', async () => {
    const all = await reader().searchProducts({ limit: 100 });
    expect(all.length).toBeGreaterThanOrEqual(20);
    for (const p of all) {
      expect(p.itemNumber).toMatch(/^SYN-/);
      expect(p.plant ?? '').toMatch(/synthetic/i);
    }
  });

  it('matches every word against item number, name or mold number', async () => {
    const r = reader();
    const boston = await r.searchProducts({ q: 'boston hdpe', limit: 100 });
    expect(boston.length).toBeGreaterThan(0);
    for (const p of boston) expect(p.name).toMatch(/boston/i);
    for (const p of boston) expect(p.name).toMatch(/hdpe/i);
    const [first] = await r.searchProducts({ q: 'SYN-HDBO16-001', limit: 5 });
    expect(first?.itemNumber).toBe('SYN-HDBO16-001');
    const byMold = await r.searchProducts({ q: first!.moldNumber!, limit: 5 });
    expect(byMold.map((p) => p.itemNumber)).toEqual(['SYN-HDBO16-001']);
    expect(await r.searchProducts({ q: 'no such flask', limit: 5 })).toEqual([]);
  });

  it('filters by resin (as a word), neck and ranges, and honours the limit', async () => {
    const r = reader();
    const hits = await r.searchProducts({
      resin: 'HDPE',
      neckFinish: '28-400',
      heightMm: { min: 170, max: 190 },
      limit: 100,
    });
    expect(hits.length).toBeGreaterThan(0);
    for (const p of hits) {
      expect(p.resin).toBe('HDPE');
      expect(p.neckFinish).toBe('28-400');
      expect(p.heightMm).toBeGreaterThanOrEqual(170);
      expect(p.heightMm).toBeLessThanOrEqual(190);
    }
    expect(await r.searchProducts({ resin: 'HDPE', limit: 2 })).toHaveLength(2);
    // The neck is compared normalised, and a product with no neck recorded is kept (unknown, not different).
    const necks = await r.searchProducts({ resin: 'HDPE', neckFinish: '28 mm / 400', limit: 100 });
    expect(necks.map((p) => p.itemNumber)).toContain('SYN-HDBO16-001');
    expect(necks.map((p) => p.itemNumber)).toContain('SYN-HDTO6-024');
    expect(necks.every((p) => p.neckFinish === null || p.neckFinish === '28-400')).toBe(true);
    // "PE" is not a word of "HDPE" or "PET".
    expect(await r.searchProducts({ resin: 'PE', limit: 100 })).toEqual([]);
  });

  it('counts its calls and fails when told to (like every fake method)', async () => {
    const fake = new FakeSalesforceReader(loadSyntheticFixture());
    await fake.searchProducts({ limit: 1 });
    expect(fake.calls.searchProducts).toBe(1);
    fake.failWith = new Error('down');
    await expect(fake.searchProducts({ limit: 1 })).rejects.toThrow('down');
  });
});
