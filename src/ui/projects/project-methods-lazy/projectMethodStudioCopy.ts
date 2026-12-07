export const PROJECT_METHOD_STUDIO_COPY = {
  title: 'Live preview',
  note: 'Made on this device as you change the settings. Nothing is saved or kept.',
  samples: 'Preview sample',
  updating: 'Updating preview…',
  waiting: 'The preview appears here.',
  before: 'Before',
  after: 'After',
  side: 'Show',
  unavailable: 'No preview for this sample. Try on samples shows the full check.',
  imageLabel: (title: string, side: string) => `${title} ${side} preview`,
} as const;
