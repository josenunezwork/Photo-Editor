import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateSegmentationLazyArtifact } from './check-segmentation-lazy-boundary';
import { buildCspMetaValue } from '@/lib/security/cspPolicy';

const fixtures: string[] = [];

/*
 * The reviewed membership of the segmentation boundary, exactly as the
 * evaluator's own `LOCAL_SEGMENTATION_SOURCES` and the `match: 'exact'` pins in
 * `vite.config.ts` require it. The object model files join the worker-safe chunk
 * that the shared LiteRT launcher and segmentation entry both use.
 *
 * ONE LIST, SHARED BY EVERY CASE. The happy path proves the evaluator is
 * satisfied by a complete chunk, and each negative case adds its single
 * intended violation to this same list — so a fixture can never fall behind the
 * reviewed set and drown one case's real finding in "is missing" noise.
 */
const REVIEWED_LOCAL_SEGMENTATION_SOURCES = [
  '../../src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx',
  '../../src/ui/canvas/segmentation-lazy/subjectSelectionCanvas.ts',
  '../../src/ui/canvas/segmentation-lazy/subjectOneLayer.ts',
  '../../src/ui/canvas/segmentation-lazy/layerSubject.ts',
  '../../src/ui/canvas/segmentation-lazy/CutoutMendPanel.tsx',
  '../../src/ui/canvas/segmentation-lazy/cutoutMendCopy.ts',
  '../../src/tools/paint/cutoutMend.ts',
  '../../src/tools/paint/cutoutMendEdge.ts',
  '../../src/ui/canvas/segmentation-lazy/photoHeadStart.ts',
  '../../src/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient.ts',
  '../../src/lib/selection/subjectSelection.ts',
  '../../src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts',
  '../../src/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation.ts',
  '../../src/lib/selection/floorShadowMake.ts',
  '../../src/lib/automation/agent/creativePartner/regions/subjectCutoutGrid.ts',
  '../../src/lib/automation/agent/creativePartner/regions/faceRegionMask.ts',
  '../../src/lib/automation/agent/creativePartner/regions/subjectCutoutQuality.ts',
  '../../src/lib/selection/subjectMask.ts',
  '../../src/lib/selection/strandEdge.ts',
  '../../src/lib/selection/softStrands.ts',
  '../../src/lib/selection/subjectPhotoKey.ts',
  '../../src/lib/selection/preparedSubjectLook.ts',
  '../../src/ui/projects/marketplace-batch-lazy/subjectCutout.ts',
  '../../src/ui/projects/marketplace-batch-lazy/subjectCutoutLocal.ts',
  '../../src/lib/marketplace/plainBackgroundCutout.ts',
  '../../src/lib/marketplace/contrastSubjectCutout.ts',
  '../../src/lib/marketplace/busySceneCutout.ts',
  '../../src/lib/marketplace/morphology.ts',
  '../../src/lib/marketplace/cutoutDetails.ts',
  '../../src/lib/marketplace/maskSanity.ts',
  '../../src/lib/marketplace/litBackdropCutout.ts',
  '../../src/lib/selection/subjectMattePreparation.ts',
  '../../src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx',
  '../../src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts',
  '../../src/lib/automation/spatial/localSegmentation.ts',
  '../../src/ui/canvas/segmentation-lazy/CircleItCandidateHost.tsx',
  '../../src/ui/canvas/segmentation-lazy/circleItCandidateModel.ts',
  '../../src/ui/canvas/segmentation-lazy/circleItCopy.ts',
  '../../src/ui/canvas/segmentation-lazy/fadeAroundThing.ts',
  '../../src/lib/fill/softFade.ts',
  '../../src/ui/canvas/segmentation-lazy/thingAtClick.ts',
  '../../src/ui/canvas/segmentation-lazy/thingByFinder.ts',
  '../../src/ui/canvas/segmentation-lazy/thingInRing.ts',
  '../../src/ui/canvas/segmentation-lazy/localObjectEvidence.ts',
  '../../src/ui/canvas/segmentation-lazy/objectSegmentationRuntime.ts',
  '../../src/ui/canvas/segmentation-lazy/objectSegmentationClient.ts',
  '../../src/ui/canvas/segmentation-lazy/createLiteRtWorker.ts',
  '../../src/lib/segmentation/objectSegmentationPort.ts',
  '../../src/lib/segmentation/salientObjectModel.ts',
] as const;

const WORKER_SOURCES = REVIEWED_LOCAL_SEGMENTATION_SOURCES.filter(source => [
  '/subjectCutoutRefinement.ts', '/subjectCutoutGrid.ts', '/faceRegionMask.ts', '/subjectCutoutQuality.ts', '/subjectMask.ts', '/strandEdge.ts', '/softStrands.ts',
  '/subjectCutoutLocal.ts', '/plainBackgroundCutout.ts', '/contrastSubjectCutout.ts', '/busySceneCutout.ts', '/morphology.ts', '/cutoutDetails.ts',
  '/maskSanity.ts', '/litBackdropCutout.ts', '/subjectMattePreparation.ts', '/localSegmentationRuntime.ts', '/localSegmentation.ts',
  '/localObjectEvidence.ts', '/objectSegmentationRuntime.ts', '/objectSegmentationClient.ts', '/createLiteRtWorker.ts',
  '/objectSegmentationPort.ts', '/salientObjectModel.ts',
].some(suffix => source.endsWith(suffix)));
const LOCAL_SOURCES = REVIEWED_LOCAL_SEGMENTATION_SOURCES.filter(source => !WORKER_SOURCES.includes(source));
const WORKER_ONLY_SOURCES = [
  '../../src/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer.ts',
  '../../src/lib/library/photoMeasurementWorker.ts',
  '../../src/ui/projects/marketplace-batch-lazy/pointObjectCutout.ts',
  '../../src/ui/canvas/segmentation-lazy/pointObjectWorkerJob.ts',
  '../../src/ui/automation/agentRun/creative/partner/area/askAreaBrushRaster.ts',
  '../../src/lib/selection/areaMaskFeather.ts',
  '../../src/lib/selection/areaMaskWorkerClient.ts',
  '../../src/lib/selection/contactShadowRoi.ts',
  '../../src/lib/selection/betweenCells.ts',
  '../../src/lib/selection/groundAround.ts',
  '../../src/lib/selection/piecesBeside.ts',
  '../../src/lib/marketplace/pointObjectParts.ts',
  '../../src/lib/automation/generalImage/perceptualBracket.ts',
];

function artifact(): string {
  const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-segmentation-boundary-'));
  fixtures.push(dist);
  mkdirSync(resolve(dist, 'assets'));
  mkdirSync(resolve(dist, 'segmentation-lazy'));
  writeFileSync(resolve(dist, 'index.html'), '<script type="module" src="./assets/index.js"></script>');
  writeFileSync(resolve(dist, 'precache-manifest.json'), JSON.stringify(['./assets/index.js']));
  for (const [file, sources] of Object.entries({
    'local-segmentation-test.js': LOCAL_SOURCES,
    'segmentation-worker-math-test.js': [...WORKER_SOURCES, ...WORKER_ONLY_SOURCES],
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

  it('rejects the object adapter’s old static edge into the saved method and Ask graph', () => {
    const dist = artifact();
    mkdirSync(resolve(dist, 'project-method-lazy'));
    mkdirSync(resolve(dist, 'agent-lazy'));
    writeFileSync(resolve(dist, 'segmentation-lazy/local-segmentation-test.js'), 'export{method}from"../project-method-lazy/project-method-test.js";');
    writeFileSync(resolve(dist, 'project-method-lazy/project-method-test.js'), 'import"../agent-lazy/agent-run-test.js";export const method=0;');
    writeFileSync(resolve(dist, 'agent-lazy/agent-run-test.js'), 'export {};');
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([
      'Segmentation lazy boundary: local selection statically reaches project-method-lazy/project-method-test.js',
    ]);
  });

  it.each([
    'project-method-lazy/project-method-test.js',
    'agent-lazy/agent-run-test.js',
    'agent-brief-lazy/agent-brief-test.js',
    'agent-look-lazy/agent-look-test.js',
    'agent-provider-lazy/agent-provider-test.js',
    'canvas-extension-lazy/canvas-extension-test.js',
    'marketplace-batch-lazy/agent-ask-set-test.js',
    'marketplace-batch-lazy/ask-set-compare-test.js',
  ])('rejects the dependency %s through a shared chunk', (path) => {
    const dist = artifact();
    mkdirSync(resolve(dist, path, '..'), { recursive: true });
    writeFileSync(resolve(dist, path), 'export {};');
    writeFileSync(resolve(dist, 'assets/shared.js'), `import "/${path}";`);
    writeFileSync(resolve(dist, 'segmentation-lazy/local-segmentation-test.js'), 'import "../assets/shared.js";');
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([
      `Segmentation lazy boundary: local selection statically reaches ${path}`,
    ]);
  });

  it.each(['./missing.js', 'missing-package', './', '../../outside.js'])('rejects unresolved static specifier %s', (specifier) => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'segmentation-lazy/local-segmentation-test.js'), 'export * from "../assets/shared.js";');
    writeFileSync(resolve(dist, 'assets/shared.js'), `import "${specifier}";`);
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([
      `Segmentation lazy boundary: local selection has unresolved static import "${specifier}" in assets/shared.js`,
    ]);
  });

  it('allows segmentation to defer Ask through a dynamic import', () => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'segmentation-lazy/local-segmentation-test.js'), `
      export const load = () => import("../agent-lazy/agent-run-test.js");
      export const label = 'import "this is ordinary text"';
    `);
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([]);
  });

  it('requires every numerical source in the worker chunk and refuses moving it into the UI chunk', () => {
    const dist = artifact();
    const missing = WORKER_SOURCES[0]!;
    writeFileSync(resolve(dist, 'segmentation-lazy/segmentation-worker-math-test.js.map'), JSON.stringify({
      sources: [...WORKER_SOURCES.slice(1), ...WORKER_ONLY_SOURCES],
    }));
    writeFileSync(resolve(dist, 'segmentation-lazy/local-segmentation-test.js.map'), JSON.stringify({ sources: [...LOCAL_SOURCES, missing] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([
      `Segmentation lazy boundary: local-segmentation-test.js contains unreviewed source ${missing}`,
      `Segmentation lazy boundary: segmentation-worker-math-test.js is missing ${missing.slice(6)}`,
    ]);
  });

  it('admits Ask’s object selector in the worker chunk only as a complete set', () => {
    const prompt = [
      '../../src/ui/canvas/segmentation-lazy/promptSegmentationClient.ts',
      '../../src/ui/canvas/segmentation-lazy/promptSegmentationRuntime.ts',
      '../../src/ui/canvas/segmentation-lazy/promptSegmentationMath.ts',
      '../../src/lib/segmentation/promptObjectModel.ts',
      '../../src/lib/segmentation/sam2PromptEncode.ts',
      '../../src/lib/segmentation/sam2MaskSelection.ts',
      '../../src/lib/segmentation/sam2ZoomSelection.ts',
      '../../src/lib/segmentation/sam2EdgeRefine.ts',
      '../../src/lib/segmentation/sam2ClickNudge.ts',
      '../../src/ui/canvas/segmentation-lazy/askObjectSelector.ts',
      '../../src/lib/segmentation/photoThings.ts',
    ];
    const write = (sources: string[]) => {
      const dist = artifact();
      writeFileSync(resolve(dist, 'segmentation-lazy/segmentation-worker-math-test.js.map'), JSON.stringify({ sources: [...WORKER_SOURCES, ...WORKER_ONLY_SOURCES, ...sources] }));
      return dist;
    };
    expect(evaluateSegmentationLazyArtifact(write(prompt))).toEqual([]);
    expect(evaluateSegmentationLazyArtifact(write(prompt.slice(1)))).toEqual([
      'Segmentation lazy boundary: segmentation-worker-math-test.js is missing src/ui/canvas/segmentation-lazy/promptSegmentationClient.ts',
    ]);
    expect(evaluateSegmentationLazyArtifact(write([...prompt, '../../src/ui/canvas/segmentation-lazy/promptSegmentationExtra.ts']))).toEqual([
      'Segmentation lazy boundary: segmentation-worker-math-test.js contains unreviewed source ../../src/ui/canvas/segmentation-lazy/promptSegmentationExtra.ts',
    ]);
  });

  it('refuses UI initialization and UI sources in the worker chunk', () => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'segmentation-lazy/segmentation-worker-math-test.js'), 'import{ui}from"./local-segmentation-test.js";export{ui};');
    writeFileSync(resolve(dist, 'segmentation-lazy/segmentation-worker-math-test.js.map'), JSON.stringify({ sources: [...WORKER_SOURCES, ...WORKER_ONLY_SOURCES, LOCAL_SOURCES[0]] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([
      'Segmentation lazy boundary: worker math statically imports UI initialization',
      `Segmentation lazy boundary: segmentation-worker-math-test.js contains unreviewed source ${LOCAL_SOURCES[0]}`,
    ]);
  });

  it('follows neutral shared intermediates to reject transitive UI imports', () => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'segmentation-lazy/segmentation-worker-math-test.js'), 'import{math}from"../assets/shared.js";export{math};');
    writeFileSync(resolve(dist, 'assets/shared.js'), 'export{math}from"./neutral.js";');
    writeFileSync(resolve(dist, 'assets/neutral.js'), 'export const math=0;');
    writeFileSync(resolve(dist, 'assets/neutral.js.map'), JSON.stringify({ sources: ['../../node_modules/react-dom/index.js'] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual(['Segmentation lazy boundary: worker math statically imports UI initialization']);
  });

  it.each(['worker-lazy', 'segmentation-lazy'])('rejects a segmentation worker entry in %s that imports an editor component', directory => {
    const dist = artifact();
    if (directory === 'worker-lazy') mkdirSync(resolve(dist, directory));
    writeFileSync(resolve(dist, directory, 'objectSegmentation.worker-test.js'), 'import "../assets/ui.js";');
    writeFileSync(resolve(dist, 'assets/ui.js'), 'export {};');
    writeFileSync(resolve(dist, 'assets/ui.js.map'), JSON.stringify({ sources: ['../../src/ui/Editor.tsx'] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([
      `Worker module boundary: ${directory}/objectSegmentation.worker-test.js statically imports UI initialization`,
    ]);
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
      ...LOCAL_SOURCES,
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
    writeFileSync(resolve(dist, 'segmentation-lazy/local-segmentation-test.js.map'), JSON.stringify({ sources: [...LOCAL_SOURCES, ...sam, '../../scripts/generalImageWorker/sam31Runner.ts'] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toContainEqual(expect.stringContaining('Node-only SAM 3.1 implementation'));
  });
  const sam = [
    '../../src/ui/canvas/segmentation-lazy/SamSelectionHost.tsx',
    '../../src/ui/canvas/segmentation-lazy/samSelectionClient.ts',
    '../../src/ui/canvas/segmentation-lazy/samSelectionCopy.ts',
    '../../src/lib/segmentation/samSelectionProtocol.ts',
    '../../src/ui/canvas/segmentation-lazy/desktopSamSelectionClient.ts',
  ];
  it('admits the complete SAM family only with the emitted agentic policy', () => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'segmentation-lazy/local-segmentation-test.js.map'), JSON.stringify({ sources: [...LOCAL_SOURCES, ...sam] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toHaveLength(sam.length);
    writeFileSync(resolve(dist, 'index.html'), `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue('agentic')}" />`);
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([]);
    writeFileSync(resolve(dist, 'assets/sam-leak.js.map'), JSON.stringify({ sources: [sam[3]] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([expect.stringContaining('normal asset sourcemap reaches')]);
  });
});
