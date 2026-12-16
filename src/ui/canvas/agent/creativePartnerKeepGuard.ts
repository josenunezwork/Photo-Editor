import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import type { HistoryState } from '@/state/history';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

type EditorState = ReturnType<typeof useEditorStore.getState>;

export interface CreativePartnerKeepGuardV1 {
  /** The photo, its History and its stored pixels are still the ones the draft was made from. Ask before the first write. */
  readonly current: () => boolean;
  /** Publishes only onto that same photo. The new document is built from the old one, so an edit made meanwhile would be lost. */
  readonly publish: <T>(commit: (state: EditorState) => T) => T;
}

/**
 * The one check every destructive Ask Keep writes through. `publish` leaves the stored pixels out: by then the Keep
 * itself has replaced them, and nothing yields between `current` and it.
 */
export function createCreativePartnerKeepGuardV1(input: Readonly<{
  document: Document; history: HistoryState; bridge: LayerResourceBridge; renderer: Compositor;
  /** The adapter's own check, which also compares the stored pixels and masks. */
  sourceCurrent: () => boolean;
}>): CreativePartnerKeepGuardV1 {
  const same = (state: EditorState) => state.document === input.document && state.history === input.history
    && state.resourceBridge === input.bridge && !input.renderer.isContextLost();
  return Object.freeze({
    current: () => same(useEditorStore.getState()) && input.sourceCurrent(),
    publish: <T>(commit: (state: EditorState) => T): T => {
      const state = useEditorStore.getState();
      if (!same(state)) throw new Error('The photo changed while it was being kept.');
      return commit(state);
    },
  });
}
