import type { GeneralImageSpendLedgerSnapshot } from '@/lib/automation/generalImage/types';
import { effectiveSpendCallOverageMicros } from '@/lib/automation/generalImage/spendLedgerProtocol';

/**
 * A set's image engine allowance after a call whose charge is not known. The worker sends nothing more on that
 * allowance (ADR 0177), for good. The person may go on with what is left of it: their press opens a new allowance that
 * is never larger than the old one less everything settled, held or uncertain, so all of them together stay inside the
 * limit they confirmed. Everything here is arithmetic on the worker's own record; nothing here opens or sends.
 */

/** What one of the set's allowances may cost, in micro-dollars. */
export interface AskSetEngineLimits { readonly modelMicros: number; readonly imageMicros: number; readonly totalMicros: number }

/** The allowance the set sends on now. `limits` are the setup limits the person confirmed, which a continued one keeps. */
export interface AskSetEngineAssignment {
  readonly epoch: number;
  readonly limits: string;
  readonly id: string;
  readonly allowance: AskSetEngineLimits;
  /** What the set's earlier allowances already count, when this one continues them. */
  readonly earlierMicros?: number;
}

/** The set's spend line: the worker's record of the current allowance, and which send confirmation it belongs to. */
export interface AskSetEngineSpend extends GeneralImageSpendLedgerSnapshot {
  readonly consentKey?: string;
  readonly earlierMicros?: number;
}

/** Where the spend line is read from, with what the record itself does not say. */
export interface AskSetEngineSpendSource {
  readonly fence: number;
  readonly assignmentId: string;
  readonly spendLedger: ((assignmentId: string, signal: AbortSignal) => Promise<{
    readonly ledgerState?: string; readonly assignment?: GeneralImageSpendLedgerSnapshot | null;
  }>) | undefined;
  readonly consentKey: string;
  readonly earlierMicros?: number;
  polling: boolean;
}

export function askSetEngineSpend(snapshot: GeneralImageSpendLedgerSnapshot, source: Pick<AskSetEngineSpendSource, 'consentKey' | 'earlierMicros'>): AskSetEngineSpend {
  return { ...snapshot, consentKey: source.consentKey, ...(source.earlierMicros ? { earlierMicros: source.earlierMicros } : {}) };
}

/** The person's press on Continue: the allowance they saw blocked, and what they were told is left of it. */
export interface AskSetEngineContinue { readonly assignmentId: string; readonly leftMicros: number }

export interface AskSetEngineBlock {
  /** `unconfirmed`: a charge is still not known. `late`: it became known afterwards. `over`: a call cost more than its hold. */
  readonly kind: 'unconfirmed' | 'late' | 'over';
  /** Photos with a call whose charge is not known, and the most those calls may have cost. */
  readonly photos: number;
  readonly unknownMicros: number;
  readonly leftMicros: number;
  /** Whether a new allowance for what is left may be offered. Never after an overage, or while a call is still out. */
  readonly canContinue: boolean;
}

/** A charge the person cleared after checking their account counts as spent here: clearing it is not proof. */
const clearedMicros = (spend: GeneralImageSpendLedgerSnapshot): number =>
  spend.calls.reduce((sum, call) => call.status === 'cleared' ? sum + call.reservedMicros : sum, 0);

export function askSetEngineBlock(spend: GeneralImageSpendLedgerSnapshot | null | undefined): AskSetEngineBlock | null {
  if (!spend?.blocked) return null;
  const over = spend.calls.some(call => effectiveSpendCallOverageMicros(call) > 0);
  const leftMicros = Math.max(0, spend.remainingMicros - clearedMicros(spend));
  return {
    kind: spend.unconfirmedMicros > 0 ? 'unconfirmed' : over ? 'over' : 'late',
    photos: new Set(spend.calls.filter(call => call.status === 'unconfirmed').map(call => call.taskId)).size,
    unknownMicros: spend.unconfirmedMicros,
    leftMicros,
    canContinue: !over && spend.heldMicros === 0 && !spend.priorSpendUnknown && leftMicros > 0,
  };
}

/**
 * The allowance a Continue press may open, from a record read after the press, or null when it may open none. The
 * smallest of what is left now, what the person was shown and the limits of the allowance it continues.
 */
export function askSetContinuedAssignment(held: AskSetEngineAssignment, spend: GeneralImageSpendLedgerSnapshot | null | undefined,
  press: AskSetEngineContinue, id: string): AskSetEngineAssignment | null {
  const block = askSetEngineBlock(spend);
  if (!spend || !block?.canContinue || spend.assignmentId !== held.id || press.assignmentId !== held.id) return null;
  const totalMicros = Math.min(held.allowance.totalMicros, block.leftMicros, press.leftMicros);
  const modelMicros = Math.min(held.allowance.modelMicros, spend.remainingModelMicros ?? 0, totalMicros);
  const imageMicros = Math.min(held.allowance.imageMicros, spend.remainingImageMicros ?? 0, totalMicros);
  if (!(modelMicros > 0)) return null;
  return { ...held, id, allowance: { modelMicros, imageMicros, totalMicros },
    earlierMicros: (held.earlierMicros ?? 0) + spend.settledMicros + (spend.unmatchedMicros ?? 0) + spend.unconfirmedMicros + clearedMicros(spend) };
}

/** The spend line of an allowance just opened, before the worker has a record of it. */
export function askSetOpenedSpend(assignment: AskSetEngineAssignment, consentKey: string): AskSetEngineSpend {
  const { id, allowance: { modelMicros, imageMicros, totalMicros }, earlierMicros } = assignment;
  return askSetEngineSpend({ assignmentId: id, allowanceMicros: totalMicros, settledMicros: 0, heldMicros: 0, unconfirmedMicros: 0,
    remainingMicros: totalMicros, remainingModelMicros: modelMicros, remainingImageMicros: imageMicros, calls: [] }, { consentKey, earlierMicros });
}

/** Which of these stopped tasks has a call whose charge is not known: the photo may be paid for, so only the person sends it again. */
export function askSetTaskOutcomeUnknown(spend: GeneralImageSpendLedgerSnapshot, taskId: string | undefined): boolean {
  return taskId !== undefined && spend.calls.some(call => call.taskId === taskId && call.status === 'unconfirmed');
}
