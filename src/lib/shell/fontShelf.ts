import { listJsonKeepingUnreadable, withRowsOfOtherWindows } from '@/lib/platform/storedList';

/** The fonts used last and the ones kept, as CSS font lists. They stay on this device. */
export interface FontShelf {
  readonly favorites: readonly string[];
  readonly recent: readonly string[];
}

const KEYS = { favorites: 'gimpshop.favoriteFonts.v1', recent: 'gimpshop.recentFonts.v1' } as const;
const LIMITS = { favorites: 60, recent: 5 } as const;

const listeners = new Set<() => void>();
let shelf: FontShelf | null = null;

/** The `localStorage` getter itself throws when site data is blocked, so it is read inside the try. */
function stored(name: keyof FontShelf): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KEYS[name]) ?? '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== ''))].slice(0, LIMITS[name]);
  } catch {
    return [];
  }
}

function keep(name: keyof FontShelf, values: readonly string[]): void {
  const seen = getFontShelf();
  shelf = { ...seen, [name]: values.slice(0, LIMITS[name]) };
  try {
    const raw = window.localStorage.getItem(KEYS[name]);
    const merged = withRowsOfOtherWindows(shelf[name], stored(name), seen[name], String).slice(0, LIMITS[name]);
    window.localStorage.setItem(KEYS[name], listJsonKeepingUnreadable(merged, raw, entry => typeof entry === 'string' ? entry : null));
    shelf = { ...shelf, [name]: merged };
  } catch {
    // Kept until the tab closes.
  }
  for (const listener of [...listeners]) listener();
}

export function getFontShelf(): FontShelf {
  shelf ??= { favorites: stored('favorites'), recent: stored('recent') };
  return shelf;
}

export function subscribeFontShelf(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function rememberFont(value: string): void {
  keep('recent', [value, ...getFontShelf().recent.filter((entry) => entry !== value)]);
}

export function toggleFavoriteFont(value: string): void {
  const { favorites } = getFontShelf();
  keep('favorites', favorites.includes(value) ? favorites.filter((entry) => entry !== value) : [value, ...favorites]);
}
