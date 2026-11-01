import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageCohortSelectionState } from './cohortStoreTypes';
import type { GeneralImageCohortManifest, GeneralImageStoredCohortManifest } from './cohortTypes';
import type { GeneralImageCohortSelectionReservation } from './cohortSelectionTypes';
import { digestGeneralImageCohortSelectionDecision, digestGeneralImageCohortSelectionInput, digestGeneralImageCohortSelectionPolicy,
  digestGeneralImageCohortSelectionSheet, parseGeneralImageCohortSelectionReservation, parseGeneralImageCohortSelectionResult } from './cohortSelectionProtocol';

export function selectionRetainedMicros(selection: GeneralImageCohortSelectionState | undefined): number {
  return !selection || selection.status === 'pending' ? 0 : selection.status === 'selected' ? selection.receipt.retainedMicros : selection.reservation.retainedMicros;
}
export function selectionReservation(selection: Exclude<GeneralImageCohortSelectionState, { status: 'pending' }>): GeneralImageCohortSelectionReservation {
  return selection.status === 'selected' ? selection.receipt : selection.reservation;
}

function matchesReservation(manifest: GeneralImageStoredCohortManifest, manifestDigest: string, reservation: GeneralImageCohortSelectionReservation, allowUndispatchedZero: boolean): boolean {
  const policy = manifest.canarySelectionPolicy;
  return policy?.kind === 'representative' && reservation.cohortId === manifest.cohortId && reservation.manifestDigest === manifestDigest
    && reservation.sheetDigest === policy.sheetDigest && reservation.routingPolicyId === policy.routingPolicyId && reservation.model === policy.model
    && (reservation.reservedMicros === policy.modelCeilingMicros || allowUndispatchedZero && reservation.reservedMicros === 0);
}

/** Legacy first-photo records have no injected selection field or changed accounting bytes. */
export function parseStoredCohortSelection(value: unknown, manifest: GeneralImageStoredCohortManifest, manifestDigest: string): GeneralImageCohortSelectionState | null {
  const pending = readExactDataRecord(value, { required: ['status', 'revision'] });
  const validRevision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
  if (manifest.canarySelectionPolicy?.kind !== 'representative') return null;
  if (pending?.status === 'pending' && validRevision(pending.revision)) return Object.freeze({ status: 'pending', revision: pending.revision });
  const selecting = readExactDataRecord(value, { required: ['status', 'revision', 'reservation'] });
  const held = selecting ? parseGeneralImageCohortSelectionReservation(selecting.reservation) : null;
  if (selecting?.status === 'selecting' && validRevision(selecting.revision) && held && held.retainedMicros === held.reservedMicros
    && matchesReservation(manifest, manifestDigest, held, false)) return Object.freeze({ status: 'selecting', revision: selecting.revision, reservation: held });
  const result = readExactDataRecord(value, { required: ['status', 'revision'], optional: ['receipt', 'decision', 'reason', 'dispatch', 'reservation'] });
  if (!result || !validRevision(result.revision)) return null;
  const { revision, ...raw } = result;
  const parsed = parseGeneralImageCohortSelectionResult(raw, manifest.items.length);
  if (!parsed) return null;
  const reservation = parsed.status === 'selected' ? parsed.receipt : parsed.reservation;
  if (!matchesReservation(manifest, manifestDigest, reservation, parsed.status === 'blocked' && parsed.dispatch === 'not-dispatched')
    || parsed.status === 'selected' && parsed.receipt.chosenItemId !== manifest.items[parsed.receipt.chosenIndex]?.itemId) return null;
  return Object.freeze({ ...parsed, revision });
}

/** Only stored hashes are needed for history; the disclosed sheet bytes stay in the submitting runtime. */
export async function verifyStoredCohortSelection(manifest: GeneralImageStoredCohortManifest, selection: GeneralImageCohortSelectionState | undefined): Promise<boolean> {
  const policy = manifest.canarySelectionPolicy;
  if (policy?.kind !== 'representative') return selection === undefined;
  if (!selection) return false;
  if (await digestGeneralImageCohortSelectionSheet(policy.sheet) !== policy.sheetDigest) return false;
  if (selection.status === 'pending') return true;
  const reservation = selectionReservation(selection);
  if (reservation.selectionPolicyDigest !== await digestGeneralImageCohortSelectionPolicy(policy)
    || reservation.inputDigest !== await digestGeneralImageCohortSelectionInput(manifest as GeneralImageCohortManifest)) return false;
  return selection.status !== 'selected' || (selection.decision === null ? selection.receipt.decisionDigest === null
    : await digestGeneralImageCohortSelectionDecision(selection.decision) === selection.receipt.decisionDigest);
}

export function closeSelectingCohort(selection: GeneralImageCohortSelectionState | undefined, reason: 'stopped' | 'transport-uncertain'): GeneralImageCohortSelectionState | undefined {
  return selection?.status === 'selecting' ? Object.freeze({ status: 'blocked', revision: selection.revision + 1, reason,
    dispatch: 'unknown', reservation: selection.reservation }) : selection;
}
