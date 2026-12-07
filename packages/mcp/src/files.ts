import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';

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
 * Reads a file for `attach_to_draft`, only from inside `filesDir` (`QUOTEFLOW_MCP_FILES_DIR`). The path
 * may be relative to that folder or absolute. Both the folder and the file are resolved through every link
 * (`realpath`) first, so `..`, an absolute path elsewhere and a link (or junction) that leads out are all
 * refused. The assistant chooses the path, so it is treated like any other input it sends.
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
  let root: string;
  try {
    root = await realpath(resolve(filesDir));
  } catch {
    throw new FileRefusedError(`The files folder ${filesDir} does not exist.`);
  }
  let target: string;
  try {
    target = await realpath(resolve(root, path));
  } catch {
    throw new FileRefusedError(`No file at "${path}" in the files folder.`);
  }
  const rel = relative(root, target);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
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
