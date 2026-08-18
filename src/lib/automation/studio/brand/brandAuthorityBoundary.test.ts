import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * ADR 0042's central claim is that a brand kit, a reference board and a taste
 * memory are **written by human action only**: a provider response can never
 * create or amend one.
 *
 * Nothing in a parser can enforce that — a parser admits a shape, not a
 * provenance — so the guarantee is structural: no module a provider response
 * flows through may reach a writer of these assets. That is a property of the
 * import graph, which is exactly the kind of claim that rots silently under
 * review and holds under a test.
 *
 * The same shape as `authorityBoundary.test.ts`, for the same reason: the
 * boundary outlives the modules on either side of it.
 */

const PROVIDER_ROOTS = [
  fileURLToPath(new URL('../../provider', import.meta.url)),
  fileURLToPath(new URL('../council', import.meta.url)),
] as const;

/** Every module that can write, or hand someone the means to write, an asset. */
const HUMAN_ONLY_MODULES = [
  'studio/brand/brandKit',
  'studio/memory/tasteMemory',
  'studio/storage/creativeStudioDatabase',
  'studio/storage/studioStorageIntegrity',
  'brand/brandKit',
  'memory/tasteMemory',
  'storage/creativeStudioDatabase',
  'storage/studioStorageIntegrity',
] as const;

function sourceFiles(root: string): readonly string[] {
  return readdirSync(root, { encoding: 'utf8', recursive: true })
    .filter((entry) => entry.endsWith('.ts') || entry.endsWith('.tsx'))
    .map((entry) => `${root}/${entry}`);
}

function importSpecifiers(source: string): readonly string[] {
  return [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gu)].map((match) => match[1] ?? '');
}

describe('Brand memory authority boundary', () => {
  it('keeps every provider and council module out of the asset writers', () => {
    for (const root of PROVIDER_ROOTS) {
      for (const file of sourceFiles(root)) {
        const specifiers = importSpecifiers(readFileSync(file, 'utf8'));

        for (const specifier of specifiers) {
          for (const module of HUMAN_ONLY_MODULES) {
            expect(specifier.endsWith(module), `${file} imports ${specifier}`).toBe(false);
          }
        }
      }
    }
  });

  it('keeps the asset modules out of the provider layer in the other direction too', () => {
    const owned = [
      fileURLToPath(new URL('./brandKit.ts', import.meta.url)),
      fileURLToPath(new URL('../memory/tasteMemory.ts', import.meta.url)),
      fileURLToPath(new URL('../references/computeReferenceFacts.ts', import.meta.url)),
      fileURLToPath(new URL('../storage/creativeStudioDatabase.ts', import.meta.url)),
      fileURLToPath(new URL('../storage/studioStorageIntegrity.ts', import.meta.url)),
    ];

    for (const file of owned) {
      // A local asset module that reached for a transport would be a network
      // path out of a store the person believes is local.
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        expect(specifier.includes('/provider/'), `${file} imports ${specifier}`).toBe(false);
        expect(specifier.includes('hosted'), `${file} imports ${specifier}`).toBe(false);
      }
    }
  });

  it('holds the boundary test itself to the modules it claims to cover', () => {
    // A rename that left this list stale would silently stop guarding anything,
    // so the paths are asserted to exist rather than assumed.
    for (const root of PROVIDER_ROOTS) {
      expect(sourceFiles(root).length).toBeGreaterThan(0);
    }
  });
});
