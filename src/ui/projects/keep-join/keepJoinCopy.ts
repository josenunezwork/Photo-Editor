const them = (count: number) => (count === 1 ? 'it' : 'each');

/** The lines under a bulk Keep that say why some results are left out, and what would let Keep take them. */
export const KEEP_JOIN_COPY = {
  /** `left` only when that many more clean spot checks of this run let Keep take them all. */
  spotCheck: (count: number, left?: number): string => (left === undefined
    ? `${count.toString()} made with a taught step. Open ${them(count)} to keep it.`
    : `${count.toString()} ${count === 1 ? 'waits' : 'wait'} for ${left.toString()} more clean spot ${left === 1 ? 'check' : 'checks'}, or open ${them(count)} to keep it.`),
  engineOpenEach: 'Image engine results are kept one at a time.',
} as const;
