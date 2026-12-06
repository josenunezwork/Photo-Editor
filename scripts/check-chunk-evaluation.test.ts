import { describe, expect, it } from 'vitest';
import {
  chunkEvaluationConcurrency,
  chunkEvaluationOrders,
  editorCoreImportCycle,
  evaluateChunkOrders,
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
  it('defaults to min(6, max(2, floor(cpus / 3))) when no override is set', () => {
    expect(chunkEvaluationConcurrency(undefined, 1)).toBe(2);
    expect(chunkEvaluationConcurrency(undefined, 4)).toBe(2);
    expect(chunkEvaluationConcurrency(undefined, 6)).toBe(2);
    expect(chunkEvaluationConcurrency(undefined, 9)).toBe(3);
    expect(chunkEvaluationConcurrency(undefined, 14)).toBe(4);
    expect(chunkEvaluationConcurrency(undefined, 18)).toBe(6);
    expect(chunkEvaluationConcurrency(undefined, 32)).toBe(6);
    expect(chunkEvaluationConcurrency('   ', 12)).toBe(4);
  });

  it('honors a positive integer override and rejects invalid values', () => {
    expect(chunkEvaluationConcurrency('1', 18)).toBe(1);
    expect(chunkEvaluationConcurrency(' 8 ', 4)).toBe(8);
    for (const invalid of ['0', '-2', '2.5', 'abc', '1e2']) {
      expect(() => chunkEvaluationConcurrency(invalid, 12)).toThrow('CHUNK_EVAL_CONCURRENCY');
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
