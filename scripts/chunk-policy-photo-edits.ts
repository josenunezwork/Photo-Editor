/** Edits of one photo that are stored just after the install: a part of `BACKGROUND_FEATURE_SOURCE_PATHS` in `chunk-policy.ts`. */
export const LATER_EDIT_SOURCE_PATHS = {
  // The Text tool's Bend: most texts stay straight.
  'menu-rare-text-bend': ['src/lib/text/textOnPath.ts', 'src/ui/canvas/overlay/TextBendHandle.tsx', 'src/ui/layout/TextBendMenu.tsx'],
  // Ask working by hand: it loads with the first wish for it. `handWords.ts`, which says what leads there, loads with Ask.
  'agent-ask-hand': [
    'src/lib/automation/agent/creativePartner/hand/handAgreement.ts',
    'src/lib/automation/agent/creativePartner/hand/handAnswer.ts',
    'src/lib/automation/agent/creativePartner/hand/handColors.ts',
    'src/lib/automation/agent/creativePartner/hand/handOffer.ts',
    'src/lib/automation/agent/creativePartner/hand/handPlaces.ts',
    'src/lib/automation/agent/creativePartner/hand/handPrompt.ts',
    'src/lib/automation/agent/creativePartner/hand/handRows.ts',
    'src/lib/automation/agent/creativePartner/hand/handWish.ts',
    'src/lib/hand/drawPlaces.ts',
    'src/lib/hand/likePlace.ts',
    'src/ui/automation/agentRun/creative/partner/AskHandTurn.tsx',
    'src/ui/canvas/agent/askHandSession.ts',
  ],
  // The numbered places that a person without a model clicks. They load with the first wish for one.
  'agent-ask-numbers': [
    'src/ui/automation/agentRun/creative/partner/AskNumbers.tsx',
    'src/ui/automation/agentRun/creative/partner/AskTapQuestion.tsx',
    'src/lib/segmentation/findNamedThing.ts',
    'src/ui/automation/agentRun/creative/partner/AskNamedArea.tsx',
    'src/ui/automation/agentRun/creative/partner/AskTakeOutByClick.tsx',
    'src/ui/automation/agentRun/creative/partner/AskThingNumbers.tsx',
    'src/ui/automation/agentRun/creative/partner/namedThingOnPhoto.ts',
    'src/ui/automation/agentRun/creative/partner/useNamedThing.ts',
    'src/lib/hand/placesStain.ts',
    'src/lib/hand/stainEdge.ts',
    'src/ui/canvas/hand/numberSeats.ts',
    'src/ui/canvas/hand/numberedPlaces.ts',
  ],
  // The hand itself, apart from Ask, so that whoever else asks for it does not load Ask. What only its worker reads needs
  // no line; a new file that the page reads does.
  'agent-hand': [
    'src/lib/fill/darkIdea.ts',
    'src/lib/hand/contract.ts',
    'src/lib/hand/exactUses.ts',
    'src/lib/hand/guide.ts',
    'src/lib/hand/letters.ts',
    'src/lib/hand/look.ts',
    'src/lib/hand/pickPlace.ts',
    'src/lib/hand/readPlaces.ts',
    'src/lib/hand/signs.ts',
    'src/lib/hand/snapLine.ts',
    'src/lib/hand/softLight.ts',
    'src/lib/hand/strokePieces.ts',
    'src/lib/hand/write.ts',
    'src/ui/canvas/hand/handCanvas.ts',
    'src/ui/canvas/hand/handCanvasPorts.ts',
    'src/ui/canvas/hand/steadyEdgeKeep.ts',
    'src/ui/canvas/hand/steadyLasso.ts',
    'src/ui/canvas/hand/steadyLassoMath.ts',
    'src/ui/canvas/hand/steadyRuntime.ts',
    'src/ui/canvas/hand/steadyShape.ts',
    'src/ui/canvas/hand/steadyWorkerClient.ts',
  ],
  // What a stroke of the hand touches, looked for by the object finder. Only a stroke that names a thing loads it.
  'menu-rare-hand-thing': ['src/ui/canvas/hand/handThings.ts'],
  // The app's own tools as a stroke of the hand uses them. Only such a stroke loads it.
  'menu-rare-hand-exact': ['src/lib/hand/exactRun.ts', 'src/ui/canvas/hand/handExact.ts'],
  // What of a project lies in which export folder: read when a folder is picked, and by the project's band after an
  // export into a folder, which must not load the export window for it.
  'menu-rare-export-folders': [
    'src/lib/library/exportReceipts.ts',
    'src/lib/library/exportRecord/exportFolderStand.ts',
    'src/ui/projects/export-record/exportFolderReading.ts',
  ],
  // The last look at a cut-out, which Ask and the head start of Select Subject load when a cut-out is there.
  'menu-rare-cutout-finish': ['src/ui/canvas/segmentation-lazy/askCutoutFinish.ts'],
  // What a fill asks the models on this device, and the question about their download.
  'menu-rare-fill-idea': ['src/ui/canvas/pixelOps/fillIdea.ts', 'src/ui/canvas/segmentation-lazy/largeFillClient.ts'],
  // Whether a piece of the thing still stands beside a fill. It asks the object finder, so it is stored when that is.
  'menu-rare-fill-rest': ['src/lib/fill/leftStanding.ts', 'src/ui/canvas/pixelOps/restOfThing.ts'],
  // The shadow that a mark left out. It asks no model, and Ask's steps use it too, so it works without a connection.
  'menu-rare-fill-shadow': ['src/lib/fill/contentAwareFill.ts', 'src/lib/fill/shadowBeside.ts', 'src/lib/fill/widerHole.ts'],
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
    'src/ui/canvas/pixelOps/lockedTransparency.ts',
    'src/ui/canvas/pixelOps/preparedLayerExchange.ts',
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
    'src/lib/align/exposureBracketAlign.ts',
    'src/lib/align/featureMatch.ts',
    'src/lib/align/focusStackAlign.ts',
    'src/lib/align/ngfSimilarityAlign.ts',
    'src/lib/align/photoAlign.ts',
    'src/lib/linearSystem.ts',
    'src/lib/pixelOps/exposureFusion.ts',
    'src/lib/pixelOps/filters2Wasm.ts',
    'src/lib/pixelOps/focusStack.ts',
    'src/lib/pixelOps/imagePyramid.ts',
    'src/lib/pixelOps/multiShotStacks.ts',
    'src/ui/canvas/pixelOps/multiLayerMergeWorkerFactory.ts',
    'src/ui/canvas/pixelOps/multiLayerMergeWorkerHost.ts',
  ],
  // Runs a program in the box and checks what comes back, without the box's window: a set uses it too.
  'menu-rare-program-run': [
    'src/lib/automation/askFace/moneyText.ts',
    'src/lib/automation/program/programTask.ts',
    'src/lib/automation/program/writerPage.ts',
    'src/lib/automation/programBox/fileNames.ts',
    'src/lib/automation/programBox/filesInHand.ts',
    'src/lib/automation/programBox/keptNames.ts',
    'src/lib/automation/programBox/kit/folder.ts',
    'src/lib/automation/programBox/manyNames.ts',
    'src/lib/automation/programBox/programBox.ts',
    'src/lib/automation/programBox/programBoxQuestion.ts',
    'src/lib/automation/programBox/programBoxRun.ts',
    'src/lib/automation/programBox/seenWords.ts',
  ],
  // The new Ask's setting and its first card, only in the Mac app: Preferences, the bar and a set's card share them.
  'menu-rare-new-ask': [
    'src/ui/canvas/ask-face-lazy/NewAskCard.tsx',
    'src/ui/canvas/ask-face-lazy/newAskSetting.ts',
    'src/ui/dialogs/accounts/NewAskPreference.tsx',
  ],
  // Layer ▸ Ask About Files… and Ask's door to it: only in the Mac app, behind that setting.
  'menu-rare-program-box': [
    'src/lib/automation/askFace/askFace.ts',
    'src/lib/automation/askLive/askLiveEvents.ts',
    'src/lib/automation/askLive/programSteps.ts',
    'src/lib/automation/generalImage/capability/programBoxFacts.ts',
    'src/lib/automation/program/lookWorth.ts',
    'src/lib/automation/program/programBoxPort.ts',
    'src/lib/automation/program/programLook.ts',
    'src/lib/automation/program/writeProgram.ts',
    'src/lib/automation/program/writerGears.ts',
    'src/lib/automation/programBox/leftOver.ts',
    'src/lib/export/convertPhotos/cameraData.ts',
    'src/ui/automation/agentRun/creative/partner/AskProgramDoor.tsx',
    'src/ui/canvas/ask-face-lazy/AskFace.tsx',
    'src/ui/canvas/ask-face-lazy/AskFaceOnPhoto.tsx',
    'src/ui/canvas/ask-face-lazy/AskFaceTable.tsx',
    'src/ui/canvas/ask-face-lazy/AskFaceWindow.tsx',
    'src/ui/canvas/ask-face-lazy/askAhead.ts',
    'src/ui/canvas/ask-face-lazy/askFaceCopy.ts',
    'src/ui/canvas/ask-face-lazy/askPanelBox.ts',
    'src/ui/canvas/ask-face-lazy/askRoads.ts',
    'src/ui/canvas/ask-face-lazy/keepInProject.ts',
    'src/ui/canvas/ask-face-lazy/programRoad.ts',
    'src/ui/canvas/ask-face-lazy/projectFiles.ts',
    'src/ui/canvas/ask-live-lazy/AskLive.tsx',
    'src/ui/canvas/ask-live-lazy/AskLivePictureView.tsx',
    'src/ui/canvas/ask-live-lazy/AskLivePlaces.tsx',
    'src/ui/canvas/ask-live-lazy/useAskLive.ts',
    'src/ui/canvas/program-box-lazy/ProgramBoxWindow.tsx',
    'src/ui/canvas/program-box-lazy/ResultPictures.tsx',
    'src/ui/canvas/program-box-lazy/UnsavedFiles.tsx',
    'src/ui/canvas/program-box-lazy/WishCard.tsx',
    'src/ui/canvas/program-box-lazy/finishedFiles.ts',
    'src/ui/canvas/program-box-lazy/insideMark.ts',
    'src/ui/canvas/program-box-lazy/joinedRuns.ts',
    'src/ui/canvas/program-box-lazy/packedPictures.ts',
    'src/ui/canvas/program-box-lazy/programBoxCopy.ts',
    'src/ui/canvas/program-box-lazy/programBoxDraft.ts',
    'src/ui/canvas/program-box-lazy/programBoxResults.ts',
    'src/ui/canvas/program-box-lazy/programButtons.ts',
    'src/ui/canvas/program-box-lazy/programGlance.ts',
    'src/ui/canvas/program-box-lazy/programLive.ts',
    'src/ui/canvas/program-box-lazy/programOver.ts',
    'src/ui/canvas/program-box-lazy/whatMayLeave.ts',
  ],
  'menu-rare-line-up-photos': [
    'src/lib/layer/lineUpDocumentPlan.ts',
    'src/ui/canvas/line-up-lazy/LineUpPhotosDialog.tsx',
    'src/ui/canvas/line-up-lazy/ManualPointsStage.tsx',
    'src/ui/canvas/line-up-lazy/lineUpBase.ts',
    'src/ui/canvas/line-up-lazy/lineUpPhotosJob.ts',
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
    'src/ui/canvas/light-lazy/keepLights.ts',
  ],
  // Image ▸ Screenshot…: detector, rim/palette analysis, live-layer framing planner, and sheet.
  'menu-rare-screenshot': [
    'src/ui/canvas/screenshot-lazy/ScreenshotDialog.tsx',
    'src/ui/canvas/screenshot-lazy/screenshotDetect.ts',
    'src/ui/canvas/screenshot-lazy/screenshotPlan.ts',
    'src/ui/canvas/screenshot-lazy/screenshotResources.ts',
  ],
  // Image ▸ Repair & Detail ▸ Restore Old Photo…: its window with the preview, the layers it keeps, and the host of its worker.
  'menu-rare-restore-old-photo': [
    'src/lib/restoreOldPhoto/patches.ts',
    'src/lib/restoreOldPhoto/restoreLayers.ts',
    'src/lib/restoreOldPhoto/restoreTypes.ts',
    'src/ui/canvas/restore-old-photo-lazy/RestoreMarksOverlay.tsx',
    'src/ui/canvas/restore-old-photo-lazy/RestoreOldPhotoDialog.tsx',
    'src/ui/canvas/restore-old-photo-lazy/keepRestoredPhoto.ts',
    'src/ui/canvas/restore-old-photo-lazy/restoreOldPhotoCopy.ts',
    'src/ui/canvas/restore-old-photo-lazy/restorePreview.ts',
    'src/ui/canvas/restore-old-photo-lazy/restoreWorkerHost.ts',
  ],
  // Filter ▸ Clean Up ▸ Color an Old Photo…: its window, click overlay, layers, color swatches, and worker host.
  'menu-rare-color-old-photo': [
    'src/lib/colorOldPhoto/coverUnder.ts',
    'src/lib/colorOldPhoto/materialSwatches.ts',
    'src/lib/colorOldPhoto/prepareFinderPhoto.ts',
    'src/lib/colorOldPhoto/previewTiles.ts',
    'src/lib/colorOldPhoto/refineOutlinedCover.ts',
    'src/lib/colorOldPhoto/segmentClickedThing.ts',
    'src/ui/canvas/color-old-photo-lazy/ColorOldPhotoDialog.tsx',
    'src/ui/canvas/color-old-photo-lazy/ColorOldPhotoOverlay.tsx',
    'src/ui/canvas/color-old-photo-lazy/colorOldPhotoCopy.ts',
    'src/ui/canvas/color-old-photo-lazy/colorOldPhotoHost.ts',
    'src/ui/canvas/color-old-photo-lazy/colorOldPhotoLayers.ts',
    'src/ui/canvas/color-old-photo-lazy/colorOldPhotoProtocol.ts',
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
    'src/ui/canvas/change-words-lazy/readOldWords.ts',
    'src/ui/canvas/change-words-lazy/commitChangedWords.ts',
  ],
  // What stands under a press: Put Behind, Add from Another Photo, Move a Thing and Hide Private Details ask it.
  'menu-rare-pressed-thing': ['src/ui/canvas/put-behind-lazy/lookWithFinder.ts', 'src/ui/canvas/put-behind-lazy/thingInPicture.ts'],
  // Edit ▸ Move a Thing: its press on the photo. The worker takes the thing off with its shadow.
  'menu-rare-move-thing': [
    'src/ui/canvas/move-thing-lazy/MoveThing.tsx',
    'src/ui/canvas/move-thing-lazy/liftThing.ts',
    'src/ui/canvas/move-thing-lazy/moveSelectedThing.ts',
  ],
  // Layer ▸ Add from Another Photo: its window, the host of its worker, and the fitting to a place, which Match Again runs too.
  'menu-rare-add-from-photo': [
    'src/lib/photoNoise.ts',
    'src/ui/dialogs/add-from-photo-lazy/AddFromPhotoDialog.tsx',
    'src/ui/dialogs/add-from-photo-lazy/addThing.ts',
    'src/ui/dialogs/add-from-photo-lazy/drawPick.ts',
    'src/lib/layer/fitToPlace.ts',
    'src/ui/dialogs/add-from-photo-lazy/otherPhoto.ts',
    'src/ui/dialogs/add-from-photo-lazy/pickThing.ts',
    'src/ui/dialogs/add-from-photo-lazy/settleMark.ts',
    'src/lib/layer/standingShadow.ts',
  ],
  // Which layer holds the photo that a cut-out or a new background is for: on demand, for Replace Background, Ask, Fill
  // and All Photos.
  'menu-rare-photo-mask': ['src/ui/canvas/photoMask.ts'],
  // The color of a cut-out's edge: the page reads it with the file above, the cut-out worker without it.
  'menu-rare-edge-color': ['src/lib/selection/cutoutEdgeColor.ts'],
  // The shadow that a thing already has, with the small geometry it is read with: Contact Shadow looks for one without loading the hand.
  'menu-rare-foot-shadow': [
    'src/lib/hand/existingShadow.ts',
    'src/lib/hand/patch.ts',
    'src/lib/hand/shadowRim.ts',
    'src/lib/hand/shape.ts',
    'src/lib/hand/snapPath.ts',
  ],
  // How far a wall or a table goes under a tap in Ask. It brings the Quick Selection kernel along, which the finder does without.
  'menu-rare-surface-at-click': ['src/ui/canvas/segmentation-lazy/surfaceAtClick.ts'],
  // Which layers show the photo: the tools above and All Photos, Smooth Skin and the hand ask it.
  'menu-rare-photo-layers': ['src/lib/selection/photoLayers.ts'],
  // How the finder's outline is held against the photo's ground; the cut-out worker reads it, Ask's workers never do.
  'menu-rare-ground-around': ['src/lib/selection/betweenCells.ts', 'src/lib/selection/groundAround.ts', 'src/lib/selection/piecesBeside.ts'],
  // Loose hair strand by strand. The finder's edge and the color of a cut-out's edge read it, and neither needs the other.
  'menu-rare-soft-strands': ['src/lib/selection/softStrands.ts'],
  // The shadow a thing throws, looked for once something other than a person is found.
  'menu-rare-thrown-shade': ['src/lib/selection/thrownShade.ts'],
  // How soft a photo is, read from parts of it: for "make it sharp" in Ask and for Recover Detail.
  'menu-rare-photo-softness': ['src/ui/canvas/pixelOps/photoSoftnessParts.ts', 'src/lib/pixelOps/photoSoftnessSquares.ts'],
  // Colors as the eye orders them: for Words on Photo and Touch Up Portrait.
  'menu-rare-oklab': ['src/lib/color/oklab.ts'],
  // Layer ▸ Words on Photo…: its window, the eight arrangements, and what finds their place and color.
  'menu-rare-words-on-photo': [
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
    'src/ui/dialogs/wordsOnPhoto/addWords.ts',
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
  // Choosing the photos and opening the result, for Combine Group Photos and Join into a Panorama. Clean Up a Page reads
  // its further pages with it.
  'menu-rare-multi-photo-shared': [
    'src/ui/dialogs/MultiPhotoPickStage.tsx',
    'src/ui/dialogs/multiPhotoDocument.ts',
    'src/ui/dialogs/useLeaveQuestion.tsx',
  ],
  // File ▸ Join into a Panorama: its window, and the host of its worker.
  'menu-rare-panorama': [
    'src/lib/text/changeWords/boxDownsample.ts',
    'src/lib/panorama/panoramaProtocol.ts',
    'src/lib/panorama/panoramaWorkerClient.ts',
    'src/ui/dialogs/PanoramaDialog.tsx',
    'src/ui/dialogs/panoramaAutoLevel.ts',
    'src/ui/dialogs/panoramaCopy.ts',
    'src/ui/dialogs/panoramaDocument.ts',
    'src/ui/dialogs/panoramaEdgeFill.ts',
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
  // Filter ▸ Paint by Numbers…: its window, vector tracing/PDF code, and worker client.
  'menu-rare-paint-by-numbers': [
    'src/lib/paintByNumbers/paintByNumbersCurves.ts',
    'src/lib/paintByNumbers/paintByNumbersFaces.ts',
    'src/lib/paintByNumbers/paintByNumbersFields.ts',
    'src/lib/paintByNumbers/paintByNumbersLayerPlan.ts',
    'src/lib/paintByNumbers/paintByNumbersLines.ts',
    'src/lib/paintByNumbers/paintByNumbersPdf.ts',
    'src/lib/paintByNumbers/paintByNumbersRegions.ts',
    'src/lib/paintByNumbers/paintByNumbersStraight.ts',
    'src/lib/paintByNumbers/paintByNumbersTypes.ts',
    'src/lib/paintByNumbers/paintByNumbersVector.ts',
    'src/lib/paintByNumbers/paintByNumbersWorkerClient.ts',
    'src/ui/canvas/paint-by-numbers-lazy/PaintByNumbersDialog.tsx',
  ],
  // File ▸ New Photo Mosaic: its window, 3×3 matcher, streaming print PNG / A2-A1 PDF writers, and worker client.
  'menu-rare-photo-mosaic': [
    'src/lib/image/photoMosaic/photoMosaicCore.ts',
    'src/lib/image/photoMosaic/photoMosaicPrint.ts',
    'src/lib/image/photoMosaic/photoMosaicWorkerClient.ts',
    'src/ui/dialogs/photoMosaic/PhotoMosaicDialog.tsx',
    'src/ui/dialogs/photoMosaic/PhotoMosaicStage.tsx',
    'src/ui/dialogs/photoMosaic/photoMosaicIO.ts',
  ],
  // Layer ▸ Add QR Code…: its window, what draws the codes, and what reads the finished code back.
  'menu-rare-codes': [
    'src/lib/codes/barcodes.ts',
    'src/lib/codes/codeLetters.ts',
    'src/lib/codes/codeProblem.ts',
    'src/lib/codes/codeReader.ts',
    'src/lib/codes/codeVector.ts',
    'src/lib/codes/qrEncode.ts',
    'src/ui/dialogs/codes/CodeDialog.tsx',
    'src/ui/dialogs/codes/CodeOnPhoto.tsx',
    'src/ui/dialogs/codes/addCode.ts',
    'src/ui/dialogs/codes/codeCopy.ts',
    'src/ui/dialogs/codes/codePlace.ts',
    'src/ui/dialogs/codes/readCodeLogo.ts',
    'src/ui/dialogs/codes/useCodeCheck.ts',
  ],
  // File ▸ Passport or ID Photo…: its window, and what looks at the photo.
  'menu-rare-passport': [
    'src/lib/export/passportChecks.ts',
    'src/lib/export/passportDetect.ts',
    'src/ui/dialogs/PassportPhotoDialog.tsx',
    'src/ui/dialogs/PassportPhotoStage.tsx',
    'src/ui/dialogs/passportCopy.ts',
  ],
  // The sizes of prints and what draws the passport file. The export worker reads them, so they stand apart from any window.
  'menu-rare-print-sizes': [
    'src/lib/export/passportRender.ts',
    'src/lib/export/passportRules.ts',
    'src/lib/export/printLayout.ts',
  ],
  // On-device subject focus finder shared by Photo Collage, Moving Picture and Photo Film.
  'menu-rare-subject-focus': [
    'src/lib/movingPicture/mainSubjectFocus.ts',
  ],
  // File ▸ Export Moving Picture… and File ▸ Export Before and After…: their windows, frame renderers, and shared worker host.
  'menu-rare-moving-picture': [
    'src/lib/movingPicture/beforeAfterPlan.ts',
    'src/lib/movingPicture/beforeAfterRenderer.ts',
    'src/lib/movingPicture/frameRenderer.ts',
    'src/lib/movingPicture/movingPictureEncode.ts',
    'src/lib/movingPicture/movingPicturePlan.ts',
    'src/lib/movingPicture/mp4Support.ts',
    'src/ui/dialogs/BeforeAfterDialog.tsx',
    'src/ui/dialogs/MotionExportDialogFrame.tsx',
    'src/ui/dialogs/MotionPlaybackBar.tsx',
    'src/ui/dialogs/MotionShapeAndFormat.tsx',
    'src/ui/dialogs/MovingPictureDialog.tsx',
    'src/ui/dialogs/beforeAfterCopy.ts',
    'src/ui/dialogs/beforeAfterSources.ts',
    'src/ui/dialogs/historyStates.ts',
    'src/ui/dialogs/movingPictureCopy.ts',
    'src/ui/dialogs/movingPictureSources.ts',
    'src/ui/dialogs/useMotionExportJob.ts',
  ],
  // File ▸ Make a Film…: its window, timeline, project persistence, and streaming film encoder host.
  'menu-rare-photo-film': [
    'src/lib/library/projectFilmStore.ts',
    'src/lib/movingPicture/mp4AudioSupport.ts',
    'src/lib/movingPicture/photoFilmEncode.ts',
    'src/lib/movingPicture/photoFilmPlan.ts',
    'src/lib/movingPicture/photoFilmRenderer.ts',
    'src/ui/dialogs/photoFilm/PhotoFilmDialog.tsx',
    'src/ui/dialogs/photoFilm/PhotoFilmTimeline.tsx',
    'src/ui/dialogs/photoFilm/photoFilmCopy.ts',
    'src/ui/dialogs/photoFilm/photoFilmSources.ts',
  ],
  // Image ▸ Repair & Detail ▸ Clean Up a Page: its window, and the host of its worker.
  'menu-rare-clean-page': [
    'src/lib/pixelOps/borderedPhotoPrint.ts',
    'src/lib/pixelOps/cleanPageProtocol.ts',
    'src/lib/pixelOps/cleanPageWorkerClient.ts',
    'src/lib/pixelOps/pageClean.ts',
    'src/lib/pixelOps/pageClosedQuad.ts',
    'src/lib/pixelOps/pageGeometry.ts',
    'src/ui/canvas/clean-page-lazy/CleanPageCornerStage.tsx',
    'src/ui/canvas/clean-page-lazy/CleanPageDialog.tsx',
    'src/ui/canvas/clean-page-lazy/CleanPagePreviewPane.tsx',
    'src/ui/canvas/clean-page-lazy/CleanPageStrip.tsx',
    'src/ui/canvas/clean-page-lazy/cleanPageCommit.ts',
    'src/ui/canvas/clean-page-lazy/cleanPageCopy.ts',
    'src/ui/canvas/clean-page-lazy/previewStage.ts',
  ],
  // Where the faces are, for Hide Private Details: loaded by the worker that holds the model of a person (`subjectCutout.worker.ts`).
  'menu-rare-hide-private-faces': ['src/lib/pixelOps/hidePrivate/findPrivateFaces.ts'],
  // Edit ▸ Hide Private Details: its window, and the host of its worker. What finds plates and writing is in the worker.
  'menu-rare-hide-private': [
    'src/lib/pixelOps/hidePrivate/hidePrivateDetailsProtocol.ts',
    'src/lib/pixelOps/hidePrivate/hidePrivateDetailsWorkerClient.ts',
    'src/lib/pixelOps/hidePrivate/hidePrivateTypes.ts',
    'src/lib/pixelOps/hidePrivate/redactPixels.ts',
    'src/ui/dialogs/HidePrivateDetailsDialog.tsx',
    'src/ui/dialogs/findPrivateRegions.ts',
    'src/ui/dialogs/hidePrivateDetailsCommit.ts',
    'src/ui/dialogs/hidePrivateDetailsCopy.ts',
    'src/ui/dialogs/hidePrivateLayerErase.ts',
  ],
  // The windows that find and repair, run by a program with values. Each brings the chunk of its own window along.
  'menu-rare-repair-with-values': [
    'src/ui/canvas/repair-with-values-lazy/cleanPage.ts',
    'src/ui/canvas/repair-with-values-lazy/hidePrivate.ts',
    'src/ui/canvas/repair-with-values-lazy/removeMarks.ts',
    'src/ui/canvas/repair-with-values-lazy/repairAnswer.ts',
    'src/ui/canvas/repair-with-values-lazy/repairWithValues.ts',
    'src/ui/canvas/repair-with-values-lazy/restorePhoto.ts',
    'src/ui/canvas/repair-with-values-lazy/touchUpPortrait.ts',
  ],
  // Layer ▸ Turn into Shapes…: its window, what builds the layers, and the host of its worker, which does the drawing.
  'menu-rare-turn-into-shapes': [
    'src/lib/vector/shapesTracer.ts',
    'src/lib/vector/traceTypes.ts',
    'src/ui/dialogs/turn-into-shapes-lazy/TurnIntoShapesDialog.tsx',
    'src/ui/dialogs/turn-into-shapes-lazy/keepShapes.ts',
    'src/ui/dialogs/turn-into-shapes-lazy/pictureToTrace.ts',
    'src/ui/dialogs/turn-into-shapes-lazy/turnIntoShapesCopy.ts',
  ],
  // Filter ▸ Touch Up Portrait: its window, what finds spots, shine and shade, and the layers it keeps.
  'menu-rare-touch-up-portrait': [
    'src/ui/canvas/touch-up-portrait-lazy/PortraitCanvasOverlay.tsx',
    'src/ui/canvas/touch-up-portrait-lazy/TouchUpPortraitDialog.tsx',
    'src/ui/canvas/touch-up-portrait-lazy/portraitSpots.ts',
    'src/ui/canvas/touch-up-portrait-lazy/portraitTones.ts',
    'src/ui/canvas/touch-up-portrait-lazy/readPortrait.ts',
    'src/ui/canvas/touch-up-portrait-lazy/touchUpLayers.ts',
    'src/ui/canvas/touch-up-portrait-lazy/touchUpPortraitCopy.ts',
  ],
  // Filter ▸ Background Blur: its window, the line on the photo, and the host of its worker.
  'menu-rare-background-blur': [
    'src/ui/canvas/background-blur-lazy/BackgroundBlur.tsx',
    'src/ui/canvas/background-blur-lazy/GroundLineOverlay.tsx',
    'src/ui/canvas/background-blur-lazy/backgroundBlurCopy.ts',
    'src/ui/canvas/background-blur-lazy/blurOnPhoto.ts',
    'src/ui/canvas/background-blur-lazy/whatStaysSharp.ts',
  ],
  // Filter ▸ Sharp and Soft ▸ Recover Detail: its window, and what puts the result on the photo.
  'menu-rare-recover-detail': [
    'src/ui/canvas/recover-detail-lazy/RecoverDetailDialog.tsx',
    'src/ui/canvas/recover-detail-lazy/recoverDetailCopy.ts',
    'src/ui/canvas/recover-detail-lazy/recoverDetailRun.ts',
    'src/ui/canvas/recover-detail-lazy/recoverDetailSession.ts',
    'src/ui/canvas/recover-detail-lazy/recoverDetailStrength.ts',
  ],
  // Layer ▸ Put on a Surface: its window, the corners on the photo, cylinder math, and the host of its worker.
  'menu-rare-put-on-surface': [
    'src/ui/canvas/put-on-surface-lazy/PutOnSurface.tsx',
    'src/ui/canvas/put-on-surface-lazy/SurfaceCanvasOverlay.tsx',
    'src/ui/canvas/put-on-surface-lazy/surfaceMath.ts',
    'src/ui/canvas/put-on-surface-lazy/surfaceSession.ts',
  ],
  // Reads the photo with its adjustments, shows new layers over it and keeps them, and the parts their windows have in
  // common: for Restore Old Photo, Touch Up Portrait and Background Blur.
  'menu-rare-seen-photo': [
    'src/ui/canvas/restore-old-photo-lazy/keptPixels.ts',
    'src/ui/canvas/restore-old-photo-lazy/layersOverPhoto.ts',
    'src/ui/canvas/restore-old-photo-lazy/photoAsSeen.ts',
    'src/ui/canvas/restore-old-photo-lazy/readOpenPhoto.ts',
    'src/ui/dialogs/PhotoSheetParts.tsx',
    'src/ui/dialogs/photoPress.ts',
  ],
  // The fill itself, where it runs on the page: a healing stroke's surface, and the specks Ask cleans.
  'menu-rare-fill-texture': ['src/lib/fill/textureFill.ts', 'src/lib/fill/textureFillWasm.ts'],
  // Fills small marks from what is round them: for Find Specks and Touch Up Portrait.
  'menu-rare-fill-specks': [
    'src/lib/specks/speckPatches.ts',
    'src/ui/canvas/find-specks-lazy/speckWorkerHost.ts',
  ],
  // The writer of a ZIP of any size, for Convert Photos and for the export of many projects.
  'menu-rare-stored-zip': ['src/lib/export/storedZip.ts'],
  // Projects ▸ Storage ▸ Safety Copies: what copies into the folder and brings back. It loads when a folder is in use.
  'menu-rare-safety-copies-run': [
    'src/lib/library/safetyCopies/copyContent.ts',
    'src/lib/library/mergeBrandKits.ts',
    'src/lib/library/safetyCopies/copyProject.ts',
    'src/lib/library/safetyCopies/ownThingsFolder.ts',
    'src/lib/library/safetyCopies/pairPhotos.ts',
    'src/lib/library/safetyCopies/safetyCopyFolder.ts',
    'src/ui/projects/safety-copies-lazy/bringBackProject.ts',
    'src/ui/projects/safety-copies-lazy/bringUpToDate.ts',
    'src/ui/projects/safety-copies-lazy/ownThingsHere.ts',
    'src/ui/projects/safety-copies-lazy/ownThingsPast.ts',
    'src/ui/projects/safety-copies-lazy/unsavedPhotoFile.ts',
  ],
  // Its line on the Projects page and its window.
  'menu-rare-safety-copies': [
    'src/lib/library/safetyCopies/ownThings.ts',
    'src/ui/projects/safety-copies-lazy/SafetyCopies.tsx',
    'src/ui/projects/safety-copies-lazy/SafetyCopiesDialog.tsx',
    'src/ui/projects/safety-copies-lazy/safetyCopiesCopy.ts',
    'src/ui/projects/safety-copies-lazy/safetyCopiesDb.ts',
    'src/ui/projects/safety-copies-lazy/safetyCopiesStore.ts',
  ],
  // The second copy of what localStorage holds. Every start asks for it once the first screen is on its way.
  'menu-rare-storage-diary': [
    'src/lib/platform/storageDiary.ts',
  ],
  // Picks the best, dark or soft photos of a project. The review and the automation bridge ask for it, both on demand.
  'menu-rare-photo-triage': [
    'src/lib/library/projectPhotoTriageRun.ts',
  ],
  // Why a photo needs a look, in a few words: a Look's results and Ask's set say the same ones, and neither loads the other for them.
  'menu-rare-need-you-words': [
    'src/ui/projects/catalogue-flow/needYouCopy.ts',
    'src/ui/projects/catalogue-flow/needYouGroups.ts',
  ],
  // File ▸ Convert Photos: its window, and the host of its workers. What reads and writes the photos is in the workers.
  'menu-rare-convert-photos': [
    'src/lib/export/convertPhotos/convertDelivery.ts',
    'src/lib/export/convertPhotos/convertPhotosModel.ts',
    'src/lib/export/convertPhotos/convertSession.ts',
    'src/ui/dialogs/convertPhotos/ConvertCompare.tsx',
    'src/ui/dialogs/convertPhotos/ConvertPhotoRow.tsx',
    'src/ui/dialogs/convertPhotos/ConvertPhotosDialog.tsx',
    'src/ui/dialogs/convertPhotos/ConvertSettingsRail.tsx',
    'src/ui/dialogs/convertPhotos/convertPhotosCopy.ts',
    'src/ui/dialogs/convertPhotos/convertedFiles.ts',
    'src/ui/dialogs/convertPhotos/readPhotos.ts',
    'src/ui/dialogs/convertPhotos/useBlobUrl.ts',
  ],
  // Filter ▸ Color ▸ Learn From a Pair: its window, and the host of its worker, which works the steps out.
  'menu-rare-learn-from-pair': [
    'src/ui/dialogs/learn-from-pair-lazy/LearnFromPairDialog.tsx',
    'src/ui/dialogs/learn-from-pair-lazy/layStepsDown.ts',
    'src/ui/dialogs/learn-from-pair-lazy/learnFromPairCopy.ts',
    'src/ui/dialogs/learn-from-pair-lazy/pairPhotos.ts',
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
    'src/ui/canvas/sky-lazy/keepSky.ts',
    'src/ui/canvas/sky-lazy/SkyMoodDialog.tsx',
    'src/ui/canvas/sky-lazy/skyMoodCopy.ts',
  ],
  // Filter ▸ Color ▸ Quiet a Thing…: its window, off-thread mask finishing, and OKLab surround-matching math.
  'menu-rare-quiet-thing': [
    'src/ui/canvas/quiet-thing-lazy/quietThingMath.ts',
    'src/ui/canvas/quiet-thing-lazy/quietThingMask.worker.ts',
    'src/ui/canvas/quiet-thing-lazy/QuietThingDialog.tsx',
    'src/ui/canvas/quiet-thing-lazy/keepQuietThings.ts',
    'src/ui/canvas/quiet-thing-lazy/quietThingCopy.ts',
    'src/ui/canvas/quiet-thing-lazy/quietThingRules.ts',
  ],
  // The windows above, run by a program that brings the values along (`commandValues/look.ts`). Each loads its own part.
  'menu-rare-look-commands': ['src/ui/canvas/look-commands-lazy/lookCommands.ts', 'src/ui/canvas/look-commands-lazy/subjectInBox.ts', 'src/ui/canvas/look-commands-lazy/photoMapCommands.ts', 'src/lib/photoMap/partExpression.ts', 'src/lib/photoMap/photoMapWork.ts', 'src/lib/selection/boxCutout.ts', 'src/lib/vector/traceColor.ts'],
  // Crop to Shape, Crop to Box and Rotate Image by Angle when a program gives their values (`commandValues/canvas.ts`).
  'menu-rare-crop-commands': ['src/ui/dialogs/cropGeometryCommands.ts'],
  // Vertical perspective and roll detection for Crop's Auto: loaded only when Auto runs.
  'menu-rare-sure-perspective': ['src/tools/surePerspective.ts'],
  // Quick photo edits from Search Commands and automation: shares Ask's measured compiler, loaded on demand.
  'menu-rare-quick-photo-edit': ['src/ui/canvas/quickPhotoEdit.ts', 'src/ui/canvas/quickPhotoEdit.worker.ts'],
  // What the reviews of the Adjust panel (Blend If, Channel Mixer, colors, gradient ramps, reused settings) have in common.
  'menu-rare-adjust-reviews': ['src/ui/panels/adjust/propertiesReviewPresentation.ts'],
  // What a selected shape or path shows in the Adjust panel, and Direct Selection's options. The options bar fetches them
  // with the Shape and Pen tools, before there is a shape to select.
  'menu-rare-vector-edit': [
    'src/lib/vector/vectorAnchorEdit.ts',
    'src/lib/vector/vectorPanelOptions.ts',
    'src/ui/icons/glyphs/strokeStyle.ts',
    'src/ui/layout/DirectSelectOptions.tsx',
    'src/ui/layout/VectorAnchorGeometryHost.tsx',
    'src/ui/layout/directSelectOptionsCopy.ts',
    'src/ui/layout/useVectorAnchorGeometryWorkflow.ts',
    'src/ui/layout/vectorAnchorGeometryCopy.ts',
    'src/ui/panels/adjust/VectorSection.tsx',
    'src/ui/panels/adjust/VectorShapeStyleSection.tsx',
    'src/ui/panels/adjust/VectorStyleControls.tsx',
    'src/ui/panels/adjust/useVectorStyleTarget.ts',
    'src/ui/panels/adjust/vectorSectionCopy.ts',
    'src/ui/panels/adjust/vectorStepGesture.ts',
  ],
  // The small map of the photo: the Navigator panel, and the card over the canvas.
  'menu-rare-navigator': [
    'src/lib/shell/navigatorPanelView.ts',
    'src/lib/shell/zoomSlider.ts',
    'src/ui/canvas/overlay/CanvasNavigatorCard.tsx',
    'src/ui/panels/NavigatorMap.tsx',
    'src/ui/panels/NavigatorPanel.tsx',
    'src/ui/panels/NavigatorViewMemory.tsx',
    'src/ui/panels/navigatorViewMemoryCopy.ts',
    'src/ui/panels/navigatorViewMemoryModel.ts',
    'src/ui/panels/useNavigatorViewMemory.ts',
  ],
  // Compare: the photo as it was opened, and the even pixels every comparison is drawn with. Moving Picture reads it too.
  'menu-rare-opened-photo': [
    'src/lib/effect/openedPhotoPicture.ts',
    'src/lib/effect/openedPhotoPlacement.ts',
    'src/ui/canvas/overlay/OpenedPhotoBefore.tsx',
    'src/ui/canvas/overlay/evenPhotoPixels.ts',
  ],
  // The open photo in the tiles of Looks and adjustments, and an adjusted layer in its row: until they are stored, the
  // tiles show names and the row the layer without its adjustments.
  'menu-rare-small-pictures': ['src/lib/selection/photoModelKey.ts', 'src/lib/shell/smallPhotoPictures.ts'],
  // The marks that show on the photo where a suggested step would work, while the pointer rests on its button.
  'menu-rare-place-marks': ['src/ui/canvas/overlay/placePreview.ts'],
  'menu-rare-contact-shadow': ['src/lib/layer/contactShadow.ts'],
  // The separate pieces of a mask: contact shadows, cutouts and the checks of a project ask for them.
  // With them two leaves that Ask, the hand and the filters read too.
  // Read only after a photo could not be opened.
  'menu-rare-jpeg-without-end': ['src/lib/image/jpegWithoutEnd.ts'],
  'menu-rare-mask-pieces': ['src/lib/hand/touched.ts', 'src/lib/photoBlurShape.ts', 'src/lib/pixelOps/connectedComponents.ts'],
  // Checks whether an opened OpenRaster file matches its saved finished picture.
  'menu-rare-openraster-check': [
    'src/ui/canvas/hooks/openRasterLooksDifferent.ts',
    'src/ui/canvas/hooks/openRasterLooksDifferent.worker.ts',
  ],
  // Puts a Photoshop file on screen and holds its layers against its finished picture, with the measure OpenRaster uses too.
  'menu-rare-photoshop-layers': ['src/ui/canvas/hooks/openRasterPixelDiff.ts', 'src/ui/canvas/hooks/photoshopLayersOnScreen.ts'],
  // Pure worker-safe choice and cleanup math for the cut-out object finder: dynamically loaded by subjectCutout.worker.
  // Ask's photo tools: loaded only in the Mac app, when a wish is about photos and the engine answers.
  'menu-rare-ask-steps': [
    'src/lib/automation/askChain/givenBack.ts',
    'src/lib/automation/askChain/ground.ts',
    'src/lib/automation/askChain/keyed.ts',
    'src/lib/automation/askChain/maskReport.ts',
    'src/lib/automation/askChain/part.ts',
    'src/lib/automation/askChain/places.ts',
    'src/lib/automation/askChain/shown.ts',
    'src/lib/automation/askChain/words.ts',
    'src/lib/automation/askDesk/better.ts',
    'src/lib/automation/askDesk/desk.ts',
    'src/lib/automation/askDesk/facts.ts',
    'src/lib/automation/askDesk/freshEye.ts',
    'src/lib/automation/askDesk/handOver.ts',
    'src/lib/automation/askDesk/isOver.ts',
    'src/lib/automation/askDesk/page.ts',
    'src/lib/automation/askDesk/ruled.ts',
    'src/lib/automation/askDesk/takeDesk.ts',
    'src/lib/automation/askDesk/talk.ts',
    'src/lib/automation/askDesk/talkInWords.ts',
    'src/lib/automation/askDesk/tries.ts',
    'src/lib/automation/askDesk/waits.ts',
    'src/lib/automation/askDesk/whoGoes.ts',
    'src/lib/automation/askLook/again.ts',
    'src/lib/automation/askLook/better.ts',
    'src/lib/automation/askLook/checked.ts',
    'src/lib/automation/askLook/edges.ts',
    'src/lib/automation/askLook/faint.ts',
    'src/lib/automation/askLook/look.ts',
    'src/lib/automation/askLook/mendPlace.ts',
    'src/lib/automation/askLook/mended.ts',
    'src/lib/automation/askLook/outline.ts',
    'src/lib/automation/askLook/pairs.ts',
    'src/lib/automation/askLook/partOf.ts',
    'src/lib/automation/askLook/signs.ts',
    'src/lib/automation/askLook/steps.ts',
    'src/lib/automation/askLook/told.ts',
    'src/lib/automation/askLook/turned.ts',
    'src/lib/automation/askLook/weighed.ts',
    'src/lib/automation/askRoad/acrossEdge.ts',
    'src/lib/automation/askRoad/aside.ts',
    'src/lib/automation/askRoad/bestLeft.ts',
    'src/lib/automation/askRoad/boughtOutlines.ts',
    'src/lib/automation/askRoad/clearAway.ts',
    'src/lib/automation/askRoad/clearAwayAside.ts',
    'src/lib/automation/askRoad/clearMark.ts',
    'src/lib/automation/askRoad/contract.ts',
    'src/lib/automation/askRoad/cropCuts.ts',
    'src/lib/automation/askRoad/cropTold.ts',
    'src/lib/automation/askRoad/cutOut.ts',
    'src/lib/automation/askRoad/edgeOnce.ts',
    'src/lib/automation/askRoad/emptied.ts',
    'src/lib/automation/askRoad/evenGround.ts',
    'src/lib/automation/askRoad/fillFaults.ts',
    'src/lib/automation/askRoad/finishedIn.ts',
    'src/lib/automation/askRoad/freeFirst.ts',
    'src/lib/automation/askRoad/goalChecks.ts',
    'src/lib/automation/askRoad/goodEnough.ts',
    'src/lib/automation/askRoad/imagine.ts',
    'src/lib/automation/askRoad/lightMoved.ts',
    'src/lib/automation/askRoad/neverOut.ts',
    'src/lib/automation/askRoad/opaque.ts',
    'src/lib/automation/askRoad/overLook.ts',
    'src/lib/automation/askRoad/overLookAside.ts',
    'src/lib/automation/askRoad/passes.ts',
    'src/lib/automation/askRoad/road.ts',
    'src/lib/automation/askRoad/shadowThere.ts',
    'src/lib/automation/askRoad/softSeam.ts',
    'src/lib/automation/askRoad/strange.ts',
    'src/lib/automation/askRoad/tracedByHand.ts',
    'src/lib/automation/askRoad/tracedMark.ts',
    'src/lib/automation/askRoad/unasked.ts',
    'src/lib/automation/askRoad/withoutHoles.ts',
    'src/lib/automation/askRoad/withoutOne.ts',
    'src/lib/automation/askRoad/wrongIn.ts',
    'src/lib/automation/crafts/providerBreaker.ts',
    'src/lib/automation/cutTool/cleanEdge.ts',
    'src/lib/automation/cutTool/evenRim.ts',
    'src/lib/automation/cutTool/eyePages.ts',
    'src/lib/automation/cutTool/cutEye.ts',
    'src/lib/automation/cutTool/cutOut.ts',
    'src/lib/automation/cutTool/cutOutAside.ts',
    'src/lib/automation/cutTool/cutReport.ts',
    'src/lib/automation/cutTool/found.ts',
    'src/lib/automation/cutTool/grown.ts',
    'src/lib/automation/cutTool/mendCut.ts',
    'src/lib/automation/cutTool/rimCheck.ts',
    'src/lib/automation/cutTool/roughLine.ts',
    'src/lib/automation/cutTool/samCutFinder.ts',
    'src/lib/automation/cutTool/samLooks.ts',
    'src/lib/automation/cutTool/settleCut.ts',
    'src/lib/automation/cutTool/spots.ts',
    'src/lib/automation/cutTool/stand.ts',
    'src/lib/automation/cutTool/sureCut.ts',
    'src/lib/automation/imagine/blend.ts',
    'src/lib/automation/imagine/changed.ts',
    'src/lib/automation/imagine/lay.ts',
    'src/lib/automation/imagine/letters.ts',
    'src/lib/automation/imagine/moved.ts',
    'src/lib/automation/imagine/places.ts',
    'src/lib/automation/imagine/plane.ts',
    'src/lib/automation/imagine/real.ts',
    'src/lib/automation/imagine/sort.ts',
    'src/lib/automation/imagine/takeOver.ts',
    'src/lib/automation/imagine/tone.ts',
    'src/lib/automation/programBox/kit/clear.ts',
    'src/lib/automation/programBox/kit/clearMask.ts',
    'src/lib/automation/programBox/kit/contact.ts',
    'src/lib/automation/programBox/kit/enlarge.ts',
    'src/lib/automation/programBox/kit/maskColors.ts',
    'src/lib/automation/programBox/kit/maskEven.ts',
    'src/lib/automation/programBox/kit/maskOf.ts',
    'src/lib/automation/programBox/kit/maskPixels.ts',
    'src/lib/automation/programBox/kit/newGround.ts',
    'src/lib/automation/programBox/kit/photoTools.ts',
    'src/lib/automation/programBox/kit/mainColor.ts',
    'src/lib/automation/programBox/kit/mainTones.ts',
    'src/lib/automation/programBox/kit/places.ts',
    'src/lib/automation/programBox/kit/pulledLine.ts',
    'src/lib/automation/programBox/kit/rimPath.ts',
    'src/lib/automation/programBox/kit/strokes.ts',
    'src/lib/automation/programBox/kit/withoutHaze.ts',
    'src/lib/automation/programBox/kit/setting.ts',
    'src/lib/automation/programBox/kit/sheet.ts',
    'src/lib/automation/programBox/kit/standing.ts',
    'src/lib/automation/programBox/kit/things.ts',
    'src/lib/automation/programBox/kit/tones.ts',
    'src/lib/automation/programBox/kit/traced.ts',
    'src/lib/automation/programBox/kit/outline.ts',
    'src/lib/automation/programBox/kit/whole.ts',
    'src/ui/canvas/ask-face-lazy/hardLimits.ts',
    'src/ui/canvas/ask-face-lazy/hardRoad.ts',
    'src/ui/canvas/ask-face-lazy/photoPorts.ts',
    'src/ui/canvas/ask-face-lazy/photoRoad.ts',
  ],
  // What Ask's photo tools and a set both use: pictures, masks and the way to the engine.
  'menu-rare-ask-pictures': [
    'src/lib/automation/askChain/lifted.ts',
    'src/lib/automation/askChain/memory.ts',
    'src/lib/automation/askChain/picture.ts',
    'src/lib/automation/askChain/stepsTo.ts',
    'src/lib/automation/askChain/types.ts',
    'src/lib/automation/askChain/wholeness.ts',
    'src/lib/automation/askSet/coverAside.ts',
    'src/lib/automation/askSet/coverAt.ts',
    'src/lib/automation/generalImage/chainClient.ts',
    'src/lib/automation/programBox/kit/pictures.ts',
    'src/lib/automation/programBox/kit/resample.ts',
    'src/ui/canvas/ask-face-lazy/cutterHere.ts',
  ],
  // How a set's photos are cut out and measured: loaded once one is made.
  'menu-rare-ask-set-photo': [
    'src/lib/automation/askSet/keptCuts.ts',
    'src/lib/automation/askSet/knowCutAside.ts',
    'src/lib/automation/askSet/lookAtCut.ts',
    'src/lib/automation/askSet/mostLost.ts',
    'src/lib/automation/askSet/photoFacts.ts',
    'src/lib/automation/askSet/plainAside.ts',
    'src/lib/automation/askSet/setPorts.ts',
    'src/ui/automation/agentRun/setRun/setCutters.ts',
    'src/ui/canvas/segmentation-lazy/restingFinder.ts',
  ],
  // One look over a set, from Ask on a project: loaded only in the Mac app started with `--program-box`.
  'menu-rare-ask-set-run': [
    'src/lib/automation/askSet/byGround.ts',
    'src/lib/automation/askSet/kit.ts',
    'src/lib/automation/askSet/madeBy.ts',
    'src/lib/automation/askSet/measure.ts',
    'src/lib/automation/askSet/runSet.ts',
    'src/lib/automation/askSet/sheets.ts',
    'src/lib/automation/askSet/sideBySide.ts',
    'src/lib/automation/askSet/three.ts',
    'src/lib/automation/askSet/types.ts',
    'src/lib/automation/askSet/words.ts',
    'src/lib/automation/programBox/kit/things.ts',
    'src/ui/automation/agentRun/setRun/SetRunCard.tsx',
    'src/ui/automation/agentRun/setRun/keepAskFiles.ts',
    'src/ui/automation/agentRun/setRun/setRunAskParts.ts',
    'src/ui/automation/agentRun/setRun/atOnceHere.ts',
    'src/ui/automation/agentRun/setRun/fetchLacks.ts',
    'src/ui/automation/agentRun/setRun/setRunCopy.ts',
    'src/ui/automation/agentRun/setRun/setRunDesk.ts',
    'src/ui/automation/agentRun/setRun/setRunHears.ts',
    'src/ui/automation/agentRun/setRun/setRunJob.ts',
    'src/ui/automation/agentRun/setRun/setRunKeep.ts',
    'src/ui/automation/agentRun/setRun/setRunPhotos.ts',
    'src/ui/automation/agentRun/setRun/setRunStore.ts',
    'src/ui/automation/agentRun/setRun/setRunWords.ts',
  ],
  // Any other work on many photos, worked out once: loaded when such a set is sent.
  'menu-rare-ask-set-once': [
    'src/lib/automation/askDesk/forAll.ts',
    'src/lib/automation/askSet/onceForAll.ts',
    'src/lib/automation/askSet/unlike.ts',
    'src/ui/automation/agentRun/setRun/onceHands.ts',
  ],
  'menu-rare-ask-object-finder': [
    'src/ui/canvas/cutout-finder/subjectObjectCutoutChoice.ts',
  ],
  // Shared cut-out object finder orchestration and visit-scoped menu prompt: loaded only when a cut-out runs.
  'menu-rare-subject-object-finder': [
    'src/ui/canvas/cutout-finder/menuCutoutFinderQuestion.ts',
    'src/ui/canvas/cutout-finder/subjectObjectFinder.ts',
  ],
  // Ask's cut-out object finder one-time download line in Ask's rail.
  'menu-rare-ask-object-finder-ui': [
    'src/ui/automation/agentRun/creative/partner/AskCutoutFinderAsk.tsx',
    'src/ui/automation/agentRun/creative/partner/namedThing.ts',
  ],
  // Select ▸ Replace Background ▸ Photo…: places another photo behind the cut-out and fits light, softness, grain and shadow.
  'menu-rare-backdrop-photo': [
    'src/ui/canvas/backdrop-photo-lazy/PhotoBackdropSection.tsx',
    'src/ui/canvas/backdrop-photo-lazy/photoBackdropFit.ts',
    'src/ui/canvas/backdrop-photo-lazy/photoBackdropSession.ts',
  ],
  // Lens Correction's Auto: fits one radial bend off-thread from long opposite edges; loaded only when Auto is clicked.
  'menu-rare-auto-lens-correction': [
    'src/tools/autoLensCorrection.ts',
    'src/tools/autoLensCorrectionClient.ts',
    'src/tools/autoLensCorrection.worker.ts',
  ],
  // Filter ▸ Color ▸ Match Color to Reference: off-thread Oklab 3D LUT computation.
  'menu-rare-match-color-cube': [
    'src/ui/canvas/overlay/matchColorCube.worker.ts',
    'src/ui/canvas/overlay/matchColorCubeWorkerClient.ts',
  ],
  // A product's outline drawn on the photo's own edge: the worker that runs a look over a project loads it with its first outline.
  'menu-rare-outline-edge': [
    'src/lib/marketplace/outlineAtFullSize.ts',
  ],
  // Strip-wise composite readback shared by heavy preview windows so none pulls in menu-rare-seen-photo.
  'menu-rare-read-strips': [
    'src/ui/canvas/readCompositeStrips.ts',
  ],
  // Quiet status line shown only when a disk-backed Undo/Redo takes over half a second or queues an older step.
  'menu-rare-history-replay-notice': [
    'src/ui/layout/HistoryReplayNotice.tsx',
    'src/ui/layout/historyReplaySentence.ts',
  ],
  // The crash copy of words being typed on the photo: loaded with the first open text, or with a restored photo.
  'menu-rare-typed-words': [
    'src/ui/canvas/hooks/inlineTextDraftFollow.ts',
    'src/ui/canvas/hooks/inlineTextDraftRestore.ts',
    'src/ui/canvas/hooks/inlineTextDraftStore.ts',
  ],
  // Judges a stroke that changed nothing, and says when its layer is empty.
  'menu-rare-empty-layer': [
    'src/ui/canvas/hooks/emptyLayerStroke.ts',
  ],
  // Saving a photo whose layers together are too large to hold: only Macs with 16 GB or more do.
  'menu-rare-stream-save': [
    'src/lib/library/streamProjectDocument.ts',
    'src/ui/canvas/hooks/streamPhotoAtSave.ts',
  ],
} as const;
