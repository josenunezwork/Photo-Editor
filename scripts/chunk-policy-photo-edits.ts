/** Edits of one photo that are stored just after the install: a part of `BACKGROUND_FEATURE_SOURCE_PATHS` in `chunk-policy.ts`. */
export const LATER_EDIT_SOURCE_PATHS = {
  // The filters of the Filter menu that rewrite a layer's pixels: their window with its live preview, and the run on the
  // layer with the worker's host, which Ask's denoise starts too. `offline-plan.ts` stores the worker with them.
  'photo-action-preview': [
    'src/ui/canvas/pixelOps/wholeLayerFilterMerge.ts',
    'src/ui/dialogs/filterDialogCanvasPreview.ts',
    'src/ui/dialogs/filterDialogPresets.ts',
    'src/ui/dialogs/filterDialogSharedState.ts',
    'src/ui/dialogs/filterDialogVeil.ts',
  ],
  'menu-rare-filter-run': [
    'src/ui/canvas/pixelOps/wholeLayerFilterResolvedParams.ts',
    'src/ui/canvas/pixelOps/wholeLayerFilterSelection.ts',
    'src/ui/canvas/pixelOps/wholeLayerFilterUploadPlan.ts',
    'src/ui/canvas/pixelOps/wholeLayerFilterWorkerFactory.ts',
    'src/ui/canvas/pixelOps/wholeLayerFilterWorkerHost.ts',
    'src/ui/canvas/pixelOps/wholeLayerFilterWorkerProtocol.ts',
    'src/ui/canvas/pixelOps/wholeLayerPixelOpRun.ts',
    'src/ui/canvas/pixelOps/wholeLayerPixelOpTransaction.ts',
    'src/ui/canvas/pixelOps/wholeLayerReadbackStaging.ts',
  ],
  // Exposure Fusion and Focus Stack, with their worker's host. Every other merge runs in the installed compositor.
  'menu-rare-photographic-merge': [
    'src/lib/pixelOps/exposureFusion.ts',
    'src/lib/pixelOps/filters2Wasm.ts',
    'src/lib/pixelOps/focusStack.ts',
    'src/lib/pixelOps/imagePyramid.ts',
    'src/ui/canvas/pixelOps/multiLayerMergeWorkerFactory.ts',
    'src/ui/canvas/pixelOps/multiLayerMergeWorkerHost.ts',
  ],
  'menu-rare-replace-contents': [
    'src/ui/canvas/hooks/replaceContentsCutOut.ts',
    'src/ui/canvas/hooks/replaceContentsMemory.ts',
    'src/ui/canvas/hooks/replaceContentsRun.ts',
    'src/ui/canvas/hooks/replaceContentsStage.ts',
  ],
  'menu-rare-duplicate-photo': ['src/ui/canvas/hooks/duplicateDocument.ts'],
  // The Canvas Size window (`menu-rare-canvas-dialogs`), Another Size and a recorded crop read it.
  'menu-rare-canvas-frame': ['src/lib/document/canvasFrame.ts'],
  // Edit ▸ Combine Group Photos: its window, and the host of its worker.
  'menu-rare-combine-group': [
    'src/lib/combineGroup/combineGroupProtocol.ts',
    'src/lib/combineGroup/combineGroupWorkerClient.ts',
    'src/ui/dialogs/CombineGroupInspector.tsx',
    'src/ui/dialogs/CombineGroupPhotosDialog.tsx',
    'src/ui/dialogs/CombineGroupPickStage.tsx',
    'src/ui/dialogs/combineGroupDocument.ts',
    'src/ui/dialogs/combineGroupPhotosCopy.ts',
  ],
  // Edit ▸ Move a Thing: click a thing, drag its pixels elsewhere, fill behind it on-device.
  'menu-rare-move-thing': [
    'src/ui/canvas/move-thing-lazy/MoveThing.tsx',
    'src/ui/canvas/move-thing-lazy/moveThingCommit.ts',
    'src/ui/canvas/move-thing-lazy/moveThingCopy.ts',
    'src/ui/canvas/move-thing-lazy/moveThingDepth.ts',
    'src/ui/canvas/move-thing-lazy/moveThingExtraction.ts',
    'src/ui/canvas/move-thing-lazy/moveThingPipeline.ts',
    'src/ui/canvas/move-thing-lazy/moveThingWorkerClient.ts',
    'src/ui/canvas/move-thing-lazy/moveThingWorkerProtocol.ts',
  ],
} as const;
