// The editor store is one object: the store's own literal (`EditorStoreCore`) plus the slices merged onto it.
// Typing the literal against "EditorState minus what the slices supply" and the merge against the slices actually
// passed makes the compiler check the whole store: an action declared but implemented nowhere, implemented but not
// declared, or a slice left out of the merge is a type error that names the key. This replaces a pinned key list.
import type { EditorState } from './editorStore';
import type { createParkedTabCommands } from './parkedTabCommands';
import type { createAddFromAnotherPhotoSlice } from './slices/addFromAnotherPhoto';
import type { createAnnotationSlice } from './slices/annotationSlice';
import type { createBrushTipLibrarySlice } from './slices/brushTipSlice';
import type { createChannelsSlice } from './slices/channelsSlice';
import type { createColorSamplerSlice } from './slices/colorSamplerSlice';
import type { createGuideSlice } from './slices/guideSlice';
import type { createLayerMaskSlice } from './slices/layerMaskSlice';
import type { createLayerPlacementSlice } from './slices/layerPlacementSlice';
import type { createLayerPropertyDraftSlice } from './slices/layerPropertyDraftSlice';
import type { createLayerStackSlice } from './slices/layerStackSlice';
import type { createLayerStyleSelectionSlice } from './slices/layerStyleSelectionSlice';
import type { createLayerStyleSlice } from './slices/layerStyleSlice';
import type { createLayerThumbnailSlice } from './slices/layerThumbnailSlice';
import type { createPhotoFrameSlice } from './slices/photoFrameSlice';
import type { createLayerStylePresetSlice, createOperationPresetSlice, createTextStylePresetSlice } from './slices/presetSlices';
import type { createQuickMaskSlice } from './slices/quickMaskSlice';
import type { createRecentFilesSlice } from './slices/recentFilesSlice';
import type { createSavedSelectionSlice } from './slices/selectionSlices';
import type { createViewportSlice } from './slices/viewportSlice';
import type { createWorkspaceSlice } from './slices/workspaceSlice';

/** Every key a slice supplies. A new slice goes here and in the merge, or its keys are demanded of the literal. */
type EditorStoreSliceKeys = keyof (
  ReturnType<typeof createAddFromAnotherPhotoSlice> & ReturnType<typeof createAnnotationSlice> & ReturnType<typeof createBrushTipLibrarySlice>
  & ReturnType<typeof createChannelsSlice> & ReturnType<typeof createColorSamplerSlice> & ReturnType<typeof createGuideSlice>
  & ReturnType<typeof createLayerMaskSlice>
  & ReturnType<typeof createLayerPlacementSlice> & ReturnType<typeof createLayerPropertyDraftSlice>
  & ReturnType<typeof createLayerStackSlice> & ReturnType<typeof createLayerStyleSelectionSlice>
  & ReturnType<typeof createLayerStyleSlice> & ReturnType<typeof createLayerThumbnailSlice>
  & ReturnType<typeof createLayerStylePresetSlice> & ReturnType<typeof createOperationPresetSlice>
  & ReturnType<typeof createTextStylePresetSlice> & ReturnType<typeof createQuickMaskSlice>
  & ReturnType<typeof createPhotoFrameSlice>
  & ReturnType<typeof createRecentFilesSlice> & ReturnType<typeof createSavedSelectionSlice>
  & ReturnType<typeof createViewportSlice> & ReturnType<typeof createWorkspaceSlice> & ReturnType<typeof createParkedTabCommands>
);

/** What the store's own literal must hold: all of EditorState that no slice supplies, and nothing else. */
export type EditorStoreCore = Omit<EditorState, EditorStoreSliceKeys>;

type SliceIntersection<Slices extends readonly object[]> = Slices extends readonly [infer First, ...infer Rest extends readonly object[]]
  ? First & SliceIntersection<Rest>
  : unknown;

type MergedEditorStore<Slices extends readonly object[]> = EditorStoreCore & SliceIntersection<Slices>;

// A mismatch returns a shape that is not EditorState, so `create<EditorState>` reports these keys by name.
type CheckedEditorStore<Slices extends readonly object[]> = [
  Exclude<keyof EditorState, keyof MergedEditorStore<Slices>>,
  Exclude<keyof SliceIntersection<Slices>, keyof EditorState>,
] extends [never, never]
  ? MergedEditorStore<Slices>
  : {
    storeKeysNotImplemented: Exclude<keyof EditorState, keyof MergedEditorStore<Slices>>;
    sliceKeysNotDeclaredInEditorState: Exclude<keyof SliceIntersection<Slices>, keyof EditorState>;
  };

/**
 * Copies each slice onto `core` in order and returns `core` itself: the store object stays the one the literal made,
 * and a later slice's key wins as with `Object.assign`.
 */
export function mergeEditorStoreSlices<const Slices extends readonly object[]>(core: EditorStoreCore, ...slices: Slices): CheckedEditorStore<Slices> {
  for (const slice of slices) Object.assign(core, slice);
  // The one assertion: Object.assign cannot carry a tuple's intersection; the conditional type above checks it instead.
  return core as CheckedEditorStore<Slices>;
}
