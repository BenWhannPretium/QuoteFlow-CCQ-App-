import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FileRefusedError, lexicalPathRefusal, readFileInside } from './files';

let base: string;
let inside: string;
let outside: string;

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'qf-mcp-paths-'));
  inside = join(base, 'files');
  outside = join(base, 'elsewhere');
  await mkdir(join(inside, 'rfq'), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(inside, 'rfq', 'drawing.pdf'), 'synthetic drawing');
  await writeFile(join(outside, 'secret.pdf'), 'not for the assistant');
  // A directory link (a junction on Windows, which needs no admin rights) from inside to outside.
  await symlink(outside, join(inside, 'link'), 'junction');
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

const refusal = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error('expected a refusal');
    },
    (err: unknown) => {
      expect(err).toBeInstanceOf(FileRefusedError);
      return (err as Error).message;
    },
  );

describe('readFileInside', () => {
  it('reads a file inside the folder, by a relative path', async () => {
    const file = await readFileInside(inside, 'rfq/drawing.pdf');
    expect(file.fileName).toBe('drawing.pdf');
    expect(new TextDecoder().decode(file.bytes)).toBe('synthetic drawing');
  });

  it('refuses an absolute path, even one inside the folder', async () => {
    expect(await refusal(readFileInside(inside, join(inside, 'rfq', 'drawing.pdf')))).toMatch(
      /refused/,
    );
  });

  it('refuses a path out through ..', async () => {
    expect(await refusal(readFileInside(inside, '../elsewhere/secret.pdf'))).toMatch(
      /"\.\." is not allowed/,
    );
    expect(await refusal(readFileInside(inside, 'rfq/../../elsewhere/secret.pdf'))).toMatch(
      /"\.\." is not allowed/,
    );
  });

  it('refuses an absolute path elsewhere', async () => {
    expect(await refusal(readFileInside(inside, join(outside, 'secret.pdf')))).toMatch(/refused/);
  });

  it('refuses a link that leads out of the folder', async () => {
    expect(await refusal(readFileInside(inside, 'link/secret.pdf'))).toMatch(
      /outside the files folder/,
    );
  });

  it('refuses the folder itself and a folder in it', async () => {
    expect(await refusal(readFileInside(inside, '.'))).toMatch(/outside the files folder/);
    expect(await refusal(readFileInside(inside, 'rfq'))).toMatch(/not a file/);
  });

  it('refuses a file that is not there', async () => {
    expect(await refusal(readFileInside(inside, 'missing.pdf'))).toMatch(/No file/);
  });

  it('is off without a files folder', async () => {
    expect(await refusal(readFileInside(undefined, 'rfq/drawing.pdf'))).toMatch(
      /QUOTEFLOW_MCP_FILES_DIR/,
    );
    expect(await refusal(readFileInside('  ', 'rfq/drawing.pdf'))).toMatch(
      /QUOTEFLOW_MCP_FILES_DIR/,
    );
  });
});

/**
 * The text-only check runs before anything on disk is touched. These cases are judged the same way on
 * every platform, so CI on Linux checks the Windows paths too.
 */
describe('lexicalPathRefusal', () => {
  const r = String.raw;
  it.each([
    [r`\\host\share\rfq.pdf`, /UNC/],
    ['//host/share/rfq.pdf', /UNC/],
    [r`\\?\C:\secret.pdf`, /UNC/],
    [r`\\.\PhysicalDrive0`, /UNC/],
    [r`C:\Users\secret.pdf`, /Drive-letter/],
    ['c:secret.pdf', /Drive-letter/],
    ['/etc/passwd', /relative to the files folder/],
    [r`\Windows\win.ini`, /relative to the files folder/],
    ['../secret.pdf', /"\.\." is not allowed/],
    ['rfq/../../secret.pdf', /"\.\." is not allowed/],
    [r`rfq\..\..\secret.pdf`, /"\.\." is not allowed/],
    ['rfq.pdf\u0000.txt', /NUL/],
    ['  ', /file name/],
  ])('refuses %j', (path, reason) => {
    expect(lexicalPathRefusal(path)).toMatch(reason);
  });

  it.each(['rfq.pdf', 'rfq/drawing.pdf', r`rfq\drawing.pdf`, 'a..b.pdf', './rfq.pdf'])(
    'lets %j through to the containment checks',
    (path) => {
      expect(lexicalPathRefusal(path)).toBeNull();
    },
  );

  it('refuses a UNC path before touching the filesystem', async () => {
    // The files folder does not exist: a refusal that names the path proves nothing on disk was read.
    const message = await refusal(
      readFileInside(join(base, 'no-such-folder'), r`\\host\share\rfq.pdf`),
    );
    expect(message).toMatch(/UNC/);
    expect(message).not.toMatch(/does not exist/);
  });
});
