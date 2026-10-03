export const STYLE_PRESET_COPY = {
  fxTitle: 'Save Layer Styles Preset', typeTitle: 'Save Type Style', name: 'Name',
  fxDescription: 'Review the captured whole FX stack in its original order.',
  typeDescription: 'Review the captured typography. Text content, position and rich-text overrides are excluded.',
  save: 'Save', retry: 'Retry Save', refresh: 'Refresh Capture', cancel: 'Cancel', done: 'Done',
  showFX: 'Show Saved FX', showType: 'Show Saved Type',
  stale: 'The source changed. Refresh Capture before saving.',
  admissionRefused: 'Finish the active adjustment or retained text edit before capturing or saving this preset.',
  captureUnavailable: 'The current settings could not be captured. Keep this visit and try Refresh Capture.',
  refreshed: 'Capture refreshed. The name is retained.',
  uncertainRefresh: 'An earlier save is unconfirmed and may already exist. Refreshing starts a new candidate.',
  refused: 'This preset was not saved.', uncertain: 'Saving this preset is unconfirmed. Retry uses the same candidate.',
  showUnavailable: 'The saved preset is unavailable in the current list.',
  delete: 'Delete Preset', deleteFXTitle: 'Delete Layer Styles Preset', deleteTypeTitle: 'Delete Type Style',
  deleteUncertain: 'Deleting this preset is unconfirmed. Check the current list before trying again.',
  enabled: 'Enabled', disabled: 'Disabled', inherited: 'Inherited', yes: 'Yes', no: 'No',
  typeFields: { align: 'Alignment', bold: 'Bold', color: 'Color', fontFamily: 'Font stack', fontSize: 'Font size',
    fontWeight: 'Font weight', fontStretch: 'Font stretch', italic: 'Italic', letterSpacing: 'Letter spacing', lineHeight: 'Line height' },
} as const;
export const STYLE_PRESET_REASON_COPY = {
  'storage-unavailable': 'Browser storage is unavailable. Keep this visit and try again.',
  'storage-write-failed': 'Browser storage refused the write. Keep this visit and try again.',
  'invalid-candidate': 'The captured definition is unavailable. Refresh Capture to review current settings.',
  'identity-conflict': 'This candidate ID already holds different settings. Refresh Capture to reserve a new candidate.',
  'publication-changed': 'The preset list changed during publication. The write may already exist.',
  'save-unconfirmed': 'The save did not return a confirmed result. The write may already exist.',
  unavailable: 'This preset is no longer available. No deletion was confirmed.',
} as const;
export function savedStylePresetText(label: string): string { return 'Saved “' + label + '” in browser storage.'; }
export function deleteStylePresetText(label: string): string { return 'Delete “' + label + '” from browser storage? Applied document settings stay.'; }
export function defaultStylePresetName(layerName: string, family: 'fx' | 'type'): string {
  return layerName.trim() ? layerName.trim() + (family === 'fx' ? ' FX' : ' Type') : family === 'fx' ? 'Layer FX' : 'Type Style';
}
export function stylePresetPosition(index: number): string { return 'FX ' + (index + 1).toString(); }
