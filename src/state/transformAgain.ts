import {
  frameCenter, isTranslation, layerSetFrame, mapBetweenFrames, mapPoint, mappedAreaEffects, mappedLayer, mappedMaskLayer,
  type FrameCorners, type LayerSetMap, type LayerSetTarget,
} from '@/lib/layer/layerSetTransform';
import { layerHasLockedAncestry, layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { activeLayerOf, type Layer } from '@/model/Layer';

import { useEditorStore } from './editorStore';
import { commitLayerSetMap, liveLayerSetTarget } from './layerSetTransform';
import { normalizeLayerOperationIds } from './layerStateHelpers';
import { shapeLayerAtScale } from './sharpLayerScale';

/** A turn and size about the middle of the frame, and how far that middle went. */
interface Step { readonly a: number; readonly b: number; readonly c: number; readonly d: number; readonly dx: number; readonly dy: number }

let last: Step | null = null;
/** The frame the last step ended on, while its transform is still open: the next drag of it belongs to the same transform. */
let openFrame: FrameCorners | null = null;

useEditorStore.subscribe((state, previous) => {
  if (state.activeTool !== previous.activeTool || state.document?.id !== previous.document?.id) openFrame = null;
});

const near = (p: FrameCorners, q: FrameCorners) => p.every((corner, index) => Math.hypot(corner.x - q[index]!.x, corner.y - q[index]!.y) < 1e-3);

/** Called as each drag of a Free Transform is kept. Several drags of one open frame add up. A perspective has nothing to repeat. */
export function rememberTransform(from: FrameCorners, to: FrameCorners): void {
  const map = mapBetweenFrames(from, to);
  const corner = map && mapPoint(map, from[2]);
  if (!map || !corner || Math.hypot(corner.x - to[2].x, corner.y - to[2].y) > 1e-3) { last = null; openFrame = null; return; }
  const start = frameCenter(from), end = frameCenter(to);
  const step: Step = { a: map.a, b: map.b, c: map.c, d: map.d, dx: end.x - start.x, dy: end.y - start.y };
  const { activeTool } = useEditorStore.getState();
  last = last && openFrame && activeTool === 'transform' && near(openFrame, from) ? {
    a: step.a * last.a + step.c * last.b, b: step.b * last.a + step.d * last.b,
    c: step.a * last.c + step.c * last.d, d: step.b * last.c + step.d * last.d,
    dx: last.dx + step.dx, dy: last.dy + step.dy,
  } : step;
  openFrame = to;
}

/** What it would act on, or why it cannot. */
function plan(): { target: LayerSetTarget; map: LayerSetMap } | string {
  const { document } = useEditorStore.getState();
  const layer = activeLayerOf(document);
  if (!document || !layer) return 'Select a layer first';
  if (!last) return 'Use Free Transform on a layer first';
  const set = liveLayerSetTarget();
  if (!set && layerHasLockedAncestry(document, layer)) return layer.locked ? 'Unlock the layer first' : 'Unlock the group first';
  if (!set && !layerHasVisibleAncestry(document, layer)) return 'Show the layer first';
  if (!set && layer.type !== 'raster') return 'Select a pixel, text or shape layer first';
  const target: LayerSetTarget = set ?? { group: false, members: [layer], masks: [], areas: [], canvas: document, locked: 0, hidden: 0 };
  const frame = layerSetFrame(target);
  if (!frame) return 'Nothing in this layer to transform';
  const { a, b, c, d, dx, dy } = last;
  const { x, y } = frameCenter(frame);
  return { target, map: { a, b, c, d, e: x + dx - a * x - c * y, f: y + dy - b * x - d * y } };
}

export function transformAgainRefusal(): string | null {
  const planned = plan();
  return typeof planned === 'string' ? planned : null;
}

/** Repeats the last Free Transform on the selected layer or layers, about their own middle. One Undo step. */
export function transformAgain(): string | null {
  const planned = plan();
  if (typeof planned === 'string') return planned;
  return commitLayerSetMap('Transform again', planned.map, undefined, planned.target) ? null : 'The layer could not be transformed again';
}

/** The same on a copy: the layer stays and its copy takes the step, so the key pressed again and again makes a row or a ring. */
export function transformAgainOnCopy(): string | null {
  const planned = plan();
  if (typeof planned === 'string') return planned;
  const { target, map } = planned;
  if (target.masks.length > 0 && !isTranslation(map)) return 'A group with its own mask can only be transformed again without a copy';
  const { document, duplicateActiveLayer, resourceBridge, selectedLayerIds } = useEditorStore.getState();
  const active = document!.activeLayerId!;
  const chosen = selectedLayerIds.includes(active) ? selectedLayerIds : [active];
  const moves = new Set([...target.members, ...target.masks].map(({ id }) => id));
  const areas = new Set(target.areas.map(({ id }) => id));
  duplicateActiveLayer({
    step: 'Transform again on a copy',
    moved: {
      layerIds: normalizeLayerOperationIds(document!, chosen, 'structural'),
      place: (withCopies, copyIds) => {
        const sources = new Map([...copyIds].map(([source, copy]) => [copy, source]));
        const mapped = (layer: Layer): Layer | null => {
          const next = mappedLayer(layer, map);
          return next && (shapeLayerAtScale(layer, next, map, withCopies, resourceBridge)?.layer ?? next);
        };
        return { ...withCopies, layers: withCopies.layers.map((layer) => {
          const source = sources.get(layer.id);
          if (source === undefined) return layer;
          const placed = moves.has(source) ? (layer.type === 'raster' ? mapped(layer) : mappedMaskLayer(layer, map)) ?? layer : layer;
          return areas.has(source) ? { ...placed, effects: mappedAreaEffects(layer, map, target.canvas) } : placed;
        }) };
      },
    },
  });
  return useEditorStore.getState().document === document ? 'The copy could not be made' : null;
}
