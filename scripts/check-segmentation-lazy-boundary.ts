import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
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
  'src/lib/selection/subjectMask.ts',
  'src/lib/selection/subjectPhotoKey.ts',
  'src/ui/projects/marketplace-batch-lazy/subjectCutout.ts',
  'src/ui/projects/marketplace-batch-lazy/subjectCutoutLocal.ts',
  'src/lib/marketplace/plainBackgroundCutout.ts',
  'src/lib/marketplace/morphology.ts',
  'src/lib/marketplace/cutoutDetails.ts',
  'src/lib/marketplace/maskSanity.ts',
  'src/lib/selection/subjectMattePreparation.ts',
  'src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx',
  'src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts',
  'src/ui/automation/agentRun/autopilot/regions/LocalSegmentationMaskPanel.tsx',
  'src/lib/automation/spatial/localSegmentation.ts',
  // CR7 Cut 2 — the ring assist's review surface. It enters this existing root
  // through `LocalSegmentationSelectionHost.tsx`'s static ownership, not a new
  // Vite pin and not a new root.
  'src/ui/canvas/segmentation-lazy/CircleItCandidateHost.tsx',
  'src/ui/canvas/segmentation-lazy/circleItCandidateModel.ts',
  'src/ui/canvas/segmentation-lazy/circleItCopy.ts',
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
  const litert = files.find((file) => /^litert-runtime-[^/]+\.js$/.test(file));
  if (!local || !litert) return ['Segmentation lazy boundary: missing reviewed local-segmentation or litert-runtime chunk'];
  const localCode = readFileSync(resolve(root, local), 'utf8');
  if (/\b(?:from|import)\s*["'][^"']*\/agent-lazy\//u.test(localCode)) {
    errors.push('Segmentation lazy boundary: local selection statically imports the Agent bundle');
  }


  const localSources = sourcesFor(distPath, local);
  const litertSources = sourcesFor(distPath, litert);
  if (localSources === null || litertSources === null) {
    return ['Segmentation lazy boundary: missing local-segmentation or litert-runtime sourcemap'];
  }
  for (const source of reviewedSources) {
    if (!localSources.some((candidate) => candidate.endsWith(source))) {
      errors.push(`Segmentation lazy boundary: ${local} is missing ${source}`);
    }
  }
  for (const source of localSources) {
    if (!reviewedSources.some((allowed) => source.endsWith(allowed))) {
      errors.push(`Segmentation lazy boundary: ${local} contains unreviewed source ${source}`);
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
  const errors = evaluateSegmentationLazyArtifact();
  if (errors.length > 0) {
    for (const error of errors) console.error(error);
    process.exitCode = 1;
  } else {
    console.log('Segmentation lazy boundary: host and LiteRT JavaScript are first-use only; model/WASM readiness remains separately gated.');
  }
}

if (!process.env.VITEST && !process.env.SEGMENTATION_BOUNDARY_IMPORTED) run();
