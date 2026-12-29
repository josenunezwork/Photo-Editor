import { useSyncExternalStore } from 'react';
import { firstTexts, storedRows, textRow } from '@/lib/platform/storedList';

/** Ids of the looks a person starred, on this device only. A look that no longer exists is simply never listed. */
export const FAVORITE_LOOKS_STORAGE_KEY = 'gimpshop:favoriteLooks';
const favorites = storedRows({ key: FAVORITE_LOOKS_STORAGE_KEY, row: textRow, tidy: firstTexts(Infinity) });

const NONE: ReadonlySet<string> = new Set();
let shown: { readonly ids: readonly string[]; readonly set: ReadonlySet<string> } = { ids: [], set: NONE };

export function favoriteLookIds(): ReadonlySet<string> {
  const ids = favorites.read();
  if (shown.ids !== ids) shown = { ids, set: new Set(ids) };
  return shown.set;
}

export function setFavoriteLook(id: string, favorite: boolean): void {
  if (favoriteLookIds().has(id) === favorite) return;
  favorites.change(ids => favorite ? [...ids, id] : ids.filter(entry => entry !== id));
}

export function useFavoriteLookIds(): ReadonlySet<string> {
  return useSyncExternalStore(favorites.subscribe, favoriteLookIds, () => NONE);
}
