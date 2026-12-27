import type { PromptDownloadProgress, PromptUnavailableReason } from './promptSegmentationProtocol';

/** Asked one at a time; each is answered by its own kind, or by `failed`. */
export type LargeFillRequest =
  /** Whether this computer can run it in a time somebody waits for. Downloads nothing. */
  | { readonly kind: 'look' }
  /** Makes it ready, and downloads it first where `mayDownload` says that the person's yes is on record. */
  | { readonly kind: 'open'; readonly mayDownload: boolean }
  | { readonly kind: 'fill'; readonly view: Uint8ClampedArray<ArrayBuffer> };

export type LargeFillReply =
  | { readonly kind: 'look'; readonly runs: boolean }
  | { readonly kind: 'progress'; readonly progress: PromptDownloadProgress }
  | { readonly kind: 'open' }
  | { readonly kind: 'fill'; readonly picture: Uint8ClampedArray<ArrayBuffer> }
  /** `graphics`: the card cannot, or was taken away. */
  | { readonly kind: 'failed'; readonly reason: PromptUnavailableReason | 'graphics' };
