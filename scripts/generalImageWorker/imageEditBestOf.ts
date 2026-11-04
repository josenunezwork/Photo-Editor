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
export const IMAGE_EDIT_BEST_OF_MIN_CHANGED_FRACTION = 0.0005;
const CHANGE_THRESHOLD = 6;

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

export interface ImageEditArmMeasurement {
  readonly changedFraction: number;
  readonly meanAbsDelta: number;
  readonly supportPixels: number;
}

/** Changed share and mean RGB delta inside the effective support (mask alpha > 0, or the whole frame). */
export function measureImageEditArm(input: GeneralImagePixels, mask: GeneralImagePixels | null, output: GeneralImagePixels): ImageEditArmMeasurement | null {
  if (output.width !== input.width || output.height !== input.height || mask && (mask.width !== input.width || mask.height !== input.height)) return null;
  const before = Buffer.from(input.rgbaBase64, 'base64'), after = Buffer.from(output.rgbaBase64, 'base64'), support = mask ? Buffer.from(mask.rgbaBase64, 'base64') : null;
  const expected = input.width * input.height * 4;
  if (before.length !== expected || after.length !== expected || support && support.length !== expected) return null;
  let supportPixels = 0, changed = 0, delta = 0;
  for (let offset = 0; offset < expected; offset += 4) {
    if (support && support[offset + 3] === 0) continue;
    supportPixels++;
    const pixel = Math.max(Math.abs(after[offset] - before[offset]), Math.abs(after[offset + 1] - before[offset + 1]), Math.abs(after[offset + 2] - before[offset + 2]));
    delta += pixel;
    if (pixel > CHANGE_THRESHOLD) changed++;
  }
  if (supportPixels === 0) return null;
  return { changedFraction: changed / supportPixels, meanAbsDelta: delta / supportPixels, supportPixels };
}

export interface ImageEditBestOfRankInput {
  readonly prompt: string;
  readonly source: GeneralImagePixels;
  readonly mask: GeneralImagePixels | null;
  readonly candidates: readonly GeneralImagePixels[];
}
/** `edgeDefects`, when present, has one flag per candidate in the order the candidates were presented. */
export interface ImageEditBestOfRanking { readonly order: readonly number[]; readonly chargedMicros: number; readonly costStatus: 'upper-bound' | 'reported'; readonly rationale?: string; readonly edgeDefects?: readonly boolean[] }
export interface ImageEditBestOfRanker {
  readonly ceilingMicros: number;
  rank(input: ImageEditBestOfRankInput, signal: AbortSignal, deadlineAt: number): Promise<ImageEditBestOfRanking>;
}

export interface ImageEditBestOfArmReport {
  readonly arm: number;
  readonly status: 'valid' | 'no-visible-change' | 'invalid' | 'failed';
  readonly chargedMicros: number;
  readonly measurement: ImageEditArmMeasurement | null;
  readonly failure?: Readonly<{ kind: string; dispatch: string }>;
}
/**
 * `chosenArm` is -1 with selection 'none' when no arm returned a usable rendering. `presentedOrder` lists arm
 * indices in the order the ranker saw them; `edgeDefects[i]` belongs to arm `presentedOrder[i]`. A failed
 * ranking records the presented order at the top level.
 */
export interface ImageEditBestOfReport {
  readonly arms: readonly ImageEditBestOfArmReport[];
  readonly chosenArm: number;
  readonly selection: 'vision-ranking' | 'measurement-fallback' | 'only-valid-arm' | 'first-returned' | 'none';
  readonly ranking: Readonly<{ order: readonly number[]; presentedOrder: readonly number[]; chargedMicros: number; rationale?: string; edgeDefects?: readonly boolean[] }> | null;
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
  /** Wall-clock bound for the ranking call, measured from when the arms settle. */
  readonly rankTimeoutMs?: number;
  readonly onReport?: (report: ImageEditBestOfReport) => void;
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

export async function runImageEditBestOf(options: ImageEditBestOfOptions): Promise<GeneralImageServiceResult> {
  const { request, bundle, arm, configuration, signal } = options;
  let expected: GeneralImageImageServiceDescriptor;
  try { expected = imageEditBestOfDescriptor(arm, configuration); }
  catch { throw new ImageServiceFailure('input', 'notSent', 'Best-of image edit configuration is not admitted.'); }
  const ranker = configuration.rankCeilingMicros > 0 ? options.ranker ?? null : null;
  if (JSON.stringify(expected) !== JSON.stringify(bundle) || request.maxCostMicros !== bundle.maxCostMicrosPerCall || request.imageService && JSON.stringify(request.imageService) !== JSON.stringify(bundle)
    || ranker && (!Number.isSafeInteger(ranker.ceilingMicros) || ranker.ceilingMicros <= 0 || ranker.ceilingMicros > configuration.rankCeilingMicros)) throw new ImageServiceFailure('input', 'notSent', 'Best-of image edit request is not admitted.');
  if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
  const prompts = imageEditBestOfPrompts(request.prompt, configuration.arms);
  const armRequests = prompts.map(prompt => ({ ...request, prompt, maxCostMicros: arm.maxCostMicrosPerCall, ...(request.imageService ? { imageService: arm } : {}) }));
  const settled = await Promise.allSettled(armRequests.map((armRequest, index) => Promise.resolve().then(() => options.armImageEdit(armRequest, signal, index))));
  const reports: ImageEditBestOfArmReport[] = [];
  const valid: { arm: number; result: GeneralImageServiceResult }[] = [], returned: { arm: number; result: GeneralImageServiceResult }[] = [];
  let charged = 0, upperBound = false;
  const mask: GeneralImageAsset | null = request.mask;
  settled.forEach((outcome, index) => {
    if (outcome.status === 'rejected') {
      const cost = failureCharge(outcome.reason, arm.maxCostMicrosPerCall);
      charged += cost; if (cost > 0) upperBound = true;
      reports.push({ arm: index, status: 'failed', chargedMicros: cost, measurement: null, failure: { kind: isRecord(outcome.reason) ? String(outcome.reason.kind ?? 'unknown') : 'unknown', dispatch: isRecord(outcome.reason) ? String(outcome.reason.dispatch ?? 'unknown') : 'unknown' } });
      return;
    }
    const result = outcome.value;
    const cost = Number.isSafeInteger(result.chargedMicros) && result.chargedMicros >= 0 ? result.chargedMicros : arm.maxCostMicrosPerCall;
    charged += cost; if (result.costStatus !== 'reported' || cost !== result.chargedMicros) upperBound = true;
    const measurement = cost <= arm.maxCostMicrosPerCall ? measureImageEditArm(request.source, mask, result.pixels) : null;
    if (!measurement) { reports.push({ arm: index, status: 'invalid', chargedMicros: cost, measurement: null }); return; }
    returned.push({ arm: index, result });
    const status = measurement.changedFraction >= IMAGE_EDIT_BEST_OF_MIN_CHANGED_FRACTION ? 'valid' : 'no-visible-change';
    if (status === 'valid') valid.push({ arm: index, result });
    reports.push({ arm: index, status, chargedMicros: cost, measurement });
  });
  if (returned.length === 0) {
    options.onReport?.({ arms: reports, chosenArm: -1, selection: 'none', ranking: null, rankingFailure: null, chargedMicros: charged });
    const failures = settled.flatMap(outcome => outcome.status === 'rejected' ? [outcome.reason] : []);
    if (failures.length === 0) throw new ImageServiceFailure('invalid', 'sent', 'No best-of image arm returned a usable result.');
    throw failures.reduce((worst, next) => severity(next) > severity(worst) ? next : worst);
  }
  let chosen = (valid[0] ?? returned[0])!;
  let selection: ImageEditBestOfReport['selection'] = valid.length === 1 ? 'only-valid-arm' : valid.length === 0 ? 'first-returned' : 'measurement-fallback';
  let ranking: ImageEditBestOfReport['ranking'] = null, rankingFailure: string | null = null, presentedOrder: number[] | null = null;
  if (valid.length >= 2 && ranker && !signal.aborted) {
    const deadlineAt = Date.now() + Math.max(1, options.rankTimeoutMs ?? 60_000);
    const rankSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadlineAt - Date.now()))]);
    const presented = imageEditBestOfPresentation(valid.map(entry => entry.result.pixels));
    presentedOrder = presented.map(index => valid[index]!.arm);
    try {
      const answer = await ranker.rank({ prompt: request.prompt, source: request.source, mask, candidates: presented.map(index => valid[index]!.result.pixels) }, rankSignal, deadlineAt);
      const order = [...answer.order];
      const cost = Number.isSafeInteger(answer.chargedMicros) && answer.chargedMicros >= 0 && answer.chargedMicros <= ranker.ceilingMicros ? answer.chargedMicros : ranker.ceilingMicros;
      charged += cost; if (answer.costStatus !== 'reported' || cost !== answer.chargedMicros) upperBound = true;
      if (order.length === valid.length && new Set(order).size === order.length && order.every(index => Number.isSafeInteger(index) && index >= 0 && index < valid.length)) {
        const ranked = order.map(index => valid[presented[index]!]!);
        chosen = ranked[0]!; selection = 'vision-ranking';
        const edgeDefects = Array.isArray(answer.edgeDefects) && answer.edgeDefects.length === valid.length && answer.edgeDefects.every(flag => typeof flag === 'boolean') ? [...answer.edgeDefects] : null;
        ranking = { order: ranked.map(entry => entry.arm), presentedOrder, chargedMicros: cost, ...(typeof answer.rationale === 'string' ? { rationale: answer.rationale.slice(0, 400) } : {}), ...(edgeDefects ? { edgeDefects } : {}) };
      } else rankingFailure = 'invalid-order';
    } catch (error) {
      const cost = isRecord(error) && Number.isSafeInteger(error.chargedMicros) && (error.chargedMicros as number) >= 0 && (error.chargedMicros as number) <= ranker.ceilingMicros ? error.chargedMicros as number : ranker.ceilingMicros;
      charged += cost; if (cost > 0) upperBound = true;
      rankingFailure = isRecord(error) && typeof error.reason === 'string' ? error.reason.slice(0, 80) : 'ranking-failed';
    }
  }
  if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
  const report: ImageEditBestOfReport = { arms: reports, chosenArm: chosen.arm, selection, ranking, rankingFailure, ...(rankingFailure && presentedOrder ? { presentedOrder } : {}), chargedMicros: charged };
  options.onReport?.(report);
  const extra: Record<string, number> = { bestOfArms: reports.length, bestOfValidArms: valid.length, bestOfChosenArm: chosen.arm + 1, bestOfVisionRanked: selection === 'vision-ranking' ? 1 : 0 };
  const measurements = Object.keys(chosen.result.measurements).length + Object.keys(extra).length <= 32 ? { ...chosen.result.measurements, ...extra } : chosen.result.measurements;
  const how = selection === 'vision-ranking' ? 'chosen by vision ranking' : selection === 'measurement-fallback' ? 'first measurably changed rendering (ranking unavailable)' : selection === 'only-valid-arm' ? 'only measurably changed rendering' : 'no rendering changed measurably';
  const note = ` Best of ${reports.length} independent renderings; rendering ${chosen.arm + 1} ${how}.`;
  const summary = chosen.result.summary.length + note.length <= 4000 ? chosen.result.summary + note : chosen.result.summary;
  return { ...chosen.result, summary, measurements, chargedMicros: charged, costStatus: upperBound ? 'upper-bound' : 'reported' };
}
