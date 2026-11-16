import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateSegmentationLazyArtifact } from './check-segmentation-lazy-boundary';
import { buildCspMetaValue } from '@/lib/security/cspPolicy';

const fixtures: string[] = [];

/*
 * The reviewed membership of the `local-segmentation` chunk, exactly as the
 * evaluator's own `LOCAL_SEGMENTATION_SOURCES` and the `match: 'exact'` pins in
 * `vite.config.ts` require it. The three CircleIt modules are CR7c Cut 2's
 * additions to that existing root.
 *
 * ONE LIST, SHARED BY EVERY CASE. The happy path proves the evaluator is
 * satisfied by a complete chunk, and each negative case adds its single
 * intended violation to this same list — so a fixture can never fall behind the
 * reviewed set and drown one case's real finding in "is missing" noise.
 */
const REVIEWED_LOCAL_SEGMENTATION_SOURCES = [
  '../../src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx',
  '../../src/ui/canvas/segmentation-lazy/subjectSelectionCanvas.ts',
  '../../src/ui/canvas/segmentation-lazy/subjectCutoutIdle.ts',
  '../../src/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient.ts',
  '../../src/lib/selection/subjectSelection.ts',
  '../../src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts',
  '../../src/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation.ts',
  '../../src/lib/automation/agent/creativePartner/regions/subjectCutoutGrid.ts',
  '../../src/lib/automation/agent/creativePartner/regions/faceRegionMask.ts',
  '../../src/lib/selection/subjectMask.ts',
  '../../src/lib/selection/subjectPhotoKey.ts',
  '../../src/ui/projects/marketplace-batch-lazy/subjectCutout.ts',
  '../../src/ui/projects/marketplace-batch-lazy/subjectCutoutLocal.ts',
  '../../src/lib/marketplace/plainBackgroundCutout.ts',
  '../../src/lib/marketplace/morphology.ts',
  '../../src/lib/marketplace/cutoutDetails.ts',
  '../../src/lib/marketplace/maskSanity.ts',
  '../../src/lib/selection/subjectMattePreparation.ts',
  '../../src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx',
  '../../src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts',
  '../../src/ui/automation/agentRun/autopilot/regions/LocalSegmentationMaskPanel.tsx',
  '../../src/lib/automation/spatial/localSegmentation.ts',
  '../../src/ui/canvas/segmentation-lazy/CircleItCandidateHost.tsx',
  '../../src/ui/canvas/segmentation-lazy/circleItCandidateModel.ts',
  '../../src/ui/canvas/segmentation-lazy/circleItCopy.ts',
] as const;

function artifact(): string {
  const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-segmentation-boundary-'));
  fixtures.push(dist);
  mkdirSync(resolve(dist, 'assets'));
  mkdirSync(resolve(dist, 'segmentation-lazy'));
  writeFileSync(resolve(dist, 'index.html'), '<script type="module" src="./assets/index.js"></script>');
  writeFileSync(resolve(dist, 'precache-manifest.json'), JSON.stringify(['./assets/index.js']));
  for (const [file, sources] of Object.entries({
    'local-segmentation-test.js': [...REVIEWED_LOCAL_SEGMENTATION_SOURCES],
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

  it('rejects a static Agent dependency that would couple ordinary selection to Ask initialization', () => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'segmentation-lazy/local-segmentation-test.js'), 'import{worker}from"../agent-lazy/agent-run-test.js";export{worker};');
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual(['Segmentation lazy boundary: local selection statically imports the Agent bundle']);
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
      ...REVIEWED_LOCAL_SEGMENTATION_SOURCES,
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

describe('native SAM artifact scope', () => {
  it.each(['assets', 'agent-lazy', 'segmentation-lazy'])('refuses the Node-only SAM 3.1 protocol in %s', (directory) => {
    const dist = artifact();
    mkdirSync(resolve(dist, directory), { recursive: true });
    writeFileSync(resolve(dist, directory, 'sam31-leak.js.map'), JSON.stringify({ sources: ['../../src/lib/segmentation/sam31Protocol.ts'] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toContainEqual(expect.stringContaining('Node-only SAM 3.1 implementation'));
  });
  it('refuses the SAM 3.1 runner even beside the admitted selection family', () => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'index.html'), `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue('agentic')}" />`);
    writeFileSync(resolve(dist, 'segmentation-lazy/local-segmentation-test.js.map'), JSON.stringify({ sources: [...REVIEWED_LOCAL_SEGMENTATION_SOURCES, ...sam, '../../scripts/generalImageWorker/sam31Runner.ts'] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toContainEqual(expect.stringContaining('Node-only SAM 3.1 implementation'));
  });
  const sam = [
    '../../src/ui/canvas/segmentation-lazy/SamSelectionHost.tsx',
    '../../src/ui/canvas/segmentation-lazy/samSelectionClient.ts',
    '../../src/ui/canvas/segmentation-lazy/samSelectionCopy.ts',
    '../../src/lib/segmentation/samSelectionProtocol.ts',
  ];
  it('admits the complete SAM family only with the emitted agentic policy', () => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'segmentation-lazy/local-segmentation-test.js.map'), JSON.stringify({ sources: [...REVIEWED_LOCAL_SEGMENTATION_SOURCES, ...sam] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toHaveLength(4);
    writeFileSync(resolve(dist, 'index.html'), `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue('agentic')}" />`);
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([]);
    writeFileSync(resolve(dist, 'assets/sam-leak.js.map'), JSON.stringify({ sources: [sam[3]] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([expect.stringContaining('normal asset sourcemap reaches')]);
  });
});
