import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  DOCUMENTATION_INDEXES,
  assertGlossaryPathsExist,
  assertIndexComplete,
  assertPackageScriptAliasesIndexed,
  documentedPackageScriptAliases,
  glossaryReferencePaths,
  indexEntryTarget,
  indexedDirectoryEntries,
  missingGlossaryPaths,
  unindexedEntries,
} from './check-docs-indexes';

const completenessTest = it.runIf(process.env.GATE_SCOPE !== 'scoped');

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

describe('documentation indexes', () => {
  it('leaves unnumbered ADR drafts to the lander, which numbers and indexes them', () => {
    const adr = DOCUMENTATION_INDEXES.find(spec => spec.index === 'docs/adr/README.md')!;
    expect(adr.include('draft-lv1a.md')).toBe(false);
    expect(adr.include('0193-some-decision.md')).toBe(true);
    expect(adr.include('README.md')).toBe(false);
  });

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

  it('accepts PLAN.md links to plan archives with their full repository prefix', () => {
    const spec = DOCUMENTATION_INDEXES.find((entry) => entry.index === 'PLAN.md')!;
    const archive = '01-foundation-m0-m7.md';
    const target = indexEntryTarget(spec, archive);

    expect(target).toBe('docs/plan/01-foundation-m0-m7.md');
    expect(() => assertIndexComplete(spec, `[Foundation](${target})`, [archive])).not.toThrow();
  });

  it('rejects an archive omitted from the PLAN.md index', () => {
    const spec = DOCUMENTATION_INDEXES.find((entry) => entry.index === 'PLAN.md')!;

    expect(() => assertIndexComplete(spec, '[Foundation](docs/plan/01-foundation-m0-m7.md)', [
      '01-foundation-m0-m7.md',
      '02-improvement-i1-i30.md',
    ])).toThrow(/02-improvement-i1-i30\.md/);
  });

  it('scripts index excludes colocated tests and itself', () => {
    const spec = DOCUMENTATION_INDEXES.find((entry) => entry.directory === 'scripts')!;
    expect(spec.include('check-docs.ts')).toBe(true);
    expect(spec.include('check-docs.test.ts')).toBe(false);
    expect(spec.include('README.md')).toBe(false);
    expect(spec.include('notes.txt')).toBe(false);
  });

  it('extracts exact backticked aliases from Alias cells only', () => {
    const source = [
      'Prose names `dev` but is not an Alias cell.',
      '| Script | Alias | Purpose |',
      '|---|---|---|',
      '| *(direct)* | `build` | Mentions `test` and `preview` here. |',
      '| *(direct)* | `test:watch`, `test:coverage` | Watches or measures. |',
    ].join('\n');

    expect(documentedPackageScriptAliases(source)).toEqual([
      'build',
      'test:coverage',
      'test:watch',
    ]);
    expect(() => assertPackageScriptAliasesIndexed(
      JSON.stringify({ scripts: { build: 'vite build', dev: 'vite', test: 'vitest run' } }),
      source,
    )).toThrow(/dev[\s\S]*test/);
  });

  it('rejects partial aliases and names every missing package script', () => {
    const source = '| *(direct)* | `test` | Test. |';
    expect(() => assertPackageScriptAliasesIndexed(
      JSON.stringify({ scripts: { test: 'vitest run', 'test:watch': 'vitest' } }),
      source,
    )).toThrow(/test:watch/);
  });

  it('docs index includes Markdown files, itself, and child directories', async () => {
    const spec = DOCUMENTATION_INDEXES.find((entry) => entry.index === 'docs/README.md')!;
    const entries = await indexedDirectoryEntries(repoRoot, spec);

    expect(spec.include('README.md')).toBe(true);
    expect(spec.include('diagram.png')).toBe(false);
    expect(entries).toContain('ARCHITECTURE.md');
    expect(entries).toContain('README.md');
    expect(entries).toContain('adr/');
    expect(entries).not.toContain('screenshots/project-hub.jpg');
  });

  it('benchmarks index includes nested Markdown paths but not its index or data files', async () => {
    const spec = DOCUMENTATION_INDEXES.find(
      (entry) => entry.index === 'docs/benchmarks/README.md',
    )!;
    const entries = await indexedDirectoryEntries(repoRoot, spec);

    expect(spec.recursive).toBe(true);
    expect(entries).toContain('agent-task-success/README.md');
    expect(entries).toContain('agent-task-success/schema.md');
    expect(entries).not.toContain('README.md');
    expect(entries).not.toContain('agent-task-success/scoreboard.v1.json');
  });

  it('recursive indexes descend through more than one child directory', async () => {
    const entries = await indexedDirectoryEntries(repoRoot, {
      index: 'fixture.md',
      directory: 'docs',
      include: (name) => name.endsWith('.md'),
      recursive: true,
    });

    expect(entries).toContain('benchmarks/agent-task-success/schema.md');
  });

  it('extracts unique source and manual paths only from glossary table rows', () => {
    const glossary = [
      '| Term | Source | Manual |',
      '| --- | --- | --- |',
      '| Recipe | `src/lib/automation/recipe/` | `docs/manual/automation-recipes.md` |',
      '| Again | `src/lib/automation/recipe/` | `docs/adr/0001-example.md` |',
      '| `guards.ts` | `src/lib/guards.ts` | — |',
      'Prose outside the table names `src/not-a-table-reference/`.',
    ].join('\n');

    expect(glossaryReferencePaths(glossary)).toEqual([
      'docs/manual/automation-recipes.md',
      'src/lib/automation/recipe/',
      'src/lib/guards.ts',
    ]);
  });

  it('reports and names glossary paths that do not exist', async () => {
    const missing = await missingGlossaryPaths(repoRoot, [
      'docs/manual/agent-run.md',
      'src/lib/automation/recipe/',
      'src/lib/automation/not-a-real-area/',
      'docs/manual/not-a-real-chapter.md',
      'src/App.tsx',
      'src/not-a-real-file.ts',
      'docs/manual/',
      'src/../../',
    ]);

    expect(missing).toEqual([
      'src/lib/automation/not-a-real-area/',
      'docs/manual/not-a-real-chapter.md',
      'src/not-a-real-file.ts',
      'docs/manual/',
      'src/../../',
    ]);
    expect(() => assertGlossaryPathsExist(missing)).toThrow(
      /src\/lib\/automation\/not-a-real-area\/[\s\S]*docs\/manual\/not-a-real-chapter\.md/,
    );
  });

  completenessTest('glossary source and manual references resolve against the real tree', async () => {
    const source = await readFile(new URL('../docs/GLOSSARY.md', import.meta.url), 'utf8');
    const references = glossaryReferencePaths(source);

    expect(references.length).toBeGreaterThan(0);
    expect(await missingGlossaryPaths(repoRoot, references)).toEqual([]);
    expect(() => assertGlossaryPathsExist([])).not.toThrow();
  });

  completenessTest.each(DOCUMENTATION_INDEXES.map((spec) => [spec.index, spec] as const))(
    '%s is complete against the real tree',
    async (_index, spec) => {
      const [source, entries] = await Promise.all([
        readFile(new URL('../' + spec.index, import.meta.url), 'utf8'),
        indexedDirectoryEntries(repoRoot, spec),
      ]);
      expect(entries.length).toBeGreaterThan(0);
      expect(() => assertIndexComplete(spec, source, entries)).not.toThrow();
    },
  );

  completenessTest('scripts README indexes every real package alias', async () => {
    const [packageSource, indexSource] = await Promise.all([
      readFile(new URL('../package.json', import.meta.url), 'utf8'),
      readFile(new URL('./README.md', import.meta.url), 'utf8'),
    ]);

    expect(() => assertPackageScriptAliasesIndexed(packageSource, indexSource)).not.toThrow();
  });
});
