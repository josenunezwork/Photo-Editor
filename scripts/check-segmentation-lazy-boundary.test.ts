import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateSegmentationLazyArtifact } from './check-segmentation-lazy-boundary';

const fixtures: string[] = [];

function artifact(): string {
  const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-segmentation-boundary-'));
  fixtures.push(dist);
  mkdirSync(resolve(dist, 'assets'));
  mkdirSync(resolve(dist, 'segmentation-lazy'));
  writeFileSync(resolve(dist, 'index.html'), '<script type="module" src="./assets/index.js"></script>');
  writeFileSync(resolve(dist, 'precache-manifest.json'), JSON.stringify(['./assets/index.js']));
  for (const [file, sources] of Object.entries({
    'local-segmentation-test.js': [
      '../../src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx',
      '../../src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx',
      '../../src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts',
      '../../src/ui/automation/localRegion/LocalSegmentationMaskPanel.tsx',
      '../../src/lib/automation/spatial/localSegmentation.ts',
    ],
    'litert-runtime-test.js': ['../../node_modules/@litertjs/core/index.js'],
  })) {
    writeFileSync(resolve(dist, 'segmentation-lazy', file), 'export {};');
    writeFileSync(resolve(dist, 'segmentation-lazy', `${file}.map`), JSON.stringify({ sources }));
  }
  return dist;
}

afterEach(() => {
  while (fixtures.length > 0) rmSync(fixtures.pop()!, { force: true, recursive: true });
});

describe('segmentation built artifact evaluator', () => {
  it('requires reviewed chunks to remain out of modulepreload and install precache', () => {
    expect(evaluateSegmentationLazyArtifact(artifact())).toEqual([]);
  });

  it('rejects an install-precache regression', () => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'precache-manifest.json'), JSON.stringify(['./segmentation-lazy/local-segmentation-test.js']));
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([
      'Segmentation lazy boundary: standalone precache warms a first-use segmentation chunk',
    ]);
  });

  it('rejects a segmentation implementation leaking into normal assets', () => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'assets', 'future-local-segmentation-test.js'), 'export {};');
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([
      'Segmentation lazy boundary: implementation remains under assets/: future-local-segmentation-test.js',
    ]);
  });

  it('rejects unreviewed lazy and normal-asset sourcemap sources', () => {
    const dist = artifact();
    const lazyMap = resolve(dist, 'segmentation-lazy', 'local-segmentation-test.js.map');
    writeFileSync(lazyMap, JSON.stringify({ sources: [
      '../../src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx',
      '../../src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx',
      '../../src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts',
      '../../src/ui/automation/localRegion/LocalSegmentationMaskPanel.tsx',
      '../../src/lib/automation/spatial/localSegmentation.ts',
      '../../src/ui/panels/UnrelatedPanel.tsx',
    ] }));
    writeFileSync(resolve(dist, 'assets', 'ordinary-test.js.map'), JSON.stringify({
      sources: ['../../src/lib/automation/spatial/localSegmentationFuture.ts'],
    }));
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([
      'Segmentation lazy boundary: local-segmentation-test.js contains unreviewed source ../../src/ui/panels/UnrelatedPanel.tsx',
      'Segmentation lazy boundary: normal asset sourcemap reaches local segmentation implementation: ordinary-test.js.map',
    ]);
  });
});
