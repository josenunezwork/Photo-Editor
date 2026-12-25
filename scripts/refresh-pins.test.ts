import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSourceFile } from './featureProjects/workingSet/editorSource.mjs';
import { BUILD_STAMP, buildEnvironment, buildInputDigest, distReuseRefusal, writeBuildStamp } from './gate/buildStamp.mjs';
import {
  findEditorSourceListProblems,
  formatBundleBaselineDiff,
  parsePinsArgs,
  PIN_GROUPS,
  pruneConsumedAllowancesDocument,
  recipeSurfaceCheckEnvironment,
  smallEditorSourceList,
  standaloneBuildEnvironment,
  viteConfigScripts,
} from './refresh-pins.mjs';

describe('mechanical source pin planning', () => {
  it('includes new source files and excludes tests and files outside src', () => {
    expect(isSourceFile('src/editor.ts')).toBe(true);
    expect(isSourceFile('src/editor.test.ts')).toBe(false);
    expect(isSourceFile('src/editor.spec.ts')).toBe(false);
    expect(isSourceFile('src/editor.testFixture.ts')).toBe(false);
    expect(isSourceFile('src/test/setup.ts')).toBe(false);
    expect(isSourceFile('scripts/editor.ts')).toBe(false);
  });

  it('names a Vite config script the list of editor files lacks, and a listed file that is gone, and shortens the old form', () => {
    const files = new Map([
      ['vite.config.ts', "import './scripts/config-plugin'; import './src/editor'; import 'vite';"],
      ['scripts/config-plugin.ts', "import './config-helper.mjs';"],
      ['scripts/config-helper.mjs', "import './config-plugin';"],
      ['scripts/unrelated.ts', ''],
      ['scripts/generalImageWorker/marketplaceCutout.py', ''],
    ]);
    const check = (list: unknown) => findEditorSourceListProblems(list, (path: string) => files.get(path)!, (path: string) => files.has(path));
    const listed = ['vite.config.ts', 'scripts/config-plugin.ts', 'scripts/config-helper.mjs'];
    expect(check({ version: 3, extraPaths: listed })).toEqual([]);
    expect(check({ version: 3, extraPaths: [...listed.slice(0, 2), 'public/gone.svg'] })).toEqual([
      expect.stringContaining('add "scripts/config-helper.mjs"'), expect.stringContaining('remove "public/gone.svg"'),
    ]);
    expect(check({ version: 3, extraPaths: [...listed, 'scripts/generalImageWorker/marketplaceCutout.py'] }))
      .toEqual([expect.stringContaining('add "scripts/generalImageWorker/colorMath.py"')]);
    expect(smallEditorSourceList({ version: 2, files: ['vite.config.ts', 'src/editor.ts', 'src/a.testFixture.ts', 'index.html'].map(path => ({ path })) }))
      .toEqual({ version: 3, extraPaths: ['index.html', 'src/a.testFixture.ts', 'vite.config.ts'] });
    files.delete('scripts/config-helper.mjs');
    expect(() => viteConfigScripts((path: string) => files.get(path)!, (path: string) => files.has(path)))
      .toThrow('Missing Vite config import ./config-helper.mjs in scripts/config-plugin.ts');
  });

  it('disables an inherited recipe surface update mode in checks while preserving other environment', () => {
    expect(recipeSurfaceCheckEnvironment({ UPDATE_RECIPE_SURFACE_PIN: '1', PATH: '/bin' }))
      .toEqual({ UPDATE_RECIPE_SURFACE_PIN: '0', PATH: '/bin' });
    expect(recipeSurfaceCheckEnvironment({}).UPDATE_RECIPE_SURFACE_PIN).toBe('0');
    const source = readFileSync('scripts/refresh-pins.mjs', 'utf8');
    expect(source).toContain('src/lib/automation/recipe/recipes.surfacePin.json');
    expect(source).toContain("UPDATE_RECIPE_SURFACE_PIN: '1'");
    expect(source).toContain("showDiff('recipe surface pin'");
  });

  it('forces standalone mode by deleting hosted and agentic flags when building the bundle baseline pin', () => {
    const env = standaloneBuildEnvironment({
      VITE_AGENTIC_BUILD: 'true',
      VITE_HOSTED_ACCESS_ENABLED: 'true',
      VITE_HOSTED_AUTH_UI: 'true',
      GIMPSHOP_BUILD_OUT_DIR: 'dist-agentic',
      PATH: '/bin',
    });
    expect(env).toEqual({
      GIMPSHOP_BUILD_OUT_DIR: 'dist',
      PATH: '/bin',
    });
    expect('VITE_AGENTIC_BUILD' in env).toBe(false);
    expect('VITE_HOSTED_ACCESS_ENABLED' in env).toBe(false);
    expect('VITE_HOSTED_AUTH_UI' in env).toBe(false);
  });

  it('summarizes bundle baseline changes compactly and prunes consumed allowances behind mergeBase', () => {
    const pinned = (entryGzipBytes: number) => JSON.stringify({
      schemaVersion: 2, mode: 'standalone', totals: { entryGzipBytes, bootGzipBytes: 650_000, precacheJsGzipBytes: 1_540_000 },
    });
    expect(formatBundleBaselineDiff(pinned(280_000), pinned(280_000))).toBeNull();
    expect(formatBundleBaselineDiff(pinned(280_000), pinned(285_000)))
      .toBe('bundle baseline pin: updated (standalone)\n  entry: 280.00 kB -> 285.00 kB (+5.00 kB)');

    const oldCommit = '1'.repeat(40);
    const activeCommit = '2'.repeat(40);
    const pruned = pruneConsumedAllowancesDocument(
      {
        schemaVersion: 1,
        allowances: [
          { baseCommit: oldCommit, date: '2026-11-17', group: 'boot', maxGrowthGzipBytes: 25_000, reason: 'Consumed previous boot growth' },
          { baseCommit: activeCommit, date: '2026-11-18', group: 'entry', maxGrowthGzipBytes: 15_000, reason: 'Active current entry growth' },
        ],
      },
      activeCommit,
      sha => sha === oldCommit,
    );
    expect(pruned.pruned).toHaveLength(1);
    expect(pruned.nextDocument.allowances).toEqual([
      expect.objectContaining({ baseCommit: activeCommit, group: 'entry' }),
    ]);
  });

  it('refuses to run under a non-qualified Node version when the pinned Node is unavailable', () => {
    const altNode = '/opt/homebrew/bin/node';
    if (!existsSync(altNode)) return;
    const emptyHome = mkdtempSync(resolve(tmpdir(), 'pins-node-'));
    try {
      const result = spawnSync(altNode, ['scripts/refresh-pins.mjs', '--check'], {
        cwd: process.cwd(),
        encoding: 'utf8',
        env: { ...process.env, HOME: emptyHome, PATH: '/opt/homebrew/bin:/usr/bin:/bin', GATE_NODE_REEXECED: '' },
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('requires Node v24.20.0');
      expect(result.stderr).toContain('npx -y node@24.20.0 -v');
    } finally {
      rmSync(emptyHome, { recursive: true, force: true });
    }
  });

  it('selects pin groups so a landing can regenerate the cheap generated files before its tests', () => {
    expect(parsePinsArgs([])).toEqual({ check: false, groups: ['generated', 'heavy'], reuseDist: null });
    expect(parsePinsArgs(['--check'])).toEqual({ check: true, groups: ['generated', 'heavy'], reuseDist: null });
    expect(parsePinsArgs(['--only', 'generated'])).toEqual({ check: false, groups: ['generated'], reuseDist: null });
    expect(parsePinsArgs(['--only=heavy', '--check'])).toEqual({ check: true, groups: ['heavy'], reuseDist: null });
    expect(parsePinsArgs(['--reuse-dist', 'dist'])).toEqual({ check: false, groups: ['generated', 'heavy'], reuseDist: 'dist' });
    expect(parsePinsArgs(['--reuse-dist=dist', '--only', 'heavy']).reuseDist).toBe('dist');
    expect(() => parsePinsArgs(['--reuse-dist'])).toThrow('Usage');
    expect(() => parsePinsArgs(['--reuse-dist', '--check'])).toThrow('Usage');
    expect(() => parsePinsArgs(['--only'])).toThrow('Usage');
    expect(() => parsePinsArgs(['--only', 'cheap'])).toThrow('Usage');
    expect(() => parsePinsArgs(['--force'])).toThrow('Usage');
    expect(PIN_GROUPS.generated).toEqual([
      'src/lib/automation/recipe/recipes.surfacePin.json',
      'docs/generated/gimpshop-automation-tools.json',
      'docs/generated/mcp-tool-catalog.json',
      'automation-agent-kit/',
    ]);
    expect(PIN_GROUPS.heavy).toEqual([
      'scripts/vite.config.chunk-policy.test.ts',
      'scripts/featureProjects/workingSet/editor-source.json',
      'scripts/bundle-baseline.json',
      'scripts/bundle-growth-allowances.json',
    ]);
  });

});

describe('reusing the gate build for the bundle baseline', () => {
  it('reuses only a stamped dist of the same inputs, environment and bytes', () => {
    const root = mkdtempSync(resolve(tmpdir(), 'pins-reuse-'));
    try {
      for (const [path, text] of [['src/main.ts', 'export {};'], ['index.html', '<html></html>'], ['scripts/config-helper.ts', 'export const a = 1;'], ['dist/index.html', 'built'], ['dist/assets/a.js', 'js']]) {
        mkdirSync(resolve(root, path, '..'), { recursive: true });
        writeFileSync(resolve(root, path), text);
      }
      const standalone = standaloneBuildEnvironment({ PATH: '/bin', VITE_AGENTIC_BUILD: 'true' });
      const configScripts = ['scripts/config-helper.ts'];
      expect(distReuseRefusal(root, 'dist', standalone, configScripts)).toBe('no gate build stamp');
      // The gate builds with an unset output folder and no agentic flag: the same build as the standalone refresh.
      const gateEnv = buildEnvironment({ PATH: '/bin', GIMPSHOP_LANDER: '1' });
      writeBuildStamp(root, { inputs: buildInputDigest(root, configScripts), dist: 'dist', env: gateEnv });
      expect(existsSync(resolve(root, BUILD_STAMP))).toBe(true);
      expect(distReuseRefusal(root, 'dist', standalone, configScripts)).toBeNull();
      expect(distReuseRefusal(root, 'other', standalone, configScripts)).toContain('not other');
      expect(distReuseRefusal(root, 'dist', { ...standalone, VITE_HOSTED_ACCESS_ENABLED: 'true' }, configScripts)).toBe('build environment differs');
      writeFileSync(resolve(root, 'scripts/config-helper.ts'), 'export const a = 2;');
      expect(distReuseRefusal(root, 'dist', standalone, configScripts)).toBe('build inputs changed since the gate build');
      writeFileSync(resolve(root, 'scripts/config-helper.ts'), 'export const a = 1;');
      writeFileSync(resolve(root, 'dist/assets/a.js'), 'rewritten');
      expect(distReuseRefusal(root, 'dist', standalone, configScripts)).toBe('dist changed since the gate build');
      writeFileSync(resolve(root, 'dist/assets/a.js'), 'js');
      writeFileSync(resolve(root, 'src/new.ts'), 'export {};');
      expect(distReuseRefusal(root, 'dist', standalone, configScripts)).toBe('build inputs changed since the gate build');
      rmSync(resolve(root, 'src/new.ts'));
      expect(distReuseRefusal(root, 'dist', standalone, configScripts)).toBeNull();
      for (const input of ['tailwind.config.js', 'postcss.config.js', 'native/heal-wasm/heal.wasm']) {
        mkdirSync(resolve(root, input, '..'), { recursive: true });
        writeFileSync(resolve(root, input), 'changed');
        expect(distReuseRefusal(root, 'dist', standalone, configScripts), input).toBe('build inputs changed since the gate build');
        rmSync(resolve(root, input));
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
