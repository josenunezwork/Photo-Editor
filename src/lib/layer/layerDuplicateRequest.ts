import { useEditorStore } from '@/state/editorStore';

export const LAYER_DUPLICATE_REQUEST = 'gimpshop:duplicate-layer';

/** Manual entry points share the mounted review host; automation keeps the native store action. */
export function requestLayerDuplicate(includeSelection = true): void {
  const event = new CustomEvent<boolean>(LAYER_DUPLICATE_REQUEST, { cancelable: true, detail: includeSelection });
  if (window.dispatchEvent(event)) useEditorStore.getState().duplicateActiveLayer({}, includeSelection);
}
