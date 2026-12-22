import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import {
  buildSourcePinInventory,
  danglingSourcePinEntries,
  retiredHistoricalSourcePinExists,
  parseBoundarySourcePaths,
  parseShaPinTables,
  parseSourceReaderTest,
  type SourcePinInventory,
} from './list-source-pins';

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
const A_DIGEST = 'a'.repeat(64);
const B_DIGEST = 'b'.repeat(64);
const C_DIGEST = 'c'.repeat(64);

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, readdir: vi.fn(fs.readdir) };
});

describe('source-pin parsers', () => {
  it('parses all SHA tables, including a computed evidence path', () => {
    const source = [
      "const RUN = '2026-09-02-evaluation';",
      'const HISTORICAL_LIVE_EVALUATOR_SOURCE_SHA256 = Object.freeze({',
      `  'tests/old.ts': '${A_DIGEST}',`,
      '});',
      'const CURRENT_LIVE_EVALUATOR_SOURCE_SHA256 = Object.freeze({',
      `  'tests/current.ts': '${B_DIGEST}',`,
      '});',
      'const PINNED_HISTORICAL_EVIDENCE_SHA256 = Object.freeze({',
      `  [\`docs/evidence/\${RUN}/evidence.json\`]: '${C_DIGEST}',`,
      '});',
    ].join('\n');

    expect(parseShaPinTables(source)).toEqual([
      {
        dependent: 'sha-pin:evidence',
        match: 'exact',
        path: 'docs/evidence/2026-09-02-evaluation/evidence.json',
      },
      { dependent: 'sha-pin:current', match: 'exact', path: 'tests/current.ts' },
      { dependent: 'sha-pin:historical', match: 'exact', path: 'tests/old.ts' },
    ]);
  });

  it('fails closed when a SHA table changes to an unsupported shape', () => {
    const source = [
      `const HISTORICAL_LIVE_EVALUATOR_SOURCE_SHA256 = Object.freeze({ 'a.ts': '${A_DIGEST}' });`,
      `const CURRENT_LIVE_EVALUATOR_SOURCE_SHA256 = Object.freeze({ 'b.ts': '${B_DIGEST}' });`,
      'const key = getEvidencePath();',
      `const PINNED_HISTORICAL_EVIDENCE_SHA256 = Object.freeze({ [key]: '${C_DIGEST}' });`,
    ].join('\n');

    expect(() => parseShaPinTables(source)).toThrow(/unresolved path key/u);
  });

  it('finds path-shaped boundary literals without treating comments or prose as pins', () => {
    const source = [
      "const ONE = 'src/ui/One.tsx';",
      "const MANY = ['src/lib/two.ts', 'not/a/repository/path'];",
      "const explanation = 'src/ui/Three.tsx moved elsewhere';",
      "// const STALE = 'src/ui/Stale.tsx';",
    ].join('\n');

    expect(parseBoundarySourcePaths(source, 'scripts/check-fixture-boundary.ts')).toEqual([
      'src/lib/two.ts',
      'src/ui/One.tsx',
    ]);
  });

  it('resolves module URLs, cwd paths, path helpers, and static aliases', () => {
    const source = [
      "const HERE = fileURLToPath(new URL('./', import.meta.url));",
      "const SUBJECT = new URL('./Subject.ts', import.meta.url);",
      "readFileSync(SUBJECT, 'utf8');",
      "readFile(resolve(process.cwd(), 'src/Shared.ts'), 'utf8');",
      "readFileSync(join(HERE, 'Sibling.ts'), 'utf8');",
      "readFileSync('tailwind.config.js', 'utf8');",
      "readFile(new URL(relativePath, import.meta.url), 'utf8');",
      "readFileSync(resolve(tempRoot, 'report.json'), 'utf8');",
      "readFileSync(new URL('../../../../outside.ts', import.meta.url), 'utf8');",
    ].join('\n');

    expect(parseSourceReaderTest('src/feature/reader.test.ts', source)).toEqual({
      directories: [],
      optionalPaths: [],
      paths: [
        'src/Shared.ts',
        'src/feature/Sibling.ts',
        'src/feature/Subject.ts',
        'tailwind.config.js',
      ],
      unresolved: [
        {
          expression: 'new URL(relativePath, import.meta.url)',
          line: 7,
          reason: 'computed',
          test: 'src/feature/reader.test.ts',
        },
        {
          expression: "resolve(tempRoot, 'report.json')",
          line: 8,
          reason: 'computed',
          test: 'src/feature/reader.test.ts',
        },
        {
          expression: "new URL('../../../../outside.ts', import.meta.url)",
          line: 9,
          reason: 'outside-repository',
          test: 'src/feature/reader.test.ts',
        },
      ],
    });
  });
});

describe('source-pin inventory presentation and validation', () => {

  it('rejects missing exact pins and prefixes matched only by tests', async () => {
    const root = mkdtempSync(resolve(tmpdir(), 'gimpshop-list-source-pins-'));
    try {
      mkdirSync(resolve(root, 'src', 'lib'), { recursive: true });
      writeFileSync(resolve(root, 'src', 'lib', 'present.ts'), 'export {};');
      writeFileSync(resolve(root, 'src', 'lib', 'family.test.ts'), 'export {};');
      const fixture: SourcePinInventory = {
        entries: [
          { dependents: ['chunk-pin'], matches: ['exact'], path: 'src/lib/present.ts' },
          { dependents: ['chunk-pin'], matches: ['prefix'], path: 'src/lib/family' },
          { dependents: ['docs-check-literal'], matches: ['exact'], path: 'src/lib/missing.ts' },
        ],
        unresolved: [],
      };

      expect((await danglingSourcePinEntries(fixture, root)).map((entry) => entry.path)).toEqual([
        'src/lib/family',
        'src/lib/missing.ts',
      ]);
      writeFileSync(resolve(root, 'src', 'lib', 'family.ts'), 'export {};');
      expect((await danglingSourcePinEntries(fixture, root)).map((entry) => entry.path)).toEqual([
        'src/lib/missing.ts',
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('does not resolve exact pins through a symbolic link to synthetic photo fixtures', async () => {
    const root = mkdtempSync(resolve(tmpdir(), 'gimpshop-source-pin-link-'));
    try {
      const photos = resolve(root, 'tests/fixtures/photos');
      const link = resolve(root, 'src/link');
      mkdirSync(photos, { recursive: true });
      mkdirSync(resolve(root, 'src'));
      symlinkSync(photos, link, 'dir');
      writeFileSync(resolve(photos, 'fixture.ts'), 'export {};');
      const entry = { dependents: ['docs-check-literal'], matches: ['exact'], path: 'src/link/fixture.ts' } as const;

      vi.mocked(readdir).mockClear();
      const dangling = await danglingSourcePinEntries({ entries: [entry], unresolved: [] }, root);
      const scanned = vi.mocked(readdir).mock.calls.map(([path]) => path);
      expect(scanned).toContain(resolve(root, 'src'));
      expect(scanned).not.toContain(link);
      expect(dangling).toEqual([entry]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});

describe('source-pin inventory adapters', () => {
  const createFixture = (): string => {
    const root = mkdtempSync(resolve(tmpdir(), 'gimpshop-source-pin-adapters-'));
    mkdirSync(resolve(root, 'scripts'), { recursive: true });
    mkdirSync(resolve(root, 'src', 'test'), { recursive: true });
    mkdirSync(resolve(root, 'src', 'feature'), { recursive: true });
    mkdirSync(resolve(root, 'tests', 'e2e'), { recursive: true });
    writeFileSync(resolve(root, 'src', 'target.ts'), 'export {};');
    writeFileSync(resolve(root, 'src', 'second.ts'), 'export {};');
    writeFileSync(resolve(root, 'scripts', 'check-docs.ts'), [
      `const HISTORICAL_LIVE_EVALUATOR_SOURCE_SHA256 = Object.freeze({ 'src/target.ts': '${A_DIGEST}' });`,
      `const CURRENT_LIVE_EVALUATOR_SOURCE_SHA256 = Object.freeze({ 'src/target.ts': '${B_DIGEST}' });`,
      `const PINNED_HISTORICAL_EVIDENCE_SHA256 = Object.freeze({ 'src/target.ts': '${C_DIGEST}' });`,
    ].join('\n'));
    return root;
  };

  it('prunes synthetic photo fixtures before finding source readers', async () => {
    const root = createFixture();
    const photos = resolve(root, 'tests/fixtures/photos');
    const unit = resolve(root, 'tests/unit');
    try {
      mkdirSync(resolve(photos, 'heldout'), { recursive: true });
      mkdirSync(unit);
      writeFileSync(resolve(photos, 'heldout/fixture.test.ts'),
        "readFileSync(new URL('../../../../src/target.ts', import.meta.url), 'utf8');");
      writeFileSync(resolve(unit, 'actual.test.ts'),
        "readFileSync(new URL('../../src/target.ts', import.meta.url), 'utf8');");

      vi.mocked(readdir).mockClear();
      const inventory = await buildSourcePinInventory(root);
      const scanned = vi.mocked(readdir).mock.calls.map(([path]) => path);
      expect(scanned).toContain(unit);
      expect(scanned.filter(path => String(path) === photos || String(path).startsWith(`${photos}/`)))
        .toEqual([]);
      const target = inventory.entries.find(entry => entry.path === 'src/target.ts');
      expect(target?.dependents.filter(dependent => dependent.startsWith('source-reader:')))
        .toEqual(['source-reader:tests/unit/actual.test.ts']);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('fails closed for traversing, dangling, and malformed helper imports', async () => {
    const root = createFixture();
    try {
      writeFileSync(resolve(root, 'src', 'feature', 'traversal.test.ts'),
        "import '@/test/../outside';\n");
      await expect(buildSourcePinInventory(root)).rejects.toThrow(/escapes src\/test/u);

      writeFileSync(resolve(root, 'src', 'feature', 'traversal.test.ts'),
        "import '@/test/missing';\n");
      await expect(buildSourcePinInventory(root)).rejects.toThrow(/expected one src\/test helper/u);

      writeFileSync(resolve(root, 'src', 'feature', 'traversal.test.ts'), 'import {\n');
      await expect(buildSourcePinInventory(root)).rejects.toThrow(/could not parse/u);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

});

describe('live source-pin inventory', () => {
  it('contains the required chunk, source-reader, and current-SHA examples', async () => {
    const inventory = await buildSourcePinInventory(repositoryRoot);
    const byPath = new Map(inventory.entries.map((entry) => [entry.path, entry]));

    expect(byPath.get('src/lib/shell/keymap.ts')?.dependents).toContain('chunk-pin');
    const canvasReaders = byPath.get('src/ui/canvas/CanvasView.tsx')?.dependents
      .filter((dependent) => dependent.startsWith('source-reader:')) ?? [];
    expect(canvasReaders.length).toBeGreaterThanOrEqual(5);
    expect(byPath.get('tests/unit/agent-run-live-score.ts')?.dependents).toContain(
      'sha-pin:current',
    );
    expect(byPath.get('src/ui/automation/projectMission/ProjectAutomationWorkspace.tsx')?.dependents).toContain(
      'source-reader:src/ui/automation/shared/qr1abExhaustiveDeps.behavior.test.ts',
    );
    expect(await danglingSourcePinEntries(inventory, repositoryRoot)).toEqual([]);
  });
});


describe('retired evaluator source pins', () => {
  const entry = { path: 'tests/e2e/agent-run.live-gemini.spec.ts', matches: ['exact' as const], dependents: ['sha-pin:historical' as const] };
  it('resolves only the exact retired historical source from its committed revision', () => {
    expect(retiredHistoricalSourcePinExists(entry, repositoryRoot)).toBe(true);
    expect(retiredHistoricalSourcePinExists({ ...entry, path: 'tests/e2e/unknown.spec.ts' }, repositoryRoot)).toBe(false);
  });
  it('does not excuse current readers or unavailable history', () => {
    expect(retiredHistoricalSourcePinExists({ ...entry, dependents: ['sha-pin:current'] }, repositoryRoot)).toBe(false);
    expect(retiredHistoricalSourcePinExists({ ...entry, dependents: ['sha-pin:historical', 'source-reader:src/active.test.ts'] }, repositoryRoot)).toBe(false);
    expect(retiredHistoricalSourcePinExists(entry, tmpdir())).toBe(false);
  });
});
