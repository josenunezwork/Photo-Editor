import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import { layerSourceSize } from '@/model/Layer';
import { layerMaskInEffect, type MaskProperties } from '@/lib/layer/maskProperties';
import { remapAdjustmentAreas, unitRectMap } from '@/model/AdjustmentArea';
import type { Selection } from '@/model/Selection';

import { areaReach } from './ops/areaLightness';
import { effectStackSpatialPadPx } from './ops/opSpatialClass';
import { getOpDefinition } from './ops/registry';
import { shadowsHighlightsGrid, shadowsHighlightsRadius } from './ops/shadowsHighlights';

const PIXEL_PARAMS: Partial<Record<AdjustmentNode['type'], readonly string[]>> = {
  'gaussian-blur': ['stdDevX', 'stdDevY'],
  'unsharp-mask': ['stdDev'],
  sharpen: ['stdDev'],
  'film-grain': ['size'],
  glow: ['radius'],
  'shadows-highlights': ['radius'],
  'box-blur': ['radiusX', 'radiusY'],
  'motion-blur': ['distance'],
  pixelize: ['sizeX', 'sizeY', 'offsetX', 'offsetY'],
  'high-pass': ['radius'],
  clarity: ['radius'],
  'smooth-skin': ['spotSize'],
  spread: ['amountX', 'amountY'],
  halftone: ['dotSize'],
  'oil-paint': ['radius'],
  scanlines: ['lineSize', 'rgbOffset'],
  waves: ['wavelength', 'amplitude'],
  ripple: ['wavelength', 'amplitude'],
  'tilt-shift': ['blur'],
  emboss: ['depth'],
  'chromatic-aberration': ['amount'],
};

/**
 * Ops whose fragment shaders evaluate normalized `vUv` directly without `uGlOrigin`/`uDocSize`.
 * When any of these is enabled on a pre-edited document, draft preview renders the full scaled frame.
 */
const NON_WINDOWABLE_UV_OPS = new Set<AdjustmentNode['type']>([
  'halftone',
  'dither',
  'clouds',
  'lens-flare',
  'light-leak',
  'noise-rgb',
  'noise-hsv',
]);

export const ASK_STARTER_THUMBNAIL_CSS_PX = 160;
const MIN_WINDOWING_SCALED_PIXELS = 1_500_000;

export interface AskDraftPreviewWindow {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fullWidth: number;
  readonly fullHeight: number;
  readonly cropped: boolean;
}

export interface AskDraftSelectionCache {
  source: Selection;
  key: string;
  scaled: Selection;
}

/** The preview grid tracks physical display pixels, up to the original image and device limit. */
export function askDraftPreviewScale(document: Pick<Document, 'width' | 'height'>, viewport: Viewport, canvas: CanvasSize, maxTextureSize: number): number {
  const requested = Math.max(0, viewport.zoom * canvas.dpr);
  return Math.min(1, Math.max(1 / Math.min(document.width, document.height), requested), maxTextureSize / Math.max(document.width, document.height));
}

/** Effects that compare a pixel with its neighbours: on an already shrunk photo they find other detail than Keep does. */
const DETAIL_OPS = new Set<AdjustmentNode['type']>(['sharpen', 'unsharp-mask', 'clarity']);

/** Largest photo a draft draws whole at its own size: 48 MP cameras. Such a frame costs what the settled one does. */
const DRAFT_DETAIL_PHOTO_MAX_PIXELS = 50_000_000;
/**
 * Most visible photo pixels drawn through a separate window. Past it, making the window's copies at the start of a drag
 * stalls longer (70 to 100 ms at 12 MP) than drawing the whole photo on textures that already exist.
 */
const DRAFT_DETAIL_WINDOW_MAX_PIXELS = 4_000_000;

/** True when a visible layer carries an enabled effect whose draft must run at photo size to match Keep. */
export function hasDraftDetail(document: Document): boolean {
  return document.layers.some(layer => layer.visible && layer.effects.some(effect => effect.enabled && DETAIL_OPS.has(effect.type)));
}

/** What a draft is drawn from: the screen-sized copy, the visible part at photo size, or the whole photo. */
export type DraftDetailRoute = 'screen' | 'window' | 'photo';

/**
 * Keep sharpens the photo and the canvas then shrinks it to the screen; sharpening the shrunk copy instead drew fine
 * lines up to a third harder or softer than the kept picture. So a draft with Sharpen, Unsharp Mask or Clarity runs at
 * photo size where that is affordable, and as every other draft where it is not. A scale between the two is no
 * compromise: it shrinks twice and missed the kept picture by more than the screen-sized copy did.
 * The answer depends on zoom and canvas size, not on pan or slider values, so a drag never changes route.
 */
export function draftDetailRoute(document: Document, viewport: Viewport, canvas: CanvasSize, maxTextureSize: number): DraftDetailRoute {
  if (
    askDraftPreviewScale(document, viewport, canvas, maxTextureSize) >= 0.999
    || Math.max(document.width, document.height) > maxTextureSize
    || !hasDraftDetail(document)
  ) {
    return 'screen';
  }
  const photo = document.width * document.height;
  const visible = Math.min(document.width, canvas.width / viewport.zoom) * Math.min(document.height, canvas.height / viewport.zoom);
  if (
    visible <= DRAFT_DETAIL_WINDOW_MAX_PIXELS
    && visible <= photo / 2
    && documentWindowSpatialPadPx(document, 1, document.width, document.height) !== null
  ) {
    return 'window';
  }
  return photo <= DRAFT_DETAIL_PHOTO_MAX_PIXELS ? 'photo' : 'screen';
}

/**
 * Thumbnail scale for Ask starting points: fits the longest document edge into
 * `longEdge` device pixels without upscaling small images or exceeding the GL limit.
 */
export function askStarterThumbnailScale(
  document: Pick<Document, 'width' | 'height'>,
  longEdge: number,
  maxTextureSize: number,
): number {
  const longest = Math.max(1, document.width, document.height);
  const shortest = Math.max(1, Math.min(document.width, document.height));
  const safeEdge = Number.isFinite(longEdge) && longEdge > 0 ? longEdge : ASK_STARTER_THUMBNAIL_CSS_PX;
  return Math.min(1, Math.max(1 / shortest, safeEdge / longest), maxTextureSize / longest);
}

/**
 * True when screen-resolution preview does strictly less pixel work than a full-document render
 * (either fit/zoomed-out downscaling or a cropped visible viewport window at high zoom).
 */
export function shouldPreviewAtViewport(
  document: Document,
  viewport: Viewport,
  canvas: CanvasSize,
  maxTextureSize: number,
  previous: AskDraftPreviewWindow | null = null,
): boolean {
  const scale = askDraftPreviewScale(document, viewport, canvas, maxTextureSize);
  if (scale < 0.999) {
    return true;
  }
  return resolveAskDraftPreviewWindow(document, scale, viewport, canvas, previous).cropped;
}

/** `scale` is one factor, or one per texture axis for a stretched layer. */
export function scaleAdjustmentEffectsForPreview(
  effects: readonly AdjustmentNode[],
  scale: number | { readonly x: number; readonly y: number },
  croppedFullSize: { readonly width: number; readonly height: number } | null = null,
): AdjustmentNode[] {
  const { x, y } = typeof scale === 'number' ? { x: scale, y: scale } : scale;
  const even = x === y ? x : Math.sqrt(x * y);
  return effects.map(effect => {
    const params = { ...effect.params };
    for (const key of PIXEL_PARAMS[effect.type] ?? []) {
      const value = params[key] ?? getOpDefinition(effect.type).params.find(spec => spec.name === key)?.defaultValue;
      if (typeof value === 'number') params[key] = value * (key.endsWith('X') ? x : key.endsWith('Y') ? y : even);
    }
    // `shadows-highlights` with `radius <= 0` derives its blur sigma from image dimensions;
    // preserve the full scaled document sigma when rendering a cropped viewport window.
    if (croppedFullSize && effect.type === 'shadows-highlights') {
      const explicit = typeof params.radius === 'number' ? params.radius : 0;
      if (explicit <= 0) {
        params.radius = shadowsHighlightsRadius({ ...effect, params }, croppedFullSize.width, croppedFullSize.height);
      }
    }
    return { ...effect, params };
  });
}

function previewEffectPadPx(
  effect: AdjustmentNode,
  fullSize: { readonly w: number; readonly h: number },
): number | null {
  if (!effect.enabled) return 0;
  switch (effect.type) {
    case 'gaussian-blur': {
      const sx = typeof effect.params.stdDevX === 'number' ? Math.max(0, effect.params.stdDevX) : 1.5;
      const sy = typeof effect.params.stdDevY === 'number' ? Math.max(0, effect.params.stdDevY) : 1.5;
      const maxS = Math.max(sx, sy);
      return maxS <= 1e-6 ? 0 : Math.ceil(3.25 * maxS) + 4;
    }
    case 'shadows-highlights': {
      const grid = shadowsHighlightsGrid(effect, fullSize.w, fullSize.h);
      if (grid) return areaReach(grid);
      const radius = shadowsHighlightsRadius(effect, fullSize.w, fullSize.h);
      return radius <= 1e-6 ? 0 : Math.ceil(3.25 * radius) + 4;
    }
    case 'unsharp-mask': {
      const s = typeof effect.params.stdDev === 'number' ? Math.max(0, effect.params.stdDev) : 3;
      return s <= 1e-6 ? 0 : Math.ceil(3.25 * s) + 4;
    }
    case 'high-pass':
    case 'clarity': {
      const r = typeof effect.params.radius === 'number' ? Math.max(0, effect.params.radius) : 10;
      return r <= 1e-6 ? 0 : Math.ceil(3.25 * r) + 4;
    }
    case 'tilt-shift': {
      const b = typeof effect.params.blur === 'number' ? Math.max(0, effect.params.blur) : 12;
      return b <= 1e-6 ? 0 : Math.ceil(3.25 * b) + 4;
    }
    default:
      return effectStackSpatialPadPx([effect], fullSize);
  }
}

/** How far past the window a cropped mask is read: the reach of its feather, and the way it was moved on its own. */
function maskWindowPadPx({ feather = 0, offset }: MaskProperties, scale: number): number {
  return (feather > 0 ? Math.ceil(3.25 * feather * scale) + 4 : 0)
    + (offset ? Math.ceil(Math.max(Math.abs(offset.x), Math.abs(offset.y)) * scale) : 0);
}

function documentWindowSpatialPadPx(
  document: Document,
  scale: number,
  fullWidth: number,
  fullHeight: number,
): number | null {
  let totalPad = 0;
  // Filters feed one another, so their reaches add up; masks do not, so the widest one covers them all.
  let maskPad = 0;
  const fullSize = { w: fullWidth, h: fullHeight };
  for (const layer of document.layers) {
    if (!layer.visible) continue;
    if ((layer.rotation ?? 0) !== 0 || layer.quad) return null;
    const layerCropped = isWindowCroppedLayer(layer, document);
    // Adjustment and group masks composite in document UV space; if one is offset or
    // off-size with an enabled mask, fall back to the full frame rather than misaligning it.
    if (layer.type !== 'raster' && !layerCropped && layer.hasMask && layer.maskEnabled) {
      return null;
    }
    // Layers cropped to the preview window (plus adjustment/group layers, which always run on the
    // window framebuffer) need a spatial halo around the visible viewport. Non-cropped raster
    // layers run their effects in their own uncropped texture space, while styles still render in
    // window space.
    if (layerCropped || layer.type !== 'raster') {
      for (const effect of layer.effects) {
        if (effect.enabled && NON_WINDOWABLE_UV_OPS.has(effect.type)) return null;
      }
      const scaledEffects = scaleAdjustmentEffectsForPreview(
        layer.effects,
        scale,
        { width: fullWidth, height: fullHeight },
      );
      for (const scaledEffect of scaledEffects) {
        const pad = previewEffectPadPx(scaledEffect, fullSize);
        if (pad === null) return null;
        totalPad += pad;
      }
      if (layer.maskProperties && layerMaskInEffect(layer)) maskPad = Math.max(maskPad, maskWindowPadPx(layer.maskProperties, scale));
    }
    for (const style of layer.styles) {
      if (!style.enabled) continue;
      const size = typeof style.params.size === 'number' ? Math.max(0, style.params.size * scale) : 0;
      const distance = typeof style.params.distance === 'number' ? Math.max(0, style.params.distance * scale) : 0;
      const width = typeof style.params.width === 'number' ? Math.max(0, style.params.width * scale) : 0;
      totalPad += Math.ceil(size + distance + width) + 2;
    }
  }
  return totalPad + maskPad;
}

/**
 * Resolves the scaled preview window for `(document, viewport, canvas)`.
 * At fit zoom the whole scaled frame is small and rendered intact; when zoomed in on a large
 * photo so the scaled frame would exceed the screen, only the visible viewport plus spatial-filter
 * halo and a pan-overscan margin is rendered at native screen resolution.
 */
export function resolveAskDraftPreviewWindow(
  document: Document,
  scale: number,
  viewport: Viewport,
  canvas: CanvasSize,
  previous: AskDraftPreviewWindow | null = null,
): AskDraftPreviewWindow {
  const fullWidth = Math.max(1, Math.round(document.width * scale));
  const fullHeight = Math.max(1, Math.round(document.height * scale));
  const whole: AskDraftPreviewWindow = {
    scale,
    x: 0,
    y: 0,
    width: fullWidth,
    height: fullHeight,
    fullWidth,
    fullHeight,
    cropped: false,
  };
  const dpr = Number.isFinite(canvas.dpr) && canvas.dpr > 0 ? canvas.dpr : 1;
  const canvasPixels = Math.max(1, canvas.width * dpr) * Math.max(1, canvas.height * dpr);
  if (fullWidth * fullHeight <= Math.max(MIN_WINDOWING_SCALED_PIXELS, canvasPixels * 2)) {
    return whole;
  }
  const previewZoom = scale > 0 ? viewport.zoom / scale : 0;
  if (!(previewZoom > 1e-6) || !Number.isFinite(viewport.panX) || !Number.isFinite(viewport.panY)) {
    return whole;
  }
  const spatialPad = documentWindowSpatialPadPx(document, scale, fullWidth, fullHeight);
  if (spatialPad === null) {
    return whole;
  }

  const halo = spatialPad + 4;
  const visMinX = -viewport.panX / previewZoom;
  const visMinY = -viewport.panY / previewZoom;
  const visMaxX = (canvas.width - viewport.panX) / previewZoom;
  const visMaxY = (canvas.height - viewport.panY) / previewZoom;

  const reqX0 = Math.max(0, Math.min(fullWidth - 1, Math.floor(visMinX - halo)));
  const reqY0 = Math.max(0, Math.min(fullHeight - 1, Math.floor(visMinY - halo)));
  const reqX1 = Math.max(reqX0 + 1, Math.min(fullWidth, Math.ceil(visMaxX + halo)));
  const reqY1 = Math.max(reqY0 + 1, Math.min(fullHeight, Math.ceil(visMaxY + halo)));

  if (
    previous
    && previous.cropped
    && previous.scale === scale
    && previous.fullWidth === fullWidth
    && previous.fullHeight === fullHeight
    && previous.x <= reqX0
    && previous.y <= reqY0
    && previous.x + previous.width >= reqX1
    && previous.y + previous.height >= reqY1
  ) {
    return previous;
  }

  const overscan = Math.min(256, Math.max(64, Math.round(160 / Math.max(0.25, previewZoom))));
  const x = Math.max(0, reqX0 - overscan);
  const y = Math.max(0, reqY0 - overscan);
  const x1 = Math.min(fullWidth, reqX1 + overscan);
  const y1 = Math.min(fullHeight, reqY1 + overscan);
  const width = Math.max(1, x1 - x);
  const height = Math.max(1, y1 - y);

  if (width * height >= fullWidth * fullHeight * 0.75) {
    return whole;
  }
  return { scale, x, y, width, height, fullWidth, fullHeight, cropped: true };
}

function buildWindowedSelection(
  selection: Selection,
  window: AskDraftPreviewWindow,
  cache?: { current: AskDraftSelectionCache | null },
): Selection {
  const { scale, x: winX, y: winY, width, height, fullWidth, fullHeight } = window;
  const key = `${selection.id}:${scale}:${winX},${winY},${width},${height}:${fullWidth},${fullHeight}`;
  if (cache?.current && cache.current.source === selection && cache.current.key === key) {
    return cache.current.scaled;
  }
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(selection.height - 1, Math.floor(((winY + y + 0.5) * selection.height) / fullHeight));
    const srcRow = sourceY * selection.width;
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(selection.width - 1, Math.floor(((winX + x + 0.5) * selection.width) / fullWidth));
      data[dstRow + x] = selection.data[srcRow + sourceX] ?? 0;
    }
  }
  const scaled: Selection = {
    ...selection,
    id: window.cropped ? `${selection.id}:${winX}:${winY}:${width}:${height}:${fullWidth}:${fullHeight}` : `${selection.id}:${width}:${height}`,
    width,
    height,
    data,
    bounds: selection.bounds
      ? {
          x: selection.bounds.x * scale - winX,
          y: selection.bounds.y * scale - winY,
          w: selection.bounds.w * scale,
          h: selection.bounds.h * scale,
        }
      : null,
    feather: selection.feather * scale,
  };
  if (cache) {
    cache.current = { source: selection, key, scaled };
  }
  return scaled;
}

/**
 * Keeps pre-downsampled draft textures (such as draft-resolution denoise layers) at viewport
 * resolution instead of multiplying an already-reduced `sourceSize` by `scale` a second time.
 */
export function scaledDraftSourceAxis(sourceAxis: number, displayAxis: number, scale: number): number {
  const scaledSource = Math.max(1, Math.round(sourceAxis * scale));
  const scaledDisplay = Math.max(1, Math.round(displayAxis * scale));
  return Math.min(Math.max(1, Math.round(sourceAxis)), Math.max(scaledSource, scaledDisplay));
}

/**
 * Draft texels per source texel on one axis. An enlarged layer keeps more of its texture than the draft scale
 * ({@link scaledDraftSourceAxis}), and its filters run in that texture, so their pixel sizes follow it.
 */
function draftLayerTextureScale(sourceAxis: number, displayAxis: number, draftAxis: number, scale: number): number {
  return displayAxis > sourceAxis && sourceAxis > 0 ? draftAxis / sourceAxis : scale;
}

/** The feather is measured in the mask's own texture (`maskScale` draft texels per texel), the shift in photo pixels. */
function scaleMaskProperties(properties: MaskProperties, scale: number, maskScale: number): MaskProperties {
  const { feather, offset } = properties;
  return {
    ...properties,
    ...(feather ? { feather: feather * maskScale } : {}),
    ...(offset ? { offset: { x: offset.x * scale, y: offset.y * scale } } : {}),
  };
}

/** An unturned layer exactly the photo's size and place, which the on-screen draft draws one texel per pixel. */
export function draftLayerCoversDocument(layer: Document['layers'][number], document: Pick<Document, 'width' | 'height'>): boolean {
  return !layer.quad && (layer.rotation ?? 0) === 0 && layer.offset.x === 0 && layer.offset.y === 0
    && layer.size.w === document.width && layer.size.h === document.height;
}

/**
 * True when a layer's texture maps 1:1 onto the document grid and can be cropped
 * directly to the active preview window. Non-covering layers (such as a Contact Shadow,
 * text badge, or repositioned cutout) keep their own scaled source texture and translate
 * their offset into window coordinates.
 */
export function isWindowCroppedLayer(
  layer: Document['layers'][number],
  document: Pick<Document, 'width' | 'height'>,
): boolean {
  if (!draftLayerCoversDocument(layer, document)) return false;
  if (layer.type === 'raster') {
    const src = layerSourceSize(layer);
    if (src.w !== document.width || src.h !== document.height) return false;
  }
  return true;
}

/**
 * `wholePixelLayers` (the on-screen draft): a layer that covers the whole photo covers the whole rounded draft, as
 * in a cropped window. Otherwise a 2449 px photo at 0.69 draws its 1690 px texture into 1689.81 px and every draft
 * pixel is resampled a second time at a drifting phase, which softens fine detail. Callers that measure pixels
 * leave it off and keep their exact geometry; they also build every layer texture at exactly the draft scale, so only
 * the on-screen draft sizes an enlarged layer's filters to its own texture.
 */
export function windowAskDraftDocument(
  document: Document,
  window: AskDraftPreviewWindow,
  selectionCache?: { current: AskDraftSelectionCache | null },
  wholePixelLayers = false,
): Document {
  const { scale, width, height, fullWidth, fullHeight, cropped } = window;
  const scaledSelection = document.selection ? buildWindowedSelection(document.selection, window, selectionCache) : null;
  const croppedFullSize = cropped ? { width: fullWidth, height: fullHeight } : null;
  const coversDocument = (layer: Document['layers'][number]) => wholePixelLayers && draftLayerCoversDocument(layer, document);
  // Effects that run on the window see only its part of the picture, so their areas are read from that part.
  const windowedAreas = (layer: Document['layers'][number], layerCropped: boolean) => cropped && (layerCropped || layer.type !== 'raster')
    ? remapAdjustmentAreas(layer.effects, unitRectMap(window.x / fullWidth, window.y / fullHeight, width / fullWidth, height / fullHeight))
    : layer.effects;

  return {
    ...document,
    width,
    height,
    selection: scaledSelection,
    layers: document.layers.map(layer => {
      const layerCropped = cropped && isWindowCroppedLayer(layer, document);
      const offset = layerCropped
        ? { x: 0, y: 0 }
        : cropped
          ? { x: layer.offset.x * scale - window.x, y: layer.offset.y * scale - window.y }
          : { x: layer.offset.x * scale, y: layer.offset.y * scale };
      const sourceSize = layerCropped
        ? { w: width, h: height }
        : {
            w: scaledDraftSourceAxis(layerSourceSize(layer).w, layer.size.w, scale),
            h: scaledDraftSourceAxis(layerSourceSize(layer).h, layer.size.h, scale),
          };
      const rawSource = layerSourceSize(layer);
      const textureScale = !wholePixelLayers || layerCropped
        ? { x: scale, y: scale }
        : {
            x: draftLayerTextureScale(rawSource.w, layer.size.w, sourceSize.w, scale),
            y: draftLayerTextureScale(rawSource.h, layer.size.h, sourceSize.h, scale),
          };
      const effectScale = layer.type === 'raster' ? textureScale : scale;
      // A layer with fewer pixels than the photo it covers keeps all of them, so it spans the whole photo, not the window.
      const size = layerCropped
        ? { w: width, h: height }
        : coversDocument(layer) ? { w: fullWidth, h: fullHeight } : { w: layer.size.w * scale, h: layer.size.h * scale };
      return {
        ...layer,
        offset,
        sourceSize,
        size,
        ...(layer.maskProperties
          ? { maskProperties: scaleMaskProperties(layer.maskProperties, scale, Math.sqrt(textureScale.x * textureScale.y)) }
          : {}),
        ...(layer.quad ? { quad: { corners: layer.quad.corners.map(point => ({ x: point.x * scale, y: point.y * scale })) as unknown as typeof layer.quad.corners } } : {}),
        effects: scaleAdjustmentEffectsForPreview(windowedAreas(layer, layerCropped), effectScale, layerCropped || layer.type !== 'raster' ? croppedFullSize : null),
        styles: layer.styles.map(style => {
          const params = { ...style.params };
          for (const key of ['size', 'distance', 'width']) if (typeof params[key] === 'number') params[key] *= scale;
          return { ...style, params };
        }),
      };
    }),
  };
}

export function scaleAskDraftDocument(document: Document, scale: number): Document {
  const width = Math.max(1, Math.round(document.width * scale));
  const height = Math.max(1, Math.round(document.height * scale));
  return windowAskDraftDocument(document, {
    scale,
    x: 0,
    y: 0,
    width,
    height,
    fullWidth: width,
    fullHeight: height,
    cropped: false,
  });
}
