import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { scaledStyles } from '@/lib/document/documentGeometry';
import { mappedLayer, mapPoint, type LayerSetMap } from '@/lib/layer/layerSetTransform';
import { coveringPlacement } from '@/lib/layer/photoFrame';
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';
import { shiftGuidesForCanvas } from '@/lib/shell/guides';
import { SCREENSHOT_FRAMES, SCREENSHOT_SHADOWS, SCREENSHOT_SIZES, SCREENSHOT_SOFTENED_COUNT } from '@/lib/shell/screenshotChoices';
import { planNewPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import { planNewShapeLayer, strokeGrown, vectorPathMapped } from '@/lib/vector/shapeSourcePlan';
import type { Document } from '@/model/Document';
import { shiftLayoutFramesForCanvas } from '@/model/LayoutFrame';
import { createGroupLayer, createId, createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { shapePathFromRect, validateVectorContent, type VectorShape } from '@/model/VectorContent';

import type { PixelBuf, Rect, ScreenshotAnalysis } from './screenshotDetect';

export type BackgroundMode = 'softened' | 'plain' | 'photo';
export type ShadowMode = (typeof SCREENSHOT_SHADOWS)[number];
export type FrameKind = (typeof SCREENSHOT_FRAMES)[number];
export type SizePreset = (typeof SCREENSHOT_SIZES)[number];

export interface ScreenshotLook {
  readonly trimEmptyRim: boolean; readonly backgroundMode: BackgroundMode; readonly softenedIndex: number;
  readonly plainColor: string; readonly photoBlur: number; readonly padding: number; readonly cornerRadius: number;
  readonly shadow: ShadowMode; readonly frame: FrameKind; readonly browserAddress: string; readonly sizePreset: SizePreset;
}
export interface ScreenshotLayout {
  readonly canvasWidth: number; readonly canvasHeight: number; readonly activeSourceRect: Rect; readonly scale: number;
  readonly screenRect: Rect; readonly frameRect: Rect; readonly laptopBaseRect: Rect | null; readonly headerHeight: number;
  readonly screenRadius: number; readonly frameRadius: number; readonly chromeTone: 'light' | 'dark';
  /** How many pixels one step of Space, Corners and the frames takes: more than 1 on a Retina screenshot. */
  readonly unit: number;
}
export interface ScreenshotPlan {
  readonly layout: ScreenshotLayout; readonly after: Document; readonly createdIds: readonly string[];
  readonly rasters: ReadonlyMap<string, PixelBuf>; readonly vectorIds: ReadonlySet<string>; readonly textIds: ReadonlySet<string>;
}
export interface StoredBackdrop extends PixelBuf { readonly name: string }

export const PLAIN_SWATCHES = [
  { name: 'Chalk', color: '#f5f5f5' }, { name: 'Stone', color: '#e6e5e2' }, { name: 'Mist', color: '#d9d9d9' },
  { name: 'Graphite', color: '#2a2a2a' }, { name: 'Ink', color: '#151515' },
] as const;
export const SIZE_PRESETS: Readonly<Record<SizePreset, { readonly label: string; readonly width: number; readonly height: number } | null>> = {
  auto: null, post: { label: '1600 × 1200', width: 1600, height: 1200 }, slide: { label: '1920 × 1080', width: 1920, height: 1080 }, page: { label: '1600 × 2100', width: 1600, height: 2100 },
};
export const DEFAULT_LOOK: ScreenshotLook = {
  trimEmptyRim: true, backgroundMode: 'softened', softenedIndex: 0, plainColor: '#e6e5e2', photoBlur: 36,
  padding: 72, cornerRadius: 14, shadow: 'soft', frame: 'none', browserAddress: 'example.com', sizePreset: 'auto',
};

const LOOK_KEY = 'gimpshop.screenshot.lastLook.v1';
const clampInt = (v: unknown, lo: number, hi: number, fb: number) => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : fb;
const oneOf = <T extends string>(v: unknown, list: readonly T[], fb: T): T => (list.includes(v as T) ? (v as T) : fb);

export function normalizeLook(raw: unknown): ScreenshotLook {
  if (!raw || typeof raw !== 'object') return DEFAULT_LOOK;
  const r = raw as Record<string, unknown>;
  return {
    trimEmptyRim: typeof r.trimEmptyRim === 'boolean' ? r.trimEmptyRim : DEFAULT_LOOK.trimEmptyRim,
    backgroundMode: oneOf(r.backgroundMode, ['softened', 'plain', 'photo'] as const, DEFAULT_LOOK.backgroundMode),
    softenedIndex: clampInt(r.softenedIndex, 0, SCREENSHOT_SOFTENED_COUNT - 1, DEFAULT_LOOK.softenedIndex),
    plainColor: typeof r.plainColor === 'string' && /^#[0-9a-f]{6}$/i.test(r.plainColor) ? r.plainColor.toLowerCase() : DEFAULT_LOOK.plainColor,
    photoBlur: clampInt(r.photoBlur, 0, 120, DEFAULT_LOOK.photoBlur),
    padding: clampInt(r.padding, 0, 180, DEFAULT_LOOK.padding),
    cornerRadius: clampInt(r.cornerRadius, 0, 44, DEFAULT_LOOK.cornerRadius),
    shadow: oneOf(r.shadow, SCREENSHOT_SHADOWS, DEFAULT_LOOK.shadow),
    frame: oneOf(r.frame, SCREENSHOT_FRAMES, DEFAULT_LOOK.frame),
    browserAddress: typeof r.browserAddress === 'string' ? r.browserAddress.slice(0, 140) : DEFAULT_LOOK.browserAddress,
    sizePreset: oneOf(r.sizePreset, SCREENSHOT_SIZES, DEFAULT_LOOK.sizePreset),
  };
}
export function loadLastLook(): ScreenshotLook {
  try { return normalizeLook(JSON.parse(globalThis.localStorage.getItem(LOOK_KEY) ?? 'null')); } catch { return DEFAULT_LOOK; }
}
export function saveLastLook(look: ScreenshotLook): void {
  try { globalThis.localStorage.setItem(LOOK_KEY, JSON.stringify(normalizeLook(look))); } catch { /* Best-effort local storage. */ }
}

const backdropDb = createIndexedDbEnvelope({
  databaseName: 'gimpshop-screenshot-backdrop-v1', version: 1,
  upgrade: (db) => { if (!db.objectStoreNames.contains('backdrop')) db.createObjectStore('backdrop'); },
  messages: { unavailable: 'unavailable', openFailed: 'open', blocked: 'blocked', timeout: 'timeout', transactionAborted: 'aborted', transactionFailed: 'failed' },
});
export const saveBackdrop = (p: StoredBackdrop): Promise<void> =>
  backdropDb.transact('backdrop', 'readwrite', (tx) => idbRequestResult(tx.objectStore('backdrop').put({ width: p.width, height: p.height, data: new Uint8Array(p.data), name: p.name }, 'last'), 'save')).then(() => undefined, () => undefined);
export const loadSavedBackdrop = (): Promise<StoredBackdrop | null> =>
  backdropDb.transact('backdrop', 'readonly', (tx) => idbRequestResult<Partial<StoredBackdrop> | undefined>(tx.objectStore('backdrop').get('last'), 'load')).then((v) =>
    v && typeof v.width === 'number' && v.width > 0 && typeof v.height === 'number' && v.height > 0 && v.data instanceof Uint8Array && v.data.length === v.width * v.height * 4
      ? { width: v.width, height: v.height, data: v.data, name: typeof v.name === 'string' ? v.name : 'Backdrop photo' } : null,
  () => null);

function frameExtras(frame: FrameKind, width: number, height: number, unit: number) {
  const own = frameExtrasAtOne(frame, width / unit, height / unit), px = (value: number) => Math.round(value * unit);
  return { top: px(own.top), bottom: px(own.bottom), side: px(own.side), baseH: px(own.baseH), over: px(own.over) };
}
function frameExtrasAtOne(frame: FrameKind, sw: number, sh: number) {
  const short = Math.min(sw, sh);
  if (frame === 'browser') return { top: Math.max(30, Math.min(46, Math.round(short * 0.056))), bottom: 0, side: 0, baseH: 0, over: 0 };
  if (frame === 'window') return { top: Math.max(26, Math.min(38, Math.round(short * 0.044))), bottom: 0, side: 0, baseH: 0, over: 0 };
  if (frame === 'phone') { const bz = Math.max(10, Math.min(20, Math.round(short * 0.032))); return { top: Math.round(bz * 1.4), bottom: Math.round(bz * 1.3), side: bz, baseH: 0, over: 0 }; }
  if (frame === 'laptop') { const bz = Math.max(10, Math.min(18, Math.round(sw * 0.015))); return { top: Math.max(16, Math.round(bz * 1.4)), bottom: bz, side: bz, baseH: Math.max(12, Math.min(22, Math.round(sw * 0.018))), over: Math.max(22, Math.min(72, Math.round(sw * 0.065))) }; }
  return { top: 0, bottom: 0, side: 0, baseH: 0, over: 0 };
}

export function computeScreenshotLayout(analysis: Pick<ScreenshotAnalysis, 'sourceWidth' | 'sourceHeight' | 'trimRect' | 'chromeTone'>, look: ScreenshotLook, maxTex = 8192): ScreenshotLayout {
  const keepTall = look.frame === 'phone' && analysis.sourceHeight / Math.max(1, analysis.sourceWidth) >= 1.4 && analysis.trimRect.h / Math.max(1, analysis.trimRect.w) < 1.4;
  const activeSourceRect: Rect = look.trimEmptyRim && !keepTall ? analysis.trimRect : { x: 0, y: 0, w: analysis.sourceWidth, h: analysis.sourceHeight };
  const preset = SIZE_PRESETS[look.sizePreset], unit = preset ? 1 : Math.max(1, Math.max(activeSourceRect.w, activeSourceRect.h) / 1600), pad = Math.round(Math.max(0, look.padding) * unit);
  let scale = 1, canvasWidth: number, canvasHeight: number, screenW: number, screenH: number;
  if (!preset) {
    const maxC = Math.max(512, Math.min(8192, maxTex)), ex0 = frameExtras(look.frame, activeSourceRect.w, activeSourceRect.h, unit);
    const natW = activeSourceRect.w + (ex0.side + ex0.over + pad) * 2, natH = activeSourceRect.h + ex0.top + ex0.bottom + ex0.baseH + pad * 2;
    if (natW > maxC || natH > maxC) scale = Math.max(0.1, Math.min(1, (maxC - pad * 2) / Math.max(1, natW - pad * 2), (maxC - pad * 2) / Math.max(1, natH - pad * 2)));
    screenW = Math.max(16, Math.round(activeSourceRect.w * scale)); screenH = Math.max(16, Math.round(activeSourceRect.h * scale));
    const ex = frameExtras(look.frame, screenW, screenH, unit);
    canvasWidth = Math.min(maxC, Math.round(screenW + (ex.side + ex.over + pad) * 2));
    canvasHeight = Math.min(maxC, Math.round(screenH + ex.top + ex.bottom + ex.baseH + pad * 2));
  } else {
    canvasWidth = Math.min(maxTex, preset.width); canvasHeight = Math.min(maxTex, preset.height);
    const ep = Math.min(Math.round(Math.min(canvasWidth, canvasHeight) * 0.22), pad);
    const avW = Math.max(64, canvasWidth - ep * 2), avH = Math.max(64, canvasHeight - ep * 2);
    const s0 = Math.min(avW / activeSourceRect.w, avH / activeSourceRect.h), ex0 = frameExtras(look.frame, activeSourceRect.w * s0, activeSourceRect.h * s0, unit);
    scale = Math.min(Math.max(48, avW - (ex0.side + ex0.over) * 2) / activeSourceRect.w, Math.max(48, avH - ex0.top - ex0.bottom - ex0.baseH) / activeSourceRect.h);
    screenW = Math.max(16, Math.round(activeSourceRect.w * scale)); screenH = Math.max(16, Math.round(activeSourceRect.h * scale));
  }
  const ex = frameExtras(look.frame, screenW, screenH, unit), frameW = screenW + ex.side * 2, frameH = screenH + ex.top + ex.bottom;
  const frameX = Math.round((canvasWidth - frameW) / 2), frameY = Math.round((canvasHeight - (frameH + ex.baseH)) / 2);
  const baseR = Math.max(0, Math.min(look.cornerRadius * unit, Math.min(screenW, screenH) / 4));
  const frameRadius = look.frame === 'browser' || look.frame === 'window' ? Math.min(20 * unit, baseR)
    : look.frame === 'phone' ? Math.round(Math.min(34 * unit, 10 * unit + baseR * 0.6)) + ex.side
      : look.frame === 'laptop' ? Math.round(Math.min(12 * unit, baseR * 0.35)) + Math.round(ex.side * 0.9) : baseR;
  const screenRadius = look.frame === 'phone' ? frameRadius - ex.side : look.frame === 'laptop' ? Math.max(0, frameRadius - Math.round(ex.side * 0.9)) : frameRadius;
  return {
    canvasWidth, canvasHeight, activeSourceRect, scale,
    screenRect: { x: frameX + ex.side, y: frameY + ex.top, w: screenW, h: screenH },
    frameRect: { x: frameX, y: frameY, w: frameW, h: frameH },
    laptopBaseRect: look.frame === 'laptop' ? { x: frameX - ex.over, y: frameY + frameH - 1, w: frameW + ex.over * 2, h: ex.baseH } : null,
    headerHeight: look.frame === 'browser' || look.frame === 'window' ? ex.top : 0,
    screenRadius, frameRadius, chromeTone: analysis.chromeTone, unit,
  };
}

const NO_STROKE = { color: '#000000', alpha: 0, width: 0, enabled: false } as const;
const NO_FILL = { color: '#000000', alpha: 0, enabled: false } as const;
const solid = (color: string, alpha = 1): VectorShape['fill'] => ({ color, alpha, enabled: true });
const stroke = (color: string, width: number, alpha = 1, align?: 'inside'): VectorShape['stroke'] => ({ color, alpha, width, enabled: true, ...(align ? { align } : {}) });
const rectShape = (r: Rect, cr: number, fill: VectorShape['fill'], st: VectorShape['stroke'] = NO_STROKE): VectorShape => ({
  id: createId('shape'), path: shapePathFromRect('rect', r, undefined, { cornerRadius: cr }), fill, stroke: st,
});
const discShape = (cx: number, cy: number, r: number, color: string, alpha = 1): VectorShape => ({
  id: createId('shape'), path: shapePathFromRect('ellipse', { x: cx - r, y: cy - r, w: r * 2, h: r * 2 }), fill: solid(color, alpha), stroke: NO_STROKE,
});

function scaleVector(layer: Layer, scale: number): Layer {
  if (scale >= 0.999 || !layer.vector) return layer;
  const sw = Math.max(1, Math.round(layer.size.w * scale)), sh = Math.max(1, Math.round(layer.size.h * scale));
  const sx = sw / Math.max(1, layer.size.w), sy = sh / Math.max(1, layer.size.h);
  return {
    ...layer, sourceSize: { w: sw, h: sh },
    vector: { shapes: layer.vector.shapes.map((s) => ({ ...s, path: vectorPathMapped(s.path, (p) => ({ x: p.x * sx, y: p.y * sy })), stroke: strokeGrown(s.stroke, (sx + sy) / 2) })) },
    effects: layer.effects.map((e) => e.type === 'gaussian-blur' ? { ...e, params: { ...e.params, stdDevX: Math.max(0.5, Number(e.params.stdDevX ?? 0) * sx), stdDevY: Math.max(0.5, Number(e.params.stdDevY ?? 0) * sy) } } : e),
  };
}

/** What stands in the way of moving every layer into the frame, or null. Such a mask or area lies on the canvas, not on a layer. */
export function screenshotRefusal(document: Document): string | null {
  return document.layers.some((layer) => layer.type !== 'raster' && (layer.hasMask || layer.addedLight || layer.effects.some((effect) => effect.area)))
    ? 'A group or adjustment here has a mask. Use Image ▸ Flatten Image first.' : null;
}

/** Builds live presentation layers (Background, Shadow, clipped Screenshot, neutral Frame) for preview and Keep. */
export function buildScreenshotPlan(input: {
  readonly before: Document; readonly analysis: ScreenshotAnalysis; readonly look: ScreenshotLook;
  readonly backdropPhoto: StoredBackdrop | null; readonly preview?: boolean; readonly maxTextureSize: number; readonly idPrefix: string;
}): ScreenshotPlan {
  const { analysis, backdropPhoto, before, idPrefix, look, maxTextureSize, preview } = input;
  const layout = computeScreenshotLayout(analysis, look, maxTextureSize);
  const { activeSourceRect, canvasHeight: ch, canvasWidth: cw, chromeTone, frameRadius, frameRect, headerHeight, laptopBaseRect, scale, screenRadius, screenRect, unit: u } = layout;
  const maxDim = Math.max(1, cw, ch);
  const bgScale = preview && maxDim > 1600 ? 1600 / maxDim : maxDim > 2400 ? 1024 / maxDim : 1;
  // Edges have to stay sharp at 100 percent on a Retina or 4K screen; only a larger picture makes do with less.
  const helperScale = preview && maxDim > 1600 ? 1600 / maxDim : maxDim > 4096 ? 4096 / maxDim : 1;
  const layers: Layer[] = [], createdIds: string[] = [];
  const rasters = new Map<string, PixelBuf>(), vectorIds = new Set<string>(), textIds = new Set<string>();
  let seq = 0;
  const id = (tag: string) => `${idPrefix}-${tag}-${++seq}`;
  const blurNode = (std: number) => { const n = createNewAdjustmentNode('gaussian-blur'); n.params.stdDevX = std; n.params.stdDevY = std; return n; };
  const addVec = (tag: string, name: string, shapes: VectorShape[], opts?: { parentId?: string; effects?: Layer['effects']; reach?: number; texScale?: number }) => {
    const vc = validateVectorContent({ shapes });
    if (!vc) return;
    const base = createRasterLayer({ id: id(tag), name, width: cw, height: ch, parentId: opts?.parentId ?? null });
    if (opts?.effects) base.effects = opts.effects;
    const planned = scaleVector(planNewShapeLayer(base, vc, maxTextureSize, opts?.reach ?? 0), opts?.texScale ?? helperScale);
    layers.push(planned); createdIds.push(planned.id); vectorIds.add(planned.id);
  };

  if (look.backgroundMode === 'photo' && backdropPhoto) {
    const pad = look.photoBlur > 0 ? Math.min(120, Math.ceil(look.photoBlur * 2)) : 0;
    const placed = coveringPlacement({ w: backdropPhoto.width, h: backdropPhoto.height }, { x: -pad, y: -pad, w: cw + pad * 2, h: ch + pad * 2 });
    const bg = createRasterLayer({ id: id('bg'), name: 'Background Photo', width: placed.size.w, height: placed.size.h, offset: placed.offset, sourceSize: { w: backdropPhoto.width, h: backdropPhoto.height } });
    if (look.photoBlur > 0) bg.effects = [blurNode(Math.max(1, Math.round(look.photoBlur * (backdropPhoto.width / Math.max(1, placed.size.w)))))];
    layers.push(bg); createdIds.push(bg.id); rasters.set(bg.id, backdropPhoto);
  } else {
    const tone = analysis.softenedOptions[look.softenedIndex] ?? analysis.softenedOptions[0]!;
    addVec('bg', 'Background', [rectShape({ x: 0, y: 0, w: cw, h: ch }, 0, look.backgroundMode === 'softened'
      ? { ...solid(tone.from), gradient: { kind: 'linear', angleDeg: tone.angleDeg, stops: [{ offset: 0, color: tone.from, alpha: 1 }, { offset: 1, color: tone.to, alpha: 1 }] } }
      : solid(look.plainColor))], { texScale: bgScale });
  }

  if (look.shadow !== 'none') {
    const deep = look.shadow === 'deep', std = Math.max(14 * u, Math.min((deep ? 58 : 38) * u, Math.round(Math.min(frameRect.w, frameRect.h) * (deep ? 0.055 : 0.036))));
    const dropY = Math.max(8 * u, Math.round(std * 0.52)), insetX = Math.max(4 * u, Math.round(std * 0.22));
    const shapes: VectorShape[] = [rectShape({ x: frameRect.x + insetX, y: frameRect.y + dropY, w: Math.max(8, frameRect.w - insetX * 2), h: Math.max(8, frameRect.h - Math.round(dropY * 0.35)) }, frameRadius, solid('#000000', deep ? 0.42 : 0.28))];
    if (laptopBaseRect) shapes.push(rectShape({ x: laptopBaseRect.x + 8 * u, y: laptopBaseRect.y + laptopBaseRect.h * 0.5, w: Math.max(8, laptopBaseRect.w - 16 * u), h: Math.max(8, laptopBaseRect.h * 0.9) }, 6 * u, solid('#000000', deep ? 0.34 : 0.24)));
    addVec('shadow', 'Shadow', shapes, { effects: [blurNode(std)], reach: Math.ceil(std * 3), texScale: preview ? bgScale : maxDim > 2400 ? 1400 / maxDim : 1 });
  }

  if (look.frame === 'phone' || look.frame === 'laptop') {
    addVec('bezel', 'Device Body', [rectShape(frameRect, frameRadius, solid('#222225'), stroke('#525252', 1.5 * u, 0.9, 'inside'))]);
  }
  const topExt = headerHeight > 0 ? screenRadius : 0;
  // The mask shows through along its soft edge, so it has the screenshot's own tone: white would draw a line around a dark one.
  addVec('clip', 'Screenshot Mask', [rectShape({ x: screenRect.x, y: screenRect.y - topExt, w: screenRect.w, h: screenRect.h + topExt }, screenRadius, solid(chromeTone === 'dark' ? '#1c1c1c' : '#ffffff'))]);
  const map: LayerSetMap = { a: scale, b: 0, c: 0, d: scale, e: screenRect.x - activeSourceRect.x * scale, f: screenRect.y - activeSourceRect.y * scale };
  const mapLayer = (l: Layer, parentId: string | null, clipToBelow: boolean): Layer => l.type !== 'raster'
    ? { ...l, styles: scaledStyles(l.styles, scale), parentId, clipToBelow, size: { w: cw, h: ch }, sourceSize: { w: cw, h: ch } }
    : { ...mappedLayer(l, map) ?? l, styles: scaledStyles(l.styles, scale), parentId, clipToBelow };
  if (before.layers.length === 1) {
    layers.push(mapLayer(before.layers[0]!, null, true));
  } else {
    const g = createGroupLayer({ id: id('shot-group'), name: 'Screenshot', width: cw, height: ch, blendMode: 'normal', clipToBelow: true });
    layers.push(g); createdIds.push(g.id);
    for (const l of before.layers) layers.push(mapLayer(l, l.parentId ?? g.id, l.clipToBelow));
  }

  const dark = chromeTone === 'dark';
  if (look.frame === 'none') {
    addVec('frame', 'Frame Hairline', [rectShape(screenRect, screenRadius, NO_FILL, stroke(dark ? '#ffffff' : '#000000', u, dark ? 0.14 : 0.1, 'inside'))]);
  } else {
    const fg = createGroupLayer({ id: id('frame-group'), name: 'Frame', width: cw, height: ch });
    layers.push(fg); createdIds.push(fg.id);
    const shapes: VectorShape[] = [];
    let addrLayer: Layer | null = null;
    if (look.frame === 'browser' || look.frame === 'window') {
      const bg = dark ? '#252528' : '#f3f3f5';
      shapes.push(rectShape({ x: frameRect.x, y: frameRect.y, w: frameRect.w, h: headerHeight }, frameRadius, solid(bg)));
      if (frameRadius > 0) shapes.push(rectShape({ x: frameRect.x, y: frameRect.y + Math.max(0, headerHeight - frameRadius), w: frameRect.w, h: Math.min(frameRadius, headerHeight) }, 0, solid(bg)));
      shapes.push({ id: createId('shape'), path: shapePathFromRect('line', { x: frameRect.x, y: frameRect.y + headerHeight - 0.5, w: frameRect.w, h: 0 }), fill: NO_FILL, stroke: stroke(dark ? '#3a3a3a' : '#dfdfdf', u) });
      const dr = Math.max(3.5 * u, Math.min(5 * u, headerHeight * 0.13)), dy = frameRect.y + headerHeight / 2, dx0 = frameRect.x + Math.max(14 * u, headerHeight * 0.46), dg = dr * 3.1;
      for (let i = 0; i < 3; i += 1) shapes.push(discShape(dx0 + i * dg, dy, dr, dark ? '#636368' : '#c2c2c7', 0.9));
      if (look.frame === 'browser') {
        const ph = Math.round(Math.max(18 * u, headerHeight * 0.62)), pw = Math.round(Math.max(120 * u, Math.min(frameRect.w * 0.52, 480 * u)));
        const px = Math.round(frameRect.x + (frameRect.w - pw) / 2), py = Math.round(frameRect.y + (headerHeight - ph) / 2);
        if (px > dx0 + dg * 3) {
          shapes.push(rectShape({ x: px, y: py, w: pw, h: ph }, Math.round(ph / 2), solid(dark ? '#1b1b1e' : '#ffffff'), stroke(dark ? '#383838' : '#dddddd', u, 1, 'inside')));
          const trimmed = look.browserAddress.trim();
          if (trimmed) {
            const fs = Math.round(Math.max(10 * u, Math.min(14 * u, ph * 0.52)));
            addrLayer = planNewPointTextLayerV1({
              ...createRasterLayer({ id: id('addr'), name: 'Address', width: cw, height: ch, parentId: fg.id }),
              text: { ...createTextContent(cw, ch), content: trimmed, fontFamily: 'Inter, system-ui, sans-serif', fontSize: fs, color: dark ? '#c4c4c8' : '#4a4a4e', align: 'center', bold: false, fontWeight: 500, letterSpacing: 0, lineHeight: 1.15, x: px + Math.round(10 * u), y: Math.round(py + (ph - fs * 1.15) / 2), boxWidth: Math.max(40, pw - Math.round(20 * u)), boxHeight: ph, overflow: 'clip' },
            });
          }
        }
      }
      shapes.push(rectShape(frameRect, frameRadius, NO_FILL, stroke(dark ? '#474747' : '#d3d3d3', 1.25 * u, 0.9, 'inside')));
    } else if (look.frame === 'phone') {
      const topS = screenRect.y - frameRect.y, botS = (frameRect.y + frameRect.h) - (screenRect.y + screenRect.h);
      const pw = Math.max(36 * u, Math.min(76 * u, frameRect.w * 0.2)), ph = Math.max(4 * u, Math.min(7 * u, topS * 0.28));
      const hw = Math.max(44 * u, Math.min(110 * u, frameRect.w * 0.28)), hh = Math.max(3 * u, Math.min(4.5 * u, botS * 0.22));
      shapes.push(rectShape({ x: frameRect.x + (frameRect.w - pw) / 2, y: frameRect.y + (topS - ph) / 2, w: pw, h: ph }, ph / 2, solid('#3b3b40')));
      shapes.push(rectShape({ x: frameRect.x + (frameRect.w - hw) / 2, y: screenRect.y + screenRect.h + (botS - hh) / 2, w: hw, h: hh }, hh / 2, solid('#525257', 0.85)));
    } else if (look.frame === 'laptop') {
      shapes.push(discShape(frameRect.x + frameRect.w / 2, frameRect.y + (screenRect.y - frameRect.y) / 2, Math.max(2 * u, Math.min(3.5 * u, (screenRect.y - frameRect.y) * 0.16)), '#48484d'));
      if (laptopBaseRect) {
        shapes.push(rectShape(laptopBaseRect, Math.min(8 * u, laptopBaseRect.h * 0.5), { ...solid('#d4d4d8'), gradient: { kind: 'linear', angleDeg: 90, stops: [{ offset: 0, color: '#e4e4e7', alpha: 1 }, { offset: 0.5, color: '#d0d0d5', alpha: 1 }, { offset: 1, color: '#aeaeb4', alpha: 1 }] } }, stroke('#909090', u, 0.7, 'inside')));
        const nw = Math.max(44 * u, Math.min(120 * u, laptopBaseRect.w * 0.12)), nh = Math.max(3 * u, laptopBaseRect.h * 0.35);
        shapes.push(rectShape({ x: laptopBaseRect.x + (laptopBaseRect.w - nw) / 2, y: laptopBaseRect.y, w: nw, h: nh }, nh / 2, solid('#a1a1a7', 0.85)));
      }
    }
    addVec('frame', `${look.frame[0]!.toUpperCase()}${look.frame.slice(1)} Frame`, shapes, { parentId: fg.id });
    if (addrLayer) { layers.push(addrLayer); createdIds.push(addrLayer.id); textIds.add(addrLayer.id); }
  }

  const activeLayerId = layers.find((l) => l.name === 'Background' || l.name === 'Background Photo')?.id ?? layers.at(-1)?.id ?? null;
  const canvas = { width: cw, height: ch }, shift = { x: map.e, y: map.f };
  const after: Document = {
    ...before, ...canvas, layers, activeLayerId, selection: null,
    guides: shiftGuidesForCanvas(before.guides.map((guide) => ({ ...guide, position: guide.position * scale })), shift, canvas),
    annotations: before.annotations.map((note) => ({ ...note, ...mapPoint(map, note) })).filter(({ x, y }) => x >= 0 && y >= 0 && x <= cw && y <= ch),
    layoutFrames: scale === 1 ? shiftLayoutFramesForCanvas(before.layoutFrames, shift, { w: cw, h: ch }) : [],
  };
  return { layout, after, createdIds, rasters, vectorIds, textIds };
}
