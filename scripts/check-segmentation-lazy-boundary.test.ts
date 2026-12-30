import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateSegmentationLazyArtifact } from './check-segmentation-lazy-boundary';
import { buildCspMetaValue } from '@/lib/security/cspPolicy';

const fixtures: string[] = [];

const LOCAL_SOURCES = [
  '../../src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx',
] as const;

const WORKER_SOURCES = [
  '../../src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts',
] as const;

function artifact(): string {
  const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-segmentation-boundary-'));
  fixtures.push(dist);
  mkdirSync(resolve(dist, 'assets'));
  mkdirSync(resolve(dist, 'segmentation-lazy'));
  writeFileSync(resolve(dist, 'index.html'), '<script type="module" src="./assets/index.js"></script>');
  writeFileSync(resolve(dist, 'precache-manifest.json'), JSON.stringify(['./assets/index.js']));
  for (const [file, sources] of Object.entries({
    'local-segmentation-test.js': LOCAL_SOURCES,
    'segmentation-worker-math-test.js': WORKER_SOURCES,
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

  it('refuses UI initialization in the worker chunk', () => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'segmentation-lazy/segmentation-worker-math-test.js'), 'import{ui}from"./local-segmentation-test.js";export{ui};');
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([
      'Segmentation lazy boundary: worker math statically imports UI initialization',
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

  it('rejects normal-asset sourcemap leaks and allows new benign helpers in lazy chunks', () => {
    const dist = artifact();
    const lazyMap = resolve(dist, 'segmentation-lazy', 'local-segmentation-test.js.map');
    writeFileSync(lazyMap, JSON.stringify({ sources: [
      ...LOCAL_SOURCES,
      '../../src/ui/canvas/segmentation-lazy/newHelper.ts',
    ] }));
    writeFileSync(resolve(dist, 'assets', 'ordinary-test.js.map'), JSON.stringify({
      sources: ['../../src/lib/automation/spatial/localSegmentationFuture.ts'],
    }));
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([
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
  const sam = [
    '../../src/ui/canvas/segmentation-lazy/SamSelectionHost.tsx',
    '../../src/ui/canvas/segmentation-lazy/samSelectionClient.ts',
    '../../src/ui/canvas/segmentation-lazy/samSelectionCopy.ts',
    '../../src/lib/segmentation/samSelectionProtocol.ts',
    '../../src/ui/canvas/segmentation-lazy/desktopSamSelectionClient.ts',
  ];
  it('refuses the SAM 3.1 runner even beside the admitted selection family', () => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'index.html'), `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue('agentic')}" />`);
    writeFileSync(resolve(dist, 'segmentation-lazy/local-segmentation-test.js.map'), JSON.stringify({ sources: [...LOCAL_SOURCES, ...sam, '../../scripts/generalImageWorker/sam31Runner.ts'] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toContainEqual(expect.stringContaining('Node-only SAM 3.1 implementation'));
  });
  it('admits the SAM selection family only with the emitted agentic policy and never in assets/', () => {
    const dist = artifact();
    writeFileSync(resolve(dist, 'segmentation-lazy/local-segmentation-test.js.map'), JSON.stringify({ sources: [...LOCAL_SOURCES, ...sam] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toHaveLength(sam.length);
    writeFileSync(resolve(dist, 'index.html'), `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue('agentic')}" />`);
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([]);
    writeFileSync(resolve(dist, 'assets/sam-leak.js.map'), JSON.stringify({ sources: [sam[3]] }));
    expect(evaluateSegmentationLazyArtifact(dist)).toEqual([expect.stringContaining('normal asset sourcemap reaches')]);
  });
});
