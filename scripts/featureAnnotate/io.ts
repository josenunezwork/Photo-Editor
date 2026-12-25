import { lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { read } from '../catalogCards/io';
import { snapshot, localPath, outputPath } from '../graphicsIntake/paths';
import { assertOutsideOutput, createOutput } from '../graphicsPack/files';
import { implementation as consumerImplementation } from '../productFeatures/io';
import { demand, digest, sha256 } from '../productFeatures/contract';
export { read };
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const FEATURE_ANNOTATE_EXTRA_SOURCES = [
  'scripts/studioProof/contract.ts',
  'scripts/studioProof/io.ts',
  'src/lib/brand.ts',
  'src/lib/export/pngWriter.ts',
  'node_modules/typescript/package.json',
] as const;
export async function implementation(): Promise<string> {
  const state = await snapshot(join(repo, 'scripts/featureAnnotate'));
  const paths = state.entries.filter(e => !e.directory && /\.ts$/u.test(e.name) && !/\.test\./u.test(e.name)).map(e => 'scripts/featureAnnotate/' + e.name);
  const hashes = [];
  for (const p of [...paths, ...FEATURE_ANNOTATE_EXTRA_SOURCES].sort()) hashes.push([p, sha256(await read(join(repo, p), 4 * 1024 ** 2))]);
  return digest({ authoring: hashes, consumer: await consumerImplementation() });
}
export async function fresh(out: string, roots: string[], files: string[]) {
  const path = localPath(out);
  for (let parent = dirname(path);;) {
    const git = await lstat(join(parent, '.git')).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
    demand(!git, 'annotation artifacts must stay outside Git');
    const next = dirname(parent); if (next === parent) break; parent = next;
  }
  for (const root of roots) { await outputPath(path, root); assertOutsideOutput(path, root); }
  for (const file of files) assertOutsideOutput(path, file);
  return createOutput(path, 128 * 1024 ** 2);
}
