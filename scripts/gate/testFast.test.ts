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

  it('follows test-side dynamic import(), vi.mock() and quoted file literals', () => {
    const root = makeRepo({
      'src/dyn.ts': 'export const d = 1;\n',
      'src/mocked.ts': 'export const m = 2;\n',
      'scripts/tool.mjs': 'export const t = 3;\n',
    });
    const source = [
      "vi.mock('@/mocked', () => ({ m: 9 }));",
      "const mod = await import('./dyn');",
      "const script = 'scripts/tool.mjs';",
    ].join('\n');
    const edges: Set<string> = testFast.extractEdges('src/sample.test.ts', source, root, { isTest: true });
    expect(edges.has('src/mocked.ts')).toBe(true);
    expect(edges.has('src/dyn.ts')).toBe(true);
    expect(edges.has('scripts/tool.mjs')).toBe(true);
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

  it('follows hop-2 importers through non-hub modules (<= 20 importers) and stops at hubs (> 20 importers)', () => {
    const files: Record<string, string> = {
      'src/leaf.ts': 'export const leaf = 1;\n',
      'src/smallMid.ts': "import { leaf } from './leaf';\nexport const s = leaf;\n",
      'src/smallMidConsumer.test.ts': "import { s } from './smallMid';\nexport const x = s;\n",
      'src/bigMid.ts': "import { leaf } from './leaf';\nexport const b = leaf;\n",
    };
    for (let i = 0; i < 22; i++) {
      files[`src/big/t${String(i).padStart(2, '0')}.test.ts`] = "import { b } from '../bigMid';\nexport const v = b;\n";
    }
    const root = makeRepo(files);
    const result = testFast.selectFastTests({ root, changed: ['src/leaf.ts'] });
    expect(result.selected).toEqual(['src/smallMidConsumer.test.ts']);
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
