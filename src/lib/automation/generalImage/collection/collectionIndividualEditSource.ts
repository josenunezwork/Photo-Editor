import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { checkCollectionSourcePng } from './collectionPixelCodec';
import { parseGeneralImageCollectionManifest } from './collectionManifestProtocol';
import { CollectionSourceRegistry, type CollectionSourceDescriptor, type CollectionStagedSource } from './collectionSourceRegistry';
import { sameCollectionFence } from './collectionStoredRecords';
import type { GeneralImageCollectionCheckedSource, GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from './collectionStoreTypes';
import type { CollectionIndividualSourceContext, CollectionIndividualSourceLease, CollectionIndividualSourceRequest, IssueCollectionIndividualSourceResult } from './collectionIndividualEditTypes';

export type CollectionIndividualSourceStore = Pick<GeneralImageCollectionStorePort, 'read' | 'readPage' | 'readSource' | 'isSourceCurrent'>;
interface Selection {
  readonly snapshot: GeneralImageCollectionSnapshot;
  readonly item: GeneralImageCollectionItemSnapshot;
  readonly descriptor: CollectionSourceDescriptor;
  readonly fingerprint: string;
  readonly context: CollectionIndividualSourceContext;
}
interface RequestRecord {
  readonly store: CollectionIndividualSourceStore;
  readonly selection: Selection;
  readonly signal: AbortSignal;
  readonly hostIsCurrent: () => boolean;
  readonly sourceIsCurrent: () => boolean;
  readonly retainedSource: GeneralImageCollectionCheckedSource | null;
  readonly name: string;
  held: Blob | null;
  staged: CollectionStagedSource | null;
  consumed: boolean;
  revoked: boolean;
  removeAbortListener: () => void;
  readonly releaseSlot: () => void;
}
const requests = new WeakMap<object, RequestRecord>();
const handoffs = new WeakMap<CollectionIndividualSourceStore, Map<string, { record: RequestRecord | null }>>();
const budget = { maxDepth: 8, maxNodes: 200, maxStringCodeUnits: 10000, maxUtf8Bytes: 24000 };
const fingerprint = (snapshot: GeneralImageCollectionSnapshot, item: GeneralImageCollectionItemSnapshot) => canonicalStableJson({
  fence: snapshot.fence, manifestDigest: snapshot.manifestDigest, memberId: item.memberId, revision: item.revision,
  source: item.member.kind === 'image' ? item.member.source : null, index: item.member.index, state: item.executionState,
  attemptId: item.attemptId, taskId: item.taskId, goal: snapshot.manifest.goal, visualRequirements: snapshot.manifest.visualRequirements,
}, budget);
const eligible = (snapshot: GeneralImageCollectionSnapshot, item: GeneralImageCollectionItemSnapshot) => snapshot.counts.active === 0
  && item.member.kind === 'image' && item.member.memberId === item.memberId && (item.executionState === 'needs-repair' || item.executionState === 'unresolved');
function synchronousCurrent(record: RequestRecord): boolean {
  try { return !record.revoked && !record.signal.aborted && record.hostIsCurrent() && record.sourceIsCurrent(); } catch { return false; }
}
async function currentSelection(store: CollectionIndividualSourceStore, expected: Selection, current: () => boolean): Promise<boolean> {
  if (!current()) return false;
  try {
    const snapshot = await store.read(expected.snapshot.fence.projectId, expected.snapshot.fence.collectionId);
    if (!current() || !snapshot || !sameCollectionFence(snapshot.fence, expected.snapshot.fence) || snapshot.manifestDigest !== expected.snapshot.manifestDigest || snapshot.counts.active !== 0) return false;
    const rows = await store.readPage({ fence: snapshot.fence, offset: expected.item.member.index, limit: 1 });
    if (!current()) return false;
    const item = rows[0];
    return !!item && eligible(snapshot, item) && fingerprint(snapshot, item) === expected.fingerprint;
  } catch { return false; }
}
async function validate(record: RequestRecord): Promise<boolean> {
  const current = () => synchronousCurrent(record);
  try {
    const valid = await currentSelection(record.store, record.selection, current) && current()
      && (!record.retainedSource || await record.store.isSourceCurrent(record.retainedSource)) && current();
    if (!valid) revoke(record);
    return valid;
  } catch { revoke(record); return false; }
}
function releaseBytes(record: RequestRecord): void { record.held = null; record.staged?.release(); record.staged = null; }
function revoke(record: RequestRecord): void { record.revoked = true; releaseBytes(record); record.removeAbortListener(); record.releaseSlot(); }

/** Reads one original without a collection execution lease, retry, grant or history mutation. */
export async function issueCollectionIndividualSourceRequest(input: Readonly<{
  store: CollectionIndividualSourceStore; snapshot: GeneralImageCollectionSnapshot; item: GeneralImageCollectionItemSnapshot;
  registry?: CollectionSourceRegistry; original?: File; signal: AbortSignal; isCurrent: () => boolean;
}>): Promise<IssueCollectionIndividualSourceResult> {
  let staged: CollectionStagedSource | null = null;
  let temporary: CollectionSourceRegistry | null = null;
  let transferred = false;
  const active = handoffs.get(input.store) ?? new Map<string, { record: RequestRecord | null }>();
  handoffs.set(input.store, active);
  const slot = JSON.stringify([input.snapshot.fence.projectId, input.snapshot.fence.collectionId]);
  const prior = active.get(slot);
  if (prior?.record && !synchronousCurrent(prior.record)) revoke(prior.record);
  if (active.has(slot)) return { status: 'refused' };
  const reservation = { record: null as RequestRecord | null };
  active.set(slot, reservation);
  const releaseSlot = () => { if (active.get(slot) === reservation) active.delete(slot); };
  const current = () => { try { return !input.signal.aborted && input.isCurrent(); } catch { return false; } };
  try {
    if (!current() || !eligible(input.snapshot, input.item)) return { status: 'refused' };
    const manifest = parseGeneralImageCollectionManifest(input.snapshot.manifest);
    const member = manifest?.members.find(member => member.memberId === input.item.memberId);
    if (!manifest || member?.kind !== 'image' || member.index !== input.item.member.index || canonicalStableJson(member, budget) !== canonicalStableJson(input.item.member, budget)) return { status: 'refused' };
    const snapshot = { ...input.snapshot, fence: Object.freeze({ ...input.snapshot.fence }), manifest };
    const item = { ...input.item, member };
    const context: CollectionIndividualSourceContext = Object.freeze({ projectId: snapshot.fence.projectId, collectionId: snapshot.fence.collectionId, memberId: item.memberId,
      goal: manifest.goal, visualRequirements: Object.freeze(manifest.visualRequirements.map(requirement => Object.freeze({ ...requirement }))),
      recordedFailure: Object.freeze({ kind: 'recorded-collection-outcome', outcome: item.executionState as 'needs-repair' | 'unresolved' }) });
    const descriptor = Object.freeze({ memberId: member.memberId, ordinal: member.index, sourceIdentity: Object.freeze({ ...member.source }) });
    const selection: Selection = { snapshot, item, descriptor, fingerprint: fingerprint(snapshot, item), context };
    if (!await currentSelection(input.store, selection, current)) return { status: 'refused' };
    let retained: GeneralImageCollectionCheckedSource | null = null;
    try { retained = await input.store.readSource({ fence: snapshot.fence, memberId: member.memberId, expectedRevision: item.revision }); } catch { retained = null; }
    if (!await currentSelection(input.store, selection, current)) return { status: 'refused' };
    let png: Blob | null = null;
    let sourceIsCurrent = () => true;
    if (retained) {
      if (!await input.store.isSourceCurrent(retained) || !await currentSelection(input.store, selection, current)) return { status: 'refused' };
      if (!sameCollectionFence(retained.fence, snapshot.fence) || retained.memberId !== member.memberId || retained.revision !== item.revision || canonicalStableJson(retained.sourceIdentity, budget) !== canonicalStableJson(member.source, budget)) return { status: 'refused' };
      png = retained.png;
    } else if (input.registry?.has(member.memberId)) {
      sourceIsCurrent = input.registry.captureCurrentness(member.memberId);
      try { staged = await input.registry.stage(member.memberId, descriptor, { signal: input.signal, isCurrent: () => current() && sourceIsCurrent() }); }
      catch { return { status: await currentSelection(input.store, selection, current) ? 'source-required' : 'refused' }; }
      if (!sourceIsCurrent() || !await currentSelection(input.store, selection, current)) return { status: 'refused' };
      png = staged.pngBlob;
    } else if (input.original) {
      temporary = new CollectionSourceRegistry();
      await temporary.reattach({ memberId: member.memberId, ordinal: member.index, file: input.original }, descriptor, { signal: input.signal, isCurrent: current });
      if (!await currentSelection(input.store, selection, current)) return { status: 'refused' };
      staged = await temporary.stage(member.memberId, descriptor, { signal: input.signal, isCurrent: current });
      if (!await currentSelection(input.store, selection, current)) return { status: 'refused' };
      png = staged.pngBlob;
    } else return { status: 'source-required' };
    const proof = await checkCollectionSourcePng(png, member.source);
    if (!sourceIsCurrent() || !await currentSelection(input.store, selection, current)) return { status: 'refused' };
    const record: RequestRecord = { store: input.store, selection, signal: input.signal, hostIsCurrent: input.isCurrent, sourceIsCurrent, retainedSource: retained,
      name: item.name.slice(0, 240), held: proof.png, staged, consumed: false, revoked: false, removeAbortListener: () => {}, releaseSlot };
    if (!await validate(record)) return { status: 'refused' };
    const token = Object.freeze({}) as CollectionIndividualSourceRequest;
    const abort = () => revoke(record);
    input.signal.addEventListener('abort', abort, { once: true });
    record.removeAbortListener = () => input.signal.removeEventListener('abort', abort);
    requests.set(token, record); reservation.record = record; transferred = true;
    return Object.freeze({ status: 'ready', request: token });
  } catch { return { status: current() && input.original ? 'source-required' : 'refused' }; }
  finally { if (!transferred) { staged?.release(); releaseSlot(); } temporary?.clear(); }
}
/** Consumption precedes the first await; serialized or already consumed tokens never open another document. */
export async function consumeCollectionIndividualSourceRequest(request: CollectionIndividualSourceRequest, signal: AbortSignal): Promise<CollectionIndividualSourceLease | null> {
  const record = request && requests.get(request);
  if (!record || record.consumed || record.revoked) return null;
  record.consumed = true;
  const abort = () => revoke(record), previousCleanup = record.removeAbortListener;
  signal.addEventListener('abort', abort, { once: true });
  record.removeAbortListener = () => { previousCleanup(); signal.removeEventListener('abort', abort); };
  const current = () => !signal.aborted && synchronousCurrent(record);
  const validateCurrent = async () => current() && await validate(record) && current();
  if (!record.held || !await validateCurrent()) { revoke(record); return null; }
  return Object.freeze({ get pngBlob() { if (!record.held) throw new Error('Individual source released.'); return record.held; }, name: record.name,
    width: record.selection.descriptor.sourceIdentity.width, height: record.selection.descriptor.sourceIdentity.height,
    sourcePixelDigest: record.selection.descriptor.sourceIdentity.sourcePixelDigest, context: record.selection.context,
    isCurrent: current, validateCurrent, release: () => releaseBytes(record) });
}
export function releaseCollectionIndividualSourceRequest(request: CollectionIndividualSourceRequest): void {
  const record = request && requests.get(request);
  if (record) { revoke(record); requests.delete(request); }
}
