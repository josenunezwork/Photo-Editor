// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HEAD_SCRIPTS, offlineDecision, offlineDecisionErrors, offlineStem, offlineTier } from './offline-plan';
import { isInstallPrecachedImageDecodeAssetPath, standalonePrecachePaths } from './sw-build';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('offlineStem', () => {
  it('drops only the content hash before the extension', () => {
    expect(offlineStem('worker-lazy/codec-worker-recovery-DIlkcnUF.js')).toBe('worker-lazy/codec-worker-recovery.js');
    expect(offlineStem('./assets/selfie_multiclass_256x256-B2950kLz.tflite')).toBe('assets/selfie_multiclass_256x256.tflite');
    expect(offlineStem('litert-wasm/litert_wasm_internal.wasm')).toBe('litert-wasm/litert_wasm_internal.wasm');
    expect(offlineStem('icon-maskable-512.png')).toBe('icon-maskable-512.png');
  });
});

describe('the decisions the offline fault came from', () => {
  it.each([
    'worker-lazy/codec-worker-recovery-DIlkcnUF.js',
    'worker-lazy/tileEncode.worker-BJz-9smF.js',
    'worker-lazy/codec-worker-export-CC4nxUx0.js',
    'worker-lazy/wandSelect.worker-Dc4fbvp7.js',
    'worker-lazy/maskSelection.worker-DTiZOEU-.js',
    'worker-lazy/wholeLayerFilter.worker-BhUNxguH.js',
    'export-dialog-lazy/export-dialog-Ab12Cd34.js',
    'wand-select-host-lazy/wand-select-host-Ab12Cd34.js',
  ])('installs %s with the app', (path) => {
    expect(offlineTier(path)).toBe('install');
    expect(isInstallPrecachedImageDecodeAssetPath(path)).toBe(true);
  });

  it('puts the recovery, autosave, export, wand and outline workers in the install manifest', () => {
    const workers = ['codec-worker-recovery-DIlkcnUF.js', 'tileEncode.worker-BJz-9smF.js', 'codec-worker-export-CC4nxUx0.js',
      'wandSelect.worker-Dc4fbvp7.js', 'maskSelection.worker-DTiZOEU-.js'];
    const list = JSON.parse(standalonePrecachePaths(['app.js'], [], [], {
      worker: [...workers, 'projectMethodKeep.worker-aHoD8PLt.js', 'selfie_multiclass_256x256-B2950kLz.tflite'],
    })) as string[];
    expect(list).toEqual(['./', './index.html', './assets/app.js', ...workers.map((name) => `./worker-lazy/${name}`).sort()]);
  });

  it('leaves the large models to first use and Ask to the background', () => {
    expect(offlineTier('assets/selfie_multiclass_256x256-B2950kLz.tflite')).toBe('online-once');
    expect(offlineTier('litert-wasm/litert_wasm_internal.wasm')).toBe('online-once');
    expect(offlineTier('agent-lazy/agent-run-DLiAlfIN.js')).toBe('background');
    expect(offlineDecision('worker-lazy/projectThumbnail.worker-BJeQz2Pq.js')?.loses).toBe('project grid thumbnails');
  });
});

describe('offlineDecisionErrors', () => {
  const page = ['index.html', bytes('<script src="./assets/app.js"></script>')] as const;

  it('fails a new worker that nobody decided, and says where to decide it', () => {
    const files = new Map([page, ['assets/app.js', bytes('app')], ['worker-lazy/brandNew.worker-Ab12Cd34.js', bytes('w')]]);
    const errors = offlineDecisionErrors(files, ['./', './index.html', './assets/app.js']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('worker-lazy/brandNew.worker-Ab12Cd34.js has no offline decision');
    expect(errors[0]).toContain('"worker-lazy/brandNew.worker.js" to OFFLINE_DECISIONS in scripts/offline-plan.ts');
  });

  it('fails a new lazy root, a model dropped into assets/, and nothing that is installed or unserved', () => {
    const files = new Map([page, ['assets/app.js', bytes('app')], ['assets/app.js.map', bytes('{}')], ['_headers', bytes('h')],
      ['brand-new-lazy/thing-Ab12Cd34.js', bytes('x')], ['assets/other-Ab12Cd34.tflite', bytes('m')]]);
    expect(offlineDecisionErrors(files, ['./', './index.html', './assets/app.js']).map((error) => error.split(' ')[0]))
      .toEqual(['assets/other-Ab12Cd34.tflite', 'brand-new-lazy/thing-Ab12Cd34.js']);
  });

  it('fails a file decided install that the manifest leaves out', () => {
    const files = new Map([page, ['worker-lazy/codec-worker-recovery-DIlkcnUF.js', bytes('r')]]);
    expect(offlineDecisionErrors(files, ['./', './index.html'])).toEqual([
      expect.stringContaining('decided install (crash recovery: autosave and restore) but the install manifest leaves it out'),
    ]);
  });

  it('installs every blocking head script, so an offline start has its saved theme', () => {
    const list = JSON.parse(standalonePrecachePaths(['app.js'], [], [], { headScripts: HEAD_SCRIPTS })) as string[];
    for (const name of HEAD_SCRIPTS) {
      expect(list).toContain(`./${name}`);
      expect(offlineDecisionErrors(new Map([page, [name, bytes('t')]]), ['./', './index.html'])).toEqual([expect.stringContaining('decided install')]);
    }
  });

  it('fails a file that imports a part that arrives later than itself', () => {
    const files = new Map([page,
      ['worker-lazy/codec-worker-recovery-DIlkcnUF.js', bytes('import"../agent-lazy/agent-leaf-KVRSYvcy.js";import{a}from"../assets/core-Ab12Cd34.js"')],
      ['agent-lazy/agent-leaf-KVRSYvcy.js', bytes('import"../segmentation-lazy/litert-runtime-D4QD9_9k.js"')],
      ['segmentation-lazy/litert-runtime-D4QD9_9k.js', bytes('')],
      ['assets/core-Ab12Cd34.js', bytes('')]]);
    const errors = offlineDecisionErrors(files, ['./', './index.html', './assets/core-Ab12Cd34.js', './worker-lazy/codec-worker-recovery-DIlkcnUF.js']);
    expect(errors).toEqual([
      'agent-lazy/agent-leaf-KVRSYvcy.js (background) cannot start offline: it imports segmentation-lazy/litert-runtime-D4QD9_9k.js, which is online-once. Give segmentation-lazy/litert-runtime.js the same decision or an earlier one.',
      'worker-lazy/codec-worker-recovery-DIlkcnUF.js (install) cannot start offline: it imports agent-lazy/agent-leaf-KVRSYvcy.js, which is background. Give agent-lazy/agent-leaf.js the same decision or an earlier one.',
    ]);
  });
});
