/**
 * Synthetic whole-engine suite: drives procedural scenes with exact truth through the real worker service, client
 * and task controller (as Ask does) on loopback, with three outside boundaries scripted (`synthEngineAdapters.ts`),
 * and returns one scorecard. $0: every non-loopback fetch throws and is counted. Paid image edits throw, except on a
 * scene with a `paid` block, where the person's consent and task allowance are set and `imageEdit` is the real Gemini
 * service over a stub fetcher (no request leaves the process; `synthEngineAdapters.ts`).
 *
 * Run: VITE_AGENTIC_BUILD=true npx vite-node --script scripts/engine-eval/synthEngineEval.ts -- --out <dir> [--seed N] [--runner stub|host-python] [--scenes base|all] [--lama none|stub]
 *
 * The default runner is the stub runner: worker layer sources refuse, in-process sources still run, so the suite
 * needs neither Docker nor Python. A stub-runner score never stands for the default route a person gets from Ask.
 * By default neither runner offers LaMa (no `inpaintRegion` revision, no `lamaNative`), so `inpaint:lama` and the
 * guided patch, which needs a passing LaMa candidate, are not reached. `--lama stub` (host-python only) qualifies
 * `inpaintRegion` and gives the service the deterministic harmonic-fill stand-in of `synthEngineLama.ts`: it shows the
 * LaMa route and the guided patch work end to end, never how real LaMa scores. The card's `runnerOffers` says what was
 * offered.
 * Every scene runs on its own service (own segmenter memo, own task state), so a scene scores the same alone and in
 * the full run. VITE_AGENTIC_BUILD=true is required outside vitest: without it the client refuses the image worker.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { renderRetainedOperationPreviewTone, renderRetainedOperationRaster } from '@/lib/automation/generalImage/operationPlanRunner';
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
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
import {
  GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools,
} from '../generalImageWorker/pythonToolContext';
import { programLineWithoutPrelude } from '../generalImageWorker/pythonPreludes';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type LamaNativeWorkerRunner } from '../generalImageWorker/service';
import { isEntryModule } from '../lib/isEntryModule';
import {
  createSynthBackend,
  createSynthSam,
  SYNTH_PAID_CALL_CEILING_MICROS,
  SYNTH_PLANNED_REMOVAL_SOURCE,
  SYNTH_MODEL_MODES,
  type SynthAdapterLog,
  type SynthModelMode,
  type SynthModelTurnRecord,
  type SynthReviewProbe,
  type SynthTruthReading,
  type SynthSamOptions,
  type SynthScriptOptions,
} from './synthEngineAdapters';
import type { NormRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { createSynthStubLama } from './synthEngineLama';
import { buildSynthScenes, SYNTH_ALL_SCENE_IDS, SYNTH_SCENE_IDS, type SynthRaster, type SynthScene, type SynthSceneId } from './synthEngineScenes';

/** `custom` is any runner object a caller passes; `runnerLabel` names it. */
export type SynthRunnerName = 'stub' | 'host-python' | 'custom';
/** `stub` gives the host-python runner the in-process LaMa stand-in (`synthEngineLama.ts`); `none` offers no LaMa. */
export type SynthLamaMode = 'none' | 'stub';
/**
 * Named engine stages a scene run can pass through; `reached` lists the ones observed, in this order. `paid-call` is a
 * regional paid call dispatched (any route), `paid-comparison` the paid-against-local decision after it, `delta-review`
 * a review turn after an admitted repair turn, `native-keep` a Keep the canvas rendered on a native photo larger than
 * the working one.
 */
export const SYNTH_STAGES = [
  'scene-build', 'competition', 'witness-read', 'paid-call', 'paid-comparison', 'review', 'repair', 'delta-review', 'keep', 'native-keep',
] as const;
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
  /** Per mode that ran: contract and agy wire sizes per turn (mean and maximum), image parts by MIME type, wire cap. */
  readonly prompt: Readonly<Partial<Record<SynthModelMode, SynthPromptScore>>>;
  /**
   * The old per-mode sum of contract text bytes over every turn, kept for one wave so earlier baselines stay comparable.
   * It grows with the turn count, so a runner that stops early looks cheaper on it; read `prompt` instead.
   */
  readonly legacyPromptBytes: Readonly<Record<SynthModelMode, number>>;
  /** Review turns whose prompt carried verification-dossier lines. */
  readonly dossierReviews: number;
  /** Advisory missed-sibling boxes (0..10000 grid) the first review that listed any was given; empty when none did. */
  readonly missedSiblingBoxes: readonly (readonly [number, number, number, number])[];
  readonly refusedReplies: readonly string[];
  readonly sources: readonly string[];
  readonly reached: readonly SynthStage[];
  readonly samQueries: number;
  /** Paid regional calls of this scene; null on a scene that does not allow them. */
  readonly paid: SynthPaidScore | null;
  /** The repair turn and the review after it; null when no repair turn ran. */
  readonly repair: SynthRepairScore | null;
  /** Draft against the native Keep; null on a scene without a native photo or when nothing was kept. */
  readonly keep: SynthKeepScore | null;
  /** Grain and edge of the removal inside the undilated mark; null unless the scene removes a noun with a truth mask. */
  readonly texture: SynthTextureScore | null;
  /**
   * Only under `--lama stub`: refused sandbox programs that call the LaMa helper host Python lacks
   * (`inpaint_local_region`), and whether the kept result carries a guided-patch replay (the guided patch won).
   */
  readonly lamaHelperRefusals?: number;
  readonly guidedPatchKept?: boolean;
}

/** Read on the undilated truth mark of the removed noun (source grid, through `sourceIndex`). */
export interface SynthTextureScore {
  /** Mean absolute RGB level against the truth inside the mark. */
  readonly markError: number | null;
  /** Mean |draft - 3x3 box mean| over that of the truth, on mark pixels whose 3x3 lies inside the mark: truth 1, flat 0. */
  readonly hfRatio: number | null;
  /** Mean |(draft_in - draft_out) - (truth_in - truth_out)| over 4-neighbour pairs straddling the mark edge. */
  readonly boundaryStep: number | null;
}

export interface SynthPaidScore {
  /** `imageEdit` calls the service made for this scene. */
  readonly calls: number;
  /** POSTs that reached the stub provider. */
  readonly posts: number;
  /** Refusals by check name: engine dispatch gates (`gate:<name>`), the stub's request checks (`stub:<name>`), the service's own refusal (`service`). */
  readonly refusals: readonly string[];
  /** Whether every POST's edit instruction named the scene's target exactly once. */
  readonly targetNamed: boolean | null;
  /** The paid-against-local decision: winner and the engine's stated reason; null when no comparison ran. */
  readonly winner: 'paid' | 'local' | null;
  readonly reason: string | null;
  /** Share of the source's cast-shadow pixels the delivered draft leaves darker than the truth by more than 8 levels. */
  readonly shadowLeft: number | null;
}

export interface SynthPromptScore {
  readonly turns: number;
  /** UTF-8 bytes of the shared contract's text parts, per turn. */
  readonly meanBytes: number;
  readonly maxBytes: number;
  /** UTF-8 bytes of the text the agy projection sends, per turn that projected; null when none did. */
  readonly wireMeanTextBytes: number | null;
  readonly wireMaxTextBytes: number | null;
  /** Image blocks the agy projection sent, by MIME type, over this mode's turns. */
  readonly wireImages: Readonly<Record<string, number>>;
  /** Whether every turn of this mode stayed under the agy wire cap. */
  readonly wireCapHeld: boolean;
}

/** Truth error of the draft around one admitted repair turn: before (the repair's base) and after (the next review). */
export interface SynthRepairStep {
  readonly zoneErrorBefore: number | null;
  readonly zoneErrorAfter: number | null;
  /** Inside the repaired finding's box. */
  readonly regionErrorBefore: number | null;
  readonly regionErrorAfter: number | null;
}

export interface SynthRepairScore {
  readonly repairTurns: number;
  /** One entry per admitted repair turn, in order; `after` is null when no review followed. */
  readonly steps: readonly SynthRepairStep[];
  /** How the last delta review after a repair disposed of the first finding; null when none ran. */
  readonly findingStatus: 'resolved' | 'persists' | 'worsened' | null;
  /** Recorded facts on the first repair turn's request (present or absent), not pass bars. */
  readonly failureBrief: boolean;
  readonly findingStrip: boolean;
  readonly reviewsAfterRepair: number;
  /** Whether a review after the repair carried verification-dossier lines. */
  readonly dossierAfterRepair: boolean;
  readonly turnsUsed: number;
}

export interface SynthKeepScore {
  /** Mean absolute RGB level, draft against the kept native result box-downsampled to the draft grid, inside the edit zone. */
  readonly zoneDifference: number | null;
  /** 10-90% width of the scene's step edge (working px, linear light, rows averaged), as tl9-blurscale measures it. */
  readonly draftEdgeWidth: number | null;
  readonly keptEdgeWidth: number | null;
  readonly keptSize: Readonly<{ width: number; height: number }>;
}

export interface SynthScorecard {
  readonly suite: 'synth-engine-v2';
  readonly seed: number;
  /** Which compute runner ran: `stub` means worker layer sources refused and only in-process sources ran. */
  readonly runner: SynthRunnerName;
  /** The caller's name for a `custom` runner; null otherwise. */
  readonly runnerLabel: string | null;
  readonly runnerOffers: SynthRunnerOffers;
  readonly scenes: readonly SynthSceneScore[];
  readonly totals: Readonly<{
    outsideFetches: number;
    imageEditCalls: number;
    modelTurns: number;
    /** Per-mode contract and wire sizes over every scene's turns. */
    prompt: Readonly<Partial<Record<SynthModelMode, SynthPromptScore>>>;
    /** The old single prompt total (sum over every turn of every scene), kept for one wave; see `legacyPromptBytes`. */
    legacyPromptBytes: number;
    meanTruthError: number | null;
    changedOutsideZone: number;
    protectedMaxChange: number;
    delivered: number;
    reachedStages: readonly SynthStage[];
    /** How many of `SYNTH_STAGES` were reached at least once, out of how many. */
    stagesReached: string;
    /** Only under `--lama stub`: the scenes' `lamaHelperRefusals`, summed. */
    lamaHelperRefusals?: number;
  }>;
  readonly composite: string;
}

/** What the compute runner offered the engine's layer sources. */
export interface SynthRunnerOffers {
  /** The qualified Python toolkit revision; null when no Python tools were qualified (worker sources refuse). */
  readonly pythonToolkit: string | null;
  /** Qualified helper names besides the toolkit, sorted. */
  readonly pythonHelpers: readonly string[];
  /** Whether an `inpaintRegion` (LaMa tile) revision was qualified. */
  readonly inpaintRegion: boolean;
  /** Whether the service had a native LaMa runner (only the `--lama stub` stand-in, never real LaMa). */
  readonly lamaNative: boolean;
}

export interface RunSynthEngineEvalOptions {
  readonly scenes?: readonly SynthScene[];
  readonly seed?: number;
  readonly runner?: Exclude<SynthRunnerName, 'custom'> | GeneralImageComputeRunner;
  /** Names a runner object on the card (`custom:<label>`); ignored for a named runner. */
  readonly runnerLabel?: string;
  readonly script?: SynthScriptOptions;
  readonly sam?: SynthSamOptions;
  /** `stub` (host-python runner only) offers the in-process LaMa stand-in; default `none`. */
  readonly lama?: SynthLamaMode;
  /** Wall time per scene; kept out of the scorecard so two runs compare equal. */
  readonly onSceneTime?: (scene: SynthSceneId, ms: number) => void;
}

const ORIGIN = 'http://127.0.0.1:6312';
const PAIRED = 'http://127.0.0.1:48732';
const TOKEN = 'e'.repeat(64);
const WORKER_IMAGE_ID = `sha256:${'c'.repeat(64)}`;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const DEFAULT_SEED = 1010;
/** The task allowance a person sets when they allow the paid regional call: two calls at the service's ceiling. */
export const SYNTH_PAID_TASK_ALLOWANCE_MICROS = 2 * SYNTH_PAID_CALL_CEILING_MICROS;

// ── 1. Runners ──────────────────────────────────────────────────────────────

/**
 * Worker sources refuse as if no sandbox ran; in-process sources (match-ring, component-local) run. The guided patch
 * does not: it needs a passing LaMa candidate, which this runner never offers.
 */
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

program = payload["program"]
KNOWN = {"SyntaxError", "ImportError", "ModuleNotFoundError", "NameError", "TypeError", "ValueError", "IndexError", "KeyError", "MemoryError", "OverflowError", "AttributeError"}

def refused(error, stage):
    # The worker image's refusal shape for a program error (runtime/general-image-worker/bootstrap.py).
    code = "program-error"
    if stage == "compile" and isinstance(error, SyntaxError):
        code = "syntax-error"
    elif isinstance(error, (ImportError, ModuleNotFoundError)):
        code = "import-unavailable"
    elif isinstance(error, MemoryError):
        code = "resource-limit"
    elif stage == "result":
        code = "invalid-result"
    elif isinstance(error, AttributeError):
        code = "attribute-unavailable"
    line = None
    maximum = program.count("\\n") + 1
    if isinstance(error, SyntaxError) and isinstance(error.lineno, int) and 0 < error.lineno <= maximum:
        line = error.lineno
    cursor = error.__traceback__
    while line is None and cursor is not None:
        if cursor.tb_frame.f_code.co_filename == "<general-image-program>" and 0 < cursor.tb_lineno <= maximum:
            line = cursor.tb_lineno
        cursor = cursor.tb_next
    name = type(error).__name__
    sys.stdout.write(json.dumps({"kind": "refused", "diagnostic": {"stage": stage, "code": code, "exceptionClass": name if name in KNOWN else "other", "programLine": line}}))
    sys.exit(0)

ns = {}
try:
    code_object = compile(program, "<general-image-program>", "exec")
except Exception as error:
    refused(error, "compile")
try:
    exec(code_object, ns)
    res = ns["edit"](images, {"sourceAssetId": source_id})
except Exception as error:
    refused(error, "execute")
try:
    pixels = np.asarray(res["pixels"], dtype=np.uint8)
    if pixels.ndim != 3 or pixels.shape[2] != 4:
        raise ValueError("pixels must be height x width x 4")
    out = {
        "kind": "candidate",
        "pixels": {"width": int(pixels.shape[1]), "height": int(pixels.shape[0]), "rgbaBase64": base64.b64encode(pixels.tobytes()).decode("ascii")},
        "report": {"summary": str(res.get("summary", "ok")), "measurements": {str(k): float(v) for k, v in dict(res.get("measurements", {})).items() if isinstance(v, (int, float))}},
    }
except Exception as error:
    refused(error, "result")
sys.stdout.write(json.dumps(out))
`;

/**
 * Runs the worker's prepared layer-source programs under the isolated host Python (no Docker, no network). With
 * `inpaintRegion` it also qualifies the LaMa helper revision, as a sandbox with the inpaint image does; host Python
 * still has no `inpaint_local_region`, so only the service's native LaMa runner can serve LaMa tiles.
 */
export function createSynthHostPythonRunner(options: Readonly<{ inpaintRegion?: boolean }> = {}): GeneralImageComputeRunner {
  const run = promisify(execFile);
  const tools = qualifiedGeneralImagePythonTools({
    imageId: WORKER_IMAGE_ID, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
    ...(options.inpaintRegion ? { inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION } : {}),
  });
  return {
    available: async () => true,
    qualifiedPythonTools: () => tools,
    async experiment(request: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome> {
      if (!parseGeneralImageExperimentRequest(request)) throw new GeneralImageRuntimeUnavailableError();
      const prepared = prepareGeneralImageProgram(request.program);
      if (!prepared) return { kind: 'refused', diagnostic: { stage: 'compile', code: 'resource-limit', exceptionClass: null, programLine: null } };
      const child = run(resolveIsolatedPython(), ['-I', '-c', PYTHON_BOOTSTRAP], { maxBuffer: 32 * 1024 * 1024, signal });
      child.child.stdin?.end(JSON.stringify({ program: prepared.program, assets: request.assets }));
      // A program error comes back as the typed refusal the Docker runner returns; a failed process is a runtime fault.
      const { stdout } = await child;
      const outcome = JSON.parse(stdout) as GeneralImageExperimentOutcome;
      return outcome.kind === 'refused' && prepared.lineOffset !== 0 ? {
        ...outcome, diagnostic: { ...outcome.diagnostic, programLine: programLineWithoutPrelude(outcome.diagnostic.programLine, prepared.lineOffset) },
      } : outcome;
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
function installOfflineFetch(port: () => number): { outside: () => number; restore: () => void } {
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
    return original(raw.replace(PAIRED, `http://127.0.0.1:${port()}`), { ...init, headers });
  }) as typeof fetch;
  return { outside: () => outside, restore: () => { globalThis.fetch = original; } };
}

function assetOf(scene: SynthScene): GeneralImageAsset {
  const encoded = encodeGeneralImagePixels(scene.source.width, scene.source.height, scene.source.rgba);
  if (!encoded) throw new Error(`Scene ${scene.id} did not encode.`);
  return Object.freeze({ id: 'source', name: `${scene.id}.png`, role: 'source' as const, ...encoded });
}

/** The kept result: rendered on the native photo from the retained operation, or the published pixels as they are. */
interface KeptImage { readonly image: Draft; readonly native: boolean }

function nativeKeep(native: SynthRaster, request: Parameters<GeneralImageCanvasPort['publish']>[0]): KeptImage | null {
  const operation = request.frameKeep?.operationRaster;
  if (operation) {
    const rendered = renderRetainedOperationPreviewTone(
      renderRetainedOperationRaster({ width: native.width, height: native.height, data: native.rgba }, operation), operation.tone);
    return { image: { width: rendered.width, height: rendered.height, rgba: rendered.data }, native: true };
  }
  const rgba = decodeGeneralImagePixels(request.pixels);
  return rgba ? { image: { width: request.pixels.width, height: request.pixels.height, rgba }, native: false } : null;
}

/**
 * A canvas that always captures the scene and accepts every publication (the stub canvas Keep can reach). On a scene
 * with a native photo it serves native crops and renders the Keep on the native photo, as the eval canvas does.
 */
function stubCanvas(
  scene: SynthScene, asset: GeneralImageAsset, published: string[], kept: { value: KeptImage | null }, guided: { kept: boolean },
): GeneralImageCanvasPort {
  let revision = 1;
  const documentId = `synth-${scene.id}`;
  const native = scene.native;
  return {
    capture: async () => ({ binding: { documentId, revision, generation: 1 }, asset, sourceKey: `src-${revision}` }),
    ...(native ? {
      readOperationCrop: async (_binding, rect) => {
        if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > native.width || rect.y + rect.height > native.height) return null;
        const out = new Uint8Array(rect.width * rect.height * 4);
        for (let y = 0; y < rect.height; y += 1) {
          const from = ((rect.y + y) * native.width + rect.x) * 4;
          out.set(native.rgba.subarray(from, from + rect.width * 4), y * rect.width * 4);
        }
        return out;
      },
    } satisfies Pick<GeneralImageCanvasPort, 'readOperationCrop'> : {}),
    publish: async request => {
      revision += 1;
      published.push(request.form);
      if (carriesGuidedPatch(request.frameKeep)) guided.kept = true;
      if (native) kept.value = nativeKeep(native, request);
      return {
        status: 'published', form: request.form, historyEntryId: `hist-${revision}`, layerId: `layer-${revision}`,
        binding: { documentId, revision, generation: 1 }, sourceKey: `src-${revision}`,
      };
    },
  };
}

// ── 3. Scoring ──────────────────────────────────────────────────────────────

export interface Draft { readonly width: number; readonly height: number; readonly rgba: Uint8Array }

function selectedDraft(view: GeneralImageTaskView): Draft | null {
  const candidate = view.candidates.find(item => item.id === view.selectedCandidateId) ?? view.candidates.at(-1);
  if (!candidate) return null;
  const rgba = decodeGeneralImagePixels(candidate.pixels);
  return rgba ? { width: candidate.pixels.width, height: candidate.pixels.height, rgba } : null;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** The source-grid index under output pixel (x, y): `outputOrigin` offsets it, `outputScale` divides it. */
const sourceIndex = (scene: SynthScene, x: number, y: number) => {
  const scale = scene.outputScale ?? 1;
  return (Math.floor(y / scale) + scene.outputOrigin.y) * scene.source.width + Math.floor(x / scale) + scene.outputOrigin.x;
};

/** Mean absolute RGB level against the truth inside the zone, on the output grid (`origin` maps it to the source). */
export function zoneError(scene: SynthScene, image: Draft): number | null {
  const { truth, editZone } = scene;
  if (image.width !== truth.width || image.height !== truth.height) return null;
  let sum = 0, count = 0;
  for (let y = 0; y < truth.height; y += 1) {
    for (let x = 0; x < truth.width; x += 1) {
      if (!editZone[sourceIndex(scene, x, y)]) continue;
      const o = (y * truth.width + x) * 4;
      sum += Math.abs(image.rgba[o]! - truth.rgba[o]!) + Math.abs(image.rgba[o + 1]! - truth.rgba[o + 1]!) + Math.abs(image.rgba[o + 2]! - truth.rgba[o + 2]!);
      count += 3;
    }
  }
  return count === 0 ? 0 : round3(sum / count);
}

const rgbDelta = (a: Uint8Array, i: number, b: Uint8Array, j: number) =>
  Math.abs(a[i]! - b[j]!) + Math.abs(a[i + 1]! - b[j + 1]!) + Math.abs(a[i + 2]! - b[j + 2]!);

/** Mean absolute RGB level against the truth inside the undilated `mark` (source grid, read through `sourceIndex`). */
export function markError(scene: SynthScene, image: Draft, mark: Uint8Array): number | null {
  const { truth } = scene;
  if (image.width !== truth.width || image.height !== truth.height) return null;
  let sum = 0, count = 0;
  for (let y = 0; y < truth.height; y += 1) {
    for (let x = 0; x < truth.width; x += 1) {
      if (!mark[sourceIndex(scene, x, y)]) continue;
      const o = (y * truth.width + x) * 4;
      sum += rgbDelta(image.rgba, o, truth.rgba, o);
      count += 3;
    }
  }
  return count === 0 ? null : round3(sum / count);
}

/** Mean over RGB of |pixel - its 3x3 box mean| on mark pixels whose whole 3x3 lies in the image and the mark. */
function markHighFrequency(scene: SynthScene, image: Draft, mark: Uint8Array): number | null {
  const { width, height } = image;
  let sum = 0, count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      let inside = true;
      for (let dy = -1; dy <= 1 && inside; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (!mark[sourceIndex(scene, x + dx, y + dy)]) { inside = false; break; }
      if (!inside) continue;
      for (let c = 0; c < 3; c += 1) {
        let box = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) box += image.rgba[((y + dy) * width + x + dx) * 4 + c]!;
        sum += Math.abs(image.rgba[(y * width + x) * 4 + c]! - box / 9);
        count += 1;
      }
    }
  }
  return count === 0 ? null : sum / count;
}

/** Draft grain inside the mark over the truth's: 1 for the truth, near 0 for a flat fill; null when the truth is flat there. */
export function hfRatio(scene: SynthScene, image: Draft, mark: Uint8Array): number | null {
  if (image.width !== scene.truth.width || image.height !== scene.truth.height) return null;
  const truth = markHighFrequency(scene, scene.truth, mark);
  const draft = markHighFrequency(scene, image, mark);
  return truth === null || draft === null || truth === 0 ? null : round3(draft / truth);
}

/** Over 4-neighbour pairs straddling the mark edge: mean |(draft_in - draft_out) - (truth_in - truth_out)| over RGB. */
export function boundaryStep(scene: SynthScene, image: Draft, mark: Uint8Array): number | null {
  const { truth } = scene;
  if (image.width !== truth.width || image.height !== truth.height) return null;
  let sum = 0, count = 0;
  const pair = (a: number, b: number) => {
    const inA = Boolean(mark[sourceIndex(scene, a % truth.width, Math.floor(a / truth.width))]);
    const inB = Boolean(mark[sourceIndex(scene, b % truth.width, Math.floor(b / truth.width))]);
    if (inA === inB) return;
    const [i, o] = inA ? [a * 4, b * 4] : [b * 4, a * 4];
    for (let c = 0; c < 3; c += 1) {
      sum += Math.abs((image.rgba[i + c]! - image.rgba[o + c]!) - (truth.rgba[i + c]! - truth.rgba[o + c]!));
      count += 1;
    }
  };
  for (let y = 0; y < truth.height; y += 1) {
    for (let x = 0; x < truth.width; x += 1) {
      const p = y * truth.width + x;
      if (x + 1 < truth.width) pair(p, p + 1);
      if (y + 1 < truth.height) pair(p, p + truth.width);
    }
  }
  return count === 0 ? null : round3(sum / count);
}

/** The texture block: only for a scene that removes a noun with a truth mask, and a draft on the truth's grid. */
function textureScore(scene: SynthScene, image: Draft | null): SynthTextureScore | null {
  const noun = scene.plan.remove?.noun;
  const mark = noun === undefined ? undefined : scene.truthMasks[noun.toLowerCase()];
  if (!mark || !image || image.width !== scene.truth.width || image.height !== scene.truth.height) return null;
  return { markError: markError(scene, image, mark), hfRatio: hfRatio(scene, image, mark), boundaryStep: boundaryStep(scene, image, mark) };
}

function outsideAndProtected(scene: SynthScene, image: Draft): { outside: number; protectedMax: number } | null {
  const { source, editZone, protectedMask, truth } = scene;
  if (image.width !== truth.width || image.height !== truth.height) return null;
  let outside = 0, protectedMax = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const s = sourceIndex(scene, x, y);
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
  if ((scene.outputScale ?? 1) === 1) {
    for (let y = 0; y < truth.height; y += 1) {
      const from = ((y + outputOrigin.y) * source.width + outputOrigin.x) * 4;
      rgba.set(source.rgba.subarray(from, from + truth.width * 4), y * truth.width * 4);
    }
  } else {
    for (let y = 0; y < truth.height; y += 1) {
      for (let x = 0; x < truth.width; x += 1) {
        const s = sourceIndex(scene, x, y) * 4;
        rgba.set(source.rgba.subarray(s, s + 4), (y * truth.width + x) * 4);
      }
    }
  }
  return { width: truth.width, height: truth.height, rgba };
}

/** Box-downsamples `image` by an integer factor onto `width` x `height`; null when the grids are not an exact multiple. */
function downsampleTo(image: Draft, width: number, height: number): Draft | null {
  const factor = image.width / width;
  if (!Number.isInteger(factor) || factor < 1 || image.height !== height * factor) return null;
  if (factor === 1) return image;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (let c = 0; c < 4; c += 1) {
        let sum = 0;
        for (let dy = 0; dy < factor; dy += 1) {
          for (let dx = 0; dx < factor; dx += 1) sum += image.rgba[((y * factor + dy) * image.width + x * factor + dx) * 4 + c]!;
        }
        rgba[(y * width + x) * 4 + c] = Math.round(sum / (factor * factor));
      }
    }
  }
  return { width, height, rgba };
}

/** Mean absolute RGB level between two same-size images inside the edit zone (output grid, `origin` maps to the source). */
function zoneDifference(scene: SynthScene, a: Draft, b: Draft): number | null {
  if (a.width !== b.width || a.height !== b.height) return null;
  let sum = 0, count = 0;
  for (let y = 0; y < a.height; y += 1) {
    for (let x = 0; x < a.width; x += 1) {
      if (!scene.editZone[sourceIndex(scene, x, y)]) continue;
      const o = (y * a.width + x) * 4;
      sum += Math.abs(a.rgba[o]! - b.rgba[o]!) + Math.abs(a.rgba[o + 1]! - b.rgba[o + 1]!) + Math.abs(a.rgba[o + 2]! - b.rgba[o + 2]!);
      count += 3;
    }
  }
  return count === 0 ? null : round3(sum / count);
}

/**
 * The 10-90% width of the strongest rising step along x (tl9-blurscale's measure): red channel in linear light,
 * averaged over every row, read on a 48 px window around the steepest column pair.
 */
function edgeWidth(image: Draft): number | null {
  const column = Float64Array.from({ length: image.width }, (_, x) => {
    let sum = 0;
    for (let y = 0; y < image.height; y += 1) sum += SRGB8_TO_LINEAR[image.rgba[(y * image.width + x) * 4]!]!;
    return sum / image.height;
  });
  let steepest = 1;
  for (let x = 2; x < column.length; x += 1) if (column[x]! - column[x - 1]! > column[steepest]! - column[steepest - 1]!) steepest = x;
  const from = Math.max(0, steepest - 24), to = Math.min(column.length - 1, steepest + 24);
  const low = column[from]!, high = column[to]!;
  if (!(high > low)) return null;
  const crossing = (fraction: number): number => {
    const level = low + (high - low) * fraction;
    for (let x = from + 1; x <= to; x += 1) {
      if (column[x]! >= level) return x - 1 + (level - column[x - 1]!) / (column[x]! - column[x - 1]!);
    }
    return to;
  };
  return round3(crossing(0.9) - crossing(0.1));
}

/** Share of the scene's cast-shadow pixels the draft leaves darker than the truth by more than 8 levels (red channel). */
function shadowLeft(scene: SynthScene, image: Draft): number | null {
  const mask = scene.paid?.shadowMask;
  if (!mask || image.width !== scene.truth.width || image.height !== scene.truth.height) return null;
  let total = 0, left = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i]) continue;
    total += 1;
    if (scene.truth.rgba[i * 4]! - image.rgba[i * 4]! > 8) left += 1;
  }
  return total ? round3(left / total) : null;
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

/** What the runner offered the engine's layer sources; `lamaNative` is true only with the `--lama stub` stand-in. */
function runnerOffers(runner: GeneralImageComputeRunner, lamaNative: boolean): SynthRunnerOffers {
  const tools = runner.qualifiedPythonTools?.() ?? null;
  return {
    pythonToolkit: tools?.toolkitRevision ?? null,
    pythonHelpers: tools ? Object.keys(tools).filter(key => key !== 'imageId' && key !== 'toolkitRevision').sort() : [],
    inpaintRegion: tools !== null && 'inpaintRegion' in tools,
    lamaNative,
  };
}

/**
 * Runs every scene, each on its own loopback service (own segmenter memo and task state), and returns the scorecard;
 * wall time stays out of it.
 */
export async function runSynthEngineEval(options: RunSynthEngineEvalOptions = {}): Promise<SynthScorecard> {
  const seed = options.seed ?? DEFAULT_SEED;
  const scenes = options.scenes ?? buildSynthScenes(seed);
  const runnerName: SynthRunnerName = typeof options.runner === 'object' ? 'custom' : options.runner ?? 'stub';
  const runnerLabel = runnerName === 'custom' ? options.runnerLabel ?? 'unnamed' : null;
  const lama = options.lama ?? 'none';
  // Production never advertises LaMa without a qualified sandbox (layerSourceExecutor.ts availableWorkerLayerSources).
  if (lama === 'stub' && runnerName !== 'host-python') throw new Error('--lama stub needs --runner host-python: LaMa is offered only with a qualified Python sandbox.');
  const helper = { refusals: 0 };
  const runner = typeof options.runner === 'object' ? options.runner
    : runnerName === 'host-python' ? (lama === 'stub' ? countHelperRefusals(createSynthHostPythonRunner({ inpaintRegion: true }), helper)
      : createSynthHostPythonRunner()) : createSynthStubRunner();
  const lamaNative = lama === 'stub' ? createSynthStubLama() : null;
  const log: SynthAdapterLog = { turns: [], imageEditCalls: 0, samCalls: 0, samNouns: [], paid: [] };
  let port = 0;
  const offline = installOfflineFetch(() => port);
  const results: SynthSceneScore[] = [];
  try {
    for (const scene of scenes) {
      const started = Date.now();
      port = await freePort();
      results.push(await runScene(scene, port, runner, log, options, lamaNative, helper));
      options.onSceneTime?.(scene.id, Date.now() - started);
    }
  } finally {
    offline.restore();
  }
  return scorecard(seed, runnerName, runnerLabel, runnerOffers(runner, lamaNative !== null), results, log.turns, offline.outside(), log.imageEditCalls, lama);
}

/**
 * The LaMa helper's name, as the tile fallback program (layerSourceExecutor.ts buildLamaProgram) spells it. The measured
 * removal's packed prelude looks it up with `callable(...)` and skips inpainting when it is absent, so it never refuses.
 */
const LAMA_HELPER = 'inpaint_local_region';

/** Counts refused programs that call the LaMa helper; host Python has none, so such a refusal is the helper missing. */
function countHelperRefusals(runner: GeneralImageComputeRunner, helper: { refusals: number }): GeneralImageComputeRunner {
  return {
    ...runner,
    async experiment(request, signal) {
      const outcome = await runner.experiment(request, signal);
      if (outcome.kind === 'refused' && request.program.includes(LAMA_HELPER)) helper.refusals += 1;
      return outcome;
    },
  };
}

/** Whether a published Keep carries a guided-patch native replay anywhere in its operation (the guided patch won). */
function carriesGuidedPatch(value: unknown, depth = 0): boolean {
  if (depth > 12 || value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return false;
  if ((value as { kind?: unknown }).kind === 'guided-patch') return true;
  return Object.values(value).some(entry => carriesGuidedPatch(entry, depth + 1));
}

/**
 * Truth error of a draft over the whole edit zone and inside `box` (0..10000 of the draft); a finding that names no
 * box is read over the whole edit zone. Null off the truth grid.
 */
function truthReading(scene: SynthScene, image: Draft | null, box: NormRect | null): SynthTruthReading {
  if (!image) return { zone: null, region: null };
  const zone = zoneError(scene, image);
  return { zone, region: box ? boxError(scene, image, box) : zone };
}

/** Mean absolute RGB level against the truth inside a 0..10000 box of the draft grid. */
function boxError(scene: SynthScene, image: Draft, box: NormRect): number | null {
  const { truth } = scene;
  if (image.width !== truth.width || image.height !== truth.height) return null;
  const x0 = Math.max(0, Math.floor((box.left * image.width) / 10000)), x1 = Math.min(image.width, Math.ceil((box.right * image.width) / 10000));
  const y0 = Math.max(0, Math.floor((box.top * image.height) / 10000)), y1 = Math.min(image.height, Math.ceil((box.bottom * image.height) / 10000));
  let sum = 0, count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const o = (y * image.width + x) * 4;
      sum += Math.abs(image.rgba[o]! - truth.rgba[o]!) + Math.abs(image.rgba[o + 1]! - truth.rgba[o + 1]!) + Math.abs(image.rgba[o + 2]! - truth.rgba[o + 2]!);
      count += 3;
    }
  }
  return count === 0 ? null : round3(sum / count);
}

function promptScores(turns: readonly SynthModelTurnRecord[]): Partial<Record<SynthModelMode, SynthPromptScore>> {
  const out: Partial<Record<SynthModelMode, SynthPromptScore>> = {};
  for (const mode of SYNTH_MODEL_MODES) {
    const own = turns.filter(turn => turn.mode === mode);
    if (!own.length) continue;
    const bytes = own.map(turn => turn.promptTextBytes);
    const wire = own.map(turn => turn.wireTextBytes).filter((value): value is number => value !== null);
    const wireImages: Record<string, number> = {};
    for (const mime of own.flatMap(turn => turn.wireImageMimes).sort()) wireImages[mime] = (wireImages[mime] ?? 0) + 1;
    out[mode] = {
      turns: own.length,
      meanBytes: Math.round(bytes.reduce((a, b) => a + b, 0) / bytes.length),
      maxBytes: Math.max(...bytes),
      wireMeanTextBytes: wire.length ? Math.round(wire.reduce((a, b) => a + b, 0) / wire.length) : null,
      wireMaxTextBytes: wire.length ? Math.max(...wire) : null,
      wireImages,
      wireCapHeld: own.every(turn => turn.wireCapHeld),
    };
  }
  return out;
}

async function runScene(
  scene: SynthScene, port: number, runner: GeneralImageComputeRunner, log: SynthAdapterLog, options: RunSynthEngineEvalOptions,
  lamaNative: LamaNativeWorkerRunner | null, helper: { refusals: number },
): Promise<SynthSceneScore> {
  const helperStart = helper.refusals;
  const guided = { kept: false };
  const asset = assetOf(scene);
  const published: string[] = [];
  const turnStart = log.turns.length;
  const samStart = log.samCalls;
  const editStart = log.imageEditCalls;
  const paidStart = log.paid.length;
  const kept = { value: null as KeptImage | null };
  let controller = null as ReturnType<typeof createGeneralImageTaskController> | null;
  let flagged = null as Draft | null;
  const underReview = () => (controller ? selectedDraft(controller.getSnapshot()) : null);
  const probe: SynthReviewProbe = {
    measure: box => truthReading(scene, underReview(), box),
    markFlagged: () => { const draft = underReview(); flagged = draft ? { ...draft, rgba: draft.rgba.slice() } : null; },
    measureFlagged: box => (flagged ? truthReading(scene, flagged, box) : null),
  };
  const service = createGeneralImageWorkerService({
    origin: ORIGIN, port, token: TOKEN, workerId: 'synth-engine-eval',
    backend: createSynthBackend(() => scene, log, options.script, () => probe),
    runner,
    sam31: createSynthSam(() => scene, log, options.sam),
    ...(lamaNative ? { lamaNative } : {}),
  });
  let view: GeneralImageTaskView;
  let keep = 'not-offered';
  try {
    await service.listen();
    const client = createGeneralImageWorkerClient(`${PAIRED}#${TOKEN}`);
    controller = createGeneralImageTaskController(client, stubCanvas(scene, asset, published, kept, guided), {
      createTaskId: () => `synth-${scene.id}`,
    });
    await controller.start({
      goal: scene.goal,
      assets: [asset],
      binding: { documentId: `synth-${scene.id}`, revision: 1, generation: 1 },
      nativeSourceSize: { width: (scene.native ?? scene.source).width, height: (scene.native ?? scene.source).height },
      sharePreviews: true,
      sourceKey: 'src-1',
      // The person allows the paid regional call only on a scene with a paid block, at two calls' worth.
      maxImageCostMicros: scene.paid ? SYNTH_PAID_TASK_ALLOWANCE_MICROS : 0,
      maxModelCostMicros: 1_000_000,
    });
    view = controller.getSnapshot();
    if (view.candidates.length > 0 && view.phase !== 'failed') {
      // A draft the critic left in doubt is kept the way a person keeps it in Ask: an explicit human Keep.
      const kept = await controller.keep(view.layerProgramVerdict?.state === 'look' ? 'human' : undefined);
      keep = kept.status;
    }
  } finally {
    controller?.dispose();
    await service.close().catch(() => undefined);
  }
  const turns = log.turns.slice(turnStart);
  const modelTurns = zeroModes();
  const legacyPromptBytes = zeroModes();
  for (const turn of turns) {
    modelTurns[turn.mode] += 1;
    legacyPromptBytes[turn.mode] += turn.promptTextBytes;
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
  if (keep === 'published' && kept.value?.native) reachedSet.add('native-keep');
  const trace = view.regionalRepairTrace ?? [];
  const dispatched = trace.filter(event => event.admitted && event.stage === undefined);
  const compared = trace.filter(event => event.stage === 'comparison');
  if (dispatched.length || log.imageEditCalls > editStart) reachedSet.add('paid-call');
  if (compared.length) reachedSet.add('paid-comparison');
  const firstRepair = turns.findIndex(turn => turn.mode === 'repair' && turn.admission === 'accepted');
  const afterRepair = firstRepair < 0 ? [] : turns.slice(firstRepair + 1).filter(turn => turn.mode === 'review');
  if (afterRepair.some(turn => turn.admission === 'accepted')) reachedSet.add('delta-review');
  const paidCalls = log.paid.slice(paidStart);
  const paid: SynthPaidScore | null = scene.paid ? {
    calls: log.imageEditCalls - editStart,
    posts: paidCalls.reduce((sum, call) => sum + call.posts, 0),
    refusals: [
      ...trace.filter(event => !event.admitted && event.gate !== null).map(event => `gate:${event.gate}`),
      ...paidCalls.flatMap(call => call.failedChecks.map(check => `stub:${check}`)),
      ...paidCalls.filter(call => call.outcome !== 'accepted' && call.failedChecks.length === 0).map(() => 'service'),
    ],
    targetNamed: paidCalls.some(call => call.posts > 0) ? paidCalls.every(call => !call.failedChecks.includes('brief-names-target')) : null,
    winner: compared.length ? (compared.at(-1)!.admitted ? 'paid' : 'local') : null,
    reason: compared.at(-1)?.reason ?? paidCalls.find(call => call.outcome !== 'accepted')?.outcome ?? null,
    shadowLeft: draft ? shadowLeft(scene, draft) : null,
  } : null;
  const repairTurn = firstRepair < 0 ? null : turns[firstRepair]!;
  const steps = turns.flatMap((turn, index): SynthRepairStep[] => {
    if (turn.mode !== 'repair' || turn.admission !== 'accepted') return [];
    const next = turns.slice(index + 1).find(later => later.mode === 'review' && later.truth);
    return [{
      zoneErrorBefore: turn.truth?.zone ?? null, zoneErrorAfter: next?.truth?.zone ?? null,
      regionErrorBefore: turn.truth?.region ?? null, regionErrorAfter: next?.truth?.region ?? null,
    }];
  });
  const lastDelta = afterRepair.filter(turn => turn.deltaFindings.length).at(-1);
  const repair: SynthRepairScore | null = repairTurn ? {
    repairTurns: turns.filter(turn => turn.mode === 'repair').length,
    steps,
    findingStatus: lastDelta?.deltaFindings[0]?.status ?? null,
    failureBrief: repairTurn.failureBrief,
    findingStrip: repairTurn.findingStrip,
    reviewsAfterRepair: afterRepair.length,
    dossierAfterRepair: afterRepair.some(turn => turn.dossierPresent),
    turnsUsed: turns.length,
  } : null;
  const keptOnDraftGrid = kept.value && draft ? downsampleTo(kept.value.image, draft.width, draft.height) : null;
  const keepScore: SynthKeepScore | null = scene.native && kept.value ? {
    zoneDifference: draft && keptOnDraftGrid ? zoneDifference(scene, draft, keptOnDraftGrid) : null,
    draftEdgeWidth: draft ? edgeWidth(draft) : null,
    keptEdgeWidth: keptOnDraftGrid ? edgeWidth(keptOnDraftGrid) : null,
    keptSize: { width: kept.value.image.width, height: kept.value.image.height },
  } : null;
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
    prompt: promptScores(turns),
    legacyPromptBytes,
    dossierReviews: turns.filter(turn => turn.mode === 'review' && turn.dossierPresent).length,
    missedSiblingBoxes: turns.find(turn => turn.mode === 'review' && turn.missedSiblingBoxes.length)?.missedSiblingBoxes ?? [],
    refusedReplies: turns.filter(turn => turn.admission !== 'accepted').map(turn => `${turn.mode}: ${turn.admission}`),
    sources,
    reached: SYNTH_STAGES.filter(stage => reachedSet.has(stage)),
    samQueries: log.samCalls - samStart,
    paid,
    repair,
    keep: keepScore,
    texture: textureScore(scene, draft),
    ...(lamaNative ? { lamaHelperRefusals: helper.refusals - helperStart, guidedPatchKept: guided.kept } : {}),
  };
}

function scorecard(
  seed: number, runner: SynthRunnerName, runnerLabel: string | null, offers: SynthRunnerOffers, scenes: readonly SynthSceneScore[],
  turns: readonly SynthModelTurnRecord[], outsideFetches: number, imageEditCalls: number, lama: SynthLamaMode,
): SynthScorecard {
  const errors = scenes.map(scene => scene.truthError).filter((value): value is number => value !== null);
  const meanTruthError = errors.length ? round3(errors.reduce((a, b) => a + b, 0) / errors.length) : null;
  const changedOutsideZone = scenes.reduce((sum, scene) => sum + (scene.changedOutsideZone ?? 0), 0);
  const protectedMaxChange = Math.max(0, ...scenes.map(scene => scene.protectedMaxChange ?? 0));
  const delivered = scenes.filter(scene => scene.truthError !== null).length;
  const modelTurns = scenes.reduce((sum, scene) => sum + Object.values(scene.modelTurns).reduce((a, b) => a + b, 0), 0);
  const legacyPromptBytes = scenes.reduce((sum, scene) => sum + Object.values(scene.legacyPromptBytes).reduce((a, b) => a + b, 0), 0);
  const prompt = promptScores(turns);
  const runnerText = runnerLabel === null ? runner : `${runner}:${runnerLabel}`;
  const reachedStages = SYNTH_STAGES.filter(stage => scenes.some(scene => scene.reached.includes(stage)));
  const composite = [
    `runner=${runnerText}`, ...(lama === 'stub' ? ['lama=stub'] : []), `seed=${seed}`, `delivered=${delivered}/${scenes.length}`,
    `meanTruthErr=${meanTruthError ?? 'n/a'}`, `outside=${changedOutsideZone}`, `protectedMax=${protectedMaxChange}`,
    `turns=${modelTurns}`,
    `promptB=${SYNTH_MODEL_MODES.filter(mode => prompt[mode]).map(mode => `${mode}:${prompt[mode]!.meanBytes}/${prompt[mode]!.maxBytes}`).join(',') || 'none'}`,
    `wireCap=${Object.values(prompt).every(entry => entry.wireCapHeld) ? 'held' : 'broken'}`,
    `legacyPromptKB=${Math.round(legacyPromptBytes / 1024)}`, `fetchOut=${outsideFetches}`, `paid=${imageEditCalls}`,
    `reached=${reachedStages.join(',') || 'none'}`, `stages=${reachedStages.length}/${SYNTH_STAGES.length}`,
  ].join(' ');
  return {
    suite: 'synth-engine-v2', seed, runner, runnerLabel, runnerOffers: offers, scenes,
    totals: { outsideFetches, imageEditCalls, modelTurns, prompt, legacyPromptBytes, meanTruthError, changedOutsideZone, protectedMaxChange, delivered, reachedStages,
      stagesReached: `${reachedStages.length}/${SYNTH_STAGES.length}`,
      ...(lama === 'stub' ? { lamaHelperRefusals: scenes.reduce((sum, scene) => sum + (scene.lamaHelperRefusals ?? 0), 0) } : {}) },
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
    scene.scene.padEnd(15),
    String(scene.truthError ?? '-').padStart(7),
    String(scene.sourceTruthError).padStart(7),
    String(scene.changedOutsideZone ?? '-').padStart(7),
    String(scene.protectedMaxChange ?? '-').padStart(5),
    `${scene.delivery.phase}/${scene.delivery.verdict ?? '-'}/${scene.delivery.keep}`.padEnd(30),
    SYNTH_MODEL_MODES.filter(mode => scene.modelTurns[mode]).map(mode => `${mode}${scene.modelTurns[mode]}`).join(' ').padEnd(22),
    scene.reached.join(','),
  ].join(' '));
  const extras = card.scenes.flatMap(scene => [
    ...(scene.paid ? [`${scene.scene} paid: calls=${scene.paid.calls} posts=${scene.paid.posts} refusals=${scene.paid.refusals.join(',') || '-'} named=${scene.paid.targetNamed ?? '-'} winner=${scene.paid.winner ?? '-'} shadowLeft=${scene.paid.shadowLeft ?? '-'} reason=${scene.paid.reason ?? '-'}`] : []),
    ...(scene.repair ? [`${scene.scene} repair: turns=${scene.repair.repairTurns} status=${scene.repair.findingStatus ?? '-'} truth=${scene.repair.steps.map(step => `${step.zoneErrorBefore ?? '-'}->${step.zoneErrorAfter ?? '-'} (box ${step.regionErrorBefore ?? '-'}->${step.regionErrorAfter ?? '-'})`).join(' ')} failureBrief=${scene.repair.failureBrief} strip=${scene.repair.findingStrip} reviewsAfter=${scene.repair.reviewsAfterRepair} dossierAfter=${scene.repair.dossierAfterRepair} turnsUsed=${scene.repair.turnsUsed}`] : []),
    ...(scene.missedSiblingBoxes.length ? [`${scene.scene} witness: missed-sibling boxes=${scene.missedSiblingBoxes.map(box => box.join(',')).join(' ')}`] : []),
    ...(scene.texture ? [`${scene.scene} texture: markErr=${scene.texture.markError ?? '-'} hfRatio=${scene.texture.hfRatio ?? '-'} boundaryStep=${scene.texture.boundaryStep ?? '-'}`] : []),
    ...(scene.lamaHelperRefusals !== undefined ? [`${scene.scene} lama: sources=${scene.sources.filter(source => source.includes('lama')).join(',') || '-'} guidedPatchKept=${scene.guidedPatchKept} helperRefusals=${scene.lamaHelperRefusals}`] : []),
    ...(scene.keep ? [`${scene.scene} keep: zoneDiff=${scene.keep.zoneDifference ?? '-'} edge draft=${scene.keep.draftEdgeWidth ?? '-'} kept=${scene.keep.keptEdgeWidth ?? '-'} kept ${scene.keep.keptSize.width}x${scene.keep.keptSize.height}`] : []),
  ]);
  return [
    `scene           err     srcErr  outside prot  delivery                       turns                  reached`,
    ...rows,
    ...extras,
    card.composite,
  ].join('\n');
}

async function main(argv: readonly string[]): Promise<void> {
  const args = argv.filter(arg => arg !== '--');
  const value = (flag: string) => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : undefined; };
  const out = value('--out');
  if (!out) throw new Error('Usage: synthEngineEval.ts --out <dir outside the repo> [--seed N] [--runner stub|host-python] [--scenes base|all] [--lama none|stub]');
  const outDir = admitSynthOutDir(out);
  const seed = Number(value('--seed') ?? DEFAULT_SEED);
  if (!Number.isSafeInteger(seed)) throw new Error('--seed must be an integer.');
  const runner = value('--runner') ?? 'stub';
  if (runner !== 'stub' && runner !== 'host-python') throw new Error('--runner must be stub or host-python.');
  const set = value('--scenes') ?? 'all';
  if (set !== 'base' && set !== 'all') throw new Error('--scenes must be base or all.');
  const lama = value('--lama') ?? 'none';
  if (lama !== 'none' && lama !== 'stub') throw new Error('--lama must be none or stub.');
  const times: Record<string, number> = {};
  const card = await runSynthEngineEval({ seed, runner, lama, scenes: buildSynthScenes(seed, set === 'base' ? SYNTH_SCENE_IDS : SYNTH_ALL_SCENE_IDS), onSceneTime: (id, ms) => { times[id] = ms; } });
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
