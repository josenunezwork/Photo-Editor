/**
 * The check strip's keys. They act only while focus is inside the strip, so the grid's own keys and Review's J/K
 * are never taken from them. One key settles one photo.
 */
export type CatalogueCheckKeyAction = 'original' | 'left-out' | 'ask' | 'next' | 'previous' | 'undo' | 'close';

export const CATALOGUE_CHECK_KEYS: Readonly<Record<CatalogueCheckKeyAction, readonly string[]>> = {
  original: ['o'],
  'left-out': ['l'],
  ask: ['a'],
  next: ['arrowright', 'j'],
  previous: ['arrowleft', 'k'],
  undo: ['u'],
  close: ['escape'],
};

const BY_KEY = new Map(Object.entries(CATALOGUE_CHECK_KEYS).flatMap(([action, keys]) =>
  keys.map(key => [key, action as CatalogueCheckKeyAction] as const)));

/** A key with a modifier belongs to the browser or the app, and typing in a field is typing. */
export function catalogueCheckKeyAction(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'> & { readonly target: EventTarget | null }): CatalogueCheckKeyAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'))) return null;
  return BY_KEY.get(event.key.toLowerCase()) ?? null;
}
