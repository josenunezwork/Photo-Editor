import { shortenName } from '@/lib/shell/copyFormat';

export const TWO_UP_COPY = {
  name: 'Two Up',
  pane: (title: string) => `Two Up: preview of ${title}`,
  preview: 'Preview',
  previewTip: 'A small preview, updated each time you leave this document. Switch to it for full detail.',
  choose: 'Choose a document',
  switchTo: 'Switch',
  switchLabel: (title: string) => `Switch to ${title}`,
  switchTip: (title: string) => `Switch to “${shortenName(title, 32)}”`,
  close: 'Close Two Up',
  zoomOut: 'Zoom out preview',
  zoomIn: 'Zoom in preview',
  fit: 'Fit',
  fitLabel: 'Fit preview',
  actualSizeLabel: '100% preview size',
  sync: 'Sync zoom and pan',
  missing: 'No preview yet',
  missingHint: 'Switch to this document once to make one.',
  resize: 'Drag to resize. Double-click for equal halves. Arrow keys adjust width.',
  resizeLabel: 'Resize Two Up',
} as const;
