import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SECTION_MAP_LINE_THRESHOLD,
  assertSectionMapViolations,
  checkSectionMaps,
  isDirectSectionMapsEntry,
  missingSectionMapReaders,
  sectionMapReaderNames,
  sectionMapViolationReason,
  sectionMapViolations,
} from './check-section-maps';

let fixtureRoot = '';

beforeEach(async () => {
  fixtureRoot = await mkdtemp(join(tmpdir(), 'gimpshop-section-maps-'));
  await Promise.all([
    mkdir(join(fixtureRoot, 'src'), { recursive: true }),
    mkdir(join(fixtureRoot, 'scripts'), { recursive: true }),
  ]);
});

afterEach(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

function paddedSource(source: string, lineCount = SECTION_MAP_LINE_THRESHOLD): string {
  const lines = source.split('\n');
  while (lines.length < lineCount) lines.push('// fixture padding');
  return lines.join('\n');
}

function mappedSource(
  mapItems: readonly string[] = ['1. Contracts', '2. Runtime'],
  bannerItems: readonly string[] = mapItems,
  readers = 'none',
): string {
  return paddedSource([
    "import type { ReactNode } from 'react';",
    '// SECTION MAP (ADR 0068 — deliberately large; do not split for size)',
    ...mapItems.map((item) => `//   ${item} — Fixture purpose stays cohesive.`),
    `// Search for "── N." to jump. Readers that parse this file as text: ${readers}.`,
    '// ─────────────────────────────────────────────────────────────────────────────',
    '',
    ...bannerItems.flatMap((item) => [
      `// ── ${item} ──────────────────────────────────────────────────────────────`,
      `const fixture${item.split('.')[0]} = true;`,
      '',
    ]),
  ].join('\n'));
}

async function writeFixture(path: string, source: string): Promise<void> {
  const absolutePath = join(fixtureRoot, path);
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, source, 'utf8');
}

describe('section map source inventory', () => {
  it('checks mapped TypeScript and TSX files in both source roots at the threshold', async () => {
    await Promise.all([
      writeFixture('src/Mapped.tsx', mappedSource()),
      writeFixture('scripts/mapped.ts', mappedSource(['1. Script runtime'])),
    ]);

    await expect(checkSectionMaps({ repositoryRoot: fixtureRoot })).resolves.toEqual({
      checkedFileCount: 2,
      lineThreshold: SECTION_MAP_LINE_THRESHOLD,
    });
  });

  it('ignores an unmapped production file below the threshold', async () => {
    await writeFixture('src/Small.ts', paddedSource('export const small = true;', 1499));

    await expect(checkSectionMaps({ repositoryRoot: fixtureRoot })).resolves.toEqual({
      checkedFileCount: 0,
      lineThreshold: SECTION_MAP_LINE_THRESHOLD,
    });
  });

  it('excludes tests, golden data, declarations, snapshots, and non-TypeScript files', async () => {
    const unmapped = paddedSource('export const fixture = true;');
    await Promise.all([
      writeFixture('src/large.test.ts', unmapped),
      writeFixture('src/large.test.tsx', unmapped),
      writeFixture('src/large.test.fixture.ts', unmapped),
      writeFixture('src/large.golden.ts', unmapped),
      writeFixture('src/large.d.ts', unmapped),
      writeFixture('src/__snapshots__/large.ts', unmapped),
      writeFixture('scripts/large.js', unmapped),
    ]);

    await expect(checkSectionMaps({ repositoryRoot: fixtureRoot })).resolves.toEqual({
      checkedFileCount: 0,
      lineThreshold: SECTION_MAP_LINE_THRESHOLD,
    });
  });

  it('fails every qualifying file that lacks the literal ADR header', async () => {
    await Promise.all([
      writeFixture('src/First.ts', paddedSource('export const first = true;')),
      writeFixture('scripts/second.ts', paddedSource('export const second = true;')),
    ]);

    const result = await sectionMapViolations({ repositoryRoot: fixtureRoot });
    expect(result.violations).toEqual([
      {
        path: 'scripts/second.ts',
        reason: 'missing literal // SECTION MAP (ADR 0068 header',
      },
      {
        path: 'src/First.ts',
        reason: 'missing literal // SECTION MAP (ADR 0068 header',
      },
    ]);
    expect(() => assertSectionMapViolations(result.violations)).toThrow(
      'scripts/second.ts: missing literal // SECTION MAP (ADR 0068 header\n'
      + 'src/First.ts: missing literal // SECTION MAP (ADR 0068 header',
    );
  });

  it('rejects a legacy unqualified SECTION MAP heading', () => {
    const source = paddedSource([
      '/*',
      ' * SECTION MAP',
      ' * 1. Contracts',
      ' */',
      '// ── 1. Contracts ──',
    ].join('\n'));

    expect(sectionMapViolationReason(source)).toBe(
      'missing literal // SECTION MAP (ADR 0068 header',
    );
  });

  it('rejects an ADR header with a non-conventional suffix', () => {
    const source = mappedSource().replace(
      '// SECTION MAP (ADR 0068 — deliberately large; do not split for size)',
      '// SECTION MAP (ADR 0068-not-the-convention)',
    );

    expect(sectionMapViolationReason(source)).toBe(
      'missing literal // SECTION MAP (ADR 0068 header',
    );
  });

  it('rejects a map with no Search terminator', () => {
    const source = mappedSource().replace(
      '// Search for "── N." to jump. Readers that parse this file as text: none.',
      '// Readers that parse this file as text: none.',
    );

    expect(sectionMapViolationReason(source)).toBe(
      'SECTION MAP is missing its Search for "── N." terminator',
    );
  });

  it('rejects a map with no numbered entries', () => {
    const source = mappedSource([], []);
    expect(sectionMapViolationReason(source)).toBe('SECTION MAP has no numbered entries');
  });

  it('rejects a different number of map entries and banners', () => {
    const source = mappedSource(['1. Contracts', '2. Runtime'], ['1. Contracts']);
    expect(sectionMapViolationReason(source)).toBe(
      'SECTION MAP has 2 entries but 1 banners',
    );
  });

  it('rejects out-of-order banner numbers', () => {
    const source = mappedSource(
      ['1. Contracts', '2. Runtime'],
      ['2. Runtime', '1. Contracts'],
    );
    expect(sectionMapViolationReason(source)).toBe(
      'SECTION MAP entry 1. Contracts does not match banner 2. Runtime',
    );
  });

  it('rejects a banner title that differs after trimming', () => {
    const source = mappedSource(['1. Contracts'], ['1. Contract drift']);
    expect(sectionMapViolationReason(source)).toBe(
      'SECTION MAP entry 1. Contracts does not match banner 1. Contract drift',
    );
  });

  it('reads every reader name a terminator declares, including the last one before the period', () => {
    expect(sectionMapReaderNames(mappedSource())).toEqual([]);
    expect(sectionMapReaderNames(mappedSource(
      undefined,
      undefined,
      'Foo.test.tsx, ../bar.test.ts, @/lib/x.test.ts, and the boundary contract in src/ui/look/',
    ))).toEqual(['Foo.test.tsx', '../bar.test.ts', '@/lib/x.test.ts', 'src/ui/look/']);
  });

  it('accepts readers that exist beside the file, at the root, under the alias, or as a directory', async () => {
    await Promise.all([
      writeFixture('src/ui/Mapped.tsx', mappedSource(
        undefined,
        undefined,
        'Mapped.test.tsx, ../lib/deep.test.ts, src/state/store.test.ts, @/lib/deep.test.ts, src/ui/look/',
      )),
      writeFixture('src/ui/Mapped.test.tsx', 'export {};'),
      writeFixture('src/lib/deep.test.ts', 'export {};'),
      writeFixture('src/state/store.test.ts', 'export {};'),
      writeFixture('src/ui/look/contract.test.ts', 'export {};'),
    ]);

    const result = await sectionMapViolations({ repositoryRoot: fixtureRoot });
    expect(result.violations).toEqual([]);
    expect(result.checkedFileCount).toBe(1);
  });

  it('rejects a reader name that resolves to nothing', async () => {
    await Promise.all([
      writeFixture('src/ui/Mapped.tsx', mappedSource(
        undefined,
        undefined,
        'Mapped.test.tsx, moved.test.ts, gone/',
      )),
      writeFixture('src/ui/Mapped.test.tsx', 'export {};'),
    ]);

    await expect(missingSectionMapReaders(
      'src/ui/Mapped.tsx',
      mappedSource(undefined, undefined, 'Mapped.test.tsx, moved.test.ts, gone/'),
      fixtureRoot,
    )).resolves.toEqual(['moved.test.ts', 'gone/']);

    const result = await sectionMapViolations({ repositoryRoot: fixtureRoot });
    expect(result.violations).toEqual([{
      path: 'src/ui/Mapped.tsx',
      reason: 'SECTION MAP names readers that do not exist: moved.test.ts, gone/',
    }]);
  });

  it('tolerates a backlogged stale reader and goes red once the backlog row is settled', async () => {
    const stale = mappedSource(undefined, undefined, 'Mapped.test.tsx, moved.test.ts');
    await Promise.all([
      writeFixture('src/ui/Mapped.tsx', stale),
      writeFixture('src/ui/Mapped.test.tsx', 'export {};'),
    ]);
    const backlog = new Map([['src/ui/Mapped.tsx', ['moved.test.ts']]]);

    await expect(sectionMapViolations({ repositoryRoot: fixtureRoot, readerBacklog: backlog }))
      .resolves.toMatchObject({ violations: [] });

    await writeFixture('src/ui/moved.test.ts', 'export {};');
    await expect(sectionMapViolations({ repositoryRoot: fixtureRoot, readerBacklog: backlog }))
      .resolves.toMatchObject({ violations: [{
        path: 'src/ui/Mapped.tsx',
        reason: 'SECTION MAP reader backlog is stale — remove the settled entries: moved.test.ts',
      }] });
  });

  it('supports a custom threshold for focused fixture checks', async () => {
    await writeFixture('src/Tiny.ts', mappedSource(['1. Tiny runtime'], ['1. Tiny runtime']));

    await expect(checkSectionMaps({
      repositoryRoot: fixtureRoot,
      lineThreshold: 10,
    })).resolves.toEqual({
      checkedFileCount: 1,
      lineThreshold: 10,
    });
  });
});

describe('section map checker CLI boundary', () => {
  beforeEach(() => {
    // Undefined arguments use the helper's environment default: model a bare launcher explicitly.
    vi.stubEnv('npm_lifecycle_event', undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('runs only for its npm lifecycle or exact entry module', () => {
    const moduleUrl = new URL('./check-section-maps.ts', import.meta.url).href;
    const modulePath = fileURLToPath(moduleUrl);

    expect(isDirectSectionMapsEntry('docs:check:section-maps', '/tmp/vite-node', moduleUrl)).toBe(true);
    expect(isDirectSectionMapsEntry(undefined, modulePath, moduleUrl)).toBe(true);
    expect(isDirectSectionMapsEntry(undefined, '/tmp/vite-node', moduleUrl, [modulePath])).toBe(true);
    expect(isDirectSectionMapsEntry(undefined, '/tmp/vite-node', moduleUrl, [], true)).toBe(false);
    expect(isDirectSectionMapsEntry(undefined, '/tmp/vite-node', moduleUrl, [])).toBe(true);
    expect(isDirectSectionMapsEntry('npx', '/tmp/vite-node', moduleUrl, [])).toBe(true);
    expect(isDirectSectionMapsEntry(
      'docs:check',
      '/tmp/vite-node',
      moduleUrl,
      ['scripts/check-docs.ts'],
    )).toBe(false);
    vi.stubEnv('npm_lifecycle_event', 'test:coverage');
    expect(isDirectSectionMapsEntry(undefined, '/tmp/vite-node', moduleUrl, [], false)).toBe(false);
  });
});
