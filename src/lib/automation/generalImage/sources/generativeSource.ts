import { dilateSquare } from '@/lib/automation/generalImage/criticCoverageKernel';
import {
  paidMarkSourceScope,
  paidRemovalZone,
  type PaidRemovalZone,
} from '@/lib/automation/generalImage/paidMarkFootprint';
import {
  isPaidPatchKind,
  PAID_PATCH_KINDS,
  PAID_PATCH_PROMPT_LIMIT,
  paidPatchPrompt,
  PaidPatchSubjectError,
  type PaidPatchKind,
  type PaidPatchPromptOptions,
} from '@/lib/automation/generalImage/paidPatchPrompt';
import { computePhotoPhysicsProfile } from '@/lib/automation/generalImage/photoPhysicsProfile';
import { isRemovalRequest } from '@/lib/automation/generalImage/removalRequest';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { SourceUnavailableError, type SourceExecutionContext, type SourcePlugin } from './types';

export { isPaidPatchKind, PAID_PATCH_KINDS, PAID_PATCH_PROMPT_LIMIT, paidPatchPrompt };
export type { PaidPatchKind, PaidPatchPromptOptions };

const REMOVAL_REPAIR_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set(['remove', 'clean-plate', 'surgical-repair']);
const SOFT_ZONE_RING_PX = 6;
const SOFT_ZONE_SIGMA_FLOOR = 1;
const SOFT_ZONE_NOISE_MULTIPLE = 3;
const SOFT_ZONE_MIN_RING_SAMPLES = 64;

/**
 * Applies soft-zone weighting on a returned crop bound to a `PaidRemovalZone`: core pixels are
 * always taken, `zone - core` pixels are taken only where they depart from source beyond 3 sigma
 * of clean-ring/photo noise (requiring >= 64 clean ring samples), and `protect` is never written.
 */
function applyPaidRemovalSoftZone(
  sourceCrop: RgbCrop,
  produced: RgbCrop,
  removalZone: PaidRemovalZone,
): RgbCrop {
  const { width, height, roi } = sourceCrop;
  const pixels = width * height;
  if (
    produced.width !== width || produced.height !== height || produced.data.length !== pixels * 4
    || removalZone.roi.x !== roi.x || removalZone.roi.y !== roi.y
    || removalZone.roi.width !== width || removalZone.roi.height !== height
    || removalZone.zone.length !== pixels || removalZone.core.length !== pixels
    || removalZone.protect.length !== pixels
  ) {
    return produced;
  }
  const source = sourceCrop.data;
  const generated = produced.data;
  const { zone, core, protect } = removalZone;
  const inZone = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i += 1) {
    if (zone[i] && !protect[i] && source[i * 4 + 3]) inZone[i] = 1;
  }
  const ring = dilateSquare(inZone, width, height, SOFT_ZONE_RING_PX);
  const residuals: number[] = [];
  for (let i = 0; i < pixels; i += 1) {
    if (ring[i] && !zone[i] && !protect[i] && source[i * 4 + 3]) {
      const o = i * 4;
      residuals.push(Math.max(
        Math.abs(source[o]! - generated[o]!),
        Math.abs(source[o + 1]! - generated[o + 1]!),
        Math.abs(source[o + 2]! - generated[o + 2]!),
      ));
    }
  }
  const trusted = residuals.length >= SOFT_ZONE_MIN_RING_SAMPLES;
  residuals.sort((a, b) => a - b);
  const median = residuals.length ? residuals[residuals.length >> 1]! : 0;
  const physicsSigma = computePhotoPhysicsProfile({ width, height, data: source }).sigmaFlat ?? 0;
  const sigma = Math.max(SOFT_ZONE_SIGMA_FLOOR, 1.4826 * median, physicsSigma);
  const threshold = SOFT_ZONE_NOISE_MULTIPLE * sigma;
  const taken = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i += 1) {
    if (!trusted || !inZone[i] || core[i]) continue;
    const o = i * 4;
    const step = Math.max(
      Math.abs(source[o]! - generated[o]!),
      Math.abs(source[o + 1]! - generated[o + 1]!),
      Math.abs(source[o + 2]! - generated[o + 2]!),
    );
    if (step > threshold) taken[i] = 1;
  }
  const grown = dilateSquare(taken, width, height, 1);
  const out = source.slice();
  for (let i = 0; i < pixels; i += 1) {
    if (inZone[i] && (core[i] || grown[i])) {
      const o = i * 4;
      out[o] = generated[o]!;
      out[o + 1] = generated[o + 1]!;
      out[o + 2] = generated[o + 2]!;
    }
  }
  return { ...produced, data: out };
}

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
    const removalZone = paidRemovalZone(source);
    const explicitKind = source.generative.kind;
    if (explicitKind !== undefined && !isPaidPatchKind(explicitKind)) {
      throw new TypeError(`Unsupported paid patch prompt kind: ${String(explicitKind)}`);
    }
    if (explicitKind === undefined && !paidMark && isRemovalRequest(source.generative.prompt)) {
      throw new SourceUnavailableError(
        'generative',
        'An untyped generative source cannot run full-frame for a removal.',
      );
    }
    const patchKind: PaidPatchKind | undefined = explicitKind ?? (paidMark ? 'remove' : undefined);
    const cropOnly = Boolean(paidMark || (patchKind !== undefined && REMOVAL_REPAIR_PATCH_KINDS.has(patchKind)));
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
    const produced = await ctx.runGenerative({
      ...(cropOnly ? { cropOnly: true as const } : {}),
      ...(patchKind ? { patchKind } : {}),
      prompt,
      refs: source.generative.refs,
      rgbCrop,
      alpha,
      ring,
    });
    return removalZone ? applyPaidRemovalSoftZone(rgbCrop, produced, removalZone) : produced;
  },
});
