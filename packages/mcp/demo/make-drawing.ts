/* eslint-disable no-console -- a command-line script: its output is its job */
// Writes `files/sample-bottle-drawing.pdf`: a one-page, made-up drawing of the demo bottle (MCP-05).
// Plain Node, no dependencies, and the same bytes every run (no dates), so the committed file can be
// regenerated and compared. Run it with `pnpm --filter @ccq/mcp demo:drawing`.
//
// SAMPLE: not a real part. Nothing here is a real customer's, supplier's or Pretium's drawing.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('./files/sample-bottle-drawing.pdf', import.meta.url));

// The values the demo email states (rfq-email.txt). A test (demo.test.ts) keeps the two in step.
export const DRAWING_FILE = OUT;
export const BOTTLE = { heightMm: 178, squareMm: 62, weightG: 28, neck: '28-410', volumeOz: 16 };

/** Escape a string for a PDF literal string. */
const esc = (s: string): string =>
  s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

/** The page's content stream: lines, a rectangle or two, and Helvetica text. */
function content(): string {
  const ops: string[] = [];
  const text = (x: number, y: number, size: number, s: string, font = 'F1') =>
    ops.push(`BT /${font} ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET`);
  const line = (x1: number, y1: number, x2: number, y2: number, w = 0.8) =>
    ops.push(`${w} w ${x1} ${y1} m ${x2} ${y2} l S`);
  const rect = (x: number, y: number, w: number, h: number, lw = 1.2) =>
    ops.push(`${lw} w ${x} ${y} ${w} ${h} re S`);

  // Sheet border and title.
  rect(30, 30, 552, 732, 1.5);
  text(50, 735, 20, 'SAMPLE: not a real part', 'F2');
  text(50, 715, 10, 'Made up for the QuoteFlow assistant demo. Not a customer drawing.');

  // Front view, drawn at 1.4 pt per mm.
  const k = 1.4;
  const w = BOTTLE.squareMm * k; // 86.8
  const h = BOTTLE.heightMm * k; // 249.2
  const x0 = 250 - w / 2;
  const y0 = 330;
  rect(x0, y0, w, h - 40); // the body
  // Shoulder and neck.
  line(x0, y0 + h - 40, 250 - 14, y0 + h - 18);
  line(x0 + w, y0 + h - 40, 250 + 14, y0 + h - 18);
  rect(250 - 14, y0 + h - 18, 28, 18); // the neck finish
  line(250 - 14, y0 + h - 9, 250 + 14, y0 + h - 9, 0.4); // a thread line
  text(250 - 60, y0 + h + 12, 9, `NECK ${BOTTLE.neck}`);

  // Height dimension (left).
  line(x0 - 30, y0, x0 - 30, y0 + h);
  line(x0 - 36, y0, x0 - 8, y0, 0.4);
  line(x0 - 36, y0 + h, x0 - 8, y0 + h, 0.4);
  text(x0 - 78, y0 + h / 2, 11, `${BOTTLE.heightMm} mm`);
  // Width dimension (below).
  line(x0, y0 - 28, x0 + w, y0 - 28);
  line(x0, y0 - 34, x0, y0 - 8, 0.4);
  line(x0 + w, y0 - 34, x0 + w, y0 - 8, 0.4);
  text(x0 + w / 2 - 38, y0 - 46, 11, `${BOTTLE.squareMm} mm square`);

  // Title block.
  rect(50, 60, 512, 150);
  line(50, 170, 562, 170, 0.6);
  line(50, 130, 562, 130, 0.6);
  line(330, 60, 330, 170, 0.6);
  text(60, 185, 11, 'PART: 16 OZ SQUARE BOTTLE ("RARE PILLBOX" PROJECT)', 'F2');
  text(60, 145, 10, `VOLUME: ${BOTTLE.volumeOz} oz (473 ml)`);
  text(60, 110, 10, 'MATERIAL: HDPE, 30% post-consumer recycled content');
  text(60, 92, 10, `NECK FINISH: ${BOTTLE.neck}, continuous thread`);
  text(60, 74, 10, `WEIGHT: ${BOTTLE.weightG} g`);
  text(340, 145, 10, `HEIGHT: ${BOTTLE.heightMm} mm`);
  text(340, 110, 10, `FOOTPRINT: ${BOTTLE.squareMm} x ${BOTTLE.squareMm} mm`);
  text(340, 92, 10, 'COLOUR: not decided (natural or stock white)');
  text(340, 74, 10, 'DRAWING NO.: SAMPLE-0001   SHEET 1 OF 1');
  return ops.join('\n');
}

/** A complete PDF 1.4 file: catalog, pages, one page, two standard fonts, the content stream. */
export function buildPdf(): Buffer {
  const stream = content();
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R ' +
      '/Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(OUT, buildPdf());
  console.log(`wrote ${OUT}`);
}
