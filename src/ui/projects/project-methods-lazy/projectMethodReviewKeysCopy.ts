export const PROJECT_METHOD_REVIEW_KEYS_COPY = {
  readyKeys: 'J/K move · Enter inspects · H holds · X fixes',
  sheetLabel: 'Keyboard shortcuts',
  sheetTip: 'Keyboard shortcuts (?)',
  sheetPhotos: 'Photos',
  sheetPhotoKeys: [
    ['J / K', 'Next and previous photo'],
    ['Enter', 'Open the photo to inspect it'],
    ['H', 'Hold or release the photo'],
    ['X', 'Open the fix menu'],
    ['Space', 'Tick a photo that needs a check'],
  ],
  sheetInspector: 'In the inspector',
  sheetInspectorKeys: [
    ['Enter', 'Keep the photo'],
    ['F', 'Fit or actual size'],
    ['B', 'Switch between before and after'],
    ['S', 'Split view'],
    ['G', 'Guides'],
    ['A', 'Move on after Keep'],
    ['E', 'Open in the editor'],
  ],
} as const satisfies Record<string, string | readonly (readonly [string, string])[]>;
