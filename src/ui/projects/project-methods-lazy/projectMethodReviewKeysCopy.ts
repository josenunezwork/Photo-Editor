import { REVIEW_INSPECTOR_SHORTCUT_HINTS, REVIEW_PHOTO_SHORTCUT_HINTS, type ShortcutHint } from '@/lib/shell/shortcutContexts';

const keyRows = (hints: readonly ShortcutHint[]): readonly (readonly [string, string])[] => hints.map(hint => [hint.shortcut, hint.action] as const);

export const PROJECT_METHOD_REVIEW_KEYS_COPY = {
  readyKeys: 'J and K move · Enter opens · H sets aside · X fixes',
  sheetLabel: 'Keyboard shortcuts',
  sheetTip: 'Keyboard shortcuts (?)',
  sheetPhotos: 'Photos',
  sheetPhotoKeys: keyRows(REVIEW_PHOTO_SHORTCUT_HINTS),
  sheetInspector: 'In the inspector',
  sheetInspectorKeys: keyRows(REVIEW_INSPECTOR_SHORTCUT_HINTS),
} as const satisfies Record<string, string | readonly (readonly [string, string])[]>;
