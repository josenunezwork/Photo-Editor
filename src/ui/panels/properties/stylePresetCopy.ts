export const STYLE_PRESET_COPY = {
  fxTitle: 'Save Layer Styles Preset', typeTitle: 'Save Type Style', name: 'Name',
  fxDescription: 'All of this layer’s styles, in their current order.',
  typeDescription: 'The text style to save. The words, position and per-word formatting are not included.',
  save: 'Save', retry: 'Retry Save', refresh: 'Refresh Capture', cancel: 'Cancel', done: 'Done',
  showFX: 'Show Saved FX', showType: 'Show Saved Type',
  stale: 'The source changed. Refresh Capture before saving.',
  admissionRefused: 'Finish the current adjustment or text edit before saving this preset.',
  captureUnavailable: 'The current settings could not be read. Try Refresh Capture.',
  refreshed: 'Capture refreshed. The name is kept.',
  uncertainRefresh: 'An earlier save may have gone through. Refreshing starts a new save.',
  refused: 'This preset was not saved.', uncertain: 'Could not confirm the save. Retry will not make a second copy.',
  showUnavailable: 'The saved preset is unavailable in the current list.',
  delete: 'Delete Preset', deleteFXTitle: 'Delete Layer Styles Preset', deleteTypeTitle: 'Delete Type Style',
  deleteUncertain: 'Could not confirm the delete. Check the list before trying again.',
  enabled: 'Enabled', disabled: 'Disabled', inherited: 'Inherited', yes: 'Yes', no: 'No',
  typeFields: { align: 'Alignment', bold: 'Bold', color: 'Color', fontFamily: 'Font stack', fontSize: 'Font size',
    fontWeight: 'Font weight', fontStretch: 'Font stretch', italic: 'Italic', letterSpacing: 'Letter spacing', lineHeight: 'Line height' },
} as const;
export const STYLE_PRESET_REASON_COPY = {
  'storage-unavailable': 'Browser storage is unavailable. Try again.',
  'storage-write-failed': 'The browser would not save it. Try again.',
  'invalid-candidate': 'The captured settings are missing. Refresh Capture to try again.',
  'identity-conflict': 'Another preset already uses this ID. Refresh Capture to save it as new.',
  'publication-changed': 'The preset list changed while saving. It may already be saved.',
  'save-unconfirmed': 'Could not confirm the save. It may already be saved.',
  unavailable: 'This preset is no longer in the list. Nothing was confirmed deleted.',
} as const;
export function savedStylePresetText(label: string): string { return 'Saved “' + label + '” in browser storage.'; }
export function deleteStylePresetText(label: string): string { return 'Delete “' + label + '” from browser storage? Applied document settings stay.'; }
export function defaultStylePresetName(layerName: string, family: 'fx' | 'type'): string {
  return layerName.trim() ? layerName.trim() + (family === 'fx' ? ' FX' : ' Type') : family === 'fx' ? 'Layer FX' : 'Type Style';
}
export function stylePresetPosition(index: number): string { return 'FX ' + (index + 1).toString(); }
