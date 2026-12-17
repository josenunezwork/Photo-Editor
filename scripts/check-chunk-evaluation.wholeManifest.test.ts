import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import {
  chunkName,
  EVALUATION_SAFE_IMPORT_CYCLES,
  isEvaluationSafeCycle,
  parseChunkEvaluationArgs,
  runChunkEvaluationCli,
  wholeManifestImportCycles,
} from './check-chunk-evaluation';

const core = 'assets/editor-core-a.js';

/** The shape of the folderConflictWriter TDZ: two chunks that read each other, neither of them editor-core. */
const batchCycle: Manifest = {
  'index.html': { file: 'assets/index-a.js', isEntry: true, imports: ['core'], dynamicImports: ['review'] },
  core: { file: core },
  review: { file: 'assets/batch-export-review-a.js', isDynamicEntry: true, imports: ['core', 'presets'] },
  presets: { file: 'assets/folderConflictWriter-a.js', imports: ['review'] },
};
const acyclic: Manifest = {
  'index.html': { file: 'assets/index-a.js', isEntry: true, imports: ['core'], dynamicImports: ['review'] },
  core: { file: core },
  review: { file: 'assets/batch-export-review-a.js', isDynamicEntry: true, imports: ['core', 'presets'] },
  presets: { file: 'assets/folderConflictWriter-a.js', imports: ['core'], dynamicImports: ['review'] },
};
const editorCoreCycle: Manifest = {
  core: { file: core, imports: ['shell'] },
  shell: { file: 'assets/shell-a.js', imports: ['core'] },
};

const dists: string[] = [];
function writeManifest(manifest: Manifest): string {
  const dist = mkdtempSync(join(tmpdir(), 'chunk-eval-whole-'));
  mkdirSync(join(dist, '.vite'));
  writeFileSync(join(dist, '.vite', 'manifest.json'), JSON.stringify(manifest));
  dists.push(dist);
  return dist;
}
afterEach(() => { for (const dist of dists.splice(0)) rmSync(dist, { recursive: true, force: true }); });

async function run(argv: string[], allowList: readonly (readonly string[])[] = []): Promise<{ code: number; out: string; fullRuns: number }> {
  let fullRuns = 0;
  const lines: string[] = [];
  const code = await runChunkEvaluationCli(argv, {}, { full: async () => { fullRuns++; }, log: line => { lines.push(line); } }, allowList);
  return { code, out: lines.join('\n'), fullRuns };
}

describe('wholeManifestImportCycles', () => {
  it('finds a static cycle that never touches editor-core', () => {
    expect(wholeManifestImportCycles(batchCycle)).toEqual([
      ['assets/batch-export-review-a.js', 'assets/folderConflictWriter-a.js', 'assets/batch-export-review-a.js'],
    ]);
  });

  it('ignores dynamic returns and reports nothing on an acyclic manifest', () => {
    expect(wholeManifestImportCycles(acyclic)).toEqual([]);
  });

  it('reports each component once, as a closed path from its first file, in a stable order', () => {
    const manifest: Manifest = {
      a: { file: 'assets/c.js', imports: ['b'] },
      b: { file: 'assets/b.js', imports: ['c', 'x'] },
      c: { file: 'assets/a.js', imports: ['a'] },
      x: { file: 'assets/x.js', imports: ['y', 'missing'] },
      y: { file: 'assets/y.js', imports: ['x'] },
      z: { file: 'assets/z.js', imports: ['z'] },
    };
    expect(wholeManifestImportCycles(manifest)).toEqual([
      ['assets/a.js', 'assets/c.js', 'assets/b.js', 'assets/a.js'],
      ['assets/x.js', 'assets/y.js', 'assets/x.js'],
    ]);
  });

  it('includes the editor-core cycle the static-only mode already catches', () => {
    expect(wholeManifestImportCycles(editorCoreCycle)).toEqual([[core, 'assets/shell-a.js', core]]);
  });
});

describe('--whole-manifest', () => {
  it('parses as a static mode that reads GIMPSHOP_BUILD_OUT_DIR, and leaves the old modes without the field', () => {
    expect(parseChunkEvaluationArgs(['--whole-manifest'], { GIMPSHOP_BUILD_OUT_DIR: 'dist-x' })).toEqual({ staticOnly: true, wholeManifest: true, dist: resolve('dist-x') });
    expect(parseChunkEvaluationArgs(['--whole-manifest', '--static-only', 'dist-y'], {})).toEqual({ staticOnly: true, wholeManifest: true, dist: resolve('dist-y') });
    expect(parseChunkEvaluationArgs(['--static-only'], {})).not.toHaveProperty('wholeManifest');
    expect(parseChunkEvaluationArgs([], {})).not.toHaveProperty('wholeManifest');
  });

  it('closes the gap: a cycle away from editor-core fails the new mode and passes --static-only', async () => {
    const dist = writeManifest(batchCycle);
    const whole = await run(['--whole-manifest', dist]);
    expect(whole.code).toBe(1);
    expect(whole.out).toContain('assets/batch-export-review-a.js → assets/folderConflictWriter-a.js → assets/batch-export-review-a.js');
    expect(whole.fullRuns).toBe(0);
    const old = await run(['--static-only', dist]);
    expect(old.code).toBe(0);
  });

  it('keeps the old verdicts on the acyclic and editor-core fixtures, and never starts the browser', async () => {
    const clean = writeManifest(acyclic);
    const cyclic = writeManifest(editorCoreCycle);
    const verdicts = await Promise.all([
      run(['--whole-manifest', clean]), run(['--static-only', clean]),
      run(['--whole-manifest', cyclic]), run(['--static-only', cyclic]),
    ]);
    expect(verdicts.map(verdict => verdict.code)).toEqual([0, 0, 1, 1]);
    expect(verdicts[0]!.out).toContain('no static import cycle across 4 chunks');
    expect(verdicts[2]!.out).toContain(`${core} → assets/shell-a.js → ${core}`);
    expect(verdicts.every(verdict => verdict.fullRuns === 0)).toBe(true);
    // The full mode still runs only the browser check.
    const full = await run([clean]);
    expect([full.code, full.fullRuns]).toEqual([0, 1]);
  });

  it('does not need an editor-core chunk, unlike --static-only', async () => {
    const dist = writeManifest({ 'index.html': { file: 'assets/index-a.js', isEntry: true } });
    expect((await run(['--whole-manifest', dist])).code).toBe(0);
    await expect(run(['--static-only', dist])).rejects.toThrow('editor-core');
  });
});

describe('evaluation-safe allow-list', () => {
  it('names chunks without directory or content hash', () => {
    expect(chunkName('agent-lazy/agent-ask-draft-CXAOMYzU.js')).toBe('agent-ask-draft');
    expect(chunkName('assets/worker-codec-core-DI-8KBXR.js')).toBe('worker-codec-core');
    expect(chunkName('assets/x.js')).toBe('x');
  });

  it('matches an exact set of chunk names, and fails again when the component grows', () => {
    const list = [['agent-ask-draft', 'agent-run']];
    expect(isEvaluationSafeCycle(['agent-lazy/agent-run-XVSZzc8y.js', 'agent-lazy/agent-ask-draft-CXAOMYzU.js', 'agent-lazy/agent-run-XVSZzc8y.js'], list)).toBe(true);
    expect(isEvaluationSafeCycle(['agent-lazy/agent-run-XVSZzc8y.js', 'assets/other-AAAAAAAA.js', 'agent-lazy/agent-ask-draft-CXAOMYzU.js', 'agent-lazy/agent-run-XVSZzc8y.js'], list)).toBe(false);
  });

  it('never allows the folderConflictWriter / batch-export-review cycle', async () => {
    expect(EVALUATION_SAFE_IMPORT_CYCLES.some(entry => entry.includes('batch-export-review') || entry.includes('folderConflictWriter'))).toBe(false);
    const dist = writeManifest({
      review: { file: 'batch-export-review-lazy/batch-export-review-DMfKbC5h.js', imports: ['writer'] },
      writer: { file: 'assets/folderConflictWriter-DUGAP80O.js', imports: ['review'] },
      decode: { file: 'assets/decodeWorkerClient-CXAOMYzU.js', imports: ['open'] },
      open: { file: 'assets/image-open-XVSZzc8y.js', imports: ['decode'] },
    });
    const verdict = await run(['--whole-manifest', dist], EVALUATION_SAFE_IMPORT_CYCLES);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toContain('Static import cycles across the manifest (1):');
    expect(verdict.out).toContain('folderConflictWriter-DUGAP80O.js');
    expect(verdict.out).not.toContain('image-open');
  });

  // Ask's draft, project and provider chunks import Ask's shared rules from agent-leaf, so no cycle through agent-run
  // is expected in any build.
  it.each(['agent-ask-draft', 'agent-project', 'agent-provider', 'agent-leaf'])('fails when %s and agent-run import each other', async name => {
    const dist = writeManifest({
      satellite: { file: `agent-lazy/${name}-CXAOMYzU.js`, imports: ['run'] },
      run: { file: 'agent-lazy/agent-run-XVSZzc8y.js', imports: ['satellite'] },
    });
    const verdict = await run(['--whole-manifest', dist], EVALUATION_SAFE_IMPORT_CYCLES);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toContain(`${name}-CXAOMYzU.js`);
  });

  // 2026-12-12 desktop build: History crashed with a TDZ in agent-image-task. Its cycle with agent-run shared one
  // component with an allow-listed pair, and only the shortest path was compared to the list.
  it('fails when an allow-listed pair shares its component with a third chunk', async () => {
    const dist = writeManifest({
      engine: { file: 'project-method-lazy/project-method-engine-CXAOMYzU.js', imports: ['task'] },
      task: { file: 'agent-lazy/agent-image-task-DUEZAkSI.js', imports: ['engine', 'run'] },
      run: { file: 'agent-lazy/agent-run-XVSZzc8y.js', imports: ['task'] },
    });
    const verdict = await run(['--whole-manifest', dist], EVALUATION_SAFE_IMPORT_CYCLES);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toContain('agent-image-task-DUEZAkSI.js');
  });
});
