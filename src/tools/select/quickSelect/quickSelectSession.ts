import { sourceSelectionToDocumentOwned } from '@/lib/layer/layerTransform';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { buildSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { scaleLayerGeometryForPreview } from '@/tools/select/wandReducedPreview';

import { buildQuickSelectMap, QuickSelectStroke, refineQuickSelectMask, type QuickSelectMap, type QuickSelectPixels } from './quickSelectKernel';
import type { QuickSelectPoint, QuickSelectReply, QuickSelectRequest, QuickSelectTarget } from './quickSelectProtocol';

const PREVIEW_LONG_SIDE = 1024;

export interface QuickSelectAnswer { readonly reply: QuickSelectReply; readonly transfer: ArrayBuffer[] }

/** Keeps one photo's pixels and working map, and the stroke in progress on them. */
export function createQuickSelectSession(): (request: QuickSelectRequest) => QuickSelectAnswer {
  let source: { readonly key: string; readonly pixels: QuickSelectPixels; readonly map: QuickSelectMap } | null = null;
  let live: { readonly id: number; readonly stroke: QuickSelectStroke; last: QuickSelectPoint | null } | null = null;
  const only = (reply: QuickSelectReply): QuickSelectAnswer => ({ reply, transfer: [] });

  return (request) => {
    if (request.kind === 'source') {
      live = null;
      source = null;
      const { key, width, height } = request;
      if (width <= 0 || height <= 0 || request.pixels.byteLength !== width * height * 4) return only({ kind: 'failed' });
      const pixels = { width, height, data: new Uint8Array(request.pixels) };
      source = { key, pixels, map: buildQuickSelectMap(pixels) };
      return only({ kind: 'ready' });
    }
    if (source?.key !== request.key) return only({ kind: 'failed' });
    if (request.kind === 'grow') {
      if (live?.id !== request.stroke) live = { id: request.stroke, stroke: new QuickSelectStroke(source.map), last: null };
      // Close enough that the rings overlap, and never finer than the map can tell apart.
      const spacing = Math.max(source.map.cell, request.radius / 3);
      for (const point of request.points) {
        const from = live.last;
        const steps = from ? Math.floor(Math.hypot(point.x - from.x, point.y - from.y) / spacing) : 1;
        if (steps === 0) continue;
        for (let step = 1; step <= steps; step += 1) {
          const along = from ? step / steps : 1;
          live.stroke.dab(from ? from.x + (point.x - from.x) * along : point.x, from ? from.y + (point.y - from.y) * along : point.y, request.radius);
        }
        live.last = point;
      }
      const preview = previewSelection(source.map, live.stroke, request.target);
      const mask = ownedBuffer(preview.data);
      return { reply: { kind: 'preview', width: preview.width, height: preview.height, mask }, transfer: [mask] };
    }
    if (live?.id !== request.stroke) return only({ kind: 'failed' });
    const cells = live.stroke.mask(true);
    live = null;
    const { width, height } = source.pixels;
    const refined = createSelectionFromNormalizedMask(width, height, refineQuickSelectMask(source.map, source.pixels, cells.data, cells.bounds));
    const { layer, documentWidth, documentHeight } = request.target;
    const selection = layer ? sourceSelectionToDocumentOwned(refined, layer, { width: documentWidth, height: documentHeight }) : refined;
    const summary = buildSelectionBlockSummary(selection.width, selection.height, selection.data, selection.bounds);
    const mask = ownedBuffer(selection.data), states = summary.states.buffer as ArrayBuffer;
    return {
      reply: { kind: 'mask', mask, bounds: selection.bounds, blocks: { cols: summary.cols, rows: summary.rows, states } },
      transfer: [mask, states],
    };
  };
}

function ownedBuffer(data: Float32Array): ArrayBuffer {
  return (data.byteLength === data.buffer.byteLength ? data.buffer : data.slice().buffer) as ArrayBuffer;
}

function previewSelection(map: QuickSelectMap, stroke: QuickSelectStroke, { layer, documentWidth, documentHeight }: QuickSelectTarget): Selection {
  const cells = stroke.mask();
  const selection = createSelectionFromNormalizedMask(map.width, map.height, Float32Array.from(cells.data), 0, cells.bounds);
  if (!layer) return selection;
  const scale = Math.min(1, PREVIEW_LONG_SIDE / Math.max(documentWidth, documentHeight));
  const width = Math.max(1, Math.round(documentWidth * scale)), height = Math.max(1, Math.round(documentHeight * scale));
  return sourceSelectionToDocumentOwned(
    selection,
    scaleLayerGeometryForPreview(layer, width / documentWidth, height / documentHeight, map.width, map.height),
    { width, height },
  );
}
