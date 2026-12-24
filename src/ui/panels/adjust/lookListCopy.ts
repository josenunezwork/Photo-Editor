/** Words for the Looks list in Adjust: trying, finding and applying a look on the open photo. */
export const LOOK_LIST_COPY = {
  strength: 'Strength',
  strengthLabel: 'Look strength',
  notOnGroups: 'Looks go on a photo or adjustment layer. Select one to use them.',
  rename: 'Rename…',
  duplicate: 'Duplicate',
  delete: 'Delete…',
  nameNeeded: 'Type a name.',
  renameFailed: 'The name was not changed.',
  duplicateFailed: 'The copy was not saved.',
} as const;

export const LOOK_GROUP_LABEL = { favorites: 'Favorites', saved: 'Saved', 'built-in': 'Built-in' } as const;

export function lookFavoriteLabel(label: string, favorite: boolean): string {
  return favorite ? `Remove “${label}” from Favorites` : `Add “${label}” to Favorites`;
}

export function lookFavoriteMenuLabel(favorite: boolean): string {
  return favorite ? 'Remove from Favorites' : 'Add to Favorites';
}

export function lookMoreLabel(label: string): string { return `More for “${label}”`; }
export function lookRenameLabel(label: string): string { return `New name for “${label}”`; }
export function lookRenamedText(label: string): string { return `Renamed to “${label}”.`; }
export function lookEffectsLabel(look: { readonly label: string; readonly open: boolean } | null): string {
  return look ? `${look.open ? 'Hide' : 'Show'} the effects in “${look.label}”` : '';
}
export function lookCopyName(label: string): string { return `${label} Copy`; }
export function lookDeletedText(label: string): string { return `“${label}” deleted.`; }
