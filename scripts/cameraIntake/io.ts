import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { outputIdentity, type OutputFolder } from '../graphicsPack/files';
import { safeName } from '../graphicsIntake/paths';
import { refuse } from './contract';

/** Preserve operator basenames while retaining exclusive creation and directory identity checks. */
export async function write(folder: OutputFolder, name: string, bytes: string | Uint8Array): Promise<void> {
  safeName(name);
  if (Buffer.byteLength(name) > 255) refuse('output-name-limit');
  const same = async (): Promise<void> => {
    const current = await outputIdentity(folder.path);
    if (current.dev !== folder.dev || current.ino !== folder.ino) refuse('output-folder-replaced');
  };
  await same();
  const file = await open(join(folder.path, name), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { await file.writeFile(bytes); await file.sync(); await same(); }
  finally { await file.close(); }
}
