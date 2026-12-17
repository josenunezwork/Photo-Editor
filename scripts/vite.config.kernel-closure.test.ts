import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';
import { expect, it } from 'vitest';

import { MANUAL_CHUNK_SOURCE_PINS, manualChunkForPinnedSource } from '../vite.config';

const root = resolve(__dirname, '..');

function resolveImport(from: string, specifier: string): string | undefined {
  const base = specifier.startsWith('@/') ? `src/${specifier.slice(2)}`
    : specifier.startsWith('.') ? normalize(join(dirname(from), specifier)) : undefined;
  if (base === undefined) return undefined;
  return ['', '.ts', '.tsx', '/index.ts'].map(suffix => base + suffix).find(path => existsSync(resolve(root, path)) && /\.tsx?$/u.test(path));
}

/** Static imports that load code at run time: `import type` and all-`type` specifier lists are erased. */
function valueImports(path: string): string[] {
  const source = readFileSync(resolve(root, path), 'utf8');
  const found: string[] = [];
  for (const match of source.matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:([^'";]*?)\s+from\s+)?['"]([^'"]+)['"]/gmu)) {
    const [, typeOnly, clause = '', specifier] = match;
    if (typeOnly) continue;
    const names = /^\{([^}]*)\}$/u.exec(clause.trim())?.[1];
    if (names !== undefined && names.split(',').map(name => name.trim()).filter(Boolean).every(name => name.startsWith('type '))) continue;
    const target = resolveImport(path, specifier!);
    if (target) found.push(target);
  }
  return found;
}

// 2026-12-07: logoPlacement (a kernel) started importing an unpinned module; Rollup put it in agent-image-task,
// the kernels chunk imported the task back, and the regrouping also made editor-core import a chunk that
// imported editor-core. Production stopped booting with a TDZ error. 2026-12-16: the same slip added 420 kB gzip to Project
// Methods. The generalImage/ folder rule gives every unlisted module to agent-image-task, so a kernel's import needs a pin.
it('places nothing the agent-image-kernels chunk imports in agent-image-task, so the kernels never import the task back', () => {
  const kernels = MANUAL_CHUNK_SOURCE_PINS.filter(pin => pin.chunk === 'agent-image-kernels' && pin.match === 'exact').map(pin => pin.path);
  expect(kernels.length).toBeGreaterThan(10);
  const misplaced = kernels.flatMap(path => valueImports(path)
    .filter(target => manualChunkForPinnedSource(resolve(root, target)) === 'agent-image-task')
    .map(target => `${path} imports ${target}, which lands in agent-image-task. Add '${target}', to the agent-image-kernels list `
      + 'in MANUAL_CHUNK_SOURCE_PINS (vite.config.ts).'));
  expect(misplaced, misplaced.join('\n')).toEqual([]);
});
