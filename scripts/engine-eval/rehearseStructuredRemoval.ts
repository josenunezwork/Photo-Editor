/** Run the local removal sources without a planner, image service or judge. */
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { groundLayerProgramQueries } from '@/lib/automation/generalImage/layerProgramGrounding';
import type { Layer, LayerProgram, MatteGrid, MatteWriteScope, PartAtlas, PartQuery, PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import type { NativeMarkRead } from '@/lib/automation/generalImage/nativeMarkGrounding';
import { normRectToPixelRect } from '@/lib/automation/generalImage/measuredVerification';
import { applyRetainedMaskedPatch, resampleRetainedMask } from '@/lib/automation/generalImage/operationPlanRunner';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel, pixelBoxToNormalizedBox, type PartGroundingResult, type SceneModel, type SceneModelTools, type SceneNormalizedBox, type SceneRawSegmentMask } from '@/lib/automation/generalImage/sceneModel';
import { proposeLayerCandidates, runLayerCompetition, type LayerCompetitionResult, type RenderedLayerCandidate, type RunLayerCompetitionInput } from '@/lib/automation/generalImage/sources/compete';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import type { GeneralImageExperimentOutcome, GeneralImageExperimentRequest, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { erode } from '@/lib/marketplace/morphology';
import { GENERAL_IMAGE_DOCKER_LIMITS } from '../generalImageWorker/dockerRunner';
import { executeWorkerLayerSource } from '../generalImageWorker/layerSourceExecutor';
import { prepareGeneralImageProgram } from '../generalImageWorker/pythonPreludes';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from '../generalImageWorker/pythonToolContext';
import { Sam31Runner } from '../generalImageWorker/sam31Runner';
import { createWorkerSceneModelTools } from '../generalImageWorker/sceneModelWorkerAdapter';
import { maskUnion, measureSamMask, rehearsalSamFixture, rehearsalSourceSha } from './rehearsalSamFixtures';
import type { GeneralImageComputeRunner } from '../generalImageWorker/service';
import { ciede2000Rgb } from './forge';
import { readImageRgba, resizeRgbaBilinear, writePngRgba } from './imageIo';
import { developmentPath, readPhysicsCases } from './removalPhysicsBank';

const exec = promisify(execFile);
const python = fileURLToPath(new URL('./rehearseStructuredRemoval.py', import.meta.url));
interface Attempt {
  readonly delivered: boolean;
  readonly wallSeconds: number;
  readonly reason?: string;
  readonly measuredScore?: number;
  readonly passedHardChecks?: boolean;
  readonly adjacentResidualPixels?: number;
  readonly outsidePreviewPixelsChanged?: number;
}
export interface RehearsalCase {
  readonly id: string;
  readonly group: string;
  readonly seedBox: readonly [number, number, number, number];
  readonly grounding: 'find' | 'mark-stroke';
  readonly erodedSam: boolean;
  readonly noun?: string;
}

const DRIVER = `
import gc, io, json, sys
import bootstrap
input_stream = sys.stdin
while True:
    line = input_stream.readline()
    if not line:
        break
    sys.stdin = io.StringIO(line)
    line = None
    try:
        result = bootstrap.main()
    except ValueError as error:
        result = bootstrap.diagnostic(error, 'runtime', '')
    sys.stdin = io.StringIO()
    print(json.dumps(result), flush=True)
    result = None
    gc.collect()
`;
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { isEntryModule } from '../lib/isEntryModule';

interface OfflineObservation {
  readonly driver?: string;
  request(request: GeneralImageExperimentRequest, packedCharacters: number): Readonly<Record<string, unknown>> | undefined;
  reply(reply: GeneralImageExperimentOutcome): GeneralImageExperimentOutcome;
}

export function identityWorkerReplyKey(image: string, packedRequest: string) {
  return createHash('sha256').update(image).update('\0').update(packedRequest).digest('hex');
}

export const ASK_TIER_DOCKER_MEMORY = `${Math.round(GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes / (1024 * 1024))}m`;

export function rehearsalDockerMemory(memoryOverride: string | undefined): string {
  return memoryOverride ?? ASK_TIER_DOCKER_MEMORY;
}

export function startOfflineRunner(image: string, dockerContext: string, memory = ASK_TIER_DOCKER_MEMORY, options?: string | OfflineObservation) {
  const replyCache = typeof options === 'string' ? options : undefined;
  const observation = typeof options === 'object' ? options : undefined;
  const process = spawn('docker', [
    '--context', dockerContext, 'run', '--pull', 'never', '--rm', '-i', '--network', 'none',
    '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--pids-limit', '32', '--memory', memory, '--memory-swap', memory, '--cpus', '1', '--user', '65534:65534',
    '--env', 'OPENBLAS_NUM_THREADS=1', '--env', 'OMP_NUM_THREADS=1',
    '--env', 'MKL_NUM_THREADS=1', '--env', 'NUMEXPR_NUM_THREADS=1',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=67108864', '--workdir', '/opt/gimpshop',
    '--entrypoint', 'python', image, '-u', '-c', observation?.driver ?? DRIVER,
  ], { stdio: ['pipe', 'pipe', 'inherit'] });
  const completed = once(process, 'close');
  // An early container death can reject before the caller reaches close().
  void completed.catch(() => {});
  let stdinFailure: Error | null = null;
  process.stdin.on('error', error => { stdinFailure = error; });
  const assertHealthy = () => {
    if (stdinFailure || process.exitCode !== null || process.signalCode) {
      throw new Error('Offline sandbox exited during the replay.', { cause: stdinFailure });
    }
  };
  const replies = createInterface({ input: process.stdout })[Symbol.asyncIterator]();
  let executions = 0;
  let reused = 0;
  const runner: GeneralImageComputeRunner = {
    qualifiedPythonTools: () => qualifiedGeneralImagePythonTools({
      imageId: image,
      revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
      inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION,
    }),
    available: async () => true,
    cancel: async () => {},
    async experiment(request) {
      const prepared = prepareGeneralImageProgram(request.program);
      if (!prepared) throw new Error('Worker program exceeds the character limit.');
      assertHealthy();
      const packedRequest = JSON.stringify({
        ...request, ...observation?.request(request, prepared.program.length), program: prepared.program,
      });
      const saved = replyCache && join(replyCache, identityWorkerReplyKey(image, packedRequest));
      if (saved) {
        const hit = await readFile(saved, 'utf8').catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
        if (hit !== null) {
          reused++;
          return JSON.parse(hit) as GeneralImageExperimentOutcome;
        }
      }
      executions++;
      await new Promise<void>((resolveWrite, reject) => {
        process.stdin.write(packedRequest + '\n',
          error => error ? reject(error) : resolveWrite());
      });
      const reply = await replies.next();
      if (reply.done) throw new Error('The offline sandbox exited during an experiment.');
      const outcome = JSON.parse(reply.value) as GeneralImageExperimentOutcome;
      if (saved && outcome.kind !== 'refused') await writeFile(saved, reply.value, { flag: 'wx' });
      return observation ? observation.reply(outcome) : outcome;
    },
  };
  return {
    runner,
    assertHealthy,
    async close() {
      process.stdin.end();
      const [code, signal] = await completed;
      if (code !== 0 || stdinFailure) throw new Error(`Offline sandbox exited with ${code ?? signal}.`, { cause: stdinFailure });
      if (replyCache) console.log(`Sandbox requests: ${executions} executed, ${reused} matched a saved reply.`);
    },
  };
}

const resolveRunnerMatte = adaptResolveMatteForRunner();
type ScopeTools = {
  removalScope(matte: ResolvedMatte, layer: Layer, atlas: PartAtlas, intent: string): MatteWriteScope | undefined;
  applyRemovalScope(matte: ResolvedMatte, grid: MatteGrid, scope: MatteWriteScope | undefined): ResolvedMatte;
};
// Main predates scoped matte writes. Load that API only on revisions which implement it.
const scopeTools = Object.values(import.meta.glob<ScopeTools>(
  '/src/lib/automation/generalImage/removalScope.ts', { eager: true },
))[0];
type AdvisoryTools = {
  measureAdjacentMarkResidual(input: {
    before: Raster; after: Raster; matte: ResolvedMatte; core: Uint8Array;
    scope: Uint8Array; roi: PixelRect; layerId: string;
  }): { score: number } | null;
};
const advisoryTools = Object.values(import.meta.glob<AdvisoryTools>(
  '/src/lib/automation/generalImage/adjacentMarkResidual.ts', { eager: true },
))[0];
type MarkAtlas = PartAtlas & {
  getMarkCore?(ref: { part: string }, grid: MatteGrid, roi: PixelRect): Uint8Array | null;
};
const applyNativePatch: (
  native: Raster, step: Parameters<typeof applyRetainedMaskedPatch>[1],
  permission?: Uint8Array, tiled?: boolean, expansion?: Parameters<typeof applyRetainedMaskedPatch>[4],
  admitted?: Uint8Array,
) => Raster = applyRetainedMaskedPatch;


export function offlineWorker(runner: GeneralImageComputeRunner): GeneralImageWorkerPort {
  const unavailable = async (): Promise<never> => { throw new Error('Only local removal sources are available in rehearsal.'); };
  return {
    runLayerSource: (request, signal) => executeWorkerLayerSource(request, runner, signal),
    status: unavailable,
    propose: unavailable,
    experiment: unavailable,
    imageEdit: unavailable,
    cancel: unavailable,
  };
}

function samplingGrid(mask: Raster, working: Raster): Raster {
  return mask.width === working.width && mask.height === working.height
    ? mask : resizeRgbaBilinear(mask, working.width, working.height);
}

/** The binary ink (0/1) on the working grid. */
export function rehearsalInkLabels(ink: Raster, working: Raster): Uint8Array {
  const sampled = samplingGrid(ink, working);
  return Uint8Array.from({ length: working.width * working.height }, (_, i) => Number(sampled.data[i * 4]! > 128));
}

function erodedInk(ink: Raster, working: Raster): Uint8Array {
  return erode(rehearsalInkLabels(ink, working), working.width, working.height, 2).map(value => value * 255);
}

function simulatedSam(ink: Raster, working: Raster, mask?: SimulatedSamMask): SceneModelTools {
  const alpha = mask ? mask(rehearsalInkLabels(ink, working), working.width, working.height) : erodedInk(ink, working);
  return {
    segmentText: async () => [{
      width: working.width, height: working.height, alpha, score: 0.95, scoreKind: 'detector-confidence',
    }],
  };
}

function editSeed(item: RehearsalCase, native: Raster, working: Raster) {
  const [left, top, right, bottom] = item.seedBox;
  const x = Math.max(0, Math.floor(left * working.width / native.width) - 12);
  const y = Math.max(0, Math.floor(top * working.height / native.height) - 12);
  return pixelBoxToNormalizedBox({
    x, y,
    width: Math.min(working.width, Math.ceil(right * working.width / native.width) + 12) - x,
    height: Math.min(working.height, Math.ceil(bottom * working.height / native.height) + 12) - y,
  }, working);
}

function frameMask(alpha: Uint8Array, matte: ResolvedMatte, working: Raster, native: Raster): Uint8Array {
  const { x, y, width, height } = matte.roi;
  const full = new Uint8Array(working.width * working.height);
  for (let row = 0; row < height; row++) {
    full.set(alpha.subarray(row * width, (row + 1) * width), (y + row) * working.width + x);
  }
  return resampleRetainedMask(full, working.width, working.height, native.width, native.height);
}

async function writeMask(path: string, geometry: Raster, alpha: Uint8Array): Promise<void> {
  const data = new Uint8Array(alpha.length * 4);
  for (let i = 0; i < alpha.length; i++) {
    const value = alpha[i]!;
    data.set([value, value, value, 255], i * 4);
  }
  await writePngRgba(path, { width: geometry.width, height: geometry.height, data });
}

export function replayRehearsalCandidate(
  candidate: Pick<RenderedLayerCandidate, 'proposal' | 'alpha' | 'nativeReplay' | 'crop'> & { readonly preserveCoverage?: true },
  matte: ResolvedMatte,
  working: Raster,
  native: Raster,
  scope?: MatteWriteScope,
) {
  const admitted = new Uint8Array(native.width * native.height);
  const writeScope = matte.writeScope ?? scope;
  const result = applyNativePatch(native, {
    sourceSize: { width: working.width, height: working.height },
    roi: matte.roi,
    patch: candidate.crop,
    workingSource: { width: matte.roi.width, height: matte.roi.height, data: sliceDestinationRoi(working, matte.roi) },
    mask: candidate.alpha,
    band: matte.band,
    detail: candidate.proposal.detail,
    nativeReplay: candidate.nativeReplay,
    ...(candidate.preserveCoverage ? { preserveCoverage: true, preserveAlpha: true } as const : {}),
    ...(writeScope ? { nativeWriteLimit: (roi: PixelRect) => writeScope('native-roi', roi, native) } : {}),
    featherPx: 0,
  }, undefined, false, undefined, admitted);
  if (admitted.some(Boolean)) return { result, admitted };
  // The legacy replay has no admission observer. Audit its exterior against the possible
  // write footprint, and keep that upper bound out of the exact coverage metrics.
  const edge = candidate.nativeReplay?.kind === 'edge' ? candidate.nativeReplay.matte : undefined;
  const possibleWrites = edge
    ? edge.alpha.map((value, i) => Math.max(value, edge.edge === 'open' ? edge.band[i]! : 0))
    : candidate.alpha;
  const envelope = frameMask(possibleWrites, matte, working, native);
  const limit = writeScope?.('native-roi', { x: 0, y: 0, width: native.width, height: native.height }, native);
  if (limit) {
    for (let i = 0; i < envelope.length; i++) envelope[i] = Math.min(envelope[i]!, limit[i]!);
  }
  return { result, admitted: null, envelope };
}

export function rehearsalWorkingRaster(native: Raster, nativeReplay: boolean): Raster {
  if (!nativeReplay) return native;
  const scale = Math.min(1, 1024 / Math.max(native.width, native.height));
  if (scale === 1) return native;
  const width = Math.max(1, Math.round(native.width * scale));
  const height = Math.max(1, Math.round(native.height * scale));
  return { width, height, data: downsampleWholePhotoRgba(native.data, native.width, native.height, width, height) };
}

/** Builds the simulated SAM mask (0/255) from the binary working-grid ink; absent, the ink is eroded by 2 px. */
export type SimulatedSamMask = (ink: Uint8Array, width: number, height: number) => Uint8Array;

/**
 * How the planted mark is grounded. `legacyNoRemovalContext` grounds it with no request context, as the harness did
 * before 2026-12-09 (q4-groundctx); the default passes the context a live removal turn passes, so removal-only
 * grounding paths run offline too.
 */
export type RemovalGroundingMode = (
  | { readonly kind: 'classical' }
  | { readonly kind: 'simulation'; readonly mask?: SimulatedSamMask }
  | { readonly kind: 'fixture'; readonly directory: string; readonly native?: Sam31Runner; readonly measure?: true }
) & { readonly legacyNoRemovalContext?: true };

const REHEARSAL_INTENT = 'Remove the mark.';

function rehearsalRemovalLayer(near: SceneNormalizedBox, detail: Extract<Layer, { kind: 'patch' }>['detail'],
  inpaintQualified: boolean): Extract<Layer, { kind: 'patch' }> {
  return {
    id: 'remove-planted-mark', kind: 'patch', where: { part: 'planted-mark' },
    source: { op: 'remove-mark', params: { ...near, inpaintQualified, ventGuard: false } }, detail,
  };
}

/** A native read over the in-memory source, standing in for the editor's canvas read a live removal turn passes. */
export function rehearsalNativeMarkRead(native: Raster, onRead?: () => void): NativeMarkRead {
  return {
    size: { width: native.width, height: native.height },
    read: async roi => {
      onRead?.();
      return sliceDestinationRoi(native, roi);
    },
  };
}

/**
 * Grounds the planted mark. By default the request context comes from the live builder (`groundLayerProgramQueries`
 * over the one-layer removal program the rehearsal runs), and a native read is attached on a native-mark removal as
 * `createSceneModelQueryResolver` does live.
 */
export async function groundRehearsalMark(scene: SceneModel, query: PartQuery, near: SceneNormalizedBox,
  options: { readonly legacyNoRemovalContext?: true; readonly nativeMarkRead?: NativeMarkRead } = {},
): Promise<PartGroundingResult> {
  if (options.legacyNoRemovalContext) return scene.groundPartQuery('planted-mark', query);
  const layer = rehearsalRemovalLayer(near, 'none', true);
  const program: LayerProgram = {
    programId: 'rehearsal', sourceSha256: '', steerEpoch: 0,
    intent: [{ id: 'intent-remove-planted-mark', say: REHEARSAL_INTENT, layerId: layer.id }],
    queries: [{ id: 'planted-mark', query }], pre: [layer], reframe: null, post: [], attempts: [],
  };
  let grounded = null as PartGroundingResult | null;
  await groundLayerProgramQueries(program, async (entry, signal, context) => {
    const { nativeMarkRead } = options;
    grounded = await scene.groundPartQuery(entry.id, entry.query, signal,
      context?.nativeMarkRemoval && nativeMarkRead ? { ...context, nativeMarkRead } : context);
    return grounded.status === 'resolved'
      ? { kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } }
      : { kind: 'missing', id: entry.id, query: entry.query, noun: entry.id, reason: grounded.reason };
  }, new AbortController().signal, REHEARSAL_INTENT);
  if (!grounded) throw new Error('The rehearsal grounding did not resolve the planted mark.');
  return grounded;
}

type SegmentTools = SceneModelTools & {
  segmentInteractive?(prompt: {
    box: SceneNormalizedBox;
    foreground: readonly (readonly [number, number])[];
    background: readonly (readonly [number, number])[];
  }, signal: AbortSignal): Promise<readonly SceneRawSegmentMask[] | null>;
};

export async function groundCase(item: RehearsalCase, path: string, mode: RemovalGroundingMode,
  sourcePath = join(path, 'marked.png'), limitRetainedGrid = false) {
  const physicsV2 = item.id.startsWith('v2-');
  const native = await readImageRgba(physicsV2 ? await developmentPath(sourcePath) : sourcePath);
  if (physicsV2 && mode.kind === 'fixture') {
    await developmentPath(join(mode.directory, `${item.id}.json.gz`), !!mode.native);
    if (mode.native) await developmentPath(join(mode.directory, `${item.id}.json.gz.tmp`), true);
  }
  const working = rehearsalWorkingRaster(native, item.group === 'native' || (limitRetainedGrid && item.group === 'retained'));
  const pixels = encodeGeneralImagePixels(working.width, working.height, working.data);
  if (!pixels) throw new Error(`Invalid working raster for ${item.id}.`);
  const near = editSeed(item, native, working);
  const fixture = mode.kind === 'fixture'
    ? await rehearsalSamFixture(mode.directory, item.id, mode.native) : undefined;
  const workerTools: SegmentTools | undefined = fixture
    && createWorkerSceneModelTools(pixels, rehearsalSourceSha(working.data), fixture.segmenter);
  const queries: { prompt: 'text' | 'box' | 'interactive'; masks: readonly SceneRawSegmentMask[] | null }[] = [];
  let nativeReads = 0;
  let tools = workerTools;
  if (workerTools && mode.kind === 'fixture' && mode.measure) {
    tools = {
      ...workerTools,
      async segmentText(text, signal) {
        const masks = await workerTools.segmentText!(text, signal);
        queries.push({ prompt: 'text', masks });
        return masks;
      },
      async segmentBox(box, label, signal) {
        const masks = await workerTools.segmentBox!(box, label, signal);
        queries.push({ prompt: 'box', masks });
        return masks;
      },
      ...(workerTools.segmentInteractive ? {
        async segmentInteractive(prompt, signal) {
          const masks = await workerTools.segmentInteractive!(prompt, signal);
          queries.push({ prompt: 'interactive', masks });
          return masks;
        },
      } : {}),
    };
  } else if (mode.kind === 'simulation' && item.grounding === 'find' && item.erodedSam) {
    tools = simulatedSam(await readImageRgba(join(path, 'ink.png')), working, mode.mask);
  }
  const scene = buildTier0SceneModel({ pixels, nativeSize: native, documentRevision: item.id, tools });
  if (!scene) throw new Error(`Could not build a scene for ${item.id}.`);
  const query: PartQuery = item.grounding === 'find'
    ? { kind: 'find', noun: item.noun ?? 'red overlay text', count: 'all', near }
    : { kind: 'mark-stroke', near };
  const grounded = await groundRehearsalMark(scene, query, near, mode.legacyNoRemovalContext
    ? { legacyNoRemovalContext: true } : { nativeMarkRead: rehearsalNativeMarkRead(native, () => nativeReads++) });
  const probe = queries.length === 0;
  if (mode.kind === 'fixture' && mode.measure && probe) {
    // Classical grounding does not call SAM. Probe the same near box without changing its edit route.
    await tools!.segmentBox!(near, undefined, AbortSignal.timeout(90_000));
  }
  await fixture?.finish();
  return { native, working, pixels, scene, near, grounded, queries, probe, nativeReads };
}

async function captureMasks(item: RehearsalCase, path: string, mode: RemovalGroundingMode) {
  const { working, queries, probe, grounded } = await groundCase(item, path, mode);
  const [ink, footprint] = await Promise.all([
    readImageRgba(join(path, 'ink.png')), readImageRgba(join(path, 'footprint.png')),
  ]);
  const labels = samplingGrid(ink, working);
  const support = samplingGrid(footprint, working);
  const sam = (masks: readonly SceneRawSegmentMask[] | null) =>
    measureSamMask(maskUnion(masks, working.width, working.height), labels, support);
  return {
    id: item.id, group: item.group, grounding: item.grounding, status: grounded.status, probe,
    simulatedEnabled: item.grounding === 'find' && item.erodedSam,
    simulated: measureSamMask(erodedInk(ink, working), labels, support),
    queries: queries.map(({ prompt, masks }) => ({
      prompt, masks: masks?.length ?? 0,
      areas: (masks ?? []).map(mask => mask.alpha.reduce((count, alpha) => count + Number(alpha >= 128), 0)),
      ...sam(masks),
    })),
    union: sam(queries.flatMap(query => query.masks ?? [])),
    selectedSam: probe ? null : measureSamMask(
      grounded.status === 'resolved' && grounded.parts[0]?.provenance === 'tier1-sam'
        ? grounded.parts[0].markCore ?? grounded.parts[0].mask.resolveWorkingMask() : new Uint8Array(working.width * working.height),
      labels, support,
    ),
  };
}

export interface RemovalIdentity {
  inputRgbaSha256: string;
  sceneDigest: string;
  matteAlphaSha256?: string;
  routedRgbaSha256?: string;
  nativeKeepSha256?: string;
  nativeWriteAlphaSha256?: string;
  workingWriteAlphaSha256?: string;
  removalMethod?: string;
  workerRemovalMethod?: number;
  candidateDraftsSha256?: string;
  outcome: string;
}

function sceneDigest(scene: SceneModel) {
  const { tier0ElapsedMs: _elapsed, ...tierState } = scene.tierState;
  const parts = scene.listParts().map(({ mask, markCore, writeScope, ...part }) => ({
    ...part, mask: rehearsalSourceSha(mask.resolveWorkingMask()), grown: mask.alreadyGrown, regionId: mask.regionId,
    markCore: markCore && rehearsalSourceSha(markCore),
    writeScope: writeScope && rehearsalSourceSha(writeScope('working', { x: 0, y: 0, width: scene.source.width, height: scene.source.height })),
  }));
  return rehearsalSourceSha(Buffer.from(JSON.stringify({ tierState, parts, scene: scene.toCompactDescription(),
    grids: scene.listGrids(), geometry: scene.geometry, atlas: scene.toPartAtlas().listPartMeta?.() })));
}

export function rehearsalRasterDigest(raster: Raster) {
  return createHash('sha256').update(`${raster.width}x${raster.height}:`).update(raster.data).digest('hex');
}

export interface CompetitionIdentityTrace {
  readonly concurrency: number;
  calls: number;
  peak: number;
  gridPixels?: number;
}

interface IdentityCapture {
  readonly sourcePath?: string;
  readonly competition?: CompetitionIdentityTrace;
  readonly onRouted?: (preview: Raster, keep: Raster, preserveCoverage?: true) => void;
  readonly onCompetition?: (frame: RehearsalCompetitionFrame) => Promise<void>;
  readonly smoothSurfaceEvidence?: NonNullable<RunLayerCompetitionInput['smoothSurface']>['evidence'];
  result?: RemovalIdentity;
}

export interface RehearsalObservation {
  readonly ground?: Awaited<ReturnType<typeof groundCase>>;
  readonly signal?: AbortSignal;
  readonly substitute?: (atlas: PartAtlas) => PartAtlas;
  readonly competition?: (result: NonNullable<Awaited<ReturnType<typeof runLayerCompetition>>>, matte: ResolvedMatte,
    scope: MatteWriteScope | undefined) => void;
  /** Compete on the ranker-configured production route (previews shared, ranking deferred); see `rehearsalRankingOptions`. */
  readonly finalistPath?: true;
}

/**
 * The competition's ranking settings. The rehearsal default (`false`) shares no previews, so a contested removal keeps
 * its physical leader. `true` is what production passes when a ranker is configured (layerProgramFlow `canDeferRanking`):
 * the $0 signal rule may pick the challenger, and a signal tie comes back as pending `finalists` without calling a ranker.
 */
export function rehearsalRankingOptions(finalistPath: boolean): { sharePreviews: boolean; deferRanking?: true } {
  return finalistPath ? { sharePreviews: true, deferRanking: true } : { sharePreviews: false };
}

export interface RehearsalCompetitionFrame {
  readonly native: Raster;
  readonly working: Raster;
  readonly keepGrid: Raster;
  readonly competition: LayerCompetitionResult | null;
  readonly matte?: ResolvedMatte;
  readonly draft: (candidate: RenderedLayerCandidate) => Raster;
}

// Bound working-grid solver work while keeping coverage of broad masks through the local fallback.
const LANDING_WORKER_MATTE_PIXELS = 128 * 128;

export function landingUsesRemovalWorker(size: Pick<PixelRect, 'width' | 'height'>, nativeKeep: boolean) {
  return nativeKeep || size.width * size.height <= LANDING_WORKER_MATTE_PIXELS;
}

export function resolveRehearsalRemoval(atlas: PartAtlas, near: Awaited<ReturnType<typeof groundCase>>['near'],
  detail: Extract<Layer, { kind: 'patch' }>['detail'], inpaintQualified: boolean,
) {
  const layer = rehearsalRemovalLayer(near, detail, inpaintQualified);
  const intent = REHEARSAL_INTENT;
  const resolved = resolveRunnerMatte(layer.where, layer.protect, atlas, 'working');
  const legacyScope = scopeTools?.removalScope(resolved, layer, atlas, intent);
  const matte = scopeTools?.applyRemovalScope(resolved, 'working', legacyScope) ?? resolved;
  return { layer, intent, matte, scope: matte.writeScope ?? legacyScope };
}

export async function rehearseCase(item: RehearsalCase, path: string, worker: GeneralImageWorkerPort, mode: RemovalGroundingMode,
  identity?: IdentityCapture, options: number | RehearsalObservation = 300_000, landing?: { readonly nativeKeep: boolean }) {
  const observation = typeof options === 'object' ? options : undefined;
  const competitionTimeoutMs = typeof options === 'number' ? options : 300_000;
  const start = performance.now();
  const physicsV2 = item.id.startsWith('v2-');
  if (physicsV2) await developmentPath(path);
  const { native, working, pixels, scene, near, grounded } = observation?.ground
    ?? await groundCase(item, path, mode, identity?.sourcePath, !!landing);
  if (landing?.nativeKeep && (native.width * native.height !== 16_000_000 || native === working)) {
    throw new Error(`Landing case ${item.id} requires a 16 MP source and a separate working grid.`);
  }
  const keepGrid = landing && !landing.nativeKeep ? working : native;
  if (identity) identity.result = { inputRgbaSha256: rehearsalRasterDigest(native), sceneDigest: sceneDigest(scene), outcome: 'no-winner' };
  const failed = async (reason: string): Promise<Record<string, Attempt>> => {
    if (identity?.result) identity.result.outcome = reason;
    await identity?.onCompetition?.({ native, working, keepGrid, competition: null, draft: () => keepGrid });
    return { routed: { delivered: false, wallSeconds: (performance.now() - start) / 1000, reason } };
  };
  if (grounded.status !== 'resolved' && !observation?.substitute) return failed(`${grounded.status}: ${grounded.reason}`);
  const measuredAtlas = scene.toPartAtlas();
  const atlas = observation?.substitute?.(measuredAtlas) ?? measuredAtlas;
  const { layer, intent, matte, scope } = resolveRehearsalRemoval(atlas, near,
    item.group === 'native' && (!landing || landing.nativeKeep) ? 'preserve-hf' : 'none', !landing);
  if (!matte.reliable || !matte.roi.width || !matte.roi.height) return failed('Grounding returned no reliable matte.');
  if (!matte.alpha.some(Boolean)) return failed('The mark is outside the admitted removal scope.');
  const landingWorker = landing && landingUsesRemovalWorker(matte.roi, landing.nativeKeep);
  if (identity?.result) {
    identity.result.matteAlphaSha256 = rehearsalSourceSha(frameMask(matte.alpha, matte, working, keepGrid));
  } else if (!physicsV2 && !observation) {
    await writeMask(join(path, 'edit.png'), native, frameMask(matte.alpha, matte, working, native));
  }
  let workerRemovalMethod: number | undefined;
  let active = 0;
  const trace = identity?.competition;
  const measuredWorker: GeneralImageWorkerPort = identity ? {
    ...worker,
    async runLayerSource(request, signal) {
      if (trace) {
        trace.calls++;
        trace.peak = Math.max(trace.peak, ++active);
      }
      try {
        const result = await worker.runLayerSource!(request, signal);
        if (request.kind === 'remove-mark' && result.kind === 'pixels') workerRemovalMethod = result.measurements.removalMethod;
        return result;
      } finally {
        if (trace) active--;
      }
    },
  } : worker;
  const runSource = createGeneralImageProgramWorkerSources(measuredWorker, {
    source: { ...pixels, id: item.id, name: 'Development photo', role: 'source' },
    workingBytes: working.data,
    nativeSize: native,
    assets: [],
    layerSources: !landing ? ['remove-mark', 'donor', 'lama'] : landingWorker ? ['remove-mark'] : [],
    sceneModel: scene,
    taskId: item.id,
    // The shared local sandbox can take longer on large, fragmented mattes under load.
    signal: observation?.signal ?? AbortSignal.timeout(competitionTimeoutMs),
    dispatchGenerativeSource: async () => { throw new Error('Generative sources are disabled in rehearsal.'); },
  });
  const workingLimit = scope?.('working', matte.roi, working);
  if (trace) trace.gridPixels = working.width * working.height;
  const proposals = proposeLayerCandidates(layer, {
    inpaintDonorAvailable: !landing, inpaintLamaAvailable: !landing, markRemovalAvailable: true,
  });
  const competition = await runLayerCompetition({
    ...(trace ? { sandboxConcurrency: trace.concurrency } : {}),
    layer, intent, baseRaster: working, matte, runSource,
    signal: observation?.signal,
    ...(workingLimit ? { writeLimit: () => workingLimit } : {}),
    ...(identity?.smoothSurfaceEvidence && !landing ? { smoothSurface: {
      evidence: identity.smoothSurfaceEvidence,
      confirmNative: (candidate: RenderedLayerCandidate) =>
        replayRehearsalCandidate(candidate, matte, working, native, scope).result !== native,
    } } : {}),
    stage: { atlas, grid: 'working', frame: null },
    proposals: landing ? proposals.filter(proposal => proposal.id === `${layer.id}:baseline` || proposal.sourceKind === 'fill:match-ring') : proposals,
    ...rehearsalRankingOptions(observation?.finalistPath === true),
  });
  if (!competition) return failed('The local removal sources returned no draft.');
  observation?.competition?.(competition, matte, scope);
  if (identity?.result) {
    const winner = competition.winner;
    const replay = keepGrid === working ? null : replayRehearsalCandidate(winner, matte, working, native, scope);
    await identity.onCompetition?.({
      native, working, keepGrid, competition, matte,
      draft: candidate => candidate === winner ? (replay?.result ?? winner.raster) : keepGrid === working
        ? candidate.raster : replayRehearsalCandidate(candidate, matte, working, native, scope).result,
    });
    identity.onRouted?.(winner.raster, replay?.result ?? winner.raster, winner.preserveCoverage);
    const alpha = workingLimit ? winner.alpha.map((value, i) => Math.min(value, workingLimit[i]!)) : winner.alpha;
    const writeDigest = rehearsalSourceSha(replay?.admitted ?? replay?.envelope ?? frameMask(alpha, matte, working, keepGrid));
    Object.assign(identity.result, {
      outcome: 'delivered',
      routedRgbaSha256: rehearsalRasterDigest(winner.raster),
      ...(landing && !landing.nativeKeep ? { workingWriteAlphaSha256: writeDigest } : {
        nativeKeepSha256: rehearsalRasterDigest(replay?.result ?? winner.raster), nativeWriteAlphaSha256: writeDigest,
      }),
      ...(trace ? {
        candidateDraftsSha256: rehearsalSourceSha(Buffer.from(JSON.stringify({
          candidates: competition.candidates.map(candidate => ({
            proposal: candidate.proposal,
            raster: rehearsalRasterDigest(candidate.raster),
            patch: rehearsalRasterDigest(candidate.crop),
            alpha: rehearsalSourceSha(candidate.alpha),
          })),
          refused: competition.refused,
        }))),
      } : {}),
      removalMethod: winner.proposal.sourceKind,
      workerRemovalMethod,
    });
    return {};
  }
  if (observation) return {};
  const wallSeconds = (performance.now() - start) / 1000;
  const attempts: Record<string, Attempt> = {};
  for (const candidate of competition.candidates) {
    if (physicsV2 && candidate !== competition.winner) continue;
    const method = candidate.proposal.id.split(':').at(-1)!;
    const replay = native === working ? null : replayRehearsalCandidate(candidate, matte, working, native, scope);
    const result = replay?.result ?? candidate.raster;
    const effectiveAlpha = workingLimit ? candidate.alpha.map((value, i) => Math.min(value, workingLimit[i]!)) : candidate.alpha;
    const applied = frameMask(effectiveAlpha, matte, working, native);
    const admitted = replay?.admitted;
    const envelope = replay?.envelope;
    const attempt = {
      delivered: true, wallSeconds, reason: candidate.proposal.sourceKind,
      measuredScore: candidate.score.compositeScore, passedHardChecks: candidate.score.passedHardChecks,
    };
    if (!physicsV2) {
      await writePngRgba(join(path, `${method}.png`), result);
      await writeMask(join(path, `${method}-edit.png`), native, applied);
      if (admitted) await writeMask(join(path, `${method}-admitted.png`), native, admitted);
      if (envelope) await writeMask(join(path, `${method}-envelope.png`), native, envelope);
      attempts[method] = attempt;
    }
    if (candidate === competition.winner) {
      if (physicsV2) {
        for (const name of ['routed', 'routed-edit', ...(admitted ? ['routed-admitted'] : []),
          ...(envelope ? ['routed-envelope'] : [])]) await developmentPath(join(path, `${name}.png`), true);
      }
      await writePngRgba(join(path, 'routed.png'), result);
      await writeMask(join(path, 'routed-edit.png'), native, applied);
      if (admitted) await writeMask(join(path, 'routed-admitted.png'), native, admitted);
      if (envelope) await writeMask(join(path, 'routed-envelope.png'), native, envelope);
      const roi = normRectToPixelRect(near, working.width, working.height);
      const core = (atlas as MarkAtlas).getMarkCore?.({ part: 'planted-mark' }, 'working', roi);
      const advisory = core && scope && advisoryTools?.measureAdjacentMarkResidual({
        before: working, after: candidate.raster, matte, core, roi, layerId: layer.id, scope: scope('working', roi),
      });
      let outsidePreviewPixelsChanged = 0;
      if (physicsV2) {
        const previewMask = frameMask(effectiveAlpha, matte, working, working);
        for (let i = 0; i < previewMask.length; i++) {
          if (previewMask[i]) continue;
          const byte = i * 4;
          if (working.data[byte] !== candidate.raster.data[byte]
            || working.data[byte + 1] !== candidate.raster.data[byte + 1]
            || working.data[byte + 2] !== candidate.raster.data[byte + 2]
            || working.data[byte + 3] !== candidate.raster.data[byte + 3]) outsidePreviewPixelsChanged++;
        }
      }
      attempts.routed = { ...attempt, adjacentResidualPixels: advisory ? advisory.score : 0,
        ...(physicsV2 ? { outsidePreviewPixelsChanged } : {}) };
    }
  }
  for (const refused of competition.refused) {
    const method = refused.proposal.id.split(':').at(-1)!;
    attempts[method] = { delivered: false, wallSeconds, reason: refused.reason };
  }
  return attempts;
}

async function measurePhysicsGrounding(item: RehearsalCase, path: string, mode: RemovalGroundingMode) {
  const { grounded, working, scene } = await groundCase(item, path, mode);
  const [ink, footprint] = await Promise.all(['ink', 'footprint'].map(async name => {
    const source = await developmentPath(join(path, `${name}.png`));
    return samplingGrid(await readImageRgba(source), working);
  }));
  const alpha = new Uint8Array(working.width * working.height);
  if (grounded.status === 'resolved') {
    const { roi, alpha: cropped } = resolveRunnerMatte({ part: 'planted-mark' }, undefined, scene.toPartAtlas(), 'working');
    for (let row = 0; row < roi.height; row++) {
      alpha.set(cropped.subarray(row * roi.width, (row + 1) * roi.width), (roi.y + row) * working.width + roi.x);
    }
  }
  return { id: item.id, group: item.group, grounding: item.grounding, status: grounded.status,
    measures: measureSamMask(alpha, ink!, footprint!) };
}

export function rehearsalMaskMode(item: RehearsalCase, directory: string): RemovalGroundingMode {
  return item.id.startsWith('v2-') && item.grounding === 'mark-stroke'
    ? { kind: 'classical' } : { kind: 'fixture', directory };
}

async function scoreRehearsal(out: string, physicsV2: boolean): Promise<void> {
  if (physicsV2) {
    const { stdout } = await exec(resolveIsolatedPython(), [python, 'score', '--physics-v2', '--out', out]);
    process.stdout.write(stdout);
    return;
  }
  const { stdout: summary } = await exec(resolveIsolatedPython(), [python, 'score', '--out', out], { maxBuffer: 1024 * 1024 });
  type ScoredCase = RehearsalCase & { readonly methods: Record<string, Attempt & { readonly outsideMaxDelta: number; maskedDeltaE2000?: number }> };
  const scorePath = join(out, 'scores.json');
  const cases = JSON.parse(await readFile(scorePath, 'utf8')) as ScoredCase[];
  for (const item of cases) {
    const path = join(out, item.id);
    const [clean, ink, source] = await Promise.all([
      readImageRgba(join(path, 'clean.png')), readImageRgba(join(path, 'truth.png')), readImageRgba(join(path, 'marked.png')),
    ]);
    const support: number[] = [];
    for (let i = 0; i < ink.data.length; i += 4) if (ink.data[i]! > 4) support.push(i);
    for (const [method, attempt] of Object.entries(item.methods)) {
      const output = attempt.delivered ? await readImageRgba(join(path, `${method}.png`)) : source;
      let delta = 0;
      for (const i of support) {
        delta += ciede2000Rgb(
          clean.data[i]!, clean.data[i + 1]!, clean.data[i + 2]!,
          output.data[i]!, output.data[i + 1]!, output.data[i + 2]!,
        );
      }
      attempt.maskedDeltaE2000 = delta / support.length;
    }
  }
  const routedDeltaE = cases.reduce((sum, item) => sum + item.methods.routed!.maskedDeltaE2000!, 0) / cases.length;
  const withAdvisory = cases.filter(item => (item.methods.routed?.adjacentResidualPixels ?? 0) > 0).length;
  const report = summary + `Mean routed CIEDE2000: ${routedDeltaE.toFixed(3)}\n`
    + `Routed drafts with an adjacent mark advisory: ${withAdvisory}/${cases.length}\n`;
  await writeFile(scorePath, JSON.stringify(cases, null, 2) + '\n');
  await writeFile(join(out, 'summary.txt'), report);
  process.stdout.write(report);
  const exteriorViolation = cases.find(item => Object.values(item.methods).some(attempt => attempt.outsideMaxDelta > 0));
  if (exteriorViolation) throw new Error(`${exteriorViolation.id} changed pixels outside its mask or changed source alpha.`);
}

async function main() {
  const { values } = parseArgs({ options: {
    out: { type: 'string' }, 'photo-root': { type: 'string' }, 'docker-image': { type: 'string' },
    'docker-context': { type: 'string', default: 'colima-gimpshop-image-agent' },
    'score-existing': { type: 'boolean' }, 'prepared': { type: 'boolean' }, revision: { type: 'string' },
    'sam-fixtures': { type: 'string' }, 'simulate-sam': { type: 'boolean' }, 'physics-v2': { type: 'boolean' },
    'capture-masks': { type: 'boolean' }, 'measure-masks': { type: 'boolean' }, memory: { type: 'string' },
    'sam31-python': { type: 'string' }, 'sam31-checkpoint': { type: 'string' }, 'sam31-code-root': { type: 'string' },
    'legacy-no-removal-context': { type: 'boolean' },
  } });
  const legacy = values['legacy-no-removal-context'] ? { legacyNoRemovalContext: true } as const : {};
  if (!values.out) throw new Error('Supply --out.');
  const out = resolve(values.out);
  const physicsV2 = values['physics-v2'] === true;
  if (physicsV2) {
    await developmentPath(values.out, !values.prepared && !values['score-existing']);
    if (values['simulate-sam']) throw new Error('The physics bank uses saved local SAM responses for find.');
  }
  if (values['score-existing']) return scoreRehearsal(out, physicsV2);
  if (!values['prepared'] && !values['photo-root']) throw new Error('Supply --photo-root or --prepared.');
  const capture = values['capture-masks'];
  const measure = values['measure-masks'];
  if (values['simulate-sam'] && (capture || measure || values['sam-fixtures'])) {
    throw new Error('--simulate-sam cannot be combined with real-mask capture, measurement or replay.');
  }
  const fixtureBank = physicsV2 ? './physics-v2-sam-fixtures' : './rehearsal-sam-fixtures';
  const directory = resolve(values['sam-fixtures'] ?? fileURLToPath(new URL(fixtureBank, import.meta.url)));
  if (physicsV2) await developmentPath(values['sam-fixtures'] ?? directory, !!capture);
  const { stdout: sha } = await exec('git', ['rev-parse', values.revision ?? 'HEAD']);
  const revision = sha.trim();
  await mkdir(out, { recursive: true });
  if (!values['prepared']) await exec(resolveIsolatedPython(), [python, 'prepare', '--out', out, '--photo-root', values['photo-root']!,
    ...(physicsV2 ? ['--physics-v2'] : [])]);
  const cases = physicsV2 ? await readPhysicsCases<RehearsalCase>(out)
    : JSON.parse(await readFile(join(out, 'cases.json'), 'utf8')) as RehearsalCase[];
  if (capture || measure) {
    const { 'sam31-python': samPython, 'sam31-checkpoint': checkpoint, 'sam31-code-root': codeRoot } = values;
    if (capture && (!samPython || !checkpoint || !codeRoot)) throw new Error('Supply all three --sam31-* paths for capture.');
    const native = capture ? new Sam31Runner({ python: samPython!, checkpoint: checkpoint!, codeRoot: codeRoot! }) : undefined;
    try {
      await native?.warmup(AbortSignal.timeout(120_000));
      const model = native?.snapshot();
      if (model && model.state !== 'ready') throw new Error('The fixed local SAM 3.1 worker could not start.');
      const measurements = [];
      for (const item of cases) {
        const path = join(out, item.id);
        if (physicsV2) {
          if (capture && item.grounding === 'mark-stroke') continue;
          const mode = { ...capture ? { kind: 'fixture' as const, directory, native } : rehearsalMaskMode(item, directory), ...legacy };
          const measurement = await measurePhysicsGrounding(item, path, mode);
          measurements.push(measurement);
          process.stdout.write(`${item.id} ${measurement.status}\n`);
        } else {
          const measurement = await captureMasks(item, path, { kind: 'fixture', directory, native, measure: true, ...legacy });
          measurements.push(measurement);
          process.stdout.write(`${item.id} ${measurement.status} ${measurement.queries.map(query => query.masks).join(',')}\n`);
        }
      }
      const samMetrics = join(out, 'sam-metrics.json');
      if (physicsV2) await developmentPath(samMetrics, true);
      await writeFile(samMetrics, JSON.stringify({ revision, model, measurements }, null, 2) + '\n');
      if (physicsV2) return;
      const { stdout } = await exec(resolveIsolatedPython(), [python, 'sam-summary', '--out', out]);
      await writeFile(join(out, 'sam-summary.txt'), stdout);
      process.stdout.write(stdout);
    } finally {
      await native?.close();
    }
    return;
  }
  const tag = values['docker-image'];
  if (!tag) throw new Error('Supply --docker-image for removal scoring.');
  const dockerContext = values['docker-context']!;
  const { stdout } = await exec('docker', ['--context', dockerContext, 'image', 'inspect', tag, '--format', '{{.Id}}']);
  const imageId = stdout.trim();
  const results: Record<string, Record<string, Attempt>> = {};
  const runPath = join(out, 'run.json'), attemptsPath = join(out, 'attempts.json');
  if (physicsV2) await Promise.all([developmentPath(runPath, true), developmentPath(attemptsPath, true)]);
  const saveAttempts = () => writeFile(attemptsPath, JSON.stringify(results, null, 2) + '\n');
  const backend = startOfflineRunner(imageId, dockerContext, rehearsalDockerMemory(values.memory));
  try {
    const worker = offlineWorker(backend.runner);
    for (const item of cases) {
      const mode = { ...values['simulate-sam'] ? { kind: 'simulation' } as const : rehearsalMaskMode(item, directory), ...legacy };
      const attempts = await rehearseCase(item, join(out, item.id), worker, mode);
      if (physicsV2) backend.assertHealthy();
      results[item.id] = attempts;
      if (physicsV2) await saveAttempts();
      process.stdout.write(`${item.id} ${attempts.routed?.reason ?? 'refused'}\n`);
    }
  } finally {
    await backend.close();
  }
  await writeFile(runPath, JSON.stringify({ imageId, tag, revision,
    masks: values['simulate-sam'] ? 'simulation' : physicsV2 ? 'fixture-and-classical' : 'fixture',
    ...values['legacy-no-removal-context'] ? { groundingContext: 'legacy-none' } : {} }) + '\n');
  if (!physicsV2) await saveAttempts();
  await scoreRehearsal(out, physicsV2);
}

if (isEntryModule(import.meta.url)) await main();
