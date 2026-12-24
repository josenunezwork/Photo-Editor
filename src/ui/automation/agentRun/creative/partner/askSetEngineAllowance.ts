import type { GeneralImageSpendLedgerSnapshot, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { effectiveSpendCallOverageMicros } from '@/lib/automation/generalImage/spendLedgerProtocol';
import { askSetEngineConsentMoney } from './askSetEngineConsent';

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

/** What one photo needs free of the allowance before it is sent, as the set's own sends hold it. */
export function askSetEnginePhotoHold(setup: Pick<GeneralImageSessionSetup, 'allowImageServices'>,
  status: Pick<GeneralImageWorkerStatus, 'modelRouting' | 'imageService'>): AskSetEngineLimits {
  const modelMicros = status.modelRouting.routine.maxCostMicrosPerCall;
  const imageMicros = setup.allowImageServices ? status.imageService?.maxCostMicrosPerCall ?? 0 : 0;
  return { modelMicros, imageMicros, totalMicros: modelMicros + imageMicros };
}

/** The limits an allowance is opened for. The set keeps the one it has while these stay the same, whatever else the consent key binds. */
export function askSetEngineLimitsKey(setup: Pick<GeneralImageSessionSetup, 'allowImageServices' | 'maxModelCostMicros' | 'maxImageCostMicros'>): string {
  return `${setup.maxModelCostMicros.toString()}:${(setup.allowImageServices ? setup.maxImageCostMicros : 0).toString()}`;
}

/** The limits a consent key was confirmed for and what one photo holds under it; null for text that is no consent key. */
export function askSetEngineTerms(consentKey: string): { readonly limits: string; readonly photoHold: AskSetEngineLimits } | null {
  try {
    const { setup, status } = askSetEngineConsentMoney(consentKey);
    return { limits: askSetEngineLimitsKey(setup), photoHold: askSetEnginePhotoHold(setup, status) };
  } catch { return null; }
}

const covers = (left: AskSetEngineLimits, hold: AskSetEngineLimits): boolean =>
  left.modelMicros >= hold.modelMicros && left.imageMicros >= hold.imageMicros && left.totalMicros >= hold.totalMicros;

/** What the worker's record does not say: the send confirmation it belongs to, one photo's hold under it, and what earlier allowances count. */
interface AskSetEngineSpendContext {
  readonly consentKey: string;
  readonly photoHold: AskSetEngineLimits;
  readonly earlierMicros?: number;
}

/** The set's spend line: the worker's record of the current allowance, in its context. */
export interface AskSetEngineSpend extends GeneralImageSpendLedgerSnapshot, Partial<AskSetEngineSpendContext> {}

/** Where the spend line is read from. */
export interface AskSetEngineSpendSource extends AskSetEngineSpendContext {
  readonly fence: number;
  readonly assignmentId: string;
  readonly spendLedger: ((assignmentId: string, signal: AbortSignal) => Promise<{
    readonly ledgerState?: string; readonly assignment?: GeneralImageSpendLedgerSnapshot | null;
  }>) | undefined;
  polling: boolean;
}

export function askSetEngineSpend(snapshot: GeneralImageSpendLedgerSnapshot, { consentKey, photoHold, earlierMicros }: AskSetEngineSpendContext): AskSetEngineSpend {
  return { ...snapshot, consentKey, photoHold, ...(earlierMicros ? { earlierMicros } : {}) };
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
  /** Whether a new allowance for what is left may be offered: never after an overage, while a call is still out, or when no photo fits. */
  readonly canContinue: boolean;
  /** Nothing but the amount stands in the way: what is left cannot cover one more photo. */
  readonly short: boolean;
}

/** A charge the person cleared after checking their account counts as spent here: clearing it is not proof. */
const clearedMicros = (spend: GeneralImageSpendLedgerSnapshot): number =>
  spend.calls.reduce((sum, call) => call.status === 'cleared' ? sum + call.reservedMicros : sum, 0);

/** What a new allowance may open. The record does not say whether a cleared charge was for the model or for images, so it counts against both parts. */
function leftOf(spend: GeneralImageSpendLedgerSnapshot): AskSetEngineLimits {
  const cleared = clearedMicros(spend);
  const modelMicros = Math.max(0, (spend.remainingModelMicros ?? 0) - cleared);
  const imageMicros = Math.max(0, (spend.remainingImageMicros ?? 0) - cleared);
  return { modelMicros, imageMicros, totalMicros: Math.max(0, Math.min(spend.remainingMicros - cleared, modelMicros + imageMicros)) };
}

export function askSetEngineBlock(spend: AskSetEngineSpend | null | undefined): AskSetEngineBlock | null {
  if (!spend?.blocked) return null;
  const over = spend.calls.some(call => effectiveSpendCallOverageMicros(call) > 0);
  const left = leftOf(spend);
  const known = !over && spend.heldMicros === 0 && !spend.priorSpendUnknown && spend.photoHold !== undefined;
  const fits = spend.photoHold !== undefined && covers(left, spend.photoHold);
  return {
    kind: spend.unconfirmedMicros > 0 ? 'unconfirmed' : over ? 'over' : 'late',
    photos: new Set(spend.calls.filter(call => call.status === 'unconfirmed').map(call => call.taskId)).size,
    unknownMicros: spend.unconfirmedMicros,
    leftMicros: left.totalMicros,
    canContinue: known && fits,
    short: known && !fits,
  };
}

/**
 * The allowance a Continue press may open, from a record read after the press, or null when it may open none. The
 * smallest of what is left now, what the person was shown and the limits of the allowance it continues; and never one
 * that no photo fits.
 */
export function askSetContinuedAssignment(held: AskSetEngineAssignment, spend: AskSetEngineSpend | null | undefined,
  press: AskSetEngineContinue, id: string): AskSetEngineAssignment | null {
  const block = askSetEngineBlock(spend);
  if (!spend?.photoHold || !block?.canContinue || spend.assignmentId !== held.id || press.assignmentId !== held.id) return null;
  const left = leftOf(spend);
  const totalMicros = Math.min(held.allowance.totalMicros, left.totalMicros, press.leftMicros);
  const modelMicros = Math.min(held.allowance.modelMicros, left.modelMicros, totalMicros);
  const imageMicros = Math.min(held.allowance.imageMicros, left.imageMicros, totalMicros);
  const allowance = { modelMicros, imageMicros, totalMicros };
  if (!covers(allowance, spend.photoHold)) return null;
  return { ...held, id, allowance,
    earlierMicros: (held.earlierMicros ?? 0) + spend.settledMicros + (spend.unmatchedMicros ?? 0) + spend.unconfirmedMicros + clearedMicros(spend) };
}

/** The spend line of an allowance just opened, before the worker has a record of it. */
export function askSetOpenedSpend(assignment: AskSetEngineAssignment, context: AskSetEngineSpendContext): AskSetEngineSpend {
  const { id, allowance: { modelMicros, imageMicros, totalMicros } } = assignment;
  return askSetEngineSpend({ assignmentId: id, allowanceMicros: totalMicros, settledMicros: 0, heldMicros: 0, unconfirmedMicros: 0,
    remainingMicros: totalMicros, remainingModelMicros: modelMicros, remainingImageMicros: imageMicros, calls: [] }, context);
}
