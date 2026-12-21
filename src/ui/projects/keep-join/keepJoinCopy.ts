/** The lines under a bulk Keep that say why some results are left out. They name how many wait, never a count of looks. */
export const KEEP_JOIN_COPY = {
  spotCheck: (count: number): string => (count === 1
    ? '1 waits for a spot check. Open it to keep it.'
    : `${count.toString()} wait for a spot check. Open each to keep it.`),
  engineOpenEach: 'Image engine results are kept one at a time.',
} as const;
