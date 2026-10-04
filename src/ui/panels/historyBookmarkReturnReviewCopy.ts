export const HISTORY_BOOKMARK_RETURN_REVIEW_COPY = {
  title: 'Review Named Return',
  launch: 'Review Return',
  loading: 'Loading the return review…',
  failed: 'The return review could not load. Close it and choose Review Return to try again.',
  close: 'Close Return Review',
} as const;

export function historyBookmarkReturnReviewLabel(name: string): string {
  return `Review return to “${name}”`;
}

/** Detached native settlement; missing outcomes deliberately omit the native History object. */
export type HistoryBookmarkReturnResult =
  | { readonly status: 'confirmed'; readonly name: string }
  | { readonly status: 'missing' }
  | { readonly status: 'refused' | 'unconfirmed'; readonly notice: string };
