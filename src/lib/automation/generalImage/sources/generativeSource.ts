import {
  boxAnswerLetterArea,
  boxAnswerRimStep,
  boxAnswerWriteArea,
  boxAnswerWriteWeight,
  paidFollowAllowance,
  registerBoxAnswerArea,
  paidMarkSourceScope,
  paidRemovalZone,
  paidRequestMask,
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
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { SourceUnavailableError, type SourceExecutionContext, type SourcePlugin } from './types';
import { isNearMissSecondPaidSource } from './nearMissRefinement';

export { isPaidPatchKind, PAID_PATCH_KINDS, PAID_PATCH_PROMPT_LIMIT, paidPatchPrompt };
export type { PaidPatchKind, PaidPatchPromptOptions };

const REMOVAL_REPAIR_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set(['remove', 'clean-plate', 'surgical-repair']);

function sameCropGrid(zone: PaidRemovalZone, crop: RgbCrop): boolean {
  const pixels = crop.width * crop.height;
  return zone.roi.x === crop.roi.x && zone.roi.y === crop.roi.y && zone.roi.width === crop.width
    && zone.roi.height === crop.height && zone.core.length === pixels && zone.protect.length === pixels;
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
    // The full-frame removal lock lives at dispatch (generalImageProgramTask), where the person's goal and any explicit
    // authority to use the image model are known; the source prompt alone cannot tell them apart.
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
    // The soft zone travels to the carrier composition, which weights it before its seam blend and pixel lock (a cut
    // here, after the lock, could only see a zero ring residual and would stamp a hard edge over the blended seam).
    // `alpha` is what the reply may be written over. A removal zone may send a narrower mask than that; the difference
    // goes to the local composition as the soft zone's `paste`.
    const asked = removalZone && paidRequestMask(source);
    const sent = asked && asked.length === alpha.length && asked.some((value, i) => value !== alpha[i]) ? asked : alpha;
    const allowance = patchKind === 'remove' || patchKind === 'clean-plate' ? paidFollowAllowance(source) : undefined;
    const follow = allowance?.some(Boolean) ? allowance : null;
    const softZone = removalZone && sameCropGrid(removalZone, rgbCrop)
      ? { core: removalZone.core, protect: removalZone.protect, ...(sent === alpha ? {} : { paste: alpha }), ...(removalZone.shadow ? { shadow: removalZone.shadow } : {}), ...(follow ? { follow } : {}) } : null;
    const reply = await ctx.runGenerative({
      ...(cropOnly ? { cropOnly: true as const } : {}),
      ...(isNearMissSecondPaidSource(source) ? { nearMiss: true as const } : {}),
      ...(patchKind ? { patchKind } : {}),
      prompt,
      refs: source.generative.refs,
      rgbCrop,
      alpha: sent,
      ring,
      ...(softZone ? { softZone } : {}),
    });
    // A lettering box answer is written only where it changed the photo, and only over the lettering and its shadow
    // (`letterArea`) and the letters the strokes missed that it lifted (`boxAnswerLetterArea`); elsewhere the photo
    // stays exact. Inside that area it fades to the photo over the feather at the area's edge (`boxAnswerWriteWeight`),
    // and the tone step it leaves there is recorded for its comparison.
    if (removalZone?.box && softZone && reply.width === rgbCrop.width && reply.height === rgbCrop.height) {
      const changed = boxAnswerWriteArea(rgbCrop, reply, alpha);
      const letterArea = boxAnswerLetterArea(removalZone, rgbCrop, reply, alpha);
      const area = letterArea ? changed.map((value, at) => value && letterArea[at] ? 255 : 0) : changed;
      registerBoxAnswerArea(source, area, changed, boxAnswerRimStep(rgbCrop, reply, area));
      const weight = boxAnswerWriteWeight(area, removalZone.core, rgbCrop.width, rgbCrop.height);
      const data = rgbCrop.data.slice();
      area.forEach((value, at) => {
        if (!value) return;
        const share = weight[at]! / 255;
        for (let c = 0; c < 4; c++) data[at * 4 + c] = Math.round(rgbCrop.data[at * 4 + c]! + share * (reply.data[at * 4 + c]! - rgbCrop.data[at * 4 + c]!));
      });
      return { ...reply, data };
    }
    if (!softZone || !follow) return reply;
    // The pixels the reply changed past its zone: the boundary lock drops them from the crop, and the compositor takes
    // them back only inside the allowance it granted.
    const grown = follow.map((value, i) => value && [0, 1, 2].some(c => reply.data[i * 4 + c] !== rgbCrop.data[i * 4 + c]) ? 255 : 0);
    return grown.some(Boolean) ? { ...reply, grownCoverage: Object.freeze({ alpha: grown, data: reply.data.slice() }) } : reply;
  },
});
