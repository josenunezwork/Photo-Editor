import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import {
  buildSourcePinInventory,
  openParsedTests,
  danglingSourcePinEntries,
  retiredHistoricalSourcePinExists,
  RETIRED_SOURCE_REVISION,
  filterSourcePinInventory,
  formatSourcePinInventory,
  isDirectSourcePinEntry,
  parseBoundarySourcePaths,
  parseDocsCheckPathLiterals,
  parseShaPinTables,
  parseSourcePinCliArguments,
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

  it('keeps SHA keys out of the other check-docs literal category', () => {
    const source = [
      `const HISTORICAL_LIVE_EVALUATOR_SOURCE_SHA256 = Object.freeze({ 'scripts/pinned.ts': '${A_DIGEST}' });`,
      "const DEEP_SOURCE_DIRECTORY_PARENTS = ['src/lib/automation'];",
      "const tokens = 'src/theme/tokens.css';",
    ].join('\n');

    expect(parseDocsCheckPathLiterals(source)).toEqual([
      'src/lib/automation',
      'src/theme/tokens.css',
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

  it('propagates static paths through local reader helpers and reports computed calls', () => {
    const source = [
      'function source(relativePath: string): string {',
      '  const target = new URL(relativePath, import.meta.url);',
      "  return readFileSync(target, 'utf8');",
      '}',
      'const readFromRoot = (path: string): Promise<string> =>',
      "  readFile(resolve(process.cwd(), path), 'utf8');",
      '{',
      "  const source = (_path: string): string => '';",
      "  source('./Shadowed.ts');",
      '}',
      "source('./HelperOne.ts');",
      "readFromRoot('src/HelperTwo.ts');",
      'source(dynamicPath);',
    ].join('\n');

    expect(parseSourceReaderTest('src/feature/reader.test.ts', source)).toEqual({
      directories: [],
      optionalPaths: [],
      paths: [
        'src/HelperTwo.ts',
        'src/feature/HelperOne.ts',
      ],
      unresolved: [{
        expression: 'source(dynamicPath)',
        line: 13,
        reason: 'computed',
        test: 'src/feature/reader.test.ts',
      }],
    });
  });

  it('keeps catch and loop shadow bindings inside their lexical scopes', () => {
    const source = [
      'function source(path: string): string {',
      "  return readFileSync(new URL(path, import.meta.url), 'utf8');",
      '}',
      'try {',
      "  throw new Error('fixture');",
      '} catch (source) {',
      '  void source;',
      '}',
      "for (const source of [(_path: string): string => '']) {",
      "  source('./LoopShadowed.ts');",
      '}',
      "source('./Real.ts');",
    ].join('\n');

    expect(parseSourceReaderTest('src/feature/reader.test.ts', source)).toEqual({
      directories: [],
      optionalPaths: [],
      paths: ['src/feature/Real.ts'],
      unresolved: [],
    });
  });

  it('does not fall back to an outer const for a dynamic helper parameter', () => {
    const source = [
      "const path = './Outer.ts';",
      'function source(path: string): string {',
      "  return readFileSync(new URL(path, import.meta.url), 'utf8');",
      '}',
      'source(dynamicPath);',
    ].join('\n');

    expect(parseSourceReaderTest('src/feature/reader.test.ts', source)).toEqual({
      directories: [],
      optionalPaths: [],
      paths: [],
      unresolved: [{
        expression: 'source(dynamicPath)',
        line: 5,
        reason: 'computed',
        test: 'src/feature/reader.test.ts',
      }],
    });
  });

  it('rejects a runtime nullish branch unless both static fallbacks agree', () => {
    const source = [
      'const runtimeRoot = process.env.SOURCE_ROOT ?? process.cwd();',
      "readFileSync(resolve(runtimeRoot, 'src/Runtime.ts'), 'utf8');",
      'const moduleRoot = import.meta.dirname ?? __dirname;',
      "readFileSync(resolve(moduleRoot, 'Sibling.ts'), 'utf8');",
    ].join('\n');

    expect(parseSourceReaderTest('src/feature/reader.test.ts', source)).toEqual({
      directories: [],
      optionalPaths: [],
      paths: ['src/feature/Sibling.ts'],
      unresolved: [{
        expression: "resolve(runtimeRoot, 'src/Runtime.ts')",
        line: 2,
        reason: 'computed',
        test: 'src/feature/reader.test.ts',
      }],
    });
  });

  // FIX1 lane SCAN, 2026-09-16 — the forms the 51 source-reading tests
  // actually use. Before this, only a reader whose whole path expression was
  // decidable on its own was named; the repository addresses most of its
  // source files by listing them once and looping.
  it('enumerates for-of, destructured and array-callback frames over listed paths', () => {
    const source = [
      'const SOURCES = [',
      "  { label: 'one', url: new URL('./One.ts', import.meta.url) },",
      "  { label: 'two', url: new URL('./Two.ts', import.meta.url) },",
      '];',
      "const PLAIN = ['src/Plain.ts'];",
      'for (const { url } of SOURCES) {',
      "  readFileSync(url, 'utf8');",
      '}',
      "for (const path of ['src/Loop.ts', 'src/LoopTwo.ts']) {",
      "  readFileSync(path, 'utf8');",
      '}',
      "const offenders = PLAIN.filter((path) => readFileSync(path, 'utf8').length > 0);",
      "readFileSync(SOURCES[0].url, 'utf8');",
    ].join('\n');

    expect(parseSourceReaderTest('src/feature/reader.test.ts', source)).toEqual({
      directories: [],
      optionalPaths: [],
      paths: [
        'src/Loop.ts',
        'src/LoopTwo.ts',
        'src/Plain.ts',
        'src/feature/One.ts',
        'src/feature/Two.ts',
      ],
      unresolved: [],
    });
  });

  it('binds a local reader helper once per element of the loop that calls it', () => {
    const source = [
      "const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');",
      "for (const path of ['src/A.ts', 'src/B.ts']) {",
      '  expect(source(path)).toBeTruthy();',
      '}',
    ].join('\n');

    expect(parseSourceReaderTest('src/feature/reader.test.ts', source)).toEqual({
      directories: [],
      optionalPaths: [],
      paths: ['src/A.ts', 'src/B.ts'],
      unresolved: [],
    });
  });

  it('records a walker root as a prefix dependency', () => {
    const source = [
      "const SRC_ROOT = resolve(process.cwd(), 'src');",
      'for (const name of readdirSync(SRC_ROOT)) {',
      '  expect(name).toBeTruthy();',
      '}',
    ].join('\n');

    // A Class A walker (ADR 0068 §1.3) names no file and reads every one of
    // them, which is exactly what a prefix pin says.
    expect(parseSourceReaderTest('src/feature/reader.test.ts', source)).toEqual({
      directories: ['src'],
      optionalPaths: [],
      paths: [],
      unresolved: [],
    });
  });

  it('records the anchor of a computed reader and still reports it unresolved', () => {
    const source = [
      "const SRC_ROOT = resolve(process.cwd(), 'src');",
      "readFileSync(join(SRC_ROOT, runtimeName), 'utf8');",
      "readFileSync(resolve(process.cwd(), runtimeName), 'utf8');",
    ].join('\n');

    const parsed = parseSourceReaderTest('src/feature/reader.test.ts', source);

    // The first read cannot leave `src/`; the second is anchored at the
    // repository root, which states nothing. Neither becomes a named path.
    expect(parsed.directories).toEqual(['src']);
    expect(parsed.paths).toEqual([]);
    expect(parsed.unresolved.map((entry) => entry.line)).toEqual([2, 3]);
  });

  it('keeps a try-guarded read out of the existence claim', () => {
    const source = [
      "for (const path of ['src/Present.ts', 'src/NotYetExtracted.ts']) {",
      '  try {',
      "    readFileSync(join(process.cwd(), path), 'utf8');",
      '  } catch {',
      '    expect(path).toBeTruthy();',
      '  }',
      '}',
    ].join('\n');

    expect(parseSourceReaderTest('src/feature/reader.test.ts', source)).toEqual({
      directories: [],
      optionalPaths: ['src/NotYetExtracted.ts', 'src/Present.ts'],
      paths: [],
      unresolved: [],
    });
  });

  it('refuses to enumerate a frame whose elements are not all decidable', () => {
    const source = [
      "const MIXED = ['src/Known.ts', runtimeName];",
      'for (const path of MIXED) {',
      "  readFileSync(path, 'utf8');",
      '}',
    ].join('\n');

    const parsed = parseSourceReaderTest('src/feature/reader.test.ts', source);

    // Half an enumeration would be a claim the source does not support: the
    // whole frame falls back to the unresolved bucket.
    expect(parsed.paths).toEqual([]);
    expect(parsed.unresolved.map((entry) => entry.expression)).toEqual(['path']);
  });
});

describe('source-pin inventory presentation and validation', () => {
  const inventory: SourcePinInventory = {
    entries: [
      { dependents: ['chunk-pin'], matches: ['prefix'], path: 'src/lib/family' },
      {
        dependents: ['source-reader:src/reader.test.ts'],
        matches: ['exact'],
        path: 'src/lib/familyOne.ts',
      },
      { dependents: ['docs-check-literal'], matches: ['exact'], path: 'src/theme/tokens.css' },
    ],
    unresolved: [{
      expression: 'path',
      line: 4,
      reason: 'computed',
      test: 'src/reader.test.ts',
    }],
  };

  it('filters by a directory prefix or by a file covered by a chunk prefix', () => {
    expect(filterSourcePinInventory(inventory, 'src/lib/').entries).toHaveLength(2);
    expect(
      filterSourcePinInventory(inventory, 'src/lib/familyTwo.ts').entries.map((entry) => entry.path),
    ).toEqual(['src/lib/family']);
    expect(filterSourcePinInventory(inventory, './src/theme/tokens.css').entries).toHaveLength(1);
    expect(filterSourcePinInventory(inventory, 'src/lib/').unresolved).toEqual(inventory.unresolved);
  });

  it('formats a human table and accepts the JSON flag with one path filter', () => {
    const formatted = formatSourcePinInventory(inventory);
    expect(formatted).toContain('PATH');
    expect(formatted).toContain('src/lib/family');
    expect(formatted).toContain('UNRESOLVED SOURCE READERS (1)');
    expect(parseSourcePinCliArguments(['--json', 'src/lib/'])).toEqual({
      json: true,
      pathFilter: 'src/lib/',
    });
    expect(() => parseSourcePinCliArguments(['--yaml'])).toThrow(/Unknown source-pin option/u);
  });

  it('recognizes only the npm alias or an actual module entry path as direct execution', () => {
    const moduleUrl = new URL('./list-source-pins.ts', import.meta.url).href;
    expect(isDirectSourcePinEntry(undefined, fileURLToPath(moduleUrl), moduleUrl)).toBe(true);
    expect(isDirectSourcePinEntry('docs:source-pins', '/tmp/vite-node', moduleUrl)).toBe(true);
    expect(isDirectSourcePinEntry('docs:check', '/tmp/vite-node', moduleUrl)).toBe(false);
  });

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

  it('attributes a one-hop source-test helper to exact direct test consumers', async () => {
    const root = createFixture();
    try {
      writeFileSync(resolve(root, 'src', 'test', 'reader.ts'), [
        "import { readFileSync } from 'node:fs';",
        "export const source = readFileSync(new URL('../target.ts', import.meta.url), 'utf8');",
        'export const walked = readFileSync(path, \'utf8\');',
      ].join('\n'));
      writeFileSync(resolve(root, 'src', 'feature', 'alias.test.ts'),
        "import '@/test/reader';\n");
      writeFileSync(resolve(root, 'src', 'feature', 'sibling.test.ts'),
        "import '../test/reader';\n");

      const first = await buildSourcePinInventory(root);
      const target = first.entries.find((entry) => entry.path === 'src/target.ts');
      expect(target?.dependents).toEqual(expect.arrayContaining([
        'source-reader:src/feature/alias.test.ts',
        'source-reader:src/feature/sibling.test.ts',
      ]));
      expect(first.unresolved).toContainEqual(expect.objectContaining({
        test: 'src/test/reader.ts',
        reason: 'computed',
      }));

      writeFileSync(resolve(root, 'src', 'feature', 'alias.test.ts'), 'export {};\n');
      const second = await buildSourcePinInventory(root);
      expect(second.entries.find((entry) => entry.path === 'src/target.ts')?.dependents)
        .not.toContain('source-reader:src/feature/alias.test.ts');
      expect(second.entries.find((entry) => entry.path === 'src/target.ts')?.dependents)
        .toContain('source-reader:src/feature/sibling.test.ts');
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('does not traverse helper imports and terminates helper cycles', async () => {
    const root = createFixture();
    try {
      writeFileSync(resolve(root, 'src', 'test', 'first.ts'), [
        "import './second';",
        "import { readFileSync } from 'node:fs';",
        "readFileSync(new URL('../target.ts', import.meta.url), 'utf8');",
      ].join('\n'));
      writeFileSync(resolve(root, 'src', 'test', 'second.ts'), [
        "import './first';",
        "import { readFileSync } from 'node:fs';",
        "readFileSync(new URL('../second.ts', import.meta.url), 'utf8');",
      ].join('\n'));
      writeFileSync(resolve(root, 'src', 'feature', 'consumer.test.ts'), "import '@/test/first';\n");

      const inventory = await buildSourcePinInventory(root);
      expect(inventory.entries.find((entry) => entry.path === 'src/target.ts')?.dependents)
        .toContain('source-reader:src/feature/consumer.test.ts');
      expect(inventory.entries.find((entry) => entry.path === 'src/second.ts')?.dependents ?? [])
        .not.toContain('source-reader:src/feature/consumer.test.ts');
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
    const inventory = await buildSourcePinInventory(repositoryRoot, openParsedTests());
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

describe('retired source revision', () => {
  it('is in the history of HEAD, so a full-history clone reads it without fetching unreachable objects', () => {
    expect(() => execFileSync('git', ['merge-base', '--is-ancestor', RETIRED_SOURCE_REVISION, 'HEAD'],
      { cwd: repositoryRoot, stdio: 'ignore' })).not.toThrow();
  });
});
