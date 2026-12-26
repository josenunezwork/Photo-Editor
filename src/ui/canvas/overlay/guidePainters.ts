/** Canvas-2D painters for the lines laid over the photo and never part of it: guides, layout frames and the symmetry axes. */
import { layoutFrameColumns } from '@/model/LayoutFrame';
import { normalizeRadialSymmetrySegments } from '@/tools/paint/symmetry';
import { inkAlpha, inkCasing } from '@/ui/canvas/overlay/canvasInk';
import { crisp, strokeCased } from '@/ui/canvas/overlay/markPainters';
import type { OverlayPaintFrame } from '@/ui/canvas/overlay/overlayPaintFrame';
import { CANVAS_GUIDE_DRAFT_ID, guidesWithDraft, guideStrokeStyle } from '@/ui/canvas/overlay/overlayPainters';

export function drawGuides({ context, document, canvasSize, viewport, canvasInk, showGuides, guideDraft, selectedGuideId, snapMarks }: OverlayPaintFrame): void {
  if (!document || !showGuides) {
    return;
  }

  const documentLeft = viewport.panX;
  const documentTop = viewport.panY;
  const documentWidth = document.width * viewport.zoom;
  const documentHeight = document.height * viewport.zoom;

  if (
    documentLeft >= canvasSize.width ||
    documentTop >= canvasSize.height ||
    documentLeft + documentWidth <= 0 ||
    documentTop + documentHeight <= 0
  ) {
    return;
  }

  context.save();
  context.beginPath();
  context.rect(documentLeft, documentTop, documentWidth, documentHeight);
  context.clip();
  context.setLineDash([]);
  context.lineWidth = 1;

  for (const guide of guidesWithDraft(document.guides, guideDraft)) {
    const active = guide.id === selectedGuideId || guide.id === CANVAS_GUIDE_DRAFT_ID || guide.id === guideDraft?.guideId
      || Boolean(snapMarks?.some((mark) => mark.orientation === guide.orientation && mark.position === guide.position));
    const position = Math.round(
      (guide.orientation === 'vertical' ? viewport.panX : viewport.panY) + guide.position * viewport.zoom,
    ) + 0.5;

    const stroke = guideStrokeStyle(active, canvasInk);
    context.setLineDash([...stroke.dash]);
    context.beginPath();

    if (guide.orientation === 'vertical') {
      context.moveTo(position, documentTop);
      context.lineTo(position, documentTop + documentHeight);
    } else {
      context.moveTo(documentLeft, position);
      context.lineTo(documentLeft + documentWidth, position);
    }

    context.lineWidth = stroke.lineWidth + 2;
    context.strokeStyle = stroke.casingStyle;
    context.stroke();
    context.lineWidth = stroke.lineWidth;
    context.strokeStyle = stroke.strokeStyle;
    context.stroke();
  }

  // A focused guide widened and dashed the shared stroke; the layout frames below draw
  // their own dashes and widths.
  context.setLineDash([]);
  context.lineWidth = 1;

  for (const frame of document.layoutFrames) {
    if (!frame.visible) continue;
    const left = viewport.panX + frame.x * viewport.zoom;
    const top = viewport.panY + frame.y * viewport.zoom;
    const width = frame.width * viewport.zoom;
    const height = frame.height * viewport.zoom;
    context.beginPath();
    context.rect(crisp(left), crisp(top), width, height);
    strokeCased(context, canvasInk, { alpha: 0.82, dash: [5, 4], width: 1 });
    const safeLeft = left + frame.safeArea.left * viewport.zoom;
    const safeTop = top + frame.safeArea.top * viewport.zoom;
    const safeWidth = width - (frame.safeArea.left + frame.safeArea.right) * viewport.zoom;
    const safeHeight = height - (frame.safeArea.top + frame.safeArea.bottom) * viewport.zoom;
    // One ink for the frame and its safe area: the finer dash tells them apart.
    context.beginPath();
    context.rect(crisp(safeLeft), crisp(safeTop), Math.max(0, safeWidth), Math.max(0, safeHeight));
    strokeCased(context, canvasInk, { alpha: 0.78, dash: [2, 3], width: 1 });
    // Column strokes are deliberately clipped to the frame's content box.
    // A half-pixel canvas stroke otherwise leaks into the margin at every
    // zoom level, despite `layoutFrameColumns` itself returning geometry
    // that is mathematically inside that box.
    const contentLeft = left + frame.margin.left * viewport.zoom;
    const contentTop = top + frame.margin.top * viewport.zoom;
    const contentWidth = Math.max(0, width - (frame.margin.left + frame.margin.right) * viewport.zoom);
    const contentHeight = Math.max(0, height - (frame.margin.top + frame.margin.bottom) * viewport.zoom);
    context.save();
    context.beginPath();
    context.rect(contentLeft, contentTop, contentWidth, contentHeight);
    context.clip();
    for (const column of layoutFrameColumns(frame)) {
      const x = viewport.panX + column.x * viewport.zoom;
      const y = viewport.panY + column.y * viewport.zoom;
      const columnWidth = column.width * viewport.zoom;
      const columnHeight = column.height * viewport.zoom;
      context.beginPath();
      context.rect(crisp(x), crisp(y), columnWidth, columnHeight);
      strokeCased(context, canvasInk, { alpha: 0.4, dash: [2, 3], width: 1 });
    }
    context.restore();
  }

  context.restore();
}

export function drawSymmetryAxes({ context, document, activeTool, toolOptions, viewport, canvasInk }: OverlayPaintFrame): void {
  if (
    !document ||
    (activeTool !== 'brush' && activeTool !== 'pencil' && activeTool !== 'eraser')
  ) {
    return;
  }

  const documentLeft = viewport.panX;
  const documentTop = viewport.panY;
  const documentWidth = document.width * viewport.zoom;
  const documentHeight = document.height * viewport.zoom;
  const centreX = documentLeft + documentWidth / 2;
  const centreY = documentTop + documentHeight / 2;
  const mode = toolOptions.symmetryMode;

  context.save();
  context.beginPath();
  context.rect(documentLeft, documentTop, documentWidth, documentHeight);
  context.clip();

  const strokeGuide = (
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    accentAlpha = 0.72,
    dash: readonly number[] = [6, 4],
  ) => {
    context.beginPath();
    context.moveTo(startX, startY);
    context.lineTo(endX, endY);
    context.setLineDash([...dash]);
    context.lineWidth = 3;
    context.strokeStyle = inkCasing(canvasInk, 0.58);
    context.stroke();
    context.lineWidth = 1;
    context.strokeStyle = inkAlpha(canvasInk.ink, accentAlpha);
    context.stroke();
  };

  switch (mode) {
    case 'off':
      break;
    case 'vertical':
      strokeGuide(centreX, documentTop, centreX, documentTop + documentHeight, 0.9);
      break;
    case 'horizontal':
      strokeGuide(documentLeft, centreY, documentLeft + documentWidth, centreY, 0.9);
      break;
    case 'both':
      strokeGuide(centreX, documentTop, centreX, documentTop + documentHeight, 0.9);
      strokeGuide(documentLeft, centreY, documentLeft + documentWidth, centreY, 0.9);
      break;
    case 'radial': {
      const segments = normalizeRadialSymmetrySegments(toolOptions.symmetrySegments);
      if (segments <= 1) break;

      const guideCount = toolOptions.symmetryMirror ? segments * 2 : segments;
      const radius = Math.hypot(documentWidth, documentHeight);
      for (let index = 0; index < guideCount; index += 1) {
        const angle = -Math.PI / 2 + Math.PI * 2 * index / guideCount;
        const secondary = toolOptions.symmetryMirror && index % 2 === 1;
        strokeGuide(
          centreX,
          centreY,
          centreX + Math.cos(angle) * radius,
          centreY + Math.sin(angle) * radius,
          index === 0 ? 0.9 : secondary ? 0.36 : 0.56,
          secondary ? [2, 5] : [6, 4],
        );
      }

      context.setLineDash([]);
      context.beginPath();
      context.arc(centreX, centreY, 4, 0, Math.PI * 2);
      context.lineWidth = 3;
      context.strokeStyle = inkCasing(canvasInk, 0.7);
      context.stroke();
      context.lineWidth = 1;
      context.strokeStyle = inkAlpha(canvasInk.ink, 0.9);
      context.stroke();
      break;
    }
    default: {
      const exhaustive: never = mode;
      context.restore();
      return exhaustive;
    }
  }

  context.restore();
}
