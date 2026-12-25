/**
 * "Try on 3 photos" (plan rec-automate, rec-wire follow-up 1): binds the automation as it stands in the sheet to up
 * to three photos the person picks, and says per step whether it would apply (✓) or why not (✗). On device, no
 * paid call, nothing stored, nothing changes in the open document. The after picture is drawn for the role
 * adjustments the CPU can preview, for Looks and filters (`recordedEffectRender.ts`) and for text steps (rec-textrun, on a
 * detached copy); other steps show their tick or reason without an after picture.
 */

import type { LayerProgram, MatteExpr, PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { subjectProductsV1 } from '@/lib/automation/generalImage/roleProgram';
import { RECORDED_HOLD_REASON_COPY, recordedFontMissingSentenceV1, recordedHoldSentenceV1, recordedTextHoldSentenceV1 } from './recordedAutomationCopy';
import type { RecordedAutomationV1 } from './recordedAutomationTypes';
import { recordedPixelDigestV1 } from './recordedAnnotatedImage';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { planRecordedReplayV1, recordedHoldsOfV1, type RecordedReplayHoldV1, type RecordedReplayPlanV1 } from './recordedReplay';
import {
  isRecordedEffectStepV1, recordedRenderHoldKeyV1, renderRecordedDocumentStepsV1,
  type RecordedEffectPainterV1, type RecordedEffectStepV1, type RecordedRasterV1, type RecordedTextPainterV1,
} from './recordedDocumentRender';
import { recordedRoleAtlasV1 } from './recordedBackdrop';
import { recordedAdmitSubjectV1, recordedAdmittedAtlasV1, recordedBytesOfV1, recordedWholePhotoAtlasV1, type RecordedRoleSampleV1 } from './recordedRoleAtlas';
import { buildRecordedStepContextV1 } from './recordedStepContext';
import type { RecordedCompiledPlanV1, RecordedPhotoBindingV1 } from './recordedCompile';

export const RECORDED_REPLAY_DRAFT_MAX_PHOTOS = 3;

export { recordedJudgeFrameSizeV1, recordedJudgeFrameV1 } from './recordedRoleAtlas';

export const RECORDED_REPLAY_DRAFT_COPY = Object.freeze({
  title: 'Try on',
  /** Behind the card's "?": the limit and what does not change live here, not on the card. */
  body: 'Pick up to 3 photos to see what each step would do. Nothing is saved and your open photo does not change.',
  help: 'What this does',
  pick: 'Choose photos…',
  trying: 'Trying…',
  before: 'Before',
  after: 'After',
  noAfter: 'No preview for these steps; they run when you apply the automation.',
  applies: 'Applies',
  cannotRepeat: "This step can't be repeated on other photos",
  needsApp: 'Runs when you apply the automation; not previewed here',
  unreadable: "Couldn't open this photo",
});

/**
 * The on-device people check for one photo (the role method's `detectProjectPhotoPeople`): a person found, none found,
 * or the check could not run. Asked for only when the automation has "Skip photos with a person".
 */
export type RecordedPeopleCheckV1 = 'detected' | 'none' | 'unavailable';

/** Runs the people check on a photo's pixels; the page supplies it (the model lives in the UI's lazy chunk). */
export type RecordedPeopleCheckerV1 = (pixels: RecordedRoleSampleV1, signal?: AbortSignal) => Promise<RecordedPeopleCheckV1>;

/** True when the compiled automation holds photos with a person, so each photo needs the people check. */
export function recordedPeopleCheckNeededV1(compiled: RecordedCompiledPlanV1): boolean {
  return compiled.holds.some((hold) => hold.role === 'person');
}

export interface RecordedReplayDraftInputV1 {
  readonly photoId: string;
  readonly name: string;
  /** The photo, already decoded and downscaled to a thumbnail. */
  readonly pixels: RecordedRoleSampleV1;
  /** The photo at the people check's working size (long edge up to 768). Omitted: `pixels` is used. */
  readonly working?: RecordedRoleSampleV1;
  /**
   * The photo as the project run analyses it (`recordedJudgeFrameSizeV1`): the product is found, counted, admitted
   * and bound on it, so Try on and the run judge the same pixels. Omitted: `working`, then `pixels`.
   */
  readonly judge?: RecordedRoleSampleV1;
  /** The photo's own size before downscaling; omitted: `pixels` is the photo at its size. */
  readonly photoSize?: Readonly<{ width: number; height: number }>;
  /** The people check, when the caller already ran it; otherwise `checkPeople` runs it (only when needed). */
  readonly peopleChecked?: RecordedPeopleCheckV1;
}

export interface RecordedReplayDraftStepV1 {
  readonly stepId: string;
  readonly say: string;
  readonly ok: boolean;
  readonly reason: string | null;
}

export interface RecordedReplayDraftPhotoV1 {
  readonly photoId: string;
  readonly name: string;
  readonly before: RecordedRoleSampleV1;
  readonly after: { width: number; height: number; data: Uint8Array } | null;
  readonly steps: readonly RecordedReplayDraftStepV1[];
}

/** `a - b`, floored at 0, into a new mask (`a` may be an atlas mask, never written). */
function subtractMatte(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.max(0, a[i]! - b[i]!);
  return out;
}

/** True when the expression is one part the atlas does not have: it covers nothing, so subtracting it changes nothing. */
function isAbsentPart(expr: MatteExpr, atlas: PartAtlas): boolean {
  return 'part' in expr && !atlas.listParts().includes(expr.part);
}

type RectAlpha = typeof import('@/lib/automation/generalImage/matteExpr').rectMatteAlpha;

function matte(expr: MatteExpr, atlas: PartAtlas, n: number, rectAlpha: RectAlpha): Uint8Array | null {
  // A fixed place: the engine's own rasteriser, so the preview covers the pixels Keep would.
  if ('rect' in expr) return rectAlpha(expr.rect, atlas.workingSize, { x: 0, y: 0, width: atlas.workingSize.width, height: atlas.workingSize.height });
  // A part this photo does not have (no person found, say) covers nothing.
  if ('part' in expr) return atlas.listParts().includes(expr.part) ? atlas.getMask(expr, 'working') : new Uint8Array(n);
  if ('pick' in expr) return null;
  if ('union' in expr || 'intersect' in expr) {
    const items = 'union' in expr ? expr.union : expr.intersect;
    const masks = items.map((item) => matte(item, atlas, n, rectAlpha));
    if (masks.some((mask) => mask === null)) return null;
    const out = new Uint8Array(n).fill('union' in expr ? 0 : 255);
    for (const mask of masks as Uint8Array[]) for (let i = 0; i < n; i += 1) out[i] = 'union' in expr ? Math.max(out[i]!, mask[i]!) : Math.min(out[i]!, mask[i]!);
    return out;
  }
  if ('minus' in expr) {
    const [a, b] = [matte(expr.minus[0], atlas, n, rectAlpha), matte(expr.minus[1], atlas, n, rectAlpha)];
    return a && b ? subtractMatte(a, b) : null;
  }
  if ('not' in expr) {
    const a = matte(expr.not, atlas, n, rectAlpha);
    if (!a) return null;
    const out = new Uint8Array(a.length);
    for (let i = 0; i < out.length; i += 1) out[i] = 255 - a[i]!;
    return out;
  }
  // Rings and holes need the full matte resolver; not previewed here.
  return null;
}

/** A Look or filter of the recording, and the program layers recorded after it: it is drawn before the first of them. */
interface RecordedEffectTurnV1 { readonly stepId: string; readonly step: RecordedEffectStepV1; readonly before: ReadonlySet<string> }
/** A Look or filter that could not be drawn on this photo. */
class EffectNotDrawn extends Error {
  readonly stepId: string;
  constructor(stepId: string) { super('Recorded effect not drawn'); this.stepId = stepId; }
}

/** The recording's Looks and filters with their turn among the adjustments: a Look under a later brighten differs from one over it. */
function effectTurnsV1(automation: RecordedAutomationV1, compiled: RecordedCompiledPlanV1, recipe: NonNullable<RecordedPhotoBindingV1['recipe']>): readonly RecordedEffectTurnV1[] {
  const layerOf = new Map([...compiled.layerSteps.map((entry) => [entry.stepId, entry.layerId] as const),
    ...compiled.boxLayers.map((entry) => [entry.stepId, entry.layer.id] as const)]);
  const order = automation.steps.map((step) => step.id);
  return recipe.steps.flatMap((step, index) => {
    if (!isRecordedEffectStepV1(step)) return [];
    const { stepId } = compiled.documentSteps[index]!;
    return [{ stepId, step, before: new Set(order.slice(order.indexOf(stepId) + 1).flatMap((id) => layerOf.get(id) ?? [])) }];
  });
}

/** Adjustment layers only, through their mattes, with each effect at its turn; null when any layer needs more than the CPU preview has. */
async function previewLayerProgram(program: LayerProgram, atlas: PartAtlas, pixels: RecordedRoleSampleV1,
  drawEffects: (raster: RecordedRasterV1, before: string | null) => Promise<RecordedRasterV1>): Promise<RecordedRasterV1 | null> {
  // The pixel kernels load only when a preview is drawn.
  const { applyAdjustmentNodeToRaster } = await import('@/lib/automation/generalImage/layerProgramAdjustments');
  const { rectMatteAlpha } = await import('@/lib/automation/generalImage/matteExpr');
  const { width, height } = pixels;
  const n = width * height;
  if (program.reframe !== null) return null;
  // Read, never written: each layer returns a new raster, so the photo's own bytes are shared until a layer has drawn.
  const source = recordedBytesOfV1(pixels.data);
  let raster: RecordedRasterV1 = { width, height, data: source };
  for (const layer of [...program.pre, ...program.post]) {
    if (layer.kind !== 'adjust') return null;
    raster = await drawEffects(raster, layer.id);
    let alpha = matte(layer.where, atlas, n, rectMatteAlpha);
    if (!alpha) return null;
    if (layer.protect && !isAbsentPart(layer.protect, atlas)) {
      const keep = matte(layer.protect, atlas, n, rectMatteAlpha);
      if (!keep) return null;
      alpha = subtractMatte(alpha, keep);
    }
    raster = applyAdjustmentNodeToRaster(raster, { x: 0, y: 0, width, height }, alpha, layer.node);
  }
  raster = await drawEffects(raster, null);
  return raster.data === source ? { width, height, data: source.slice() } : raster;
}

/** Roles that bind with no photo analysis: the whole frame, the people check and a supplied mask. */
const ROLE_FREE = new Set(['full-frame', 'person', 'capability-mask']);
const needsRolesCache = new WeakMap<RecordedCompiledPlanV1, boolean>();

/**
 * True when a step, a hold or a constraint of the compiled automation reads a part found in the photo (product,
 * backdrop, shadow, …), a frame or a query; false when everything is placed on the canvas or the whole photo, so the
 * role search (the slow part of a photo's analysis) can be skipped.
 */
export function recordedPlanNeedsRolesV1(compiled: RecordedCompiledPlanV1): boolean {
  const known = needsRolesCache.get(compiled);
  if (known !== undefined) return known;
  const text = JSON.stringify({ program: compiled.roleProgram, boxes: compiled.boxLayers, documents: compiled.documentSteps, holds: compiled.holds });
  let needs = /"reframe":\{|"queries":|"part":/.test(text);
  for (const match of text.matchAll(/"role":"([^"]*)"/g)) if (!ROLE_FREE.has(match[1]!)) needs = true;
  needsRolesCache.set(compiled, needs);
  return needs;
}

export interface RecordedReplayDraftOptionsV1 {
  /** The automation compiled once by the caller (the project run); omitted: compiled here. */
  readonly compiled?: RecordedCompiledPlanV1;
  /** sha256 of `pixels` (`recordedPixelDigestV1`) when the caller already has it; omitted: hashed here. */
  readonly sourceSha256?: string;
  /** Draws text steps; omitted: the page painter (text.ts). */
  readonly textPainter?: RecordedTextPainterV1 | null;
  /** Draws Looks and filters the CPU cannot; omitted: the editor's renderer on a canvas of its own (recordedEffectRender.ts). */
  readonly effectPainter?: RecordedEffectPainterV1;
  readonly signal?: AbortSignal;
  /**
   * The photo's people check. Read only when the automation has "Skip photos with a person": 'detected' holds the
   * photo ('has-person'), 'none' lets it run, and 'unavailable' or no answer holds it ('people-unchecked': fail closed).
   */
  readonly peopleChecked?: RecordedPeopleCheckV1;
  /**
   * The photo's own size when `pixels` is a downscaled copy (Try on's thumbnail). The automation binds and judges at
   * this size, as the project run does on the full photo, and only the after picture is drawn on the copy.
   */
  readonly photoSize?: Readonly<{ width: number; height: number }>;
  /**
   * The frame the parts are found, counted, bound and admitted on (`recordedAdmitSubjectV1`), when `pixels` is a
   * thumbnail: Try on's analysis frame (`judge`). Omitted: `pixels`, as the project run judges its own photo.
   */
  readonly judgeOn?: RecordedRoleSampleV1;
}

/** "Couldn't check for people": the binding with one more whole-photo hold, so the photo is held. */
function heldForUncheckedPeople(replay: RecordedReplayPlanV1): RecordedReplayPlanV1 {
  const binding = { ...replay.binding, held: true,
    preconditions: [...replay.binding.preconditions, { stepId: '*', ok: false, reason: 'people-unchecked' as const }] };
  return { status: 'held', holds: recordedHoldsOfV1(binding), binding };
}

/** What Try on renders for one photo; the project runner uses the same result (rec-textrun). */
export interface RecordedTryOnRenderV1 {
  readonly replay: RecordedReplayPlanV1;
  readonly after: RecordedRasterV1 | null;
  /** Whether the role tier was drawn; `'not-tried'` when it has no role steps or the photo is held. */
  readonly roleTier: 'rendered' | 'unrendered' | 'not-tried';
  /** Holds from the document renderer: `[]` when it drew every document step, null when it was not run. */
  readonly documentHolds: readonly RecordedReplayHoldV1[] | null;
}

/**
 * Binds the automation to one photo and draws its after picture: the role tier through the CPU preview, then any
 * document steps on a detached copy of that output (`renderRecordedDocumentStepsV1`), never the open document.
 */
export async function recordedTryOnRenderV1(automation: RecordedAutomationV1, pixels: RecordedRoleSampleV1,
  options: RecordedReplayDraftOptionsV1 = {}): Promise<RecordedTryOnRenderV1> {
  const compiled = options.compiled ?? compileRecordedForReplayV1(automation);
  // One judge (rec-onejudge): the parts are found, counted and bound on the judged frame (Try on's analysis frame, the
  // runner's photo), as the role method reads the photo; a thumbnail blurs thin parts away. Only the after picture
  // reads the thumbnail's own masks.
  const judgeOn = options.judgeOn ?? pixels;
  // No step, hold or constraint reads a found part: skip the role search, the whole frame is all there is to bind.
  const searchRoles = recordedPlanNeedsRolesV1(compiled);
  // The background by the editor's own plain-backdrop detector (rec-bgplace), so Try on and the run find the same one.
  const found = searchRoles ? await recordedRoleAtlasV1(judgeOn) : recordedWholePhotoAtlasV1(judgeOn.width, judgeOn.height);
  // Bound at the photo's own size, so a thumbnail gets the same places, font sizes and holds as the full photo.
  const photoSize = options.photoSize ?? null;
  const size = photoSize ? { width: photoSize.width, height: photoSize.height } : { width: pixels.width, height: pixels.height };
  const document = {
    width: size.width, height: size.height,
    layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size.width, height: size.height } }],
  };
  const sourceSha256 = options.sourceSha256 ?? await recordedPixelDigestV1(pixels.width, pixels.height, pixels.data);
  options.signal?.throwIfAborted();
  // The role method's own subject admission; a product it would not trust is not there.
  const admitted = found.listParts().includes('subject') ? await recordedAdmitSubjectV1(judgeOn, sourceSha256) : true;
  options.signal?.throwIfAborted();
  // Under "Only photos with one product", a turned-down mask that counts as more than one product stays, so the
  // photo is held in the role method's words ("more than one product", not a missing outline).
  const several = compiled.holds.some((hold) => hold.role === 'subject') && found.listParts().includes('subject')
    && subjectProductsV1(found).count > 1;
  const atlas = recordedAdmittedAtlasV1(found, admitted || several);
  const previewAtlas = judgeOn === pixels ? atlas
    : recordedAdmittedAtlasV1(searchRoles ? await recordedRoleAtlasV1(pixels) : recordedWholePhotoAtlasV1(pixels.width, pixels.height), admitted || several);
  let context = buildRecordedStepContextV1(document, null, atlas);
  const checksPeople = recordedPeopleCheckNeededV1(compiled);
  // Only an automation with the person rule reads the check, so every other automation binds exactly as before.
  if (checksPeople && options.peopleChecked === 'detected') context = { ...context, person: true };
  let replay = planRecordedReplayV1(compiled, { sourceSha256, atlas, context });
  if (checksPeople && !context.person && options.peopleChecked !== 'none') replay = heldForUncheckedPeople(replay);
  if (replay.status === 'held' || replay.status === 'nothing') return { replay, after: null, roleTier: 'not-tried', documentHolds: null };
  const { layerProgram, recipe } = replay.binding;
  let after = null as RecordedRasterV1 | null;
  let roleTier: RecordedTryOnRenderV1['roleTier'] = 'not-tried';
  // Every document step is bound here (a failed one held the photo above), so the recipe and `documentSteps` line up.
  const waiting = recipe ? [...effectTurnsV1(automation, compiled, recipe)] : [];
  const paint = waiting.length > 0 ? options.effectPainter ?? (await import('./recordedEffectRender')).drawRecordedEffectV1 : null;
  const drawEffects = async (raster: RecordedRasterV1, before: string | null): Promise<RecordedRasterV1> => {
    let drawn = raster;
    while (waiting.length > 0 && (before === null || waiting[0]!.before.has(before))) {
      const { stepId, step } = waiting.shift()!;
      options.signal?.throwIfAborted();
      const next = await paint!(drawn, step, photoSize ?? undefined);
      if (!next) throw new EffectNotDrawn(stepId);
      drawn = next;
    }
    return drawn;
  };
  try {
    if (layerProgram) {
      after = await previewLayerProgram(layerProgram, previewAtlas, pixels, drawEffects);
      options.signal?.throwIfAborted();
      roleTier = after ? 'rendered' : 'unrendered';
    } else if (waiting.length > 0) {
      after = await drawEffects({ width: pixels.width, height: pixels.height, data: recordedBytesOfV1(pixels.data) }, null);
      options.signal?.throwIfAborted();
    }
  } catch (error) {
    if (!(error instanceof EffectNotDrawn)) throw error;
    return { replay, after: null, roleTier: 'not-tried', documentHolds: [{ stepId: error.stepId, reason: 'needs-the-app' }] };
  }
  if (!recipe) return { replay, after, roleTier, documentHolds: null };
  if (roleTier === 'unrendered') return { replay, after: null, roleTier, documentHolds: null };
  const left = recipe.steps.flatMap((step, index) => (isRecordedEffectStepV1(step) ? [] : [{ step, stepId: compiled.documentSteps[index]!.stepId }]));
  if (left.length === 0) return { replay, after, roleTier, documentHolds: [] };
  const base = after ?? { width: pixels.width, height: pixels.height, data: recordedBytesOfV1(pixels.data) };
  const rendered = await renderRecordedDocumentStepsV1(base, { ...recipe, steps: left.map((entry) => entry.step) }, left.map((entry) => entry.stepId),
    { ...(options.textPainter !== undefined ? { painter: options.textPainter } : {}), ...(options.signal ? { signal: options.signal } : {}),
      ...(photoSize ? { photoSize } : {}) });
  if (rendered.status === 'rendered') return { replay, after: rendered.raster, roleTier, documentHolds: [] };
  const hold = { stepId: rendered.stepId, reason: recordedRenderHoldKeyV1(rendered.reason) };
  return { replay, after: null, roleTier, documentHolds: [rendered.font !== undefined ? { ...hold, font: rendered.font } : hold] };
}

/** One photo of the try: per-step ✓/✗ with reasons, and the after picture when it can be drawn. */
export async function recordedReplayDraftPhotoV1(automation: RecordedAutomationV1, input: RecordedReplayDraftInputV1,
  options: RecordedReplayDraftOptionsV1 = {}, checkPeople?: RecordedPeopleCheckerV1): Promise<RecordedReplayDraftPhotoV1> {
  const { pixels, photoSize, working, judge } = input;
  // The same people answer the project run uses (rec-people), so Try on and the run agree: on the working-size copy
  // when there is one, as the run checks its working frame, not on the thumbnail.
  let peopleChecked = input.peopleChecked ?? options.peopleChecked;
  if (peopleChecked === undefined && checkPeople && recordedPeopleCheckNeededV1(compileRecordedForReplayV1(automation))) {
    try { peopleChecked = await checkPeople(working ?? pixels, options.signal); } catch { peopleChecked = 'unavailable'; }
    options.signal?.throwIfAborted();
  }
  const { replay, after, documentHolds } = await recordedTryOnRenderV1(automation, pixels,
    { ...options, ...(peopleChecked !== undefined ? { peopleChecked } : {}), ...(photoSize ? { photoSize } : {}),
      ...(judge ?? working ? { judgeOn: judge ?? working } : {}) });
  const failed = new Map<string, string>();
  // Where each document step is placed once steering pins apply, read only when a text is held.
  let placed = null as ReturnType<typeof compileRecordedForReplayV1>['documentSteps'] | null;
  const placedBinding = (stepId: string) => (placed ??= compileRecordedForReplayV1(automation).documentSteps).find((entry) => entry.stepId === stepId)?.binding;
  for (const entry of replay.binding.preconditions) {
    if (!entry.ok && entry.reason !== null && !failed.has(entry.stepId)) {
      // A text that does not fit is named by where it is placed; a missing part by the part (rec-steerpin).
      failed.set(entry.stepId, entry.reason === 'text-does-not-fit' ? recordedTextHoldSentenceV1(placedBinding(entry.stepId))
        : recordedHoldSentenceV1(entry.part !== undefined ? { reason: entry.reason, part: entry.part } : { reason: entry.reason }));
    }
  }
  // Text that does not fit or whose font is missing is a reason on its step; other render holds keep the step's tick (they run in the app).
  for (const hold of documentHolds ?? []) {
    if (failed.has(hold.stepId)) continue;
    if (hold.reason === 'text-does-not-fit') failed.set(hold.stepId, recordedTextHoldSentenceV1(placedBinding(hold.stepId)));
    if (hold.reason === 'font-missing') failed.set(hold.stepId, hold.font !== undefined ? recordedFontMissingSentenceV1(hold.font) : RECORDED_HOLD_REASON_COPY[hold.reason]);
  }
  const whole = failed.get('*') ?? null;
  const steps = automation.steps.map((step): RecordedReplayDraftStepV1 => {
    if (step.status === 'cannot-repeat') return { stepId: step.id, say: step.say, ok: false, reason: RECORDED_REPLAY_DRAFT_COPY.cannotRepeat };
    const reason = whole ?? failed.get(step.id) ?? null;
    return { stepId: step.id, say: step.say, ok: reason === null, reason };
  });
  return { photoId: input.photoId, name: input.name, before: pixels, after, steps };
}
