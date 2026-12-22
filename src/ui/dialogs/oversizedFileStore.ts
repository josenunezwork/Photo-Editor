import { create } from 'zustand';

import type { OversizedFileReview } from './oversizedFileCopy';

/** Undefined until the first use, so the dialog's code loads only then; null once closed. */
interface OversizedFileStore {
  readonly review: { readonly mode: 'ask' | 'details'; readonly facts: OversizedFileReview; readonly settle: (open: boolean) => void } | null | undefined;
}

export const useOversizedFileStore = create<OversizedFileStore>(() => ({ review: undefined }));

function show(mode: 'ask' | 'details', facts: OversizedFileReview): Promise<boolean> {
  // A second file answers the first question "no" rather than leaving its caller waiting for good.
  useOversizedFileStore.getState().review?.settle(false);
  return new Promise((resolve) => {
    const review = {
      mode,
      facts,
      settle: (open: boolean) => {
        if (useOversizedFileStore.getState().review === review) useOversizedFileStore.setState({ review: null });
        resolve(open);
      },
    };
    useOversizedFileStore.setState({ review });
  });
}

/** Shows what a copy of the file would hold. Resolves true when the person asks for the copy. */
export const askToOpenOversizedCopy = (facts: OversizedFileReview): Promise<boolean> => show('ask', facts);

/** The same list again, after the copy has opened. */
export const showOversizedCopyDetails = (facts: OversizedFileReview): void => void show('details', facts);

export const closeOversizedFileReview = (): void => useOversizedFileStore.getState().review?.settle(false);
