import type { GeneralImageCollectionManifest, GeneralImageCollectionReceipt } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { GeneralImageCollectionSelectionRequest } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import { issueGeneralImageCollectionSelectionResult, verifyGeneralImageCollectionSelectionResult } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import { parseGeneralImageCollectionReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';

export interface VerifiedGeneralImageCollectionSelection {
  readonly receipt: GeneralImageCollectionReceipt;
  readonly chosenMemberId: string | null;
}
const issued = new WeakSet<object>();

/** Only the exact current parent settlement unlocks a child; sample hints grant no authority. */
export async function verifyGeneralImageCollectionSelection(request: GeneralImageCollectionSelectionRequest, manifest: GeneralImageCollectionManifest, pending: GeneralImageCollectionReceipt, value: unknown, isCurrent: () => boolean): Promise<VerifiedGeneralImageCollectionSelection | null> {
  const receipt = parseGeneralImageCollectionReceipt(value);
  if (!receipt || !isCurrent() || !await verifyGeneralImageCollectionSelectionResult(request, manifest, receipt) || !isCurrent()
    || pending.selection?.state !== 'pending' || receipt.ledgerId !== pending.ledgerId || receipt.admissionId !== pending.admissionId || receipt.executionEpoch !== pending.executionEpoch
    || receipt.ledgerRevision <= pending.ledgerRevision || receipt.retained.modelMicros < pending.retained.modelMicros || receipt.retained.imageMicros < pending.retained.imageMicros || receipt.retained.totalMicros < pending.retained.totalMicros) return null;
  const retained = receipt.selection?.state === 'selected' ? receipt.selection.settlement.retainedMicros : receipt.selection?.state === 'blocked' ? receipt.selection.reservation.retainedMicros : null;
  if (retained === null || receipt.retained.modelMicros < pending.retained.modelMicros + retained || receipt.retained.totalMicros < pending.retained.totalMicros + retained) return null;
  if (receipt.selection?.state === 'selected') {
    const settlement = receipt.selection.settlement;
    const usage = settlement.modelReceipt.usage;
    if (receipt.stopped || !usage || usage.inputTokens > manifest.routingPolicy.maxInputTokens || usage.outputTokens > manifest.routingPolicy.maxOutputTokens || usage.estimatedCostMicros > settlement.reservedMicros
      || receipt.retained.modelMicros > manifest.budgets.modelMicros || receipt.retained.imageMicros > manifest.budgets.imageMicros || receipt.retained.totalMicros > manifest.budgets.totalMicros) return null;
  }
  const checked = issueGeneralImageCollectionSelectionResult(receipt);
  if (!checked || !isCurrent()) return null;
  const token = Object.freeze({ receipt: checked, chosenMemberId: checked.selection?.state === 'selected' ? checked.canaryMemberId : null });
  issued.add(token);
  return token;
}

export function isVerifiedGeneralImageCollectionSelection(value: unknown): value is VerifiedGeneralImageCollectionSelection {
  return value !== null && typeof value === 'object' && issued.has(value);
}

export function generalImageCollectionSelectionBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(binary);
}
