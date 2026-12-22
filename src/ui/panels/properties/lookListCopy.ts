/** Words for the Looks list in Adjust: trying, finding and applying a look on the open photo. */
export const LOOK_LIST_COPY = {
  strength: 'Strength',
  strengthLabel: 'Look strength',
} as const;

export const LOOK_GROUP_LABEL = { favorites: 'Favorites', saved: 'Saved', 'built-in': 'Built-in' } as const;

export function lookFavoriteLabel(label: string, favorite: boolean): string {
  return favorite ? `Remove “${label}” from Favorites` : `Add “${label}” to Favorites`;
}
