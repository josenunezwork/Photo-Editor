/**
 * Nano Banana 3 tagged hard mask for regional paid patches. Facts from the image-generation guide
 * (https://aistudio.google.com/docs/image-generation, "Hard mask-based editing", read 2026-12-08): the base image part
 * carries `annotations: [{ type: 'image_metadata', reference_type: 'base_image' }]` and the mask part
 * `reference_type: 'mask'`; the mask is a PNG whose pixels above 127 are editable and match the base's pixel size; the
 * base lies between 512x512 and the 2K patch budget with at most 8:1; the reply keeps the base's native dimensions.
 * Google calls this high-precision control, not pixel identity, with a soft blended transition at the mask boundary and
 * no update to shadows outside the mask, so the device still composites the reply under its own pixel lock.
 */
import { dilateSquare } from '@/lib/automation/generalImage/criticCoverageKernel';
import { createGeminiFrameMapping, type GeminiFocusWindow } from './geminiFrameMapping';
import { attachedCastShadow, growThinRemovalMatte } from './layerSourceExecutor';
import type { PaidPatchKind } from './paidPatchPrompt';
import type { GenerativeSoftZone } from './composePaidCarrierResult';

/** 'envelope' = the untagged mask picture and its sentence on an aspect canvas; 'hard-mask' = tagged base and mask at native size. */
export type GeminiRegionalMaskMode = 'envelope' | 'hard-mask' | 'auto';
/** 2048x2048 is the 2K patch budget the guide names (about 4.2 MP); 4K and 8K with a mask return 400. */
export const GEMINI_HARD_MASK_LIMITS = Object.freeze({ minEdge: 512, maxPixels: 2048 * 2048, maxAspect: 8 });
/** Regional kinds whose whole job is inside the mask; additions, relighting and outpainting keep the envelope. */
export const GEMINI_HARD_MASK_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set(['remove', 'clean-plate', 'surgical-repair']);
/** Request bodies in hard-mask mode differ (tagged parts, PNG reply, no aspect canvas), so they carry their own suffix. */
export const GEMINI_HARD_MASK_REVISION_SUFFIX = '-mask-v1';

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

/** Output tier for pricing a native-size reply: up to one megapixel is the 1K image, larger the 2K image. */
export function geminiHardMaskImageSize(width: number, height: number): '1K' | '2K' {
  return width * height <= 1024 * 1024 ? '1K' : '2K';
}

/**
 * Band past the write zone so the model's blended mask boundary falls outside what the device may write. Live
 * (lane nb3mask, 2026-12-08) a 4 px band left pale blocks along a removal zone's straight edges on 2 of 2 calls; 16 px
 * (1/64 of the long side) cleared them with no rise in refusals.
 */
export function geminiHardMaskMarginPx(width: number, height: number): number {
  return Math.max(16, Math.round(Math.max(width, height) / 64));
}

/**
 * The binary mask sent with the base, on the window grid: the zone the device may write (`mask` alpha), the target's
 * thin-matte growth and attached cast shadow (shadows outside the mask do not change), widened by the boundary margin,
 * minus protected pixels. White 255 = editable, black 0 = keep; alpha is opaque.
 */
export function geminiHardMaskPlane(
  source: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  softZone: GenerativeSoftZone | null,
): { rgba: Uint8Array; editablePixels: number; shadowPixels: number; marginPx: number } {
  const pixels = width * height;
  if (source.length !== pixels * 4 || mask.length !== pixels * 4) throw new Error('Gemini hard mask dimensions are invalid.');
  const zone = Uint8Array.from({ length: pixels }, (_, i) => (mask[i * 4 + 3]! > 0 ? 1 : 0));
  const matte = softZone ? Uint8Array.from(softZone.core, value => (value ? 1 : 0)) : zone;
  const thin = growThinRemovalMatte(source, matte, width, height);
  const editable = Uint8Array.from(zone);
  let shadowPixels = 0;
  if (thin) {
    for (let i = 0; i < pixels; i++) if (thin.alpha[i]) editable[i] = 1;
    shadowPixels = thin.shadowPixels;
  } else {
    const shadow = attachedCastShadow(source, matte, width, height);
    if (shadow) for (let i = 0; i < pixels; i++) if (shadow[i]) { if (!editable[i]) shadowPixels++; editable[i] = 1; }
  }
  const marginPx = geminiHardMaskMarginPx(width, height);
  const widened = dilateSquare(editable, width, height, marginPx);
  const rgba = new Uint8Array(pixels * 4);
  let editablePixels = 0;
  for (let i = 0; i < pixels; i++) {
    const on = widened[i] && !softZone?.protectedPixels?.[i] ? 255 : 0;
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = on;
    rgba[i * 4 + 3] = 255;
    if (on) editablePixels++;
  }
  return { rgba, editablePixels, shadowPixels, marginPx };
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** Width and height from a PNG's leading IHDR chunk, before any decoder allocation; null for anything else. */
export function readGeminiPngGeometry(bytes: Uint8Array): Readonly<{ width: number; height: number }> | null {
  if (bytes.length < 33 || PNG_SIGNATURE.some((value, i) => bytes[i] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!) !== 'IHDR') return null;
  const width = view.getUint32(16), height = view.getUint32(20);
  return width > 0 && height > 0 && width <= 16_384 && height <= 16_384 ? Object.freeze({ width, height }) : null;
}
