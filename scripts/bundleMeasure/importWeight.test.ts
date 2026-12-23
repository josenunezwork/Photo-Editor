import { describe, expect, it } from 'vitest';
import { FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES } from '../check-bundle-budget';
import { compareImportWeight, FIRST_USE_LIMIT_BYTES, readFacts, readStoredBuild, reportLines, type StoredChunk } from './importWeight';

const KB = 1000;
const chunk = (name: string, sources: Record<string, number>, more: Partial<StoredChunk> = {}): StoredChunk => ({
  name, sources, installed: false, imports: [], root: false, gzipBytes: Object.values(sources).reduce((a, b) => a + b, 0), ...more,
});

/** Ask opens `panel`; `sheet` is a big feature of its own, and `kit` is installed with the app. */
const chunks = [
  chunk('panel', { 'src/panel.ts': 40 * KB }, { root: true, imports: ['kit'] }),
  chunk('sheet', { 'src/sheet.ts': 700 * KB, 'src/sheetRows.ts': 90 * KB }, { root: true }),
  chunk('kit', { 'src/kit.ts': 30 * KB, 'src/bridge.ts': 1 * KB }, { installed: true }),
];
const main: Record<string, string> = {
  'src/panel.ts': "import { kit } from './kit';\nimport type { Row } from './sheet';\nexport const panel = () => kit;\n",
  'src/sheet.ts': "import { rows } from './sheetRows';\nexport { live } from '@/bridge';\nexport interface Row { id: string }\nexport const sheet = rows;\n",
  'src/sheetRows.ts': 'export const rows = [1];\n',
  'src/kit.ts': 'export const kit = 1;\n',
  'src/bridge.ts': 'export const live = 1;\n',
};
const compare = (edits: Record<string, string | null>, movedTo?: Parameters<typeof compareImportWeight>[0]['movedTo']) => compareImportWeight({
  chunks, changed: Object.keys(edits), movedTo,
  before: path => main[path] ?? null,
  after: path => (path in edits ? edits[path]! : main[path] ?? null),
});
const use = (report: ReturnType<typeof compare>, root: string) => report.firstUses.find(entry => entry.root === root)!;

describe('import weight', () => {
  it('names the import that brings a whole bundle into a first use', () => {
    const report = compare({ 'src/panel.ts': `import { rows } from '@/sheetRows';\n${main['src/panel.ts']!}` });
    const panel = use(report, 'panel');
    expect(panel.storedBytes).toBe(40 * KB);
    expect(panel.growthBytes).toBeGreaterThan(785 * KB);
    expect(panel.added).toEqual([expect.objectContaining({ chunk: 'sheet', via: 'src/panel.ts -> src/sheetRows.ts' })]);
    expect(use(report, 'sheet').growthBytes).toBe(0);
    const lines = reportLines(report, { firstUse: 800 * KB });
    expect(lines[0]).toMatch(/^WARN import weight: first use of panel grows by about .*, over the 800\.0 kB limit\.$/u);
    expect(lines[1]).toContain('now loads sheet (790.0 kB) through src/panel.ts -> src/sheetRows.ts');
  });

  it('counts a file that passes a name on when it has code of its own', () => {
    // `live` lives in an installed file, but asking `sheet` for it runs `sheet`.
    const report = compare({ 'src/panel.ts': `import { live } from './sheet';\n${main['src/panel.ts']!}` });
    expect(use(report, 'panel').added.map(entry => entry.chunk)).toEqual(['sheet']);
    const barrel = compare({
      'src/names.ts': "// Only names.\nexport { live } from './bridge';\nexport * from './sheet';\n",
      'src/panel.ts': `import { live } from './names';\n${main['src/panel.ts']!}`,
    });
    expect(use(barrel, 'panel').added).toEqual([]);
  });

  it('says nothing about types, on-demand loads and small edits', () => {
    const report = compare({ 'src/panel.ts': `import { type Row as R } from './sheet';\nexport const open = () => import('./sheet');\n${main['src/panel.ts']!}` }, undefined);
    expect(use(report, 'panel').added).toEqual([]);
    // The tiny synthetic text grows by a lot in proportion; a comment is what must weigh nothing.
    const comment = compare({ 'src/panel.ts': `// ${'why '.repeat(400)}\n${main['src/panel.ts']!}` });
    expect(comment.firstUses.every(entry => entry.growthBytes === 0)).toBe(true);
    expect(reportLines(comment, { firstUse: 45 * KB })).toEqual(['OK import weight: no first use grows by more than about 15 kB.']);
  });

  it('places a new file by its pin, or beside the file that loads it, and follows what it loads', () => {
    const edits = {
      'src/fresh.ts': "import { rows } from './sheetRows';\nexport const fresh = rows;\n",
      'src/kit.ts': "import { fresh } from './fresh';\nexport const kit = fresh;\n",
    };
    expect(use(compare(edits), 'panel').added[0]?.via).toBe('src/fresh.ts -> src/sheetRows.ts');
    expect(use(compare(edits, path => (path === 'src/fresh.ts' ? { name: 'extra', installed: false } : undefined)), 'panel')
      .added.map(entry => entry.chunk).sort()).toEqual(['extra', 'sheet']);
  });

  it('ignores a file of constants the bundler folded away, whatever its pin says', () => {
    const limits = "import { rows } from './sheetRows';\nexport const LIMIT = rows.length;\n";
    const panel = `import { LIMIT } from './limits';\n${main['src/panel.ts']!}`;
    const read = (path: string) => ({ ...main, 'src/limits.ts': limits, 'src/panel.ts': panel })[path] ?? null;
    const report = compareImportWeight({ chunks, changed: [], before: read, after: read, movedTo: path => (path === 'src/limits.ts' ? { name: 'sheet', installed: false } : undefined) });
    expect(use(report, 'panel')).toMatchObject({ growthBytes: 0, added: [] });
  });

  it('sees a pin that moves installed code out, and code that moves in', () => {
    const out = compare({}, path => (path === 'src/kit.ts' ? { name: 'later', installed: false } : undefined));
    expect(out.installedGrowthBytes).toBe(-30 * KB);
    expect(use(out, 'panel').growthBytes).toBe(30 * KB);
    const into = compare({}, path => (path === 'src/sheetRows.ts' ? { name: 'kit', installed: true } : undefined));
    expect(into.installedGrowthBytes).toBe(90 * KB);
    expect(reportLines(into, { firstUse: 1750 * KB })).toContain('WARN import weight: the installed app grows by about 90.0 kB.');
  });

  it('reads whole, named and side-effect imports', () => {
    expect(readFacts("import React, { useState as s } from 'react';\nimport * as all from './a';\nimport './b';\nimport type { T } from './c';\n").imports).toEqual([
      { specifier: 'react', names: null }, { specifier: 'react', names: ['useState'] }, { specifier: './a', names: null }, { specifier: './b', names: null },
    ]);
  });

  it('uses the budget\'s own limit, and answers null for a folder that is no build', () => {
    expect(FIRST_USE_LIMIT_BYTES).toBe(FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES);
    expect(readStoredBuild('scripts/bundleMeasure')).toBeNull();
  });
});
