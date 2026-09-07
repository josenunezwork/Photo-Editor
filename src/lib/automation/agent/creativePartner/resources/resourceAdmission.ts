import { isExactDataRecord } from '@/lib/automation/guards';
import { MAX_DOCUMENT_TAB_SESSION_BYTES, MAX_DOCUMENT_TABS_SESSION_BYTES } from '@/lib/document/documentTabs';
import { CREATIVE_MAX_PROOF_BYTES_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { creativePartnerProofExtentIsValidV1, CREATIVE_PARTNER_MAX_PROOF_PIXELS_V1 } from './tileCoverage';

/** Shared working allowance, within the unchanged total proof budget; never a second cache budget. */
export const CREATIVE_PARTNER_PROOF_WORKING_BYTES_V1 = 128 * 1024 * 1024;
export interface CreativePartnerResourceAdmissionInputV1 {
  readonly width: number;
  readonly height: number;
  readonly maxTextureSize: number;
  readonly scope: 'whole-photo' | 'regional';
  /** Actual qualified tiers supplied by the native host, not inferred from image dimensions. */
  readonly qualifiedPixels: Readonly<{ wholePhoto: number; regional: number }>;
  readonly workingBytes: number;
  readonly otherProofBytes: number;
  readonly gpuWorkingBytes: number;
  /** Remaining bytes in the native owner's concrete GPU allocation reservation. */
  readonly gpuAvailableBytes: number;
  readonly documentBytes: number;
  readonly historyBytes: number;
  readonly otherTabsBytes: number;
}
export type CreativePartnerResourceRefusalV1 = 'invalid-budget' | 'dimensions' | 'unqualified-scope'
  | 'proof-working' | 'proof-total' | 'gpu-reservation' | 'tab-lifecycle' | 'session';
export type CreativePartnerResourceAdmissionV1 = Readonly<{
  admitted: boolean; reason: CreativePartnerResourceRefusalV1 | null;
  proofBytes: number; tabBytes: number; sessionBytes: number;
}>;
const bytes = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;
/**
 * Numerical preflight only. The owner must reserve/revalidate before allocating or publishing.
 *
 * Deliberately not given a per-path term by the CP10 carrier census: every byte count here arrives
 * already measured by the caller that will hold it, so this function sums against the unchanged total
 * envelope rather than estimating what any one proof path retains. Path estimation lives in
 * `creativePreservationAllocationBudgetV1`; `CREATIVE_MAX_PROOF_BYTES_V1` is shared, unchanged.
 */
export function admitCreativePartnerResourcesV1(input: CreativePartnerResourceAdmissionInputV1): CreativePartnerResourceAdmissionV1 {
  const refuse = (reason: CreativePartnerResourceRefusalV1): CreativePartnerResourceAdmissionV1 => Object.freeze({ admitted: false, reason, proofBytes: 0, tabBytes: 0, sessionBytes: 0 });
  try {
    if (!isExactDataRecord(input) || Object.keys(input).length !== 12 || !isExactDataRecord(input.qualifiedPixels)
      || Object.keys(input.qualifiedPixels).length !== 2) return refuse('invalid-budget');
    const values = [input.workingBytes, input.otherProofBytes, input.gpuWorkingBytes, input.gpuAvailableBytes,
      input.documentBytes, input.historyBytes, input.otherTabsBytes, input.qualifiedPixels.wholePhoto, input.qualifiedPixels.regional];
    if (!values.every(bytes) || !Number.isSafeInteger(input.maxTextureSize) || input.maxTextureSize < 1
      || !['whole-photo', 'regional'].includes(input.scope)
      || input.qualifiedPixels.wholePhoto > CREATIVE_PARTNER_MAX_PROOF_PIXELS_V1 || input.qualifiedPixels.regional > CREATIVE_PARTNER_MAX_PROOF_PIXELS_V1) return refuse('invalid-budget');
    if (!creativePartnerProofExtentIsValidV1(input.width, input.height)
      || input.width > input.maxTextureSize || input.height > input.maxTextureSize) return refuse('dimensions');
    if (input.width * input.height > (input.scope === 'whole-photo' ? input.qualifiedPixels.wholePhoto : input.qualifiedPixels.regional)) return refuse('unqualified-scope');
    const proofBytes = input.workingBytes + input.otherProofBytes;
    const tabBytes = input.documentBytes + input.historyBytes;
    const sessionBytes = tabBytes + input.otherTabsBytes;
    if (![proofBytes, tabBytes, sessionBytes].every(bytes)) return refuse('invalid-budget');
    const reason = input.workingBytes > CREATIVE_PARTNER_PROOF_WORKING_BYTES_V1 ? 'proof-working'
      : proofBytes > CREATIVE_MAX_PROOF_BYTES_V1 ? 'proof-total'
      : input.gpuWorkingBytes > input.gpuAvailableBytes ? 'gpu-reservation'
      : tabBytes > MAX_DOCUMENT_TAB_SESSION_BYTES ? 'tab-lifecycle'
      : sessionBytes > MAX_DOCUMENT_TABS_SESSION_BYTES ? 'session' : null;
    return Object.freeze({ admitted: reason === null, reason, proofBytes, tabBytes, sessionBytes });
  } catch { return refuse('invalid-budget'); }
}
