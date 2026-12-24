/**
 * The X, Y, W, H, Angle and Scale figures while a layer is dragged.
 *
 * A drag keeps its preview out of the store until the pointer rests, because each publish re-renders every document
 * subscriber. So the figures are written straight into the fields, and `rest` hands each one back to React before the
 * store moves on. Keep that order: React leaves a field alone when the figure it renders has not changed, so a
 * cancelled drag would otherwise leave the last figure behind.
 */
import { groupContentBounds } from '@/lib/layer/groupContentBounds';
import { layerContentSourceBox } from '@/lib/layer/layerContentBounds';
import { layerContentPosition, layerContentSize } from '@/lib/layer/layerContentGeometry';
import {
  frameAngle, framePosition, frameSize, layerSetFrame, layerSetTarget, mappedFrame, rememberLayerSetFrame, translationMap, type FrameCorners,
} from '@/lib/layer/layerSetTransform';
import { geometryControlMeta } from '@/lib/shell/geometryControlMeta';
import { transformGeometryCopy as copy } from '@/lib/shell/transformGeometryCopy';
import type { Document as EditorDocument } from '@/model/Document';
import { activeLayerOf, layerSourceSize } from '@/model/Layer';
import { restDraggedExtent, showDraggedExtent } from '@/ui/canvas/overlay/draggedExtent';

type Figure = 'x' | 'y' | 'w' | 'h' | 'angle' | 'scale' | 'setX' | 'setY' | 'setW' | 'setH' | 'setAngle';
type Figures = Partial<Record<Figure, number>>;

export interface DragPreview {
  readonly before: EditorDocument;
  readonly next: EditorDocument;
  readonly corners?: FrameCorners;
}

const FIGURE_BY_LABEL: Readonly<Record<string, Figure>> = {
  [copy.x]: 'x', [copy.y]: 'y', [copy.width]: 'w', [copy.height]: 'h', [copy.angle]: 'angle', [copy.scalePercent]: 'scale',
  [copy.set.x]: 'setX', [copy.set.y]: 'setY', [copy.set.width]: 'setW', [copy.set.height]: 'setH', [copy.set.angle]: 'setAngle',
};

/** One decimal, and an angle in (-180, 180], as the fields themselves show them. */
const shown = (value: number) => String(Math.round(value * 10) / 10 || 0);
const degrees = (radians: number) => {
  const turned = ((radians * 180 / Math.PI) % 360 + 360) % 360;
  return turned > 180 ? turned - 360 : turned;
};

function layerFigures(document: EditorDocument): Figures {
  const layer = activeLayerOf(document);
  if (!layer) return {};
  if (layer.type === 'group') {
    const box = groupContentBounds(document, layer.id);
    return box ? { x: box.x, y: box.y } : {};
  }
  if (layer.type !== 'raster') return {};
  const { x, y } = layerContentPosition(layer);
  const { w, h } = layerContentSize(layer);
  const original = layerContentSourceBox(layer) ?? layerSourceSize(layer);
  return { x, y, w, h, angle: degrees(layer.rotation), scale: w / original.w * 100 };
}

/**
 * The frame around several dragged layers, or null for a single one. `corners` is what a Free Transform holds; a Move
 * carries the frame it started from, because the moved layers alone no longer say how that frame was turned.
 */
function draggedSetFrame(
  { before, next, corners }: DragPreview, selectedLayerIds: readonly string[],
): FrameCorners | null {
  const target = layerSetTarget(before, before.activeLayerId, selectedLayerIds);
  const member = target?.members[0];
  const moved = member && next.layers.find(({ id }) => id === member.id);
  if (!target || !member || !moved) return null;
  if (corners) return corners;
  const frame = layerSetFrame(target);
  const from = layerContentPosition(member);
  const to = layerContentPosition(moved);
  return frame && mappedFrame(frame, translationMap(to.x - from.x, to.y - from.y));
}

/** Keeps the frame of several dragged layers turned as it was once `next` is the document. */
export function keepDraggedSetFrame(preview: DragPreview, selectedLayerIds: readonly string[]): void {
  const frame = draggedSetFrame(preview, selectedLayerIds);
  const target = frame && layerSetTarget(preview.next, preview.next.activeLayerId, selectedLayerIds);
  if (frame && target) rememberLayerSetFrame(target.members, frame);
}

export function createLiveGeometryFields() {
  let drag: { before: EditorDocument; fields: { input: HTMLInputElement; figure: Figure }[] } | null = null;

  const findFields = (before: EditorDocument) => {
    const layer = activeLayerOf(before);
    const angleLabel = geometryControlMeta('angle', layer).ariaLabel;
    const barPosition = [...window.document.querySelectorAll('[data-geometry-position-field] input')];
    return [...window.document.querySelectorAll<HTMLInputElement>('input[role="spinbutton"]')].flatMap((input) => {
      const label = input.getAttribute('aria-label') ?? '';
      const seat = barPosition.indexOf(input);
      const figure = seat >= 0 ? (['x', 'y'] as const)[seat] : label === angleLabel ? 'angle' : FIGURE_BY_LABEL[label];
      return figure ? [{ input, figure }] : [];
    });
  };

  return {
    show(preview: DragPreview, selectedLayerIds: readonly string[]): void {
      const { before, next } = preview;
      showDraggedExtent(before, next);
      if (drag?.before !== before || drag.fields.some(({ input }) => !input.isConnected)) {
        drag = { before, fields: findFields(before) };
      }
      if (!drag.fields.length) return;
      const figures = layerFigures(next);
      const frame = draggedSetFrame(preview, selectedLayerIds);
      if (frame) {
        const place = framePosition(frame);
        const size = frameSize(frame);
        Object.assign(figures, { setX: place.x, setY: place.y, setW: size.w, setH: size.h, setAngle: degrees(frameAngle(frame)) });
      }
      for (const { input, figure } of drag.fields) {
        const value = figures[figure];
        if (value === undefined || input === window.document.activeElement) continue;
        const text = shown(value);
        if (input.value !== text) input.value = text;
      }
    },
    /** React keeps `defaultValue` at the figure it last rendered. */
    rest(): void {
      restDraggedExtent();
      for (const { input } of drag?.fields ?? []) {
        if (input !== window.document.activeElement && input.value !== input.defaultValue) input.value = input.defaultValue;
      }
      drag = null;
    },
  };
}
