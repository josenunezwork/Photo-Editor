/** Edits of one photo that are stored just after the install: a part of `BACKGROUND_FEATURE_SOURCE_PATHS` in `chunk-policy.ts`. */
export const LATER_EDIT_SOURCE_PATHS = {
  // Ask working by hand: it loads with the first wish for it. `handWords.ts`, which says what leads there, loads with Ask.
  'agent-ask-hand': [
    'src/lib/automation/agent/creativePartner/hand/handAgreement.ts',
    'src/lib/automation/agent/creativePartner/hand/handAnswer.ts',
    'src/lib/automation/agent/creativePartner/hand/handColors.ts',
    'src/lib/automation/agent/creativePartner/hand/handPlaces.ts',
    'src/lib/automation/agent/creativePartner/hand/handPrompt.ts',
    'src/lib/automation/agent/creativePartner/hand/handRows.ts',
    'src/lib/automation/agent/creativePartner/hand/handWish.ts',
    'src/ui/automation/agentRun/creative/partner/AskHandTurn.tsx',
    'src/ui/canvas/agent/askHandSession.ts',
  ],
  // The hand itself, apart from Ask, so that whoever else asks for it does not load Ask. What only its worker reads needs
  // no line; a new file that the page reads does.
  'agent-hand': [
    'src/lib/hand/contract.ts',
    'src/lib/hand/guide.ts',
    'src/lib/hand/letters.ts',
    'src/lib/hand/look.ts',
    'src/lib/hand/patch.ts',
    'src/lib/hand/readPlaces.ts',
    'src/lib/hand/shape.ts',
    'src/lib/hand/signs.ts',
    'src/lib/hand/snapPath.ts',
    'src/lib/hand/strokePieces.ts',
    'src/lib/hand/write.ts',
    'src/ui/canvas/hand/handCanvas.ts',
    'src/ui/canvas/hand/handCanvasPorts.ts',
  ],
  // What a stroke of the hand touches, looked for by the object finder. Only a stroke that names a thing loads it.
  'menu-rare-hand-thing': ['src/ui/canvas/hand/handThings.ts'],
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
  // Image ▸ Repair & Detail ▸ Restore Old Photo…: its window with the preview, the layers it keeps, and the host of its worker.
  'menu-rare-restore-old-photo': [
    'src/lib/restoreOldPhoto/patches.ts',
    'src/lib/restoreOldPhoto/restoreLayers.ts',
    'src/lib/restoreOldPhoto/restoreTypes.ts',
    'src/ui/canvas/restore-old-photo-lazy/RestoreMarksOverlay.tsx',
    'src/ui/canvas/restore-old-photo-lazy/RestoreOldPhotoDialog.tsx',
    'src/ui/canvas/restore-old-photo-lazy/keepRestoredPhoto.ts',
    'src/ui/canvas/restore-old-photo-lazy/photoAsSeen.ts',
    'src/ui/canvas/restore-old-photo-lazy/restoreOldPhotoCopy.ts',
    'src/ui/canvas/restore-old-photo-lazy/restorePreview.ts',
    'src/ui/canvas/restore-old-photo-lazy/restoreWorkerHost.ts',
  ],
  'menu-rare-replace-contents': [
    'src/ui/canvas/hooks/replaceContentsCutOut.ts',
    'src/ui/canvas/hooks/replaceContentsMemory.ts',
    'src/ui/canvas/hooks/replaceContentsRun.ts',
    'src/ui/canvas/hooks/replaceContentsStage.ts',
  ],
  'menu-rare-duplicate-photo': ['src/ui/canvas/hooks/duplicateDocument.ts'],
  // File ▸ Export Layered File: its window. What a PSD, OpenRaster or SVG file will not keep of the photo it is made
  // from stands apart, since all three writers read it.
  'menu-rare-layered-export': [
    'src/ui/dialogs/LayeredExportDialog.tsx',
    'src/ui/dialogs/LayeredExportReportComparison.tsx',
    'src/ui/dialogs/layeredExportCopy.ts',
    'src/ui/dialogs/layeredExportLosses.ts',
    'src/ui/dialogs/layeredExportReportReference.ts',
    'src/ui/dialogs/useLayeredExportWorkflow.ts',
  ],
  'menu-rare-interchange-loss': ['src/lib/project/interchangeLossWarnings.ts'],
  // Edit ▸ Change Words in Photo: its window, and the host of its worker. What finds and reads the letters is in the worker.
  'menu-rare-change-words': [
    'src/lib/text/changeWords/fontOptions.ts',
    'src/lib/text/changeWords/layoutText.ts',
    'src/lib/text/changeWords/strokeMask.ts',
    'src/ui/canvas/change-words-lazy/ChangeWords.tsx',
    'src/ui/canvas/change-words-lazy/changeWordsCopy.ts',
    'src/ui/canvas/change-words-lazy/changeWordsWorkerHost.ts',
    'src/ui/canvas/change-words-lazy/commitChangedWords.ts',
  ],
  // What stands under a press: Put Behind and Add from Another Photo ask it.
  'menu-rare-pressed-thing': ['src/ui/canvas/put-behind-lazy/thingInPicture.ts'],
  // Layer ▸ Add from Another Photo: its window, the host of its worker, and the fitting to a place, which Match Again runs too.
  'menu-rare-add-from-photo': [
    'src/lib/photoNoise.ts',
    'src/ui/dialogs/add-from-photo-lazy/AddFromPhotoDialog.tsx',
    'src/ui/dialogs/add-from-photo-lazy/addThing.ts',
    'src/ui/dialogs/add-from-photo-lazy/drawPick.ts',
    'src/ui/dialogs/add-from-photo-lazy/fitToPlace.ts',
    'src/ui/dialogs/add-from-photo-lazy/otherPhoto.ts',
    'src/ui/dialogs/add-from-photo-lazy/pickThing.ts',
    'src/ui/dialogs/add-from-photo-lazy/settleMark.ts',
    'src/ui/dialogs/add-from-photo-lazy/standingShadow.ts',
  ],
  // Layer ▸ Words on Photo…: its window, the eight arrangements, and what finds their place and color.
  'menu-rare-words-on-photo': [
    'src/lib/color/oklab.ts',
    'src/lib/text/wordsOnPhoto/arrangements.ts',
    'src/lib/text/wordsOnPhoto/balancedLines.ts',
    'src/lib/text/wordsOnPhoto/calmMap.ts',
    'src/lib/text/wordsOnPhoto/makeWordsOnPhotoGroup.ts',
    'src/lib/text/wordsOnPhoto/setWords.ts',
    'src/lib/text/wordsOnPhoto/typefaces.ts',
    'src/lib/text/wordsOnPhoto/wordsInk.ts',
    'src/ui/dialogs/wordsOnPhoto/WordsDrawing.tsx',
    'src/ui/dialogs/wordsOnPhoto/WordsOnCanvas.tsx',
    'src/ui/dialogs/wordsOnPhoto/WordsOnPhotoDialog.tsx',
    'src/ui/dialogs/wordsOnPhoto/WordsTile.tsx',
    'src/ui/dialogs/wordsOnPhoto/usePhotoForWords.ts',
  ],
  // The Canvas Size window (`menu-rare-canvas-dialogs`), Another Size and a recorded crop read it.
  'menu-rare-canvas-frame': ['src/lib/document/canvasFrame.ts'],
  // Image ▸ Choose by Eye: its window and what makes the versions.
  'menu-rare-choose-by-eye': [
    'src/ui/canvas/choose-by-eye-lazy/ChooseByEyeDialog.tsx',
    'src/ui/canvas/choose-by-eye-lazy/chooseByEyeCopy.ts',
    'src/ui/canvas/choose-by-eye-lazy/chooseByEyeMath.ts',
  ],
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
  // Adjust ▸ Looks ▸ Make a Look from Photos: its window, the reading of a Look, and the host of its worker.
  'menu-rare-look-from-photos': [
    'src/lib/effect/lookFromPhotos/lookSampleMeasure.ts',
    'src/lib/effect/lookFromPhotos/lookSampleSynthesize.ts',
    'src/lib/effect/lookFromPhotos/lookSampleTypes.ts',
    'src/ui/panels/adjust/look-from-photos-lazy/MakeLookFromPhotosDialog.tsx',
    'src/ui/panels/adjust/look-from-photos-lazy/lookFromPhotosCopy.ts',
    'src/ui/panels/adjust/look-from-photos-lazy/lookFromPhotosWorkerHost.ts',
  ],
  // Finds the sky, for Select ▸ Sky… and for the Sky window.
  'menu-rare-sky-math': [
    'src/lib/sky/skyBehind.ts',
    'src/lib/sky/skyEdge.ts',
    'src/lib/sky/skyGaps.ts',
    'src/lib/sky/skyGuidedFilter.ts',
    'src/lib/sky/skyHorizon.ts',
    'src/lib/sky/skyMask.ts',
    'src/lib/sky/skyMaskWorkerClient.ts',
    'src/lib/sky/skyPerson.ts',
    'src/lib/sky/skyline.ts',
  ],
  // Image ▸ Repair & Detail ▸ Sky…: its window and the moods.
  'menu-rare-sky': [
    'src/lib/sky/skyMood.ts',
    'src/ui/canvas/sky-lazy/findSky.ts',
    'src/ui/canvas/sky-lazy/SkyMoodDialog.tsx',
    'src/ui/canvas/sky-lazy/skyMoodCopy.ts',
  ],
} as const;
