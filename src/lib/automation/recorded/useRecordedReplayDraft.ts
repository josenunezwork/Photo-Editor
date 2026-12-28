/**
 * "Try on 3 photos" (plan rec-automate, rec-wire follow-up 1): binds the automation as it stands in the sheet to up
 * to three photos the person picks, and says per step whether it would apply (✓) or why not (✗). On device, no
 * paid call, nothing stored, nothing changes in the open document. The after picture is drawn for the role
 * adjustments the CPU can preview, for Looks and filters (`recordedEffectRender.ts`), for crops and sizes
 * (`recordedCropRender.ts`) and for text steps (rec-textrun, on a detached copy); other steps show their tick or reason
 * without an after picture.
 */

import type { LayerProgram, MatteExpr, PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { subjectProductsV1 } from '@/lib/automation/generalImage/roleProgram';
import { RECORDED_HOLD_REASON_COPY, recordedFontMissingSentenceV1, recordedHoldSentenceV1, recordedTextHoldSentenceV1 } from './recordedAutomationCopy';
import type { RecordedAutomationV1, RecordedDocumentStepV1 } from './recordedAutomationTypes';
import { recordedPixelDigestV1 } from './recordedAnnotatedImage';
import { recordedBatchRouteV1, recordedProjectRunHoldsV1 } from './recordedBatch';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { planRecordedReplayV1, recordedHoldsOfV1, type RecordedReplayHoldV1, type RecordedReplayPlanV1 } from './recordedReplay';
import { recordedRunRefusalV1 } from './recordedRunRefusal';
import {
  isRecordedEffectStepV1, recordedRenderHoldKeyV1, renderRecordedDocumentStepsV1,
  type RecordedEffectPainterV1, type RecordedEffectStepV1, type RecordedFrameOnPhotoV1, type RecordedLayerPainterV1, type RecordedRasterV1, type RecordedTextPainterV1,
} from './recordedDocumentRender';
import { recordedRoleAtlasV1 } from './recordedBackdrop';
import { recordedAdmitSubjectV1, recordedAdmittedAtlasV1, recordedBytesOfV1, recordedWholePhotoAtlasV1, type RecordedRoleSampleV1 } from './recordedRoleAtlas';
import { drawRecordedShapeV1 } from './recordedShape';
import { buildRecordedStepContextV1 } from './recordedStepContext';
import type { RecordedCompiledPlanV1, RecordedPhotoBindingV1, RecordedPhotoFactsV1 } from './recordedCompile';
import type { RecordedFrameV1, RecordedPartV1 } from './recordedCropRender';
import { recordedOnWholePhotoV1 } from './recordedWholePhoto';

export const RECORDED_REPLAY_DRAFT_MAX_PHOTOS = 3;

export { recordedJudgeFrameSizeV1, recordedJudgeFrameV1 } from './recordedRoleAtlas';

export const RECORDED_REPLAY_DRAFT_COPY = Object.freeze({
  title: 'Try on',
  /** Behind the card's "?": the limit and what does not change live here, not on the card. */
  body: 'Pick up to 3 photos to see what each step would do. Nothing is saved and your open photo does not change.',
  help: 'What this does',
  pick: 'Choose Photos…',
  trying: 'Trying…',
  before: 'Before',
  after: 'After',
  /** Beside a step that this photo or a project's run is held for. */
  held: 'No result: one of the steps can’t run on this photo.',
  noAfter: 'No preview here. A run on a project draws these steps.',
  applies: 'Applies',
  cannotRepeat: "This step can't be repeated on other photos",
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
  readonly keptAt?: RecordedTryOnRenderV1['keptAt'];
}

/** `a - b`, floored at 0, into a new mask (`a` may be an atlas mask, never written). */
function subtractMatte(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.max(0, a[i]! - b[i]!);
  return out;
}

/** The masks a layer is drawn through. */
type RecordedMasksV1 = Pick<PartAtlas, 'listParts' | 'getMask' | 'workingSize'>;

/** True when the expression is one part the atlas does not have: it covers nothing, so subtracting it changes nothing. */
function isAbsentPart(expr: MatteExpr, atlas: RecordedMasksV1): boolean {
  return 'part' in expr && !atlas.listParts().includes(expr.part);
}

type RectAlpha = typeof import('@/lib/automation/generalImage/matteExpr').rectMatteAlpha;

function matte(expr: MatteExpr, atlas: RecordedMasksV1, n: number, rectAlpha: RectAlpha): Uint8Array | null {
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

/** A Look or filter of the recording, and the program layers (or the frame step) recorded after it: it is drawn before the first of them. */
interface RecordedEffectTurnV1 extends Pick<RecordedDocumentStepV1, 'look'> { readonly stepId: string; readonly step: RecordedEffectStepV1; readonly before: ReadonlySet<string> }
/** What could not be drawn on this photo: a document step, as its hold, or the role tier (null). */
class NotDrawn extends Error {
  readonly hold: RecordedReplayHoldV1 | null;
  constructor(hold: RecordedReplayHoldV1 | null) { super('Recorded step not drawn'); this.hold = hold; }
}

/** The recording's Looks and filters with their turn among the adjustments: a Look under a later brighten differs from one over it. */
function effectTurnsV1(automation: RecordedAutomationV1, compiled: RecordedCompiledPlanV1, recipe: NonNullable<RecordedPhotoBindingV1['recipe']>): readonly RecordedEffectTurnV1[] {
  const layerOf = new Map([...compiled.layerSteps.map((entry) => [entry.stepId, entry.layerId] as const),
    ...compiled.boxLayers.map((entry) => [entry.stepId, entry.layer.id] as const)]);
  if (compiled.reframeStepId !== null) layerOf.set(compiled.reframeStepId, compiled.reframeStepId);
  const order = automation.steps.map((step) => step.id);
  return recipe.steps.flatMap((step, index) => {
    if (!isRecordedEffectStepV1(step)) return [];
    const { look, stepId } = compiled.documentSteps[index]!;
    return [{ stepId, step, ...(look ? { look } : {}), before: new Set(order.slice(order.indexOf(stepId) + 1).flatMap((id) => layerOf.get(id) ?? [])) }];
  });
}

/**
 * Adjustment layers only, through their mattes, with each effect at its turn; not drawn when any layer needs more than
 * the CPU preview has. `boxes`: those placed in a box, which may cover a part of it.
 */
async function drawLayersV1(layers: LayerProgram['pre'], boxes: RecordedCompiledPlanV1['boxLayers'], atlas: RecordedMasksV1, picture: RecordedRasterV1,
  drawEffects: (raster: RecordedRasterV1, before: string) => Promise<RecordedRasterV1>,
  carry: (mask: Uint8Array) => Uint8Array = (mask) => mask): Promise<RecordedRasterV1> {
  if (layers.length === 0) return picture;
  // The pixel kernels load only when a preview is drawn.
  const { applyAdjustmentNodeToRaster } = await import('@/lib/automation/generalImage/layerProgramAdjustments');
  const { rectMatteAlpha } = await import('@/lib/automation/generalImage/matteExpr');
  const { width, height } = picture;
  const n = atlas.workingSize.width * atlas.workingSize.height;
  // Read, never written: each layer returns a new raster, so the photo's own bytes are shared until a layer has drawn.
  let raster = picture;
  for (const layer of layers) {
    if (layer.kind !== 'adjust') throw new NotDrawn(null);
    raster = await drawEffects(raster, layer.id);
    let alpha = matte(layer.where, atlas, n, rectMatteAlpha);
    if (alpha && 'rect' in layer.where) {
      const shape = boxes.find((box) => box.layer.id === layer.id)?.shape;
      if (shape) alpha = drawRecordedShapeV1(alpha, atlas.workingSize, layer.where.rect, shape);
    }
    if (!alpha) throw new NotDrawn(null);
    if (layer.protect && !isAbsentPart(layer.protect, atlas)) {
      const keep = matte(layer.protect, atlas, n, rectMatteAlpha);
      if (!keep) throw new NotDrawn(null);
      alpha = subtractMatte(alpha, keep);
    }
    raster = applyAdjustmentNodeToRaster(raster, { x: 0, y: 0, width, height }, carry(alpha), layer.node);
  }
  return raster;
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
  /** Draws a text with a shadow, a turn or a blend mode; omitted: the same renderer. */
  readonly layerPainter?: RecordedLayerPainterV1;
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
  /** Places text recorded on a part (the product) on the whole photo instead (`recordedOnWholePhotoV1`). */
  readonly wholePhoto?: boolean;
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
  /** The scale the photo was kept at because it may not be made as large as its size asks. */
  readonly keptAt?: number;
}

/** What the plans recorded on one frame are bound to on another photo, and the masks they are drawn with on its small copy. */
async function recordedFrameFactsV1({ judgeOn, photoSize, pixels }: RecordedFrameV1, plans: readonly RecordedCompiledPlanV1[], sourceSha256: string,
  options: RecordedReplayDraftOptionsV1): Promise<Readonly<{ photo: RecordedPhotoFactsV1; previewAtlas: PartAtlas }>> {
  // One judge (rec-onejudge): the parts are found, counted and bound on the judged frame (Try on's analysis frame, the
  // runner's photo), as the role method reads the photo; a thumbnail blurs thin parts away. Only the after picture
  // reads the thumbnail's own masks.
  // No step, hold or constraint reads a found part: skip the role search, the whole frame is all there is to bind.
  const searchRoles = plans.some((plan) => recordedPlanNeedsRolesV1(plan));
  // The background by the editor's own plain-backdrop detector (rec-bgplace), so Try on and the run find the same one.
  const found = searchRoles ? await recordedRoleAtlasV1(judgeOn) : recordedWholePhotoAtlasV1(judgeOn.width, judgeOn.height);
  // Bound at the photo's own size, so a thumbnail gets the same places, font sizes and holds as the full photo.
  const { width, height } = photoSize ?? pixels;
  const document = {
    width, height,
    layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width, height } }],
  };
  options.signal?.throwIfAborted();
  // The role method's own subject admission; a product it would not trust is not there.
  const admitted = found.listParts().includes('subject') ? await recordedAdmitSubjectV1(judgeOn, sourceSha256) : true;
  options.signal?.throwIfAborted();
  // Under "Only photos with one product", a turned-down mask that counts as more than one product stays, so the
  // photo is held in the role method's words ("more than one product", not a missing outline).
  const several = plans.some((plan) => plan.holds.some((hold) => hold.role === 'subject')) && found.listParts().includes('subject')
    && subjectProductsV1(found).count > 1;
  const atlas = recordedAdmittedAtlasV1(found, admitted || several);
  const previewAtlas = judgeOn === pixels ? atlas
    : recordedAdmittedAtlasV1(searchRoles ? await recordedRoleAtlasV1(pixels) : recordedWholePhotoAtlasV1(pixels.width, pixels.height), admitted || several);
  const context = buildRecordedStepContextV1(document, null, atlas);
  // Only an automation with the person rule reads the check, so every other automation binds exactly as before.
  const person = options.peopleChecked === 'detected' && plans.some((plan) => recordedPeopleCheckNeededV1(plan));
  return { photo: { sourceSha256, atlas, context: person ? { ...context, person } : context }, previewAtlas };
}

/**
 * Binds the automation to one photo and draws its after picture: the role tier through the CPU preview, then any
 * document steps on a detached copy of that output (`renderRecordedDocumentStepsV1`), never the open document. With
 * crops, every step is bound on the frame it was recorded on and drawn where the editor draws it (`recordedCropRender.ts`).
 * A size rule or a frame step comes after the crops and what was recorded before it; only a text recorded on the last
 * frame is placed on its output.
 */
export async function recordedTryOnRenderV1(automation: RecordedAutomationV1, pixels: RecordedRoleSampleV1,
  options: RecordedReplayDraftOptionsV1 = {}): Promise<RecordedTryOnRenderV1> {
  const compiled = options.compiled ?? compileRecordedForReplayV1(automation);
  const { signal } = options;
  const photo: RecordedFrameV1 = { pixels, judgeOn: options.judgeOn ?? pixels, photoSize: options.photoSize ?? null };
  const cropped = compiled.crops ? await (await import('./recordedCropRender')).recordedCroppedPhotoV1(automation, compiled.crops, photo) : null;
  const frames = cropped?.frames ?? [photo], last = frames.length - 1;
  const parts = (cropped?.parts ?? [{ compiled, frame: 0, on: 0 }]).map((part): RecordedPartV1 => (options.wholePhoto
    ? { ...part, compiled: recordedOnWholePhotoV1(part.compiled, frames[part.frame]!.photoSize ?? frames[part.frame]!.pixels) } : part));
  const facts = new Map<number, Awaited<ReturnType<typeof recordedFrameFactsV1>>>();
  for (const { frame } of parts) {
    if (facts.has(frame)) continue;
    const digested = frame === 0 ? pixels : frames[frame]!.judgeOn;
    const sourceSha256 = (frame === 0 ? options.sourceSha256 : undefined) ?? await recordedPixelDigestV1(digested.width, digested.height, digested.data);
    facts.set(frame, await recordedFrameFactsV1(frames[frame]!, parts.filter((part) => part.frame === frame).map((part) => part.compiled), sourceSha256, options));
  }
  const replays = parts.map((part) => planRecordedReplayV1(part.compiled, facts.get(part.frame)!.photo));
  let replay = cropped ? cropped.joined(replays) : replays[0]!;
  if (recordedPeopleCheckNeededV1(compiled) && !facts.get(0)!.photo.context.person && options.peopleChecked !== 'none') replay = heldForUncheckedPeople(replay);
  if (replay.status === 'held' || replay.status === 'nothing') return { replay, after: null, roleTier: 'not-tried', documentHolds: null };

  const own: RecordedRasterV1 = { width: pixels.width, height: pixels.height, data: recordedBytesOfV1(pixels.data) };
  let picture = own, at = 0, roleTier: RecordedTryOnRenderV1['roleTier'] = 'not-tried', kept: Pick<RecordedTryOnRenderV1, 'keptAt'> = {};
  const cutTo = (frame: number) => {
    if (cropped && at < frame) picture = cropped.cut(picture, at, frame);
    at = frame;
  };
  // Every document step is bound here (a failed one held the photo above), so a recipe and its `documentSteps` line up.
  const documents = parts.map(({ compiled: plan }, index) => {
    const { recipe } = replays[index]!.binding;
    if (!recipe) return { effects: [], inTurn: [], recipe };
    return { effects: [...effectTurnsV1(automation, plan, recipe)], recipe,
      inTurn: recipe.steps.flatMap((step, place) => (isRecordedEffectStepV1(step) ? [] : [{ ...plan.documentSteps[place]!, step }])) };
  });
  /** The part's Looks and filters recorded before a layer; null for all that are left. `size` is the picture's own when it is drawn smaller. */
  const drawEffects = async (index: number, raster: RecordedRasterV1, before: string | null, size: RecordedFrameV1['photoSize']): Promise<RecordedRasterV1> => {
    const { effects } = documents[index]!;
    let drawn = raster;
    while (effects.length > 0 && (before === null || effects[0]!.before.has(before))) {
      const { look, stepId, step } = effects.shift()!;
      signal?.throwIfAborted();
      const next = await (options.effectPainter ?? (await import('./recordedEffectRender')).drawRecordedEffectV1)(drawn, step, size ?? undefined, look);
      if (!next) throw new NotDrawn({ stepId, reason: (await import('./recordedEffectRender')).isRecordedLookMissing(step, look) ? 'look-missing' : 'needs-the-app' });
      drawn = next;
    }
    return drawn;
  };
  /** The part's texts and canvas sizes, or `turns` of them, in turn. `frame` is the one they were bound on when crops came after it. */
  const drawInTurn = async (index: number, raster: RecordedRasterV1, size: RecordedFrameV1['photoSize'], turns = documents[index]!.inTurn,
    frame?: RecordedFrameOnPhotoV1): Promise<RecordedRasterV1> => {
    const { recipe } = documents[index]!;
    if (!recipe || turns.length === 0) return raster;
    // A later crop was made on the size that this step left, and is bound on the photo's.
    const stray = parts[index]!.frame < last ? turns.find(({ step }) => step.type === 'resize-canvas') : undefined;
    if (stray) throw new NotDrawn({ stepId: stray.stepId, reason: 'needs-the-app' });
    const rendered = await renderRecordedDocumentStepsV1(raster, { ...recipe, steps: turns.map(({ step }) => step) }, turns.map(({ stepId }) => stepId),
      { ...(options.textPainter !== undefined ? { painter: options.textPainter } : {}), ...(signal ? { signal } : {}), ...(size ? { photoSize: size } : {}),
        putOn: turns, ...(frame ? { frame } : {}),
        layerPainter: options.layerPainter ?? (async (source, layer) => (await import('./recordedEffectRender')).drawRecordedLayerV1(source, layer)) });
    if (rendered.status === 'rendered') return rendered.raster;
    const hold = { stepId: rendered.stepId, reason: recordedRenderHoldKeyV1(rendered.reason) };
    throw new NotDrawn(rendered.font !== undefined ? { ...hold, font: rendered.font } : hold);
  };
  try {
    for (const [index, { compiled: plan, frame, on }] of parts.entries()) {
      const { layerProgram } = replays[index]!.binding;
      if (!layerProgram && documents[index]!.effects.length === 0) continue;
      cutTo(on);
      const size = frames[on]!.photoSize, isFramed = Boolean(layerProgram?.reframe);
      const drawn = await drawLayersV1(layerProgram ? [...layerProgram.pre, ...(isFramed ? [] : layerProgram.post)] : [], plan.boxLayers, facts.get(frame)!.previewAtlas, picture,
        (raster, before) => drawEffects(index, raster, before, size), (mask) => (cropped && frame !== on ? cropped.carry(mask, frame, on) : mask));
      picture = await drawEffects(index, drawn, isFramed ? plan.reframeStepId : null, size);
      if (layerProgram) roleTier = 'rendered';
      signal?.throwIfAborted();
    }
    cutTo(last);
    const bare = picture;
    for (const [index, { frame }] of parts.entries()) {
      if (frame === last || documents[index]!.inTurn.length === 0) continue;
      const { photoSize, pixels: { width, height } } = frames[frame]!, { inTurn } = documents[index]!;
      // A text lies over every look. One with its own lettering is laid where its frame lies on the last one; any other
      // that later crops cut is written on a clear frame and cut there.
      const estimated = inTurn.filter((turn) => !turn.placed), placed = inTurn.filter((turn) => turn.placed);
      if (estimated.length > 0) picture = cropped!.lay(await drawInTurn(index, { width, height, data: new Uint8Array(width * height * 4) }, photoSize, estimated), frame, picture);
      picture = await drawInTurn(index, picture, frames[last]!.photoSize, placed, cropped!.onLast(frame));
    }
    for (const [index, { compiled: plan, frame }] of parts.entries()) {
      const { layerProgram, framed } = replays[index]!.binding;
      let size = frames[last]!.photoSize;
      if (layerProgram?.reframe) {
        if (!framed || frame !== last) throw new NotDrawn(null);
        const { previewAtlas } = facts.get(frame)!;
        const { raster, carry } = await (await import('./recordedCropRender')).recordedFramedPictureV1(picture, framed, size, bare,
          previewAtlas.getMask({ part: 'subject' }, 'working'));
        if (framed.photo.isKeptSmall) kept = { keptAt: framed.photo.scale };
        size = size && { width: framed.width, height: framed.height };
        const masks: RecordedMasksV1 = { workingSize: { width: raster.width, height: raster.height }, listParts: () => previewAtlas.listParts(),
          getMask: (part, resolution) => { const mask = previewAtlas.getMask(part, resolution); return mask && carry(mask); } };
        picture = await drawEffects(index, await drawLayersV1(layerProgram.post, plan.boxLayers, masks, raster, (drawn, before) => drawEffects(index, drawn, before, size)), null, size);
        signal?.throwIfAborted();
      }
      if (frame === last) picture = await drawInTurn(index, picture, size);
    }
  } catch (error) {
    if (!(error instanceof NotDrawn)) throw error;
    return { replay, after: null, roleTier: error.hold ? roleTier : 'unrendered', documentHolds: error.hold && [error.hold] };
  }
  // Never the photo's own bytes.
  return { replay, after: picture.data === own.data ? { ...own, data: own.data.slice() } : picture, roleTier,
    documentHolds: documents.some(({ recipe }) => recipe) ? [] : null, ...kept };
}

/** One photo of the try: per-step ✓/✗ with reasons, and the after picture when it can be drawn. */
export async function recordedReplayDraftPhotoV1(automation: RecordedAutomationV1, input: RecordedReplayDraftInputV1,
  options: RecordedReplayDraftOptionsV1 = {}, checkPeople?: RecordedPeopleCheckerV1): Promise<RecordedReplayDraftPhotoV1> {
  const { pixels, photoSize, working, judge } = input;
  // The same people answer the project run uses (rec-people), so Try on and the run agree: on the working-size copy
  // when there is one, as the run checks its working frame, not on the thumbnail.
  const compiled = options.compiled ?? compileRecordedForReplayV1(automation);
  let peopleChecked = input.peopleChecked ?? options.peopleChecked;
  if (peopleChecked === undefined && checkPeople && recordedPeopleCheckNeededV1(compiled)) {
    try { peopleChecked = await checkPeople(working ?? pixels, options.signal); } catch { peopleChecked = 'unavailable'; }
    options.signal?.throwIfAborted();
  }
  // Little of a thumbnail is left after a crop or inside another size, so such a photo is drawn on the larger copy.
  const isResized = compiled.crops || compiled.roleProgram?.reframe || compiled.documentSteps.some(({ step }) => step.type === 'resize-canvas');
  const { replay, after, roleTier, documentHolds, keptAt } = await recordedTryOnRenderV1(automation, isResized ? working ?? pixels : pixels,
    { ...options, compiled, ...(peopleChecked !== undefined ? { peopleChecked } : {}), ...(photoSize ? { photoSize } : {}),
      ...(judge ?? working ? { judgeOn: judge ?? working } : {}) });
  const failed = new Map<string, string>();
  // Where each document step is placed once steering pins apply, read only when a text is held.
  const placedBinding = (stepId: string) => compiled.documentSteps.find((entry) => entry.stepId === stepId)?.binding;
  for (const entry of replay.binding.preconditions) {
    if (!entry.ok && entry.reason !== null && !failed.has(entry.stepId)) {
      // A text that does not fit is named by where it is placed; a missing part by the part (rec-steerpin).
      failed.set(entry.stepId, entry.reason === 'text-does-not-fit' ? recordedTextHoldSentenceV1(placedBinding(entry.stepId))
        : recordedHoldSentenceV1(entry.part !== undefined ? { reason: entry.reason, part: entry.part } : { reason: entry.reason }));
    }
  }
  // What the project's run would not start for, then what it would hold this photo for. A role method draws by itself.
  const refusal = recordedRunRefusalV1(automation);
  if (refusal?.step && !failed.has(refusal.step.id)) failed.set(refusal.step.id, refusal.step.reason);
  for (const hold of recordedBatchRouteV1(compiled) === 'recipe-batch' ? recordedProjectRunHoldsV1(compiled, replay, roleTier, documentHolds) : []) {
    if (failed.has(hold.stepId)) continue;
    failed.set(hold.stepId, hold.reason === 'text-does-not-fit' ? recordedTextHoldSentenceV1(placedBinding(hold.stepId))
      : hold.font !== undefined ? recordedFontMissingSentenceV1(hold.font) : RECORDED_HOLD_REASON_COPY[hold.reason]);
  }
  const whole = failed.get('*') ?? null;
  const steps = automation.steps.map((step): RecordedReplayDraftStepV1 => {
    if (step.status === 'cannot-repeat') return { stepId: step.id, say: step.say, ok: false, reason: RECORDED_REPLAY_DRAFT_COPY.cannotRepeat };
    const reason = whole ?? failed.get(step.id) ?? null;
    return { stepId: step.id, say: step.say, ok: reason === null, reason };
  });
  return { photoId: input.photoId, name: input.name, before: pixels, after: refusal ? null : after, steps, ...(keptAt !== undefined && !refusal ? { keptAt } : {}) };
}
