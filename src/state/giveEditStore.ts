import { create } from 'zustand';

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

interface GiveEditState {
  readonly request: GiveEditRequest | null;
  /**
   * How to give this edit to the other photos of its project: null when the photo is in no project, or alone there.
   * The seat in the app shell sets it, because a panel or a dialog of the editor does not know the projects.
   */
  readonly offerFor: (documentId: string, copied: CopiedAdjustments) => { readonly photos: number; readonly open: () => void } | null;
}

export const useGiveEditStore = create<GiveEditState>(() => ({ request: null, offerFor: () => null }));

export function requestGiveEdit(request: GiveEditRequest): void {
  useGiveEditStore.setState({ request });
}

export function closeGiveEdit(): void {
  useGiveEditStore.setState({ request: null });
}
