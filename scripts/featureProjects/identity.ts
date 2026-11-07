import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshot, read } from '../productFeatures/io';
import { sha256, digest } from '../productFeatures/contract';

/** Bind executable companion sources separately from the protected producer's unchanged fingerprint. */
export async function companionIdentity() {
  const root = dirname(fileURLToPath(import.meta.url));
  const files = (await snapshot(root)).entries.filter(e => !e.directory && e.name.endsWith('.ts') && !e.name.includes('.test.'));
  const hashes = [];
  for (const file of files.sort((a, b) => a.name.localeCompare(b.name))) hashes.push({ name: file.name, sha256: sha256(await read(join(root, file.name), 1024 ** 2)) });
  return digest(hashes);
}
