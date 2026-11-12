/**
 * Compact, inert collection sample history. A local reservation remains a full
 * model and combined hold until an authoritative parent settlement replaces it;
 * Stop and renewed epochs cannot turn an unknown selection into unused budget.
 * The contact sheet and live receipt issuance stay outside storage. See ADR 0094.
 */
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { digestGeneralImageCollectionSampleSheet } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { collectionCount, collectionHash, collectionId } from './collectionGuards';
import { parseGeneralImageCollectionManifest, parseGeneralImageCollectionReceipt, verifyGeneralImageCollectionReceipt } from './collectionProtocol';
import { digestGeneralImageCollectionSelectionInput, digestGeneralImageCollectionSelectionPolicy,
  GENERAL_IMAGE_COLLECTION_SELECTION_METADATA_BYTES } from './collectionSelectionProtocol';
import type { GeneralImageCollectionBudgets, GeneralImageCollectionManifest, GeneralImageCollectionReceipt } from './collectionTypes';
import type { GeneralImageCollectionSelectionState } from './collectionSelectionTypes';

export const GENERAL_IMAGE_COLLECTION_SAMPLE_METADATA_BYTES = GENERAL_IMAGE_COLLECTION_SELECTION_METADATA_BYTES;
const metadataBudget = Object.freeze({ maxDepth: 12, maxNodes: 512, maxStringCodeUnits: 8192, maxUtf8Bytes: GENERAL_IMAGE_COLLECTION_SAMPLE_METADATA_BYTES });

export interface GeneralImageCollectionSelectionLocalReservation {
  readonly admissionId: string;
  readonly executionEpoch: number;
  readonly ledgerRevisionFloor: number;
  readonly reservedMicros: number;
  readonly selectionPolicyDigest: string;
  readonly sheetDigest: string;
  readonly inputDigest: string;
}

/** The parent's shared selection stores the proof once; this record stores only local lifecycle and accounting markers. */
export type GeneralImageCollectionStoredSelection =
  | Readonly<{ status: 'pending' }>
  | Readonly<{ status: 'reserved'; reservation: GeneralImageCollectionSelectionLocalReservation }>
  | Readonly<{ status: 'selected'; selectionId: string }>
  | Readonly<{ status: 'blocked'; reason: 'interrupted' | 'worker-blocked'; reservation: GeneralImageCollectionSelectionLocalReservation | null }>;

function parseReservation(value: unknown): GeneralImageCollectionSelectionLocalReservation | null {
  const v = readExactDataRecord(value, { required: ['admissionId', 'executionEpoch', 'ledgerRevisionFloor', 'reservedMicros', 'selectionPolicyDigest', 'sheetDigest', 'inputDigest'] });
  return v && collectionId(v.admissionId) && collectionCount(v.executionEpoch) && v.executionEpoch > 0
    && collectionCount(v.ledgerRevisionFloor) && v.ledgerRevisionFloor > 0 && collectionCount(v.reservedMicros) && v.reservedMicros > 0
    && collectionHash(v.selectionPolicyDigest) && collectionHash(v.sheetDigest) && collectionHash(v.inputDigest)
    ? Object.freeze({ admissionId: v.admissionId, executionEpoch: v.executionEpoch, ledgerRevisionFloor: v.ledgerRevisionFloor,
      reservedMicros: v.reservedMicros, selectionPolicyDigest: v.selectionPolicyDigest, sheetDigest: v.sheetDigest, inputDigest: v.inputDigest }) : null;
}

function reservationFor(selection: GeneralImageCollectionStoredSelection): GeneralImageCollectionSelectionLocalReservation | null {
  return selection.status === 'reserved' || selection.status === 'blocked' ? selection.reservation : null;
}

export function collectionSelectionMetadataBytes(selection: GeneralImageCollectionStoredSelection,
  parentSelection: GeneralImageCollectionSelectionState | undefined): number {
  return new TextEncoder().encode(canonicalStableJson({ selection, parentSelection: parentSelection ?? null }, metadataBudget)).byteLength;
}

/** Structural history validation never issues worker receipts or execution authority. */
export function parseStoredCollectionSelection(value: unknown, manifestValue: GeneralImageCollectionManifest,
  parentValue: GeneralImageCollectionReceipt | null): GeneralImageCollectionStoredSelection | null {
  try {
    const manifest = parseGeneralImageCollectionManifest(manifestValue);
    const parent = parentValue === null ? null : parseGeneralImageCollectionReceipt(parentValue);
    if (!manifest || manifest.canaryPolicy.kind !== 'sample-trial' || parentValue !== null && !parent
      || parent && parent.collectionId !== manifest.collectionId) return null;
    const policy = manifest.canaryPolicy;
    const parentSelection = parent?.selection;
    if (parent) {
      if (!parentSelection) return null;
      if (parentSelection.state === 'selected') {
        const receipt = parentSelection.settlement;
        if (receipt.collectionId !== manifest.collectionId || receipt.manifestDigest !== parent.manifestDigest || receipt.ledgerId !== parent.ledgerId
          || receipt.executionEpoch > parent.executionEpoch || receipt.executionEpoch === parent.executionEpoch && receipt.admissionId !== parent.admissionId
          || receipt.chosenMemberId !== policy.memberIds[receipt.chosenIndex] || parent.canaryMemberId !== receipt.chosenMemberId
          || receipt.routingPolicyId !== policy.routingPolicyId || receipt.model !== policy.model || receipt.reservedMicros !== policy.modelCeilingMicros
          || receipt.sheetDigest !== policy.sheetDigest || parent.retained.modelMicros < receipt.retainedMicros || parent.retained.totalMicros < receipt.retainedMicros) return null;
      } else {
        if (parent.canaryMemberId !== null || parent.continued || parent.authorizedMemberIds.length !== 0) return null;
        if (parentSelection.state === 'blocked') {
          const held = parentSelection.reservation;
          if (held.sheetDigest !== policy.sheetDigest || (held.reservedMicros !== policy.modelCeilingMicros
            && !(held.dispatch === 'not-dispatched' && held.reservedMicros === 0 && held.retainedMicros === 0))
            || parent.retained.modelMicros < held.retainedMicros || parent.retained.totalMicros < held.retainedMicros
            || held.modelReceipt && (held.modelReceipt.policyId !== policy.routingPolicyId || held.modelReceipt.model !== policy.model)) return null;
        }
      }
    }
    let result: GeneralImageCollectionStoredSelection;
    const marker = readExactDataRecord(value, { required: ['status'], optional: ['reservation', 'selectionId', 'reason'] });
    if (!marker) return null;
    if (marker.status === 'pending') {
      if (!readExactDataRecord(value, { required: ['status'] }) || parent && parentSelection?.state !== 'pending') return null;
      result = Object.freeze({ status: 'pending' });
    } else if (marker.status === 'reserved') {
      const v = readExactDataRecord(value, { required: ['status', 'reservation'] });
      const reservation = v ? parseReservation(v.reservation) : null;
      if (!reservation || !parent || parentSelection?.state !== 'pending' || reservation.admissionId !== parent.admissionId
        || reservation.executionEpoch !== parent.executionEpoch || reservation.ledgerRevisionFloor > parent.ledgerRevision) return null;
      result = Object.freeze({ status: 'reserved', reservation });
    } else if (marker.status === 'selected') {
      const v = readExactDataRecord(value, { required: ['status', 'selectionId'] });
      if (!v || !collectionId(v.selectionId) || !parent || parentSelection?.state !== 'selected') return null;
      if (parentSelection.settlement.selectionId !== v.selectionId) return null;
      result = Object.freeze({ status: 'selected', selectionId: v.selectionId });
    } else if (marker.status === 'blocked') {
      const v = readExactDataRecord(value, { required: ['status', 'reason', 'reservation'] });
      if (!v || v.reason !== 'interrupted' && v.reason !== 'worker-blocked') return null;
      const reservation = v.reservation === null ? null : parseReservation(v.reservation);
      if (v.reservation !== null && !reservation) return null;
      if (v.reason === 'worker-blocked') {
        if (reservation !== null || !parent || parentSelection?.state !== 'blocked') return null;
      } else if (reservation === null) {
        // readStoredCollectionHeader enforces local Stop; a pending worker receipt remains unchanged until acknowledgement.
        if (parent && parentSelection?.state !== 'pending' && !parent.stopped) return null;
      } else if (!parent || parentSelection?.state !== 'pending' || reservation.executionEpoch > parent.executionEpoch
        || reservation.executionEpoch === parent.executionEpoch && reservation.admissionId !== parent.admissionId
        || reservation.ledgerRevisionFloor > parent.ledgerRevision) return null;
      result = Object.freeze({ status: 'blocked', reason: v.reason, reservation });
    } else return null;
    const held = reservationFor(result);
    if (held && (held.reservedMicros !== policy.modelCeilingMicros || held.sheetDigest !== policy.sheetDigest)) return null;
    collectionSelectionMetadataBytes(result, parentSelection);
    return result;
  } catch { return null; }
}

export function validateStoredCollectionSelection(value: unknown, manifest: GeneralImageCollectionManifest,
  parent: GeneralImageCollectionReceipt | null): boolean {
  return parseStoredCollectionSelection(value, manifest, parent) !== null;
}

/** A newer epoch or stopped parent does not prove that an unacknowledged routine request was never sent. */
export function collectionSampleSelectionHold(selection: GeneralImageCollectionStoredSelection | undefined): GeneralImageCollectionBudgets {
  const held = selection ? reservationFor(selection) : null;
  const micros = held?.reservedMicros ?? 0;
  if (!collectionCount(micros)) throw new Error('Invalid collection selection hold.');
  return Object.freeze({ modelMicros: micros, imageMicros: 0, totalMicros: micros });
}

export function selectionMetadataHold(selection: GeneralImageCollectionStoredSelection | undefined): number {
  return selection && (selection.status === 'pending' || reservationFor(selection)) ? GENERAL_IMAGE_COLLECTION_SAMPLE_METADATA_BYTES : 0;
}

/** Hash verification supplements structural history checks without minting a live selection result. */
export async function verifyStoredCollectionSelection(manifestValue: GeneralImageCollectionManifest,
  selectionValue: GeneralImageCollectionStoredSelection | undefined, parentValue: GeneralImageCollectionReceipt | null): Promise<boolean> {
  const manifest = parseGeneralImageCollectionManifest(manifestValue);
  const parent = parentValue === null ? null : parseGeneralImageCollectionReceipt(parentValue);
  if (!manifest || parentValue !== null && !parent) return false;
  if (manifest.canaryPolicy.kind !== 'sample-trial') return selectionValue === undefined && parent?.selection === undefined;
  const selection = parseStoredCollectionSelection(selectionValue, manifest, parent);
  if (!selection) return false;
  if (await digestGeneralImageCollectionSampleSheet(manifest.canaryPolicy.sheet) !== manifest.canaryPolicy.sheetDigest) return false;
  if (parent && !await verifyGeneralImageCollectionReceipt(parent, manifest)) return false;
  const held = reservationFor(selection);
  return held === null || held.selectionPolicyDigest === await digestGeneralImageCollectionSelectionPolicy(manifest.canaryPolicy)
    && held.inputDigest === await digestGeneralImageCollectionSelectionInput(manifest);
}
