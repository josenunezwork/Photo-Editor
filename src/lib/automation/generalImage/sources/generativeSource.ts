import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { SourceUnavailableError, type SourceExecutionContext, type SourcePlugin } from './types';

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
    return ctx.runGenerative({
      ...(paidMark ? { cropOnly: true as const } : {}),
      prompt: paidMark ? `Remove the mark inside the edit mask. ${source.generative.prompt}` : source.generative.prompt,
      refs: source.generative.refs,
      rgbCrop,
      alpha,
      ring,
    });
  },
});
