import jpeg from 'jpeg-js';
import { detectPaidPatchKind, type PaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
import type { GeminiThinkingLevel } from './imagePrices';

export interface GeminiEditInputPart {
  readonly type: string;
  readonly text?: string;
  readonly mime_type?: string;
  readonly data?: string;
}

export type GeminiEditInputOrder = 'image-first' | 'text-first';

const REMOVAL_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set([
  'remove',
  'clean-plate',
]);

const MEDIUM_THINKING_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set([
  'surgical-repair',
  'add-integrate',
  'outpaint-frame',
]);

/**
 * Selects Gemini Interactions thinking_level by patch kind: medium for multi-step structural
 * synthesis (surgical-repair, add-integrate, outpaint-frame) and minimal for removal kinds
 * (remove, clean-plate), photometric harmonisation/relighting, or untyped full-frame requests.
 * Keeping both removal kinds at minimal avoids thought-triggered image_safety refusals and
 * incomplete thought-token exhaustion on overlaid marks while retaining 3072-token headroom.
 */
export function geminiThinkingLevelForPatchKind(
  kind: PaidPatchKind | undefined,
  regionalDefault = false,
): GeminiThinkingLevel {
  const effective = kind ?? (regionalDefault ? 'remove' : undefined);
  return effective !== undefined && MEDIUM_THINKING_PATCH_KINDS.has(effective) ? 'medium' : 'minimal';
}

/**
 * Places the edit instruction ahead of the image parts for removal kinds (remove, clean-plate)
 * so Gemini's multimodal safety classifier evaluates the in-place surface restoration intent
 * before seeing large semi-transparent overlays and text-shaped binary masks. Non-removal kinds
 * keep image-first ordering unchanged.
 */
export function geminiEditInputOrderForPatchKind(
  kind: PaidPatchKind | undefined,
  regionalDefault = false,
): GeminiEditInputOrder {
  const effective = kind ?? (regionalDefault ? 'remove' : undefined);
  return effective !== undefined && REMOVAL_PATCH_KINDS.has(effective) ? 'text-first' : 'image-first';
}

const MASK_LABEL = 'Image 2: edit mask for Image 1 (white = editable region, black = locked unchanged).';

function sourceLabel(width: number, height: number, focused: boolean): string {
  return `Image 1: source photograph${focused ? ' crop' : ''} (${width}x${height} px).`;
}

export function geminiRegionalPromptBytes(
  width: number,
  height: number,
  prompt: string,
  extraTextParts: readonly string[] = [],
): number {
  let extra = '';
  for (let i = 0; i < extraTextParts.length; i += 1) {
    extra += `Image ${i + 3}: ${extraTextParts[i]!}`;
  }
  return Buffer.byteLength(sourceLabel(width, height, true) + MASK_LABEL + extra + prompt, 'utf8');
}

/** Context parts have already passed the caller's disclosure and target-binding checks. */
export function geminiEditInput(options: {
  readonly width: number;
  readonly height: number;
  readonly focused: boolean;
  readonly sourcePngBase64: string;
  /** The encoding of `sourcePngBase64`; regional crops are sent as JPEG (see geminiRegionalSourceJpeg). */
  readonly sourceMimeType?: 'image/png' | 'image/jpeg';
  readonly maskPngBase64: string | null;
  readonly context?: readonly GeminiEditInputPart[];
  readonly prompt: string;
  readonly patchKind?: PaidPatchKind;
  readonly regionalDefault?: boolean;
  readonly order?: GeminiEditInputOrder;
}): GeminiEditInputPart[] {
  const media: GeminiEditInputPart[] = [
    { type: 'text', text: sourceLabel(options.width, options.height, options.focused) },
    { type: 'image', mime_type: options.sourceMimeType ?? 'image/png', data: options.sourcePngBase64 },
  ];
  let nextImage = 2;
  if (options.maskPngBase64 !== null) {
    media.push(
      { type: 'text', text: MASK_LABEL },
      { type: 'image', mime_type: 'image/png', data: options.maskPngBase64 },
    );
    nextImage += 1;
  }
  for (const part of options.context ?? []) {
    media.push(part.type === 'text' ? { ...part, text: `Image ${nextImage}: ${part.text}` } : part);
    if (part.type === 'image') nextImage += 1;
  }
  const resolvedKind = options.patchKind ?? detectPaidPatchKind(options.prompt);
  const order = options.order ?? geminiEditInputOrderForPatchKind(resolvedKind, options.regionalDefault);
  const promptPart: GeminiEditInputPart = { type: 'text', text: options.prompt };
  return order === 'text-first' ? [promptPart, ...media] : [...media, promptPart];
}

/** JPEG quality for regional source crops: a 1K photographic crop encodes to roughly 150–300 KB instead of 2–3 MB of PNG. */
export const GEMINI_REGIONAL_SOURCE_JPEG_QUALITY = 92;

/**
 * Encodes an opaque regional carrier as baseline JPEG q=92. Returns null when any pixel is not fully opaque, because JPEG
 * has no alpha and the caller must then keep the lossless PNG. Gemini answers in JPEG anyway; the device registers,
 * drift-corrects and pixel-locks the reply against the exact source, so the transport loss never reaches the result.
 */
export function geminiRegionalSourceJpeg(rgba: Uint8Array, width: number, height: number): string | null {
  if (rgba.length !== width * height * 4) return null;
  for (let index = 3; index < rgba.length; index += 4) if (rgba[index] !== 255) return null;
  const encoded = jpeg.encode({ data: rgba, width, height }, GEMINI_REGIONAL_SOURCE_JPEG_QUALITY);
  return Buffer.from(encoded.data).toString('base64');
}

/** Patch kinds whose single target the crop itself makes obvious; the black/white mask image is dropped for them by default. */
export const GEMINI_MASK_FREE_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set(['remove', 'clean-plate', 'paste-harmonize']);
/** Mask components smaller than this many carrier pixels (anti-aliasing specks) do not make a target ambiguous. */
const MIN_MASK_COMPONENT_PIXELS = 24;

/** A single counted target must fill at least this share of its box, or the box would cover protected content. */
export const GEMINI_MASK_FREE_MIN_BOX_FILL = 0.6;
type MaskBox = Readonly<{ x: number; y: number; width: number; height: number }>;

/**
 * Finds 8-connected mask regions of at least MIN_MASK_COMPONENT_PIXELS pixels (smaller specks are ignored), stopping at 2.
 * `box` and `fill` describe the counted components only, so a stray speck can never stretch the box. `channel` 3 reads an
 * alpha mask; 0 reads a carrier guide (grey in RGB, opaque alpha).
 */
export function geminiRegionalMaskTarget(mask: Uint8Array, width: number, height: number, channel: 0 | 3 = 3): Readonly<{ components: number; box: MaskBox | null; fill: number }> {
  const count = width * height;
  if (mask.length !== count * 4) return { components: 0, box: null, fill: 0 };
  const seen = new Uint8Array(count);
  const stack = new Int32Array(count);
  let components = 0, pixels = 0, minX = width, minY = height, maxX = -1, maxY = -1;
  for (let start = 0; start < count; start += 1) {
    if (seen[start] || mask[start * 4 + channel] === 0) continue;
    let top = 0, size = 0, cMinX = width, cMinY = height, cMaxX = -1, cMaxY = -1;
    stack[top++] = start; seen[start] = 1;
    while (top > 0) {
      const index = stack[--top]!;
      size += 1;
      const x = index % width, y = (index - x) / width;
      if (x < cMinX) cMinX = x;
      if (x > cMaxX) cMaxX = x;
      if (y < cMinY) cMinY = y;
      if (y > cMaxY) cMaxY = y;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (seen[next] || mask[next * 4 + channel] === 0) continue;
        seen[next] = 1; stack[top++] = next;
      }
    }
    if (size < MIN_MASK_COMPONENT_PIXELS) continue;
    components += 1; pixels += size;
    minX = Math.min(minX, cMinX); minY = Math.min(minY, cMinY); maxX = Math.max(maxX, cMaxX); maxY = Math.max(maxY, cMaxY);
    if (components >= 2) break;
  }
  if (maxX < 0) return { components: 0, box: null, fill: 0 };
  const box = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  return { components, box, fill: pixels / (box.width * box.height) };
}

/** Counts counted mask regions (see geminiRegionalMaskTarget), stopping at 2. */
export function geminiRegionalMaskComponents(mask: Uint8Array, width: number, height: number, channel: 0 | 3 = 3): number {
  return geminiRegionalMaskTarget(mask, width, height, channel).components;
}

/**
 * True when the mask image must accompany a regional edit: every kind outside GEMINI_MASK_FREE_PATCH_KINDS (surgical
 * collars, additions, relighting, outpainting), no counted target, a spatially ambiguous target (two or more regions),
 * or one target that fills less than GEMINI_MASK_FREE_MIN_BOX_FILL of its box (a ring, an L shape, a diagonal cable),
 * whose box would also cover protected content.
 */
export function geminiRegionalMaskImageNeeded(kind: PaidPatchKind | undefined, mask: Uint8Array, width: number, height: number, channel: 0 | 3 = 3): boolean {
  if (kind === undefined || !GEMINI_MASK_FREE_PATCH_KINDS.has(kind)) return true;
  const target = geminiRegionalMaskTarget(mask, width, height, channel);
  return target.components !== 1 || target.fill < GEMINI_MASK_FREE_MIN_BOX_FILL;
}

/**
 * True when a protected pixel (non-zero in the single-channel `protect` plane) lies inside `box` grown by `padPx`: a
 * mask-free brief anchors on the area around the target, so protected content there needs the mask image to stay put.
 */
export function geminiProtectNearBox(protect: Uint8Array, width: number, height: number, box: MaskBox, padPx: number): boolean {
  if (protect.length !== width * height) return true;
  const x0 = Math.max(0, box.x - padPx), x1 = Math.min(width, box.x + box.width + padPx);
  const y0 = Math.max(0, box.y - padPx), y1 = Math.min(height, box.y + box.height + padPx);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) if (protect[y * width + x]) return true;
  return false;
}

/** Protected pixels within this many crop pixels of the core's box keep the mask image (the box would reach them). */
export const GEMINI_MASK_FREE_PROTECT_PAD_PX = 24;

/**
 * The mask-image gate read on the soft zone's core (the defect itself, crop grid) instead of the sent zone, whose relight
 * band (~80 px) fattens a thin or diagonal target until it fills its box and the mask image is dropped. Also keeps the mask
 * image when protected pixels lie in or near the core's box. `box` anchors the mask-free brief.
 */
export function geminiRegionalCoreGate(kind: PaidPatchKind | undefined, core: Uint8Array, protectedPixels: Uint8Array | null, width: number, height: number): Readonly<{ maskImageNeeded: boolean; box: MaskBox | null }> {
  if (core.length !== width * height) return { maskImageNeeded: true, box: null };
  const rgba = new Uint8Array(core.length * 4);
  for (let i = 0; i < core.length; i += 1) if (core[i]) rgba[i * 4 + 3] = 255;
  const target = geminiRegionalMaskTarget(rgba, width, height, 3);
  const box = target.box;
  const maskImageNeeded = kind === undefined || !GEMINI_MASK_FREE_PATCH_KINDS.has(kind) || target.components !== 1 || target.fill < GEMINI_MASK_FREE_MIN_BOX_FILL
    || box === null || (protectedPixels !== null && geminiProtectNearBox(protectedPixels, width, height, box, GEMINI_MASK_FREE_PROTECT_PAD_PX));
  return { maskImageNeeded, box };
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

const MASK_TARGET_RE = /Inside the white (?:patch )?mask of Image 2, /u;
const UNMASKED_PIXELS_RE = /\bunmasked pixels\b/gu;
const UNMASKED_SURROUND_RE = /\bunmasked surround\b/gu;
const WHAT_IS_MARKED_RE = /\bwhat is marked\b/gu;

/** Where a box sits in its frame, in words: one of nine thirds (a pixel box read as a rectangle to clear invites erasing neighbours). */
export function geminiFrameLocation(box: MaskBox, frameWidth: number, frameHeight: number): string {
  const third = (centre: number, size: number) => (centre < size / 3 ? 0 : centre < (2 * size) / 3 ? 1 : 2);
  const column = third(box.x + box.width / 2, frameWidth), row = third(box.y + box.height / 2, frameHeight);
  if (row === 1 && column === 1) return 'centre';
  const vertical = ['upper', '', 'lower'][row]!, horizontal = ['left', '', 'right'][column]!;
  return `${vertical && horizontal ? `${vertical}-${horizontal}` : vertical || horizontal} part`;
}

/**
 * Rewrites a mask-referencing paid brief (remove, clean-plate, paste-harmonize templates) to anchor the edit on the one
 * defect of Image 1 instead of the absent mask image, named by its place in the frame rather than a pixel box (a box reads
 * as permission to clear everything inside it, neighbours included). Returns null when the brief does not carry the
 * expected template phrase, so the caller keeps the mask rather than send an instruction that points at nothing.
 */
export function geminiMaskFreeBrief(brief: string, box: MaskBox, frameWidth: number, frameHeight: number): string | null {
  if (!MASK_TARGET_RE.test(brief)) return null;
  const area = `On the single defect in the ${geminiFrameLocation(box, frameWidth, frameHeight)} of Image 1, leaving every neighbouring object exactly as it is, `;
  return brief.replace(MASK_TARGET_RE, area).replace(WHAT_IS_MARKED_RE, 'that defect').replace(UNMASKED_PIXELS_RE, 'pixels outside that defect').replace(UNMASKED_SURROUND_RE, 'surround');
}
