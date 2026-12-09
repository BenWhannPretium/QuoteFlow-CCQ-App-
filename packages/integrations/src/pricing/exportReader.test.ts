import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setImmediate as setImmediatePromise, setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { EXPORT_SHEETS } from './exportColumns';
import { PricingExportError, readPricingExport, writeExportXlsx } from './exportReader';
import { mapExportRow, toHistoryRecord } from './historyMapper';
import { syntheticExportSheets, syntheticPricingExport } from './synthetic';
import { loadSyntheticFixture } from '../salesforce/fixtures/index';

/** Reads every sheet; `perRow` runs (and is awaited) after each row, like the import's DB writes. */
async function readAll(
  input: Buffer | string,
  perRow?: (n: number) => Promise<unknown> | undefined,
  tempDir?: string,
) {
  const out: { kind: string; sheet: string; missing: string[]; rows: Record<string, unknown>[] }[] =
    [];
  const source = typeof input === 'string' ? input : Readable.from(input);
  let n = 0;
  for await (const s of readPricingExport(source, { tempDir })) {
    const rows: Record<string, unknown>[] = [];
    for await (const r of s.rows) {
      rows.push(r);
      await perRow?.(n++);
    }
    out.push({ kind: s.kind, sheet: s.sheet, missing: s.missingColumns, rows });
  }
  return out;
}

const counts = (sheets: Awaited<ReturnType<typeof readAll>>) =>
  sheets.map((s) => [s.kind, s.rows.length]);

/** The same workbook parts, re-zipped in another entry order (the reader must not care). */
async function reorder(buffer: Buffer, order: (names: string[]) => string[]): Promise<Buffer> {
  const source = await JSZip.loadAsync(buffer);
  const names = Object.keys(source.files).filter((n) => !source.files[n]!.dir);
  const ordered = order(names);
  expect([...ordered].sort()).toEqual([...names].sort());
  const out = new JSZip();
  for (const name of ordered) out.file(name, await source.file(name)!.async('nodebuffer'));
  return out.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const isSheet = (n: string) => n.startsWith('xl/worksheets/');
const WORKBOOK_PARTS = [
  'xl/workbook.xml',
  'xl/_rels/workbook.xml.rels',
  'xl/sharedStrings.xml',
  'xl/styles.xml',
];
const isPart = (n: string) => WORKBOOK_PARTS.includes(n);
const present = (names: string[], ordered: string[]) =>
  ordered.filter((x, i) => names.includes(x) && ordered.indexOf(x) === i);
const ENTRY_ORDERS: [string, (names: string[]) => string[]][] = [
  ['as written', (n) => n],
  // The committed e2e fixture's order, which crashed exceljs's streaming reader.
  [
    'sheets first, workbook.xml last',
    (n) => [
      ...n.filter((x) => !isPart(x) && !isSheet(x)),
      ...n.filter(isSheet),
      ...present(n, [...WORKBOOK_PARTS].reverse()),
    ],
  ],
  // The order that made it drop every sheet after the first for a slow consumer.
  ['workbook parts first', (n) => [...present(n, WORKBOOK_PARTS), ...n.filter((x) => !isPart(x))]],
  // Excel's own order: workbook.xml first, shared strings after the sheets.
  [
    'Excel order (shared strings last)',
    (n) =>
      present(n, [
        ...n.filter((x) => !x.startsWith('xl/')),
        'xl/workbook.xml',
        'xl/_rels/workbook.xml.rels',
        ...n.filter(isSheet),
        ...n.filter((x) => x.startsWith('xl/') && !isSheet(x) && !isPart(x)),
        'xl/styles.xml',
        'xl/sharedStrings.xml',
      ]),
  ],
  ['reversed', (n) => [...n].reverse()],
];

describe('readPricingExport', () => {
  it('streams the three sheets with their header-keyed rows (round trip)', async () => {
    const x = syntheticPricingExport();
    const sheets = await readAll(await writeExportXlsx(syntheticExportSheets(x)));
    expect(sheets.map((s) => [s.kind, s.sheet, s.rows.length])).toEqual([
      ['bpr', 'BPR Export', x.bpr.length],
      ['erf', 'ERF Export', x.erf.length],
      ['spr', 'SPR Export', x.spr.length],
    ]);
    const erf = sheets.find((s) => s.kind === 'erf')!;
    expect(erf.rows[0]!.Request_Number).toBe(x.erf[0]!.Request_Number);
    expect(erf.missing).toEqual([]);
    for (const s of sheets) {
      for (const raw of s.rows) {
        const { row } = mapExportRow(s.kind as 'erf', raw);
        expect(row).not.toBeNull();
        expect(toHistoryRecord(row!).kind).toBe(s.kind);
      }
    }
  });

  it('reports mapped columns a sheet lacks, and ignores unrelated sheets', async () => {
    const buffer = await writeExportXlsx([
      { name: 'Notes', rows: [{ a: 1 }] },
      {
        name: 'ERF Export',
        rows: [{ Request_ID: 1, Request_Number: 'ERF26-001', Fiscal_Year: 2026, Customer: 'X' }],
      },
    ]);
    const [erf, ...rest] = await readAll(buffer);
    expect(rest).toEqual([]);
    expect(erf!.missing).toContain('Est_Revenue');
    expect(erf!.missing).not.toContain('Customer');
  });

  it('refuses a sheet without its required columns', async () => {
    const buffer = await writeExportXlsx([
      { name: 'SPR Export', rows: [{ Request_Number: 'SPR19-001', Fiscal_Year: 2019 }] },
    ]);
    await expect(readAll(buffer)).rejects.toMatchObject({
      code: 'MISSING_COLUMNS',
      message: expect.stringContaining('Request_ID') as string,
    });
  });

  it('refuses a workbook with none of the sheets, and a file that is not an .xlsx', async () => {
    await expect(
      readAll(await writeExportXlsx([{ name: 'Sheet1', rows: [{ a: 1 }] }])),
    ).rejects.toMatchObject({
      code: 'NO_SHEETS',
    });
    const err = await readAll(Buffer.from('Request_ID,Request_Number\n1,ERF25-1\n')).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(PricingExportError);
    expect((err as PricingExportError).code).toBe('INVALID_FILE');
  });

  describe('reads every sheet whatever the zip entry order and however slowly rows are consumed', () => {
    const x = syntheticPricingExport();
    const expected = [
      ['bpr', x.bpr.length],
      ['erf', x.erf.length],
      ['spr', x.spr.length],
    ];
    // A few rows per sheet, like the e2e fixture: the whole zip is read while the consumer waits on
    // its first rows, which is when exceljs's streaming reader dropped the later sheets.
    const tinyRows = { bpr: x.bpr.slice(0, 2), erf: x.erf.slice(0, 3), spr: x.spr.slice(0, 1) };
    let written: Buffer;
    let tiny: Buffer;
    beforeAll(async () => {
      written = await writeExportXlsx(syntheticExportSheets(x));
      tiny = await writeExportXlsx(syntheticExportSheets(tinyRows));
    });

    for (const [label, order] of ENTRY_ORDERS) {
      it(
        label,
        async () => {
          const buffer = await reorder(written, order);
          expect(counts(await readAll(buffer))).toEqual(expected);
          // Consumers that wait on rows, as the import awaits its DB writes: a turn of the event
          // loop on every row, and real time on some (Windows timers are ~15 ms).
          expect(counts(await readAll(buffer, () => setImmediatePromise()))).toEqual(expected);
          const sheets = await readAll(buffer, (n) =>
            n % 10 === 0 ? sleep(1) : setImmediatePromise(),
          );
          expect(counts(sheets)).toEqual(expected);
          expect(counts(await readAll(await reorder(tiny, order), () => sleep(5)))).toEqual([
            ['bpr', 2],
            ['erf', 3],
            ['spr', 1],
          ]);
          expect(sheets.find((s) => s.kind === 'erf')!.rows[0]!.Request_Number).toBe(
            x.erf[0]!.Request_Number,
          );
        },
        60_000,
      );
    }
  });

  it('reads the committed e2e fixture (sheets first, workbook.xml last) every time', async () => {
    const fixture = fileURLToPath(
      new URL('../../../../apps/web/e2e/fixtures/pricing-history.synthetic.xlsx', import.meta.url),
    );
    const fast = counts(await readAll(fixture));
    expect(fast.map(([kind]) => kind).sort()).toEqual(['bpr', 'erf', 'spr']);
    for (const [, n] of fast) expect(n).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) expect(counts(await readAll(fixture))).toEqual(fast);
    expect(counts(await readAll(fixture, () => sleep(5)))).toEqual(fast);
  }, 60_000);

  it('streams a large export (many read chunks per sheet) to a slow consumer', async () => {
    const big = (prefix: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({
        Request_ID: i + 1,
        Request_Number: `${prefix}26-${String(i + 1).padStart(5, '0')}`,
        Fiscal_Year: 2026,
        Customer: `Synthetic Customer ${i % 997}`,
        Comments: `synthetic comment ${i} `.repeat(8),
      }));
    const buffer = await reorder(
      await writeExportXlsx([
        { name: 'ERF Export', rows: big('ERF', 6000) },
        { name: 'BPR Export', rows: big('BPR', 4000) },
        { name: 'SPR Export', rows: big('SPR', 3000) },
      ]),
      ENTRY_ORDERS[1]![1],
    );
    const sheets = await readAll(buffer, (n) => (n % 500 === 0 ? sleep(5) : undefined));
    expect(counts(sheets)).toEqual([
      ['erf', 6000],
      ['bpr', 4000],
      ['spr', 3000],
    ]);
    expect(sheets[2]!.rows[2999]!.Request_Number).toBe('SPR26-03000');
  }, 60_000);

  it('keeps a multi-byte character that falls across a read-chunk boundary', async () => {
    // ~180 KB of 3-byte characters in one shared string: the inflated part arrives in 16 KB chunks,
    // and a 3-byte period cannot keep every chunk boundary between characters.
    const customer = `Synthetic Café – Ünïcode ${'✓'.repeat(60_000)}`;
    const buffer = await writeExportXlsx([
      {
        name: 'ERF Export',
        rows: [
          { Request_ID: 1, Request_Number: 'ERF26-001', Fiscal_Year: 2026, Customer: customer },
        ],
      },
    ]);
    const [erf] = await readAll(buffer);
    expect(erf!.rows[0]!.Customer).toBe(customer);
  });

  describe('temp files', () => {
    let dir: string;
    beforeAll(async () => {
      dir = await mkdtemp(join(tmpdir(), 'ccq-export-test-'));
    });
    afterAll(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it('removes the spooled upload after a read, an early stop and a failure', async () => {
      const buffer = await writeExportXlsx(syntheticExportSheets(syntheticPricingExport()));
      await readAll(buffer, undefined, dir);
      expect(await readdir(dir)).toEqual([]);

      for await (const sheet of readPricingExport(Readable.from(buffer), { tempDir: dir })) {
        for await (const row of sheet.rows) {
          expect(row).toBeDefined();
          break;
        }
        break;
      }
      expect(await readdir(dir)).toEqual([]);

      await expect(readAll(Buffer.from('not a zip'), undefined, dir)).rejects.toMatchObject({
        code: 'INVALID_FILE',
      });
      expect(await readdir(dir)).toEqual([]);
    });

    it('reads a file path in place (nothing spooled)', async () => {
      const path = join(dir, 'in-place.xlsx');
      await writeFile(path, await writeExportXlsx(syntheticExportSheets(syntheticPricingExport())));
      expect(await readAll(path, undefined, join(dir, 'unused'))).toHaveLength(3);
      expect(await readdir(dir)).toEqual(['in-place.xlsx']);
      await rm(path);
    });
  });

  it('refuses a workbook whose sheet XML breaks part-way, or that lacks workbook.xml', async () => {
    const one = await writeExportXlsx([
      {
        name: 'ERF Export',
        rows: [{ Request_ID: 1, Request_Number: 'ERF26-001', Fiscal_Year: 2026, Customer: 'X' }],
      },
    ]);
    const broken = await JSZip.loadAsync(one);
    const sheet = await broken.file('xl/worksheets/sheet1.xml')!.async('string');
    broken.file('xl/worksheets/sheet1.xml', sheet.replace('</sheetData>', '<row r="9"><c r="A9"'));
    await expect(
      readAll(await broken.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })),
    ).rejects.toMatchObject({ code: 'INVALID_FILE' });

    const noBook = await JSZip.loadAsync(one);
    noBook.remove('xl/workbook.xml');
    await expect(
      readAll(await noBook.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })),
    ).rejects.toMatchObject({ code: 'INVALID_FILE' });
  });

  it('keeps Excel date cells as dates', async () => {
    const buffer = await writeExportXlsx([
      {
        name: 'BPR Export',
        rows: [
          {
            Request_ID: 9,
            Request_Number: 'BPR26-0009',
            Fiscal_Year: 2026,
            Created_Date: new Date(Date.UTC(2026, 0, 15, 8, 0, 0)),
          },
        ],
      },
    ]);
    const [bpr] = await readAll(buffer);
    const { row } = mapExportRow('bpr', bpr!.rows[0]!);
    expect(row!.fields.Created_Date).toBe('2026-01-15 08:00:00.000');
    expect(row!.submittedOn).toBe('2026-01-15');
  });
});

describe('synthetic export', () => {
  const x = syntheticPricingExport();

  it('is deterministic and synthetic only', () => {
    expect(syntheticPricingExport()).toEqual(x);
    for (const r of [...x.erf, ...x.bpr, ...x.spr]) {
      if (typeof r.Customer === 'string') expect(r.Customer).toMatch(/synthetic/i);
      expect(r.Sales_Person_Email).toBeNull();
    }
  });

  it('has the real headers, an ERF per SF ERF number, and the legacy quirks', () => {
    for (const spec of EXPORT_SHEETS) {
      const rows = x[spec.kind];
      for (const c of spec.required) expect(Object.keys(rows[0]!)).toContain(c);
    }
    const numbers = new Set(x.erf.map((e) => e.Request_Number));
    for (const o of loadSyntheticFixture().opportunities) {
      if (typeof o.ERF_Number__c === 'string' && o.ERF_Number__c.trim()) {
        expect(numbers.has(o.ERF_Number__c.trim())).toBe(true);
      }
    }
    expect(x.erf.some((e) => String(e.Request_Number).startsWith('EP'))).toBe(true);
    expect(
      x.erf.filter((e) => Number(e.Fiscal_Year) >= 2023).every((e) => e.Est_Volume === 0),
    ).toBe(true);
    expect(new Set(x.erf.map((e) => e.Request_Number)).size).toBeLessThan(x.erf.length);
    expect(x.spr.every((s) => String(s.Created_Date) < '2025-11-01')).toBe(true);
  });
});
