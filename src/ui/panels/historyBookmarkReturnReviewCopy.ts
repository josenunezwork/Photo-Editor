export const HISTORY_BOOKMARK_RETURN_REVIEW_COPY = {
  title: 'Preview the return',
  launch: 'Preview the return',
  loading: 'Loading comparison…',
  failed: 'The preview could not load. Close it and choose Preview the return again.',
  close: 'Close',
} as const;

export function historyBookmarkReturnReviewLabel(name: string): string {
  return `Preview the return to “${name}”`;
}

/** Detached native settlement; missing outcomes deliberately omit the native History object. */
export type HistoryBookmarkReturnResult =
  | { readonly status: 'confirmed'; readonly name: string }
  | { readonly status: 'missing' }
  | { readonly status: 'refused' | 'unconfirmed'; readonly notice: string };
