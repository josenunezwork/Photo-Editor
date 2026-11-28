/** Run the local removal sources without a planner, image service or judge. */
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
import type { Layer, MatteWriteScope, PartQuery, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveGroundedMark } from '@/lib/automation/generalImage/matteExpr';
import { measureAdjacentMarkResidual, normRectToPixelRect } from '@/lib/automation/generalImage/measuredVerification';
import { applyRetainedMaskedPatch, resampleRetainedMask } from '@/lib/automation/generalImage/operationPlanRunner';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { applyRemovalScope, removalScope } from '@/lib/automation/generalImage/removalScope';
import { buildTier0SceneModel, pixelBoxToNormalizedBox, type SceneModelTools } from '@/lib/automation/generalImage/sceneModel';
import { proposeLayerCandidates, runLayerCompetition, type RenderedLayerCandidate } from '@/lib/automation/generalImage/sources/compete';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import type { GeneralImageExperimentOutcome, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { erode } from '@/lib/marketplace/morphology';
import { executeWorkerLayerSource } from '../generalImageWorker/layerSourceExecutor';
import { prepareGeneralImageProgram } from '../generalImageWorker/pythonPreludes';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from '../generalImageWorker/pythonToolContext';
import type { GeneralImageComputeRunner } from '../generalImageWorker/service';
import { ciede2000Rgb } from './forge';
import { readImageRgba, resizeRgbaBilinear, writePngRgba } from './imageIo';

const exec = promisify(execFile);
const python = fileURLToPath(new URL('./rehearseStructuredRemoval.py', import.meta.url));
interface Attempt {
  readonly delivered: boolean;
  readonly wallSeconds: number;
  readonly reason?: string;
  readonly measuredScore?: number;
  readonly passedHardChecks?: boolean;
  readonly adjacentResidualPixels?: number;
}
interface RehearsalCase {
  readonly id: string;
  readonly group: string;
  readonly seedBox: readonly [number, number, number, number];
  readonly grounding: 'find' | 'mark-stroke';
  readonly erodedSam: boolean;
}

const DRIVER = `
import io, json, sys
import bootstrap
input_stream = sys.stdin
for line in input_stream:
    sys.stdin = io.StringIO(line)
    try:
        result = bootstrap.main()
    except ValueError as error:
        result = bootstrap.diagnostic(error, 'runtime', '')
    print(json.dumps(result), flush=True)
`;

function startOfflineRunner(image: string, dockerContext: string) {
  const process = spawn('docker', [
    '--context', dockerContext, 'run', '--pull', 'never', '--rm', '-i', '--network', 'none',
    '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--pids-limit', '32', '--memory', '512m', '--cpus', '1', '--user', '65534:65534',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=67108864', '--workdir', '/opt/gimpshop',
    '--entrypoint', 'python', image, '-u', '-c', DRIVER,
  ], { stdio: ['pipe', 'pipe', 'inherit'] });
  const completed = once(process, 'close');
  const replies = createInterface({ input: process.stdout })[Symbol.asyncIterator]();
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
      const line = replies.next();
      process.stdin.write(JSON.stringify({ ...request, program: prepared.program }) + '\n');
      const reply = await line;
      if (reply.done) throw new Error('The offline sandbox exited during an experiment.');
      return JSON.parse(reply.value) as GeneralImageExperimentOutcome;
    },
  };
  return {
    runner,
    async close() {
      process.stdin.end();
      const [code] = await completed;
      if (code !== 0) throw new Error(`Offline sandbox exited with code ${code}.`);
    },
  };
}

const resolveRunnerMatte = adaptResolveMatteForRunner();

function offlineWorker(runner: GeneralImageComputeRunner): GeneralImageWorkerPort {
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

function simulatedSam(ink: Raster, working: Raster): SceneModelTools {
  const alpha = new Uint8Array(working.width * working.height);
  const sampled = ink.width === working.width && ink.height === working.height
    ? ink : resizeRgbaBilinear(ink, working.width, working.height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = Number(sampled.data[i * 4]! > 128);
  const core = erode(alpha, working.width, working.height, 2).map(value => value * 255);
  return {
    segmentText: async () => [{
      width: working.width, height: working.height, alpha: core, score: 0.95, scoreKind: 'detector-confidence',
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
  candidate: Pick<RenderedLayerCandidate, 'proposal' | 'alpha' | 'nativeReplay' | 'crop'>,
  matte: ResolvedMatte,
  working: Raster,
  native: Raster,
  scope?: MatteWriteScope,
) {
  const admitted = new Uint8Array(native.width * native.height);
  const result = applyRetainedMaskedPatch(native, {
    sourceSize: { width: working.width, height: working.height },
    roi: matte.roi,
    patch: candidate.crop,
    workingSource: { width: matte.roi.width, height: matte.roi.height, data: sliceDestinationRoi(working, matte.roi) },
    mask: candidate.alpha,
    band: matte.band,
    detail: candidate.proposal.detail,
    nativeReplay: candidate.nativeReplay,
    ...(scope ? { nativeWriteLimit: roi => scope('native-roi', roi) } : {}),
    featherPx: 0,
  }, undefined, false, undefined, admitted);
  return { result, admitted };
}

export function rehearsalWorkingRaster(native: Raster, nativeReplay: boolean): Raster {
  if (!nativeReplay) return native;
  const scale = Math.min(1, 1024 / Math.max(native.width, native.height));
  if (scale === 1) return native;
  const width = Math.max(1, Math.round(native.width * scale));
  const height = Math.max(1, Math.round(native.height * scale));
  return { width, height, data: downsampleWholePhotoRgba(native.data, native.width, native.height, width, height) };
}

async function rehearseCase(item: RehearsalCase, path: string, worker: GeneralImageWorkerPort) {
  const start = performance.now();
  const native = await readImageRgba(join(path, 'marked.png'));
  const working = rehearsalWorkingRaster(native, item.group === 'native');
  const pixels = encodeGeneralImagePixels(working.width, working.height, working.data);
  if (!pixels) throw new Error(`Invalid working raster for ${item.id}.`);
  const tools = item.grounding === 'find' && item.erodedSam
    ? simulatedSam(await readImageRgba(join(path, 'ink.png')), working) : undefined;
  const scene = buildTier0SceneModel({ pixels, nativeSize: native, documentRevision: item.id, tools });
  if (!scene) throw new Error(`Could not build a scene for ${item.id}.`);
  const near = editSeed(item, native, working);
  const query: PartQuery = item.grounding === 'find'
    ? { kind: 'find', noun: 'red overlay text', count: 'all', near }
    : { kind: 'mark-stroke', near };
  const grounded = await scene.groundPartQuery('planted-mark', query);
  const failed = (reason: string): Record<string, Attempt> => ({
    routed: { delivered: false, wallSeconds: (performance.now() - start) / 1000, reason },
  });
  if (grounded.status !== 'resolved') return failed(`${grounded.status}: ${grounded.reason}`);
  const atlas = scene.toPartAtlas();
  const layer: Extract<Layer, { kind: 'patch' }> = {
    id: 'remove-planted-mark',
    kind: 'patch',
    where: { part: 'planted-mark' },
    source: { op: 'remove-mark', params: { ...near, inpaintQualified: true, ventGuard: false } },
    detail: item.group === 'native' ? 'preserve-hf' : 'none',
  };
  const resolved = resolveRunnerMatte(layer.where, layer.protect, atlas, 'working');
  const intent = 'Remove the mark.';
  const scope = removalScope(resolved, layer, atlas, intent);
  const matte = applyRemovalScope(resolved, 'working', scope);
  if (!matte.reliable || !matte.roi.width || !matte.roi.height) return failed('Grounding returned no reliable matte.');
  if (!matte.alpha.some(Boolean)) return failed('The mark is outside the admitted removal scope.');
  await writeMask(join(path, 'edit.png'), native, frameMask(matte.alpha, matte, working, native));
  const runSource = createGeneralImageProgramWorkerSources(worker, {
    source: { ...pixels, id: item.id, name: 'Development photo', role: 'source' },
    workingBytes: working.data,
    nativeSize: native,
    assets: [],
    layerSources: ['remove-mark', 'donor', 'lama'],
    sceneModel: scene,
    taskId: item.id,
    signal: AbortSignal.timeout(90_000),
    dispatchGenerativeSource: async () => { throw new Error('Generative sources are disabled in rehearsal.'); },
  });
  const competition = await runLayerCompetition({
    layer, intent, baseRaster: working, matte, runSource,
    stage: { atlas, grid: 'working', frame: null },
    proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true }),
    sharePreviews: false,
  });
  if (!competition) return failed('The local removal sources returned no draft.');
  const wallSeconds = (performance.now() - start) / 1000;
  const attempts: Record<string, Attempt> = {};
  for (const candidate of competition.candidates) {
    const method = candidate.proposal.id.split(':').at(-1)!;
    const replay = native === working ? null : replayRehearsalCandidate(candidate, matte, working, native, scope);
    const result = replay?.result ?? candidate.raster;
    const applied = frameMask(candidate.alpha, matte, working, native);
    const admitted = replay?.admitted;
    const attempt = {
      delivered: true, wallSeconds, reason: candidate.proposal.sourceKind,
      measuredScore: candidate.score.compositeScore, passedHardChecks: candidate.score.passedHardChecks,
    };
    await writePngRgba(join(path, `${method}.png`), result);
    await writeMask(join(path, `${method}-edit.png`), native, applied);
    if (admitted) await writeMask(join(path, `${method}-admitted.png`), native, admitted);
    attempts[method] = attempt;
    if (candidate === competition.winner) {
      await writePngRgba(join(path, 'routed.png'), result);
      await writeMask(join(path, 'routed-edit.png'), native, applied);
      if (admitted) await writeMask(join(path, 'routed-admitted.png'), native, admitted);
      const roi = normRectToPixelRect(near, working.width, working.height);
      const core = resolveGroundedMark(layer.where, atlas, 'working', roi, 'core');
      const advisory = core && matte.scope && measureAdjacentMarkResidual({
        before: working, after: candidate.raster, matte, core, roi, layerId: layer.id, scope: matte.scope('working', roi),
      });
      attempts.routed = { ...attempt, adjacentResidualPixels: advisory ? advisory.score : 0 };
    }
  }
  for (const refused of competition.refused) {
    const method = refused.proposal.id.split(':').at(-1)!;
    attempts[method] = { delivered: false, wallSeconds, reason: refused.reason };
  }
  return attempts;
}

async function scoreRehearsal(out: string): Promise<void> {
  const { stdout: summary } = await exec('python3', [python, 'score', '--out', out], { maxBuffer: 1024 * 1024 });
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
  const withAdvisory = Object.values(JSON.parse(await readFile(join(out, 'attempts.json'), 'utf8')) as Record<string, Record<string, Attempt>>)
    .filter(attempts => (attempts.routed?.adjacentResidualPixels ?? 0) > 0).length;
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
  } });
  if (!values.out) throw new Error('Supply --out.');
  const out = resolve(values.out);
  if (values['score-existing']) return scoreRehearsal(out);
  if ((!values['prepared'] && !values['photo-root']) || !values['docker-image']) {
    throw new Error('Supply --docker-image and either --photo-root or --prepared.');
  }
  const dockerContext = values['docker-context']!;
  const tag = values['docker-image'];
  const { stdout } = await exec('docker', ['--context', dockerContext, 'image', 'inspect', tag, '--format', '{{.Id}}']);
  const imageId = stdout.trim();
  await mkdir(out, { recursive: true });
  if (!values['prepared']) await exec('python3', [python, 'prepare', '--out', out, '--photo-root', values['photo-root']!]);
  const cases = JSON.parse(await readFile(join(out, 'cases.json'), 'utf8')) as RehearsalCase[];
  const results: Record<string, Record<string, Attempt>> = {};
  const backend = startOfflineRunner(imageId, dockerContext);
  try {
    const worker = offlineWorker(backend.runner);
    for (const item of cases) {
      const attempts = await rehearseCase(item, join(out, item.id), worker);
      results[item.id] = attempts;
      process.stdout.write(`${item.id} ${attempts.routed?.reason ?? 'refused'}\n`);
    }
  } finally {
    await backend.close();
  }
  const { stdout: sha } = await exec('git', ['rev-parse', values.revision ?? 'HEAD']);
  await writeFile(join(out, 'run.json'), JSON.stringify({ imageId, tag, revision: sha.trim() }) + '\n');
  await writeFile(join(out, 'attempts.json'), JSON.stringify(results, null, 2) + '\n');
  await scoreRehearsal(out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
