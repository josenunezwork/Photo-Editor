import type { Compositor } from '@/engine/Compositor';
import { pixelRecords } from '@/lib/document/layerPixelRecord';
import type { RgbaFrame } from '@/lib/movingPicture/frameRenderer';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { historyCommandDocumentSnapshots } from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { PaintedStepSpill } from '@/ui/canvas/pixelOps/regionTileHistory';

import { readSample, sampleToRgbaFrame } from './movingPictureSources';

const MAX_STATES = 16;

/** The photo as it was before the first step in History. */
export const HISTORY_START = -1;

const paintedStepOf = (command: Command): PaintedStepSpill | null => (
  command.spill && 'undoOnCopy' in command.spill ? command.spill as PaintedStepSpill : null
);

/**
 * The steps whose result may look different from the step before, oldest first, without the last
 * one: its result is the photo as it stands. A long session is thinned out evenly.
 */
export function historyStepIndices(undoStack: readonly Command[]): readonly number[] {
  const indices: number[] = [];
  undoStack.forEach((command, index) => {
    const step = historyCommandDocumentSnapshots(command);
    const looksTheSame = step && step.before.layers === step.after.layers
      && step.before.width === step.after.width && step.before.height === step.after.height;
    if (!looksTheSame) indices.push(index);
  });
  indices.pop();
  if (indices.length <= MAX_STATES) return indices;
  return Array.from({ length: MAX_STATES }, (_, i) => indices[Math.round((i * (indices.length - 1)) / (MAX_STATES - 1))]!);
}

/**
 * Whether the layers' pixels, as they are now, also belong to the document before this step.
 * A flip, a turn, a merge or a flattened effect writes new pixels under the same layer.
 */
export function keepsLayerPixels(command: Command, before: Document, after: Document): boolean {
  const laidAnew = pixelRecords.get(after.id)?.steps.some((step) => step.command.deref() === command);
  if (laidAnew || command.rasterizedAdjustments?.length) return false;
  const later = new Map(after.layers.map((layer) => [layer.id, layer]));
  return before.layers.every((layer) => {
    if (layer.type !== 'raster') return true;
    const next = later.get(layer.id);
    return next !== undefined && next.type === 'raster' && (!layer.hasMask || next.hasMask)
      && next.sourceSize.w === layer.sourceSize.w && next.sourceSize.h === layer.sourceSize.h;
  });
}

/**
 * Pictures of the photo after the wanted steps, taken by walking back from the present. Painted
 * strokes are undone on a copy of their layer; the photo, its History and the canvas stay as they
 * are. The walk ends at a step that cannot be undone that way, so older states are missing from
 * the result rather than wrong; `HISTORY_START` is then the oldest state that was reached.
 */
export async function captureHistoryStates(params: {
  readonly compositor: Compositor;
  readonly document: Document;
  readonly undoStack: readonly Command[];
  readonly wanted: readonly number[];
  readonly maxEdge: number;
  readonly align: (frame: RgbaFrame, from: Document, laterCommands: readonly Command[]) => RgbaFrame;
  readonly signal: AbortSignal;
}): Promise<ReadonlyMap<number, RgbaFrame> | null> {
  const { align, compositor, document, maxEdge, signal, undoStack, wanted } = params;
  const states = new Map<number, RgbaFrame>();
  const missing = new Set(wanted);
  const copies = new Map<string, string>();
  let current = document;

  const take = async (index: number, laterFrom: number) => {
    // Fresh objects each time: the compositor would otherwise take an undone copy for the picture it has just drawn.
    const layers = current.layers.map((layer) => (copies.has(layer.id) ? { ...layer, id: copies.get(layer.id)! } : layer));
    const sample = await readSample(compositor, { ...current, layers, selection: null }, maxEdge, signal);
    if (sample) states.set(index, align(sampleToRgbaFrame(sample), current, undoStack.slice(laterFrom)));
    missing.delete(index);
  };

  const copyOf = (layerId: string): string => {
    const known = copies.get(layerId);
    if (known) return known;
    const copyId = createId('film-copy');
    copies.set(layerId, copyId);
    const hasMask = current.layers.some((layer) => layer.id === layerId && layer.type === 'raster' && layer.hasMask);
    const maskId = hasMask ? createId('film-mask') : undefined;
    try {
      if (maskId) compositor.copyMaskTexture(layerId, maskId);
      compositor.replaceLayerTexture(layerId, copyId, maskId);
    } finally {
      if (maskId) compositor.disposeBackupResource(maskId);
    }
    return copyId;
  };

  const stepBack = async (command: Command): Promise<Document | null> => {
    const painted = paintedStepOf(command);
    if (painted) {
      // A stroke on a mask stays: it joins the step that made the mask.
      if (painted.target.kind === 'mask') return current;
      const wasOnDisk = painted.needsHydration();
      try {
        if (wasOnDisk && !(await painted.hydrate())) return null;
        painted.undoOnCopy(copyOf(painted.target.layerId), compositor);
      } catch {
        return null;
      } finally {
        if (wasOnDisk) void painted.beginSpill();
      }
      await new Promise((resolve) => setTimeout(resolve));
      return current;
    }
    const step = historyCommandDocumentSnapshots(command);
    return step && keepsLayerPixels(command, step.before, step.after) ? step.before : null;
  };

  try {
    for (let index = undoStack.length - 1; missing.size > 0; index -= 1) {
      if (signal.aborted) return null;
      if (missing.has(index)) await take(index, index + 1);
      if (index === HISTORY_START || missing.size === 0) break;
      const earlier = await stepBack(undoStack[index]!);
      if (!earlier) {
        if (missing.has(HISTORY_START)) await take(HISTORY_START, index + 1);
        break;
      }
      current = earlier;
    }
    return signal.aborted ? null : states;
  } finally {
    for (const copyId of copies.values()) compositor.disposeLayerResource(copyId);
  }
}
