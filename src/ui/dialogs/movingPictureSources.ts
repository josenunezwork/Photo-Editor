import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { chosenBeforeOf } from '@/lib/effect/chosenBefore';
import {
  effectComparisonSummary,
  groupHasEffectivelyVisibleContent,
  isEffectivelyVisible,
  validLayerMap,
} from '@/lib/effect/effectComparison';
import { openedPhotoOf } from '@/lib/effect/openedPhoto';
import {
  acquireOpenedPhotoPicture,
  chosenBeforeCommands,
  releasePictureSurface,
  shrinkPictureAsync,
  type OpenedPhotoPicture,
} from '@/lib/effect/openedPhotoPicture';
import { openedPhotoPlacement } from '@/lib/effect/openedPhotoPlacement';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { photoLayoutIn } from '@/lib/layer/photoLayouts';
import type { MovingPictureFrameSet, RgbaFrame } from '@/lib/movingPicture/frameRenderer';
import { detectMainSubjectFocus } from '@/lib/movingPicture/mainSubjectFocus';
import { MAX_BUILT_UP_STAGES, type FocalPoint } from '@/lib/movingPicture/movingPicturePlan';
import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Command } from '@/state/history';

const READ_TRIES = 4;

export interface CapturedMovingPictureSources extends MovingPictureFrameSet {
  readonly hasBefore: boolean;
  readonly hasBuiltUp: boolean;
  readonly stageCount: number;
  readonly autoFocus: FocalPoint;
  readonly sourceLongEdge: number;
}

/** Whether a layer contributes pixels or adjustments through a valid visible group ancestry. */
function isVisibleContributor(layer: Layer, layers: ReadonlyMap<string, Layer>): boolean {
  if (layers.get(layer.id) !== layer || !isEffectivelyVisible(layer, layers)) return false;
  if (layer.type !== 'group') return true;
  return groupHasEffectivelyVisibleContent(layer, layers);
}

/** Groups `clipToBelow` siblings with their base layer so a frame and its clipped photo appear together as one step. */
function groupClippedSteps(
  entries: readonly Layer[],
  idsFor: (layer: Layer) => Iterable<string>,
): readonly ReadonlySet<string>[] {
  const grouped: { readonly parentId: string | null; readonly ids: Set<string> }[] = [];
  for (const layer of entries) {
    const ids = idsFor(layer);
    const prev = grouped[grouped.length - 1];
    if (layer.clipToBelow && prev && prev.parentId === layer.parentId) {
      for (const id of ids) prev.ids.add(id);
    } else {
      grouped.push({ parentId: layer.parentId, ids: new Set(ids) });
    }
  }
  return grouped.map((step) => step.ids);
}

/**
 * Cumulative bottom-to-top document stages for "Built up". Returns an empty
 * array when there are fewer than two effectively visible build steps.
 */
export function buildLayerStageDocuments(document: Document): readonly Document[] {
  const layers = validLayerMap(document);
  const topVisible = document.layers.filter((layer) => layer.parentId === null && isVisibleContributor(layer, layers));

  let stepLayerIds: readonly ReadonlySet<string>[];
  if (topVisible.length >= 2) {
    const grouped = groupClippedSteps(topVisible, (layer) => getLayerAndDescendantIds(document, layer.id));
    if (grouped.length < 2) return [];
    stepLayerIds = grouped;
  } else if (topVisible.length === 1 && topVisible[0]!.type === 'group') {
    const groupId = topVisible[0]!.id;
    const descendants = getLayerAndDescendantIds(document, groupId);
    const leaves = document.layers.filter(
      (layer) =>
        layer.id !== groupId
        && descendants.has(layer.id)
        && layer.type !== 'group'
        && layers.get(layer.id) === layer
        && isEffectivelyVisible(layer, layers),
    );
    const grouped = groupClippedSteps(leaves, (leaf) => {
      const set = new Set<string>([leaf.id]);
      let parentId = leaf.parentId;
      while (parentId) {
        set.add(parentId);
        parentId = layers.get(parentId)?.parentId ?? null;
      }
      return set;
    });
    if (grouped.length < 2) return [];
    stepLayerIds = grouped;
  } else {
    return [];
  }

  // Subsample evenly if a document has more than MAX_BUILT_UP_STAGES layers,
  // always keeping the first layer alone and the final full document.
  const total = stepLayerIds.length;
  const stageIndices: number[] = [];
  if (total <= MAX_BUILT_UP_STAGES) {
    for (let i = 0; i < total; i += 1) stageIndices.push(i);
  } else {
    for (let s = 0; s < MAX_BUILT_UP_STAGES; s += 1) {
      const idx = Math.round((s * (total - 1)) / (MAX_BUILT_UP_STAGES - 1));
      if (stageIndices[stageIndices.length - 1] !== idx) stageIndices.push(idx);
    }
  }

  return stageIndices.map((lastIdx) => {
    const shown = new Set<string>();
    for (let i = 0; i <= lastIdx; i += 1) {
      for (const id of stepLayerIds[i]!) shown.add(id);
    }
    return {
      ...document,
      selection: null,
      layers: document.layers.map((layer) => (
        layer.visible && !shown.has(layer.id) ? { ...layer, visible: false } : layer
      )),
    };
  });
}

/**
 * Whether the bottom visible stage of a multi-layer document is a real photo (not a collage or solid fill backdrop)
 * that makes sense as a "Before" frame when no opened file or effect comparison exists.
 */
function hasMeaningfulBottomBefore(doc: Document, stageDocs: readonly Document[]): boolean {
  if (stageDocs.length < 2 || photoLayoutIn(doc) !== null) return false;
  const firstStage = stageDocs[0];
  if (!firstStage) return false;
  return firstStage.layers.some((layer) => layer.visible && layer.type === 'raster' && !layer.vector && !layer.text);
}

/** Whether "Before and after" has a genuine before state for this document. */
export function canCompareBeforeAfter(doc: Document): boolean {
  if (effectComparisonSummary(doc).available) return true;
  return hasMeaningfulBottomBefore(doc, buildLayerStageDocuments(doc));
}

/** A copy of `document` with live effects, layer styles, and adjustment layers switched off. */
export function effectsBypassedDocument(document: Document): Document {
  return {
    ...document,
    selection: null,
    layers: document.layers.map((layer) => {
      if (layer.type === 'adjustment') {
        return { ...layer, visible: false };
      }
      const hasEffects = layer.effects.some((effect) => effect.enabled);
      const hasStyles = layer.styles.some((style) => style.enabled);
      if (!hasEffects && !hasStyles) return layer;
      return {
        ...layer,
        effects: layer.effects.map((effect) => (effect.enabled ? { ...effect, enabled: false } : effect)),
        styles: layer.styles.map((style) => (style.enabled ? { ...style, enabled: false } : style)),
      };
    }),
  };
}

export function sampleToRgbaFrame(sample: ReadbackPixels): RgbaFrame {
  const data = sample.data instanceof Uint8ClampedArray
    ? sample.data
    : new Uint8ClampedArray(sample.data.buffer, sample.data.byteOffset, sample.data.byteLength);
  return { width: sample.width, height: sample.height, data };
}

export async function readSample(
  compositor: Compositor,
  document: Document,
  maxEdge: number,
  signal: AbortSignal,
): Promise<ReadbackPixels | null> {
  for (let attempt = 0; attempt < READ_TRIES && !signal.aborted; attempt += 1) {
    const sample = await compositor.captureCompositeSampleAsync(document, maxEdge, signal, undefined, true);
    if (sample) return sample;
  }
  return null;
}

/**
 * Draws an opened-photo or chosen-before picture into `(targetW, targetH)` using
 * the same crop/turn/resize mapping and progressive halving as `OpenedPhotoBefore.tsx`,
 * leaving the canvas transparent so linear-light flattening runs inside `frameRenderer.ts`.
 */
async function renderPlacedPicture(
  picture: OpenedPhotoPicture,
  pictureW: number,
  pictureH: number,
  fromSize: { readonly w: number; readonly h: number },
  docSize: { readonly w: number; readonly h: number },
  appliedCommands: readonly Command[],
  targetW: number,
  targetH: number,
  signal: AbortSignal,
): Promise<RgbaFrame | null> {
  const place = openedPhotoPlacement(fromSize, docSize, appliedCommands);
  const scaleX = targetW / Math.max(1, docSize.w);
  const scaleY = targetH / Math.max(1, docSize.h);
  const toTarget = (x: number, y: number) => {
    const pt = place({ x, y });
    return { x: pt.x * scaleX, y: pt.y * scaleY };
  };

  const origin = toTarget(0, 0);
  const right = toTarget(fromSize.w, 0);
  const down = toTarget(0, fromSize.h);

  const drawScaleX = Math.hypot(right.x - origin.x, right.y - origin.y) / Math.max(1, pictureW);
  const drawScaleY = Math.hypot(down.x - origin.x, down.y - origin.y) / Math.max(1, pictureH);
  const drawScale = Math.min(drawScaleX, drawScaleY);

  let shrunk: OpenedPhotoPicture = picture;
  let exactResized: ImageBitmap | null = null;
  try {
    if (drawScale <= 0.5) {
      shrunk = await shrinkPictureAsync(picture, drawScale, signal);
      if (signal.aborted) return null;
    }

    const isIdentityFill = Math.abs(origin.x) < 0.5
      && Math.abs(origin.y) < 0.5
      && Math.abs(right.x - targetW) < 0.5
      && Math.abs(right.y) < 0.5
      && Math.abs(down.x) < 0.5
      && Math.abs(down.y - targetH) < 0.5;

    // When no crop/turn/padding moved the photo, finish the resize off-thread via
    // createImageBitmap so the main thread only blits 1:1 pixels with zero resample stall.
    if (
      isIdentityFill
      && typeof createImageBitmap === 'function'
      && (shrunk.width !== targetW || shrunk.height !== targetH)
    ) {
      try {
        exactResized = await createImageBitmap(shrunk, {
          resizeWidth: targetW,
          resizeHeight: targetH,
          resizeQuality: 'high',
        });
        if (signal.aborted) return null;
      } catch {
        exactResized = null;
      }
    }

    const canvas = new OffscreenCanvas(targetW, targetH);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    try {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (exactResized) {
        ctx.drawImage(exactResized, 0, 0);
      } else {
        ctx.setTransform(
          (right.x - origin.x) / Math.max(1, pictureW),
          (right.y - origin.y) / Math.max(1, pictureW),
          (down.x - origin.x) / Math.max(1, pictureH),
          (down.y - origin.y) / Math.max(1, pictureH),
          origin.x,
          origin.y,
        );
        ctx.drawImage(shrunk, 0, 0, pictureW, pictureH);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }

      const imageData = ctx.getImageData(0, 0, targetW, targetH);
      return { width: targetW, height: targetH, data: imageData.data };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    if (exactResized) exactResized.close();
    if (shrunk !== picture) releasePictureSurface(shrunk);
  }
}

export async function captureBeforeFrame(
  compositor: Compositor,
  doc: Document,
  undoStack: readonly Command[],
  targetW: number,
  targetH: number,
  maxEdge: number,
  stageDocs: readonly Document[],
  signal: AbortSignal,
): Promise<RgbaFrame | null> {
  const chosen = chosenBeforeOf(doc.id);
  if (chosen) {
    const since = chosenBeforeCommands(chosen, undoStack);
    const placed = await renderPlacedPicture(
      chosen.picture,
      chosen.picture.width,
      chosen.picture.height,
      { w: chosen.width, h: chosen.height },
      { w: doc.width, h: doc.height },
      since,
      targetW,
      targetH,
      signal,
    );
    if (placed) return placed;
  }

  const opened = openedPhotoOf(doc.id);
  if (opened && opened.revision !== doc.revision) {
    const held = acquireOpenedPhotoPicture(opened);
    try {
      const drawable = await held.picture;
      if (signal.aborted) return null;
      const placed = await renderPlacedPicture(
        drawable,
        drawable.width,
        drawable.height,
        { w: opened.width, h: opened.height },
        { w: doc.width, h: doc.height },
        undoStack,
        targetW,
        targetH,
        signal,
      );
      if (placed) return placed;
    } catch {
      if (signal.aborted) return null;
      held.forget();
      // Fall through to effects-bypassed composite if the original file can no longer be read.
    } finally {
      held.release();
    }
  }

  const comparison = effectComparisonSummary(doc);
  if (comparison.totalCount > 0) {
    const bypassed = await readSample(compositor, effectsBypassedDocument(doc), maxEdge, signal);
    if (bypassed && !signal.aborted) return sampleToRgbaFrame(bypassed);
  }

  // Multi-layer document with no opened file or effect stack: bottom raster photo serves as Before (never a solid fill or collage backdrop).
  if (hasMeaningfulBottomBefore(doc, stageDocs)) {
    const bottom = await readSample(compositor, effectsBypassedDocument(stageDocs[0]!), maxEdge, signal);
    if (bottom && !signal.aborted) return sampleToRgbaFrame(bottom);
  }

  return null;
}

/**
 * Captures the read-only straight-RGBA sources needed for preview or export
 * without mutating editor state, touching History, or blocking on flattening.
 * Pass `existing` to fill in `before` or `stages` lazily while reusing `after`.
 */
export async function captureMovingPictureSources(params: {
  readonly compositor: Compositor;
  readonly document: Document;
  readonly undoStack: readonly Command[];
  readonly maxEdge: number;
  readonly includeStages: boolean;
  readonly includeBefore: boolean;
  readonly existing?: CapturedMovingPictureSources | null;
  readonly signal: AbortSignal;
}): Promise<CapturedMovingPictureSources | null> {
  const { compositor, document: doc, undoStack, maxEdge, includeStages, includeBefore, existing, signal } = params;
  if (maxEdge > 1024) {
    await awaitPendingFullResolutionUpgrade(doc.id);
    if (signal.aborted) return null;
  }

  const canReuseExisting = existing !== undefined
    && existing !== null
    && existing.sourceLongEdge >= maxEdge - 2;
  // Every picture has to be as large as `after`, or it is drawn too small beside it. A reused one may be larger than asked.
  const readEdge = canReuseExisting ? existing.sourceLongEdge : maxEdge;

  let after: RgbaFrame;
  let autoFocus: FocalPoint;
  if (canReuseExisting) {
    after = existing.after;
    autoFocus = existing.autoFocus;
  } else {
    const afterSample = await readSample(compositor, doc, maxEdge, signal);
    if (!afterSample || signal.aborted) return null;
    // Detect subject focus on the UNFLATTENED sample so transparent cut-outs use their silhouette alpha.
    autoFocus = detectMainSubjectFocus(afterSample);
    after = sampleToRgbaFrame(afterSample);
  }

  const stageDocs = buildLayerStageDocuments(doc);
  const hasBuiltUp = stageDocs.length >= 2;
  const comparison = effectComparisonSummary(doc);
  const hasBefore = comparison.available || hasMeaningfulBottomBefore(doc, stageDocs);

  const before = includeBefore && hasBefore
    ? (canReuseExisting && existing.before
        ? existing.before
        : await captureBeforeFrame(compositor, doc, undoStack, after.width, after.height, readEdge, stageDocs, signal))
    : (canReuseExisting ? existing.before : null);
  if (signal.aborted) return null;

  let stages: readonly RgbaFrame[] = canReuseExisting ? existing.stages : [];
  if (includeStages && hasBuiltUp && stages.length < 2) {
    const capturedStages: RgbaFrame[] = [];
    for (let i = 0; i < stageDocs.length; i += 1) {
      if (signal.aborted) return null;
      if (i === stageDocs.length - 1) {
        capturedStages.push(after);
        continue;
      }
      const stageSample = await readSample(compositor, stageDocs[i]!, readEdge, signal);
      if (!stageSample || signal.aborted) return null;
      capturedStages.push(sampleToRgbaFrame(stageSample));
    }
    stages = capturedStages;
  }

  return {
    after,
    before,
    stages,
    hasBefore: hasBefore && (!includeBefore || before !== null),
    hasBuiltUp,
    stageCount: stageDocs.length,
    autoFocus,
    sourceLongEdge: Math.max(after.width, after.height),
  };
}
