import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  buildSourcePinInventory,
  danglingSourcePinEntries,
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
      paths: ['src/feature/Sibling.ts'],
      unresolved: [{
        expression: "resolve(runtimeRoot, 'src/Runtime.ts')",
        line: 2,
        reason: 'computed',
        test: 'src/feature/reader.test.ts',
      }],
    });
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
});

describe('live source-pin inventory', () => {
  it('contains the required chunk, source-reader, and current-SHA examples', async () => {
    const inventory = await buildSourcePinInventory(repositoryRoot);
    const byPath = new Map(inventory.entries.map((entry) => [entry.path, entry]));

    expect(byPath.get('src/lib/shell/keymap.ts')?.dependents).toContain('chunk-pin');
    const canvasReaders = byPath.get('src/ui/canvas/CanvasView.tsx')?.dependents
      .filter((dependent) => dependent.startsWith('source-reader:')) ?? [];
    expect(canvasReaders.length).toBeGreaterThanOrEqual(5);
    expect(byPath.get('tests/e2e/agent-run-live-score.ts')?.dependents).toContain(
      'sha-pin:current',
    );
    expect(byPath.get('src/ui/automation/agentRun/AgentRunWorkspace.tsx')?.dependents).toContain(
      'source-reader:src/ui/automation/shared/qr1ExhaustiveDeps.behavior.test.ts',
    );
    expect(byPath.get('src/ui/automation/projectMission/ProjectMissionWorkspace.tsx')?.dependents).toContain(
      'source-reader:src/ui/automation/shared/qr1abExhaustiveDeps.behavior.test.ts',
    );
    expect(await danglingSourcePinEntries(inventory, repositoryRoot)).toEqual([]);
  });
});
