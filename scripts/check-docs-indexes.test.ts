import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  DOCUMENTATION_INDEXES,
  assertIndexComplete,
  indexedDirectoryEntries,
  unindexedEntries,
} from './check-docs-indexes';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

describe('documentation indexes', () => {
  it('reports an entry the index never names, in either row format', () => {
    const index = 'rows: `a.md` and [b](b.md) and `c.test.ts`';
    expect(unindexedEntries(index, ['a.md', 'b.md', 'c.md'])).toEqual(['c.md']);
  });

  it('does not accept a bare substring as a listing', () => {
    // `imp15-a-run-rollback.md` must not satisfy `imp15-a.md`, and a prose mention
    // without backticks or a link is not a row.
    expect(unindexedEntries('see imp15-a.md and `imp15-a-run-rollback.md`', ['imp15-a.md'])).toEqual([
      'imp15-a.md',
    ]);
  });

  it('throws naming every missing entry', () => {
    expect(() =>
      assertIndexComplete(DOCUMENTATION_INDEXES[0]!, '`x.md`', ['x.md', 'y.md', 'z.md']),
    ).toThrow(/y\.md[\s\S]*z\.md/);
  });

  it('scripts index excludes colocated tests and itself', () => {
    const spec = DOCUMENTATION_INDEXES.find((entry) => entry.directory === 'scripts')!;
    expect(spec.include('check-docs.ts')).toBe(true);
    expect(spec.include('check-docs.test.ts')).toBe(false);
    expect(spec.include('README.md')).toBe(false);
    expect(spec.include('notes.txt')).toBe(false);
  });

  it.each(DOCUMENTATION_INDEXES.map((spec) => [spec.index, spec] as const))(
    '%s is complete against the real tree',
    async (_index, spec) => {
      const [source, entries] = await Promise.all([
        readFile(new URL('../' + spec.index, import.meta.url), 'utf8'),
        indexedDirectoryEntries(repoRoot, spec),
      ]);
      expect(entries.length).toBeGreaterThan(0);
      expect(unindexedEntries(source, entries)).toEqual([]);
    },
  );
});
