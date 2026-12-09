import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import type { PricingHistoryKind } from '@ccq/contracts';
import ExcelJS from 'exceljs';
import yauzl from 'yauzl';

import { sheetSpecFor } from './exportColumns';

/**
 * Reads the pricing-app export workbook (.xlsx) sheet by sheet, row by row, without loading it whole
 * (the October 2026 file is 28 MB / 47k rows). Sheets that are not ERF / BPR / SPR are ignored. Cell
 * values are passed through raw (exceljs's cell values); `mapExportRow` normalises them.
 *
 * How (and why not exceljs's streaming WorkbookReader): that reader parses the zip front to back and
 * races when the parts are not in the order it expects. With the sheets before `xl/workbook.xml` it
 * crashed ("reading 'sheets'"); with the workbook parts first and a consumer that awaits per row (the
 * import's DB writes) it silently dropped every sheet after the first; with Excel's own order it lost
 * the shared strings. So this reader:
 * 1. spools an upload to a temp file (a path is read in place);
 * 2. opens it with yauzl, which reads the zip's central directory and gives random access to entries;
 * 3. parses the workbook rels, `xl/workbook.xml`, styles and shared strings first, whatever their
 *    position in the zip;
 * 4. streams each sheet's XML in tab order, with backpressure: a slow consumer only pauses the read.
 * Memory holds the shared strings and styles (as before) plus one sheet's read buffer.
 *
 * The XML parsing is exceljs 4.4.0's own (the WorkbookReader's `_parse*` methods and its
 * WorksheetReader), so cell values (shared and rich strings, dates by number format, formulas) are
 * exactly what the streaming reader produced. Those methods are internal: exceljs is pinned, and the
 * tests in exportReader.test.ts fail if an upgrade changes them.
 */

export class PricingExportError extends Error {
  constructor(
    readonly code: 'INVALID_FILE' | 'MISSING_COLUMNS' | 'NO_SHEETS',
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'PricingExportError';
  }
}

export interface ExportSheet {
  kind: PricingHistoryKind;
  sheet: string;
  header: string[];
  /** Mapped columns the sheet lacks (their values become null). */
  missingColumns: string[];
  rows: AsyncIterable<Record<string, unknown>>;
}

export interface ReadPricingExportOptions {
  /** Where the upload is spooled (a fresh folder inside it, removed afterwards). Default: the OS temp dir. */
  tempDir?: string | undefined;
}

const INVALID_FILE_MESSAGE =
  'The file could not be read as an .xlsx workbook (expected the pricing-app export)';

/**
 * Parts held in memory (workbook, rels, styles, shared strings) larger than this, uncompressed, are
 * refused: a guard against a zip bomb, far above the real export's (its shared strings are a few MB).
 */
const MAX_CACHED_PART_BYTES = 256 * 1024 * 1024;

type RowReader = AsyncIterable<{ values: unknown }>;
interface WorksheetReader extends RowReader {
  id: unknown;
  name: string;
  state?: unknown;
}
interface Relationship {
  Id: string;
  Type: string;
  Target: string;
  TargetMode?: string;
}
interface WorkbookSheet {
  id: number;
  name: string;
  rId: string;
  state?: string;
}
/** The internals of exceljs 4.4.0's stream.xlsx.WorkbookReader this reader drives. */
interface ExcelJsWorkbookParts {
  workbookRels?: Relationship[];
  model?: { sheets?: WorkbookSheet[] };
  _parseRels(entry: Readable): Promise<void>;
  _parseWorkbook(entry: Readable): Promise<void>;
  _parseStyles(entry: Readable): Promise<void>;
  _parseSharedStrings(entry: Readable): AsyncGenerator<unknown>;
  _parseWorksheet(
    iterator: AsyncIterable<string>,
    sheetNo: string,
  ): Generator<{ eventType: string; value: WorksheetReader }>;
}

const REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const STRICT_REL_TYPE = 'http://purl.oclc.org/ooxml/officeDocument/relationships/';
const relOfType = (rels: Relationship[], type: string) =>
  rels.find((r) => r.Type === REL_TYPE + type || r.Type === STRICT_REL_TYPE + type);

/** A workbook relationship's target as a zip entry name (targets are relative to `xl/`). */
function partName(target: string): string {
  return target.startsWith('/')
    ? posix.normalize(target.slice(1))
    : posix.normalize(posix.join('xl', target));
}

/** The zip's entries by name, from its central directory. */
function listEntries(zip: yauzl.ZipFile): Promise<Map<string, yauzl.Entry>> {
  return new Promise((resolve, reject) => {
    const entries = new Map<string, yauzl.Entry>();
    zip.on('entry', (entry: yauzl.Entry) => {
      entries.set(entry.fileName, entry);
      zip.readEntry();
    });
    zip.once('end', () => resolve(entries));
    zip.once('error', reject);
    zip.readEntry();
  });
}

function closeZip(zip: yauzl.ZipFile): Promise<void> {
  if (!zip.isOpen) return Promise.resolve();
  return new Promise((resolve) => {
    // 'close' fires once the fd is closed (after every read stream has ended or been destroyed).
    const timer = setTimeout(resolve, 5_000);
    zip.once('close', () => {
      clearTimeout(timer);
      resolve();
    });
    zip.close();
  });
}

/** Header cells → names; data rows → header-keyed objects (empty rows skipped). */
async function* sheetRows(
  rows: AsyncIterator<{ values: unknown }>,
  header: string[],
): AsyncGenerator<Record<string, unknown>> {
  try {
    for (let next = await rows.next(); !next.done; next = await rows.next()) {
      const values = next.value.values as unknown[];
      const out: Record<string, unknown> = {};
      let any = false;
      for (let i = 1; i < values.length; i++) {
        const name = header[i - 1];
        if (!name || values[i] === undefined || values[i] === null) continue;
        out[name] = values[i];
        any = true;
      }
      if (any) yield out;
    }
  } catch (err) {
    // A sheet whose XML breaks part-way is a bad file, not a server error.
    throw new PricingExportError('INVALID_FILE', INVALID_FILE_MESSAGE, { cause: err });
  }
}

/**
 * The ERF / BPR / SPR sheets of an export, in the workbook's tab order. Each sheet's `rows` must be
 * consumed (at any pace) before the next sheet is requested: asking for the next sheet ends the
 * previous one's read. Accepts a file path or a stream (spooled to a temp file, removed when the
 * iteration ends, however it ends). Throws PricingExportError for a file that is not an .xlsx, a known
 * sheet without its required columns, or a workbook with none of the three sheets.
 */
export async function* readPricingExport(
  input: string | Readable,
  options: ReadPricingExportOptions = {},
): AsyncGenerator<ExportSheet> {
  let spoolDir: string | undefined;
  let zip: yauzl.ZipFile | undefined;
  let current: Readable | undefined;
  try {
    let path: string;
    if (typeof input === 'string') {
      path = input;
    } else {
      spoolDir = await mkdtemp(join(options.tempDir ?? tmpdir(), 'ccq-pricing-export-'));
      path = join(spoolDir, 'export.xlsx');
      // Reads the whole upload, which also lets a multipart request finish whatever happens next.
      await pipeline(input, createWriteStream(path));
    }

    const openedZip = (zip = await yauzl.openPromise(path, {
      lazyEntries: true,
      autoClose: false,
    }));
    const entries = await listEntries(openedZip);
    /** An entry's XML as text: decoded as a stream, so a character split across chunks survives. */
    const open = async (name: string, cached: boolean): Promise<Readable> => {
      const entry = entries.get(name);
      if (!entry) throw new Error(`missing part ${name}`);
      if (cached && entry.uncompressedSize > MAX_CACHED_PART_BYTES) {
        throw new Error(`part ${name} is too large`);
      }
      const stream = await openedZip.openReadStreamPromise(entry);
      stream.setEncoding('utf8');
      return stream;
    };

    const reader = new ExcelJS.stream.xlsx.WorkbookReader(undefined as unknown as Readable, {
      sharedStrings: 'cache',
      worksheets: 'emit',
      hyperlinks: 'ignore',
      // Styles tell a date cell from a number: needed for Created_Date / Modified_Date.
      styles: 'cache',
      entries: 'ignore',
    }) as unknown as ExcelJsWorkbookParts;

    // The workbook parts first, wherever they sit in the zip.
    await reader._parseRels(await open('xl/_rels/workbook.xml.rels', true));
    await reader._parseWorkbook(await open('xl/workbook.xml', true));
    const rels = reader.workbookRels ?? [];
    const styles = relOfType(rels, 'styles');
    const stylesPart = styles ? partName(styles.Target) : 'xl/styles.xml';
    if (entries.has(stylesPart)) await reader._parseStyles(await open(stylesPart, true));
    const strings = relOfType(rels, 'sharedStrings');
    const stringsPart = strings ? partName(strings.Target) : 'xl/sharedStrings.xml';
    if (entries.has(stringsPart)) {
      // With sharedStrings 'cache' this yields nothing: it fills the reader's string table.
      for await (const _ of reader._parseSharedStrings(await open(stringsPart, true))) {
        // (drain)
      }
    }
    const sheets = (reader.model?.sheets ?? []).flatMap((sheet) => {
      const rel = rels.find((r) => r.Id === sheet.rId && r.TargetMode !== 'External');
      return rel ? [{ sheet, part: partName(rel.Target) }] : [];
    });

    // Then each sheet, in tab order.
    let found = 0;
    for (const [index, { sheet, part }] of sheets.entries()) {
      const spec = sheetSpecFor(sheet.name);
      if (!spec) continue;
      current = await open(part, false);
      const [emitted] = [...reader._parseWorksheet(current, String(index + 1))];
      const ws = emitted!.value;
      ws.id = sheet.id;
      ws.name = sheet.name;
      ws.state = sheet.state;
      const rows = ws[Symbol.asyncIterator]();
      const first = await rows.next();
      const header = first.done
        ? []
        : (first.value.values as unknown[])
            .slice(1)
            .map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''));
      const missingRequired = spec.required.filter((c) => !header.includes(c));
      if (missingRequired.length > 0) {
        throw new PricingExportError(
          'MISSING_COLUMNS',
          `Sheet "${sheet.name}" lacks the required column(s): ${missingRequired.join(', ')}`,
        );
      }
      found++;
      yield {
        kind: spec.kind,
        sheet: sheet.name,
        header,
        missingColumns: spec.mapped.filter((c) => !header.includes(c)),
        rows: sheetRows(rows, header),
      };
      // The consumer asked for the next sheet: end this one's read if it stopped early.
      current.destroy();
      current = undefined;
    }
    if (found === 0) {
      throw new PricingExportError(
        'NO_SHEETS',
        'The workbook has no ERF, BPR or SPR sheet (expected "ERF Export", "BPR Export", "SPR Export")',
      );
    }
  } catch (err) {
    // A missing or broken part, or a file that is not a zip at all.
    if (err instanceof PricingExportError) throw err;
    throw new PricingExportError('INVALID_FILE', INVALID_FILE_MESSAGE, { cause: err });
  } finally {
    current?.destroy();
    if (zip) await closeZip(zip);
    if (spoolDir)
      await rm(spoolDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

/** Write sheets of header-keyed rows as an .xlsx (tests, the synthetic dev export). */
export async function writeExportXlsx(
  sheets: { name: string; rows: Record<string, unknown>[] }[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  for (const { name, rows } of sheets) {
    const ws = workbook.addWorksheet(name);
    const header = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    ws.addRow(header);
    for (const r of rows) ws.addRow(header.map((h) => r[h] ?? null));
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
