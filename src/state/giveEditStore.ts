import { create } from 'zustand';

import type { AdjustmentNode } from '@/model/AdjustmentNode';

import type { CopiedAdjustments } from './adjustmentClipboardStore';

/** Where a project's last given edit is kept. Here, so the app shell can see whether there is one without loading the reader. */
export const GIVEN_EDITS_KEY = 'gimpshop.givenEdits';

/** What Give This Edit opens for: one photo's edit and the project whose other photos may get it. */
export interface GiveEditRequest {
  readonly projectId: string;
  /** The project photo the edit was made on; it is not in the list. */
  readonly fromPhotoId: string;
  readonly copied: CopiedAdjustments;
  /** Ticks these photos alone; without it every photo that is not rejected is ticked. */
  readonly photoIds?: readonly string[];
}

/** What In All Photos opens for: a thing marked in one photo of a project, to be found in its other photos. */
export interface AllPhotosRequest {
  readonly projectId: string;
  readonly photoId: string;
  /** The marked photo as the finder reads it, at most 1024 pixels long. */
  readonly frame: { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
  /** The mark, 0 to 1 for each pixel of the photo. */
  readonly mark: { readonly width: number; readonly height: number; readonly mask: Float32Array };
  /** Lent by Ask, which the project's code lies below and cannot reach for itself. */
  readonly ask: {
    /** A square of cells (0 or 1) as the path of its outline in a picture of `width` by `height`. */
    readonly outlinePath: (cells: Float32Array, side: number, width: number, height: number) => string;
    /** Its change to a `#rrggbb` for what is marked, and how much of each pixel that takes; null for a finish it cannot change. The bytes are gone after it. */
    readonly recolor: (color: string, photo: { readonly width: number; readonly height: number; readonly data: Uint8Array }, mark: Uint8Array, signal: AbortSignal)
      => Promise<{ readonly node: AdjustmentNode; readonly coverage: Uint8Array } | null>;
    /** As much blur as it gives a photo of this size when somebody asks for blur in a word. */
    readonly blur: (photo: { readonly width: number; readonly height: number }) => Promise<AdjustmentNode | null>;
    /** Takes the mark off the photo. */
    readonly clearMark: () => void;
  };
}

interface GiveEditState {
  readonly request: GiveEditRequest | null;
  readonly allPhotos: AllPhotosRequest | null;
  /** Where an open photo stands in its project; null when it is in none, or alone there. Set like `offerFor`. */
  readonly placeOf: (documentId: string) => { readonly projectId: string; readonly photoId: string; readonly others: number } | null;
  /**
   * How to give this edit to the other photos of its project: null when the photo is in no project, or alone there.
   * The seat in the app shell sets it, because a panel or a dialog of the editor does not know the projects.
   */
  readonly offerFor: (documentId: string, copied: CopiedAdjustments) => { readonly photos: number; readonly open: () => void } | null;
}

export const useGiveEditStore = create<GiveEditState>(() => ({ request: null, allPhotos: null, placeOf: () => null, offerFor: () => null }));

export function requestGiveEdit(request: GiveEditRequest): void {
  useGiveEditStore.setState({ request });
}

export function closeGiveEdit(): void {
  useGiveEditStore.setState({ request: null });
}

export function closeAllPhotos(): void {
  useGiveEditStore.setState({ allPhotos: null });
}
