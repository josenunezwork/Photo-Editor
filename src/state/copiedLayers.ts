import type { KeptCopy } from '@/lib/clipboard/clipboardImageWrite';
import type { Document } from '@/model/Document';

/**
 * The layers chosen when a picture went to the clipboard. The clipboard itself only carries the picture, which other
 * apps get; a paste in this app brings the layers for as long as that picture is still the one on the clipboard.
 */
export interface CopiedLayers {
  /** Holds the layers as they were copied, under ids whose pixels are kept until `release`, or the photo they are in. */
  readonly source: Document;
  readonly rootIds: readonly string[];
  /** The photo they were copied from, and the ids they have there. */
  readonly documentId: string;
  readonly originalIds: readonly string[];
  /** Those clipped to a layer that was not copied too: they stay clipped only beside the ones they were copied from. */
  readonly looseIds: ReadonlySet<string>;
  readonly picture: Blob;
  readonly release: () => void;
}

let copied: CopiedLayers | null = null;

export function lastCopiedLayers(): CopiedLayers | null {
  return copied;
}

/** Puts them up for Paste once the clipboard has their picture, and lets go of them with the next copy. */
export function keptForPaste(layers: CopiedLayers): KeptCopy {
  return {
    taken: () => { copied = layers; },
    dropped: () => {
      if (copied === layers) copied = null;
      layers.release();
    },
  };
}
