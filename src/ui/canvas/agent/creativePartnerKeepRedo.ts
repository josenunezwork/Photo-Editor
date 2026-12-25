import { outOfGraphicsMemory } from '@/engine/gl/wholeTexture';
import { copyForRedo, redoFromCopy } from '@/ui/canvas/hooks/useDrawableTarget';

/**
 * The copies of a Keep that rewrites the photo layer. When the graphics card has no room for the one Redo needs, the
 * Keep stands and only its Redo is lost, as after an edit by hand; Undo's copy is still required.
 */
export function keepCopiesV1(finalId: string, copy: (sourceId: string, targetId: string) => boolean) {
  let hasRedoCopy = false;
  return {
    copyLayer: (sourceId: string, targetId: string): boolean => {
      if (targetId !== finalId) return copy(sourceId, targetId);
      hasRedoCopy = copyForRedo(() => { if (!copy(sourceId, targetId)) throw outOfGraphicsMemory(); });
      return true;
    },
    /** `redo`, or a step that says why there is none. Wrap the whole step, so that nothing moves before it says so. */
    redo: (redo: () => void): (() => void) => redoFromCopy(() => { if (!hasRedoCopy) throw outOfGraphicsMemory(); }, redo),
  };
}
