/**
 * Checked retained collection reference pixels. Tokens prove canonical bytes
 * under the current reference revision; historical worker registrations never
 * restore execution authority. See ADR 0094.
 */
import { sha256Blob } from '@/lib/automation/core/digest';
import { checkCollectionPreviewPng, checkCollectionSourcePng } from './collectionPixelCodec';
import { digestGeneralImageCollectionReferenceSet, parseGeneralImageCollectionReferenceIdentity,
  parseGeneralImageCollectionReferencePolicy } from './collectionReferenceProtocol';
import { parseStoredCollectionReference, readStoredCollectionReferenceSpool } from './collectionReferenceStorage';
import { sameCollectionFence } from './collectionStoredRecords';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionCheckedReference, GeneralImageCollectionFence } from './collectionStoreTypes';

type ReferenceRead = Readonly<{ fence: GeneralImageCollectionFence; expectedRevision: number }>;
interface Issuance { readonly input: ReferenceRead; readonly metadata: string; readonly tokenMetadata: string }
function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    if (!(value instanceof Blob)) for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function capture(state: CollectionStoreState, input: ReferenceRead) {
  const policy = parseGeneralImageCollectionReferencePolicy(state.header.manifest.sharedReference);
  const reference = policy ? parseStoredCollectionReference(state.header.reference, policy, state.header.parentReceipt ?? undefined) : null;
  if (!sameCollectionFence(state.header.fence, input.fence) || !policy || !reference || reference.state !== 'ready'
    || reference.revision !== input.expectedRevision || !Number.isSafeInteger(reference.revision) || reference.revision < 1
    || reference.thumbnailPngDigest === null) return null;
  const identity = parseGeneralImageCollectionReferenceIdentity({ assetId: policy.assetId, source: policy.source,
    canonicalPngDigest: policy.canonicalPngDigest, canonicalPngBytes: policy.canonicalPngBytes });
  const spool = readStoredCollectionReferenceSpool(state.rows, state.header);
  if (!identity || !spool?.sourcePng || !spool.previewPng) return null;
  return { policy, identity, png: spool.sourcePng, thumbnail: spool.previewPng,
    referenceSetDigest: reference.referenceSetDigest, thumbnailPngDigest: reference.thumbnailPngDigest,
    metadata: JSON.stringify({ fence: state.header.fence, policy, reference: { storageTag: reference.storageTag, revision: reference.revision,
      state: reference.state, referenceSetDigest: reference.referenceSetDigest, reservedBytes: reference.reservedBytes,
      thumbnailPngDigest: reference.thumbnailPngDigest } }) };
}
function tokenMetadata(token: GeneralImageCollectionCheckedReference): string {
  return JSON.stringify({ fence: token.fence, revision: token.revision, referenceSetDigest: token.referenceSetDigest, identity: token.identity });
}

export function createCollectionReferenceReadPorts(ports: CollectionStoreInternals) {
  const issued = new WeakMap<GeneralImageCollectionCheckedReference, Issuance>();
  async function unchanged(input: ReferenceRead, metadata: string): Promise<boolean> {
    const current = capture(await ports.load(input.fence), input);
    return current?.metadata === metadata && await ports.isCurrent(input.fence, '$reference', input.expectedRevision);
  }
  function isIssuedReference(token: GeneralImageCollectionCheckedReference): boolean {
    try { const record = issued.get(token); return !!record && tokenMetadata(token) === record.tokenMetadata; } catch { return false; }
  }
  async function isReferenceCurrent(token: GeneralImageCollectionCheckedReference): Promise<boolean> {
    try {
      const record = issued.get(token);
      return !!record && isIssuedReference(token) && await unchanged(record.input, record.metadata);
    } catch { return false; }
  }
  async function readReference(value: ReferenceRead): Promise<GeneralImageCollectionCheckedReference | null> {
    try {
      const input = freeze({ fence: { ...value.fence }, expectedRevision: value.expectedRevision });
      const state = capture(await ports.load(input.fence), input);
      if (!state || state.referenceSetDigest !== await digestGeneralImageCollectionReferenceSet(state.policy)
        || state.png.size !== state.identity.canonicalPngBytes) return null;
      // Canonical storage verifies decoded pixels; the original compressed-file
      // digest remains the explicit intake witness in the frozen policy.
      const proof = await checkCollectionSourcePng(state.png, state.identity.source);
      const thumbnail = await checkCollectionPreviewPng(state.thumbnail);
      if (proof.pngDigest !== state.identity.canonicalPngDigest || !thumbnail || await sha256Blob(thumbnail) !== state.thumbnailPngDigest
        || !await unchanged(input, state.metadata)) return null;
      const token: GeneralImageCollectionCheckedReference = freeze({ fence: input.fence, revision: input.expectedRevision,
        referenceSetDigest: state.referenceSetDigest, identity: state.identity, png: proof.png, thumbnail });
      issued.set(token, { input, metadata: state.metadata, tokenMetadata: tokenMetadata(token) });
      return token;
    } catch { return null; }
  }
  return Object.freeze({ readReference, isReferenceCurrent, isIssuedReference });
}
