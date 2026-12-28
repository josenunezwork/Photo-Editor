import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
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
  'src/ui/canvas/segmentation-lazy/subjectOneLayer.ts',
  'src/ui/canvas/segmentation-lazy/layerSubject.ts',
  'src/ui/canvas/segmentation-lazy/CutoutMendPanel.tsx',
  'src/ui/canvas/segmentation-lazy/cutoutMendCopy.ts',
  'src/tools/paint/cutoutMend.ts',
  'src/tools/paint/cutoutMendEdge.ts',
  'src/ui/canvas/segmentation-lazy/photoHeadStart.ts',
  'src/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient.ts',
  'src/lib/selection/subjectSelection.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation.ts',
  'src/lib/selection/floorShadowMake.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutGrid.ts',
  'src/lib/automation/agent/creativePartner/regions/faceRegionMask.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutQuality.ts',
  'src/lib/selection/subjectMask.ts',
  'src/lib/selection/strandEdge.ts',
  'src/lib/selection/softStrands.ts',
  'src/lib/selection/subjectPhotoKey.ts',
  'src/lib/selection/preparedSubjectLook.ts',
  'src/ui/projects/marketplace-batch-lazy/subjectCutout.ts',
  'src/ui/projects/marketplace-batch-lazy/subjectCutoutLocal.ts',
  'src/lib/marketplace/plainBackgroundCutout.ts',
  'src/lib/marketplace/contrastSubjectCutout.ts',
  'src/lib/marketplace/busySceneCutout.ts',
  'src/lib/marketplace/morphology.ts',
  'src/lib/marketplace/cutoutDetails.ts',
  'src/lib/marketplace/maskSanity.ts',
  'src/lib/marketplace/litBackdropCutout.ts',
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
  'src/ui/canvas/segmentation-lazy/fadeAroundThing.ts',
  'src/lib/fill/softFade.ts',
  'src/ui/canvas/segmentation-lazy/thingAtClick.ts',
  'src/ui/canvas/segmentation-lazy/thingByFinder.ts',
  'src/ui/canvas/segmentation-lazy/thingInRing.ts',
  // The on-device object model for saved methods; its model file is fetched on first use and is not a build artifact.
  'src/ui/canvas/segmentation-lazy/localObjectEvidence.ts',
  'src/ui/canvas/segmentation-lazy/objectSegmentationRuntime.ts',
  'src/lib/segmentation/salientObjectModel.ts',
] as const;

// Workers and the selection UI share these numerical modules without evaluating the UI in a worker.
const WORKER_SEGMENTATION_SOURCES: readonly string[] = [
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutGrid.ts',
  'src/lib/automation/agent/creativePartner/regions/faceRegionMask.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutQuality.ts',
  'src/lib/selection/subjectMask.ts',
  'src/lib/selection/strandEdge.ts',
  'src/lib/selection/softStrands.ts',
  'src/ui/projects/marketplace-batch-lazy/subjectCutoutLocal.ts',
  'src/lib/marketplace/plainBackgroundCutout.ts',
  'src/lib/marketplace/contrastSubjectCutout.ts',
  'src/lib/marketplace/busySceneCutout.ts',
  'src/lib/marketplace/morphology.ts',
  'src/lib/marketplace/cutoutDetails.ts',
  'src/lib/marketplace/maskSanity.ts',
  'src/lib/marketplace/litBackdropCutout.ts',
  'src/lib/selection/subjectMattePreparation.ts',
  'src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts',
  'src/lib/automation/spatial/localSegmentation.ts',
  'src/ui/canvas/segmentation-lazy/localObjectEvidence.ts',
  'src/ui/canvas/segmentation-lazy/objectSegmentationRuntime.ts',
  'src/ui/canvas/segmentation-lazy/objectSegmentationClient.ts',
  'src/ui/canvas/segmentation-lazy/createLiteRtWorker.ts',
  'src/lib/segmentation/objectSegmentationPort.ts',
  'src/lib/segmentation/salientObjectModel.ts',
];
// Ask's promptable object selector. Reviewed for the worker chunk now; they ship only once the Ask mark path imports
// the client, and then all of them must ship together (one present means the selector is wired).
const PROMPT_SEGMENTATION_WORKER_SOURCES: readonly string[] = [
  'src/ui/canvas/segmentation-lazy/promptSegmentationClient.ts',
  'src/ui/canvas/segmentation-lazy/promptSegmentationRuntime.ts',
  'src/ui/canvas/segmentation-lazy/promptSegmentationMath.ts',
  'src/lib/segmentation/promptObjectModel.ts',
  'src/lib/segmentation/sam2PromptEncode.ts',
  'src/lib/segmentation/sam2MaskSelection.ts',
  'src/lib/segmentation/sam2ZoomSelection.ts',
  'src/lib/segmentation/sam2EdgeRefine.ts',
  'src/lib/segmentation/sam2ClickNudge.ts',
  // Ask's mark path into the selector (askAreaSegmentation.ts imports it dynamically).
  'src/ui/canvas/segmentation-lazy/askObjectSelector.ts',
  // The outlines the selector finds by itself, which In All Photos draws on the page.
  'src/lib/segmentation/photoThings.ts',
];
const WORKER_ONLY_SEGMENTATION_SOURCES = [
  'src/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer.ts',
  'src/lib/library/photoMeasurementWorker.ts',
  // Ask Point picks (the subject-cutout worker's point-object job).
  'src/ui/projects/marketplace-batch-lazy/pointObjectCutout.ts',
  'src/ui/canvas/segmentation-lazy/pointObjectWorkerJob.ts',
  'src/ui/automation/agentRun/creative/partner/area/askAreaBrushRaster.ts',
  'src/lib/selection/areaMaskFeather.ts',
  // The object selector hands its marks to the mask worker through this; pinned beside it in vite.config.ts.
  'src/lib/selection/areaMaskWorkerClient.ts',
  'src/lib/selection/contactShadowRoi.ts',
  // The finder's answer is held against the photo's ground with these, in the page and in the cutout worker.
  'src/lib/selection/betweenCells.ts',
  'src/lib/selection/groundAround.ts',
  'src/lib/selection/piecesBeside.ts',
  // busySceneCutout joins the parts of a pointed object here; pinned beside it in vite.config.ts.
  'src/lib/marketplace/pointObjectParts.ts',
  // Its two small helpers serve the cutout refinement above and Ask's rules, which already load this chunk.
  'src/lib/automation/generalImage/perceptualBracket.ts',
] as const;

const SAM_SELECTION_SOURCES = [
  'src/ui/canvas/segmentation-lazy/SamSelectionHost.tsx',
  'src/ui/canvas/segmentation-lazy/samSelectionClient.ts',
  'src/ui/canvas/segmentation-lazy/samSelectionCopy.ts',
  'src/lib/segmentation/samSelectionProtocol.ts',
  // The desktop shell's native SAM client (9014a7c7ae): talks to the shell through the platform host, no fetch.
  // vite.config.ts pins it to local-segmentation in agentic builds only (vite.config.chunk-policy.test.ts).
  'src/ui/canvas/segmentation-lazy/desktopSamSelectionClient.ts',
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

/** Report the first forbidden or unresolved static edge, including imports through shared chunks. */
function staticChunkViolation(
  distPath: string,
  entry: string,
  forbidden: (file: string) => boolean,
): string | undefined {
  const pending = [resolve(distPath, entry)];
  const visited = new Set<string>();
  while (pending.length) {
    const file = pending.pop()!;
    if (visited.has(file)) continue;
    visited.add(file);
    const path = relative(distPath, file).split(sep).join('/');
    if (forbidden(file)) return `statically reaches ${path}`;
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const module = statement.moduleSpecifier;
      if (!module || !ts.isStringLiteral(module)) continue;
      const specifier = module.text;
      const target = specifier.startsWith('./') || specifier.startsWith('../')
        ? resolve(dirname(file), specifier)
        : specifier.startsWith('/') && !specifier.startsWith('//')
          ? resolve(distPath, '.' + specifier)
          : undefined;
      if (!target || !target.startsWith(`${distPath}${sep}`) || !statSync(target, { throwIfNoEntry: false })?.isFile()) {
        return `has unresolved static import ${JSON.stringify(specifier)} in ${path}`;
      }
      pending.push(target);
    }
  }
  return undefined;
}

function isProjectMethodOrAskChunk(path: string): boolean {
  // The shared marketplace directory also contains two Ask-only chunks.
  return /^(?:project-methods?|agent(?:-[^/]+)?|ask(?:-[^/]+)?|canvas-extension)-lazy\//u.test(path)
    || /^marketplace-batch-lazy\/(?:agent-ask-set|ask-set-compare)-/u.test(path);
}

function workerMathReachesUi(distPath: string, entry: string): boolean {
  return staticChunkViolation(distPath, entry, file => {
    const map = `${file}.map`;
    if (!existsSync(map)) return false;
    const parsed = JSON.parse(readFileSync(map, 'utf8')) as { sources?: string[] };
    return parsed.sources?.some(source => /\.tsx$|\/src\/state\/|node_modules\/(?:react|react-dom|@radix-ui)\//u.test(source)) ?? false;
  }) !== undefined;
}

/** Proves the shipped first-use root, not merely the manual-chunk source rule. */
export function evaluateSegmentationLazyArtifact(artifactPath = dist): string[] {
  const distPath = resolve(artifactPath);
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
  const localViolation = staticChunkViolation(distPath, `segmentation-lazy/${local}`, file =>
    isProjectMethodOrAskChunk(relative(distPath, file).split(sep).join('/')));
  if (localViolation) {
    errors.push(`Segmentation lazy boundary: local selection ${localViolation}`);
  }

  const localSources = sourcesFor(distPath, local);
  const workerSources = sourcesFor(distPath, worker);
  const litertSources = sourcesFor(distPath, litert);
  if (workerMathReachesUi(distPath, `segmentation-lazy/${worker}`)) {
    errors.push('Segmentation lazy boundary: worker math statically imports UI initialization');
  }
  for (const file of files.filter(file => /^(?:objectSegmentation|promptSegmentation)\.worker-[^/]+\.js$/u.test(file))) {
    const entry = `segmentation-lazy/${file}`;
    if (workerMathReachesUi(distPath, entry)) errors.push(`Worker module boundary: ${entry} statically imports UI initialization`);
  }

  for (const directory of ['agent-lazy', 'marketplace-batch-lazy', 'worker-lazy']) {
    const path = resolve(distPath, directory);
    if (!existsSync(path)) continue;
    for (const file of readdirSync(path).filter(file => /^(?:askPreparation\.worker|pixelPreparation\.worker|subjectCutout\.worker|objectSegmentation\.worker|promptSegmentation\.worker|agent-set-pixels|set-photo-math)-[^/]+\.js$/u.test(file))) {
      if (workerMathReachesUi(distPath, `${directory}/${file}`)) {
        errors.push(`Worker module boundary: ${directory}/${file} statically imports UI initialization`);
      }
    }
  }

  if (localSources === null || workerSources === null || litertSources === null) {
    return ['Segmentation lazy boundary: missing local-segmentation, segmentation-worker-math or litert-runtime sourcemap'];
  }
  const expectedLocalSources = reviewedSources.filter(source => !WORKER_SEGMENTATION_SOURCES.includes(source));
  const promptSelectorWired = workerSources.some(source => PROMPT_SEGMENTATION_WORKER_SOURCES.some(prompt => source.endsWith(prompt)));
  const expectedWorkerSources = [...WORKER_SEGMENTATION_SOURCES, ...WORKER_ONLY_SEGMENTATION_SOURCES, ...(promptSelectorWired ? PROMPT_SEGMENTATION_WORKER_SOURCES : [])];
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
