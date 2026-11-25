import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, type GeneralImageContinuationReviewBinding } from '@/lib/automation/generalImage/continuationReviewTypes';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
export interface GeneralImageContinuationParent {
  readonly candidate: Pick<GeneralImageCandidate, 'id' | 'pixels'>; readonly outputId: string; readonly scopeDigest: string;
  readonly taskId: string; readonly intentEpoch: number; readonly source: GeneralImageAsset; readonly mask: GeneralImageAsset | null;
}
interface HeldContinuation { readonly wireParent: GeneralImageCandidate['pixels']; readonly parent: GeneralImageContinuationParent; child: Readonly<{ id: string; pixels: GeneralImageCandidate['pixels']; outputId: string }> | null }
/** One borrowed parent stays inside the existing candidate set; selection is dispatch authority, not review lifetime. */
export class GeneralImageContinuationReviews {
  private held: HeldContinuation | null = null;
  reset(): void { this.held = null; }
  pinnedParentId(): string | null { return this.held?.parent.candidate.id ?? null; }
  discardPending(): void { if (this.held?.child === null) this.reset(); }
  retire(id: string): void { if (this.held?.parent.candidate.id === id || this.held?.child?.id === id) this.reset(); }
  canCapture(parent: Pick<GeneralImageCandidate, 'id' | 'pixels'>, candidates: readonly GeneralImageCandidate[], incumbentId: string | null, assets: readonly GeneralImageAsset[]): boolean {
    if (candidates.length > GENERAL_IMAGE_LIMITS.maxCandidates || parent.id !== 'source' && !candidates.some(candidate => candidate.id === parent.id && candidate.pixels === parent.pixels)) return false;
    const source = assets.find(asset => asset.role === 'source');
    if (!source || parent.id === 'source' && parent.pixels !== source || parent.pixels.width !== source.width || parent.pixels.height !== source.height) return false;
    const pixels = parent.pixels.width * parent.pixels.height;
    if (assets.reduce((sum, asset) => sum + asset.width * asset.height, 0) + 2 * pixels > GENERAL_IMAGE_LIMITS.maxTotalPixels) return false;
    return candidates.length < GENERAL_IMAGE_LIMITS.maxCandidates || candidates.some(candidate => candidate.id !== parent.id && candidate.id !== incumbentId);
  }
  capture(parent: GeneralImageContinuationParent): GeneralImageContinuationParent { const captured = Object.freeze({ ...parent, candidate: Object.freeze({ id: parent.candidate.id, pixels: parent.candidate.pixels }) }); this.held = { parent: captured, child: null, wireParent: parent.outputId === 'source' ? Object.freeze({ width: parent.candidate.pixels.width, height: parent.candidate.pixels.height, rgbaBase64: parent.candidate.pixels.rgbaBase64 }) : parent.candidate.pixels }; return captured; }
  bindChild(parent: GeneralImageContinuationParent, child: GeneralImageCandidate, proof: NonNullable<GeneralImageModelRequest['workingReview']>): boolean {
    if (this.held?.parent !== parent || child.id === parent.candidate.id || child.pixels.width !== parent.candidate.pixels.width || child.pixels.height !== parent.candidate.pixels.height || child.pixels !== proof.candidate || proof.scopeDigest !== parent.scopeDigest || proof.outputId === parent.outputId) return false;
    this.held.child = Object.freeze({ id: child.id, pixels: child.pixels, outputId: proof.outputId }); return true;
  }
  binding(child: GeneralImageCandidate, proof: GeneralImageModelRequest['workingReview'], context: Readonly<{ taskId: string; intentEpoch: number; source: GeneralImageAsset; mask: GeneralImageAsset | null }>, candidates: readonly GeneralImageCandidate[]): GeneralImageContinuationReviewBinding | undefined {
    const held = this.held; if (!held?.child || !proof || held.child.id !== child.id || held.child.pixels !== child.pixels || proof.candidate !== child.pixels || proof.outputId !== held.child.outputId || proof.scopeDigest !== held.parent.scopeDigest || held.parent.taskId !== context.taskId || held.parent.intentEpoch !== context.intentEpoch || held.parent.source !== context.source || held.parent.mask !== context.mask) return undefined;
    if (!(held.parent.outputId === 'source' ? held.parent.candidate.pixels === context.source : candidates.some(candidate => candidate.id === held.parent.candidate.id && candidate.pixels === held.parent.candidate.pixels)) || !candidates.some(candidate => candidate.id === child.id && candidate.pixels === child.pixels)) return undefined;
    return Object.freeze({ version: GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, parentOutputId: held.parent.outputId, parent: held.wireParent });
  }
}
