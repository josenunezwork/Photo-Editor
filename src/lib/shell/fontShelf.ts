import { firstTexts, storedRows } from '@/lib/platform/storedList';

/** The fonts used last and the ones kept, as CSS font lists. They stay on this device. */
export interface FontShelf {
  readonly favorites: readonly string[];
  readonly recent: readonly string[];
}

const KEYS = { favorites: 'gimpshop.favoriteFonts.v1', recent: 'gimpshop.recentFonts.v1' } as const;
/** Only the fonts used last give way; a kept font stays until the person takes it off. */
const LIMITS = { favorites: Infinity, recent: 5 } as const;
const row = (entry: unknown): string | null => typeof entry === 'string' && entry.trim() !== '' ? entry : null;
const favorites = storedRows({ key: KEYS.favorites, row, tidy: firstTexts(LIMITS.favorites) });
const recent = storedRows({ key: KEYS.recent, row, tidy: firstTexts(LIMITS.recent) });

let shelf: FontShelf = { favorites: [], recent: [] };

export function getFontShelf(): FontShelf {
  const now = { favorites: favorites.read(), recent: recent.read() };
  if (now.favorites !== shelf.favorites || now.recent !== shelf.recent) shelf = now;
  return shelf;
}

export function subscribeFontShelf(listener: () => void): () => void {
  const ends = [favorites.subscribe(listener), recent.subscribe(listener)];
  return () => { ends.forEach(end => end()); };
}

export function rememberFont(value: string): void {
  recent.change(fonts => [value, ...fonts.filter((entry) => entry !== value)]);
}

export function toggleFavoriteFont(value: string): void {
  const kept = favorites.read().includes(value);
  favorites.change(fonts => kept ? fonts.filter((entry) => entry !== value) : [value, ...fonts]);
}
