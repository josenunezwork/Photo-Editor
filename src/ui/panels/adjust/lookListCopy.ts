/** Words for the Looks list in Adjust: trying, finding and applying a look on the open photo. */
export const LOOK_LIST_COPY = {
  strength: 'Strength',
  strengthLabel: 'Look strength',
  notOnGroups: 'Looks go on a photo or adjustment layer. Select one to use them.',
  update: 'Update with This Photo',
  updateScopeNote: 'Photos already done stay as they are; next ones get this look.',
  updateUndo: 'Undo',
  updateFailed: 'The look was not updated.',
  updateUndoFailed: 'The earlier look was not restored.',
  updateUndoSuperseded: 'This look changed again, so the earlier version was not restored.',
  rename: 'Rename…',
  duplicate: 'Duplicate',
  delete: 'Delete…',
  nameNeeded: 'Type a name.',
  renameFailed: 'The name was not changed.',
  duplicateFailed: 'The copy was not saved.',
} as const;

export const LOOK_GROUP_LABEL = { favorites: 'Favorites', saved: 'Saved', 'built-in': 'Built-in' } as const;

export function lookFavoriteMenuLabel(favorite: boolean): string {
  return favorite ? 'Remove from Favorites' : 'Add to Favorites';
}

export function lookMoreLabel(label: string): string { return `More for “${label}”`; }
export function lookRenameLabel(label: string): string { return `New name for “${label}”`; }
export function lookRenamedText(label: string): string { return `Renamed to “${label}”.`; }
export function lookUpdatedText(label: string): string { return `Updated “${label}”.`; }
export function lookUpdatedToastText(label: string): string {
  return `Updated “${label}”. Photos already done stay as they are; next ones get the new look.`;
}
export function lookUpdateUndoneText(label: string): string { return `Restored “${label}”.`; }
export function lookEffectsLabel(look: { readonly label: string; readonly open: boolean } | null): string {
  return look ? `${look.open ? 'Hide' : 'Show'} the effects in “${look.label}”` : '';
}
export function lookCopyName(label: string): string { return `${label} Copy`; }
export function lookDeletedText(label: string): string { return `“${label}” deleted.`; }
