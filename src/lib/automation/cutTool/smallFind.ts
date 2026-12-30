/** A finder that takes the photo already in its own small size and gives its small mask. Whoever holds the photo makes it small, so its pixels do not go to the page and back for each look. */
import type { SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';

/** `input` as `preprocessForSalientObject` makes it. Null: it cannot, and the finder that takes the photo itself is asked. */
export type SmallFind = (input: Float32Array, signal: AbortSignal) => Promise<SalientObjectProbability | null>;
export interface HasSmallFind { readonly small?: SmallFind }
/** Another way to the same finder, with its small one kept. `before` runs ahead of either. */
export function asFinder<T extends (...asked: never[]) => Promise<unknown>>(find: T, { small }: HasSmallFind, before: () => Promise<void> = () => Promise.resolve()): T & HasSmallFind {
  return small ? Object.assign(find, { small: (async (input, signal) => { await before(); return small(input, signal); }) satisfies SmallFind }) : find;
}
