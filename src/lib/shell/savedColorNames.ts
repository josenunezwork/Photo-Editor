import { useSyncExternalStore } from 'react';

import { normalizeHexColor } from '@/lib/color/color';

import { MAX_SAVED_COLORS } from './savedColors';

/** Beside the Palette's own list, whose saved format stays a plain list of colors. */
const SAVED_COLOR_NAMES_KEY = 'gimpshop.savedColorNames.v1';
export const MAX_COLOR_NAME_LENGTH = 40;
/** A removed color keeps its name for a while, so that Undo, or saving it again, brings the name back too. */
const MAX_NAMES = MAX_SAVED_COLORS * 4;

type SavedColorNames = Readonly<Record<string, string>>;

let names: SavedColorNames | null = null;
const listeners = new Set<() => void>();

function loadNames(): SavedColorNames {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(SAVED_COLOR_NAMES_KEY) ?? '{}') as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([color, name]) => {
      const hex = normalizeHexColor(color);
      return hex && typeof name === 'string' && name.trim() ? [[hex, name.trim().slice(0, MAX_COLOR_NAME_LENGTH)]] : [];
    }));
  } catch {
    return {};
  }
}

export function savedColorNames(): SavedColorNames {
  return names ??= loadNames();
}

/** An empty name takes the name away. Returns false when the browser refused to store it: it then lasts for this tab. */
export function nameSavedColor(color: string, name: string): boolean {
  const hex = normalizeHexColor(color);
  if (!hex) return false;
  const text = name.trim().slice(0, MAX_COLOR_NAME_LENGTH);
  // The names as stored now, with what another window named; those of this visit when nothing can be read.
  const stored = loadNames();
  const others = Object.entries(Object.keys(stored).length ? stored : savedColorNames()).filter(([entry]) => entry !== hex);
  names = Object.fromEntries(text ? [...others, [hex, text]].slice(-MAX_NAMES) : others);
  listeners.forEach((listener) => listener());
  try {
    window.localStorage.setItem(SAVED_COLOR_NAMES_KEY, JSON.stringify(names));
    return true;
  } catch {
    return false;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useSavedColorNames(): SavedColorNames {
  return useSyncExternalStore(subscribe, savedColorNames, savedColorNames);
}
