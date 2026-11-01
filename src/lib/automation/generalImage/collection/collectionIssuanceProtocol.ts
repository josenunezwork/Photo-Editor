import { parseGeneralImageCollectionReferenceRegistrationReceipt } from './collectionReferenceProtocol';
import type { GeneralImageCollectionRepairContext, GeneralImageCollectionRepairTrace } from './collectionRepairTypes';
import { parseGeneralImageCollectionRepairNegative, parseGeneralImageCollectionRepairProof, parseGeneralImageCollectionRepairTrace, parseGeneralImageCollectionRepairContext } from './collectionRepairProtocol';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { COLLECTION_JSON_BUDGET as BUDGET } from './collectionGuards';
import { parseGeneralImageCollectionReceipt, parseGeneralImageCollectionItemReceipt, parseGeneralImageCollectionResultIdentity, parseGeneralImageCollectionItemResultReceipt, parseGeneralImageCollectionDeliveryIntent, parseGeneralImageCollectionDeliveryObservation } from './collectionReceiptProtocol';

function frozen<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) frozen(child);
    Object.freeze(value);
  }
  return value;
}
/** Issuers are called only after host currentness/evidence checks; storage readers never call them. */
function issuer<T extends object>(parse: (value: unknown) => T | null) {
  const issued = new WeakMap<object, string>();
  return {
    issue(value: unknown): T | null {
      const parsed = parse(value);
      if (!parsed) return null;
      const result = frozen(parsed);
      issued.set(result, canonicalStableJson(result, BUDGET));
      return result;
    },
    isIssued(value: unknown): value is T {
      if (value === null || typeof value !== 'object') return false;
      const snapshot = issued.get(value);
      try { return snapshot !== undefined && canonicalStableJson(value, BUDGET) === snapshot; } catch { return false; }
    },
  };
}
const parent = issuer(parseGeneralImageCollectionReceipt);
const item = issuer(parseGeneralImageCollectionItemReceipt);
const result = issuer(parseGeneralImageCollectionResultIdentity);
const settled = issuer(parseGeneralImageCollectionItemResultReceipt);
const intent = issuer(parseGeneralImageCollectionDeliveryIntent);
const delivery = issuer(parseGeneralImageCollectionDeliveryObservation);
export const issueGeneralImageCollectionReceipt = parent.issue;
export const isIssuedGeneralImageCollectionReceipt = parent.isIssued;
export const issueGeneralImageCollectionItemReceipt = item.issue;
export const isIssuedGeneralImageCollectionItemReceipt = item.isIssued;
export const issueGeneralImageCollectionResultIdentity = result.issue;
export const isIssuedGeneralImageCollectionResultIdentity = result.isIssued;
export const issueGeneralImageCollectionItemResultReceipt = settled.issue;
export const isIssuedGeneralImageCollectionItemResultReceipt = settled.isIssued;
export const issueGeneralImageCollectionDeliveryIntent = intent.issue;
export const isIssuedGeneralImageCollectionDeliveryIntent = intent.isIssued;
export const issueGeneralImageCollectionDeliveryObservation = delivery.issue;
export const isIssuedGeneralImageCollectionDeliveryObservation = delivery.isIssued;

const repairNegative = issuer(value => parseGeneralImageCollectionRepairNegative(value));
const repairProof = issuer(parseGeneralImageCollectionRepairProof);
const issuedRepairTraces = new WeakMap<object, Readonly<{ trace: string; context: string }>>();
export const issueGeneralImageCollectionRepairNegative = repairNegative.issue;
export const isIssuedGeneralImageCollectionRepairNegative = repairNegative.isIssued;
export const issueGeneralImageCollectionRepairProof = repairProof.issue;
export const isIssuedGeneralImageCollectionRepairProof = repairProof.isIssued;
export function issueGeneralImageCollectionRepairTrace(value: unknown, context: GeneralImageCollectionRepairContext): GeneralImageCollectionRepairTrace | null {
  const trace = parseGeneralImageCollectionRepairTrace(value);
  const admitted = parseGeneralImageCollectionRepairContext(context);
  if (!trace || !admitted) return null;
  if ('variant' in trace && (trace.variant.sourcePixelDigest !== admitted.sourcePixelDigest || trace.variant.methodContentDigest !== admitted.methodContentDigest || trace.variant.originalInvocationDigest !== admitted.originalInvocationDigest || trace.variant.proposalReceipt.taskId !== admitted.taskId || trace.variant.deadlineAt !== admitted.deadlineAt)) return null;
  if (trace.phase === 'declined' && trace.proposalReceipt && trace.proposalReceipt.taskId !== admitted.taskId) return null;
  const result = frozen(trace);
  issuedRepairTraces.set(result, { trace: canonicalStableJson(result, BUDGET), context: canonicalStableJson(admitted, BUDGET) });
  return result;
}
export function isIssuedGeneralImageCollectionRepairTrace(value: unknown, context: GeneralImageCollectionRepairContext): value is GeneralImageCollectionRepairTrace {
  if (value === null || typeof value !== 'object') return false;
  const issued = issuedRepairTraces.get(value); const admitted = parseGeneralImageCollectionRepairContext(context);
  try { return !!issued && !!admitted && issued.trace === canonicalStableJson(value, BUDGET) && issued.context === canonicalStableJson(admitted, BUDGET); } catch { return false; }
}

export const issueGeneralImageCollectionSelectionResult = parent.issue;
export const isIssuedGeneralImageCollectionSelectionResult = parent.isIssued;

const referenceRegistration = issuer(parseGeneralImageCollectionReferenceRegistrationReceipt);
export const issueGeneralImageCollectionReferenceRegistrationReceipt = referenceRegistration.issue;
export const isIssuedGeneralImageCollectionReferenceRegistrationReceipt = referenceRegistration.isIssued;
