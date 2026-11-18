import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { buildCspMetaValue } from '@/lib/security/cspPolicy';

const dist = resolve(process.cwd(), 'dist');

function sourcesFor(distPath: string, file: string): string[] | null {
  const path = resolve(distPath, 'segmentation-lazy', `${file}.map`);
  if (!existsSync(path)) return null;
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { sources?: unknown };
  return Array.isArray(parsed.sources)
    ? parsed.sources.filter((source): source is string => typeof source === 'string')
    : [];
}

const LOCAL_SEGMENTATION_SOURCES = [
  'src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx',
  'src/ui/canvas/segmentation-lazy/subjectSelectionCanvas.ts',
  'src/ui/canvas/segmentation-lazy/subjectCutoutIdle.ts',
  'src/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient.ts',
  'src/lib/selection/subjectSelection.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutGrid.ts',
  'src/lib/automation/agent/creativePartner/regions/faceRegionMask.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutQuality.ts',
  'src/lib/selection/subjectMask.ts',
  'src/lib/selection/subjectPhotoKey.ts',
  'src/ui/projects/marketplace-batch-lazy/subjectCutout.ts',
  'src/ui/projects/marketplace-batch-lazy/subjectCutoutLocal.ts',
  'src/lib/marketplace/plainBackgroundCutout.ts',
  'src/lib/marketplace/contrastSubjectCutout.ts',
  'src/lib/marketplace/busySceneCutout.ts',
  'src/lib/marketplace/morphology.ts',
  'src/lib/marketplace/cutoutDetails.ts',
  'src/lib/marketplace/maskSanity.ts',
  'src/lib/selection/subjectMattePreparation.ts',
  'src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx',
  'src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts',
  'src/lib/automation/spatial/localSegmentation.ts',
  // CR7 Cut 2 — the ring assist's review surface. It enters this existing root
  // through `LocalSegmentationSelectionHost.tsx`'s static ownership, not a new
  // Vite pin and not a new root.
  'src/ui/canvas/segmentation-lazy/CircleItCandidateHost.tsx',
  'src/ui/canvas/segmentation-lazy/circleItCandidateModel.ts',
  'src/ui/canvas/segmentation-lazy/circleItCopy.ts',
  // The on-device object model for saved methods; its model file is fetched on first use and is not a build artifact.
  'src/ui/canvas/segmentation-lazy/localObjectEvidence.ts',
  'src/ui/canvas/segmentation-lazy/objectSegmentationRuntime.ts',
  'src/lib/segmentation/localObjectSubject.ts',
  'src/lib/segmentation/salientObjectModel.ts',
] as const;

// Workers and the selection UI share these numerical modules without evaluating the UI in a worker.
const WORKER_SEGMENTATION_SOURCES: readonly string[] = [
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutGrid.ts',
  'src/lib/automation/agent/creativePartner/regions/faceRegionMask.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutQuality.ts',
  'src/lib/selection/subjectMask.ts',
  'src/ui/projects/marketplace-batch-lazy/subjectCutoutLocal.ts',
  'src/lib/marketplace/plainBackgroundCutout.ts',
  'src/lib/marketplace/contrastSubjectCutout.ts',
  'src/lib/marketplace/busySceneCutout.ts',
  'src/lib/marketplace/morphology.ts',
  'src/lib/marketplace/cutoutDetails.ts',
  'src/lib/marketplace/maskSanity.ts',
  'src/lib/selection/subjectMattePreparation.ts',
  'src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts',
  'src/lib/automation/spatial/localSegmentation.ts',
];
const WORKER_ONLY_SEGMENTATION_SOURCES = [
  'src/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer.ts',
  'src/lib/library/photoMeasurementWorker.ts',
] as const;

const SAM_SELECTION_SOURCES = [
  'src/ui/canvas/segmentation-lazy/SamSelectionHost.tsx',
  'src/ui/canvas/segmentation-lazy/samSelectionClient.ts',
  'src/ui/canvas/segmentation-lazy/samSelectionCopy.ts',
  'src/lib/segmentation/samSelectionProtocol.ts',
] as const;

const REVIEWED_EAGER_SEGMENTATION_SOURCES = [
  '/localSegmentationAcceptedStore.ts',
  '/localSegmentationRemoveBackground.ts',
] as const;

function isUnreviewedSegmentationImplementationSource(source: string): boolean {
  const implementationFamily = source.includes('/localSegmentation')
    || source.includes('/LocalSegmentation')
    || source.includes('/segmentation/samSelection')
    || source.includes('/segmentation/sam31')
    || source.includes('/segmentation-lazy/');
  return implementationFamily
    && !REVIEWED_EAGER_SEGMENTATION_SOURCES.some((suffix) => source.endsWith(suffix));
}

/** The fixed SAM 3.1 runner protocol is Node-only, including in agentic artifacts. */
function nativeSamLeaks(directory: string): string[] {
  const leaked: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) leaked.push(...nativeSamLeaks(path));
    else if (entry.isFile() && entry.name.endsWith('.js.map')) {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as { sources?: unknown };
      if (Array.isArray(parsed.sources) && parsed.sources.some((source: unknown) => typeof source === 'string'
        && (source.includes('/segmentation/sam31') || source.includes('/generalImageWorker/sam31')))) leaked.push(path);
    }
  }
  return leaked;
}

/** Follow emitted static imports and re-exports through shared chunks without following dynamic imports. */
function staticChunkReaches(
  distPath: string,
  entry: string,
  forbidden: (file: string) => boolean,
  refuseUnresolved = false,
): boolean {
  const pending = [resolve(distPath, entry)];
  const visited = new Set<string>();
  while (pending.length) {
    const file = pending.pop()!;
    if (visited.has(file)) continue;
    visited.add(file);
    if (forbidden(file)) return true;
    if (!existsSync(file)) {
      if (refuseUnresolved) return true;
      continue;
    }
    const code = readFileSync(file, 'utf8');
    for (const match of code.matchAll(/\b(?:from|import)\s*["']([^"']+)["']/gu)) {
      const specifier = match[1]!;
      if (specifier.startsWith('.')) pending.push(resolve(dirname(file), specifier));
      else if (specifier.startsWith('/')) pending.push(resolve(distPath, '.' + specifier));
      else if (refuseUnresolved) return true;
    }
  }
  return false;
}

function workerMathReachesUi(distPath: string, entry: string): boolean {
  return staticChunkReaches(distPath, entry, file => {
    const map = `${file}.map`;
    if (!existsSync(map)) return false;
    const parsed = JSON.parse(readFileSync(map, 'utf8')) as { sources?: string[] };
    return parsed.sources?.some(source => /\.tsx$|\/src\/state\/|node_modules\/(?:react|react-dom|@radix-ui)\//u.test(source)) ?? false;
  }, true);
}

/** Proves the shipped first-use root, not merely the manual-chunk source rule. */
export function evaluateSegmentationLazyArtifact(distPath = dist): string[] {
  const errors: string[] = [];
  const root = resolve(distPath, 'segmentation-lazy');
  const assets = resolve(distPath, 'assets');
  if (!existsSync(root) || !existsSync(assets)) {
    return ['Segmentation lazy boundary: missing emitted segmentation-lazy/assets directories; run npm run build first'];
  }
  const index = readFileSync(resolve(distPath, 'index.html'), 'utf8');
  const agenticMarker = `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue('agentic')}" />`;
  const agentic = index.split(agenticMarker).length === 2
    && index.split('http-equiv="Content-Security-Policy"').length === 2
    && !index.includes('<meta name="gimpshop-hosted-build" content="true">');
  const reviewedSources: readonly string[] = agentic ? [...LOCAL_SEGMENTATION_SOURCES, ...SAM_SELECTION_SOURCES] : LOCAL_SEGMENTATION_SOURCES;
  const files = readdirSync(root).filter((file) => file.endsWith('.js'));
  const local = files.find((file) => /^local-segmentation-[^/]+\.js$/.test(file));
  const worker = files.find((file) => /^segmentation-worker-math-[^/]+\.js$/.test(file));
  const litert = files.find((file) => /^litert-runtime-[^/]+\.js$/.test(file));
  if (!local || !worker || !litert) return ['Segmentation lazy boundary: missing reviewed local-segmentation, segmentation-worker-math or litert-runtime chunk'];
  if (staticChunkReaches(distPath, `segmentation-lazy/${local}`, file => relative(distPath, file).startsWith(`agent-lazy${sep}`))) {
    errors.push('Segmentation lazy boundary: local selection statically reaches the Agent bundle');
  }

  const localSources = sourcesFor(distPath, local);
  const workerSources = sourcesFor(distPath, worker);
  const litertSources = sourcesFor(distPath, litert);
  if (workerMathReachesUi(distPath, `segmentation-lazy/${worker}`)) {
    errors.push('Segmentation lazy boundary: worker math statically imports UI initialization');
  }

  for (const directory of ['agent-lazy', 'marketplace-batch-lazy', 'worker-lazy']) {
    const path = resolve(distPath, directory);
    if (!existsSync(path)) continue;
    for (const file of readdirSync(path).filter(file => /^(?:askPreparation\.worker|pixelPreparation\.worker|subjectCutout\.worker|agent-set-pixels|set-photo-math)-[^/]+\.js$/u.test(file))) {
      if (workerMathReachesUi(distPath, `${directory}/${file}`)) {
        errors.push(`Worker module boundary: ${directory}/${file} statically imports UI initialization`);
      }
    }
  }

  if (localSources === null || workerSources === null || litertSources === null) {
    return ['Segmentation lazy boundary: missing local-segmentation, segmentation-worker-math or litert-runtime sourcemap'];
  }
  const expectedLocalSources = reviewedSources.filter(source => !WORKER_SEGMENTATION_SOURCES.includes(source));
  const expectedWorkerSources = [...WORKER_SEGMENTATION_SOURCES, ...WORKER_ONLY_SEGMENTATION_SOURCES];
  for (const [file, sources, expected] of [
    [local, localSources, expectedLocalSources],
    [worker, workerSources, expectedWorkerSources],
  ] as const) {
    for (const source of expected) {
      if (!sources.some(candidate => candidate.endsWith(source))) {
        errors.push(`Segmentation lazy boundary: ${file} is missing ${source}`);
      }
    }
    for (const source of sources) {
      if (!expected.some(allowed => source.endsWith(allowed))) {
        errors.push(`Segmentation lazy boundary: ${file} contains unreviewed source ${source}`);
      }
    }
  }
  if (!litertSources.some((source) => source.includes('node_modules/@litertjs/'))) {
    errors.push(`Segmentation lazy boundary: ${litert} is missing LiteRT JavaScript sources`);
  }
  for (const source of litertSources) {
    if (!source.includes('node_modules/@litertjs/')) {
      errors.push(`Segmentation lazy boundary: ${litert} contains unreviewed source ${source}`);
    }
  }

  const leakedImplementations = readdirSync(assets)
    .filter((file) => /local[-_]?segmentation/i.test(file) && file.endsWith('.js'));
  if (leakedImplementations.length > 0) {
    errors.push('Segmentation lazy boundary: implementation remains under assets/: ' + leakedImplementations.join(', '));
  }
  for (const map of readdirSync(assets).filter((file) => file.endsWith('.js.map'))) {
    const parsed = JSON.parse(readFileSync(resolve(assets, map), 'utf8')) as { sources?: unknown };
    const assetSources = Array.isArray(parsed.sources) ? parsed.sources.filter((source): source is string => typeof source === 'string') : [];
    if (assetSources.some(isUnreviewedSegmentationImplementationSource)) {
      errors.push('Segmentation lazy boundary: normal asset sourcemap reaches local segmentation implementation: ' + map);
    }
  }

  if (index.includes('segmentation-lazy/')) {
    errors.push('Segmentation lazy boundary: index.html modulepreloads a first-use segmentation chunk');
  }
  const manifestPath = resolve(distPath, 'precache-manifest.json');
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown;
    if (Array.isArray(manifest) && manifest.some((entry) => typeof entry === 'string' && entry.includes('segmentation-lazy/'))) {
      errors.push('Segmentation lazy boundary: standalone precache warms a first-use segmentation chunk');
    }
  }
  for (const path of nativeSamLeaks(distPath)) errors.push(`Segmentation lazy boundary: browser artifact reaches Node-only SAM 3.1 implementation: ${path}`);
  return errors;
}

function run(): void {
  const errors = evaluateSegmentationLazyArtifact(resolve(process.argv[2] ?? dist));
  if (errors.length > 0) {
    for (const error of errors) console.error(error);
    process.exitCode = 1;
  } else {
    console.log('Segmentation lazy boundary: host and LiteRT JavaScript are first-use only; model/WASM readiness remains separately gated.');
  }
}

if (!process.env.VITEST && !process.env.SEGMENTATION_BOUNDARY_IMPORTED) run();
