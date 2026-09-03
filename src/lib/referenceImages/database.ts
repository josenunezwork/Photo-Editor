import {
  MAX_GENERATED_REFERENCE_DIMENSION,
  MAX_GENERATED_REFERENCE_OBJECT_BYTES,
  MAX_GENERATED_REFERENCE_PIXELS,
  sha256Blob,
  validateEncodedImage,
  type EncodedImageCanonicalizer,
  type Sha256Options,
} from './encodedImage';
import {
  assertGeneratedReferenceCandidateDraft,
  assertGenerationReceiptPreparation,
  decodeGeneratedReferenceCandidate,
  decodeGeneratedReferenceObject,
  decodeGeneratedReferenceRequestBinding,
  decodeGenerationReceipt,
  isGenerationAttemptToken,
  isGenerationProviderRequestId,
  isGeneratedReferenceId,
  isGeneratedReferenceProjectId,
  isGeneratedReferenceSha256,
  type GeneratedReferenceCandidateDraft,
  type GeneratedReferenceCandidateRecord,
  type GeneratedReferenceMime,
  type GeneratedReferenceObjectRecord,
  type GeneratedReferenceRequestBinding,
  type GenerationReceiptPreparation,
  type GenerationFailureCode,
  type GenerationReceiptRecord,
  type GenerationReceiptRecordV2,
  type GenerationReceiptTransition,
} from './types';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Repository Configuration and Contracts — Schema, limits, public records, and corruption errors define the isolated database.
//   2. Integrity and Transition Helpers       — Decoders, canonicalization, object consistency, and receipt transitions share invariants.
//   3. Generated Reference Repository         — Receipt dispatch, staging, retrieval, deletion, and GC share one transactional owner.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Repository Configuration and Contracts ─────────────────────────────────

export const GENERATED_REFERENCES_DB_NAME = 'gimpshop-generated-references';
/*
 * v2 is an additive IndexedDB upgrade: object/candidate records remain v1 and
 * legacy receipt rows are not rewritten. A rollback binary that requests DB
 * v1 will receive IndexedDB VersionError instead of misreading v2 lineage; the
 * isolated generated-reference database can be removed without affecting the
 * Library/editor databases if an operator intentionally rolls back.
 */
export const GENERATED_REFERENCES_DB_VERSION = 2;
export const GENERATED_REFERENCE_OBJECTS_STORE = 'objects';
export const GENERATED_REFERENCE_CANDIDATES_STORE = 'candidates';
export const GENERATION_RECEIPTS_STORE = 'receipts';

export const GENERATED_REFERENCE_MAX_UNKEPT_CANDIDATES = 32;
export const GENERATED_REFERENCE_MAX_STORED_BYTES = 256 * 1024 * 1024;
export const GENERATION_RECEIPT_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;
export const GENERATION_RECEIPT_MAX_RESOLVED = 100;
export const GENERATION_RECEIPT_MAX_LINEAGE_DEPTH = 16;

const DEFAULT_OPEN_TIMEOUT_MS = 8_000;

export interface GeneratedReferenceRepositoryOptions extends Sha256Options {
  databaseName?: string;
  indexedDb?: IDBFactory;
  openTimeoutMs?: number;
  now?: () => number;
  canonicalizer?: EncodedImageCanonicalizer;
  /** Test seam for blocked/error/timeout behavior. */
  openDatabase?: (name: string, version: number) => IDBOpenDBRequest;
  /** Test seam for deterministic quota failures before a stage transaction. */
  beforeStageAttempt?: (attempt: 1 | 2) => void | Promise<void>;
  /** Test seam for read-vs-delete scheduling after an IndexedDB snapshot closes. */
  afterCandidateReadSnapshot?: () => void | Promise<void>;
  /** Lower-only test seam for exercising byte-pressure GC without huge blobs. */
  gcMaxStoredBytesForTests?: number;
  /** Deterministic dispatch-fence seam; production uses 256 random bits. */
  attemptTokenFactory?: () => string;
}

export interface StageGeneratedReferenceInput {
  receiptId: string;
  attemptToken: string;
  providerRequestId?: string;
  blob: Blob;
  mime: GeneratedReferenceMime;
  candidate: GeneratedReferenceCandidateDraft;
}

export type GenerationDispatchClaimResult =
  | {
      status: 'claimed';
      receipt: GenerationReceiptRecord;
      attemptToken: string;
    }
  | {
      status: 'ineligible';
      receipt: GenerationReceiptRecord;
    };

export interface StagedGeneratedReference {
  object: GeneratedReferenceObjectRecord;
  candidate: GeneratedReferenceCandidateRecord;
  receipt: GenerationReceiptRecord;
  deduplicatedObject: boolean;
}

export interface GeneratedReferenceGcResult {
  expiredCandidates: number;
  lruCandidates: number;
  deletedObjects: number;
  staleReceiptsMarkedUncertain: number;
  prunedReceipts: number;
}

interface TransactionContext {
  store: (name: string) => IDBObjectStore;
}

interface VerifiedGcSnapshot {
  objects: Map<string, GeneratedReferenceObjectRecord>;
  candidates: Map<string, GeneratedReferenceCandidateRecord>;
  receipts: Map<string, GenerationReceiptRecord>;
}

export class GeneratedReferenceCorruptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeneratedReferenceCorruptionError';
  }
}

// ── 2. Integrity and Transition Helpers ───────────────────────────────────────

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Generated-reference database request failed.'));
  });
}

function isQuotaExceededError(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'name' in error
    && (error as { name: unknown }).name === 'QuotaExceededError';
}

function bumpedTimestamp(current: number, now: number): number {
  return Math.max(current + 1, now);
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function objectLimits() {
  return {
    maxByteLength: MAX_GENERATED_REFERENCE_OBJECT_BYTES,
    maxDimension: MAX_GENERATED_REFERENCE_DIMENSION,
    maxPixels: MAX_GENERATED_REFERENCE_PIXELS,
  };
}

function decodeObjectOrThrow(value: unknown): GeneratedReferenceObjectRecord {
  const decoded = decodeGeneratedReferenceObject(value, objectLimits());
  if (!decoded) throw new GeneratedReferenceCorruptionError('Generated-reference object record is corrupt.');
  return decoded;
}

function decodeCandidateOrThrow(value: unknown): GeneratedReferenceCandidateRecord {
  const decoded = decodeGeneratedReferenceCandidate(value);
  if (!decoded) throw new GeneratedReferenceCorruptionError('Generated-reference candidate record is corrupt.');
  return decoded;
}

function decodeReceiptOrThrow(value: unknown): GenerationReceiptRecord {
  const decoded = decodeGenerationReceipt(value);
  if (!decoded) throw new GeneratedReferenceCorruptionError('Generation receipt record is corrupt.');
  return decoded;
}

function objectsAreConsistent(
  existing: GeneratedReferenceObjectRecord,
  next: GeneratedReferenceObjectRecord,
): boolean {
  return existing.sha256 === next.sha256
    && existing.byteLength === next.byteLength
    && existing.mime === next.mime
    && existing.width === next.width
    && existing.height === next.height;
}

function isResolvedReceipt(receipt: GenerationReceiptRecord): boolean {
  return [
    'succeeded',
    'failed-before-dispatch',
    'failed-before-provider',
    'failed-response',
    'cancelled-before-dispatch',
  ].includes(receipt.state);
}

function assertTransitionShape(transition: GenerationReceiptTransition): void {
  const expected = transition.state === 'failed-before-dispatch'
      ? ['state', 'failureCode']
      : transition.state === 'failed-before-provider'
        ? ['state', 'failureCode']
        : transition.state === 'failed-response'
          ? ['state', 'failureCode']
          : transition.state === 'uncertain'
            ? ['state']
            : transition.state === 'cancelled-before-dispatch'
              ? ['state']
              : [];
  const actual = Object.keys(transition);
  if (expected.length === 0
    || actual.some((key) => !expected.includes(key))
    || !actual.includes('state')
    || (transition.state === 'failed-before-dispatch' && !actual.includes('failureCode'))
    || (transition.state === 'failed-before-provider' && !actual.includes('failureCode'))
    || (transition.state === 'failed-response' && !actual.includes('failureCode'))) {
    throw new Error('Generation receipt transition contains unknown or missing fields.');
  }
}

// ── 3. Generated Reference Repository ─────────────────────────────────────────

export class GeneratedReferenceRepository {
  private readonly options: GeneratedReferenceRepositoryOptions;
  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(options: GeneratedReferenceRepositoryOptions = {}) {
    this.options = options;
  }

  private get now(): number {
    return (this.options.now ?? Date.now)();
  }

  private get maxStoredBytes(): number {
    const testLimit = this.options.gcMaxStoredBytesForTests;
    if (testLimit === undefined) return GENERATED_REFERENCE_MAX_STORED_BYTES;
    if (!Number.isSafeInteger(testLimit) || testLimit < 0) {
      throw new Error('Generated-reference test GC byte limit must be a non-negative safe integer.');
    }
    return Math.min(testLimit, GENERATED_REFERENCE_MAX_STORED_BYTES);
  }

  private createAttemptToken(): string {
    const token = this.options.attemptTokenFactory?.() ?? (() => {
      if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') {
        throw new Error('Secure randomness is unavailable; dispatch cannot be claimed.');
      }
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    })();
    if (!isGenerationAttemptToken(token)) {
      throw new Error('Dispatch attempt token does not meet the high-entropy token contract.');
    }
    return token;
  }

  private createReceiptId(): string {
    return `receipt-${this.createAttemptToken()}`;
  }

  private async fingerprintBinding(
    binding: GeneratedReferenceRequestBinding,
  ): Promise<string> {
    const canonical = decodeGeneratedReferenceRequestBinding(binding);
    if (!canonical) throw new Error('Generation request binding is invalid or forbidden.');
    return sha256Blob(
      new Blob([canonicalJson(canonical)], { type: 'application/json' }),
      { subtle: this.options.subtle },
    );
  }

  private async assertReceiptFingerprint(receipt: GenerationReceiptRecord): Promise<void> {
    const actual = await this.fingerprintBinding(receipt.binding);
    if (actual !== receipt.requestFingerprint) {
      throw new GeneratedReferenceCorruptionError(
        'Generation receipt fingerprint does not match its exact request binding.',
      );
    }
  }

  private async assertCandidateFingerprint(
    candidate: GeneratedReferenceCandidateRecord | GeneratedReferenceCandidateDraft,
  ): Promise<void> {
    const actual = await this.fingerprintBinding(candidate.provenance.binding);
    if (actual !== candidate.provenance.requestFingerprint) {
      throw new GeneratedReferenceCorruptionError(
        'Generated-reference provenance fingerprint does not match its exact request binding.',
      );
    }
  }

  private assertSameReceiptBinding(
    current: GenerationReceiptRecord,
    verified: GenerationReceiptRecord,
  ): void {
    const immutable = (receipt: GenerationReceiptRecord) => ({
      schemaVersion: receipt.schemaVersion,
      id: receipt.id,
      idempotencyKey: receipt.idempotencyKey,
      candidateId: receipt.candidateId,
      ...(receipt.schemaVersion === 2 ? {
        projectId: receipt.projectId,
        predecessorReceiptId: receipt.predecessorReceiptId,
      } : {}),
      binding: receipt.binding,
      requestFingerprint: receipt.requestFingerprint,
      createdAt: receipt.createdAt,
    });
    if (canonicalJson(immutable(current)) !== canonicalJson(immutable(verified))) {
      throw new GeneratedReferenceCorruptionError(
        'Generation receipt immutable contract changed after integrity verification.',
      );
    }
  }

  private assertSameCandidateBinding(
    current: GeneratedReferenceCandidateRecord,
    verified: GeneratedReferenceCandidateRecord,
  ): void {
    const immutable = (candidate: GeneratedReferenceCandidateRecord) => ({
      schemaVersion: candidate.schemaVersion,
      id: candidate.id,
      assetSha256: candidate.assetSha256,
      projectId: candidate.projectId,
      displayName: candidate.displayName,
      createdAt: candidate.createdAt,
      provenance: candidate.provenance,
    });
    if (canonicalJson(immutable(current)) !== canonicalJson(immutable(verified))) {
      throw new GeneratedReferenceCorruptionError(
        'Generated-reference immutable contract changed after integrity verification.',
      );
    }
  }

  private assertCandidateReceiptCorrelation(
    candidate: GeneratedReferenceCandidateRecord | GeneratedReferenceCandidateDraft,
    receipt: GenerationReceiptRecord,
    assetSha256?: string,
  ): void {
    if (candidate.provenance.receiptId !== receipt.id
      || candidate.provenance.requestFingerprint !== receipt.requestFingerprint
      || candidate.provenance.providerRequestId !== receipt.providerRequestId
      || canonicalJson(candidate.provenance.binding) !== canonicalJson(receipt.binding)
      || (receipt.schemaVersion === 2 && candidate.projectId !== receipt.projectId)
      || (assetSha256 !== undefined && (
        receipt.state !== 'succeeded' || receipt.assetSha256 !== assetSha256
      ))) {
      throw new GeneratedReferenceCorruptionError(
        'Generated-reference provenance does not match its authoritative receipt.',
      );
    }
  }

  private async verifiedReceiptById(
    id: string,
  ): Promise<GenerationReceiptRecord | null> {
    const raw = await this.transact(GENERATION_RECEIPTS_STORE, 'readonly', ({ store }) =>
      requestResult(store(GENERATION_RECEIPTS_STORE).get(id)));
    if (raw === undefined) return null;
    const receipt = decodeReceiptOrThrow(raw);
    await this.assertReceiptFingerprint(receipt);
    return receipt;
  }

  private async requireVerifiedReceipt(id: string): Promise<GenerationReceiptRecord> {
    const receipt = await this.verifiedReceiptById(id);
    if (!receipt) throw new Error('Generation receipt does not exist.');
    return receipt;
  }

  private async verifiedCandidateById(
    id: string,
  ): Promise<GeneratedReferenceCandidateRecord | null> {
    const snapshot = await this.transact(
      [GENERATED_REFERENCE_CANDIDATES_STORE, GENERATION_RECEIPTS_STORE],
      'readonly',
      async ({ store }) => {
        const raw = await requestResult(store(GENERATED_REFERENCE_CANDIDATES_STORE).get(id));
        if (raw === undefined) return null;
        const candidate = decodeCandidateOrThrow(raw);
        const rawReceipt = await requestResult(
          store(GENERATION_RECEIPTS_STORE).get(candidate.provenance.receiptId),
        );
        if (rawReceipt === undefined) {
          throw new GeneratedReferenceCorruptionError(
            'Generated-reference provenance points to a missing receipt.',
          );
        }
        return { candidate, receipt: decodeReceiptOrThrow(rawReceipt) };
      },
    );
    if (!snapshot) return null;
    const { candidate, receipt } = snapshot;
    await this.assertCandidateFingerprint(candidate);
    await this.assertReceiptFingerprint(receipt);
    this.assertCandidateReceiptCorrelation(candidate, receipt, candidate.assetSha256);
    return candidate;
  }

  private enqueueMutation<T>(work: () => Promise<T>): Promise<T> {
    const result = this.mutationQueue.then(work, work);
    this.mutationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const factory = this.options.indexedDb ?? globalThis.indexedDB;
      if (!this.options.openDatabase && !factory) {
        reject(new Error('IndexedDB is unavailable; generated references cannot be persisted.'));
        return;
      }
      const open = this.options.openDatabase
        ?? ((name: string, version: number) => factory.open(name, version));
      const request = open(
        this.options.databaseName ?? GENERATED_REFERENCES_DB_NAME,
        GENERATED_REFERENCES_DB_VERSION,
      );
      let settled = false;
      const finish = (): void => {
        settled = true;
        clearTimeout(timeout);
      };
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(GENERATED_REFERENCE_OBJECTS_STORE)) {
          db.createObjectStore(GENERATED_REFERENCE_OBJECTS_STORE, { keyPath: 'sha256' });
        }
        if (!db.objectStoreNames.contains(GENERATED_REFERENCE_CANDIDATES_STORE)) {
          const candidates = db.createObjectStore(
            GENERATED_REFERENCE_CANDIDATES_STORE,
            { keyPath: 'id' },
          );
          candidates.createIndex('assetSha256', 'assetSha256');
          candidates.createIndex('projectId', 'projectId');
          candidates.createIndex('expiresAt', 'expiresAt');
          candidates.createIndex('lastAccessedAt', 'lastAccessedAt');
        }
        let receipts: IDBObjectStore;
        if (!db.objectStoreNames.contains(GENERATION_RECEIPTS_STORE)) {
          receipts = db.createObjectStore(GENERATION_RECEIPTS_STORE, { keyPath: 'id' });
          receipts.createIndex('state', 'state');
          receipts.createIndex('createdAt', 'createdAt');
          receipts.createIndex('uncertainAfter', 'uncertainAfter');
          receipts.createIndex('idempotencyKey', 'idempotencyKey', { unique: true });
          receipts.createIndex(
            'providerRequest',
            ['binding.provider', 'providerRequestId'],
            { unique: true },
          );
        } else {
          receipts = request.transaction!.objectStore(GENERATION_RECEIPTS_STORE);
        }
        if (!receipts.indexNames.contains('projectId')) {
          receipts.createIndex('projectId', 'projectId');
        }
        if (!receipts.indexNames.contains('predecessorReceiptId')) {
          receipts.createIndex(
            'predecessorReceiptId',
            'predecessorReceiptId',
            { unique: true },
          );
        }
        if (!receipts.indexNames.contains('attemptToken')) {
          receipts.createIndex('attemptToken', 'attemptToken', { unique: true });
        }
      };
      request.onsuccess = () => {
        if (settled) {
          request.result.close();
          return;
        }
        finish();
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => {
        if (settled) return;
        finish();
        reject(request.error ?? new Error('Failed to open generated-reference database.'));
      };
      request.onblocked = () => {
        if (settled) return;
        finish();
        reject(new Error('Generated-reference database upgrade is blocked by another connection.'));
      };
      const timeout = setTimeout(() => {
        if (settled) return;
        finish();
        reject(new Error('Timed out opening generated-reference database.'));
      }, this.options.openTimeoutMs ?? DEFAULT_OPEN_TIMEOUT_MS);
    });
  }

  private async transact<T>(
    stores: string | string[],
    mode: IDBTransactionMode,
    work: (context: TransactionContext) => Promise<T>,
  ): Promise<T> {
    const db = await this.open();
    const tx = db.transaction(stores, mode);
    const completion = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Generated-reference transaction aborted.'));
      tx.onerror = () => reject(tx.error ?? new Error('Generated-reference transaction failed.'));
    });
    try {
      const result = await work({ store: (name) => tx.objectStore(name) });
      await completion;
      return result;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // The failing request may already have aborted the transaction.
      }
      void completion.catch(() => undefined);
      throw error;
    } finally {
      db.close();
    }
  }

  async initialize(): Promise<void> {
    const db = await this.open();
    db.close();
  }

  async prepareReceipt(
    preparation: GenerationReceiptPreparation,
  ): Promise<GenerationReceiptRecord> {
    const valid = assertGenerationReceiptPreparation(preparation);
    const requestFingerprint = await this.fingerprintBinding(valid.binding);
    const existingBefore = await this.transact(
      GENERATION_RECEIPTS_STORE,
      'readonly',
      ({ store }) => requestResult(
        store(GENERATION_RECEIPTS_STORE).index('idempotencyKey').get(valid.idempotencyKey),
      ),
    );
    const verifiedExisting = existingBefore === undefined
      ? null
      : decodeReceiptOrThrow(existingBefore);
    if (verifiedExisting) await this.assertReceiptFingerprint(verifiedExisting);
    return this.enqueueMutation(async () => {
      return this.transact(GENERATION_RECEIPTS_STORE, 'readwrite', async ({ store }) => {
        const receipts = store(GENERATION_RECEIPTS_STORE);
        const existingRaw = await requestResult(
          receipts.index('idempotencyKey').get(valid.idempotencyKey),
        );
        if (existingRaw !== undefined) {
          const existing = decodeReceiptOrThrow(existingRaw);
          if (verifiedExisting) this.assertSameReceiptBinding(existing, verifiedExisting);
          const sameBinding = canonicalJson(existing.binding) === canonicalJson(valid.binding);
          const sameProject = existing.schemaVersion === 2
            && existing.projectId === valid.projectId;
          if (sameBinding && existing.requestFingerprint !== requestFingerprint) {
            throw new GeneratedReferenceCorruptionError(
              'Generation receipt fingerprint does not match its exact request binding.',
            );
          }
          if (!sameBinding || !sameProject) {
            throw new Error(
              'Generation idempotency key is already bound to a different exact request or project.',
            );
          }
          return existing;
        }
        const now = this.now;
        const receipt: GenerationReceiptRecord = {
          schemaVersion: 2,
          id: valid.id ?? this.createReceiptId(),
          idempotencyKey: valid.idempotencyKey,
          candidateId: valid.candidateId,
          projectId: valid.projectId,
          predecessorReceiptId: null,
          binding: valid.binding,
          requestFingerprint,
          state: 'prepared',
          createdAt: now,
          updatedAt: now,
          dispatchedAt: null,
          uncertainAfter: null,
          attemptToken: null,
          providerRequestId: null,
          failureCode: null,
          assetSha256: null,
        };
        if (!decodeGenerationReceipt(receipt)) {
          throw new Error('Refusing to persist an invalid generation receipt.');
        }
        await requestResult(store(GENERATION_RECEIPTS_STORE).add(receipt));
        return receipt;
      });
    });
  }

  /**
   * Creates one explicitly acknowledged successor for a terminal-uncertain
   * attempt. The predecessor is never mutated or reopened. The unique
   * `predecessorReceiptId` index is the cross-tab/cross-instance duplicate
   * fence; the bounded ancestry walk rejects cycles, missing ancestors,
   * cross-project links, and request drift.
   */
  async prepareLinkedRetry(
    uncertainReceiptId: string,
    explicitUserAcknowledgement: true,
  ): Promise<GenerationReceiptRecordV2> {
    if (!isGeneratedReferenceId(uncertainReceiptId)) {
      throw new Error('Generation receipt id is invalid.');
    }
    if (explicitUserAcknowledgement !== true) {
      throw new Error('A linked retry requires explicit user acknowledgement.');
    }
    const verifiedPredecessor = await this.requireVerifiedReceipt(uncertainReceiptId);
    if (verifiedPredecessor.schemaVersion !== 2
      || verifiedPredecessor.state !== 'uncertain') {
      throw new Error('Only a current terminal-uncertain receipt may have a linked retry.');
    }
    const lineageToken = this.createAttemptToken();
    const receiptId = `receipt-retry-${lineageToken}`;
    const candidateId = `candidate-retry-${lineageToken}`;
    const idempotencyKey = `retry-${lineageToken}`;
    const requestFingerprint = await this.fingerprintBinding(verifiedPredecessor.binding);

    return this.enqueueMutation(() =>
      this.transact(GENERATION_RECEIPTS_STORE, 'readwrite', async ({ store }) => {
        const receipts = store(GENERATION_RECEIPTS_STORE);
        const rawPredecessor = await requestResult(receipts.get(uncertainReceiptId));
        if (rawPredecessor === undefined) {
          throw new Error('Generation receipt does not exist.');
        }
        const predecessor = decodeReceiptOrThrow(rawPredecessor);
        this.assertSameReceiptBinding(predecessor, verifiedPredecessor);
        if (predecessor.schemaVersion !== 2 || predecessor.state !== 'uncertain') {
          throw new Error('Only a current terminal-uncertain receipt may have a linked retry.');
        }
        const existingSuccessor = await requestResult(
          receipts.index('predecessorReceiptId').get(predecessor.id),
        );
        if (existingSuccessor !== undefined) {
          throw new Error('This uncertain receipt already has a linked retry.');
        }

        const seen = new Set<string>();
        let cursor: GenerationReceiptRecordV2 | null = predecessor;
        let depth = 0;
        while (cursor !== null) {
          if (seen.has(cursor.id)) {
            throw new GeneratedReferenceCorruptionError(
              'Generation receipt retry lineage contains a cycle.',
            );
          }
          seen.add(cursor.id);
          depth += 1;
          if (depth >= GENERATION_RECEIPT_MAX_LINEAGE_DEPTH) {
            throw new Error('Generation receipt retry lineage is too deep.');
          }
          if (cursor.projectId !== predecessor.projectId
            || cursor.requestFingerprint !== predecessor.requestFingerprint
            || canonicalJson(cursor.binding) !== canonicalJson(predecessor.binding)) {
            throw new GeneratedReferenceCorruptionError(
              'Generation receipt retry lineage crosses a project or exact request boundary.',
            );
          }
          if (cursor.predecessorReceiptId === null) break;
          const rawAncestor = await requestResult(
            receipts.get(cursor.predecessorReceiptId),
          );
          if (rawAncestor === undefined) {
            throw new GeneratedReferenceCorruptionError(
              'Generation receipt retry lineage points to a missing predecessor.',
            );
          }
          const ancestor = decodeReceiptOrThrow(rawAncestor);
          if (ancestor.schemaVersion !== 2 || ancestor.state !== 'uncertain') {
            throw new GeneratedReferenceCorruptionError(
              'Generation receipt retry lineage must attach to a terminal-uncertain v2 receipt.',
            );
          }
          cursor = ancestor;
        }

        const now = this.now;
        const retry: GenerationReceiptRecordV2 = {
          schemaVersion: 2,
          id: receiptId,
          idempotencyKey,
          candidateId,
          projectId: predecessor.projectId,
          predecessorReceiptId: predecessor.id,
          binding: predecessor.binding,
          requestFingerprint,
          state: 'prepared',
          createdAt: now,
          updatedAt: now,
          dispatchedAt: null,
          uncertainAfter: null,
          attemptToken: null,
          providerRequestId: null,
          failureCode: null,
          assetSha256: null,
        };
        if (!decodeGenerationReceipt(retry)) {
          throw new Error('Refusing to persist an invalid linked generation retry.');
        }
        await requestResult(receipts.add(retry));
        return retry;
      }));
  }

  /**
   * Recovery query for actionable or externally unresolved attempts. A linked
   * predecessor remains `uncertain` and therefore remains visible as an audit
   * boundary; callers can inspect `predecessorReceiptId` to render the chain.
   * Legacy v1 receipts are intentionally absent because they carry no
   * trustworthy project id.
   */
  async listProjectOutstandingReceipts(
    projectId: string,
  ): Promise<GenerationReceiptRecordV2[]> {
    if (!isGeneratedReferenceProjectId(projectId)) {
      throw new Error('Generated-reference project id is invalid.');
    }
    const receipts = await this.transact(
      GENERATION_RECEIPTS_STORE,
      'readonly',
      async ({ store }) => {
        const receiptStore = store(GENERATION_RECEIPTS_STORE);
        const rawReceipts = await requestResult(
          receiptStore.index('projectId').getAll(projectId),
        );
        const projectReceipts = rawReceipts.map((raw) => {
          const receipt = decodeReceiptOrThrow(raw);
          if (receipt.schemaVersion !== 2 || receipt.projectId !== projectId) {
            throw new GeneratedReferenceCorruptionError(
              'Project receipt index returned an invalid lineage record.',
            );
          }
          return receipt;
        });
        for (const receipt of projectReceipts) {
          const seen = new Set<string>([receipt.id]);
          let predecessorId = receipt.predecessorReceiptId;
          let depth = 1;
          while (predecessorId !== null) {
            depth += 1;
            if (depth > GENERATION_RECEIPT_MAX_LINEAGE_DEPTH
              || seen.has(predecessorId)) {
              throw new GeneratedReferenceCorruptionError(
                'Project receipt recovery found unsafe retry lineage.',
              );
            }
            seen.add(predecessorId);
            const rawPredecessor = await requestResult(receiptStore.get(predecessorId));
            if (rawPredecessor === undefined) {
              throw new GeneratedReferenceCorruptionError(
                'Project receipt recovery found a missing retry predecessor.',
              );
            }
            const predecessor = decodeReceiptOrThrow(rawPredecessor);
            if (predecessor.schemaVersion !== 2
              || predecessor.state !== 'uncertain'
              || predecessor.projectId !== receipt.projectId
              || predecessor.requestFingerprint !== receipt.requestFingerprint
              || canonicalJson(predecessor.binding) !== canonicalJson(receipt.binding)) {
              throw new GeneratedReferenceCorruptionError(
                'Project receipt recovery found cross-boundary retry lineage.',
              );
            }
            predecessorId = predecessor.predecessorReceiptId;
          }
        }
        return projectReceipts;
      },
    );
    const outstanding = receipts.filter((receipt) => [
      'prepared',
      'dispatching',
      'uncertain',
    ].includes(receipt.state));
    for (const receipt of outstanding) await this.assertReceiptFingerprint(receipt);
    return outstanding.sort((left, right) =>
      left.createdAt - right.createdAt || left.id.localeCompare(right.id));
  }

  async getReceipt(id: string): Promise<GenerationReceiptRecord | null> {
    if (!isGeneratedReferenceId(id)) throw new Error('Generation receipt id is invalid.');
    return this.verifiedReceiptById(id);
  }

  async transitionReceipt(
    id: string,
    transition: GenerationReceiptTransition,
    attemptToken?: string,
  ): Promise<GenerationReceiptRecord> {
    if (!isGeneratedReferenceId(id)) throw new Error('Generation receipt id is invalid.');
    assertTransitionShape(transition);
    const verified = await this.requireVerifiedReceipt(id);
    return this.enqueueMutation(() =>
      this.transact(GENERATION_RECEIPTS_STORE, 'readwrite', async ({ store }) => {
        const receipts = store(GENERATION_RECEIPTS_STORE);
        const raw = await requestResult(receipts.get(id));
        if (raw === undefined) throw new Error('Generation receipt does not exist.');
        const current = decodeReceiptOrThrow(raw);
        this.assertSameReceiptBinding(current, verified);
        const now = bumpedTimestamp(current.updatedAt, this.now);
        let next: GenerationReceiptRecord | null = null;

        if (current.state === 'prepared'
          && transition.state === 'failed-before-dispatch') {
          if (attemptToken !== undefined) {
            throw new Error('Pre-dispatch receipt transitions do not accept an attempt token.');
          }
          next = {
            ...current,
            state: 'failed-before-dispatch',
            updatedAt: now,
            failureCode: transition.failureCode,
          };
        } else if (current.state === 'prepared'
          && transition.state === 'cancelled-before-dispatch') {
          if (attemptToken !== undefined) {
            throw new Error('Pre-dispatch receipt transitions do not accept an attempt token.');
          }
          next = { ...current, state: 'cancelled-before-dispatch', updatedAt: now };
        } else if (current.state === 'dispatching' && transition.state === 'failed-response') {
          if (!isGenerationAttemptToken(attemptToken)
            || current.attemptToken !== attemptToken) {
            throw new Error('Generation receipt attempt token does not own this dispatch.');
          }
          next = {
            ...current,
            state: 'failed-response',
            updatedAt: now,
            uncertainAfter: null,
            failureCode: transition.failureCode,
          };
        } else if (current.schemaVersion === 2
          && current.state === 'dispatching'
          && transition.state === 'failed-before-provider') {
          if (!isGenerationAttemptToken(attemptToken)
            || current.attemptToken !== attemptToken) {
            throw new Error('Generation receipt attempt token does not own this dispatch.');
          }
          if (current.providerRequestId !== null) {
            throw new Error(
              'A receipt correlated to a provider request cannot be marked failed before provider.',
            );
          }
          next = {
            ...current,
            state: 'failed-before-provider',
            updatedAt: now,
            uncertainAfter: null,
            failureCode: transition.failureCode,
          };
        } else if (current.state === 'dispatching' && transition.state === 'uncertain') {
          if (!isGenerationAttemptToken(attemptToken)
            || current.attemptToken !== attemptToken) {
            throw new Error('Generation receipt attempt token does not own this dispatch.');
          }
          next = {
            ...current,
            state: 'uncertain',
            updatedAt: now,
          };
        }

        if (!next || !decodeGenerationReceipt(next)) {
          throw new Error(
            `Illegal generation receipt transition from ${current.state} to ${transition.state}.`,
          );
        }
        await requestResult(receipts.put(next));
        return next;
      }));
  }

  async markFailedBeforeProvider(
    id: string,
    attemptToken: string,
    failureCode: Extract<
      GenerationFailureCode,
      'invalid-request' | 'dispatch-unavailable'
    >,
  ): Promise<GenerationReceiptRecord> {
    return this.transitionReceipt(id, {
      state: 'failed-before-provider',
      failureCode,
    }, attemptToken);
  }

  async cancelBeforeDispatch(id: string): Promise<GenerationReceiptRecord> {
    return this.transitionReceipt(id, { state: 'cancelled-before-dispatch' });
  }

  async markResponseFailure(
    id: string,
    attemptToken: string,
    failureCode: Exclude<
      GenerationFailureCode,
      'dispatch-unavailable'
    >,
  ): Promise<GenerationReceiptRecord> {
    return this.transitionReceipt(id, {
      state: 'failed-response',
      failureCode,
    }, attemptToken);
  }

  /**
   * Atomically claims the one permitted external attempt. `uncertain` is
   * terminal in this foundation: there is deliberately no retry/recovery API,
   * because replaying an unconfirmed provider call could duplicate output or
   * spend. A future retry requires an explicit user-authorized linked-receipt
   * design rather than reopening this receipt.
   */
  async claimDispatch(
    id: string,
    uncertainAfter: number,
  ): Promise<GenerationDispatchClaimResult> {
    if (!isGeneratedReferenceId(id)) throw new Error('Generation receipt id is invalid.');
    if (!Number.isSafeInteger(uncertainAfter) || uncertainAfter < 0) {
      throw new Error('Generation dispatch uncertainty deadline is invalid.');
    }
    const attemptToken = this.createAttemptToken();
    const verified = await this.requireVerifiedReceipt(id);
    return this.enqueueMutation(() =>
      this.transact(GENERATION_RECEIPTS_STORE, 'readwrite', async ({ store }) => {
        const receipts = store(GENERATION_RECEIPTS_STORE);
        const raw = await requestResult(receipts.get(id));
        if (raw === undefined) throw new Error('Generation receipt does not exist.');
        const current = decodeReceiptOrThrow(raw);
        this.assertSameReceiptBinding(current, verified);
        if (current.state !== 'prepared') return { status: 'ineligible', receipt: current };
        const dispatchedAt = bumpedTimestamp(current.updatedAt, this.now);
        if (uncertainAfter < dispatchedAt) {
          throw new Error('Generation dispatch deadline must not precede dispatch.');
        }
        const claimed: GenerationReceiptRecord = {
          ...current,
          state: 'dispatching',
          updatedAt: dispatchedAt,
          dispatchedAt,
          uncertainAfter,
          attemptToken,
        };
        if (!decodeGenerationReceipt(claimed)) {
          throw new Error('Claimed generation receipt failed its storage codec.');
        }
        await requestResult(receipts.put(claimed));
        return { status: 'claimed', receipt: claimed, attemptToken };
      }));
  }

  async recordProviderRequestId(
    id: string,
    attemptToken: string,
    providerRequestId: string,
  ): Promise<GenerationReceiptRecord> {
    if (!isGeneratedReferenceId(id)
      || !isGenerationAttemptToken(attemptToken)
      || !isGenerationProviderRequestId(providerRequestId)) {
      throw new Error('Provider request correlation is invalid.');
    }
    const verified = await this.requireVerifiedReceipt(id);
    return this.enqueueMutation(() =>
      this.transact(GENERATION_RECEIPTS_STORE, 'readwrite', async ({ store }) => {
        const receipts = store(GENERATION_RECEIPTS_STORE);
        const raw = await requestResult(receipts.get(id));
        if (raw === undefined) throw new Error('Generation receipt does not exist.');
        const current = decodeReceiptOrThrow(raw);
        this.assertSameReceiptBinding(current, verified);
        if (current.state !== 'dispatching' || current.attemptToken !== attemptToken) {
          throw new Error('Provider request id does not belong to the active dispatch attempt.');
        }
        if (current.providerRequestId === providerRequestId) return current;
        if (current.providerRequestId !== null) {
          throw new Error('Generation receipt already has a different provider request id.');
        }
        const next: GenerationReceiptRecord = {
          ...current,
          updatedAt: bumpedTimestamp(current.updatedAt, this.now),
          providerRequestId,
        };
        await requestResult(receipts.put(next));
        return next;
      }));
  }

  private async verifiedExistingObject(
    sha256: string,
  ): Promise<GeneratedReferenceObjectRecord | null> {
    const raw = await this.transact(GENERATED_REFERENCE_OBJECTS_STORE, 'readonly', ({ store }) =>
      requestResult(store(GENERATED_REFERENCE_OBJECTS_STORE).get(sha256)));
    if (raw === undefined) return null;
    const object = decodeObjectOrThrow(raw);
    await this.verifyObjectBytes(object);
    return object;
  }

  private async verifyObjectBytes(object: GeneratedReferenceObjectRecord): Promise<void> {
    const actual = await sha256Blob(object.blob, { subtle: this.options.subtle });
    if (actual !== object.sha256) {
      throw new GeneratedReferenceCorruptionError(
        'Generated-reference object bytes do not match their content address.',
      );
    }
  }

  private async stageAttempt(
    input: StageGeneratedReferenceInput,
    attempt: 1 | 2,
  ): Promise<StagedGeneratedReference> {
    const inputKeys = Object.keys(input);
    const expectedInputKeys = input.providerRequestId === undefined
      ? ['receiptId', 'attemptToken', 'blob', 'mime', 'candidate']
      : ['receiptId', 'attemptToken', 'providerRequestId', 'blob', 'mime', 'candidate'];
    if (inputKeys.length !== expectedInputKeys.length || !inputKeys.every((key) =>
      expectedInputKeys.includes(key))) {
      throw new Error('Generated-reference stage input contains unknown fields.');
    }
    if (!isGenerationAttemptToken(input.attemptToken)
      || !(input.providerRequestId === undefined
        || isGenerationProviderRequestId(input.providerRequestId))) {
      throw new Error('Generated-reference stage dispatch correlation is invalid.');
    }
    await this.options.beforeStageAttempt?.(attempt);
    const validCandidate = assertGeneratedReferenceCandidateDraft(input.candidate);
    await this.assertCandidateFingerprint(validCandidate);
    if (!isGeneratedReferenceId(input.receiptId)) {
      throw new Error('Generation receipt id is invalid.');
    }
    const verifiedReceipt = await this.requireVerifiedReceipt(input.receiptId);
    const validated = await validateEncodedImage(input.blob, input.mime, {
      canonicalizer: this.options.canonicalizer,
    });
    const sha256 = await sha256Blob(validated.blob, { subtle: this.options.subtle });
    const createdAt = this.now;
    const object: GeneratedReferenceObjectRecord = {
      schemaVersion: 1,
      sha256,
      blob: validated.blob,
      byteLength: validated.byteLength,
      mime: validated.mime,
      width: validated.width,
      height: validated.height,
      createdAt,
    };
    if (!decodeGeneratedReferenceObject(object, objectLimits())) {
      throw new Error('Validated generated-reference object failed its storage codec.');
    }
    const candidate: GeneratedReferenceCandidateRecord = {
      schemaVersion: 1,
      id: validCandidate.id,
      assetSha256: sha256,
      projectId: validCandidate.projectId,
      displayName: validCandidate.displayName,
      createdAt,
      lastAccessedAt: createdAt,
      expiresAt: validCandidate.expiresAt,
      provenance: validCandidate.provenance,
    };
    if (!decodeGeneratedReferenceCandidate(candidate)) {
      throw new Error('Generated-reference candidate is invalid at its storage timestamp.');
    }
    const existingBeforeWrite = await this.verifiedExistingObject(sha256);
    if (existingBeforeWrite && !objectsAreConsistent(existingBeforeWrite, object)) {
      throw new GeneratedReferenceCorruptionError(
        'An existing content address has inconsistent object metadata.',
      );
    }

    return this.transact(
      [
        GENERATED_REFERENCE_OBJECTS_STORE,
        GENERATED_REFERENCE_CANDIDATES_STORE,
        GENERATION_RECEIPTS_STORE,
      ],
      'readwrite',
      async ({ store }) => {
        const objects = store(GENERATED_REFERENCE_OBJECTS_STORE);
        const candidates = store(GENERATED_REFERENCE_CANDIDATES_STORE);
        const receipts = store(GENERATION_RECEIPTS_STORE);
        const [rawExisting, rawReceipt] = await Promise.all([
          requestResult(objects.get(sha256)),
          requestResult(receipts.get(input.receiptId)),
        ]);
        if (rawReceipt === undefined) {
          throw new Error('A prepared and dispatching receipt is required before staging.');
        }
        const receipt = decodeReceiptOrThrow(rawReceipt);
        this.assertSameReceiptBinding(receipt, verifiedReceipt);
        if (receipt.state !== 'dispatching') {
          throw new Error('Only a dispatching receipt may atomically stage a succeeded result.');
        }
        if (receipt.attemptToken !== input.attemptToken) {
          throw new Error('Generated-reference output does not own the active dispatch attempt.');
        }
        if (input.providerRequestId !== undefined
          && receipt.providerRequestId !== null
          && receipt.providerRequestId !== input.providerRequestId) {
          throw new Error('Generated-reference output has a conflicting provider request id.');
        }
        const finalProviderRequestId = input.providerRequestId ?? receipt.providerRequestId;
        if (receipt.candidateId !== candidate.id
          || (receipt.schemaVersion === 2 && candidate.projectId !== receipt.projectId)
          || candidate.provenance.receiptId !== receipt.id
          || candidate.provenance.requestFingerprint !== receipt.requestFingerprint
          || candidate.provenance.providerRequestId !== finalProviderRequestId
          || canonicalJson(candidate.provenance.binding) !== canonicalJson(receipt.binding)
          || receipt.binding.output.mime !== input.mime
          || receipt.binding.output.width !== object.width
          || receipt.binding.output.height !== object.height) {
          throw new Error('Receipt correlation does not match the generated-reference candidate.');
        }

        let deduplicatedObject = false;
        let storedObject = object;
        if (rawExisting === undefined) {
          await requestResult(objects.add(object));
        } else {
          const existing = decodeObjectOrThrow(rawExisting);
          if (!objectsAreConsistent(existing, object)) {
            throw new GeneratedReferenceCorruptionError(
              'An existing content address has inconsistent object metadata.',
            );
          }
          deduplicatedObject = true;
          storedObject = existing;
        }
        await requestResult(candidates.add(candidate));
        const succeeded: GenerationReceiptRecord = {
          ...receipt,
          state: 'succeeded',
          updatedAt: bumpedTimestamp(receipt.updatedAt, createdAt),
          uncertainAfter: null,
          providerRequestId: finalProviderRequestId,
          failureCode: null,
          assetSha256: sha256,
        };
        if (!decodeGenerationReceipt(succeeded)) {
          throw new Error('Succeeded receipt failed its storage codec.');
        }
        await requestResult(receipts.put(succeeded));
        return { object: storedObject, candidate, receipt: succeeded, deduplicatedObject };
      },
    );
  }

  async stageSucceeded(
    input: StageGeneratedReferenceInput,
  ): Promise<StagedGeneratedReference> {
    return this.enqueueMutation(async () => {
      try {
        return await this.stageAttempt(input, 1);
      } catch (error) {
        if (!isQuotaExceededError(error)) throw error;
        await this.gcInternal();
        return this.stageAttempt(input, 2);
      }
    });
  }

  async getObject(sha256: string): Promise<GeneratedReferenceObjectRecord | null> {
    if (!isGeneratedReferenceSha256(sha256)) {
      throw new Error('Generated-reference SHA-256 is invalid.');
    }
    return this.verifiedExistingObject(sha256);
  }

  /**
   * Candidate and object are fetched in one readonly IndexedDB snapshot.
   * Hashing happens after the transaction closes, so crypto work cannot make
   * the transaction inactive and a concurrent legitimate delete cannot be
   * misreported as missing-object corruption.
   */
  async getCandidate(id: string): Promise<GeneratedReferenceCandidateRecord | null> {
    if (!isGeneratedReferenceId(id)) throw new Error('Generated-reference candidate id is invalid.');
    const snapshot = await this.transact(
      [
        GENERATED_REFERENCE_CANDIDATES_STORE,
        GENERATED_REFERENCE_OBJECTS_STORE,
        GENERATION_RECEIPTS_STORE,
      ],
      'readonly',
      async ({ store }) => {
        const rawCandidate = await requestResult(
          store(GENERATED_REFERENCE_CANDIDATES_STORE).get(id),
        );
        if (rawCandidate === undefined) return null;
        const candidate = decodeCandidateOrThrow(rawCandidate);
        const rawObject = await requestResult(
          store(GENERATED_REFERENCE_OBJECTS_STORE).get(candidate.assetSha256),
        );
        if (rawObject === undefined) {
          throw new GeneratedReferenceCorruptionError(
            'Generated-reference candidate points to a missing object in its read snapshot.',
          );
        }
        const rawReceipt = await requestResult(
          store(GENERATION_RECEIPTS_STORE).get(candidate.provenance.receiptId),
        );
        if (rawReceipt === undefined) {
          throw new GeneratedReferenceCorruptionError(
            'Generated-reference provenance points to a missing receipt.',
          );
        }
        return {
          candidate,
          object: decodeObjectOrThrow(rawObject),
          receipt: decodeReceiptOrThrow(rawReceipt),
        };
      },
    );
    if (!snapshot) return null;
    await this.options.afterCandidateReadSnapshot?.();
    await this.verifyObjectBytes(snapshot.object);
    await this.assertCandidateFingerprint(snapshot.candidate);
    await this.assertReceiptFingerprint(snapshot.receipt);
    this.assertCandidateReceiptCorrelation(
      snapshot.candidate,
      snapshot.receipt,
      snapshot.object.sha256,
    );
    return snapshot.candidate;
  }

  async listProjectCandidates(projectId: string): Promise<GeneratedReferenceCandidateRecord[]> {
    if (!isGeneratedReferenceProjectId(projectId)) {
      throw new Error('Generated-reference project id is invalid.');
    }
    const snapshot = await this.transact(
      [
        GENERATED_REFERENCE_CANDIDATES_STORE,
        GENERATED_REFERENCE_OBJECTS_STORE,
        GENERATION_RECEIPTS_STORE,
      ],
      'readonly',
      async ({ store }) => {
        const rawCandidates = await requestResult(
          store(GENERATED_REFERENCE_CANDIDATES_STORE).index('projectId').getAll(projectId),
        );
        const candidates = rawCandidates.map(decodeCandidateOrThrow);
        const uniqueHashes = [...new Set(
          candidates.map((candidate) => candidate.assetSha256),
        )];
        const rawObjects = await Promise.all(uniqueHashes.map((sha256) =>
          requestResult(store(GENERATED_REFERENCE_OBJECTS_STORE).get(sha256))));
        const uniqueReceiptIds = [...new Set(
          candidates.map((candidate) => candidate.provenance.receiptId),
        )];
        const rawReceipts = await Promise.all(uniqueReceiptIds.map((receiptId) =>
          requestResult(store(GENERATION_RECEIPTS_STORE).get(receiptId))));
        const objectsByHash = new Map(
          uniqueHashes.map((sha256, index) => [sha256, rawObjects[index]] as const),
        );
        const receiptsById = new Map(
          uniqueReceiptIds.map((receiptId, index) => [receiptId, rawReceipts[index]] as const),
        );
        return candidates.map((candidate) => {
          const rawObject = objectsByHash.get(candidate.assetSha256);
          if (rawObject === undefined) {
            throw new GeneratedReferenceCorruptionError(
              'Generated-reference candidate points to a missing object in its read snapshot.',
            );
          }
          const rawReceipt = receiptsById.get(candidate.provenance.receiptId);
          if (rawReceipt === undefined) {
            throw new GeneratedReferenceCorruptionError(
              'Generated-reference provenance points to a missing receipt.',
            );
          }
          return {
            candidate,
            object: decodeObjectOrThrow(rawObject),
            receipt: decodeReceiptOrThrow(rawReceipt),
          };
        });
      },
    );
    await this.options.afterCandidateReadSnapshot?.();
    const verified = new Map<string, GeneratedReferenceObjectRecord>();
    for (const entry of snapshot) {
      if (!verified.has(entry.object.sha256)) {
        await this.verifyObjectBytes(entry.object);
        verified.set(entry.object.sha256, entry.object);
      }
      await this.assertCandidateFingerprint(entry.candidate);
      await this.assertReceiptFingerprint(entry.receipt);
      this.assertCandidateReceiptCorrelation(
        entry.candidate,
        entry.receipt,
        entry.object.sha256,
      );
    }
    return snapshot.map((entry) => entry.candidate).sort((left, right) =>
      right.createdAt - left.createdAt || left.id.localeCompare(right.id));
  }

  async touch(id: string): Promise<GeneratedReferenceCandidateRecord | null> {
    if (!isGeneratedReferenceId(id)) throw new Error('Generated-reference candidate id is invalid.');
    const verified = await this.verifiedCandidateById(id);
    if (!verified) return null;
    return this.enqueueMutation(() =>
      this.transact(GENERATED_REFERENCE_CANDIDATES_STORE, 'readwrite', async ({ store }) => {
        const candidates = store(GENERATED_REFERENCE_CANDIDATES_STORE);
        const raw = await requestResult(candidates.get(id));
        if (raw === undefined) return null;
        const current = decodeCandidateOrThrow(raw);
        this.assertSameCandidateBinding(current, verified);
        const next: GeneratedReferenceCandidateRecord = {
          ...current,
          lastAccessedAt: bumpedTimestamp(current.lastAccessedAt, this.now),
        };
        await requestResult(candidates.put(next));
        return next;
      }));
  }

  async keep(id: string): Promise<GeneratedReferenceCandidateRecord | null> {
    if (!isGeneratedReferenceId(id)) throw new Error('Generated-reference candidate id is invalid.');
    const verified = await this.verifiedCandidateById(id);
    if (!verified) return null;
    return this.enqueueMutation(() =>
      this.transact(GENERATED_REFERENCE_CANDIDATES_STORE, 'readwrite', async ({ store }) => {
        const candidates = store(GENERATED_REFERENCE_CANDIDATES_STORE);
        const raw = await requestResult(candidates.get(id));
        if (raw === undefined) return null;
        const current = decodeCandidateOrThrow(raw);
        this.assertSameCandidateBinding(current, verified);
        if (current.expiresAt === null) return current;
        const next = { ...current, expiresAt: null };
        await requestResult(candidates.put(next));
        return next;
      }));
  }

  async deleteCandidate(id: string): Promise<boolean> {
    if (!isGeneratedReferenceId(id)) throw new Error('Generated-reference candidate id is invalid.');
    const verified = await this.verifiedCandidateById(id);
    if (!verified) return false;
    return this.enqueueMutation(() =>
      this.transact(
        [GENERATED_REFERENCE_CANDIDATES_STORE, GENERATED_REFERENCE_OBJECTS_STORE],
        'readwrite',
        async ({ store }) => {
          const candidates = store(GENERATED_REFERENCE_CANDIDATES_STORE);
          const raw = await requestResult(candidates.get(id));
          if (raw === undefined) return false;
          const candidate = decodeCandidateOrThrow(raw);
          this.assertSameCandidateBinding(candidate, verified);
          await requestResult(candidates.delete(id));
          const remaining = await requestResult(
            candidates.index('assetSha256').count(candidate.assetSha256),
          );
          if (remaining === 0) {
            await requestResult(
              store(GENERATED_REFERENCE_OBJECTS_STORE).delete(candidate.assetSha256),
            );
          }
          return true;
        },
      ));
  }

  private async verifyGcSnapshot(): Promise<VerifiedGcSnapshot> {
    const snapshot = await this.transact(
      [
        GENERATED_REFERENCE_OBJECTS_STORE,
        GENERATED_REFERENCE_CANDIDATES_STORE,
        GENERATION_RECEIPTS_STORE,
      ],
      'readonly',
      async ({ store }) => {
        const [rawObjects, rawCandidates, rawReceipts] = await Promise.all([
          requestResult(store(GENERATED_REFERENCE_OBJECTS_STORE).getAll()),
          requestResult(store(GENERATED_REFERENCE_CANDIDATES_STORE).getAll()),
          requestResult(store(GENERATION_RECEIPTS_STORE).getAll()),
        ]);
        const objects = new Map(rawObjects.map((raw) => {
          const object = decodeObjectOrThrow(raw);
          return [object.sha256, object] as const;
        }));
        const candidates = new Map(rawCandidates.map((raw) => {
          const candidate = decodeCandidateOrThrow(raw);
          return [candidate.id, candidate] as const;
        }));
        const receipts = new Map(rawReceipts.map((raw) => {
          const receipt = decodeReceiptOrThrow(raw);
          return [receipt.id, receipt] as const;
        }));
        return { objects, candidates, receipts };
      },
    );
    for (const object of snapshot.objects.values()) await this.verifyObjectBytes(object);
    for (const receipt of snapshot.receipts.values()) await this.assertReceiptFingerprint(receipt);
    for (const candidate of snapshot.candidates.values()) {
      await this.assertCandidateFingerprint(candidate);
      const object = snapshot.objects.get(candidate.assetSha256);
      const receipt = snapshot.receipts.get(candidate.provenance.receiptId);
      if (!object || !receipt) {
        throw new GeneratedReferenceCorruptionError(
          'Garbage collection found incomplete candidate lineage.',
        );
      }
      this.assertCandidateReceiptCorrelation(candidate, receipt, object.sha256);
    }
    return snapshot;
  }

  private async gcInternal(): Promise<GeneratedReferenceGcResult> {
    /*
     * Crypto is deliberately completed before opening the write transaction.
     * The transaction then exact-rereads immutable bindings, so IndexedDB
     * cannot become inactive while SHA-256 work is pending.
     */
    const verifiedSnapshot = await this.verifyGcSnapshot();
    return this.transact(
      [
        GENERATED_REFERENCE_OBJECTS_STORE,
        GENERATED_REFERENCE_CANDIDATES_STORE,
        GENERATION_RECEIPTS_STORE,
      ],
      'readwrite',
      async ({ store }) => {
        const objectsStore = store(GENERATED_REFERENCE_OBJECTS_STORE);
        const candidatesStore = store(GENERATED_REFERENCE_CANDIDATES_STORE);
        const receiptsStore = store(GENERATION_RECEIPTS_STORE);
        const [rawObjects, rawCandidates, rawReceipts] = await Promise.all([
          requestResult(objectsStore.getAll()),
          requestResult(candidatesStore.getAll()),
          requestResult(receiptsStore.getAll()),
        ]);
        const objects = new Map(
          rawObjects.map((value) => {
            const object = decodeObjectOrThrow(value);
            return [object.sha256, object] as const;
          }),
        );
        const candidates = rawCandidates.map(decodeCandidateOrThrow);
        const receipts = rawReceipts.map(decodeReceiptOrThrow);
        if (objects.size !== verifiedSnapshot.objects.size
          || candidates.length !== verifiedSnapshot.candidates.size
          || receipts.length !== verifiedSnapshot.receipts.size) {
          throw new Error('Generated-reference storage changed during garbage-collection verification.');
        }
        for (const object of objects.values()) {
          const verified = verifiedSnapshot.objects.get(object.sha256);
          if (!verified || !objectsAreConsistent(object, verified)) {
            throw new GeneratedReferenceCorruptionError(
              'Generated-reference object changed after garbage-collection verification.',
            );
          }
        }
        for (const candidate of candidates) {
          const verified = verifiedSnapshot.candidates.get(candidate.id);
          if (!verified) {
            throw new Error('Generated-reference storage changed during garbage collection.');
          }
          this.assertSameCandidateBinding(candidate, verified);
        }
        for (const receipt of receipts) {
          const verified = verifiedSnapshot.receipts.get(receipt.id);
          if (!verified) {
            throw new Error('Generated-reference storage changed during garbage collection.');
          }
          this.assertSameReceiptBinding(receipt, verified);
        }
        for (const candidate of candidates) {
          if (!objects.has(candidate.assetSha256)) {
            throw new GeneratedReferenceCorruptionError(
              'Garbage collection found a candidate with a missing object.',
            );
          }
        }

        const now = this.now;
        const removedCandidateIds = new Set<string>();
        let expiredCandidates = 0;
        let lruCandidates = 0;
        for (const candidate of candidates) {
          if (candidate.expiresAt !== null && candidate.expiresAt <= now) {
            removedCandidateIds.add(candidate.id);
            expiredCandidates += 1;
          }
        }

        const remainingAfterExpiry = candidates.filter(
          (candidate) => !removedCandidateIds.has(candidate.id),
        );
        const unkept = remainingAfterExpiry
          .filter((candidate) => candidate.expiresAt !== null)
          .sort((left, right) =>
            left.lastAccessedAt - right.lastAccessedAt || left.id.localeCompare(right.id));
        const assetReferenceCounts = new Map<string, number>();
        for (const candidate of remainingAfterExpiry) {
          assetReferenceCounts.set(
            candidate.assetSha256,
            (assetReferenceCounts.get(candidate.assetSha256) ?? 0) + 1,
          );
        }
        let retainedObjectBytes = [...assetReferenceCounts.keys()].reduce(
          (total, sha256) => total + (objects.get(sha256)?.byteLength ?? 0),
          0,
        );
        let unkeptCount = unkept.length;

        const evictCandidate = (candidate: GeneratedReferenceCandidateRecord): void => {
          if (removedCandidateIds.has(candidate.id)) return;
          removedCandidateIds.add(candidate.id);
          lruCandidates += 1;
          unkeptCount -= 1;
          const nextReferences = (assetReferenceCounts.get(candidate.assetSha256) ?? 1) - 1;
          assetReferenceCounts.set(candidate.assetSha256, nextReferences);
          if (nextReferences === 0) {
            retainedObjectBytes -= objects.get(candidate.assetSha256)?.byteLength ?? 0;
          }
        };

        // Candidate-count pressure is independent of byte reclamation.
        for (const candidate of unkept) {
          if (unkeptCount <= GENERATED_REFERENCE_MAX_UNKEPT_CANDIDATES) break;
          evictCandidate(candidate);
        }

        /*
         * Byte pressure may evict only complete unkept reference groups whose
         * object will actually become deletable. A kept reference makes the
         * object non-reclaimable, so deleting another candidate would lose its
         * provenance without freeing a byte.
         */
        if (retainedObjectBytes > this.maxStoredBytes) {
          const keptAssets = new Set(
            remainingAfterExpiry
              .filter((candidate) =>
                candidate.expiresAt === null && !removedCandidateIds.has(candidate.id))
              .map((candidate) => candidate.assetSha256),
          );
          const groups = new Map<string, GeneratedReferenceCandidateRecord[]>();
          for (const candidate of unkept) {
            if (removedCandidateIds.has(candidate.id) || keptAssets.has(candidate.assetSha256)) {
              continue;
            }
            const group = groups.get(candidate.assetSha256) ?? [];
            group.push(candidate);
            groups.set(candidate.assetSha256, group);
          }
          const reclaimableGroups = [...groups.entries()].sort((left, right) => {
            const leftMostRecent = Math.max(...left[1].map((item) => item.lastAccessedAt));
            const rightMostRecent = Math.max(...right[1].map((item) => item.lastAccessedAt));
            return leftMostRecent - rightMostRecent || left[0].localeCompare(right[0]);
          });
          for (const [, group] of reclaimableGroups) {
            if (retainedObjectBytes <= this.maxStoredBytes) break;
            for (const candidate of group) evictCandidate(candidate);
          }
        }

        for (const id of removedCandidateIds) {
          await requestResult(candidatesStore.delete(id));
        }
        const retainedCandidates = candidates.filter(
          (candidate) => !removedCandidateIds.has(candidate.id),
        );
        const retainedObjectHashes = new Set(
          retainedCandidates.map((candidate) => candidate.assetSha256),
        );
        const protectedReceiptIds = new Set(
          retainedCandidates.map((candidate) => candidate.provenance.receiptId),
        );
        let deletedObjects = 0;
        for (const sha256 of objects.keys()) {
          if (retainedObjectHashes.has(sha256)) continue;
          await requestResult(objectsStore.delete(sha256));
          deletedObjects += 1;
        }

        let staleReceiptsMarkedUncertain = 0;
        const updatedReceipts: GenerationReceiptRecord[] = [];
        for (const receipt of receipts) {
          if (receipt.state === 'dispatching'
            && receipt.uncertainAfter !== null
            && receipt.uncertainAfter <= now) {
            const uncertain: GenerationReceiptRecord = {
              ...receipt,
              state: 'uncertain',
              updatedAt: bumpedTimestamp(receipt.updatedAt, now),
            };
            await requestResult(receiptsStore.put(uncertain));
            updatedReceipts.push(uncertain);
            staleReceiptsMarkedUncertain += 1;
          } else {
            updatedReceipts.push(receipt);
          }
        }

        const resolved = updatedReceipts
          .filter(isResolvedReceipt)
          .sort((left, right) =>
            right.updatedAt - left.updatedAt || left.id.localeCompare(right.id));
        /*
         * Linked retry rows are a closed audit chain. Keep both ends even when
         * the successor becomes resolved; pruning the child would make its
         * terminal-uncertain predecessor look retryable again. This does not
         * alter object/candidate quota accounting, and each chain is capped.
         */
        for (const receipt of updatedReceipts) {
          if (receipt.schemaVersion === 2 && receipt.predecessorReceiptId !== null) {
            protectedReceiptIds.add(receipt.id);
            protectedReceiptIds.add(receipt.predecessorReceiptId);
          }
        }
        const receiptCutoff = now - GENERATION_RECEIPT_RETENTION_MS;
        let prunedReceipts = 0;
        for (let index = 0; index < resolved.length; index += 1) {
          const receipt = resolved[index] as GenerationReceiptRecord;
          if (protectedReceiptIds.has(receipt.id)) {
            continue;
          }
          if (index < GENERATION_RECEIPT_MAX_RESOLVED && receipt.updatedAt >= receiptCutoff) {
            continue;
          }
          await requestResult(receiptsStore.delete(receipt.id));
          prunedReceipts += 1;
        }

        return {
          expiredCandidates,
          lruCandidates,
          deletedObjects,
          staleReceiptsMarkedUncertain,
          prunedReceipts,
        };
      },
    );
  }

  async garbageCollect(): Promise<GeneratedReferenceGcResult> {
    return this.enqueueMutation(() => this.gcInternal());
  }
}
