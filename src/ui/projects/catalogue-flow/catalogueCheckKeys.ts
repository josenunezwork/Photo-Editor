/**
 * The check strip's keys. They act only while focus is inside the strip, so the grid's own keys and Review's J/K
 * are never taken from them. One key settles one photo; Shift with the same letter settles every open photo held for
 * the same reason.
 */
type CatalogueCheckPlainAction = 'original' | 'left-out' | 'ask' | 'next' | 'previous' | 'undo' | 'close';
export type CatalogueCheckGroupAction = 'original-group' | 'left-out-group';
export type CatalogueCheckKeyAction = CatalogueCheckPlainAction | CatalogueCheckGroupAction;

export const CATALOGUE_CHECK_KEYS: Readonly<Record<CatalogueCheckPlainAction, readonly string[]>> = {
  original: ['o'],
  'left-out': ['l'],
  ask: ['a'],
  next: ['arrowright', 'j'],
  previous: ['arrowleft', 'k'],
  undo: ['u'],
  close: ['escape'],
};

/** Shift plus exactly these letters; every other modified key still belongs to the browser or the app. */
export const CATALOGUE_CHECK_SHIFT_KEYS: Readonly<Record<CatalogueCheckGroupAction, string>> = {
  'original-group': 'o',
  'left-out-group': 'l',
};

const BY_SHIFT_KEY = new Map(Object.entries(CATALOGUE_CHECK_SHIFT_KEYS).map(([action, key]) => [key, action as CatalogueCheckGroupAction] as const));
const BY_KEY = new Map(Object.entries(CATALOGUE_CHECK_KEYS).flatMap(([action, keys]) =>
  keys.map(key => [key, action as CatalogueCheckKeyAction] as const)));

/** A key with a modifier belongs to the browser or the app, and typing in a field is typing. */
export function catalogueCheckKeyAction(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'> & { readonly target: EventTarget | null }): CatalogueCheckKeyAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'))) return null;
  const key = event.key.toLowerCase();
  return event.shiftKey ? BY_SHIFT_KEY.get(key) ?? null : BY_KEY.get(key) ?? null;
}
