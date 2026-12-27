const counted = (one: string, many: string) => (count: number): string => (count === 1 ? `1 ${one}` : `${String(count)} ${many}`);

export const RESTORE_OLD_PHOTO_COPY = {
  title: 'Restore Old Photo',
  before: 'Before',
  after: 'After',
  divider: 'Before and after',
  looking: 'Looking for damage…',
  keeping: 'Adding the repairs…',
  noneNeeded: 'This photo needs no repair.',
  tryAnyway: 'You can still try:',
  keep: 'Keep',
  cancel: 'Cancel',
  close: 'Close',
  noPhoto: 'There is no photo here to restore.',
  unread: 'This photo could not be read.',
  busy: 'Finish the current edit first.',
  changed: 'The photo has changed. Open this window again.',
  failed: 'The repairs could not be added. The photo is as it was.',
  strength: (name: string) => `${name}, strength`,
  details: {
    angle: () => 'Laid straight, cropped to the print',
    dust: counted('speck', 'specks'),
    lines: counted('line', 'lines'),
    torn: (count: number) => (count === 1 ? 'Missing paper, filled from nearby' : `${String(count)} missing pieces, filled from nearby`),
    stains: counted('stain', 'stains'),
  } as Readonly<Partial<Record<string, (count: number) => string>>>,
  tornUnfilled: 'Missing paper, not enough nearby photo to fill',
} as const;
