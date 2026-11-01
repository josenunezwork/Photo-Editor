import type { GeneralImageCohortManifest } from '@/lib/automation/generalImage/cohortTypes';
import type { GeneralImageCohortSelectionRequest, GeneralImageCohortSelectionResult } from '@/lib/automation/generalImage/cohortSelectionTypes';
import { issueGeneralImageCohortSelectionResult, parseGeneralImageCohortSelectionResult, verifyGeneralImageCohortSelectionResult } from '@/lib/automation/generalImage/cohortSelectionProtocol';

export interface VerifiedGeneralImageCohortSelection {
  readonly result: GeneralImageCohortSelectionResult;
  readonly chosenItemId: string | null;
}
const issued = new WeakSet<object>();

/** Current receipt agreement selects a canary only; advisory hints grant no item authority. */
export async function verifyGeneralImageCohortSelection(request: GeneralImageCohortSelectionRequest, manifest: GeneralImageCohortManifest, value: unknown, stillCurrent: () => boolean): Promise<VerifiedGeneralImageCohortSelection | null> {
  const result = parseGeneralImageCohortSelectionResult(value, manifest.items.length);
  if (!result || !stillCurrent() || !await verifyGeneralImageCohortSelectionResult(request, manifest, result) || !stillCurrent()) return null;
  if (result.status === 'selected') {
    const usage = result.receipt.modelReceipt.usage;
    if (!usage || usage.inputTokens > manifest.routingPolicy.maxInputTokens || usage.outputTokens > manifest.routingPolicy.maxOutputTokens || usage.estimatedCostMicros > result.receipt.reservedMicros) return null;
  }
  const issuedResult = issueGeneralImageCohortSelectionResult(result, manifest.items.length);
  if (!issuedResult || !stillCurrent()) return null;
  const token = Object.freeze({ result: issuedResult, chosenItemId: result.status === 'selected' ? result.receipt.chosenItemId : null });
  issued.add(token);
  return token;
}

export function isVerifiedGeneralImageCohortSelection(value: unknown): value is VerifiedGeneralImageCohortSelection {
  return !!value && typeof value === 'object' && issued.has(value);
}

export const GENERAL_IMAGE_COHORT_SELECTION_COPY = Object.freeze({ blocked: 'The representative selection could not be settled. No photos were started.' });

/** Cancellation releases the caller while a late transport result retains no authority. */
export async function awaitGeneralImageCohortSelection(work: Promise<GeneralImageCohortSelectionResult>, signal: AbortSignal): Promise<GeneralImageCohortSelectionResult | null> {
  let onAbort!: () => void;
  const stopped = new Promise<null>(resolve => { onAbort = () => resolve(null); signal.addEventListener('abort', onAbort, { once: true }); if (signal.aborted) resolve(null); });
  try { return await Promise.race([work, stopped]); } finally { signal.removeEventListener('abort', onAbort); }
}

export function generalImageCohortSelectionBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(binary);
}
