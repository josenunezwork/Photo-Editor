import { countNoun } from '@/lib/shell/copyFormat';

export const ASK_SET_COPY = {
  action: 'Apply to other photos…', title: 'Apply to Other Photos',
  description: 'Preview this look on each photo. Apply keeps it on the selected photos, with one Undo each. Everything stays on this device.',
  same: 'Same settings', sameMeaning: 'Use the same operations and values on every photo.',
  match: 'Match this photo', matchMeaning: 'Recalculate tone and neutral balance from each photo to approach the kept photo; keep the creative effects.',
  add: 'Add photos…', apply: 'Apply look', stop: 'Stop', close: 'Done',
  empty: 'Open or add another photo to try this look.', unavailable: 'Keep an on-device, whole-photo look first.',
  unsupported: 'This look uses a selected area. Apply a whole-photo look to use it on a set.',
  changed: 'The photo changed after its preview. Open this sheet again to review it.',
  missing: 'This photo is no longer open.', locked: 'Unlock the photo and clear its selection first.',
  previewFailed: 'This device could not preview the photo.', loadFailed: 'This device could not load the photo.', publicationFailed: 'The photo could not be changed safely.',
  capacity: 'The photo could not be opened. The open-photo or device memory limit may have been reached.',
  stopped: 'Stopped before applying this photo.', noChange: 'Its tone already matches; there is no change to apply.',
  recipeMeaning: 'Recipes keep the saved settings on the active layer; matching stays in this sheet. Command-line runs on this device can use the recipe ID.',
  recipeId: 'Recipe ID',
  recipe: 'Save as recipe', recipeName: 'Recipe name', recipeSaved: 'Recipe saved on this device.', recipeFailed: 'The recipe could not be saved on this device.',
  lookLabel: 'Look',
  preparing: 'Preparing previews…', ready: 'Ready to review',
  progress: (done: number, total: number, name?: string) => `${done} of ${total}${name ? `: ${name}` : ''}`,
  summary: (applied: number, skipped: number) => `${countNoun(applied, 'photo')} changed; ${countNoun(skipped, 'photo')} skipped.`,
};
