import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import {
  isPaidPatchKind,
  PAID_PATCH_KINDS,
  PAID_PATCH_PROMPT_LIMIT,
  paidPatchPrompt,
  PaidPatchSubjectError,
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
    let prompt = source.generative.prompt;
    if (patchKind) {
      try {
        prompt = paidPatchPrompt(prompt, {
          kind: patchKind,
          width: rgbCrop.width,
          height: rgbCrop.height,
          defectKind: source.generative.defectKind,
        });
      } catch (error) {
        if (error instanceof PaidPatchSubjectError) throw new SourceUnavailableError('generative', error.message);
        throw error;
      }
    }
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
