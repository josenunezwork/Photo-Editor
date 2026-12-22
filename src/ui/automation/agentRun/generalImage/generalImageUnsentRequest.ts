import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';

/**
 * What a Send card held when it closed unsent, so Ask Again can show it again. Held in memory for this page only, and
 * only what the person wrote or attached: sharing, limits, the image service and each image's tick for it are never
 * kept, so the card that opens again asks for every one of them as a new card does.
 */
export interface GeneralImageUnsentRequest {
  /** The words in the card when it closed. */
  readonly goal: string;
  /** The words of the turn in Ask's thread. A run with other words is not that turn's, so nothing is noted on it. */
  readonly askedGoal: string;
  readonly references: readonly GeneralImageAsset[];
  /** The image added in Ask's box; null when it could not be read, undefined when there was none. */
  readonly askImage: GeneralImageAsset | null | undefined;
}
