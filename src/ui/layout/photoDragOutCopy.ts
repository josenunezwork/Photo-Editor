export const PHOTO_DRAG_OUT_COPY = {
  button: 'Export',
  label:'Export this photo, or drag its picture out to a folder or an email',
  title: 'Drag your photo out',
  where: 'To the desktop, a folder or an email',
  click: 'Click for Export',
  making: 'Getting the file ready…',
  early: 'The file is being made. Drag the picture again in a moment.',
  ready: (format: string, size: string, bytes: string): string => [format, size, bytes].join(', '),
} as const;
