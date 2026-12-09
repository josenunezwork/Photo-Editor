import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCAL_METHOD_IMPLEMENTATION_FILES } from './methodLocalCatalog';

// The saved-Look digest must cover every file that decides a Method matte or hold. Walk the value imports (type-only imports
// never decide pixels) from the matte/hold entry points, recursing only through matte/hold modules so generic hubs
// (types.ts, pixels.ts) do not pull in the whole engine, and require each reached file to be listed or pinned.
const root = process.cwd();
const SEEDS = [
  'src/lib/automation/generalImage/methodLocalSubject.ts',
  'src/lib/automation/generalImage/methodLocalSam.ts',
  'src/lib/automation/generalImage/methodLocalSmoothBackdrop.ts',
  'src/lib/marketplace/smoothBackdropCutout.ts',
  'src/lib/marketplace/plainBackgroundCutout.ts',
] as const;
const MATTE_MODULE = /^src\/lib\/(marketplace|selection|segmentation|pixelOps)\/|^src\/model\/Selection|^src\/tools\/select\/|creativePartner\/regions\/|generalImage\/(methodLocal(Subject|Sam|SmoothBackdrop|Framing)|logoPlacement|methodSamProtocol|methodBrandMarks)\.ts$/;
// Reached but not deciding pixels, mattes or holds (ADR 0201). The catalog itself carries the digest.
const NOT_COVERED = new Set(['src/lib/automation/generalImage/methodLocalCatalog.ts']);

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? join('src', spec.slice(2)) : spec.startsWith('.') ? join(dirname(from), spec) : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
    const path = join(root, candidate);
    if (existsSync(path) && statSync(path).isFile()) return normalize(candidate);
  }
  return null;
}

function valueImports(file: string): string[] {
  const text = readFileSync(join(root, file), 'utf8');
  const found: string[] = [];
  for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?([^'";]*?)\s*from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const names = m[2]?.trim() ?? '';
    const braced = /^\{[^}]*\}$/.test(names) ? names.slice(1, -1).split(',').map(s => s.trim()).filter(Boolean) : [];
    if (m[1] || (braced.length && braced.every(n => n.startsWith('type ')))) continue;
    const resolved = resolveImport(file, (m[3] ?? m[4])!);
    if (resolved) found.push(resolved);
  }
  return found;
}

function matteHoldClosure(): Set<string> {
  const seen = new Set<string>();
  const queue: string[] = [...SEEDS];
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if ((SEEDS as readonly string[]).includes(file) || MATTE_MODULE.test(file)) queue.push(...valueImports(file));
  }
  return seen;
}

describe('saved-Look digest coverage', () => {
  it('lists every file in the import closure of the Method matte and hold decision', () => {
    const pinned = new Set(readdirSync(join(root, 'scripts/methodLocalDigest/entries/pinned'))
      .map(name => name.replace(/\.json$/, '').replaceAll('__', '/')));
    const listed = new Set<string>(LOCAL_METHOD_IMPLEMENTATION_FILES);
    const closure = matteHoldClosure();
    expect(closure.size).toBeGreaterThan(20);
    const missing = [...closure].filter(file => !listed.has(file) && !pinned.has(file) && !NOT_COVERED.has(file));
    expect(missing).toEqual([]);
  });

  it('lists the hold decisions the Method runner and catalogue runner call outside the matte modules', () => {
    for (const file of [
      'src/lib/automation/generalImage/catalogueSetSummary.ts',
      'src/lib/automation/generalImage/methodEscalation.ts',
      'scripts/catalogue/lifestyleSource.ts',
    ]) expect(LOCAL_METHOD_IMPLEMENTATION_FILES).toContain(file);
  });
});
