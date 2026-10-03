import { countNoun } from '@/lib/shell/copyFormat';
import type { LookCaptureRow } from '@/lib/effect/lookPresetCapture';
import type { LookPresetWriteReason } from '@/state/slices/presetSlices';

export const SAVE_LOOK_COPY = {
  title: 'Save Look', name: 'Name', save: 'Save', retry: 'Retry Save', cancel: 'Cancel', done: 'Done',
  show: 'Show Saved Look', refresh: 'Refresh Capture', custom: 'Custom Look',
  description: 'Choose the portable effects to save in their current processing order. Saving does not change this layer.',
  stale: 'This source changed after capture. Refresh Capture to review its current effects.',
  admissionRefused: 'Finish or cancel the current adjustment, or resolve the current document operation, before saving or refreshing this capture.',
  refreshed: 'Captured the current effects and replaced the selection with all portable effects.',
  uncertainRefresh: 'The earlier save may already be in browser storage. Refresh Capture starts a new reviewed save.',
  empty: 'Choose at least one portable effect to save.',
  refused: 'The Look was not written to browser storage. Your reviewed capture is still available for Retry Save.',
  uncertain: 'The save result could not be confirmed. The Look may already be in browser storage. Retry Save uses the same Look identity.',
  showUnavailable: 'This saved Look is unavailable in the current list.',
  applyUnconfirmed: 'Look application was not confirmed. Review the effect stack before applying it again.',
  deleteTitle: 'Delete Custom Look', deleteAction: 'Delete Preset',
  deleteRefused: 'The Look was not deleted from browser storage. Try again or cancel.',
  deleteUncertain: 'The browser storage write completed, but deletion from the current list was not confirmed. Review the list before trying again.',
} as const;

export const LOOK_WRITE_REASON_COPY: Readonly<Record<LookPresetWriteReason, string>> = {
  'storage-unavailable': 'Browser storage is unavailable.',
  'storage-write-failed': 'The browser refused the storage write.',
  'invalid-candidate': 'This capture has no valid portable Look to save.',
  'identity-conflict': 'Another saved Look uses this identity with different contents.',
  'publication-changed': 'The list of saved Looks changed during publication.',
  'save-unconfirmed': 'The save operation ended without a confirmed result.',
};

export const LOOK_EXCLUSION_COPY: Readonly<Record<NonNullable<LookCaptureRow['exclusion']>, string>> = {
  lut: 'Excluded: this LUT depends on local binary data.',
  unsupported: 'Excluded: this operation is unavailable.',
  'unavailable-params': 'Excluded: portable parameters could not be captured.',
};

export function lookCapturePosition(index: number): string { return `Effect ${index + 1}`; }
export function defaultLookName(layerName: string): string { return layerName.trim() ? `${layerName.trim()} Look` : SAVE_LOOK_COPY.custom; }
export function lookCaptureState(enabled: boolean, strength: number): string {
  return `${enabled ? 'Enabled' : 'Disabled'} · ${Math.round(strength * 100)}% strength`;
}
export function lookChosenCount(count: number): string { return `${countNoun(count, 'effect')} selected`; }
export function savedLookText(label: string): string { return `Saved “${label}” in this browser’s storage.`; }
export function lookAppliedText(label: string, count: number): string {
  return `“${label}” applied. ${countNoun(count, 'editable adjustment node')} added as one undoable step.`;
}
export function lookUndoLabel(label: string): string { return `Apply “${label}”`; }
export function deleteLookText(label: string | undefined): string {
  return label ? `Delete “${label}” from this browser’s saved Looks?` : 'Delete this Look from this browser’s saved Looks?';
}
