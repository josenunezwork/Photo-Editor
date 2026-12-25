import type { Document } from '@/model/Document';
import { NO_MASK_GRAYS, type MaskGrays } from './workspaceSlice';

type QuickMaskChange = Partial<QuickMaskSliceState> & { maskForegroundWhite?: boolean; maskGrays?: MaskGrays };

type SetState<State> = (
  partial: QuickMaskChange | ((state: State) => QuickMaskChange),
) => void;

export type ToggleQuickMaskResult = 'entered' | 'exited' | 'no-document';

export interface QuickMaskSliceState {
  document: Document | null;
  quickMaskActive: boolean;
}

export interface QuickMaskSlice {
  /**
   * True while GIMP-style Quick Mask is on: the committed selection renders as
   * a translucent red overlay (tinting the UNSELECTED area) and brush, pencil,
   * and eraser strokes edit the selection mask instead of any layer. The flag
   * is a per-document, in-memory view/routing mode, captured and restored with
   * its tab's session. Entering and leaving performs no conversion (the selection
   * already IS the raster mask), pushes no history entry, and is never persisted
   * to a project file or recovery snapshot. New documents start with it off.
   */
  quickMaskActive: boolean;
  toggleQuickMask(): ToggleQuickMaskResult;
}

export interface QuickMaskSlicePorts<State extends QuickMaskSliceState> {
  set: SetState<State>;
  get: () => State;
  /**
   * The store's document-mutation isolation assert (the same one
   * `setActiveEditTarget` calls): while an automation variant owns the active
   * document, a human toggling the paint-routing mode must fail loudly instead
   * of silently re-aiming the automation session's brushes.
   */
  assertDocumentMutationAllowed: () => void;
}

export function createQuickMaskSlice<State extends QuickMaskSliceState>(
  ports: QuickMaskSlicePorts<State>,
): QuickMaskSlice {
  return {
    quickMaskActive: false,
    toggleQuickMask: () => {
      ports.assertDocumentMutationAllowed();

      const state = ports.get();

      if (!state.document) {
        return 'no-document';
      }

      const next = !state.quickMaskActive;
      // White selects, so a first stroke adds to the selection; a layer mask painted afterwards starts on black, as ever.
      ports.set({ quickMaskActive: next, maskForegroundWhite: next, maskGrays: NO_MASK_GRAYS });
      return next ? 'entered' : 'exited';
    },
  };
}
