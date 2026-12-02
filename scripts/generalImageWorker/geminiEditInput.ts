import type { PaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
import type { GeminiThinkingLevel } from './imagePrices';

export interface GeminiEditInputPart {
  readonly type: string;
  readonly text?: string;
  readonly mime_type?: string;
  readonly data?: string;
}

const MEDIUM_THINKING_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set([
  'clean-plate',
  'surgical-repair',
  'add-integrate',
  'outpaint-frame',
]);

/**
 * Selects Gemini Interactions thinking_level by patch kind: medium for multi-step structural
 * synthesis (clean-plate, surgical-repair, add-integrate, outpaint-frame) and minimal for
 * regional removal, photometric harmonisation/relighting, or untyped full-frame requests.
 * Keeping regional removal at minimal avoids thought-triggered image_safety refusals on
 * product catalogue overlays while retaining 3072-token output headroom.
 */
export function geminiThinkingLevelForPatchKind(
  kind: PaidPatchKind | undefined,
  regionalDefault = false,
): GeminiThinkingLevel {
  const effective = kind ?? (regionalDefault ? 'remove' : undefined);
  return effective !== undefined && MEDIUM_THINKING_PATCH_KINDS.has(effective) ? 'medium' : 'minimal';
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
}): GeminiEditInputPart[] {
  const input: GeminiEditInputPart[] = [
    { type: 'text', text: sourceLabel(options.width, options.height, options.focused) },
    { type: 'image', mime_type: 'image/png', data: options.sourcePngBase64 },
  ];
  let nextImage = 2;
  if (options.maskPngBase64 !== null) {
    input.push(
      { type: 'text', text: MASK_LABEL },
      { type: 'image', mime_type: 'image/png', data: options.maskPngBase64 },
    );
    nextImage += 1;
  }
  for (const part of options.context ?? []) {
    input.push(part.type === 'text' ? { ...part, text: `Image ${nextImage}: ${part.text}` } : part);
    if (part.type === 'image') nextImage += 1;
  }
  input.push({ type: 'text', text: options.prompt });
  return input;
}
