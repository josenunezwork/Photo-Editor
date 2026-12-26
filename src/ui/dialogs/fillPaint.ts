import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { hexToRgba } from '@/lib/color/color';
import { maskGeometry } from '@/lib/layer/maskProperties';
import type { Document } from '@/model/Document';
import { activeLayerOf, createId, layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import { flushPendingRasterCommit, useEditorStore, type LayerResourceBridge as ResourceBridge } from '@/state/editorStore';
import { paintAsOnLayer, paintPastTransparencyLock } from '@/state/transparencyLock';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { copyDrawableTarget, drawablePaintColor, redoFromCopy, restoreDrawableTarget } from '@/ui/canvas/hooks/useDrawableTarget';
import {
  applySelectionEdit, createCompatibleRegionTileDiffCommandParts, fullLayerHistoryBytes, planRegionTileHistoryFromRects, regionTileRects,
} from '@/ui/canvas/lazyCanvasEditing';
import { eraseCoverageForTarget, type DrawableTarget, type SelectionEditCoverage } from '@/ui/canvas/pixelOps/coverage';

export type FillWith = 'background' | 'black' | 'color' | 'content-aware' | 'foreground' | 'gray' | 'white';
export type FillBlend = 'multiply' | 'normal' | 'screen';

export interface FillPaint {
  readonly blend: FillBlend;
  /** `#rrggbb` */
  readonly color: string;
  /** 0 to 100 */
  readonly opacity: number;
  readonly preserveTransparency: boolean;
}

type PreviewPort = CanvasActions['previewTransientDocument'] | undefined;
const NO_WORDS = { announceCleared: '', announceShown: '', previewAtViewport: true, visualLabel: '' } as const;
/** A blended fill hands its coverage over four bytes a pixel, so it goes in bands of this many pixels. */
const BAND_PIXELS = 2_000_000;

/** The layer or mask a fill changes, and the part of it that is selected; null when the selection misses it. */
export function fillTarget(): { coverage: SelectionEditCoverage | null; target: DrawableTarget } | null {
  const { activeEditTarget, document } = useEditorStore.getState();
  const layer = activeLayerOf(document);
  if (!document || !layer) return null;
  const kind = activeEditTarget?.layerId === layer.id && activeEditTarget.kind === 'mask' && layer.hasMask ? 'mask' : 'layer';
  const drawable = kind === 'mask' ? maskGeometry(layer) : layer;
  const { h: height, w: width } = layerSourceSize(layer);
  const target: DrawableTarget = { height, kind, layer: drawable, offset: drawable.offset, width };
  return { coverage: eraseCoverageForTarget(target, document.selection), target };
}

/** How opaque each pixel of the layer is, 0 to 1, row by row from the top. */
export async function readFillAlpha(layer: Layer, signal: AbortSignal): Promise<Float32Array | null> {
  const read = await useEditorStore.getState().resourceBridge?.readLayerSelectionPixelsAsync?.(layer, true, signal);
  if (!read) return null;
  const alpha = new Float32Array(read.width * read.height);
  const packed = read.packedAlpha ? new DataView(read.data.buffer, read.data.byteOffset, read.data.byteLength) : null;
  for (let index = 0; index < alpha.length; index += 1) {
    alpha[index] = packed ? Math.min(1, Math.max(0, packed.getFloat32(index * 4, true))) : read.data[index * 4 + 3]! / 255;
  }
  return alpha;
}

interface FillStrength {
  readonly paint: Uint8Array | null;
  /** What to take off again so a see-through pixel ends as see-through as it was; null when there is none. */
  readonly trim: Uint8Array | null;
}

/** Selection strength times opacity. With `alpha` a pixel keeps its transparency: only its color moves toward the fill. */
function fillStrength({ bytes, rect }: SelectionEditCoverage, opacity: number, alpha: Float32Array | null, width: number): FillStrength {
  if (opacity >= 1 && !alpha) return { paint: bytes, trim: null };
  const paint = new Uint8Array(rect.w * rect.h);
  const trim = alpha ? new Uint8Array(paint.length) : null;
  let trims = false;
  for (let index = 0; index < paint.length; index += 1) {
    const strength = (bytes ? bytes[index]! / 255 : 1) * opacity;
    if (!alpha || !trim) { paint[index] = Math.round(strength * 255); continue; }
    const own = alpha[(rect.y + Math.floor(index / rect.w)) * width + rect.x + (index % rect.w)] ?? 0;
    if (own <= 0 || strength <= 0) continue;
    // Painting over a see-through pixel weighs the fill more, so it takes less paint for the same share of the color.
    const share = Math.round((255 * own * strength) / (1 - strength + own * strength)) / 255;
    paint[index] = Math.round(share * 255);
    const covered = share + own * (1 - share);
    trim[index] = covered > 0 ? Math.round((1 - own / covered) * 255) : 0;
    trims ||= trim[index]! > 0;
  }
  return { paint, trim: trims ? trim : null };
}

/** Paints the fill into `id`, starting from the pixels kept under `from`. */
function paintFillNow(
  bridge: ResourceBridge, id: string, from: string, target: DrawableTarget, coverage: SelectionEditCoverage, fill: FillPaint, alpha: Float32Array | null,
): boolean {
  const { height, kind, width } = target;
  const { rect } = coverage;
  const color = drawablePaintColor(target, hexToRgba(fill.color));
  const { paint, trim } = fillStrength(coverage, fill.opacity / 100, alpha, width);
  if (fill.blend === 'normal') {
    if (!bridge.applySelectionCoverage?.(id, kind, from, width, height, rect, paint, color, false)) return false;
  } else {
    const rows = Math.max(1, Math.floor(BAND_PIXELS / rect.w));
    for (let y = 0; y < rect.h; y += rows) {
      const band = { h: Math.min(rows, rect.h - y), w: rect.w, x: rect.x, y: rect.y + y };
      const bytes = new Uint8Array(band.w * band.h * 4).fill(255);
      if (paint) for (let index = 0; index < band.w * band.h; index += 1) bytes.fill(paint[y * rect.w + index]!, index * 4, index * 4 + 3);
      bridge.applyCoverageRegion(id, kind, from, width, height, band, bytes, color, 1, false, fill.blend);
    }
  }
  if (!trim) return true;
  const painted = createId('fill-painted');
  bridge.copyLayer(id, painted);
  try {
    return bridge.applySelectionCoverage?.(id, kind, painted, width, height, rect, trim, [0, 0, 0, 0], true) ?? false;
  } finally {
    bridge.disposeBackup(painted);
  }
}

/**
 * A fill that keeps transparency works it out itself, to the last soft edge; any other is held by the layer's lock. The
 * dialog may hand over an `alpha` it read before Preserve transparency was switched off again: that one keeps nothing.
 */
const paintFill = (...[bridge, id, from, target, coverage, fill, alpha]: Parameters<typeof paintFillNow>): boolean => {
  const keeps = target.kind === 'layer' && fill.preserveTransparency ? alpha : null;
  const paint = () => paintFillNow(bridge, id, from, target, coverage, fill, keeps);
  return keeps ? paintPastTransparencyLock(paint) : paint();
};

export interface FillPreview {
  /** Shows the fill on the photo; false when the photo cannot show it now. */
  readonly show: (fill: FillPaint, alpha: Float32Array | null) => boolean;
  readonly dispose: () => void;
}

interface StandIn {
  readonly coverage: SelectionEditCoverage;
  readonly target: DrawableTarget;
  /** Paints into the copy `id` from the pixels kept under `from`, then shows it; false when the photo cannot show it now. */
  readonly show: (paint: (bridge: ResourceBridge, id: string, from: string) => boolean) => boolean;
  readonly dispose: () => void;
}

/**
 * The fill on the photo itself, at full size: a stand-in with its own copy of the pixels takes the layer's place in a
 * transient document, so nothing reaches the document, History or a file.
 */
function openStandIn(preview: PreviewPort): StandIn | null {
  const { document: source, resourceBridge: bridge } = useEditorStore.getState();
  const layer = activeLayerOf(source);
  const own = fillTarget();
  if (!preview || !source || !layer || !bridge || !own?.coverage) return null;
  const { coverage, target } = own;
  const ownerToken = createId('photo-action-preview');
  const standIn: Layer = { ...layer, id: createId('fill-stand-in') };
  const shown: Document = {
    ...source, activeLayerId: standIn.id, layers: source.layers.map((other) => (other.id === layer.id ? standIn : other)),
  };
  // A layer is painted from its own pixels; a mask has no id of its own, so it is painted from a copy.
  const maskCopy = target.kind === 'mask' ? createId('fill-mask') : null;
  let leaseToken: string | null = null;
  let ended = false;
  const dispose = () => {
    if (ended) return;
    ended = true;
    if (leaseToken) preview({ kind: 'clear', leaseToken, ownerToken });
    if (useEditorStore.getState().resourceBridge !== bridge) return;
    bridge.disposeLayer(standIn.id);
    if (maskCopy) bridge.disposeBackup(maskCopy);
  };
  try {
    bridge.duplicateLayer(layer.id, standIn);
    if (maskCopy) bridge.copyMask(layer.id, maskCopy);
  } catch (error) {
    dispose();
    if (error instanceof TextureRefusedError) return null;
    throw error;
  }
  return {
    coverage,
    dispose,
    target,
    show: (paint) => {
      if (ended || useEditorStore.getState().resourceBridge !== bridge) return false;
      try {
        if (!paintAsOnLayer(layer, () => paint(bridge, standIn.id, maskCopy ?? layer.id))) return false;
      } catch (error) {
        if (error instanceof TextureRefusedError) return false;
        throw error;
      }
      const result = preview({
        affectedEffectNodeIds: layer.effects.map((effect) => effect.id),
        kind: 'show',
        ownerToken,
        presentation: NO_WORDS,
        previewDocument: { ...shown },
        sourceDocument: source,
      });
      leaseToken = result.code === 'shown' ? result.leaseToken : null;
      return leaseToken !== null;
    },
  };
}

export function openFillPreview(preview: PreviewPort): FillPreview | null {
  const standIn = openStandIn(preview);
  return standIn && {
    dispose: standIn.dispose,
    show: (fill, alpha) => standIn.show((bridge, id, from) => paintFill(bridge, id, from, standIn.target, standIn.coverage, fill, alpha)),
  };
}

/** Fills the active layer or mask as one Undo step. `settled` runs when the step is in History, or was refused. */
export function commitFill(fill: FillPaint, alpha: Float32Array | null, label: string, settled: () => void): void {
  flushPendingRasterCommit();
  const own = fillTarget();
  const { assertDocumentMutationAuthority, commitCompletedResourceCommand, resourceBridge: bridge } = useEditorStore.getState();
  if (!own?.coverage || !bridge) { settled(); return; }
  const { coverage, target } = own;
  const { height, kind, layer: { id }, width } = target;
  const options = { consumesFreshCanvas: kind === 'layer' };

  if (fill.blend === 'normal' && !(kind === 'layer' && fill.preserveTransparency)) {
    const { paint } = fillStrength(coverage, fill.opacity / 100, null, width);
    applySelectionEdit({
      color: drawablePaintColor(target, hexToRgba(fill.color)), coverage: { bytes: paint, rect: coverage.rect }, erase: false, label,
      onApplied: () => undefined, onSettled: settled, options, target,
    });
    return;
  }

  assertDocumentMutationAuthority();
  const before = createId('fill-before');
  copyDrawableTarget(bridge, target, before);
  const restore = (from: string) => restoreDrawableTarget(useEditorStore.getState().resourceBridge, target, from);
  try {
    if (!paintFill(bridge, id, before, target, coverage, fill, alpha)) throw new Error('The fill could not be painted.');
  } catch (error) {
    restore(before);
    bridge.disposeBackup(before);
    settled();
    throw error;
  }
  const plan = planRegionTileHistoryFromRects(
    bridge.restoreDrawableTilesChecked && bridge.captureDrawableTiles ? {
      captureTiles: (from, rects) => bridge.captureDrawableTiles!(id, kind, from, rects, kind === 'layer' ? { preferHalfFloat: true } : undefined),
    } : null,
    before, id, regionTileRects(coverage.rect, width, height), width, height, kind,
  );
  if (plan.status === 'tiles') {
    const parts = createCompatibleRegionTileDiffCommandParts({ kind, layerId: id }, plan.diff, () => useEditorStore.getState().resourceBridge);
    commitCompletedResourceCommand(label, parts.redo, parts.undo, undefined, parts.memoryBytes, {
      ...options, disposeRetainedSnapshots: parts.dispose, spillController: parts.spill,
    });
  } else if (plan.status === 'unavailable') {
    const after = createId('fill-after');
    commitCompletedResourceCommand(label, redoFromCopy(() => copyDrawableTarget(bridge, target, after), () => restore(after)),
      () => restore(before), [after, before], fullLayerHistoryBytes(width, height), options);
    settled();
    return;
  }
  bridge.disposeBackup(before);
  settled();
}

interface SmallFill { readonly pixels: Uint8ClampedArray; readonly region: RectShape; readonly width: number; readonly height: number }

/** Lays a fill that was worked out on a small copy of the layer over the layer's own pixels: `region` of a copy `width` x `height`. */
function paintEnlarged(bridge: ResourceBridge, id: string, from: string, target: DrawableTarget, { bytes, rect }: SelectionEditCoverage, small: SmallFill): boolean {
  const { pixels, region } = small;
  const place = (at: number, size: number, own: number, start: number, length: number): number => (
    Math.min(length - 1, Math.max(0, ((at + 0.5) * own) / size - 0.5 - start))
  );
  const rows = Math.max(1, Math.floor(BAND_PIXELS / rect.w));
  for (let top = 0; top < rect.h; top += rows) {
    const band = { h: Math.min(rows, rect.h - top), w: rect.w, x: rect.x, y: rect.y + top };
    const patch = new Uint8Array(band.w * band.h * 4);
    for (let y = 0, p = 0; y < band.h; y += 1) {
      const v = place(band.y + y, target.height, small.height, region.y, region.h), row = Math.floor(v), down = v - row;
      const below = row + 1 < region.h ? region.w * 4 : 0;
      for (let x = 0; x < band.w; x += 1, p += 4) {
        const strength = bytes ? bytes[(top + y) * rect.w + x]! : 255;
        if (strength === 0) continue;
        const u = place(band.x + x, target.width, small.width, region.x, region.w), column = Math.floor(u), right = u - column;
        const q = (row * region.w + column) * 4, beside = column + 1 < region.w ? 4 : 0;
        for (let c = 0; c < 4; c += 1) {
          const above = pixels[q + c]! * (1 - right) + pixels[q + beside + c]! * right;
          patch[p + c] = Math.round(above * (1 - down) + (pixels[q + below + c]! * (1 - right) + pixels[q + below + beside + c]! * right) * down);
        }
        patch[p + 3] = Math.round((patch[p + 3]! * strength) / 255);
      }
    }
    if (!bridge.applyImageRegion?.(id, 'layer', from, target.width, target.height, band, patch, 1, false, 'srgb')) return false;
  }
  return true;
}

/**
 * What Content-Aware puts in the selection, worked out on a copy the size of the screen and shown on the photo; the rest
 * of the photo stays as sharp as it is. The reason it cannot be done, or null once it shows. `Apply` runs the full-size
 * fill.
 */
export async function previewContentAware(
  actions: Pick<CanvasActions, 'previewTransientDocument' | 'sampleActiveLayerPixels'>, edge: number, signal: AbortSignal,
): Promise<{ dispose: () => void } | { refusal: string } | null> {
  const { document } = useEditorStore.getState();
  const layer = activeLayerOf(document);
  if (!layer || !document?.selection) return null;
  const { createSelectionFillWorker, prepareSelectionFill, runSelectionFillWorker } = await import('@/ui/canvas/pixelOps/selectionFillWorkerFactory');
  if (signal.aborted) return null;
  let sampled: ReturnType<NonNullable<CanvasActions['sampleActiveLayerPixels']>> | undefined;
  try {
    sampled = actions.sampleActiveLayerPixels?.(edge);
  } catch (error) {
    if (error instanceof TextureRefusedError) return null;
    throw error;
  }
  if (!sampled) return null;
  const { data, height, width } = sampled.pixels;
  const prepared = prepareSelectionFill({ ...layer, sourceSize: { h: height, w: width } }, { data: new Uint8Array(data), height, width }, document.selection, 'texture');
  if ('skip' in prepared) return { refusal: prepared.skip.message };
  const outcome = await runSelectionFillWorker(createSelectionFillWorker, prepared, { signal });
  if (outcome.kind !== 'ok' || signal.aborted) return outcome.kind === 'failed' ? { refusal: outcome.reason } : null;
  const standIn = openStandIn(actions.previewTransientDocument);
  if (!standIn) return null;
  const small = { height, pixels: outcome.pixels, region: prepared.region, width };
  if (standIn.show((bridge, id, from) => paintEnlarged(bridge, id, from, standIn.target, standIn.coverage, small))) return standIn;
  standIn.dispose();
  return null;
}
