export const HISTORY_BOOKMARK_RETURN_REVIEW_COPY = {
  title: 'Compare before returning',
  launch: 'Compare before returning',
  loading: 'Loading comparison…',
  failed: 'The comparison could not load. Close it and choose Compare before returning to try again.',
  close: 'Close comparison',
} as const;

export function historyBookmarkReturnReviewLabel(name: string): string {
  return `Compare before returning to “${name}”`;
}

/** Detached native settlement; missing outcomes deliberately omit the native History object. */
export type HistoryBookmarkReturnResult =
  | { readonly status: 'confirmed'; readonly name: string }
  | { readonly status: 'missing' }
  /** `loading`: not there yet only because the step is loading from disk; the jump finishes by itself, so no notice. */
  | { readonly status: 'refused' | 'unconfirmed'; readonly notice: string; readonly loading?: true };
