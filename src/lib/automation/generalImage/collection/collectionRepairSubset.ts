import { sha256Bytes } from '@/lib/automation/core/digest';
import { verifyCollectionEdition } from './collectionEditionProtocol';
import type { CollectionArtifactIdentity, CollectionEdition } from './collectionEditionTypes';
import { CollectionSourceRegistry, type CollectionCensusEntry } from './collectionSourceRegistry';
import type { GeneralImageCollectionManifest } from './collectionTypes';

export interface CollectionRepairSubsetLease {
  readonly pngBlob: Blob;
  readonly name: string;
  validateCurrent(): Promise<boolean>;
  release(): void;
}
export interface CollectionRepairSubsetMember {
  readonly memberId: string;
  readonly parentMemberId: string;
  readonly artifact: CollectionArtifactIdentity;
}
export interface CollectionRepairSubsetInput {
  readonly edition: CollectionEdition;
  readonly memberIds: readonly string[];
  readonly correction: string;
  readonly signal?: AbortSignal;
  readonly isCurrent: () => boolean;
  readonly verifyEditionCurrent: (edition: CollectionEdition) => Promise<boolean>;
  readonly acquire: (input: Readonly<{
    edition: CollectionEdition; memberId: string; artifact: CollectionArtifactIdentity;
    signal?: AbortSignal; isCurrent: () => boolean;
  }>) => Promise<CollectionRepairSubsetLease>;
}
export interface CollectionRepairSubset {
  readonly registry: CollectionSourceRegistry;
  readonly census: readonly CollectionCensusEntry[];
  readonly correction: string;
  readonly parentEdition: CollectionEdition;
  readonly mapping: readonly CollectionRepairSubsetMember[];
  isCurrent(): boolean;
  validateCurrent(): Promise<boolean>;
  /** Consumes an inert preparation binding, not an issued Start acknowledgement; never retry it automatically. */
  bindAdmission(manifest: GeneralImageCollectionManifest): Readonly<{
    state: 'prepared'; collectionId: string; parentEdition: CollectionEdition; mapping: readonly CollectionRepairSubsetMember[];
  }>;
  dispose(): void;
}

/** Exact delivered artifacts become new sources; this intake never dispatches or restores a parent grant. */
export async function prepareCollectionRepairSubset(input: CollectionRepairSubsetInput): Promise<CollectionRepairSubset> {
  const registry = new CollectionSourceRegistry();
  const ids = [...input.memberIds];
  const correction = input.correction.trim();
  let disposed = false;
  let bound = false;
  const isCurrent = () => !disposed && !input.signal?.aborted && input.isCurrent();
  const assertCurrent = () => { if (!isCurrent()) throw new Error('collection-repair-subset-stale'); };
  const dispose = () => { disposed = true; registry.clear(); };
  try {
    assertCurrent();
    const edition = await verifyCollectionEdition(input.edition);
    assertCurrent();
    if (!edition || edition.state !== 'frozen' || ids.length < 1 || ids.length > 500
      || new Set(ids).size !== ids.length || !correction || correction.length > 4000) throw new Error('collection-repair-subset-invalid');
    const freeze = (value: object): void => {
      for (const child of Object.values(value)) if (child !== null && typeof child === 'object') freeze(child);
      Object.freeze(value);
    };
    freeze(edition);
    const validateCurrent = async () => {
      if (!isCurrent()) return false;
      const valid = await input.verifyEditionCurrent(edition);
      return valid && isCurrent();
    };
    if (!await validateCurrent()) throw new Error('collection-repair-subset-stale');
    const selected = ids.map(id => edition.slots.find(slot => slot.memberId === id));
    if (selected.some(slot => !slot?.artifact)) throw new Error('collection-repair-subset-source-required');
    const mapping = Object.freeze(selected.map(slot => Object.freeze({
      memberId: `repair-${crypto.randomUUID()}`, parentMemberId: slot!.memberId,
      artifact: Object.freeze({ ...slot!.artifact!.identity }),
    })));
    // Readers retain metadata only. Each census/staging read acquires and releases one checked artifact.
    const sources = mapping.map((member, ordinal) => ({
      memberId: member.memberId, ordinal,
      file: new File([], `${member.memberId}.png`, { type: 'image/png' }),
      read: async () => {
        if (!await validateCurrent()) throw new Error('collection-repair-subset-stale');
        const lease = await input.acquire({ edition, memberId: member.parentMemberId, artifact: member.artifact, signal: input.signal, isCurrent });
        try {
          assertCurrent();
          const blob = lease.pngBlob;
          if (blob.size !== member.artifact.pngBytes || !await lease.validateCurrent()) throw new Error('collection-repair-subset-source-required');
          assertCurrent();
          const bytes = new Uint8Array(await blob.arrayBuffer());
          try {
            assertCurrent();
            const digest = await sha256Bytes(bytes);
            assertCurrent();
            if (digest !== member.artifact.pngDigest || !await lease.validateCurrent() || !await validateCurrent()) throw new Error('collection-repair-subset-source-required');
            assertCurrent();
            return new File([blob], `${member.memberId}.png`, { type: 'image/png' });
          } finally { bytes.fill(0); }
        } finally { lease.release(); }
      },
    }));
    const census = await registry.census(sources, { signal: input.signal, isCurrent });
    assertCurrent();
    if (census.length !== mapping.length || census.some((entry, index) => {
      if (entry.status === 'failed') return true;
      const expected = mapping[index].artifact;
      const actual = entry.descriptor.sourceIdentity;
      return actual.originalSha256 !== expected.pngDigest || actual.encodedBytes !== expected.pngBytes
        || actual.sourcePixelDigest !== expected.pixelDigest || actual.width !== expected.width || actual.height !== expected.height;
    }) || !await validateCurrent()) throw new Error('collection-repair-subset-source-required');
    assertCurrent();
    return Object.freeze({ registry, census, correction, parentEdition: edition, mapping, isCurrent, validateCurrent, dispose,
      bindAdmission(manifest: GeneralImageCollectionManifest) {
        assertCurrent();
        if (bound || manifest.goal !== correction || manifest.collectionId === edition.fence.collectionId || manifest.members.length !== census.length
          || manifest.members.some((member, index) => {
            const entry = census[index];
            return entry.status === 'failed' || member.kind !== 'image' || member.memberId !== entry.memberId || member.index !== entry.ordinal
              || member.source.originalSha256 !== entry.descriptor.sourceIdentity.originalSha256
              || member.source.encodedBytes !== entry.descriptor.sourceIdentity.encodedBytes
              || member.source.sourcePixelDigest !== entry.descriptor.sourceIdentity.sourcePixelDigest
              || member.source.width !== entry.descriptor.sourceIdentity.width || member.source.height !== entry.descriptor.sourceIdentity.height
              || member.source.decodeRevision !== entry.descriptor.sourceIdentity.decodeRevision;
          })) throw new Error('collection-repair-subset-admission-mismatch');
        bound = true;
        return Object.freeze({ state: 'prepared' as const, collectionId: manifest.collectionId, parentEdition: edition, mapping });
      },
    });
  } catch (error) { dispose(); throw error; }
}
