/** The slow part of keeping a new background: the photo at its own size. The worker runs it, and the page only without one. */

import { renderLocalBackground } from '@/lib/automation/generalImage/methodLocalPixels';
import type { CutoutOpeningPlan } from '@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';

type RenderInput = Parameters<typeof renderLocalBackground>[0];

export interface AskSetFullSizeFillJob {
  /** `subjectAlpha` is the matte at full size; the job may change it. */
  readonly render: RenderInput;
  /** Backdrop still in the matte is let go, with the openings decided for the draft. Null leaves the matte as it is. */
  readonly openings: CutoutOpeningPlan | 'decide' | null;
  /** The product's own shadow at working size, laid into the matte. */
  readonly shadow: { readonly width: number; readonly height: number; readonly alpha: Uint8Array } | null;
}

export type AskSetFullSizeFill = Awaited<ReturnType<typeof renderLocalBackground>>;

export async function fillAskSetFullSize({ render, openings, shadow }: AskSetFullSizeFillJob): Promise<AskSetFullSizeFill> {
  const { width, height, rgba, subjectAlpha } = render;
  if (openings) {
    const { planCutoutOpenings, releaseBackdropInMatte } = await import('@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte');
    releaseBackdropInMatte(width, height, rgba, subjectAlpha, openings === 'decide' ? planCutoutOpenings(width, height, rgba, subjectAlpha) : openings);
  }
  if (shadow) {
    const full = upsampleAlpha8Bilinear(shadow.alpha, shadow.width, shadow.height, width, height);
    for (let i = 0; i < subjectAlpha.length; i += 1) if (full[i]! > subjectAlpha[i]!) subjectAlpha[i] = full[i]!;
  }
  return renderLocalBackground(render);
}

/** Every pixel buffer of a finished picture, to hand over without a copy. */
export function fullSizeFillTransfer(fill: AskSetFullSizeFill): Transferable[] {
  const buffers = Object.values(fill).flatMap(value => ArrayBuffer.isView(value) && value.buffer instanceof ArrayBuffer && value.byteLength === value.buffer.byteLength ? [value.buffer] : []);
  return [...new Set(buffers)];
}
