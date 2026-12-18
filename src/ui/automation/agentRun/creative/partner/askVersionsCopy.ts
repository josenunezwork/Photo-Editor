/** Words of the versions strip above the result bar. Prices and consent lines are the caller's labels, never made here. */
export const ASK_VERSIONS_COPY = {
  group: 'Versions',
  original: 'Original',
  /** A tile's spoken name: its place in the strip, then the caller's label when it has one. */
  version: (place: string, label: string | undefined): string => (label ? `Version ${place}, ${label}` : `Version ${place}`),
  improving: 'still improving',
  arrived: 'new',
  more: (hidden: string): string => `+${hidden}`,
  showMore: (hidden: string): string => `Show ${hidden} more`,
} as const;
