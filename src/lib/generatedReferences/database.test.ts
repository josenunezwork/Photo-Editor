import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  GENERATED_REFERENCES_DB_VERSION,
  GENERATED_REFERENCE_CANDIDATES_STORE,
  GENERATED_REFERENCE_OBJECTS_STORE,
  GENERATION_RECEIPTS_STORE,
  GeneratedReferenceCorruptionError,
  GeneratedReferenceRepository,
  type GeneratedReferenceRepositoryOptions,
} from './database';
import { sha256Blob } from './encodedImage';
import {
  jpegFixture,
  pngFixture,
  pngPolicyFixture,
  pngWithMetadataFixture,
} from './testFixtures';
import {
  GENERATED_REFERENCE_CANONICALIZATION,
  type GeneratedReferenceProvenance,
  type GeneratedReferenceCandidateDraft,
  type GeneratedReferenceRequestBinding,
  type GenerationReceiptPreparation,
  type GenerationReceiptRecord,
} from './types';

const PROMPT_SHA = 'a'.repeat(64);
const SOURCE_SHA = 'b'.repeat(64);
const SECOND_SOURCE_SHA = 'c'.repeat(64);

function openRaw(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, GENERATED_REFERENCES_DB_VERSION);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('raw open failed'));
  });
}

function deleteDatabase(factory: IDBFactory, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = factory.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('raw delete failed'));
  });
}

function createLegacyV1Database(
  factory: IDBFactory,
  name: string,
  receipt: GenerationReceiptRecord,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore(GENERATED_REFERENCE_OBJECTS_STORE, { keyPath: 'sha256' });
      const candidates = db.createObjectStore(
        GENERATED_REFERENCE_CANDIDATES_STORE,
        { keyPath: 'id' },
      );
      candidates.createIndex('assetSha256', 'assetSha256');
      candidates.createIndex('projectId', 'projectId');
      candidates.createIndex('expiresAt', 'expiresAt');
      candidates.createIndex('lastAccessedAt', 'lastAccessedAt');
      const receipts = db.createObjectStore(GENERATION_RECEIPTS_STORE, { keyPath: 'id' });
      receipts.createIndex('state', 'state');
      receipts.createIndex('createdAt', 'createdAt');
      receipts.createIndex('uncertainAfter', 'uncertainAfter');
      receipts.createIndex('idempotencyKey', 'idempotencyKey', { unique: true });
      receipts.createIndex(
        'providerRequest',
        ['binding.provider', 'providerRequestId'],
        { unique: true },
      );
      receipts.add(receipt);
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error ?? new Error('legacy create failed'));
  });
}

async function getAllRaw(
  factory: IDBFactory,
  name: string,
  storeName: string,
): Promise<unknown[]> {
  const db = await openRaw(factory, name);
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(storeName).objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function putRaw(
  factory: IDBFactory,
  name: string,
  storeName: string,
  value: unknown,
): Promise<void> {
  const db = await openRaw(factory, name);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function deleteRaw(
  factory: IDBFactory,
  name: string,
  storeName: string,
  key: IDBValidKey,
): Promise<void> {
  const db = await openRaw(factory, name);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function putManyRaw(
  factory: IDBFactory,
  name: string,
  storeName: string,
  values: unknown[],
): Promise<void> {
  const db = await openRaw(factory, name);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      values.forEach((value) => store.put(value));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

describe('GeneratedReferenceRepository', () => {
  let factory: IDBFactory;
  let databaseName: string;
  let now: number;
  let repository: GeneratedReferenceRepository;

  beforeEach(() => {
    factory = new IDBFactory();
    databaseName = `generated-references-${Math.random()}`;
    now = 1_000;
    repository = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async (_blob, sourceMime) =>
        sourceMime === 'image/jpeg' ? pngPolicyFixture(2, 2) : pngFixture(),
    });
  });

  function preparation(
    id: string,
    candidateId: string,
    bindingOverrides: Partial<GeneratedReferenceRequestBinding> = {},
  ): GenerationReceiptPreparation {
    return {
      id,
      idempotencyKey: `action-${id}`,
      candidateId,
      projectId: 'project-1',
      binding: {
        schemaVersion: 1,
        capability: 'image-edit',
        provider: 'openai',
        model: 'gpt-image-1',
        promptSha256: PROMPT_SHA,
        sources: [{
          role: 'source-image',
          sha256: SOURCE_SHA,
          mime: 'image/png',
          byteLength: 123,
        }],
        output: {
          schemaVersion: 1,
          mime: 'image/png',
          width: 2,
          height: 2,
          quality: 'auto',
          style: 'auto',
          background: 'auto',
          colorSpace: 'srgb',
          seed: null,
        },
        ...bindingOverrides,
      },
    };
  }

  async function candidate(
    id: string,
    overrides: Partial<GeneratedReferenceCandidateDraft> = {},
    providerRequestIdOverride?: string,
    sourceRepository = repository,
  ): Promise<GeneratedReferenceCandidateDraft> {
    const receiptId = id.replace(/^candidate/, 'receipt');
    const receipt = await sourceRepository.getReceipt(receiptId);
    if (!receipt) throw new Error(`missing receipt fixture ${receiptId}`);
    return {
      id,
      projectId: 'project-1',
      displayName: `Reference ${id}`,
      expiresAt: now + 10_000,
      provenance: {
        schemaVersion: 1,
        receiptId: receipt.id,
        requestFingerprint: receipt.requestFingerprint,
        providerRequestId: providerRequestIdOverride ?? receipt.providerRequestId,
        binding: receipt.binding,
        generatedAt: now,
        canonicalization: GENERATED_REFERENCE_CANONICALIZATION,
      },
      ...overrides,
    };
  }

  async function dispatch(receiptId: string, candidateId: string): Promise<string> {
    await repository.prepareReceipt(preparation(receiptId, candidateId));
    const claimed = await repository.claimDispatch(receiptId, now + 5_000);
    if (claimed.status !== 'claimed') throw new Error('expected dispatch claim');
    await repository.recordProviderRequestId(
      receiptId,
      claimed.attemptToken,
      `request-${receiptId}`,
    );
    return claimed.attemptToken;
  }

  async function stage(
    receiptId: string,
    candidateId: string,
    overrides: Partial<GeneratedReferenceCandidateDraft> = {},
  ) {
    const attemptToken = await dispatch(receiptId, candidateId);
    return repository.stageSucceeded({
      receiptId,
      attemptToken,
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate(candidateId, overrides),
    });
  }

  it('creates the additive v2 database schema with v1 object/candidate stores', async () => {
    await repository.initialize();
    const db = await openRaw(factory, databaseName);
    expect(db.version).toBe(2);
    expect([...db.objectStoreNames]).toEqual([
      GENERATED_REFERENCE_CANDIDATES_STORE,
      GENERATED_REFERENCE_OBJECTS_STORE,
      GENERATION_RECEIPTS_STORE,
    ]);
    const tx = db.transaction([
      GENERATED_REFERENCE_CANDIDATES_STORE,
      GENERATED_REFERENCE_OBJECTS_STORE,
      GENERATION_RECEIPTS_STORE,
    ]);
    expect([...tx.objectStore(GENERATED_REFERENCE_OBJECTS_STORE).indexNames]).toEqual([]);
    expect([...tx.objectStore(GENERATED_REFERENCE_CANDIDATES_STORE).indexNames]).toEqual([
      'assetSha256',
      'expiresAt',
      'lastAccessedAt',
      'projectId',
    ]);
    expect([...tx.objectStore(GENERATION_RECEIPTS_STORE).indexNames]).toEqual([
      'attemptToken',
      'createdAt',
      'idempotencyKey',
      'predecessorReceiptId',
      'projectId',
      'providerRequest',
      'state',
      'uncertainAfter',
    ]);
    db.close();
  });

  it('upgrades a v1 database without rewriting legacy receipts and fails closed on downgrade', async () => {
    const current = await repository.prepareReceipt(
      preparation('legacy-template', 'legacy-candidate'),
    );
    if (current.schemaVersion !== 2) throw new Error('expected current receipt');
    const {
      projectId: _projectId,
      predecessorReceiptId: _predecessorReceiptId,
      ...legacyFields
    } = current;
    const legacy: GenerationReceiptRecord = {
      ...legacyFields,
      schemaVersion: 1,
      state: 'prepared',
    };
    await deleteDatabase(factory, databaseName);
    await createLegacyV1Database(factory, databaseName, legacy);

    await repository.initialize();
    expect(await repository.getReceipt(legacy.id)).toEqual(legacy);
    expect(await repository.listProjectOutstandingReceipts('project-1')).toEqual([]);
    const upgraded = await openRaw(factory, databaseName);
    expect(upgraded.version).toBe(2);
    upgraded.close();

    await expect(new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(databaseName, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    })).rejects.toMatchObject({ name: 'VersionError' });
  });

  it('persists new v2 receipts with closed hash-and-lineage metadata only', async () => {
    const prepared = await repository.prepareReceipt(
      preparation('receipt-v2-roundtrip', 'candidate-v2-roundtrip'),
    );
    expect(prepared).toMatchObject({
      schemaVersion: 2,
      projectId: 'project-1',
      predecessorReceiptId: null,
      state: 'prepared',
    });
    const raw = await getAllRaw(factory, databaseName, GENERATION_RECEIPTS_STORE);
    expect(raw).toHaveLength(1);
    expect(Object.keys(raw[0] as Record<string, unknown>).sort()).toEqual([
      'assetSha256',
      'attemptToken',
      'binding',
      'candidateId',
      'createdAt',
      'dispatchedAt',
      'failureCode',
      'id',
      'idempotencyKey',
      'predecessorReceiptId',
      'projectId',
      'providerRequestId',
      'requestFingerprint',
      'schemaVersion',
      'state',
      'uncertainAfter',
      'updatedAt',
    ]);
    const persisted = JSON.stringify(raw[0]);
    expect(persisted).not.toContain('rawPrompt');
    expect(persisted).not.toContain('responseBody');
    expect(persisted).not.toContain('https://');
    expect(persisted).not.toContain('data:image');
    expect(persisted).toContain(PROMPT_SHA);
    expect(persisted).toContain(SOURCE_SHA);
  });

  it('surfaces unavailable, blocked, error, and timeout opens', async () => {
    await expect(new GeneratedReferenceRepository({
      indexedDb: undefined,
      openDatabase: undefined,
    }).initialize()).rejects.toThrow('unavailable');

    const blocked = new GeneratedReferenceRepository({
      openDatabase: () => {
        const request = {
          onblocked: null,
          onerror: null,
          onsuccess: null,
          onupgradeneeded: null,
        } as unknown as IDBOpenDBRequest;
        queueMicrotask(() => request.onblocked?.(new Event('blocked') as IDBVersionChangeEvent));
        return request;
      },
      openTimeoutMs: 100,
    });
    await expect(blocked.initialize()).rejects.toThrow('blocked');

    const failed = new GeneratedReferenceRepository({
      openDatabase: () => {
        const request = {
          error: new DOMException('open failed', 'UnknownError'),
          onblocked: null,
          onerror: null,
          onsuccess: null,
          onupgradeneeded: null,
        } as unknown as IDBOpenDBRequest;
        queueMicrotask(() => request.onerror?.(new Event('error')));
        return request;
      },
      openTimeoutMs: 100,
    });
    await expect(failed.initialize()).rejects.toThrow('open failed');

    const timeout = new GeneratedReferenceRepository({
      openDatabase: () => ({
        onblocked: null,
        onerror: null,
        onsuccess: null,
        onupgradeneeded: null,
      } as unknown as IDBOpenDBRequest),
      openTimeoutMs: 1,
    });
    await expect(timeout.initialize()).rejects.toThrow('Timed out');
  });

  it('canonicalizes exact request bindings and fingerprints every output-affecting change', async () => {
    const baseBinding: GeneratedReferenceRequestBinding = {
      ...preparation('binding-base', 'candidate-binding').binding,
      sources: [
        {
          role: 'source-image',
          sha256: SOURCE_SHA,
          mime: 'image/png',
          byteLength: 123,
        },
        {
          role: 'style-reference',
          sha256: SECOND_SOURCE_SHA,
          mime: 'image/jpeg',
          byteLength: 456,
        },
      ],
    };
    const variants: GeneratedReferenceRequestBinding[] = [
      baseBinding,
      { ...baseBinding, sources: [...baseBinding.sources].reverse() },
      {
        ...baseBinding,
        sources: [{ ...baseBinding.sources[0]!, role: 'composition-reference' }, baseBinding.sources[1]!],
      },
      {
        ...baseBinding,
        sources: [{ ...baseBinding.sources[0]!, mime: 'image/webp' }, baseBinding.sources[1]!],
      },
      {
        ...baseBinding,
        sources: [{ ...baseBinding.sources[0]!, byteLength: 124 }, baseBinding.sources[1]!],
      },
      { ...baseBinding, capability: 'image-variation' },
      { ...baseBinding, provider: 'gemini' },
      { ...baseBinding, model: 'gpt-image-2' },
      { ...baseBinding, promptSha256: 'd'.repeat(64) },
      { ...baseBinding, output: { ...baseBinding.output, seed: 7 } },
    ];
    const fingerprints: string[] = [];
    for (let index = 0; index < variants.length; index += 1) {
      const receipt = await repository.prepareReceipt({
        id: `binding-${index}`,
        idempotencyKey: `binding-action-${index}`,
        candidateId: `binding-candidate-${index}`,
        projectId: 'project-1',
        binding: variants[index]!,
      });
      fingerprints.push(receipt.requestFingerprint);
    }
    expect(new Set(fingerprints).size).toBe(variants.length);

    const first = await repository.prepareReceipt({
      id: 'canonical-first',
      idempotencyKey: 'canonical-action',
      candidateId: 'canonical-candidate',
      projectId: 'project-1',
      binding: baseBinding,
    });
    const reorderedOutput = {
      seed: baseBinding.output.seed,
      colorSpace: baseBinding.output.colorSpace,
      background: baseBinding.output.background,
      style: baseBinding.output.style,
      quality: baseBinding.output.quality,
      height: baseBinding.output.height,
      width: baseBinding.output.width,
      mime: baseBinding.output.mime,
      schemaVersion: 1 as const,
    };
    const second = await repository.prepareReceipt({
      id: 'canonical-second',
      idempotencyKey: 'canonical-action',
      candidateId: 'canonical-candidate',
      projectId: 'project-1',
      binding: { ...baseBinding, output: reorderedOutput },
    });
    expect(second.id).toBe(first.id);
    expect(second.requestFingerprint).toBe(first.requestFingerprint);
  });

  it('preserves duplicate source bytes by ordered role and rejects order or role drift', async () => {
    const duplicateSources: GeneratedReferenceRequestBinding['sources'] = [
      {
        role: 'source-image',
        sha256: SOURCE_SHA,
        mime: 'image/png',
        byteLength: 123,
      },
      {
        role: 'mask',
        sha256: SOURCE_SHA,
        mime: 'image/png',
        byteLength: 123,
      },
    ];
    await repository.prepareReceipt(preparation('receipt-duplicate', 'candidate-duplicate', {
      sources: duplicateSources,
    }));
    const claim = await repository.claimDispatch('receipt-duplicate', now + 1_000);
    if (claim.status !== 'claimed') throw new Error('expected dispatch claim');
    await repository.recordProviderRequestId(
      'receipt-duplicate',
      claim.attemptToken,
      'request-duplicate',
    );
    const staged = await repository.stageSucceeded({
      receiptId: 'receipt-duplicate',
      attemptToken: claim.attemptToken,
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate('candidate-duplicate'),
    });
    expect(staged.candidate.provenance.binding.sources).toEqual(duplicateSources);

    for (const suffix of ['order', 'role']) {
      const receiptId = `receipt-duplicate-${suffix}`;
      const candidateId = `candidate-duplicate-${suffix}`;
      await repository.prepareReceipt(preparation(receiptId, candidateId, {
        sources: duplicateSources,
      }));
      const nextClaim = await repository.claimDispatch(receiptId, now + 1_000);
      if (nextClaim.status !== 'claimed') throw new Error('expected dispatch claim');
      const valid = await candidate(candidateId);
      const driftedSources = suffix === 'order'
        ? [...valid.provenance.binding.sources].reverse()
        : valid.provenance.binding.sources.map((source, index) =>
          index === 1 ? { ...source, role: 'style-reference' as const } : source);
      await expect(repository.stageSucceeded({
        receiptId,
        attemptToken: nextClaim.attemptToken,
        blob: pngFixture(),
        mime: 'image/png',
        candidate: {
          ...valid,
          provenance: {
            ...valid.provenance,
            binding: { ...valid.provenance.binding, sources: driftedSources },
          },
        },
      })).rejects.toBeInstanceOf(GeneratedReferenceCorruptionError);
    }
  });

  it('makes preparation idempotent for the same action and rejects conflicting reuse', async () => {
    const firstPreparation = preparation('idempotent-first', 'candidate-idempotent');
    const first = await repository.prepareReceipt(firstPreparation);
    const same = await repository.prepareReceipt({
      ...firstPreparation,
      id: 'idempotent-other-id',
      candidateId: 'candidate-idempotent-repeated',
    });
    expect(same).toEqual(first);
    await expect(repository.prepareReceipt({
      ...firstPreparation,
      id: 'idempotent-conflict',
      binding: {
        ...firstPreparation.binding,
        output: { ...firstPreparation.binding.output, quality: 'high' },
      },
    })).rejects.toThrow('different exact request');
    await expect(repository.prepareReceipt({
      ...firstPreparation,
      id: 'idempotent-cross-project',
      projectId: 'project-2',
    })).rejects.toThrow('different exact request or project');
    expect(await getAllRaw(factory, databaseName, GENERATION_RECEIPTS_STORE)).toHaveLength(1);
  });

  it('allows only one cross-instance dispatch claimant', async () => {
    await repository.prepareReceipt(preparation('receipt-claim-race', 'candidate-claim-race'));
    const left = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
      attemptTokenFactory: () => 'L'.repeat(43),
    });
    const right = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
      attemptTokenFactory: () => 'R'.repeat(43),
    });
    const results = await Promise.all([
      left.claimDispatch('receipt-claim-race', now + 1_000),
      right.claimDispatch('receipt-claim-race', now + 1_000),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['claimed', 'ineligible']);
    const winner = results.find((result) => result.status === 'claimed');
    expect(await repository.getReceipt('receipt-claim-race')).toMatchObject({
      state: 'dispatching',
      attemptToken: winner?.status === 'claimed' ? winner.attemptToken : 'missing',
    });
  });

  it('records a proven pre-provider failure and permits a fresh safe attempt', async () => {
    await repository.prepareReceipt(
      preparation('receipt-pre-provider', 'candidate-pre-provider'),
    );
    const claim = await repository.claimDispatch('receipt-pre-provider', now + 1_000);
    if (claim.status !== 'claimed') throw new Error('expected dispatch claim');
    const failed = await repository.markFailedBeforeProvider(
      'receipt-pre-provider',
      claim.attemptToken,
      'dispatch-unavailable',
    );
    expect(failed).toMatchObject({
      state: 'failed-before-provider',
      providerRequestId: null,
      uncertainAfter: null,
      attemptToken: claim.attemptToken,
    });

    const replacement = await repository.prepareReceipt(
      preparation('receipt-pre-provider-next', 'candidate-pre-provider-next'),
    );
    expect(replacement).toMatchObject({
      schemaVersion: 2,
      state: 'prepared',
      predecessorReceiptId: null,
      projectId: 'project-1',
    });
    expect((await repository.claimDispatch(
      replacement.id,
      now + 1_000,
    )).status).toBe('claimed');
  });

  it('cancels only before dispatch and leaves the cancelled receipt terminal', async () => {
    await repository.prepareReceipt(
      preparation('receipt-cancelled', 'candidate-cancelled'),
    );
    await expect(repository.cancelBeforeDispatch('receipt-cancelled')).resolves.toMatchObject({
      state: 'cancelled-before-dispatch',
      attemptToken: null,
    });
    expect((await repository.claimDispatch(
      'receipt-cancelled',
      now + 1_000,
    )).status).toBe('ineligible');
    await expect(repository.cancelBeforeDispatch('receipt-cancelled'))
      .rejects.toThrow('Illegal');
  });

  it('records a response failure explicitly and rejects a late success', async () => {
    await repository.prepareReceipt(
      preparation('receipt-response-failed', 'candidate-response-failed'),
    );
    const claim = await repository.claimDispatch(
      'receipt-response-failed',
      now + 1_000,
    );
    if (claim.status !== 'claimed') throw new Error('expected dispatch claim');
    await expect(repository.markResponseFailure(
      'receipt-response-failed',
      claim.attemptToken,
      'response-invalid',
    )).resolves.toMatchObject({
      state: 'failed-response',
      failureCode: 'response-invalid',
      attemptToken: claim.attemptToken,
    });
    await expect(repository.stageSucceeded({
      receiptId: 'receipt-response-failed',
      attemptToken: claim.attemptToken,
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate('candidate-response-failed'),
    })).rejects.toThrow('dispatching');
  });

  it('creates exactly one acknowledged linked retry across repository instances', async () => {
    await repository.prepareReceipt(
      preparation('receipt-uncertain-retry', 'candidate-uncertain-retry'),
    );
    const originalClaim = await repository.claimDispatch(
      'receipt-uncertain-retry',
      now + 1_000,
    );
    if (originalClaim.status !== 'claimed') throw new Error('expected dispatch claim');
    await repository.transitionReceipt(
      'receipt-uncertain-retry',
      { state: 'uncertain' },
      originalClaim.attemptToken,
    );
    await expect(repository.prepareLinkedRetry(
      'receipt-uncertain-retry',
      false as true,
    )).rejects.toThrow('explicit user acknowledgement');

    await repository.prepareReceipt({
      ...preparation('receipt-not-uncertain', 'candidate-not-uncertain'),
      projectId: 'project-other',
    });
    await expect(repository.prepareLinkedRetry(
      'receipt-not-uncertain',
      true,
    )).rejects.toThrow('terminal-uncertain');

    const left = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
    });
    const right = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
    });
    const attempts = await Promise.allSettled([
      left.prepareLinkedRetry('receipt-uncertain-retry', true),
      right.prepareLinkedRetry('receipt-uncertain-retry', true),
    ]);
    expect(attempts.filter((entry) => entry.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((entry) => entry.status === 'rejected')).toHaveLength(1);
    const fulfilled = attempts.find(
      (entry): entry is PromiseFulfilledResult<Awaited<
        ReturnType<GeneratedReferenceRepository['prepareLinkedRetry']>
      >> => entry.status === 'fulfilled',
    );
    if (!fulfilled) throw new Error('expected one linked retry');
    const retry = fulfilled.value;
    expect(retry).toMatchObject({
      schemaVersion: 2,
      state: 'prepared',
      projectId: 'project-1',
      predecessorReceiptId: 'receipt-uncertain-retry',
    });
    expect(retry.id).not.toBe('receipt-uncertain-retry');
    expect(await repository.getReceipt('receipt-uncertain-retry')).toMatchObject({
      state: 'uncertain',
      attemptToken: originalClaim.attemptToken,
    });
    await expect(repository.prepareLinkedRetry(
      'receipt-uncertain-retry',
      true,
    )).rejects.toThrow('already has a linked retry');

    const retryClaim = await repository.claimDispatch(retry.id, now + 2_000);
    if (retryClaim.status !== 'claimed') throw new Error('expected linked retry claim');
    expect(retryClaim.attemptToken).not.toBe(originalClaim.attemptToken);
    expect(retryClaim.receipt.id).toBe(retry.id);
    expect(await repository.listProjectOutstandingReceipts('project-1'))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: 'receipt-uncertain-retry',
          state: 'uncertain',
        }),
        expect.objectContaining({
          id: retry.id,
          state: 'dispatching',
          predecessorReceiptId: 'receipt-uncertain-retry',
        }),
      ]));
    expect(await repository.listProjectOutstandingReceipts('project-other'))
      .toEqual([expect.objectContaining({
        id: 'receipt-not-uncertain',
        state: 'prepared',
      })]);
    await repository.markResponseFailure(
      retry.id,
      retryClaim.attemptToken,
      'provider-rejected',
    );
    now += 31 * 24 * 60 * 60 * 1_000;
    await repository.garbageCollect();
    expect(await repository.getReceipt(retry.id)).toMatchObject({
      state: 'failed-response',
      predecessorReceiptId: 'receipt-uncertain-retry',
    });
    expect(await repository.getReceipt('receipt-uncertain-retry'))
      .toMatchObject({ state: 'uncertain' });
  });

  it('rejects missing or cross-project retry ancestry before creating a successor', async () => {
    const prepareUncertain = async (
      receiptId: string,
      candidateId: string,
      projectId: string,
    ): Promise<GenerationReceiptRecord> => {
      await repository.prepareReceipt({
        ...preparation(receiptId, candidateId),
        projectId,
      });
      const claim = await repository.claimDispatch(receiptId, now + 1_000);
      if (claim.status !== 'claimed') throw new Error('expected dispatch claim');
      return repository.transitionReceipt(
        receiptId,
        { state: 'uncertain' },
        claim.attemptToken,
      );
    };
    const root = await prepareUncertain(
      'receipt-lineage-root',
      'candidate-lineage-root',
      'project-lineage-a',
    );
    const crossProject = await prepareUncertain(
      'receipt-lineage-cross',
      'candidate-lineage-cross',
      'project-lineage-b',
    );
    if (crossProject.schemaVersion !== 2) throw new Error('expected v2 receipt');
    await putRaw(factory, databaseName, GENERATION_RECEIPTS_STORE, {
      ...crossProject,
      predecessorReceiptId: root.id,
    });
    await expect(repository.prepareLinkedRetry(crossProject.id, true))
      .rejects.toThrow('crosses a project');

    const missing = await prepareUncertain(
      'receipt-lineage-missing',
      'candidate-lineage-missing',
      'project-lineage-c',
    );
    if (missing.schemaVersion !== 2) throw new Error('expected v2 receipt');
    await putRaw(factory, databaseName, GENERATION_RECEIPTS_STORE, {
      ...missing,
      predecessorReceiptId: 'receipt-does-not-exist',
    });
    await expect(repository.prepareLinkedRetry(missing.id, true))
      .rejects.toThrow('missing predecessor');
  });

  it('caps linked retry ancestry before adding a seventeenth receipt', async () => {
    await repository.prepareReceipt({
      ...preparation('receipt-depth-0', 'candidate-depth-0'),
      projectId: 'project-depth',
    });
    const claim = await repository.claimDispatch('receipt-depth-0', now + 1_000);
    if (claim.status !== 'claimed') throw new Error('expected dispatch claim');
    const root = await repository.transitionReceipt(
      'receipt-depth-0',
      { state: 'uncertain' },
      claim.attemptToken,
    );
    if (root.schemaVersion !== 2) throw new Error('expected v2 receipt');
    const descendants: GenerationReceiptRecord[] = [];
    let predecessorReceiptId = root.id;
    for (let index = 1; index < 16; index += 1) {
      const descendant: GenerationReceiptRecord = {
        ...root,
        id: `receipt-depth-${index}`,
        idempotencyKey: `action-depth-${index}`,
        candidateId: `candidate-depth-${index}`,
        predecessorReceiptId,
        attemptToken: String.fromCharCode(65 + index).repeat(43),
        createdAt: root.createdAt + index,
        updatedAt: root.updatedAt + index,
        dispatchedAt: (root.dispatchedAt ?? root.createdAt) + index,
        uncertainAfter: (root.uncertainAfter ?? root.createdAt) + index,
      };
      descendants.push(descendant);
      predecessorReceiptId = descendant.id;
    }
    await putManyRaw(
      factory,
      databaseName,
      GENERATION_RECEIPTS_STORE,
      descendants,
    );
    await expect(repository.prepareLinkedRetry(predecessorReceiptId, true))
      .rejects.toThrow('too deep');
  });

  it('atomically stages exact bytes, candidate metadata, and a succeeded receipt', async () => {
    const staged = await stage('receipt-1', 'candidate-1');
    expect(staged.deduplicatedObject).toBe(false);
    expect(staged.receipt).toMatchObject({
      state: 'succeeded',
      candidateId: 'candidate-1',
      assetSha256: staged.object.sha256,
    });
    expect(await repository.getObject(staged.object.sha256)).toMatchObject({
      byteLength: pngFixture().size,
      mime: 'image/png',
      width: 2,
      height: 2,
    });
    expect(await repository.getCandidate('candidate-1')).toMatchObject({
      assetSha256: staged.object.sha256,
      projectId: 'project-1',
    });
    expect(await repository.listProjectCandidates('project-1')).toHaveLength(1);
  });

  it('rejects mismatched tokens and late output atomically', async () => {
    await repository.prepareReceipt(preparation('receipt-token', 'candidate-token'));
    const claim = await repository.claimDispatch('receipt-token', now + 1_000);
    if (claim.status !== 'claimed') throw new Error('expected dispatch claim');
    await expect(repository.stageSucceeded({
      receiptId: 'receipt-token',
      attemptToken: 'Z'.repeat(43),
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate('candidate-token'),
    })).rejects.toThrow('active dispatch attempt');
    expect(await getAllRaw(factory, databaseName, GENERATED_REFERENCE_OBJECTS_STORE)).toEqual([]);
    expect(await getAllRaw(factory, databaseName, GENERATED_REFERENCE_CANDIDATES_STORE)).toEqual([]);
    await expect(repository.transitionReceipt('receipt-token', {
      state: 'uncertain',
    }, 'Z'.repeat(43))).rejects.toThrow('does not own');
    await expect(repository.recordProviderRequestId(
      'receipt-token',
      'Z'.repeat(43),
      'wrong-token-request',
    )).rejects.toThrow('active dispatch');
    await repository.transitionReceipt('receipt-token', {
      state: 'uncertain',
    }, claim.attemptToken);
    await expect(repository.stageSucceeded({
      receiptId: 'receipt-token',
      attemptToken: claim.attemptToken,
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate('candidate-token'),
    })).rejects.toThrow('dispatching');
    expect(await getAllRaw(factory, databaseName, GENERATED_REFERENCE_OBJECTS_STORE)).toEqual([]);
    expect(await getAllRaw(factory, databaseName, GENERATED_REFERENCE_CANDIDATES_STORE)).toEqual([]);
  });

  it('requires candidate provenance and exact output to match the receipt binding', async () => {
    for (const suffix of ['a', 'b', 'c', 'd']) {
      const receiptId = `receipt-provenance-${suffix}`;
      const candidateId = `candidate-provenance-${suffix}`;
      await repository.prepareReceipt(preparation(receiptId, candidateId));
      const claim = await repository.claimDispatch(receiptId, now + 1_000);
      if (claim.status !== 'claimed') throw new Error('expected dispatch claim');
      const valid = await candidate(candidateId);
      let mismatched: GeneratedReferenceProvenance;
      if (suffix === 'a') {
        mismatched = { ...valid.provenance, receiptId: 'receipt-other' };
      } else if (suffix === 'b') {
        mismatched = { ...valid.provenance, requestFingerprint: 'd'.repeat(64) };
      } else if (suffix === 'c') {
        mismatched = {
          ...valid.provenance,
          binding: { ...valid.provenance.binding, provider: 'gemini' },
        };
      } else {
        mismatched = { ...valid.provenance, providerRequestId: 'wrong-provider-request' };
      }
      await expect(repository.stageSucceeded({
        receiptId,
        attemptToken: claim.attemptToken,
        blob: pngFixture(),
        mime: 'image/png',
        candidate: { ...valid, provenance: mismatched },
      })).rejects.toThrow(/correlation|fingerprint/);
    }
    expect(await getAllRaw(factory, databaseName, GENERATED_REFERENCE_OBJECTS_STORE)).toEqual([]);
    expect(await getAllRaw(factory, databaseName, GENERATED_REFERENCE_CANDIDATES_STORE)).toEqual([]);
  });

  it('refuses to stage a candidate across the receipt project boundary', async () => {
    const attemptToken = await dispatch(
      'receipt-project-boundary',
      'candidate-project-boundary',
    );
    await expect(repository.stageSucceeded({
      receiptId: 'receipt-project-boundary',
      attemptToken,
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate('candidate-project-boundary', {
        projectId: 'project-2',
      }),
    })).rejects.toThrow('Receipt correlation');
    expect(await repository.getCandidate('candidate-project-boundary')).toBeNull();
  });

  it('enforces provider and request-id uniqueness while dispatching', async () => {
    await repository.prepareReceipt(preparation('receipt-provider-a', 'candidate-provider-a'));
    await repository.prepareReceipt(preparation('receipt-provider-b', 'candidate-provider-b'));
    const first = await repository.claimDispatch('receipt-provider-a', now + 1_000);
    const second = await repository.claimDispatch('receipt-provider-b', now + 1_000);
    if (first.status !== 'claimed' || second.status !== 'claimed') {
      throw new Error('expected dispatch claims');
    }
    await repository.recordProviderRequestId(
      'receipt-provider-a',
      first.attemptToken,
      'provider-request-shared',
    );
    await expect(repository.recordProviderRequestId(
      'receipt-provider-b',
      second.attemptToken,
      'provider-request-shared',
    )).rejects.toThrow();
    expect(await repository.getReceipt('receipt-provider-b')).toMatchObject({
      providerRequestId: null,
      state: 'dispatching',
    });

    const geminiBinding = {
      ...preparation('unused-gemini', 'candidate-provider-c').binding,
      provider: 'gemini',
      model: 'imagen-4',
    };
    await repository.prepareReceipt({
      id: 'receipt-provider-c',
      idempotencyKey: 'action-provider-c',
      candidateId: 'candidate-provider-c',
      projectId: 'project-1',
      binding: geminiBinding,
    });
    const third = await repository.claimDispatch('receipt-provider-c', now + 1_000);
    if (third.status !== 'claimed') throw new Error('expected dispatch claim');
    await expect(repository.recordProviderRequestId(
      'receipt-provider-c',
      third.attemptToken,
      'provider-request-shared',
    )).resolves.toMatchObject({ providerRequestId: 'provider-request-shared' });
  });

  it('can atomically record a unique provider request id with success', async () => {
    await repository.prepareReceipt(preparation('receipt-success-id-a', 'candidate-success-id-a'));
    const first = await repository.claimDispatch('receipt-success-id-a', now + 1_000);
    if (first.status !== 'claimed') throw new Error('expected dispatch claim');
    await expect(repository.stageSucceeded({
      receiptId: 'receipt-success-id-a',
      attemptToken: first.attemptToken,
      providerRequestId: 'success-provider-request',
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate('candidate-success-id-a', {}, 'success-provider-request'),
    })).resolves.toMatchObject({
      receipt: { providerRequestId: 'success-provider-request', state: 'succeeded' },
    });

    await repository.prepareReceipt(preparation('receipt-success-id-b', 'candidate-success-id-b'));
    const second = await repository.claimDispatch('receipt-success-id-b', now + 1_000);
    if (second.status !== 'claimed') throw new Error('expected dispatch claim');
    await expect(repository.stageSucceeded({
      receiptId: 'receipt-success-id-b',
      attemptToken: second.attemptToken,
      providerRequestId: 'success-provider-request',
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate('candidate-success-id-b', {}, 'success-provider-request'),
    })).rejects.toThrow();
    expect(await repository.getCandidate('candidate-success-id-b')).toBeNull();
    expect(await repository.getReceipt('receipt-success-id-b')).toMatchObject({
      state: 'dispatching',
      providerRequestId: null,
    });
  });

  it('aborts the entire stage when receipt correlation fails', async () => {
    const attemptToken = await dispatch('receipt-bad', 'different-candidate');
    await expect(repository.stageSucceeded({
      receiptId: 'receipt-bad',
      attemptToken,
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate('candidate-bad'),
    })).rejects.toThrow('correlation');
    expect(await getAllRaw(factory, databaseName, GENERATED_REFERENCE_OBJECTS_STORE)).toEqual([]);
    expect(await getAllRaw(factory, databaseName, GENERATED_REFERENCE_CANDIDATES_STORE)).toEqual([]);
    expect(await repository.getReceipt('receipt-bad')).toMatchObject({ state: 'dispatching' });
  });

  it('deduplicates consistent objects and fails closed on inconsistent same-hash metadata', async () => {
    const first = await stage('receipt-1', 'candidate-1');
    now += 10;
    const second = await stage('receipt-2', 'candidate-2');
    expect(second.deduplicatedObject).toBe(true);
    expect(second.object.sha256).toBe(first.object.sha256);
    expect(second.object.createdAt).toBe(first.object.createdAt);
    expect(second.object).toEqual(first.object);
    expect(second.object).toEqual(await repository.getObject(first.object.sha256));
    expect(await getAllRaw(factory, databaseName, GENERATED_REFERENCE_OBJECTS_STORE)).toHaveLength(1);

    await putRaw(factory, databaseName, GENERATED_REFERENCE_OBJECTS_STORE, {
      ...first.object,
      width: first.object.width + 1,
    });
    now += 10;
    const thirdAttemptToken = await dispatch('receipt-3', 'candidate-3');
    await expect(repository.stageSucceeded({
      receiptId: 'receipt-3',
      attemptToken: thirdAttemptToken,
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate('candidate-3'),
    })).rejects.toBeInstanceOf(GeneratedReferenceCorruptionError);
    expect(await repository.getReceipt('receipt-3')).toMatchObject({ state: 'dispatching' });
  });

  it('keeps selected candidates, collects expiry, and deletes only the last object reference', async () => {
    const expiring = await stage('receipt-expiring', 'candidate-expiring', {
      expiresAt: now + 10,
    });
    now += 1;
    await stage('receipt-kept', 'candidate-kept', { expiresAt: now + 10 });
    await repository.keep('candidate-kept');
    now += 20;
    const gc = await repository.garbageCollect();
    expect(gc.expiredCandidates).toBe(1);
    expect(await repository.getCandidate('candidate-expiring')).toBeNull();
    expect(await repository.getCandidate('candidate-kept')).toMatchObject({ expiresAt: null });
    expect(await repository.getObject(expiring.object.sha256)).not.toBeNull();
    await repository.deleteCandidate('candidate-kept');
    expect(await repository.getObject(expiring.object.sha256)).toBeNull();
  });

  it('uses last-access order to cap unkept candidates at 32', async () => {
    for (let index = 0; index < 33; index += 1) {
      await stage(`receipt-${index}`, `candidate-${index}`, {
        displayName: `Reference ${index}`,
        expiresAt: now + 100_000,
      });
      now += 2;
    }
    await repository.touch('candidate-0');
    const gc = await repository.garbageCollect();
    expect(gc.lruCandidates).toBe(1);
    expect(await repository.getCandidate('candidate-0')).not.toBeNull();
    expect(await repository.getCandidate('candidate-1')).toBeNull();
    expect(await repository.listProjectCandidates('project-1')).toHaveLength(32);
  });

  it('runs GC and retries a quota-failed stage exactly once', async () => {
    await stage('receipt-expired', 'candidate-expired', { expiresAt: now + 1 });
    now += 2;
    const quotaAttemptToken = await dispatch('receipt-quota', 'candidate-quota');
    const attempts: number[] = [];
    const quotaRepository = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
      beforeStageAttempt: (attempt) => {
        attempts.push(attempt);
        if (attempt === 1) throw new DOMException('quota', 'QuotaExceededError');
      },
    });
    const result = await quotaRepository.stageSucceeded({
      receiptId: 'receipt-quota',
      attemptToken: quotaAttemptToken,
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate('candidate-quota'),
    });
    expect(result.receipt.state).toBe('succeeded');
    expect(attempts).toEqual([1, 2]);
    expect(await quotaRepository.getCandidate('candidate-expired')).toBeNull();
  });

  it('marks stale dispatches uncertain and never permits replay transitions', async () => {
    await repository.prepareReceipt(preparation('receipt-stale', 'candidate-stale'));
    const claimed = await repository.claimDispatch('receipt-stale', now + 10);
    if (claimed.status !== 'claimed') throw new Error('expected dispatch claim');
    now += 11;
    expect((await repository.garbageCollect()).staleReceiptsMarkedUncertain).toBe(1);
    expect(await repository.getReceipt('receipt-stale')).toMatchObject({
      state: 'uncertain',
      uncertainAfter: 1_010,
      attemptToken: claimed.attemptToken,
      requestFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
      binding: {
        provider: 'openai',
        model: 'gpt-image-1',
        promptSha256: PROMPT_SHA,
      },
    });
    expect((await repository.claimDispatch('receipt-stale', now + 10)).status).toBe('ineligible');
    await expect(repository.recordProviderRequestId(
      'receipt-stale',
      claimed.attemptToken,
      'late-provider-request',
    )).rejects.toThrow('active dispatch');
    await expect(repository.transitionReceipt('receipt-stale', {
      state: 'failed-response',
      failureCode: 'provider-timeout',
    }, claimed.attemptToken)).rejects.toThrow('Illegal');
  });

  it('rejects privacy-bearing image metadata before any atomic stage write', async () => {
    const attemptToken = await dispatch('receipt-private', 'candidate-private');
    await expect(repository.stageSucceeded({
      receiptId: 'receipt-private',
      attemptToken,
      blob: pngWithMetadataFixture('tEXt'),
      mime: 'image/png',
      candidate: await candidate('candidate-private'),
    })).rejects.toThrow('metadata');
    expect(await getAllRaw(factory, databaseName, GENERATED_REFERENCE_OBJECTS_STORE)).toEqual([]);
    expect(await getAllRaw(factory, databaseName, GENERATED_REFERENCE_CANDIDATES_STORE)).toEqual([]);
    expect(await repository.getReceipt('receipt-private')).toMatchObject({ state: 'dispatching' });
  });

  it('rejects illegal receipt transitions and raw transition metadata', async () => {
    await repository.prepareReceipt(preparation('receipt-illegal', 'candidate-illegal'));
    await expect(repository.transitionReceipt('receipt-illegal', {
      state: 'failed-response',
      failureCode: 'provider-rejected',
    }, 'A'.repeat(43))).rejects.toThrow('Illegal');
    await expect(repository.transitionReceipt('receipt-illegal', {
      state: 'cancelled-before-dispatch',
      rawError: 'private provider body',
    } as never)).rejects.toThrow('unknown');
    await repository.transitionReceipt('receipt-illegal', {
      state: 'failed-before-dispatch',
      failureCode: 'dispatch-unavailable',
    });
    expect((await repository.claimDispatch('receipt-illegal', now + 1_000)).status)
      .toBe('ineligible');
  });

  it('prunes resolved receipts by age while preserving uncertain receipts', async () => {
    await repository.prepareReceipt(preparation('receipt-old', 'candidate-old'));
    await repository.transitionReceipt('receipt-old', {
      state: 'failed-before-dispatch',
      failureCode: 'dispatch-unavailable',
    });
    await repository.prepareReceipt(preparation('receipt-uncertain', 'candidate-uncertain'));
    const uncertainClaim = await repository.claimDispatch('receipt-uncertain', now + 1);
    expect(uncertainClaim.status).toBe('claimed');
    now += 31 * 24 * 60 * 60 * 1_000;
    const result = await repository.garbageCollect();
    expect(result.prunedReceipts).toBe(1);
    expect(result.staleReceiptsMarkedUncertain).toBe(1);
    expect(await repository.getReceipt('receipt-old')).toBeNull();
    expect(await repository.getReceipt('receipt-uncertain')).toMatchObject({ state: 'uncertain' });
  });

  it('retains at most 100 recent resolved receipts', async () => {
    await repository.initialize();
    const template = await repository.prepareReceipt(
      preparation('resolved-template', 'candidate-template'),
    );
    await deleteRaw(factory, databaseName, GENERATION_RECEIPTS_STORE, template.id);
    await putManyRaw(
      factory,
      databaseName,
      GENERATION_RECEIPTS_STORE,
      Array.from({ length: 101 }, (_, index) => ({
        schemaVersion: 1,
        id: `resolved-${index}`,
        idempotencyKey: `resolved-action-${index}`,
        candidateId: `candidate-${index}`,
        binding: preparation(`binding-${index}`, `candidate-${index}`).binding,
        requestFingerprint: template.requestFingerprint,
        state: 'failed-before-dispatch',
        createdAt: now + index,
        updatedAt: now + index,
        dispatchedAt: null,
        uncertainAfter: null,
        attemptToken: null,
        providerRequestId: null,
        failureCode: 'dispatch-unavailable',
        assetSha256: null,
      })),
    );
    now += 200;
    expect((await repository.garbageCollect()).prunedReceipts).toBe(1);
    expect(await getAllRaw(factory, databaseName, GENERATION_RECEIPTS_STORE)).toHaveLength(100);
    expect(await repository.getReceipt('resolved-0')).toBeNull();
    expect(await repository.getReceipt('resolved-100')).not.toBeNull();
  });

  it('never prunes the succeeded receipt referenced by a retained candidate', async () => {
    const live = await stage('receipt-retained-lineage', 'candidate-retained-lineage', {
      expiresAt: null,
    });
    now += 31 * 24 * 60 * 60 * 1_000;
    await putManyRaw(
      factory,
      databaseName,
      GENERATION_RECEIPTS_STORE,
      Array.from({ length: 101 }, (_, index) => ({
        schemaVersion: 1,
        id: `newer-resolved-${index}`,
        idempotencyKey: `newer-resolved-action-${index}`,
        candidateId: `newer-candidate-${index}`,
        binding: live.receipt.binding,
        requestFingerprint: live.receipt.requestFingerprint,
        state: 'failed-before-dispatch',
        createdAt: now + index,
        updatedAt: now + index,
        dispatchedAt: null,
        uncertainAfter: null,
        attemptToken: null,
        providerRequestId: null,
        failureCode: 'dispatch-unavailable',
        assetSha256: null,
      })),
    );
    expect((await repository.garbageCollect()).prunedReceipts).toBeGreaterThan(0);
    expect(await repository.getReceipt('receipt-retained-lineage')).toMatchObject({
      state: 'succeeded',
      providerRequestId: 'request-receipt-retained-lineage',
      requestFingerprint: live.receipt.requestFingerprint,
    });
    expect(await repository.getCandidate('candidate-retained-lineage')).toMatchObject({
      provenance: {
        receiptId: 'receipt-retained-lineage',
        providerRequestId: 'request-receipt-retained-lineage',
        requestFingerprint: live.receipt.requestFingerprint,
        canonicalization: GENERATED_REFERENCE_CANONICALIZATION,
      },
    });
  });

  it('rehashes reads and reports byte corruption for both object and candidate loads', async () => {
    const staged = await stage('receipt-corrupt', 'candidate-corrupt');
    const bytes = new Uint8Array(await staged.object.blob.arrayBuffer());
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0xff;
    const corruptBlob = new Blob([bytes], { type: 'image/png' });
    expect(await sha256Blob(corruptBlob)).not.toBe(staged.object.sha256);
    await putRaw(factory, databaseName, GENERATED_REFERENCE_OBJECTS_STORE, {
      ...staged.object,
      blob: corruptBlob,
    });
    await expect(repository.getObject(staged.object.sha256))
      .rejects.toBeInstanceOf(GeneratedReferenceCorruptionError);
    await expect(repository.getCandidate('candidate-corrupt'))
      .rejects.toBeInstanceOf(GeneratedReferenceCorruptionError);
  });

  it('rejects raw receipt-binding corruption on get, claim, and stage authority paths', async () => {
    await repository.prepareReceipt(preparation('receipt-fingerprint-read', 'candidate-fingerprint-read'));
    const rawRead = (
      (await getAllRaw(factory, databaseName, GENERATION_RECEIPTS_STORE))
        .find((value) => (value as { id?: unknown }).id === 'receipt-fingerprint-read')
    ) as GenerationReceiptRecord;
    await putRaw(factory, databaseName, GENERATION_RECEIPTS_STORE, {
      ...rawRead,
      requestFingerprint: 'f'.repeat(64),
    });
    await expect(repository.getReceipt('receipt-fingerprint-read'))
      .rejects.toBeInstanceOf(GeneratedReferenceCorruptionError);
    await expect(repository.claimDispatch('receipt-fingerprint-read', now + 1_000))
      .rejects.toBeInstanceOf(GeneratedReferenceCorruptionError);

    await repository.prepareReceipt(preparation(
      'receipt-fingerprint-stage',
      'candidate-fingerprint-stage',
    ));
    const claim = await repository.claimDispatch('receipt-fingerprint-stage', now + 1_000);
    if (claim.status !== 'claimed') throw new Error('expected dispatch claim');
    const validCandidate = await candidate('candidate-fingerprint-stage');
    const rawStage = (
      (await getAllRaw(factory, databaseName, GENERATION_RECEIPTS_STORE))
        .find((value) => (value as { id?: unknown }).id === 'receipt-fingerprint-stage')
    ) as GenerationReceiptRecord;
    await putRaw(factory, databaseName, GENERATION_RECEIPTS_STORE, {
      ...rawStage,
      requestFingerprint: 'e'.repeat(64),
    });
    await expect(repository.stageSucceeded({
      receiptId: 'receipt-fingerprint-stage',
      attemptToken: claim.attemptToken,
      blob: pngFixture(),
      mime: 'image/png',
      candidate: validCandidate,
    })).rejects.toBeInstanceOf(GeneratedReferenceCorruptionError);
    expect(await getAllRaw(factory, databaseName, GENERATED_REFERENCE_CANDIDATES_STORE))
      .not.toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'candidate-fingerprint-stage' }),
      ]));
  });

  it('does not read, migrate, or modify a legacy library database', async () => {
    const legacyName = 'gimpshop-library';
    const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(legacyName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('projects', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    legacy.close();
    await repository.initialize();
    const untouched = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(legacyName, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    expect([...untouched.objectStoreNames]).toEqual(['projects']);
    untouched.close();
  });

  it('serializes concurrent candidate mutations without losing a touch or keep', async () => {
    await stage('receipt-race', 'candidate-race');
    now += 10;
    const [touched, kept] = await Promise.all([
      repository.touch('candidate-race'),
      repository.keep('candidate-race'),
    ]);
    expect(touched).not.toBeNull();
    expect(kept).not.toBeNull();
    expect(await repository.getCandidate('candidate-race')).toMatchObject({
      expiresAt: null,
      lastAccessedAt: now,
    });
  });

  it('retains shared unkept provenance when a kept reference makes bytes non-reclaimable', async () => {
    await stage('receipt-kept-shared', 'candidate-kept-shared');
    await repository.keep('candidate-kept-shared');
    now += 1;
    await stage('receipt-unkept-shared', 'candidate-unkept-shared');

    const pressureRepository = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
      gcMaxStoredBytesForTests: 0,
    });
    expect((await pressureRepository.garbageCollect()).lruCandidates).toBe(0);
    expect(await pressureRepository.getCandidate('candidate-kept-shared')).not.toBeNull();
    expect(await pressureRepository.getCandidate('candidate-unkept-shared')).not.toBeNull();

    await pressureRepository.prepareReceipt(preparation('receipt-quota-shared', 'candidate-quota-shared'));
    const sharedClaim = await pressureRepository.claimDispatch(
      'receipt-quota-shared',
      now + 1_000,
    );
    if (sharedClaim.status !== 'claimed') throw new Error('expected dispatch claim');
    const attempts: number[] = [];
    const quotaRepository = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
      gcMaxStoredBytesForTests: 0,
      beforeStageAttempt: (attempt) => {
        attempts.push(attempt);
        if (attempt === 1) throw new DOMException('quota', 'QuotaExceededError');
      },
    });
    await quotaRepository.stageSucceeded({
      receiptId: 'receipt-quota-shared',
      attemptToken: sharedClaim.attemptToken,
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate('candidate-quota-shared'),
    });
    expect(attempts).toEqual([1, 2]);
    expect(await quotaRepository.getCandidate('candidate-unkept-shared')).toMatchObject({
      provenance: { binding: { promptSha256: PROMPT_SHA } },
    });
  });

  it('evicts a complete unkept reference group when its object bytes are reclaimable', async () => {
    const staged = await stage('receipt-byte-pressure', 'candidate-byte-pressure');
    const pressureRepository = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
      gcMaxStoredBytesForTests: 0,
    });
    expect(await pressureRepository.garbageCollect()).toMatchObject({
      lruCandidates: 1,
      deletedObjects: 1,
    });
    expect(await pressureRepository.getCandidate('candidate-byte-pressure')).toBeNull();
    expect(await pressureRepository.getObject(staged.object.sha256)).toBeNull();
  });

  it('orders object-group LRU by the most recently accessed deduplicated reference', async () => {
    await stage('receipt-group-a-old', 'candidate-group-a-old');
    now += 100;
    const jpegBinding = {
      ...preparation('unused-jpeg', 'candidate-group-b').binding,
      output: {
        ...preparation('unused-jpeg', 'candidate-group-b').binding.output,
        mime: 'image/jpeg' as const,
      },
    };
    await repository.prepareReceipt({
      id: 'receipt-group-b',
      idempotencyKey: 'action-group-b',
      candidateId: 'candidate-group-b',
      projectId: 'project-1',
      binding: jpegBinding,
    });
    const jpegClaim = await repository.claimDispatch('receipt-group-b', now + 1_000);
    if (jpegClaim.status !== 'claimed') throw new Error('expected dispatch claim');
    const jpegStaged = await repository.stageSucceeded({
      receiptId: 'receipt-group-b',
      attemptToken: jpegClaim.attemptToken,
      blob: jpegFixture(),
      mime: 'image/jpeg',
      candidate: await candidate('candidate-group-b'),
    });
    now += 100;
    const pngFresh = await stage('receipt-group-a-fresh', 'candidate-group-a-fresh');
    const pressureRepository = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
      gcMaxStoredBytesForTests: Math.max(pngFresh.object.byteLength, jpegStaged.object.byteLength),
    });
    expect(await pressureRepository.garbageCollect()).toMatchObject({
      lruCandidates: 1,
      deletedObjects: 1,
    });
    expect(await pressureRepository.getCandidate('candidate-group-b')).toBeNull();
    expect(await pressureRepository.getCandidate('candidate-group-a-old')).not.toBeNull();
    expect(await pressureRepository.getCandidate('candidate-group-a-fresh')).not.toBeNull();
  });

  it('uses targeted object gets for candidate and project reads', async () => {
    await stage('receipt-targeted-read', 'candidate-targeted-read');
    const db = await openRaw(factory, databaseName);
    const rawStore = db.transaction(GENERATED_REFERENCE_OBJECTS_STORE)
      .objectStore(GENERATED_REFERENCE_OBJECTS_STORE);
    type ObjectStorePrototype = {
      getAll(
        query?: IDBValidKey | IDBKeyRange | null,
        count?: number,
      ): IDBRequest<unknown[]>;
    };
    const prototype = Object.getPrototypeOf(rawStore) as ObjectStorePrototype;
    const originalGetAll = prototype.getAll;
    prototype.getAll = function forbiddenObjectGetAll(
      this: IDBObjectStore,
      query?: IDBValidKey | IDBKeyRange | null,
      count?: number,
    ): IDBRequest<unknown[]> {
      if (this.name === GENERATED_REFERENCE_OBJECTS_STORE) {
        throw new Error('objects.getAll must not be used for targeted reads');
      }
      return originalGetAll.call(this, query, count);
    };
    db.close();
    try {
      await expect(repository.getCandidate('candidate-targeted-read')).resolves.toMatchObject({
        id: 'candidate-targeted-read',
      });
      await expect(repository.listProjectCandidates('project-1')).resolves.toHaveLength(1);
    } finally {
      prototype.getAll = originalGetAll;
    }
  });

  it('uses one candidate/object snapshot across a concurrent cross-instance delete', async () => {
    await stage('receipt-read-race', 'candidate-read-race');
    let snapshotReachedResolve: (() => void) | undefined;
    const snapshotReached = new Promise<void>((resolve) => {
      snapshotReachedResolve = resolve;
    });
    let resumeResolve: (() => void) | undefined;
    const resume = new Promise<void>((resolve) => {
      resumeResolve = resolve;
    });
    const reader = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
      afterCandidateReadSnapshot: async () => {
        snapshotReachedResolve?.();
        await resume;
      },
    });
    const deleter = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
    });
    const read = reader.getCandidate('candidate-read-race');
    await snapshotReached;
    await deleter.deleteCandidate('candidate-read-race');
    resumeResolve?.();
    await expect(read).resolves.toMatchObject({ id: 'candidate-read-race' });
    expect(await deleter.getCandidate('candidate-read-race')).toBeNull();
  });

  it('uses one list/object snapshot across concurrent GC deletion', async () => {
    await stage('receipt-list-race', 'candidate-list-race', { expiresAt: now + 1 });
    let snapshotReachedResolve: (() => void) | undefined;
    const snapshotReached = new Promise<void>((resolve) => {
      snapshotReachedResolve = resolve;
    });
    let resumeResolve: (() => void) | undefined;
    const resume = new Promise<void>((resolve) => {
      resumeResolve = resolve;
    });
    const reader = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
      afterCandidateReadSnapshot: async () => {
        snapshotReachedResolve?.();
        await resume;
      },
    });
    const collector = new GeneratedReferenceRepository({
      databaseName,
      indexedDb: factory,
      now: () => now,
      canonicalizer: async () => pngFixture(),
    });
    const read = reader.listProjectCandidates('project-1');
    await snapshotReached;
    now += 2;
    await collector.garbageCollect();
    resumeResolve?.();
    await expect(read).resolves.toEqual([
      expect.objectContaining({ id: 'candidate-list-race' }),
    ]);
    expect(await collector.listProjectCandidates('project-1')).toEqual([]);
  });

  it('repository staging fails closed when pixel canonicalization is unavailable', async () => {
    const noCanonicalizer = new GeneratedReferenceRepository({
      databaseName: `${databaseName}-no-canonicalizer`,
      indexedDb: factory,
      now: () => now,
    });
    await noCanonicalizer.prepareReceipt(preparation(
      'receipt-no-canonicalizer',
      'candidate-no-canonicalizer',
    ));
    const claim = await noCanonicalizer.claimDispatch(
      'receipt-no-canonicalizer',
      now + 1_000,
    );
    if (claim.status !== 'claimed') throw new Error('expected dispatch claim');
    await expect(noCanonicalizer.stageSucceeded({
      receiptId: 'receipt-no-canonicalizer',
      attemptToken: claim.attemptToken,
      blob: pngFixture(),
      mime: 'image/png',
      candidate: await candidate(
        'candidate-no-canonicalizer',
        {},
        undefined,
        noCanonicalizer,
      ),
    })).rejects.toThrow(/decoder|canonicalization/);
  });
});
