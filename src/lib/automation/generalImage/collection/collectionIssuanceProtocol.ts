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
