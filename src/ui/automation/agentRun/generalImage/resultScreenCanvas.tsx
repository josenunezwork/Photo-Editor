import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import { ScreenPresenter, type ScreenDrawFailure, type ScreenPictureLayer, type ScreenPictureSource } from '@/engine/gl/screenPresent';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { AreaEditRect } from '@/lib/automation/generalImage/areaEdit';
import type { GeneralImageCapture, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { APPEARANCE_RESOLVED_EVENT, canvasCheckerGreys, resolveThemeMode } from '@/lib/platform/appearance';
import { recordDiagnostic } from '@/lib/platform/errorLog';
import { useEditorStore } from '@/state/editorStore';
import { renderGeneralImageAreaPreviewPatch, renderGeneralImageScaledPreviewAsync } from '@/ui/canvas/agent/generalImage/generalImageLivePreview';

/** Device pixels kept clear inside a patch's edge, so every pixel drawn averages only texels the patch holds. */
const PATCH_EDGE_DEVICE_PX = 2;

/** Composited marked-area results kept for drawing again: the one shown and the one before it (Compare and variants go back and forth). */
export const RESULT_SCREEN_RECENT_LIMIT = 2;

/** A picture to draw. `key` names what it is (whole, area, preview, or the sharp patch with its address). */
export type ResultScreenLayer = Omit<ScreenPictureLayer, 'clip'> & Readonly<{ key: string; edgeInset?: number }>;

/** Why the result is not drawn on the canvas and its image element shows instead. Never silent: it is recorded. */
export type ResultScreenFallback = ScreenDrawFailure | 'no-webgl' | 'patch-decode' | 'source-decode';

interface Remembered {
  readonly pixels: GeneralImagePixels;
  readonly binding: object;
  readonly value: Readonly<{ source: ScreenPictureSource; rect: AreaEditRect | null }> | null;
}

const recent: Remembered[] = [];

/** How many composited results are held right now (for tests and memory checks). */
export function rememberedResultScreenSources(): number {
  return recent.length;
}

function remember(pixels: GeneralImagePixels, binding: object, make: () => Remembered['value']): Remembered['value'] {
  const index = recent.findIndex(entry => entry.pixels === pixels && entry.binding === binding);
  if (index >= 0) {
    const [entry] = recent.splice(index, 1);
    recent.push(entry!);
    return entry!.value;
  }
  const value = make();
  recent.push({ pixels, binding, value });
  while (recent.length > RESULT_SCREEN_RECENT_LIMIT) recent.shift();
  return value;
}

const IMAGE_ELEMENT_MAX_EDGE = 1024;
const imageElementPixels = new WeakMap<GeneralImagePixels, GeneralImagePixels>();

/**
 * A small copy for the image element, which shows only until the canvas-drawn result replaces it: decoding every pixel
 * there as well would hold the photo twice more. Nothing else may read it; Keep and the canvas use the result itself.
 */
export function resultImageElementPixels(pixels: GeneralImagePixels): GeneralImagePixels {
  const longest = Math.max(pixels.width, pixels.height);
  if (longest <= IMAGE_ELEMENT_MAX_EDGE || !ScreenPresenter.supported()) return pixels;
  const known = imageElementPixels.get(pixels);
  if (known) return known;
  const source = decodeGeneralImagePixels(pixels);
  if (!source) return pixels;
  const width = Math.max(1, Math.round(pixels.width * IMAGE_ELEMENT_MAX_EDGE / longest)), height = Math.max(1, Math.round(pixels.height * IMAGE_ELEMENT_MAX_EDGE / longest));
  const from = new Uint32Array(source.buffer, source.byteOffset, pixels.width * pixels.height);
  const to = new Uint32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = Math.floor((y + 0.5) * pixels.height / height) * pixels.width;
    for (let x = 0; x < width; x += 1) to[y * width + x] = from[row + Math.floor((x + 0.5) * pixels.width / width)]!;
  }
  const small = encodeGeneralImagePixels(width, height, new Uint8Array(to.buffer)) ?? pixels;
  imageElementPixels.set(pixels, small);
  return small;
}

/** The result's own pixels, as Keep writes them. Its encoded pixels are held anyway, so the decoded ones are not kept. */
function fullSource(pixels: GeneralImagePixels): NonNullable<Remembered['value']> {
  return { source: Object.freeze({ width: pixels.width, height: pixels.height, rgba: () => decodeGeneralImagePixels(pixels) }), rect: null };
}

/** A marked-area result at the crop's full size, every pixel opaque, as Keep composites it. */
function areaSource(capture: GeneralImageCapture, pixels: GeneralImagePixels): Remembered['value'] {
  return remember(pixels, capture.binding, () => {
    const rendered = renderGeneralImageAreaPreviewPatch(capture.binding, pixels, 'replacement', false);
    if (!rendered) return null;
    const rect = rendered.plan.cropRect;
    return { source: Object.freeze({ width: rect.width, height: rect.height, rgba: rendered.compositedCropRgba }), rect };
  });
}

function report(reason: ResultScreenFallback): void {
  recordDiagnostic({ kind: 'error', message: 'result-screen-fallback', detail: `result-screen:${reason}` });
}

/**
 * What the canvas-drawn result shows, route by route; null where only the image element can show it (a framed result,
 * or a picture still being prepared).
 *
 * - Whole photo at full size: the result itself, drawn as the canvas will draw it once kept.
 * - Marked area: the crop as Keep composites it, over the canvas.
 * - A photo too large to send whole: the screen-size preview of the changed pixels (unchanged ones stay clear, so the
 *   canvas shows them), and at 100% and above the visible part at full size, as Keep composites it.
 *
 * Every source arrives as bytes (decoded here, or handed over by the code that made it); nothing is fetched.
 */
export function useResultScreenLayers(
  enabled: boolean,
  capture: GeneralImageCapture | null,
  pixels: GeneralImagePixels,
  documentSize: Readonly<{ width: number; height: number }>,
  native: Readonly<{ url: string | null; png: Uint8Array | null; rect: AreaEditRect | null }>,
): readonly ResultScreenLayer[] | null {
  // Without WebGL2 (and in tests without a GPU) the image element shows the result, as it always has.
  const on = enabled && ScreenPresenter.supported();
  const areaEdit = on ? capture?.areaEdit ?? null : null;
  const scaled = on && capture?.scaledPhoto?.downscaled ? capture.scaledPhoto : null;
  const wholeOrArea = on && !scaled;
  const [scaledPreview, setScaledPreview] = useState<Readonly<{ pixels: GeneralImagePixels; source: ScreenPictureSource }> | null>(null);
  const [nativePatch, setNativePatch] = useState<Readonly<{ png: Uint8Array; source: ScreenPictureSource }> | null>(null);
  const [own, setOwn] = useState<Readonly<{ pixels: GeneralImagePixels; source: ScreenPictureSource; rect: AreaEditRect | null }> | null>(null);

  useEffect(() => {
    if (enabled && !on) report('no-webgl');
  }, [enabled, on]);

  // Decoding (about 60 ms at 4 MP) waits until the image element's picture is on screen; the drawing replaces it then.
  // A picture not shown lets go of its pixels at once, so only the recent cache holds results nobody is looking at.
  useEffect(() => {
    if (!wholeOrArea) { setOwn(null); return undefined; }
    const timer = setTimeout(() => {
      const value = areaEdit && capture ? areaSource(capture, pixels) : fullSource(pixels);
      if (!value) report('source-decode');
      setOwn(value ? { pixels, source: value.source, rect: value.rect } : null);
    }, 0);
    return () => clearTimeout(timer);
  }, [areaEdit, capture, pixels, wholeOrArea]);

  useEffect(() => {
    if (!scaled || !capture) { setScaledPreview(null); return undefined; }
    let current = true;
    void renderGeneralImageScaledPreviewAsync(capture.binding, pixels).then(rendered => {
      if (!current) return;
      if (!rendered) { report('source-decode'); return; }
      setScaledPreview({ pixels, source: Object.freeze({ width: rendered.width, height: rendered.height, rgba: rendered.previewRgba }) });
    }, () => { if (current) report('source-decode'); });
    return () => { current = false; };
  }, [capture, pixels, scaled]);

  // The sharp patch's PNG bytes come straight from the code that encoded them (no address is fetched), decoded without
  // any colour or orientation step, like every other source.
  const png = scaled ? native.png : null;
  useEffect(() => {
    if (!png) { setNativePatch(null); return undefined; }
    let current = true;
    void decodeRgba8Png(png).then(decoded => {
      if (current) setNativePatch({ png, source: Object.freeze({ width: decoded.width, height: decoded.height, rgba: decoded.data }) });
    }, () => { if (current) report('patch-decode'); });
    return () => { current = false; };
  }, [png]);

  return useMemo(() => {
    if (!on) return null;
    const whole = { x: 0, y: 0, width: documentSize.width, height: documentSize.height };
    if (!scaled) {
      if (own?.pixels !== pixels) return null;
      if (areaEdit) return own.rect ? [{ key: 'area', source: own.source, placement: own.rect, keepAlpha: false, edgeInset: PATCH_EDGE_DEVICE_PX }] : null;
      return [{ key: 'whole', source: own.source, placement: whole, keepAlpha: false }];
    }
    if (scaledPreview?.pixels !== pixels) return null;
    const layers: ResultScreenLayer[] = [{ key: 'preview', source: scaledPreview.source, placement: whole, keepAlpha: true }];
    if (nativePatch && nativePatch.png === native.png && native.url && native.rect
      && nativePatch.source.width === native.rect.width && nativePatch.source.height === native.rect.height) {
      layers.push({ key: nativeLayerKey(native.url), source: nativePatch.source, placement: native.rect, keepAlpha: false, edgeInset: PATCH_EDGE_DEVICE_PX });
    }
    return layers;
  }, [areaEdit, documentSize.height, documentSize.width, on, native.png, native.rect, native.url, nativePatch, own, pixels, scaled, scaledPreview]);
}

/** The key of the sharp patch layer for that address; its image element hides only once this key is on screen. */
export function nativeLayerKey(url: string): string {
  return `native:${url}`;
}

export interface ResultScreenCanvasProps {
  readonly layers: readonly ResultScreenLayer[] | null;
  /** The photo's box in the workspace, in CSS pixels: the canvas sits inside it, moved back to the workspace's origin. */
  readonly frame: Readonly<{ left: number; top: number; width: number; height: number }>;
  /** The Compare split (0..100, from the left of the photo) or Hold Before. */
  readonly split: number;
  readonly before: boolean;
  readonly style?: CSSProperties;
  /** The keys of the layers now on screen, or null when nothing is (no WebGL, a lost context, a picture too large). */
  readonly onShown: (keys: readonly string[] | null) => void;
}

/**
 * The result drawn with the canvas's own present shader on the canvas's device-pixel grid, so it looks exactly as the
 * kept photo will at every zoom and screen scale. It covers the workspace like the canvas does and is clear outside the
 * picture; Compare and Hold Before clip it as they clip the image element.
 */
export function ResultScreenCanvas({ layers, frame, split, before, style, onShown }: ResultScreenCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const presenterRef = useRef<ScreenPresenter | null>(null);
  const appearance = useEditorStore(state => state.appearance.theme);
  const [, seeAppearance] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    window.addEventListener(APPEARANCE_RESOLVED_EVENT, seeAppearance);
    return () => window.removeEventListener(APPEARANCE_RESOLVED_EVENT, seeAppearance);
  }, []);
  const theme = resolveThemeMode(appearance);
  const [lost, setLost] = useState(false);
  const [shownKeys, setShownKeys] = useState<readonly string[] | null>(null);
  const [fallback, setFallback] = useState<ResultScreenFallback | null>(null);
  const viewport = useEditorStore(state => state.viewport);
  const canvasSize = useEditorStore(state => state.canvasSize);
  const shownRef = useRef<readonly string[] | null>(null);
  const reported = useRef<ResultScreenFallback | null>(null);
  const tell = useRef(onShown);
  tell.current = onShown;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const lose = (event: Event) => { event.preventDefault(); setLost(true); };
    const restore = () => { presenterRef.current?.dispose(); presenterRef.current = null; setLost(false); };
    canvas.addEventListener('webglcontextlost', lose);
    canvas.addEventListener('webglcontextrestored', restore);
    return () => {
      canvas.removeEventListener('webglcontextlost', lose);
      canvas.removeEventListener('webglcontextrestored', restore);
      presenterRef.current?.dispose();
      presenterRef.current = null;
      if (shownRef.current) { shownRef.current = null; tell.current(null); }
    };
  }, []);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    let drawn: readonly string[] | null = null;
    let failure: ResultScreenFallback | null = null;
    if (canvas && layers && canvasSize.width > 0 && canvasSize.height > 0) {
      if (lost) failure = 'context-lost';
      else {
        presenterRef.current ??= ScreenPresenter.create(canvas);
        const presenter = presenterRef.current;
        if (!presenter) failure = 'no-webgl';
        else {
          presenter.retain(layers.map(layer => layer.source));
          const width = Math.round(canvasSize.width * canvasSize.dpr), height = Math.round(canvasSize.height * canvasSize.dpr);
          failure = presenter.draw(layers.map(({ edgeInset, key: _key, ...layer }): ScreenPictureLayer => {
            if (edgeInset === undefined) return layer;
            // A patch's edge pixels are left to the canvas: there the canvas already shows what Keep will.
            const x = (viewport.panX + layer.placement.x * viewport.zoom) * canvasSize.dpr;
            const y = (viewport.panY + layer.placement.y * viewport.zoom) * canvasSize.dpr;
            const w = layer.placement.width * viewport.zoom * canvasSize.dpr, h = layer.placement.height * viewport.zoom * canvasSize.dpr;
            const left = Math.ceil(x) + edgeInset, top = Math.ceil(y) + edgeInset;
            const right = Math.floor(x + w) - edgeInset, bottom = Math.floor(y + h) - edgeInset;
            return { ...layer, clip: { x: Math.max(0, left), y: Math.max(0, top), width: Math.max(0, Math.min(width, right) - Math.max(0, left)), height: Math.max(0, Math.min(height, bottom) - Math.max(0, top)) } };
          }), viewport, canvasSize, canvasCheckerGreys(theme));
          if (!failure) drawn = layers.map(layer => layer.key);
        }
      }
    }
    if (failure && reported.current !== failure) { reported.current = failure; report(failure); }
    setFallback(failure);
    const same = drawn === shownRef.current || (drawn && shownRef.current && drawn.length === shownRef.current.length && drawn.every((key, index) => key === shownRef.current![index]));
    if (!same) {
      shownRef.current = drawn;
      setShownKeys(drawn);
      tell.current(drawn);
    }
  }, [canvasSize, layers, lost, theme, viewport]);

  const leftClip = before ? null : frame.left + (Math.min(100, Math.max(0, split)) / 100) * frame.width;
  // What is on screen by kind (whole, area, preview, native), for anyone checking the page; addresses are left out.
  const kinds = shownKeys?.map(key => key.split(':')[0]).join(' ');
  return <canvas ref={canvasRef} aria-hidden="true" data-general-image-screen-result={kinds ?? 'none'} data-general-image-screen-fallback={fallback ?? undefined}
    className="pointer-events-none absolute select-none"
    style={{
      ...style,
      left: -frame.left,
      top: -frame.top,
      width: canvasSize.width,
      height: canvasSize.height,
      clipPath: before ? 'inset(0 0 0 100%)' : split > 0 ? `inset(0 0 0 ${String(leftClip)}px)` : undefined,
      visibility: shownKeys && style?.visibility !== 'hidden' ? undefined : 'hidden',
    }} />;
}
