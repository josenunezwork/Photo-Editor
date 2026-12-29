import { useSyncExternalStore } from 'react';

import { normalizeHexColor } from '@/lib/color/color';
import { storedEntries } from '@/lib/platform/storedList';

import { MAX_SAVED_COLORS } from './savedColors';

/** Beside the Palette's own list, whose saved format stays a plain list of colors. */
const SAVED_COLOR_NAMES_KEY = 'gimpshop.savedColorNames.v1';
export const MAX_COLOR_NAME_LENGTH = 40;
/** A removed color keeps its name for a while, so that Undo, or saving it again, brings the name back too. */
const MAX_NAMES = MAX_SAVED_COLORS * 4;

type SavedColorNames = Readonly<Record<string, string>>;

const names = storedEntries<string>({
  key: SAVED_COLOR_NAMES_KEY,
  entry: (name, color) => normalizeHexColor(color) === color && typeof name === 'string' && name.trim() ? name.trim().slice(0, MAX_COLOR_NAME_LENGTH) : null,
  tidy: entries => entries.slice(-MAX_NAMES),
});

export const savedColorNames: () => SavedColorNames = names.read;

/** An empty name takes the name away. Returns false when the browser refused to store it: it then lasts for this tab. */
export function nameSavedColor(color: string, name: string): boolean {
  const hex = normalizeHexColor(color);
  if (!hex) return false;
  const text = name.trim();
  return names.change(({ [hex]: _before, ...others }) => text ? { ...others, [hex]: text } : others).stored;
}

export function useSavedColorNames(): SavedColorNames {
  return useSyncExternalStore(names.subscribe, savedColorNames, savedColorNames);
}
