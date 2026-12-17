/**
 * The frozen replay capture: the files a finished image task leaves so its LayerProgram can be replayed later
 * through the production executor with no planner, critic or judge (`rehearseFrozenSolver.ts`).
 *
 * `writeFrozenReplayCapture` is the writer that used to sit inside `run.ts`; it writes the same bytes and returns
 * the same record. `createFrozenReplayRecorder` gathers what the writer needs from any task controller, and
 * `writeLiveTaskReplayCapture` lays a live task's capture out as a capture directory the frozen solver accepts.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { deflateSync } from 'node:zlib';
import type { GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import {
  GENERAL_IMAGE_LAYER_PROGRAM_FEATURE,
  GENERAL_IMAGE_LAYER_PROGRAM_LIMITS,
  LAYER_PROGRAM_ADJUST_OPS,
  LAYER_PROGRAM_ADJUST_PARAM_RULES,
  parseLayerProgram,
} from '@/lib/automation/generalImage/layerProgramContract';
import type { Layer, LayerProgram, PartAtlas, ResolvedMatte, ResolveMatteFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import type { GeneralImageTaskView, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { assertDevPath } from './calibrationData';
import { alpha8ToRgba, resizeAlpha8Bilinear, writePngRgba, type RgbaImage } from './imageIo';
import { FROZEN_ATLAS_MASK_LIMITS } from './types';
import type {
  EvalBox,
  EvalTaskRunRecord,
  RecordedCompetitionRankPick,
  RecordedFrozenAtlasMask,
  RecordedFrozenAtlasMeta,
  RecordedFrozenReplayCapture,
  RecordedLayerMatteCapture,
  RecordedLayerProgramTurnCapture,
  RecordedPlanRequestStamp,
} from './types';

const execFileAsync = promisify(execFile);

const SAFE_CAPTURE_SEGMENT = /^[a-zA-Z0-9._-]+$/;

/** Parses layer ID and candidate label -> sourceKind mappings from a competition ranking prompt. */
export function parseCompetitionRankInstructions(instructions: string | null | undefined): Readonly<{
  layerId: string | null;
  candidateSourceKinds: Readonly<Record<string, string>>;
}> {
  if (!instructions) return { layerId: null, candidateSourceKinds: {} };
  const layerId = /Layer \[([^\]]+)\] intent:/.exec(instructions)?.[1] ?? null;
  const candidateSourceKinds: Record<string, string> = {};
  for (const match of instructions.matchAll(/^-\s+([A-Z])\s+\(([^,)\n]+)/gm)) {
    if (match[1] && match[2]) candidateSourceKinds[match[1]] = match[2].trim();
  }
  return { layerId, candidateSourceKinds };
}

function assertCaptureFileInsideRunDir(runDir: string, subdir: 'programs' | 'mattes' | 'scene', filename: string): string {
  if (!SAFE_CAPTURE_SEGMENT.test(filename) || filename === '.' || filename === '..' || filename.includes('..')) {
    throw new Error(`Invalid replay capture filename: ${filename}`);
  }
  const resolvedRunDir = resolve(runDir);
  assertDevPath(resolvedRunDir);
  const target = resolve(resolvedRunDir, subdir, filename);
  assertDevPath(target);
  const rel = relative(resolvedRunDir, target);
  if (!rel || rel.startsWith('..') || rel.includes(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`Replay capture path escaped receipt directory: ${target}`);
  }
  return target;
}

export function expandRoiMaskToFullFrame(
  width: number,
  height: number,
  roi: EvalBox,
  alpha: Uint8Array,
): Uint8Array {
  if (alpha.length === width * height) return alpha.slice();
  const full = new Uint8Array(width * height);
  for (let row = 0; row < roi.height; row += 1) {
    const dy = roi.y + row;
    if (dy < 0 || dy >= height) continue;
    for (let col = 0; col < roi.width; col += 1) {
      const dx = roi.x + col;
      if (dx < 0 || dx >= width) continue;
      full[dy * width + dx] = alpha[row * roi.width + col] ?? 0;
    }
  }
  return full;
}

/** Preserve actual working-grid protections; omitted masks stay explicitly unknown. */
export function serializeFrozenAtlasMeta(atlas: PartAtlas): RecordedFrozenAtlasMeta {
  const listPartMeta = [...(atlas.listPartMeta?.() ?? [])];
  const listEdgeProtectedParts = [...(atlas.listEdgeProtectedParts?.() ?? [])];
  const partMasks: Record<string, RecordedFrozenAtlasMask> = Object.create(null);
  const omittedMaskPartIds: string[] = [];
  const ids = new Set([...listEdgeProtectedParts,
    ...listPartMeta.filter(part => part.kind === 'product' || part.kind === 'product-subpart').map(part => part.id)]);
  let total = 0;
  for (const id of ids) {
    if (Object.keys(partMasks).length >= FROZEN_ATLAS_MASK_LIMITS.maxParts) {
      omittedMaskPartIds.push(id);
      continue;
    }
    const mask = atlas.getMask({ part: id }, 'working');
    if (!mask || mask.length !== atlas.workingSize.width * atlas.workingSize.height) {
      omittedMaskPartIds.push(id);
      continue;
    }
    const compressed = deflateSync(mask);
    if (compressed.byteLength > FROZEN_ATLAS_MASK_LIMITS.maxCompressedBytesPerPart
      || total + compressed.byteLength > FROZEN_ATLAS_MASK_LIMITS.maxTotalCompressedBytes) {
      omittedMaskPartIds.push(id);
      continue;
    }
    total += compressed.byteLength;
    partMasks[id] = { encoding: 'deflate-alpha8-base64', ...atlas.workingSize,
      byteLength: compressed.byteLength, data: compressed.toString('base64') };
  }
  return { schemaVersion: 1, workingSize: atlas.workingSize, listPartMeta, listEdgeProtectedParts,
    partMasks, omittedMaskPartIds };
}

export type CapturedProgramTurnMode = 'plan' | 'repair' | 'diff';

export interface FrozenReplayCaptureInput {
  /** `<receipt root>/runs/<runKey>`; every file is written inside it. */
  readonly runDir: string;
  readonly runKey: string;
  readonly workingWidth: number;
  readonly workingHeight: number;
  readonly capturedPrograms: ReadonlyMap<number, Readonly<{ mode: CapturedProgramTurnMode | 'final'; program: LayerProgram }>>;
  /** Plan turns: the planner's parsed reply as it arrived, before the host rebound the turn to what it applied. */
  readonly capturedReplies?: ReadonlyMap<number, LayerProgram>;
  /** Plan turns: the image-service facts of the request the planner was sent. */
  readonly capturedPlanRequests?: ReadonlyMap<number, RecordedPlanRequestStamp>;
  readonly capturedRankPicks: readonly RecordedCompetitionRankPick[];
  readonly pendingProgramTurn: Readonly<{ turnIndex: number; mode: CapturedProgramTurnMode }> | null;
  /** The program the task ended with. */
  readonly finalProgram: LayerProgram | null | undefined;
  /** The retained frame of the delivered draft, or the last one the task retained. */
  readonly retainedFrame: GeneralImageRetainedFrame | null | undefined;
  readonly observedWorkingMattes: ReadonlyMap<string, ResolvedMatte>;
  readonly observedWorkingAtlas: PartAtlas | null;
}

/**
 * Writes a plan turn's own reply beside its applied program; undefined when there is none or the write failed. A
 * fault here leaves the applied program and the rest of the capture as they would be without it.
 */
async function writeReplyProgram(runDir: string, runKey: string, turnIndex: number, reply: LayerProgram | undefined): Promise<string | undefined> {
  if (!reply) return undefined;
  try {
    const validated = parseLayerProgram(reply);
    if (!validated) return undefined;
    const filename = `${turnIndex}.reply.json`;
    await writeFile(assertCaptureFileInsideRunDir(runDir, 'programs', filename), `${JSON.stringify(validated, null, 2)}\n`, 'utf8');
    return `runs/${runKey}/programs/${filename}`;
  } catch { return undefined; }
}

/**
 * Writes turn programs, executed and authored mattes and the atlas metadata under `runDir`, and returns the record
 * that names them; undefined when the task left nothing to replay. Paths in the record are relative to the receipt root.
 */
export async function writeFrozenReplayCapture(input: FrozenReplayCaptureInput): Promise<RecordedFrozenReplayCapture | undefined> {
  const { runDir, runKey, workingWidth, workingHeight, capturedPrograms, capturedRankPicks, pendingProgramTurn,
    observedWorkingMattes, observedWorkingAtlas } = input;
  const view = { layerProgram: input.finalProgram };
  let programTurnIndex = 0;
  let atlasMetaFile: string | undefined;
  const recordedPrograms: RecordedLayerProgramTurnCapture[] = [];
  const recordedMattes: RecordedLayerMatteCapture[] = [];
  if (capturedPrograms.size > 0 || view.layerProgram) {
    const programsDir = join(runDir, 'programs');
    assertDevPath(programsDir);
    await mkdir(programsDir, { recursive: true });
    let lastSerialized: string | null = null;
    for (const [turnIndex, entry] of [...capturedPrograms.entries()].sort((a, b) => a[0] - b[0])) {
      const validated = parseLayerProgram(entry.program);
      if (!validated) continue;
      const target = assertCaptureFileInsideRunDir(runDir, 'programs', `${turnIndex}.json`);
      const serialized = `${JSON.stringify(validated, null, 2)}\n`;
      await writeFile(target, serialized, 'utf8');
      lastSerialized = serialized;
      programTurnIndex = turnIndex;
      const replyFile = entry.mode === 'plan' ? await writeReplyProgram(runDir, runKey, turnIndex, input.capturedReplies?.get(turnIndex)) : undefined;
      const planRequest = entry.mode === 'plan' ? input.capturedPlanRequests?.get(turnIndex) : undefined;
      recordedPrograms.push({
        turnIndex,
        mode: entry.mode,
        file: `runs/${runKey}/programs/${turnIndex}.json`,
        ...(replyFile ? { replyFile } : {}),
        ...(planRequest ? { planRequest } : {}),
      });
    }
    if (view.layerProgram) {
      const validatedFinal = parseLayerProgram(view.layerProgram);
      if (validatedFinal) {
        const serializedFinal = `${JSON.stringify(validatedFinal, null, 2)}\n`;
        if (serializedFinal !== lastSerialized) {
          const target = assertCaptureFileInsideRunDir(runDir, 'programs', 'final.json');
          await writeFile(target, serializedFinal, 'utf8');
          recordedPrograms.push({
            turnIndex: pendingProgramTurn?.turnIndex ?? programTurnIndex,
            mode: 'final',
            file: `runs/${runKey}/programs/final.json`,
          });
        }
      }
    }
  }
  programTurnIndex = pendingProgramTurn?.turnIndex ?? programTurnIndex;
  const finalProgram = view.layerProgram;
  if (finalProgram) {
    const mattesDir = join(runDir, 'mattes');
    assertDevPath(mattesDir);
    const retainedFrame = input.retainedFrame;
    const steps = retainedFrame?.operationRaster?.programSteps ?? [];
    let patchCursor = 0;
    const layers: readonly { readonly section: 'pre' | 'post'; readonly layer: Layer }[] = [
      ...finalProgram.pre.map(layer => ({ section: 'pre' as const, layer })),
      ...finalProgram.post.map(layer => ({ section: 'post' as const, layer })),
    ];
    const reservedMatteFiles = new Set(layers.map(({ layer }) => `${layer.id}.png`.toLowerCase()));
    for (const { section, layer } of layers) {
      const observed = observedWorkingMattes.get(JSON.stringify([layer.where, layer.protect ?? null]));
      let fullAlpha: Uint8Array | null = null;
      let roi: EvalBox | null = null;
      let reliable = observed?.reliable ?? true;
      let edge = observed?.edge;
      if (layer.kind === 'adjust') {
        const adjustStep = steps.find(
          (step): step is Extract<typeof steps[number], { kind: 'adjust' }> =>
            step.kind === 'adjust' && step.adjustment.id === layer.id,
        );
        if (adjustStep?.adjustment.mask) {
          const { mask, maskSize } = adjustStep.adjustment;
          fullAlpha = maskSize.width === workingWidth && maskSize.height === workingHeight
            ? mask.slice()
            : resizeAlpha8Bilinear(mask, maskSize.width, maskSize.height, workingWidth, workingHeight);
          roi = adjustStep.adjustment.roi ?? observed?.roi ?? { x: 0, y: 0, width: workingWidth, height: workingHeight };
        }
      } else {
        const patchSteps = steps.filter(
          (step): step is Extract<typeof steps[number], { kind: 'masked-patch' }> => step.kind === 'masked-patch',
        );
        const patchStep = patchSteps[patchCursor];
        if (patchStep) patchCursor += 1;
        // A recolour's retained mask can already encode the worker's hardware decisions.
        // Rehearse both solvers against the authored matte when it is available.
        const useObserved = observed && 'op' in layer.source && layer.source.op === 'recolor-surface';
        if (!useObserved && patchStep?.patch.mask && patchStep.patch.sourceSize.width === workingWidth && patchStep.patch.sourceSize.height === workingHeight) {
          const stepRoi = patchStep.patch.roi ?? { x: 0, y: 0, width: workingWidth, height: workingHeight };
          fullAlpha = expandRoiMaskToFullFrame(workingWidth, workingHeight, stepRoi, patchStep.patch.mask);
          roi = stepRoi;
        }
      }
      if (!fullAlpha && observed) {
        fullAlpha = expandRoiMaskToFullFrame(workingWidth, workingHeight, observed.roi, observed.alpha);
        roi = observed.roi;
        reliable = observed.reliable;
        edge = observed.edge;
      }
      if (!fullAlpha || !roi) continue;
      await mkdir(mattesDir, { recursive: true });
      const target = assertCaptureFileInsideRunDir(runDir, 'mattes', `${layer.id}.png`);
      await writePngRgba(target, alpha8ToRgba(workingWidth, workingHeight, fullAlpha));
      let authoredFile: string | undefined;
      if (observed) {
        let filename = `${layer.id}.authored.png`;
        while (reservedMatteFiles.has(filename.toLowerCase())) filename = `${filename.slice(0, -4)}.authored.png`;
        reservedMatteFiles.add(filename.toLowerCase());
        authoredFile = `runs/${runKey}/mattes/${filename}`;
        const authoredTarget = assertCaptureFileInsideRunDir(runDir, 'mattes', filename);
        await writePngRgba(authoredTarget, alpha8ToRgba(workingWidth, workingHeight,
          expandRoiMaskToFullFrame(workingWidth, workingHeight, observed.roi, observed.alpha)));
      }
      recordedMattes.push({
        ...(observed && authoredFile ? { authoredFile, authoredRoi: observed.roi } : {}),
        layerId: layer.id,
        section,
        file: `runs/${runKey}/mattes/${layer.id}.png`,
        roi,
        workingSize: { width: workingWidth, height: workingHeight },
        reliable,
        ...(edge ? { edge } : {}),
      });
    }
  }
  if (observedWorkingAtlas) {
    const target = assertCaptureFileInsideRunDir(runDir, 'scene', 'atlas-meta.json');
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(serializeFrozenAtlasMeta(observedWorkingAtlas), null, 2)}\n`, 'utf8');
    atlasMetaFile = `runs/${runKey}/scene/atlas-meta.json`;
  }
  if (recordedPrograms.length > 0 || recordedMattes.length > 0 || capturedRankPicks.length > 0) {
    return {
      programTurnIndex,
      ...(atlasMetaFile ? { atlasMetaFile } : {}),
      programs: recordedPrograms,
      mattes: recordedMattes,
      rankPicks: capturedRankPicks,
    };
  }
  return undefined;
}

type ProposeRequest = Parameters<GeneralImageWorkerPort['propose']>[0];
type Proposal = Awaited<ReturnType<GeneralImageWorkerPort['propose']>>['proposal'];

/** The image-service facts of a plan-mode request, as sent; null for any other request. */
export function planRequestStamp(request: ProposeRequest): RecordedPlanRequestStamp | null {
  const context = request.layerProgram;
  if (context?.mode !== 'plan' || typeof request.imageServicesAllowed !== 'boolean') return null;
  return {
    imageServicesAllowed: request.imageServicesAllowed,
    generativeEditAvailable: context.scene.generativeEditAvailable === true,
    refusedRungs: context.refusedRungs.filter((rung): rung is string => typeof rung === 'string')
      .slice(0, GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxRefusedRungs),
  };
}

/** The first plan turn's stamp in a capture, or null when the capture predates stamping. */
export function firstPlanRequestStamp(capture: Pick<RecordedFrozenReplayCapture, 'programs'>): RecordedPlanRequestStamp | null {
  const plan = capture.programs.filter(entry => entry.mode === 'plan').sort((a, b) => a.turnIndex - b.turnIndex)[0];
  return plan?.planRequest ?? null;
}

export interface FrozenReplayRecorder {
  /** Counts a model turn; call before the request is sent, as failed turns keep their number. */
  beginTurn(): number;
  /**
   * Records what a returned proposal contributes: a planned program, the program a repair started from, a rank pick.
   * True when the turn now holds a program (its file will be `programs/<turnIndex>.json`).
   */
  observeProposal(turnIndex: number, request: ProposeRequest, proposal: Proposal): boolean;
  /** A worker port whose model turns are recorded; every other member is passed through untouched. */
  observeWorker<T extends GeneralImageWorkerPort>(worker: T): T;
  /** The production matte resolver, recording each working-grid matte and the atlas it came from. */
  readonly resolveMatte: ResolveMatteFn;
  onRetainedFrame(pixels: object, frame: GeneralImageRetainedFrame): void;
  /**
   * Call on every controller change: binds the program the task now holds to the turn that produced it. Returns
   * that turn's index when this call bound a program, else null.
   */
  observeView(view: Pick<GeneralImageTaskView, 'layerProgram'>): number | null;
  retainedFrameFor(pixels: object | null | undefined): GeneralImageRetainedFrame | null;
  write(runDir: string, view: Pick<GeneralImageTaskView, 'layerProgram'>, deliveredPixels?: object | null): Promise<RecordedFrozenReplayCapture | undefined>;
}

/**
 * Gathers a task's replay capture from the seams every controller exposes: its worker port (model turns), the
 * `layerProgramHooks.resolveMatte` hook, `onRetainedFrame` and its change subscription. It observes only: the
 * resolver returns exactly what the production resolver returns.
 */
export function createFrozenReplayRecorder(options: {
  readonly runKey: string;
  readonly workingWidth: number;
  readonly workingHeight: number;
  /** sha256 of the working-grid RGBA bytes, as the program contract records it. */
  readonly workingSourceSha256: string;
}): FrozenReplayRecorder {
  const { runKey, workingWidth, workingHeight, workingSourceSha256 } = options;
  const capturedPrograms = new Map<number, { mode: CapturedProgramTurnMode | 'final'; program: LayerProgram }>();
  // observeView rebinds capturedPrograms to what the host applied; the planner's own plan replies stay here.
  const capturedReplies = new Map<number, LayerProgram>();
  const capturedPlanRequests = new Map<number, RecordedPlanRequestStamp>();
  const capturedRankPicks: RecordedCompetitionRankPick[] = [];
  const observedWorkingMattes = new Map<string, ResolvedMatte>();
  const framed = new WeakMap<object, GeneralImageRetainedFrame>();
  let observedWorkingAtlas = null as PartAtlas | null;
  let pendingProgramTurn = null as { turnIndex: number; mode: CapturedProgramTurnMode } | null;
  let lastObservedProgram = null as LayerProgram | null;
  let lastRetainedFrame = null as GeneralImageRetainedFrame | null;
  let turns = 0;

  const recorder: FrozenReplayRecorder = {
    beginTurn: () => ++turns,
    observeProposal(turnIndex, request, p) {
      if (p.kind === 'layer-program-plan') {
        const candidateProgram = parseLayerProgram({
          programId: `turn-${turnIndex}`,
          sourceSha256: workingSourceSha256,
          steerEpoch: 0,
          intent: p.intent,
          queries: p.queries,
          pre: p.pre,
          reframe: p.reframe,
          post: p.post,
          attempts: [],
        });
        if (candidateProgram) {
          capturedPrograms.set(turnIndex, { mode: 'plan', program: candidateProgram });
          capturedReplies.set(turnIndex, candidateProgram);
          const stamp = planRequestStamp(request);
          if (stamp) capturedPlanRequests.set(turnIndex, stamp);
        }
        pendingProgramTurn = { turnIndex, mode: 'plan' };
        return candidateProgram !== null;
      }
      if (p.kind === 'layer-program-repair' || p.kind === 'layer-program-repair-findings' || p.kind === 'layer-program-diff') {
        const mode = p.kind === 'layer-program-diff' ? 'diff' as const : 'repair' as const;
        pendingProgramTurn = { turnIndex, mode };
        const baseProgram = request.layerProgram?.currentProgram ? parseLayerProgram(request.layerProgram.currentProgram) : null;
        if (baseProgram) capturedPrograms.set(turnIndex, { mode, program: baseProgram });
        return baseProgram !== null;
      }
      if (p.kind === 'layer-program-rank') {
        const parsedInstructions = parseCompetitionRankInstructions(request.layerProgram?.review?.instructions);
        capturedRankPicks.push({
          turnIndex,
          layerId: parsedInstructions.layerId,
          winner: p.decision.winner,
          winnerSourceKind: parsedInstructions.candidateSourceKinds[p.decision.winner] ?? null,
          ranking: [...p.decision.ranking],
          candidateLabels: request.layerProgram?.review?.candidateLabels ? [...request.layerProgram.review.candidateLabels] : [],
          candidateSourceKinds: parsedInstructions.candidateSourceKinds,
          reason: p.decision.reason,
        });
      }
      return false;
    },
    observeWorker(worker) {
      return new Proxy(worker, {
        get(target, prop, receiver) {
          if (prop === 'propose') {
            const observed: GeneralImageWorkerPort['propose'] = async (request, signal) => {
              const turnIndex = recorder.beginTurn();
              const turn = await target.propose(request, signal);
              // The capture is a by-product; a recording fault must not change what the task receives.
              try { recorder.observeProposal(turnIndex, request, turn.proposal); } catch { /* observation only */ }
              return turn;
            };
            return observed;
          }
          const value = Reflect.get(target, prop, receiver) as unknown;
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      });
    },
    resolveMatte(where, protect, atlas, grid, confirmation) {
      const resolved = resolveMatte(where, protect, atlas, grid, confirmation);
      if (grid === 'working') {
        if (atlas.workingSize.width === workingWidth && atlas.workingSize.height === workingHeight) observedWorkingAtlas = atlas;
        observedWorkingMattes.set(JSON.stringify([where, protect ?? null]), {
          ...resolved,
          alpha: resolved.alpha.slice(),
          band: resolved.band.slice(),
        });
      }
      return resolved;
    },
    onRetainedFrame(pixels, frame) {
      framed.set(pixels, frame);
      lastRetainedFrame = frame;
    },
    observeView(view) {
      if (!view.layerProgram || view.layerProgram === lastObservedProgram) return null;
      lastObservedProgram = view.layerProgram;
      const parsed = parseLayerProgram(view.layerProgram);
      if (!parsed || !pendingProgramTurn) return null;
      capturedPrograms.set(pendingProgramTurn.turnIndex, { mode: pendingProgramTurn.mode, program: parsed });
      return pendingProgramTurn.turnIndex;
    },
    retainedFrameFor: pixels => (pixels ? framed.get(pixels) : undefined) ?? lastRetainedFrame,
    write: (runDir, view, deliveredPixels) => writeFrozenReplayCapture({
      runDir,
      runKey,
      workingWidth,
      workingHeight,
      capturedPrograms,
      capturedReplies,
      capturedPlanRequests,
      capturedRankPicks,
      pendingProgramTurn,
      finalProgram: view.layerProgram,
      retainedFrame: recorder.retainedFrameFor(deliveredPixels),
      observedWorkingMattes,
      observedWorkingAtlas,
    }),
  };
  return recorder;
}

const HELD_OUT_PATH = /hold[-_]?out|held[-_]?out/i;

/** Throws when the path, or what it resolves to through symlinks, names held-out data. Missing tails are allowed. */
export async function assertCaptureDevelopmentPath(path: string): Promise<string> {
  const absolute = resolve(path);
  const refuse = (value: string): string => {
    if (HELD_OUT_PATH.test(value)) throw new Error('Replay captures accept development paths only.');
    return value;
  };
  refuse(path);
  refuse(absolute);
  let existing = absolute;
  for (;;) {
    try { refuse(await realpath(existing)); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(existing) === existing) throw error;
      existing = dirname(existing);
    }
  }
  return absolute;
}

/**
 * Identifies the program contract a capture was planned under: the LayerProgram feature, its limits and adjust
 * rules, and the worker toolkit revision. A capture whose digest differs from the current one is stale.
 */
export function layerProgramContractDigest(toolkitRevision: string): string {
  return createHash('sha256').update(JSON.stringify([
    GENERAL_IMAGE_LAYER_PROGRAM_FEATURE,
    GENERAL_IMAGE_LAYER_PROGRAM_LIMITS,
    LAYER_PROGRAM_ADJUST_OPS,
    LAYER_PROGRAM_ADJUST_PARAM_RULES,
    toolkitRevision,
  ])).digest('hex');
}

/** The checked-out revision, with `-dirty` when tracked files differ from it; null outside a repository. */
export async function engineRevisionStamp(cwd: string = process.cwd()): Promise<string | null> {
  try {
    const revision = (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd })).stdout.trim();
    if (!/^[0-9a-f]{40,64}$/.test(revision)) return null;
    const dirty = (await execFileAsync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd })).stdout.trim().length > 0;
    return dirty ? `${revision}-dirty` : revision;
  } catch { return null; }
}

export const LIVE_TASK_CAPTURE_RUN_KEY = 'live-task';

/** What the frozen solver reads from a scored receipt, plus the stamps a capture bank files a capture under. */
export interface LiveTaskCaptureRecord extends Pick<EvalTaskRunRecord,
  'schemaVersion' | 'runKey' | 'taskId' | 'prompt' | 'approvedArea' | 'workingWidth' | 'workingHeight'
  | 'sourceFile' | 'resultFile' | 'plannerProvider' | 'plannerModel'> {
  readonly captureKind: 'live-task';
  readonly capturedReplay: RecordedFrozenReplayCapture;
  /** sha256 of the source photo's RGBA bytes. */
  readonly sourceSha256: string;
  readonly engineRevision: string | null;
  readonly contractDigest: string;
  readonly capturedAt: string;
  /** The first plan request's `imageServicesAllowed` (see `RecordedPlanRequestStamp`); absent on older captures. */
  readonly imageServicesAllowed?: boolean;
}

/**
 * Writes a live task's capture beside its receipt as a capture directory: `<out>/runs/live-task.json` and, under
 * `<out>/runs/live-task/`, the source, the delivered result, turn programs, mattes and atlas metadata. Returns the
 * record's path relative to `out`, or null when the task left nothing to replay.
 */
export async function writeLiveTaskReplayCapture(input: {
  readonly out: string;
  readonly recorder: FrozenReplayRecorder;
  readonly view: Pick<GeneralImageTaskView, 'layerProgram'>;
  readonly goal: string;
  readonly source: RgbaImage;
  readonly result: RgbaImage | null;
  readonly deliveredPixels?: object | null;
  readonly plannerProvider: string | null;
  readonly plannerModel: string | null;
  readonly engineRevision: string | null;
  readonly contractDigest: string;
  readonly capturedAt: string;
}): Promise<string | null> {
  const out = await assertCaptureDevelopmentPath(input.out);
  const runKey = LIVE_TASK_CAPTURE_RUN_KEY;
  const runDir = join(out, 'runs', runKey);
  const capturedReplay = await input.recorder.write(runDir, input.view, input.deliveredPixels);
  if (!capturedReplay || capturedReplay.programs.length === 0) return null;
  await mkdir(runDir, { recursive: true });
  await writePngRgba(join(runDir, 'source.png'), input.source);
  if (input.result) await writePngRgba(join(runDir, 'result.png'), input.result);
  const record: LiveTaskCaptureRecord = {
    schemaVersion: 1,
    captureKind: 'live-task',
    runKey,
    taskId: runKey,
    prompt: input.goal,
    approvedArea: 'engine-finds-it',
    workingWidth: input.source.width,
    workingHeight: input.source.height,
    sourceFile: `runs/${runKey}/source.png`,
    resultFile: input.result ? `runs/${runKey}/result.png` : null,
    plannerProvider: input.plannerProvider,
    plannerModel: input.plannerModel,
    sourceSha256: createHash('sha256').update(input.source.data).digest('hex'),
    engineRevision: input.engineRevision,
    contractDigest: input.contractDigest,
    capturedAt: input.capturedAt,
    capturedReplay,
  };
  const planRequest = firstPlanRequestStamp(capturedReplay);
  const stamped: LiveTaskCaptureRecord = planRequest ? { ...record, imageServicesAllowed: planRequest.imageServicesAllowed } : record;
  const file = `runs/${runKey}.json`;
  await writeFile(join(out, file), `${JSON.stringify(stamped, null, 2)}\n`, 'utf8');
  return file;
}
