import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectionJournalCapacityForMembers, openCollectionJournal, type CollectionJournal, type CollectionJournalEvent } from './collectionJournal';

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
const charge = (index: number, category: 'model' | 'image', amountMicros: number): CollectionJournalEvent => ({ kind: 'charge', eventId: `charge-${index}-${category}`, collectionId: 'collection-1', attemptId: `attempt-${index}`, reservationId: `reservation-${index}-${category}`, category, amountMicros });
const terminal = (index: number, retainedModelMicros: number, retainedImageMicros: number, conclusive = true): CollectionJournalEvent => ({ kind: 'terminal', eventId: `terminal-${index}`, collectionId: 'collection-1', attemptId: `attempt-${index}`, outcome: conclusive ? 'ready' : 'unresolved', retainedModelMicros, retainedImageMicros, conclusive, candidatePixelDigest: conclusive ? hash('f') : null, reviewReceiptId: conclusive ? hash('1') : null });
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
  it('retains all 500 task and member tombstones after terminal retirement', async () => {
    const journal = await opened(await location()); await journal.reserveCapacity('collection-1', 500);
    await journal.record({ ...admission('collection-1', 500), modelMicros: 500, imageMicros: 0, totalMicros: 500 }); await journal.record(epoch(1));
    for (let index = 0; index < 500; index += 1) {
      await journal.record(attempt(index, 1, 0)); await journal.record(charge(index, 'model', 1)); await journal.record(terminal(index, 1, 0));
      if (index === 0) await journal.record(continueEvent);
      await journal.record({ kind: 'retire', eventId: `retire-${index}`, collectionId: 'collection-1', attemptId: `attempt-${index}`, taskId: `task-${index}` });
    }
    expect(journal.events().filter(event => event.kind === 'retire')).toHaveLength(500);
    await journal.record({ kind: 'stop', eventId: 'stop-1', collectionId: 'collection-1', executionEpoch: 1 }); await journal.record(epoch(2));
    await expect(journal.record({ ...attempt(129, 0, 0, 2), eventId: 'replayed-129', attemptId: 'new-attempt', taskId: 'new-task' })).rejects.toThrow();
    await expect(journal.record({ ...attempt(499, 0, 0, 2), eventId: 'replayed-500', memberId: 'new-member', index: 499, attemptId: 'new-attempt', taskId: 'new-task' })).rejects.toThrow();
  }, 120000);
  it('rejects hidden metadata, corrupted tails and a second live writer without dropping evidence', async () => {
    const path = await location(), journal = await opened(path); await admitted(journal);
    await expect(journal.record({ ...attempt(0, 10, 10), filename: '/private/source.png' } as CollectionJournalEvent)).rejects.toThrow();
    await expect(openCollectionJournal(path)).rejects.toThrow(); await journal.close();
    const content = await readFile(path, 'utf8'); await writeFile(path, content + '{incomplete');
    await expect(openCollectionJournal(path)).rejects.toThrow(); expect(await readFile(path, 'utf8')).toBe(content + '{incomplete');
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
