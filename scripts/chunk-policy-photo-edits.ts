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
  // Exposure Fusion, Focus Stack, Take People Away, and Less Noise, with shared alignment and worker host.
  'menu-rare-photographic-merge': [
    'src/lib/align/featureMatch.ts',
    'src/lib/align/linearSystem.ts',
    'src/lib/align/manualAlignment.ts',
    'src/lib/align/sharedCrop.ts',
    'src/lib/align/subpixelHomography.ts',
    'src/lib/align/warpRgba.ts',
    'src/lib/pixelOps/exposureFusion.ts',
    'src/lib/pixelOps/filters2Wasm.ts',
    'src/lib/pixelOps/focusStack.ts',
    'src/lib/pixelOps/imagePyramid.ts',
    'src/lib/pixelOps/removeMoving.ts',
    'src/lib/pixelOps/stackDenoise.ts',
    'src/ui/canvas/pixelOps/multiLayerMergeWorkerFactory.ts',
    'src/ui/canvas/pixelOps/multiLayerMergeWorkerHost.ts',
  ],
  // Layer ▸ Line Up Photos: its floating sheet, sliding canvas overlay, manual point picker, and worker client.
  'menu-rare-line-up-photos': [
    'src/lib/align/alignPhotosProtocol.ts',
    'src/lib/align/alignPhotosWorkerClient.ts',
    'src/lib/align/alignPhotosWorkerFactory.ts',
    'src/lib/layer/lineUpDocumentPlan.ts',
    'src/ui/canvas/line-up-lazy/LineUpCanvasOverlay.tsx',
    'src/ui/canvas/line-up-lazy/LineUpPhotosDialog.tsx',
    'src/ui/canvas/line-up-lazy/ManualPointsStage.tsx',
    'src/ui/canvas/line-up-lazy/lineUpCommit.ts',
    'src/ui/canvas/line-up-lazy/lineUpPhotosCopy.ts',
  ],
  // Image Size's Detail: its picture code, and the client that runs it in workers.
  'menu-rare-detail-upscale': [
    'src/lib/detailUpscale.ts',
    'src/ui/canvas/pixelOps/detailUpscaleClient.ts',
    'src/ui/canvas/pixelOps/detailUpscaleWorkerFactory.ts',
  ],
  // Image ▸ Repair & Detail ▸ Add Light…: its window, and the light's own code with the host of its worker.
  'menu-rare-add-light': [
    'src/lib/light/addLightPlan.ts',
    'src/lib/light/lightField.ts',
    'src/lib/light/lightFieldWorkerClient.ts',
    'src/lib/light/lightTones.ts',
    'src/ui/canvas/light-lazy/AddLightDialog.tsx',
    'src/ui/canvas/light-lazy/LightCanvasOverlay.tsx',
    'src/ui/canvas/light-lazy/LightKeys.tsx',
    'src/ui/canvas/light-lazy/LightValueRow.tsx',
    'src/ui/canvas/light-lazy/addLightCopy.ts',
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
} as const;
