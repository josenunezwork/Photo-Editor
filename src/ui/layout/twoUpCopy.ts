import { shortenName } from '@/lib/shell/copyFormat';

export const TWO_UP_COPY = {
  name: 'Two Up',
  pane: (title: string) => `Two Up: ${title}. Click to edit it.`,
  choose: 'Choose a document',
  switchLabel: (title: string) => `Switch to ${title}`,
  switchTip: (title: string) => `Edit “${shortenName(title, 32)}”`,
  close: 'Close Two Up',
  zoomOut: 'Zoom out',
  zoomIn: 'Zoom in',
  fit: 'Fit',
  fitLabel: 'Fit this photo',
  actualSizeLabel: 'Show this photo at 100%',
  sync: 'Sync zoom and pan',
  syncTip: 'Same zoom and place in both photos. Shift-drag here moves only this one.',
  missing: 'No picture yet',
  missingHint: 'Switch to this document once to make one.',
  resize: 'Drag to resize. Double-click for equal halves. Arrow keys adjust width.',
  resizeLabel: 'Resize Two Up',
} as const;
