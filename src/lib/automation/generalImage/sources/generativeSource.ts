import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import {
  isPaidPatchKind,
  PAID_PATCH_KINDS,
  PAID_PATCH_PROMPT_LIMIT,
  paidPatchPrompt,
  type PaidPatchKind,
  type PaidPatchPromptOptions,
} from '@/lib/automation/generalImage/paidPatchPrompt';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { SourceUnavailableError, type SourceExecutionContext, type SourcePlugin } from './types';

export { isPaidPatchKind, PAID_PATCH_KINDS, PAID_PATCH_PROMPT_LIMIT, paidPatchPrompt };
export type { PaidPatchKind, PaidPatchPromptOptions };

/**
 * Plug-in adapter for generative Sources. Performs zero network I/O itself; delegates strictly
 * to the consent- and reservation-gated `ctx.runGenerative` port supplied by the controller.
 */
export const generativeSourcePlugin: SourcePlugin = Object.freeze({
  id: 'builtin:generative',
  canHandle(source: Source): boolean {
    return 'generative' in source;
  },
  async execute(source: Source, rgbCrop: RgbCrop, alpha: Uint8Array, ring: Uint8Array, ctx: SourceExecutionContext) {
    if (!('generative' in source)) throw new TypeError('generativeSourcePlugin received a non-generative Source.');
    if (!ctx.runGenerative) {
      throw new SourceUnavailableError(
        'generative',
        'Generative Source requires an explicitly authorised, reservation-backed provider port.',
      );
    }
    const paidMark = paidMarkSourceScope(source);
    const explicitKind = source.generative.kind;
    if (explicitKind !== undefined && !isPaidPatchKind(explicitKind)) {
      throw new TypeError(`Unsupported paid patch prompt kind: ${String(explicitKind)}`);
    }
    const patchKind: PaidPatchKind | undefined = explicitKind ?? (paidMark ? 'remove' : undefined);
    const prompt = patchKind
      ? paidPatchPrompt(source.generative.prompt, {
          kind: patchKind,
          width: rgbCrop.width,
          height: rgbCrop.height,
          ...(source.generative.defectKind ? { defectKind: source.generative.defectKind } : {}),
        })
      : source.generative.prompt;
    return ctx.runGenerative({
      ...(paidMark ? { cropOnly: true as const } : {}),
      ...(patchKind ? { patchKind } : {}),
      prompt,
      refs: source.generative.refs,
      rgbCrop,
      alpha,
      ring,
    });
  },
});
