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
  readonly maskPngBase64: string | null;
  readonly context?: readonly GeminiEditInputPart[];
  readonly prompt: string;
  readonly patchKind?: PaidPatchKind;
  readonly regionalDefault?: boolean;
  readonly order?: GeminiEditInputOrder;
}): GeminiEditInputPart[] {
  const media: GeminiEditInputPart[] = [
    { type: 'text', text: sourceLabel(options.width, options.height, options.focused) },
    { type: 'image', mime_type: 'image/png', data: options.sourcePngBase64 },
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
