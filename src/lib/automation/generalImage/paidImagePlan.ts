/**
 * What each image service sends for a request: its canvases and the window of the photo it cuts. Pure, so that the service
 * and the browser's last check before a call leaves (`sentPhotoShare.ts`) use one plan. Prices, bodies and retries stay
 * with the services in `scripts/generalImageWorker/`.
 */
import {
  createGeminiFrameMapping, GEMINI_SURGICAL_FOCUS_LIMITS, measureGeminiFocusWindowAnchors, planGeminiFocusWindow,
  type GeminiFocusWindow, type GeminiFrameMapping, type GeminiPixelRect,
} from './paidFocusWindow';
import { detectPaidPatchKind, type PaidPatchKind } from './paidPatchPrompt';
import { generalImageByteLength } from './pixels';

/** The default (owner, 2026-12-08): Nano Banana 3, the newest Gemini image model (ADR 0156). */
const REVIEWED_MODEL = 'gemini-nano-banana-3';
export const GEMINI_IMAGE_DEFAULT_MODEL = REVIEWED_MODEL;
/** The previous default stays admitted, priced and on its own canvases so a saved configuration still runs. */
export const GEMINI_IMAGE_NANO_BANANA_2_1_MODEL = 'gemini-nano-banana-2.1' as const;
/** Opt-in Nano Banana 2 Lite: 1K only, its own revision suffix, hold and usage pricing. The default stays REVIEWED_MODEL. */
export const GEMINI_IMAGE_LITE_MODEL = 'gemini-3.1-flash-lite-image';
export type GeminiImageModel = typeof REVIEWED_MODEL | typeof GEMINI_IMAGE_NANO_BANANA_2_1_MODEL | typeof GEMINI_IMAGE_LITE_MODEL;
export const GEMINI_IMAGE_LITE_REVISION_SUFFIX = '-lite-v1';
/** Nano Banana 3 bodies differ from 2.1 (own canvases, no max_output_tokens), so they carry their own revision suffix. */
export const GEMINI_IMAGE_NANO_BANANA_3_REVISION_SUFFIX = '-nb3-v1';
const LITE_RATIOS = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']);
/**
 * The kinds 'auto' (the default) sends with the hard mask: removals (owner decision 2026-12-08, for a mask that is not
 * worse than the envelope). The mask is neighbour-safe: the target and its shadow with a margin, never a neighbouring
 * object; a call whose target a neighbour overlaps goes as the envelope. The hard mask sends the envelope's crop grown
 * with real photo to at least 512 px a side, at the crop's own resolution as PNG, with the binary mask. A crop it
 * cannot take, or whose price bound exceeds the call's hold, keeps the envelope; `regionalMask: 'envelope'` forces the
 * envelope for every kind. Clean plates and repairs stay on the envelope unless 'hard-mask' is set.
 */
export const GEMINI_HARD_MASK_AUTO_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set<PaidPatchKind>(['remove']);
/** 'auto' sends a different set of kinds with the hard mask than 'hard-mask' does, so receipts and caches tell them apart. */
export const GEMINI_HARD_MASK_AUTO_REVISION_SUFFIX = '-mask-remove-v1';
export const GEMINI_ROUTED_REVISION_SUFFIX = '-route-lite-first-v1';
export const GEMINI_ROUTINE_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set(['remove', 'clean-plate', 'paste-harmonize']);
/** 2048x2048 is the 2K patch budget the guide names (about 4.2 MP); 4K and 8K with a mask return 400. */
export const GEMINI_HARD_MASK_LIMITS = Object.freeze({ minEdge: 512, maxPixels: 2048 * 2048, maxAspect: 8 });
/** Regional kinds whose whole job is inside the mask; additions, relighting and outpainting keep the envelope. */
export const GEMINI_HARD_MASK_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set(['remove', 'clean-plate', 'surgical-repair']);
/** Request bodies in hard-mask mode differ (tagged parts, PNG reply, no aspect canvas), so they carry their own suffix. */
export const GEMINI_HARD_MASK_REVISION_SUFFIX = '-mask-v1';

export interface Canvas { readonly width: number; readonly height: number; readonly ratio: string }
const CANVASES: readonly Canvas[] = [
  { ratio: '1:1', width: 1024, height: 1024 }, { ratio: '2:3', width: 848, height: 1264 },
  { ratio: '3:2', width: 1264, height: 848 }, { ratio: '3:4', width: 896, height: 1200 },
  { ratio: '4:3', width: 1200, height: 896 }, { ratio: '4:5', width: 928, height: 1152 },
  { ratio: '5:4', width: 1152, height: 928 }, { ratio: '9:16', width: 768, height: 1376 },
  { ratio: '16:9', width: 1376, height: 768 }, { ratio: '21:9', width: 1584, height: 672 },
  { ratio: '1:4', width: 512, height: 2048 }, { ratio: '4:1', width: 2048, height: 512 },
  { ratio: '1:8', width: 384, height: 3072 }, { ratio: '8:1', width: 3072, height: 384 },
];
/**
 * Nano Banana 3 1K canvases, from https://aistudio.google.com/docs/image-generation#aspect-ratios-and-image-size (read
 * 2026-12-08). They differ from 2.1 for every ratio but 1:1, 1:4 and 4:1; 3:2 (1248x832) and 4:5 (895x1120) were
 * confirmed live on 2026-12-08.
 */
const NANO_BANANA_3_CANVASES: readonly Canvas[] = Object.freeze([
  { ratio: '1:1', width: 1024, height: 1024 }, { ratio: '2:3', width: 832, height: 1248 },
  { ratio: '3:2', width: 1248, height: 832 }, { ratio: '3:4', width: 864, height: 1152 },
  { ratio: '4:3', width: 1152, height: 864 }, { ratio: '4:5', width: 895, height: 1120 },
  { ratio: '5:4', width: 1120, height: 895 }, { ratio: '9:16', width: 756, height: 1344 },
  { ratio: '16:9', width: 1344, height: 756 }, { ratio: '21:9', width: 1493, height: 640 },
  { ratio: '1:4', width: 512, height: 2048 }, { ratio: '4:1', width: 2048, height: 512 },
  { ratio: '1:8', width: 352, height: 2816 }, { ratio: '8:1', width: 2816, height: 352 },
].map(canvas => Object.freeze(canvas)));
/**
 * 2K canvases for the ten aspect ratios every Gemini 3 image model documents (twice each 1K canvas). Each size was
 * confirmed live on gemini-nano-banana-2.1 on 2026-12-06 (one probe per ratio; 1:1 and 3:2 by the imgneon probes).
 */
export const GEMINI_2K_CANVASES: readonly Canvas[] = Object.freeze([
  { ratio: '1:1', width: 2048, height: 2048 }, { ratio: '2:3', width: 1696, height: 2528 },
  { ratio: '3:2', width: 2528, height: 1696 }, { ratio: '3:4', width: 1792, height: 2400 },
  { ratio: '4:3', width: 2400, height: 1792 }, { ratio: '4:5', width: 1856, height: 2304 },
  { ratio: '5:4', width: 2304, height: 1856 }, { ratio: '9:16', width: 1536, height: 2752 },
  { ratio: '16:9', width: 2752, height: 1536 }, { ratio: '21:9', width: 3168, height: 1344 },
].map(canvas => Object.freeze(canvas)));
/** Nano Banana 3 2K canvases for the same ten ratios, from the same table (read 2026-12-08); the largest is 4.13 MP. */
export const GEMINI_NANO_BANANA_3_2K_CANVASES: readonly Canvas[] = Object.freeze([
  { ratio: '1:1', width: 2048, height: 2048 }, { ratio: '2:3', width: 1664, height: 2496 },
  { ratio: '3:2', width: 2496, height: 1664 }, { ratio: '3:4', width: 1752, height: 2336 },
  { ratio: '4:3', width: 2336, height: 1752 }, { ratio: '4:5', width: 1817, height: 2272 },
  { ratio: '5:4', width: 2272, height: 1817 }, { ratio: '9:16', width: 1530, height: 2720 },
  { ratio: '16:9', width: 2720, height: 1530 }, { ratio: '21:9', width: 3061, height: 1312 },
].map(canvas => Object.freeze(canvas)));
/** `false` is the 2.1 table (the historical default for offline callers), `true` the Lite table. */
export type GeminiCanvasModel = boolean | GeminiImageModel;
export interface CanvasTable { readonly oneK: readonly Canvas[]; readonly twoK: readonly Canvas[]; readonly focus2K: readonly Canvas[]; readonly autoFullFrame2K: Canvas }
export function canvasTable(model: GeminiCanvasModel): CanvasTable {
  return model === REVIEWED_MODEL ? NANO_BANANA_3_TABLE : model === true || model === GEMINI_IMAGE_LITE_MODEL ? LITE_TABLE : NANO_BANANA_2_1_TABLE;
}
function byRatioCloseness(canvases: readonly Canvas[], width: number, height: number): Canvas[] {
  const target = width / height;
  return [...canvases].sort((a, b) => Math.abs(Math.log(a.width / a.height / target)) - Math.abs(Math.log(b.width / b.height / target)) || a.width * a.height - b.width * b.height);
}

const FOCUS_1K_RATIOS = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9']);
function buildCanvasTable(oneK: readonly Canvas[], twoK: readonly Canvas[]): CanvasTable {
  return Object.freeze({
    oneK, twoK,
    focus2K: twoK.filter(canvas => FOCUS_1K_RATIOS.has(canvas.ratio)),
    // The 2K carrier automatic sizing uses for a window around an edit, and for a whole photo `autoWholePhoto2K` does not reshape.
    autoFullFrame2K: twoK.find(canvas => canvas.ratio === '3:2')!,
  });
}
const NANO_BANANA_2_1_TABLE = buildCanvasTable(CANVASES, GEMINI_2K_CANVASES);
const LITE_TABLE = buildCanvasTable(CANVASES.filter(canvas => LITE_RATIOS.has(canvas.ratio)), GEMINI_2K_CANVASES);
const NANO_BANANA_3_TABLE = buildCanvasTable(NANO_BANANA_3_CANVASES, GEMINI_NANO_BANANA_3_2K_CANVASES);

// Exact Nano Banana 2.1 and 3 sizes: https://aistudio.google.com/docs/image-generation#aspect-ratios-and-image-size
function fullFrameCanvasFor(width: number, height: number, imageSize: '1K' | '2K', canvasModel: GeminiCanvasModel = false): Canvas | null {
  const table = canvasTable(canvasModel);
  const canvases = imageSize === '2K' ? table.twoK : table.oneK;
  const candidates = canvases.filter(canvas => createGeminiFrameMapping(width, height, canvas.width, canvas.height) !== null);
  candidates.sort((a, b) => Math.abs(Math.log(a.width / a.height / (width / height))) - Math.abs(Math.log(b.width / b.height / (width / height))) || a.width * a.height - b.width * b.height);
  return candidates[0] ?? null;
}
/**
 * The 2K canvas automatic sizing sends a whole photo on, or null to stay at 1K. Nano Banana 3 takes the shape closest to a
 * photo over 1024 px, so square and tall photos get 2K too. Nano Banana 2.1 and photos up to 1024 px keep the 3:2 canvas.
 */
function autoWholePhoto2K(width: number, height: number, canvasModel: GeminiCanvasModel): Canvas | null {
  if (canvasModel === REVIEWED_MODEL && Math.max(width, height) > 1024) return fullFrameCanvasFor(width, height, '2K', canvasModel);
  const canvas = canvasTable(canvasModel).autoFullFrame2K;
  return createGeminiFrameMapping(width, height, canvas.width, canvas.height) ? canvas : null;
}
/** Bounding box of the mask (non-zero `channel`) in carrier pixels, or null for an empty mask. */
export function geminiMaskBox(mask: Uint8Array, width: number, height: number, channel: 0 | 3 = 3): Readonly<{ x: number; y: number; width: number; height: number }> | null {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (mask[(y * width + x) * 4 + channel] === 0) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}
export function isGeminiUpscaleDetailPrompt(prompt: string): boolean {
  return /\b(upscal\w*|enlarg\w*|super[- ]?res\w*|high[- ]?res\w*|crisp\s+detail|1000\s*px)\b/i.test(prompt);
}

export interface GeminiFullFramePlan {
  readonly imageSize: '1K' | '2K';
  readonly canvas: Canvas;
  readonly focus: GeminiFocusWindow | null;
  readonly mapping: GeminiFrameMapping;
}

export const FOCUS_WINDOW_MIN_EXTERIOR_TEXTURE_SHARE = 0.22;
export const FOCUS_WINDOW_MIN_FULL_FRAME_SHARE_GAIN = 0.04;
const FOCUS_WINDOW_ANCHOR_GRADIENT = 12;
const FOCUS_WINDOW_MIN_TEXTURED_PIXELS = 256;

/**
 * Verifies a magnified focus crop retains enough unmasked exterior texture anchors for post-edit registration.
 * On studio-white product photos where a wide text mask covers most of the cropped object, cropping away
 * exterior landmarks can drop unmasked texture below 22% and cause alignment rejection; falling back to the
 * full frame keeps all rigid anchors visible.
 */
export function focusWindowHasEnoughExteriorAnchors(
  source: Uint8Array | null | undefined,
  mask: Uint8Array | null,
  width: number,
  height: number,
  focus: GeminiFocusWindow,
): boolean {
  const count = width * height;
  if (!source || !mask || source.length !== count * 4 || mask.length !== count * 4 || width < 3 || height < 3) return true;
  const fx0 = focus.x;
  const fy0 = focus.y;
  const fx1 = focus.x + focus.width;
  const fy1 = focus.y + focus.height;
  let fullTotTex = 0;
  let fullOutTex = 0;
  let focusTotTex = 0;
  let focusOutTex = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    const inFocusY = y >= fy0 && y < fy1;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = row + x;
      const off = idx * 4;
      if (source[off + 3]! === 0) continue;
      const r = source[off]!;
      const g = source[off + 1]!;
      const b = source[off + 2]!;
      const nL = off - 4;
      const nR = off + 4;
      const nU = off - width * 4;
      const nD = off + width * 4;
      const textured = (
        Math.abs(r - source[nL]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(g - source[nL + 1]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(b - source[nL + 2]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(r - source[nR]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(g - source[nR + 1]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(b - source[nR + 2]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(r - source[nU]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(g - source[nU + 1]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(b - source[nU + 2]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(r - source[nD]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(g - source[nD + 1]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(b - source[nD + 2]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
      );
      if (!textured) continue;
      const unmasked = mask[off + 3]! === 0;
      fullTotTex += 1;
      if (unmasked) fullOutTex += 1;
      if (inFocusY && x >= fx0 && x < fx1) {
        focusTotTex += 1;
        if (unmasked) focusOutTex += 1;
      }
    }
  }
  if (focusTotTex < FOCUS_WINDOW_MIN_TEXTURED_PIXELS || fullTotTex < FOCUS_WINDOW_MIN_TEXTURED_PIXELS) return true;
  const focusOutShare = focusOutTex / focusTotTex;
  const fullOutShare = fullOutTex / fullTotTex;
  return !(focusOutShare < FOCUS_WINDOW_MIN_EXTERIOR_TEXTURE_SHARE && fullOutShare > focusOutShare + FOCUS_WINDOW_MIN_FULL_FRAME_SHARE_GAIN);
}

/**
 * Whether a window leaves enough of the person's photo out to be a crop of it. Given only for work they marked an area
 * for; a plan then takes a smaller window when its usual one is not a crop, and keeps the usual one when none is.
 */
export type IsCrop = (window: Readonly<{ x: number; y: number; width: number; height: number }>) => boolean;

/**
 * Selects the full-frame or focus-window carrier and effective size ('1K' | '2K').
 * Under imageSize 'auto', uses a '2K' canvas whenever the padded focus crop or the whole frame has max(width, height) > 1024
 * or upscale detail mode is active (when admitted by mapping aspect tolerance), and '1K' otherwise. A focus crop goes on
 * the 3:2 canvas (2528x1696 on 2.1, 2496x1664 on Nano Banana 3), a whole frame on the one
 * `autoWholePhoto2K` names. Fixed '1K' and '2K' modes preserve exact historical carrier selection.
 */
export function selectGeminiFullFramePlan(
  width: number,
  height: number,
  mask: Uint8Array | null,
  prompt: string,
  imageSize: '1K' | '2K' | 'auto',
  focusMode: 'off' | 'auto',
  canvasModel: GeminiCanvasModel = false,
  source: Uint8Array | null = null,
  cropOnly = false,
  patchKind?: PaidPatchKind,
  avoidBisectBoxes?: readonly GeminiPixelRect[],
  isCrop?: IsCrop | null,
): GeminiFullFramePlan | null {
  const table = canvasTable(canvasModel);
  const lite = canvasModel === true || canvasModel === GEMINI_IMAGE_LITE_MODEL;
  const FOCUS_2K_CANVASES = table.focus2K, AUTO_FULL_FRAME_2K = table.autoFullFrame2K;
  if (cropOnly) {
    const wholeFrame = fullFrameCanvasFor(width, height, '1K', canvasModel) ?? undefined;
    const surgical = patchKind === 'surgical-repair' || (patchKind === undefined && detectPaidPatchKind(prompt) === 'surgical-repair');
    const surgicalOptions = surgical
      ? {
          surgical: true as const,
          targetScaleCap: GEMINI_SURGICAL_FOCUS_LIMITS.defaultTargetScaleCap,
          source,
        }
      : avoidBisectBoxes?.length ? { avoidBisectBoxes } : undefined;
    const allSizes: readonly ('1K' | '2K')[] = imageSize === 'auto' && !lite ? ['1K', '2K'] : [imageSize === 'auto' ? '1K' : imageSize];
    const maskBox = mask ? geminiMaskBox(mask, width, height) : null;
    const regional = (sizes: readonly ('1K' | '2K')[], accept: IsCrop | null, tight: boolean): GeminiFullFramePlan | null => {
      for (const size of sizes) {
        // 2K tries the canvas closest to the target box's ratio first and keeps the first that admits the crop.
        const canvases = size === '2K'
          ? (maskBox ? byRatioCloseness(FOCUS_2K_CANVASES, maskBox.width, maskBox.height) : FOCUS_2K_CANVASES)
          : table.oneK.filter(candidate => FOCUS_1K_RATIOS.has(candidate.ratio));
        let best: { plan: GeminiFullFramePlan; anchorsReady: boolean; cropArea: number } | null = null;
        for (const canvas of canvases) {
          if (size === '2K' && !surgical && best) break;
          const focus = planGeminiFocusWindow(mask, width, height, canvas.width, canvas.height, wholeFrame, true, tight ? { ...surgicalOptions, tight } : surgicalOptions);
          if (!focus || !focusWindowHasEnoughExteriorAnchors(source, mask, width, height, focus) || accept?.(focus) === false) continue;
          const plan: GeminiFullFramePlan = { imageSize: size, canvas, focus, mapping: focus.mapping };
          if (!surgical) {
            if (!best || canvas.width * canvas.height < best.plan.canvas.width * best.plan.canvas.height) {
              best = { plan, anchorsReady: true, cropArea: focus.width * focus.height };
            }
            continue;
          }
          const stats = source ? measureGeminiFocusWindowAnchors(source, mask, width, height, focus) : null;
          const anchorsReady = !stats || (stats.exteriorAnchorCount >= GEMINI_SURGICAL_FOCUS_LIMITS.minExteriorAnchors
            && stats.focusExteriorShare >= GEMINI_SURGICAL_FOCUS_LIMITS.minExteriorAnchorShare);
          const cropArea = focus.width * focus.height;
          const better = !best
            || (anchorsReady && !best.anchorsReady)
            || (anchorsReady === best.anchorsReady && (cropArea < best.cropArea
              || (cropArea === best.cropArea && canvas.width * canvas.height < best.plan.canvas.width * best.plan.canvas.height)));
          if (better) best = { plan, anchorsReady, cropArea };
        }
        if (best) return best.plan;
      }
      return null;
    };
    const usual = regional(allSizes, null, false);
    if (!isCrop || !usual?.focus || isCrop(usual.focus)) return usual;
    // The usual window shows nearly the whole photo: another shape, or the least margin, at the same size and price.
    return regional([usual.imageSize], isCrop, false) ?? regional([usual.imageSize], isCrop, true) ?? usual;
  }
  if (imageSize !== 'auto') {
    const canvas = fullFrameCanvasFor(width, height, imageSize, canvasModel);
    if (!canvas) return null;
    const frameMapping = createGeminiFrameMapping(width, height, canvas.width, canvas.height);
    if (!frameMapping) return null;
    const rawFocus = focusMode === 'auto' ? planGeminiFocusWindow(mask, width, height, canvas.width, canvas.height) : null;
    const focus = rawFocus && focusWindowHasEnoughExteriorAnchors(source, mask, width, height, rawFocus) ? rawFocus : null;
    return { imageSize, canvas, focus, mapping: focus ? focus.mapping : frameMapping };
  }
  const fullFrame1K = fullFrameCanvasFor(width, height, '1K', canvasModel);
  const upscaleDetail = isGeminiUpscaleDetailPrompt(prompt);
  if (mask !== null && focusMode === 'auto') {
    // A window around an edit keeps the 3:2-only 2K carrier: another shape could make the window show more of the photo.
    const focus2K = !lite ? planGeminiFocusWindow(mask, width, height, AUTO_FULL_FRAME_2K.width, AUTO_FULL_FRAME_2K.height, fullFrame1K ?? undefined) : null;
    if (focus2K && (Math.max(focus2K.width, focus2K.height) > 1024 || upscaleDetail) && focusWindowHasEnoughExteriorAnchors(source, mask, width, height, focus2K)) {
      return { imageSize: '2K', canvas: AUTO_FULL_FRAME_2K, focus: focus2K, mapping: focus2K.mapping };
    }
    const planned2K = focus2K ? { canvas: AUTO_FULL_FRAME_2K, focus: focus2K } : null;
    const candidates1K = table.oneK.filter(c => FOCUS_1K_RATIOS.has(c.ratio));
    let best1K: { canvas: Canvas; focus: GeminiFocusWindow; scale: number } | null = null;
    for (const candidateCanvas of candidates1K) {
      const candidateFocus = planGeminiFocusWindow(mask, width, height, candidateCanvas.width, candidateCanvas.height, fullFrame1K ?? undefined);
      if (!candidateFocus) continue;
      const distortion = Math.max(candidateFocus.mapping.scaleX / candidateFocus.mapping.scaleY, candidateFocus.mapping.scaleY / candidateFocus.mapping.scaleX);
      const scale = Math.min(candidateFocus.mapping.scaleX, candidateFocus.mapping.scaleY) / distortion;
      if (!best1K || scale > best1K.scale + 1e-6 || (Math.abs(scale - best1K.scale) <= 1e-6 && candidateCanvas.width * candidateCanvas.height < best1K.canvas.width * best1K.canvas.height)) {
        best1K = { canvas: candidateCanvas, focus: candidateFocus, scale };
      }
    }
    if (best1K) {
      if (planned2K && focus2K && Math.max(best1K.focus.width, best1K.focus.height) > 1024 && focusWindowHasEnoughExteriorAnchors(source, mask, width, height, focus2K)) {
        return { imageSize: '2K', canvas: planned2K.canvas, focus: focus2K, mapping: focus2K.mapping };
      }
      if (focusWindowHasEnoughExteriorAnchors(source, mask, width, height, best1K.focus)) {
        return { imageSize: '1K', canvas: best1K.canvas, focus: best1K.focus, mapping: best1K.focus.mapping };
      }
    }
  }
  if (!lite && (Math.max(width, height) > 1024 || upscaleDetail)) {
    const canvas2K = autoWholePhoto2K(width, height, canvasModel);
    if (canvas2K) {
      const mapping2K = createGeminiFrameMapping(width, height, canvas2K.width, canvas2K.height);
      if (mapping2K) return { imageSize: '2K', canvas: canvas2K, focus: null, mapping: mapping2K };
    }
  }
  if (!fullFrame1K) return null;
  const mapping1K = createGeminiFrameMapping(width, height, fullFrame1K.width, fullFrame1K.height);
  return mapping1K ? { imageSize: '1K', canvas: fullFrame1K, focus: null, mapping: mapping1K } : null;
}

/**
 * The native-size window the hard mask sends: the envelope plan's crop, grown with real surrounding photo to at least
 * 512 px a side (never padded or upscaled). Null when the photo itself is under 512 px a side, the window exceeds the
 * patch budget or 8:1, or any pixel in it is not fully opaque (the base must be opaque); the caller then keeps the envelope.
 */
export function planGeminiHardMaskWindow(focus: GeminiFocusWindow, source: Uint8Array): GeminiFocusWindow | null {
  const { sourceWidth, sourceHeight } = focus;
  const { minEdge, maxPixels, maxAspect } = GEMINI_HARD_MASK_LIMITS;
  if (sourceWidth < minEdge || sourceHeight < minEdge || source.length !== sourceWidth * sourceHeight * 4) return null;
  const grow = (start: number, length: number, limit: number): readonly [number, number] => {
    if (length >= minEdge) return [start, length];
    const begin = Math.max(0, Math.min(limit - minEdge, start - Math.floor((minEdge - length) / 2)));
    return [begin, minEdge];
  };
  const [x, width] = grow(focus.x, focus.width, sourceWidth);
  const [y, height] = grow(focus.y, focus.height, sourceHeight);
  if (width * height > maxPixels || Math.max(width / height, height / width) > maxAspect) return null;
  for (let row = y; row < y + height; row++) {
    for (let column = x; column < x + width; column++) if (source[(row * sourceWidth + column) * 4 + 3] !== 255) return null;
  }
  const mapping = createGeminiFrameMapping(width, height, width, height);
  return mapping ? Object.freeze({ sourceWidth, sourceHeight, x, y, width, height, mapping }) : null;
}

export interface GeminiRegionalPlan {
  readonly envelope: GeminiFullFramePlan | null;
  /** The tagged-mask window grown from the envelope's; the service may still fall back to the envelope. */
  readonly hard: GeminiFocusWindow | null;
}
/** Both windows a Gemini call may be sent with. A tagged-mask window that stops being a crop gives way to the envelope. */
export function planGeminiRequest(input: Readonly<{
  width: number; height: number; source: Uint8Array; mask: Uint8Array | null; prompt: string; imageSize: '1K' | '2K' | 'auto';
  focusMode: 'off' | 'auto'; canvasModel: GeminiCanvasModel; cropOnly: boolean; patchKind: PaidPatchKind | undefined;
  avoidBisectBoxes?: readonly GeminiPixelRect[]; graphicPrint: boolean; hardMask: boolean; isCrop?: IsCrop | null;
}>): GeminiRegionalPlan {
  const { source, isCrop, graphicPrint } = input;
  const grown = (focus: GeminiFocusWindow) => planGeminiHardMaskWindow(focus, source);
  // A graphic print goes only with a tagged mask, so its grown window is the one to measure.
  const accept: IsCrop | null = isCrop && graphicPrint ? window => isCrop(grown(window as GeminiFocusWindow) ?? window) : isCrop ?? null;
  const envelope = selectGeminiFullFramePlan(input.width, input.height, input.mask, input.prompt, input.imageSize, input.focusMode, input.canvasModel,
    source, input.cropOnly, input.patchKind, input.avoidBisectBoxes, accept);
  const focus = input.cropOnly && (graphicPrint || input.hardMask) ? envelope?.focus : null;
  const hard = focus ? grown(focus) : null;
  return { envelope, hard: hard && isCrop && !graphicPrint && !isCrop(hard) && isCrop(focus!) ? null : hard };
}

const OPENAI_IMAGE_MAX_WIDTH = 3840;
const OPENAI_IMAGE_MAX_HEIGHT = 2160;
export interface ImageEditGeometry { readonly height: number; readonly width: number; readonly x: number; readonly y: number }

/** Small sources use a documented standard canvas and retain their original pixel scale. */
export function imageEditGeometry(width: number, height: number): ImageEditGeometry | null {
  let paddedWidth = Math.max(1024, Math.ceil(width / 16) * 16);
  let paddedHeight = Math.max(1024, Math.ceil(height / 16) * 16);
  if (paddedWidth / paddedHeight < 1 / 3) paddedWidth = Math.ceil(paddedHeight / 3 / 16) * 16;
  if (paddedWidth / paddedHeight > 3) paddedHeight = Math.ceil(paddedWidth / 3 / 16) * 16;
  if (paddedWidth > OPENAI_IMAGE_MAX_WIDTH || paddedHeight > OPENAI_IMAGE_MAX_HEIGHT || generalImageByteLength(paddedWidth, paddedHeight) === null) return null;
  return { width: paddedWidth, height: paddedHeight, x: Math.floor((paddedWidth - width) / 2), y: Math.floor((paddedHeight - height) / 2) };
}

const OPENAI_FOCUS_CARRIERS: readonly Readonly<{ width: number; height: number }>[] = Object.freeze([
  { width: 1024, height: 1024 },
  { width: 1536, height: 1024 },
  { width: 1024, height: 1536 },
]);

/** Uses the smallest native-resolution carrier for a crop-only request. */
export function planOpenAIFocusWindow(
  localMask: Uint8Array | null,
  sourceWidth: number,
  sourceHeight: number,
  fullGeometry: Readonly<{ width: number; height: number }>,
  cropOnly = false,
  isCrop?: IsCrop | null,
): GeminiFocusWindow | null {
  if (!localMask) return null;
  let best: { focus: GeminiFocusWindow; scale: number } | null = null;
  for (const carrier of OPENAI_FOCUS_CARRIERS) {
    const focus = planGeminiFocusWindow(localMask, sourceWidth, sourceHeight, carrier.width, carrier.height, fullGeometry, cropOnly);
    if (!focus) continue;
    if (cropOnly) {
      if (!isCrop || isCrop(focus)) return focus;
      // The usual window shows nearly the whole photo: another carrier, or the least margin, when that leaves a crop.
      for (const tight of [false, true]) for (const other of OPENAI_FOCUS_CARRIERS) {
        const smaller = planGeminiFocusWindow(localMask, sourceWidth, sourceHeight, other.width, other.height, fullGeometry, true, { tight });
        if (smaller && isCrop(smaller)) return smaller;
      }
      return focus;
    }
    const scale = Math.min(focus.mapping.scaleX, focus.mapping.scaleY);
    if (!best || scale > best.scale + 1e-6 || (Math.abs(scale - best.scale) <= 1e-6 && carrier.width * carrier.height < best.focus.mapping.carrierWidth * best.focus.mapping.carrierHeight)) {
      best = { focus, scale };
    }
  }
  return best ? best.focus : null;
}

