/** Canvas-2D painters for the color picker's marks: the pixels the next pick reads, and where the last one was taken. */
import { documentToSourcePoint, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { layerSourceSize } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { pickerSampleLayer } from '@/ui/canvas/hooks/gesturePolicies';
import { strokeCased } from '@/ui/canvas/overlay/markPainters';
import type { OverlayPaintFrame } from '@/ui/canvas/overlay/overlayPaintFrame';
import { drawSteadyOverlay } from '@/ui/canvas/hand/steadyOverlay';

export function drawPickerSampleFootprint({ context, document, activeTool, toolOptions, viewport, canvasInk, toScreen, brushCursorRef }: OverlayPaintFrame): void {
  const cursor = brushCursorRef.current;

  if (!document || activeTool !== 'picker' || !cursor) {
    return;
  }

  const sampleSize = toolOptions.pickerSampleSize;
  const radius = Math.floor(sampleSize / 2);
  const docX = Math.floor((cursor.x - viewport.panX) / viewport.zoom);
  const docY = Math.floor((cursor.y - viewport.panY) / viewport.zoom);

  if (docX < 0 || docY < 0 || docX >= document.width || docY >= document.height) {
    return;
  }

  let rect: RectShape = {
    x: docX - radius,
    y: docY - radius,
    w: sampleSize,
    h: sampleSize,
  };
  let footprintCorners: LocalPoint[] | null = null;

  if (toolOptions.pickerSampleMerged) {
    rect = {
      x: Math.max(0, rect.x),
      y: Math.max(0, rect.y),
      w: Math.min(document.width, rect.x + rect.w) - Math.max(0, rect.x),
      h: Math.min(document.height, rect.y + rect.h) - Math.max(0, rect.y),
    };
  } else {
    const layer = pickerSampleLayer(document);

    if (!layer) {
      return;
    }

    const samplePoint = documentToSourcePoint(layer, { x: docX + 0.5, y: docY + 0.5 });
    const sampleX = Math.floor(samplePoint.x);
    const sampleY = Math.floor(samplePoint.y);
    const sourceSize = layerSourceSize(layer);

    if (sampleX < 0 || sampleY < 0 || sampleX >= sourceSize.w || sampleY >= sourceSize.h) {
      return;
    }

    const localRect = {
      x: Math.max(0, sampleX - radius),
      y: Math.max(0, sampleY - radius),
      w: Math.min(sourceSize.w, sampleX + radius + 1) - Math.max(0, sampleX - radius),
      h: Math.min(sourceSize.h, sampleY + radius + 1) - Math.max(0, sampleY - radius),
    };

    footprintCorners = [
      sourceToDocumentPoint(layer, { x: localRect.x, y: localRect.y }),
      sourceToDocumentPoint(layer, { x: localRect.x + localRect.w, y: localRect.y }),
      sourceToDocumentPoint(layer, { x: localRect.x + localRect.w, y: localRect.y + localRect.h }),
      sourceToDocumentPoint(layer, { x: localRect.x, y: localRect.y + localRect.h }),
    ];
    const xs = footprintCorners.map((point) => point.x);
    const ys = footprintCorners.map((point) => point.y);
    rect = {
      x: Math.min(...xs),
      y: Math.min(...ys),
      w: Math.max(...xs) - Math.min(...xs),
      h: Math.max(...ys) - Math.min(...ys),
    };
  }

  if (rect.w <= 0 || rect.h <= 0) {
    return;
  }

  context.beginPath();
  if (footprintCorners) {
    const screenCorners = footprintCorners.map(toScreen);
    context.moveTo(screenCorners[0]?.x ?? 0, screenCorners[0]?.y ?? 0);
    for (let index = 1; index < screenCorners.length; index += 1) {
      context.lineTo(screenCorners[index]?.x ?? 0, screenCorners[index]?.y ?? 0);
    }
    context.closePath();
  } else {
    const origin = toScreen({ x: rect.x, y: rect.y });
    const width = Math.max(5, rect.w * viewport.zoom);
    const height = Math.max(5, rect.h * viewport.zoom);
    // Zoomed out, the smallest box still centers on the pixels it stands for.
    context.rect(origin.x - (width - rect.w * viewport.zoom) / 2, origin.y - (height - rect.h * viewport.zoom) / 2, width, height);
  }
  strokeCased(context, canvasInk);
}

// Where the last pick was taken. The loupe and Tool Options say which colour it was.
export function drawLastPickMark(frame: OverlayPaintFrame): void {
  drawSteadyOverlay(frame);
  const { context, document, activeTool, canvasInk, toScreen, lastPickedColor } = frame;
  if (!document || activeTool !== 'picker' || !lastPickedColor) {
    return;
  }

  if (lastPickedColor.x < 0 || lastPickedColor.y < 0 || lastPickedColor.x >= document.width || lastPickedColor.y >= document.height) {
    return;
  }

  const anchor = toScreen({ x: lastPickedColor.x + 0.5, y: lastPickedColor.y + 0.5 });
  context.beginPath();
  context.moveTo(anchor.x - 6, anchor.y);
  context.lineTo(anchor.x + 6, anchor.y);
  context.moveTo(anchor.x, anchor.y - 6);
  context.lineTo(anchor.x, anchor.y + 6);
  context.rect(anchor.x - 3, anchor.y - 3, 6, 6);
  strokeCased(context, canvasInk);
}
