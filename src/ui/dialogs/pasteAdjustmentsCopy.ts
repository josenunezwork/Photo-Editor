import type { AdjustmentPart, AdjustmentsPasted } from '@/lib/effect/copiedAdjustments';
import { countNoun, shortenName } from '@/lib/shell/copyFormat';
import type { PhotoBoundReason } from '@/state/adjustmentClipboardStore';

export const PASTE_ADJUSTMENTS_COPY = {
  title: 'Paste Adjustments',
  parts: 'What to paste',
  photos: 'Photos',
  before: 'Before',
  after: 'After',
  openNow: 'On screen',
  noPicture: 'No preview',
  measuredHere: 'Measured again on this photo',
  measuredOnEach: 'Measured again on each photo',
  staysBehind: 'Crop, painting and masks stay with each photo.',
  selectAll: 'Select all',
  selectNone: 'Select none',
  others: (count: number): string => `Paste to ${countNoun(count, 'Other Open Photo')} Too…`,
  nothingChosen: 'Tick at least one kind of adjustment',
  noPhotos: 'Tick at least one photo',
  nothingToCopy: 'There are no adjustments on this photo to copy',
  nothingToCopyOnLayer: 'There are no adjustments on this layer to copy',
  putOnNeedsProject: 'Words and placed pictures go to the other photos of a project. Add this photo to one first',
  noProjectPhotos: 'Open another photo, or add this one to a project, first',
  undoAll: 'Undo All',
  undo: 'Undo',
  waitForTab: 'Wait until the photo has opened, then try again',
  notLoaded: 'Paste Adjustments did not load. Check your connection, then try again.',
  /** The name of the step in each photo's History. */
  step: 'Paste Adjustments',
} as const;

export const ADJUSTMENT_PART_LABEL: Record<AdjustmentPart, string> = {
  light: 'Light', color: 'Color', sharpness: 'Sharpness and noise', effects: 'Effects',
};

export function boundReasonText(reason: PhotoBoundReason, photoName: string): string {
  const photo = shortenName(photoName, 28);
  if (reason === 'measured') return `Measured on ${photo}`;
  if (reason === 'placed') return `Placed for ${photo}`;
  return `Changed only part of ${photo}; here it covers the whole photo`;
}

export type PasteRefusal = Extract<AdjustmentsPasted, { ok: false }>['reason'] | 'unfinished' | 'opening' | 'memory' | 'changed' | 'no-need' | 'unread';

export const PASTE_REFUSAL_TEXT: Record<PasteRefusal, string> = {
  'no-picture': 'Has no picture layer to adjust',
  group: 'A group cannot hold adjustments',
  already: 'Already has these adjustments',
  lut: 'Has no room for another LUT file',
  unfinished: 'Has a change that is not finished',
  opening: 'Is still opening at full size',
  memory: 'Needs more memory than this photo may use',
  changed: 'Changed while pasting',
  'no-need': 'Needs no correction',
  unread: 'Could not be measured. Try again, or untick what is measured',
};

export const pasteActionLabel = (photos: number, onlyThis: boolean): string =>
  (onlyThis ? 'Paste' : `Paste to ${countNoun(photos, 'Photo')}`);
export const PASTING_LABEL = 'Pasting…';

export const copiedText = (count: number): string => `Copied ${countNoun(count, 'adjustment')}`;
export const copiedOpenNextText = (count: number): string => `${copiedText(count)}. Open the photos that should get ${count === 1 ? 'it' : 'them'}, then paste`;
export const offerOthersLabel = (others: number): string => `Paste to ${countNoun(others, 'Other Photo')}…`;
export const giveToProjectLabel = (photos: number): string => `Give to ${countNoun(photos, 'Project Photo')}…`;
export const pastedText = (adjustments: number, photos: number, onlyThis: boolean): string => (onlyThis
  ? `Pasted ${countNoun(adjustments, 'adjustment')}` : `Pasted ${countNoun(adjustments, 'adjustment')} to ${countNoun(photos, 'photo')}`);
export const takenBackText = (undone: number, kept: number): string => {
  if (undone + kept === 0) return 'Already undone in each photo';
  const back = `Took the adjustments back from ${countNoun(undone, 'photo')}`;
  return kept === 0 ? back : `${undone === 0 ? 'Nothing was taken back' : back}. ${countNoun(kept, 'photo')} changed since; use Undo there.`;
};
