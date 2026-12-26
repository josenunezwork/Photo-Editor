import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { inkThatReadsOn } from '@/lib/color/inkThatReads';
import { planNewPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import { planNewShapeLayer, strokeGrown, vectorPathMapped } from '@/lib/vector/shapeSourcePlan';
import type { Document } from '@/model/Document';
import {
  createGroupLayer,
  createId,
  createLayerStyle,
  createRasterLayer,
  createTextContent,
  type Layer,
} from '@/model/Layer';
import {
  validateVectorContent,
  type VectorShape,
} from '@/model/VectorContent';

import type { ScreenshotPatchJob } from './screenshotAnalysis.worker';
import {
  renderBackdropCoverPixels,
  renderIrreversibleHidePixels,
  renderMagnifyLoupePixels,
} from './screenshotPatches';
import {
  buildHighlightDimPath,
  circlePath,
  linePath,
  reverseSubpath,
  roundedCornersRectPath,
  type CornerRadii,
} from './screenshotPaths';

export { buildHighlightDimPath, roundedCornersRectPath, type CornerRadii } from './screenshotPaths';
import {
  SCREENSHOT_SIZE_PRESETS,
  type ArrowAnnotation,
  type HideAnnotation,
  type HighlightAnnotation,
  type MagnifyAnnotation,
  type ScreenshotAnalysis,
  type ScreenshotAnnotation,
  type ScreenshotLook,
  type ScreenshotPixelBuffer,
  type ScreenshotRect,
  type StepAnnotation,
} from './screenshotTypes';

/**
 * Pure geometry and live-layer document builder for Make it Presentable / Image ▸ Screenshot….
 * Produces standard live layers (Vector, Text, Raster, Group, Gaussian Blur adjustment, Clipping)
 * with zero engine changes and zero saved-format changes.
 */

export interface ScreenshotLayout {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  /** The portion of the original screenshot shown (trimmed or full), in source pixels. */
  readonly activeSourceRect: ScreenshotRect;
  /** Scale from activeSourceRect pixels to displayed screenshot pixels on the output canvas. */
  readonly scale: number;
  /** Displayed screenshot content rect on the output canvas. */
  readonly screenRect: ScreenshotRect;
  /** Outer device/window frame rect (equals screenRect when frame is 'none'). */
  readonly frameRect: ScreenshotRect;
  /** Optional laptop base rect extending below frameRect. */
  readonly laptopBaseRect: ScreenshotRect | null;
  /** Browser / Window top titlebar height in canvas px (0 for other frames). */
  readonly headerHeight: number;
  /** Corner radii of the displayed screenshot clip mask. */
  readonly screenRadii: CornerRadii;
  /** Corner radii of the outer frame & shadow. */
  readonly frameRadii: CornerRadii;
  /** Resolved light/dark chrome appearance for thin neutral frames. */
  readonly chromeTone: 'light' | 'dark';
}

export interface PlannedRasterUpload {
  readonly layerId: string;
  readonly pixels: ScreenshotPixelBuffer;
}

export interface ScreenshotDocumentPlan {
  readonly layout: ScreenshotLayout;
  readonly after: Document;
  /** All presentation layer ids in `after` (newly created and reused, groups included). */
  readonly createdLayerIds: readonly string[];
  /** Newly created raster layers whose pixel buffers must be uploaded to the bridge. */
  readonly rasterUploads: readonly PlannedRasterUpload[];
  /** Newly created live vector layers to rasterize via `renderVectorLayerPixels`. */
  readonly vectorLayerIds: readonly string[];
  /** Newly created live text layers to rasterize via `renderTextLayerPixels`. */
  readonly textLayerIds: readonly string[];
  /** Preview-only: layer ids whose existing GPU textures were reused verbatim from the previous frame. */
  readonly reusedLayerIds: readonly string[];
  /** Deterministic content key per layer id so unchanged GPU textures are reused across preview frames. */
  readonly layerContentKeys: ReadonlyMap<string, string>;
}

/** Computes canvas dimensions, frame geometry, and displayed screenshot placement. */
export function computeScreenshotLayout(
  analysis: Pick<ScreenshotAnalysis, 'sourceWidth' | 'sourceHeight' | 'trimRect' | 'chromeTone'>,
  look: ScreenshotLook,
  maxTextureSize = 8192,
): ScreenshotLayout {
  const fullSourceRect: ScreenshotRect = { x: 0, y: 0, w: analysis.sourceWidth, h: analysis.sourceHeight };
  // Never trim a tall portrait mobile capture down into a stubby square inside a Phone frame.
  const preservePortraitForPhone = look.frame === 'phone'
    && analysis.sourceHeight / Math.max(1, analysis.sourceWidth) >= 1.4
    && analysis.trimRect.h / Math.max(1, analysis.trimRect.w) < 1.4;
  const activeSourceRect: ScreenshotRect = look.trimEmptyRim && !preservePortraitForPhone
    ? analysis.trimRect
    : fullSourceRect;

  const chromeTone: 'light' | 'dark' = look.chromeTone === 'auto' ? analysis.chromeTone : look.chromeTone;
  const preset = SCREENSHOT_SIZE_PRESETS[look.sizePreset];
  const baseShort = Math.min(activeSourceRect.w, activeSourceRect.h);
  const pad = Math.max(0, look.padding);

  const frameExtras = (screenW: number, screenH: number) => {
    const short = Math.min(screenW, screenH);
    if (look.frame === 'browser') {
      const header = Math.max(30, Math.min(46, Math.round(short * 0.056)));
      return { top: header, bottom: 0, left: 0, right: 0, baseH: 0, baseOverhang: 0, header };
    }
    if (look.frame === 'window') {
      const header = Math.max(26, Math.min(38, Math.round(short * 0.044)));
      return { top: header, bottom: 0, left: 0, right: 0, baseH: 0, baseOverhang: 0, header };
    }
    if (look.frame === 'phone') {
      const bezel = Math.max(10, Math.min(20, Math.round(short * 0.032)));
      const topExtra = Math.round(bezel * 1.4);
      const botExtra = Math.round(bezel * 1.3);
      return { top: topExtra, bottom: botExtra, left: bezel, right: bezel, baseH: 0, baseOverhang: 0, header: 0 };
    }
    if (look.frame === 'laptop') {
      const bezel = Math.max(10, Math.min(18, Math.round(screenW * 0.015)));
      const topBezel = Math.max(16, Math.round(bezel * 1.4));
      const baseH = Math.max(12, Math.min(22, Math.round(screenW * 0.018)));
      const baseOverhang = Math.max(22, Math.min(72, Math.round(screenW * 0.065)));
      return { top: topBezel, bottom: bezel, left: bezel, right: bezel, baseH, baseOverhang, header: 0 };
    }
    return { top: 0, bottom: 0, left: 0, right: 0, baseH: 0, baseOverhang: 0, header: 0 };
  };

  let scale = 1;
  let canvasWidth: number;
  let canvasHeight: number;
  let screenW: number;
  let screenH: number;

  if (!preset) {
    const maxCanvas = Math.max(512, Math.min(8192, maxTextureSize));
    const ex0 = frameExtras(activeSourceRect.w, activeSourceRect.h);
    const naturalW = activeSourceRect.w + ex0.left + ex0.right + ex0.baseOverhang * 2 + pad * 2;
    const naturalH = activeSourceRect.h + ex0.top + ex0.bottom + ex0.baseH + pad * 2;
    if (naturalW > maxCanvas || naturalH > maxCanvas) {
      const fit = Math.min((maxCanvas - pad * 2) / Math.max(1, naturalW - pad * 2), (maxCanvas - pad * 2) / Math.max(1, naturalH - pad * 2));
      scale = Math.max(0.1, Math.min(1, fit));
    }
    screenW = Math.max(16, Math.round(activeSourceRect.w * scale));
    screenH = Math.max(16, Math.round(activeSourceRect.h * scale));
    const ex = frameExtras(screenW, screenH);
    canvasWidth = Math.min(maxCanvas, Math.round(screenW + ex.left + ex.right + ex.baseOverhang * 2 + pad * 2));
    canvasHeight = Math.min(maxCanvas, Math.round(screenH + ex.top + ex.bottom + ex.baseH + pad * 2));
  } else {
    canvasWidth = Math.min(maxTextureSize, preset.width);
    canvasHeight = Math.min(maxTextureSize, preset.height);
    const padScale = Math.min(canvasWidth, canvasHeight) / Math.max(400, baseShort);
    const effPad = Math.max(16, Math.min(Math.min(canvasWidth, canvasHeight) * 0.22, Math.round(pad * Math.min(1.2, padScale))));
    const availW = Math.max(64, canvasWidth - effPad * 2);
    const availH = Math.max(64, canvasHeight - effPad * 2);
    const approxScale = Math.min(availW / activeSourceRect.w, availH / activeSourceRect.h);
    const approxEx = frameExtras(activeSourceRect.w * approxScale, activeSourceRect.h * approxScale);
    const innerAvailW = Math.max(48, availW - approxEx.left - approxEx.right - approxEx.baseOverhang * 2);
    const innerAvailH = Math.max(48, availH - approxEx.top - approxEx.bottom - approxEx.baseH);
    scale = Math.min(innerAvailW / activeSourceRect.w, innerAvailH / activeSourceRect.h);
    screenW = Math.max(16, Math.round(activeSourceRect.w * scale));
    screenH = Math.max(16, Math.round(activeSourceRect.h * scale));
  }

  const ex = frameExtras(screenW, screenH);
  const frameW = screenW + ex.left + ex.right;
  const frameH = screenH + ex.top + ex.bottom;
  const totalH = frameH + ex.baseH;
  const frameX = Math.round((canvasWidth - frameW) / 2);
  const frameY = Math.round((canvasHeight - totalH) / 2);
  const screenX = frameX + ex.left;
  const screenY = frameY + ex.top;

  const baseRadius = Math.max(0, Math.min(look.cornerRadius, Math.min(screenW, screenH) / 4));
  let screenRadii: CornerRadii;
  let frameRadii: CornerRadii;

  if (look.frame === 'browser' || look.frame === 'window') {
    const r = Math.min(20, baseRadius);
    screenRadii = { tl: 0, tr: 0, br: r, bl: r };
    frameRadii = { tl: r, tr: r, br: r, bl: r };
  } else if (look.frame === 'phone') {
    const innerR = Math.min(34, Math.max(10, Math.round(10 + baseRadius * 0.6)));
    const outerR = innerR + ex.left;
    screenRadii = { tl: innerR, tr: innerR, br: innerR, bl: innerR };
    frameRadii = { tl: outerR, tr: outerR, br: outerR, bl: outerR };
  } else if (look.frame === 'laptop') {
    const innerR = Math.min(12, Math.round(baseRadius * 0.35));
    const outerR = innerR + Math.round(ex.left * 0.9);
    screenRadii = { tl: innerR, tr: innerR, br: 2, bl: 2 };
    frameRadii = { tl: outerR, tr: outerR, br: 3, bl: 3 };
  } else {
    screenRadii = { tl: baseRadius, tr: baseRadius, br: baseRadius, bl: baseRadius };
    frameRadii = screenRadii;
  }

  const laptopBaseRect: ScreenshotRect | null = look.frame === 'laptop'
    ? {
      x: frameX - ex.baseOverhang,
      y: frameY + frameH - 1,
      w: frameW + ex.baseOverhang * 2,
      h: ex.baseH,
    }
    : null;

  return {
    canvasWidth,
    canvasHeight,
    activeSourceRect,
    scale,
    screenRect: { x: screenX, y: screenY, w: screenW, h: screenH },
    frameRect: { x: frameX, y: frameY, w: frameW, h: frameH },
    laptopBaseRect,
    headerHeight: ex.header,
    screenRadii,
    frameRadii,
    chromeTone,
  };
}

function roundKey(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

function rectKey(r: ScreenshotRect): string {
  return `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)},${Math.round(r.h)}`;
}

function radiiKey(r: CornerRadii): string {
  return `${r.tl},${r.tr},${r.br},${r.bl}`;
}

export interface ScreenshotPatchSpec {
  readonly backdropJob: Extract<ScreenshotPatchJob, { readonly kind: 'backdrop' }> | null;
  readonly hideJobs: readonly {
    readonly hide: HideAnnotation;
    readonly dispRect: ScreenshotRect;
    readonly job: Extract<ScreenshotPatchJob, { readonly kind: 'hide' }>;
  }[];
  readonly magnifyJobs: readonly {
    readonly magnify: MagnifyAnnotation;
    readonly tx: number;
    readonly ty: number;
    readonly lx: number;
    readonly ly: number;
    readonly targetR: number;
    readonly loupeR: number;
    readonly job: Extract<ScreenshotPatchJob, { readonly kind: 'magnify' }>;
  }[];
  readonly allJobs: readonly ScreenshotPatchJob[];
}

/**
 * Computes the exact bounded raster patch jobs (Backdrop Photo cover, irreversible Hide,
 * enlarged Magnify loupe) with deterministic cache keys so the Web Worker computes them off the main thread.
 */
export function collectScreenshotPatchJobs(input: {
  readonly layout: ScreenshotLayout;
  readonly look: ScreenshotLook;
  readonly annotations: readonly ScreenshotAnnotation[];
  readonly hasBackdropPhoto: boolean;
  readonly backdropPhotoKey?: string;
  readonly preview?: boolean;
}): ScreenshotPatchSpec {
  const { annotations, backdropPhotoKey = 'photo', hasBackdropPhoto, layout, look, preview = false } = input;
  const { activeSourceRect, canvasHeight, canvasWidth, chromeTone, scale, screenRect } = layout;

  const allJobs: ScreenshotPatchJob[] = [];

  let backdropJob: Extract<ScreenshotPatchJob, { readonly kind: 'backdrop' }> | null = null;
  if (look.backgroundMode === 'photo' && hasBackdropPhoto) {
    const maxEdge = preview ? 1200 : 1600;
    backdropJob = {
      key: `bg:${backdropPhotoKey}:${canvasWidth},${canvasHeight}:${maxEdge}`,
      kind: 'backdrop',
      targetW: canvasWidth,
      targetH: canvasHeight,
      maxEdge,
    };
    allJobs.push(backdropJob);
  }

  const hides = annotations.filter((a): a is HideAnnotation => a.kind === 'hide');
  const magnifies = annotations.filter((a): a is MagnifyAnnotation => a.kind === 'magnify');

  const hideJobs = hides.map((hide) => {
    const dispX = Math.round(screenRect.x + hide.x * screenRect.w);
    const dispY = Math.round(screenRect.y + hide.y * screenRect.h);
    const dispW = Math.max(4, Math.round(hide.w * screenRect.w));
    const dispH = Math.max(4, Math.round(hide.h * screenRect.h));
    const srcRect: ScreenshotRect = {
      x: activeSourceRect.x + hide.x * activeSourceRect.w,
      y: activeSourceRect.y + hide.y * activeSourceRect.h,
      w: Math.max(2, hide.w * activeSourceRect.w),
      h: Math.max(2, hide.h * activeSourceRect.h),
    };
    let outWidth: number;
    let outHeight: number;
    if (hide.style === 'solid') {
      outWidth = Math.min(dispW, 8);
      outHeight = Math.min(dispH, 8);
    } else {
      const maxEdge = preview ? 160 : 256;
      const s = Math.min(1, maxEdge / Math.max(dispW, dispH));
      outWidth = Math.max(4, Math.round(dispW * s));
      outHeight = Math.max(4, Math.round(dispH * s));
    }
    const job: Extract<ScreenshotPatchJob, { readonly kind: 'hide' }> = {
      key: `hide:${hide.id}:${rectKey(srcRect)}:${outWidth},${outHeight}:${hide.style}:${hide.color}`,
      kind: 'hide',
      srcRect,
      outWidth,
      outHeight,
      style: hide.style,
      solidColor: hide.color,
    };
    allJobs.push(job);
    return { hide, dispRect: { x: dispX, y: dispY, w: dispW, h: dispH }, job };
  });

  const shortCanvas = Math.min(screenRect.w, screenRect.h);
  const magnifyJobs = magnifies.map((mag) => {
    const tx = screenRect.x + mag.targetX * screenRect.w;
    const ty = screenRect.y + mag.targetY * screenRect.h;
    const lx = screenRect.x + mag.loupeX * screenRect.w;
    const ly = screenRect.y + mag.loupeY * screenRect.h;
    const targetR = Math.max(14, Math.round(shortCanvas * mag.radius));
    const loupeR = Math.max(36, Math.round(targetR * mag.zoom));
    const sourceRadiusPx = targetR / Math.max(0.05, scale);
    const maxDiam = preview ? 448 : 1024;
    const loupeDiameterPx = Math.min(loupeR * 2, maxDiam);
    const hidesKey = hides
      .map((h) => `${roundKey(h.x)},${roundKey(h.y)},${roundKey(h.w)},${roundKey(h.h)},${h.style},${h.color}`)
      .join('|');
    const job: Extract<ScreenshotPatchJob, { readonly kind: 'magnify' }> = {
      key: `mag:${mag.id}:${rectKey(activeSourceRect)}:${roundKey(mag.targetX)},${roundKey(mag.targetY)}:${roundKey(sourceRadiusPx)}:${loupeDiameterPx}:${chromeTone}:${hidesKey}`,
      kind: 'magnify',
      activeRect: activeSourceRect,
      targetU: mag.targetX,
      targetV: mag.targetY,
      sourceRadiusPx,
      loupeDiameterPx,
      hides,
      chromeTone,
    };
    allJobs.push(job);
    return { magnify: mag, tx, ty, lx, ly, targetR, loupeR, job };
  });

  return { backdropJob, hideJobs, magnifyJobs, allJobs };
}

function scaleVectorLayerForPreview(layer: Layer, texScale: number): Layer {
  if (texScale >= 0.999 || !layer.vector) return layer;
  const srcW = Math.max(1, Math.round(layer.size.w * texScale));
  const srcH = Math.max(1, Math.round(layer.size.h * texScale));
  const sx = srcW / Math.max(1, layer.size.w);
  const sy = srcH / Math.max(1, layer.size.h);
  const avg = (sx + sy) / 2;
  const scaledVector = {
    shapes: layer.vector.shapes.map((shape) => ({
      ...shape,
      path: vectorPathMapped(shape.path, (p) => ({ x: p.x * sx, y: p.y * sy })),
      stroke: strokeGrown(shape.stroke, avg),
    })),
  };
  const effects = layer.effects.map((eff) => {
    if (eff.type !== 'gaussian-blur') return eff;
    return {
      ...eff,
      params: {
        ...eff.params,
        stdDevX: Math.max(0.5, Number(eff.params.stdDevX ?? 0) * sx),
        stdDevY: Math.max(0.5, Number(eff.params.stdDevY ?? 0) * sy),
      },
    };
  });
  const styles = layer.styles.map((style) => {
    if (style.type !== 'drop-shadow') return style;
    return {
      ...style,
      params: {
        ...style.params,
        distance: Math.max(1, Math.round(Number(style.params.distance ?? 0) * avg)),
        size: Math.max(1, Math.round(Number(style.params.size ?? 0) * avg)),
      },
    };
  });
  return { ...layer, sourceSize: { w: srcW, h: srcH }, vector: scaledVector, effects, styles };
}

function makeVectorLayer(
  id: string,
  name: string,
  canvasW: number,
  canvasH: number,
  shapes: readonly VectorShape[],
  maxTextureSize: number,
  options?: {
    readonly parentId?: string | null;
    readonly opacity?: number;
    readonly clipToBelow?: boolean;
    readonly effects?: Layer['effects'];
    readonly styles?: Layer['styles'];
    readonly reach?: number;
    readonly texScale?: number;
  },
): Layer | null {
  const content = validateVectorContent({ shapes: [...shapes] });
  if (!content) return null;
  const base = createRasterLayer({
    id,
    name,
    width: canvasW,
    height: canvasH,
    parentId: options?.parentId ?? null,
    opacity: options?.opacity ?? 1,
    clipToBelow: options?.clipToBelow ?? false,
  });
  if (options?.effects?.length) base.effects = [...options.effects];
  if (options?.styles?.length) base.styles = [...options.styles];
  const planned = planNewShapeLayer(base, content, maxTextureSize, options?.reach ?? 0);
  return options?.texScale && options.texScale < 1
    ? scaleVectorLayerForPreview(planned, options.texScale)
    : planned;
}

/** Builds thin, neutral, brand-free vector chrome shapes for Browser, Window, Phone, and Laptop frames. */
function buildFrameChrome(
  layout: ScreenshotLayout,
  look: ScreenshotLook,
  ids: { readonly frame: string; readonly address: string; readonly group: string },
  maxTextureSize: number,
  texScale: number,
): {
  readonly layers: Layer[];
  readonly vectorIds: string[];
  readonly textIds: string[];
  readonly frameContentKey: string;
  readonly addressContentKey: string;
} {
  const scaleTag = texScale < 1 ? `:s${roundKey(texScale)}` : '';
  if (look.frame === 'none') {
    const borderColor = layout.chromeTone === 'dark' ? '#ffffff' : '#000000';
    const borderAlpha = layout.chromeTone === 'dark' ? 0.14 : 0.1;
    const shape: VectorShape = {
      id: createId('shape'),
      path: roundedCornersRectPath(layout.screenRect, layout.screenRadii),
      fill: { color: '#000000', alpha: 0, enabled: false },
      stroke: { color: borderColor, alpha: borderAlpha, width: 1, enabled: true, align: 'inside' },
    };
    const hairline = makeVectorLayer(ids.frame, 'Frame Hairline', layout.canvasWidth, layout.canvasHeight, [shape], maxTextureSize, { texScale });
    const frameKey = `frame:none:${layout.chromeTone}:${rectKey(layout.screenRect)}:${radiiKey(layout.screenRadii)}${scaleTag}`;
    return hairline
      ? { layers: [hairline], vectorIds: [hairline.id], textIds: [], frameContentKey: frameKey, addressContentKey: '' }
      : { layers: [], vectorIds: [], textIds: [], frameContentKey: '', addressContentKey: '' };
  }

  const dark = layout.chromeTone === 'dark';
  const chromeBg = dark ? '#252528' : '#f3f3f5';
  const chromeBorder = dark ? '#45454a' : '#d2d2d7';
  const dividerColor = dark ? '#38383d' : '#dedee2';
  const dotColor = dark ? '#636368' : '#c2c2c7';
  const pillBg = dark ? '#1b1b1e' : '#ffffff';
  const pillBorder = dark ? '#36363b' : '#dcdce0';
  const textColor = dark ? '#c4c4c8' : '#4a4a4e';

  const { frameRect, screenRect, frameRadii, screenRadii, headerHeight, canvasWidth, canvasHeight, laptopBaseRect } = layout;
  const shapes: VectorShape[] = [];
  const textLayers: Layer[] = [];
  let addressContentKey = '';
  const group = createGroupLayer({ id: ids.group, name: 'Frame', width: canvasWidth, height: canvasHeight });

  if (look.frame === 'browser' || look.frame === 'window') {
    const headerRect: ScreenshotRect = { x: frameRect.x, y: frameRect.y, w: frameRect.w, h: headerHeight };
    const headerRadii: CornerRadii = { tl: frameRadii.tl, tr: frameRadii.tr, br: 0, bl: 0 };
    shapes.push({
      id: createId('shape'),
      path: roundedCornersRectPath(headerRect, headerRadii),
      fill: { color: chromeBg, alpha: 1, enabled: true },
      stroke: { color: '#000000', alpha: 0, width: 0, enabled: false },
    });

    const sepY = frameRect.y + headerHeight - 0.5;
    shapes.push({
      id: createId('shape'),
      path: linePath([{ x: frameRect.x, y: sepY }, { x: frameRect.x + frameRect.w, y: sepY }]),
      fill: { color: '#000000', alpha: 0, enabled: false },
      stroke: { color: dividerColor, alpha: 1, width: 1, enabled: true },
    });

    const dotR = Math.max(3.5, Math.min(5, headerHeight * 0.13));
    const dotY = frameRect.y + headerHeight / 2;
    const dotStartX = frameRect.x + Math.max(14, headerHeight * 0.46);
    const dotGap = dotR * 3.1;
    for (let i = 0; i < 3; i += 1) {
      shapes.push({
        id: createId('shape'),
        path: circlePath(dotStartX + i * dotGap, dotY, dotR),
        fill: { color: dotColor, alpha: 0.9, enabled: true },
        stroke: { color: '#000000', alpha: 0, width: 0, enabled: false },
      });
    }

    if (look.frame === 'browser') {
      const pillH = Math.max(18, Math.round(headerHeight * 0.62));
      const pillW = Math.max(120, Math.min(Math.round(frameRect.w * 0.52), 480));
      const pillX = Math.round(frameRect.x + (frameRect.w - pillW) / 2);
      const pillY = Math.round(frameRect.y + (headerHeight - pillH) / 2);
      const pillR = Math.round(pillH / 2);
      if (pillX > dotStartX + dotGap * 3) {
        shapes.push({
          id: createId('shape'),
          path: roundedCornersRectPath({ x: pillX, y: pillY, w: pillW, h: pillH }, { tl: pillR, tr: pillR, br: pillR, bl: pillR }),
          fill: { color: pillBg, alpha: 1, enabled: true },
          stroke: { color: pillBorder, alpha: 1, width: 1, enabled: true, align: 'inside' },
        });
        const trimmedAddress = look.browserAddress.trim();
        if (trimmedAddress.length > 0) {
          const fontSize = Math.max(10, Math.min(14, Math.round(pillH * 0.52)));
          const insetX = 10;
          const text = {
            ...createTextContent(canvasWidth, canvasHeight),
            content: trimmedAddress,
            fontFamily: 'Inter, system-ui, sans-serif',
            fontSize,
            color: textColor,
            align: 'center' as const,
            bold: false,
            fontWeight: 500,
            letterSpacing: 0,
            lineHeight: 1.15,
            // Bounded text treats `x` as the box's left edge; center alignment anchors at `x + boxWidth / 2`.
            x: Math.round(pillX + insetX),
            y: Math.round(pillY + (pillH - fontSize * 1.15) / 2),
            boxWidth: Math.max(40, pillW - insetX * 2),
            boxHeight: pillH,
            overflow: 'clip' as const,
          };
          const addressLayer = planNewPointTextLayerV1({
            ...createRasterLayer({ id: ids.address, name: 'Address', width: canvasWidth, height: canvasHeight, parentId: group.id }),
            text,
          });
          textLayers.push(addressLayer);
          addressContentKey = `addr:${trimmedAddress}:${textColor}:${fontSize}:${pillX},${pillY},${pillW},${pillH}`;
        }
      }
    }

    shapes.push({
      id: createId('shape'),
      path: roundedCornersRectPath(frameRect, frameRadii),
      fill: { color: '#000000', alpha: 0, enabled: false },
      stroke: { color: chromeBorder, alpha: 0.9, width: 1.25, enabled: true, align: 'inside' },
    });
  } else if (look.frame === 'phone') {
    const outerPath = roundedCornersRectPath(frameRect, frameRadii);
    const innerCw = roundedCornersRectPath(screenRect, screenRadii);
    const innerCcw = reverseSubpath(innerCw);
    shapes.push({
      id: createId('shape'),
      path: { subpaths: [...outerPath.subpaths, ...innerCcw.subpaths] },
      fill: { color: '#222225', alpha: 1, enabled: true },
      stroke: { color: '#525257', alpha: 0.9, width: 1.5, enabled: true, align: 'inside' },
    });
    const topSpace = screenRect.y - frameRect.y;
    const pillW = Math.max(36, Math.min(76, Math.round(frameRect.w * 0.2)));
    const pillH = Math.max(4, Math.min(7, Math.round(topSpace * 0.28)));
    const pillR = pillH / 2;
    shapes.push({
      id: createId('shape'),
      path: roundedCornersRectPath(
        { x: frameRect.x + (frameRect.w - pillW) / 2, y: frameRect.y + (topSpace - pillH) / 2, w: pillW, h: pillH },
        { tl: pillR, tr: pillR, br: pillR, bl: pillR },
      ),
      fill: { color: '#3b3b40', alpha: 1, enabled: true },
      stroke: { color: '#000000', alpha: 0, width: 0, enabled: false },
    });
    const botSpace = (frameRect.y + frameRect.h) - (screenRect.y + screenRect.h);
    const homeW = Math.max(44, Math.min(110, Math.round(frameRect.w * 0.28)));
    const homeH = Math.max(3, Math.min(4.5, Math.round(botSpace * 0.22)));
    const homeR = homeH / 2;
    shapes.push({
      id: createId('shape'),
      path: roundedCornersRectPath(
        { x: frameRect.x + (frameRect.w - homeW) / 2, y: screenRect.y + screenRect.h + (botSpace - homeH) / 2, w: homeW, h: homeH },
        { tl: homeR, tr: homeR, br: homeR, bl: homeR },
      ),
      fill: { color: '#525257', alpha: 0.85, enabled: true },
      stroke: { color: '#000000', alpha: 0, width: 0, enabled: false },
    });
  } else if (look.frame === 'laptop') {
    const outerPath = roundedCornersRectPath(frameRect, frameRadii);
    const innerCw = roundedCornersRectPath(screenRect, screenRadii);
    const innerCcw = reverseSubpath(innerCw);
    shapes.push({
      id: createId('shape'),
      path: { subpaths: [...outerPath.subpaths, ...innerCcw.subpaths] },
      fill: { color: '#202023', alpha: 1, enabled: true },
      stroke: { color: '#4d4d52', alpha: 0.9, width: 1.5, enabled: true, align: 'inside' },
    });
    const topSpace = screenRect.y - frameRect.y;
    const camR = Math.max(2, Math.min(3.5, topSpace * 0.16));
    shapes.push({
      id: createId('shape'),
      path: circlePath(frameRect.x + frameRect.w / 2, frameRect.y + topSpace / 2, camR),
      fill: { color: '#48484d', alpha: 1, enabled: true },
      stroke: { color: '#000000', alpha: 0, width: 0, enabled: false },
    });
    if (laptopBaseRect) {
      const lipR = Math.min(10, Math.round(laptopBaseRect.h * 0.65));
      shapes.push({
        id: createId('shape'),
        path: roundedCornersRectPath(laptopBaseRect, { tl: 2, tr: 2, br: lipR, bl: lipR }),
        fill: {
          color: '#d4d4d8',
          alpha: 1,
          enabled: true,
          gradient: {
            kind: 'linear',
            angleDeg: 90,
            stops: [
              { offset: 0, color: '#e4e4e7', alpha: 1 },
              { offset: 0.5, color: '#d0d0d5', alpha: 1 },
              { offset: 1, color: '#aeaeb4', alpha: 1 },
            ],
          },
        },
        stroke: { color: '#8e8e94', alpha: 0.7, width: 1, enabled: true, align: 'inside' },
      });
      const notchW = Math.max(44, Math.min(120, Math.round(laptopBaseRect.w * 0.12)));
      const notchH = Math.max(3, Math.round(laptopBaseRect.h * 0.35));
      shapes.push({
        id: createId('shape'),
        path: roundedCornersRectPath(
          { x: laptopBaseRect.x + (laptopBaseRect.w - notchW) / 2, y: laptopBaseRect.y, w: notchW, h: notchH },
          { tl: 0, tr: 0, br: notchH, bl: notchH },
        ),
        fill: { color: '#a1a1a7', alpha: 0.85, enabled: true },
        stroke: { color: '#000000', alpha: 0, width: 0, enabled: false },
      });
    }
  }

  const frameName = look.frame === 'browser' ? 'Browser Frame'
    : look.frame === 'window' ? 'Window Frame'
      : look.frame === 'phone' ? 'Phone Frame' : 'Laptop Frame';
  const frameLayer = makeVectorLayer(ids.frame, frameName, canvasWidth, canvasHeight, shapes, maxTextureSize, { parentId: group.id, texScale });
  if (!frameLayer) return { layers: [], vectorIds: [], textIds: [], frameContentKey: '', addressContentKey: '' };

  const frameContentKey = `frame:${look.frame}:${layout.chromeTone}:${rectKey(frameRect)}:${rectKey(screenRect)}:${radiiKey(frameRadii)}:${radiiKey(screenRadii)}:${headerHeight}:${laptopBaseRect ? rectKey(laptopBaseRect) : ''}${scaleTag}`;
  return {
    layers: [group, frameLayer, ...textLayers],
    vectorIds: [frameLayer.id],
    textIds: textLayers.map((l) => l.id),
    frameContentKey,
    addressContentKey,
  };
}

/**
 * Builds the complete live-layer `Document` plan for both instant transient preview
 * and atomic 1-Undo-step Keep commit.
 */
export function buildScreenshotDocumentPlan(input: {
  readonly before: Document;
  readonly sourcePixels?: ScreenshotPixelBuffer | null;
  readonly analysis: ScreenshotAnalysis;
  readonly look: ScreenshotLook;
  readonly annotations: readonly ScreenshotAnnotation[];
  readonly backdropPhoto: ScreenshotPixelBuffer | null;
  readonly backdropPhotoKey?: string;
  readonly renderedPatches?: ReadonlyMap<string, ScreenshotPixelBuffer>;
  readonly previewMaxEdge?: number;
  readonly reuseLayerIds?: ReadonlyMap<string, string>;
  readonly maxTextureSize: number;
  readonly idPrefix: string;
}): ScreenshotDocumentPlan {
  const {
    analysis,
    annotations,
    backdropPhoto,
    backdropPhotoKey,
    before,
    idPrefix,
    look,
    maxTextureSize,
    previewMaxEdge,
    renderedPatches,
    reuseLayerIds,
    sourcePixels,
  } = input;
  const layout = computeScreenshotLayout(analysis, look, maxTextureSize);
  const { canvasWidth, canvasHeight, activeSourceRect, scale, screenRect, frameRect, laptopBaseRect, screenRadii, frameRadii } = layout;

  const isPreview = typeof previewMaxEdge === 'number' && previewMaxEdge > 0;
  const maxDim = Math.max(1, canvasWidth, canvasHeight);
  const texScale = isPreview && maxDim > previewMaxEdge
    ? previewMaxEdge / maxDim
    : 1;
  // Keep ordinary screenshots (<=2400 px) at 1:1 native textures; on >2400 px canvases (e.g. 24 MP)
  // bound full-canvas vector helpers so Keep stays fast and well inside the session memory ceiling.
  const bgTexScale = isPreview ? texScale : (maxDim > 2400 ? 1024 / maxDim : 1);
  const shadowTexScale = isPreview ? texScale : (maxDim > 2400 ? 1400 / maxDim : 1);
  const helperTexScale = isPreview ? texScale : (maxDim > 2400 ? 2048 / maxDim : 1);
  const scaleTag = texScale < 1 ? `:s${roundKey(texScale)}` : '';
  const helperScaleTag = helperTexScale < 1 ? `:s${roundKey(helperTexScale)}` : '';

  const patchSpec = collectScreenshotPatchJobs({
    layout,
    look,
    annotations,
    hasBackdropPhoto: Boolean(backdropPhoto),
    backdropPhotoKey,
    preview: isPreview,
  });

  const createdLayerIds: string[] = [];
  const rasterUploads: PlannedRasterUpload[] = [];
  const vectorLayerIds: string[] = [];
  const textLayerIds: string[] = [];
  const reusedLayerIds: string[] = [];
  const layerContentKeys = new Map<string, string>();
  const layers: Layer[] = [];
  let seq = 0;
  const nextId = (tag: string) => `${idPrefix}-${tag}-${++seq}`;

  const resolveLayerId = (tag: string, contentKey: string): { readonly id: string; readonly reused: boolean } => {
    const existing = reuseLayerIds?.get(contentKey);
    if (existing) return { id: existing, reused: true };
    return { id: nextId(tag), reused: false };
  };

  // 1. Calm Background layer (Softened gradient, Plain color, or User Photo with live Gaussian Blur).
  if (patchSpec.backdropJob) {
    const bgJob = patchSpec.backdropJob;
    const cover = renderedPatches?.get(bgJob.key)
      ?? (backdropPhoto ? renderBackdropCoverPixels(backdropPhoto, bgJob.targetW, bgJob.targetH, bgJob.maxEdge) : null);
    if (cover) {
      const bgKey = `tex:${bgJob.key}`;
      const { id: bgId, reused } = resolveLayerId('bg', bgKey);
      const bgLayer = createRasterLayer({
        id: bgId,
        name: 'Background Photo',
        width: canvasWidth,
        height: canvasHeight,
        sourceSize: { w: cover.width, h: cover.height },
      });
      if (look.photoBlur > 0) {
        const blur = createNewAdjustmentNode('gaussian-blur');
        const scaledBlur = Math.max(1, Math.round(look.photoBlur * (cover.width / Math.max(1, canvasWidth))));
        blur.params.stdDevX = scaledBlur;
        blur.params.stdDevY = scaledBlur;
        bgLayer.effects = [blur];
      }
      layers.push(bgLayer);
      createdLayerIds.push(bgId);
      layerContentKeys.set(bgId, bgKey);
      if (reused) reusedLayerIds.push(bgId);
      else rasterUploads.push({ layerId: bgId, pixels: cover });
    }
  } else {
    const softened = analysis.softenedOptions[look.softenedIndex] ?? analysis.softenedOptions[0]!;
    const bgKey = look.backgroundMode === 'softened'
      ? `bg:soft:${softened.from}:${softened.to}:${softened.angleDeg}:${canvasWidth},${canvasHeight}${scaleTag}`
      : `bg:plain:${look.plainColor}:${canvasWidth},${canvasHeight}${scaleTag}`;
    const { id: bgId, reused } = resolveLayerId('bg', bgKey);
    const bgShape: VectorShape = {
      id: createId('shape'),
      path: roundedCornersRectPath({ x: 0, y: 0, w: canvasWidth, h: canvasHeight }, { tl: 0, tr: 0, br: 0, bl: 0 }),
      fill: look.backgroundMode === 'softened'
        ? {
          color: softened.from,
          alpha: 1,
          enabled: true,
          gradient: {
            kind: 'linear',
            angleDeg: softened.angleDeg,
            stops: [
              { offset: 0, color: softened.from, alpha: 1 },
              { offset: 1, color: softened.to, alpha: 1 },
            ],
          },
        }
        : { color: look.plainColor, alpha: 1, enabled: true },
      stroke: { color: '#000000', alpha: 0, width: 0, enabled: false },
    };
    const bgLayer = makeVectorLayer(bgId, 'Background', canvasWidth, canvasHeight, [bgShape], maxTextureSize, { texScale: bgTexScale });
    if (bgLayer) {
      layers.push(bgLayer);
      createdLayerIds.push(bgId);
      layerContentKeys.set(bgId, bgKey);
      if (reused) reusedLayerIds.push(bgId);
      else vectorLayerIds.push(bgId);
    }
  }

  // 2. Soft studio shadow below the frame (live Vector shape + live RGBA16F Gaussian Blur).
  if (look.shadow !== 'none') {
    const deep = look.shadow === 'deep';
    const short = Math.min(frameRect.w, frameRect.h);
    const blurStd = Math.max(14, Math.min(deep ? 58 : 38, Math.round(short * (deep ? 0.055 : 0.036))));
    const dropY = Math.max(8, Math.round(blurStd * 0.52));
    const insetX = Math.max(4, Math.round(blurStd * 0.22));
    const shadowBox: ScreenshotRect = {
      x: frameRect.x + insetX,
      y: frameRect.y + dropY,
      w: Math.max(8, frameRect.w - insetX * 2),
      h: Math.max(8, frameRect.h - Math.round(dropY * 0.35)),
    };
    const shadowKey = `shadow:${look.shadow}:${rectKey(shadowBox)}:${radiiKey(frameRadii)}:${blurStd}:${laptopBaseRect ? rectKey(laptopBaseRect) : ''}${scaleTag}`;
    const { id: shadowId, reused } = resolveLayerId('shadow', shadowKey);
    const shadowShapes: VectorShape[] = [{
      id: createId('shape'),
      path: roundedCornersRectPath(shadowBox, frameRadii),
      fill: { color: '#000000', alpha: deep ? 0.42 : 0.28, enabled: true },
      stroke: { color: '#000000', alpha: 0, width: 0, enabled: false },
    }];
    if (laptopBaseRect) {
      shadowShapes.push({
        id: createId('shape'),
        path: roundedCornersRectPath(
          { x: laptopBaseRect.x + 8, y: laptopBaseRect.y + laptopBaseRect.h * 0.5, w: Math.max(8, laptopBaseRect.w - 16), h: Math.max(8, laptopBaseRect.h * 0.9) },
          { tl: 6, tr: 6, br: 6, bl: 6 },
        ),
        fill: { color: '#000000', alpha: deep ? 0.34 : 0.24, enabled: true },
        stroke: { color: '#000000', alpha: 0, width: 0, enabled: false },
      });
    }
    const blur = createNewAdjustmentNode('gaussian-blur');
    blur.params.stdDevX = blurStd;
    blur.params.stdDevY = blurStd;
    const reach = Math.ceil(blurStd * 3);
    const shadowLayer = makeVectorLayer(shadowId, 'Shadow', canvasWidth, canvasHeight, shadowShapes, maxTextureSize, {
      effects: [blur],
      reach,
      texScale: shadowTexScale,
    });
    if (shadowLayer) {
      layers.push(shadowLayer);
      createdLayerIds.push(shadowId);
      layerContentKeys.set(shadowId, shadowKey);
      if (reused) reusedLayerIds.push(shadowId);
      else vectorLayerIds.push(shadowId);
    }
  }

  // 3. Screenshot Clip Shape (base of clipping run) + live original Screenshot layer(s) clipped inside.
  const clipKey = `clip:${rectKey(screenRect)}:${radiiKey(screenRadii)}${helperScaleTag}`;
  const { id: clipId, reused: clipReused } = resolveLayerId('clip', clipKey);
  const clipShape: VectorShape = {
    id: createId('shape'),
    path: roundedCornersRectPath(screenRect, screenRadii),
    fill: { color: '#ffffff', alpha: 1, enabled: true },
    stroke: { color: '#000000', alpha: 0, width: 0, enabled: false },
  };
  const clipLayer = makeVectorLayer(clipId, 'Screenshot Mask', canvasWidth, canvasHeight, [clipShape], maxTextureSize, { texScale: helperTexScale });
  if (clipLayer) {
    layers.push(clipLayer);
    createdLayerIds.push(clipId);
    layerContentKeys.set(clipId, clipKey);
    if (clipReused) reusedLayerIds.push(clipId);
    else vectorLayerIds.push(clipId);
  }

  const mapSourceLayer = (layer: Layer, parentId: string | null, clipToBelow: boolean): Layer => {
    if (layer.type === 'group') {
      return {
        ...layer,
        parentId,
        clipToBelow,
        size: { w: canvasWidth, h: canvasHeight },
        sourceSize: { w: canvasWidth, h: canvasHeight },
      };
    }
    return {
      ...layer,
      parentId,
      clipToBelow,
      offset: {
        x: screenRect.x + (layer.offset.x - activeSourceRect.x) * scale,
        y: screenRect.y + (layer.offset.y - activeSourceRect.y) * scale,
      },
      size: {
        w: layer.size.w * scale,
        h: layer.size.h * scale,
      },
    };
  };

  if (before.layers.length === 1) {
    layers.push(mapSourceLayer(before.layers[0]!, null, true));
  } else {
    const shotGroupId = nextId('shot-group');
    const shotGroup = createGroupLayer({
      id: shotGroupId,
      name: 'Screenshot',
      width: canvasWidth,
      height: canvasHeight,
      blendMode: 'normal',
      clipToBelow: true,
    });
    layers.push(shotGroup);
    createdLayerIds.push(shotGroupId);
    for (const existing of before.layers) {
      layers.push(mapSourceLayer(existing, existing.parentId ?? shotGroupId, existing.clipToBelow));
    }
  }

  // 4. Clipped in-screenshot annotations: Hide layers (irreversible pixels) & live vector Highlight Dim scrim.
  const highlights = annotations.filter((a): a is HighlightAnnotation => a.kind === 'highlight');
  const arrows = annotations.filter((a): a is ArrowAnnotation => a.kind === 'arrow');
  const steps = annotations.filter((a): a is StepAnnotation => a.kind === 'step');

  patchSpec.hideJobs.forEach(({ dispRect, job }, index) => {
    const hideKey = `tex:${job.key}`;
    const { id: hideId, reused } = resolveLayerId('hide', hideKey);
    const pixels = renderedPatches?.get(job.key)
      ?? (sourcePixels ? renderIrreversibleHidePixels(sourcePixels, job.srcRect, job.outWidth, job.outHeight, job.style, job.solidColor) : null);
    if (!pixels && !reused) return;
    const layer = createRasterLayer({
      id: hideId,
      name: `Hide ${index + 1}`,
      width: dispRect.w,
      height: dispRect.h,
      sourceSize: { w: pixels?.width ?? job.outWidth, h: pixels?.height ?? job.outHeight },
      offset: { x: dispRect.x, y: dispRect.y },
      clipToBelow: true,
    });
    layers.push(layer);
    createdLayerIds.push(hideId);
    layerContentKeys.set(hideId, hideKey);
    if (reused) reusedLayerIds.push(hideId);
    else if (pixels) rasterUploads.push({ layerId: hideId, pixels });
  });

  if (highlights.length > 0) {
    const holes: ScreenshotRect[] = highlights.map((hl) => ({
      x: screenRect.x + hl.x * screenRect.w,
      y: screenRect.y + hl.y * screenRect.h,
      w: Math.max(4, hl.w * screenRect.w),
      h: Math.max(4, hl.h * screenRect.h),
    }));
    const holeRadius = Math.max(4, Math.min(18, Math.round(Math.min(screenRect.w, screenRect.h) * 0.012)));
    const dimKey = `hl-dim:${rectKey(screenRect)}:${holeRadius}:${holes.map(rectKey).join('|')}${helperScaleTag}`;
    const { id: dimId, reused } = resolveLayerId('hl-dim', dimKey);
    const dimShape: VectorShape = {
      id: createId('shape'),
      path: buildHighlightDimPath(screenRect, holes, holeRadius),
      fill: { color: '#0c0c0e', alpha: 0.44, enabled: true },
      stroke: { color: '#000000', alpha: 0, width: 0, enabled: false },
    };
    const dimLayer = makeVectorLayer(dimId, 'Highlight Dim', canvasWidth, canvasHeight, [dimShape], maxTextureSize, {
      clipToBelow: true,
      texScale: helperTexScale,
    });
    if (dimLayer) {
      layers.push(dimLayer);
      createdLayerIds.push(dimId);
      layerContentKeys.set(dimId, dimKey);
      if (reused) reusedLayerIds.push(dimId);
      else vectorLayerIds.push(dimId);
    }
  }

  // 5. Thin neutral Frame chrome (Browser / Window / Phone / Laptop, or subtle 1px hairline).
  const tentativeFrameKey = look.frame === 'none'
    ? `frame:none:${layout.chromeTone}:${rectKey(layout.screenRect)}:${radiiKey(layout.screenRadii)}${helperScaleTag}`
    : `frame:${look.frame}:${layout.chromeTone}:${rectKey(frameRect)}:${rectKey(screenRect)}:${radiiKey(frameRadii)}:${radiiKey(screenRadii)}:${layout.headerHeight}:${laptopBaseRect ? rectKey(laptopBaseRect) : ''}${helperScaleTag}`;
  const { id: frameId, reused: frameReused } = resolveLayerId('frame', tentativeFrameKey);
  const frameBuilt = buildFrameChrome(
    layout,
    look,
    { group: nextId('frame-group'), frame: frameId, address: nextId('address') },
    maxTextureSize,
    helperTexScale,
  );
  for (const layer of frameBuilt.layers) {
    layers.push(layer);
    createdLayerIds.push(layer.id);
  }
  for (const vid of frameBuilt.vectorIds) {
    layerContentKeys.set(vid, frameBuilt.frameContentKey);
    if (frameReused && vid === frameId) reusedLayerIds.push(vid);
    else vectorLayerIds.push(vid);
  }
  for (const tid of frameBuilt.textIds) {
    const existingAddr = frameBuilt.addressContentKey ? reuseLayerIds?.get(frameBuilt.addressContentKey) : undefined;
    if (existingAddr) {
      const idx = layers.findIndex((l) => l.id === tid);
      if (idx >= 0) layers[idx] = { ...layers[idx]!, id: existingAddr };
      const cIdx = createdLayerIds.indexOf(tid);
      if (cIdx >= 0) createdLayerIds[cIdx] = existingAddr;
      layerContentKeys.set(existingAddr, frameBuilt.addressContentKey);
      reusedLayerIds.push(existingAddr);
    } else {
      if (frameBuilt.addressContentKey) layerContentKeys.set(tid, frameBuilt.addressContentKey);
      textLayerIds.push(tid);
    }
  }

  // 6. Floating Explain Annotations group (Highlight frames, Magnify loupes + lines, Arrows, Steps).
  const hasFloatingAnnotations = highlights.length > 0 || patchSpec.magnifyJobs.length > 0 || arrows.length > 0 || steps.length > 0;
  if (hasFloatingAnnotations) {
    const annGroupId = nextId('ann-group');
    const annGroup = createGroupLayer({ id: annGroupId, name: 'Annotations', width: canvasWidth, height: canvasHeight });
    layers.push(annGroup);
    createdLayerIds.push(annGroupId);

    if (highlights.length > 0) {
      const hlRadius = Math.max(4, Math.min(18, Math.round(Math.min(screenRect.w, screenRect.h) * 0.012)));
      const hlStrokeW = Math.max(2, Math.min(12, Math.round(Math.min(screenRect.w, screenRect.h) * 0.0038)));
      const hlKey = `hl-frame:${hlRadius}:${hlStrokeW}:${highlights.map((h) => `${roundKey(h.x)},${roundKey(h.y)},${roundKey(h.w)},${roundKey(h.h)},${h.color}`).join('|')}:${rectKey(screenRect)}${helperScaleTag}`;
      const { id: hlFrameId, reused } = resolveLayerId('hl-frame', hlKey);
      const hlShapes: VectorShape[] = highlights.map((hl) => ({
        id: createId('shape'),
        path: roundedCornersRectPath(
          {
            x: screenRect.x + hl.x * screenRect.w,
            y: screenRect.y + hl.y * screenRect.h,
            w: Math.max(4, hl.w * screenRect.w),
            h: Math.max(4, hl.h * screenRect.h),
          },
          { tl: hlRadius, tr: hlRadius, br: hlRadius, bl: hlRadius },
        ),
        fill: { color: '#000000', alpha: 0, enabled: false },
        stroke: { color: hl.color, alpha: 0.96, width: hlStrokeW, enabled: true, align: 'outside', join: 'round' },
      }));
      const hlFrameLayer = makeVectorLayer(hlFrameId, 'Highlight Frame', canvasWidth, canvasHeight, hlShapes, maxTextureSize, {
        parentId: annGroupId,
        texScale: helperTexScale,
      });
      if (hlFrameLayer) {
        layers.push(hlFrameLayer);
        createdLayerIds.push(hlFrameId);
        layerContentKeys.set(hlFrameId, hlKey);
        if (reused) reusedLayerIds.push(hlFrameId);
        else vectorLayerIds.push(hlFrameId);
      }
    }

    const shortCanvas = Math.min(screenRect.w, screenRect.h);
    patchSpec.magnifyJobs.forEach(({ job, loupeR, lx, ly, targetR, tx, ty }, index) => {
      const dx = lx - tx;
      const dy = ly - ty;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;

      const lineColor = layout.chromeTone === 'dark' ? '#e5e5ea' : '#2c2c2e';
      const magStrokeW = Math.max(2, Math.min(10, Math.round(shortCanvas * 0.003)));
      const lineKey = `mag-line:${Math.round(tx)},${Math.round(ty)},${Math.round(lx)},${Math.round(ly)},${targetR},${loupeR},${magStrokeW},${lineColor}${helperScaleTag}`;
      const { id: lineId, reused: lineReused } = resolveLayerId('mag-line', lineKey);
      const lineShapes: VectorShape[] = [{
        id: createId('shape'),
        path: circlePath(tx, ty, targetR),
        fill: { color: '#000000', alpha: 0, enabled: false },
        stroke: { color: lineColor, alpha: 0.92, width: magStrokeW, enabled: true, dash: { pattern: [Math.round(magStrokeW * 2.5), Math.round(magStrokeW * 2)], offset: 0 } },
      }];
      if (dist > targetR + loupeR + 2) {
        lineShapes.push({
          id: createId('shape'),
          path: linePath([
            { x: tx + ux * targetR, y: ty + uy * targetR },
            { x: lx - ux * loupeR, y: ly - uy * loupeR },
          ]),
          fill: { color: '#000000', alpha: 0, enabled: false },
          stroke: { color: lineColor, alpha: 0.9, width: magStrokeW, enabled: true, cap: 'round' },
        });
      }
      const lineLayer = makeVectorLayer(lineId, `Magnify ${index + 1} Line`, canvasWidth, canvasHeight, lineShapes, maxTextureSize, {
        parentId: annGroupId,
        texScale: helperTexScale,
      });
      if (lineLayer) {
        layers.push(lineLayer);
        createdLayerIds.push(lineId);
        layerContentKeys.set(lineId, lineKey);
        if (lineReused) reusedLayerIds.push(lineId);
        else vectorLayerIds.push(lineId);
      }

      const loupeKey = `tex:${job.key}`;
      const { id: loupeId, reused: loupeReused } = resolveLayerId('mag-loupe', loupeKey);
      const loupePixels = renderedPatches?.get(job.key)
        ?? (sourcePixels
          ? renderMagnifyLoupePixels(
            sourcePixels,
            job.activeRect,
            job.targetU,
            job.targetV,
            job.sourceRadiusPx,
            job.loupeDiameterPx,
            job.hides,
            job.chromeTone,
          )
          : null);
      if (loupePixels || loupeReused) {
        const displayDiam = loupeR * 2;
        const loupeLayer = createRasterLayer({
          id: loupeId,
          name: `Magnify ${index + 1}`,
          width: displayDiam,
          height: displayDiam,
          sourceSize: { w: loupePixels?.width ?? job.loupeDiameterPx, h: loupePixels?.height ?? job.loupeDiameterPx },
          offset: { x: Math.round(lx - displayDiam / 2), y: Math.round(ly - displayDiam / 2) },
          parentId: annGroupId,
        });
        const dropShadow = createLayerStyle('drop-shadow');
        dropShadow.params = { color: '#000000', opacity: 0.34, distance: 6, angle: 90, size: 16 };
        loupeLayer.styles = [dropShadow];
        layers.push(loupeLayer);
        createdLayerIds.push(loupeId);
        layerContentKeys.set(loupeId, loupeKey);
        if (loupeReused) reusedLayerIds.push(loupeId);
        else if (loupePixels) rasterUploads.push({ layerId: loupeId, pixels: loupePixels });
      }
    });

    arrows.forEach((arrow, index) => {
      const ax = screenRect.x + arrow.fromX * screenRect.w;
      const ay = screenRect.y + arrow.fromY * screenRect.h;
      const bx = screenRect.x + arrow.toX * screenRect.w;
      const by = screenRect.y + arrow.toY * screenRect.h;
      const strokeW = Math.max(3, Math.min(16, Math.round(shortCanvas * 0.0052)));
      const arrowKey = `arrow:${arrow.id}:${Math.round(ax)},${Math.round(ay)},${Math.round(bx)},${Math.round(by)},${arrow.color},${strokeW}${scaleTag}`;
      const { id: arrowId, reused } = resolveLayerId('arrow', arrowKey);
      const arrowShape: VectorShape = {
        id: createId('shape'),
        path: linePath([{ x: ax, y: ay }, { x: bx, y: by }]),
        fill: { color: '#000000', alpha: 0, enabled: false },
        stroke: {
          color: arrow.color,
          alpha: 1,
          width: strokeW,
          enabled: true,
          cap: 'round',
          join: 'round',
          heads: 'end',
        },
      };
      const shadow = createLayerStyle('drop-shadow');
      shadow.params = { color: '#000000', opacity: 0.32, distance: 2, angle: 90, size: 6 };
      const arrowLayer = makeVectorLayer(arrowId, `Arrow ${index + 1}`, canvasWidth, canvasHeight, [arrowShape], maxTextureSize, {
        parentId: annGroupId,
        styles: [shadow],
        texScale,
      });
      if (arrowLayer) {
        layers.push(arrowLayer);
        createdLayerIds.push(arrowId);
        layerContentKeys.set(arrowId, arrowKey);
        if (reused) reusedLayerIds.push(arrowId);
        else vectorLayerIds.push(arrowId);
      }
    });

    const stepR = Math.max(13, Math.min(48, Math.round(shortCanvas * 0.022)));
    steps.forEach((step) => {
      const sx = Math.round(screenRect.x + step.x * screenRect.w);
      const sy = Math.round(screenRect.y + step.y * screenRect.h);
      const stepGroupId = nextId('step-group');
      const stepGroup = createGroupLayer({
        id: stepGroupId,
        name: `Step ${step.number}`,
        width: canvasWidth,
        height: canvasHeight,
        parentId: annGroupId,
      });
      const lowerColor = step.color.toLowerCase();
      const isWhiteFill = lowerColor === '#f5f5f7' || lowerColor === '#ffffff';
      const ink = isWhiteFill ? '#161616' : (lowerColor === '#e6574a' ? '#ffffff' : inkThatReadsOn(step.color));
      const ringColor = isWhiteFill ? '#161616' : '#ffffff';
      const ringW = Math.max(2, Math.min(4, Math.round(stepR * 0.13)));
      const circleKey = `step-c:${step.id}:${sx},${sy},${stepR},${step.color},${ringColor},${ringW}${scaleTag}`;
      const { id: circleId, reused: circleReused } = resolveLayerId('step-circle', circleKey);
      const circleShape: VectorShape = {
        id: createId('shape'),
        path: circlePath(sx, sy, stepR),
        fill: { color: step.color, alpha: 1, enabled: true },
        stroke: { color: ringColor, alpha: 0.94, width: ringW, enabled: true, align: 'outside' },
      };
      const shadow = createLayerStyle('drop-shadow');
      shadow.params = { color: '#000000', opacity: 0.3, distance: 3, angle: 90, size: 8 };
      const circleLayer = makeVectorLayer(circleId, `Step ${step.number} Circle`, canvasWidth, canvasHeight, [circleShape], maxTextureSize, {
        parentId: stepGroupId,
        styles: [shadow],
        texScale,
      });
      const label = String(step.number);
      const fontSize = Math.round(stepR * (label.length > 1 ? 0.96 : 1.15));
      const textKey = `step-t:${step.id}:${label}:${sx},${sy},${fontSize},${ink}`;
      const { id: textId, reused: textReused } = resolveLayerId('step-num', textKey);
      const textContent = {
        ...createTextContent(canvasWidth, canvasHeight),
        content: label,
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize,
        color: ink,
        align: 'center' as const,
        bold: true,
        fontWeight: 700,
        letterSpacing: 0,
        lineHeight: 1.0,
        x: sx,
        y: Math.round(sy - fontSize * 0.56),
        overflow: 'visible' as const,
      };
      const textLayer = planNewPointTextLayerV1({
        ...createRasterLayer({ id: textId, name: label, width: canvasWidth, height: canvasHeight, parentId: stepGroupId }),
        text: textContent,
      });

      if (circleLayer) {
        layers.push(stepGroup, circleLayer, textLayer);
        createdLayerIds.push(stepGroupId, circleId, textId);
        layerContentKeys.set(circleId, circleKey);
        layerContentKeys.set(textId, textKey);
        if (circleReused) reusedLayerIds.push(circleId);
        else vectorLayerIds.push(circleId);
        if (textReused) reusedLayerIds.push(textId);
        else textLayerIds.push(textId);
      }
    });
  }

  // Select Background after commit so Move-tool bounds never draw across the screenshot or its callouts.
  const activeLayerId = layers.find((l) => l.name === 'Background' || l.name === 'Background Photo')?.id
    ?? layers.at(-1)?.id
    ?? null;
  const after: Document = {
    ...before,
    width: canvasWidth,
    height: canvasHeight,
    layers,
    activeLayerId,
    selection: null,
  };

  return {
    layout,
    after,
    createdLayerIds,
    rasterUploads,
    vectorLayerIds,
    textLayerIds,
    reusedLayerIds,
    layerContentKeys,
  };
}
