import { describe, expect, it } from 'vitest';
import { chunkEvaluationOrders, editorCoreImportCycle } from './check-chunk-evaluation';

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
