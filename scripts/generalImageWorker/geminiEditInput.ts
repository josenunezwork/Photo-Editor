import jpeg from 'jpeg-js';
export { geminiMaskBox } from '@/lib/automation/generalImage/paidImagePlan';
import { detectPaidPatchKind, type PaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
import { geminiRegionalMaskTarget, type MaskBox } from '@/lib/automation/generalImage/geminiMaskGate';
import type { GeminiThinkingLevel } from './imagePrices';

export {
  GEMINI_MASK_FREE_MIN_BOX_FILL,
  GEMINI_MASK_FREE_PATCH_KINDS,
  geminiRegionalMaskComponents,
  geminiRegionalMaskImageNeeded,
  geminiRegionalMaskTarget,
} from '@/lib/automation/generalImage/geminiMaskGate';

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

// Place the text prompt before images for removal kinds so Gemini's safety classifier sees restoration intent before overlays and masks.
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

export function geminiEditInput(options: {
  readonly width: number;
  readonly height: number;
  readonly focused: boolean;
  readonly sourcePngBase64: string;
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

export function geminiRegionalCoreBox(core: Uint8Array, width: number, height: number): MaskBox | null {
  if (core.length !== width * height) return null;
  const rgba = new Uint8Array(core.length * 4);
  for (let i = 0; i < core.length; i += 1) if (core[i]) rgba[i * 4 + 3] = 255;
  return geminiRegionalMaskTarget(rgba, width, height, 3).box;
}

const MASK_TARGET_RE = /Inside the white (?:patch )?mask of Image 2, /u;
const NAMED_REMOVAL_RE = /Inside the white mask of Image 2, remove (?=the )/u;
const UNMASKED_PIXELS_RE = /\bunmasked pixels\b/gu;
const UNMASKED_SURROUND_RE = /\bunmasked surround\b/gu;
const WHAT_IS_MARKED_RE = /\bwhat is marked\b/gu;

// Describe location as one of nine thirds in words: Gemini reads a pixel box as a rectangle to clear and erases neighbours.
export function geminiFrameLocation(box: MaskBox, frameWidth: number, frameHeight: number): string {
  const third = (centre: number, size: number) => (centre < size / 3 ? 0 : centre < (2 * size) / 3 ? 1 : 2);
  const column = third(box.x + box.width / 2, frameWidth), row = third(box.y + box.height / 2, frameHeight);
  if (row === 1 && column === 1) return 'centre';
  const vertical = ['upper', '', 'lower'][row]!, horizontal = ['left', '', 'right'][column]!;
  return `${vertical && horizontal ? `${vertical}-${horizontal}` : vertical || horizontal} part`;
}

export function geminiMaskFreeBrief(brief: string, box: MaskBox, frameWidth: number, frameHeight: number): string | null {
  if (!MASK_TARGET_RE.test(brief)) return null;
  const location = geminiFrameLocation(box, frameWidth, frameHeight);
  if (NAMED_REMOVAL_RE.test(brief)) return brief.replace(NAMED_REMOVAL_RE, `In the ${location} of Image 1, remove `);
  const area = `On the single defect in the ${location} of Image 1, leaving every neighbouring object exactly as it is, `;
  return brief.replace(MASK_TARGET_RE, area).replace(WHAT_IS_MARKED_RE, 'that defect').replace(UNMASKED_PIXELS_RE, 'pixels outside that defect').replace(UNMASKED_SURROUND_RE, 'surround');
}
