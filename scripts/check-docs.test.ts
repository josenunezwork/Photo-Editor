import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeAll, describe, expect, it } from 'vitest';

import {
  GUIDE_CATALOG_COUNT,
  GUIDE_OPERATION_COUNT,
  MAINTAINED_ROOT_GUIDES,
  checkMarkdownReferences,
  markdownFiles,
  assertSourceDirectoryLayout,
  guideOperationCountClaims,
  registryOperationGroupings,
  sourceDirectories,
  sourceDirectoryLayoutDiff,
} from './check-docs';
import { DOCUMENTATION_INDEXES } from './check-docs-indexes';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

let agentsSource = '';
let actualDirectories: string[] = [];

beforeAll(async () => {
  [agentsSource, actualDirectories] = await Promise.all([
    readFile(new URL('../AGENTS.md', import.meta.url), 'utf8'),
    sourceDirectories(repoRoot),
  ]);
});

describe('AGENTS.md source-directory contract', () => {
  it('passes against the real repository tree', () => {
    expect(sourceDirectoryLayoutDiff(agentsSource, actualDirectories)).toEqual({
      missingFromDocumentation: [],
      staleInDocumentation: [],
    });
    expect(() => assertSourceDirectoryLayout(agentsSource, actualDirectories)).not.toThrow();
  });

  it('fails closed and names a real directory removed from the documentation', () => {
    const withoutSecurityDirectory = agentsSource.replace(/^\x20{4}security\/.*\n/m, '');
    expect(withoutSecurityDirectory).not.toBe(agentsSource);

    expect(() => assertSourceDirectoryLayout(withoutSecurityDirectory, actualDirectories)).toThrow(
      /Directories missing from the documented tree:\n\x20{2}- src\/lib\/security/,
    );
  });

  it('covers the extra architectural depth of the automation domains', () => {
    const withoutStudioDomain = agentsSource.replace(/^\x20{6}studio\/.*\n/m, '');
    expect(withoutStudioDomain).not.toBe(agentsSource);

    expect(() => assertSourceDirectoryLayout(withoutStudioDomain, actualDirectories)).toThrow(
      /Directories missing from the documented tree:\n\x20{2}- src\/lib\/automation\/studio/,
    );
  });

  it('names a documented directory that no longer exists', () => {
    const withRetiredDirectory = agentsSource.replace(
      /^(\x20{2}types\/.*)$/m,
      '$1\n  retired/         ',
    );
    expect(withRetiredDirectory).not.toBe(agentsSource);

    expect(() => assertSourceDirectoryLayout(withRetiredDirectory, actualDirectories)).toThrow(
      /Documented directories that no longer exist:\n\x20{2}- src\/retired/,
    );
  });

  it('rejects trailing prose on a directory entry instead of ignoring the line', () => {
    const withMalformedDirectory = agentsSource.replace(
      /^(\x20{2}types\/.*)$/m,
      '$1\n  retired/ trailing prose',
    );
    expect(withMalformedDirectory).not.toBe(agentsSource);

    expect(() => assertSourceDirectoryLayout(withMalformedDirectory, actualDirectories)).toThrow(
      /malformed Directory layout entry:.*retired\/ trailing prose/,
    );
  });

  it('rejects whitespace before a directory slash instead of ignoring the line', () => {
    const withMalformedDirectory = agentsSource.replace(
      /^(\x20{2}types\/.*)$/m,
      '$1\n  retired / # stale fixture entry',
    );
    expect(withMalformedDirectory).not.toBe(agentsSource);

    expect(() => assertSourceDirectoryLayout(withMalformedDirectory, actualDirectories)).toThrow(
      /malformed Directory layout entry:.*retired \/ # stale fixture entry/,
    );
  });
});

describe('user-guide operation counts', () => {
  // Shaped like the real registry: one Color operation (3d-lut) is reached by
  // its own control instead of a menu, which is what makes the guides state
  // several different, all-correct totals.
  const categories = [
    { category: 'Tone', ops: [{ type: 'levels' }, { type: 'curves' }] },
    { category: 'Color', ops: [{ type: '3d-lut' }, { type: 'tritone' }] },
    { category: 'Blur', ops: [{ type: 'gaussian-blur' }] },
  ] as const;

  it('derives the catalog, the menu-reachable set, and the menu blocks apart', () => {
    const groupings = registryOperationGroupings(categories);

    expect(groupings.get(5)).toBe('the whole catalog');
    expect(groupings.get(4)).toBe('the menu-reachable set (catalog minus its own-control operations)');
    expect(groupings.get(3)).toBe("the Image menu's Tone/Color block");
    // A total no grouping produces is what a stale guide states.
    expect(groupings.has(6)).toBe(false);
  });

  it('reads every count phrasing the manual actually uses', () => {
    const source = [
      'The full 61-operation catalog with parameters.',
      'a searchable list of the other 60 effects',
      'the Tone and Color menu entries (24 operations)',
      '**61** operations across eight categories',
    ].join('\n');

    expect(
      guideOperationCountClaims('docs/manual/filters.md', source, GUIDE_OPERATION_COUNT),
    ).toEqual([
      { claimed: 61, file: 'docs/manual/filters.md', line: 1, text: '61-operation' },
      { claimed: 60, file: 'docs/manual/filters.md', line: 2, text: '60 effects' },
      { claimed: 24, file: 'docs/manual/filters.md', line: 3, text: '24 operations' },
      { claimed: 61, file: 'docs/manual/filters.md', line: 4, text: '61** operations' },
    ]);
  });

  it('ignores single-digit prose, which describes one document and not the catalog', () => {
    expect(
      guideOperationCountClaims('docs/manual/adjustments.md', 'A 3 effect stack with 2 effects above it.', GUIDE_OPERATION_COUNT),
    ).toEqual([]);
  });
});

describe('the catalog pattern', () => {
  it('pins only the word the manual uses for the complete set', () => {
    const source = [
      'the full 60-operation catalog with parameters',
      'a searchable list of the other 60 effects',
    ].join('\n');

    expect(guideOperationCountClaims('docs/manual/README.md', source, GUIDE_CATALOG_COUNT)).toEqual([
      { claimed: 60, file: 'docs/manual/README.md', line: 1, text: '60-operation catalog' },
    ]);
  });
});

describe('Markdown link-check inventory', () => {
  it('includes every maintained root guide and derives index coverage from the index catalog', () => {
    expect(MAINTAINED_ROOT_GUIDES).toEqual([
      'AGENTS.md',
      'CLAUDE.md',
      'GIMP_ALGORITHMS.md',
      'PLAN.md',
      'README.md',
    ]);
    for (const file of [
      ...MAINTAINED_ROOT_GUIDES,
      ...DOCUMENTATION_INDEXES.map(({ index }) => index),
    ]) {
      expect(markdownFiles.filter((candidate) => candidate === file)).toHaveLength(1);
    }
  });

  it('rejects a broken link in a maintained root guide', async () => {
    const fixtureRoot = await mkdtemp(join(tmpdir(), 'gimpshop-doc-link-'));
    try {
      await writeFile(join(fixtureRoot, 'AGENTS.md'), '# Fixture\n');
      await expect(
        checkMarkdownReferences(fixtureRoot, 'AGENTS.md', '[missing](retired-guide.md)'),
      ).rejects.toThrow(/Missing documentation target/);
    } finally {
      await rm(fixtureRoot, { force: true, recursive: true });
    }
  });
});
