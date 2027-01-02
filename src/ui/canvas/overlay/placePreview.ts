import { canvasCheckerGreys } from '@/lib/platform/appearance';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import type { ContextualPlacePreview } from '@/lib/shell/contextualCommands';
import type { Document } from '@/model/Document';
import type { Viewport } from '@/model/EditorValueTypes';
import { activeLayerOf } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';

import { CHECKER_CELL } from './canvasChecker';
import { inkCasing, inkVeil, readCanvasInk } from './canvasInk';

interface Box { x: number; y: number; w: number; h: number }

function photoBox(document: Document, { panX, panY, zoom }: Viewport): Box {
  return { x: panX, y: panY, w: document.width * zoom, h: document.height * zoom };
}

function place(element: HTMLElement, box: Box): HTMLElement {
  Object.assign(element.style, {
    position: 'absolute', left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px`,
    pointerEvents: 'none', zIndex: '10',
  });
  return element;
}

/** The canvas's own colour over everything the crop drops: the photo as it will be framed. */
function cropMark(document: Document, selection: Selection, viewport: Viewport): HTMLElement | null {
  const { bounds } = selection;
  if (!bounds) return null;
  const mark = place(globalThis.document.createElement('div'), photoBox(document, viewport));
  const x0 = bounds.x * viewport.zoom, y0 = bounds.y * viewport.zoom;
  const x1 = x0 + bounds.w * viewport.zoom, y1 = y0 + bounds.h * viewport.zoom;
  mark.style.background = 'var(--bg-canvas)';
  mark.style.clipPath = `path(evenodd, "M-1 -1H${document.width * viewport.zoom + 1}V${document.height * viewport.zoom + 1}H-1Z M${x0} ${y0}H${x1}V${y1}H${x0}Z")`;
  return mark;
}

/** Transparency squares over what the mask hides, as deep as the selection's own edge. Only true where nothing lies under the layer. */
function maskMark(document: Document, selection: Selection, viewport: Viewport, canvasSize: { width: number; height: number }): HTMLElement | null {
  const layer = activeLayerOf(document);
  const shown = document.layers.filter((candidate) => candidate.visible);
  if (!layer || layer.type === 'group' || shown.length !== 1 || shown[0] !== layer) return null;
  const photo = photoBox(document, viewport);
  const left = Math.max(0, photo.x), top = Math.max(0, photo.y);
  const width = Math.min(canvasSize.width, photo.x + photo.w) - left, height = Math.min(canvasSize.height, photo.y + photo.h) - top;
  if (width < 1 || height < 1) return null;
  const canvas = globalThis.document.createElement('canvas');
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  if (!context) return null;
  const image = context.createImageData(canvas.width, canvas.height);
  const { data } = image;
  const [dark, light] = canvasCheckerGreys(useEditorStore.getState().appearance.theme).map((grey) => Math.round(grey * 255)) as [number, number];
  const step = 1 / (scale * viewport.zoom);
  for (let y = 0; y < canvas.height; y += 1) {
    const documentY = Math.floor((top - photo.y) / viewport.zoom + (y + 0.5) * step);
    const cellY = Math.floor((top + y / scale) / CHECKER_CELL);
    if (documentY < 0 || documentY >= selection.height) continue;
    for (let x = 0; x < canvas.width; x += 1) {
      const documentX = Math.floor((left - photo.x) / viewport.zoom + (x + 0.5) * step);
      if (documentX < 0 || documentX >= selection.width) continue;
      const grey = (Math.floor((left + x / scale) / CHECKER_CELL) + cellY) % 2 === 0 ? dark : light;
      const at = (y * canvas.width + x) * 4;
      data[at] = data[at + 1] = data[at + 2] = grey;
      data[at + 3] = 255 * (1 - (selection.data[documentY * selection.width + documentX] ?? 0));
    }
  }
  context.putImageData(image, 0, 0);
  return place(canvas, { x: left, y: top, w: width, h: height });
}

/** A frame where the text or shape will stand, with the photo's two center lines it stands on. */
function centerMark(document: Document, viewport: Viewport): HTMLElement | null {
  const layer = activeLayerOf(document);
  if (!layer || layer.type === 'group') return null;
  const bounds = layerContentBounds(layer);
  const ink = readCanvasInk();
  const photo = photoBox(document, viewport);
  const w = bounds.w * viewport.zoom, h = bounds.h * viewport.zoom;
  const mark = place(globalThis.document.createElement('div'), photo);
  const line = (box: Box) => {
    const element = place(globalThis.document.createElement('div'), box);
    Object.assign(element.style, { background: ink.ink, boxShadow: `0 0 0 0.5px ${inkCasing(ink, 0.6)}` });
    return element;
  };
  const frame = place(globalThis.document.createElement('div'), { x: (photo.w - w) / 2, y: (photo.h - h) / 2, w, h });
  Object.assign(frame.style, { background: inkVeil(0.24), border: `1.5px solid ${ink.ink}`, boxShadow: `0 0 0 1px ${inkCasing(ink, 0.55)}`, boxSizing: 'border-box' });
  mark.append(line({ x: photo.w / 2 - 0.5, y: 0, w: 1, h: photo.h }), line({ x: 0, y: photo.h / 2 - 0.5, w: photo.w, h: 1 }), frame);
  return mark;
}

/**
 * Shows what a next step would do as marks over the photo: no document change, no History, no new pixels.
 * It goes when the returned function is called, or by itself when the photo or the view changes under it.
 */
export function showPlacePreview(kind: ContextualPlacePreview): (() => void) | null {
  const { canvasSize, document, viewport } = useEditorStore.getState();
  const workspace = globalThis.document.getElementById('canvas-workspace');
  if (!document || !workspace) return null;
  const { selection } = document;
  const mark = kind === 'center' ? centerMark(document, viewport)
    : !selection ? null
      : kind === 'crop' ? cropMark(document, selection, viewport) : maskMark(document, selection, viewport, canvasSize);
  if (!mark) return null;
  mark.setAttribute('aria-hidden', 'true');
  mark.dataset.placePreview = kind;
  workspace.append(mark);
  if (!motionStill()) mark.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.press, easing: MOTION_EASE.out });
  const unsubscribe = useEditorStore.subscribe((state) => {
    if (state.document !== document || state.viewport !== viewport) hide();
  });
  function hide() {
    unsubscribe();
    mark?.remove();
  }
  return hide;
}
