import { countNoun } from '@/lib/shell/copyFormat';
import type { LookCaptureRow } from '@/lib/effect/lookPresetCapture';
import type { LookPresetWriteReason } from '@/state/slices/presetSlices';

export const SAVE_LOOK_COPY = {
  launch: 'Save Look…', title: 'Save Look', name: 'Name', save: 'Save', nameFirst: 'Name the look to save it.', retry: 'Retry Save', cancel: 'Cancel', done: 'Done',
  show: 'Show Saved Look', refresh: 'Refresh', custom: 'Custom Look',
  description: 'Choose the effects to save, in their current order. Saving does not change this layer.',
  stale: 'This layer changed. Refresh to see its current effects.',
  admissionRefused: 'Finish or cancel the current adjustment or document task before saving.',
  refreshed: 'Updated to the current effects, with all of them chosen.',
  uncertainRefresh: 'The earlier save may have gone through. Refresh starts a new save.',
  empty: 'Choose at least one effect to save.',
  refused: 'The look was not saved. Your choices are kept for Retry Save.',
  uncertain: 'Could not confirm the save. The look may already be saved; Retry Save will not make a second copy.',
  showUnavailable: 'This look is no longer in the list.',
  applyUnconfirmed: 'Could not confirm the look was applied. Check the effect stack before applying it again.',
  deleteTitle: 'Delete Custom Look', deleteAction: 'Delete Look',
  deleteRefused: 'The look was not deleted. Try again or cancel.',
  deleteUncertain: 'Could not confirm the look was deleted. Check the list before trying again.',
} as const;

export const LOOK_WRITE_REASON_COPY: Readonly<Record<LookPresetWriteReason, string>> = {
  'storage-unavailable': 'Browser storage is unavailable.',
  'storage-write-failed': 'The browser would not save it.',
  'invalid-candidate': 'Nothing in this capture can be saved.',
  'identity-conflict': 'This clashes with another saved look.',
  'publication-changed': 'The list of saved looks changed while saving.',
  'save-unconfirmed': 'Could not confirm the save.',
};

export const LOOK_EXCLUSION_COPY: Readonly<Record<NonNullable<LookCaptureRow['exclusion']>, string>> = {
  lut: 'Excluded: this LUT needs a file on this device.',
  unsupported: 'Excluded: this effect is unavailable.',
  'unavailable-params': 'Excluded: its settings could not be read.',
};

export function defaultLookName(layerName: string): string { return layerName.trim() ? `${layerName.trim()} Look` : SAVE_LOOK_COPY.custom; }
/** Only what differs from an effect that is on at full strength; empty otherwise. */
export function lookCaptureState(enabled: boolean, strength: number): string {
  const percent = Math.round(strength * 100);
  return [enabled ? '' : 'Off', percent === 100 ? '' : `${percent}% strength`].filter(Boolean).join(' · ');
}
export function lookChosenCount(count: number): string { return `${countNoun(count, 'effect')} selected`; }
export function savedLookText(label: string): string { return `Saved “${label}”.`; }
export function lookAppliedText(label: string, count: number): string {
  return `“${label}” applied. ${countNoun(count, 'effect')} added in one Undo step.`;
}
export function lookUndoLabel(label: string): string { return `Apply “${label}”`; }
export function deleteLookText(label: string | undefined): string {
  return label ? `Delete “${label}”? Photos you used it on stay as they are.` : 'Delete this look?';
}
