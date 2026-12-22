// @ts-check
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Resolve literal local imports transitively, including shared contracts outside a group's folder.
 * @param {string[]} seeds @param {string} [root]
 */
export function importedFiles(seeds, root = ROOT) {
  const visited = new Set(seeds);
  const pending = [...seeds];
  for (let file; (file = pending.pop()) !== undefined;) {
    if (!existsSync(resolve(root, file)) || !/\.[cm]?[jt]sx?$/.test(file)) continue;
    const source = readFileSync(resolve(root, file), 'utf8');
    for (const match of source.matchAll(/['"]((?:@\/|\.{1,2}\/|\/src\/)[^'"\s]+)['"]/g)) {
      const specifier = match[1].split('?')[0];
      const path = specifier.startsWith('@/') ? `src/${specifier.slice(2)}`
        : specifier.startsWith('/src/') ? specifier.slice(1)
          : relative(root, resolve(root, dirname(file), specifier));
      const candidates = [path, ...['.ts', '.tsx', '.mjs', '.js', '.json', '/index.ts', '/index.tsx'].map(ext => path + ext)];
      // Keep absent candidates too: a deleted dependency must still trigger its consumers.
      for (const candidate of candidates) {
        if (visited.has(candidate)) continue;
        visited.add(candidate);
        if (existsSync(resolve(root, candidate))) pending.push(candidate);
      }
    }
  }
  return visited;
}
