import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error plain .mjs module without declarations
import * as testFast from './testFast.mjs';

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeRepo(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(resolve(tmpdir(), 'test-fast-')));
  temporary.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const abs = resolve(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return root;
}

describe('testFast edge extraction', () => {
  it('follows static value imports in sources and ignores source dynamic imports and type-only imports', () => {
    const root = makeRepo({
      'src/a.ts': 'export const a = 1;\n',
      'src/b.ts': 'export const b = 2;\n',
      'src/t.ts': 'export interface T { x: number }\n',
      'src/u.ts': 'export interface U { y: number }\n',
      'src/entry.ts': [
        "import { a } from './a';",
        "import type { T } from './t';",
        "import { type U } from './u';",
        "export async function load() { return import('./b'); }",
        'export const v = a;',
      ].join('\n'),
    });
    const edges: Set<string> = testFast.extractEdges(
      'src/entry.ts',
      [
        "import { a } from './a';",
        "import type { T } from './t';",
        "import { type U } from './u';",
        "export async function load() { return import('./b'); }",
        'export const v = a;',
      ].join('\n'),
      root,
      { isTest: false },
    );
    expect(edges.has('src/a.ts')).toBe(true);
    expect(edges.has('src/b.ts')).toBe(false);
    expect(edges.has('src/t.ts')).toBe(false);
    expect(edges.has('src/u.ts')).toBe(false);
  });

  it('follows test-side dynamic import(), vi.mock() and quoted file literals including .css', () => {
    const root = makeRepo({
      'src/dyn.ts': 'export const d = 1;\n',
      'src/mocked.ts': 'export const m = 2;\n',
      'scripts/tool.mjs': 'export const t = 3;\n',
      'src/theme/tokens.css': ':root { --x: 1; }\n',
      'src/index.css': '@import "./theme/tokens.css";\n',
    });
    const source = [
      "vi.mock('@/mocked', () => ({ m: 9 }));",
      "const mod = await import('./dyn');",
      "const script = 'scripts/tool.mjs';",
      "const tokens = readFileSync('src/theme/tokens.css', 'utf8');",
      "const styles = readFileSync(resolve(import.meta.dirname, './index.css'), 'utf8');",
    ].join('\n');
    const edges: Set<string> = testFast.extractEdges('src/sample.test.ts', source, root, { isTest: true });
    expect(edges.has('src/mocked.ts')).toBe(true);
    expect(edges.has('src/dyn.ts')).toBe(true);
    expect(edges.has('scripts/tool.mjs')).toBe(true);
    expect(edges.has('src/theme/tokens.css')).toBe(true);
    expect(edges.has('src/index.css')).toBe(true);
  });

  it('extracts new URL(..., import.meta.url) edges in sources and tests while ignoring directories, schemes, and node_modules', () => {
    const root = makeRepo({
      'src/away/timer.worker.ts': 'export {};\n',
      'src/away/helper.ts': 'export const h = 1;\n',
      'src/theme/tokens.css': ':root {}\n',
      'src/away/index.ts': 'export const idx = 1;\n',
    });
    const srcCode = [
      "const w = new Worker(new URL('./timer.worker.ts', import.meta.url), { type: 'module' });",
      "const h = new URL('helper.js', import.meta.url);",
      "const dir1 = new URL('.', import.meta.url);",
      "const dir2 = new URL('../..', import.meta.url);",
      "const dir3 = new URL('../', import.meta.url);",
      "const ext = new URL('https://example.invalid/a.js', import.meta.url);",
      "const pkg = new URL('../../node_modules/pkg/entry.mjs', import.meta.url);",
      "const held = new URL('../heldout/secret.ts', import.meta.url);",
    ].join('\n');
    const srcEdges: Set<string> = testFast.extractEdges('src/away/timer.ts', srcCode, root, { isTest: false });
    expect(srcEdges.has('src/away/timer.worker.ts')).toBe(true);
    expect(srcEdges.has('src/away/helper.ts')).toBe(true);
    expect(srcEdges.has('src/away/index.ts')).toBe(false);
    expect([...srcEdges].some(e => e.includes('node_modules') || e.includes('heldout') || e.includes('example.invalid'))).toBe(false);

    const testCode = "const css = readFileSync(new URL('../theme/tokens.css', import.meta.url), 'utf8');\n";
    const testEdges: Set<string> = testFast.extractEdges('src/away/timer.test.ts', testCode, root, { isTest: true });
    expect(testEdges.has('src/theme/tokens.css')).toBe(true);
  });
});

describe('testFast bounded selection', () => {
  it('caps a hub module to <= 40 cheapest direct tests and never traverses source dynamic imports', () => {
    const files: Record<string, string> = {
      'src/state/hub.ts': 'export const hub = 1;\n',
      'src/state/hub.test.ts': "import { hub } from './hub';\nexport const x = hub;\n",
      // Dynamic import from a source into hub must not pull hub's tests when lazyTarget changes.
      'src/lazyLoader.ts': "export const load = () => import('./state/hub');\n",
      'src/lazyLoader.test.ts': "import { load } from './lazyLoader';\nexport const y = load;\n",
    };
    for (let i = 0; i < 55; i++) {
      const idx = String(i).padStart(2, '0');
      files[`src/consumers/c${idx}.test.ts`] = `import { hub } from '@/state/hub';\n// ${'x'.repeat(i * 10)}\nexport const v = hub;\n`;
    }
    const root = makeRepo(files);

    const hubResult = testFast.selectFastTests({ root, changed: ['src/state/hub.ts'] });
    expect(hubResult.selected.length).toBeLessThanOrEqual(40);
    expect(hubResult.selected).toContain('src/state/hub.test.ts');
    expect(hubResult.selected).not.toContain('src/lazyLoader.test.ts');
    expect(hubResult.hubDamped).toEqual([{ file: 'src/state/hub.ts', total: 56, kept: 40 }]);

    // `--all` lifts the 40-test hub cap.
    const allResult = testFast.selectFastTests({ root, changed: ['src/state/hub.ts'], all: true });
    expect(allResult.selected.length).toBe(56);
  });

  it('bounds real editorStore.ts edits to <= 40 direct/co-located tests and 0 photo-walking suites', () => {
    const result = testFast.selectFastTests({ changed: ['src/state/editorStore.ts'] });
    expect(result.selected.length).toBeGreaterThan(0);
    expect(result.selected.length).toBeLessThanOrEqual(40);
    expect(result.selected.some((file: string) => testFast.isPhotoWalkingTest(file))).toBe(false);
    expect(result.selected).toContain('src/state/editorStore.test.ts');
  });

  it('excludes all 4 photo-walking suites and catalogue photo suites by default, and includes them with --include-photo-tests', () => {
    const root = makeRepo({
      'src/lib/shared.ts': 'export const shared = 1;\n',
      'src/lib/safe.test.ts': "import { shared } from './shared';\nexport const a = shared;\n",
      'src/ui/projects/project-methods-lazy/projectMethodShare.test.ts': "import { shared } from '@/lib/shared';\nexport const b = shared;\n",
      'src/lib/automation/generalImage/methodLocalCapabilityParity.test.ts': "import { shared } from '@/lib/shared';\nexport const c = shared;\n",
      'src/lib/automation/generalImage/methodLocalRunner.test.ts': "import { shared } from '@/lib/shared';\nexport const d = shared;\n",
      'scripts/capability-author.test.ts': "import { shared } from '@/lib/shared';\nexport const e = shared;\n",
      'src/lib/automation/generalImage/methodLocalMarginText.catalogue-mailboxes.test.ts': "import { shared } from '@/lib/shared';\nexport const f = shared;\n",
    });

    const defaultRun = testFast.selectFastTests({ root, changed: ['src/lib/shared.ts'] });
    expect(defaultRun.selected).toEqual(['src/lib/safe.test.ts']);
    expect(defaultRun.skippedPhotoTests).toEqual([
      'scripts/capability-author.test.ts',
      'src/lib/automation/generalImage/methodLocalCapabilityParity.test.ts',
      'src/lib/automation/generalImage/methodLocalMarginText.catalogue-mailboxes.test.ts',
      'src/lib/automation/generalImage/methodLocalRunner.test.ts',
      'src/ui/projects/project-methods-lazy/projectMethodShare.test.ts',
    ]);

    const optIn = testFast.selectFastTests({ root, changed: ['src/lib/shared.ts'], includePhotoTests: true });
    expect(optIn.skippedPhotoTests).toEqual([]);
    expect(optIn.selected).toHaveLength(6);
    expect(optIn.selected).toContain('src/ui/projects/project-methods-lazy/projectMethodShare.test.ts');
    expect(optIn.selected).toContain('src/lib/automation/generalImage/methodLocalCapabilityParity.test.ts');
    expect(optIn.selected).toContain('src/lib/automation/generalImage/methodLocalRunner.test.ts');
    expect(optIn.selected).toContain('scripts/capability-author.test.ts');
    expect(optIn.selected).toContain('src/lib/automation/generalImage/methodLocalMarginText.catalogue-mailboxes.test.ts');
  });

  it('selects importers of a deleted source file', () => {
    const root = makeRepo({
      'src/consumer.test.ts': "import { oldHelper } from './deletedHelper';\nexport const x = oldHelper;\n",
    });
    const result = testFast.selectFastTests({ root, changed: ['src/deletedHelper.ts'] });
    expect(result.selected).toEqual(['src/consumer.test.ts']);
  });

  it('counts only non-test importers for the hop-2 hub gate and caps heavily tested parents cheapest-first', () => {
    const files: Record<string, string> = {
      'src/leaf.ts': 'export const leaf = 1;\n',
      'src/smallMid.ts': "import { leaf } from './leaf';\nexport const s = leaf;\n",
      'src/smallMidConsumer.test.ts': "import { s } from './smallMid';\nexport const x = s;\n",
      // 1 non-test importer + 22 test importers: NOT a hub (non-test count <= 20), capped cheapest-first per parent.
      'src/testedParent.ts': "import { leaf } from './leaf';\nexport const p = leaf;\n",
      'src/testedParentHost.ts': "import { p } from './testedParent';\nexport const h = p;\n",
      // 22 non-test importers: IS a hub (non-test count > 20), so hop-2 stops here.
      'src/nonTestHub.ts': "import { leaf } from './leaf';\nexport const n = leaf;\n",
      'src/nonTestHub.test.ts': "import { n } from './nonTestHub';\nexport const nh = n;\n",
    };
    for (let i = 0; i < 22; i++) {
      const idx = String(i).padStart(2, '0');
      files[`src/parentTests/t${idx}.test.ts`] = `import { p } from '../testedParent';\n// ${'x'.repeat(i * 20)}\nexport const v = p;\n`;
      files[`src/hubUsers/u${idx}.ts`] = `import { n } from '../nonTestHub';\nexport const u = n;\n`;
    }
    const root = makeRepo(files);
    const result = testFast.selectFastTests({ root, changed: ['src/leaf.ts'] });
    expect(result.selected).toContain('src/smallMidConsumer.test.ts');
    expect(result.selected).not.toContain('src/nonTestHub.test.ts');
    const parentSelected = result.selected.filter((f: string) => f.startsWith('src/parentTests/'));
    expect(parentSelected).toHaveLength(testFast.HOP2_PER_PARENT_LIMIT);
    // Cheapest (smallest byte size) parent tests win the per-parent cap.
    expect(parentSelected).toContain('src/parentTests/t00.test.ts');
    expect(parentSelected).not.toContain('src/parentTests/t21.test.ts');

    // `--all` lifts both the non-test hub gate and the per-parent cap.
    const allResult = testFast.selectFastTests({ root, changed: ['src/leaf.ts'], all: true });
    expect(allResult.selected).toContain('src/nonTestHub.test.ts');
    expect(allResult.selected.filter((f: string) => f.startsWith('src/parentTests/'))).toHaveLength(22);
  });

  it('selects worker host tests through new URL(..., import.meta.url) and stylesheet tests through .css references', () => {
    const root = makeRepo({
      'src/away/timer.worker.ts': 'export const tick = 1;\n',
      'src/away/timer.ts': "export const start = () => new Worker(new URL('./timer.worker.ts', import.meta.url), { type: 'module' });\n",
      'src/away/timer.test.ts': "import { start } from './timer';\nexport const t = start;\n",
      'src/theme/tokens.css': ':root { --accent: #fff; }\n',
      'src/theme/motionGrammar.test.ts': "const tokens = readFileSync('src/theme/tokens.css', 'utf8');\nexport const m = tokens;\n",
      'src/theme/buttonStyles.test.ts': "const tokens = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');\nexport const b = tokens;\n",
    });

    expect(testFast.selectFastTests({ root, changed: ['src/away/timer.worker.ts'] }).selected)
      .toEqual(['src/away/timer.test.ts']);
    expect(testFast.selectFastTests({ root, changed: ['src/theme/tokens.css'] }).selected)
      .toEqual(['src/theme/buttonStyles.test.ts', 'src/theme/motionGrammar.test.ts']);
  });

  it('follows barrel re-exports only to importers whose clause names the changed file exports', () => {
    const files: Record<string, string> = {
      'src/ui/primitives/Slider.tsx': 'export const Slider = () => null;\nexport type SliderProps = {};\n',
      'src/ui/primitives/Dialog.tsx': 'export const Dialog = () => null;\n',
      'src/ui/primitives/index.ts': [
        "export { Slider } from './Slider';",
        "export type { SliderProps } from './Slider';",
        "export { Dialog } from './Dialog';",
      ].join('\n'),
      // Direct test importing Slider (aliased) from the barrel.
      'src/ui/sliderDirect.test.tsx': "import { Slider as MySlider } from '@/ui/primitives';\nexport const a = MySlider;\n",
      // Non-test consumer importing Slider from the barrel -> its test should be reached at hop 2.
      'src/ui/FeatureDialog.tsx': "import { Dialog, Slider } from '@/ui/primitives';\nexport const F = [Dialog, Slider];\n",
      'src/ui/FeatureDialog.test.tsx': "import { F } from './FeatureDialog';\nexport const b = F;\n",
      // Namespace import of the barrel -> matches any export.
      'src/ui/primitivesSurface.test.ts': "import * as primitives from '@/ui/primitives';\nexport const s = primitives;\n",
      // Unrelated consumer & test importing only Dialog, type-only SliderProps, or mocking the barrel -> must NOT match.
      'src/ui/DialogOnly.tsx': "import { Dialog, type SliderProps } from '@/ui/primitives';\nexport const D = Dialog;\nexport type P = SliderProps;\n",
      'src/ui/DialogOnly.test.tsx': "import { D } from './DialogOnly';\nexport const c = D;\n",
      'src/ui/MockOnly.test.tsx': "vi.mock('@/ui/primitives', () => ({ Dialog: () => null }));\nexport const m = 1;\n",
    };
    // Add 25 unrelated Dialog consumers so the barrel has > 20 non-test importers and would be blocked without barrel filtering.
    for (let i = 0; i < 25; i++) {
      files[`src/ui/other/d${i}.tsx`] = "import { Dialog } from '@/ui/primitives';\nexport const d = Dialog;\n";
    }
    const root = makeRepo(files);

    const result = testFast.selectFastTests({ root, changed: ['src/ui/primitives/Slider.tsx'] });
    expect(result.selected).toEqual([
      'src/ui/FeatureDialog.test.tsx',
      'src/ui/primitivesSurface.test.ts',
      'src/ui/sliderDirect.test.tsx',
    ]);
  });

  it('handles renamed re-exports, wildcard export * barrels, chained barrels, circular barrels, and mixed import+reexport modules', () => {
    const root = makeRepo({
      // Renamed re-export: `rawFn as publicFn`
      'src/lib/raw.ts': 'export function rawFn() { return 1; }\n',
      'src/lib/index.ts': "export { rawFn as publicFn } from './raw';\n",
      'src/lib/outer.ts': "export { publicFn as outerFn } from './index';\n",
      'src/lib/usesPublic.test.ts': "import { publicFn } from './index';\nexport const a = publicFn;\n",
      'src/lib/usesOuter.test.ts': "import { outerFn } from './outer';\nexport const b = outerFn;\n",
      'src/lib/usesRawName.test.ts': "import { rawFn } from './index';\nexport const c = rawFn;\n",
      // Wildcard `export * from` barrel
      'src/star/alpha.ts': 'export const ALPHA_CONST = 1;\nexport function alphaRun() { return 2; }\nexport interface AlphaType { x: number }\n',
      'src/star/beta.ts': 'export const BETA_CONST = 2;\n',
      'src/star/typesOnly.ts': 'export interface OnlyType { a: string }\nexport type AliasType = number;\n',
      'src/star/index.ts': "export * from './alpha';\nexport * from './beta';\nexport * from './typesOnly';\n",
      'src/star/usesAlpha.test.ts': "import { alphaRun } from './index';\nexport const a = alphaRun;\n",
      'src/star/usesBeta.test.ts': "import { BETA_CONST } from './index';\nexport const b = BETA_CONST;\n",
      // Circular `export *` barrels must terminate cleanly
      'src/cycle/leaf.ts': 'export const CYC = 1;\n',
      'src/cycle/a.ts': "export * from './leaf';\nexport * from './b';\n",
      'src/cycle/b.ts': "export * from './a';\n",
      'src/cycle/useCyc.test.ts': "import { CYC } from './b';\nexport const c = CYC;\n",
      // Mixed module that both imports and re-exports a dependency still exposes its own consumers
      'src/mixed/dep.ts': 'export const dep = 1;\n',
      'src/mixed/host.ts': "import { dep } from './dep';\nexport { dep } from './dep';\nexport const hostFn = () => dep;\n",
      'src/mixed/hostConsumer.test.ts': "import { hostFn } from './host';\nexport const h = hostFn;\n",
    });

    expect(testFast.selectFastTests({ root, changed: ['src/lib/raw.ts'] }).selected)
      // The barrel stays an ordinary parent too, so a test naming another export of it is still selected: never fewer than before.
      .toEqual(['src/lib/usesOuter.test.ts', 'src/lib/usesPublic.test.ts', 'src/lib/usesRawName.test.ts']);
    expect(testFast.selectFastTests({ root, changed: ['src/star/alpha.ts'] }).selected)
      .toEqual(['src/star/usesAlpha.test.ts', 'src/star/usesBeta.test.ts']);
    expect(testFast.selectFastTests({ root, changed: ['src/star/typesOnly.ts'] }).selected)
      .toEqual(['src/star/usesAlpha.test.ts', 'src/star/usesBeta.test.ts']);
    expect(testFast.selectFastTests({ root, changed: ['src/cycle/leaf.ts'] }).selected)
      .toEqual(['src/cycle/useCyc.test.ts']);
    expect(testFast.selectFastTests({ root, changed: ['src/mixed/dep.ts'] }).selected)
      .toEqual(['src/mixed/hostConsumer.test.ts']);
  });

  it('never walks photo fixtures, .tmp, or heldout folders and normalizes Windows separators', () => {
    const root = makeRepo({
      'src/mod.ts': 'export const m = 1;\n',
      'src/mod.test.ts': "import { m } from './mod';\nexport const x = m;\n",
      'tests/fixtures/photos/smb/fake.test.ts': "import { m } from '../../../../src/mod';\nexport const y = m;\n",
      'src/heldout/secret.test.ts': "import { m } from '../mod';\nexport const z = m;\n",
    });
    const result = testFast.selectFastTests({ root, changed: ['src\\mod.ts', 'tests\\fixtures\\photos\\smb\\a.jpg', '.tmp\\scratch.ts'] });
    expect(result.selected).toEqual(['src/mod.test.ts']);
  });
});

describe('testFast CLI runner', () => {
  it('exits 0 without invoking vitest on a docs-only diff', () => {
    const root = makeRepo({
      'AGENTS.md': '# Guide\n',
      'src/a.test.ts': 'export const x = 1;\n',
    });
    const runVitest = vi.fn(() => 0);
    const logs: string[] = [];
    const status = testFast.runTestFast([], {
      root,
      getChanged: () => ['AGENTS.md', 'docs/README.md'],
      runVitest,
      log: (line: string) => logs.push(line),
    });
    expect(status).toBe(0);
    expect(runVitest).not.toHaveBeenCalled();
    expect(logs.join('\n')).toContain('0 matching tests');
  });

  it('prints a skipped photo notice and forwards extra CLI args after -- to vitest', () => {
    const root = makeRepo({
      'src/shared.ts': 'export const s = 1;\n',
      'src/shared.test.ts': "import { s } from './shared';\nexport const a = s;\n",
      'scripts/capability-author.test.ts': "import { s } from '@/shared';\nexport const b = s;\n",
    });
    const runVitest = vi.fn(() => 0);
    const logs: string[] = [];
    const status = testFast.runTestFast(['--', '--reporter=dot'], {
      root,
      getChanged: () => ['src/shared.ts'],
      runVitest,
      log: (line: string) => logs.push(line),
    });
    expect(status).toBe(0);
    expect(logs.join('\n')).toContain('skipped 1 photo-walking suite(s): capability-author.test.ts');
    expect(runVitest).toHaveBeenCalledWith(['--reporter=dot', 'src/shared.test.ts'], root);
  });

  it('reads uncommitted and untracked changes via git while excluding .tmp and photo fixtures', () => {
    const root = makeRepo({
      'src/base.ts': 'export const base = 1;\n',
      'src/base.test.ts': "import { base } from './base';\nexport const x = base;\n",
    });
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    git('add', 'src/base.ts', 'src/base.test.ts');
    git('commit', '-q', '-m', 'init');

    writeFileSync(resolve(root, 'src/base.ts'), 'export const base = 2;\n');
    mkdirSync(resolve(root, '.tmp'), { recursive: true });
    writeFileSync(resolve(root, '.tmp/scratch.ts'), 'export {};\n');
    mkdirSync(resolve(root, 'tests/fixtures/photos/smb'), { recursive: true });
    writeFileSync(resolve(root, 'tests/fixtures/photos/smb/fake.ts'), 'export {};\n');

    expect(testFast.readChangedFiles(root)).toEqual(['src/base.ts']);
    expect(testFast.readChangedFilesWithBase(root)).toEqual({ files: ['src/base.ts'], base: null });
  });

  it('diffs committed branch changes against merge-base with origin/main (or main) when the working tree is clean', () => {
    const root = makeRepo({
      'src/base.ts': 'export const base = 1;\n',
      'src/base.test.ts': "import { base } from './base';\nexport const x = base;\n",
    });
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    git('add', 'src/base.ts', 'src/base.test.ts');
    git('commit', '-q', '-m', 'init');

    // Clean tree on main with no commits ahead -> empty diff against main.
    expect(testFast.readChangedFilesWithBase(root)).toEqual({ files: [], base: 'main' });

    // Commit a change on a feature branch without origin/main -> falls back to `main`.
    git('checkout', '-q', '-b', 'feat');
    writeFileSync(resolve(root, 'src/base.ts'), 'export const base = 2;\n');
    git('add', 'src/base.ts');
    git('commit', '-q', '-m', 'feat change');

    expect(testFast.readChangedFilesWithBase(root)).toEqual({ files: ['src/base.ts'], base: 'main' });
    const logsMain: string[] = [];
    const runVitestMain = vi.fn(() => 0);
    expect(testFast.runTestFast([], { root, runVitest: runVitestMain, log: (line: string) => logsMain.push(line) })).toBe(0);
    expect(logsMain.join('\n')).toContain('merge-base with main');
    expect(runVitestMain).toHaveBeenCalledWith(['src/base.test.ts'], root);

    // When origin/main exists, prefer origin/main over main.
    const mainSha = execFileSync('git', ['rev-parse', 'main'], { cwd: root, encoding: 'utf8' }).trim();
    git('update-ref', 'refs/remotes/origin/main', mainSha);
    expect(testFast.readChangedFilesWithBase(root)).toEqual({ files: ['src/base.ts'], base: 'origin/main' });
    const logsOrigin: string[] = [];
    const runVitestOrigin = vi.fn(() => 0);
    expect(testFast.runTestFast([], { root, runVitest: runVitestOrigin, log: (line: string) => logsOrigin.push(line) })).toBe(0);
    expect(logsOrigin.join('\n')).toContain('merge-base with origin/main');
    expect(runVitestOrigin).toHaveBeenCalledWith(['src/base.test.ts'], root);

    // Uncommitted edits take precedence over merge-base fallback.
    writeFileSync(resolve(root, 'src/dirty.ts'), 'export const dirty = 1;\n');
    expect(testFast.readChangedFilesWithBase(root)).toEqual({ files: ['src/dirty.ts'], base: null });
  });

  it('returns empty without throwing when clean and neither origin/main nor main exists', () => {
    const root = makeRepo({ 'src/a.ts': 'export const a = 1;\n' });
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
    git('init', '-q', '-b', 'trunk');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    git('add', 'src/a.ts');
    git('commit', '-q', '-m', 'init');

    expect(testFast.readChangedFilesWithBase(root)).toEqual({ files: [], base: null });
  });
});

describe('testFast fails closed', () => {
  it.each([
    'src/test/setup.ts', 'src/test/typedArrayEquality.ts', 'src/lib/platform/resourceScope.ts', 'vitest.config.ts',
    'vite.config.ts', 'package.json', 'tsconfig.app.json', 'tests/runner/isolated-projects.ts',
  ])('runs every unit test, minus photo suites, when %s changes', (changedFile: string) => {
    const root = makeRepo({ 'src/a.ts': 'export const a = 1;\n', 'src/a.test.ts': "import { a } from './a';\nexport const x = a;\n" });
    const runVitest = vi.fn((_args: string[], _root: string) => 0);
    const logs: string[] = [];
    testFast.runTestFast(['--', '--reporter=dot'], { root, getChanged: () => [changedFile], runVitest, log: (line: string) => logs.push(line) });
    expect(logs.join('\n')).toContain('running every unit test');
    const args = runVitest.mock.calls[0]![0];
    expect(args.slice(0, 1)).toEqual(['--reporter=dot']);
    expect(args.filter(arg => !arg.startsWith('--') || arg === '--exclude')).not.toContain('src/a.test.ts');
    expect(args).toContain('**/methodLocalRunner.test.ts');
  });

  it('keeps selecting for a narrow src/test fixture, a test file, and the gate scripts', () => {
    for (const file of ['src/test/perspectiveRoomFixture.ts', 'scripts/gate.test.ts', 'scripts/gate.mjs', 'scripts/gate/testFast.mjs']) {
      expect(testFast.forcesFullRun(file)).toBe(false);
    }
  });

  it('traces a changed module through the module that loads it lazily when nothing else reaches it', () => {
    const root = makeRepo({
      'src/lazy.ts': 'export const lazy = 1;\n',
      'src/host.ts': "export const load = () => import('./lazy');\n",
      'src/host.test.ts': "import { load } from './host';\nexport const x = load;\n",
    });
    const selection = testFast.selectFastTests({ root, changed: ['src/lazy.ts'] });
    expect(selection.selected).toEqual(['src/host.test.ts']);
  });

  it('never trims a test named after a changed file when capping', () => {
    const files: Record<string, string> = { 'src/m.ts': 'export const m = 1;\n', 'src/m.test.ts': "import { m } from './m';\nexport const x = m;\n" };
    for (let i = 0; i < 8; i++) files[`src/u${i}.test.ts`] = "import { m } from './m';\nexport const y = m;\n";
    const root = makeRepo(files);
    const selection = testFast.selectFastTests({ root, changed: ['src/m.ts'], totalLimit: 3 });
    expect(selection.selected).toContain('src/m.test.ts');
    expect(selection.selected).toHaveLength(3);
  });
});
