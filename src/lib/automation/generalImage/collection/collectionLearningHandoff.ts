import { runImageCollectionTransaction } from '@/lib/library/imageCollectionAccess';
import { collectionForgetKey, IMAGE_COLLECTION_ERASE_ID } from '@/lib/library/imageCollectionSchema';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { readDenseDataArray } from '@/lib/automation/core/exactData';
import { CollectionSourceRegistry, type CollectionCensusEntry, type CollectionSourceDescriptor } from './collectionSourceRegistry';
import { collectionEpoch } from './collectionStoredRecords';
import type { CollectionLearningDraftLifecycle, CollectionLearningSourceContext, CollectionLearningSourceRequest } from './collectionLearningTypes';

interface Lifecycle { readonly projectId: string; readonly incarnation: string; readonly forgetEpoch: string | null; readonly eraseEpoch: string | null }
interface RequestRecord {
  readonly lifecycle: CollectionLearningDraftLifecycle;
  readonly registry: CollectionSourceRegistry;
  readonly descriptor: CollectionSourceDescriptor;
  readonly draftGeneration: number;
  readonly name: string;
  readonly context: CollectionLearningSourceContext;
  readonly isCurrent: () => boolean;
  readonly sourceIsCurrent: () => boolean;
}
const lifecycles = new WeakMap<object, Lifecycle>();
const requests = new WeakMap<object, RequestRecord>();

/** Draft intake binds project existence and deletion fences without selecting a method or issuing a collection grant. */
export async function captureCollectionLearningDraftLifecycle(projectId: string): Promise<CollectionLearningDraftLifecycle | null> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(projectId)) return null;
  try {
    const lifecycle = await runImageCollectionTransaction(projectId, 'readonly', view => view.incarnation === null ? null : Object.freeze({ projectId, incarnation: view.incarnation, forgetEpoch: collectionEpoch(view.rows.headers, collectionForgetKey(projectId)), eraseEpoch: collectionEpoch(view.rows.headers, IMAGE_COLLECTION_ERASE_ID) }));
    if (!lifecycle) return null;
    const token = Object.freeze({}) as CollectionLearningDraftLifecycle;
    lifecycles.set(token, lifecycle);
    return token;
  } catch { return null; }
}
export async function isCollectionLearningDraftLifecycleCurrent(token: CollectionLearningDraftLifecycle): Promise<boolean> {
  const lifecycle = token && lifecycles.get(token);
  if (!lifecycle) return false;
  try {
    return await runImageCollectionTransaction(lifecycle.projectId, 'readonly', view => view.incarnation === lifecycle.incarnation && collectionEpoch(view.rows.headers, collectionForgetKey(lifecycle.projectId)) === lifecycle.forgetEpoch && collectionEpoch(view.rows.headers, IMAGE_COLLECTION_ERASE_ID) === lifecycle.eraseEpoch);
  } catch { return false; }
}

export async function issueCollectionLearningSourceRequest(input: Readonly<{
  lifecycle: CollectionLearningDraftLifecycle; registry: CollectionSourceRegistry; entry: CollectionCensusEntry;
  draftGeneration: number; goal: string; criteria: readonly string[]; isCurrent: () => boolean;
}>): Promise<CollectionLearningSourceRequest | null> {
  const lifecycle = input.lifecycle && lifecycles.get(input.lifecycle);
  const criteria = readDenseDataArray(input.criteria, GENERAL_IMAGE_LIMITS.maxRequirements);
  if (!lifecycle || !(input.registry instanceof CollectionSourceRegistry) || input.entry.status !== 'ready' || input.entry.descriptor.memberId !== input.entry.memberId || input.entry.descriptor.ordinal !== input.entry.ordinal || !input.registry.has(input.entry.memberId)
    || !Number.isSafeInteger(input.draftGeneration) || input.draftGeneration < 0 || !input.goal.trim() || input.goal.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters
    || !criteria?.length || criteria.some(text => typeof text !== 'string' || !text.trim() || text.length > GENERAL_IMAGE_LIMITS.maxRequirementCharacters) || !input.isCurrent()) return null;
  const sourceIsCurrent = input.registry.captureCurrentness(input.entry.memberId);
  const descriptor = Object.freeze({ ...input.entry.descriptor, sourceIdentity: Object.freeze({ ...input.entry.descriptor.sourceIdentity }) });
  const context = Object.freeze({ projectId: lifecycle.projectId, goal: input.goal, visualRequirements: Object.freeze(criteria.map((text, index) => Object.freeze({ id: `req-${index + 1}`, text: text as string }))) });
  const record: RequestRecord = Object.freeze({ lifecycle: input.lifecycle, registry: input.registry, descriptor, draftGeneration: input.draftGeneration, name: input.entry.name.slice(0, 240), context, isCurrent: input.isCurrent, sourceIsCurrent });
  if (!await isCollectionLearningDraftLifecycleCurrent(record.lifecycle) || !record.isCurrent() || !record.sourceIsCurrent()) return null;
  const token = Object.freeze({}) as CollectionLearningSourceRequest;
  requests.set(token, record);
  return token;
}

/** A handoff is consumed before staging; parsing or retaining its inert context cannot create another open. */
export function consumeCollectionLearningSourceRequest(token: CollectionLearningSourceRequest): Readonly<RequestRecord> | null {
  const record = token && requests.get(token);
  if (!record) return null;
  requests.delete(token);
  return record.isCurrent() && record.sourceIsCurrent() ? record : null;
}
