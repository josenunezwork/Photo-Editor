const specks = (count: number) => (count === 1 ? '1 speck' : `${count.toLocaleString('en-US')} specks`);

export const FIND_SPECKS_COPY = {
  title: 'Find Specks',
  history: 'Clean specks',
  looking: 'Looking for specks…',
  cleaning: 'Cleaning…',
  found: specks,
  leftOut: (count: number) => `${count.toLocaleString('en-US')} left out`,
  none: (selected: boolean) => (selected ? 'No specks found in the selection' : 'No specks found'),
  busyAreas: (count: number) => (count === 1
    ? 'One area is full of marks, so it looks like texture, print or stitching and was left alone.'
    : `${count.toLocaleString('en-US')} areas are full of marks, so they look like texture, print or stitching and were left alone.`),
  slider: 'How many',
  few: 'Few',
  many: 'Many',
  sliderTooltip: 'Few takes only the plainest specks. Many takes faint ones too, and may be wrong more often.',
  clean: (count: number) => (count === 0 ? 'Clean Specks' : count === 1 ? 'Clean 1 Speck' : `Clean ${count.toLocaleString('en-US')} Specks`),
  cancel: 'Cancel',
  instructions: 'Specks found on the photo. Arrow keys go from one to the next, Delete leaves one out, Enter cleans the rest, Escape closes.',
  leave: 'Click to leave it out',
  take: 'Click to clean it too',
  at: (index: number, count: number, kept: boolean) => `Speck ${index.toString()} of ${count.toString()}, ${kept ? 'will be cleaned' : 'left out'}`,
  done: (count: number) => `Cleaned ${specks(count)}`,
  hidden: 'This layer is hidden. Show it to look for specks.',
  empty: 'This layer is empty. Select the photo’s layer to look for specks.',
  busy: 'Finish the current edit first, then look for specks.',
  unreadable: 'The photo could not be read. Try again.',
  failed: 'Looking for specks did not finish. Your photo is unchanged. Try again.',
  changed: 'The photo changed, so nothing was cleaned. Look for specks again.',
  notCleaned: 'The specks could not be cleaned. Your photo is unchanged. Try again.',
} as const;
