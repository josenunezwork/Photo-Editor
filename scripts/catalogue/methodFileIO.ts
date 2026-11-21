import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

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
