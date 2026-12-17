import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  chunkEvaluationConcurrency,
  chunkEvaluationOrders,
  editorCoreImportCycle,
  evaluateChunkOrders,
  parseChunkEvaluationArgs,
  runChunkEvaluationCli,
  staticEditorCoreImportCycle,
  type ChunkEvaluationOrder,
} from './check-chunk-evaluation';

describe('editorCoreImportCycle', () => {
  const core = 'assets/editor-core-test.js';
  const shell = 'assets/firstRunEmptyCopy-test.js';

  it('reports the static shell cycle that can interrupt editor initialization', () => {
    expect(editorCoreImportCycle({
      core: { file: core, imports: ['shell'] },
      shell: { file: shell, imports: ['core'] },
    })).toEqual([core, shell, core]);
  });

  it('finds a return through intervening chunks even when their names change', () => {
    expect(editorCoreImportCycle({
      core: { file: core, imports: ['shared', 'shell'] },
      shared: { file: 'assets/shared-test.js' },
      shell: { file: 'assets/renamed-test.js', imports: ['shared', 'adapter'] },
      adapter: { file: 'assets/adapter-test.js', imports: ['core'] },
    })).toEqual([core, 'assets/renamed-test.js', 'assets/adapter-test.js', core]);
  });

  it('allows a dynamic return and leaves other cycles to the evaluation probes', () => {
    expect(editorCoreImportCycle({
      core: { file: core, imports: ['shell'] },
      shell: { file: shell, imports: ['shared'], dynamicImports: ['core'] },
      shared: { file: 'assets/shared-test.js', imports: ['shell'] },
    })).toBeUndefined();
  });
});

describe('chunkEvaluationOrders', () => {
  it('evaluates every emitted application chunk first and after boot, without warming cycles', () => {
    expect(chunkEvaluationOrders({
      'index.html': { file: 'assets/index.js', isEntry: true },
      'ask.tsx': { file: 'agent-lazy/ask.js', isDynamicEntry: true },
      '_shared': { file: 'assets/shared.js' },
      'alias.tsx': { file: 'agent-lazy/ask.js' },
      'style.css': { file: 'assets/style.css' },
    })).toEqual([
      { label: 'cold agent-lazy/ask.js', files: ['agent-lazy/ask.js'] },
      { label: 'entry then agent-lazy/ask.js', files: ['assets/index.js', 'agent-lazy/ask.js'] },
      { label: 'cold assets/index.js', files: ['assets/index.js'] },
      { label: 'cold assets/shared.js', files: ['assets/shared.js'] },
      { label: 'entry then assets/shared.js', files: ['assets/index.js', 'assets/shared.js'] },
    ]);
  });

  it('evaluates worker entries in worker scope while retaining the one application entry rule', () => {
    expect(chunkEvaluationOrders({
      app: { file: 'assets/index.js', isEntry: true },
      worker: { file: 'worker-lazy/codec-worker-export.js', isEntry: true },
    })).toEqual([
      { label: 'cold assets/index.js', files: ['assets/index.js'] },
      { label: 'worker worker-lazy/codec-worker-export.js', files: ['worker-lazy/codec-worker-export.js'], worker: true },
    ]);
  });

  it('refuses an empty or ambiguous inventory instead of passing without testing the app', () => {
    expect(() => chunkEvaluationOrders({})).toThrow('production manifest');
    expect(() => chunkEvaluationOrders({ a: { file: 'a.js', isEntry: true }, b: { file: 'b.js', isEntry: true } })).toThrow('production manifest');
  });
});

describe('chunkEvaluationConcurrency', () => {
  it('is serial when no override is set', () => {
    expect(chunkEvaluationConcurrency(undefined)).toBe(1);
    expect(chunkEvaluationConcurrency('   ')).toBe(1);
  });

  it('honors a positive integer override and rejects invalid values', () => {
    expect(chunkEvaluationConcurrency('1')).toBe(1);
    expect(chunkEvaluationConcurrency(' 8 ')).toBe(8);
    for (const invalid of ['0', '-2', '2.5', 'abc', '1e2']) {
      expect(() => chunkEvaluationConcurrency(invalid)).toThrow('CHUNK_EVAL_CONCURRENCY');
    }
  });
});

describe('evaluateChunkOrders', () => {
  const makeOrders = (count: number): ChunkEvaluationOrder[] =>
    Array.from({ length: count }, (_, index) => ({
      label: `cold assets/chunk-${String(index)}.js`,
      files: [`assets/chunk-${String(index)}.js`],
    }));

  it('bounds concurrent evaluations to the configured pool size and visits every order once', async () => {
    const orders = makeOrders(10);
    let active = 0;
    let peakActive = 0;
    const seen: string[] = [];

    const failures = await evaluateChunkOrders(orders, async (order) => {
      active++;
      peakActive = Math.max(peakActive, active);
      seen.push(order.label);
      await new Promise<void>(resolve => setTimeout(resolve, 10));
      active--;
      return [];
    }, 3);

    expect(failures).toEqual([]);
    expect(peakActive).toBe(3);
    expect(seen.sort()).toEqual(orders.map(order => order.label).sort());
  });

  it('reports failures in deterministic input order even when later probes finish first', async () => {
    const orders = makeOrders(5);
    const completionOrder: string[] = [];
    const delaysMs = [60, 45, 30, 15, 0];

    const failures = await evaluateChunkOrders(orders, async (order) => {
      const index = Number(/chunk-(\d+)/u.exec(order.label)?.[1]);
      await new Promise<void>(resolve => setTimeout(resolve, delaysMs[index]));
      completionOrder.push(order.label);
      if (index === 0) return ['ReferenceError: alpha', 'ReferenceError: alpha', 'TypeError: beta'];
      if (index === 2) throw new Error('boom-2');
      if (index === 4) return ['SyntaxError: gamma'];
      return [];
    }, 5);

    expect(completionOrder[0]).toBe(orders[4]!.label);
    expect(completionOrder[completionOrder.length - 1]).toBe(orders[0]!.label);
    expect(failures).toEqual([
      'cold assets/chunk-0.js: ReferenceError: alpha',
      'cold assets/chunk-0.js: TypeError: beta',
      'cold assets/chunk-2.js: Error: boom-2',
      'cold assets/chunk-4.js: SyntaxError: gamma',
    ]);
  });

  it('handles an empty order list and rejects non-positive concurrency', async () => {
    let calls = 0;
    expect(await evaluateChunkOrders([], async () => { calls++; return []; }, 4)).toEqual([]);
    expect(calls).toBe(0);
    await expect(evaluateChunkOrders(makeOrders(1), async () => [], 0)).rejects.toThrow('concurrency');
    await expect(evaluateChunkOrders(makeOrders(1), async () => [], -1)).rejects.toThrow('concurrency');
    await expect(evaluateChunkOrders(makeOrders(1), async () => [], 1.5)).rejects.toThrow('concurrency');
  });
});

describe('parseChunkEvaluationArgs', () => {
  it('keeps the full mode and its dist resolution when no flag is given', () => {
    expect(parseChunkEvaluationArgs([], {})).toEqual({ staticOnly: false, dist: resolve('dist') });
    expect(parseChunkEvaluationArgs(['dist-agentic'], {})).toEqual({ staticOnly: false, dist: resolve('dist-agentic') });
    // Full mode never read GIMPSHOP_BUILD_OUT_DIR; it stays that way.
    expect(parseChunkEvaluationArgs([], { GIMPSHOP_BUILD_OUT_DIR: 'dist-x' })).toEqual({ staticOnly: false, dist: resolve('dist') });
  });

  it('turns on the static-only mode, with the positional dist, then GIMPSHOP_BUILD_OUT_DIR, then dist', () => {
    expect(parseChunkEvaluationArgs(['--static-only'], {})).toEqual({ staticOnly: true, dist: resolve('dist') });
    expect(parseChunkEvaluationArgs(['--static-only'], { GIMPSHOP_BUILD_OUT_DIR: 'dist-x' })).toEqual({ staticOnly: true, dist: resolve('dist-x') });
    expect(parseChunkEvaluationArgs(['dist-y', '--static-only'], { GIMPSHOP_BUILD_OUT_DIR: 'dist-x' })).toEqual({ staticOnly: true, dist: resolve('dist-y') });
  });

  it('rejects unknown flags and a second positional instead of guessing', () => {
    expect(() => parseChunkEvaluationArgs(['--static'], {})).toThrow('Unknown option');
    expect(() => parseChunkEvaluationArgs(['a', 'b'], {})).toThrow('one dist');
  });
});

describe('staticEditorCoreImportCycle', () => {
  const writeManifest = (manifest: unknown): string => {
    const dist = mkdtempSync(join(tmpdir(), 'chunk-eval-static-'));
    mkdirSync(join(dist, '.vite'));
    writeFileSync(join(dist, '.vite', 'manifest.json'), JSON.stringify(manifest));
    return dist;
  };

  it('reports the static cycle from a manifest on disk', () => {
    const dist = writeManifest({
      core: { file: 'assets/editor-core-a.js', imports: ['shell'] },
      shell: { file: 'assets/shell-a.js', imports: ['core'] },
    });
    try {
      expect(staticEditorCoreImportCycle(dist)).toEqual(['assets/editor-core-a.js', 'assets/shell-a.js', 'assets/editor-core-a.js']);
    } finally { rmSync(dist, { recursive: true, force: true }); }
  });

  it('returns undefined when the manifest has no cycle', () => {
    const dist = writeManifest({
      core: { file: 'assets/editor-core-a.js', imports: ['shell'] },
      shell: { file: 'assets/shell-a.js', dynamicImports: ['core'] },
    });
    try {
      expect(staticEditorCoreImportCycle(dist)).toBeUndefined();
    } finally { rmSync(dist, { recursive: true, force: true }); }
  });
});

describe('runChunkEvaluationCli', () => {
  const writeManifest = (manifest: unknown): string => {
    const dist = mkdtempSync(join(tmpdir(), 'chunk-eval-cli-'));
    mkdirSync(join(dist, '.vite'));
    writeFileSync(join(dist, '.vite', 'manifest.json'), JSON.stringify(manifest));
    return dist;
  };

  it('static-only exits 1 with the cycle printed, 0 without, and never starts the browser check', async () => {
    const cyclic = writeManifest({
      core: { file: 'assets/editor-core-a.js', imports: ['shell'] },
      shell: { file: 'assets/shell-a.js', imports: ['core'] },
    });
    const clean = writeManifest({ core: { file: 'assets/editor-core-a.js' } });
    try {
      let fullRuns = 0;
      const lines: string[] = [];
      const deps = { full: async () => { fullRuns++; }, log: (line: string) => { lines.push(line); } };
      expect(await runChunkEvaluationCli(['--static-only', cyclic], {}, deps)).toBe(1);
      expect(lines.join('\n')).toContain('assets/editor-core-a.js → assets/shell-a.js → assets/editor-core-a.js');
      expect(await runChunkEvaluationCli(['--static-only'], { GIMPSHOP_BUILD_OUT_DIR: clean }, deps)).toBe(0);
      expect(fullRuns).toBe(0);
      expect(await runChunkEvaluationCli([clean], {}, deps)).toBe(0);
      expect(fullRuns).toBe(1);
    } finally {
      rmSync(cyclic, { recursive: true, force: true });
      rmSync(clean, { recursive: true, force: true });
    }
  });
});
