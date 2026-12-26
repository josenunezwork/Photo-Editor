import type { Compositor } from '@/engine/Compositor';
import { leastCableScore, USUAL_CABLE_CERTAINTY } from '@/lib/cables/cableCertainty';
import type { CableFind, CablePoint } from '@/lib/cables/findCables';
import { prepareSourceToDocumentPoint, tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import type { Document as EditorDocument } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { openFindCables } from '@/ui/canvas/findSpecksState';
import { selectionValue } from '@/ui/canvas/pixelOps/coverage';
import { chooseFindOverlayTarget, layerPixelsAreEmpty, readLayerPixelsSrgb } from '@/ui/canvas/pixelOps/findOverlayLayer';
import { searchForCables } from './cableWorkerHost';

const cables = (n: number) => (n === 1 ? '1 cable' : `${n.toLocaleString('en-US')} cables`);

export const FIND_CABLES_COPY = {
  history: 'Remove cables and wires', looking: 'Looking for cables and wires…', removing: 'Removing…', found: cables,
  leftOut: (n: number) => `${n.toLocaleString('en-US')} left out`,
  none: (sel: boolean) => (sel ? 'No cables found in the selection' : 'No cables found — drag along one to add it'),
  slider: 'How sure', sure: 'Sure', more: 'More', remove: 'Remove', cancel: 'Cancel',
  sliderTooltip: 'Sure keeps only the plainest cables. More includes fainter lines too, and may pick up other thin edges.',
  instructions: 'Cables and wires found on the photo. Click a line to leave it out, drag along a missed one to add it, Arrow keys step between lines, Delete leaves one out, Enter removes the rest, Escape closes.',
  leave: 'Click to leave out', take: 'Click to remove too',
  at: (i: number, n: number, kept: boolean) => `Cable ${i.toString()} of ${n.toString()}, ${kept ? 'will be removed' : 'left out'}`,
  done: (n: number) => `Removed ${cables(n)}`,
  hidden: 'This layer is hidden. Show it to look for cables and wires.',
  empty: 'This layer is empty. Select the photo’s layer to look for cables and wires.',
  busy: 'Finish the current edit first, then look for cables and wires.',
  unreadable: 'The photo could not be read. Try again.',
  failed: 'Looking for cables and wires did not finish. Your photo is unchanged. Try again.',
  changed: 'The photo changed, so nothing was removed. Look for cables and wires again.',
  notRemoved: 'The cables could not be removed. Your photo is unchanged. Try again.',
  outsideSelection: 'Draw inside the selection, or clear the selection first.',
} as const;

export function cableSvgPath(points: readonly CablePoint[], layer: Layer): string {
  if (points.length < 2) return '';
  const toDoc = prepareSourceToDocumentPoint(layer), at = { x: 0, y: 0 }, parts: string[] = [];
  for (const pt of points) if (toDoc(pt.x, pt.y, at)) parts.push(`${at.x.toFixed(2)} ${at.y.toFixed(2)}`);
  return parts.length >= 2 ? `M${parts.join('L')}` : '';
}

export function cableAt(finds: readonly CableFind[], point: Point, layer: Layer, zoom: number): number {
  const at = tryDocumentToSourcePoint(layer, point);
  if (!at) return -1;
  const baseReach = 9 * (layerSourceSize(layer).w / Math.max(1, layer.size.w) / Math.max(0.05, zoom));
  let nearest = -1, best = Infinity;
  finds.forEach((find, index) => {
    let minD = Infinity;
    for (let i = 1; i < find.points.length; i += 1) {
      const a = find.points[i - 1]!, b = find.points[i]!, dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / l2)) : 0;
      minD = Math.min(minD, Math.hypot(at.x - (a.x + dx * t), at.y - (a.y + dy * t)));
    }
    if (minD <= Math.max(baseReach, find.width * 0.65 + 4) && minD < best) { best = minD; nearest = index; }
  });
  return nearest;
}

export function strokeTouchesSelection(points: readonly CablePoint[], layer: Layer, selection: Selection | null): boolean {
  if (!selection?.bounds) return true;
  const toDoc = prepareSourceToDocumentPoint(layer), at = { x: 0, y: 0 };
  return points.some((pt) => toDoc(pt.x, pt.y, at) && selectionValue(selection, at.x, at.y) >= 0.5);
}

export function filterVisibleCables(finds: readonly CableFind[], compositor: Compositor, layer: Layer, document: EditorDocument): readonly CableFind[] {
  const toDoc = prepareSourceToDocumentPoint(layer), at = { x: 0, y: 0 }, sel = document.selection ?? null;
  const inReach = finds.filter((f) => f.points.filter((pt) => toDoc(pt.x, pt.y, at) && at.x >= 0 && at.y >= 0 && at.x < document.width && at.y < document.height && selectionValue(sel, at.x, at.y) >= 0.5).length >= Math.max(2, Math.floor(f.points.length * 0.25)));
  const sample = layer.hasMask && layer.maskEnabled ? compositor.captureEffectiveMaskSample(layer, 1024) : null;
  if (!sample) return inReach;
  const { w, h } = layerSourceSize(layer);
  return inReach.filter((f) => f.points.filter((pt) => sample.data[(Math.min(sample.height - 1, Math.max(0, Math.floor((pt.y / h) * sample.height))) * sample.width + Math.min(sample.width - 1, Math.max(0, Math.floor((pt.x / w) * sample.width)))) * 4]! >= 128).length >= Math.max(2, Math.floor(f.points.length * 0.25)));
}

export const cableMidpoint = (find: CableFind): CablePoint => find.points[find.points.length >> 1] ?? find.points[0] ?? { x: 0, y: 0 };

export async function probeAndOpenFindCables(compositor: Compositor | null, editIsActive: () => boolean, signal: AbortSignal): Promise<{ readonly count: number } | null> {
  if (!compositor || signal.aborted) return null;
  const target = chooseFindOverlayTarget(editIsActive, FIND_CABLES_COPY);
  if (typeof target === 'string') return null;
  const { document, layer } = target, pixels = await readLayerPixelsSrgb(compositor, layer, signal);
  if (!pixels || signal.aborted || layerPixelsAreEmpty(pixels)) return null;
  const { w, h } = layerSourceSize(layer), search = await searchForCables(w, h, pixels.buffer, signal);
  if (!search || signal.aborted || useEditorStore.getState().document !== document || editIsActive()) return null;
  const visible = filterVisibleCables(search.finds, compositor, layer, document).filter((f) => f.score >= leastCableScore(USUAL_CABLE_CERTAINTY));
  if (visible.length === 0) return { count: 0 };
  openFindCables({ documentId: document.id, layerId: layer.id, search });
  return { count: visible.length };
}
