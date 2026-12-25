import type { CutoutDoubt } from '@/tools/paint/cutoutMend';

export const CUTOUT_MEND_COPY = {
  title: 'Mend Cut-Out',
  photo: 'Cut-out on the photo. Click a product to keep or drop it, or paint with the brush. Enter keeps it, Escape closes.',
  ways: 'How to mend',
  click: 'Choose Parts',
  clickTooltip: 'Choose Parts (V)',
  clickDetail: 'Click a product to keep it, or to drop it',
  add: 'Add',
  addTooltip: 'Add (B)',
  addDetail: 'Paint in what is missing',
  takeAway: 'Take Away',
  takeAwayTooltip: 'Take Away (E)',
  takeAwayDetail: 'Brush away what does not belong',
  size: 'Brush size',
  sizeTooltip: 'Brush size. [ and ] change it.',
  undo: 'Undo',
  redo: 'Redo',
  step: 'Cut-Out Mend',
  keepAll: 'Keep All Parts',
  cancel: 'Cancel',
  nothingKept: 'Nothing is kept yet. Click the product, or paint it in.',
  looking: 'Looking for the product there',
  notFound: 'Nothing stands out there. Paint it in with Add.',
} as const;

/** One line that says what the app doubts, and what to do about it on the photo. */
export function cutoutDoubtLine(doubt: CutoutDoubt): string {
  switch (doubt.kind) {
    case 'parts': return `${doubt.count.toLocaleString()} separate parts were found. Click the product you mean.`;
    case 'several': return 'More than one product was found. Click the one you mean.';
    case 'nothing': return 'No product was found. Click it, or paint it in.';
    case 'all': return 'Almost the whole photo is kept. Brush away the background.';
    case 'little': return 'Very little is kept. Paint in what is missing.';
    case 'edge': return 'The cut-out runs off the edge of the photo. Check that side.';
    case 'unsure': return 'This cut-out may be wrong. Check its edge.';
  }
}
