import { useEditorStore } from '@/state/editorStore';

export const LAYER_DUPLICATE_REQUEST = 'gimpshop:duplicate-layer';

export interface LayerDuplicateRequest {
  readonly includeSelection: boolean;
  /** A "Duplicate" control copies whole layers; without this, one layer under a pixel selection is Layer via Copy. */
  readonly wholeLayer: boolean;
}

/** Manual entry points share the mounted review host; automation keeps the native store action. */
export function requestLayerDuplicate(includeSelection = true, wholeLayer = false): void {
  const detail: LayerDuplicateRequest = { includeSelection, wholeLayer };
  const event = new CustomEvent<LayerDuplicateRequest>(LAYER_DUPLICATE_REQUEST, { cancelable: true, detail });
  if (window.dispatchEvent(event)) useEditorStore.getState().duplicateActiveLayer({}, includeSelection);
}
