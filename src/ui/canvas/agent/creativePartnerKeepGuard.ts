import type { useEditorStore } from '@/state/editorStore';

export type CreativePartnerEditorStateV1 = ReturnType<typeof useEditorStore.getState>;

export interface CreativePartnerKeepGuardV1 {
  /** The photo, its History and its stored pixels are still the ones the draft was made from. Ask before the first write. */
  readonly current: () => boolean;
  /** Publishes only onto that same photo. The new document is built from the old one, so an edit made meanwhile would be lost. */
  readonly publish: <T>(commit: (state: CreativePartnerEditorStateV1) => T) => T;
}
