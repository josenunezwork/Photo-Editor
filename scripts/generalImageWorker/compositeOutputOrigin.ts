/** Node-only one-use adoption of an actual composed final; serialized origin records carry no authority. */
import { createHash, randomBytes } from 'node:crypto';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageIntermediateFinalReceipt } from '@/lib/automation/generalImage/intermediateArtifactProtocol';
import type { GeneralImageIntermediateArtifact, GeneralImageIntermediateReview } from '@/lib/automation/generalImage/intermediateArtifactTypes';
import type { GeneralImageAsset, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import type { IntermediateFinalExecution, IntermediateUseReviewResult } from './intermediateArtifactExecution';
import type { OrdinaryIntermediateReviewResult } from './intermediateOrdinaryReviewAdapter';

export interface CompositeFinalAdoption { readonly adoptionId: string }
export interface CompositeGenerationEvidence {
  readonly dispatchId: string; readonly hostRequestSha256: string; readonly resultPixelDigest: string;
  readonly serviceContextDigest: string; readonly chargedMicros: number; readonly costStatus: 'upper-bound' | 'reported';
}
export interface CompositeFinalEvidence {
  readonly artifact: GeneralImageIntermediateArtifact; readonly review: GeneralImageIntermediateReview;
  readonly useReceipt: IntermediateUseReviewResult; readonly independentReview: OrdinaryIntermediateReviewResult;
  readonly generation: CompositeGenerationEvidence;
}
export interface CompositeOriginAuthority {
  readonly owner: object; readonly taskId: string; readonly intentEpoch: number; readonly expiresAt: number;
  readonly source: GeneralImageAsset; readonly mask: GeneralImageAsset | null; readonly isCurrent: () => boolean;
}
export interface ConsumedCompositeFinal {
  readonly final: IntermediateFinalExecution; readonly generationReceiptDigest: string; readonly useReviewReceiptDigest: string;
  readonly sourceSha256: string; readonly protectionMaskSha256: string | null; readonly serviceContextDigest: string;
  readonly current: () => boolean;
}
interface Admission { readonly authority: CompositeOriginAuthority; readonly value: ConsumedCompositeFinal }
const admissions = new WeakMap<CompositeFinalAdoption, Admission>();
const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const digest = (value: unknown) => hash(canonicalStableJson(value, { maxDepth: 12, maxNodes: 2000, maxStringCodeUnits: 64000, maxUtf8Bytes: 128000 }));
function pixelHash(pixels: GeneralImagePixels): string | null {
  const bytes=decodeGeneralImagePixels(pixels); if(!bytes)return null;
  try { return hash(bytes); } finally { bytes.fill(0); }
}

/** Only the task host holding the original outer grant creates this issuer; it has no wire endpoint. */
export function createCompositeFinalIssuer(options: CompositeOriginAuthority) {
  const authority=Object.freeze({...options,source:Object.freeze({...options.source}),mask:options.mask?Object.freeze({...options.mask}):null});
  let issued=false;
  const current=()=>Date.now()<authority.expiresAt&&authority.isCurrent();
  return Object.freeze({
    issue(final: IntermediateFinalExecution, evidence: CompositeFinalEvidence): CompositeFinalAdoption | null {
      if(issued||!current())return null;
      issued=true;
      const receipt=parseGeneralImageIntermediateFinalReceipt(final.lineage),a=evidence.artifact,r=evidence.review,u=evidence.useReceipt,g=evidence.generation,independent=evidence.independentReview;
      const review=independent.reviewReceipt;
      const sourceSha256=pixelHash(authority.source),protectionMaskSha256=authority.mask?pixelHash(authority.mask):null;
      if(!receipt||final.kind!=='intermediate-final'||!final.requiresIndependentFinalReview||!sourceSha256||authority.mask&&!protectionMaskSha256
        ||final.pixels.width!==authority.source.width||final.pixels.height!==authority.source.height||pixelHash(final.pixels)!==receipt.finalPixelDigest
        ||a.taskId!==authority.taskId||a.intentEpoch!==authority.intentEpoch||a.sourceSha256!==sourceSha256||a.width!==authority.source.width||a.height!==authority.source.height
        ||a.artifactId!==receipt.artifactId||a.pixelDigest!==receipt.artifactPixelDigest||a.grantDigest!==receipt.grantDigest||a.finalSupportSha256!==receipt.finalSupportSha256
        ||r.verdict!=='usable'||r.artifactId!==a.artifactId||r.reviewId!==receipt.reviewId||r.grantDigest!==receipt.grantDigest||r.useDigest!==receipt.useDigest
        ||u.verdict!=='usable'||u.useDigest!==receipt.useDigest||evidence.independentReview.result.receiptDigest!==u.receiptDigest||evidence.independentReview.result.useDigest!==u.useDigest
        ||independent.result.verdict!=='usable'||independent.result.reviewerIdentity!==u.reviewerIdentity||review.kind!=='use'||review.verdict!=='usable'||review.binding.taskId!==authority.taskId||review.binding.intentEpoch!==authority.intentEpoch||review.binding.grantDigest!==receipt.grantDigest||review.binding.artifactId!==a.artifactId||review.binding.artifactPixelDigest!==a.pixelDigest||review.binding.sourceSha256!==sourceSha256||review.binding.finalSupportSha256!==receipt.finalSupportSha256||review.binding.useDigest!==receipt.useDigest||review.binding.programDigest!==receipt.programDigest
        ||g.resultPixelDigest!==a.pixelDigest||!current())return null;
      const finalSupport=authority.mask?protectionMaskSha256:hash(new Uint8Array(authority.source.width*authority.source.height*4).fill(255));
      if(finalSupport!==receipt.finalSupportSha256)return null;
      const value:ConsumedCompositeFinal=Object.freeze({final:Object.freeze({...final,pixels:Object.freeze({...final.pixels}),lineage:receipt}),sourceSha256,protectionMaskSha256,
        serviceContextDigest:g.serviceContextDigest,generationReceiptDigest:digest(g),useReviewReceiptDigest:digest({review:r,useReceipt:u,independentReview:evidence.independentReview}),current});
      const token=Object.freeze({adoptionId:`composite_${randomBytes(16).toString('hex')}`});
      admissions.set(token,{authority,value});return token;
    },
  });
}

/** Deleting before validation makes a failed or mismatched adoption terminal for this exact object. */
export function consumeCompositeFinalAdoption(token: CompositeFinalAdoption, owner: object, taskId: string, intentEpoch: number): ConsumedCompositeFinal | null {
  const entry=admissions.get(token);admissions.delete(token);
  return entry&&entry.authority.owner===owner&&entry.authority.taskId===taskId&&entry.authority.intentEpoch===intentEpoch&&entry.value.current()?entry.value:null;
}
export function discardCompositeFinalAdoption(token: CompositeFinalAdoption): void { admissions.delete(token); }
