/**
 * Planner replay: calls the engine planner again on the FIRST turn of each banked live capture, K times, and scores
 * what comes back (`plannerReplayScore.ts`). It measures the planner alone: how often today's contract admits its
 * reply, which operations and queries it asks for, and how often repeats of the same turn agree.
 *
 *   npx vite-node scripts/engine-eval/plannerReplay.ts -- --bank <capture bank> --out <private dir> \
 *     --planner-provider agy-cli --planner-model gemini-4-hydrogen-low [--repeats 3] [--concurrency 3] \
 *     [--limit 10 | --only cap-a,cap-b] [--variant <module exporting (request) => request and/or `projection`>] \
 *     [--image-services capture|on|off]
 *
 * The request is rebuilt, not read back: each capture keeps its goal and source pixels, and today's code builds the
 * rest, so a contract or prompt change shows up in the replay.
 *
 * - Read from the capture: goal (`prompt`), source pixels (`sourceFile`, already the working raster), working size,
 *   approved area, and the live plan-turn program, the agreement reference: the planner's own reply
 *   (`programs/<turn 1>.reply.json`, `replyFile`) when the capture recorded it, else the program the host applied for
 *   that turn (`programs/<turn 1>.json`), which may hold a repair-ladder rewrite. The capture's
 *   `scene/atlas-meta.json` part ids are read only to count how many rebuilt parts the live scene also had.
 * - Rebuilt with today's code: the scene model (`buildTier0SceneModel`), its wire parts (`buildWirePartsFromSceneModel`,
 *   plus the `whole-photo` part the task adds), the operation scene (backdrop, subject, tilt, corners, upscale), the
 *   compression flag (`measureSceneCompressionArtefacts`), the source and numbered-parts previews, the plan context,
 *   and the prompt and schema (`prepareGeneralImageModelContract`, inside the provider's projection).
 * - Image service (`imageServicesAllowed`, the scene's `generativeEditAvailable`, which add the `generative` Source
 *   and its hint to the prompt, and the plan's `refusedRungs`): `--image-services capture` (default) takes, in order,
 *   the plan turn's own request stamp (`programs[].planRequest`, written by the capture recorder when the turn was
 *   asked; counted under `imageServices.plan`), else the capture's `imageServicesAllowed` stamp (captureBank infers it
 *   from a live task's receipt; counted under `capture`), else the service on, as before (`default`). Without a plan
 *   stamp, the service off means what the live task does then: no `generativeEditAvailable` and `source:generative`
 *   refused on the plan turn. `on` / `off` override every capture the same way.
 * - Defaulted (the capture does not record them): worker capability flags as a paired worker with SAM, the remover,
 *   local skills, LaMa and (see above) an image service reports them; native size = working size; one requirement =
 *   the goal; no reference asset; no method memory; budget fields omitted.
 * A capture cannot be rebuilt when its record, source or plan-turn program is missing or unreadable, or when its
 * approved area is anything but `engine-finds-it` (a user mask or area edit is not banked).
 *
 * Output (`--out`, outside any git work tree or where that repository git-ignores both files): `summary.json` holds counts and kinds only;
 * `private-replies.jsonl` holds each reply and its query nouns and never leaves the private folder.
 */
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readlink, realpath, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { GENERAL_IMAGE_LAYER_PROGRAM_LIMITS, type GeneralImageLayerProgramContext, type LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { buildWirePartsFromSceneModel, renderNumberedPartsOverlayPreview } from '@/lib/automation/generalImage/layerProgramOverlay';
import { measureSceneCompressionArtefacts } from '@/lib/automation/generalImage/compressionRepair';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { encodeGeneralImagePixels, renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModelBuilder';
import { readPerspectiveStraightenRequest, readsPerspectiveFaceGeometry } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelReceipt, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GeneralImageModelTurnError, type GeneralImageModelRefusalCause } from '@/lib/automation/generalImage/errors';
import { isEntryModule } from '../lib/isEntryModule';
import { AGY_CLI_DEFAULT_EXECUTABLE, type AgyCliExecutableProfile } from '../generalImageWorker/agyCliProcess';
import { AGY_CLI_PLANNER_ADAPTER_REVISION, createAgyCliGeneralImageProviderBackend } from '../generalImageWorker/agyCliProvider';
import { AGY_REFUSED_BEFORE_ANY_TURN, type AgyCliProjectedRequest } from '../generalImageWorker/agyCliProtocol';
import { installedPlannerProfile } from '../generalImageWorker/engineSettings';
import type { GeneralImageProviderBackend } from '../generalImageWorker/provider';
import { assertRepositoriesIgnore } from './captureBank';
import { assertCaptureDevelopmentPath } from './frozenCapture';
import type { RecordedPlanRequestStamp } from './types';
import { readImageRgba } from './imageIo';
import {
  countKinds, exactSignTest, median, referenceAgreement, replySignature, scoreAttempt, selfAgreement,
  type AttemptScore, type ReplySignature, type SignTest,
} from './plannerReplayScore';

export const PLANNER_PROVIDER = 'agy-cli';
export const PLANNER_MODEL = 'gemini-4-hydrogen-low';
export const MAX_CONCURRENCY = 3;
const HELD_OUT = /hold[-_]?out|held[-_]?out/iu;
const SAFE_ID = /^[a-zA-Z0-9._-]+$/u;
/**
 * Refusal causes (errors.ts) that mean the provider turned the call away instead of running a model turn: a used-up
 * quota, a rate limit, or a sign-in problem. They stop the run (never retried), and when the refusal reports no usage
 * its hold is released.
 */
const REFUSED_BEFORE_RUN: ReadonlySet<GeneralImageModelRefusalCause> = new Set(['provider-quota', 'provider-rate-limited', 'provider-auth']);

export type RequestVariant = (request: GeneralImageModelRequest) => GeneralImageModelRequest | Promise<GeneralImageModelRequest>;
export type PlannerBackend = Pick<GeneralImageProviderBackend, 'status' | 'propose' | 'close'>;
/** Rewrites the agy prompt projected from an arm-B request (wording or order the request itself cannot carry). */
export type ProjectionVariant = (projected: AgyCliProjectedRequest) => AgyCliProjectedRequest;
export interface LoadedVariant { readonly request: RequestVariant; readonly projection: ProjectionVariant | null }

/** Requests sent on arm B: the backend's projection hook rewrites only these. */
const armBRequests = new WeakSet<GeneralImageModelRequest>();
export const isArmBRequest = (request: GeneralImageModelRequest): boolean => armBRequests.has(request);

/** Refuses any path naming held-out data, before and after symlinks. */
export async function assertDevelopmentPath(path: string): Promise<string> {
  if (HELD_OUT.test(path)) throw new Error('The planner replay accepts development paths only.');
  return assertCaptureDevelopmentPath(path);
}

const MAX_SYMLINK_HOPS = 40;

/**
 * `path` with its deepest existing ancestor resolved through symlinks (the missing tail appended as written). A
 * dangling symlink is followed to its target (readlink, at most 40 hops), so a link to a not-yet-created folder
 * resolves to where that folder would be, not to the link's own parent.
 */
async function resolvedPath(path: string): Promise<string> {
  const tail: string[] = [];
  let hops = 0;
  for (let at = path; ;) {
    try { return join(await realpath(at), ...[...tail].reverse()); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (await lstat(at).then(stats => stats.isSymbolicLink(), () => false)) {
        hops += 1;
        if (hops > MAX_SYMLINK_HOPS) throw new Error('The planner replay out dir has too many symlink hops.');
        at = resolve(dirname(at), await readlink(at));
        continue;
      }
      if (dirname(at) === at) throw error;
      tail.push(basename(at));
      at = dirname(at);
    }
  }
}

/** The two files the replay writes to its out dir. */
const OUT_FILES = ['summary.json', 'private-replies.jsonl'] as const;

/**
 * The out dir holds query nouns and reply text, so nothing in it may become committable: once resolved through
 * symlinks (every existing ancestor), it must sit outside any git work tree, or where every repository around it
 * git-ignores both files it writes (captureBank's rule: a tracked path is never ignored).
 */
export async function assertPrivateOutDir(out: string): Promise<string> {
  const absolute = await assertDevelopmentPath(out);
  const real = await resolvedPath(absolute);
  await assertRepositoriesIgnore(real, OUT_FILES, 'The planner replay out dir holds private reply text: keep it outside any git work tree, or in a path that repository git-ignores.');
  return absolute;
}

/** A plain bank-relative file path (no `..`, no absolute path, only safe segments), resolved under the bank. */
async function bankFile(bank: string, relative: string): Promise<string> {
  const clean = normalize(relative);
  if (isAbsolute(clean) || clean.split(sep).some(segment => segment === '..' || !SAFE_ID.test(segment))) {
    throw new Error(`Not a plain bank path: ${relative}`);
  }
  return assertDevelopmentPath(join(bank, clean));
}

interface ManifestEntry { readonly captureId: string; readonly split?: string }

export async function readManifest(bank: string): Promise<readonly ManifestEntry[]> {
  const parsed = JSON.parse(await readFile(await bankFile(bank, 'manifest.json'), 'utf8')) as { captures?: unknown };
  if (!Array.isArray(parsed.captures)) throw new Error('The capture bank manifest is not readable.');
  return parsed.captures.filter((entry): entry is ManifestEntry =>
    !!entry && typeof entry === 'object' && typeof (entry as ManifestEntry).captureId === 'string'
    && SAFE_ID.test((entry as ManifestEntry).captureId) && !HELD_OUT.test(String((entry as ManifestEntry).split ?? '')));
}

export interface RebuiltTurn {
  readonly captureId: string;
  readonly request: Omit<GeneralImageModelRequest, 'routingPolicyId' | 'maxModelCostMicros'>;
  readonly context: GeneralImageLayerProgramContext;
  readonly reference: ReplySignature | null;
  /** Which program `reference` came from: the recorded planner reply, or (older captures) the host's applied program. */
  readonly referenceSource: ReferenceSource;
  /** Whether the rebuilt request offers the image service, and where that came from. */
  readonly imageServices: Readonly<{ allowed: boolean; from: ImageServicesFrom; generativeEditAvailable: boolean; refusedRungs: readonly string[] }>;
  readonly sceneParts: Readonly<{ rebuilt: number; matchedCaptured: number; captured: number }>;
}

export type ReferenceSource = 'reply' | 'applied';

/** `capture`: the capture's own stamp, else on; `on` / `off`: every capture. */
export type ImageServicesMode = 'capture' | 'on' | 'off';
export const IMAGE_SERVICES_MODES: readonly ImageServicesMode[] = ['capture', 'on', 'off'];
/** Where a rebuilt turn's image-service flag came from: the plan request stamp, the capture's stamp, an override, or on. */
export type ImageServicesFrom = 'plan' | 'capture' | 'override' | 'default';
/** As the live task builds the plan turn: refused when the first plan may not generate (`layerProgramFlow.ts`). */
const GENERATIVE_RUNG = 'source:generative';

export type RebuildResult = Readonly<{ ok: true; turn: RebuiltTurn }> | Readonly<{ ok: false; captureId: string; reason: string }>;

/** A capture's plan request stamp (`RecordedPlanRequestStamp`), or null when absent or malformed. */
function readPlanRequestStamp(value: unknown): RecordedPlanRequestStamp | null {
  if (!isRec(value) || typeof value.imageServicesAllowed !== 'boolean' || typeof value.generativeEditAvailable !== 'boolean'
    || !Array.isArray(value.refusedRungs) || value.refusedRungs.length > GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxRefusedRungs
    || !value.refusedRungs.every(rung => typeof rung === 'string')) return null;
  return { imageServicesAllowed: value.imageServicesAllowed, generativeEditAvailable: value.generativeEditAvailable, refusedRungs: [...value.refusedRungs as string[]] };
}

const turn0Routing = Object.freeze({ route: 'routine', reason: 'routine' } as const);
const isRec = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Rebuilds one capture's first planner turn with today's scene builder and contract inputs. */
export async function rebuildFirstTurn(
  bank: string, captureId: string, signal: AbortSignal, imageServicesMode: ImageServicesMode = 'capture',
): Promise<RebuildResult> {
  const fail = (reason: string): RebuildResult => ({ ok: false, captureId, reason });
  await assertDevelopmentPath(bank);
  if (!SAFE_ID.test(captureId) || HELD_OUT.test(captureId)) throw new Error(`Not a development capture id: ${captureId}`);
  // Path refusals throw before any read; only a missing or unreadable file counts as "cannot rebuild".
  const readJson = async (relative: string): Promise<unknown> => {
    const path = await bankFile(bank, relative);
    try { return JSON.parse(await readFile(path, 'utf8')) as unknown; } catch { return undefined; }
  };
  const recordValue = await readJson(`runs/${captureId}.json`);
  if (!isRec(recordValue)) return fail('record-unreadable');
  const record = recordValue;
  const bankSplit = isRec(record.bank) ? record.bank.split : undefined;
  if (HELD_OUT.test(String(record.split ?? '')) || HELD_OUT.test(String(bankSplit ?? ''))) throw new Error(`Capture ${captureId} is held-out data.`);
  const goal = typeof record.prompt === 'string' ? record.prompt.trim() : '';
  if (!goal) return fail('no-goal');
  if (record.approvedArea !== 'engine-finds-it') return fail('scoped-area-not-banked');
  const replay = isRec(record.capturedReplay) ? record.capturedReplay : null;
  const programs = Array.isArray(replay?.programs) ? replay.programs.filter(isRec) : [];
  const firstPlan = programs.filter(entry => entry.mode === 'plan' && typeof entry.file === 'string')
    .sort((a, b) => Number(a.turnIndex) - Number(b.turnIndex))[0];
  const planStamp = imageServicesMode === 'capture' ? readPlanRequestStamp(firstPlan?.planRequest) : null;
  const inferred = (allowed: boolean, from: ImageServicesFrom): RebuiltTurn['imageServices'] => ({
    allowed, from, generativeEditAvailable: allowed, refusedRungs: allowed ? [] : [GENERATIVE_RUNG],
  });
  const imageServices: RebuiltTurn['imageServices'] = imageServicesMode !== 'capture'
    ? inferred(imageServicesMode === 'on', 'override')
    : planStamp ? { allowed: planStamp.imageServicesAllowed, from: 'plan', generativeEditAvailable: planStamp.generativeEditAvailable, refusedRungs: planStamp.refusedRungs }
      : typeof record.imageServicesAllowed === 'boolean' ? inferred(record.imageServicesAllowed, 'capture') : inferred(true, 'default');
  const prefix = `runs/${captureId}/`;
  if (typeof record.sourceFile !== 'string' || !record.sourceFile.startsWith(prefix)) return fail('no-source');
  let reference: ReplySignature | null = null;
  let referenceSource: ReferenceSource = 'applied';
  if (firstPlan && typeof firstPlan.replyFile === 'string' && firstPlan.replyFile.startsWith(prefix)) {
    reference = replySignature(await readJson(firstPlan.replyFile));
    if (reference) referenceSource = 'reply';
  }
  if (!reference && firstPlan && (firstPlan.file as string).startsWith(prefix)) reference = replySignature(await readJson(firstPlan.file as string));
  if (!reference) return fail('no-plan-program');
  const sourcePath = await bankFile(bank, record.sourceFile);
  let source;
  try { source = await readImageRgba(sourcePath); } catch { return fail('source-unreadable'); }
  const working = { width: source.width, height: source.height };
  if (record.workingWidth !== working.width || record.workingHeight !== working.height) return fail('source-not-working-size');
  const pixels = encodeGeneralImagePixels(working.width, working.height, source.data);
  if (!pixels) return fail('source-unencodable');
  const sourceSha256 = createHash('sha256').update(source.data).digest('hex');
  const sceneModel = buildTier0SceneModel({ pixels, nativeSize: working, documentRevision: `replay:${captureId}`, sourceSha256 });
  if (!sceneModel) return fail('scene-unbuildable');
  // The paired worker's capability flags (SAM, remover, local skills, LaMa, image service), as the live capture had them.
  const opScene = sceneModel.toOperationScene({ markRemoval: true, localSkills: 'qualified', localSkillSegmentation: true });
  const parts = [...buildWirePartsFromSceneModel(sceneModel)];
  if (!parts.some(part => part.id === 'whole-photo')) {
    parts.push({ ...(parts.length === 0 ? { pick: 1 } : {}), id: 'whole-photo', kind: 'backdrop', label: 'Whole photo',
      box: { left: 0, top: 0, right: 10_000, bottom: 10_000 }, reliable: true });
  }
  const compressionArtefacts = await measureSceneCompressionArtefacts({ ...working, data: source.data }, working, undefined, signal);
  let scene: LayerProgramWireScene = {
    native: opScene.native, working: opScene.working, backdrop: opScene.backdrop, subject: opScene.subject, tilt: opScene.tilt,
    corners: opScene.corners, logoReference: false, upscale: opScene.upscale,
    markRemoval: true, localSkills: 'qualified', localSkillSegmentation: true, semanticSegmentation: true,
    ...(imageServices.generativeEditAvailable ? { generativeEditAvailable: true as const } : {}), inpaintDonorAvailable: true, inpaintLamaAvailable: true,
    ...(compressionArtefacts ? { compressionArtefacts: true as const } : {}),
    parts,
  };
  // A banked capture is one source photo with no area ('engine-finds-it'); it carries no mask or selected methods.
  const perspective = replayPerspectiveScene(goal, { assetCount: 1, scoped: false, masked: false, selectedMethodCount: 0 });
  if (perspective) scene = { ...scene, ...perspective };
  const context: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [...imageServices.refusedRungs] };
  const overlay = renderNumberedPartsOverlayPreview(source, scene.parts, { sceneModel });
  let capturedIds: string[] = [];
  if (typeof replay?.atlasMetaFile === 'string' && replay.atlasMetaFile.startsWith(prefix)) {
    const meta = await readJson(replay.atlasMetaFile);
    const listed = isRec(meta) && Array.isArray(meta.listPartMeta) ? meta.listPartMeta : [];
    capturedIds = listed.flatMap(part => isRec(part) && typeof part.id === 'string' ? [part.id] : []);
  }
  const request: RebuiltTurn['request'] = {
    version: GENERAL_IMAGE_PROTOCOL,
    layerProgram: context,
    taskId: `planner-replay-${captureId}`,
    intentEpoch: 1,
    role: 'planner',
    routing: turn0Routing,
    maxImageCostMicros: 0,
    imageServicesAllowed: imageServices.allowed,
    shareEvidence: true,
    planAllowed: false,
    goal,
    assets: [{ id: 'source', name: 'source.png', role: 'source', width: working.width, height: working.height }],
    previews: [
      renderGeneralImagePreviewFromBytes(working.width, working.height, source.data, 'source', 'source', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE),
      ...(overlay ? [overlay] : []),
    ],
    journal: [],
    feedback: '',
    previousProgram: null,
    observations: [],
    userDirections: [],
    remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments,
    remainingInspections: 0,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }],
    step: 1,
  };
  return {
    ok: true,
    turn: {
      captureId, request, context, reference, referenceSource, imageServices,
      sceneParts: { rebuilt: parts.length, matchedCaptured: parts.filter(part => capturedIds.includes(part.id)).length, captured: capturedIds.length },
    },
  };
}

/** The capture facts the task's perspective rules read (generalImageProgramTask.ts, `scene.perspective`). */
export interface ReplayPerspectiveScope {
  /** Non-mask assets (the task's scoped rule counts these; its unscoped rule also needs no mask, so the counts agree). */
  readonly assetCount: number;
  /** An area edit, canonical region or canonical region key; the task treats the three alike. */
  readonly scoped: boolean;
  /** A user mask asset. */
  readonly masked: boolean;
  readonly selectedMethodCount: number;
}

/**
 * Mirrors the task: one unscoped photo with a perspective reading ('crop', 'unsupported-scope' or a compound) offers the
 * reframe; over a marked area only a face-geometry 'unsupported-scope' row does. Never under a user mask (the contract
 * hides the reframe when scene.hasUserMask is set) or with selected methods.
 */
export function replayPerspectiveScene(goal: string, scope: ReplayPerspectiveScope): Pick<LayerProgramWireScene, 'perspective' | 'perspectiveCompound'> | null {
  if (scope.assetCount !== 1 || scope.masked || scope.selectedMethodCount > 0) return null;
  const reading = readPerspectiveStraightenRequest(goal);
  if (scope.scoped) return reading === 'unsupported-scope' && readsPerspectiveFaceGeometry(goal) ? { perspective: true } : null;
  const compound = typeof reading === 'object' ? reading : null;
  if (reading !== 'crop' && reading !== 'unsupported-scope' && !compound) return null;
  return { perspective: true, ...(compound ? { perspectiveCompound: compound } : {}) };
}

export interface AttemptRecord extends AttemptScore {
  readonly captureId: string;
  readonly arm: 'A' | 'B';
  readonly repeat: number;
  readonly seconds: number;
  readonly reply: unknown;
}

export interface CaptureReport {
  readonly captureId: string;
  readonly arm: 'A' | 'B';
  readonly attempts: number;
  readonly outcomes: Readonly<Record<string, number>>;
  readonly schemaValid: number;
  readonly selfAgreement: ReturnType<typeof selfAgreement>;
  readonly referenceAgreement: number | null;
  /** The agreement reference: the live planner reply, or the host's applied program when no reply was recorded. */
  readonly reference: ReferenceSource;
  readonly layerCounts: readonly number[];
  readonly opKinds: Readonly<Record<string, number>>;
  readonly sourceKinds: Readonly<Record<string, number>>;
  readonly queryKinds: Readonly<Record<string, number>>;
  readonly referenceOpKinds: readonly string[];
  readonly sceneParts: RebuiltTurn['sceneParts'];
}

export interface ArmSummary {
  readonly attempts: number;
  readonly outcomes: Readonly<Record<string, number>>;
  /** Admitted / attempts that reached the planner and returned or were refused (provider errors left out). */
  readonly admissionRate: number | null;
  readonly selfAgreementOps: Readonly<{ median: number | null; worst: number | null }>;
  readonly selfAgreementNouns: Readonly<{ median: number | null; worst: number | null }>;
  readonly referenceAgreement: Readonly<{ median: number | null; worst: number | null }>;
  readonly secondsPerCall: Readonly<{ median: number | null; max: number | null }>;
}

export interface ReplaySummary {
  readonly schemaVersion: 1;
  readonly provider: string;
  readonly model: string;
  readonly repeats: number;
  readonly concurrency: number;
  readonly variant: boolean;
  readonly captures: Readonly<{
    selected: number; rebuilt: number; unrebuildable: Readonly<Record<string, number>>;
    /** Rebuilt captures by agreement reference. */
    references: Readonly<Record<ReferenceSource, number>>;
    /** Rebuilt captures by image service offered (`on`/`off`) and by where that came from. */
    imageServices: Readonly<{ mode: ImageServicesMode; on: number; off: number } & Record<ImageServicesFrom, number>>;
  }>;
  readonly stoppedEarly: string | null;
  /** Settled spend across every call, from the receipts' reported usage (agy reports 0). */
  readonly spentMicros: number;
  readonly maxSpendMicros: number;
  readonly arms: Readonly<Record<string, ArmSummary>>;
  readonly perCapture: readonly CaptureReport[];
  /** Paired A vs B on per-capture agreement with the live plan (present with --variant). */
  readonly paired: SignTest | null;
  readonly fields: Readonly<{ fromCapture: readonly string[]; rebuilt: readonly string[]; defaulted: readonly string[] }>;
}

export const FIELDS = Object.freeze({
  fromCapture: ['goal', 'source pixels', 'working size', 'approved area', 'reference plan program (planner reply, else applied)', 'captured part ids (check only)', 'image service and plan refused rungs (plan stamp, else capture stamp, else on)'],
  rebuilt: ['scene parts', 'operation scene', 'perspective flag', 'compression flag', 'previews', 'plan context', 'prompt and schema'],
  defaulted: ['worker capability flags', 'native size = working', 'requirements = goal', 'no reference asset', 'no method memory', 'budget fields'],
});

const spread = (values: readonly (number | null)[]) => {
  const present = values.filter((value): value is number => value !== null);
  return { median: median(present), worst: present.length ? Math.min(...present) : null };
};

export interface ReplayOptions {
  readonly bank: string;
  readonly captureIds: readonly string[];
  readonly repeats: number;
  readonly concurrency: number;
  readonly backend: PlannerBackend;
  readonly variant?: RequestVariant | null;
  /** Default `capture`. */
  readonly imageServices?: ImageServicesMode;
  readonly signal?: AbortSignal;
  readonly now?: () => number;
  readonly turnTimeoutMs?: number;
  /**
   * Cumulative spend cap across all calls, in micro-dollars. Each call reserves the route's per-call max before it is
   * sent and launches only if settled spend + open reservations + that max fit under the cap. Default: room for the
   * in-flight calls' reservations only (concurrency x per-call max), so agy's reported 0 never adds up, while any
   * reported spend or a call that ends without usage soon stops the run.
   */
  readonly maxSpendMicros?: number;
}

/** Runs the replay. Jobs are interleaved (repeat, capture, arm) so a quota stop leaves every capture partly measured. */
export async function runPlannerReplay(options: ReplayOptions): Promise<{ summary: ReplaySummary; attempts: readonly AttemptRecord[] }> {
  if (!Number.isSafeInteger(options.repeats) || options.repeats < 1 || options.repeats > 20) throw new Error('--repeats must be 1..20.');
  if (!Number.isSafeInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > MAX_CONCURRENCY) {
    throw new Error(`--concurrency must be 1..${MAX_CONCURRENCY}.`);
  }
  if (options.maxSpendMicros !== undefined && (!Number.isSafeInteger(options.maxSpendMicros) || options.maxSpendMicros < 0)) {
    throw new Error('maxSpendMicros must be a whole number >= 0.');
  }
  const imageServicesMode = options.imageServices ?? 'capture';
  if (!IMAGE_SERVICES_MODES.includes(imageServicesMode)) throw new Error('--image-services must be capture, on or off.');
  await assertDevelopmentPath(options.bank);
  const now = options.now ?? (() => performance.now());
  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  const turns: RebuiltTurn[] = [];
  const unrebuildable: Record<string, number> = {};
  const arms: ('A' | 'B')[] = options.variant ? ['A', 'B'] : ['A'];
  const attempts: AttemptRecord[] = [];
  let stoppedEarly = null as string | null;
  let spentMicros = 0;
  let maxSpendMicros = options.maxSpendMicros ?? 0;
  let status: Awaited<ReturnType<PlannerBackend['status']>>;
  try {
    status = await options.backend.status(signal);
    // Only the engine planner: agy-cli serving Hydrogen low (a subscription CLI that reports 0 spend). A metered
    // backend is refused here, before any call, whatever the caller passes.
    // The routine route (the only one replayed) may name its own provider and adapter: both must be agy's.
    const routing = status.modelRouting as Partial<typeof status.modelRouting> & Pick<typeof status.modelRouting, 'policyId' | 'routine'>;
    const routeProvider = routing.routine.provider ?? routing.plannerProvider ?? status.provider;
    const routeAdapter = routing.routine.adapterRevision ?? routing.plannerAdapterRevision ?? AGY_CLI_PLANNER_ADAPTER_REVISION;
    if (status.provider !== PLANNER_PROVIDER || (routing.plannerProvider !== undefined && routing.plannerProvider !== PLANNER_PROVIDER)
      || routeProvider !== PLANNER_PROVIDER || routeAdapter !== AGY_CLI_PLANNER_ADAPTER_REVISION
      || (routing.plannerAdapterRevision !== undefined && routing.plannerAdapterRevision !== AGY_CLI_PLANNER_ADAPTER_REVISION)
      || routing.routine.model !== PLANNER_MODEL) {
      throw new Error(`The planner replay runs only ${PLANNER_PROVIDER} with ${PLANNER_MODEL}.`);
    }
    if (!status.providerReady) throw new Error(`Planner ${status.provider}/${status.model} is not ready.`);
    const policyId = status.modelRouting.policyId;
    const reservation = status.modelRouting.routine.maxCostMicrosPerCall;
    if (!Number.isSafeInteger(reservation) || reservation < 0 || reservation > 100_000_000) {
      throw new Error('The planner route has no whole per-call max between 0 and 100,000,000 micro-dollars.');
    }
    // A route max of 0 cannot hold anything: every call holds at least one micro-dollar, so a $0 cap dispatches nothing.
    const hold = Math.max(1, reservation);
    maxSpendMicros = options.maxSpendMicros ?? options.concurrency * hold;
    // Budget and routing fields the variant may not change: re-applied after it runs.
    const pinned = {
      routingPolicyId: policyId, maxModelCostMicros: reservation, maxImageCostMicros: 0, role: 'planner',
      routing: turn0Routing,
    } as const satisfies Partial<GeneralImageModelRequest>;

    for (const captureId of options.captureIds) {
      const rebuilt = await rebuildFirstTurn(options.bank, captureId, signal, imageServicesMode);
      if (rebuilt.ok) turns.push(rebuilt.turn);
      else unrebuildable[rebuilt.reason] = (unrebuildable[rebuilt.reason] ?? 0) + 1;
    }
    const jobs: { turn: RebuiltTurn; arm: 'A' | 'B'; repeat: number }[] = [];
    for (let repeat = 1; repeat <= options.repeats; repeat += 1) {
      for (const turn of turns) for (const arm of arms) jobs.push({ turn, arm, repeat });
    }
    /**
     * Settles one dispatched call: reported usage when it is a whole number >= 0, otherwise (error, timeout, cancel,
     * missing or malformed usage) the full reservation stays spent. Only a call the provider itself says did not run
     * releases its hold: a turn error with no receipt, or a quota, rate-limit or sign-in refusal with no usage that the
     * provider marks as met before any model turn ran (`AGY_REFUSED_BEFORE_ANY_TURN`).
     */
    let heldMicros = 0;
    let released = null as (() => void) | null;
    let releasedAt = new Promise<void>((resolve) => { released = resolve; });
    const settle = (receipt: GeneralImageModelReceipt | null | undefined, sent: boolean) => {
      heldMicros -= hold;
      const reported = receipt?.usage?.estimatedCostMicros;
      const held = receipt?.reservedMicros;
      const kept = typeof held === 'number' && Number.isSafeInteger(held) && held > hold ? held : hold;
      spentMicros += !sent ? 0 : typeof reported === 'number' && Number.isSafeInteger(reported) && reported >= 0 ? reported : kept;
      // Wake workers waiting for a sibling's hold to clear.
      const wake = released;
      releasedAt = new Promise<void>((resolve) => { released = resolve; });
      wake?.();
    };
    let next = 0;
    const worker = async () => {
      while (next < jobs.length && stoppedEarly === null && !signal.aborted) {
        // Reserve before any await, so the check and the hold are one step across workers.
        if (spentMicros + hold > maxSpendMicros) { stoppedEarly ??= 'spend-cap'; break; }
        // Room exists once siblings settle: wait for one instead of stopping the run.
        if (spentMicros + heldMicros + hold > maxSpendMicros) { await releasedAt; continue; }
        heldMicros += hold;
        const { turn, arm, repeat } = jobs[next++]!;
        let settled = false;
        const base: GeneralImageModelRequest = { ...turn.request, ...pinned };
        let request: GeneralImageModelRequest;
        try {
          request = arm === 'B' && options.variant ? { ...await options.variant(base), ...pinned } : base;
        } catch (thrown) {
          settle(null, false);
          throw thrown;
        }
        if (arm === 'B') armBRequests.add(request);
        const started = now();
        let reply: unknown = null;
        let error = null as string | null;
        try {
          const result = await options.backend.propose(request, signal, Date.now() + (options.turnTimeoutMs ?? 300_000));
          reply = result.proposal;
          settle(result.receipt, true);
          settled = true;
        } catch (thrown) {
          if (thrown instanceof GeneralImageModelTurnError) {
            const refused = thrown.refusalCause !== null && REFUSED_BEFORE_RUN.has(thrown.refusalCause);
            // Never retry on a quota, rate limit or sign-in refusal: stop launching (named by its cause) and keep what is measured.
            if (refused) stoppedEarly ??= thrown.refusalCause;
            // Released only when the provider itself says no model turn ran in this call (its first and only dispatch
            // met agy's refusal); a retry after a turn that ran, a deadline or an inactivity stop keeps the full hold.
            const noTurnRan = refused && thrown.receipt?.usage == null && (thrown.detail?.endsWith(AGY_REFUSED_BEFORE_ANY_TURN) ?? false);
            settle(thrown.receipt, thrown.receipt !== null && !noTurnRan);
            settled = true;
            error = thrown.refusalCause ? `${thrown.reason}/${thrown.refusalCause}` : thrown.reason;
          } else if (signal.aborted) {
            error = 'aborted';
          } else {
            error = 'exception';
          }
          if (!settled) settle(null, true);
        }
        const seconds = (now() - started) / 1000;
        // Each arm is scored in its own request's context: a variant may change the scene, refused rungs or parts.
        const context = request.layerProgram ?? turn.context;
        const score = scoreAttempt({ reply, error, context, imageServicesAllowed: request.imageServicesAllowed });
        attempts.push({ ...score, captureId: turn.captureId, arm, repeat, seconds, reply });
      }
    };
    await Promise.all(Array.from({ length: Math.min(options.concurrency, Math.max(1, jobs.length)) }, worker));
  } finally {
    controller.abort();
    await options.backend.close?.();
  }

  const perCapture: CaptureReport[] = [];
  for (const turn of turns) {
    for (const arm of arms) {
      const mine = attempts.filter(attempt => attempt.captureId === turn.captureId && attempt.arm === arm).sort((a, b) => a.repeat - b.repeat);
      if (mine.length === 0) continue;
      const outcomes: Record<string, number> = {};
      for (const attempt of mine) outcomes[attempt.outcome] = (outcomes[attempt.outcome] ?? 0) + 1;
      const signatures = mine.map(attempt => attempt.signature);
      perCapture.push({
        captureId: turn.captureId, arm, attempts: mine.length, outcomes,
        schemaValid: mine.filter(attempt => attempt.schemaValid === true).length,
        selfAgreement: selfAgreement(signatures),
        referenceAgreement: referenceAgreement(signatures, turn.reference),
        reference: turn.referenceSource,
        layerCounts: signatures.flatMap(signature => signature ? [signature.layerCount] : []),
        opKinds: countKinds(signatures, signature => signature.opKinds),
        sourceKinds: countKinds(signatures, signature => signature.sourceKinds),
        queryKinds: countKinds(signatures, signature => signature.queryKinds),
        referenceOpKinds: turn.reference?.opKinds ?? [],
        sceneParts: turn.sceneParts,
      });
    }
  }
  const armSummary = (arm: 'A' | 'B'): ArmSummary => {
    const mine = attempts.filter(attempt => attempt.arm === arm);
    const outcomes: Record<string, number> = {};
    for (const attempt of mine) outcomes[attempt.outcome] = (outcomes[attempt.outcome] ?? 0) + 1;
    const answered = mine.filter(attempt => attempt.outcome !== 'provider-error').length;
    const rows = perCapture.filter(row => row.arm === arm);
    const seconds = mine.filter(attempt => attempt.outcome !== 'provider-error').map(attempt => attempt.seconds);
    return {
      attempts: mine.length, outcomes,
      admissionRate: answered === 0 ? null : (outcomes.admitted ?? 0) / answered,
      selfAgreementOps: spread(rows.map(row => row.selfAgreement.opKinds)),
      selfAgreementNouns: spread(rows.map(row => row.selfAgreement.queryNouns)),
      referenceAgreement: spread(rows.map(row => row.referenceAgreement)),
      secondsPerCall: { median: median(seconds), max: seconds.length ? Math.max(...seconds) : null },
    };
  };
  const paired = options.variant
    ? exactSignTest(turns.flatMap(turn => {
        const a = perCapture.find(row => row.captureId === turn.captureId && row.arm === 'A')?.referenceAgreement;
        const b = perCapture.find(row => row.captureId === turn.captureId && row.arm === 'B')?.referenceAgreement;
        return a == null || b == null ? [] : [{ a, b }];
      }))
    : null;
  return {
    attempts,
    summary: {
      schemaVersion: 1,
      provider: status.provider,
      model: status.modelRouting.routine.model,
      repeats: options.repeats,
      concurrency: options.concurrency,
      variant: Boolean(options.variant),
      captures: {
        selected: options.captureIds.length, rebuilt: turns.length, unrebuildable,
        references: {
          reply: turns.filter(turn => turn.referenceSource === 'reply').length,
          applied: turns.filter(turn => turn.referenceSource === 'applied').length,
        },
        imageServices: {
          mode: imageServicesMode,
          on: turns.filter(turn => turn.imageServices.allowed).length,
          off: turns.filter(turn => !turn.imageServices.allowed).length,
          plan: turns.filter(turn => turn.imageServices.from === 'plan').length,
          capture: turns.filter(turn => turn.imageServices.from === 'capture').length,
          override: turns.filter(turn => turn.imageServices.from === 'override').length,
          default: turns.filter(turn => turn.imageServices.from === 'default').length,
        },
      },
      stoppedEarly,
      spentMicros,
      maxSpendMicros,
      arms: Object.fromEntries(arms.map(arm => [arm, armSummary(arm)])),
      perCapture,
      paired,
      fields: FIELDS,
    },
  };
}

/**
 * Loads `--variant`: a module whose default export (or `variant`) maps a request to a request. A module inside the
 * working directory (vite-node's root) loads through vite, with `@/` aliases and full TypeScript. vite-node cannot
 * import a file outside its root, so such a module loads with Node's own loader instead: plain JavaScript (`.mjs`,
 * `.js`) or erasable-only TypeScript, relative or package imports only. When that fails the error says so.
 */
export async function loadVariant(path: string, root: string = process.cwd()): Promise<LoadedVariant> {
  const absolute = await assertDevelopmentPath(resolve(path));
  const inside = await isInsideRoot(absolute, root);
  let module: { default?: unknown; variant?: unknown; projection?: unknown };
  try {
    module = inside
      ? await import(/* @vite-ignore */ pathToFileURL(absolute).href) as typeof module
      : createRequire(import.meta.url)(absolute) as typeof module;
  } catch (error) {
    if (inside) throw error;
    const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
    throw new Error(`--variant ${absolute} lies outside the working directory, so it was loaded with Node's own loader (plain JavaScript or erasable TypeScript, no '@/' aliases), which failed: ${reason}. Move it under the working directory (e.g. .lane/scratch/) to load it through vite.`);
  }
  const fn = typeof module.default === 'function' ? module.default : module.variant;
  const projection = typeof module.projection === 'function' ? module.projection as ProjectionVariant : null;
  if (typeof fn !== 'function' && !projection) throw new Error('--variant must export a function (request) => request or a projection.');
  return { request: typeof fn === 'function' ? fn as RequestVariant : request => request, projection };
}

/** Whether `path` (resolved through symlinks where it exists) lies under `root`. */
async function isInsideRoot(path: string, root: string): Promise<boolean> {
  const [real, realRoot] = await Promise.all([resolvedPath(path), resolvedPath(resolve(root))]);
  const rel = relative(realRoot, real);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** The backend hook for a loaded variant: rewrites arm-B projections only; null when the variant has no projection. */
export function armBProjection(variant: LoadedVariant | null): ((projected: AgyCliProjectedRequest, request: GeneralImageModelRequest) => AgyCliProjectedRequest) | null {
  const projection = variant?.projection;
  return projection ? (projected, request) => isArmBRequest(request) ? projection(projected) : projected : null;
}

async function installedAgyProfile(): Promise<AgyCliExecutableProfile> {
  const raw = await installedPlannerProfile(PLANNER_PROVIDER, AGY_CLI_DEFAULT_EXECUTABLE, { PATH: process.env.PATH });
  const parts = raw.split(':');
  const versionLine = parts.slice(2).join(':');
  return Object.freeze({ version: versionLine.trim().split(/\s+/)[0] || versionLine.trim(), versionLine, bytes: Number(parts[0]), sha256: parts[1]! });
}

export function serializePrivateAttempts(attempts: readonly AttemptRecord[]): string {
  return attempts.map(attempt => JSON.stringify(attempt)).join('\n') + (attempts.length ? '\n' : '');
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      bank: { type: 'string' }, out: { type: 'string' }, repeats: { type: 'string' }, concurrency: { type: 'string' },
      limit: { type: 'string' }, only: { type: 'string' }, variant: { type: 'string' },
      'planner-provider': { type: 'string' }, 'planner-model': { type: 'string' }, 'turn-timeout-ms': { type: 'string' },
      'image-services': { type: 'string', default: 'capture' },
    },
  });
  if (values['planner-provider'] !== PLANNER_PROVIDER || values['planner-model'] !== PLANNER_MODEL) {
    throw new Error(`Pass --planner-provider ${PLANNER_PROVIDER} --planner-model ${PLANNER_MODEL} (the engine planner).`);
  }
  if (!values.bank || !values.out) throw new Error('--bank and --out are required.');
  const imageServices = values['image-services'] as ImageServicesMode;
  if (!IMAGE_SERVICES_MODES.includes(imageServices)) throw new Error('--image-services must be capture, on or off.');
  const bank = await assertDevelopmentPath(values.bank);
  const out = await assertPrivateOutDir(values.out);
  const entries = await readManifest(bank);
  const only = values.only ? new Set(values.only.split(',').map(id => id.trim()).filter(Boolean)) : null;
  let captureIds = entries.map(entry => entry.captureId).filter(id => !only || only.has(id));
  if (values.limit) captureIds = captureIds.slice(0, Number(values.limit));
  const variant = values.variant ? await loadVariant(values.variant) : null;
  const armB = armBProjection(variant);
  let projectionCalls = 0;
  const projectionVariant = armB
    ? (projected: AgyCliProjectedRequest, request: GeneralImageModelRequest) => {
        if (isArmBRequest(request)) projectionCalls += 1;
        return armB(projected, request);
      }
    : null;
  const concurrency = Number(values.concurrency ?? MAX_CONCURRENCY);
  const turnTimeoutMs = Number(values['turn-timeout-ms'] ?? 300_000);
  const backend = createAgyCliGeneralImageProviderBackend({
    workerId: 'planner-replay',
    executablePath: AGY_CLI_DEFAULT_EXECUTABLE,
    executableProfile: await installedAgyProfile(),
    routes: { routine: { model: PLANNER_MODEL, effort: 'low' } },
    maxConcurrentModelCalls: Math.min(concurrency, MAX_CONCURRENCY),
    turnTimeoutMs,
    ...(projectionVariant ? { projectionVariant } : {}),
  });
  const { summary, attempts } = await runPlannerReplay({
    bank, captureIds, repeats: Number(values.repeats ?? 3), concurrency, backend, variant: variant?.request ?? null, turnTimeoutMs, imageServices,
  });
  // Re-checked just before writing: a symlink target may have changed during the long replay.
  await assertPrivateOutDir(values.out);
  await mkdir(out, { recursive: true, mode: 0o700 });
  await writeFile(join(out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
  await writeFile(join(out, 'private-replies.jsonl'), serializePrivateAttempts(attempts), { mode: 0o600 });
  const a = summary.arms.A;
  process.stdout.write(`${JSON.stringify({
    captures: summary.captures, stoppedEarly: summary.stoppedEarly, admissionRate: a?.admissionRate,
    selfAgreementOps: a?.selfAgreementOps, selfAgreementNouns: a?.selfAgreementNouns, referenceAgreement: a?.referenceAgreement,
    secondsPerCall: a?.secondsPerCall, paired: summary.paired, ...(projectionVariant ? { projectionCalls } : {}), out,
  })}\n`);
}

if (isEntryModule(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
