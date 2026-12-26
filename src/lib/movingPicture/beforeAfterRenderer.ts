import {
  buildFilmTimeline,
  evaluateFilmTimeline,
  evaluateSlidingLine,
  type BeforeAfterKind,
  type BeforeAfterLabels,
  type BeforeAfterStillLayout,
  type FilmTimeline,
} from './beforeAfterPlan';
import {
  compositeLinearCrossfade,
  flattenRgbaOverWhite,
  type RgbaFrame,
} from './frameRenderer';
import { computeCropRect, type FocalPoint } from './movingPicturePlan';

type Drawing = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export interface BeforeAfterFrameSources {
  readonly before: RgbaFrame;
  readonly after: RgbaFrame;
  /** Selected ordered step frames starting with Before and ending with After (for `'film'`). */
  readonly steps: readonly RgbaFrame[];
  /** Visual change delta per step transition (length `steps.length - 1`). */
  readonly stepDeltas: readonly number[];
}

export interface BeforeAfterRenderOptions {
  readonly sources: BeforeAfterFrameSources;
  readonly kind: BeforeAfterKind;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly focus: FocalPoint;
  readonly stillLayout: BeforeAfterStillLayout;
  readonly stillSplit: number;
  readonly labels: BeforeAfterLabels;
}

export interface BeforeAfterFrameRenderer {
  setFocus(focus: FocalPoint): void;
  setStillSplit(split: number): void;
  setLabels(labels: BeforeAfterLabels): void;
  renderToContext(phase: number, target: Drawing): void;
  renderRgba(phase: number): Uint8ClampedArray;
  dispose(): void;
}

function createSurface(width: number, height: number): OffscreenCanvasRenderingContext2D {
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('There is no room to draw the frames.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

function frameToSurface(frame: RgbaFrame): OffscreenCanvasRenderingContext2D {
  const flat = flattenRgbaOverWhite(frame);
  const ctx = createSurface(flat.width, flat.height);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(flat.data), flat.width, flat.height), 0, 0);
  return ctx;
}

function drawCroppedTo(
  picture: OffscreenCanvasRenderingContext2D,
  target: OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  focus: FocalPoint,
): Uint8ClampedArray {
  const crop = computeCropRect(picture.canvas.width, picture.canvas.height, width / Math.max(1, height), focus, 0, 1);
  target.clearRect(0, 0, width, height);
  target.drawImage(picture.canvas, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  return target.getImageData(0, 0, width, height).data.slice();
}

export interface SideBySideBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SideBySideLayoutGeometry {
  readonly stacked: boolean;
  readonly before: SideBySideBox;
  readonly after: SideBySideBox;
  readonly divider: SideBySideBox;
  readonly afterLabelY: number;
}

/**
 * Computes aspect-preserving Side-by-side placement so subjects and poster typography stay intact:
 * Tall (`height > width`) stacks Before above After; Square and Wide sit side by side.
 * Both halves touch the fine center divider directly so there is no dead gutter between them.
 */
export function computeSideBySideLayout(
  beforeSize: { readonly width: number; readonly height: number },
  afterSize: { readonly width: number; readonly height: number },
  outWidth: number,
  outHeight: number,
): SideBySideLayoutGeometry {
  const shortSide = Math.min(outWidth, outHeight);
  const lineW = Math.max(1, Math.min(3, Math.round(shortSide * 0.0022)));
  const stacked = outHeight > outWidth;

  if (stacked) {
    const topH = Math.max(1, Math.floor((outHeight - lineW) / 2));
    const bottomY = topH + lineW;
    const bottomH = Math.max(1, outHeight - bottomY);

    const bScale = Math.min(outWidth / Math.max(1, beforeSize.width), topH / Math.max(1, beforeSize.height));
    const bW = Math.max(1, Math.round(beforeSize.width * bScale));
    const bH = Math.max(1, Math.round(beforeSize.height * bScale));
    const bX = Math.round((outWidth - bW) / 2);
    const bY = topH - bH;

    const aScale = Math.min(outWidth / Math.max(1, afterSize.width), bottomH / Math.max(1, afterSize.height));
    const aW = Math.max(1, Math.round(afterSize.width * aScale));
    const aH = Math.max(1, Math.round(afterSize.height * aScale));
    const aX = Math.round((outWidth - aW) / 2);
    const aY = bottomY;

    const seamLeft = Math.min(bX, aX);
    const seamRight = Math.max(bX + bW, aX + aW);
    return {
      stacked: true,
      before: { x: bX, y: bY, width: bW, height: bH },
      after: { x: aX, y: aY, width: aW, height: aH },
      divider: { x: seamLeft, y: topH, width: Math.max(1, seamRight - seamLeft), height: lineW },
      afterLabelY: bottomY,
    };
  }

  const leftW = Math.max(1, Math.floor((outWidth - lineW) / 2));
  const rightX = leftW + lineW;
  const rightW = Math.max(1, outWidth - rightX);

  const bScale = Math.min(leftW / Math.max(1, beforeSize.width), outHeight / Math.max(1, beforeSize.height));
  const bW = Math.max(1, Math.round(beforeSize.width * bScale));
  const bH = Math.max(1, Math.round(beforeSize.height * bScale));
  const bX = leftW - bW;
  const bY = Math.round((outHeight - bH) / 2);

  const aScale = Math.min(rightW / Math.max(1, afterSize.width), outHeight / Math.max(1, afterSize.height));
  const aW = Math.max(1, Math.round(afterSize.width * aScale));
  const aH = Math.max(1, Math.round(afterSize.height * aScale));
  const aX = rightX;
  const aY = Math.round((outHeight - aH) / 2);

  const seamTop = Math.min(bY, aY);
  const seamBottom = Math.max(bY + bH, aY + aH);
  return {
    stacked: false,
    before: { x: bX, y: bY, width: bW, height: bH },
    after: { x: aX, y: aY, width: aW, height: aH },
    divider: { x: leftW, y: seamTop, width: lineW, height: Math.max(1, seamBottom - seamTop) },
    afterLabelY: 0,
  };
}

function buildSideBySideFrame(
  beforePic: OffscreenCanvasRenderingContext2D,
  afterPic: OffscreenCanvasRenderingContext2D,
  scratch: OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
): { readonly pixels: Uint8ClampedArray; readonly geometry: SideBySideLayoutGeometry } {
  const geometry = computeSideBySideLayout(
    { width: beforePic.canvas.width, height: beforePic.canvas.height },
    { width: afterPic.canvas.width, height: afterPic.canvas.height },
    width,
    height,
  );

  // Neutral dark charcoal matte keeps both light studio photos and moody prints calm and legible.
  scratch.fillStyle = '#141414';
  scratch.fillRect(0, 0, width, height);
  scratch.drawImage(beforePic.canvas, geometry.before.x, geometry.before.y, geometry.before.width, geometry.before.height);
  scratch.drawImage(afterPic.canvas, geometry.after.x, geometry.after.y, geometry.after.width, geometry.after.height);

  // Fine neutral divider line spanning the image seam.
  const { divider } = geometry;
  scratch.fillStyle = 'rgba(255, 255, 255, 0.9)';
  scratch.fillRect(divider.x, divider.y, divider.width, divider.height);
  scratch.fillStyle = 'rgba(0, 0, 0, 0.28)';
  if (geometry.stacked) {
    if (divider.y > 0) scratch.fillRect(divider.x, divider.y - 1, divider.width, 1);
    if (divider.y + divider.height < height) scratch.fillRect(divider.x, divider.y + divider.height, divider.width, 1);
  } else {
    if (divider.x > 0) scratch.fillRect(divider.x - 1, divider.y, 1, divider.height);
    if (divider.x + divider.width < width) scratch.fillRect(divider.x + divider.width, divider.y, 1, divider.height);
  }

  return { pixels: scratch.getImageData(0, 0, width, height).data.slice(), geometry };
}

/** Composes Left = Before, Right = After split cleanly at `splitX` (no feather). */
function compositeSplitPixels(
  before: Uint8ClampedArray,
  after: Uint8ClampedArray,
  width: number,
  height: number,
  split: number,
  out: Uint8ClampedArray,
): number {
  const splitX = Math.round(clamp(split, 0, 1) * width);
  if (splitX <= 0) {
    out.set(after);
    return 0;
  }
  if (splitX >= width) {
    out.set(before);
    return width;
  }
  const rowBytes = width * 4;
  const leftBytes = splitX * 4;
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * rowBytes;
    out.set(before.subarray(rowOff, rowOff + leftBytes), rowOff);
    out.set(after.subarray(rowOff + leftBytes, rowOff + rowBytes), rowOff + leftBytes);
  }
  return splitX;
}

function drawCrispDividerLine(ctx: Drawing, splitX: number, width: number, height: number): void {
  if (splitX <= 0 || splitX >= width) return;
  const lineW = Math.max(1.5, Math.min(3, Math.round(Math.min(width, height) * 0.0022)));
  const x = Math.round(splitX - lineW / 2);
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.fillRect(x - 1, 0, lineW + 2, height);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.fillRect(x, 0, lineW, height);
  ctx.restore();
}

function drawRoundedRect(ctx: Drawing, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawCornerLabel(
  ctx: Drawing,
  text: string,
  corner: 'top-left' | 'top-right' | 'bottom-right' | 'lower-left',
  width: number,
  height: number,
  opacity: number,
  quiet = false,
  offsetY = 0,
): void {
  const trimmed = text.trim();
  if (!trimmed || opacity <= 0.01) return;

  const shortSide = Math.min(width, height);
  const fontSize = quiet
    ? clamp(Math.round(shortSide * 0.02), 11, 20)
    : clamp(Math.round(shortSide * 0.025), 12, 26);
  const padX = Math.round(fontSize * 0.62);
  const padY = Math.round(fontSize * 0.34);
  const margin = clamp(Math.round(shortSide * 0.032), 10, 36);

  ctx.save();
  ctx.globalAlpha = clamp(opacity, 0, 1);
  ctx.font = `500 ${fontSize.toString()}px ${FONT_STACK}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const metrics = ctx.measureText(trimmed);
  const boxW = Math.min(width - margin * 2, Math.ceil(metrics.width) + padX * 2);
  const boxH = Math.round(fontSize + padY * 2);

  const x = corner === 'top-left' || corner === 'lower-left'
    ? margin
    : Math.max(margin, width - margin - boxW);
  const y = corner === 'bottom-right'
    ? Math.max(margin, height - margin - boxH)
    : corner === 'lower-left'
      ? Math.min(height - margin - boxH, offsetY + margin)
      : margin;

  drawRoundedRect(ctx, x, y, boxW, boxH, Math.round(boxH * 0.28));
  ctx.fillStyle = quiet ? 'rgba(18, 18, 18, 0.42)' : 'rgba(18, 18, 18, 0.56)';
  ctx.fill();

  ctx.fillStyle = quiet ? 'rgba(255, 255, 255, 0.84)' : 'rgba(255, 255, 255, 0.94)';
  ctx.fillText(trimmed, x + padX, y + boxH / 2 + 0.5, Math.max(16, boxW - padX * 2));
  ctx.restore();
}

/**
 * Shared renderer for live preview, MP4/GIF worker encoding, and PNG/JPEG still export.
 * Every pixel drawn in the preview window matches the exported file.
 */
export function createBeforeAfterRenderer(options: BeforeAfterRenderOptions): BeforeAfterFrameRenderer {
  const { durationSec, height, kind, sources, stillLayout, width } = options;
  const beforePic = frameToSurface(sources.before);
  const afterPic = frameToSurface(sources.after);
  const stepPics = kind === 'film' && sources.steps.length >= 2
    ? sources.steps.map((step) => (step === sources.before ? beforePic : step === sources.after ? afterPic : frameToSurface(step)))
    : [beforePic, afterPic];

  const uniqueSurfaces = Array.from(new Set([beforePic, afterPic, ...stepPics]));
  const scratch = createSurface(width, height);
  const outputImageData = new ImageData(width, height);

  let focus = options.focus;
  let stillSplit = clamp(options.stillSplit, 0.05, 0.95);
  let labels: BeforeAfterLabels = options.labels;

  let croppedBefore: Uint8ClampedArray = new Uint8ClampedArray(width * height * 4);
  let croppedAfter: Uint8ClampedArray = new Uint8ClampedArray(width * height * 4);
  let croppedSteps: readonly Uint8ClampedArray[] = [];
  const sideBySide = kind === 'film' || (kind === 'still' && stillLayout === 'side-by-side')
    ? buildSideBySideFrame(beforePic, afterPic, scratch, width, height)
    : null;
  const sideBySideFrame = sideBySide?.pixels ?? new Uint8ClampedArray(0);
  const sideBySideStacked = sideBySide?.geometry.stacked ?? false;
  const sideBySideAfterLabelY = sideBySide?.geometry.afterLabelY ?? 0;

  const timeline: FilmTimeline = buildFilmTimeline(
    durationSec,
    sources.stepDeltas.length > 0 ? sources.stepDeltas : [1],
  );

  const rebuildCrops = () => {
    if (kind === 'still' && stillLayout === 'side-by-side') return;
    croppedBefore = drawCroppedTo(beforePic, scratch, width, height, focus);
    croppedAfter = drawCroppedTo(afterPic, scratch, width, height, focus);
    if (kind === 'film') {
      croppedSteps = stepPics.map((pic) => (
        pic === beforePic ? croppedBefore : pic === afterPic ? croppedAfter : drawCroppedTo(pic, scratch, width, height, focus)
      ));
    }
  };
  rebuildCrops();

  const drawOverlays = (
    target: Drawing,
    beforeOpacity: number,
    afterOpacity: number,
    stackedAfterOpacity = 0,
  ) => {
    if (labels.enabled) {
      drawCornerLabel(target, labels.beforeText, 'top-left', width, height, beforeOpacity);
      drawCornerLabel(target, labels.afterText, 'top-right', width, height, afterOpacity);
      if (stackedAfterOpacity > 0.01) {
        drawCornerLabel(target, labels.afterText, 'lower-left', width, height, stackedAfterOpacity, false, sideBySideAfterLabelY);
      }
    }
    if (labels.appMarkText) {
      drawCornerLabel(target, labels.appMarkText, 'bottom-right', width, height, 1, true);
    }
  };

  const renderToContext = (phase: number, target: Drawing): void => {
    if (kind === 'still') {
      if (stillLayout === 'side-by-side') {
        outputImageData.data.set(sideBySideFrame);
        target.putImageData(outputImageData, 0, 0);
        drawOverlays(target, 1, sideBySideStacked ? 0 : 1, sideBySideStacked ? 1 : 0);
        return;
      }
      const splitX = compositeSplitPixels(croppedBefore, croppedAfter, width, height, stillSplit, outputImageData.data);
      target.putImageData(outputImageData, 0, 0);
      drawCrispDividerLine(target, splitX, width, height);
      drawOverlays(target, stillSplit > 0.12 ? 1 : 0, stillSplit < 0.88 ? 1 : 0);
      return;
    }

    if (kind === 'sliding-line') {
      const split = evaluateSlidingLine(phase);
      const splitX = compositeSplitPixels(croppedBefore, croppedAfter, width, height, split, outputImageData.data);
      target.putImageData(outputImageData, 0, 0);
      drawCrispDividerLine(target, splitX, width, height);
      const beforeOpacity = clamp((split - 0.14) / 0.12, 0, 1);
      const afterOpacity = clamp((0.86 - split) / 0.12, 0, 1);
      drawOverlays(target, beforeOpacity, afterOpacity);
      return;
    }

    const state = evaluateFilmTimeline(timeline, phase * timeline.durationSec);
    const stepAt = (idx: number) => croppedSteps[clamp(idx, 0, croppedSteps.length - 1)] ?? croppedAfter;

    switch (state.kind) {
      case 'step':
      case 'final':
        outputImageData.data.set(stepAt(state.index));
        break;
      case 'fade':
        compositeLinearCrossfade(stepAt(state.fromIndex), stepAt(state.toIndex), state.blend, outputImageData.data);
        break;
      case 'to-side-by-side':
        compositeLinearCrossfade(stepAt(state.fromIndex), sideBySideFrame, state.blend, outputImageData.data);
        break;
      case 'side-by-side':
        outputImageData.data.set(sideBySideFrame);
        break;
      case 'from-side-by-side':
        compositeLinearCrossfade(sideBySideFrame, stepAt(state.toIndex), state.blend, outputImageData.data);
        break;
    }
    target.putImageData(outputImageData, 0, 0);
    if (sideBySideStacked && (state.kind === 'to-side-by-side' || state.kind === 'side-by-side' || state.kind === 'from-side-by-side')) {
      const stackedAfter = state.kind === 'to-side-by-side'
        ? state.blend
        : state.kind === 'from-side-by-side'
          ? 1 - state.blend
          : 1;
      const topRightAfter = state.kind === 'from-side-by-side' ? state.blend : 0;
      drawOverlays(target, state.beforeLabelOpacity, topRightAfter, stackedAfter);
      return;
    }
    drawOverlays(target, state.beforeLabelOpacity, state.afterLabelOpacity);
  };

  return {
    setFocus(next: FocalPoint) {
      if (Math.abs(focus.x - next.x) < 1e-6 && Math.abs(focus.y - next.y) < 1e-6) return;
      focus = next;
      rebuildCrops();
    },
    setStillSplit(next: number) {
      stillSplit = clamp(next, 0.05, 0.95);
    },
    setLabels(next: BeforeAfterLabels) {
      labels = next;
    },
    renderToContext,
    renderRgba(phase: number): Uint8ClampedArray {
      renderToContext(phase, scratch);
      return scratch.getImageData(0, 0, width, height).data;
    },
    dispose() {
      for (const surface of [...uniqueSurfaces, scratch]) {
        surface.canvas.width = 0;
        surface.canvas.height = 0;
      }
    },
  };
}
