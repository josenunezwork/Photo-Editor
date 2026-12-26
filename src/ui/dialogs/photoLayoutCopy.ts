import { countNoun } from '@/lib/shell/copyFormat';
import { MENU_ROW_NAMES } from '@/ui/layout/menuBar/photoFrameCopy';

/** Words of File ▸ New Collage from Photos and Layer ▸ Change Photo Layout. */
export const PHOTO_LAYOUT_COPY = {
  newTitle: MENU_ROW_NAMES.newFromPhotos,
  changeTitle: MENU_ROW_NAMES.changeLayout,
  create: 'Create',
  creating: 'Creating…',
  apply: 'Apply',
  layout: 'Layout',
  size: 'Shape',
  turn: 'Turn',
  gap: 'Gap',
  line: 'Line',
  margin: 'Margin',
  corners: 'Corners',
  background: 'Background',
  color: 'Color',
  none: 'None',
  open: 'Open photos',
  choose: 'Choose Photos…',
  addMore: 'Add Photos…',
  drop: 'Drop photos here, or choose them',
  arrange: 'Drag a photo to frame or swap it',
  frameOne: 'Drag to frame it, or add more photos',
  remove: (name: string) => `Take out ${name}`,
  photo: (index: number, name: string) => `Photo ${index.toString()}, ${name}. Drag it onto another photo, or use the arrow keys, to swap them. Drag inside it, or hold Option with the arrow keys, to show another part.`,
  emptyFrame: (index: number) => `Frame ${index.toString()} is empty. Choose photos.`,
  tooMany: (extra: number) => `${countNoun(extra, 'photo')} more than this layout holds. ${extra === 1 ? 'It stays' : 'They stay'} out.`,
  tooFew: 'This layout has fewer frames than there are photos',
  preview: 'Layout preview',
  pixels: 'px',
} as const;
