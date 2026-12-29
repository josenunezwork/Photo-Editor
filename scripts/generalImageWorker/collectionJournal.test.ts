import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile, rm, stat, utimes, writeFile, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  collectionJournalCapacityForMembers,
  collectionJournalErrorReason,
  openCollectionJournal,
  setAsideDamagedCollectionJournal,
  type CollectionJournal,
  type CollectionJournalEvent,
} from './collectionJournal';
import { answerCollectionJournalSetAside, openCollectionJournalState } from './collectionJournalState';
import { parseCollectionJournalProblemHeader, parseCollectionJournalSetAsideResponse } from '@/lib/automation/generalImage/collectionJournalProblem';
import {
  createGeneralImageMethodReferenceWitnessFromCollection,
  digestGeneralImageMethodReferenceWitness,
} from '@/lib/automation/generalImage/methodReferenceWitness';
import {
  digestGeneralImagePreparedReferenceSupportKey,
  summarizeGeneralImageMethodRegionPreparation,
  digestGeneralImageMethodRegionPreparationSupportKey,
} from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import {
  GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA,
  GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION,
  GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_RECEIPT_SCHEMA,
  GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION,
  GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA,
  GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION,
  GENERAL_IMAGE_METHOD_REGION_PREPARATION_PROOF_REVISION,
  type GeneralImageMethodRegionPreparationResult,
} from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import {
  parseGeneralImageCollectionResultIdentity,
  verifyGeneralImageCollectionResultIdentity,
} from '@/lib/automation/generalImage/collection/collectionReceiptProtocol';
import { CollectionReferenceRegistry } from './collectionReferenceRegistry';
import {
  digestGeneralImageCollectionReferenceSet,
} from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import {
  GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,
  GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,
  GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID,
  type GeneralImageCollectionReferencePolicy,
  type GeneralImageCollectionReferenceRegistrationRequest,
} from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import {
  supportsGeneralImageCollectionSampleTrialBudget,
} from '@/lib/automation/generalImage/collection/collectionRepairBudget';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import {
  digestGeneralImageCollectionSampleSheet,
} from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import {
  GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,
  GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE,
} from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import {
  digestGeneralImageCollectionSelectionPolicy,
  parseGeneralImageCollectionSelectionResult,
  verifyGeneralImageCollectionSelectionResult,
} from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import { observedGeneralImageModelCost } from './modelObservedCost';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import {
  summarizeGeneralImageCollectionRepairVariant,
} from '@/lib/automation/generalImage/collection/collectionRepairProtocol';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import {
  createGeneralImagePreview,
  createGeneralImagePreviewCrop,
  decodeGeneralImagePixels,
  encodeGeneralImagePixels,
} from '@/lib/automation/generalImage/pixels';
import {
  digestGeneralImageMethodDefinition,
  digestGeneralImageMethodInvocation,
} from '@/lib/automation/generalImage/methodProtocol';
import {
  digestGeneralImageCollectionManifest,
  digestGeneralImageCollectionReviewReceipt,
} from '@/lib/automation/generalImage/collection/collectionProtocol';
import type {
  GeneralImageCollectionManifest,
  GeneralImageCollectionParentRequest,
  GeneralImageCollectionExecutionBinding,
} from '@/lib/automation/generalImage/collection/collectionTypes';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImageModelTurnResult,
  type GeneralImageWorkerStatus,
  type GeneralImageAsset,
} from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { GeneralImageChildCapacity } from './childCapacity';
import { GeneralImageCollectionBroker } from './collectionBroker';
import { Buffer } from 'node:buffer';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { GENERAL_IMAGE_COLLECTION_DECODE_REVISION } from '@/lib/automation/generalImage/collection/collectionTypes';
import { CollectionRepairVariants } from './collectionRepair';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type {
  GeneralImageCollectionRepairModelRequest,
} from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import {
  collectionRepairUsageOverage,
  prepareGeneralImageCollectionRepairModelContract,
  validateGeneralImageCollectionRepairModelDecision,
} from './collectionRepairModelContract';
import type {
  GeneralImageCollectionSampleModelRequest,
} from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import {
  prepareGeneralImageCollectionSampleModelContract,
  validateGeneralImageCollectionSampleModelDecision,
} from './collectionSampleSelectionModelContract';

const directories: string[] = [], journals: CollectionJournal[] = [];
const hash = (letter: string) => letter.repeat(64);
async function location() { const path = await mkdtemp(join(tmpdir(), 'collection-journal-')); directories.push(path); return join(path, 'collection.jsonl'); }
async function opened(path: string, options?: Parameters<typeof openCollectionJournal>[1]) { const journal = await openCollectionJournal(path, options); journals.push(journal); return journal; }
const admission = (collectionId = 'collection-1', memberCount = 3): Extract<CollectionJournalEvent, { kind: 'admission' }> => {
  const capacity = collectionJournalCapacityForMembers(memberCount);
  return { kind: 'admission', eventId: `admit-${collectionId}`, collectionId, ledgerId: `ledger-${collectionId}`, manifestDigest: hash('a'), memberCount, modelMicros: 100, imageMicros: 100, totalMicros: 200, canaryMemberId: 'member-0', reservedEvents: capacity.events, reservedBytes: capacity.bytes };
};
const epoch = (executionEpoch: number, collectionId = 'collection-1'): CollectionJournalEvent => ({ kind: 'epoch', eventId: `epoch-${executionEpoch}-${collectionId}`, collectionId, executionEpoch, admissionId: `grant-${executionEpoch}-${collectionId}`, authorizedMemberIdsDigest: hash('b') });
const attempt = (index: number, heldModelMicros: number, heldImageMicros: number, executionEpoch = 1): Extract<CollectionJournalEvent, { kind: 'attempt' }> => ({ kind: 'attempt', eventId: `attempt-${index}`, collectionId: 'collection-1', executionEpoch, memberId: `member-${index}`, index, attemptId: `attempt-${index}`, taskId: `task-${index}`, sourcePixelDigest: hash('c'), originalSha256: hash('d'), invocationDigest: hash('e'), deadlineAt: Date.now() + 600000, heldModelMicros, heldImageMicros });
const charge = (index: number, category: 'model' | 'image', amountMicros: number): Extract<CollectionJournalEvent, { kind: 'charge' }> => ({ kind: 'charge', eventId: `charge-${index}-${category}`, collectionId: 'collection-1', attemptId: `attempt-${index}`, reservationId: `reservation-${index}-${category}`, category, amountMicros });
const terminal = (index: number, retainedModelMicros: number, retainedImageMicros: number, conclusive = true): Extract<CollectionJournalEvent, { kind: 'terminal' }> => ({ kind: 'terminal', eventId: `terminal-${index}`, collectionId: 'collection-1', attemptId: `attempt-${index}`, outcome: conclusive ? 'ready' : 'unresolved', retainedModelMicros, retainedImageMicros, conclusive, candidatePixelDigest: conclusive ? hash('f') : null, reviewReceiptId: conclusive ? hash('1') : null });
const continueEvent: CollectionJournalEvent = { kind: 'continue', eventId: 'continue-1', collectionId: 'collection-1', canaryAttemptId: 'attempt-0', candidatePixelDigest: hash('f'), reviewReceiptId: hash('1') };
async function admitted(journal: CollectionJournal) { await journal.reserveCapacity('collection-1', 3); await journal.record(admission()); await journal.record(epoch(1)); }
afterEach(async () => { await Promise.all(journals.splice(0).map(journal => journal.close())); await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

describe('durable collection authority journal', () => {
  it('requires capacity before admission and reserves two maximum collections without overcommitting a third', async () => {
    const journal = await opened(await location());
    await expect(journal.record(admission())).rejects.toThrow();
    await journal.reserveCapacity('large-a', 500); await journal.reserveCapacity('large-a', 500);
    await journal.reserveCapacity('large-b', 500);
    await expect(journal.reserveCapacity('large-c', 500)).rejects.toThrow();
    await expect(journal.reserveCapacity('large-a', 499)).rejects.toThrow();
    expect(collectionJournalCapacityForMembers(500)).toEqual({ events: 32016, bytes: 65568768 });
    expect(() => collectionJournalCapacityForMembers(501)).toThrow();
  });
  it('acknowledges only durable ordered records and keeps the operator file private', async () => {
    const path = await location(), journal = await opened(path);
    await journal.reserveCapacity('collection-1', 3);
    await Promise.all([journal.record(admission()), journal.record(epoch(1)), journal.record(attempt(0, 30, 40)), journal.record(charge(0, 'model', 10))]);
    const records = (await readFile(path, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { sequence: number; event: CollectionJournalEvent });
    expect(records.map(record => record.sequence)).toEqual([1, 2, 3, 4]);
    expect(records.map(record => record.event.kind)).toEqual(['admission', 'epoch', 'attempt', 'charge']);
    expect(journal.eventsSince(2).map(event => event.kind)).toEqual(['attempt', 'charge']); expect(journal.eventsSince(4)).toEqual([]);
    expect(() => journal.eventsSince(-1)).toThrow(); expect(() => journal.eventsSince(5)).toThrow();
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(join(path, '..'))).mode & 0o777).toBe(0o700);
    await journal.record(charge(0, 'model', 10)); expect(journal.events()).toHaveLength(4);
    await expect(journal.record({ ...charge(0, 'model', 10), amountMicros: 11 } as CollectionJournalEvent)).rejects.toThrow();
  });
  it('reconstructs held spending and member tombstones across restart without restoring an epoch', async () => {
    const path = await location(), journal = await opened(path); await admitted(journal);
    await journal.record(attempt(0, 30, 40)); await journal.record(charge(0, 'model', 10)); await journal.record(charge(0, 'image', 20)); await journal.record(terminal(0, 10, 20)); await journal.record(continueEvent);
    await journal.record(attempt(1, 50, 60)); await journal.record(charge(1, 'model', 20)); await journal.record(charge(1, 'image', 40)); await journal.close();
    const replay = await opened(path); expect(replay.events().at(-1)).toMatchObject({ kind: 'stop', executionEpoch: 1 });
    await expect(replay.record(attempt(2, 1, 1))).rejects.toThrow(); await replay.record(epoch(2));
    await expect(replay.record({ ...attempt(1, 1, 1, 2), eventId: 'replayed-member', attemptId: 'new-attempt', taskId: 'new-task' })).rejects.toThrow();
    await expect(replay.record(attempt(2, 50, 20, 2))).rejects.toThrow();
    await replay.record(attempt(2, 40, 20, 2));
    expect(replay.events().filter(event => event.kind === 'charge')).toHaveLength(4);
  });
  it('opens again after every restart that had to stop a running set, also with a stop written in the old field order', async () => {
    const path = await location(); let journal = await opened(path); await admitted(journal); await journal.close();
    for (let start = 0; start < 3; start += 1) { journal = await opened(path); await journal.close(); }
    const lines = (await readFile(path, 'utf8')).trim().split('\n'), stop = JSON.parse(lines.pop()!) as { sequence: number; previous: string; event: { eventId: string; collectionId: string; executionEpoch: number } };
    const { eventId, collectionId, executionEpoch } = stop.event, payload = { version: 1, sequence: stop.sequence, previous: stop.previous, event: { kind: 'stop', eventId, collectionId, executionEpoch } };
    const old = JSON.stringify({ ...payload, hash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') });
    await writeFile(path, `${[...lines, old].join('\n')}\n`);
    journal = await opened(path); expect(journal.events().map(event => event.kind)).toEqual(['admission', 'epoch', 'stop']); await journal.close();
    await writeFile(path, `${[...lines, old.replace('"executionEpoch":1', '"executionEpoch":2')].join('\n')}\n`);
    await expect(openCollectionJournal(path)).rejects.toThrow();
  });
  it('takes back half a record when the disk is full, writes no more, and opens again with every confirmed record', async () => {
    const path = await location(), journal = await opened(path); await admitted(journal); const confirmed = await readFile(path, 'utf8');
    const probe = await open(path, 'r'), prototype = Object.getPrototypeOf(probe) as FileHandle; await probe.close();
    const write = prototype.write; let calls = 0;
    const spy = vi.spyOn(prototype, 'write').mockImplementation(function (this: FileHandle, ...input: unknown[]) {
      calls += 1;
      if (calls > 1) return Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' }));
      return (write as (...values: unknown[]) => Promise<never>).call(this, input[0], input[1], 40);
    } as never);
    try { await expect(journal.record(attempt(0, 10, 10))).rejects.toThrow(); } finally { spy.mockRestore(); }
    expect(calls).toBe(2); expect(await readFile(path, 'utf8')).toBe(confirmed);
    await expect(journal.record(attempt(0, 10, 10))).rejects.toThrow(); await journal.close();
    const again = await opened(path); expect(again.events().map(event => event.kind)).toEqual(['admission', 'epoch', 'stop']);
  });
  it('takes over a lock whose process number now belongs to a program started later, and never one that may be its owner', async () => {
    const path = await location(), owner = `${path}.lock/owner`;
    await mkdir(`${path}.lock`, { mode: 0o700 }); await writeFile(owner, JSON.stringify({ pid: process.pid, token: 'gone' }));
    await expect(openCollectionJournal(path)).rejects.toThrow(); expect(await readFile(owner, 'utf8')).toContain('gone');
    const before = new Date(Date.now() - process.uptime() * 1000 - 600_000); await utimes(owner, before, before);
    const journal = await opened(path); await expect(openCollectionJournal(path)).rejects.toThrow(); await admitted(journal);
  });
  it('rejects canary bypass, undersettled charges, uncertain refunds and reused identities', async () => {
    const journal = await opened(await location()); await admitted(journal);
    await expect(journal.record(attempt(1, 10, 10))).rejects.toThrow(); await journal.record(attempt(0, 30, 40));
    await journal.record(charge(0, 'model', 10)); await journal.record(charge(0, 'image', 20));
    await expect(journal.record(terminal(0, 9, 20))).rejects.toThrow(); await expect(journal.record(terminal(0, 10, 20, false))).rejects.toThrow();
    await expect(journal.record(continueEvent)).rejects.toThrow(); await journal.record(terminal(0, 10, 20)); await journal.record(continueEvent);
    await expect(journal.record({ ...attempt(1, 10, 10), taskId: 'task-0' })).rejects.toThrow(); await journal.record(attempt(1, 10, 10));
    await expect(journal.record({ ...charge(1, 'model', 5), reservationId: 'reservation-0-model' })).rejects.toThrow();
  });
  it('records observed overage in full and closes future attempt admission', async () => {
    const journal = await opened(await location()); await admitted(journal); await journal.record(attempt(0, 30, 40)); await journal.record(charge(0, 'model', 10));
    await journal.record(terminal(0, 150, 40)); await expect(journal.record(continueEvent)).rejects.toThrow();
    await journal.record({ kind: 'stop', eventId: 'stop-1', collectionId: 'collection-1', executionEpoch: 1 }); await expect(journal.record(epoch(2))).rejects.toThrow();
    expect(journal.events()).toContainEqual(terminal(0, 150, 40));
  });
  it('retains every task and member tombstone after terminal retirement', async () => {
    const members = 60; // Nothing changes with the count but the time: a record costs more as the journal grows.
    const journal = await opened(await location()); await journal.reserveCapacity('collection-1', members);
    await journal.record({ ...admission('collection-1', members), modelMicros: members, imageMicros: 0, totalMicros: members }); await journal.record(epoch(1));
    for (let index = 0; index < members; index += 1) {
      await journal.record(attempt(index, 1, 0)); await journal.record(charge(index, 'model', 1)); await journal.record(terminal(index, 1, 0));
      if (index === 0) await journal.record(continueEvent);
      await journal.record({ kind: 'retire', eventId: `retire-${index}`, collectionId: 'collection-1', attemptId: `attempt-${index}`, taskId: `task-${index}` });
    }
    expect(journal.events().filter(event => event.kind === 'retire')).toHaveLength(members);
    await journal.record({ kind: 'stop', eventId: 'stop-1', collectionId: 'collection-1', executionEpoch: 1 }); await journal.record(epoch(2));
    await expect(journal.record({ ...attempt(29, 0, 0, 2), eventId: 'replayed-middle', attemptId: 'new-attempt', taskId: 'new-task' })).rejects.toThrow();
    await expect(journal.record({ ...attempt(members - 1, 0, 0, 2), eventId: 'replayed-last', memberId: 'new-member', index: members - 1, attemptId: 'new-attempt', taskId: 'new-task' })).rejects.toThrow();
  });
  it('rejects hidden metadata, corrupted tails and a second live writer without dropping evidence', async () => {
    const path = await location(), journal = await opened(path); await admitted(journal);
    await expect(journal.record({ ...attempt(0, 10, 10), filename: '/private/source.png' } as CollectionJournalEvent)).rejects.toThrow();
    await expect(openCollectionJournal(path)).rejects.toThrow(); await journal.close();
    const content = await readFile(path, 'utf8'); await writeFile(path, content + '{incomplete');
    await expect(openCollectionJournal(path)).rejects.toThrow(); expect(await readFile(path, 'utf8')).toBe(content + '{incomplete');
  });
  it('reclaims unused room from finished sets on live writes and replay while preserving late-record room', async () => {
    const path = await location(); let journal = await opened(path);
    // Five sets of 300 photos exceed the single-file 128,000-record reservation limit when room is never reclaimed (3 x 19,216 = 57,648; 5 x 19,216 = 96,080; 7 x 19,216 = 134,512 > 128,000).
    for (let set = 0; set < 7; set += 1) {
      const id = `set-${set}`;
      await journal.reserveCapacity(id, 300);
      await journal.record(admission(id, 300));
      await journal.record(epoch(1, id));
      await journal.record({ ...attempt(0, 10, 20), eventId: `att-${set}`, collectionId: id, attemptId: `att-${set}`, taskId: `task-${set}` });
      await journal.record({ ...charge(0, 'image', 20), eventId: `chg-${set}`, collectionId: id, attemptId: `att-${set}`, reservationId: `res-${set}` });
      // Non-conclusive canary settles the set: no other photo in this set can ever be attempted.
      await journal.record({ ...terminal(0, 10, 20, false), eventId: `term-${set}`, collectionId: id, attemptId: `att-${set}` });
    }
    // Late records (`image-overage`, `retire`, `stop`) still fit on the first settled set after six more sets used the reclaimed room.
    await journal.record({ kind: 'image-overage', eventId: 'late-overage', collectionId: 'set-0', attemptId: 'att-0', reservationId: 'res-0', receipt: { chargedMicros: 25, reservedMicros: 20, costStatus: 'actual', usage: { textInputTokens: 1, imageInputTokens: 1, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1 } } });
    await journal.record({ kind: 'retire', eventId: 'late-retire', collectionId: 'set-0', attemptId: 'att-0', taskId: 'task-0' });
    await journal.record({ kind: 'stop', eventId: 'late-stop', collectionId: 'set-0', executionEpoch: 1 });
    await journal.close();
    // Replay applies the same settlement rule so the journal reopens cleanly and still refuses three simultaneous unfinished 500-photo sets.
    journal = await opened(path);
    await journal.reserveCapacity('live-a', 500);
    await journal.reserveCapacity('live-b', 500);
    await expect(journal.reserveCapacity('live-c', 500)).rejects.toSatisfy((err: unknown) => collectionJournalErrorReason(err) === 'full');
  });
  it('rotates to a new journal segment when maxCollections is full while keeping prior ids readable and enforceable', async () => {
    const path = await location(); let journal = await opened(path, { maxCollections: 3 });
    for (let set = 0; set < 5; set += 1) {
      const id = `rot-${set}`;
      await journal.reserveCapacity(id, 1);
      await journal.record(admission(id, 1));
      await journal.record(epoch(1, id));
      await journal.record({ ...attempt(0, 1, 0), eventId: `rot-att-${set}`, collectionId: id, attemptId: `rot-att-${set}`, taskId: `rot-task-${set}` });
      await journal.record({ ...charge(0, 'model', 1), eventId: `rot-chg-${set}`, collectionId: id, attemptId: `rot-att-${set}`, reservationId: `rot-res-${set}` });
      await journal.record({ ...terminal(0, 1, 0, true), eventId: `rot-term-${set}`, collectionId: id, attemptId: `rot-att-${set}` });
    }
    expect((await stat(`${path}.2`)).isFile()).toBe(true);
    // Late records for segment-1 sets still append to segment 1, and cross-segment id reuse is refused.
    await journal.record({ kind: 'retire', eventId: 'rot-retire-0', collectionId: 'rot-0', attemptId: 'rot-att-0', taskId: 'rot-task-0' });
    await journal.reserveCapacity('rot-dup', 1);
    await expect(journal.record({ ...admission('rot-dup', 1), ledgerId: 'ledger-rot-0' })).rejects.toThrow();
    await journal.close();
    // Reopen replays both segments and preserves every event and tombstone.
    journal = await opened(path, { maxCollections: 3 });
    expect(journal.events().filter(event => event.kind === 'admission')).toHaveLength(5);
    await journal.close();
    // A missing middle segment fails closed as damaged.
    await writeFile(`${path}.4`, '', { mode: 0o600 });
    await expect(openCollectionJournal(path, { maxCollections: 3 })).rejects.toSatisfy((err: unknown) => collectionJournalErrorReason(err) === 'damaged');
  });
  it('recovers an empty lock file and an interrupted dead-lock takeover while refusing live locks as in-use', async () => {
    const emptyLockPath = await location();
    await mkdir(`${emptyLockPath}.lock`, { mode: 0o700 });
    await writeFile(`${emptyLockPath}.lock/owner`, '');
    const recoveredEmpty = await opened(emptyLockPath);
    await admitted(recoveredEmpty);
    await expect(openCollectionJournal(emptyLockPath)).rejects.toSatisfy((err: unknown) => collectionJournalErrorReason(err) === 'in-use');
    await recoveredEmpty.close();

    const midReclaimPath = await location();
    await mkdir(`${midReclaimPath}.lock`, { mode: 0o700 });
    await writeFile(`${midReclaimPath}.lock/owner`, JSON.stringify({ pid: 99999999, token: 'dead-owner' }));
    await writeFile(`${midReclaimPath}.lock/reclaim`, '');
    const recoveredReclaim = await opened(midReclaimPath);
    await admitted(recoveredReclaim);
    await recoveredReclaim.close();

    const reclaimOnlyPath = await location();
    await mkdir(`${reclaimOnlyPath}.lock`, { mode: 0o700 });
    await writeFile(`${reclaimOnlyPath}.lock/reclaim`, JSON.stringify({ pid: 99999999, token: 'dead-reclaim' }));
    const recoveredReclaimOnly = await opened(reclaimOnlyPath);
    await admitted(recoveredReclaimOnly);
    await recoveredReclaimOnly.close();

    // A live reclaim in progress is never stolen.
    const liveReclaimPath = await location();
    await mkdir(`${liveReclaimPath}.lock`, { mode: 0o700 });
    await writeFile(`${liveReclaimPath}.lock/reclaim`, JSON.stringify({ pid: process.pid, token: 'live-reclaim' }));
    await expect(openCollectionJournal(liveReclaimPath)).rejects.toSatisfy((err: unknown) => collectionJournalErrorReason(err) === 'in-use');
  });
  it('reports typed journal reasons and moves a damaged file aside unchanged only on explicit set-aside', async () => {
    const path = await location();
    const first = await opened(path); await admitted(first);
    const inUseState = await openCollectionJournalState(path);
    expect(parseCollectionJournalProblemHeader(inUseState.statusHeader())).toEqual({ kind: 'in-use' });
    expect(await inUseState.setAside()).toBeNull();
    await first.close();

    // Healthy journal cannot be set aside.
    await expect(setAsideDamagedCollectionJournal(path)).rejects.toThrow();

    // Cut last line: refused on open, bytes kept unchanged, reports damaged;set-aside, and recovers on explicit set-aside.
    const damagedBytes = `${await readFile(path, 'utf8')}{cut-by-power-loss`;
    await writeFile(path, damagedBytes);
    const damagedState = await openCollectionJournalState(path);
    expect(damagedState.journal()).toBeUndefined();
    expect(parseCollectionJournalProblemHeader(damagedState.statusHeader())).toEqual({ kind: 'damaged', canSetAside: true });
    expect(await readFile(path, 'utf8')).toBe(damagedBytes);

    let readyJournal: CollectionJournal | undefined;
    const reply = await answerCollectionJournalSetAside(damagedState, { version: 'general-image-v13' }, journal => { readyJournal = journal; });
    expect(reply.status).toBe(200);
    expect(parseCollectionJournalSetAsideResponse(reply.body)).toEqual({ version: 'general-image-v13', ready: true });
    expect(readyJournal).toBeDefined();
    expect(damagedState.statusHeader()).toBeNull();
    // Archived file exists beside the journal with the exact damaged bytes intact.
    const { readdir } = await import('node:fs/promises');
    const dir = join(path, '..');
    const archivedName = (await readdir(dir)).find(name => name.startsWith('collection.jsonl.damaged-'));
    expect(archivedName).toBeDefined();
    expect(await readFile(join(dir, archivedName!), 'utf8')).toBe(damagedBytes);
    await admitted(readyJournal!);
    await damagedState.close();
  });
});

const negative: Extract<CollectionJournalEvent, { kind: 'original-negative' }> = { kind: 'original-negative', eventId: 'negative-1', collectionId: 'collection-1', attemptId: 'attempt-1', negativeDigest: hash('3'), candidatePixelDigest: hash('4'), reviewReceiptId: hash('5'), verdict: 'revise' };
const repairStart: Extract<CollectionJournalEvent, { kind: 'repair-start' }> = { kind: 'repair-start', eventId: 'repair-start-1', collectionId: 'collection-1', attemptId: 'attempt-1', repairId: 'repair-1', negativeDigest: hash('3') };
const repairDecision: Extract<CollectionJournalEvent, { kind: 'repair-decision' }> = { kind: 'repair-decision', eventId: 'repair-decision-1', collectionId: 'collection-1', attemptId: 'attempt-1', repairId: 'repair-1', outcome: 'variant', proposalReceiptDigest: hash('6'), variantId: 'variant-1', variantInvocationDigest: hash('2'), changedParametersDigest: hash('7') };
const repairExecution: Extract<CollectionJournalEvent, { kind: 'repair-execution' }> = { kind: 'repair-execution', eventId: 'repair-execution-1', collectionId: 'collection-1', attemptId: 'attempt-1', repairId: 'repair-1', variantId: 'variant-1', variantInvocationDigest: hash('2') };
const modelCharge = (ordinal: number, amountMicros = 1): CollectionJournalEvent => ({ kind: 'charge', eventId: `repair-charge-${ordinal}`, collectionId: 'collection-1', attemptId: 'attempt-1', reservationId: `repair-reservation-${ordinal}`, category: 'model', amountMicros });
async function negativeAttempt(journal: CollectionJournal): Promise<void> {
  await admitted(journal); await journal.record(attempt(0, 5, 0)); await journal.record(charge(0, 'model', 1)); await journal.record(terminal(0, 1, 0)); await journal.record(continueEvent);
  await journal.record(attempt(1, 60, 0)); await journal.record(modelCharge(0, 3)); await journal.record(negative);
}

describe('collection numeric repair journal', () => {
  it('records one ordered repair without adding capacity or retaining findings and pixels', async () => {
    const path = await location(), journal = await opened(path); await negativeAttempt(journal);
    await journal.record(repairStart); await journal.record(modelCharge(1, 2)); await journal.record(repairDecision); await journal.record(repairExecution); await journal.record(modelCharge(2, 4)); await journal.record(terminal(1, 9, 0));
    expect(journal.events().filter(event => ['original-negative', 'repair-start', 'repair-decision', 'repair-execution'].includes(event.kind))).toEqual([negative, repairStart, repairDecision, repairExecution]);
    const records = (await readFile(path, 'utf8')).trim().split('\n');
    expect(records.every(line => Buffer.byteLength(line) + 1 <= 2048)).toBe(true);
    const header = journal.events()[0]; expect(header.kind === 'admission' && header.reservedEvents).toBe(3 * 64 + 16);
    for (const field of ['program', 'pixels', 'findings', 'summary', 'parameters']) await expect(journal.record({ ...negative, eventId: `hidden-${field}`, [field]: 'private content' } as CollectionJournalEvent)).rejects.toThrow();
  });
  it('rejects duplicate or substituted repair stages and unchanged variants', async () => {
    const journal = await opened(await location()); await negativeAttempt(journal);
    await expect(journal.record({ ...negative, eventId: 'negative-again' })).rejects.toThrow();
    await expect(journal.record({ ...repairStart, negativeDigest: hash('8') })).rejects.toThrow(); await journal.record(repairStart);
    await expect(journal.record({ ...repairStart, eventId: 'repair-start-again', repairId: 'repair-2' })).rejects.toThrow();
    await expect(journal.record(repairDecision)).rejects.toThrow(); await journal.record(modelCharge(1));
    await expect(journal.record({ ...repairDecision, variantInvocationDigest: hash('e') })).rejects.toThrow(); await journal.record(repairDecision);
    await expect(journal.record({ ...repairDecision, eventId: 'repair-decision-again' })).rejects.toThrow();
    await expect(journal.record({ ...repairExecution, variantId: 'foreign-variant' })).rejects.toThrow(); await journal.record(repairExecution);
    await expect(journal.record({ ...repairExecution, eventId: 'repair-execution-again' })).rejects.toThrow();
  });
  it('requires fresh post-repair review and never accepts the original failed candidate', async () => {
    const journal = await opened(await location()); await negativeAttempt(journal); await journal.record(repairStart); await journal.record(modelCharge(1)); await journal.record(repairDecision); await journal.record(repairExecution);
    await expect(journal.record(terminal(1, 4, 0))).rejects.toThrow(); await journal.record(modelCharge(2));
    await expect(journal.record({ ...terminal(1, 5, 0), candidatePixelDigest: negative.candidatePixelDigest })).rejects.toThrow();
    await expect(journal.record({ ...terminal(1, 5, 0), reviewReceiptId: negative.reviewReceiptId })).rejects.toThrow(); await journal.record(terminal(1, 5, 0));
  });
  it('retains full unknown repair holds and cannot execute an unavailable decision', async () => {
    const journal = await opened(await location()); await negativeAttempt(journal); await journal.record(repairStart); await journal.record(modelCharge(1));
    const unavailable: CollectionJournalEvent = { ...repairDecision, outcome: 'unavailable', proposalReceiptDigest: null, variantId: null, variantInvocationDigest: null, changedParametersDigest: null };
    await journal.record(unavailable); await expect(journal.record(repairExecution)).rejects.toThrow();
    await expect(journal.record({ ...terminal(1, 4, 0), outcome: 'needs-repair', candidatePixelDigest: null, reviewReceiptId: negative.reviewReceiptId })).rejects.toThrow();
    await journal.record(terminal(1, 60, 0, false));
  });
  it('settles a declared decline against the original negative without issuing execution', async () => {
    const journal = await opened(await location()); await negativeAttempt(journal); await journal.record(repairStart); await journal.record(modelCharge(1));
    await journal.record({ ...repairDecision, outcome: 'declined', variantId: null, variantInvocationDigest: null, changedParametersDigest: null });
    await expect(journal.record(repairExecution)).rejects.toThrow(); await expect(journal.record(modelCharge(2))).rejects.toThrow();
    await journal.record({ ...terminal(1, 4, 0), outcome: 'needs-repair', candidatePixelDigest: null, reviewReceiptId: negative.reviewReceiptId });
  });
  it('caps a repair attempt at thirteen charged model calls', async () => {
    const journal = await opened(await location()); await negativeAttempt(journal); await journal.record(repairStart); await journal.record(modelCharge(1)); await journal.record(repairDecision); await journal.record(repairExecution);
    for (let ordinal = 2; ordinal < 13; ordinal += 1) await journal.record(modelCharge(ordinal));
    await expect(journal.record(modelCharge(13))).rejects.toThrow();
    expect(journal.events().filter(event => event.kind === 'charge' && event.attemptId === 'attempt-1')).toHaveLength(13);
  });
  it('replay stops an issued variant and preserves all original and repair charges', async () => {
    const path = await location(), journal = await opened(path); await negativeAttempt(journal); await journal.record(repairStart); await journal.record(modelCharge(1)); await journal.record(repairDecision); await journal.close();
    const replay = await opened(path); expect(replay.events().at(-1)).toMatchObject({ kind: 'stop', executionEpoch: 1 });
    await expect(replay.record(repairExecution)).rejects.toThrow(); await replay.record(epoch(2)); await expect(replay.record(repairExecution)).rejects.toThrow();
    await expect(replay.record({ ...attempt(1, 0, 0, 2), eventId: 'replay-repair', attemptId: 'new-attempt', taskId: 'new-task' })).rejects.toThrow();
    expect(replay.events().filter(event => event.kind === 'charge' && event.attemptId === 'attempt-1')).toHaveLength(2);
  });
  it('refuses repair on the canary and after Stop', async () => {
    const journal = await opened(await location()); await admitted(journal); await journal.record(attempt(0, 5, 0)); await journal.record(charge(0, 'model', 1));
    await expect(journal.record({ ...negative, attemptId: 'attempt-0' })).rejects.toThrow();
    const stopped = await opened(await location()); await negativeAttempt(stopped); await stopped.record({ kind: 'stop', eventId: 'stop-1', collectionId: 'collection-1', executionEpoch: 1 });
    await expect(stopped.record(repairStart)).rejects.toThrow();
  });
});


const selectionStart:Extract<CollectionJournalEvent,{kind:'selection-start'}>={kind:'selection-start',eventId:'selection-start-1',collectionId:'collection-1',admissionId:'grant-1-collection-1',executionEpoch:1,selectionId:'selection-1',selectionPolicyDigest:hash('2'),sheetDigest:hash('3'),inputDigest:hash('4'),routingPolicyId:hash('5'),model:'routine',heldMicros:10};
const selectionDispatch:CollectionJournalEvent={kind:'selection-dispatch',eventId:'selection-dispatch-1',collectionId:'collection-1',selectionId:'selection-1'};
const selectionSettlement:Extract<CollectionJournalEvent,{kind:'selection-settlement'}>={kind:'selection-settlement',eventId:'selection-settlement-1',collectionId:'collection-1',selectionId:'selection-1',retainedMicros:10,conclusive:true,reason:null,modelReceipt:{taskId:'selection-1',intentEpoch:0,policyId:hash('5'),route:'routine',model:'routine',reservedMicros:10,usage:{inputTokens:10,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:3}},decisionDigest:hash('6')};
const selectionChoice:CollectionJournalEvent={kind:'selection-choice',eventId:'selection-choice-1',collectionId:'collection-1',selectionId:'selection-1',chosenMemberId:'member-2',chosenIndex:2,selectionKind:'model-choice',fallbackReason:null,reason:'Visible differences within the sample'};
async function sampleAdmitted(journal:CollectionJournal){await journal.reserveCapacity('collection-1',3);await journal.record({...admission(),canaryMemberId:null});await journal.record(epoch(1));}
describe('collection parent sample journal',()=>{
  it('keeps existing capacity reservations and historical admission bytes while withholding provisional children',async()=>{
    const path=await location(),journal=await opened(path);await sampleAdmitted(journal);expect(collectionJournalCapacityForMembers(3)).toEqual({events:208,bytes:425984});
    await expect(journal.record(attempt(0,1,0))).rejects.toThrow();await journal.record(selectionStart);await expect(journal.record(selectionChoice)).rejects.toThrow();await journal.record(selectionDispatch);await expect(journal.record(attempt(2,1,0))).rejects.toThrow();await journal.record(selectionSettlement);await journal.record(selectionChoice);await expect(journal.record(attempt(0,1,0))).rejects.toThrow();await journal.record(attempt(2,1,0));
    expect(journal.events().filter(event=>event.kind==='attempt')).toHaveLength(1);expect((await readFile(path,'utf8')).trim().split('\n').every(line=>Buffer.byteLength(line)+1<=2048)).toBe(true);
    const legacy=await opened(await location());await admitted(legacy);expect(legacy.events()[0]).toEqual(admission());expect(Object.keys(legacy.events()[0]!)).not.toContain('selection');
  });
  it('charges selection to the original model and combined allowances before child admission',async()=>{
    const journal=await opened(await location());await sampleAdmitted(journal);await journal.record(selectionStart);await journal.record(selectionDispatch);await journal.record(selectionSettlement);await journal.record(selectionChoice);
    await expect(journal.record(attempt(2,91,0))).rejects.toThrow();await journal.record(attempt(2,90,0));
    const other=await opened(await location());await other.reserveCapacity('collection-1',3);await other.record({...admission(),canaryMemberId:null,modelMicros:9,totalMicros:109});await other.record(epoch(1));await expect(other.record(selectionStart)).rejects.toThrow();
  });
  it('retains dispatched uncertainty and full known overages, never admitting another epoch',async()=>{
    const path=await location(),journal=await opened(path);await sampleAdmitted(journal);await journal.record(selectionStart);await journal.record(selectionDispatch);
    await expect(journal.record({...selectionSettlement,conclusive:false,reason:'accounting-uncertain',retainedMicros:9})).rejects.toThrow();
    await journal.record({...selectionSettlement,conclusive:false,reason:'accounting-uncertain',retainedMicros:175,modelReceipt:null});await expect(journal.record(selectionChoice)).rejects.toThrow();await journal.record({kind:'stop',eventId:'stop-sample',collectionId:'collection-1',executionEpoch:1});await expect(journal.record(epoch(2))).rejects.toThrow();await journal.close();
    const replay=await opened(path);expect(replay.events().find(event=>event.kind==='selection-settlement')).toMatchObject({retainedMicros:175,conclusive:false});await expect(replay.record(epoch(2))).rejects.toThrow();
  });
  it.each(['pending','reserved','dispatched','settled'] as const)('refuses Resume after an interrupted %s sample',async phase=>{
    const path=await location(),journal=await opened(path);await sampleAdmitted(journal);if(phase!=='pending')await journal.record(selectionStart);if(phase==='dispatched'||phase==='settled')await journal.record(selectionDispatch);if(phase==='settled')await journal.record(selectionSettlement);await journal.close();
    const replay=await opened(path);await expect(replay.record(epoch(2))).rejects.toThrow();await expect(replay.record({...selectionStart,eventId:'selection-retry',selectionId:'selection-2'})).rejects.toThrow();
  });
  it('preserves one immutable chosen member and settlement across epochs and rejects numeric repair for that canary',async()=>{
    const path=await location(),journal=await opened(path);await sampleAdmitted(journal);await journal.record(selectionStart);await journal.record(selectionDispatch);await journal.record(selectionSettlement);await journal.record(selectionChoice);await journal.close();
    const replay=await opened(path);await replay.record(epoch(2));await expect(replay.record({...selectionChoice,eventId:'changed-choice',chosenIndex:0,chosenMemberId:'member-0'})).rejects.toThrow();await replay.record(attempt(2,30,0,2));await replay.record(charge(2,'model',1));await expect(replay.record({...negative,eventId:'chosen-negative',attemptId:'attempt-2'})).rejects.toThrow();
    expect(replay.events().filter(event=>event.kind==='selection-choice')).toEqual([selectionChoice]);
  });
  it('rejects undersettlement, wrong route identity and nonconclusive choice evidence',async()=>{
    const journal=await opened(await location());await sampleAdmitted(journal);await journal.record(selectionStart);await journal.record(selectionDispatch);
    await expect(journal.record({...selectionSettlement,retainedMicros:9})).rejects.toThrow();await expect(journal.record({...selectionSettlement,modelReceipt:{...selectionSettlement.modelReceipt!,taskId:'wrong-selection'}})).rejects.toThrow();
    await journal.record({...selectionSettlement,conclusive:false,reason:'decision-uncertain'});await expect(journal.record(selectionChoice)).rejects.toThrow();
  });
});

it('retains only optional fixed reference identity and preserves legacy admission event shape on replay',async()=>{
 const path=await location(),journal=await opened(path);await journal.reserveCapacity('collection-1',3);const bound={...admission(),referenceSetDigest:hash('7')};await journal.record(bound);await journal.record(epoch(1));await journal.close();const replay=await opened(path);expect(replay.events()[0]).toEqual(bound);
 const text=await readFile(path,'utf8');expect(text).toContain('referenceSetDigest');expect(text).not.toContain('referencePngBase64');expect(text).not.toContain('rgbaBase64');expect(text.trim().split('\n').every(line=>Buffer.byteLength(line)+1<=2048)).toBe(true);
 const other=await opened(await location());await other.reserveCapacity('collection-1',3);await expect(other.record({...admission(),referenceSetDigest:'invalid'})).rejects.toThrow();await expect(other.record({...admission(),referenceSetDigest:hash('7'),referencePngBase64:'AAAA'} as CollectionJournalEvent)).rejects.toThrow();await other.record(admission());expect(other.events()[0]).toEqual(admission());expect(Object.keys(other.events()[0]!)).not.toContain('referenceSetDigest');
});

it('keeps selection choice serialization order and refuses to relabel an uncertain decision as fallback',async()=>{
 const path=await location(),journal=await opened(path);await sampleAdmitted(journal);await journal.record(selectionStart);await journal.record(selectionDispatch);await journal.record(selectionSettlement);
 await expect(journal.record({...selectionChoice,eventId:'uncertain-fallback',chosenIndex:0,chosenMemberId:'member-0',selectionKind:'first-eligible-fallback',fallbackReason:'uncertain'} as unknown as CollectionJournalEvent)).rejects.toThrow();await journal.record(selectionChoice);
 const event=journal.events().find(event=>event.kind==='selection-choice')!;expect(Object.keys(event)).toEqual(['eventId','collectionId','kind','selectionId','chosenMemberId','chosenIndex','selectionKind','fallbackReason','reason']);await journal.close();const replay=await opened(path);expect(replay.events().find(event=>event.kind==='selection-choice')).toEqual(selectionChoice);
});

it('durably replaces a full image reservation with actual usage and rejects duplicate or substituted settlements', async () => {
 const path=await location(),journal=await opened(path);await admitted(journal);await journal.record(attempt(0,20,50));await journal.record(charge(0,'image',50));
 const receipt={chargedMicros:12,reservedMicros:50,costStatus:'actual' as const,usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}};
 const settlement:CollectionJournalEvent={eventId:'image-actual',collectionId:'collection-1',kind:'image-settlement',attemptId:'attempt-0',reservationId:'reservation-0-image',receipt};
 await expect(journal.record({...settlement,reservationId:'other'})).rejects.toThrow();
 await expect(journal.record({...settlement,receipt:{...receipt,reservedMicros:49}})).rejects.toThrow();
 await journal.record(settlement);
 await expect(journal.record({...settlement,eventId:'duplicate'})).rejects.toThrow();
 await journal.record(terminal(0,20,12,false));
 await journal.close();const reopened=await opened(path);expect(reopened.events().find(event=>event.kind==='image-settlement')).toEqual(settlement);
});

it.each(['image-settlement','image-overage'] as const)('persists a per-image over-cap block below aggregate limits via %s',async kind=>{
 const path=await location(),journal=await opened(path);await admitted(journal);await journal.record(attempt(0,20,30));await journal.record(charge(0,'image',30));
 if(kind==='image-overage')await journal.record(terminal(0,20,30,false));
 const event:CollectionJournalEvent={eventId:'over-cap',collectionId:'collection-1',kind,attemptId:'attempt-0',reservationId:'reservation-0-image',receipt:{chargedMicros:35,reservedMicros:30,costStatus:'actual',usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}}};
 await journal.record(event);await journal.close();const replay=await opened(path);
 expect(replay.events()).toContainEqual(event);
 await expect(replay.record(epoch(2))).rejects.toThrow();
});

describe('collectionBroker', () => {
async function fixture(count=3,numericRepair=false,sample=false,reference=false,selectedDefinition?:GeneralImageMethodDefinition) {
  const events:CollectionJournalEvent[]=[],reserveCapacity=vi.fn(async()=>{});
  const journal:CollectionJournal={status:'ready',events:()=>events,eventsSince:after=>events.slice(after),reserveCapacity,record:async event=>{events.push(event);},close:async()=>{}};
  const capacity=new GeneralImageChildCapacity(),broker=new GeneralImageCollectionBroker(journal,capacity),signal=new AbortController().signal;
  const source={id:'source',name:'Source',role:'source' as const,...encodeGeneralImagePixels(1,1,Uint8Array.from([1,2,3,255]))!},candidate=encodeGeneralImagePixels(1,1,Uint8Array.from([9,2,3,255]))!;
  const definition:GeneralImageMethodDefinition=selectedDefinition??{schema:'general-image-method-v1',name:'Tint',purpose:'Tint photo',appliesWhen:'Photo',excludes:'',guidance:'',parameters:numericRepair?[{name:'amount',type:'number',min:0,max:1,default:0.5}]:[],referenceSlots:reference?[{name:'logo',required:true}]:[],artifact:{kind:'python',program:'def edit(images, context): pass'}};
  const invocation={parameters:numericRepair?[{name:'amount',value:0.5}]:[],referenceBindings:reference?[{name:'logo',assetId:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID}]:[]},invocationDigest=await digestGeneralImageMethodInvocation(invocation),pixelDigest=await digestGeneralImagePixels(source);
  const sources=Array.from({length:count},(_value,index)=>sample?{...source,...encodeGeneralImagePixels(1,1,Uint8Array.from([index+1,2,3,255]))!}:source);
  const sourceDigests=await Promise.all(sources.map(item=>digestGeneralImagePixels(item)));
  const members=Array.from({length:count},(_value,index)=>({memberId:`member-${index}`,index,kind:'image' as const,source:{originalSha256:(index+1).toString(16).padStart(64,'0'),sourcePixelDigest:sample?sourceDigests[index]!:pixelDigest,width:1,height:1,encodedBytes:32,decodeRevision:'general-image-raster-decode-v1' as const},invocation:structuredClone(invocation),invocationDigest,...(index&&!sample?{duplicateOfMemberId:'member-0'}:{})}));
  const policy={policyId:'a'.repeat(64),plannerProvider:'openai' as const,plannerAdapterRevision:'openai-responses-v1' as const,routine:{model:'routine',maxCostMicrosPerCall:10},repair:{model:'repair',maxCostMicrosPerCall:20},critic:{model:'critic',maxCostMicrosPerCall:10},'expert-critic':{model:'expert',maxCostMicrosPerCall:20},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
  let manifest:GeneralImageCollectionManifest={schema:'general-image-collection-v1',collectionId:'collection-1',members,method:{methodId:'method-1',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'sol',route:'repair'}},goal:'Tint photo',visualRequirements:[{id:'req-1',text:'Visible tint'}],sharePreviews:true,shareImageService:false,imageService:null,serviceContextDigest:null,routingPolicy:policy,budgets:{modelMicros:100000,imageMicros:0,totalMicros:100000},canaryPolicy:{kind:'first-eligible'},...(numericRepair?{numericRepair:{version:'general-image-collection-numeric-repair-v1' as const,numericParameters:['amount']}}:{})};
  const sheetBytes=sample?encodeRgba8Png({width:1152,height:320,data:new Uint8Array(1152*320*4)}):null;
  if(sample){const sheet={version:'general-image-cohort-contact-sheet-v1' as const,width:1152,height:320,pngSha256:await sha256Bytes(sheetBytes!),cells:members.map((member,index)=>({index,sourcePixelDigest:member.source.sourcePixelDigest,sourceWidth:1,sourceHeight:1,x:index*384,y:0,width:384,height:320}))};manifest={...manifest,canaryPolicy:{kind:'sample-trial',version:GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,recipeVersion:GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE,memberIds:members.map(member=>member.memberId),sheet,sheetDigest:await digestGeneralImageCollectionSampleSheet(sheet),routingPolicyId:policy.policyId,model:policy.routine.model,modelCeilingMicros:10}};}
  const referenceRgba=new Uint8Array([123,37,229,0,231,98,42,255]),referencePng=reference?encodeRgba8Png({width:2,height:1,data:referenceRgba}):null;
  if(reference){const hash=await sha256Bytes(referencePng!);const sharedReference:GeneralImageCollectionReferencePolicy={version:GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,assetId:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID,source:{originalSha256:hash,sourcePixelDigest:await sha256Bytes(referenceRgba),width:2,height:1,encodedBytes:referencePng!.length,decodeRevision:'general-image-raster-decode-v1'},canonicalPngDigest:hash,canonicalPngBytes:referencePng!.length,bindings:[{name:'logo',assetId:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID}]};manifest={...manifest,sharedReference};}
  const admission={version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)};
  const status:GeneralImageWorkerStatus={version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:null,...(sample?{collectionSelection:{version:GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,ready:true}}:{}),...(reference?{collectionReference:{version:GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,ready:true}}:{}),...(definition.schema==='general-image-method-v3'?{methodRegionPreparation:{version:GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA,ready:true,executionRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION,models:[definition.regionPreparation.model]}}:{}),...(definition.schema==='general-image-method-v4'?{methodPreparedReference:{version:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION,ready:true,models:[definition.regionPreparation.model]}}:{})};
  const receipt=(await broker.admit(admission,status,signal))!;
  const parent:GeneralImageCollectionParentRequest={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};
  const item=(index:number,grant=parent)=>({...grant,memberId:members[index]!.memberId,attemptId:`attempt-${index}`,taskId:`task-${index}`,source:sources[index]!,sourceIdentity:members[index]!.source,deadlineAt:Date.now()+599000});
  return{events,journal,reserveCapacity,capacity,broker,signal,source,candidate,manifest,status,admission,receipt,parent,item,policy,sheetBytes,referencePng,referenceRgba};
}
async function acceptedCanary(f:Awaited<ReturnType<typeof fixture>>,index=0) {
  const source=f.item(index).source;
  const admitted=(await f.broker.admitItem(f.item(index),f.signal))!,child=admitted.child;
  const binding:GeneralImageCollectionExecutionBinding={...child.binding};
  const assets=f.broker.childAssets(child)!;
  const execution={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets,collectionBinding:binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}};
  expect(await f.broker.allowExperiment(child,execution)).toBe(true);expect(await f.broker.candidate(child,f.candidate)).toBe(true);
  const request:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,role:'critic',routingPolicyId:f.policy.policyId,routing:{route:'expert-critic',reason:'collection-canary'},maxModelCostMicros:admitted.receipt.budgets.modelMicros,planAllowed:false,goal:f.manifest.goal,assets:assets.map(({id,name,role,width,height})=>({id,name,role,width,height})),journal:[],previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(f.candidate,'candidate','candidate'),...(assets[1]?[await createGeneralImagePreview(assets[1],assets[1].id,'reference')]:[])],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:0,remainingInspections:0,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:f.manifest.visualRequirements,step:1,collectionBinding:{...binding,candidatePixelDigest:await digestGeneralImagePixels(f.candidate)}};
  expect(await f.broker.criticRequest(child,request)).not.toBeNull();
  const reservation=(await f.broker.reserve(child,'model',20,f.signal))!;
  const turn:GeneralImageModelTurnResult={proposal:{kind:'critique',verdict:'accept',summary:'Visible tint',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]},receipt:{taskId:child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'expert-critic',model:'expert',reservedMicros:20,usage:null}};
  await f.broker.settle(reservation,20);await f.broker.reviewed(child,turn);
  const candidatePixelDigest=await digestGeneralImagePixels(f.candidate),reviewReceiptId=await digestGeneralImageCollectionReviewReceipt(turn,{sourcePixelDigest:child.member.source.sourcePixelDigest,candidatePixelDigest,visualRequirementsDigest:child.session.criteriaDigest,...(binding.referenceSetDigest?{referenceSetDigest:binding.referenceSetDigest}:{})});
  const result={collectionId:binding.collectionId,memberId:binding.memberId,attemptId:binding.attemptId,executionEpoch:binding.executionEpoch,manifestDigest:binding.manifestDigest,sourceOriginalSha256:child.member.source.originalSha256,sourcePixelDigest:child.member.source.sourcePixelDigest,methodContentDigest:f.manifest.method.contentDigest,invocationDigest:child.member.invocationDigest,...(binding.referenceSetDigest?{referenceSetDigest:binding.referenceSetDigest}:{}),candidatePixelDigest,candidatePngDigest:await sha256Bytes(encodeRgba8Png({width:1,height:1,data:decodeGeneralImagePixels(f.candidate)!})),visualRequirementsDigest:child.session.criteriaDigest,reviewReceiptId};
  const settled=await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:binding,taskId:child.taskId,outcome:'ready',result,reason:null},f.signal);expect(settled?.conclusive).toBe(true);
  return{child,binding,result,settled,continueInput:{...f.parent,canaryMemberId:binding.memberId,canaryAttemptId:binding.attemptId,candidatePixelDigest,reviewReceiptId}};
}
describe('durable collection broker',()=>{
  it.each(['input','output'] as const)('retains known %s-token overage in durable parent accounting and stops child authority',async limit=>{
    const f=await fixture(),admitted=(await f.broker.admitItem(f.item(0),f.signal))!,child=admitted.child;
    const reservation=(await f.broker.reserve(child,'model',20,f.signal))!;
    const identity={taskId:child.taskId,intentEpoch:0,routing:{route:'expert-critic' as const,reason:'collection-canary' as const}};
    const receipt={taskId:child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'expert-critic' as const,model:'expert',reservedMicros:20,usage:{inputTokens:limit==='input'?64001:10,outputTokens:limit==='output'?8193:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:75}};
    const error=new GeneralImageModelTurnError('provider-refused',receipt);
    await f.broker.settle(reservation,observedGeneralImageModelCost(error.receipt,identity,f.policy,20));
    const terminal=f.events.find(event=>event.kind==='terminal');expect(terminal?.kind==='terminal'&&terminal.retainedModelMicros).toBe(75);expect(f.broker.current(child)).toBe(false);
    const result=await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:child.binding,taskId:child.taskId,outcome:'unresolved',result:null,reason:null},f.signal);expect(result?.retained.modelMicros).toBe(75);expect(result?.conclusive).toBe(false);expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();
  });

  it('requires an actual expert canary and explicit continuation under one parent allowance',async()=>{
    const f=await fixture();expect(f.reserveCapacity).toHaveBeenCalledWith('collection-1',3);expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();
    const canary=await acceptedCanary(f);expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();
    expect(await f.broker.continue({...canary.continueInput,reviewReceiptId:'f'.repeat(64)},f.signal)).toBeNull();
    const continued=(await f.broker.continue(canary.continueInput,f.signal))!;expect(continued.retained.modelMicros).toBe(20);
    await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
    expect(f.capacity.size).toBe(0);expect((await f.broker.admitItem(f.item(1),f.signal))?.receipt.isCanary).toBe(false);
  });
  it('keeps compact terminal proof retryable after pixels retire and rejects reused attempt IDs before journaling',async()=>{
    const f=await fixture(),canary=await acceptedCanary(f);await f.broker.continue(canary.continueInput,f.signal);
    await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
    expect(await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId,outcome:'ready',result:canary.result,reason:null},f.signal)).toEqual(canary.settled);
    const count=f.events.length;expect(await f.broker.admitItem({...f.item(1),attemptId:canary.binding.attemptId},f.signal)).toBeNull();expect(f.events).toHaveLength(count);expect(f.broker.ready).toBe(true);
    expect(await f.broker.admitItem(f.item(1),f.signal)).not.toBeNull();
  });
  it('admits the 129th and 500th member while retaining bounded active pixels and permanent attempted identities',async()=>{
    const f=await fixture(500),canary=await acceptedCanary(f);await f.broker.continue(canary.continueInput,f.signal);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
    for(let index=1;index<500;index++){
      const admitted=(await f.broker.admitItem(f.item(index),f.signal))!;expect(admitted).not.toBeNull();expect(f.capacity.size).toBe(1);
      f.broker.finish(admitted.child);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:admitted.child.binding,taskId:admitted.child.taskId},f.signal);expect(f.capacity.size).toBe(0);
      expect(f.broker.child(admitted.child.taskId)).toBeNull();expect(f.broker.hasTask(admitted.child.taskId)).toBe(true);
    }
    expect(await f.broker.admitItem(f.item(128),f.signal)).toBeNull();expect(await f.broker.admitItem(f.item(499),f.signal)).toBeNull();
    expect(f.events.filter(event=>event.kind==='admission')).toHaveLength(1);expect(f.events.filter(event=>event.kind==='attempt')).toHaveLength(500);
  });
  it('restarts read-only and resumes only unattempted members with retained charges and a revision floor',async()=>{
    const f=await fixture(),canary=await acceptedCanary(f);await f.broker.continue(canary.continueInput,f.signal);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
    const second=(await f.broker.admitItem(f.item(1),f.signal))!;await f.broker.reserve(second.child,'model',10,f.signal);
    const oldRevision=f.receipt.ledgerRevision;await f.broker.stop(f.parent);f.broker.finish(second.child);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:second.child.binding,taskId:second.child.taskId},f.signal);
    const broker=new GeneralImageCollectionBroker(f.journal,new GeneralImageChildCapacity());expect(await broker.admitItem(f.item(2),f.signal)).toBeNull();
    const resume={...f.admission,ledgerId:f.receipt.ledgerId,expectedExecutionEpoch:1,expectedLedgerRevision:oldRevision,memberIds:['member-2']};
    expect(await broker.resume({...resume,memberIds:['member-1']},f.status,f.signal)).toBeNull();expect(await broker.resume({...resume,expectedLedgerRevision:99999},f.status,f.signal)).toBeNull();
    const replies=await Promise.all([broker.resume(resume,f.status,f.signal),broker.resume(resume,f.status,f.signal)]);expect(replies.filter(Boolean)).toHaveLength(1);
    const receipt=replies.find(Boolean)!;expect(receipt.executionEpoch).toBe(2);expect(receipt.authorizedMemberIds).toEqual(['member-2']);expect(receipt.retained.modelMicros).toBeGreaterThan(20);expect(receipt.ledgerRevision).toBeGreaterThan(oldRevision);
  });
  it('shares the four-child capacity across brokers without expanding a parent budget',async()=>{
    const f=await fixture(),canary=await acceptedCanary(f);await f.broker.continue(canary.continueInput,f.signal);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
    const external=Array.from({length:3},(_,index)=>f.capacity.acquire(`external-task-${index}`)!);
    expect((await f.broker.admitItem(f.item(1),f.signal))?.child).toBeDefined();
    expect(f.capacity.size).toBe(4);
    expect(await f.broker.admitItem(f.item(2),f.signal)).toBeNull();
    external.pop()!();
    expect(await f.broker.admitItem(f.item(2),f.signal)).not.toBeNull();
    external.forEach(release=>release());
  });
});

async function negativeRepairFixture(sample=false){
 const f=await fixture(3,true,sample);
 if(sample){const policy=f.manifest.canaryPolicy;if(policy.kind!=='sample-trial')throw Error('sample');const request={...f.parent,selectionPolicyDigest:await digestGeneralImageCollectionSelectionPolicy(policy),sheetDigest:policy.sheetDigest,sheetPngBase64:Buffer.from(f.sheetBytes!).toString('base64')},handle=f.broker.beginTrial(request)!;await f.broker.selectTrial(handle,request,{selectRepresentative:async model=>({decision:{kind:'chosen',chosenIndex:2,reason:'Visible variation'},receipt:{taskId:model.selectionId,intentEpoch:0,policyId:f.policy.policyId,route:'routine',model:'routine',reservedMicros:10,usage:{inputTokens:10,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:4}}})},f.signal,async()=>true);}
 const canary=await acceptedCanary(f,sample?2:0);await f.broker.continue(canary.continueInput,f.signal);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
 const admitted=(await f.broker.admitItem(f.item(sample?0:1),f.signal))!,child=admitted.child;
 expect(child.isCanary).toBe(false);expect(canary.child.isCanary).toBe(true);expect(canary.child.repair).toBeNull();
 expect(admitted.receipt.budgets.modelMicros).toBe(170);
 expect(await f.broker.allowExperiment(child,{version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets:[f.source],collectionBinding:child.binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}})).toBe(true);
 expect(await f.broker.candidate(child,f.candidate)).toBe(true);expect(await f.broker.reserve(child,'model',10,f.signal)).not.toBeNull();
 const turn:GeneralImageModelTurnResult={proposal:{kind:'critique',verdict:'revise',summary:'Tint is too strong',issues:['Reduce tint'],metRequirementIds:[],unmetRequirementIds:['req-1']},receipt:{taskId:child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'critic',model:'critic',reservedMicros:10,usage:null}};
 await f.broker.reviewed(child,turn);expect(child.terminal).toBe(false);expect(child.repair?.phase).toBe('original-negative');expect(f.events.some(event=>event.kind==='original-negative')).toBe(true);
 const propose={version:GENERAL_IMAGE_PROTOCOL,collectionBinding:child.binding,taskId:child.taskId,originalCandidateDigest:child.repair!.negative.candidatePixelDigest,originalReviewReceiptId:child.repair!.negative.reviewReceiptId};
 return{...f,child,admitted,propose};
}
function repairReceipt(f:Awaited<ReturnType<typeof negativeRepairFixture>>){return{taskId:f.child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'routine' as const,model:'routine',reservedMicros:10,usage:{inputTokens:10,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:10}};}
describe('one collection numeric repair within the original attempt',()=>{
 it.each([false,true])('durably repairs and settles a noncanary under immutable canary selection (sample=%s)',async sample=>{
  const f=await negativeRepairFixture(sample),deadline=f.child.deadlineAt;
  expect(await f.broker.startRepair({...f.propose,originalReviewReceiptId:'f'.repeat(64)},f.signal)).toBeNull();
  const started=(await f.broker.startRepair(f.propose,f.signal))!;expect(started.model).not.toHaveProperty('program');expect(started.model.method).not.toHaveProperty('guidance');expect(await f.broker.startRepair(f.propose,f.signal)).toBeNull();
  await f.broker.reserve(f.child,'model',10,f.signal);
  const decision=await f.broker.repairDecision(f.child,{proposal:{kind:'adjust',changes:[{name:'amount',value:0.3}],reason:null},receipt:repairReceipt(f)},f.signal);expect(decision?.status).toBe('variant-issued');if(decision?.status!=='variant-issued')throw Error('variant');
  const execute={version:GENERAL_IMAGE_PROTOCOL,collectionBinding:f.child.binding,taskId:f.child.taskId,variantId:decision.variant.variantId};
  const consumed=(await f.broker.consumeRepair(execute,f.signal))!;expect(consumed.request.method?.invocation.parameters).toEqual([{name:'amount',value:0.3}]);expect(consumed.request.taskId).toBe(f.child.taskId);expect(f.child.deadlineAt).toBe(deadline);expect(await f.broker.consumeRepair(execute,f.signal)).toBeNull();
  expect(await f.broker.candidate(f.child,f.candidate)).toBe(false);
  const repaired=encodeGeneralImagePixels(1,1,Uint8Array.from([5,2,3,255]))!;expect(await f.broker.candidate(f.child,repaired)).toBe(true);await f.broker.reserve(f.child,'model',10,f.signal);
  await f.broker.reviewed(f.child,{proposal:{kind:'critique',verdict:'accept',summary:'Tint meets requirement',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]},receipt:{...repairReceipt(f),route:'critic',model:'critic'}});
  expect(f.child.accepted).toBe(true);expect(f.child.terminal).toBe(true);
  const identity={collectionId:f.child.binding.collectionId,memberId:f.child.member.memberId,attemptId:f.child.binding.attemptId,executionEpoch:f.child.binding.executionEpoch,manifestDigest:f.child.session.digest,sourceOriginalSha256:f.child.member.source.originalSha256,sourcePixelDigest:f.child.member.source.sourcePixelDigest,methodContentDigest:f.manifest.method.contentDigest,invocationDigest:f.child.member.invocationDigest,candidatePixelDigest:f.child.candidateDigest!,candidatePngDigest:f.child.candidatePngDigest!,visualRequirementsDigest:f.child.session.criteriaDigest,reviewReceiptId:f.child.reviewReceiptId!,repair:summarizeGeneralImageCollectionRepairVariant(decision.variant)};
  expect(identity.repair.variantInvocationDigest).not.toBe(identity.invocationDigest);expect(identity).not.toHaveProperty('resolvedInvocationDigest');
  expect(await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:f.child.binding,taskId:f.child.taskId,outcome:'ready',result:{...identity,repair:{...identity.repair,variantInvocationDigest:'f'.repeat(64)}},reason:null},f.signal)).toBeNull();
  const settled=await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:f.child.binding,taskId:f.child.taskId,outcome:'ready',result:identity,reason:null},f.signal);expect(settled?.conclusive).toBe(true);expect(settled?.result?.repair?.variantId).toBe(decision.variant.variantId);expect(settled?.repair).toBeUndefined();expect(f.events.filter(event=>event.kind==='attempt'&&event.taskId===f.child.taskId)).toHaveLength(1);expect(f.events.filter(event=>event.kind==='repair-execution')).toHaveLength(1);
 });
 it('keeps unknown proposal holds and revokes variants on Stop without replay authority',async()=>{
  const f=await negativeRepairFixture();await f.broker.startRepair(f.propose,f.signal);await f.broker.reserve(f.child,'model',10,f.signal);
  await f.broker.declineRepair(f.child,'unavailable',null,false);
  const settled=await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:f.child.binding,taskId:f.child.taskId,outcome:'unresolved',result:null,reason:null},f.signal);expect(settled?.conclusive).toBe(false);expect(settled?.retained.modelMicros).toBe(190);
  const other=await negativeRepairFixture();await other.broker.startRepair(other.propose,other.signal);await other.broker.reserve(other.child,'model',10,other.signal);const result=await other.broker.repairDecision(other.child,{proposal:{kind:'adjust',changes:[{name:'amount',value:0.3}],reason:null},receipt:repairReceipt(other)},other.signal);if(result?.status!=='variant-issued')throw Error('variant');await other.broker.stop(other.parent);expect(await other.broker.consumeRepair({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:other.child.binding,taskId:other.child.taskId,variantId:result.variant.variantId},other.signal)).toBeNull();expect(new GeneralImageCollectionBroker(other.journal,new GeneralImageChildCapacity()).child(other.child.taskId)).toBeNull();
 });
 it('a settled invalid proposal closes against original negative without a second sandbox execution',async()=>{
  const f=await negativeRepairFixture();await f.broker.startRepair(f.propose,f.signal);await f.broker.reserve(f.child,'model',10,f.signal);const result=await f.broker.repairDecision(f.child,{proposal:{kind:'adjust',changes:[{name:'amount',value:2}],reason:null},receipt:repairReceipt(f)},f.signal);expect(result?.status).toBe('declined');expect(f.child.conclusive).toBe(true);expect(f.events.some(event=>event.kind==='repair-execution')).toBe(false);
 });
});


async function sampleFixture(){
  const f=await fixture(3,true,true),policy=f.manifest.canaryPolicy;
  if(policy.kind!=='sample-trial')throw new Error('Sample fixture policy unavailable.');
  const selectionRequest={...f.parent,selectionPolicyDigest:await digestGeneralImageCollectionSelectionPolicy(policy),sheetDigest:policy.sheetDigest,sheetPngBase64:Buffer.from(f.sheetBytes!).toString('base64')};
  const modelReceipt=(selectionId:string,cost=4)=>({taskId:selectionId,intentEpoch:0,policyId:f.policy.policyId,route:'routine' as const,model:f.policy.routine.model,reservedMicros:10,usage:{inputTokens:10,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:cost}});
  return{...f,selectionRequest,modelReceipt};
}
describe('one durable parent collection sample trial',()=>{
  it('admits a pending parent with no child grant and issues the actual chosen canary after original-parent charges',async()=>{
    const f=await sampleFixture();expect(f.receipt.canaryMemberId).toBeNull();expect(f.receipt.authorizedMemberIds).toEqual([]);expect(f.receipt.selection).toEqual({state:'pending'});expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();
    const handle=f.broker.beginTrial(f.selectionRequest)!;expect(handle).not.toBeNull();expect(f.broker.beginTrial(f.selectionRequest)).toBeNull();
    const receipt=await f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async request=>{
      expect(f.events.map(event=>event.kind)).toEqual(['admission','epoch','selection-start','selection-dispatch']);expect(f.broker.snapshotReceipt(f.parent)?.retained.modelMicros).toBe(10);expect(f.capacity.size).toBe(0);
      expect(request).toHaveProperty('sampleContext',{kind:'collection-sample'});expect(request).not.toHaveProperty('collectionId');expect(request.sheet.cells.every(cell=>Object.keys(cell).every(key=>['index','x','y','width','height'].includes(key)))).toBe(true);
      return{decision:{kind:'chosen',chosenIndex:2,reason:'Most varied visible sample cell'},receipt:f.modelReceipt(request.selectionId)};
    }},f.signal,async()=>true);
    expect(receipt.canaryMemberId).toBe('member-2');expect(receipt.selection?.state).toBe('selected');expect(receipt.retained.modelMicros).toBe(10);expect(f.events.map(event=>event.kind).slice(-2)).toEqual(['selection-settlement','selection-choice']);
    expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();const chosen=await f.broker.admitItem(f.item(2),f.signal);expect(chosen?.child.isCanary).toBe(true);expect(chosen?.receipt.budgets.modelMicros).toBe(40);expect(await f.broker.continue({...f.parent,canaryMemberId:'member-0',canaryAttemptId:'attempt-0',candidatePixelDigest:'f'.repeat(64),reviewReceiptId:'e'.repeat(64)},f.signal)).toBeNull();
  });
  it.each(['unsupported','invalid'] as const)('allows only a conclusively accounted %s fallback to the frozen first member',async kind=>{
    const f=await sampleFixture(),handle=f.broker.beginTrial(f.selectionRequest)!;
    const result=await f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async request=>({decision:kind==='invalid'?null:{kind:'unsupported',chosenIndex:null,reason:'Sample cannot distinguish the views'},receipt:f.modelReceipt(request.selectionId)})},f.signal,async()=>true);
    expect(result.canaryMemberId).toBe('member-0');expect(result.selection?.state==='selected'&&result.selection.settlement.fallbackReason).toBe(kind==='invalid'?'schema-invalid':'unsupported');expect(f.broker.beginTrial(f.selectionRequest)).toBeNull();
  });
  it.each(['uncertain','transport','overage','wrong-identity'] as const)('blocks %s without retry, fallback or child authority and retains full known costs',async kind=>{
    const f=await sampleFixture(),handle=f.broker.beginTrial(f.selectionRequest)!;
    const result=await f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async request=>{
      if(kind==='transport')throw new Error('Transport interrupted');
      if(kind==='overage')throw new GeneralImageModelTurnError('model-budget-exhausted',{...f.modelReceipt(request.selectionId,75),usage:{...f.modelReceipt(request.selectionId,75).usage,inputTokens:64001}});
      return{decision:kind==='uncertain'?{kind:'uncertain',chosenIndex:null,reason:'Sample is ambiguous'}:{kind:'chosen',chosenIndex:1,reason:'Visible variation'},receipt:f.modelReceipt(kind==='wrong-identity'?'wrong-selection':request.selectionId)};
    }},f.signal,async()=>true);
    expect(parseGeneralImageCollectionSelectionResult(result)).toEqual(result);expect(await verifyGeneralImageCollectionSelectionResult(f.selectionRequest,f.manifest,result)).toBe(true);
    expect(result.selection?.state==='blocked'&&result.selection.reservation.dispatch).toBe(kind==='uncertain'?'dispatched':'unknown');
    if(kind==='uncertain'){expect(result.selection?.state==='blocked'&&result.selection.reason).toBe('decision-uncertain');expect(f.events.find(event=>event.kind==='selection-settlement')).toMatchObject({conclusive:false,reason:'decision-uncertain',decisionDigest:expect.any(String),modelReceipt:expect.objectContaining({taskId:handle.selectionId})});}
    expect(result.selection?.state).toBe('blocked');expect(result.canaryMemberId).toBeNull();expect(result.authorizedMemberIds).toEqual([]);expect(result.retained.modelMicros).toBe(kind==='overage'?75:10);expect(f.broker.beginTrial(f.selectionRequest)).toBeNull();expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();expect(f.events.some(event=>event.kind==='selection-choice')).toBe(false);
  });
  it('drains an aborted selection outside the journal gate and preserves a stopped parent hold',async()=>{
    const f=await sampleFixture(),handle=f.broker.beginTrial(f.selectionRequest)!;let entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;});let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});
    const selecting=f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async request=>{entered();await held;return{decision:{kind:'chosen',chosenIndex:1,reason:'Visible variation'},receipt:f.modelReceipt(request.selectionId)};}},f.signal,async()=>true);
    await started;const stopping=f.broker.stop(f.parent);expect(handle.signal.aborted).toBe(true);expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();release();await selecting;const stopped=await stopping;expect(stopped?.stopped).toBe(true);expect(stopped?.retained.modelMicros).toBe(10);expect(stopped?.selection?.state).toBe('blocked');
  });
  it.each(['pending','dispatched'] as const)('requires a new collection after %s interruption',async phase=>{
    const f=await sampleFixture();if(phase==='dispatched'){const handle=f.broker.beginTrial(f.selectionRequest)!;await f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async()=>{throw new Error('Interrupted');}},f.signal,async()=>true);}await f.broker.stop(f.parent);
    const resumed=new GeneralImageCollectionBroker(f.journal,new GeneralImageChildCapacity());expect(await resumed.resume({...f.admission,ledgerId:f.receipt.ledgerId,expectedExecutionEpoch:1,expectedLedgerRevision:f.receipt.ledgerRevision,memberIds:['member-0']},f.status,f.signal)).toBeNull();
  });
  it('keeps the chosen member and its original settlement identity immutable across renewed epochs',async()=>{
    const f=await sampleFixture(),handle=f.broker.beginTrial(f.selectionRequest)!;const selected=await f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async request=>({decision:{kind:'chosen',chosenIndex:2,reason:'Visible variation'},receipt:f.modelReceipt(request.selectionId)})},f.signal,async()=>true);await f.broker.stop(f.parent);
    const replay=new GeneralImageCollectionBroker(f.journal,new GeneralImageChildCapacity());const resumed=await replay.resume({...f.admission,ledgerId:selected.ledgerId,expectedExecutionEpoch:1,expectedLedgerRevision:selected.ledgerRevision,memberIds:['member-2']},f.status,f.signal);
    expect(resumed?.canaryMemberId).toBe('member-2');expect(resumed?.selection).toEqual(selected.selection);expect(resumed?.executionEpoch).toBe(2);expect(resumed?.retained.modelMicros).toBe(10);expect(f.events.filter(event=>event.kind==='selection-start')).toHaveLength(1);
  });
});

it('never offers numeric repair to a rejected nonfirst sample canary',async()=>{
 const f=await sampleFixture(),handle=f.broker.beginTrial(f.selectionRequest)!;await f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async model=>({decision:{kind:'chosen',chosenIndex:2,reason:'Visible variation'},receipt:f.modelReceipt(model.selectionId)})},f.signal,async()=>true);
 const admitted=(await f.broker.admitItem(f.item(2),f.signal))!,child=admitted.child;expect(child.isCanary).toBe(true);expect(await f.broker.allowExperiment(child,{version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets:[f.item(2).source],collectionBinding:child.binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}})).toBe(true);expect(await f.broker.candidate(child,f.candidate)).toBe(true);
 await f.broker.reviewed(child,{proposal:{kind:'critique',verdict:'revise',summary:'Tint needs revision',issues:['Tint is too strong'],metRequirementIds:[],unmetRequirementIds:['req-1']},receipt:{taskId:child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'expert-critic',model:'expert',reservedMicros:20,usage:null}});expect(child.repair).toBeNull();expect(child.terminal).toBe(true);expect(await f.broker.startRepair({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:child.binding,taskId:child.taskId,originalCandidateDigest:child.candidateDigest!,originalReviewReceiptId:child.reviewReceiptId!},f.signal)).toBeNull();expect(f.events.some(event=>event.kind==='repair-start')).toBe(false);
});

it('requires selection plus the complete canary hold before any sample parent is admitted',async()=>{
 const f=await sampleFixture(),before=f.events.length;
 const tooSmall={...f.manifest,collectionId:'sample-budget-too-small',budgets:{modelMicros:40,imageMicros:0,totalMicros:40}};
 expect(await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest:tooSmall,manifestDigest:await digestGeneralImageCollectionManifest(tooSmall)},f.status,f.signal)).toBeNull();expect(f.events).toHaveLength(before);
 const exact={...tooSmall,collectionId:'sample-budget-exact',budgets:{modelMicros:50,imageMicros:0,totalMicros:50}};
 expect(await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest:exact,manifestDigest:await digestGeneralImageCollectionManifest(exact)},f.status,f.signal)).not.toBeNull();
 expect(supportsGeneralImageCollectionSampleTrialBudget(exact,{modelMicros:1,imageMicros:0,totalMicros:1})).toBe(false);
 const {numericRepair:_numericRepair,...plain}=f.manifest;
 const {regionPreparation:_preparation,...unpreparedDefinition}=f.manifest.method.definition;
 const definition:GeneralImageMethodDefinition={...unpreparedDefinition,schema:'general-image-method-v2',artifact:{kind:'image-service',target:'task-allowed-area',promptParts:[{kind:'literal',text:'Apply a tint'}]}};
 const imageService={provider:'gemini',model:'image-model',executionRevision:'gemini-png-v1',maxCostMicrosPerCall:30};
 const imageBase={...plain,method:{...f.manifest.method,definition,contentDigest:await digestGeneralImageMethodDefinition(definition)},shareImageService:true,imageService,serviceContextDigest:await digestGeneralImageImageServiceContext(imageService)};
 for(const [index,budgets] of [{modelMicros:49,imageMicros:30,totalMicros:80},{modelMicros:50,imageMicros:29,totalMicros:80},{modelMicros:50,imageMicros:30,totalMicros:79},{modelMicros:50,imageMicros:30,totalMicros:80}].entries()){
  const manifest={...imageBase,collectionId:`sample-image-budget-${index}`,budgets};const admitted=await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)},{...f.status,imageService},f.signal);
  expect(admitted!==null).toBe(index===3);
 }
 expect(f.events.some(event=>event.kind==='selection-dispatch')).toBe(false);
});


async function referenceFixture(sample=false){
 const f=await fixture(3,false,sample,true),referencePolicy=f.manifest.sharedReference!;
 const referenceSetDigest=await digestGeneralImageCollectionReferenceSet(referencePolicy),registration={...f.parent,referencePolicy,referenceSetDigest,referencePngBase64:Buffer.from(f.referencePng!).toString('base64')};
 const register=async()=>{const handle=f.broker.beginReferenceRegistration(registration)!;expect(handle).not.toBeNull();return await f.broker.registerReference(handle,registration,f.signal);};
 return{...f,referencePolicy,referenceSetDigest,registration,register};
}
describe('one fixed registered collection reference',()=>{
 it('registers once on its original parent without child/task grants, journal bytes or spending',async()=>{
  const f=await referenceFixture(),count=f.events.length;expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();
  const handle=f.broker.beginReferenceRegistration(f.registration)!;expect(f.broker.beginReferenceRegistration(f.registration)).toBeNull();const registration=await f.broker.registerReference(handle,f.registration,f.signal);expect(registration?.referenceSetDigest).toBe(f.referenceSetDigest);expect(f.events).toHaveLength(count);expect(f.capacity.size).toBe(0);expect(f.broker.snapshotReceipt(f.parent)?.retained.totalMicros).toBe(0);expect(f.broker.beginReferenceRegistration(f.registration)).toBeNull();
  const admitted=(await f.broker.admitItem(f.item(0),f.signal))!;expect(admitted.receipt.referenceSetDigest).toBe(f.referenceSetDigest);expect(admitted.child.binding.referenceSetDigest).toBe(f.referenceSetDigest);const assets=f.broker.childAssets(admitted.child)!;expect(assets.map(asset=>asset.id)).toEqual(['source','collection-reference']);expect(decodeGeneralImagePixels(assets[1]!)).toEqual(f.referenceRgba);
  expect(f.events[0]).toMatchObject({kind:'admission',referenceSetDigest:f.referenceSetDigest});expect(JSON.stringify(f.events)).not.toContain(f.registration.referencePngBase64);expect(JSON.stringify(f.events)).not.toContain('rgbaBase64');
 });
 it('refuses extra, omitted, substituted or reordered references and changed fixed program/bindings',async()=>{
  const f=await referenceFixture();await f.register();const{child}=(await f.broker.admitItem(f.item(0),f.signal))!,assets=f.broker.childAssets(child)!;
  const request={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets,collectionBinding:child.binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}};
  for(const changed of [{...request,assets:[assets[0]!]},{...request,assets:[...assets,{...assets[1]!,id:'extra-reference'}]},{...request,assets:[assets[1]!,assets[0]!]},{...request,assets:[assets[0]!,{...assets[1]!,rgbaBase64:Buffer.from(new Uint8Array(8)).toString('base64')}]},{...request,program:'def edit(images, context): return {}'},{...request,collectionBinding:{...child.binding,referenceSetDigest:'f'.repeat(64)}},{...request,method:{...request.method,invocation:{...request.method.invocation,referenceBindings:[]}}}])expect(await f.broker.allowExperiment(child,changed)).toBe(false);
  expect(await f.broker.allowExperiment(child,request)).toBe(true);
 });
 it('requires reference evidence and reconstructs full and cropped critic previews from registered bytes',async()=>{
  const f=await referenceFixture();await f.register();const{child,receipt}=(await f.broker.admitItem(f.item(0),f.signal))!,assets=f.broker.childAssets(child)!;
  expect(await f.broker.allowExperiment(child,{version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets,collectionBinding:child.binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}})).toBe(true);expect(await f.broker.candidate(child,f.candidate)).toBe(true);
  const previews=[await createGeneralImagePreview(f.source,'source','source'),await createGeneralImagePreview(f.candidate,'candidate','candidate')],referencePreview=await createGeneralImagePreview(assets[1]!,'collection-reference','reference');
  const request:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,role:'critic',routingPolicyId:f.policy.policyId,routing:{route:'expert-critic',reason:'collection-canary'},maxModelCostMicros:receipt.budgets.modelMicros,planAllowed:false,goal:f.manifest.goal,assets:assets.map(({id,name,role,width,height})=>({id,name,role,width,height})),journal:[],previews,feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:0,remainingInspections:0,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:f.manifest.visualRequirements,step:1,collectionBinding:{...child.binding,candidatePixelDigest:child.candidateDigest!}};
  expect(await f.broker.criticRequest(child,request)).toBeNull();expect(await f.broker.criticRequest(child,{...request,assets:request.assets.slice(0,1),previews:[...previews,referencePreview]})).toBeNull();
  const bogus=await createGeneralImagePreview(encodeGeneralImagePixels(2,1,new Uint8Array(8))!,'collection-reference','reference');const checked=await f.broker.criticRequest(child,{...request,previews:[...previews,bogus,{...bogus,crop:{x:1,y:0,width:1,height:1,sourceWidth:2,sourceHeight:1}}]});expect(checked).not.toBeNull();expect(checked!.previews.find(preview=>preview.role==='reference'&&!preview.crop)?.dataUrl).toBe(referencePreview.dataUrl);expect(checked!.previews.find(preview=>preview.role==='reference'&&preview.crop)?.crop).toEqual({x:1,y:0,width:1,height:1,sourceWidth:2,sourceHeight:1});expect(checked!.previews.find(preview=>preview.role==='reference'&&preview.crop)?.dataUrl).toBe((await createGeneralImagePreviewCrop(assets[1]!,'collection-reference','reference',{x:1,y:0,width:1,height:1})).dataUrl);expect(checked!.previews.find(preview=>preview.role==='reference'&&!preview.crop)?.dataUrl).not.toBe(bogus.dataUrl);
 });
 it('settles a reference-attributed canary result and rejects a substituted reference-set identity',async()=>{
  const f=await referenceFixture();await f.register();const accepted=await acceptedCanary(f);expect(accepted.settled?.result?.referenceSetDigest).toBe(f.referenceSetDigest);expect(accepted.binding.referenceSetDigest).toBe(f.referenceSetDigest);
  expect(await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:accepted.binding,taskId:accepted.child.taskId,outcome:'ready',result:{...accepted.result,referenceSetDigest:'f'.repeat(64)},reason:null},f.signal)).toBeNull();
 });
 it('releases registration on Stop and requires exact registration in a new epoch without resetting holds or choosing another trial',async()=>{
  const f=await referenceFixture(true),policy=f.manifest.canaryPolicy;if(policy.kind!=='sample-trial')throw Error('sample');
  const selection={...f.parent,selectionPolicyDigest:await digestGeneralImageCollectionSelectionPolicy(policy),sheetDigest:policy.sheetDigest,sheetPngBase64:Buffer.from(f.sheetBytes!).toString('base64')},handle=f.broker.beginTrial(selection)!;await f.broker.selectTrial(handle,selection,{selectRepresentative:async request=>({decision:{kind:'chosen',chosenIndex:2,reason:'Visible sample variation'},receipt:{taskId:request.selectionId,intentEpoch:0,policyId:f.policy.policyId,route:'routine',model:'routine',reservedMicros:10,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}})},f.signal,async()=>true);
  await f.register();const selected=f.broker.snapshotReceipt(f.parent)!;await f.broker.stop(f.parent);const resumed=(await f.broker.resume({...f.admission,ledgerId:selected.ledgerId,expectedExecutionEpoch:1,expectedLedgerRevision:selected.ledgerRevision,memberIds:['member-2']},f.status,f.signal))!;expect(resumed.canaryMemberId).toBe('member-2');expect(resumed.selection).toEqual(selected.selection);expect(resumed.retained).toEqual(selected.retained);
  const parent={...f.parent,admissionId:resumed.admissionId,executionEpoch:resumed.executionEpoch};expect(await f.broker.admitItem(f.item(2,parent),f.signal)).toBeNull();expect(f.broker.beginReferenceRegistration(f.registration)).toBeNull();const registration={...f.registration,...parent};const fresh=f.broker.beginReferenceRegistration(registration)!;expect(await f.broker.registerReference(fresh,registration,f.signal)).not.toBeNull();expect((await f.broker.admitItem(f.item(2,parent),f.signal))?.child.isCanary).toBe(true);expect(f.events.filter(event=>event.kind==='selection-start')).toHaveLength(1);
 });
 it('revokes queued and late registrations on Stop and does not restore registration on restart',async()=>{
  const f=await referenceFixture(),handle=f.broker.beginReferenceRegistration(f.registration)!;await f.broker.stop(f.parent);expect(handle.signal.aborted).toBe(true);expect(await f.broker.registerReference(handle,f.registration,f.signal)).toBeNull();expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();
  const replay=new GeneralImageCollectionBroker(f.journal,new GeneralImageChildCapacity()),stopped=f.broker.snapshotReceipt(f.parent)!;const renewed=(await replay.resume({...f.admission,ledgerId:stopped.ledgerId,expectedExecutionEpoch:1,expectedLedgerRevision:stopped.ledgerRevision,memberIds:['member-0']},f.status,f.signal))!;const parent={...f.parent,admissionId:renewed.admissionId,executionEpoch:renewed.executionEpoch};expect(await replay.admitItem(f.item(0,parent),f.signal)).toBeNull();
 });
});

it('refuses reference registration substitution and requires the dedicated current worker capability',async()=>{
 const f=await referenceFixture();expect(f.broker.beginReferenceRegistration({...f.registration,referenceSetDigest:'f'.repeat(64)})).toBeNull();expect(f.broker.beginReferenceRegistration({...f.registration,executionEpoch:2})).toBeNull();
 const manifest={...f.manifest,collectionId:'reference-capability-missing'},before=f.events.length;expect(await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)},{...f.status,collectionReference:undefined},f.signal)).toBeNull();expect(f.events).toHaveLength(before);
 const request={...f.registration,referencePngBase64:Buffer.from(encodeRgba8Png({width:2,height:1,data:new Uint8Array(8)})).toString('base64')},handle=f.broker.beginReferenceRegistration(request)!;expect(await f.broker.registerReference(handle,request,f.signal)).toBeNull();expect(f.broker.beginReferenceRegistration(f.registration)).toBeNull();expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();
});
it.each(['stop','close'] as const)('drains an in-flight reference registration after %s without late pixel authority',async action=>{
 const f=await referenceFixture(),handle=f.broker.beginReferenceRegistration(f.registration)!;let entered!:()=>void,release!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
 const original=CollectionReferenceRegistry.prototype.register,spy=vi.spyOn(CollectionReferenceRegistry.prototype,'register').mockImplementation(async function(this:CollectionReferenceRegistry,request,signal){entered();await gate;return await original.call(this,request,signal);});
 try{const registering=f.broker.registerReference(handle,f.registration,f.signal);await started;let done=false;const stopping=(action==='stop'?f.broker.stop(f.parent):f.broker.close()).then(value=>{done=true;return value;});expect(handle.signal.aborted).toBe(true);await Promise.resolve();expect(done).toBe(false);release();expect(await registering).toBeNull();await stopping;expect(f.events.some(event=>event.kind==='attempt')).toBe(false);expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();}finally{release();spy.mockRestore();}
});


async function compactPreparedFixture(){
 const model={modelId:'sam3.1',checkpointSha256:'c'.repeat(64),executionRevision:'sam-text-region-preparation-v1'};
 const definition:GeneralImageMethodDefinition={schema:'general-image-method-v3',name:'Tint region',purpose:'Tint the subject',appliesWhen:'One subject',excludes:'',guidance:'',parameters:[],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'},regionPreparation:{kind:'sam-text',model,queryParts:[{kind:'literal',text:'chair'}],matches:'exactly-one',target:'inside'}};
 const f=await fixture(3,false,false,false,definition),{child}=(await f.broker.admitItem(f.item(0),f.signal))!,member=child.member;
 const request={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,collectionBinding:child.binding};expect(f.broker.deriveExperiment(request)).toBeNull();
 const base={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,source:f.source,protectionMask:null,method:f.manifest.method,invocation:member.invocation,invocationDigest:member.invocationDigest,collectionBinding:child.binding};expect(f.broker.beginPreparation(child,base)).toBe(true);expect(f.broker.deriveExperiment(request)).toBeNull();
 const invocation={...member.invocation,targetRegionId:'compact-region'},sourceDigest=await digestGeneralImagePixels(f.source),resolvedInvocationDigest=await digestGeneralImageMethodInvocation(invocation),mask={id:'mask',name:'Task region',role:'mask' as const,...encodeGeneralImagePixels(1,1,new Uint8Array([0,0,0,255]))!};
 const region={id:'compact-region',taskId:child.taskId,intentEpoch:0,sourceAssetId:'source',sourceSha256:sourceDigest,maskSha256:'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89',width:1,height:1,version:1,bounds:{x:0,y:0,width:1,height:1},coverage:1,parentIds:[],overlayPreviewId:null,provenance:'model' as const,modelId:model.modelId,checkpointSha256:model.checkpointSha256,score:0.9,scoreKind:'detector-confidence' as const,alpha8Base64:'/w=='};
 const registryId='compact-registry',preparation:GeneralImageMethodRegionPreparationResult={receipt:{schema:GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA,preparationId:'compact-prepared',taskId:child.taskId,intentEpoch:0,methodContentDigest:f.manifest.method.contentDigest,originalInvocationDigest:member.invocationDigest,resolvedInvocationDigest,sourceDigest,sourceSha256:sourceDigest,protectionDigest:null,effectiveMaskSha256:await digestGeneralImagePixels(mask),model,targetRegionId:region.id,completedOperations:1,proofRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_PROOF_REVISION,logicalOperations:1,supportOrigin:'computed',originPreparationId:'compact-prepared',supportKey:await digestGeneralImageMethodRegionPreparationSupportKey(base,registryId),registryId},invocation,region,effectiveMask:mask};
 expect(f.broker.prepared(child,preparation)).toBe(true);return{...f,child,request,preparation};
}
describe('compact original collection Python derivation',()=>{
 it('derives the exact original DTO without consuming or changing ledger budgets',async()=>{
  const f=await fixture(),{child}=(await f.broker.admitItem(f.item(0),f.signal))!,before=f.broker.snapshotReceipt(f.parent),events=f.events.length,request={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,collectionBinding:child.binding};
  const derived=f.broker.deriveExperiment(request)!;expect(await f.broker.allowExperiment(child,{...derived,taskId:'wrong-task'})).toBe(false);expect(derived).toEqual({version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets:[f.source],collectionBinding:child.binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}});expect(derived.assets[0]).not.toBe(child.source);expect(derived.method?.definition).not.toBe(child.session.manifest.method.definition);
  expect(f.broker.deriveExperiment(request)).toEqual(derived);expect(child.state).toBe('admitted');expect(child.executing).toBe(false);expect(f.events).toHaveLength(events);expect(f.broker.snapshotReceipt(f.parent)).toEqual(before);expect(f.broker.compactExecutionSchemas).toEqual(['general-image-method-v1','general-image-method-v3']);
 });
 it.each(['legacy-first','compact-first'] as const)('consumes the same original gate exactly once when routes race (%s)',async order=>{
  const f=await fixture(),{child}=(await f.broker.admitItem(f.item(0),f.signal))!,compact={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,collectionBinding:child.binding},derived=f.broker.deriveExperiment(compact)!;const legacy={...derived,assets:[f.source]},inputs=order==='legacy-first'?[legacy,derived]:[derived,legacy];
  const retained=f.broker.snapshotReceipt(f.parent)?.retained;expect(await Promise.all(inputs.map(request=>f.broker.allowExperiment(child,request)))).toEqual([true,false]);expect(f.broker.deriveExperiment(compact)).toBeNull();expect(f.broker.snapshotReceipt(f.parent)?.retained).toEqual(retained);
 });
 it('rejects wrong task/binding, caller execution options, terminal, stopped and repair attempts',async()=>{
  const f=await fixture(),{child}=(await f.broker.admitItem(f.item(0),f.signal))!,request={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,collectionBinding:child.binding};
  expect(f.broker.deriveExperiment({...request,taskId:'wrong-task'})).toBeNull();expect(f.broker.deriveExperiment({...request,collectionBinding:{...child.binding,executionEpoch:2}})).toBeNull();expect(f.broker.deriveExperiment({...request,collectionBinding:{...child.binding,referenceSetDigest:'f'.repeat(64)}})).toBeNull();
  const withPixels={...request,assets:[f.source]};expect(f.broker.deriveExperiment(withPixels)).toBeNull();const withMask={...request,targetRegionId:'caller-mask'};expect(f.broker.deriveExperiment(withMask)).toBeNull();
  f.broker.finish(child);expect(f.broker.deriveExperiment(request)).toBeNull();const other=await fixture(),admitted=(await other.broker.admitItem(other.item(0),other.signal))!;await other.broker.stop(other.parent);expect(other.broker.deriveExperiment({version:GENERAL_IMAGE_PROTOCOL,taskId:admitted.child.taskId,collectionBinding:admitted.child.binding})).toBeNull();
  const repair=await negativeRepairFixture();expect(repair.broker.deriveExperiment({version:GENERAL_IMAGE_PROTOCOL,taskId:repair.child.taskId,collectionBinding:repair.child.binding})).toBeNull();
 });
 it('derives the exact fixed registered reference and rejects substituted or revoked assets through the shared gate',async()=>{
  const f=await referenceFixture();expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();await f.register();const{child}=(await f.broker.admitItem(f.item(0),f.signal))!,request={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,collectionBinding:child.binding},derived=f.broker.deriveExperiment(request)!;expect(derived.assets).toEqual(f.broker.childAssets(child));expect(derived.collectionBinding?.referenceSetDigest).toBe(f.referenceSetDigest);
  expect(await f.broker.allowExperiment(child,{...derived,assets:[derived.assets[0]!]})).toBe(false);expect(await f.broker.allowExperiment(child,{...derived,assets:[derived.assets[0]!,{...derived.assets[1]!,rgbaBase64:Buffer.from(new Uint8Array(8)).toString('base64')}]})).toBe(false);await f.broker.stop(f.parent);expect(f.broker.deriveExperiment(request)).toBeNull();expect(await f.broker.allowExperiment(child,derived)).toBe(false);
 });
 it('retains the exact private resolved V3 receipt and target for the common mask-authorizing dispatcher',async()=>{
  const f=await compactPreparedFixture(),derived=f.broker.deriveExperiment(f.request)!;expect(derived.targetRegionId).toBe(f.preparation.receipt.targetRegionId);expect(derived.method?.preparation).toEqual(f.preparation.receipt);expect(derived.method?.invocation).toEqual(f.preparation.invocation);expect(derived.method?.invocationDigest).toBe(f.preparation.receipt.resolvedInvocationDigest);expect(derived.assets).toEqual([f.source]);expect(derived.assets.some(asset=>asset.role==='mask')).toBe(false);expect(f.child.preparation?.effectiveMask).toEqual(f.preparation.effectiveMask);
  expect(await f.broker.allowExperiment(f.child,{...derived,method:{...derived.method!,preparation:{...derived.method!.preparation!,preparationId:'caller-preparation'}}})).toBe(false);expect(await Promise.all([f.broker.allowExperiment(f.child,derived),f.broker.allowExperiment(f.child,derived)])).toEqual([true,false]);expect(await f.broker.candidate(f.child,encodeGeneralImagePixels(1,1,new Uint8Array([9,2,3,0]))!)).toBe(false);expect(await f.broker.candidate(f.child,f.candidate)).toBe(true);
 });
});

it('keeps image-service methods outside compact original Python derivation',async()=>{
 const f=await fixture();const{regionPreparation:_preparation,...unpreparedDefinition}=f.manifest.method.definition;const definition:GeneralImageMethodDefinition={...unpreparedDefinition,schema:'general-image-method-v2',artifact:{kind:'image-service',target:'task-allowed-area',promptParts:[{kind:'literal',text:'Apply a tint'}]}};
 const imageService={provider:'gemini',model:'image-model',executionRevision:'gemini-png-v1',maxCostMicrosPerCall:30},manifest={...f.manifest,collectionId:'image-compact-refused',method:{...f.manifest.method,definition,contentDigest:await digestGeneralImageMethodDefinition(definition)},shareImageService:true,imageService,serviceContextDigest:await digestGeneralImageImageServiceContext(imageService),budgets:{modelMicros:100000,imageMicros:30,totalMicros:100030}};
 const receipt=(await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)},{...f.status,imageService},f.signal))!,parent={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};
 const{child}=(await f.broker.admitItem({...f.item(0,parent),taskId:'image-task',attemptId:'image-attempt'},f.signal))!;expect(f.broker.deriveExperiment({version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,collectionBinding:child.binding})).toBeNull();expect(child.state).toBe('admitted');
});


async function preparedReferenceFixture(){
 const model={modelId:'sam3.1',checkpointSha256:'c'.repeat(64),executionRevision:'sam-text-region-preparation-v1'},definition:GeneralImageMethodDefinition={schema:'general-image-method-v4',name:'Prepared reference',purpose:'Use the reference inside fresh source support',appliesWhen:'One source subject',excludes:'',guidance:'',parameters:[],referenceSlots:[{name:'logo',required:true}],artifact:{kind:'python',program:'def edit(images, context): pass'},regionPreparation:{kind:'sam-text',model,queryParts:[{kind:'literal',text:'chair'}],matches:'exactly-one',target:'inside'}};
 const f=await fixture(3,false,false,true,definition),policy=f.manifest.sharedReference!,referenceSetDigest=await digestGeneralImageCollectionReferenceSet(policy),registration={...f.parent,referencePolicy:policy,referenceSetDigest,referencePngBase64:Buffer.from(f.referencePng!).toString('base64')},handle=f.broker.beginReferenceRegistration(registration)!;expect(await f.broker.registerReference(handle,registration,f.signal)).not.toBeNull();
 const{child,receipt}=(await f.broker.admitItem(f.item(0),f.signal))!,member=child.member;
 const base={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,source:f.source,protectionMask:null,method:f.manifest.method,invocation:member.invocation,invocationDigest:member.invocationDigest,collectionBinding:child.binding,referencePreparation:{kind:'collection-reference' as const,referenceSetDigest}};
 expect(f.broker.beginPreparation(child,{...base,referencePreparation:undefined})).toBe(false);expect(f.broker.beginPreparation(child,{...base,referencePreparation:{kind:'collection-reference',referenceSetDigest:'f'.repeat(64)}})).toBe(false);expect(f.broker.beginPreparation(child,base)).toBe(true);
 const reference=f.broker.preparationReference(child,base)!;expect(reference.id).toBe('collection-reference');expect(base).not.toHaveProperty('reference');expect(base.referencePreparation).not.toHaveProperty('reference');
 const witness=(await createGeneralImageMethodReferenceWitnessFromCollection('logo',{assetId:policy.assetId,source:policy.source,canonicalPngDigest:policy.canonicalPngDigest,canonicalPngBytes:policy.canonicalPngBytes},reference))!,invocation={...member.invocation,targetRegionId:'v4-region'},sourceDigest=await digestGeneralImagePixels(f.source),mask={id:'mask',name:'Task region',role:'mask' as const,...encodeGeneralImagePixels(1,1,new Uint8Array([0,0,0,255]))!},registryId='v4-registry';
 const region={id:'v4-region',taskId:child.taskId,intentEpoch:0,sourceAssetId:'source',sourceSha256:sourceDigest,maskSha256:'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89',width:1,height:1,version:1,bounds:{x:0,y:0,width:1,height:1},coverage:1,parentIds:[],overlayPreviewId:null,provenance:'model' as const,modelId:model.modelId,checkpointSha256:model.checkpointSha256,score:0.9,scoreKind:'detector-confidence' as const,alpha8Base64:'/w=='};
 const preparation:GeneralImageMethodRegionPreparationResult={receipt:{schema:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_RECEIPT_SCHEMA,preparationId:'v4-prepared',taskId:child.taskId,intentEpoch:0,methodContentDigest:f.manifest.method.contentDigest,originalInvocationDigest:member.invocationDigest,resolvedInvocationDigest:await digestGeneralImageMethodInvocation(invocation),sourceDigest,sourceSha256:sourceDigest,protectionDigest:null,effectiveMaskSha256:await digestGeneralImagePixels(mask),model,targetRegionId:region.id,completedOperations:1,proofRevision:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION,logicalOperations:1,supportOrigin:'computed',originPreparationId:'v4-prepared',supportKey:await digestGeneralImagePreparedReferenceSupportKey(base,registryId,witness,f.status.methodPreparedReference),registryId,referenceWitness:witness,referenceWitnessDigest:await digestGeneralImageMethodReferenceWitness(witness)},invocation,region,effectiveMask:mask};
 const execution={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets:[f.source,reference],collectionBinding:child.binding,targetRegionId:region.id,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation,invocationDigest:preparation.receipt.resolvedInvocationDigest,preparation:preparation.receipt}};
 return{...f,child,itemReceipt:receipt,base,preparation,execution,referenceSetDigest,witness};
}
describe('live collection prepared-reference boundary',()=>{
 it('requires exact dedicated V4 capability before parent work while stored metadata remains readable',async()=>{
  const f=await preparedReferenceFixture(),manifest={...f.manifest,collectionId:'v4-unsupported'},admission={version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)},events=f.events.length;
  expect(await f.broker.admit(admission,{...f.status,methodPreparedReference:undefined},f.signal)).toBeNull();expect(await f.broker.admit(admission,{...f.status,methodPreparedReference:{...f.status.methodPreparedReference!,ready:false}},f.signal)).toBeNull();expect(f.events).toHaveLength(events);expect(f.broker.compactExecutionSchemas).not.toContain('general-image-method-v4');expect(f.broker.deriveExperiment({version:GENERAL_IMAGE_PROTOCOL,taskId:f.child.taskId,collectionBinding:f.child.binding})).toBeNull();
 });
 it('binds fresh support to the current private reference witness and rejects altered bindings or reuse proof',async()=>{
  const f=await preparedReferenceFixture(),receipt=f.preparation.receipt;if(receipt.proofRevision!==GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION)throw Error('reference proof');
  expect(f.broker.prepared(f.child,{...f.preparation,receipt:{...receipt,referenceWitness:{...receipt.referenceWitness,pixelDigest:'f'.repeat(64)}}})).toBe(false);expect(f.broker.prepared(f.child,{...f.preparation,invocation:{...f.preparation.invocation,referenceBindings:[]}})).toBe(false);expect(f.broker.prepared(f.child,{...f.preparation,receipt:{...receipt,completedOperations:0}})).toBe(false);expect(f.broker.prepared(f.child,f.preparation)).toBe(true);
  expect(await f.broker.allowExperiment(f.child,{...f.execution,targetRegionId:'caller-target'})).toBe(false);expect(await f.broker.allowExperiment(f.child,{...f.execution,assets:[f.source]})).toBe(false);expect(await f.broker.allowExperiment(f.child,{...f.execution,assets:[f.source,{...f.execution.assets[1]!,rgbaBase64:Buffer.from(new Uint8Array(8)).toString('base64')}]})).toBe(false);const approvals=await Promise.all([f.broker.allowExperiment(f.child,f.execution),f.broker.allowExperiment(f.child,f.execution)]);
  // Reference witness verification yields; exclusive approval does not promise which caller finishes first.
  expect(approvals.sort()).toEqual([false,true]);expect(await f.broker.allowExperiment(f.child,f.execution)).toBe(false);expect(await f.broker.candidate(f.child,encodeGeneralImagePixels(1,1,new Uint8Array([9,2,3,0]))!)).toBe(false);expect(await f.broker.candidate(f.child,f.candidate)).toBe(true);
 });
 it('requires reference evidence and supplies initial support evidence before settling both identities',async()=>{
  const f=await preparedReferenceFixture();expect(f.broker.prepared(f.child,f.preparation)).toBe(true);expect(await f.broker.allowExperiment(f.child,f.execution)).toBe(true);expect(await f.broker.candidate(f.child,f.candidate)).toBe(true);
  const reference=f.execution.assets[1]!,previews=[await createGeneralImagePreview(f.source,'source','source'),await createGeneralImagePreview(f.candidate,'candidate','candidate')],request:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:f.child.taskId,intentEpoch:0,role:'critic',routingPolicyId:f.policy.policyId,routing:{route:'expert-critic',reason:'collection-canary'},maxModelCostMicros:f.itemReceipt.budgets.modelMicros,planAllowed:false,goal:f.manifest.goal,assets:f.execution.assets.map(({id,name,role,width,height})=>({id,name,role,width,height})),journal:[],previews,feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:0,remainingInspections:0,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:f.manifest.visualRequirements,step:1,collectionBinding:{...f.child.binding,candidatePixelDigest:f.child.candidateDigest!}};
  expect(await f.broker.criticRequest(f.child,request)).toBeNull();const checked=await f.broker.criticRequest(f.child,{...request,previews:[...previews,await createGeneralImagePreview(reference,'collection-reference','reference')]});expect(checked?.previews.some(preview=>preview.role==='reference')).toBe(true);expect(checked?.previews.some(preview=>preview.role==='region')).toBe(true);expect(checked?.regions?.[0]?.id).toBe(f.preparation.region.id);
  await f.broker.reserve(f.child,'model',20,f.signal);await f.broker.reviewed(f.child,{proposal:{kind:'critique',verdict:'accept',summary:'Reference follows source support',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]},receipt:{taskId:f.child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'expert-critic',model:'expert',reservedMicros:20,usage:null}});
  const identity={collectionId:f.child.binding.collectionId,memberId:f.child.member.memberId,attemptId:f.child.binding.attemptId,executionEpoch:f.child.binding.executionEpoch,manifestDigest:f.child.session.digest,sourceOriginalSha256:f.child.member.source.originalSha256,sourcePixelDigest:f.child.member.source.sourcePixelDigest,methodContentDigest:f.manifest.method.contentDigest,invocationDigest:f.child.member.invocationDigest,referenceSetDigest:f.referenceSetDigest,resolvedInvocationDigest:f.preparation.receipt.resolvedInvocationDigest,preparation:summarizeGeneralImageMethodRegionPreparation(f.preparation.receipt,f.status.methodPreparedReference),candidatePixelDigest:f.child.candidateDigest!,candidatePngDigest:f.child.candidatePngDigest!,visualRequirementsDigest:f.child.session.criteriaDigest,reviewReceiptId:f.child.reviewReceiptId!};
  expect(parseGeneralImageCollectionResultIdentity(identity)).toEqual(identity);expect(await verifyGeneralImageCollectionResultIdentity(identity,f.manifest)).toBe(true);const result=await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:f.child.binding,taskId:f.child.taskId,outcome:'ready',result:identity,reason:null},f.signal);expect(result?.result?.referenceSetDigest).toBe(f.referenceSetDigest);expect(result?.result?.preparation?.proofRevision).toBe(GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION);
 });
 it('revokes private reference preparation and execution on Stop',async()=>{
  const f=await preparedReferenceFixture();expect(f.broker.prepared(f.child,f.preparation)).toBe(true);await f.broker.stop(f.parent);expect(f.broker.preparationReference(f.child,f.base)).toBeNull();expect(await f.broker.allowExperiment(f.child,f.execution)).toBe(false);expect(f.broker.prepared(f.child,f.preparation)).toBe(false);
 });
});

it.each(['witness-digest','effective-mask'] as const)('independently rejects altered V4 %s before consuming original execution',async kind=>{
 const f=await preparedReferenceFixture(),receipt=f.preparation.receipt;if(receipt.proofRevision!==GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION)throw Error('reference proof');
 const preparation=kind==='witness-digest'?{...f.preparation,receipt:{...receipt,referenceWitnessDigest:'f'.repeat(64)}}:{...f.preparation,effectiveMask:{...f.preparation.effectiveMask,...encodeGeneralImagePixels(1,1,new Uint8Array([0,0,0,0]))!}};
 expect(f.broker.prepared(f.child,preparation)).toBe(true);const execution={...f.execution,method:{...f.execution.method,preparation:preparation.receipt}};expect(await f.broker.allowExperiment(f.child,execution)).toBe(false);expect(f.child.executing).toBe(false);expect(f.child.state).toBe('prepared');
});

async function imageSpendFixture(){
 const f=await fixture();const {regionPreparation:omittedRegionPreparation,...baseDefinition}=f.manifest.method.definition;void omittedRegionPreparation;const definition:GeneralImageMethodDefinition={...baseDefinition,schema:'general-image-method-v2',artifact:{kind:'image-service',target:'task-allowed-area',promptParts:[{kind:'literal',text:'Tint'}]}};
 const imageService={provider:'openai',model:'image-model',executionRevision:'fixture',maxCostMicrosPerCall:30};
 const manifest={...f.manifest,collectionId:'actual-collection',method:{...f.manifest.method,definition,contentDigest:await digestGeneralImageMethodDefinition(definition)},shareImageService:true,imageService,serviceContextDigest:await digestGeneralImageImageServiceContext(imageService),budgets:{modelMicros:100000,imageMicros:100,totalMicros:100100}};
 const receipt=(await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)},{...f.status,imageService},f.signal))!,parent={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};
 const admitted=(await f.broker.admitItem({...f.item(0,parent),taskId:'actual-task',attemptId:'actual-attempt'},f.signal))!;
 const reservation=(await f.broker.reserve(admitted.child,'image',30,f.signal))!;
 return {...f,manifest,receipt,parent,admitted,reservation};
}

it.each([12,35])('settles collection image usage to %i and blocks the collection on a per-image overage',async actual=>{
 const f=await imageSpendFixture(),{admitted,reservation}=f;
 await f.broker.settleImage(reservation,{costStatus:'actual',reservedMicros:30,chargedMicros:actual,usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}});
 expect(f.events).toContainEqual(expect.objectContaining({kind:'image-settlement',receipt:expect.objectContaining({chargedMicros:actual})}));
 if(actual>30){expect(admitted.child.session.blocked).toBe(true);expect(f.events).toContainEqual(expect.objectContaining({kind:'terminal',retainedImageMicros:actual}));}
 else expect(admitted.child.session.blocked).toBe(false);
});

it('keeps a per-image over-cap block across stop and broker restart below the total budget',async()=>{
 const f=await imageSpendFixture();
 await f.broker.settleImage(f.reservation,{chargedMicros:35,reservedMicros:30,costStatus:'actual',usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}});
 await f.broker.stop(f.parent);
 const replay=new GeneralImageCollectionBroker(f.journal,new GeneralImageChildCapacity());
 expect(await replay.resume({version:GENERAL_IMAGE_PROTOCOL,manifest:f.manifest,manifestDigest:f.receipt.manifestDigest,ledgerId:f.receipt.ledgerId,expectedExecutionEpoch:1,expectedLedgerRevision:f.receipt.ledgerRevision,memberIds:['member-1']},{...f.status,imageService:f.manifest.imageService},f.signal)).toBeNull();
 expect(replay.ready).toBe(true);
});
it('falls back to conservative settlement on a mismatched reservation receipt and still blocks',async()=>{
 const f=await imageSpendFixture();
 await f.broker.settleImage(f.reservation,{chargedMicros:35,reservedMicros:29,costStatus:'actual',usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}});
 expect(f.admitted.child.session.blocked).toBe(true);
 expect(f.events.some(event=>event.kind==='image-settlement')).toBe(false);
 expect(f.events).toContainEqual(expect.objectContaining({kind:'terminal',retainedImageMicros:35}));
});
it.each([12,35])('ignores late refunds and records a late overage of %i after terminal without faulting the journal',async actual=>{
 const f=await imageSpendFixture();
 await f.broker.close();
 const before=f.events.length;
 await f.broker.settleImage(f.reservation,{chargedMicros:actual,reservedMicros:30,costStatus:'actual',usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}});
 expect(f.events.slice(before).some(event=>event.kind==='image-settlement')).toBe(false);
 expect(f.events.slice(before).some(event=>event.kind==='image-overage')).toBe(actual>30);
 expect(f.broker.ready).toBe(true);
});
});

describe('collectionReferenceRegistry', () => {
  async function fixture(width = 2) {
    const rgba = new Uint8Array(width * 4);
    for (let x = 0; x < width; x += 1) rgba.set(x % 2 === 0 ? [123, 37, 229, 0] : [231, 98, 42, 1], x * 4);
    const png = encodeRgba8Png({ width, height: 1, data: rgba });
    const pngDigest = await sha256Bytes(png);
    const parent: GeneralImageCollectionParentRequest = { version: 'general-image-v13', collectionId: 'collection', manifestDigest: 'a'.repeat(64), ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1 };
    const policy: GeneralImageCollectionReferencePolicy = { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, source: { originalSha256: pngDigest, sourcePixelDigest: await sha256Bytes(rgba), width, height: 1, encodedBytes: png.length, decodeRevision: GENERAL_IMAGE_COLLECTION_DECODE_REVISION }, canonicalPngDigest: pngDigest, canonicalPngBytes: png.length, bindings: [{ name: 'logo', assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID }] };
    const referenceSetDigest = await digestGeneralImageCollectionReferenceSet(policy);
    const request: GeneralImageCollectionReferenceRegistrationRequest = { ...parent, referencePolicy: policy, referenceSetDigest, referencePngBase64: Buffer.from(png).toString('base64') };
    let current = true;
    const registry = new CollectionReferenceRegistry({ parent, referencePolicy: policy, referenceSetDigest, isCurrent: () => current });
    const source: GeneralImageAsset = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([4, 5, 6, 255]))!, id: 'source', name: 'Source', role: 'source' };
    return { parent, policy, request, registry, source, rgba, png, stop: () => { current = false; } };
  }
  const signal = new AbortController().signal;
  describe('private fixed collection reference registry', () => {
    it('issues only verified immutable neutral inputs and preserves RGB beneath low or zero alpha', async () => {
      const f = await fixture();
      const receipt = await f.registry.register(f.request, signal);
      expect(receipt).not.toBeNull();
      const input = f.registry.read(receipt!, f.source)!;
      expect(input.assets).toHaveLength(2);
      expect(input.asset).toMatchObject({ id: 'collection-reference', name: 'Reference', role: 'reference' });
      expect(decodeGeneralImagePixels(input.asset)).toEqual(f.rgba);
      expect(input.preview).toMatchObject({ assetId: 'collection-reference', role: 'reference', width: 2, height: 1 });
      const preview = await decodeRgba8Png(Buffer.from(input.preview.dataUrl.split(',')[1]!, 'base64'));
      expect(preview.data).toEqual(f.rgba);
      expect(Object.isFrozen(input)).toBe(true);
      expect(Object.isFrozen(input.asset)).toBe(true);
      expect(Object.isFrozen(input.assets)).toBe(true);
      expect(f.registry.read({ ...receipt! }, f.source)).toBeNull();
    });
    it('never shares mutable decoded input arrays between children', async () => {
      const f = await fixture(); const receipt = await f.registry.register(f.request, signal);
      const first = f.registry.read(receipt!, f.source)!;
      const second = f.registry.read(receipt!, f.source)!;
      expect(first.asset).not.toBe(second.asset);
      decodeGeneralImagePixels(first.asset)!.fill(0);
      expect(decodeGeneralImagePixels(second.asset)).toEqual(f.rgba);
      expect(decodeGeneralImagePixels(f.registry.read(receipt!, f.source)!.asset)).toEqual(f.rgba);
    });
    it('consumes registration once, including refused and concurrent attempts', async () => {
      const f = await fixture();
      const pending = f.registry.register(f.request, signal);
      expect(await f.registry.register(f.request, signal)).toBeNull();
      const receipt = await pending;
      expect(receipt).not.toBeNull();
      expect(await f.registry.register(f.request, signal)).toBeNull();
      expect(f.registry.isCurrent(receipt!)).toBe(true);
      const invalid = await fixture();
      expect(await invalid.registry.register({ ...invalid.request, referenceSetDigest: 'b'.repeat(64) }, signal)).toBeNull();
      expect(await invalid.registry.register(invalid.request, signal)).toBeNull();
    });
    it('refuses substituted parent, policy, canonical PNG and pixel identity', async () => {
      for (const change of [
        (f: Awaited<ReturnType<typeof fixture>>) => ({ ...f.request, executionEpoch: 2 }),
        (f: Awaited<ReturnType<typeof fixture>>) => ({ ...f.request, referencePolicy: { ...f.policy, canonicalPngDigest: 'c'.repeat(64) } }),
        (f: Awaited<ReturnType<typeof fixture>>) => ({ ...f.request, referencePngBase64: Buffer.from(encodeRgba8Png({ width: 2, height: 1, data: new Uint8Array(8) })).toString('base64') }),
        (f: Awaited<ReturnType<typeof fixture>>) => ({ ...f.request, referencePolicy: { ...f.policy, source: { ...f.policy.source, sourcePixelDigest: 'd'.repeat(64) } } }),
      ]) {
        const f = await fixture(); expect(await f.registry.register(change(f), signal)).toBeNull();
      }
    });
    it('bounds the derived preview and excludes generic extra or oversize child assets', async () => {
      const f = await fixture(512); const receipt = await f.registry.register(f.request, signal);
      expect(f.registry.read(receipt!, f.source)!.preview).toMatchObject({ width: 256, height: 1 });
      expect(f.registry.read(receipt!, { ...f.source, id: 'other' })).toBeNull();
      expect(f.registry.read(receipt!, { ...f.source, role: 'reference' })).toBeNull();
      expect(f.registry.read(receipt!, { ...f.source, name: '/private/host/path' })).toBeNull();
      expect(f.registry.read(receipt!, { ...f.source, width: 2_000_001 })).toBeNull();
    });
    it('revokes issued reads and late registration on Stop, close and epoch loss', async () => {
      const late = await fixture(); const pending = late.registry.register(late.request, signal);
      late.registry.close(); expect(await pending).toBeNull();
      expect(await late.registry.register(late.request, signal)).toBeNull();
      const f = await fixture(); const receipt = await f.registry.register(f.request, signal);
      f.stop(); expect(f.registry.isCurrent(receipt!)).toBe(false);
      expect(f.registry.read(receipt!, f.source)).toBeNull();
      const aborted = await fixture();
      expect(await aborted.registry.register(aborted.request, AbortSignal.abort())).toBeNull();
      const good = await aborted.registry.register(aborted.request, signal);
      expect(good).not.toBeNull();
      expect(aborted.registry.read(good!, aborted.source, AbortSignal.abort())).toBeNull();
      expect(aborted.registry.isCurrent(good!)).toBe(true);
    });
  });
});

describe('collectionRepair', () => {
  const source={id:'source',name:'Source',role:'source' as const,width:1,height:1,rgbaBase64:'AQID/w=='};
  const binding={collectionId:'collection',manifestDigest:'a'.repeat(64),admissionId:'admission',executionEpoch:1,memberId:'member',attemptId:'attempt'};
  async function fixture(){const definition:GeneralImageMethodDefinition={schema:'general-image-method-v1',name:'Tint',purpose:'Tint source',appliesWhen:'Source is available',excludes:'',guidance:'',parameters:[{name:'amount',type:'number',min:0,max:1,default:0.5},{name:'hue',type:'number',min:0,max:360,default:10}],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'}};const method:GeneralImageMethodVersion={methodId:'method',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'fixture',route:'repair'}};return{method,original:{parameters:[{name:'amount',value:0.5},{name:'hue',value:10}],referenceBindings:[]},variants:new CollectionRepairVariants()};}
  describe('private collection numeric variants',()=>{
   it('changes only declared numeric values and consumes exact authority once',async()=>{const f=await fixture(),variant=(await f.variants.issue(f.method,f.original,['amount','hue'],[{name:'amount',value:0.7}],source))!;expect(variant.invocationDigest).toBe(await digestGeneralImageMethodInvocation(variant.invocation));expect(f.variants.consume('foreign',f.method,source,binding,'task')).toBeNull();const request=f.variants.consume(variant.variantId,f.method,source,binding,'task')!;expect(request.program).toBe(f.method.definition.artifact.kind==='python'?f.method.definition.artifact.program:'');expect(request.method?.invocation.parameters).toEqual([{name:'amount',value:0.7},{name:'hue',value:10}]);expect(f.variants.consume(variant.variantId,f.method,source,binding,'task')).toBeNull();expect(await new CollectionRepairVariants().issue(f.method,f.original,['amount'],[{name:'amount',value:0.5}],source)).toBeNull();});
   it('rejects range escapes, foreign fields and policy-order inversions',async()=>{for(const changes of [[{name:'amount',value:1.1}],[{name:'unknown',value:0.2}],[{name:'hue',value:20},{name:'amount',value:0.7}],[{name:'amount',value:0.7},{name:'amount',value:0.8}]]){const f=await fixture();expect(await f.variants.issue(f.method,f.original,['amount','hue'],changes,source)).toBeNull();}});
   it('revocation defeats pending issuance and serialized variants cannot restore authority',async()=>{const f=await fixture(),pending=f.variants.issue(f.method,f.original,['amount'],[{name:'amount',value:0.7}],source);f.variants.revoke();expect(await pending).toBeNull();const other=await fixture(),variant=(await other.variants.issue(other.method,other.original,['amount'],[{name:'amount',value:0.7}],source))!;expect(new CollectionRepairVariants().consume(JSON.parse(JSON.stringify(variant)).variantId,other.method,source,binding,'task')).toBeNull();});
  });
});

describe('collectionRepairModelContract', () => {
  function repairRequest(): GeneralImageCollectionRepairModelRequest {
    const preview = { assetId: 'source', role: 'source' as const, dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 };
    return { taskId: 'task', intentEpoch: 0, routingPolicyId: 'a'.repeat(64), model: 'model', modelCeilingMicros: 210000, goal: 'Brighten the chair', visualRequirements: [{ id: 'r1', text: 'Brighten the chair' }], method: { name: 'Light', purpose: 'Brighten', appliesWhen: 'Dark chair', excludes: '' }, parameters: [{ name: 'amount', min: 0, max: 1, current: 0.2 }, { name: 'radius', min: 1, max: 10, current: 3 }], negative: { verdict: 'revise', summary: 'Still dark', issues: ['Chair remains dark'] }, previews: { source: preview, rejectedResult: { ...preview, assetId: 'candidate', role: 'candidate' } } };
  }
  describe('closed numeric collection repair model contract', () => {
    it('projects only permitted metadata and current previews', () => {
      const request = repairRequest();
      const contract = prepareGeneralImageCollectionRepairModelContract({ ...request, program: 'secret', journal: ['secret'], method: { ...request.method, artifact: 'secret', learning: 'secret' }, negative: { ...request.negative, rawError: 'secret' } } as GeneralImageCollectionRepairModelRequest);
      expect(contract.metadata).not.toContain('secret');
      expect(contract.metadata).not.toContain(request.taskId);
      expect(contract.previews).toHaveLength(2);
    });
    it('refuses invalid finite definitions and accepts only changed policy-ordered numeric subsets', () => {
      const request = repairRequest();
      expect(() => prepareGeneralImageCollectionRepairModelContract({ ...request, parameters: [{ name: 'amount', min: 0, max: Infinity, current: 0.2 }] })).toThrow();
      const proposal = { kind: 'adjust', changes: [{ name: 'amount', value: 0.5 }], reason: null };
      expect(validateGeneralImageCollectionRepairModelDecision(proposal, request)).toEqual(proposal);
      for (const changes of [[{ name: 'amount', value: 0.2 }], [{ name: 'amount', value: 2 }], [{ name: 'other', value: 0.5 }], [{ name: 'radius', value: 4 }, { name: 'amount', value: 0.5 }], [{ name: 'amount', value: NaN }]]) expect(validateGeneralImageCollectionRepairModelDecision({ ...proposal, changes }, request)).toBeNull();
      expect(validateGeneralImageCollectionRepairModelDecision({ kind: 'decline', changes: [], reason: 'no-useful-adjustment' }, request)?.kind).toBe('decline');
      expect(validateGeneralImageCollectionRepairModelDecision({ ...proposal, tools: [] }, request)).toBeNull();
    });
    it('accounts known overages without truncating token counts', () => {
      const usage = collectionRepairUsageOverage({ input_tokens: 100000, output_tokens: 10000 }, 'openai', (input, output) => input * 2.5 + output * 5);
      expect(usage).toMatchObject({ inputTokens: 100000, outputTokens: 10000, estimatedCostMicros: 300000 });
      expect(collectionRepairUsageOverage({ serviceTier: 'standard', promptTokenCount: 100000, candidatesTokenCount: 10000, thoughtsTokenCount: 1000, totalTokenCount: 111000 }, 'gemini', (input, output) => input * 0.75 + output * 3.75)).toMatchObject({ estimatedCostMicros: 116250 });
    });
    it('accounts Gemini usage that omits thinking only when the total proves it was zero', () => {
      const truck = { promptTokenCount: 5836, candidatesTokenCount: 54, totalTokenCount: 5890, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 436 }, { modality: 'IMAGE', tokenCount: 5400 }], serviceTier: 'standard' };
      const price = (input: number, output: number) => input * 0.75 + output * 3.75;
      expect(collectionRepairUsageOverage(truck, 'gemini', price)).toEqual({ inputTokens: 5836, outputTokens: 54, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: Math.ceil(5836 * 0.75 + 54 * 3.75) });
      expect(collectionRepairUsageOverage({ ...truck, totalTokenCount: 5891 }, 'gemini', price)).toBeNull();
      expect(collectionRepairUsageOverage({ ...truck, thoughtsTokenCount: null }, 'gemini', price)).toBeNull();
      expect(collectionRepairUsageOverage({ ...truck, unknownCount: 1 }, 'gemini', price)).toBeNull();
    });
  });
});

describe('collectionSampleSelectionModelContract', () => {
  function request(): GeneralImageCollectionSampleModelRequest {
    const dataUrl = `data:image/png;base64,${Buffer.from(encodeRgba8Png({ width: 1152, height: 320, data: new Uint8Array(1152 * 320 * 4) })).toString('base64')}`;
    return { selectionId: 'selection-1', routingPolicyId: 'a'.repeat(64), model: 'gpt-6.1-terra', modelCeilingMicros: 210000, goal: 'Recolor the visible truck', visualRequirements: [{ id: 'r1', text: 'Keep the background' }], method: { name: 'Recolor', purpose: 'Change paint', appliesWhen: 'A visible truck', excludes: 'Occluded paint', parameters: [{ name: 'strength', type: 'number', min: 0, max: 1, default: 1 }] }, sheet: { dataUrl, width: 1152, height: 320, cells: [0, 1].map(index => ({ index, x: index * 384, y: 0, width: 384, height: 320 })) } };
  }

  describe('collection sample selection model contract', () => {
    it('projects explicit declarative fields and exactly one sheet without local method provenance', () => {
      const original = request();
      const value = { ...original, sourceDigests: ['secret-digest'], method: { ...original.method, artifact: { program: 'secret-code' }, guidance: 'secret-guidance', qualification: 'secret-proof' }, sheet: { ...original.sheet, cells: original.sheet.cells.map(cell => ({ ...cell, sourcePixelDigest: 'secret-pixels', fileName: 'secret-file' })) } };
      const contract = prepareGeneralImageCollectionSampleModelContract(value);
      expect(contract.metadata).not.toContain('secret');
      expect(contract.metadata).not.toContain(original.selectionId);
      expect(contract.preview.dataUrl).toBe(original.sheet.dataUrl);
      expect(JSON.parse(contract.metadata).sheet.cells).toEqual(original.sheet.cells);
    });

    it('rejects substituted sheet geometry and invalid declarative parameters before dispatch', () => {
      const original = request();
      expect(() => prepareGeneralImageCollectionSampleModelContract({ ...original, sheet: { ...original.sheet, cells: [{ ...original.sheet.cells[0]!, index: 2 }] } })).toThrow();
      expect(() => prepareGeneralImageCollectionSampleModelContract({ ...original, method: { ...original.method, parameters: [{ name: 'x', type: 'number', min: 0, max: 1, default: 2 }] } })).toThrow();
    });

    it('rejects invented indexes, duplicate group members and duplicate hints using exact sheet membership', () => {
      const original = request();
      const decision = { kind: 'chosen', chosenIndex: 1, reason: 'Clear view', groups: [], hints: [] };
      expect(validateGeneralImageCollectionSampleModelDecision(decision, original)?.chosenIndex).toBe(1);
      expect(validateGeneralImageCollectionSampleModelDecision({ ...decision, chosenIndex: 2 }, original)).toBeNull();
      expect(validateGeneralImageCollectionSampleModelDecision({ ...decision, groups: [{ label: 'All', indexes: [0, 0] }] }, original)).toBeNull();
      const hint = { index: 0, suitability: 'uncertain', reason: 'Small preview' };
      expect(validateGeneralImageCollectionSampleModelDecision({ ...decision, hints: [hint, hint] }, original)).toBeNull();
    });
  });

  it('describes only the bounded collection sample and keeps the unsampled projection when context is absent', () => {
    const original = request();
    const unsampled = prepareGeneralImageCollectionSampleModelContract(original);
    const sample = prepareGeneralImageCollectionSampleModelContract({ ...original, sampleContext: { kind: 'collection-sample' } });
    expect(sample.instructions).toContain('Only a bounded sample');
    expect(sample.preview.metadata).toContain('sample cell indexes');
    expect(sample.metadata).toBe(unsampled.metadata);
    expect(sample.schema).toEqual(unsampled.schema);
    expect(unsampled.instructions).not.toContain('Only a bounded sample');
    const hidden = { ...original, sampleContext: { kind: 'collection-sample' as const }, collectionId: 'secret-collection', memberIds: ['secret-member'], sourceDigests: ['secret-digest'], sheet: { ...original.sheet, cells: original.sheet.cells.map(cell => ({ ...cell, fileName: 'secret-name', memberId: 'secret-member' })) } };
    expect(prepareGeneralImageCollectionSampleModelContract(hidden).metadata).not.toContain('secret');
  });

  it('rejects malformed sample context and a singleton sample while accepting an unsampled singleton', () => {
    const original = request();
    const singleton = { ...original, sheet: { ...original.sheet, cells: [original.sheet.cells[0]!] } };
    expect(() => prepareGeneralImageCollectionSampleModelContract(singleton)).not.toThrow();
    expect(() => prepareGeneralImageCollectionSampleModelContract({ ...singleton, sampleContext: { kind: 'collection-sample' } })).toThrow();
    expect(() => prepareGeneralImageCollectionSampleModelContract({ ...original, sampleContext: { kind: 'collection-sample', collectionId: 'hidden' } } as GeneralImageCollectionSampleModelRequest)).toThrow();
    const uncertain = { kind: 'uncertain', chosenIndex: null, reason: 'Sample cannot support a confident choice' };
    expect(validateGeneralImageCollectionSampleModelDecision(uncertain, { ...original, sampleContext: { kind: 'collection-sample' } })).toEqual(uncertain);
  });
});
