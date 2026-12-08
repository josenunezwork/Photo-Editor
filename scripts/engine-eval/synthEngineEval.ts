/**
 * Synthetic whole-engine suite: drives procedural scenes with exact truth through the real worker service, client
 * and task controller (as Ask does) on loopback, with three outside boundaries scripted (`synthEngineAdapters.ts`),
 * and returns one scorecard. $0: paid image edits throw and every non-loopback fetch throws and is counted.
 *
 * Run: VITE_AGENTIC_BUILD=true npx vite-node --script scripts/engine-eval/synthEngineEval.ts -- --out <dir> [--seed N] [--runner stub|host-python]
 *
 * The default runner is the stub runner: worker layer sources refuse, in-process sources still run, so the suite
 * needs neither Docker nor Python. A stub-runner score never stands for the default route a person gets from Ask.
 * VITE_AGENTIC_BUILD=true is required outside vitest: without it the client refuses the image worker.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import type {
  GeneralImageAsset,
  GeneralImageCanvasPort,
  GeneralImageExperimentOutcome,
  GeneralImageExperimentRequest,
  GeneralImageTaskView,
} from '@/lib/automation/generalImage/types';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { GeneralImageRuntimeUnavailableError } from '../generalImageWorker/dockerRunner';
import { prepareGeneralImageProgram } from '../generalImageWorker/pythonPreludes';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from '../generalImageWorker/pythonToolContext';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner } from '../generalImageWorker/service';
import { isEntryModule } from '../lib/isEntryModule';
import {
  createSynthBackend,
  createSynthSam,
  SYNTH_PLANNED_REMOVAL_SOURCE,
  SYNTH_MODEL_MODES,
  type SynthAdapterLog,
  type SynthModelMode,
  type SynthSamOptions,
  type SynthScriptOptions,
} from './synthEngineAdapters';
import { buildSynthScenes, SYNTH_SCENE_IDS, type SynthScene, type SynthSceneId } from './synthEngineScenes';

export type SynthRunnerName = 'stub' | 'host-python';
/** Named engine stages a scene run can pass through; `reached` lists the ones observed, in this order. */
export const SYNTH_STAGES = ['scene-build', 'competition', 'witness-read', 'review', 'repair', 'keep'] as const;
export type SynthStage = typeof SYNTH_STAGES[number];

export interface SynthSceneScore {
  readonly scene: SynthSceneId;
  /** Mean absolute level (0..255, RGB) of the delivered draft against the truth inside the edit zone; null when no draft. */
  readonly truthError: number | null;
  /** The same measure for the untouched source, so a reader sees how much of the gap the engine closed. */
  readonly sourceTruthError: number;
  /** Pixels (any RGB channel moved) outside the zone the edit may write; protected pixels count here too. */
  readonly changedOutsideZone: number | null;
  /** Largest single-channel change on protected pixels. */
  readonly protectedMaxChange: number | null;
  readonly outputSize: Readonly<{ width: number; height: number }> | null;
  readonly delivery: Readonly<{
    phase: string; basis: string | null; verdict: string | null; unmet: readonly string[];
    terminalReason: string | null; stopReason: string | null; modelRefusal: string | null; keep: string;
  }>;
  readonly modelTurns: Readonly<Record<SynthModelMode, number>>;
  readonly promptBytes: Readonly<Record<SynthModelMode, number>>;
  /** Review turns whose prompt carried verification-dossier lines. */
  readonly dossierReviews: number;
  readonly refusedReplies: readonly string[];
  readonly sources: readonly string[];
  readonly reached: readonly SynthStage[];
  readonly samQueries: number;
}

export interface SynthScorecard {
  readonly suite: 'synth-engine-v1';
  readonly seed: number;
  /** Which compute runner ran: `stub` means worker layer sources refused and only in-process sources ran. */
  readonly runner: SynthRunnerName;
  readonly scenes: readonly SynthSceneScore[];
  readonly totals: Readonly<{
    outsideFetches: number;
    imageEditCalls: number;
    modelTurns: number;
    promptBytes: number;
    meanTruthError: number | null;
    changedOutsideZone: number;
    protectedMaxChange: number;
    delivered: number;
    reachedStages: readonly SynthStage[];
  }>;
  readonly composite: string;
}

export interface RunSynthEngineEvalOptions {
  readonly scenes?: readonly SynthScene[];
  readonly seed?: number;
  readonly runner?: SynthRunnerName | GeneralImageComputeRunner;
  readonly script?: SynthScriptOptions;
  readonly sam?: SynthSamOptions;
  /** Wall time per scene; kept out of the scorecard so two runs compare equal. */
  readonly onSceneTime?: (scene: SynthSceneId, ms: number) => void;
}

const ORIGIN = 'http://127.0.0.1:6312';
const PAIRED = 'http://127.0.0.1:48732';
const TOKEN = 'e'.repeat(64);
const WORKER_IMAGE_ID = `sha256:${'c'.repeat(64)}`;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const DEFAULT_SEED = 1010;

// ── 1. Runners ──────────────────────────────────────────────────────────────

/** Worker sources refuse as if no sandbox ran; in-process sources (match-ring, guided patch, component-local) run. */
export function createSynthStubRunner(): GeneralImageComputeRunner {
  return {
    available: async () => true,
    qualifiedPythonTools: () => null,
    experiment: async () => ({
      kind: 'refused',
      diagnostic: { stage: 'runtime', code: 'runtime-unavailable', exceptionClass: null, programLine: null },
    }),
    cancel: async () => {},
  };
}

const PYTHON_BOOTSTRAP = `
import base64, json, sys
import numpy as np

payload = json.loads(sys.stdin.read())
images = {}
source_id = None
for asset in payload["assets"]:
    raw = base64.b64decode(asset["rgbaBase64"])
    arr = np.frombuffer(raw, dtype=np.uint8).reshape((asset["height"], asset["width"], 4)).copy()
    images[asset["id"]] = arr
    if asset["role"] == "source" and source_id is None:
        source_id = asset["id"]

ns = {}
exec(compile(payload["program"], "<worker-layer-source>", "exec"), ns)
res = ns["edit"](images, {"sourceAssetId": source_id})
pixels = np.asarray(res["pixels"], dtype=np.uint8)
sys.stdout.write(json.dumps({
    "kind": "candidate",
    "pixels": {"width": int(pixels.shape[1]), "height": int(pixels.shape[0]), "rgbaBase64": base64.b64encode(pixels.tobytes()).decode("ascii")},
    "report": {"summary": str(res.get("summary", "ok")), "measurements": {str(k): float(v) for k, v in dict(res.get("measurements", {})).items() if isinstance(v, (int, float))}},
}))
`;

/** Runs the worker's prepared layer-source programs under the isolated host Python (no Docker, no network). */
export function createSynthHostPythonRunner(): GeneralImageComputeRunner {
  const run = promisify(execFile);
  const tools = qualifiedGeneralImagePythonTools({ imageId: WORKER_IMAGE_ID, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION });
  return {
    available: async () => true,
    qualifiedPythonTools: () => tools,
    async experiment(request: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome> {
      if (!parseGeneralImageExperimentRequest(request)) throw new GeneralImageRuntimeUnavailableError();
      const prepared = prepareGeneralImageProgram(request.program);
      if (!prepared) return { kind: 'refused', diagnostic: { stage: 'compile', code: 'resource-limit', exceptionClass: null, programLine: null } };
      const child = run(resolveIsolatedPython(), ['-I', '-c', PYTHON_BOOTSTRAP], { maxBuffer: 32 * 1024 * 1024, signal });
      child.child.stdin?.end(JSON.stringify({ program: prepared.program, assets: request.assets }));
      const { stdout } = await child;
      return JSON.parse(stdout) as GeneralImageExperimentOutcome;
    },
    cancel: async () => {},
  };
}

// ── 2. Loopback wiring ──────────────────────────────────────────────────────

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => (address && typeof address === 'object' ? resolvePort(address.port) : reject(new Error('No loopback port.'))));
    });
  });
}

/** Wraps fetch: the paired address goes to this run's port, loopback passes, anything else throws and is counted. */
function installOfflineFetch(port: number): { outside: () => number; restore: () => void } {
  const original = globalThis.fetch;
  let outside = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw);
    if (!LOOPBACK.has(url.hostname)) {
      outside += 1;
      throw new Error(`Synthetic suite is offline: refused ${url.protocol}//${url.hostname}.`);
    }
    const headers = new Headers(init?.headers);
    if (!headers.has('Origin')) headers.set('Origin', ORIGIN);
    return original(raw.replace(PAIRED, `http://127.0.0.1:${port}`), { ...init, headers });
  }) as typeof fetch;
  return { outside: () => outside, restore: () => { globalThis.fetch = original; } };
}

function assetOf(scene: SynthScene): GeneralImageAsset {
  const encoded = encodeGeneralImagePixels(scene.source.width, scene.source.height, scene.source.rgba);
  if (!encoded) throw new Error(`Scene ${scene.id} did not encode.`);
  return Object.freeze({ id: 'source', name: `${scene.id}.png`, role: 'source' as const, ...encoded });
}

/** A canvas that always captures the scene and accepts every publication (the stub canvas Keep can reach). */
function stubCanvas(scene: SynthScene, asset: GeneralImageAsset, published: string[]): GeneralImageCanvasPort {
  let revision = 1;
  const documentId = `synth-${scene.id}`;
  return {
    capture: async () => ({ binding: { documentId, revision, generation: 1 }, asset, sourceKey: `src-${revision}` }),
    publish: async request => {
      revision += 1;
      published.push(request.form);
      return {
        status: 'published', form: request.form, historyEntryId: `hist-${revision}`, layerId: `layer-${revision}`,
        binding: { documentId, revision, generation: 1 }, sourceKey: `src-${revision}`,
      };
    },
  };
}

// ── 3. Scoring ──────────────────────────────────────────────────────────────

interface Draft { readonly width: number; readonly height: number; readonly rgba: Uint8Array }

function selectedDraft(view: GeneralImageTaskView): Draft | null {
  const candidate = view.candidates.find(item => item.id === view.selectedCandidateId) ?? view.candidates.at(-1);
  if (!candidate) return null;
  const rgba = decodeGeneralImagePixels(candidate.pixels);
  return rgba ? { width: candidate.pixels.width, height: candidate.pixels.height, rgba } : null;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Mean absolute RGB level against the truth inside the zone, on the output grid (`origin` maps it to the source). */
function zoneError(scene: SynthScene, image: Draft): number | null {
  const { truth, outputOrigin, editZone } = scene;
  if (image.width !== truth.width || image.height !== truth.height) return null;
  let sum = 0, count = 0;
  for (let y = 0; y < truth.height; y += 1) {
    for (let x = 0; x < truth.width; x += 1) {
      if (!editZone[(y + outputOrigin.y) * scene.source.width + x + outputOrigin.x]) continue;
      const o = (y * truth.width + x) * 4;
      sum += Math.abs(image.rgba[o]! - truth.rgba[o]!) + Math.abs(image.rgba[o + 1]! - truth.rgba[o + 1]!) + Math.abs(image.rgba[o + 2]! - truth.rgba[o + 2]!);
      count += 3;
    }
  }
  return count === 0 ? 0 : round3(sum / count);
}

function outsideAndProtected(scene: SynthScene, image: Draft): { outside: number; protectedMax: number } | null {
  const { source, outputOrigin, editZone, protectedMask, truth } = scene;
  if (image.width !== truth.width || image.height !== truth.height) return null;
  let outside = 0, protectedMax = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const s = (y + outputOrigin.y) * source.width + x + outputOrigin.x;
      const o = (y * image.width + x) * 4;
      const delta = Math.max(
        Math.abs(image.rgba[o]! - source.rgba[s * 4]!),
        Math.abs(image.rgba[o + 1]! - source.rgba[s * 4 + 1]!),
        Math.abs(image.rgba[o + 2]! - source.rgba[s * 4 + 2]!),
      );
      if (delta > 0 && !editZone[s]) outside += 1;
      if (protectedMask[s]) protectedMax = Math.max(protectedMax, delta);
    }
  }
  return { outside, protectedMax };
}

function sourceAsDraft(scene: SynthScene): Draft {
  const { truth, outputOrigin, source } = scene;
  const rgba = new Uint8Array(truth.width * truth.height * 4);
  for (let y = 0; y < truth.height; y += 1) {
    const from = ((y + outputOrigin.y) * source.width + outputOrigin.x) * 4;
    rgba.set(source.rgba.subarray(from, from + truth.width * 4), y * truth.width * 4);
  }
  return { width: truth.width, height: truth.height, rgba };
}

/** The patch sources the scripted planner asked for, by layer id (JSON), to tell when the engine replaced one. */
function planned(scene: SynthScene): Array<[string, string]> {
  return scene.plan.remove ? [['l-remove', JSON.stringify(SYNTH_PLANNED_REMOVAL_SOURCE)]] : [];
}

function describeSource(source: object): string {
  if ('fill' in source) return `fill:${Array.isArray(source.fill) ? 'rgb' : String(source.fill)}`;
  if ('op' in source) return `op:${String(source.op)}`;
  if ('inpaint' in source) return `inpaint:${String(source.inpaint)}`;
  if ('generative' in source) return 'generative';
  return 'asset';
}

const zeroModes = (): Record<SynthModelMode, number> =>
  Object.fromEntries(SYNTH_MODEL_MODES.map(mode => [mode, 0])) as Record<SynthModelMode, number>;

// ── 4. The suite ────────────────────────────────────────────────────────────

/** Runs every scene through one loopback service and returns the scorecard; wall time stays out of it. */
export async function runSynthEngineEval(options: RunSynthEngineEvalOptions = {}): Promise<SynthScorecard> {
  const seed = options.seed ?? DEFAULT_SEED;
  const scenes = options.scenes ?? buildSynthScenes(seed);
  const runnerName: SynthRunnerName = typeof options.runner === 'object' ? 'stub' : options.runner ?? 'stub';
  const runner = typeof options.runner === 'object' ? options.runner
    : runnerName === 'host-python' ? createSynthHostPythonRunner() : createSynthStubRunner();
  const log: SynthAdapterLog = { turns: [], imageEditCalls: 0, samCalls: 0, samNouns: [] };
  let current: SynthScene = scenes[0]!;
  const port = await freePort();
  const service = createGeneralImageWorkerService({
    origin: ORIGIN, port, token: TOKEN, workerId: 'synth-engine-eval',
    backend: createSynthBackend(() => current, log, options.script),
    runner,
    sam31: createSynthSam(() => current, log, options.sam),
  });
  const offline = installOfflineFetch(port);
  const results: SynthSceneScore[] = [];
  try {
    await service.listen();
    const client = createGeneralImageWorkerClient(`${PAIRED}#${TOKEN}`);
    for (const scene of scenes) {
      current = scene;
      const started = Date.now();
      results.push(await runScene(scene, client, log));
      options.onSceneTime?.(scene.id, Date.now() - started);
    }
  } finally {
    offline.restore();
    await service.close().catch(() => undefined);
  }
  return scorecard(seed, runnerName, results, offline.outside(), log.imageEditCalls);
}

async function runScene(scene: SynthScene, client: ReturnType<typeof createGeneralImageWorkerClient>, log: SynthAdapterLog): Promise<SynthSceneScore> {
  const asset = assetOf(scene);
  const published: string[] = [];
  const turnStart = log.turns.length;
  const samStart = log.samCalls;
  const controller = createGeneralImageTaskController(client, stubCanvas(scene, asset, published), {
    createTaskId: () => `synth-${scene.id}`,
  });
  let view: GeneralImageTaskView;
  let keep = 'not-offered';
  try {
    await controller.start({
      goal: scene.goal,
      assets: [asset],
      binding: { documentId: `synth-${scene.id}`, revision: 1, generation: 1 },
      nativeSourceSize: { width: scene.source.width, height: scene.source.height },
      sharePreviews: true,
      sourceKey: 'src-1',
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_000_000,
    });
    view = controller.getSnapshot();
    if (view.candidates.length > 0 && view.phase !== 'failed') {
      // A draft the critic left in doubt is kept the way a person keeps it in Ask: an explicit human Keep.
      const kept = await controller.keep(view.layerProgramVerdict?.state === 'look' ? 'human' : undefined);
      keep = kept.status;
    }
  } finally {
    controller.dispose();
  }
  const turns = log.turns.slice(turnStart);
  const modelTurns = zeroModes();
  const promptBytes = zeroModes();
  for (const turn of turns) {
    modelTurns[turn.mode] += 1;
    promptBytes[turn.mode] += turn.promptTextBytes;
  }
  const draft = selectedDraft(view);
  const measured = draft ? outsideAndProtected(scene, draft) : null;
  const program = view.layerProgram;
  const plannedSources = new Map(planned(scene).map(([id, source]) => [id, source]));
  const deliveredLayers = [...(program?.pre ?? []), ...(program?.post ?? [])];
  const replacedSource = deliveredLayers.some(layer => layer.kind === 'patch' && plannedSources.has(layer.id)
    && plannedSources.get(layer.id) !== JSON.stringify(layer.source));
  const workerOutcomes = view.workerSourceOutcomes ?? [];
  const sources = [...new Set([
    ...deliveredLayers.map(layer => `layer:${layer.kind === 'patch' ? describeSource(layer.source) : `adjust:${layer.node.type}`}`),
    ...workerOutcomes.map(outcome => `worker:${outcome.kind}:${outcome.refused ? 'refused' : 'ran'}`),
  ])].sort();
  const reachedSet = new Set<SynthStage>();
  if (turns.some(turn => turn.mode === 'plan' || turn.mode === 'diff')) reachedSet.add('scene-build');
  // The competition shows as a pairwise rank turn, as more than one worker candidate, or as a delivered layer whose
  // source is not the one the planner asked for (the measured competition replaced it).
  if (modelTurns.rank > 0 || workerOutcomes.length > 1 || replacedSource) reachedSet.add('competition');
  const witnessRead = (view.regionalRepairTrace ?? []).some(event => event.route === 'witness');
  if (witnessRead || turns.some(turn => turn.mode === 'review' && turn.dossierPresent)) reachedSet.add('witness-read');
  if (turns.some(turn => turn.mode === 'review' && turn.admission === 'accepted')) reachedSet.add('review');
  if (turns.some(turn => turn.mode === 'repair' && turn.admission === 'accepted')) reachedSet.add('repair');
  if (keep === 'published') reachedSet.add('keep');
  return {
    scene: scene.id,
    truthError: draft ? zoneError(scene, draft) : null,
    sourceTruthError: zoneError(scene, sourceAsDraft(scene)) ?? 0,
    changedOutsideZone: measured?.outside ?? null,
    protectedMaxChange: measured?.protectedMax ?? null,
    outputSize: draft ? { width: draft.width, height: draft.height } : null,
    delivery: {
      phase: view.phase,
      basis: view.delivery?.basis ?? null,
      verdict: view.layerProgramVerdict?.state ?? null,
      unmet: [...(view.unmet ?? [])],
      terminalReason: view.terminalReason ?? null,
      stopReason: view.delivery?.stopReason ?? null,
      modelRefusal: view.modelRefusalCause ?? null,
      keep,
    },
    modelTurns,
    promptBytes,
    dossierReviews: turns.filter(turn => turn.mode === 'review' && turn.dossierPresent).length,
    refusedReplies: turns.filter(turn => turn.admission !== 'accepted').map(turn => `${turn.mode}: ${turn.admission}`),
    sources,
    reached: SYNTH_STAGES.filter(stage => reachedSet.has(stage)),
    samQueries: log.samCalls - samStart,
  };
}

function scorecard(seed: number, runner: SynthRunnerName, scenes: readonly SynthSceneScore[], outsideFetches: number, imageEditCalls: number): SynthScorecard {
  const errors = scenes.map(scene => scene.truthError).filter((value): value is number => value !== null);
  const meanTruthError = errors.length ? round3(errors.reduce((a, b) => a + b, 0) / errors.length) : null;
  const changedOutsideZone = scenes.reduce((sum, scene) => sum + (scene.changedOutsideZone ?? 0), 0);
  const protectedMaxChange = Math.max(0, ...scenes.map(scene => scene.protectedMaxChange ?? 0));
  const delivered = scenes.filter(scene => scene.truthError !== null).length;
  const modelTurns = scenes.reduce((sum, scene) => sum + Object.values(scene.modelTurns).reduce((a, b) => a + b, 0), 0);
  const promptBytes = scenes.reduce((sum, scene) => sum + Object.values(scene.promptBytes).reduce((a, b) => a + b, 0), 0);
  const reachedStages = SYNTH_STAGES.filter(stage => scenes.some(scene => scene.reached.includes(stage)));
  const composite = [
    `runner=${runner}`, `seed=${seed}`, `delivered=${delivered}/${scenes.length}`,
    `meanTruthErr=${meanTruthError ?? 'n/a'}`, `outside=${changedOutsideZone}`, `protectedMax=${protectedMaxChange}`,
    `turns=${modelTurns}`, `promptKB=${Math.round(promptBytes / 1024)}`, `fetchOut=${outsideFetches}`, `paid=${imageEditCalls}`,
    `reached=${reachedStages.join(',') || 'none'}`,
  ].join(' ');
  return {
    suite: 'synth-engine-v1', seed, runner, scenes,
    totals: { outsideFetches, imageEditCalls, modelTurns, promptBytes, meanTruthError, changedOutsideZone, protectedMaxChange, delivered, reachedStages },
    composite,
  };
}

// ── 5. CLI ──────────────────────────────────────────────────────────────────

const FORBIDDEN_OUT = /holdout|heldout|held[-_]out|engine-baselines/iu;
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Refuses an output folder inside the repository or on a held-out or baseline path (also through symlinks). */
export function admitSynthOutDir(out: string, repoRoot = REPO_ROOT): string {
  const absolute = resolve(out);
  let real = absolute;
  try { real = realpathSync(absolute); } catch { /* a new folder has no real path yet */ }
  if (FORBIDDEN_OUT.test(absolute) || FORBIDDEN_OUT.test(real)) throw new Error('Refusing a held-out or baseline output path.');
  for (const candidate of [absolute, real]) {
    const inside = relative(repoRoot, candidate);
    if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) throw new Error('Refusing an output path inside the repository.');
  }
  return absolute;
}

export function formatSynthTable(card: SynthScorecard): string {
  const rows = card.scenes.map(scene => [
    scene.scene.padEnd(13),
    String(scene.truthError ?? '-').padStart(7),
    String(scene.sourceTruthError).padStart(7),
    String(scene.changedOutsideZone ?? '-').padStart(7),
    String(scene.protectedMaxChange ?? '-').padStart(5),
    `${scene.delivery.phase}/${scene.delivery.verdict ?? '-'}/${scene.delivery.keep}`.padEnd(30),
    SYNTH_MODEL_MODES.filter(mode => scene.modelTurns[mode]).map(mode => `${mode}${scene.modelTurns[mode]}`).join(' ').padEnd(22),
    scene.reached.join(','),
  ].join(' '));
  return [
    `scene         err     srcErr  outside prot  delivery                       turns                  reached`,
    ...rows,
    card.composite,
  ].join('\n');
}

async function main(argv: readonly string[]): Promise<void> {
  const args = argv.filter(arg => arg !== '--');
  const value = (flag: string) => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : undefined; };
  const out = value('--out');
  if (!out) throw new Error('Usage: synthEngineEval.ts --out <dir outside the repo> [--seed N] [--runner stub|host-python]');
  const outDir = admitSynthOutDir(out);
  const seed = Number(value('--seed') ?? DEFAULT_SEED);
  if (!Number.isSafeInteger(seed)) throw new Error('--seed must be an integer.');
  const runner = value('--runner') ?? 'stub';
  if (runner !== 'stub' && runner !== 'host-python') throw new Error('--runner must be stub or host-python.');
  const times: Record<string, number> = {};
  const card = await runSynthEngineEval({ seed, runner, scenes: buildSynthScenes(seed, SYNTH_SCENE_IDS), onSceneTime: (id, ms) => { times[id] = ms; } });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'synth-engine-scorecard.json'), `${JSON.stringify({ ...card, wallMs: times }, null, 2)}\n`);
  process.stdout.write(`${formatSynthTable(card)}\n`);
}

if (isEntryModule(import.meta.url)) {
  void main(process.argv.slice(2)).then(() => process.exit(process.exitCode ?? 0), error => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
