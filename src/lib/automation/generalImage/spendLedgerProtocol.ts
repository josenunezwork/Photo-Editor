import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageOutboundDisclosure, parseGeneralImageUpstreamFailureReason } from './imageReceipt';
import { MAX_SANE_IMAGE_CHARGE_MICROS } from './money';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageClearUnconfirmedHoldResponse,
  type GeneralImageImageUsage,
  type GeneralImageResetUnreadableLedgerResponse,
  type GeneralImageSetAllowanceResponse,
  type GeneralImageSpendCallEntry,
  type GeneralImageSpendCallStatus,
  type GeneralImageSpendConflictReceipt,
  type GeneralImageSpendLedgerHealth,
  type GeneralImageSpendLedgerSnapshot,
  type GeneralImageSpendUnmatchedReceipt,
  type GeneralImageUpstreamFailureReason,
  type GeneralImageUsageStatus,
  type GeneralImageWorkerSpendLedgerResponse,
} from './types';

export type {
  GeneralImageClearUnconfirmedHoldResponse,
  GeneralImageResetUnreadableLedgerResponse,
  GeneralImageSetAllowanceResponse,
  GeneralImageSpendCallEntry,
  GeneralImageSpendCallStatus,
  GeneralImageSpendConflictReceipt,
  GeneralImageSpendLedgerHealth,
  GeneralImageSpendLedgerSnapshot,
  GeneralImageSpendUnmatchedReceipt,
  GeneralImageWorkerSpendLedgerResponse,
};

/** Maximum plausible charge for a single paid image call ($100.00 = 100,000,000 micros). */
export { MAX_SANE_IMAGE_CHARGE_MICROS };
export interface GeneralImageWorkerSpendCaps {
  readonly sessionMicros: number;
  readonly dailyMicros: number;
}

export function parseGeneralImageWorkerSpendCaps(value: unknown): GeneralImageWorkerSpendCaps | null {
  const caps = readExactDataRecord(value, { required: ['sessionMicros', 'dailyMicros'] });
  if (!caps || !isSafeCount(caps.sessionMicros) || !isSafeCount(caps.dailyMicros)
    || caps.sessionMicros > MAX_SANE_IMAGE_CHARGE_MICROS || caps.dailyMicros > MAX_SANE_IMAGE_CHARGE_MICROS) return null;
  return { sessionMicros: caps.sessionMicros, dailyMicros: caps.dailyMicros };
}

/** The engine's answer to a raise: nothing has changed yet, and `confirmation` applies exactly `from` to `to`, once. */
export interface GeneralImageWorkerSpendCapsRaise {
  readonly confirmation: string;
  readonly from: GeneralImageWorkerSpendCaps;
  readonly to: GeneralImageWorkerSpendCaps;
}
export type GeneralImageWorkerSpendCapsRefusal =
  | Readonly<{ code: 'confirmation-required' }> & GeneralImageWorkerSpendCapsRaise
  | Readonly<{ code: 'confirmation-refused' | 'confirmation-expired' | 'spend-caps-unavailable' }>;

const isSpendCapsConfirmation = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function parseGeneralImageWorkerSpendCapsRaise(value: unknown): GeneralImageWorkerSpendCapsRaise | null {
  const raise = readExactDataRecord(value, { required: ['code', 'confirmation', 'from', 'to'] });
  const from = parseGeneralImageWorkerSpendCaps(raise?.from);
  const to = parseGeneralImageWorkerSpendCaps(raise?.to);
  if (raise?.code !== 'confirmation-required' || !isSpendCapsConfirmation(raise.confirmation) || !from || !to) return null;
  return { confirmation: raise.confirmation, from, to };
}

/**
 * A caps change as sent. The app sends `confirmation: null` when it knows it is raising: an engine from before
 * confirmations refuses the unknown key instead of raising unasked.
 */
export function parseGeneralImageWorkerSpendCapsRequest(value: unknown): Readonly<{ caps: GeneralImageWorkerSpendCaps; confirmation: string | null }> | null {
  const sent = readExactDataRecord(value, { required: ['sessionMicros', 'dailyMicros'], optional: ['confirmation'] });
  const caps = sent && parseGeneralImageWorkerSpendCaps({ sessionMicros: sent.sessionMicros, dailyMicros: sent.dailyMicros });
  const confirmation = sent?.confirmation ?? null;
  if (!caps || confirmation !== null && !isSpendCapsConfirmation(confirmation)) return null;
  return { caps, confirmation };
}

/** Maximum plausible token count per usage bucket on a single paid image call. */
export const MAX_SANE_IMAGE_USAGE_TOKENS = 10_000_000;

/**
 * Maximum number of recent call detail entries included in a serialized spend snapshot.
 * Both serializer and parser use this exact constant; totals always cover the complete history
 * and omitted older calls are summarized by `olderCount` and `olderTotalMicros`.
 */
export const MAX_SPEND_SNAPSHOT_CALL_DETAILS = 256;

/** Maximum number of recent unmatched receipt details included in a serialized spend snapshot. */
export const MAX_SPEND_SNAPSHOT_UNMATCHED_DETAILS = 128;

export const SPEND_LEDGER_UNREADABLE_MESSAGE = "The spending record couldn't be read, so nothing was sent.";
/** Why a new record was refused. The panel shows a worker's message only when it starts with one of these: other text may be a raw error. */
export const SPEND_RECORD_BLOCKED = {
  entry: "The spending record can't be replaced. Move ",
  folder: "The folder for the spending record can't be opened. Bring back ",
  disk: 'The spending record could not be saved. Free some disk space or check that its folder can be changed, then try again.',
  other: 'A new spending record could not be started. Check that the image engine is running, then try again.',
} as const;
export const isSpendRecordBlockedMessage = (message: string): boolean => Object.values(SPEND_RECORD_BLOCKED).some(start => message.startsWith(start));
export const SPEND_LEDGER_LOCKED_MESSAGE = 'The spending record is in use or its lock port is taken by another program.';

const SPEND_CALL_STATUSES: readonly GeneralImageSpendCallStatus[] = ['held', 'settled', 'unconfirmed', 'released', 'cleared'];
const LEDGER_HEALTH_STATES: readonly GeneralImageSpendLedgerHealth[] = ['ready', 'unreadable', 'locked'];
const COST_STATUSES = ['actual', 'reported', 'upper-bound'] as const;
const USAGE_STATUSES: readonly GeneralImageUsageStatus[] = ['unavailable', 'estimated-failed-no-image', 'not-billed-provider-docs', 'no-charge-reported'];
const isUsageStatus = (value: unknown): value is GeneralImageUsageStatus => typeof value === 'string' && (USAGE_STATUSES as readonly string[]).includes(value);

function isSafeCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isSafeInteger(value) && value >= 0;
}

function isNonEmptyId(value: unknown, maxLength = 128): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}

/** Shared usage-token parser used by worker ledger, runner boundary, and browser protocol. */
export function parseGeneralImageSpendUsage(value: unknown): GeneralImageImageUsage | null {
  const v = readExactDataRecord(value, {
    required: ['textInputTokens', 'imageInputTokens', 'cachedTextInputTokens', 'cachedImageInputTokens', 'imageOutputTokens'],
  });
  if (!v) return null;
  const textInputTokens = v.textInputTokens;
  const imageInputTokens = v.imageInputTokens;
  const cachedTextInputTokens = v.cachedTextInputTokens;
  const cachedImageInputTokens = v.cachedImageInputTokens;
  const imageOutputTokens = v.imageOutputTokens;
  if (
    !isSafeCount(textInputTokens) || textInputTokens > MAX_SANE_IMAGE_USAGE_TOKENS
    || !isSafeCount(imageInputTokens) || imageInputTokens > MAX_SANE_IMAGE_USAGE_TOKENS
    || !isSafeCount(cachedTextInputTokens) || cachedTextInputTokens > textInputTokens
    || !isSafeCount(cachedImageInputTokens) || cachedImageInputTokens > imageInputTokens
    || !isSafeCount(imageOutputTokens) || imageOutputTokens > MAX_SANE_IMAGE_USAGE_TOKENS
  ) {
    return null;
  }
  return Object.freeze({
    textInputTokens,
    imageInputTokens,
    cachedTextInputTokens,
    cachedImageInputTokens,
    imageOutputTokens,
  });
}

/**
 * Derives the amount that counts against the allowance for a settled call on read:
 * the maximum across the immutable first receipt and every recorded conflict receipt.
 */
export function effectiveSpendCallChargedMicros(entry: GeneralImageSpendCallEntry): number {
  let max = entry.chargedMicros ?? entry.reservedMicros;
  if (entry.conflicts) {
    for (const conflict of entry.conflicts) {
      if (conflict.chargedMicros > max) max = conflict.chargedMicros;
    }
  }
  if (entry.conflictingMicros) {
    for (const micros of entry.conflictingMicros) {
      if (micros > max) max = micros;
    }
  }
  return max;
}

/** Derives overage micros for a settled call on read from its effective maximum charge. */
export function effectiveSpendCallOverageMicros(entry: GeneralImageSpendCallEntry): number {
  if (entry.status !== 'settled') return 0;
  return Math.max(0, effectiveSpendCallChargedMicros(entry) - entry.reservedMicros);
}

export function serializeGeneralImageSpendConflictReceipt(
  conflict: GeneralImageSpendConflictReceipt,
): GeneralImageSpendConflictReceipt {
  const upstreamFailure = conflict.usageStatus === 'not-billed-provider-docs' && conflict.upstreamFailure
    ? parseGeneralImageUpstreamFailureReason(conflict.upstreamFailure) ?? undefined
    : undefined;
  const disclosure = parseGeneralImageOutboundDisclosure(conflict.disclosure);
  return Object.freeze({
    chargedMicros: conflict.chargedMicros,
    costStatus: conflict.costStatus,
    estimated: conflict.estimated,
    ...(conflict.invalidUsageFlag === true ? { invalidUsageFlag: true } : {}),
    ...(conflict.usage ? { usage: Object.freeze({ ...conflict.usage }) } : {}),
    ...(isUsageStatus(conflict.usageStatus) ? { usageStatus: conflict.usageStatus } : {}),
    ...(disclosure ? { disclosure } : {}),
    ...(upstreamFailure ? { upstreamFailure } : {}),
    recordedAt: conflict.recordedAt,
  });
}

export function parseGeneralImageSpendConflictReceipt(value: unknown): GeneralImageSpendConflictReceipt | null {
  const v = readExactDataRecord(value, {
    required: ['chargedMicros', 'costStatus', 'estimated', 'recordedAt'],
    optional: ['invalidUsageFlag', 'usage', 'usageStatus', 'upstreamFailure', 'disclosure'],
  });
  if (
    !v
    || !isSafeCount(v.chargedMicros) || v.chargedMicros > MAX_SANE_IMAGE_CHARGE_MICROS
    || !(COST_STATUSES as readonly string[]).includes(String(v.costStatus))
    || typeof v.estimated !== 'boolean'
    || !isSafeCount(v.recordedAt)
  ) {
    return null;
  }
  if (v.invalidUsageFlag !== undefined && typeof v.invalidUsageFlag !== 'boolean') return null;
  if (v.usageStatus !== undefined && !isUsageStatus(v.usageStatus)) return null;
  let usage: GeneralImageImageUsage | undefined;
  if (v.usage !== undefined) {
    const parsedUsage = parseGeneralImageSpendUsage(v.usage);
    if (!parsedUsage) return null;
    usage = parsedUsage;
  }
  if (v.usageStatus !== undefined && usage !== undefined) return null;
  if ((v.usageStatus === 'not-billed-provider-docs' || v.usageStatus === 'no-charge-reported') && v.chargedMicros !== 0) return null;
  let upstreamFailure: GeneralImageUpstreamFailureReason | undefined;
  if (v.upstreamFailure !== undefined) {
    if (v.usageStatus !== 'not-billed-provider-docs') return null;
    const parsedFailure = parseGeneralImageUpstreamFailureReason(v.upstreamFailure);
    if (!parsedFailure) return null;
    upstreamFailure = parsedFailure;
  }
  const disclosure = parseGeneralImageOutboundDisclosure(v.disclosure);
  if (v.disclosure !== undefined && !disclosure) return null;

  return serializeGeneralImageSpendConflictReceipt({
    chargedMicros: v.chargedMicros,
    costStatus: v.costStatus as GeneralImageSpendConflictReceipt['costStatus'],
    estimated: v.estimated,
    ...(v.invalidUsageFlag === true ? { invalidUsageFlag: true } : {}),
    ...(usage ? { usage } : {}),
    ...(isUsageStatus(v.usageStatus) ? { usageStatus: v.usageStatus } : {}),
    ...(disclosure ? { disclosure } : {}),
    ...(upstreamFailure ? { upstreamFailure } : {}),
    recordedAt: v.recordedAt,
  });
}

export function serializeGeneralImageSpendCallEntry(entry: GeneralImageSpendCallEntry): GeneralImageSpendCallEntry {
  const upstreamFailure = entry.usageStatus === 'not-billed-provider-docs' && entry.upstreamFailure
    ? parseGeneralImageUpstreamFailureReason(entry.upstreamFailure) ?? undefined
    : undefined;
  const disclosure = parseGeneralImageOutboundDisclosure(entry.disclosure);
  return Object.freeze({
    reservationId: entry.reservationId,
    assignmentId: entry.assignmentId,
    taskId: entry.taskId,
    reservedMicros: entry.reservedMicros,
    heldAt: entry.heldAt,
    status: entry.status,
    ...(entry.dispatched === true ? { dispatched: true } : {}),
    ...(entry.chargedMicros !== undefined ? { chargedMicros: entry.chargedMicros } : {}),
    ...(entry.costStatus !== undefined ? { costStatus: entry.costStatus } : {}),
    ...(entry.estimated !== undefined ? { estimated: entry.estimated } : {}),
    ...(entry.invalidUsageFlag === true ? { invalidUsageFlag: true } : {}),
    ...(entry.usage ? { usage: Object.freeze({ ...entry.usage }) } : {}),
    ...(isUsageStatus(entry.usageStatus) ? { usageStatus: entry.usageStatus } : {}),
    ...(disclosure ? { disclosure } : {}),
    ...(upstreamFailure ? { upstreamFailure } : {}),
    ...(entry.overageMicros !== undefined && entry.overageMicros > 0 ? { overageMicros: entry.overageMicros } : {}),
    ...(entry.settledAt !== undefined ? { settledAt: entry.settledAt } : {}),
    ...(entry.clearedAt !== undefined ? { clearedAt: entry.clearedAt } : {}),
    ...(entry.settledAfterClear === true ? { settledAfterClear: true } : {}),
    ...(entry.conflictCount !== undefined && entry.conflictCount > 0 ? { conflictCount: entry.conflictCount } : {}),
    ...(entry.conflictingMicros && entry.conflictingMicros.length > 0 ? { conflictingMicros: Object.freeze([...entry.conflictingMicros]) } : {}),
    ...(entry.conflicts && entry.conflicts.length > 0 ? { conflicts: Object.freeze(entry.conflicts.map(serializeGeneralImageSpendConflictReceipt)) } : {}),
  });
}

export function parseGeneralImageSpendCallEntry(value: unknown): GeneralImageSpendCallEntry | null {
  const v = readExactDataRecord(value, {
    required: ['reservationId', 'assignmentId', 'taskId', 'reservedMicros', 'heldAt', 'status'],
    optional: [
      'dispatched',
      'chargedMicros',
      'costStatus',
      'estimated',
      'invalidUsageFlag',
      'usage',
      'usageStatus',
      'upstreamFailure',
      'disclosure',
      'overageMicros',
      'settledAt',
      'clearedAt',
      'settledAfterClear',
      'conflictCount',
      'conflictingMicros',
      'conflicts',
    ],
  });
  if (
    !v
    || !isNonEmptyId(v.reservationId)
    || !isNonEmptyId(v.assignmentId)
    || !isNonEmptyId(v.taskId)
    || !isSafeCount(v.reservedMicros) || v.reservedMicros <= 0 || v.reservedMicros > MAX_SANE_IMAGE_CHARGE_MICROS
    || !isSafeCount(v.heldAt)
    || typeof v.status !== 'string' || !(SPEND_CALL_STATUSES as readonly string[]).includes(v.status)
  ) {
    return null;
  }
  if (v.dispatched !== undefined && typeof v.dispatched !== 'boolean') return null;
  if (v.chargedMicros !== undefined && (!isSafeCount(v.chargedMicros) || v.chargedMicros > MAX_SANE_IMAGE_CHARGE_MICROS)) return null;
  if (v.costStatus !== undefined && !(COST_STATUSES as readonly string[]).includes(String(v.costStatus))) return null;
  if (v.estimated !== undefined && typeof v.estimated !== 'boolean') return null;
  if (v.invalidUsageFlag !== undefined && typeof v.invalidUsageFlag !== 'boolean') return null;
  if (v.usageStatus !== undefined && !isUsageStatus(v.usageStatus)) return null;
  if (v.overageMicros !== undefined && (!isSafeCount(v.overageMicros) || v.overageMicros <= 0 || v.overageMicros > MAX_SANE_IMAGE_CHARGE_MICROS)) return null;
  if (v.settledAt !== undefined && !isSafeCount(v.settledAt)) return null;
  if (v.clearedAt !== undefined && !isSafeCount(v.clearedAt)) return null;
  if (v.settledAfterClear !== undefined && typeof v.settledAfterClear !== 'boolean') return null;
  if (v.conflictCount !== undefined && (!isSafeCount(v.conflictCount) || v.conflictCount <= 0)) return null;

  let conflictingMicros: readonly number[] | undefined;
  if (v.conflictingMicros !== undefined) {
    const rawConflicts = readDenseDataArray(v.conflictingMicros, 64);
    if (!rawConflicts || rawConflicts.some(item => !isSafeCount(item) || item > MAX_SANE_IMAGE_CHARGE_MICROS)) return null;
    conflictingMicros = Object.freeze([...(rawConflicts as number[])]);
  }

  let conflicts: readonly GeneralImageSpendConflictReceipt[] | undefined;
  if (v.conflicts !== undefined) {
    const rawConflictRecords = readDenseDataArray(v.conflicts, 64);
    if (!rawConflictRecords) return null;
    const parsedConflicts = rawConflictRecords.map(parseGeneralImageSpendConflictReceipt);
    if (parsedConflicts.some(item => item === null)) return null;
    conflicts = Object.freeze(parsedConflicts as GeneralImageSpendConflictReceipt[]);
  }

  let usage: GeneralImageImageUsage | undefined;
  if (v.usage !== undefined) {
    const parsedUsage = parseGeneralImageSpendUsage(v.usage);
    if (!parsedUsage) return null;
    usage = parsedUsage;
  }

  // Validate record fields against status so crash-damaged or contradictory entries fail closed.
  const hasSettlementFields =
    v.chargedMicros !== undefined
    || v.costStatus !== undefined
    || v.estimated !== undefined
    || v.invalidUsageFlag !== undefined
    || usage !== undefined
    || v.usageStatus !== undefined
    || v.upstreamFailure !== undefined
    || v.disclosure !== undefined
    || v.overageMicros !== undefined
    || v.settledAfterClear !== undefined
    || v.conflictCount !== undefined
    || conflictingMicros !== undefined
    || conflicts !== undefined;

  if (v.status === 'settled') {
    if (typeof v.chargedMicros !== 'number' || v.costStatus === undefined) return null;
  } else {
    if (hasSettlementFields) return null;
    if (v.status === 'released' && v.clearedAt !== undefined) return null;
    if ((v.status === 'held' || v.status === 'unconfirmed') && (v.settledAt !== undefined || v.clearedAt !== undefined)) return null;
    if (v.status === 'cleared' && v.settledAt !== undefined) return null;
  }
  if (v.usageStatus !== undefined && usage !== undefined) return null;
  if ((v.usageStatus === 'not-billed-provider-docs' || v.usageStatus === 'no-charge-reported') && v.chargedMicros !== 0) return null;
  let upstreamFailure: GeneralImageUpstreamFailureReason | undefined;
  if (v.upstreamFailure !== undefined) {
    if (v.usageStatus !== 'not-billed-provider-docs') return null;
    const parsedFailure = parseGeneralImageUpstreamFailureReason(v.upstreamFailure);
    if (!parsedFailure) return null;
    upstreamFailure = parsedFailure;
  }

  const disclosure = parseGeneralImageOutboundDisclosure(v.disclosure);
  if (v.disclosure !== undefined && !disclosure) return null;

  return serializeGeneralImageSpendCallEntry({
    reservationId: v.reservationId,
    assignmentId: v.assignmentId,
    taskId: v.taskId,
    reservedMicros: v.reservedMicros,
    heldAt: v.heldAt,
    status: v.status as GeneralImageSpendCallStatus,
    ...(v.dispatched === true ? { dispatched: true } : {}),
    ...(typeof v.chargedMicros === 'number' ? { chargedMicros: v.chargedMicros } : {}),
    ...(v.costStatus ? { costStatus: v.costStatus as GeneralImageSpendCallEntry['costStatus'] } : {}),
    ...(typeof v.estimated === 'boolean' ? { estimated: v.estimated } : {}),
    ...(v.invalidUsageFlag === true ? { invalidUsageFlag: true } : {}),
    ...(usage ? { usage } : {}),
    ...(isUsageStatus(v.usageStatus) ? { usageStatus: v.usageStatus } : {}),
    ...(disclosure ? { disclosure } : {}),
    ...(upstreamFailure ? { upstreamFailure } : {}),
    ...(typeof v.overageMicros === 'number' ? { overageMicros: v.overageMicros } : {}),
    ...(typeof v.settledAt === 'number' ? { settledAt: v.settledAt } : {}),
    ...(typeof v.clearedAt === 'number' ? { clearedAt: v.clearedAt } : {}),
    ...(v.settledAfterClear === true ? { settledAfterClear: true } : {}),
    ...(typeof v.conflictCount === 'number' ? { conflictCount: v.conflictCount } : {}),
    ...(conflictingMicros ? { conflictingMicros } : {}),
    ...(conflicts ? { conflicts } : {}),
  });
}

export function serializeGeneralImageSpendUnmatchedReceipt(entry: GeneralImageSpendUnmatchedReceipt): GeneralImageSpendUnmatchedReceipt {
  const upstreamFailure = entry.usageStatus === 'not-billed-provider-docs' && entry.upstreamFailure
    ? parseGeneralImageUpstreamFailureReason(entry.upstreamFailure) ?? undefined
    : undefined;
  const disclosure = parseGeneralImageOutboundDisclosure(entry.disclosure);
  return Object.freeze({
    reservationId: entry.reservationId,
    assignmentId: entry.assignmentId,
    chargedMicros: entry.chargedMicros,
    costStatus: entry.costStatus,
    estimated: entry.estimated,
    ...(entry.invalidUsageFlag === true ? { invalidUsageFlag: true } : {}),
    ...(entry.usage ? { usage: Object.freeze({ ...entry.usage }) } : {}),
    ...(isUsageStatus(entry.usageStatus) ? { usageStatus: entry.usageStatus } : {}),
    ...(disclosure ? { disclosure } : {}),
    ...(upstreamFailure ? { upstreamFailure } : {}),
    recordedAt: entry.recordedAt,
  });
}

export function parseGeneralImageSpendUnmatchedReceipt(value: unknown): GeneralImageSpendUnmatchedReceipt | null {
  const v = readExactDataRecord(value, {
    required: ['reservationId', 'assignmentId', 'chargedMicros', 'costStatus', 'estimated', 'recordedAt'],
    optional: ['invalidUsageFlag', 'usage', 'usageStatus', 'upstreamFailure', 'disclosure'],
  });
  if (
    !v
    || !isNonEmptyId(v.reservationId)
    || !isNonEmptyId(v.assignmentId)
    || !isSafeCount(v.chargedMicros) || v.chargedMicros > MAX_SANE_IMAGE_CHARGE_MICROS
    || !(COST_STATUSES as readonly string[]).includes(String(v.costStatus))
    || typeof v.estimated !== 'boolean'
    || !isSafeCount(v.recordedAt)
  ) {
    return null;
  }
  if (v.invalidUsageFlag !== undefined && typeof v.invalidUsageFlag !== 'boolean') return null;
  if (v.usageStatus !== undefined && !isUsageStatus(v.usageStatus)) return null;
  let usage: GeneralImageImageUsage | undefined;
  if (v.usage !== undefined) {
    const parsedUsage = parseGeneralImageSpendUsage(v.usage);
    if (!parsedUsage) return null;
    usage = parsedUsage;
  }
  if (v.usageStatus !== undefined && usage !== undefined) return null;
  if ((v.usageStatus === 'not-billed-provider-docs' || v.usageStatus === 'no-charge-reported') && v.chargedMicros !== 0) return null;
  let upstreamFailure: GeneralImageUpstreamFailureReason | undefined;
  if (v.upstreamFailure !== undefined) {
    if (v.usageStatus !== 'not-billed-provider-docs') return null;
    const parsedFailure = parseGeneralImageUpstreamFailureReason(v.upstreamFailure);
    if (!parsedFailure) return null;
    upstreamFailure = parsedFailure;
  }
  const disclosure = parseGeneralImageOutboundDisclosure(v.disclosure);
  if (v.disclosure !== undefined && !disclosure) return null;

  return serializeGeneralImageSpendUnmatchedReceipt({
    reservationId: v.reservationId,
    assignmentId: v.assignmentId,
    chargedMicros: v.chargedMicros,
    costStatus: v.costStatus as GeneralImageSpendUnmatchedReceipt['costStatus'],
    estimated: v.estimated,
    ...(v.invalidUsageFlag === true ? { invalidUsageFlag: true } : {}),
    ...(usage ? { usage } : {}),
    ...(isUsageStatus(v.usageStatus) ? { usageStatus: v.usageStatus } : {}),
    ...(disclosure ? { disclosure } : {}),
    ...(upstreamFailure ? { upstreamFailure } : {}),
    recordedAt: v.recordedAt,
  });
}

export function serializeGeneralImageSpendLedgerSnapshot(snapshot: GeneralImageSpendLedgerSnapshot): GeneralImageSpendLedgerSnapshot {
  const unmatchedMicros = snapshot.unmatchedMicros ?? 0;
  const unmatched = snapshot.unmatched ?? [];
  const allCalls = snapshot.calls;
  let boundedCalls = allCalls;
  let olderCount = snapshot.olderCount ?? 0;
  let olderTotalMicros = snapshot.olderTotalMicros ?? 0;
  if (allCalls.length > MAX_SPEND_SNAPSHOT_CALL_DETAILS) {
    const omitCount = allCalls.length - MAX_SPEND_SNAPSHOT_CALL_DETAILS;
    const omitted = allCalls.slice(0, omitCount);
    boundedCalls = allCalls.slice(omitCount);
    olderCount += omitted.length;
    for (const entry of omitted) {
      if (entry.status === 'settled') olderTotalMicros += effectiveSpendCallChargedMicros(entry);
      else if (entry.status === 'held' || entry.status === 'unconfirmed') olderTotalMicros += entry.reservedMicros;
    }
  }
  const boundedUnmatched = unmatched.length > MAX_SPEND_SNAPSHOT_UNMATCHED_DETAILS
    ? unmatched.slice(unmatched.length - MAX_SPEND_SNAPSHOT_UNMATCHED_DETAILS)
    : unmatched;
  return Object.freeze({
    assignmentId: snapshot.assignmentId,
    allowanceMicros: snapshot.allowanceMicros,
    settledMicros: snapshot.settledMicros,
    heldMicros: snapshot.heldMicros,
    unconfirmedMicros: snapshot.unconfirmedMicros,
    unmatchedMicros,
    remainingMicros: snapshot.remainingMicros,
    ...(snapshot.blocked === true ? { blocked: true } : {}),
    ...(snapshot.remainingModelMicros !== undefined ? { remainingModelMicros: snapshot.remainingModelMicros } : {}),
    ...(snapshot.remainingImageMicros !== undefined ? { remainingImageMicros: snapshot.remainingImageMicros } : {}),
    ...(snapshot.priorSpendUnknown === true ? { priorSpendUnknown: true } : {}),
    ...(olderCount > 0 ? { olderCount, olderTotalMicros } : {}),
    calls: Object.freeze(boundedCalls.map(serializeGeneralImageSpendCallEntry)),
    unmatched: Object.freeze(boundedUnmatched.map(serializeGeneralImageSpendUnmatchedReceipt)),
  });
}

export function parseGeneralImageSpendLedgerSnapshot(value: unknown): GeneralImageSpendLedgerSnapshot | null {
  const v = readExactDataRecord(value, {
    required: ['assignmentId', 'allowanceMicros', 'settledMicros', 'heldMicros', 'unconfirmedMicros', 'remainingMicros', 'calls'],
    optional: ['unmatchedMicros', 'priorSpendUnknown', 'olderCount', 'olderTotalMicros', 'unmatched', 'blocked', 'remainingModelMicros', 'remainingImageMicros'],
  });
  if (
    !v
    || !isNonEmptyId(v.assignmentId)
    || !isSafeCount(v.allowanceMicros)
    || !isSafeCount(v.settledMicros)
    || !isSafeCount(v.heldMicros)
    || !isSafeCount(v.unconfirmedMicros)
    || !isSafeCount(v.remainingMicros)
  ) {
    return null;
  }
  if (v.unmatchedMicros !== undefined && !isSafeCount(v.unmatchedMicros)) return null;
  if (v.priorSpendUnknown !== undefined && typeof v.priorSpendUnknown !== 'boolean') return null;
  if (v.blocked !== undefined && v.blocked !== true) return null;
  if (v.remainingModelMicros !== undefined && !isSafeCount(v.remainingModelMicros)) return null;
  if (v.remainingImageMicros !== undefined && !isSafeCount(v.remainingImageMicros)) return null;
  if (v.olderCount !== undefined && !isSafeCount(v.olderCount)) return null;
  if (v.olderTotalMicros !== undefined && !isSafeCount(v.olderTotalMicros)) return null;
  if ((v.olderCount !== undefined && v.olderCount > 0 && v.olderTotalMicros === undefined)
    || (v.olderTotalMicros !== undefined && (v.olderCount === undefined || v.olderCount === 0))) {
    return null;
  }

  const rawCalls = readDenseDataArray(v.calls, MAX_SPEND_SNAPSHOT_CALL_DETAILS);
  if (!rawCalls) return null;
  const calls = rawCalls.map(parseGeneralImageSpendCallEntry);
  if (calls.some(item => item === null)) return null;

  let unmatched: GeneralImageSpendUnmatchedReceipt[] = [];
  if (v.unmatched !== undefined) {
    const rawUnmatched = readDenseDataArray(v.unmatched, MAX_SPEND_SNAPSHOT_UNMATCHED_DETAILS);
    if (!rawUnmatched) return null;
    const parsedUnmatched = rawUnmatched.map(parseGeneralImageSpendUnmatchedReceipt);
    if (parsedUnmatched.some(item => item === null)) return null;
    unmatched = parsedUnmatched as GeneralImageSpendUnmatchedReceipt[];
  }

  return serializeGeneralImageSpendLedgerSnapshot({
    assignmentId: v.assignmentId,
    allowanceMicros: v.allowanceMicros,
    settledMicros: v.settledMicros,
    heldMicros: v.heldMicros,
    unconfirmedMicros: v.unconfirmedMicros,
    unmatchedMicros: typeof v.unmatchedMicros === 'number' ? v.unmatchedMicros : 0,
    remainingMicros: v.remainingMicros,
    ...(v.blocked === true ? { blocked: true } : {}),
    ...(typeof v.remainingModelMicros === 'number' ? { remainingModelMicros: v.remainingModelMicros } : {}),
    ...(typeof v.remainingImageMicros === 'number' ? { remainingImageMicros: v.remainingImageMicros } : {}),
    ...(v.priorSpendUnknown === true ? { priorSpendUnknown: true } : {}),
    ...(typeof v.olderCount === 'number' && v.olderCount > 0 ? { olderCount: v.olderCount, olderTotalMicros: v.olderTotalMicros as number } : {}),
    calls: calls as GeneralImageSpendCallEntry[],
    unmatched,
  });
}

function boundUnconfirmedDetails(entries: readonly GeneralImageSpendCallEntry[]): readonly GeneralImageSpendCallEntry[] {
  const sliced = entries.length > MAX_SPEND_SNAPSHOT_CALL_DETAILS
    ? entries.slice(entries.length - MAX_SPEND_SNAPSHOT_CALL_DETAILS)
    : entries;
  return Object.freeze(sliced.map(serializeGeneralImageSpendCallEntry));
}

export function serializeGeneralImageWorkerSpendLedgerResponse(
  response: GeneralImageWorkerSpendLedgerResponse,
): GeneralImageWorkerSpendLedgerResponse {
  return Object.freeze({
    version: GENERAL_IMAGE_PROTOCOL,
    ledgerState: response.ledgerState ?? 'ready',
    ...(response.ledgerMessage ? { ledgerMessage: response.ledgerMessage } : {}),
    ...(response.priorSpendUnknown === true ? { priorSpendUnknown: true } : {}),
    assignment: response.assignment ? serializeGeneralImageSpendLedgerSnapshot(response.assignment) : null,
    unconfirmed: boundUnconfirmedDetails(response.unconfirmed),
  });
}

export function parseGeneralImageWorkerSpendLedgerResponse(value: unknown): GeneralImageWorkerSpendLedgerResponse | null {
  const v = readExactDataRecord(value, {
    required: ['version', 'assignment', 'unconfirmed'],
    optional: ['ledgerState', 'ledgerMessage', 'priorSpendUnknown'],
  });
  if (!v || v.version !== GENERAL_IMAGE_PROTOCOL) return null;
  if (v.ledgerState !== undefined && !(LEDGER_HEALTH_STATES as readonly string[]).includes(String(v.ledgerState))) return null;
  if (v.ledgerMessage !== undefined && (typeof v.ledgerMessage !== 'string' || v.ledgerMessage.length > 512)) return null;
  if (v.priorSpendUnknown !== undefined && typeof v.priorSpendUnknown !== 'boolean') return null;

  const assignment = v.assignment === null ? null : parseGeneralImageSpendLedgerSnapshot(v.assignment);
  if (v.assignment !== null && !assignment) return null;

  const rawUnconfirmed = readDenseDataArray(v.unconfirmed, MAX_SPEND_SNAPSHOT_CALL_DETAILS);
  if (!rawUnconfirmed) return null;
  const unconfirmed = rawUnconfirmed.map(parseGeneralImageSpendCallEntry);
  if (unconfirmed.some(item => item === null)) return null;

  return serializeGeneralImageWorkerSpendLedgerResponse({
    version: GENERAL_IMAGE_PROTOCOL,
    ledgerState: (v.ledgerState as GeneralImageSpendLedgerHealth | undefined) ?? 'ready',
    ...(typeof v.ledgerMessage === 'string' ? { ledgerMessage: v.ledgerMessage } : {}),
    ...(v.priorSpendUnknown === true ? { priorSpendUnknown: true } : {}),
    assignment,
    unconfirmed: unconfirmed as GeneralImageSpendCallEntry[],
  });
}

export function serializeGeneralImageClearUnconfirmedHoldResponse(
  response: GeneralImageClearUnconfirmedHoldResponse,
): GeneralImageClearUnconfirmedHoldResponse {
  return Object.freeze({
    version: GENERAL_IMAGE_PROTOCOL,
    cleared: true as const,
    reservationId: response.reservationId,
    ...(response.assignmentId ? { assignmentId: response.assignmentId } : {}),
    ledgerState: response.ledgerState ?? 'ready',
    ...(response.priorSpendUnknown === true ? { priorSpendUnknown: true } : {}),
    assignment: response.assignment ? serializeGeneralImageSpendLedgerSnapshot(response.assignment) : null,
    unconfirmed: boundUnconfirmedDetails(response.unconfirmed),
  });
}

export function parseGeneralImageClearUnconfirmedHoldResponse(value: unknown): GeneralImageClearUnconfirmedHoldResponse | null {
  const v = readExactDataRecord(value, {
    required: ['version', 'cleared', 'reservationId', 'assignment', 'unconfirmed'],
    optional: ['assignmentId', 'ledgerState', 'priorSpendUnknown'],
  });
  if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || v.cleared !== true || !isNonEmptyId(v.reservationId)) return null;
  if (v.assignmentId !== undefined && !isNonEmptyId(v.assignmentId)) return null;
  if (v.ledgerState !== undefined && !(LEDGER_HEALTH_STATES as readonly string[]).includes(String(v.ledgerState))) return null;
  if (v.priorSpendUnknown !== undefined && typeof v.priorSpendUnknown !== 'boolean') return null;

  const assignment = v.assignment === null ? null : parseGeneralImageSpendLedgerSnapshot(v.assignment);
  if (v.assignment !== null && !assignment) return null;

  const rawUnconfirmed = readDenseDataArray(v.unconfirmed, MAX_SPEND_SNAPSHOT_CALL_DETAILS);
  if (!rawUnconfirmed) return null;
  const unconfirmed = rawUnconfirmed.map(parseGeneralImageSpendCallEntry);
  if (unconfirmed.some(item => item === null)) return null;

  return serializeGeneralImageClearUnconfirmedHoldResponse({
    version: GENERAL_IMAGE_PROTOCOL,
    cleared: true,
    reservationId: v.reservationId,
    ...(typeof v.assignmentId === 'string' ? { assignmentId: v.assignmentId } : {}),
    ledgerState: (v.ledgerState as GeneralImageSpendLedgerHealth | undefined) ?? 'ready',
    ...(v.priorSpendUnknown === true ? { priorSpendUnknown: true } : {}),
    assignment,
    unconfirmed: unconfirmed as GeneralImageSpendCallEntry[],
  });
}

export function serializeGeneralImageSetAllowanceResponse(
  response: GeneralImageSetAllowanceResponse,
): GeneralImageSetAllowanceResponse {
  return Object.freeze({
    version: GENERAL_IMAGE_PROTOCOL,
    assignment: serializeGeneralImageSpendLedgerSnapshot(response.assignment),
    unconfirmed: boundUnconfirmedDetails(response.unconfirmed),
  });
}

export function parseGeneralImageSetAllowanceResponse(value: unknown): GeneralImageSetAllowanceResponse | null {
  const v = readExactDataRecord(value, {
    required: ['version', 'assignment', 'unconfirmed'],
  });
  if (!v || v.version !== GENERAL_IMAGE_PROTOCOL) return null;
  const assignment = parseGeneralImageSpendLedgerSnapshot(v.assignment);
  if (!assignment) return null;
  const rawUnconfirmed = readDenseDataArray(v.unconfirmed, MAX_SPEND_SNAPSHOT_CALL_DETAILS);
  if (!rawUnconfirmed) return null;
  const unconfirmed = rawUnconfirmed.map(parseGeneralImageSpendCallEntry);
  if (unconfirmed.some(item => item === null)) return null;
  return serializeGeneralImageSetAllowanceResponse({
    version: GENERAL_IMAGE_PROTOCOL,
    assignment,
    unconfirmed: unconfirmed as GeneralImageSpendCallEntry[],
  });
}

export function serializeGeneralImageResetUnreadableLedgerResponse(
  response: GeneralImageResetUnreadableLedgerResponse,
): GeneralImageResetUnreadableLedgerResponse {
  return Object.freeze({
    version: GENERAL_IMAGE_PROTOCOL,
    reset: true as const,
    ...(response.archivedPath ? { archivedPath: response.archivedPath } : {}),
    priorSpendUnknown: true as const,
    ledgerState: 'ready' as const,
    unconfirmed: boundUnconfirmedDetails(response.unconfirmed),
  });
}

export function parseGeneralImageResetUnreadableLedgerResponse(value: unknown): GeneralImageResetUnreadableLedgerResponse | null {
  const v = readExactDataRecord(value, {
    required: ['version', 'reset', 'priorSpendUnknown', 'ledgerState', 'unconfirmed'],
    optional: ['archivedPath'],
  });
  if (
    !v
    || v.version !== GENERAL_IMAGE_PROTOCOL
    || v.reset !== true
    || v.priorSpendUnknown !== true
    || v.ledgerState !== 'ready'
  ) {
    return null;
  }
  if (v.archivedPath !== undefined && (typeof v.archivedPath !== 'string' || v.archivedPath.length === 0 || v.archivedPath.length > 512)) return null;
  const rawUnconfirmed = readDenseDataArray(v.unconfirmed, MAX_SPEND_SNAPSHOT_CALL_DETAILS);
  if (!rawUnconfirmed) return null;
  const unconfirmed = rawUnconfirmed.map(parseGeneralImageSpendCallEntry);
  if (unconfirmed.some(item => item === null)) return null;
  return serializeGeneralImageResetUnreadableLedgerResponse({
    version: GENERAL_IMAGE_PROTOCOL,
    reset: true,
    ...(typeof v.archivedPath === 'string' ? { archivedPath: v.archivedPath } : {}),
    priorSpendUnknown: true,
    ledgerState: 'ready',
    unconfirmed: unconfirmed as GeneralImageSpendCallEntry[],
  });
}
