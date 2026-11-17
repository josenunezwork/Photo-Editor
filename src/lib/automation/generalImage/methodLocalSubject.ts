import { chooseMarketplaceCutout, estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { contrastSubjectCutout } from '@/lib/marketplace/contrastSubjectCutout';
import { isBusySceneOrMultiObject, segmentBusySceneSubject } from '@/lib/marketplace/busySceneCutout';
import { maskSanity } from '@/lib/marketplace/subject';
import { measureMaxSourceEdgeContact } from '@/lib/marketplace/qualification';
import { assessSubjectMatteConfidenceV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';

export interface LocalSubjectEvidence {
  readonly alpha: Uint8Array | null;
  /** Deterministic admission score, not an empirical probability of photographic correctness. */
  readonly confidence: number;
  readonly reason: string | null;
  readonly route: string;
  readonly borderContact: number;
}
export function localMethodWorkingSource(source: { width: number; height: number; rgba: Uint8Array }, maxEdge = 768) {
  const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  if (scale === 1) return { width, height, data: source.rgba };
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.floor(x * source.width / width), x1 = Math.ceil((x + 1) * source.width / width);
    const y0 = Math.floor(y * source.height / height), y1 = Math.ceil((y + 1) * source.height / height);
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
      const p = (sy * source.width + sx) * 4;
      r += source.rgba[p]!; g += source.rgba[p + 1]!; b += source.rgba[p + 2]!; a += source.rgba[p + 3]!;
    }
    const count = (x1 - x0) * (y1 - y0), p = (y * width + x) * 4;
    data[p] = Math.round(r / count); data[p + 1] = Math.round(g / count); data[p + 2] = Math.round(b / count); data[p + 3] = Math.round(a / count);
  }
  return { width, height, data };
}

/** All segmentation is local. A refusal survives every fallback, including a supplied coarse matte. */
export function deriveLocalSubjectEvidence(source: { width: number; height: number; rgba: Uint8Array }, admitted?: LocalSubjectEvidence): LocalSubjectEvidence {
  if (admitted?.reason) return { ...admitted, alpha: null };
  const working = localMethodWorkingSource(source);
  const { width, height, data: rgba } = working;
  let alpha: Uint8Array | null = null, method: SubjectCutoutMethod = 'plain-background', route = 'source-alpha';
  let hasAlpha = false;
  for (let i = 3; i < source.rgba.length; i += 4) if (source.rgba[i] !== 255) { hasAlpha = true; break; }
  if (admitted?.alpha) {
    if (admitted.alpha.length !== source.width * source.height || !Number.isFinite(admitted.confidence) || admitted.confidence < 0.95) return { alpha: null, confidence: 0, reason: 'matte-confidence-unavailable', route: 'admitted-matte', borderContact: 1 };
    alpha = upsampleAlpha8Bilinear(admitted.alpha, source.width, source.height, width, height);
    route = 'admitted-matte';
  } else if (hasAlpha) {
    alpha = Uint8Array.from({ length: width * height }, (_, i) => rgba[i * 4 + 3]!);
  } else {
    const plain = chooseMarketplaceCutout(working, null);
    if (plain) { alpha = plain.alpha; method = plain.method; route = 'plain-background'; }
    else {
      const contrast = contrastSubjectCutout(working);
      if (isBusySceneOrMultiObject(working, contrast)) {
        const busy = segmentBusySceneSubject(working);
        if (busy?.status === 'ambiguous') return { alpha: null, confidence: 0, reason: busy.reason, route: 'busy-scene', borderContact: 1 };
        if (busy?.status === 'cutout') { alpha = busy.alpha; route = 'busy-scene'; method = 'contrast'; }
      } else if (contrast) { alpha = contrast.alpha; route = 'contrast'; method = 'contrast'; }
    }
  }
  if (!alpha) return { alpha: null, confidence: 0, reason: 'no-subject', route, borderContact: 1 };
  const sanity = maskSanity(alpha, { width, height });
  const borderContact = Math.max(sanity.borderContact, measureMaxSourceEdgeContact(alpha, { width, height }));
  let reason: string | null = !sanity.sane ? sanity.reason ?? 'mask-sanity-failed' : borderContact > 0.025 ? 'cropped-at-source-frame' : null;
  if (!reason && !hasAlpha && route !== 'admitted-matte' && assessSubjectMatteConfidenceV1({ width, height, rgba, subjectAlpha: alpha, method, hasFace: false }) === 'low') reason = 'not-separated';
  return { alpha: reason ? null : hasAlpha ? Uint8Array.from({ length: source.width * source.height }, (_, i) => source.rgba[i * 4 + 3]!)
    : admitted?.alpha?.slice() ?? upsampleAlpha8Bilinear(alpha, width, height, source.width, source.height),
    confidence: reason ? 0 : admitted?.confidence ?? (route === 'source-alpha' ? 1 : 0.95), reason, route, borderContact };
}
export { estimateStudioSweepField };
