import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageImageServiceDescriptor, type GeneralImagePixels, type GeneralImageServiceRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { isRecord } from '@/lib/guards';
import { ImageServiceFailure } from './imageServiceFailure';
import { attachAdapterSettlementEvidence } from './paidImageCall';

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
/**
 * Once two arms are valid the rest get until dispatch + min(factor × slowest valid, slowest valid + maxExtraMs). A mixed
 * bundle arms that deadline only after every model in its effective mix has returned at least once (valid or not), so a
 * fast model's arms cannot cut off a slower model's arm that has not had a chance to arrive.
 */
export const IMAGE_EDIT_BEST_OF_STRAGGLER_GRACE = Object.freeze({ factor: 1.5, maxExtraMs: 30_000 });

export const IMAGE_EDIT_BEST_OF_ARM_EMPHASES: readonly string[] = Object.freeze([
  '',
  ' Rendering emphasis for this variant: physically consistent light. Match the scene\'s light direction, color temperature, contact shadows and reflections so every edited area sits naturally in the photograph.',
  ' Rendering emphasis for this variant: faithful material and texture. Keep the original fine detail, grain, edges, seams and highlights intact while applying the requested change completely and evenly.',
]);

/** N same-model arms, every one under the `arm` descriptor (the original best-of shape). */
export interface ImageEditBestOfUniformConfiguration {
  readonly arms: number;
  /** Zero disables ranking; the measurement screen then chooses. */
  readonly rankCeilingMicros: number;
}

/**
 * Mixed-model best-of: `count` arms run under each group's own descriptor (its model, revision and hold). The bundle
 * ceiling is the sum of every arm's hold plus the ranking ceiling. A mixed bundle screens valid arms with the collateral
 * pre-filter before ranking and presents at most IMAGE_EDIT_BEST_OF_RANK_CAP of them.
 */
export interface ImageEditBestOfArmGroup { readonly arm: GeneralImageImageServiceDescriptor; readonly count: number }
export const IMAGE_EDIT_BEST_OF_MAX_MIX_ARMS = 6;
/** The ranker compares at most this many renderings (geminiVariantRanker.ts refuses more). */
export const IMAGE_EDIT_BEST_OF_RANK_CAP = 3;
export const IMAGE_EDIT_ROUTE_CLASSES = Object.freeze(['full-object', 'edge-defect', 'default'] as const);
export type ImageEditRouteClass = typeof IMAGE_EDIT_ROUTE_CLASSES[number];
/**
 * Job routing (off unless a configuration carries it): each request is classified by routeImageEdit and runs that class's
 * mix. The bundle ceiling covers the most expensive route, so the controller's single reservation stays the worst case.
 */
export interface ImageEditBestOfRouting {
  readonly routes: Readonly<Record<ImageEditRouteClass, readonly ImageEditBestOfArmGroup[]>>;
  /** Targets whose summed area is at most this share of the frame count as small. Defaults to IMAGE_EDIT_ROUTE_SMALL_TARGET_FRACTION. */
  readonly smallTargetFraction?: number;
}
export interface ImageEditBestOfMixConfiguration {
  /** Exactly one of `mix` and `routing`. */
  readonly mix?: readonly ImageEditBestOfArmGroup[];
  readonly routing?: ImageEditBestOfRouting;
  readonly rankCeilingMicros: number;
}
export type ImageEditBestOfConfiguration = ImageEditBestOfUniformConfiguration | ImageEditBestOfMixConfiguration;
export function isImageEditBestOfMix(configuration: ImageEditBestOfConfiguration): configuration is ImageEditBestOfMixConfiguration {
  return isRecord(configuration) && (configuration.mix !== undefined || configuration.routing !== undefined);
}

/** Short model label for descriptor revisions: '21' (Nano Banana 2.1), 'lite' (Nano Banana 2 Lite), else a sanitized name. */
export function imageEditArmModelTag(model: string): string {
  if (model === 'gemini-nano-banana-2.1') return '21';
  if (model === 'gemini-3.1-flash-lite-image') return 'lite';
  return model.replace(/^gemini-/, '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'model';
}
function validMixGroups(base: GeneralImageImageServiceDescriptor, groups: unknown, minimumArms = 2): groups is readonly ImageEditBestOfArmGroup[] {
  if (!Array.isArray(groups) || groups.length < 1 || groups.length > 4) return false;
  const models = new Set<string>(), tags = new Set<string>();
  let total = 0;
  for (const group of groups) {
    if (!isRecord(group) || !isRecord(group.arm) || !Number.isSafeInteger(group.count) || (group.count as number) < 1) return false;
    const arm = group.arm as unknown as GeneralImageImageServiceDescriptor;
    if (arm.provider !== base.provider || typeof arm.model !== 'string' || !arm.model || typeof arm.executionRevision !== 'string' || !arm.executionRevision || arm.executionRevision.length > 80 || !Number.isSafeInteger(arm.maxCostMicrosPerCall) || arm.maxCostMicrosPerCall <= 0) return false;
    const tag = imageEditArmModelTag(arm.model);
    if (models.has(arm.model) || tags.has(tag)) return false;
    models.add(arm.model); tags.add(tag); total += group.count as number;
  }
  return total >= minimumArms && total <= IMAGE_EDIT_BEST_OF_MAX_MIX_ARMS;
}
const mixHold = (groups: readonly ImageEditBestOfArmGroup[]) => groups.reduce((sum, group) => sum + group.count * group.arm.maxCostMicrosPerCall, 0);
const mixLabel = (groups: readonly ImageEditBestOfArmGroup[]) => groups.map(group => `${group.count}x${imageEditArmModelTag(group.arm.model)}`).join('-');
/** Eight hex digits identifying a routing table: every route's models, revisions, holds and counts, and the small-target share. */
export function imageEditBestOfRoutingId(routing: ImageEditBestOfRouting): string {
  const canonical = { routes: IMAGE_EDIT_ROUTE_CLASSES.map(name => [name, routing.routes[name].map(group => [group.arm.provider, group.arm.model, group.arm.executionRevision, group.arm.maxCostMicrosPerCall, group.count])]), small: routing.smallTargetFraction ?? IMAGE_EDIT_ROUTE_SMALL_TARGET_FRACTION };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 8);
}
function mixDescriptor(base: GeneralImageImageServiceDescriptor, configuration: ImageEditBestOfMixConfiguration): GeneralImageImageServiceDescriptor {
  const { mix, routing, rankCeilingMicros } = configuration;
  const small = routing?.smallTargetFraction;
  if (!Number.isSafeInteger(rankCeilingMicros) || rankCeilingMicros < 0 || !Number.isSafeInteger(base.maxCostMicrosPerCall) || base.maxCostMicrosPerCall <= 0 || (mix === undefined) === (routing === undefined)
    || mix !== undefined && !validMixGroups(base, mix)
    || routing !== undefined && (!isRecord(routing) || !isRecord(routing.routes) || Object.keys(routing.routes).length !== IMAGE_EDIT_ROUTE_CLASSES.length || !IMAGE_EDIT_ROUTE_CLASSES.every(name => validMixGroups(base, routing.routes[name])) || small !== undefined && !(typeof small === 'number' && small > 0 && small < 1))) throw new Error('Best-of image edit configuration is invalid.');
  const ranked = rankCeilingMicros > 0 ? '-ranked' : '';
  const executionRevision = mix ? `${base.executionRevision}-best-of-mix-${mixLabel(mix)}${ranked}-v1` : `${base.executionRevision}-best-of-routed-${imageEditBestOfRoutingId(routing!)}${ranked}-v1`;
  const maxCostMicrosPerCall = (mix ? mixHold(mix) : Math.max(...IMAGE_EDIT_ROUTE_CLASSES.map(name => mixHold(routing!.routes[name])))) + rankCeilingMicros;
  if (executionRevision.length > 80 || maxCostMicrosPerCall > 100_000_000) throw new Error('Best-of image edit descriptor exceeds protocol bounds.');
  return Object.freeze({ provider: base.provider, model: base.model, maxCostMicrosPerCall, executionRevision });
}

export const IMAGE_EDIT_ROUTE_SMALL_TARGET_FRACTION = 0.08;
/**
 * Routing keywords, from the blind A/B (2026-11-04): 2.1 won full-object recolors and contact shadows; Lite won composite
 * edge, halo and defect fixes with less collateral.
 */
export const IMAGE_EDIT_ROUTE_KEYWORDS: Readonly<Record<'full-object' | 'edge-defect', RegExp>> = Object.freeze({
  'full-object': /\b(?:recolou?r\w*|colou?r[- ]change\w*|change\s+(?:the\s+|its\s+)?colou?r\w*|re-?paint\w*|paint\w*|fabric\w*|shadow\w*|ground\w*|contact|re-?light\w*)/g,
  'edge-defect': /\b(?:edges?|halos?|haloes|haloing|fring\w*|mattes?|matting|rims?|stair\w*|smear\w*|blobs?|remov\w*|defects?|artifacts?|artefacts?)\b/g,
});
function keywordCounts(text: string): { full: number; edge: number } {
  const lower = text.toLowerCase();
  return { full: lower.match(IMAGE_EDIT_ROUTE_KEYWORDS['full-object'])?.length ?? 0, edge: lower.match(IMAGE_EDIT_ROUTE_KEYWORDS['edge-defect'])?.length ?? 0 };
}
/**
 * Pure job classifier. The first sentence of the prompt (the instruction itself) decides when its keywords favour one
 * class; otherwise the whole prompt does; a remaining tie goes to 'edge-defect' when the targets are small (a scoped
 * repair) and to 'default' otherwise.
 */
export function classifyImageEditRoute(request: Pick<GeneralImageServiceRequest, 'prompt' | 'source' | 'mask'>, smallTargetFraction: number = IMAGE_EDIT_ROUTE_SMALL_TARGET_FRACTION): ImageEditRouteClass {
  const prompt = typeof request.prompt === 'string' ? request.prompt : '';
  const primary = keywordCounts(prompt.split(/(?<=[.!?])\s+/, 1)[0]!.slice(0, 400)), whole = keywordCounts(prompt);
  const decided = (counts: { full: number; edge: number }) => counts.full > counts.edge ? 'full-object' as const : counts.edge > counts.full ? 'edge-defect' as const : null;
  const verdict = decided(primary) ?? decided(whole);
  if (verdict) return verdict;
  const { width, height } = request.source, { rects } = imageEditBestOfTargets(request);
  const area = rects.reduce((sum, rect) => sum + rect.width * rect.height, 0);
  return area <= smallTargetFraction * width * height ? 'edge-defect' : 'default';
}
/** The mix a routed configuration runs for this request. */
export function routeImageEdit(request: Pick<GeneralImageServiceRequest, 'prompt' | 'source' | 'mask'>, routing: ImageEditBestOfRouting): { readonly route: ImageEditRouteClass; readonly mix: readonly ImageEditBestOfArmGroup[] } {
  const route = classifyImageEditRoute(request, routing.smallTargetFraction);
  return { route, mix: routing.routes[route] };
}
export interface ImageEditBestOfReassignment { readonly from: string; readonly to: string | null; readonly removedArms: number; readonly addedArms: number }
/**
 * Drops groups whose model is unavailable (for example a model that hit its daily request limit) and gives their arms to
 * the first remaining group, as many as fit in `armBudgetMicros` and never more than were removed. An empty mix means no
 * model is left.
 */
export function imageEditBestOfEffectiveMix(groups: readonly ImageEditBestOfArmGroup[], unavailable: ReadonlySet<string> | readonly string[], armBudgetMicros: number): { readonly mix: readonly ImageEditBestOfArmGroup[]; readonly reassigned: readonly ImageEditBestOfReassignment[] } {
  const blocked = new Set(unavailable);
  if (!groups.some(group => blocked.has(group.arm.model))) return { mix: groups, reassigned: [] };
  const kept = groups.filter(group => !blocked.has(group.arm.model)).map(group => ({ ...group }));
  const reassigned: ImageEditBestOfReassignment[] = [];
  for (const group of groups) {
    if (!blocked.has(group.arm.model)) continue;
    const target = kept[0];
    if (!target) { reassigned.push({ from: group.arm.model, to: null, removedArms: group.count, addedArms: 0 }); continue; }
    const room = Math.floor((armBudgetMicros - mixHold(kept)) / target.arm.maxCostMicrosPerCall);
    const added = Math.max(0, Math.min(group.count, room, IMAGE_EDIT_BEST_OF_MAX_MIX_ARMS - kept.reduce((sum, entry) => sum + entry.count, 0)));
    target.count += added;
    reassigned.push({ from: group.arm.model, to: target.arm.model, removedArms: group.count, addedArms: added });
  }
  return { mix: kept.map(group => Object.freeze(group)), reassigned };
}

export function imageEditBestOfDescriptor(arm: GeneralImageImageServiceDescriptor, configuration: ImageEditBestOfConfiguration): GeneralImageImageServiceDescriptor {
  if (isImageEditBestOfMix(configuration)) return mixDescriptor(arm, configuration);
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

/** Per-arm prompts for a mix: within each group the k-th arm takes emphasis k mod 3 (the bare prompt when it would not fit). */
export function imageEditBestOfMixPrompts(prompt: string, groups: readonly ImageEditBestOfArmGroup[], maxCharacters: number = GENERAL_IMAGE_LIMITS.maxGoalCharacters): { readonly arm: GeneralImageImageServiceDescriptor; readonly prompt: string }[] {
  const plan: { arm: GeneralImageImageServiceDescriptor; prompt: string }[] = [];
  for (const group of groups) for (let index = 0; index < group.count; index++) {
    const next = prompt + IMAGE_EDIT_BEST_OF_ARM_EMPHASES[index % IMAGE_EDIT_BEST_OF_ARM_EMPHASES.length];
    plan.push({ arm: group.arm, prompt: next.length <= maxCharacters ? next : prompt });
  }
  return plan;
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

/**
 * Built-in collateral pre-filter for mixed bundles: the largest-channel RGB delta is box-blurred (3x3) and thresholded,
 * then counted over support pixels (mask alpha > 0, or the frame) farther than `reach` from every target. An arm fails
 * when more than `maxFraction` of that area changed. With no area outside the targets every arm passes with score 0.
 */
export const IMAGE_EDIT_BEST_OF_COLLATERAL = Object.freeze({ threshold: 6, reach: 6, maxFraction: 0.02 });
/**
 * When every valid arm fails the collateral screen, the least-collateral arm is kept only while its score is at most this
 * many times IMAGE_EDIT_BEST_OF_COLLATERAL.maxFraction ('gate-all-fail-kept'); above it the input pixels come back
 * ('gate-all-fail'). Planned at 2; raised to 5 by the one check against blind labels: the wave-34 truck deliverable, a
 * blind winner in 3 of 5 pairs, descends from an all-fail bundle whose kept arm scored 0.0917 (4.6 times the limit). At 5,
 * 2 of the 8 wave-34 all-fail bundles (0.197, 0.202) return the input.
 */
export const IMAGE_EDIT_BEST_OF_ALL_FAIL_FACTOR = 5;
export interface ImageEditBestOfCollateralInput {
  readonly source: GeneralImagePixels;
  readonly mask: GeneralImagePixels | null;
  readonly candidate: GeneralImagePixels;
  readonly targets: readonly ImageEditTargetRect[];
  /** True when the targets are the request's own rectangles. */
  readonly requestedTargets: boolean;
}
export interface ImageEditBestOfCollateralScore { readonly score: number; readonly pass: boolean }
/** Optional replacement scorer (for example the host collateral gate); a null return or a throw falls back to the built-in. */
export type ImageEditBestOfCollateralFilter = (input: ImageEditBestOfCollateralInput) => ImageEditBestOfCollateralScore | null;
export function imageEditArmCollateral(input: ImageEditBestOfCollateralInput, limits: typeof IMAGE_EDIT_BEST_OF_COLLATERAL = IMAGE_EDIT_BEST_OF_COLLATERAL): (ImageEditBestOfCollateralScore & { readonly outsidePixels: number; readonly changedOutside: number }) | null {
  const { source, mask, candidate, targets } = input, { width, height } = source, pixels = width * height;
  if (candidate.width !== width || candidate.height !== height || mask && (mask.width !== width || mask.height !== height)) return null;
  const before = Buffer.from(source.rgbaBase64, 'base64'), after = Buffer.from(candidate.rgbaBase64, 'base64'), support = mask ? Buffer.from(mask.rgbaBase64, 'base64') : null;
  if (before.length !== pixels * 4 || after.length !== pixels * 4 || support && support.length !== pixels * 4) return null;
  const near = new Uint8Array(pixels);
  for (const rect of targets) {
    const left = Math.max(0, rect.x - limits.reach), top = Math.max(0, rect.y - limits.reach), right = Math.min(width, rect.x + rect.width + limits.reach), bottom = Math.min(height, rect.y + rect.height + limits.reach);
    for (let y = top; y < bottom; y++) near.fill(1, y * width + left, y * width + Math.max(left, right));
  }
  const delta = new Uint8Array(pixels);
  for (let pixel = 0, offset = 0; pixel < pixels; pixel++, offset += 4) delta[pixel] = Math.max(Math.abs(after[offset]! - before[offset]!), Math.abs(after[offset + 1]! - before[offset + 1]!), Math.abs(after[offset + 2]! - before[offset + 2]!));
  let outsidePixels = 0, changedOutside = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const pixel = y * width + x;
    if (near[pixel] || support && support[pixel * 4 + 3] === 0) continue;
    outsidePixels++;
    let sum = 0, count = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      sum += delta[ny * width + nx]!; count++;
    }
    if (sum / count > limits.threshold) changedOutside++;
  }
  const score = outsidePixels ? changedOutside / outsidePixels : 0;
  return { score, pass: score <= limits.maxFraction, outsidePixels, changedOutside };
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
 * were presented; a candidate flagged as not applying the requested change is never chosen, and one flagged with edge
 * defects is passed over while an applied candidate without them remains.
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
  /** Mixed bundles only: the arm's model. */
  readonly model?: string;
}
/**
 * `chosenArm` is -1 with selection 'none' when no arm returned a usable rendering, with 'none-acceptable' when
 * renderings returned but none both changed the target without drift and was judged to apply the request, and with
 * 'gate-all-fail' when every valid arm of a mixed bundle failed the collateral screen by more than
 * IMAGE_EDIT_BEST_OF_ALL_FAIL_FACTOR times its limit (the input pixels are then returned unchanged); 'gate-all-fail-kept'
 * keeps the least-collateral arm of such a bundle while it is within that factor. `presentedOrder` lists arm indices in
 * the order the ranker saw them; `edgeDefects[i]` and `appliedRequestedChange[i]` belong to arm `presentedOrder[i]`. A
 * failed ranking records the presented order at the top level. With rankOrders 2, `order` is the combined (Borda) order,
 * `orders` holds each pass's arm order (the second saw the presented order reversed), the flags are the first pass's, and
 * `tieBroken` is true when the passes' top acceptable arms differed and the lower collateral score chose between them.
 * `edgeDefectsDropped` lists acceptable arms passed over for edge defects.
 */
export interface ImageEditBestOfReport {
  readonly arms: readonly ImageEditBestOfArmReport[];
  readonly chosenArm: number;
  readonly selection: 'vision-ranking' | 'measurement-fallback' | 'only-valid-arm' | 'none-acceptable' | 'gate-all-fail' | 'gate-all-fail-kept' | 'none';
  readonly ranking: Readonly<{ order: readonly number[]; presentedOrder: readonly number[]; chargedMicros: number; rationale?: string; edgeDefects?: readonly boolean[]; appliedRequestedChange?: readonly boolean[]; edgeDefectsDropped?: readonly number[]; orders?: readonly (readonly number[])[]; tieBroken?: boolean }> | null;
  readonly rankingFailure: string | null;
  readonly presentedOrder?: readonly number[];
  readonly chargedMicros: number;
  /** Mixed bundles only: the mix that ran, its route when routed, any model reassignment and the collateral screen. */
  readonly mix?: readonly Readonly<{ model: string; count: number }>[];
  readonly route?: ImageEditRouteClass;
  readonly reassigned?: readonly ImageEditBestOfReassignment[];
  readonly collateral?: readonly Readonly<{ arm: number; score: number; pass: boolean }>[];
  /** Set when every valid arm failed the collateral screen: the least-collateral arm ('gate-all-fail-kept' keeps it). */
  readonly collateralFallbackArm?: number;
  /**
   * Set when the collateral screen could not tell arms apart: the request named no target rectangles, or no support pixel
   * lies outside the targets' reach, so every score is 0 by construction.
   */
  readonly collateralVacuous?: true;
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
  /** Mixed bundles only: models whose arms are reassigned to the remaining model (imageEditBestOfEffectiveMix). */
  readonly unavailableModels?: ReadonlySet<string> | readonly string[];
  /** Mixed bundles only: replaces the built-in collateral scorer (imageEditArmCollateral). */
  readonly collateralFilter?: ImageEditBestOfCollateralFilter;
  /**
   * Ranking passes; defaults to 1. With 2 the ranker also sees the presented order reversed, both calls are charged, and
   * the configuration's rankCeilingMicros must cover two ranker ceilings. Off by default: no measured blind effect yet.
   */
  readonly rankOrders?: 1 | 2;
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

export interface ImageEditBestOfSlateEntry { readonly arm: number; readonly score: number; readonly model: string; readonly pixels: GeneralImagePixels }
/**
 * Which collateral survivors a mixed bundle presents (at most IMAGE_EDIT_BEST_OF_RANK_CAP arm indices, in presentation-input
 * order). Every model with a survivor gets a seat (its least-collateral arm; the models with the best such arms first when
 * there are more models than seats); the remaining seats go by collateral score, then round-robin across models, then arm
 * order. Within a model, arms of equal score are taken in a rotated order whose offset is seeded from the survivors'
 * rendering digests, so ties (common: a request without target rectangles scores every arm 0) never structurally exclude
 * the later arms of a group. The slate is returned sorted by score, then round-robin position, then arm.
 */
export function imageEditBestOfRankSlate(survivors: readonly ImageEditBestOfSlateEntry[], cap: number = IMAGE_EDIT_BEST_OF_RANK_CAP): number[] {
  const digest = createHash('sha256');
  for (const entry of [...survivors].sort((a, b) => a.arm - b.arm)) digest.update(createHash('sha256').update(entry.pixels.rgbaBase64).digest());
  let seed = digest.digest().readBigUInt64BE(0);
  const models = [...new Set([...survivors].sort((a, b) => a.arm - b.arm).map(entry => entry.model))];
  const ranked = new Map<number, { arm: number; score: number; model: number; turn: number }>();
  models.forEach((model, modelIndex) => {
    const group = survivors.filter(entry => entry.model === model).sort((a, b) => a.arm - b.arm);
    const offset = Number(seed % BigInt(group.length)); seed /= BigInt(group.length);
    const rotation = new Map(group.map((entry, position) => [entry.arm, (position - offset + group.length) % group.length]));
    [...group].sort((a, b) => a.score - b.score || rotation.get(a.arm)! - rotation.get(b.arm)!)
      .forEach((entry, turn) => ranked.set(entry.arm, { arm: entry.arm, score: entry.score, model: modelIndex, turn }));
  });
  const order = (a: { score: number; turn: number; model: number; arm: number }, b: typeof a) => a.score - b.score || a.turn - b.turn || a.model - b.model || a.arm - b.arm;
  const all = [...ranked.values()].sort(order);
  const seats = all.filter(entry => entry.turn === 0).slice(0, cap);
  for (const entry of all) if (seats.length < cap && !seats.includes(entry)) seats.push(entry);
  return seats.sort(order).map(entry => entry.arm);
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
  const rankOrders = options.rankOrders ?? 1;
  if (options.stragglers !== undefined && !IMAGE_EDIT_BEST_OF_STRAGGLER_MODES.includes(options.stragglers)) throw new ImageServiceFailure('input', 'notSent', 'Best-of image edit straggler mode is not admitted.');
  if (rankOrders !== 1 && rankOrders !== 2) throw new ImageServiceFailure('input', 'notSent', 'Best-of image edit ranking passes are not admitted.');
  if (JSON.stringify(expected) !== JSON.stringify(bundle) || request.maxCostMicros !== bundle.maxCostMicrosPerCall || request.imageService && JSON.stringify(request.imageService) !== JSON.stringify(bundle)
    || ranker && (!Number.isSafeInteger(ranker.ceilingMicros) || ranker.ceilingMicros <= 0 || rankOrders * ranker.ceilingMicros > configuration.rankCeilingMicros)) throw new ImageServiceFailure('input', 'notSent', 'Best-of image edit request is not admitted.');
  if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
  const mixed = isImageEditBestOfMix(configuration) ? configuration : null;
  let plan: { arm: GeneralImageImageServiceDescriptor; prompt: string }[];
  let mixInfo: Pick<ImageEditBestOfReport, 'mix' | 'route' | 'reassigned'> = {};
  if (mixed) {
    const routed = mixed.routing ? routeImageEdit(request, mixed.routing) : null;
    const { mix: effective, reassigned } = imageEditBestOfEffectiveMix(routed ? routed.mix : mixed.mix!, options.unavailableModels ?? [], expected.maxCostMicrosPerCall - configuration.rankCeilingMicros);
    if (!effective.length) throw new ImageServiceFailure('model-unavailable', 'notSent', 'Every best-of image model is unavailable.');
    plan = imageEditBestOfMixPrompts(request.prompt, effective);
    mixInfo = { mix: effective.map(group => ({ model: group.arm.model, count: group.count })), ...(routed ? { route: routed.route } : {}), ...(reassigned.length ? { reassigned } : {}) };
  } else plan = imageEditBestOfPrompts(request.prompt, (configuration as ImageEditBestOfUniformConfiguration).arms).map(prompt => ({ arm, prompt }));
  const holds = plan.map(entry => entry.arm.maxCostMicrosPerCall);
  const armRequests = plan.map(({ arm: armDescriptor, prompt }) => ({ ...request, prompt, maxCostMicros: armDescriptor.maxCostMicrosPerCall, ...(request.imageService ? { imageService: armDescriptor } : {}) }));
  const mask: GeneralImageAsset | null = request.mask;
  const targets = imageEditBestOfTargets(request);
  const modelOf = (index: number) => mixed ? { model: plan[index]!.arm.model } : {};
  const models = [...new Set(plan.map(entry => entry.arm.model))];
  const assess = (index: number, outcome: ArmOutcome, cutOff = false): ArmAssessment => {
    if (outcome.status === 'rejected') {
      const cost = failureCharge(outcome.reason, holds[index]!);
      const failure = cutOff ? { kind: 'straggler-cutoff', dispatch: 'unknown' } : { kind: isRecord(outcome.reason) ? String(outcome.reason.kind ?? 'unknown') : 'unknown', dispatch: isRecord(outcome.reason) ? String(outcome.reason.dispatch ?? 'unknown') : 'unknown' };
      return { report: { arm: index, status: 'failed', chargedMicros: cost, measurement: null, failure, ...modelOf(index) }, result: null, returned: null, reason: outcome.reason };
    }
    const result = outcome.value;
    const cost = Number.isSafeInteger(result.chargedMicros) && result.chargedMicros >= 0 ? result.chargedMicros : holds[index]!;
    const measurement = cost <= holds[index]! ? measureImageEditArm(request.source, mask, result.pixels, targets.rects) : null;
    if (!measurement) return { report: { arm: index, status: 'invalid', chargedMicros: cost, measurement: null, ...modelOf(index) }, result: null, returned: result, reason: null };
    return { report: { arm: index, status: imageEditArmStatus(measurement, targets.requested), chargedMicros: cost, measurement, ...modelOf(index) }, result, returned: result, reason: null };
  };
  // Straggler cutoff: once two arms are valid (and, in a mixed bundle, every model has returned once), the rest race a
  // deadline recomputed from the slowest valid return. At the deadline each is aborted with the straggler reason and reported failed ('abort'), or left running and reported detached
  // ('detach'); either way it is charged its hold here and any late result never reaches the ranking or the output.
  const assessed: (ArmAssessment | null)[] = armRequests.map(() => null);
  const controllers = armRequests.map(() => new AbortController());
  const dispatchAt = Date.now(), validElapsed: number[] = [], arrivedModels = new Set<string>();
  let cut = false, timer: ReturnType<typeof setTimeout> | undefined, release: () => void = () => undefined;
  const cutoff = new Promise<void>(resolve => { release = resolve; });
  const arrive = (index: number, outcome: ArmOutcome) => {
    if (cut) return;
    const assessment = assess(index, outcome);
    assessed[index] = assessment;
    const seen = arrivedModels.size;
    arrivedModels.add(plan[index]!.arm.model);
    // A non-valid arrival matters only when it is the last model to report; a uniform bundle is complete on its first arrival.
    if (assessment.report.status === 'valid') validElapsed.push(Date.now() - dispatchAt);
    else if (!(seen < models.length && arrivedModels.size === models.length)) return;
    if (validElapsed.length < 2 || arrivedModels.size < models.length) return;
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
      assessed[index] = { report: { arm: index, status: 'detached', chargedMicros: holds[index]!, measurement: null, ...modelOf(index) }, result: null, returned: null, reason: null };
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
    options.onReport?.({ arms: reports, chosenArm: -1, selection: 'none', ranking: null, rankingFailure: null, chargedMicros: charged, ...mixInfo });
    const failures = (assessed as ArmAssessment[]).flatMap(entry => entry.report.status === 'failed' ? [entry.reason] : []);
    if (failures.length === 0) throw new ImageServiceFailure('invalid', 'sent', 'No best-of image arm returned a usable result.');
    throw failures.reduce((worst, next) => severity(next) > severity(worst) ? next : worst);
  }
  const validCount = valid.length;
  // Mixed bundles: drop valid arms that fail the collateral screen and present at most IMAGE_EDIT_BEST_OF_RANK_CAP
  // (imageEditBestOfRankSlate), least collateral first (the measurement fallback's pick). When all fail, the least-collateral
  // arm is kept only within IMAGE_EDIT_BEST_OF_ALL_FAIL_FACTOR times the limit; otherwise no arm survives.
  let collateralInfo: Pick<ImageEditBestOfReport, 'collateral' | 'collateralFallbackArm' | 'collateralVacuous'> = {};
  const collateralScores = new Map<number, number>();
  let allFail: { readonly arm: number; readonly score: number; readonly screened: number; readonly kept: boolean; readonly filtered: boolean } | null = null;
  if (mixed && valid.length) {
    const scored = valid.map(entry => {
      const input: ImageEditBestOfCollateralInput = { source: request.source, mask, candidate: entry.result.pixels, targets: targets.rects, requestedTargets: targets.requested };
      let outcome: ImageEditBestOfCollateralScore | null = null;
      if (options.collateralFilter) try { const value = options.collateralFilter(input); if (value && typeof value.pass === 'boolean' && typeof value.score === 'number' && !Number.isNaN(value.score)) outcome = { score: value.score, pass: value.pass }; } catch { /* Fall back to the built-in scorer. */ }
      const fallback = outcome ?? imageEditArmCollateral(input);
      return { ...entry, score: fallback ? fallback.score : Number.POSITIVE_INFINITY, pass: fallback ? fallback.pass : false, filtered: outcome !== null };
    });
    const byCollateral = (a: { score: number; arm: number }, b: { score: number; arm: number }) => a.score - b.score || a.arm - b.arm;
    for (const entry of scored) collateralScores.set(entry.arm, entry.score);
    let survivors = scored.filter(entry => entry.pass).sort(byCollateral);
    if (!survivors.length) {
      const fallback = [...scored].sort(byCollateral)[0]!;
      allFail = { arm: fallback.arm, score: fallback.score, screened: scored.length, kept: fallback.score <= IMAGE_EDIT_BEST_OF_ALL_FAIL_FACTOR * IMAGE_EDIT_BEST_OF_COLLATERAL.maxFraction, filtered: fallback.filtered };
      survivors = allFail.kept ? [fallback] : [];
      collateralInfo = { collateralFallbackArm: fallback.arm };
    }
    // The outside area depends only on the frame, mask and targets, so scoring the source against itself measures it.
    const vacuous = !targets.requested || imageEditArmCollateral({ source: request.source, mask, candidate: request.source, targets: targets.rects, requestedTargets: true })?.outsidePixels === 0;
    collateralInfo = { collateral: scored.map(entry => ({ arm: entry.arm, score: entry.score, pass: entry.pass })), ...collateralInfo, ...(vacuous ? { collateralVacuous: true as const } : {}) };
    const slate = imageEditBestOfRankSlate(survivors.map(entry => ({ arm: entry.arm, score: entry.score, model: plan[entry.arm]!.arm.model, pixels: entry.result.pixels })));
    valid.splice(0, valid.length, ...slate.map(arm => survivors.find(entry => entry.arm === arm)!).map(entry => ({ arm: entry.arm, result: entry.result })));
  }
  let chosen: { arm: number; result: GeneralImageServiceResult } | null = valid[0] ?? null;
  let selection: ImageEditBestOfReport['selection'] = allFail ? allFail.kept ? 'gate-all-fail-kept' : 'gate-all-fail' : valid.length === 1 ? 'only-valid-arm' : valid.length === 0 ? 'none-acceptable' : 'measurement-fallback';
  let ranking: ImageEditBestOfReport['ranking'] = null, rankingFailure: string | null = null, presentedOrder: number[] | null = null;
  if (valid.length >= 2 && ranker && !signal.aborted) {
    const deadlineAt = Date.now() + Math.max(1, options.rankTimeoutMs ?? 60_000);
    const rankSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadlineAt - Date.now()))]);
    const presented = imageEditBestOfPresentation(valid.map(entry => entry.result.pixels));
    presentedOrder = presented.map(index => valid[index]!.arm);
    // One ranking call over `shown` (indices into valid); its order and flags come back as valid indices, its charge is added.
    type Pass = { readonly order: number[]; readonly edgeDefects: boolean[] | null; readonly applied: boolean[] | null; readonly cost: number; readonly rationale?: string };
    const rankPass = async (shown: readonly number[]): Promise<Pass | string> => {
      try {
        const answer = await ranker.rank({ prompt: request.prompt, source: request.source, mask, candidates: shown.map(index => valid[index]!.result.pixels), ...(targets.requested ? { targets: targets.rects } : {}) }, rankSignal, deadlineAt);
        const order = [...answer.order];
        const cost = Number.isSafeInteger(answer.chargedMicros) && answer.chargedMicros >= 0 && answer.chargedMicros <= ranker.ceilingMicros ? answer.chargedMicros : ranker.ceilingMicros;
        charged += cost; if (answer.costStatus !== 'reported' || cost !== answer.chargedMicros) upperBound = true;
        if (!(order.length === valid.length && new Set(order).size === order.length && order.every(index => Number.isSafeInteger(index) && index >= 0 && index < valid.length))) return 'invalid-order';
        const flags = (value: unknown) => Array.isArray(value) && value.length === valid.length && value.every(flag => typeof flag === 'boolean') ? [...value as boolean[]] : null;
        return { order: order.map(index => shown[index]!), edgeDefects: flags(answer.edgeDefects), applied: flags(answer.appliedRequestedChange), cost, ...(typeof answer.rationale === 'string' ? { rationale: answer.rationale.slice(0, 400) } : {}) };
      } catch (error) {
        const cost = isRecord(error) && Number.isSafeInteger(error.chargedMicros) && (error.chargedMicros as number) >= 0 && (error.chargedMicros as number) <= ranker.ceilingMicros ? error.chargedMicros as number : ranker.ceilingMicros;
        charged += cost; if (cost > 0) upperBound = true;
        return isRecord(error) && typeof error.reason === 'string' ? error.reason.slice(0, 80) : 'ranking-failed';
      }
    };
    const first = await rankPass(presented);
    if (typeof first === 'string') rankingFailure = first;
    else {
      const reversed = [...presented].reverse();
      const second = rankOrders === 2 && !signal.aborted ? await rankPass(reversed) : null;
      if (typeof second === 'string') rankingFailure = 'second-order-failed';
      const passes = [{ shown: presented, pass: first }, ...(second && typeof second !== 'string' ? [{ shown: reversed, pass: second }] : [])];
      // Flags arrive in each pass's presentation order; an arm applied only when every pass says so and is defective when any does.
      const flagOf = (index: number, pick: (pass: Pass) => boolean[] | null, combine: 'every' | 'some') => passes[combine](({ shown, pass }) => { const values = pick(pass); return values ? values[shown.indexOf(index)]! : combine === 'every'; });
      const collateralOf = (index: number) => {
        const arm = valid[index]!.arm;
        if (!collateralScores.has(arm)) collateralScores.set(arm, imageEditArmCollateral({ source: request.source, mask, candidate: valid[index]!.result.pixels, targets: targets.rects, requestedTargets: targets.requested })?.score ?? Number.POSITIVE_INFINITY);
        return collateralScores.get(arm)!;
      };
      const borda = (index: number) => passes.reduce((sum, { pass }) => sum + valid.length - 1 - pass.order.indexOf(index), 0);
      const order = passes.length === 1 ? first.order : [...first.order].sort((a, b) => borda(b) - borda(a) || collateralOf(a) - collateralOf(b) || first.order.indexOf(a) - first.order.indexOf(b));
      let acceptable = order.filter(index => flagOf(index, pass => pass.applied, 'every'));
      const clean = acceptable.filter(index => !flagOf(index, pass => pass.edgeDefects, 'some'));
      const dropped = clean.length && clean.length < acceptable.length ? acceptable.filter(index => !clean.includes(index)) : [];
      if (dropped.length) acceptable = clean;
      // Two passes: their top acceptable arms agreeing is the pick; disagreeing is a tie the lower collateral score breaks.
      const tops = passes.map(({ pass }) => pass.order.find(index => acceptable.includes(index)));
      const tieBroken = passes.length === 2 && tops[0] !== undefined && tops[0] !== tops[1];
      const pick = tieBroken ? [tops[0]!, tops[1]!].sort((a, b) => collateralOf(a) - collateralOf(b) || order.indexOf(a) - order.indexOf(b))[0] : acceptable[0];
      chosen = pick === undefined ? null : valid[pick]!; selection = chosen ? 'vision-ranking' : 'none-acceptable';
      const arms = (indices: readonly number[]) => indices.map(index => valid[index]!.arm);
      ranking = { order: arms(order), presentedOrder, chargedMicros: passes.reduce((sum, { pass }) => sum + pass.cost, 0), ...(first.rationale !== undefined ? { rationale: first.rationale } : {}), ...(first.edgeDefects ? { edgeDefects: first.edgeDefects } : {}), ...(first.applied ? { appliedRequestedChange: first.applied } : {}),
        ...(dropped.length ? { edgeDefectsDropped: arms(dropped) } : {}), ...(passes.length === 2 ? { orders: passes.map(({ pass }) => arms(pass.order)), tieBroken } : {}) };
    }
  }
  if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
  const report: ImageEditBestOfReport = { arms: reports, chosenArm: chosen ? chosen.arm : -1, selection, ranking, rankingFailure, ...(rankingFailure && presentedOrder ? { presentedOrder } : {}), chargedMicros: charged, ...mixInfo, ...collateralInfo };
  options.onReport?.(report);
  const extra: Record<string, number> = { bestOfArms: reports.length, bestOfValidArms: validCount, bestOfChosenArm: chosen ? chosen.arm + 1 : 0, bestOfVisionRanked: ranking ? 1 : 0, ...(mixed ? { bestOfCollateralSurvivors: valid.length } : {}) };
  const costStatus = upperBound ? 'upper-bound' as const : 'reported' as const;
  const percent = (score: number) => `${(score * 100).toFixed(1)}%`;
  const screened = (count: number) => `${count}${count === reports.length ? '' : ' valid'} renderings`;
  const allFailLimit = IMAGE_EDIT_BEST_OF_ALL_FAIL_FACTOR * IMAGE_EDIT_BEST_OF_COLLATERAL.maxFraction;
  // Only the built-in scorer's score is an area fraction; a collateralFilter's score has its own scale (e.g. a threshold multiple).
  const collateralText = (fail: NonNullable<typeof allFail>, over: boolean) => fail.filtered ? `had collateral score ${Number(fail.score.toFixed(4))} (limit ${allFailLimit})` : `changed ${percent(fail.score)} outside the target${over ? ` (over ${percent(allFailLimit)})` : ''}`;
  // No acceptable rendering: the input pixels come back exactly, as a normal charged result, never as a failure.
  if (!chosen) return { pixels: { width: request.source.width, height: request.source.height, rgbaBase64: request.source.rgbaBase64 }, measurements: extra, chargedMicros: charged, costStatus,
    summary: selection === 'gate-all-fail' && allFail
      ? `Best of ${reports.length} independent renderings: all ${screened(allFail.screened)} failed the collateral screen and the least affected, rendering ${allFail.arm + 1}, ${collateralText(allFail, true)}, so the input pixels are returned unchanged.`
      : `Best of ${reports.length} independent renderings: no rendering applied the requested change inside the target without changing other areas, so the input pixels are returned unchanged.` };
  const measurements = Object.keys(chosen.result.measurements).length + Object.keys(extra).length <= 32 ? { ...chosen.result.measurements, ...extra } : chosen.result.measurements;
  const how = selection === 'vision-ranking' ? 'chosen by vision ranking' : selection === 'measurement-fallback' ? 'first measurably changed rendering (ranking unavailable)' : 'only measurably changed rendering';
  const note = selection === 'gate-all-fail-kept' && allFail
    ? ` Best of ${reports.length} independent renderings. All ${screened(allFail.screened)} failed the collateral screen; rendering ${chosen.arm + 1} was kept and ${collateralText(allFail, false)}.`
    : ` Best of ${reports.length} independent renderings; rendering ${chosen.arm + 1} ${how}.`;
  const summary = chosen.result.summary.length + note.length <= 4000 ? chosen.result.summary + note : chosen.result.summary;
  // Usage and reservation describe one provider call, while the charge includes all arms and ranking.
  const { usage, reservedMicros, ...chosenResult } = chosen.result;
  return { ...chosenResult, summary, measurements, chargedMicros: charged, costStatus };
}

export interface ImageEditBestOfArmService {
  status(signal: AbortSignal): Promise<GeneralImageImageServiceDescriptor>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
}

export interface ImageEditBestOfServiceOptions {
  readonly arm: ImageEditBestOfArmService;
  readonly arms: number;
  readonly ranker?: ImageEditBestOfRanker | null;
  readonly rankTimeoutMs?: number;
  readonly stragglers?: ImageEditBestOfStragglerMode;
  readonly onReport?: (report: ImageEditBestOfReport) => void;
}

/**
 * Wraps an admitted image service and optional vision ranker into a best-of-N service whose status ceiling covers all
 * arms plus ranking. When a caller's remaining allowance covers `arms * armCeiling + rankerCeiling`, runs parallel
 * best-of-N with ranking; when it only covers one arm, falls back cleanly to a single arm without exceeding the cap.
 */
export function createImageEditBestOfService(options: ImageEditBestOfServiceOptions): ImageEditBestOfArmService {
  if (!Number.isSafeInteger(options.arms) || options.arms < 2 || options.arms > IMAGE_EDIT_BEST_OF_MAX_ARMS) {
    throw new Error('Best-of image edit configuration is invalid.');
  }
  const ranker = options.ranker ?? null;
  const rankCeilingMicros = ranker ? ranker.ceilingMicros : 0;
  if (!Number.isSafeInteger(rankCeilingMicros) || rankCeilingMicros < 0) {
    throw new Error('Best-of image edit configuration is invalid.');
  }
  const configuration: ImageEditBestOfUniformConfiguration = Object.freeze({ arms: options.arms, rankCeilingMicros });

  async function resolveDescriptors(signal: AbortSignal): Promise<{ readonly arm: GeneralImageImageServiceDescriptor; readonly bundle: GeneralImageImageServiceDescriptor }> {
    const arm = await options.arm.status(signal);
    const bundle = imageEditBestOfDescriptor(arm, configuration);
    return { arm, bundle };
  }

  return Object.freeze({
    async status(signal: AbortSignal): Promise<GeneralImageImageServiceDescriptor> {
      return (await resolveDescriptors(signal)).bundle;
    },
    async imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult> {
      const { arm, bundle } = await resolveDescriptors(signal);
      if (!Number.isSafeInteger(request.maxCostMicros) || request.maxCostMicros < arm.maxCostMicrosPerCall) {
        throw new ImageServiceFailure('billing', 'notSent', `This image request needs at least ${String(arm.maxCostMicrosPerCall)} micro-dollars; the remaining allowance is ${String(request.maxCostMicros)}.`);
      }
      if (request.singlePaneCrop || request.maxCostMicros < bundle.maxCostMicrosPerCall) {
        return await options.arm.imageEdit({
          ...request,
          maxCostMicros: arm.maxCostMicrosPerCall,
          ...(request.imageService ? { imageService: arm } : {}),
        }, signal);
      }
      const result = await runImageEditBestOf({
        request: {
          ...request,
          maxCostMicros: bundle.maxCostMicrosPerCall,
          ...(request.imageService ? { imageService: bundle } : {}),
        },
        bundle,
        arm,
        configuration,
        armImageEdit: (armRequest, armSignal) => options.arm.imageEdit(armRequest, armSignal),
        ranker,
        signal,
        rankTimeoutMs: options.rankTimeoutMs,
        stragglers: options.stragglers,
        onReport: options.onReport,
      });
      return attachAdapterSettlementEvidence(result, {
        quoteMicros: Math.min(bundle.maxCostMicrosPerCall, Math.max(1, result.chargedMicros)),
        ...(result.costStatus === 'reported'
          ? { reportedUsage: { chargedMicros: result.chargedMicros, costStatus: 'reported' as const } }
          : {}),
      });
    },
  });
}
