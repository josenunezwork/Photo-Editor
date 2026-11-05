import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageImageServiceDescriptor, type GeneralImagePixels, type GeneralImageServiceRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { isRecord } from '@/lib/guards';
import { ImageServiceFailure } from './imageServiceFailure';

/**
 * Best-of-N image edit: one planned image-edit fans out to N differentiated renderings from a cheap image
 * provider, a local measurement screen plus an optional cheap vision ranking picks one, and only that one
 * becomes the candidate the expensive critic reviews. The bundle is one admitted image call whose ceiling is
 * the sum of every arm's ceiling plus the ranking ceiling, so the worker's single reservation remains the
 * true worst case. Arms are distinct prompts dispatched once each; nothing is retried.
 */
export const IMAGE_EDIT_BEST_OF_MAX_ARMS = 3;
const CHANGE_THRESHOLD = 6;
/**
 * An arm applied the edit only when at least max(16, this share of the target ∩ support) pixels changed inside the
 * targets dilated by TARGET_REACH; it drifted when the change outside the targets dilated by DRIFT_CLEARANCE exceeds
 * DRIFT_RATIO times that target change. Calibrated offline on the saved wave-16/17 arms (s04, s06, s07).
 */
export const IMAGE_EDIT_BEST_OF_TARGET_FLOOR = Object.freeze({ minPixels: 16, fraction: 0.002 });
export const IMAGE_EDIT_BEST_OF_DRIFT_RATIO = 2;
const TARGET_REACH = 6, DRIFT_CLEARANCE = 24;
/** The abort message on an arm signal cut off as a straggler; the runner keys on it, and the arm's hold stays charged. */
export const IMAGE_EDIT_BEST_OF_STRAGGLER_REASON = 'best-of-straggler-cutoff';
/**
 * What happens to an arm still running at the straggler cutoff. 'abort' (the default) aborts its signal with the straggler
 * reason. 'detach' stops waiting but leaves its request running so its own response can settle its billing; its pixels are
 * discarded, never ranked or returned, and the caller drains it through `onDetach`. Owner aborts still reach a detached arm.
 */
export const IMAGE_EDIT_BEST_OF_STRAGGLER_MODES = Object.freeze(['abort', 'detach'] as const);
export type ImageEditBestOfStragglerMode = typeof IMAGE_EDIT_BEST_OF_STRAGGLER_MODES[number];
/** Once two arms are valid the rest get until dispatch + min(factor × slowest valid, slowest valid + maxExtraMs). */
export const IMAGE_EDIT_BEST_OF_STRAGGLER_GRACE = Object.freeze({ factor: 1.5, maxExtraMs: 30_000 });

export const IMAGE_EDIT_BEST_OF_ARM_EMPHASES: readonly string[] = Object.freeze([
  '',
  ' Rendering emphasis for this variant: physically consistent light. Match the scene\'s light direction, color temperature, contact shadows and reflections so every edited area sits naturally in the photograph.',
  ' Rendering emphasis for this variant: faithful material and texture. Keep the original fine detail, grain, edges, seams and highlights intact while applying the requested change completely and evenly.',
]);

export interface ImageEditBestOfConfiguration {
  readonly arms: number;
  /** Zero disables ranking; the measurement screen then chooses. */
  readonly rankCeilingMicros: number;
}

export function imageEditBestOfDescriptor(arm: GeneralImageImageServiceDescriptor, configuration: ImageEditBestOfConfiguration): GeneralImageImageServiceDescriptor {
  const { arms, rankCeilingMicros } = configuration;
  if (!Number.isSafeInteger(arms) || arms < 2 || arms > IMAGE_EDIT_BEST_OF_MAX_ARMS || !Number.isSafeInteger(rankCeilingMicros) || rankCeilingMicros < 0 || !Number.isSafeInteger(arm.maxCostMicrosPerCall) || arm.maxCostMicrosPerCall <= 0) throw new Error('Best-of image edit configuration is invalid.');
  const executionRevision = `${arm.executionRevision}-best-of-${arms}${rankCeilingMicros > 0 ? '-ranked' : ''}-v1`;
  const maxCostMicrosPerCall = arms * arm.maxCostMicrosPerCall + rankCeilingMicros;
  if (executionRevision.length > 80 || maxCostMicrosPerCall > 100_000_000) throw new Error('Best-of image edit descriptor exceeds protocol bounds.');
  return Object.freeze({ provider: arm.provider, model: arm.model, maxCostMicrosPerCall, executionRevision });
}

/** Arm 0 is the planner's exact prompt; later arms append one fixed rendering emphasis and are skipped if too long. */
export function imageEditBestOfPrompts(prompt: string, arms: number, maxCharacters: number = GENERAL_IMAGE_LIMITS.maxGoalCharacters): string[] {
  const prompts = [prompt];
  for (let index = 1; index < Math.min(arms, IMAGE_EDIT_BEST_OF_ARM_EMPHASES.length); index++) {
    const next = prompt + IMAGE_EDIT_BEST_OF_ARM_EMPHASES[index];
    if (next.length <= maxCharacters) prompts.push(next);
  }
  return prompts;
}

export interface ImageEditTargetRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface ImageEditBestOfTargets {
  readonly rects: readonly ImageEditTargetRect[];
  /** True when the rects are the request's own target rectangles, not the support bounds or the frame. */
  readonly requested: boolean;
}
/** Request targets read defensively, clamped to the frame; otherwise the bounds of mask alpha > 0, else the whole frame. */
export function imageEditBestOfTargets(request: Pick<GeneralImageServiceRequest, 'source' | 'mask'>): ImageEditBestOfTargets {
  const { width, height } = request.source;
  const raw = (request as { targetRects?: readonly { x: number; y: number; width: number; height: number }[] }).targetRects;
  const rects: ImageEditTargetRect[] = [];
  if (Array.isArray(raw)) for (const rect of raw.slice(0, 32)) {
    if (!isRecord(rect) || ![rect.x, rect.y, rect.width, rect.height].every(value => typeof value === 'number' && Number.isFinite(value))) continue;
    const { x, y, width: w, height: h } = rect as unknown as ImageEditTargetRect;
    const left = Math.max(0, Math.floor(x)), top = Math.max(0, Math.floor(y)), right = Math.min(width, Math.ceil(x + w)), bottom = Math.min(height, Math.ceil(y + h));
    if (right > left && bottom > top) rects.push({ x: left, y: top, width: right - left, height: bottom - top });
  }
  if (rects.length) return { rects, requested: true };
  const mask = request.mask ? Buffer.from(request.mask.rgbaBase64, 'base64') : null;
  if (mask && request.mask!.width === width && request.mask!.height === height && mask.length === width * height * 4) {
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (mask[(y * width + x) * 4 + 3]! > 0) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    if (maxX >= 0) return { rects: [{ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }], requested: false };
  }
  return { rects: [{ x: 0, y: 0, width, height }], requested: false };
}

export interface ImageEditArmMeasurement {
  readonly changedFraction: number;
  readonly meanAbsDelta: number;
  readonly supportPixels: number;
  /** Support pixels inside the undilated targets. */
  readonly targetPixels: number;
  /** Changed support pixels inside the targets dilated by 6 px. */
  readonly targetChanged: number;
  /** Changed support pixels outside the targets dilated by 24 px. */
  readonly outsideChanged: number;
}

/**
 * Changed share and mean RGB delta inside the effective support (mask alpha > 0, or the whole frame), plus the change
 * near the targets and well away from them; a pixel changed when its largest channel delta exceeds 6.
 */
export function measureImageEditArm(input: GeneralImagePixels, mask: GeneralImagePixels | null, output: GeneralImagePixels, targets: readonly ImageEditTargetRect[] = [{ x: 0, y: 0, width: input.width, height: input.height }]): ImageEditArmMeasurement | null {
  if (output.width !== input.width || output.height !== input.height || mask && (mask.width !== input.width || mask.height !== input.height)) return null;
  const before = Buffer.from(input.rgbaBase64, 'base64'), after = Buffer.from(output.rgbaBase64, 'base64'), support = mask ? Buffer.from(mask.rgbaBase64, 'base64') : null;
  const { width, height } = input, expected = width * height * 4;
  if (before.length !== expected || after.length !== expected || support && support.length !== expected) return null;
  // Zone 3: inside a target; 2: within TARGET_REACH of one; 1: within DRIFT_CLEARANCE; 0: outside.
  const zone = new Uint8Array(width * height);
  for (const [grow, value] of [[DRIFT_CLEARANCE, 1], [TARGET_REACH, 2], [0, 3]] as const) for (const rect of targets) {
    const left = Math.max(0, rect.x - grow), top = Math.max(0, rect.y - grow), right = Math.min(width, rect.x + rect.width + grow), bottom = Math.min(height, rect.y + rect.height + grow);
    for (let y = top; y < bottom; y++) zone.fill(value, y * width + left, y * width + Math.max(left, right));
  }
  let supportPixels = 0, changed = 0, delta = 0, targetPixels = 0, targetChanged = 0, outsideChanged = 0;
  for (let pixel = 0, offset = 0; offset < expected; pixel++, offset += 4) {
    if (support && support[offset + 3] === 0) continue;
    supportPixels++;
    const place = zone[pixel]!;
    if (place === 3) targetPixels++;
    const difference = Math.max(Math.abs(after[offset]! - before[offset]!), Math.abs(after[offset + 1]! - before[offset + 1]!), Math.abs(after[offset + 2]! - before[offset + 2]!));
    delta += difference;
    if (difference <= CHANGE_THRESHOLD) continue;
    changed++;
    if (place >= 2) targetChanged++;
    else if (place === 0) outsideChanged++;
  }
  if (supportPixels === 0) return null;
  return { changedFraction: changed / supportPixels, meanAbsDelta: delta / supportPixels, supportPixels, targetPixels, targetChanged, outsideChanged };
}
/** 'no-visible-change' when too little changed at the targets; 'drift' when requested targets saw less change than elsewhere. */
export function imageEditArmStatus(measurement: ImageEditArmMeasurement, requestedTargets: boolean): 'valid' | 'no-visible-change' | 'drift' {
  if (measurement.targetChanged < Math.max(IMAGE_EDIT_BEST_OF_TARGET_FLOOR.minPixels, IMAGE_EDIT_BEST_OF_TARGET_FLOOR.fraction * measurement.targetPixels)) return 'no-visible-change';
  if (requestedTargets && measurement.outsideChanged > IMAGE_EDIT_BEST_OF_DRIFT_RATIO * measurement.targetChanged) return 'drift';
  return 'valid';
}

export interface ImageEditBestOfRankInput {
  readonly prompt: string;
  readonly source: GeneralImagePixels;
  readonly mask: GeneralImagePixels | null;
  readonly candidates: readonly GeneralImagePixels[];
  /** The request's own target rectangles in source pixels, when it named any. */
  readonly targets?: readonly ImageEditTargetRect[];
}
/**
 * `edgeDefects` and `appliedRequestedChange`, when present, have one flag per candidate in the order the candidates
 * were presented; a candidate flagged as not applying the requested change is never chosen.
 */
export interface ImageEditBestOfRanking { readonly order: readonly number[]; readonly chargedMicros: number; readonly costStatus: 'upper-bound' | 'reported'; readonly rationale?: string; readonly edgeDefects?: readonly boolean[]; readonly appliedRequestedChange?: readonly boolean[] }
export interface ImageEditBestOfRanker {
  readonly ceilingMicros: number;
  rank(input: ImageEditBestOfRankInput, signal: AbortSignal, deadlineAt: number): Promise<ImageEditBestOfRanking>;
}

export interface ImageEditBestOfArmReport {
  readonly arm: number;
  /** 'detached': still running at the cutoff in 'detach' mode; charged its hold here because its cost is not yet known. */
  readonly status: 'valid' | 'no-visible-change' | 'drift' | 'invalid' | 'failed' | 'detached';
  readonly chargedMicros: number;
  readonly measurement: ImageEditArmMeasurement | null;
  readonly failure?: Readonly<{ kind: string; dispatch: string }>;
}
/**
 * `chosenArm` is -1 with selection 'none' when no arm returned a usable rendering, and with 'none-acceptable' when
 * renderings returned but none both changed the target without drift and was judged to apply the request (the input
 * pixels are then returned unchanged). `presentedOrder` lists arm indices in the order the ranker saw them;
 * `edgeDefects[i]` and `appliedRequestedChange[i]` belong to arm `presentedOrder[i]`. A failed ranking records the
 * presented order at the top level.
 */
export interface ImageEditBestOfReport {
  readonly arms: readonly ImageEditBestOfArmReport[];
  readonly chosenArm: number;
  readonly selection: 'vision-ranking' | 'measurement-fallback' | 'only-valid-arm' | 'none-acceptable' | 'none';
  readonly ranking: Readonly<{ order: readonly number[]; presentedOrder: readonly number[]; chargedMicros: number; rationale?: string; edgeDefects?: readonly boolean[]; appliedRequestedChange?: readonly boolean[] }> | null;
  readonly rankingFailure: string | null;
  readonly presentedOrder?: readonly number[];
  readonly chargedMicros: number;
}

export interface ImageEditBestOfOptions {
  readonly request: GeneralImageServiceRequest;
  readonly bundle: GeneralImageImageServiceDescriptor;
  readonly arm: GeneralImageImageServiceDescriptor;
  readonly configuration: ImageEditBestOfConfiguration;
  armImageEdit(request: GeneralImageServiceRequest, signal: AbortSignal, arm: number): Promise<GeneralImageServiceResult>;
  readonly ranker?: ImageEditBestOfRanker | null;
  readonly signal: AbortSignal;
  /** Wall-clock bound for the ranking call, measured from when the arms settle or are cut off. */
  readonly rankTimeoutMs?: number;
  readonly onReport?: (report: ImageEditBestOfReport) => void;
  /** Defaults to 'abort'. */
  readonly stragglers?: ImageEditBestOfStragglerMode;
  /**
   * Called once per detached arm at the cutoff, before the bundle returns. `settled` never rejects: it resolves with the
   * arm's eventual report (its own status and charge) once its request finishes; the caller must wait for it before closing.
   */
  readonly onDetach?: (arm: number, settled: Promise<ImageEditBestOfArmReport>) => void;
}

function failureCharge(error: unknown, ceiling: number): number {
  return error instanceof ImageServiceFailure && error.dispatch === 'notSent' || isRecord(error) && error.dispatch === 'notSent' ? 0 : ceiling;
}
/** Reproducible shuffle against position bias: the seed is the first 8 bytes of sha256 over each rendering's sha256. */
export function imageEditBestOfPresentation(candidates: readonly GeneralImagePixels[]): number[] {
  const digest = createHash('sha256');
  for (const candidate of candidates) digest.update(createHash('sha256').update(candidate.rgbaBase64).digest());
  let seed = digest.digest().readBigUInt64BE(0);
  const pool = candidates.map((_, index) => index), presented: number[] = [];
  while (pool.length) { const length = BigInt(pool.length); presented.push(pool.splice(Number(seed % length), 1)[0]!); seed /= length; }
  return presented;
}
function severity(error: unknown): number {
  if (!isRecord(error)) return 0;
  if (['billing', 'auth', 'model-unavailable'].includes(String(error.kind)) && !error.runnerGuardRefusal) return 3;
  if (!error.runnerGuardRefusal && error instanceof ImageServiceFailure) return 2;
  return error.dispatch === 'notSent' ? 0 : 1;
}

type ArmOutcome = { readonly status: 'fulfilled'; readonly value: GeneralImageServiceResult } | { readonly status: 'rejected'; readonly reason: unknown };
/** `result` is set only for a measured rendering; `returned` is whatever the arm resolved with. */
interface ArmAssessment { readonly report: ImageEditBestOfArmReport; readonly result: GeneralImageServiceResult | null; readonly returned: GeneralImageServiceResult | null; readonly reason: unknown }

export async function runImageEditBestOf(options: ImageEditBestOfOptions): Promise<GeneralImageServiceResult> {
  const { request, bundle, arm, configuration, signal } = options;
  const detach = options.stragglers === 'detach';
  let expected: GeneralImageImageServiceDescriptor;
  try { expected = imageEditBestOfDescriptor(arm, configuration); }
  catch { throw new ImageServiceFailure('input', 'notSent', 'Best-of image edit configuration is not admitted.'); }
  const ranker = configuration.rankCeilingMicros > 0 ? options.ranker ?? null : null;
  if (options.stragglers !== undefined && !IMAGE_EDIT_BEST_OF_STRAGGLER_MODES.includes(options.stragglers)) throw new ImageServiceFailure('input', 'notSent', 'Best-of image edit straggler mode is not admitted.');
  if (JSON.stringify(expected) !== JSON.stringify(bundle) || request.maxCostMicros !== bundle.maxCostMicrosPerCall || request.imageService && JSON.stringify(request.imageService) !== JSON.stringify(bundle)
    || ranker && (!Number.isSafeInteger(ranker.ceilingMicros) || ranker.ceilingMicros <= 0 || ranker.ceilingMicros > configuration.rankCeilingMicros)) throw new ImageServiceFailure('input', 'notSent', 'Best-of image edit request is not admitted.');
  if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
  const prompts = imageEditBestOfPrompts(request.prompt, configuration.arms);
  const armRequests = prompts.map(prompt => ({ ...request, prompt, maxCostMicros: arm.maxCostMicrosPerCall, ...(request.imageService ? { imageService: arm } : {}) }));
  const mask: GeneralImageAsset | null = request.mask;
  const targets = imageEditBestOfTargets(request);
  const assess = (index: number, outcome: ArmOutcome, cutOff = false): ArmAssessment => {
    if (outcome.status === 'rejected') {
      const cost = failureCharge(outcome.reason, arm.maxCostMicrosPerCall);
      const failure = cutOff ? { kind: 'straggler-cutoff', dispatch: 'unknown' } : { kind: isRecord(outcome.reason) ? String(outcome.reason.kind ?? 'unknown') : 'unknown', dispatch: isRecord(outcome.reason) ? String(outcome.reason.dispatch ?? 'unknown') : 'unknown' };
      return { report: { arm: index, status: 'failed', chargedMicros: cost, measurement: null, failure }, result: null, returned: null, reason: outcome.reason };
    }
    const result = outcome.value;
    const cost = Number.isSafeInteger(result.chargedMicros) && result.chargedMicros >= 0 ? result.chargedMicros : arm.maxCostMicrosPerCall;
    const measurement = cost <= arm.maxCostMicrosPerCall ? measureImageEditArm(request.source, mask, result.pixels, targets.rects) : null;
    if (!measurement) return { report: { arm: index, status: 'invalid', chargedMicros: cost, measurement: null }, result: null, returned: result, reason: null };
    return { report: { arm: index, status: imageEditArmStatus(measurement, targets.requested), chargedMicros: cost, measurement }, result, returned: result, reason: null };
  };
  // Straggler cutoff: once two arms are valid, the rest race a deadline recomputed from the slowest valid return. At the
  // deadline each is aborted with the straggler reason and reported failed ('abort'), or left running and reported detached
  // ('detach'); either way it is charged its hold here and any late result never reaches the ranking or the output.
  const assessed: (ArmAssessment | null)[] = armRequests.map(() => null);
  const controllers = armRequests.map(() => new AbortController());
  const dispatchAt = Date.now(), validElapsed: number[] = [];
  let cut = false, timer: ReturnType<typeof setTimeout> | undefined, release: () => void = () => undefined;
  const cutoff = new Promise<void>(resolve => { release = resolve; });
  const arrive = (index: number, outcome: ArmOutcome) => {
    if (cut) return;
    const assessment = assess(index, outcome);
    assessed[index] = assessment;
    if (assessment.report.status !== 'valid') return;
    validElapsed.push(Date.now() - dispatchAt);
    if (validElapsed.length < 2) return;
    const slowest = Math.max(...validElapsed);
    clearTimeout(timer);
    timer = setTimeout(release, Math.max(0, dispatchAt + Math.min(IMAGE_EDIT_BEST_OF_STRAGGLER_GRACE.factor * slowest, slowest + IMAGE_EDIT_BEST_OF_STRAGGLER_GRACE.maxExtraMs) - Date.now()));
  };
  // Every arm promise is consumed here, so a late rejection is never unhandled.
  const outcomes = armRequests.map((armRequest, index) => Promise.resolve().then(() => options.armImageEdit(armRequest, AbortSignal.any([signal, controllers[index]!.signal]), index))
    .then((value): ArmOutcome => ({ status: 'fulfilled', value }), (reason: unknown): ArmOutcome => ({ status: 'rejected', reason })));
  const runs = outcomes.map((outcome, index) => outcome.then(value => arrive(index, value)));
  try { await Promise.race([Promise.all(runs), cutoff]); }
  finally { clearTimeout(timer); cut = true; }
  assessed.forEach((entry, index) => {
    if (entry) return;
    if (detach) {
      assessed[index] = { report: { arm: index, status: 'detached', chargedMicros: arm.maxCostMicrosPerCall, measurement: null }, result: null, returned: null, reason: null };
      const settled = outcomes[index]!.then(outcome => assess(index, outcome).report, () => assessed[index]!.report);
      try { options.onDetach?.(index, settled); } catch { /* A throwing observer must not strand the bundle. */ }
      return;
    }
    const reason = new DOMException(IMAGE_EDIT_BEST_OF_STRAGGLER_REASON, 'AbortError');
    controllers[index]!.abort(reason);
    assessed[index] = assess(index, { status: 'rejected', reason }, true);
  });
  const reports: ImageEditBestOfArmReport[] = [];
  const valid: { arm: number; result: GeneralImageServiceResult }[] = [];
  let charged = 0, upperBound = false, returned = 0;
  for (const entry of assessed as ArmAssessment[]) {
    const { report, result, returned: raw } = entry;
    charged += report.chargedMicros;
    if (raw ? raw.costStatus !== 'reported' || report.chargedMicros !== raw.chargedMicros : report.chargedMicros > 0) upperBound = true;
    reports.push(report);
    if (!result) continue;
    returned++;
    if (report.status === 'valid') valid.push({ arm: report.arm, result });
  }
  if (returned === 0) {
    options.onReport?.({ arms: reports, chosenArm: -1, selection: 'none', ranking: null, rankingFailure: null, chargedMicros: charged });
    const failures = (assessed as ArmAssessment[]).flatMap(entry => entry.report.status === 'failed' ? [entry.reason] : []);
    if (failures.length === 0) throw new ImageServiceFailure('invalid', 'sent', 'No best-of image arm returned a usable result.');
    throw failures.reduce((worst, next) => severity(next) > severity(worst) ? next : worst);
  }
  let chosen: { arm: number; result: GeneralImageServiceResult } | null = valid[0] ?? null;
  let selection: ImageEditBestOfReport['selection'] = valid.length === 1 ? 'only-valid-arm' : valid.length === 0 ? 'none-acceptable' : 'measurement-fallback';
  let ranking: ImageEditBestOfReport['ranking'] = null, rankingFailure: string | null = null, presentedOrder: number[] | null = null;
  if (valid.length >= 2 && ranker && !signal.aborted) {
    const deadlineAt = Date.now() + Math.max(1, options.rankTimeoutMs ?? 60_000);
    const rankSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadlineAt - Date.now()))]);
    const presented = imageEditBestOfPresentation(valid.map(entry => entry.result.pixels));
    presentedOrder = presented.map(index => valid[index]!.arm);
    try {
      const answer = await ranker.rank({ prompt: request.prompt, source: request.source, mask, candidates: presented.map(index => valid[index]!.result.pixels), ...(targets.requested ? { targets: targets.rects } : {}) }, rankSignal, deadlineAt);
      const order = [...answer.order];
      const cost = Number.isSafeInteger(answer.chargedMicros) && answer.chargedMicros >= 0 && answer.chargedMicros <= ranker.ceilingMicros ? answer.chargedMicros : ranker.ceilingMicros;
      charged += cost; if (answer.costStatus !== 'reported' || cost !== answer.chargedMicros) upperBound = true;
      if (order.length === valid.length && new Set(order).size === order.length && order.every(index => Number.isSafeInteger(index) && index >= 0 && index < valid.length)) {
        const flags = (value: unknown) => Array.isArray(value) && value.length === valid.length && value.every(flag => typeof flag === 'boolean') ? [...value as boolean[]] : null;
        const edgeDefects = flags(answer.edgeDefects), applied = flags(answer.appliedRequestedChange);
        const ranked = order.map(index => ({ ...valid[presented[index]!]!, applied: applied ? applied[index]! : true }));
        const acceptable = ranked.filter(entry => entry.applied);
        chosen = acceptable[0] ?? null; selection = chosen ? 'vision-ranking' : 'none-acceptable';
        ranking = { order: ranked.map(entry => entry.arm), presentedOrder, chargedMicros: cost, ...(typeof answer.rationale === 'string' ? { rationale: answer.rationale.slice(0, 400) } : {}), ...(edgeDefects ? { edgeDefects } : {}), ...(applied ? { appliedRequestedChange: applied } : {}) };
      } else rankingFailure = 'invalid-order';
    } catch (error) {
      const cost = isRecord(error) && Number.isSafeInteger(error.chargedMicros) && (error.chargedMicros as number) >= 0 && (error.chargedMicros as number) <= ranker.ceilingMicros ? error.chargedMicros as number : ranker.ceilingMicros;
      charged += cost; if (cost > 0) upperBound = true;
      rankingFailure = isRecord(error) && typeof error.reason === 'string' ? error.reason.slice(0, 80) : 'ranking-failed';
    }
  }
  if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
  const report: ImageEditBestOfReport = { arms: reports, chosenArm: chosen ? chosen.arm : -1, selection, ranking, rankingFailure, ...(rankingFailure && presentedOrder ? { presentedOrder } : {}), chargedMicros: charged };
  options.onReport?.(report);
  const extra: Record<string, number> = { bestOfArms: reports.length, bestOfValidArms: valid.length, bestOfChosenArm: chosen ? chosen.arm + 1 : 0, bestOfVisionRanked: ranking ? 1 : 0 };
  const costStatus = upperBound ? 'upper-bound' as const : 'reported' as const;
  // No acceptable rendering: the input pixels come back exactly, as a normal charged result, never as a failure.
  if (!chosen) return { pixels: { width: request.source.width, height: request.source.height, rgbaBase64: request.source.rgbaBase64 }, measurements: extra, chargedMicros: charged, costStatus,
    summary: `Best of ${reports.length} independent renderings: no rendering applied the requested change inside the target without changing other areas, so the input pixels are returned unchanged.` };
  const measurements = Object.keys(chosen.result.measurements).length + Object.keys(extra).length <= 32 ? { ...chosen.result.measurements, ...extra } : chosen.result.measurements;
  const how = selection === 'vision-ranking' ? 'chosen by vision ranking' : selection === 'measurement-fallback' ? 'first measurably changed rendering (ranking unavailable)' : 'only measurably changed rendering';
  const note = ` Best of ${reports.length} independent renderings; rendering ${chosen.arm + 1} ${how}.`;
  const summary = chosen.result.summary.length + note.length <= 4000 ? chosen.result.summary + note : chosen.result.summary;
  return { ...chosen.result, summary, measurements, chargedMicros: charged, costStatus };
}
