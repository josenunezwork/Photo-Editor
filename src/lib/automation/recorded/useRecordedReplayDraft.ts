/**
 * "Try on 3 photos" (plan rec-automate, rec-wire follow-up 1): binds the automation as it stands in the sheet to up
 * to three photos the person picks, and says per step whether it would apply (✓) or why not (✗). On device, no
 * paid call, nothing stored, nothing changes in the open document. The after picture is drawn for the role
 * adjustments the CPU can preview; other steps show their tick or reason without an after picture.
 */

import type { LayerProgram, MatteExpr, PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { RECORDED_HOLD_REASON_COPY } from './recordedAutomationCopy';
import type { RecordedAutomationV1 } from './recordedAutomationTypes';
import { recordedPixelDigestV1 } from './recordedAnnotatedImage';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { planRecordedReplayV1 } from './recordedReplay';
import { recordedRoleAtlasFromPixelsV1, type RecordedRoleSampleV1 } from './recordedRoleAtlas';
import { buildRecordedStepContextV1 } from './recordedStepContext';

export const RECORDED_REPLAY_DRAFT_MAX_PHOTOS = 3;

export const RECORDED_REPLAY_DRAFT_COPY = Object.freeze({
  title: 'Try on 3 photos',
  body: 'Pick up to 3 photos to see what each step would do. Nothing is saved and your open photo does not change.',
  pick: 'Choose Photos…',
  trying: 'Trying…',
  before: 'Before',
  after: 'After',
  noAfter: 'No preview for these steps; they run when you apply the automation.',
  applies: 'Applies',
  cannotRepeat: "This step can't be repeated on other photos",
  needsApp: 'Runs when you apply the automation; not previewed here',
  unreadable: "Couldn't open this photo",
});

export interface RecordedReplayDraftInputV1 {
  readonly photoId: string;
  readonly name: string;
  /** The photo, already decoded and downscaled to a thumbnail. */
  readonly pixels: RecordedRoleSampleV1;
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
    return a && b ? a.map((value, i) => Math.max(0, value - b[i]!)) : null;
  }
  if ('not' in expr) {
    const a = matte(expr.not, atlas, n, rectAlpha);
    return a ? a.map((value) => 255 - value) : null;
  }
  // Rings and holes need the full matte resolver; not previewed here.
  return null;
}

/** Adjustment layers only, through their mattes; null when any layer needs more than the CPU preview has. */
async function previewLayerProgram(program: LayerProgram, atlas: PartAtlas, pixels: RecordedRoleSampleV1): Promise<{ width: number; height: number; data: Uint8Array } | null> {
  // The pixel kernels load only when a preview is drawn.
  const { applyAdjustmentNodeToRaster } = await import('@/lib/automation/generalImage/layerProgramAdjustments');
  const { rectMatteAlpha } = await import('@/lib/automation/generalImage/matteExpr');
  const { width, height } = pixels;
  const n = width * height;
  if (program.reframe !== null) return null;
  let raster: { width: number; height: number; data: Uint8Array } = { width, height, data: Uint8Array.from(pixels.data) };
  for (const layer of [...program.pre, ...program.post]) {
    if (layer.kind !== 'adjust') return null;
    let alpha = matte(layer.where, atlas, n, rectMatteAlpha);
    if (!alpha) return null;
    if (layer.protect) {
      const keep = matte(layer.protect, atlas, n, rectMatteAlpha);
      if (!keep) return null;
      alpha = alpha.map((value, i) => Math.max(0, value - keep[i]!));
    }
    raster = applyAdjustmentNodeToRaster(raster, { x: 0, y: 0, width, height }, alpha, layer.node);
  }
  return raster;
}

/** One photo of the try: per-step ✓/✗ with reasons, and the after picture when it can be previewed. */
export async function recordedReplayDraftPhotoV1(automation: RecordedAutomationV1, input: RecordedReplayDraftInputV1): Promise<RecordedReplayDraftPhotoV1> {
  const { pixels } = input;
  const atlas = recordedRoleAtlasFromPixelsV1(pixels);
  const document = {
    width: pixels.width, height: pixels.height,
    layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: pixels.width, height: pixels.height } }],
  };
  const sourceSha256 = await recordedPixelDigestV1(pixels.width, pixels.height, Uint8Array.from(pixels.data));
  const replay = planRecordedReplayV1(compileRecordedForReplayV1(automation), { sourceSha256, atlas, context: buildRecordedStepContextV1(document, null, atlas) });
  const failed = new Map<string, string>();
  for (const entry of replay.binding.preconditions) {
    if (!entry.ok && entry.reason !== null && !failed.has(entry.stepId)) failed.set(entry.stepId, RECORDED_HOLD_REASON_COPY[entry.reason]);
  }
  const whole = failed.get('*') ?? null;
  const steps = automation.steps.map((step): RecordedReplayDraftStepV1 => {
    if (step.status === 'cannot-repeat') return { stepId: step.id, say: step.say, ok: false, reason: RECORDED_REPLAY_DRAFT_COPY.cannotRepeat };
    const reason = whole ?? failed.get(step.id) ?? null;
    return { stepId: step.id, say: step.say, ok: reason === null, reason };
  });
  const after = replay.status === 'ready' && replay.keep === 'layer-program' ? await previewLayerProgram(replay.layerProgram, atlas, pixels) : null;
  return { photoId: input.photoId, name: input.name, before: pixels, after, steps };
}
