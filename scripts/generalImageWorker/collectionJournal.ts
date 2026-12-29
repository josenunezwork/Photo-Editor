/**
 * The collection journal retains charges and replay tombstones, never execution grants.
 * Every acknowledged record is fsynced; corrupt or uncertain writes close admission.
 */
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { mkdir, open, readFile, readdir, lstat, unlink, rmdir, type FileHandle } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, isAbsolute } from 'node:path';
import { ensureDurableJournalDirectory } from './durableJournalDirectory';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageImageReceipt, GeneralImageModelReceipt } from '@/lib/automation/generalImage/types';
import { isRecord } from '@/lib/guards';

interface Identity { readonly eventId: string; readonly collectionId: string }
export type CollectionJournalEvent = Identity & (
  | Readonly<{ kind: 'admission'; ledgerId: string; manifestDigest: string; memberCount: number; modelMicros: number; imageMicros: number; totalMicros: number; canaryMemberId: string | null; reservedEvents: number; reservedBytes: number; referenceSetDigest?: string }>
  | Readonly<{ kind: 'selection-start'; admissionId: string; executionEpoch: number; selectionId: string; selectionPolicyDigest: string; sheetDigest: string; inputDigest: string; routingPolicyId: string; model: string; heldMicros: number }>
  | Readonly<{ kind: 'selection-dispatch'; selectionId: string }>
  | Readonly<{ kind: 'selection-settlement'; selectionId: string; retainedMicros: number; conclusive: boolean; reason: 'decision-uncertain' | 'transport-uncertain' | 'accounting-uncertain' | 'stopped' | 'policy-changed' | 'unavailable' | null; modelReceipt: GeneralImageModelReceipt | null; decisionDigest: string | null }>
  | Readonly<{ kind: 'selection-choice'; selectionId: string; chosenMemberId: string; chosenIndex: number; selectionKind: 'model-choice' | 'first-eligible-fallback'; fallbackReason: 'unsupported' | 'schema-invalid' | null; reason: string }>
  | Readonly<{ kind: 'epoch'; executionEpoch: number; admissionId: string; authorizedMemberIdsDigest: string }>
  | Readonly<{ kind: 'attempt'; executionEpoch: number; memberId: string; index: number; attemptId: string; taskId: string; sourcePixelDigest: string; originalSha256: string; invocationDigest: string; deadlineAt: number; heldModelMicros: number; heldImageMicros: number }>
  | Readonly<{ kind: 'image-settlement'; attemptId: string; reservationId: string; receipt: GeneralImageImageReceipt }>
  | Readonly<{ kind: 'image-overage'; attemptId: string; reservationId: string; receipt: GeneralImageImageReceipt }>
  | Readonly<{ kind: 'charge'; attemptId: string; reservationId: string; category: 'model' | 'image'; amountMicros: number }>
  | Readonly<{ kind: 'original-negative'; attemptId: string; negativeDigest: string; candidatePixelDigest: string; reviewReceiptId: string; verdict: 'revise' | 'reject' }>
  | Readonly<{ kind: 'repair-start'; attemptId: string; repairId: string; negativeDigest: string }>
  | Readonly<{ kind: 'repair-decision'; attemptId: string; repairId: string; outcome: 'variant' | 'declined' | 'unavailable'; proposalReceiptDigest: string | null; variantId: string | null; variantInvocationDigest: string | null; changedParametersDigest: string | null }>
  | Readonly<{ kind: 'repair-execution'; attemptId: string; repairId: string; variantId: string; variantInvocationDigest: string }>
  | Readonly<{ kind: 'terminal'; attemptId: string; outcome: 'ready' | 'needs-repair' | 'unresolved'; retainedModelMicros: number; retainedImageMicros: number; conclusive: boolean; candidatePixelDigest: string | null; reviewReceiptId: string | null }>
  | Readonly<{ kind: 'continue'; canaryAttemptId: string; candidatePixelDigest: string; reviewReceiptId: string }>
  | Readonly<{ kind: 'stop'; executionEpoch: number }>
  | Readonly<{ kind: 'retire'; attemptId: string; taskId: string }>
);
export interface CollectionJournal {
  readonly status: 'ready';
  events(): readonly CollectionJournalEvent[];
  eventsSince(after: number): readonly CollectionJournalEvent[];
  reserveCapacity(collectionId: string, memberCount: number): Promise<void>;
  record(event: CollectionJournalEvent): Promise<void>;
  close(): Promise<void>;
}
export interface CollectionJournalOptions { readonly maxBytes?: number; readonly maxEvents?: number; readonly maxCollections?: number }
export const COLLECTION_JOURNAL_MAX_RECORD_BYTES = 2048;
// Two maximum collections reserve 2 × (500 × 64 + 16) × 2048 = 131,137,536 bytes; 128 MiB bounds that commitment.
const MAX_BYTES = 128 * 1024 * 1024;
const MAX_EVENTS = 128000;
const MAX_COLLECTIONS = 128;
const GENESIS = '0'.repeat(64);
const opaque = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const integer = (value: unknown, maximum = Number.MAX_SAFE_INTEGER): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum;
const keys = (value: Record<string, unknown>, expected: readonly string[]) => Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
const fault = () => new Error('Collection journal is unavailable or invalid.');
function errorCode(error: unknown): string | undefined { return isRecord(error) && typeof error.code === 'string' ? error.code : undefined; }

/** Capacity covers bounded member lifecycles and reserves the four parent selection records in its fixed overhead. */
export function collectionJournalCapacityForMembers(memberCount: number): Readonly<{ events: number; bytes: number }> {
  if (!integer(memberCount, 500) || memberCount < 1) throw fault();
  const events = memberCount * 64 + 16;
  return Object.freeze({ events, bytes: events * COLLECTION_JOURNAL_MAX_RECORD_BYTES });
}

function parseEvent(value: unknown): CollectionJournalEvent {
  if (!isRecord(value) || !opaque(value.eventId) || !opaque(value.collectionId)) throw fault();
  const base = { eventId: value.eventId, collectionId: value.collectionId };
  switch (value.kind) {
    case 'admission': {
      if (!keys(value, ['eventId', 'collectionId', 'kind', 'ledgerId', 'manifestDigest', 'memberCount', 'modelMicros', 'imageMicros', 'totalMicros', 'canaryMemberId', 'reservedEvents', 'reservedBytes', ...(value.referenceSetDigest === undefined ? [] : ['referenceSetDigest'])]) || !opaque(value.ledgerId) || !digest(value.manifestDigest) || !integer(value.memberCount, 500) || value.memberCount < 1 || !integer(value.modelMicros) || !integer(value.imageMicros) || !integer(value.totalMicros) || !Number.isSafeInteger(value.modelMicros + value.imageMicros) || (value.canaryMemberId !== null && !opaque(value.canaryMemberId)) || value.referenceSetDigest !== undefined && !digest(value.referenceSetDigest)) break;
      const capacity = collectionJournalCapacityForMembers(value.memberCount);
      if (value.reservedEvents !== capacity.events || value.reservedBytes !== capacity.bytes) break;
      return { ...base, kind: 'admission', ledgerId: value.ledgerId, manifestDigest: value.manifestDigest, memberCount: value.memberCount, modelMicros: value.modelMicros, imageMicros: value.imageMicros, totalMicros: value.totalMicros, canaryMemberId: value.canaryMemberId, reservedEvents: capacity.events, reservedBytes: capacity.bytes, ...(value.referenceSetDigest === undefined ? {} : { referenceSetDigest: value.referenceSetDigest as string }) };
    }
    case 'selection-start':
      if (keys(value, ['eventId', 'collectionId', 'kind', 'admissionId', 'executionEpoch', 'selectionId', 'selectionPolicyDigest', 'sheetDigest', 'inputDigest', 'routingPolicyId', 'model', 'heldMicros']) && opaque(value.admissionId) && integer(value.executionEpoch) && value.executionEpoch > 0 && opaque(value.selectionId) && digest(value.selectionPolicyDigest) && digest(value.sheetDigest) && digest(value.inputDigest) && digest(value.routingPolicyId) && typeof value.model === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(value.model) && integer(value.heldMicros, 100_000_000)) return { ...base, kind: 'selection-start', admissionId: value.admissionId, executionEpoch: value.executionEpoch, selectionId: value.selectionId, selectionPolicyDigest: value.selectionPolicyDigest, sheetDigest: value.sheetDigest, inputDigest: value.inputDigest, routingPolicyId: value.routingPolicyId, model: value.model, heldMicros: value.heldMicros };
      break;
    case 'selection-dispatch':
      if (keys(value, ['eventId', 'collectionId', 'kind', 'selectionId']) && opaque(value.selectionId)) return { ...base, kind: 'selection-dispatch', selectionId: value.selectionId };
      break;
    case 'selection-settlement': {
      const receipt = value.modelReceipt === null ? null : parseGeneralImageModelReceipt(value.modelReceipt);
      if (keys(value, ['eventId', 'collectionId', 'kind', 'selectionId', 'retainedMicros', 'conclusive', 'reason', 'modelReceipt', 'decisionDigest']) && opaque(value.selectionId) && integer(value.retainedMicros) && typeof value.conclusive === 'boolean' && (value.conclusive ? value.reason === null : ['decision-uncertain', 'transport-uncertain', 'accounting-uncertain', 'stopped', 'policy-changed', 'unavailable'].includes(value.reason as string)) && (value.modelReceipt === null || receipt?.usage) && (!value.conclusive || receipt?.usage) && (value.decisionDigest === null || digest(value.decisionDigest))) return { ...base, kind: 'selection-settlement', selectionId: value.selectionId, retainedMicros: value.retainedMicros, conclusive: value.conclusive, reason: value.reason as Extract<CollectionJournalEvent, { kind: 'selection-settlement' }>['reason'], modelReceipt: receipt, decisionDigest: value.decisionDigest };
      break;
    }
    case 'selection-choice': {
      if (!keys(value, ['eventId', 'collectionId', 'kind', 'selectionId', 'chosenMemberId', 'chosenIndex', 'selectionKind', 'fallbackReason', 'reason']) || !opaque(value.selectionId) || !opaque(value.chosenMemberId) || !integer(value.chosenIndex, 11) || typeof value.reason !== 'string' || value.reason.length < 1 || value.reason.length > 160 || Buffer.byteLength(value.reason) > 400) break;
      const choice = { ...base, kind: 'selection-choice' as const, selectionId: value.selectionId, chosenMemberId: value.chosenMemberId, chosenIndex: value.chosenIndex };
      if (value.selectionKind === 'model-choice' && value.fallbackReason === null) return { ...choice, selectionKind: 'model-choice', fallbackReason: null, reason: value.reason };
      if (value.selectionKind === 'first-eligible-fallback' && value.chosenIndex === 0 && (value.fallbackReason === 'unsupported' || value.fallbackReason === 'schema-invalid')) return { ...choice, selectionKind: 'first-eligible-fallback', fallbackReason: value.fallbackReason, reason: value.reason };
      break;
    }
    case 'epoch':
      if (keys(value, ['eventId', 'collectionId', 'kind', 'executionEpoch', 'admissionId', 'authorizedMemberIdsDigest']) && integer(value.executionEpoch) && value.executionEpoch > 0 && opaque(value.admissionId) && digest(value.authorizedMemberIdsDigest)) return { ...base, kind: 'epoch', executionEpoch: value.executionEpoch, admissionId: value.admissionId, authorizedMemberIdsDigest: value.authorizedMemberIdsDigest };
      break;
    case 'attempt':
      if (keys(value, ['eventId', 'collectionId', 'kind', 'executionEpoch', 'memberId', 'index', 'attemptId', 'taskId', 'sourcePixelDigest', 'originalSha256', 'invocationDigest', 'deadlineAt', 'heldModelMicros', 'heldImageMicros']) && integer(value.executionEpoch) && value.executionEpoch > 0 && opaque(value.memberId) && integer(value.index, 499) && opaque(value.attemptId) && opaque(value.taskId) && digest(value.sourcePixelDigest) && digest(value.originalSha256) && digest(value.invocationDigest) && integer(value.deadlineAt) && value.deadlineAt > 0 && integer(value.heldModelMicros) && integer(value.heldImageMicros) && Number.isSafeInteger(value.heldModelMicros + value.heldImageMicros)) return { ...base, kind: 'attempt', executionEpoch: value.executionEpoch, memberId: value.memberId, index: value.index, attemptId: value.attemptId, taskId: value.taskId, sourcePixelDigest: value.sourcePixelDigest, originalSha256: value.originalSha256, invocationDigest: value.invocationDigest, deadlineAt: value.deadlineAt, heldModelMicros: value.heldModelMicros, heldImageMicros: value.heldImageMicros };
      break;
    case 'image-overage':
    case 'image-settlement': {
      if (!keys(value, ['eventId', 'collectionId', 'kind', 'attemptId', 'reservationId', 'receipt']) || !opaque(value.attemptId) || !opaque(value.reservationId) || !isRecord(value.receipt)) break;
      const parsed = parseGeneralImageServiceResult({ ...value.receipt, pixels: {width: 1, height: 1, rgbaBase64: 'AAAAAA=='}, summary: 'Receipt', measurements: {} });
      if (!parsed || parsed.costStatus !== 'actual' || Object.keys(value.receipt).some(key => !['chargedMicros', 'costStatus', 'reservedMicros', 'usage'].includes(key))) break;
      return { ...base, kind: value.kind, attemptId: value.attemptId, reservationId: value.reservationId, receipt: {chargedMicros:parsed.chargedMicros,costStatus:parsed.costStatus,reservedMicros:parsed.reservedMicros,usage:parsed.usage} };
    }
    case 'charge':
      if (keys(value, ['eventId', 'collectionId', 'kind', 'attemptId', 'reservationId', 'category', 'amountMicros']) && opaque(value.attemptId) && opaque(value.reservationId) && (value.category === 'model' || value.category === 'image') && integer(value.amountMicros) && value.amountMicros > 0) return { ...base, kind: 'charge', attemptId: value.attemptId, reservationId: value.reservationId, category: value.category, amountMicros: value.amountMicros };
      break;
    case 'original-negative':
      if (keys(value, ['eventId', 'collectionId', 'kind', 'attemptId', 'negativeDigest', 'candidatePixelDigest', 'reviewReceiptId', 'verdict']) && opaque(value.attemptId) && digest(value.negativeDigest) && digest(value.candidatePixelDigest) && digest(value.reviewReceiptId) && (value.verdict === 'revise' || value.verdict === 'reject')) return { ...base, kind: 'original-negative', attemptId: value.attemptId, negativeDigest: value.negativeDigest, candidatePixelDigest: value.candidatePixelDigest, reviewReceiptId: value.reviewReceiptId, verdict: value.verdict };
      break;
    case 'repair-start':
      if (keys(value, ['eventId', 'collectionId', 'kind', 'attemptId', 'repairId', 'negativeDigest']) && opaque(value.attemptId) && opaque(value.repairId) && digest(value.negativeDigest)) return { ...base, kind: 'repair-start', attemptId: value.attemptId, repairId: value.repairId, negativeDigest: value.negativeDigest };
      break;
    case 'repair-decision': {
      if (!keys(value, ['eventId', 'collectionId', 'kind', 'attemptId', 'repairId', 'outcome', 'proposalReceiptDigest', 'variantId', 'variantInvocationDigest', 'changedParametersDigest']) || !opaque(value.attemptId) || !opaque(value.repairId) || (value.proposalReceiptDigest !== null && !digest(value.proposalReceiptDigest))) break;
      if (value.outcome === 'variant' && digest(value.proposalReceiptDigest) && opaque(value.variantId) && digest(value.variantInvocationDigest) && digest(value.changedParametersDigest)) return { ...base, kind: 'repair-decision', attemptId: value.attemptId, repairId: value.repairId, outcome: 'variant', proposalReceiptDigest: value.proposalReceiptDigest, variantId: value.variantId, variantInvocationDigest: value.variantInvocationDigest, changedParametersDigest: value.changedParametersDigest };
      if ((value.outcome === 'declined' || value.outcome === 'unavailable') && value.variantId === null && value.variantInvocationDigest === null && value.changedParametersDigest === null && (value.outcome === 'unavailable' || digest(value.proposalReceiptDigest))) return { ...base, kind: 'repair-decision', attemptId: value.attemptId, repairId: value.repairId, outcome: value.outcome, proposalReceiptDigest: value.proposalReceiptDigest, variantId: null, variantInvocationDigest: null, changedParametersDigest: null };
      break;
    }
    case 'repair-execution':
      if (keys(value, ['eventId', 'collectionId', 'kind', 'attemptId', 'repairId', 'variantId', 'variantInvocationDigest']) && opaque(value.attemptId) && opaque(value.repairId) && opaque(value.variantId) && digest(value.variantInvocationDigest)) return { ...base, kind: 'repair-execution', attemptId: value.attemptId, repairId: value.repairId, variantId: value.variantId, variantInvocationDigest: value.variantInvocationDigest };
      break;
    case 'terminal':
      if (keys(value, ['eventId', 'collectionId', 'kind', 'attemptId', 'outcome', 'retainedModelMicros', 'retainedImageMicros', 'conclusive', 'candidatePixelDigest', 'reviewReceiptId']) && opaque(value.attemptId) && (value.outcome === 'ready' || value.outcome === 'needs-repair' || value.outcome === 'unresolved') && integer(value.retainedModelMicros) && integer(value.retainedImageMicros) && typeof value.conclusive === 'boolean' && (value.candidatePixelDigest === null || digest(value.candidatePixelDigest)) && (value.reviewReceiptId === null || digest(value.reviewReceiptId)) && (value.outcome !== 'ready' || value.conclusive && digest(value.candidatePixelDigest) && digest(value.reviewReceiptId))) return { ...base, kind: 'terminal', attemptId: value.attemptId, outcome: value.outcome, retainedModelMicros: value.retainedModelMicros, retainedImageMicros: value.retainedImageMicros, conclusive: value.conclusive, candidatePixelDigest: value.candidatePixelDigest, reviewReceiptId: value.reviewReceiptId };
      break;
    case 'continue':
      if (keys(value, ['eventId', 'collectionId', 'kind', 'canaryAttemptId', 'candidatePixelDigest', 'reviewReceiptId']) && opaque(value.canaryAttemptId) && digest(value.candidatePixelDigest) && digest(value.reviewReceiptId)) return { ...base, kind: 'continue', canaryAttemptId: value.canaryAttemptId, candidatePixelDigest: value.candidatePixelDigest, reviewReceiptId: value.reviewReceiptId };
      break;
    case 'stop':
      if (keys(value, ['eventId', 'collectionId', 'kind', 'executionEpoch']) && integer(value.executionEpoch) && value.executionEpoch > 0) return { ...base, kind: 'stop', executionEpoch: value.executionEpoch };
      break;
    case 'retire':
      if (keys(value, ['eventId', 'collectionId', 'kind', 'attemptId', 'taskId']) && opaque(value.attemptId) && opaque(value.taskId)) return { ...base, kind: 'retire', attemptId: value.attemptId, taskId: value.taskId };
  }
  throw fault();
}

interface Lease { readonly pid: number; readonly token: string }
async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}
const PROCESS_START_SLACK_MS = 60_000;
/**
 * A process that started after the lock was written cannot have written it: the engine was killed, or the computer
 * restarted, and its number went to another program. Anything unknown counts as held.
 */
async function isHeld(pid: number, ownerPath: string): Promise<boolean> {
  try { process.kill(pid, 0); } catch (error) { if (errorCode(error) === 'ESRCH') return false; if (errorCode(error) !== 'EPERM') throw fault(); }
  const { mtimeMs } = await lstat(ownerPath);
  const text = await new Promise<string>(done => {
    execFile('ps', ['-o', 'lstart=', '-p', String(pid)], { env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, timeout: 10_000 }, (error, stdout) => done(error ? '' : stdout.trim()));
  });
  const started = text ? Date.parse(`${text} UTC`) : NaN;
  return !(started > mtimeMs + PROCESS_START_SLACK_MS);
}
async function readLease(path: string): Promise<Lease> {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256) throw fault();
  const value: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (!isRecord(value) || !keys(value, ['pid', 'token']) || !integer(value.pid) || value.pid < 1 || !opaque(value.token)) throw fault();
  return { pid: value.pid, token: value.token };
}
async function acquireLease(path: string): Promise<() => Promise<void>> {
  const ownerPath = `${path}/owner`;
  let ownerlessDirectory: { readonly dev: number; readonly ino: number } | null = null;
  try { await mkdir(path, { mode: 0o700 }); }
  catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error;
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw fault();
    const entries = await readdir(path);
    // An empty directory has no lease; contenders still compete through exclusive owner creation.
    if (entries.length === 0) {
      try { await lstat(ownerPath); throw fault(); } catch (error) { if (errorCode(error) !== 'ENOENT') throw error; }
      ownerlessDirectory = stat;
    } else {
      if (entries.length !== 1 || entries[0] !== 'owner') throw fault();
      const owner = await readLease(ownerPath);
      if (await isHeld(owner.pid, ownerPath)) throw fault();
      const reclaimPath = `${path}/reclaim`;
      const reclaim = await open(reclaimPath, 'wx', 0o600);
      try {
        const current = await readLease(ownerPath);
        if (current.token !== owner.token || current.pid !== owner.pid || await isHeld(current.pid, ownerPath)) throw fault();
        await unlink(ownerPath);
      } catch (error) { await reclaim.close(); await unlink(reclaimPath); throw error; }
      await reclaim.close(); await unlink(reclaimPath); await rmdir(path); await mkdir(path, { mode: 0o700 });
    }
  }
  const verifyOwnerlessDirectory = async () => {
    if (!ownerlessDirectory) return;
    const current = await lstat(path);
    if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== ownerlessDirectory.dev || current.ino !== ownerlessDirectory.ino) throw fault();
  };
  await verifyOwnerlessDirectory();
  const lease = { pid: process.pid, token: randomUUID() };
  const handle = await open(ownerPath, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(lease)); await handle.sync(); } finally { await handle.close(); }
  await syncDirectory(path); await syncDirectory(dirname(path));
  await verifyOwnerlessDirectory();
  if (ownerlessDirectory) {
    const entries = await readdir(path);
    if (entries.length !== 1 || entries[0] !== 'owner') throw fault();
    const current = await readLease(ownerPath);
    if (current.token !== lease.token || current.pid !== lease.pid) throw fault();
  }
  return async () => {
    const current = await readLease(ownerPath);
    if (current.token !== lease.token || current.pid !== lease.pid) throw fault();
    await unlink(ownerPath); await rmdir(path); await syncDirectory(dirname(path));
  };
}

interface Job {
  readonly admission: Extract<CollectionJournalEvent, { kind: 'admission' }>;
  selectionStart: Extract<CollectionJournalEvent, { kind: 'selection-start' }> | null; selectionDispatched: boolean; selectionSettlement: Extract<CollectionJournalEvent, { kind: 'selection-settlement' }> | null; selectionChoice: Extract<CollectionJournalEvent, { kind: 'selection-choice' }> | null;
  admissionId: string | null; epoch: number; stopped: boolean; continued: boolean; overBudget: boolean; eventCount: number; bytes: number;
  readonly members: Set<string>; readonly indexes: Set<number>; readonly attempts: Map<string, Attempt>;
}
interface Attempt {
  readonly event: Extract<CollectionJournalEvent, { kind: 'attempt' }>;
  imageReservation: Extract<CollectionJournalEvent, {kind:'charge'}> | null; imageSettled: boolean; modelCharges: number; imageCharges: number; modelCalls: number; imageCalls: number;
  retainedModel: number; retainedImage: number; negative: Extract<CollectionJournalEvent, { kind: 'original-negative' }> | null; repairStart: Readonly<{ event: Extract<CollectionJournalEvent, { kind: 'repair-start' }>; modelCalls: number }> | null; repairDecision: Extract<CollectionJournalEvent, { kind: 'repair-decision' }> | null; repairExecution: Readonly<{ event: Extract<CollectionJournalEvent, { kind: 'repair-execution' }>; modelCalls: number }> | null; terminal: Extract<CollectionJournalEvent, { kind: 'terminal' }> | null; retired: boolean;
}
function totals(job: Job): Readonly<{ model: number; image: number }> {
  let model = job.selectionSettlement?.retainedMicros ?? job.selectionStart?.heldMicros ?? 0; let image = 0;
  for (const attempt of job.attempts.values()) { model += attempt.retainedModel; image += attempt.retainedImage; }
  if (!Number.isSafeInteger(model) || !Number.isSafeInteger(image) || !Number.isSafeInteger(model + image)) throw fault();
  return { model, image };
}

/** The caller configures the operator-owned journal path; no model or wire payload selects it. */
export async function openCollectionJournal(operatorFilePath: string, options: CollectionJournalOptions = {}): Promise<CollectionJournal> {
  if (!isAbsolute(operatorFilePath)) throw fault();
  const maxBytes = options.maxBytes ?? MAX_BYTES, maxEvents = options.maxEvents ?? MAX_EVENTS, maxCollections = options.maxCollections ?? MAX_COLLECTIONS;
  if (![maxBytes, maxEvents, maxCollections].every(value => Number.isSafeInteger(value) && value > 0) || maxBytes > MAX_BYTES || maxEvents > MAX_EVENTS || maxCollections > MAX_COLLECTIONS) throw fault();
  const directory = dirname(operatorFilePath);
  await ensureDurableJournalDirectory(directory);
  const directoryStat = await lstat(directory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink() || (directoryStat.mode & 0o777) !== 0o700 || process.getuid && directoryStat.uid !== process.getuid()) throw fault();
  const release = await acquireLease(`${operatorFilePath}.lock`);
  let handle: FileHandle | undefined;
  try {
    handle = await open(operatorFilePath, constants.O_CREAT | constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
    const lease = await readLease(`${operatorFilePath}.lock/owner`);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o777) !== 0o600 || process.getuid && stat.uid !== process.getuid() || stat.size > maxBytes) throw fault();
    await handle.sync(); await syncDirectory(directory);
    let byteLength = stat.size, previous = GENESIS, reservedEvents = 0, reservedBytes = 0;
    const events: CollectionJournalEvent[] = [], seen = new Map<string, string>(), jobs = new Map<string, Job>();
    const pendingCapacity = new Map<string, Readonly<{ memberCount: number; events: number; bytes: number }>>();
    const selectionIds = new Set<string>();
    const recoveredAttempts = new Set<string>();
    const ledgerIds = new Set<string>(), admissionIds = new Set<string>(), attemptIds = new Set<string>(), taskIds = new Set<string>(), reservationIds = new Set<string>(), repairIds = new Set<string>(), variantIds = new Set<string>();
    const chosenMember = (job: Job) => job.admission.canaryMemberId ?? job.selectionChoice?.chosenMemberId ?? null;
    function validate(event: CollectionJournalEvent, replay: boolean): void {
      if (event.kind === 'admission') {
        const pending = pendingCapacity.get(event.collectionId);
        if (jobs.has(event.collectionId) || ledgerIds.has(event.ledgerId) || jobs.size >= maxCollections || !replay && (!pending || pending.memberCount !== event.memberCount) || reservedEvents + (pending ? 0 : event.reservedEvents) > maxEvents || reservedBytes + (pending ? 0 : event.reservedBytes) > maxBytes) throw fault();
        return;
      }
      const job = jobs.get(event.collectionId);
      if (!job) throw fault();
      if (event.kind === 'selection-start') {
        const a = job.admission;
        if (event.executionEpoch !== job.epoch || event.admissionId !== job.admissionId || a.canaryMemberId !== null || selectionIds.has(event.selectionId) || job.selectionStart || job.stopped || job.overBudget || job.attempts.size || event.heldMicros > a.modelMicros || event.heldMicros > a.totalMicros) throw fault();
        return;
      }
      if (event.kind === 'selection-dispatch') {
        if (!job.selectionStart || event.selectionId !== job.selectionStart.selectionId || job.selectionStart.heldMicros < 1 || job.selectionDispatched || job.selectionSettlement || job.stopped || job.overBudget) throw fault();
        return;
      }
      if (event.kind === 'selection-settlement') {
        const start = job.selectionStart, receipt = event.modelReceipt;
        if (!start || event.selectionId !== start.selectionId || job.selectionSettlement || event.retainedMicros < (job.selectionDispatched ? start.heldMicros : 0) || !job.selectionDispatched && event.retainedMicros !== 0 || event.conclusive && (!job.selectionDispatched || job.stopped || event.retainedMicros !== start.heldMicros) || receipt && (receipt.taskId !== start.selectionId || receipt.intentEpoch !== 0 || receipt.policyId !== start.routingPolicyId || receipt.route !== 'routine' || receipt.model !== start.model || receipt.reservedMicros !== start.heldMicros || !receipt.usage || event.retainedMicros < receipt.usage.estimatedCostMicros)) throw fault();
        return;
      }
      if (event.kind === 'selection-choice') {
        const settlement = job.selectionSettlement;
        if (!job.selectionStart || event.selectionId !== job.selectionStart.selectionId || !settlement?.conclusive || !settlement.modelReceipt || job.selectionChoice || job.stopped || job.overBudget || event.selectionKind === 'model-choice' && !settlement.decisionDigest || event.fallbackReason === 'schema-invalid' && settlement.decisionDigest !== null || event.fallbackReason === 'unsupported' && !settlement.decisionDigest) throw fault();
        return;
      }
      if (event.kind === 'epoch') {
        if (event.executionEpoch !== job.epoch + 1 || event.executionEpoch > job.admission.memberCount + 1 || job.epoch > 0 && !job.stopped || admissionIds.has(event.admissionId) || job.overBudget || job.epoch > 0 && job.admission.canaryMemberId === null && !job.selectionChoice) throw fault();
        return;
      }
      if (event.kind === 'stop') { if (event.executionEpoch !== job.epoch || job.stopped) throw fault(); return; }
      if (event.kind === 'attempt') {
        const current = totals(job), a = job.admission;
        if (job.stopped || job.overBudget || !chosenMember(job) || !replay && event.deadlineAt <= Date.now() || event.executionEpoch !== job.epoch || event.index >= a.memberCount || job.members.has(event.memberId) || job.indexes.has(event.index) || attemptIds.has(event.attemptId) || taskIds.has(event.taskId) || !job.continued && event.memberId !== chosenMember(job) || current.model + event.heldModelMicros > a.modelMicros || current.image + event.heldImageMicros > a.imageMicros || current.model + current.image + event.heldModelMicros + event.heldImageMicros > a.totalMicros) throw fault();
        return;
      }
      const attemptId = event.kind === 'continue' ? event.canaryAttemptId : event.attemptId;
      const attempt = job.attempts.get(attemptId);
      if (!attempt) throw fault();
      if (event.kind === 'original-negative' || event.kind === 'repair-start' || event.kind === 'repair-decision' || event.kind === 'repair-execution') {
        if (job.stopped || job.overBudget || !replay && Date.now() >= attempt.event.deadlineAt || attempt.retired || attempt.terminal || attempt.event.executionEpoch !== job.epoch || attempt.event.memberId === chosenMember(job) || attempt.event.heldImageMicros !== 0) throw fault();
        if (event.kind === 'original-negative') {
          if (attempt.negative || attempt.modelCalls < 1 || attempt.modelCalls > 6 || attempt.imageCalls !== 0) throw fault();
        } else if (event.kind === 'repair-start') {
          if (!attempt.negative || attempt.repairStart || event.negativeDigest !== attempt.negative.negativeDigest || repairIds.has(event.repairId)) throw fault();
        } else if (event.kind === 'repair-decision') {
          const start = attempt.repairStart;
          if (!start || attempt.repairDecision || event.repairId !== start.event.repairId || attempt.modelCalls > start.modelCalls + 1 || event.outcome !== 'unavailable' && attempt.modelCalls !== start.modelCalls + 1 || event.outcome === 'variant' && (variantIds.has(event.variantId!) || event.variantInvocationDigest === attempt.event.invocationDigest)) throw fault();
        } else {
          const decision = attempt.repairDecision;
          if (!decision || decision.outcome !== 'variant' || attempt.repairExecution || event.repairId !== decision.repairId || event.variantId !== decision.variantId || event.variantInvocationDigest !== decision.variantInvocationDigest) throw fault();
        }
        return;
      }
      if (event.kind === 'image-overage') {
        if (!attempt.terminal || !attempt.imageReservation || event.reservationId !== attempt.imageReservation.reservationId || event.receipt.reservedMicros !== attempt.imageReservation.amountMicros || event.receipt.chargedMicros <= Math.max(attempt.imageCharges, attempt.terminal.retainedImageMicros, attempt.imageReservation.amountMicros)) throw fault();
        return;
      }
      if (event.kind === 'image-settlement') {
        if (attempt.terminal || attempt.retired || attempt.imageSettled || !attempt.imageReservation || event.reservationId !== attempt.imageReservation.reservationId || event.receipt.reservedMicros !== attempt.imageReservation.amountMicros) throw fault();
        return;
      }
      if (event.kind === 'charge') {
        if (job.stopped || job.overBudget || !replay && Date.now() >= attempt.event.deadlineAt || attempt.retired || attempt.terminal || attempt.event.executionEpoch !== job.epoch || reservationIds.has(event.reservationId) || event.category === 'model' && (attempt.modelCalls >= (attempt.repairStart ? 13 : 24) || attempt.modelCharges + event.amountMicros > attempt.event.heldModelMicros) || event.category === 'image' && (attempt.imageCalls >= 1 || attempt.imageCharges + event.amountMicros > attempt.event.heldImageMicros)) throw fault();
        if (attempt.negative && (!attempt.repairStart || attempt.repairDecision && (attempt.repairDecision.outcome !== 'variant' || !attempt.repairExecution) || !attempt.repairDecision && attempt.modelCalls >= attempt.repairStart.modelCalls + 1 || event.category !== 'model')) throw fault();
      } else if (event.kind === 'terminal') {
        // Restart cannot reconstruct the live critic and accounting evidence.
        if (!replay && recoveredAttempts.has(event.attemptId) && event.conclusive) throw fault();
        if (attempt.terminal || event.retainedModelMicros < attempt.modelCharges || event.retainedImageMicros < attempt.imageCharges || !event.conclusive && (event.retainedModelMicros < attempt.event.heldModelMicros || event.retainedImageMicros < (attempt.imageSettled ? attempt.imageCharges : attempt.event.heldImageMicros)) || event.outcome === 'ready' && (job.stopped || attempt.modelCalls < 1 || !replay && Date.now() >= attempt.event.deadlineAt || attempt.event.executionEpoch !== job.epoch)) throw fault();
        if (attempt.negative && event.outcome === 'ready' && (!attempt.repairExecution || attempt.modelCalls <= attempt.repairExecution.modelCalls || event.candidatePixelDigest === attempt.negative.candidatePixelDigest || event.reviewReceiptId === attempt.negative.reviewReceiptId)) throw fault();
        if (attempt.repairStart && (!attempt.repairDecision || attempt.repairDecision.outcome === 'unavailable' && attempt.modelCalls > attempt.repairStart.modelCalls) && event.conclusive) throw fault();
      } else if (event.kind === 'retire') {
        if (!attempt.terminal || attempt.retired || event.taskId !== attempt.event.taskId) throw fault();
      } else {
        const terminal = attempt.terminal;
        if (job.stopped || job.continued || job.overBudget || attempt.event.memberId !== chosenMember(job) || !terminal || terminal.outcome !== 'ready' || !terminal.conclusive || terminal.candidatePixelDigest !== event.candidatePixelDigest || terminal.reviewReceiptId !== event.reviewReceiptId) throw fault();
      }
    }
    function capacity(event: CollectionJournalEvent, bytes: number): void {
      if (bytes > COLLECTION_JOURNAL_MAX_RECORD_BYTES || events.length >= maxEvents) throw fault();
      const job = jobs.get(event.collectionId);
      if (job && (job.eventCount + 1 > job.admission.reservedEvents || job.bytes + bytes > job.admission.reservedBytes)) throw fault();
    }
    function apply(event: CollectionJournalEvent, serialized: string, bytes: number): void {
      if(event.kind === 'selection-settlement' && event.modelReceipt){if(event.modelReceipt.usage)Object.freeze(event.modelReceipt.usage);Object.freeze(event.modelReceipt);}
      events.push(Object.freeze(event)); seen.set(event.eventId, serialized);
      if (event.kind === 'admission') {
        if (!pendingCapacity.delete(event.collectionId)) { reservedEvents += event.reservedEvents; reservedBytes += event.reservedBytes; }
        ledgerIds.add(event.ledgerId);
        jobs.set(event.collectionId, { admission: event, selectionStart: null, selectionDispatched: false, selectionSettlement: null, selectionChoice: null, admissionId: null, epoch: 0, stopped: true, continued: false, overBudget: false, eventCount: 1, bytes, members: new Set(), indexes: new Set(), attempts: new Map() });
        return;
      }
      const job = jobs.get(event.collectionId)!; job.eventCount += 1; job.bytes += bytes;
      if (event.kind === 'epoch') { job.epoch = event.executionEpoch; job.admissionId = event.admissionId; job.stopped = false; admissionIds.add(event.admissionId); }
      else if (event.kind === 'stop') job.stopped = true;
      else if (event.kind === 'selection-start') { job.selectionStart = event; selectionIds.add(event.selectionId); }
      else if (event.kind === 'selection-dispatch') job.selectionDispatched = true;
      else if (event.kind === 'selection-settlement') job.selectionSettlement = event;
      else if (event.kind === 'selection-choice') job.selectionChoice = event;
      else if (event.kind === 'attempt') {
        job.members.add(event.memberId); job.indexes.add(event.index); attemptIds.add(event.attemptId); taskIds.add(event.taskId);
        job.attempts.set(event.attemptId, { event, imageReservation: null, imageSettled: false, modelCharges: 0, imageCharges: 0, modelCalls: 0, imageCalls: 0, retainedModel: event.heldModelMicros, retainedImage: event.heldImageMicros, negative: null, repairStart: null, repairDecision: null, repairExecution: null, terminal: null, retired: false });
      } else if (event.kind === 'continue') job.continued = true;
      else {
        const attempt = job.attempts.get(event.attemptId)!;
        if (event.kind === 'charge') { reservationIds.add(event.reservationId); if (event.category === 'model') { attempt.modelCharges += event.amountMicros; attempt.modelCalls += 1; } else { attempt.imageReservation = event; attempt.imageCharges += event.amountMicros; attempt.imageCalls += 1; } }
        else if (event.kind === 'image-settlement' || event.kind === 'image-overage') { job.overBudget ||= event.receipt.chargedMicros > event.receipt.reservedMicros!; if (event.kind === 'image-overage' && attempt.terminal) attempt.terminal = { ...attempt.terminal, retainedImageMicros: Math.max(attempt.terminal.retainedImageMicros, event.receipt.chargedMicros) }; attempt.imageSettled = true; attempt.imageCharges = event.receipt.chargedMicros; attempt.retainedImage = event.receipt.chargedMicros; }
        else if (event.kind === 'original-negative') attempt.negative = event;
        else if (event.kind === 'repair-start') { repairIds.add(event.repairId); attempt.repairStart = { event, modelCalls: attempt.modelCalls }; }
        else if (event.kind === 'repair-decision') { attempt.repairDecision = event; if (event.variantId) variantIds.add(event.variantId); }
        else if (event.kind === 'repair-execution') attempt.repairExecution = { event, modelCalls: attempt.modelCalls };
        else if (event.kind === 'retire') attempt.retired = true;
        else { job.overBudget ||= event.retainedImageMicros > attempt.event.heldImageMicros; attempt.terminal = event; attempt.retainedModel = event.retainedModelMicros; attempt.retainedImage = event.retainedImageMicros; }
      }
      const retained = totals(job), a = job.admission;
      job.overBudget ||= retained.model > a.modelMicros || retained.image > a.imageMicros || retained.model + retained.image > a.totalMicros;
    }
    const source = await handle.readFile('utf8');
    if (Buffer.byteLength(source) !== byteLength || source && !source.endsWith('\n')) throw fault();
    for (const line of source ? source.slice(0, -1).split('\n') : []) {
      const bytes = Buffer.byteLength(line) + 1;
      const value: unknown = JSON.parse(line);
      if (!isRecord(value) || !keys(value, ['version', 'sequence', 'previous', 'event', 'hash']) || value.version !== 1 || value.sequence !== events.length + 1 || value.previous !== previous || !digest(value.hash)) throw fault();
      // The hash covers the record as it was written: restart stops from earlier versions carry their fields in another order.
      const event = parseEvent(value.event), serialized = JSON.stringify(event), payload = JSON.stringify({ version: 1, sequence: value.sequence, previous, event: value.event });
      if (createHash('sha256').update(payload).digest('hex') !== value.hash || seen.has(event.eventId)) throw fault();
      validate(event, true); capacity(event, bytes); apply(event, serialized, bytes); previous = value.hash;
    }
    for (const job of jobs.values()) for (const attempt of job.attempts.values()) if (!attempt.terminal) recoveredAttempts.add(attempt.event.attemptId);
    let closed = false, closing = false, poisoned = false;
    let queue = Promise.resolve(), closePromise: Promise<void> | undefined;
    const journalHandle = handle;
    // The descriptor alone can survive unlink or replacement; acknowledgments
    // require the operator path, private directory and lease to remain bound.
    async function verifyStorage(expectedBytes: number): Promise<void> {
      try {
        const current = await journalHandle.stat();
        const pathStat = await lstat(operatorFilePath);
        const parentStat = await lstat(directory);
        const owner = await readLease(`${operatorFilePath}.lock/owner`);
        if (!current.isFile() || current.dev !== stat.dev || current.ino !== stat.ino || current.nlink !== 1 || current.size !== expectedBytes || (current.mode & 0o777) !== 0o600 || current.uid !== stat.uid ||
            !pathStat.isFile() || pathStat.isSymbolicLink() || pathStat.dev !== stat.dev || pathStat.ino !== stat.ino || pathStat.size !== expectedBytes ||
            !parentStat.isDirectory() || parentStat.isSymbolicLink() || parentStat.dev !== directoryStat.dev || parentStat.ino !== directoryStat.ino || (parentStat.mode & 0o777) !== 0o700 || parentStat.uid !== directoryStat.uid ||
            owner.pid !== lease.pid || owner.token !== lease.token) throw fault();
      } catch { poisoned = true; throw fault(); }
    }
    await verifyStorage(byteLength);
    async function append(event: CollectionJournalEvent): Promise<void> {
      if (closed || poisoned) throw fault();
      await verifyStorage(byteLength);
      const serialized = JSON.stringify(event), prior = seen.get(event.eventId);
      if (prior !== undefined) { if (prior !== serialized) throw fault(); return; }
      validate(event, false);
      const payload = { version: 1, sequence: events.length + 1, previous, event }, hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      const bytes = Buffer.from(`${JSON.stringify({ ...payload, hash })}\n`);
      capacity(event, bytes.length);
      if (byteLength + bytes.length > maxBytes) throw fault();
      try {
        let offset = 0;
        try { while (offset < bytes.length) { const result = await journalHandle.write(bytes, offset, bytes.length - offset); if (!result.bytesWritten) throw fault(); offset += result.bytesWritten; } }
        catch (error) {
          // A full disk leaves half a line nobody was told about; it would refuse every later start. Only our own bytes go.
          if (offset > 0 && (await journalHandle.stat()).size === byteLength + offset) { await journalHandle.truncate(byteLength); await journalHandle.sync(); }
          throw error;
        }
        await journalHandle.sync();
        await verifyStorage(byteLength + bytes.length);
      } catch { poisoned = true; throw fault(); }
      byteLength += bytes.length; previous = hash; apply(event, serialized, bytes.length);
    }
    // Restart stops every prior epoch; its retained holds and attempted-member tombstones remain unchanged.
    for (const [collectionId, job] of jobs) if (job.epoch > 0 && !job.stopped) await append(parseEvent({ kind: 'stop', eventId: randomUUID(), collectionId, executionEpoch: job.epoch }));
    return {
      status: 'ready', events: () => Object.freeze([...events]),
      eventsSince: after => { if (!integer(after, events.length)) throw fault(); return Object.freeze(events.slice(after)); },
      reserveCapacity: (collectionId, memberCount) => {
        if (closing || closed) return Promise.reject(fault());
        const result = queue.then(() => {
          if (closed || poisoned || !opaque(collectionId)) throw fault();
          const capacity = collectionJournalCapacityForMembers(memberCount), job = jobs.get(collectionId), prior = pendingCapacity.get(collectionId);
          if (job) { if (job.admission.memberCount !== memberCount) throw fault(); return; }
          if (prior) { if (prior.memberCount !== memberCount) throw fault(); return; }
          if (jobs.size + pendingCapacity.size >= maxCollections || reservedEvents + capacity.events > maxEvents || reservedBytes + capacity.bytes > maxBytes) throw fault();
          pendingCapacity.set(collectionId, { memberCount, ...capacity }); reservedEvents += capacity.events; reservedBytes += capacity.bytes;
        });
        queue = result.catch(() => undefined); return result;
      },
      record: input => {
        if (closing || closed) return Promise.reject(fault());
        let event: CollectionJournalEvent;
        try { event = parseEvent(input); } catch { return Promise.reject(fault()); }
        const result = queue.then(() => append(event)); queue = result.catch(() => undefined); return result;
      },
      close: () => {
        if (closePromise) return closePromise;
        closing = true;
        closePromise = (async () => { await queue; closed = true; await journalHandle.close(); await release(); })();
        return closePromise;
      },
    };
  } catch (error) { await handle?.close(); await release(); throw error; }
}
