/** Exact inert edition parsing; hashes bind complete ordered membership, not review authority. */
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { generalImageByteLength } from '@/lib/automation/generalImage/pixels';
import { validCollectionFence } from './collectionStoredRecords';
import { collectionCount, collectionHash, collectionId, collectionText } from './collectionGuards';
import { COLLECTION_EDITION_JSON_BUDGET, COLLECTION_EDITION_LIMITS, type CollectionArtifactIdentity, type CollectionArtifactOrigin, type CollectionArtifactReview,
  type CollectionEditionSlot, type CollectionEdition, type CollectionEditionDraft, type CollectionEditionTaskLink, type CollectionEditionSubsetLink, type CollectionEditionWrite } from './collectionEditionTypes';

const nullableId = (v: unknown): v is string | null => v === null || collectionId(v);
const nullableHash = (v: unknown): v is string | null => v === null || collectionHash(v);
const positive = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number => collectionCount(v, max) && v > 0;
const safeName = (v: unknown): v is string => collectionText(v, 180) && v !== '.' && v !== '..' && !/[\\/\u0000-\u001f]/.test(v);
const ids = (v: unknown): readonly string[] | null => {
  const rows = readDenseDataArray(v, COLLECTION_EDITION_LIMITS.findings);
  return rows && rows.every(collectionId) && new Set(rows).size === rows.length ? rows as string[] : null;
};
export function parseCollectionArtifactIdentity(value: unknown): CollectionArtifactIdentity | null {
  const v = readExactDataRecord(value, { required: ['artifactId', 'pngDigest', 'pngBytes', 'pixelDigest', 'width', 'height'] });
  return v && collectionId(v.artifactId) && collectionHash(v.pngDigest) && collectionHash(v.pixelDigest) && positive(v.pngBytes, 32 * 1024 * 1024)
    && positive(v.width) && positive(v.height) && v.width * v.height <= 2_000_000 && generalImageByteLength(v.width, v.height) !== null
    ? { artifactId: v.artifactId, pngDigest: v.pngDigest, pngBytes: v.pngBytes, pixelDigest: v.pixelDigest, width: v.width, height: v.height } : null;
}
export function sameCollectionArtifactIdentity(a: CollectionArtifactIdentity, b: CollectionArtifactIdentity): boolean {
  return a.artifactId === b.artifactId && a.pngDigest === b.pngDigest && a.pngBytes === b.pngBytes && a.pixelDigest === b.pixelDigest && a.width === b.width && a.height === b.height;
}
function parseOrigin(value: unknown): CollectionArtifactOrigin | null {
  const base = readExactDataRecord(value, { required: ['kind'], optional: ['resultDigest', 'deliveryIntentId', 'parentArtifactId', 'parentPngDigest', 'taskId', 'candidateId', 'publicationId', 'collectionId'] });
  if (base?.kind === 'collection-result') {
    const v = readExactDataRecord(value, { required: ['kind', 'resultDigest', 'deliveryIntentId'] });
    return v && collectionHash(v.resultDigest) && nullableId(v.deliveryIntentId) ? { kind: 'collection-result', resultDigest: v.resultDigest, deliveryIntentId: v.deliveryIntentId } : null;
  }
  if (base?.kind === 'collection-revision') {
    const v = readExactDataRecord(value, { required: ['kind', 'parentArtifactId', 'parentPngDigest', 'collectionId', 'resultDigest', 'deliveryIntentId'] });
    return v && collectionId(v.parentArtifactId) && collectionHash(v.parentPngDigest) && collectionId(v.collectionId) && collectionHash(v.resultDigest) && nullableId(v.deliveryIntentId)
      ? { kind: 'collection-revision', parentArtifactId: v.parentArtifactId, parentPngDigest: v.parentPngDigest, collectionId: v.collectionId, resultDigest: v.resultDigest, deliveryIntentId: v.deliveryIntentId } : null;
  }
  const v = base?.kind === 'individual-revision' ? readExactDataRecord(value, { required: ['kind', 'parentArtifactId', 'parentPngDigest', 'taskId', 'candidateId', 'publicationId'] }) : null;
  return v && collectionId(v.parentArtifactId) && collectionHash(v.parentPngDigest) && collectionId(v.taskId) && collectionId(v.candidateId) && collectionId(v.publicationId)
    ? { kind: 'individual-revision', parentArtifactId: v.parentArtifactId, parentPngDigest: v.parentPngDigest, taskId: v.taskId, candidateId: v.candidateId, publicationId: v.publicationId } : null;
}
export function parseCollectionArtifactReview(value: unknown): CollectionArtifactReview | null {
  const v = readExactDataRecord(value, { required: ['reviewId', 'artifactId', 'pngDigest', 'revision', 'scope', 'maskDigest', 'verdict', 'basis', 'independent', 'criteriaDigest', 'openFindingIds', 'resolvedFindingIds', 'evidenceIds'] });
  if (!v || !collectionId(v.reviewId) || !collectionId(v.artifactId) || !collectionHash(v.pngDigest) || !positive(v.revision)
    || !['whole-image', 'region', 'unknown'].includes(v.scope as string) || !nullableHash(v.maskDigest)
    || (v.scope === 'region' ? v.maskDigest === null : v.maskDigest !== null)
    || !['not-reviewed', 'partial', 'needs-repair', 'accepted'].includes(v.verdict as string) || !['automation', 'human', 'unknown'].includes(v.basis as string)
    || !(v.independent === null || typeof v.independent === 'boolean') || !nullableHash(v.criteriaDigest)) return null;
  const open = ids(v.openFindingIds), resolved = ids(v.resolvedFindingIds), evidence = ids(v.evidenceIds);
  if (!open || !resolved || !evidence || open.some(id => resolved.includes(id)) || v.verdict === 'accepted' && (v.scope === 'unknown' || open.length > 0 || v.basis === 'unknown' || evidence.length === 0)) return null;
  return { reviewId: v.reviewId, artifactId: v.artifactId, pngDigest: v.pngDigest, revision: v.revision, scope: v.scope as CollectionArtifactReview['scope'], maskDigest: v.maskDigest,
    verdict: v.verdict as CollectionArtifactReview['verdict'], basis: v.basis as CollectionArtifactReview['basis'], independent: v.independent, criteriaDigest: v.criteriaDigest,
    openFindingIds: open, resolvedFindingIds: resolved, evidenceIds: evidence };
}
function parseSlot(value: unknown): CollectionEditionSlot | null {
  const v = readExactDataRecord(value, { required: ['memberId', 'groupId', 'label', 'sourceDigest', 'artifact', 'reviews', 'selectionReason'] });
  if (!v || !collectionId(v.memberId) || !nullableId(v.groupId) || !collectionText(v.label, 240) || !nullableHash(v.sourceDigest) || !collectionText(v.selectionReason, 400)) return null;
  const a = v.artifact === null ? null : readExactDataRecord(v.artifact, { required: ['identity', 'origin'] });
  const identity = a ? parseCollectionArtifactIdentity(a.identity) : null, origin = a ? parseOrigin(a.origin) : null;
  if (v.artifact !== null && (!identity || !origin)) return null;
  const rows = readDenseDataArray(v.reviews, COLLECTION_EDITION_LIMITS.reviewsPerSlot);
  if (!rows) return null;
  const reviews = rows.map(parseCollectionArtifactReview);
  if (reviews.some(r => !r || !identity || r.artifactId !== identity.artifactId || r.pngDigest !== identity.pngDigest) || new Set(reviews.map(r => r!.reviewId)).size !== reviews.length) return null;
  return { memberId: v.memberId, groupId: v.groupId, label: v.label, sourceDigest: v.sourceDigest, artifact: identity && origin ? { identity, origin } : null,
    reviews: reviews as CollectionArtifactReview[], selectionReason: v.selectionReason };
}
export function parseCollectionEdition(value: unknown): CollectionEdition | null {
  const v = readExactDataRecord(value, { required: ['schema', 'editionId', 'fence', 'manifestDigest', 'revision', 'parentEditionDigest', 'state', 'slots', 'contentDigest'] });
  if (!v || v.schema !== 'collection-edition-v1' || !collectionId(v.editionId) || !validCollectionFence(v.fence) || !collectionHash(v.manifestDigest)
    || !positive(v.revision, COLLECTION_EDITION_LIMITS.revisions) || !nullableHash(v.parentEditionDigest) || !['draft', 'frozen'].includes(v.state as string) || !collectionHash(v.contentDigest)) return null;
  const rows = readDenseDataArray(v.slots, COLLECTION_EDITION_LIMITS.slots); if (!rows || rows.length === 0) return null;
  const slots = rows.map(parseSlot);
  if (slots.some(s => !s) || new Set(slots.map(s => s!.memberId)).size !== slots.length) return null;
  const reviewIds = slots.flatMap(s => s!.reviews.map(r => r.reviewId));
  if (new Set(reviewIds).size !== reviewIds.length) return null;
  const artifacts = slots.flatMap(s => s!.artifact ? [s!.artifact.identity] : []);
  if (new Set(artifacts.map(a => a.artifactId)).size !== artifacts.length) return null;
  return { schema: 'collection-edition-v1', editionId: v.editionId, fence: { ...v.fence }, manifestDigest: v.manifestDigest, revision: v.revision,
    parentEditionDigest: v.parentEditionDigest, state: v.state as CollectionEdition['state'], slots: slots as CollectionEditionSlot[], contentDigest: v.contentDigest };
}
export async function digestCollectionEdition(value: CollectionEditionDraft): Promise<string> {
  return sha256Text(canonicalStableJson(value, COLLECTION_EDITION_JSON_BUDGET), { domain: 'collection-edition-v1' });
}
export async function sealCollectionEdition(value: CollectionEditionDraft): Promise<CollectionEdition> {
  const parsed = parseCollectionEdition({ ...value, contentDigest: '0'.repeat(64) });
  if (!parsed) throw new Error('Invalid collection edition.');
  const { contentDigest: _digest, ...body } = parsed;
  return { ...body, contentDigest: await digestCollectionEdition(body) };
}
export async function verifyCollectionEdition(value: unknown): Promise<CollectionEdition | null> {
  const parsed = parseCollectionEdition(value); if (!parsed) return null;
  const { contentDigest, ...body } = parsed;
  return await digestCollectionEdition(body) === contentDigest ? parsed : null;
}
export function collectionEditionSidecarText(edition: CollectionEdition, kind: 'manifest' | 'review-ledger'): string {
  return canonicalStableJson(kind === 'manifest' ? { schema: 'collection-edition-export-v1', exportLayout: 'group-id-global-ordinal-v1', edition } : { schema: 'collection-edition-review-ledger-v1', editionDigest: edition.contentDigest,
    slots: edition.slots.map(slot => ({ memberId: slot.memberId, artifact: slot.artifact?.identity ?? null, reviews: slot.reviews })) }, COLLECTION_EDITION_JSON_BUDGET);
}
export function parseCollectionEditionWrite(value: unknown): CollectionEditionWrite | null {
  const baseKeys = ['schema', 'editionId', 'editionDigest', 'destinationId', 'directoryName', 'groupDirectoryName', 'entryName', 'intentId', 'revision', 'state', 'observedDigest', 'observedBytes', 'kind'];
  const base = readExactDataRecord(value, { required: baseKeys, optional: ['memberId', 'artifact', 'contentDigest', 'bytes'] });
  if (!base || !['artifact', 'manifest', 'review-ledger'].includes(base.kind as string)) return null;
  const v = readExactDataRecord(value, { required: [...baseKeys, ...(base.kind === 'artifact' ? ['memberId', 'artifact'] : ['contentDigest', 'bytes'])] });
  const artifact = v?.kind === 'artifact' ? parseCollectionArtifactIdentity(v.artifact) : null;
  if (!v || v.schema !== 'collection-edition-write-v1' || !collectionId(v.editionId) || !collectionHash(v.editionDigest)
    || !collectionId(v.destinationId) || !safeName(v.directoryName) || !(v.groupDirectoryName === null || safeName(v.groupDirectoryName))
    || !safeName(v.entryName) || !collectionId(v.intentId) || !positive(v.revision)
    || !['write-intent', 'written', 'uncertain', 'cancelled'].includes(v.state as string)) return null;
  if (v.kind === 'artifact' ? !artifact || !collectionId(v.memberId) : !collectionHash(v.contentDigest) || !positive(v.bytes, 4 * 1024 * 1024) || v.groupDirectoryName !== null) return null;
  const digest = artifact?.pngDigest ?? v.contentDigest, bytes = artifact?.pngBytes ?? v.bytes;
  if (v.state === 'written' ? v.observedDigest !== digest || v.observedBytes !== bytes : v.observedDigest !== null || v.observedBytes !== null) return null;
  const common = { schema: 'collection-edition-write-v1' as const, editionId: v.editionId, editionDigest: v.editionDigest,
    destinationId: v.destinationId, directoryName: v.directoryName, groupDirectoryName: v.groupDirectoryName, entryName: v.entryName, intentId: v.intentId, revision: v.revision,
    state: v.state as CollectionEditionWrite['state'], observedDigest: v.observedDigest as string | null, observedBytes: v.observedBytes as number | null };
  return artifact ? { ...common, kind: 'artifact', memberId: v.memberId as string, artifact }
    : { ...common, kind: v.kind as 'manifest' | 'review-ledger', contentDigest: v.contentDigest as string, bytes: v.bytes as number };
}

export function parseCollectionEditionTaskLink(value: unknown): CollectionEditionTaskLink | null {
  const v = readExactDataRecord(value, { required: ['linkId', 'editionDigest', 'memberId', 'artifact', 'taskId', 'assignmentId', 'status', 'revision'] });
  const artifact = v ? parseCollectionArtifactIdentity(v.artifact) : null;
  if (!v || !artifact || !collectionId(v.linkId) || !collectionHash(v.editionDigest) || !collectionId(v.memberId) || !nullableId(v.taskId) || !nullableId(v.assignmentId)
    || !positive(v.revision) || !['admission-pending', 'admitted', 'admission-uncertain', 'published'].includes(v.status as string)
    || (v.taskId === null) !== (v.assignmentId === null) || (v.status === 'admitted' || v.status === 'published') && v.taskId === null
    || v.status === 'admission-pending' && v.taskId !== null) return null;
  return { linkId: v.linkId, editionDigest: v.editionDigest, memberId: v.memberId, artifact, taskId: v.taskId, assignmentId: v.assignmentId,
    status: v.status as CollectionEditionTaskLink['status'], revision: v.revision };
}

export function parseCollectionEditionSubsetLink(value: unknown): CollectionEditionSubsetLink | null {
  const v = readExactDataRecord(value, { required: ['linkId', 'editionDigest', 'collectionId', 'mapping', 'admittedFence', 'manifestDigest', 'status', 'revision'] });
  if (!v || !collectionId(v.linkId) || !collectionHash(v.editionDigest) || !collectionId(v.collectionId) || !positive(v.revision)
    || !['admission-pending', 'admitted', 'admission-uncertain', 'merged'].includes(v.status as string) || !nullableHash(v.manifestDigest)
    || !(v.admittedFence === null || validCollectionFence(v.admittedFence)) || (v.admittedFence === null) !== (v.manifestDigest === null)
    || v.admittedFence !== null && v.admittedFence.collectionId !== v.collectionId
    || (v.status === 'admitted' || v.status === 'merged') && v.admittedFence === null
    || v.status === 'admission-pending' && v.admittedFence !== null) return null;
  const rows = readDenseDataArray(v.mapping, COLLECTION_EDITION_LIMITS.slots); if (!rows || !rows.length) return null;
  const mapping: { memberId: string; parentMemberId: string; artifact: CollectionArtifactIdentity }[] = [];
  for (const row of rows) {
    const entry = readExactDataRecord(row, { required: ['memberId', 'parentMemberId', 'artifact'] });
    const artifact = entry ? parseCollectionArtifactIdentity(entry.artifact) : null;
    if (!entry || !artifact || !collectionId(entry.memberId) || !collectionId(entry.parentMemberId)) return null;
    mapping.push({ memberId: entry.memberId, parentMemberId: entry.parentMemberId, artifact });
  }
  if (new Set(mapping.map(m => m.memberId)).size !== mapping.length || new Set(mapping.map(m => m.parentMemberId)).size !== mapping.length) return null;
  return { linkId: v.linkId, editionDigest: v.editionDigest, collectionId: v.collectionId, mapping, admittedFence: v.admittedFence === null ? null : { ...v.admittedFence },
    manifestDigest: v.manifestDigest, status: v.status as CollectionEditionSubsetLink['status'], revision: v.revision };
}
