// The on-device cutter for a photo on a plain backdrop that colour alone does not separate: lamp light, a vignette, a dark or
// tinted sheet, a cast shadow. Two edge-bounded cutters are tried and the photo measures them; a room, a hand or a model
// that reaches the frame, or a cutout that left a part behind, gets none.
import { litBackdropCutout } from '@/lib/marketplace/litBackdropCutout';
import { studioSweepCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { preserveProductInteriors, type HolePolicy, type ProductSeparation, type ProductSeparationEvidence, type SubjectPolicy } from '@/lib/marketplace/productSeparation';

import { CUT_LIMITS, cutDifference, cutDoubt, cutUsable, measureCut, suppliedDoubt, type CutConfidence } from './cutConfidence';
import type { CoarseMask, Raster } from './segmentation';
import { suppliedCutout } from './suppliedMask';

/** Joins each photo's resume key: a photo answered by an older cutter, or older limits, is made again once. */
export const PLAIN_CUT_REVISION = 'marketplace-plain-cut-v2';

export interface JudgedCut { readonly coarse: CoarseMask; readonly confidence: CutConfidence | null }

function edgeBounded(source: Raster, holes: HolePolicy | undefined): { alpha: Uint8Array; confidence: CutConfidence; loose: boolean } | null {
  // The second keeps a rim of backdrop a few pixels wide round the product, too thin for the measures.
  const photo = { width: source.width, height: source.height, data: source.rgba };
  for (const cutter of [litBackdropCutout, studioSweepCutout]) {
    const found = cutter(photo)?.alpha;
    if (!found) continue;
    const alpha = holes === 'preserve' ? preserveProductInteriors(found, source.width, source.height).mask : found;
    const confidence = measureCut(source, alpha);
    if (cutUsable(confidence)) return { alpha, confidence, loose: cutter === studioSweepCutout };
  }
  return null;
}

function separation(source: Raster, alpha: Uint8Array, confidence: CutConfidence, reasons: readonly string[]): ProductSeparation {
  const { foreground: rgb } = suppliedCutout(source.rgba, alpha, source.width, source.height);
  const foreground = new Uint8Array(alpha.length * 4);
  let edgePixels = 0;
  for (let i = 0; i < alpha.length; i++) {
    foreground.set([rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!, 255], i * 4);
    edgePixels += +(alpha[i]! > 0 && alpha[i]! < 255);
  }
  const evidence: ProductSeparationEvidence = {
    borderRgb: [], uniformFraction: 0, threshold: 0, removedPixels: 0, retainedComponents: confidence.pieces, removedHolePixels: 0, shadowPixels: 0,
    decontaminatedPixels: edgePixels, edgePixels, edgeUncertainPixels: 0, edgeConfidence: confidence.edgeSupport, boundarySharpFraction: confidence.edgeSupport,
    framePreserved: false, reasons, semanticChecks: 'unchecked',
  };
  return { alpha, foreground, evidence };
}

/** The photo's own cutter and the second one, each run once and only when asked. */
export function plainCuts(source: Raster, coarse: CoarseMask, policy: { readonly subject?: SubjectPolicy; readonly holes?: HolePolicy }) {
  const applies = Boolean(coarse.local) && (coarse.route === 'plain-background' || coarse.route === 'source-retained') && (policy.subject ?? 'auto') !== 'transparent'
    && policy.subject !== 'thin' && policy.subject !== 'reflective';
  let made: ReturnType<typeof edgeBounded> | undefined;
  const second = () => made === undefined ? made = edgeBounded(source, policy.holes) : made;
  /** The second cutter's cutout, or null when it is not sure enough to be shown. Never passed: no other cutter confirms it. */
  const other = (): JudgedCut | null => {
    const cut = applies ? second() : null;
    if (!cut) return null;
    const doubt = cutDoubt(cut.confidence) ?? (cut.loose ? 'a rim of the backdrop may be left round the product' : cut.confidence.pieces > 1 ? 'the cutout is in more than one piece' : 'only one way of cutting it out worked');
    const local = separation(source, cut.alpha, cut.confidence, [doubt]);
    return { confidence: cut.confidence, coarse: { route: 'edge-bounded-backdrop', local, mask: cut.alpha, status: 'uncertain', reason: doubt, notes: ['cut along the photo\'s own edges on a plain backdrop'] } };
  };
  /** The first answer: a whole photo gives way to a usable cutout; an existing cutout keeps its pixels and passes when both cutters agree on it. */
  const first = (): JudgedCut => {
    if (coarse.route === 'alpha-input' && coarse.mask) {
      const doubt = suppliedDoubt(source, coarse.mask);
      return { confidence: null, coarse: doubt ? { ...coarse, status: 'uncertain', reason: doubt } : coarse };
    }
    if (!applies) return { coarse, confidence: null };
    if (coarse.route === 'source-retained') return other() ?? { coarse, confidence: null };
    const confidence = measureCut(source, coarse.mask!), doubt = cutDoubt(confidence);
    if (doubt) return { confidence, coarse: { ...coarse, status: 'uncertain', reason: [doubt, coarse.reason].filter(Boolean).join('; ') } };
    const agreed = second();
    const sure = agreed && cutDifference(coarse.mask!, agreed.alpha, source.width, source.height) <= CUT_LIMITS.pass.difference;
    return { confidence, coarse: sure ? { ...coarse, status: 'ok', reason: null } : { ...coarse, status: 'uncertain', reason: ['a second way of cutting it out gives a different outline', coarse.reason].filter(Boolean).join('; ') } };
  };
  return { first, other };
}
