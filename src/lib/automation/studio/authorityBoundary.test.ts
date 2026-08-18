import { describe, expect, it } from 'vitest';

/**
 * The Studio barrel is the portable, zero-authority entry point: it may re-export
 * grammar and canonical data, and nothing that can compile directions or issue a
 * canvas executor. Every widening of the grammar is an invitation to widen this
 * too, so the boundary is asserted by name rather than left to review.
 *
 * This assertion was written for CS4a's authored layout grammar and lived in
 * `publicationAuthority.boundary.test.ts` until the CS0 reconciliation deleted
 * that file with its whole subject chain. It is re-homed here, under a name tied
 * to the boundary rather than to any one module, because the boundary outlives
 * the modules on either side of it. Its companion assertion — that the candidate
 * executor is importable only from the Canvas materializer — is not re-homed:
 * `canvasExecutor.ts` no longer exists, so that one is moot, not relocatable.
 */
const ZERO_AUTHORITY_MODULES = [
  './contracts',
  './presets',
  './evidence',
  './evidenceLadder',
] as const;

/** Source fragments that would mean the barrel had acquired execution authority. */
const AUTHORITY_BEARING_FRAGMENTS = ['candidates/compiler', 'canvasExecutor'] as const;

/** Symbols the barrel must never surface, whatever route they arrive by. */
const WITHHELD_SYMBOLS = [
  'compileCreativeStudioDirectionsV1',
  'issueStudioCanvasExecutorV1',
] as const;

async function barrelSource(): Promise<string> {
  const raw = await import('./index?raw');

  return raw.default;
}

describe('Creative Studio entry-point authority boundary', () => {
  it('widens the layout grammar without widening the zero-authority entry point', async () => {
    const source = await barrelSource();

    // Every export statement, not just the `export *` ones: a named re-export
    // from a compiler module is precisely the widening this guards against.
    const exportStatements = source
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('export'))
      .map((line) => line.replace(/"/gu, "'"));

    expect(exportStatements).toEqual(
      ZERO_AUTHORITY_MODULES.map((module) => `export * from '${module}';`),
    );

    for (const fragment of AUTHORITY_BEARING_FRAGMENTS) {
      expect(source).not.toContain(fragment);
    }
  });

  it('exports the layout grammar parser and withholds the compiler and executor', async () => {
    const barrel = await import('./index');

    expect(typeof barrel.parseCreativeLayoutV1).toBe('function');

    const exported = Object.keys(barrel);
    for (const symbol of WITHHELD_SYMBOLS) {
      expect(exported).not.toContain(symbol);
    }
  });
});
