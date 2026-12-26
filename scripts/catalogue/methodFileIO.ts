import { constants } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { link, open, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PROJECT_FILE_EXTENSIONS } from '@/lib/project/projectFileKinds';

/** The editable file a run wrote beside this PNG. One from before the app was renamed has the old ending. */
export function editableBeside<T extends { readonly path: string }>(png: string, outputs: readonly T[]): T | undefined {
  const names: readonly unknown[] = PROJECT_FILE_EXTENSIONS.map(ending => png.replace(/\.png$/u, ending));
  // A journal somebody changed may hold anything in place of an output.
  return outputs.find((output: T | null) => names.includes(output?.path));
}

export async function readRegularMethodFile(path: string, maximumBytes: number): Promise<Uint8Array> {
  // Inspect the open descriptor without blocking on a named pipe.
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maximumBytes) throw new Error('Source must be a regular file within the method byte limit.');
    const bytes = await file.readFile();
    if (bytes.byteLength > maximumBytes) throw new Error('Source exceeds the method byte limit.');
    return bytes;
  } finally { await file.close(); }
}

/** Verify every byte before the archive is published under its requested name. */
export async function writeVerifiedMethodArchive(path: string, archive: Blob) {
  const temp = join(dirname(path), `.method-${randomUUID()}.tmp`);
  const file = await open(temp, 'wx+', 0o600);
  try {
    const digest = createHash('sha256');
    const reader = archive.stream().getReader();
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        digest.update(chunk.value);
        await file.writeFile(chunk.value);
      }
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
    await file.sync();
    const sha256 = digest.digest('hex');
    const readback = createHash('sha256');
    for await (const chunk of file.createReadStream({ start: 0, autoClose: false })) readback.update(chunk);
    if ((await file.stat()).size !== archive.size || readback.digest('hex') !== sha256) {
      throw new Error('Archive readback did not match the prepared bytes.');
    }
    // A hard link publishes the verified file atomically and refuses an existing name.
    await link(temp, path);
    const parent = await open(dirname(path), constants.O_RDONLY);
    try { await parent.sync(); } finally { await parent.close(); }
    return { file: path, bytes: archive.size, sha256 };
  } finally {
    try { await file.close(); } finally { await unlink(temp); }
  }
}
