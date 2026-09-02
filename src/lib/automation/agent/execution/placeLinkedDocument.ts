import type { Document } from '@/model/Document';

/**
 * Closed, local-only authority for copying one already-known document into a
 * second document.  Despite its name this creates an embedded copy; it never
 * retains a file handle, filesystem path, or live link to the source.
 */
export const PLACE_LINKED_DOCUMENT_VERSION = 'place-linked-document-v1' as const;

export type PlaceLinkedDocumentSourceKind = 'open-tab' | 'local-library-snapshot';

export interface PlaceLinkedDocumentWitness {
  readonly document: Document;
  readonly documentId: string;
  readonly revision: number;
  /** Monotonic tab/session generation, maintained by the canvas host. */
  readonly generation: number;
}

export interface PlaceLinkedDocumentHistoryWitness {
  readonly documentId: string;
  readonly generationAfter: number;
  readonly generationBefore: number;
  readonly historyEntryId: string;
  readonly revisionAfter: number;
  readonly revisionBefore: number;
}

export interface HumanReviewedPlaceLinkedDocumentRequest {
  readonly source: Readonly<{
    readonly digest: string;
    readonly kind: PlaceLinkedDocumentSourceKind;
    /** Explicit review evidence created by the local UI, never provider input. */
    readonly reviewToken: string;
    readonly witness: PlaceLinkedDocumentWitness;
  }>;
  readonly target: PlaceLinkedDocumentWitness;
}

export interface PlaceLinkedDocumentProposalV1 {
  readonly sourceKind: PlaceLinkedDocumentSourceKind;
  readonly version: typeof PLACE_LINKED_DOCUMENT_VERSION;
}

export interface PlaceLinkedDocumentExecutionRequest {
  readonly sourceDigest: string;
  readonly sourceKind: PlaceLinkedDocumentSourceKind;
  readonly sourceReviewToken: string;
  readonly sourceWitness: PlaceLinkedDocumentWitness;
  readonly targetWitness: PlaceLinkedDocumentWitness;
}

export type PlaceLinkedDocumentExecutorResult =
  | Readonly<{ readonly publication: 'not-published'; readonly reason?: string }>
  | Readonly<{
      readonly history: PlaceLinkedDocumentHistoryWitness;
      readonly publication: 'published';
      /** The host must independently re-state the immutable source digest. */
      readonly sourceDigest: string;
      readonly targetAfter: PlaceLinkedDocumentWitness;
    }>;

export interface PlaceLinkedDocumentReceiptV1 {
  readonly embeddedCopy: true;
  readonly history: PlaceLinkedDocumentHistoryWitness;
  readonly sourceDigest: string;
  readonly target: Readonly<{
    readonly documentId: string;
    readonly generation: number;
    readonly revision: number;
  }>;
  readonly version: typeof PLACE_LINKED_DOCUMENT_VERSION;
}

export type PlaceLinkedDocumentResult =
  | Readonly<{ readonly code: 'published'; readonly receipt: PlaceLinkedDocumentReceiptV1 }>
  | Readonly<{ readonly code: 'capability-consumed' | 'same-document' | 'source-stale' | 'target-stale' }>
  /** A returned not-published proof is safe to retry only after a new review. */
  | Readonly<{ readonly code: 'pre-publication-failed'; readonly reason?: string; readonly retrySafe: true }>
  /** Do not replay after an exception or a contradictory post-publication witness. */
  | Readonly<{ readonly code: 'publication-uncertain' }>;

export interface PlaceLinkedDocumentCapability {
  readonly version: typeof PLACE_LINKED_DOCUMENT_VERSION;
}

const capabilityData = new WeakMap<PlaceLinkedDocumentCapability, HumanReviewedPlaceLinkedDocumentRequest>();
const issuedCapabilities = new WeakSet<PlaceLinkedDocumentCapability>();
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const SHA256 = /^[a-f0-9]{64}$/;

function safeId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID.test(value);
}

function validWitness(value: PlaceLinkedDocumentWitness): boolean {
  return value.document !== null
    && typeof value.document === 'object'
    && value.document.id === value.documentId
    && value.document.revision === value.revision
    && safeId(value.documentId)
    && Number.isSafeInteger(value.revision)
    && value.revision >= 0
    && Number.isSafeInteger(value.generation)
    && value.generation >= 0;
}

function matchesLive(expected: PlaceLinkedDocumentWitness, actual: PlaceLinkedDocumentWitness | null): boolean {
  return actual !== null
    && actual.document === expected.document
    && actual.documentId === expected.documentId
    && actual.revision === expected.revision
    && actual.generation === expected.generation
    && validWitness(actual);
}

function immutable<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value));
}

/**
 * Parse the deliberately tiny provider-visible DTO.  It can choose neither a
 * document nor a review token and, consequently, can never create authority.
 */
export function parsePlaceLinkedDocumentProposalV1(value: unknown): PlaceLinkedDocumentProposalV1 | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const keys = Object.keys(source);
  if (keys.length !== 2 || !keys.every((key) => key === 'version' || key === 'sourceKind')) return null;
  const version = Object.getOwnPropertyDescriptor(source, 'version')?.value;
  const sourceKind = Object.getOwnPropertyDescriptor(source, 'sourceKind')?.value;
  if (version !== PLACE_LINKED_DOCUMENT_VERSION || (sourceKind !== 'open-tab' && sourceKind !== 'local-library-snapshot')) return null;
  return immutable({ sourceKind, version });
}

/** Only a local human-review path may mint this one-use capability. */
export function issueHumanReviewedPlaceLinkedDocumentCapability(
  request: HumanReviewedPlaceLinkedDocumentRequest,
): PlaceLinkedDocumentCapability | null {
  if (!validWitness(request.source.witness) || !validWitness(request.target)) return null;
  if (request.source.witness.document === request.target.document || request.source.witness.documentId === request.target.documentId) return null;
  if ((request.source.kind !== 'open-tab' && request.source.kind !== 'local-library-snapshot')
    || !safeId(request.source.reviewToken)
    || !SHA256.test(request.source.digest)) return null;

  const capability = immutable({ version: PLACE_LINKED_DOCUMENT_VERSION }) as PlaceLinkedDocumentCapability;
  const frozenRequest = immutable({
    source: immutable({
      digest: request.source.digest,
      kind: request.source.kind,
      reviewToken: request.source.reviewToken,
      witness: request.source.witness,
    }),
    target: request.target,
  }) as HumanReviewedPlaceLinkedDocumentRequest;
  capabilityData.set(capability, frozenRequest);
  issuedCapabilities.add(capability);
  return capability;
}

function validPublishedResult(
  result: Extract<PlaceLinkedDocumentExecutorResult, { publication: 'published' }>,
  request: HumanReviewedPlaceLinkedDocumentRequest,
  targetLive: PlaceLinkedDocumentWitness,
): boolean {
  const target = request.target;
  const after = result.targetAfter;
  const history = result.history;
  return result.sourceDigest === request.source.digest
    && validWitness(after)
    && matchesLive(after, targetLive)
    && after.documentId === target.documentId
    && after.revision === target.revision + 1
    && after.generation === target.generation + 1
    && history.documentId === target.documentId
    && history.revisionBefore === target.revision
    && history.revisionAfter === after.revision
    && history.generationBefore === target.generation
    && history.generationAfter === after.generation
    && safeId(history.historyEntryId);
}

/**
 * Consume an approved local capability and invoke the canvas-owned executor.
 * A callback is never replayed: only its explicit `not-published` response is
 * retry-safe, and even then a caller must obtain a new human review token.
 */
export async function executePlaceLinkedDocument(
  capability: PlaceLinkedDocumentCapability,
  runtime: Readonly<{
    readonly readSource: () => PlaceLinkedDocumentWitness | null;
    readonly readTarget: () => PlaceLinkedDocumentWitness | null;
    readonly execute: (request: PlaceLinkedDocumentExecutionRequest) => Promise<PlaceLinkedDocumentExecutorResult>;
  }>,
): Promise<PlaceLinkedDocumentResult> {
  if (!issuedCapabilities.has(capability)) return immutable({ code: 'capability-consumed' });
  const request = capabilityData.get(capability);
  issuedCapabilities.delete(capability);
  capabilityData.delete(capability);
  if (!request) return immutable({ code: 'capability-consumed' });
  if (request.source.witness.document === request.target.document || request.source.witness.documentId === request.target.documentId) return immutable({ code: 'same-document' });
  if (!matchesLive(request.source.witness, runtime.readSource())) return immutable({ code: 'source-stale' });
  if (!matchesLive(request.target, runtime.readTarget())) return immutable({ code: 'target-stale' });

  let result: PlaceLinkedDocumentExecutorResult;
  try {
    result = await runtime.execute(immutable({
      sourceDigest: request.source.digest,
      sourceKind: request.source.kind,
      sourceReviewToken: request.source.reviewToken,
      sourceWitness: request.source.witness,
      targetWitness: request.target,
    }));
  } catch {
    return immutable({ code: 'publication-uncertain' });
  }
  if (result.publication === 'not-published') return immutable({ code: 'pre-publication-failed' as const, reason: result.reason, retrySafe: true as const });

  const targetAfter = runtime.readTarget();
  if (!targetAfter || !validPublishedResult(result, request, targetAfter)
    || !matchesLive(request.source.witness, runtime.readSource())) return immutable({ code: 'publication-uncertain' });
  return immutable({
    code: 'published',
    receipt: immutable({
      embeddedCopy: true,
      history: immutable({ ...result.history }),
      sourceDigest: request.source.digest,
      target: immutable({
        documentId: result.targetAfter.documentId,
        generation: result.targetAfter.generation,
        revision: result.targetAfter.revision,
      }),
      version: PLACE_LINKED_DOCUMENT_VERSION,
    }),
  });
}
