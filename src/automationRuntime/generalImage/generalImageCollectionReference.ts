import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { checkGeneralImageCollectionReferenceRegistration, digestGeneralImageCollectionReferenceSet, parseGeneralImageCollectionReferenceCapability, parseGeneralImageCollectionReferenceRegistrationReceipt, verifyGeneralImageCollectionReferenceRegistrationReceipt } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_LIMITS, GENERAL_IMAGE_COLLECTION_REFERENCE_NAME, type GeneralImageCollectionReferenceCapability, type GeneralImageCollectionReferencePolicy, type GeneralImageCollectionReferenceRegistrationReceipt } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { issueGeneralImageCollectionReferenceRegistrationReceipt, isIssuedGeneralImageCollectionReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { GeneralImageCollectionReceipt, GeneralImageCollectionWorkerPort } from '@/lib/automation/generalImage/collection/collectionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { generalImageCollectionSelectionBase64 } from './generalImageCollectionSelection';

export interface VerifiedGeneralImageCollectionReference {
  readonly registration: GeneralImageCollectionReferenceRegistrationReceipt;
  readonly policy: GeneralImageCollectionReferencePolicy;
  readonly referenceSetDigest: string;
  readonly asset: GeneralImageAsset;
  release(): void;
}
const issued = new WeakSet<object>();
const policyBudget = { maxDepth: 6, maxNodes: 160, maxStringCodeUnits: 4096, maxUtf8Bytes: 8192 };

/** Current registration supplies one immutable reference; stored receipt JSON cannot restore it. */
export function isVerifiedGeneralImageCollectionReference(value: unknown, parent?: GeneralImageCollectionReceipt, policy?: GeneralImageCollectionReferencePolicy): value is VerifiedGeneralImageCollectionReference {
  if (value === null || typeof value !== 'object' || !issued.has(value)) return false;
  const reference = value as VerifiedGeneralImageCollectionReference;
  if (parent && (parent.stopped || reference.registration.collectionId !== parent.collectionId || reference.registration.manifestDigest !== parent.manifestDigest || reference.registration.ledgerId !== parent.ledgerId || reference.registration.admissionId !== parent.admissionId || reference.registration.executionEpoch !== parent.executionEpoch)) return false;
  try { return !policy || canonicalStableJson(reference.policy, policyBudget) === canonicalStableJson(policy, policyBudget); } catch { return false; }
}

/** Canonical bytes and pixels are checked before registering the exact current parent epoch. */
export async function registerGeneralImageCollectionReference(worker: Pick<GeneralImageCollectionWorkerPort, 'registerReference'>, parent: GeneralImageCollectionReceipt, policy: GeneralImageCollectionReferencePolicy, png: Uint8Array, capabilityValue: GeneralImageCollectionReferenceCapability | undefined, signal: AbortSignal, isCurrent: () => boolean): Promise<VerifiedGeneralImageCollectionReference | null> {
  const capability = parseGeneralImageCollectionReferenceCapability(capabilityValue);
  if (png.length !== policy.canonicalPngBytes || png.length < 33 || png.length > GENERAL_IMAGE_COLLECTION_REFERENCE_LIMITS.pngBytes || !worker.registerReference || !capability?.ready || !isIssuedGeneralImageCollectionReceipt(parent) || parent.stopped || signal.aborted || !isCurrent()) return null;
  const referenceSetDigest = await digestGeneralImageCollectionReferenceSet(policy);
  if (signal.aborted || !isCurrent()) return null;
  const parentRequest = { version: GENERAL_IMAGE_PROTOCOL, collectionId: parent.collectionId, manifestDigest: parent.manifestDigest, ledgerId: parent.ledgerId, admissionId: parent.admissionId, executionEpoch: parent.executionEpoch };
  const request = { ...parentRequest, referencePolicy: policy, referenceSetDigest, referencePngBase64: generalImageCollectionSelectionBase64(png) };
  const checked = await checkGeneralImageCollectionReferenceRegistration(request, parentRequest, policy);
  if (!checked) return null;
  try {
    if (signal.aborted || !isCurrent()) return null;
    const encoded = encodeGeneralImagePixels(checked.pixels.width, checked.pixels.height, checked.pixels.data);
    if (!encoded) return null;
    let asset: GeneralImageAsset | null = Object.freeze({ id: policy.assetId, name: GENERAL_IMAGE_COLLECTION_REFERENCE_NAME, role: 'reference' as const, ...encoded });
    const registration = parseGeneralImageCollectionReferenceRegistrationReceipt(await worker.registerReference(request, signal));
    if (!registration || signal.aborted || !isCurrent() || !await verifyGeneralImageCollectionReferenceRegistrationReceipt(registration, request) || signal.aborted || !isCurrent()) { asset = null; return null; }
    const issuedRegistration = issueGeneralImageCollectionReferenceRegistrationReceipt(registration);
    if (!issuedRegistration || signal.aborted || !isCurrent()) { asset = null; return null; }
    const token: VerifiedGeneralImageCollectionReference = Object.freeze({ registration: issuedRegistration, policy: checked.request.referencePolicy, referenceSetDigest,
      get asset() { if (!asset) throw new Error('collection-reference-released'); return asset; },
      release() { asset = null; issued.delete(token); },
    });
    issued.add(token);
    return token;
  } finally { checked.png.fill(0); checked.pixels.data.fill(0); }
}
