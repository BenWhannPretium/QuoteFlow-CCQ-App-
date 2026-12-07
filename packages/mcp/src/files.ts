import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, posix, relative, resolve, sep, win32 } from 'node:path';

/** A file `attach_to_draft` may not read, with the reason (shown to the assistant). */
export class FileRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FileRefusedError';
  }
}

/** The API's own upload limit (100 MB); a bigger file is refused before it is read. */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/**
 * Why `path` may not be read, judged from the text alone, with no filesystem access, or null when it is a
 * plain relative path that stays inside the folder. It refuses UNC and device paths (`\\host\share`,
 * `//host/share`, `\\?\…`, `\\.\…`: opening one on Windows can send the user's credentials to that host),
 * drive-letter paths (`C:\…` and `C:…`), absolute paths on either platform, a NUL character, and any `..`
 * segment with either separator. The same answer on every platform, so CI on Linux tests the Windows cases.
 */
export function lexicalPathRefusal(path: string): string | null {
  if (path.trim() === '') return 'Give a file name.';
  if (path.includes('\u0000')) return 'The path holds a NUL character.';
  if (path.startsWith('\\\\') || path.startsWith('//')) {
    return 'Network (UNC) and device paths are not allowed.';
  }
  if (/^[a-zA-Z]:/.test(path)) return 'Drive-letter paths are not allowed.';
  if (posix.isAbsolute(path) || win32.isAbsolute(path)) {
    return 'Give a path relative to the files folder.';
  }
  if (path.split(/[\\/]+/).some((segment) => segment === '..')) {
    return '".." is not allowed in the path.';
  }
  return null;
}

const outside = (rel: string) =>
  rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);

/**
 * Reads a file for `attach_to_draft`, only from inside `filesDir` (`QUOTEFLOW_MCP_FILES_DIR`), by a path
 * relative to that folder. The assistant chooses the path (and reads customer email), so it is treated like
 * any other input it sends:
 * 1. refused first from its text alone (`lexicalPathRefusal`) and by a lexical containment check, before
 *    anything on disk is touched;
 * 2. only then resolved through every link (`realpath`) and checked again, so a link or junction inside
 *    the folder that leads out is refused too.
 */
export async function readFileInside(
  filesDir: string | undefined,
  path: string,
): Promise<{ fileName: string; bytes: Uint8Array }> {
  if (!filesDir?.trim()) {
    throw new FileRefusedError(
      'Attaching files is off: set QUOTEFLOW_MCP_FILES_DIR to the folder the assistant may read files from.',
    );
  }
  const refusal = lexicalPathRefusal(path);
  if (refusal) throw new FileRefusedError(`"${path}" refused: ${refusal}`);
  const folder = resolve(filesDir);
  if (outside(relative(folder, resolve(folder, path)))) {
    throw new FileRefusedError(`"${path}" is outside the files folder.`);
  }

  let root: string;
  try {
    root = await realpath(folder);
  } catch {
    throw new FileRefusedError(`The files folder ${filesDir} does not exist.`);
  }
  let target: string;
  try {
    target = await realpath(resolve(root, path));
  } catch {
    throw new FileRefusedError(`No file at "${path}" in the files folder.`);
  }
  if (outside(relative(root, target))) {
    throw new FileRefusedError(
      `"${path}" is outside the files folder. Only files inside ${root} can be attached.`,
    );
  }
  const info = await stat(target);
  if (!info.isFile()) throw new FileRefusedError(`"${path}" is not a file.`);
  if (info.size > MAX_UPLOAD_BYTES) {
    throw new FileRefusedError(`"${path}" is larger than QuoteFlow's 100 MB limit.`);
  }
  return { fileName: basename(target), bytes: new Uint8Array(await readFile(target)) };
}
