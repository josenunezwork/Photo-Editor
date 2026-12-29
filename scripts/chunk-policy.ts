// Reachability-aware manualChunks policy (IMP19 Lane F, F4).
//
// The blanket `@radix-ui` → 'radix' / `lucide-react` → 'icons' rules in
// vite.config.ts force EVERY member of those packages into the two preloaded
// cache chunks, including members imported only by lazy surfaces (panels, the
// Slider primitive chunk, automation workspaces). This helper answers the one
// question the policy needs: is a module linked to an entry module by a chain
// of STATIC imports? If yes it belongs in the preloaded chunk; if it is only
// ever reached through a dynamic-import boundary it can live in a `-lazy`
// sibling chunk that Vite never emits a `<link rel="modulepreload">` for —
// the bytes leave the boot set without leaving the offline precache.
//
// Pure and injectable (the `scripts/sw-build.ts` precedent): no DOM, no I/O,
// no Rollup import — the caller passes a lookup, so tests drive the walk with
// hand-built graphs. Rollup's `ModuleInfo` satisfies `ChunkPolicyModuleInfo`
// structurally, so vite.config.ts passes its `getModuleInfo` straight in.

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Module Lookup Types            — The injected graph lookup every rule reads.
//   2. Shared and Boot Source Lists   — Sources pinned to the runtime, first-use and editor boot chunks.
//   3. On-Demand Chunk Names          — Fail-closed names (and a few source lists) of chunks loaded on first use.
//   4. Chunk Name to Output Root      — Which folder each on-demand chunk and worker file is emitted to.
//   5. Startup Reachability           — Which modules and icons start-up code reaches by static import, then the later roots.
// Search for "── N." to jump.
// ─────────────────────────────────────────────────────────────────────────────

import { EDITOR_BOOT_COLOCATION_DOMAIN_SOURCE_PATHS } from './chunk-policy-boot-colocation';
import { LATER_EDIT_SOURCE_PATHS } from './chunk-policy-photo-edits';
import { PROJECT_WORK_SOURCE_PATHS } from './chunk-policy-project-work';
import { SHARED_EDIT_SOURCE_PATHS } from './chunk-policy-shared-edits';
import { IMAGE_ENGINE_ASK_SOURCE_PATHS } from './image-engine-program-paths';

// ── 1. Module Lookup Types ───────────────────────────────────────────────────

export interface ChunkPolicyModuleInfo {
  readonly isEntry: boolean;
  /** Modules that STATICALLY import this one — the edges the walk follows. */
  readonly importers: readonly string[];
  /** Modules that only dynamic-import this one — deliberately NOT traversed. */
  readonly dynamicImporters: readonly string[];
  /** The transformed source, when the build has it; `startupIconFiles` reads import names from it. */
  readonly code?: string | null;
  /** What the module imports with a plain `import` and with `import()`; only `createCanvasChunkRule` reads them. */
  readonly importedIds?: readonly string[];
  readonly dynamicallyImportedIds?: readonly string[];
}

export type GetChunkPolicyModuleInfo = (id: string) => ChunkPolicyModuleInfo | null;

// ── 2. Shared and Boot Source Lists ──────────────────────────────────────────

/**
 * The automation host loads these shared modules at startup: the job records, the recipes and the project's documents,
 * which the project screens read too. Keeping its contracts here prevents Rollup from grouping them with an optional
 * runner whose dependencies would then have to initialize before the editor opens. What runs the jobs is `menu-rare-job-runner`.
 */
export const AUTOMATION_RUNTIME_SOURCE_PATHS = Object.freeze([
  'src/automationRuntime/AutomationRoot.tsx',
  'src/lib/automation/core/budgets.ts',
  'src/lib/automation/core/fnv1a64.ts',
  'src/lib/automation/core/planningGoalSafety.ts',
  'src/lib/automation/core/sourceFileWitness.ts',
  'src/lib/automation/guards.ts',
  'src/lib/automation/project/jobs/adaptiveResolver.ts',
  'src/lib/automation/project/jobs/batchResultPreviews.ts',
  'src/lib/automation/project/jobs/database.ts',
  'src/lib/automation/project/jobs/goalEnvelope.ts',
  'src/lib/automation/project/jobs/projectBatchReport.ts',
  'src/lib/automation/project/jobs/projectMethodTypes.ts',
  'src/lib/automation/project/jobs/types.ts',
  'src/lib/automation/project/lookPresetSnapshots.ts',
  'src/lib/automation/project/projectBatchActionPolicy.ts',
  'src/lib/automation/project/projectMissionScope.ts',
  'src/lib/automation/project/projectTargetCriteria.ts',
  'src/lib/automation/recipe/builtInRecipes.ts',
  'src/lib/automation/recipe/recipeStorage.ts',
  'src/lib/automation/recipe/recipeTypes.ts',
  'src/lib/automation/recipe/recipeValidation.ts',
  'src/lib/library/creativeCompanionActions.ts',
  'src/lib/library/libraryVersionActions.ts',
  'src/lib/library/projectDocuments.ts',
  'src/lib/library/projectPhotoOpenLock.ts',
  'src/lib/library/projectSnapshotExtras.ts',
  'src/lib/library/projectStats.ts',
  'src/lib/library/storageUsage.ts',
  'src/lib/library/thumbnailSizing.ts',
  'src/state/automationJobsStore.ts',
  'src/ui/projects/projectAskPhotoHistory.ts',
  'src/ui/projects/projectDocumentLinkage.ts',
] as const);

/** Both bring work back: the stored recovery copies, read right after the first screen, and the source of a tab whose WebGL context is lost. */
export const WORK_RECOVERY_SOURCE_PATHS = Object.freeze([
  'src/lib/platform/sessionRecovery.ts',
  'src/ui/canvas/hooks/contextRestoreSource.ts',
] as const);

/**
 * Optional parts the worker stores in the background (`menu-rare-lazy/*` in offline-plan.ts), each behind its own
 * `import()`. The search words have their own chunk because Ask reads them and must not load the palette for them.
 */
export const BACKGROUND_FEATURE_SOURCE_PATHS = Object.freeze({
  ...LATER_EDIT_SOURCE_PATHS,
  ...PROJECT_WORK_SOURCE_PATHS,
  ...SHARED_EDIT_SOURCE_PATHS,
  // By itself: the desktop Power screen reads it as well as Ask, and must not load the engine for it.
  'menu-rare-agy-plan': ['src/lib/shell/agyPlan.ts'],
  'menu-rare-badges': [
    'src/lib/badge/badgeColors.ts',
    'src/lib/badge/badgeDesigns.ts',
    'src/lib/badge/badgeWords.ts',
    'src/lib/badge/calmCorner.ts',
    'src/ui/badges/BadgeDrawing.tsx',
    'src/ui/badges/BadgePanel.tsx',
    'src/ui/badges/addBadge.ts',
    'src/ui/badges/makeBadge.ts',
  ],
  // The Layer menu's windows without the window, for a program that gives their values.
  'menu-rare-layer-command': ['src/ui/dialogs/chooseLayerCommand.ts', 'src/ui/dialogs/layerCommandRun.ts'],
  // Export and Open Documents without their windows, for a program that gives their values.
  'menu-rare-file-command': ['src/ui/dialogs/fileCommandRun.ts'],
  'menu-rare-back-to-original': ['src/ui/projects/photosBackToOriginal.ts'],
  'menu-rare-measure': ['src/ui/canvas/measure/MeasureOptionsBar.tsx', 'src/ui/canvas/measure/MeasureOverlay.tsx', 'src/ui/canvas/measure/makeSizeLine.ts', 'src/ui/canvas/measure/measureEdgeSnap.ts', 'src/ui/canvas/measure/measureUnits.ts', 'src/ui/canvas/measure/sizeLineActions.ts', 'src/ui/canvas/measure/sizeLineStyle.ts'],
  'menu-rare-save-all': ['src/ui/projects/saveAllPhotos.ts'],
  'menu-rare-put-behind': ['src/ui/canvas/put-behind-lazy/PutBehind.tsx', 'src/ui/canvas/put-behind-lazy/thingUnderPress.ts', 'src/ui/canvas/put-behind-lazy/inFrontEdge.ts', 'src/ui/canvas/put-behind-lazy/readEdge.ts', 'src/ui/ModelQuestionCard.tsx'],
  'menu-rare-shop-ready': [
    'src/lib/layer/shopReadyPlan.ts',
    'src/ui/canvas/shop-ready-lazy/ShopReadyCard.tsx',
    'src/ui/canvas/shop-ready-lazy/canvasMasks.ts',
    'src/ui/canvas/shop-ready-lazy/cutoutOnGround.ts',
    'src/ui/canvas/shop-ready-lazy/measureShopReady.ts',
    'src/ui/canvas/shop-ready-lazy/secondLook.ts',
    'src/ui/canvas/shop-ready-lazy/shopReadyCopy.ts',
    'src/ui/canvas/shop-ready-lazy/shopReadyRun.ts',
  ],
  // The cutout worker looks for the skin with these files, so no page code may join them.
  'menu-rare-find-skin': [
    'src/ui/canvas/smooth-skin-lazy/findBlotches.ts',
    'src/ui/canvas/smooth-skin-lazy/findSkinRuntime.ts',
    'src/ui/canvas/smooth-skin-lazy/skinArea.ts',
  ],
  'menu-rare-smooth-skin': [
    'src/ui/canvas/smooth-skin-lazy/findSkin.ts',
    'src/ui/canvas/smooth-skin-lazy/smoothSkinCopy.ts',
    'src/ui/canvas/smooth-skin-lazy/smoothSkinRun.ts',
  ],
  'menu-rare-shop-ready-project': [
    'src/ui/projects/shop-ready-lazy/ProjectShopReadyDialog.tsx',
    'src/ui/projects/shop-ready-lazy/offscreenShopReady.ts',
    'src/ui/projects/shop-ready-lazy/projectShopReadyCopy.ts',
    'src/ui/projects/shop-ready-lazy/projectShopReadyRun.ts',
    'src/ui/projects/shop-ready-lazy/startProjectShopReady.ts',
  ],
  // The Add adjustment list shows plain names until they are stored.
  'menu-rare-adjustment-pictures': ['src/ui/panels/adjust/adjustmentExamples.ts'],
  'menu-rare-filter-gallery': ['src/ui/dialogs/FilterGallery.tsx', 'src/ui/dialogs/filterGalleryPictures.ts'],
  // The font button shows its font without them.
  'menu-rare-fonts': ['src/lib/shell/fontCatalogList.ts', 'src/lib/shell/fontShelf.ts', 'src/ui/panels/FontList.tsx', 'src/ui/panels/adjust/textPreviewFrame.ts'],
  'menu-rare-type-styles': ['src/ui/panels/adjust/TextStylePictures.tsx'],
  // Texts and shapes changed together: words in their shape, copies of a badge, one color for several.
  'menu-rare-words-in-shape': [
    'src/lib/color/inkThatReads.ts',
    'src/state/badgeCopies.ts',
    'src/state/labelGround.ts',
    'src/state/photoUnderWords.ts',
    'src/state/textInShape.ts',
    'src/ui/panels/color/colorSelectedLayers.ts',
    'src/ui/panels/color/recolorTogether.ts',
  ],
  'menu-rare-command-words': [
    'src/lib/command/commandAliases.ts',
    'src/lib/command/commandPalette.ts',
    'src/lib/command/commandPaletteCopy.ts',
    'src/lib/command/commandSentence.ts',
    'src/lib/command/learned/commandReader.ts',
    'src/lib/command/learned/learnedCommands.ts',
    'src/lib/command/learned/loadCommandReader.ts',
    'src/lib/command/recentToolWords.ts',
    'src/lib/command/searchWishes.ts',
    'src/lib/command/searchWords.ts',
    'src/lib/shell/askWorkspaceDraft.ts',
  ],
  'menu-rare-palette': [
    'src/lib/command/commandPaletteRequestProbe.ts',
    'src/lib/command/commandPaletteSearch.ts',
    'src/lib/shell/favoriteCommands.ts',
    'src/ui/layout/CommandPalette.tsx',
    'src/ui/icons/glyphs/commandGlyphs.ts',
    'src/ui/icons/glyphs/quickEdit.ts',
    'src/ui/layout/commandPaletteAgentOffer.ts',
    'src/ui/layout/commandPaletteGlyph.ts',
    'src/ui/layout/commandPaletteNavigation.ts',
  ],
  // What only the planner's tool catalogue reads.
  'agent-provider': [
    'src/lib/automation/project/aiTreatmentPlanningContract.ts',
    'src/lib/automation/project/projectIntentPlan.ts',
    'src/lib/automation/project/projectIntentPlanningSchema.ts',
  ],
  // The choices a window offers, which the values of its command name too: neither brings the other along.
  'menu-rare-command-choices': [
    'src/lib/document/fillAndTrimChoices.ts',
    'src/lib/repairChoices.ts',
    'src/lib/shell/screenshotChoices.ts',
    'src/lib/sky/skyMoods.ts',
    'src/lib/vector/traceChoices.ts',
  ],
  // `window.gimpshopAutomation`, for scripts and agents. `AutomationRoot` loads it on every visit; no screen waits for it.
  'menu-rare-automation-bridge': [
    'src/automationRuntime/AutomationBridge.tsx',
    'src/lib/automation/generalImage/markedSpotHealContract.ts',
    'src/lib/automation/recipe/agentCapabilities.ts',
    'src/lib/automation/recipe/agentCommandSchema.ts',
    'src/lib/automation/recipe/agentPlaybook.ts',
    // The panel's report texts come along: `reports.ts` and they import each other.
    'src/lib/automation/recipe/automationPanelReports.ts',
    'src/lib/automation/recipe/automationRunReports.ts',
    'src/lib/automation/recipe/briefs.ts',
    'src/lib/automation/recipe/chooseLayerHint.ts',
    'src/lib/automation/recipe/commandValues/adjustments.ts',
    'src/lib/automation/recipe/commandValues/canvas.ts',
    'src/lib/automation/recipe/commandValues/file.ts',
    'src/lib/automation/recipe/commandValues/layer.ts',
    'src/lib/automation/recipe/commandValues/look.ts',
    'src/lib/automation/recipe/commandValues/repair.ts',
    'src/lib/automation/recipe/commandValues/sel.ts',
    'src/lib/automation/recipe/commands.ts',
    'src/lib/automation/recipe/creativeBriefPlan.ts',
    'src/lib/automation/recipe/designerLoopTaskPacks.ts',
    'src/lib/automation/recipe/editorCommandExecution.ts',
    'src/automationRuntime/pictureChange.ts',
    'src/lib/automation/recipe/editorCommandParameters.ts',
    'src/lib/automation/recipe/jobSheets.ts',
    'src/lib/automation/recipe/layerProgramCommand.ts',
    'src/lib/automation/recipe/llmToolManifest.ts',
    'src/lib/automation/recipe/localMethodCommand.ts',
    'src/lib/automation/recipe/lookArea.ts',
    'src/lib/automation/recipe/projectManagement.ts',
    'src/lib/automation/recipe/recipeSchemas.ts',
    'src/lib/automation/recipe/recipes.ts',
    'src/lib/automation/recipe/reports.ts',
    'src/lib/automation/recipe/sourceImage.ts',
    'src/lib/automation/recipe/status.ts',
    'src/lib/automation/recipe/taskPacks.ts',
    'src/lib/automation/recipe/tonePolicySchema.ts',
    'src/lib/automation/recipe/toolCallNames.ts',
    'src/lib/automation/recipe/validation.ts',
    'src/lib/shell/automationBlankDocument.ts',
    'src/ui/automation/shared/automationMutationExecutor.ts',
    'src/ui/automation/shared/openToolStateSnapshot.ts',
    'src/ui/automation/shared/automationProjectCommands.ts',
    'src/ui/automation/shared/librarySummaries.ts',
    'src/ui/layout/menuBar/adjustmentValueCommandRun.ts',
    'src/ui/layout/menuBar/recipePackText.ts',
  ],
  // Apart from its layers, which bring the Photoshop reader: the image workers load the decoder too, and no page code.
  'menu-rare-tiff': ['src/lib/image/tiffDecoder.ts'],
  'menu-rare-tiff-layers': ['src/lib/image/tiffLayers.ts'],
  'menu-rare-layered-file': ['src/ui/canvas/hooks/layeredFile.ts'],
  'menu-rare-tool-hint': [
    'src/ui/canvas/editor-coach-lazy/GestureDrawing.tsx',
    'src/ui/canvas/editor-coach-lazy/ToolHint.tsx',
    'src/ui/canvas/editor-coach-lazy/toolHintLessons.ts',
    'src/ui/canvas/editor-coach-lazy/toolHintMemory.ts',
    'src/ui/canvas/editor-coach-lazy/toolHintPlace.ts',
    // The cards behind the status bar's "?" and photo facts: one of them switches these hints.
    'src/lib/shell/paintToolStatus.ts',
    'src/lib/shell/statusBarFacts.ts',
    'src/ui/layout/StatusPopovers.tsx',
    'src/ui/layout/toolGestureRows.ts',
  ],
  // The top bar holds the seat; the picture in it arrives after the photo.
  'menu-rare-drag-out': [
    'src/ui/canvas/hooks/dragOutFile.ts',
    'src/ui/layout/PhotoDragOut.tsx',
    'src/ui/layout/photoDragOutCopy.ts',
  ],
  'menu-rare-openraster': ['src/lib/project/openRaster.ts'],
  'menu-rare-shape-outlines': ['src/lib/vector/shapeOutlines.ts'],
  'menu-rare-ready-shapes': ['src/lib/vector/readyShapes.ts', 'src/ui/layout/myShapes.ts', 'src/ui/layout/ReadyShapesMenu.tsx'],
  'menu-rare-svg': [
    'src/lib/image/svgPage.ts',
    'src/lib/image/svgPicture.ts',
    'src/lib/vector/svgPathData.ts',
    'src/lib/vector/svgShapes.ts',
    'src/ui/canvas/hooks/openSvg.ts',
  ],
  'menu-rare-svg-export': ['src/lib/project/svgCopy.ts', 'src/lib/project/svgExport.ts', 'src/ui/canvas/hooks/svgLayeredFile.ts'],
  // Opens what fits of a document that is too large to open whole.
  'menu-rare-oversized-open': [
    'src/lib/project/oversizedArchive.ts',
    'src/lib/project/oversizedDocument.ts',
    'src/lib/project/oversizedPng.ts',
    'src/ui/canvas/hooks/oversizedOpen.ts',
    'src/ui/dialogs/OversizedFileDialogHost.tsx',
    'src/ui/dialogs/oversizedFileCopy.ts',
  ],
  'menu-rare-saved-selection': [
    'src/ui/dialogs/SavedSelectionDialog.tsx',
    'src/ui/dialogs/SavedSelectionLoadWorkflowHost.tsx',
    'src/ui/dialogs/SavedSelectionManagementHost.tsx',
    'src/ui/dialogs/savedSelectionByValues.ts',
    'src/ui/dialogs/savedSelectionDialogCopy.ts',
    'src/ui/dialogs/savedSelectionLoadWorkflowCopy.ts',
    'src/ui/dialogs/savedSelectionReturn.ts',
  ],
  'menu-rare-shortcuts': ['src/ui/dialogs/ShortcutsDialog.copy.ts', 'src/ui/dialogs/ShortcutsDialog.tsx'],
  'menu-rare-canvas-dialogs': [
    'src/lib/document/trimScan.ts',
    'src/lib/shell/guideLayout.ts',
    'src/ui/dialogs/CanvasEdgesOnPhoto.tsx',
    'src/ui/dialogs/CanvasSizeDialog.tsx',
    'src/ui/dialogs/DuplicateLayerDialog.tsx',
    'src/ui/dialogs/FillDialog.tsx',
    'src/ui/dialogs/FrameMiniature.tsx',
    'src/ui/dialogs/NewGuideDialog.tsx',
    'src/ui/dialogs/PhotoFramePreview.tsx',
    'src/ui/dialogs/RotateImageDialog.tsx',
    'src/ui/dialogs/TextLayerDialog.copy.ts',
    'src/ui/dialogs/TextLayerDialog.tsx',
    'src/ui/dialogs/TrimDialog.tsx',
    'src/ui/dialogs/canvasCommandRuns.ts',
    'src/ui/dialogs/canvasEdgeDrag.ts',
    'src/ui/dialogs/fillPaint.ts',
    'src/ui/dialogs/layerDuplicateReviewCopy.ts',
    'src/ui/dialogs/layerDuplicateReviewModel.ts',
    'src/ui/dialogs/rareMenuBarDialogs.ts',
    'src/ui/dialogs/useRoomAroundPhoto.ts',
  ],
  // The Scopes and Channels panels: both read the same small sample of the photo.
  'menu-rare-scopes': [
    'src/lib/shell/channelRows.ts',
    'src/lib/shell/scopes.ts',
    'src/ui/panels/ChannelsPanel.tsx',
    'src/ui/panels/ScopeClippingOverlay.tsx',
    'src/ui/panels/ScopesPanel.tsx',
    'src/ui/panels/channelRestrictionCopy.ts',
    'src/ui/panels/channelSelection.ts',
    'src/ui/panels/compositeSample.ts',
    'src/ui/panels/scopePainter.ts',
  ],
  'menu-rare-sample-products': ['src/ui/hub/hubSampleProducts.ts'],
  // Read after a project run, by the coordinator, Ask and Methods; no screen waits for them.
  'menu-rare-project-context': [
    'src/lib/automation/project/context/contextNotesStore.ts',
    'src/lib/automation/project/context/contextTypes.ts',
    'src/lib/automation/project/context/contextWhyCopy.ts',
    'src/lib/automation/project/context/projectContext.ts',
    'src/lib/automation/project/context/projectInference.ts',
  ],
  // Loaded on every visit, so the worker has it from the first use on.
  'menu-rare-automation-host': [
    'src/automationRuntime/AutomationWorkspaceHost.tsx',
    'src/lib/automation/project/aiTreatmentEvents.ts',
    'src/ui/automation/aiTreatment/AiTreatmentRunOverlay.tsx',
    'src/ui/automation/jobs/activityExportWindow.ts',
    'src/ui/automation/jobs/automationJobsCopy.ts',
    'src/ui/automation/jobs/automationJobsViewModel.ts',
    'src/ui/automation/jobs/lookRunOpenChecks.ts',
    'src/ui/automation/jobs/useLookRunOpenChecks.ts',
    'src/ui/automation/shared/automationWorkspaceNavigation.ts',
  ],
  // Offers a download, so it needs the network anyway.
  'menu-rare-model-offer': ['src/ui/projects/away/ObjectModelAskLine.tsx'],
  'menu-rare-approved-mask': ['src/ui/canvas/pixelOps/spatialRegionalGaussianBlur.ts'],
  'menu-rare-designs': ['src/lib/design/designCatalog.ts', 'src/lib/design/designColorSets.ts', 'src/ui/designs/DesignColorStrip.tsx', 'src/ui/designs/DesignDrawing.tsx', 'src/ui/designs/DesignPickerDialog.tsx', 'src/ui/designs/createDesignDocument.ts', 'src/ui/designs/designSamplePhotos.ts'],
  // Runs in the decode worker, so it stays apart from the collage window, which would bring the whole editor into the worker.
  'menu-rare-collage-decode': ['src/lib/image/collageDecode.ts', 'src/lib/image/collagePhotoSize.ts'],
  'menu-rare-photo-layout': [
    'src/lib/image/collageDecodeSession.ts',
    'src/lib/layer/photoLayouts.ts',
    'src/ui/canvas/collageLoad.ts',
    'src/ui/canvas/collagePhotoUpgrade.ts',
    'src/ui/dialogs/PhotoLayoutDialog.tsx',
    'src/ui/dialogs/collagePhotoFit.ts',
    'src/ui/dialogs/collageShapes.ts',
    'src/ui/dialogs/collageSubject.ts',
    'src/ui/dialogs/photoLayoutCopy.ts',
  ],
  'menu-rare-print': [
    'src/lib/export/printPdf.ts', 'src/lib/export/printPixels.ts',
    'src/lib/export/printPlan.ts', 'src/lib/export/printRenderClient.ts',
    'src/ui/dialogs/PrintDialog.tsx', 'src/ui/dialogs/PrintSheetPortal.tsx', 'src/ui/dialogs/PrintSheetStage.tsx', 'src/ui/dialogs/printCopy.ts', 'src/ui/dialogs/printProjectPhotos.ts',
  ],
  'menu-rare-another-size': [
    'src/lib/document/arrangeInSize.ts', 'src/lib/document/edgeBands.ts', 'src/lib/export/sizeExports.ts',
    'src/lib/document/groundRoom.ts', 'src/ui/canvas/another-size-lazy/SizeQuestionsDialog.tsx', 'src/ui/canvas/another-size-lazy/sizeQuestions.ts',
    'src/lib/document/collageInSize.ts', 'src/lib/document/sameInAnotherSize.ts', 'src/lib/document/sizeNews.ts',
    'src/ui/canvas/another-size-lazy/AnotherSizeDialog.tsx', 'src/ui/canvas/another-size-lazy/pixelPrints.ts',
    'src/ui/canvas/another-size-lazy/anotherSize.ts', 'src/ui/canvas/another-size-lazy/sizeWatch.ts',
    'src/ui/canvas/another-size-lazy/copy.ts', 'src/ui/canvas/another-size-lazy/exportSizes.ts', 'src/ui/canvas/another-size-lazy/ExportAllSizesButton.tsx', 'src/ui/canvas/another-size-lazy/projectOfSizes.ts', 'src/ui/canvas/another-size-lazy/sizeWithNews.ts', 'src/ui/canvas/another-size-lazy/updateSizes.ts', 'src/ui/canvas/another-size-lazy/UpdateSizesButton.tsx',
  ],
  'menu-rare-manual': ['src/ui/manual/ManualDialog.tsx', 'src/ui/manual/ManualText.tsx', 'src/ui/manual/manualPages.ts'],
  'menu-rare-whats-new': [
    'src/ui/whatsNew/WhatsNewDialog.tsx',
    'src/ui/whatsNew/tryWhatsNew.ts',
    'src/ui/whatsNew/whatsNewPictures.tsx',
    'src/ui/whatsNew/whatsNewTable.tsx',
  ],
  'menu-rare-match-color': [
    'src/ui/canvas/hooks/matchColorLook.ts',
    'src/ui/canvas/overlay/MatchColorDialog.tsx',
  ],
  'menu-rare-find-shared': ['src/ui/canvas/pixelOps/commitCleanedRegionPatches.ts', 'src/ui/canvas/pixelOps/findOverlayLayer.ts'],
  'menu-rare-find-specks': [
    'src/lib/specks/speckAmount.ts',
    'src/ui/canvas/find-specks-lazy/FindSpecks.tsx',
    'src/ui/canvas/find-specks-lazy/commitCleanedSpecks.ts',
    'src/ui/canvas/find-specks-lazy/findSpecksCopy.ts',
    'src/ui/canvas/find-specks-lazy/speckRings.ts',
    'src/ui/canvas/find-specks-lazy/speckWork.ts',
  ],
  'menu-rare-find-cables': [
    'src/lib/cables/cableCertainty.ts',
    'src/ui/canvas/find-cables-lazy/FindCables.tsx',
    'src/ui/canvas/find-cables-lazy/cablePaths.ts',
    'src/ui/canvas/find-cables-lazy/cableWork.ts',
    'src/ui/canvas/find-cables-lazy/cableWorkerHost.ts',
  ],
  // Picking the History Brush fetches it, and so does Show as Before in History: both have old pixels to read then anyway.
  'menu-rare-history-brush': [
    'src/ui/canvas/hooks/historyBrushPixels.ts', 'src/lib/document/layerPixelStory.ts', 'src/state/visitHistoryStep.ts',
  ],
  // Apart from it: the mark needs the panels, and the brush must not wait for them.
  'menu-rare-history-brush-mark': ['src/ui/panels/HistoryBrushMark.tsx'],
  'menu-rare-background-replacement': ['src/ui/canvas/overlay/BackgroundReplacementDialog.tsx'],
  'menu-rare-whole-thing': ['src/lib/segmentation/wholeThing.ts', 'src/ui/automation/agentRun/creative/partner/area/askAreaWholeThing.ts', 'src/ui/canvas/segmentation-lazy/wholeThingAsked.ts'],
  // Runs once a healing stroke has ended. Until it is stored a stroke keeps what its dabs made of it.
  'menu-rare-heal-scratch': [
    'src/lib/fill/smoothFill.ts',
    'src/tools/paint/healAlong.ts',
    'src/tools/paint/healPieces.ts',
    'src/tools/paint/healScratch.ts',
    'src/tools/paint/healShade.ts',
    'src/tools/paint/healStain.ts',
    'src/ui/canvas/pixelOps/healScratchRepair.ts',
  ],
  'menu-rare-print-on-bed': ['src/tools/printOnBed.ts'],
  'menu-rare-paper-crop': ['src/ui/dialogs/cropToPaper.ts'],
  // Mend Cut-Out, Make Shop-Ready and Replace Background say the same line about a doubtful edge.
  'menu-rare-cutout-doubt': ['src/ui/canvas/overlay/cutoutDoubtLine.ts'],
} as const);

/**
 * Small files that start-up reads and later code reads some of: unpinned, Rollup gives each its own start-up chunk, a request
 * more and a worse compression. Only leaves belong here (a file that imports editor-core or the entry would close a cycle),
 * and none that a worker reads: the worker would fetch the whole chunk, and React with it.
 */
const START_UP_SHARED_SOURCE_PATHS = [
  'src/automationRuntime/automationJobCoordinatorStore.ts',
  'src/lib/brandDrawing.ts',
  'src/lib/color/colorContrast.ts',
  'src/lib/image/sampleFile.ts',
  'src/lib/layer/layerCopyList.ts',
  'src/lib/platform/gpuTextureLimits.ts',
  'src/lib/platform/imageSizeLimitCopy.ts',
  'src/lib/platform/recoveryResourcePoolSize.ts',
  'src/lib/platform/recoverySessionOffer.ts',
  'src/lib/project/layersLeftOut.ts',
  'src/lib/shell/awayTitlePrefix.ts',
  'src/lib/shell/canvasDraftPresence.ts',
  'src/lib/shell/modelQuestion.ts',
  'src/lib/shell/runProgressTitle.ts',
  'src/lib/shell/shopReadyState.ts',
  'src/model/sizeLineIdentity.ts',
  'src/state/historyRecordingStore.ts',
  'src/state/swatchLayers.ts',
  'src/tools/cropSession.ts',
  'src/ui/automation/shared/EditorCommandRegistry.tsx',
  'src/ui/canvas/editorActionErrorCopy.ts',
  'src/ui/canvas/hand/steadyOptions.ts',
  'src/ui/canvas/hooks/fileOpenRefusal.ts',
  'src/ui/canvas/hooks/graphicsCaughtUp.ts',
  'src/ui/canvas/selectionRefinementCopy.ts',
  'src/ui/canvas/toolCanvas.ts',
  'src/ui/canvas/trimCopy.ts',
  'src/ui/layout/menuBar/personCommands.ts',
  'src/ui/layout/readyShapeArm.ts',
  'src/ui/projects/savePhotoWhileOpen.ts',
  'src/ui/projects/saveTogether.ts',
] as const;

/** Mend Cut-Out works on what the subject finder found, so it is stored with it and not in every install. */
const CUTOUT_MEND_SOURCE_PATHS = [
  'src/tools/paint/cutoutMend.ts',
  'src/tools/paint/cutoutMendEdge.ts',
  'src/ui/canvas/segmentation-lazy/CutoutMendPanel.tsx',
  'src/ui/canvas/segmentation-lazy/cutoutMendCopy.ts',
] as const;

/** Small files only these on-demand chunks read: left alone, each becomes a stray file in every install. */
const STRAY_SOURCE_HOMES = [
  ['project-method', 'src/lib/automation/project/jobs/heldOutlineReceipt.ts'],
  ['project-method', 'src/lib/automation/project/jobs/shownOutlineEvidence.ts'],
  ['project-method', 'src/lib/library/shownOutlineStore.ts'],
  ['local-segmentation', 'src/lib/fill/softFade.ts'],
  ['local-segmentation', 'src/ui/canvas/segmentation-lazy/fadeAroundThing.ts'],
  ['local-segmentation', 'src/ui/canvas/segmentation-lazy/thingAtClick.ts'],
  ['local-segmentation', 'src/ui/canvas/segmentation-lazy/thingByFinder.ts'],
  ['local-segmentation', 'src/ui/canvas/segmentation-lazy/thingInRing.ts'],
  ['mask-reuse', 'src/ui/dialogs/useMaskPropertyPreview.ts'],
  ['desktop-host', 'src/ui/layout/systemFileRows.ts'],
  ['menu-rare-dialogs', 'src/lib/shell/askPhotoOpenCopy.ts'],
  ['project-record', 'src/lib/automation/project/decide/standingChoices.ts'],
  ['project-automation', 'src/ui/automation/applyRecordedSteps/projectAutomationSelection.ts'],
  ['agent-image-kernels', 'src/engine/ops/areaLevels.ts'],
  ['agent-leaf', 'src/lib/automation/core/modelOperationRanges.ts'],
  ['agent-leaf', 'src/lib/command/thingsToTakeOut.ts'],
  ['agent-leaf', 'src/lib/platform/host/appPageOrigin.ts'],
  ['catalogue-check', 'src/lib/hosted/localPrivacy.ts'],
  ['desktop-host', 'src/lib/platform/keepUnsavedEdits.ts'],
  ['menu-rare-automation-host', 'src/ui/automation/jobs/automationJobsHealth.ts'],
  ['menu-rare-model-offer', 'src/ui/projects/away/objectModelAskCopy.ts'],
  ['menu-rare-mask-pieces', 'src/lib/segmentation/promptObjectModelChoice.ts'],
  ['menu-rare-mask-pieces', 'src/lib/segmentation/fillModelChoice.ts'],
  ['menu-rare-mask-pieces', 'src/lib/layer/photoPatch.ts'],
  ['menu-rare-mask-pieces', 'src/lib/photoMap/mapLimits.ts'],
  ['menu-rare-mask-pieces', 'src/lib/selection/headStartChoice.ts'],
  ['menu-rare-mask-pieces', 'src/lib/automation/core/upscaleLimits.ts'],
  // Ask's workers, Content-Aware Scale and the filters' preview read it; that file imports no page code either.
  ['menu-rare-photo-measurements', 'src/lib/bilinearResample.ts'],
  ['menu-rare-photo-measurements', 'src/lib/color/toneCurveEnds.ts'],
  ['agent-run', 'src/lib/photoBlurReading.ts'],
  ['project-methods', 'src/lib/automation/project/decide/index.ts'],
  ...(['lib/fill/bigLamaNet', 'lib/fill/bigLamaShaders', 'lib/fill/bigLamaWeights', 'lib/segmentation/largeFillModel', 'ui/canvas/segmentation-lazy/largeFill.worker'] as const).map((name) => ['largeFill.worker', `src/${name}.ts`] as const),
  ...(['lib/segmentation/photoWholes', 'lib/segmentation/fillModel', 'lib/fill/holeView', 'ui/canvas/segmentation-lazy/behindHole'] as const).map((name) => ['promptSegmentation.worker', `src/${name}.ts`] as const),
  // Not on demand: a photo is opened and saved with it, by the page and by the projects' code.
  ['worker-codec-core', 'src/lib/library/deepHalfPixelPack.ts'],
] as const;

/** The automation host's pins and the background features', ready for `MANUAL_CHUNK_SOURCE_PINS` in vite.config.ts. */
export const AUTOMATION_RUNTIME_AND_BACKGROUND_FEATURE_PINS = Object.freeze([
  ...AUTOMATION_RUNTIME_SOURCE_PATHS.map((path) => ({ chunk: 'AutomationRoot', match: 'exact' as const, path })),
  ...WORK_RECOVERY_SOURCE_PATHS.map((path) => ({ chunk: 'work-recovery', match: 'exact' as const, path })),
  ...START_UP_SHARED_SOURCE_PATHS.map((path) => ({ chunk: 'start-up-shared', match: 'exact' as const, path })),
  ...CUTOUT_MEND_SOURCE_PATHS.map((path) => ({ chunk: 'local-segmentation', match: 'exact' as const, path })),
  ...STRAY_SOURCE_HOMES.map(([chunk, path]) => ({ chunk, match: 'exact' as const, path })),
  ...Object.entries(BACKGROUND_FEATURE_SOURCE_PATHS).flatMap(([chunk, paths]) =>
    paths.map((path) => ({ chunk, match: 'exact' as const, path }))),
]);

const AUTOMATION_BRIDGE_SOURCES: ReadonlySet<string> = new Set(BACKGROUND_FEATURE_SOURCE_PATHS['menu-rare-automation-bridge']);

/**
 * Whether loading a source does something its importers rely on (Rollup's `moduleSideEffects`). The bridge's files only
 * declare things. Installed files read the installed recipes through the `recipes.ts` barrel, which also names the
 * bridge's schemas: counted as code that runs, those would be loaded, and so installed, with every such importer.
 */
export function hasLoadTimeEffects(id: string): boolean {
  return !AUTOMATION_BRIDGE_SOURCES.has(id.slice(id.lastIndexOf('/src/') + 1));
}

/** Rendering loads with Compositor before a document opens; strokes and Undo never await these modules. */
export const RENDERER_FIRST_USE_SOURCE_PATHS = Object.freeze([
  'src/engine/Compositor.lazyBackupTiles.ts',
  'src/engine/Compositor.shaders.ts',
  'src/engine/CompositorReadback.ts',
  'src/engine/LayerStyleRenderer.ts',
  'src/engine/ResourceManager.ts',
  'src/engine/backdropKeys.ts',
  'src/engine/compositeDirtyRegion.ts',
  'src/engine/layerExchange.ts',
  'src/engine/layerPixelBoxes.ts',
  'src/engine/gl/context.ts',
  'src/engine/gl/fboPool.ts',
  'src/engine/gl/framebuffer.ts',
  'src/engine/gl/keptGlState.ts',
  'src/engine/gl/program.ts',
  'src/engine/gl/quad.ts',
  'src/engine/gl/texture.ts',
  'src/engine/gl/texture3d.ts',
  'src/engine/gl/wholeTexture.ts',
  'src/engine/ops/adjustmentAreaTextures.ts',
  'src/engine/ops/executor.ts',
  'src/engine/shaders/blend.ts',
  'src/engine/shaders/common.ts',
  'src/engine/shaders/ops/blur.ts',
  'src/engine/shaders/ops/color.ts',
  'src/engine/shaders/ops/composite.ts',
  'src/engine/shaders/ops/distort.ts',
  'src/engine/shaders/ops/noise.ts',
  'src/engine/shaders/ops/pixel.ts',
  'src/engine/shaders/ops/regionalGaussianBlur.ts',
  'src/engine/shaders/ops/shared.ts',
  'src/engine/shaders/ops/stylize.ts',
  'src/engine/shaders/ops/tone.ts',
  'src/engine/askDraftPreview.ts',
  'src/engine/gl/programCache.ts',
  'src/engine/gl/programDiagnostics.ts',
  'src/engine/shaders/maskProperties.ts',
  'src/engine/shaders/ops/maskedColorFill.ts',
  'src/engine/shaders/ops/shadowsHighlights.ts',
  'src/engine/shaders/ops/maskedGaussianBlur.ts',
  'src/engine/backdropReplacementPreview.ts',
  'src/engine/drawArea.ts',
  'src/engine/entryPhotoPart.ts',
  'src/engine/gl/displayPyramid.ts',
  'src/engine/gl/draftDownsample.ts',
  'src/engine/gl/separableResample.ts',
  'src/engine/layerPhotoPart.ts',
  'src/engine/layerRim.ts',
  'src/engine/liquifyGridUpload.ts',
  'src/engine/placedLayerCopies.ts',
  'src/engine/rimPainter.ts',
  'src/engine/shapeEffectRoom.ts',
  'src/engine/stylePartOnPhoto.ts',
  'src/engine/ops/areaLightnessPasses.ts',
  'src/engine/ops/guidedPasses.ts',
  'src/engine/shaders/ops/areaLightness.ts',
  'src/engine/shaders/ops/edgeSafeDetail.ts',
  'src/lib/layer/placedCopySize.ts',
] as const);

/**
 * Shared by the renderer, the editor chrome and Ask, and read by nothing on the Hub: they load with the first of those,
 * not at start-up. These may import start-up chunks; a start-up module that imports one for a value makes the whole
 * chunk start-up code again.
 */
export const EDITOR_FIRST_USE_SOURCE_PATHS = Object.freeze([
  'src/engine/agentResourceSnapshot.ts', 'src/engine/crispPan.ts',
  'src/engine/gl/glErrorPolicy.ts',
  'src/engine/gl/halfPacker.ts',
  'src/engine/gl/rawTextureSnapshot.ts',
  'src/engine/gl/rawTextureTileSnapshot.ts',
  'src/engine/gl/waitGpuFence.ts',
  'src/engine/histogram.ts',
  'src/engine/ops/areaLightness.ts',
  'src/engine/ops/curveMath.ts',
  'src/engine/ops/gaussianPyramid.ts',
  'src/engine/ops/opSpatialClass.ts',
  'src/engine/ops/shadowsHighlights.ts',
  'src/lib/automation/agent/agentRasterTransform.ts',
  'src/lib/automation/agent/selection/agentColorRangeSelectionContract.ts',
  'src/lib/effect/effectSoloPreviewCopy.ts',
  'src/lib/layer/layerWorkflowFilters.ts',
  'src/lib/platform/perfStats.ts',
  // The desktop Power screen reads this as well; unpinned, the engine's chunk takes it and Power loads the engine.
  'src/lib/shell/pictureRest.ts',
  'src/lib/shell/photoKeyboard.ts',
  'src/lib/shell/toolOptionControls.ts',
  'src/lib/text/fontPresence.ts',
  'src/model/Histogram.ts',
  'src/tools/paint/brush.ts',
  'src/tools/paint/quickMaskStroke.ts',
  'src/tools/paint/spotHeal.ts',
  'src/ui/projects/projectImportResultCopy.ts',
] as const);

/**
 * Form controls several panels and dialogs share. Start-up code imports primitives from their own files, never from
 * `@/ui/primitives`: that barrel names every control, so one import of it makes them all start-up code.
 */
export const FORM_CONTROLS_SOURCE_PATHS = Object.freeze([
  'src/lib/shell/scrub.ts',
  'src/ui/primitives/NumberInput.tsx',
  'src/ui/primitives/SearchInput.tsx',
  'src/ui/primitives/Select.tsx',
  'src/ui/primitives/labelScrub.ts',
  'src/ui/primitives/numberInputMeta.ts',
  'src/ui/primitives/selectMeta.ts',
] as const);

/**
 * The keyboard-shortcuts sheet's rows, and the per-screen key hints those screens also print.
 */
export const SHORTCUT_SHEET_SOURCE_PATHS = Object.freeze([
  'src/lib/shell/askShortcutHints.ts',
  'src/lib/shell/commandPaletteShortcutHints.ts',
  'src/lib/shell/cullShortcutHints.ts',
  'src/lib/shell/shortcutContexts.ts',
  'src/lib/shell/shortcutHelp.ts',
] as const);

/**
 * Image-file header and metadata readers that workers and first-use surfaces share. No page UI may join them:
 * module workers import this chunk.
 */
export const IMAGE_FILE_HEADER_SOURCE_PATHS = Object.freeze([
  'src/lib/export/metadata.ts',
  'src/lib/image/encodedDimensions.ts',
  'src/lib/image/plainPng.ts',
  'src/lib/image/srgbSource.ts',
] as const);

/**
 * Exact domain modules already fetched together by the editor boot graph.
 * Only protocol and scheduling seams belong here when their feature calculations load on demand.
 * Co-location removes repeated chunk interfaces without moving the entry,
 * optional surfaces or independently cached third-party packages.
 */
export const EDITOR_BOOT_COLOCATION_SOURCE_PATHS = Object.freeze([
  'src/lib/shell/programWarmupRequest.ts',
  'src/lib/shell/addLightState.ts', 'src/lib/shell/paintByNumbersState.ts', 'src/lib/shell/lineUpPhotosState.ts', 'src/ui/canvas/hand/handCanvasPort.ts', 'src/lib/shell/screenshotState.ts',
  'src/lib/shell/skyMoodState.ts', 'src/lib/shell/quietThingState.ts', 'src/lib/shell/turnIntoShapesState.ts',
  'src/lib/shell/smoothSkinRequest.ts', 'src/lib/shell/recoverDetailState.ts',
  'src/engine/blendModes.ts',
  ...EDITOR_BOOT_COLOCATION_DOMAIN_SOURCE_PATHS,
] as const);

// ── 3. On-Demand Chunk Names ─────────────────────────────────────────────────

/**
 * Stable, fail-closed names for chunks that are truly owned by Agent Run's
 * first-use boundary.
 *
 * Rollup may name a shared chunk after any module it happens to contain. A
 * prefix rule such as `agentRun*` therefore misclassified the boot-reachable
 * jobs/checkpoint graph as Agent-Run-only, excluded it from install precache,
 * and made an ordinary offline reload fail before the Project Hub mounted.
 * Unknown names stay in `assets/` until their reachability is reviewed.
 */
export const AGENT_RUN_ON_DEMAND_CHUNK_NAMES = Object.freeze([
  'agent-run',
  'agent-ask-rules',
  'agent-leaf',
  'agent-reviewed-areas',
  'agent-ask-context',
  'agent-ask-replay',
  'agent-ask-export',
  'agent-ask-surfaces', 'agent-ask-hand', 'agent-ask-numbers', 'agent-hand',
  'agent-preparation-shared',
  'agent-pixel-math',
  'agent-set-pixels',
  'agent-image-kernels',
  'agent-image-core',
  'agent-image-program',
  'agent-image-collection',
  'agent-image-task',
  // Shared tool-name and limit constants remain their own initialization leaf
  // behind the existing Agent Run first-use boundary.
  'agent-run-contracts',
  'interactiveRunCheckpoint',
  // The Compositor reaches the GPU identity proof only through `await import()` from Ask's draft and Keep
  // paths; it statically imports Ask's proof helpers, so it lives behind the same first-use boundary (ADR 0124).
  'creativePartnerGpuProof',
] as const);

/**
 * Small Ask and Agent modules that other first-use surfaces (Projects, methods, the history recorder) also read:
 * money, copy, key storage, request parsers. In `agent-run` each of those surfaces downloaded all of Ask for them.
 * Nothing here may statically import `agent-run`, `agent-provider` or `agent-project`.
 * `providerKeyStore.ts` joins in standalone and agentic only (Hosted Privacy owns it there), so `vite.config.ts` pins it.
 */
export const AGENT_LEAF_SOURCE_PATHS = Object.freeze([
  'src/automationRuntime/generalImage/generalImageServiceAvailability.ts',
  'src/automationRuntime/generalImage/imageRouteAvailability.ts',
  // Pure numbers the route check above reads while it loads; in the engine's core they would close an import cycle.
  'src/lib/automation/generalImage/paidTurnCalls.ts',
  // Pure record shapes the image-engine group in Ask reads at its first paint (the sent row, the key checks and the
  // spot-check sample). The record database itself stays in the on-demand project-record chunk, behind `import()`.
  'src/lib/automation/project/groupEngine/groupSendRecord.ts',
  'src/lib/automation/project/record/engineSendEvents.ts',
  'src/lib/automation/project/record/recordPrimitives.ts',
  'src/lib/automation/project/record/sampleOrder.ts',
  'src/lib/automation/agent/agentExportRequest.ts',
  'src/lib/automation/agent/agentPolicyFeedback.ts',
  'src/lib/automation/agent/agentRunProtocol.ts',
  'src/lib/automation/agent/agentToolSurface.ts',
  'src/lib/automation/agent/creativePartner/askEverydayWords.ts',
  'src/lib/automation/agent/creativePartner/askLookSentence.ts',
  'src/lib/automation/agent/creativePartner/assignmentValidation.ts',
  'src/lib/automation/agent/creativePartner/colorRanges.ts',
  'src/lib/automation/agent/creativePartner/colorTreatments.ts',
  'src/lib/automation/agent/creativePartner/imageEngineFallbackCopy.ts',
  'src/lib/automation/agent/creativePartner/markRemovalRequest.ts',
  'src/lib/automation/agent/creativePartner/measuredPhotoCorrection.ts',
  'src/lib/automation/agent/creativePartner/nearestOnDeviceReply.ts',
  'src/lib/automation/agent/creativePartner/productFramingIntent.ts',
  'src/lib/automation/agent/creativePartner/localResizeRequest.ts',
  'src/lib/automation/agent/creativePartner/projectBriefRules.ts',
  'src/lib/automation/agent/creativePartner/providerTypes.ts',
  'src/lib/automation/agent/creativePartner/regions/backgroundReplacement.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectNouns.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectPhrase.ts',
  'src/lib/automation/agent/creativePartner/spellingRepair.ts',
  'src/lib/automation/agent/creativePartner/treatmentMapping.ts',
  'src/lib/automation/agent/layer/agentLayerTransform.ts',
  'src/lib/automation/agent/recipe/agentRecipeActionLimits.ts',
  'src/lib/automation/agent/recipe/agentRecipeActions.ts',
  'src/lib/automation/agent/recipe/agentTextContentUpdate.ts',
  'src/lib/automation/agent/trust/agentExportAuthority.ts',
  'src/lib/automation/core/agentTurnWireBudget.ts',
  ...IMAGE_ENGINE_ASK_SOURCE_PATHS,
  'src/lib/command/askEditorCommands.ts',
  'src/lib/command/askProjectExport.ts',
  'src/lib/command/cableRemovalRequest.ts',
  'src/lib/command/commandFollowUp.ts',
  'src/lib/command/commandValues.ts',
  'src/lib/command/imageEngineFallbackKind.ts',
  'src/lib/command/layerNames.ts',
  'src/lib/command/oldPhotoRequest.ts',
  'src/lib/command/paletteCommandData.ts',
  'src/lib/command/spotHealRequest.ts',
  'src/lib/command/steps/namedTakeBack.ts',
  'src/lib/command/steps/plainFollowUp.ts',
  'src/lib/command/steps/plainWish.ts',
  'src/lib/command/steps/sayFollowUpInFull.ts',
  'src/lib/command/steps/takeBackFollowUp.ts',
  'src/lib/command/steps/splitWishes.ts',
  'src/lib/command/steps/thingBefore.ts',
  'src/lib/command/steps/wishOrder.ts',
  'src/lib/command/values/figureCommands.ts',
  'src/lib/command/values/layerValues.ts',
  'src/lib/command/values/places.ts',
  'src/lib/command/values/spokenFigures.ts',
  'src/lib/command/values/spokenWords.ts',
  'src/lib/command/values/startValues.ts',
  'src/lib/command/values/tableValues.ts',
  'src/lib/command/values/textLayerWishes.ts',
  'src/lib/command/windowWishes.ts',
  'src/lib/library/projectAskFixNote.ts',
  'src/lib/library/providerKeyMigration.ts',
  'src/lib/referenceImages/encodedImage.ts',
  'src/lib/referenceImages/types.ts',
  'src/lib/selection/subjectBackgroundColours.ts',
  'src/ui/automation/agentRun/creative/partner/askCopy.ts',
  'src/ui/automation/agentRun/creative/partner/host/askProjectLookPort.ts',
  'src/ui/automation/agentRun/generalImage/engineProblemCopy.ts',
  'src/ui/automation/agentRun/generalImage/generalImageCanvasResultCopy.ts',
  'src/ui/automation/agentRun/generalImage/generalImageConnection.ts',
  'src/ui/automation/agentRun/generalImage/generalImageCopy.ts',
  'src/ui/automation/agentRun/generalImage/generalImageMoney.ts',
  'src/ui/automation/agentRun/generalImage/generalImageSessionSetup.ts',
  'src/ui/automation/agentRun/generalImage/generalImageStageTiming.ts',
  'src/ui/automation/agentRun/generalImage/generalImageThreadSeat.ts',
  'src/ui/canvas/agent/layerFromAreaRefusal.ts',
  'src/ui/canvas/agent/partner/askPreparationWorkerClient.ts',
  'src/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy.ts',
  'src/ui/canvas/overlay/ResultSplitCompare.tsx',
  'src/ui/canvas/overlay/resultSplitCompareCopy.ts',
  'src/ui/canvas/overlay/resultSplitGeometry.ts',
  'src/ui/primitives/RadioGroup.tsx',
  'src/ui/primitives/askGlyphs.tsx',
  'src/ui/primitives/askStatusGlyphs.tsx',
  'src/ui/primitives/svgLoops.ts',
  // Check Consistency hands its fix to Ask through this store.
  'src/lib/shell/askSetFixRequest.ts',
] as const);

/**
 * The series and rehearsal contracts `agent-project` reads, with everything they import. In `agent-run`, which
 * statically imports `agent-project`, they closed a static import cycle between the two chunks.
 */
export const AGENT_PROJECT_CONTRACT_SOURCE_PATHS = Object.freeze([
  'src/lib/automation/agent/creative/candidateDerivationDirectionsV1.ts',
  'src/lib/automation/agent/creative/candidateDerivationSeriesV1.ts',
  'src/lib/automation/agent/creative/candidateInitialDocumentV1.ts',
  'src/lib/automation/agent/creative/creativeCandidateProposal.ts',
  'src/lib/automation/agent/creative/creativeCandidateTemplate.ts',
  'src/lib/automation/agent/creative/creativeSeriesManifest.ts',
  'src/lib/automation/agent/creative/creativeSessionTypes.ts',
  'src/lib/automation/agent/creative/creativeSessionValidation.ts',
  'src/lib/automation/agent/creative/instrumentCatalogV1.ts',
  'src/lib/automation/agent/creative/instrumentCorrectionMappingV1.ts',
  'src/lib/automation/agent/creativePartner/assignmentCanonical.ts',
  'src/lib/automation/agent/creativePartner/assignmentProgram.ts',
  'src/lib/automation/agent/creativePartner/assignmentTypes.ts',
  'src/lib/automation/agent/execution/agentCanonicalDocumentAfter.ts',
  'src/lib/automation/agent/layer/agentAdjustmentDocumentMutation.ts',
  'src/lib/automation/agent/layer/agentEffectDocumentMutation.ts',
  'src/lib/automation/agent/layer/agentLayerPropertiesDocumentMutation.ts',
  'src/lib/automation/agent/review/agentProposalPreviewDocument.ts',
] as const);

/**
 * The Agent-owned subset of the frozen `agentRunReplay` artifact at RF1's
 * Node 24.20 baseline (`dist-854c5249`): 130 of its 132 sources. RF3 excludes
 * recipe/toolCatalog.ts and recipe/toolCalls.ts: provider turns read them, so
 * they live in `agent-provider`.
 * Rollup split the Replay set from `agent-run`, then introduced a static
 * chunk cycle across that emitted interface. Every fetch of either chunk fetched
 * its peer, so locating this exact set in `agent-run` removes that artificial
 * interface without changing the first-use root, its precache treatment, or
 * Agent accounting.
 *
 * This is deliberately a literal, source-map-derived allowlist rather than an
 * `agent/` prefix: nearby Agent and Library modules have independent residency
 * contracts. Add a module only when a measured Replay artifact needs it here,
 * never by convention; start-up code may import none of them.
 */
export const AGENT_RUN_REPLAY_COLOCATION_SOURCE_PATHS = Object.freeze([
  'src/lib/library/creativeContinuityDb.ts',
  'src/lib/automation/agent/layer/agentLayerTransform.ts',
  'src/lib/automation/agent/recipe/agentRecipeActions.ts',
  'src/lib/automation/agent/agentExportRequest.ts',
  'src/lib/automation/agent/agentPolicyFeedback.ts',
  'src/lib/automation/agent/agentToolSurface.ts',
  'src/lib/automation/agent/agentRunProtocol.ts',
  'src/lib/automation/agent/delegation/agentAssignmentRecord.ts',
  'src/lib/automation/agent/delegation/agentAssignmentStore.ts',
  'src/lib/library/providerKeyStore.ts',
  'src/lib/automation/agent/execution/agentExactDocumentFingerprintBudget.ts',
  'src/lib/automation/agent/execution/agentExactDocumentGeometryCommand.ts',
  'src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts',
  'src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.ts',
  'src/lib/automation/agent/layer/agentAdjustmentDocumentMutation.ts',
  'src/lib/automation/agent/layer/agentEffectDocumentMutation.ts',
  'src/lib/automation/agent/layer/agentLayerPropertiesDocumentMutation.ts',
  'src/lib/automation/agent/review/agentProposalPreviewDocument.ts',
  'src/ui/canvas/creativePartner/series/seriesNativeHost.ts',
  'src/automationRuntime/creativePartnerSeriesRuntime.ts',
  'src/lib/automation/agent/operation/agentOperationAllowlist.ts',
  'src/lib/automation/agent/operation/agentOperationPolicy.ts',
  'src/lib/automation/agent/agentOutcomeAssertion.ts',
  'src/lib/automation/procedure/agentProcedureExecutionContractV3.ts',
  'src/lib/automation/agent/trust/agentTrustPolicy.ts',
  'src/lib/automation/agent/capability/agentStepExplanation.ts',
  'src/lib/automation/agent/run/agentRunPlan.ts',
  'src/lib/automation/agent/run/agentPolicyFeedbackCopy.ts',
  'src/lib/automation/provider/boundedJsonResponse.ts',
  'src/lib/automation/core/agentTurnWireBudget.ts',
  'src/lib/automation/provider/hostedAgentTurnLimits.ts',
  'src/lib/automation/provider/agentBrowserProviderTurn.ts',
  'src/lib/automation/provider/agentCompanion.ts',
  'src/lib/automation/provider/hostedAgentTransport.ts',
  'src/lib/automation/agent/recipe/agentPhotoAction.ts',
  'src/lib/automation/agent/trust/agentProposalStrengthRelease.ts',
  'src/lib/automation/agent/layer/agentLayerAuthoringExecution.ts',
  'src/lib/automation/agent/agentExecutionPolicy.ts',
  'src/lib/automation/agent/review/agentOutcomeRecord.ts',
  'src/lib/automation/agent/review/agentRepairLoop.ts',
  'src/lib/automation/agent/layer/agentAdjustmentExecution.ts',
  'src/lib/automation/agent/layer/agentEffectExecution.ts',
  'src/lib/automation/agent/layer/agentLayerExecution.ts',
  'src/lib/automation/agent/layer/agentLayerTransformExecution.ts',
  'src/lib/automation/agent/recipe/agentRecipeActionExecution.ts',
  'src/lib/automation/agent/selection/agentSelectionExecution.ts',
  'src/lib/automation/agent/layer/agentLayerMaskExecution.ts',
  'src/lib/automation/agent/review/agentObservation.ts',
  'src/lib/automation/agent/agentRunBudget.ts',
  'src/lib/automation/agent/run/agentRunReceipt.ts',
  'src/lib/automation/agent/run/agentConversation.ts',
  'src/automationRuntime/proposalPreviewCoordinator.ts',
  'src/lib/automation/agent/run/agentRunTelemetry.ts',
  'src/lib/automation/agent/plan/agentPlanScorecard.ts',
  'src/lib/automation/agent/plan/agentPlanBoardRecord.ts',
  'src/lib/automation/agent/run/agentRunRestorePoint.ts',
  'src/lib/automation/agent/run/agentRunRewindLedger.ts',
  'src/lib/automation/agent/run/agentRunHistoryEntryNames.ts',
  'src/lib/automation/agent/run/agentRunHistoryStore.ts',
  'src/lib/automation/agent/trust/agentInstantSession.ts',
  'src/lib/automation/agent/local/agentLocalPlannerLexicon.ts',
  'src/lib/automation/agent/local/agentLocalPlannerRefusalCopy.ts',
  'src/lib/automation/agent/plan/agentPlanPresets.ts',
  'src/lib/automation/agent/local/agentLocalPlanner.ts',
  'src/lib/automation/agent/trust/agentBrowserProviderConsent.ts',
  'src/lib/automation/agent/run/agentRunRollback.ts',
  'src/lib/automation/procedure/agentProcedureDocumentEpochV2.ts',
  'src/lib/automation/project/parameterCandidates.ts',
  'src/lib/automation/procedure/agentProcedure.ts',
  'src/lib/automation/procedure/agentProcedureWorkspacePolicy.ts',
  'src/lib/automation/procedure/agentProcedureWorkspacePolicyV2.ts',
  'src/lib/automation/procedure/agentProcedureExecutionPolicyV3.ts',
  'src/lib/automation/procedure/agentProcedureWorkspacePolicyV3.ts',
  'src/lib/automation/procedure/agentProcedureVersionedWorkspacePolicy.ts',
  'src/lib/automation/procedure/agentProcedureRoleBindingV2.ts',
  'src/lib/automation/procedure/agentProcedureRoleExecutionV2.ts',
  'src/lib/automation/procedure/agentProcedureInterpreterV3.ts',
  'src/lib/automation/procedure/agentProcedureRoleBindingV3.ts',
  'src/lib/automation/procedure/procedureTerminalOutcomeProofV3.ts',
  'src/lib/automation/project/memory/procedureSkillInstantiation.ts',
  'src/state/automationMemoryStore.ts',
  'src/lib/automation/agent/run/agentRunSpendDisclosure.ts',
  'src/lib/automation/agent/trust/agentExportAuthority.ts',
  'src/lib/automation/core/reviewFence.ts',
  'src/lib/automation/agent/plan/agentPlanEdit.ts',
] as const);

/** The retained colocated sources shared by standalone, hosted, and agentic artifacts. */
export const AGENT_RUN_REPLAY_COMMON_SOURCE_PATHS = Object.freeze(
  AGENT_RUN_REPLAY_COLOCATION_SOURCE_PATHS.filter(
    (path) => path !== 'src/lib/library/providerKeyStore.ts',
  ),
);

/** Agentic-only Node provider/retry sources observed in the frozen mode map. */
export const AGENT_RUN_REPLAY_AGENTIC_SOURCE_PATHS = Object.freeze([
  'src/lib/automation/agent/run/agentRetryRegistry.ts',
  'src/lib/automation/provider/geminiNodeTransport.ts',
  'src/lib/automation/provider/openaiNodeTransport.ts',
] as const);

/** The reviewed, human-gesture-only local `.cube` picker/parser boundary. */
// ── Image engine chunks ──────────────────────────────────────────────────────
// Four chunks, each importing only the ones before it: `agent-image-core` (protocol clients and pixel steps every part
// reads), `agent-image-program` (the layer-program engine and the canvas host, fetched by the first run, capture or
// Keep), `agent-image-collection` (set tasks, fetched when a set opens) and `agent-image-task` (the panel). Pins below
// the first three cover folders: a new file under lib/automation/generalImage/ lands in core, so a new file that
// imports the program chunk needs a pin here, or core and program close a cycle and every closure carries both.

/** Shared by the panel and the program or set chunks, from folders whose other files are not. */
export const IMAGE_ENGINE_CORE_SOURCE_PATHS = Object.freeze([
  'src/automationRuntime/generalImage/askTurnMemory.ts',
  'src/automationRuntime/generalImage/generalImageBestEffortDelivery.ts',
  'src/automationRuntime/generalImage/generalImageMethodPreparation.ts',
  'src/automationRuntime/generalImage/generalImageMethods.ts',
  'src/automationRuntime/generalImage/generalImageModelRoutingCopy.ts',
  'src/automationRuntime/generalImage/generalImageModelTurns.ts',
  'src/automationRuntime/generalImage/generalImagePreparedReference.ts',
  'src/automationRuntime/generalImage/generalImageProgramDrafts.ts',
  'src/automationRuntime/generalImage/generalImageQualityReviewCopy.ts',
  // The program's second paid try reads the ledger; beside the panel it made every engine run load all of Ask.
  'src/automationRuntime/generalImage/generalImageSpendLedger.ts',
  'src/automationRuntime/generalImage/generalImageTaskAdmission.ts',
  'src/automationRuntime/generalImage/generalImageWorkerDeliveryGate.ts',
  'src/automationRuntime/generalImage/wholePhotoStop.ts',
  'src/ui/automation/agentRun/generalImage/GeneralImageMethodLocalization.tsx',
  'src/ui/automation/agentRun/generalImage/GeneralImageMethodSupportSetEvidence.tsx',
  'src/ui/automation/agentRun/generalImage/collection/collectionCopy.ts',
  'src/ui/automation/agentRun/generalImage/generalImageConnectionProbe.ts',
  'src/ui/automation/agentRun/generalImage/generalImageMethodLocalizationCopy.ts',
  'src/ui/automation/agentRun/generalImage/generalImageMethodsCopy.ts',
  'src/ui/canvas/agent/generalImage/generalImageCanvasSafety.ts',
  'src/ui/canvas/agent/generalImage/generalImageLivePreview.ts',
  'src/lib/automation/generalImage/sources/bevelRimCleanup.ts',
  'src/lib/automation/generalImage/sources/inpaintSource.ts',
  'src/lib/automation/generalImage/sources/layerSourceComposite.ts',
  'src/lib/automation/generalImage/sources/opSource.ts',
  'src/lib/automation/generalImage/sources/workerRefusalReasons.ts',
] as const);

export { IMAGE_ENGINE_PROGRAM_SOURCE_PATHS } from './image-engine-program-paths';

/** Set-only files outside the collection folders. */
export const IMAGE_ENGINE_COLLECTION_SOURCE_PATHS = Object.freeze([
  'src/automationRuntime/generalImage/generalImageActiveItemSlots.ts',
  'src/automationRuntime/generalImage/generalImageAssignmentCoordinator.ts',
  'src/automationRuntime/generalImage/generalImageDeliveryQueue.ts',
  'src/automationRuntime/generalImage/generalImageQualityReview.ts',
  'src/automationRuntime/generalImage/generalImageWorkingScope.ts',
  'src/ui/canvas/agent/generalImage/openCheckedGeneralImageCollectionSource.ts',
  'src/ui/canvas/agent/generalImage/openGeneralImageCollectionIndividualSource.ts',
  'src/ui/canvas/agent/generalImage/openGeneralImageCollectionLearningSource.ts',
  'src/ui/canvas/agent/generalImage/openGeneralImageCollectionRevisionSource.ts',
] as const);

export const LUT_PICKER_ON_DEMAND_CHUNK_NAMES = Object.freeze(['lut-picker'] as const);
/** Rare explicit View inspector; it is not needed for document editing or recovery. */
export const PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES = Object.freeze([
  'pixel-provenance',
  'pixel-provenance-inspector',
] as const);
export const PERFORMANCE_ON_DEMAND_CHUNK_NAMES = Object.freeze(['performance-hud'] as const);
/** Culling and Ask's project photo review: both rank and filter a project's photos at first use. */
export const CULL_ON_DEMAND_CHUNK_NAMES = Object.freeze(['cull-mode', 'project-photo-review'] as const);
/** First-use local image models and their shared LiteRT JavaScript runtime. */
export const LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES = Object.freeze([
  'local-segmentation',
  'local-upscale',
  'segmentation-worker-math',
  'objectSegmentation.worker',
  'promptSegmentation.worker',
  'largeFill.worker',
  'litert-runtime',
] as const);
/** Exact reviewed Creative Studio workspace and local artifact-rendering entries. */
export const CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES = Object.freeze([
  'creative-studio-root',
  'creative-studio-artifacts',
] as const);
/**
 * Designer Team (DT0) first-use roots, one per lane family.
 *
 * These are opened before the lanes that fill them, deliberately. Eight lanes
 * land in parallel, and the default failure mode for a new heavy module is not
 * a blown fence — it is landing in `assets/`, where it joins the install
 * precache silently and nobody notices until the next audit. Naming the roots
 * up front means a lane's bytes are attributable to that lane from its first
 * commit, and `readBundleReport` still rejects any `*-lazy/` directory that is
 * not on this list, so a typo cannot invent an unmeasured exemption.
 *
 * They are separate roots rather than one shared `design-lazy/` so the bundle
 * auditor can say WHICH lane moved the aggregate, which is the question that
 * actually gets asked when the non-Agent on-demand fence tightens.
 */
export const DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES = Object.freeze([
  'design-grammar',
  'design-council',
  'design-evaluators',
  'design-substrate',
  'design-delivery',
] as const);

/**
 * Agent Experience (AX3) first-use roots — reserved on the DT0 precedent above,
 * one root per family (intake / decision / project scale / learning) so an
 * aggregate move is attributable to a family rather than to "the agent work".
 *
 * Unlike the DT0 roots these are charged to the Agent on-demand fence
 * (`AGENT_ON_DEMAND_JS_ROOTS`), not the non-Agent aggregate.
 *
 * Exact names only — see AGENT_RUN_ON_DEMAND_CHUNK_NAMES.
 */
export const AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES = Object.freeze([
  'agent-brief',
  'agent-review',
  'agent-project',
  'agent-learn',
] as const);

/**
 * Canvas Reply (CR) first-use roots, reserved on the DT0 precedent above.
 *
 * Two roots, deliberately in two different budget families, because the
 * question "who fetches this?" has two different answers:
 *
 *   • `agent-look` (CR6) — the Look
 *     controller, findings table and copy are fetched by a human Look gesture
 *     inside an ALREADY OPEN Agent Run workspace, so the bytes are part of
 *     "what a visitor downloads because they opened Agent Run". It is summed
 *     with `agent-lazy` and the four AX roots against the ONE Agent
 *     on-demand fence (`AGENT_ON_DEMAND_JS_ROOTS`).
 *   • `editor-coach` (CR8) — the Guard
 *     coach is reached from an ordinary editor commit or an explicit Guard
 *     interaction, with no Agent Run workspace involved, so it belongs to the
 *     non-Agent on-demand aggregate.
 *
 * Exact names only — see AGENT_RUN_ON_DEMAND_CHUNK_NAMES.
 *
 * No `MANUAL_CHUNK_SOURCE_PINS` entry ships with the reservation: the pins
 * land with the lanes, at the moment the modules exist, because
 * `evaluateSourcePathPinExistence` fails a dead pin.
 */
export const AGENT_LOOK_ON_DEMAND_CHUNK_NAMES = Object.freeze(['agent-look'] as const);

export const EDITOR_COACH_ON_DEMAND_CHUNK_NAMES = Object.freeze(['editor-coach'] as const);

/** The export dialog's emitted exclusive graph loads only when Export opens. */
export const EXPORT_DIALOG_ON_DEMAND_SOURCE_PATHS = Object.freeze([
  'src/lib/export/summary.ts',
  'src/lib/export/exportSizePresets.ts',
  'src/lib/export/exportDeliveryPreset.ts',
  'src/ui/dialogs/exportBatchCopy.ts',
  'src/ui/dialogs/exportDeepColorCopy.ts',
  'src/ui/dialogs/exportPreviewCopy.ts',
  'src/ui/dialogs/ExportOptionsDisclosure.tsx',
  'src/ui/dialogs/exportFlowCopy.ts',
  'src/ui/dialogs/exportWorkspaceCopy.ts',
  'src/ui/dialogs/ExportQueuePanel.tsx',
  'src/ui/dialogs/exportPresetInventoryCopy.ts',
  'src/ui/dialogs/ExportPresetDeliverySummary.tsx',
  'src/ui/dialogs/ExportPresetPanel.tsx',
  'src/ui/dialogs/exportFormatSetCopy.ts',
  'src/ui/dialogs/exportSourceReviewCopy.ts',
  'src/ui/dialogs/exportByteLimitCopy.ts',
  'src/ui/dialogs/exportRemainingRevisionCopy.ts',
  'src/ui/dialogs/ExportRunManifest.tsx',
  'src/ui/dialogs/exportByteLimitModel.ts',
  'src/ui/dialogs/ExportByteLimitField.tsx',
  'src/ui/dialogs/ExportByteLimitPanel.tsx',
  'src/ui/dialogs/exportFormatSetModel.ts',
  'src/ui/dialogs/ExportFormatSetPanel.tsx',
  'src/ui/dialogs/exportWorkspaceModel.ts',
  'src/ui/dialogs/exportRemainingRevisionModel.ts',
  'src/lib/export/exportPresetInventory.ts',
  'src/ui/dialogs/useExportPresetInventory.ts',
  'src/ui/dialogs/exportEncodingComparisonOwner.tsx',
  'src/ui/dialogs/exportEncodingComparisonOwnerCopy.ts',
  'src/ui/dialogs/ExportWidthSetOwner.tsx',
  'src/ui/dialogs/exportWidthSetOwnerCopy.ts',
  'src/ui/dialogs/exportDeliveryReceiptOwnerCopy.ts',
  'src/ui/dialogs/ExportDeliveryReceiptOwner.tsx',
  'src/ui/dialogs/exportCompletionCopy.ts',
  'src/ui/dialogs/exportMoreOptions.ts',
  'src/lib/export/exportFlowSettings.ts',
  'src/ui/dialogs/ExportDialog.tsx',
  'src/ui/dialogs/ExportMetadataSection.tsx',
  'src/ui/dialogs/ExportAiMark.tsx',
  'src/lib/project/tiffExportLoss.ts',
  'src/ui/dialogs/TiffExportLossNotice.tsx',
  'src/ui/dialogs/exportScopeFallback.ts',
  'src/ui/dialogs/ExportPreviewToolbar.tsx',
  'src/ui/dialogs/ExportPreviewViewport.tsx',
  'src/ui/dialogs/ExportQuickPresetChips.tsx',
  'src/ui/dialogs/exportPreviewStatus.tsx',
  'src/ui/dialogs/exportPreviewView.ts',
  'src/ui/dialogs/useExportPreviewEncodes.ts',
  'src/ui/dialogs/ExportPreviewDivider.tsx',
  'src/ui/dialogs/exportPreviewState.ts',
  'src/ui/dialogs/useExportChoiceSizes.ts',
  'src/ui/dialogs/exportSizeFit.ts',
  'src/ui/dialogs/lastExportFiles.ts', 'src/ui/dialogs/ExportAllSizes.tsx', 'src/ui/dialogs/ExportOpenPhotosButton.tsx',
  'src/ui/dialogs/useWhiteEdge.ts',
  'src/ui/dialogs/ExportPaperRow.tsx',
  'src/ui/dialogs/ExportSizeTabs.tsx',
  'src/ui/dialogs/ExportWebpRefusal.tsx',
  'src/ui/dialogs/useExportSizeFit.ts',
  'src/ui/dialogs/exportChoiceFile.ts',
  'src/ui/dialogs/useExportPreviewDetail.ts',
  'src/ui/dialogs/useExportDeliveryReceipt.ts',
  'src/ui/dialogs/exportDeliveryReceiptModel.ts',
  'src/ui/dialogs/useExportSourceReview.ts',
  'src/ui/dialogs/exportScopeCopy.ts',
] as const);

/** Independent first-use chunks share accounting, never a static implementation bundle. */
export const EDITOR_FEATURE_ON_DEMAND_CHUNK_NAMES = Object.freeze(['content-aware-scale', 'image-codecs', 'native-selection', 'photo-action-preview', 'canvas-extension', 'export-dialog', 'wand-select-host', 'photoshop', 'photoshop-vendor', 'gpu-paint', 'automation-panel', 'clear-history', 'project-photo-conflict', 'desktop-host', 'automation-jobs-dialog', 'blob-ai-mark'] as const);

/**
 * The automation Jobs dialog and the modules only it uses. `AutomationWorkspaceHost` loads it through
 * `lazy(() => import(...))` when a person opens the Jobs launcher, so no first paint (editor, project
 * hub, Ask) and no open/edit/export of a photo needs it. Precaching it cost every install ~31 kB gzip.
 * A first-ever open while offline fails into the Automation Workspace `LazySurfaceBoundary` (Retry);
 * once opened online the service worker's runtime cache keeps it. A file left off this list still
 * ships, just in a precached `assets/` chunk.
 */
export const AUTOMATION_JOBS_DIALOG_ON_DEMAND_SOURCE_PATHS = Object.freeze([
  'src/ui/automation/jobs/ActivityDialog.tsx',
  'src/ui/automation/jobs/AutomationJobsHistorySearch.tsx',
  'src/ui/automation/jobs/automationJobsHistoryFilter.ts',
  'src/ui/automation/jobs/RunStarterNote.tsx',
  'src/ui/automation/jobs/activityHistory.ts',
  // Only the dialog imports the Exports section; left off, it became a precached orphan of this chunk.
  'src/ui/automation/jobs/ActivityExportsSection.tsx',
  'src/ui/automation/jobs/RunStarterNote.tsx',
  'src/ui/automation/jobs/activityExports.ts',
  'src/ui/automation/jobs/AutomationJobControlOutcome.tsx',
  'src/ui/automation/jobs/automationJobControlOutcomes.ts',
  'src/ui/automation/jobs/useAutomationJobControlOutcomes.ts',
  'src/ui/automation/jobs/automationJobCriticDigest.ts',
  'src/ui/automation/jobs/AutomationJobCriticDisclosure.tsx',
  'src/ui/automation/jobs/automationJobSeriesCopy.ts',
  // automationJobTargetResults(.ts|Copy.ts) are pinned to `target-results-snapshot` in vite.config.ts: the review
  // chunk imports them, and here they made it statically load this whole dialog.
  'src/ui/automation/jobs/useAutomationJobTargetResults.ts',
  // interactiveRunCheckpointReview(.ts|Copy.ts) are pinned to `job-history-checkpoint` in vite.config.ts: Job
  // history's checkpoint panel imports them, and here they made it statically load this whole dialog.
  'src/ui/automation/jobs/useInteractiveRunCheckpointReview.ts',
  'src/ui/automation/jobs/jobHistoryReviewCopy.ts',
  'src/ui/automation/jobs/useAutomationJobHistoryReview.ts',
  'src/ui/automation/jobs/jobStartReviewCopy.ts',
  'src/ui/automation/jobs/useAutomationJobStartReview.ts',
  // Recorded automations' try-on and project-run halves are pinned to `recorded-run` (RECORDED_RUN_ON_DEMAND_SOURCE_PATHS
  // below): no Jobs module imports them, and here they put recorded-automation and its renderer in the dialog's
  // first-use closure (1,491.96 of 1,500 kB after u-recclosure).
] as const);

/**
 * Recorded automations' try-on and project-run halves, pinned to the on-demand `recorded-run` chunk (served from
 * `history-recorder-lazy/`, never precached). "Try on 3 photos" (History's Automation sheet), the project "Run
 * Automation…" reader and router (ProjectRunAutomationPicker) and the project batch run (ProjectRoleMethods) load them
 * only through `import()` when a try-on or run starts. They used to share the Jobs dialog chunk, which no Jobs module
 * imports, so opening Jobs downloaded them. recordedReplay.ts is not here: recordedBatch.ts (recorded-automation)
 * imports it, so it lives in recorded-automation and this chunk only imports that one, never the reverse.
 */
export const RECORDED_RUN_ON_DEMAND_SOURCE_PATHS = Object.freeze([
  'src/ui/panels/recorded-lazy/RecordedTryOnPhotos.tsx',
  'src/ui/panels/recorded-lazy/useRecordedReplayDraftState.ts',
  'src/lib/automation/recorded/useRecordedReplayDraft.ts',
  // Loaded by the line above only when a photo with a recorded Look or filter is drawn.
  'src/lib/automation/recorded/recordedEffectRender.ts',
  // Loaded the same way, for a recording with a crop or a size rule.
  'src/lib/automation/recorded/recordedCropRender.ts',
  'src/lib/automation/recorded/recordedRoleAtlas.ts',
  // Beside recordedRoleAtlas (it imports that statically; the atlas loads it back with import(), so no cycle) and
  // useRecordedReplayDraft, its static importer. RecordedAutomationHost (history-recipe-recorder) reaches it only through
  // import(), an edge to this chunk and never back: pinned in history-recipe-recorder it would have a static edge here.
  'src/lib/automation/recorded/recordedBackdrop.ts',
  'src/ui/projects/recorded-lazy/projectRunAutomationModel.ts',
  'src/ui/projects/recorded-lazy/projectRunAutomationRoute.ts',
  // Imported by the route above and by the try-on; the Automation sheet asks for it as it opens.
  'src/lib/automation/recorded/recordedRunRefusal.ts',
  // The project batch run calls the try-on renderer (useRecordedReplayDraft) and must stay beside it: in
  // recorded-automation it gave that chunk a static edge back to the renderer's chunk, a cycle whose evaluation read
  // RECORDED_PICTURE_COPY before initialization (check-chunk-evaluation, main df0c82061).
  'src/lib/automation/recorded/recordedProjectRun.ts',
  // Imported by the project run above; it only reads recorded-automation.
  'src/lib/automation/recorded/recordedWholePhoto.ts',
] as const);

/**
 * The desktop platform host and the bridge contract runtime it validates with. `bootPlatformHost`
 * imports this pair only when a v1 desktop bridge exists, so a browser never runs it; before this
 * pin every install still downloaded it. The desktop app serves from `gimpshop://app` with service
 * workers off, so keeping it out of the install precache cannot affect desktop. The files stay in
 * `src/lib/platform/host/` (the seam contract test pins that folder).
 */
export const DESKTOP_HOST_ON_DEMAND_SOURCE_PATHS = Object.freeze([
  'src/lib/platform/host/desktopBridgeContract.ts',
  'src/lib/platform/host/desktopPlatformHost.ts',
  // The desktop Accounts dialog: loaded only from a desktop host's Preferences or engine panel.
  'src/ui/dialogs/accounts/DesktopAccountsDialog.tsx',
  'src/ui/dialogs/accounts/useDesktopAccounts.ts',
  'src/ui/dialogs/accounts/desktopAccountsActions.ts',
  'src/ui/dialogs/accounts/accountsCopy.ts',
  // The Mac's own menu bar, started by `SystemMenuSeat` only where there is one.
  'src/ui/layout/SystemMenuFileRows.tsx',
  'src/ui/layout/shareFinishedPhoto.ts',
  'src/ui/layout/systemMenu.ts',
  'src/ui/layout/systemMenuLayout.ts',
] as const);

/**
 * The main-thread host of the Magic Wand worker. The worker it starts already ships in
 * `worker-lazy/`, so precaching the host alone bought nothing offline: both are fetched by the
 * first large-photo wand click, and that click falls back to the in-page wand when either is absent.
 */
export const WAND_SELECT_HOST_ON_DEMAND_SOURCE_PATHS = Object.freeze([
  'src/tools/select/wandSelectWorkerFactory.ts',
  'src/tools/select/wandSelectWorkerHost.ts',
] as const);

export const TEXT_FORMAT_ON_DEMAND_CHUNK_NAMES = Object.freeze(['text-format'] as const);

export const COLOR_COMPARISON_ON_DEMAND_CHUNK_NAMES = Object.freeze(['color-comparison'] as const);

/** Explicit Library subset creation; shared Library facades keep their existing residency. */
export const LIBRARY_ORGANIZATION_ON_DEMAND_CHUNK_NAMES = Object.freeze(['library-organization'] as const);
export const PROJECT_DUPLICATES_ON_DEMAND_CHUNK_NAMES = Object.freeze(['project-duplicates'] as const);
/** A project's destinations: the strip with its store, and the window that plans, exports and reports. */
export const PROJECT_DELIVERABLES_ON_DEMAND_CHUNK_NAMES = Object.freeze(['project-deliverables', 'project-deliverables-window'] as const);
export const PROJECT_HOME_ON_DEMAND_CHUNK_NAMES = Object.freeze(['project-home'] as const);
export const PROJECT_FAMILIES_ON_DEMAND_CHUNK_NAMES = Object.freeze(['project-families'] as const);
export const PROJECT_OVERVIEW_ON_DEMAND_CHUNK_NAMES = Object.freeze(['project-overview'] as const);
export const PROJECT_PRODUCTS_ON_DEMAND_CHUNK_NAMES = Object.freeze(['project-products'] as const);

/** Human selection refinement; native algorithms and the compact fallback retain their residency. */
export const SELECTION_REFINEMENT_ON_DEMAND_CHUNK_NAMES = Object.freeze(['selection-refinement'] as const);
export const MASK_REUSE_ON_DEMAND_CHUNK_NAMES = Object.freeze(['mask-reuse'] as const);
export const GRADIENT_RAMP_ON_DEMAND_CHUNK_NAMES = Object.freeze(['gradient-ramp'] as const);
export const LIBRARY_SOURCE_RECOVERY_ON_DEMAND_CHUNK_NAMES = Object.freeze(['library-source-recovery'] as const);
export const EXPORT_COMPARISON_ON_DEMAND_CHUNK_NAMES = Object.freeze(['export-comparison'] as const);
export const TARGET_REVIEW_ON_DEMAND_CHUNK_NAMES = Object.freeze(['target-review'] as const);
export const GUIDE_WORKFLOW_ON_DEMAND_CHUNK_NAMES = Object.freeze(['guide-workflow'] as const);
export const LAYER_CLIPPING_ON_DEMAND_CHUNK_NAMES = Object.freeze(['layer-clipping'] as const);
export const BLEND_IF_REVIEW_ON_DEMAND_CHUNK_NAMES = Object.freeze(['blend-if-review'] as const);
export const LIBRARY_SNAPSHOT_OPEN_ON_DEMAND_CHUNK_NAMES = Object.freeze(['library-snapshot-open'] as const);
export const EXPORT_SIZE_SET_ON_DEMAND_CHUNK_NAMES = Object.freeze(['export-size-set'] as const);
export const JOB_HISTORY_ON_DEMAND_CHUNK_NAMES = Object.freeze(['job-history'] as const);
export const SAVED_SELECTION_REUSE_ON_DEMAND_CHUNK_NAMES = Object.freeze(['saved-selection-reuse'] as const);
export const LAYER_GROUPING_ON_DEMAND_CHUNK_NAMES = Object.freeze(['layer-grouping'] as const);
export const LAYER_NAMING_ON_DEMAND_CHUNK_NAMES = Object.freeze(['layer-naming'] as const);
export const EFFECT_COLOR_REVIEW_ON_DEMAND_CHUNK_NAMES = Object.freeze(['effect-color-review'] as const);
export const VECTOR_ANCHOR_GEOMETRY_ON_DEMAND_CHUNK_NAMES = Object.freeze(['vector-anchor-geometry'] as const);
export const SHAPE_SELECTION_ON_DEMAND_CHUNK_NAMES = Object.freeze(['shape-selection'] as const);
export const LAYER_STYLE_SELECTION_ON_DEMAND_CHUNK_NAMES = Object.freeze(['layer-style-selection'] as const);
export const CULL_PREVIEW_ON_DEMAND_CHUNK_NAMES = Object.freeze(['cull-preview'] as const);
// `project-method-batch` holds the batch protocol, timing and photo-context modules only the method run and the Project
// Methods hub load; in `project-method-contracts` they sat inside the Jobs dialog's first-use closure.
export const PROJECT_METHOD_ON_DEMAND_CHUNK_NAMES = Object.freeze(['project-method', 'project-method-contracts', 'project-method-engine', 'project-method-capability', 'project-method-batch'] as const);
export const MARKETPLACE_BATCH_ON_DEMAND_CHUNK_NAMES = Object.freeze(['marketplace-batch', 'marketplace-color-difference', 'set-photo-math', 'agent-ask-set', 'ask-set-compare'] as const);
export const DOCUMENT_CLOSE_REVIEW_ON_DEMAND_CHUNK_NAMES = Object.freeze(['document-close-review'] as const);
export const LAYER_PHOTOGRAPHIC_MERGE_ON_DEMAND_CHUNK_NAMES = Object.freeze(['layer-photographic-merge'] as const);
export const EFFECT_SETTINGS_REUSE_ON_DEMAND_CHUNK_NAMES = Object.freeze(['effect-settings-reuse'] as const);
export const EXPORT_DELIVERY_REVIEW_ON_DEMAND_CHUNK_NAMES = Object.freeze(['export-delivery-review'] as const);
export const HISTORY_RETURN_ON_DEMAND_CHUNK_NAMES = Object.freeze(['history-return'] as const);
export const PALETTE_EXTRACTION_ON_DEMAND_CHUNK_NAMES = Object.freeze(['palette-extraction'] as const);
export const CHANNEL_MIXER_REVIEW_ON_DEMAND_CHUNK_NAMES = Object.freeze(['channel-mixer-review'] as const);
export const LIBRARY_VERSION_REVIEW_ON_DEMAND_CHUNK_NAMES = Object.freeze(['library-version-review'] as const);
export const SAVED_SELECTION_MANAGEMENT_ON_DEMAND_CHUNK_NAMES = Object.freeze(['saved-selection-management'] as const);
export const BATCH_EXPORT_REVIEW_ON_DEMAND_CHUNK_NAMES = Object.freeze(['batch-export-review'] as const);
export const CATALOGUE_CHECK_ON_DEMAND_CHUNK_NAMES = Object.freeze(['catalogue-check'] as const);
export const PROJECT_METHODS_ON_DEMAND_CHUNK_NAMES = Object.freeze(['project-methods'] as const);

/**
 * The filters that rewrite a layer's pixels (CLAHE, non-local means, SLIC, low-poly, anisotropic Kuwahara, …) and the
 * pixel-op modules only they import. They run in `wholeLayerFilter.worker`, which Vite builds on its own, so this root
 * emits nothing today; a page module that imports the registry one day lands here and not in the install. Charged to
 * the NON-AGENT on-demand aggregate (`NON_AGENT_ON_DEMAND_JS_ROOTS`): a person picks a filter from the menu.
 * `whole-layer-pixel-ops` keeps what healing, resizing and component searches call and is installed.
 */
export const WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES = Object.freeze(['whole-layer-filters'] as const);


/**
 * Options → Run Recipe… loads the project recipe workspace through
 * AutomationWorkspaceHost. The standalone service worker caches it on first
 * use. This root is charged to the non-Agent aggregate because the recipe
 * runner is reached from the project grid.
 */
export const PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES = Object.freeze(['project-automation'] as const);

/**
 * The OpenAI-shaped provider seat: the Responses protocol, its mock smoke
 * fixtures, the browser mock runner, the derived browser-run result, and the
 * vision grid they share.
 *
 * These modules shipped inside the install-precached
 * `assets/automationMutationExecutor-*.js` chunk, so every visitor installed
 * the whole provider protocol whether or not they ever opened the Automation
 * panel's harness. Every consumer reaches them from an asynchronous call site,
 * so an `await import()` at each site plus this root moves them onto the
 * reviewed first-use side.
 *
 * Charged to the NON-AGENT aggregate, and the name is the SEAT, not the Agent
 * family: `agent-provider-lazy` is deliberately NOT in
 * `AGENT_ON_DEMAND_JS_ROOTS`. The modules exist for the Automation panel's and
 * the bridge's provider harness, which an editor user reaches with no Agent Run
 * workspace open. `agentProviderTurn.ts` — emitted under `agent-lazy/` — is a
 * second, honest fetcher of the same protocol, so an opened Agent Run also
 * pulls this root; that is stated on the fence constant rather than hidden, and
 * it is not a reason to price the seat against the Agent family, which would
 * charge Agent Run for a harness it does not own.
 */
export const AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES = Object.freeze(['agent-provider'] as const);


// ── 4. Chunk Name to Output Root ─────────────────────────────────────────────

export function isAgentRunOnDemandChunkName(name: string): boolean {
  return (AGENT_RUN_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

export function isLutPickerOnDemandChunkName(name: string): boolean {
  return (LUT_PICKER_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

export function isPixelProvenanceOnDemandChunkName(name: string): boolean {
  return (PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}
export function isPerformanceOnDemandChunkName(name: string): boolean {
  return (PERFORMANCE_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}
export function isCullOnDemandChunkName(name: string): boolean {
  return (CULL_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

export function isLocalSegmentationOnDemandChunkName(name: string): boolean {
  return (LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

export function isCreativeStudioOnDemandChunkName(name: string): boolean {
  return (CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

export function isDesignerTeamOnDemandChunkName(name: string): boolean {
  return (DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/**
 * The emitted directory for a Designer Team chunk, or null when the name is not
 * one. Fail-closed by construction: an unlisted name gets no root and therefore
 * falls through to the caller's default, where the existing guards see it.
 */
export function designerTeamOnDemandChunkRoot(name: string): string | null {
  return isDesignerTeamOnDemandChunkName(name) ? `${name}-lazy` : null;
}

export function isAgentExperienceOnDemandChunkName(name: string): boolean {
  return (AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/**
 * The emitted directory for an Agent Experience chunk, or null when the name
 * is not one. Fail-closed by construction, exactly like the Designer Team
 * mapper above: an unlisted name gets no root and falls through to the
 * caller's default, where the existing guards see it. The root is derived
 * from the name (`${name}-lazy`) rather than re-typed, so the chunk name,
 * emitted directory, and registry entries cannot drift apart.
 */
export function agentExperienceOnDemandChunkRoot(name: string): string | null {
  return isAgentExperienceOnDemandChunkName(name) ? `${name}-lazy` : null;
}

export function isAgentLookOnDemandChunkName(name: string): boolean {
  return (AGENT_LOOK_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/**
 * The emitted directory for the CR6 Look chunk, or null when the name is not
 * one. Fail-closed and name-derived exactly like the two mappers above: an
 * unlisted name gets no root and falls through to the caller's default, where
 * the existing precache and boot guards see it, and the root is never re-typed
 * so the chunk name and the emitted directory cannot drift apart.
 */
export function agentLookOnDemandChunkRoot(name: string): string | null {
  return isAgentLookOnDemandChunkName(name) ? `${name}-lazy` : null;
}

export function isEditorCoachOnDemandChunkName(name: string): boolean {
  return (EDITOR_COACH_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/** The emitted directory for the CR8 Guard coach chunk, or null. */
export function editorCoachOnDemandChunkRoot(name: string): string | null {
  return isEditorCoachOnDemandChunkName(name) ? `${name}-lazy` : null;
}

export function textFormatOnDemandChunkRoot(name: string): string | null {
  return (TEXT_FORMAT_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function colorComparisonOnDemandChunkRoot(name: string): string | null {
  return (COLOR_COMPARISON_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function libraryOrganizationOnDemandChunkRoot(name: string): string | null {
  return (LIBRARY_ORGANIZATION_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function projectDuplicatesOnDemandChunkRoot(name: string): string | null {
  return (PROJECT_DUPLICATES_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function projectDeliverablesOnDemandChunkRoot(name: string): string | null {
  return (PROJECT_DELIVERABLES_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? 'project-deliverables-lazy' : null;
}

export function projectHomeOnDemandChunkRoot(name: string): string | null {
  return (PROJECT_HOME_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? 'project-home-lazy' : null;
}

export function projectFamiliesOnDemandChunkRoot(name: string): string | null {
  return (PROJECT_FAMILIES_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function projectOverviewOnDemandChunkRoot(name: string): string | null {
  return (PROJECT_OVERVIEW_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function projectProductsOnDemandChunkRoot(name: string): string | null {
  return (PROJECT_PRODUCTS_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function selectionRefinementOnDemandChunkRoot(name: string): string | null {
  return (SELECTION_REFINEMENT_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function maskReuseOnDemandChunkRoot(name: string): string | null {
  return (MASK_REUSE_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function gradientRampOnDemandChunkRoot(name: string): string | null {
  return (GRADIENT_RAMP_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function librarySourceRecoveryOnDemandChunkRoot(name: string): string | null {
  return (LIBRARY_SOURCE_RECOVERY_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function exportComparisonOnDemandChunkRoot(name: string): string | null {
  return (EXPORT_COMPARISON_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function targetReviewOnDemandChunkRoot(name: string): string | null {
  return (TARGET_REVIEW_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function guideWorkflowOnDemandChunkRoot(name: string): string | null {
  return (GUIDE_WORKFLOW_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function layerClippingOnDemandChunkRoot(name: string): string | null {
  return (LAYER_CLIPPING_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function blendIfReviewOnDemandChunkRoot(name: string): string | null {
  return (BLEND_IF_REVIEW_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function librarySnapshotOpenOnDemandChunkRoot(name: string): string | null {
  return (LIBRARY_SNAPSHOT_OPEN_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function exportSizeSetOnDemandChunkRoot(name: string): string | null {
  return (EXPORT_SIZE_SET_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function jobHistoryOnDemandChunkRoot(name: string): string | null {
  return (JOB_HISTORY_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function savedSelectionReuseOnDemandChunkRoot(name: string): string | null {
  return (SAVED_SELECTION_REUSE_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function isWholeLayerFiltersOnDemandChunkName(name: string): boolean {
  return (WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/**
 * The emitted directory for the whole-layer CPU filter chunk, or null.
 *
 * `whole-layer-filters` and the install-precached `whole-layer-pixel-ops` are
 * deliberately near-neighbours in name and deliberately NOT related by any
 * prefix rule: an unlisted name gets no root and falls through to `assets/`,
 * where the precache and boot guards see it. Matching `whole-layer-pixel-ops`
 * here would silently un-precache what healing and resizing call.
 */
export function wholeLayerFiltersOnDemandChunkRoot(name: string): string | null {
  return isWholeLayerFiltersOnDemandChunkName(name) ? `${name}-lazy` : null;
}

export function isProjectAutomationOnDemandChunkName(name: string): boolean {
  return (PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/**
 * Only the reviewed recipe runner chunk gets this root. Nearby project chunk
 * names stay under assets/, where the precache and boot guards see them.
 */
export function projectAutomationOnDemandChunkRoot(name: string): string | null {
  return isProjectAutomationOnDemandChunkName(name) ? `${name}-lazy` : null;
}

export function isAgentProviderOnDemandChunkName(name: string): boolean {
  return (AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/**
 * The emitted directory for the provider seat chunk, or null.
 *
 * The `agent-` in the name is the seat's subject, not a family claim: this root
 * is charged to the non-Agent aggregate, and no `startsWith('agent-')` rule
 * exists anywhere in this file, so a name cannot smuggle itself into the Agent
 * family — see AGENT_RUN_ON_DEMAND_CHUNK_NAMES.
 */
export function agentProviderOnDemandChunkRoot(name: string): string | null {
  return isAgentProviderOnDemandChunkName(name) ? `${name}-lazy` : null;
}

/**
 * The reserved output root for EVERY artifact Vite's SEPARATE worker build
 * emits: the worker entry, any chunk that build splits out, and any asset it
 * references.
 *
 * Why this root exists at all. Vite does not build Workers through
 * `build.rollupOptions`, and nothing in `emittedChunkFileName` is consulted for
 * one, so without this root every reservation in this file is invisible to
 * worker output and a worker's heavy imports land in the install-precached
 * `assets/` while every byte fence stays green. The Vite internals, and the
 * measurement, are in the guard that enforces it —
 * `evaluateWorkerOutputRouting` in `scripts/check-bundle-budget.ts`.
 *
 * Why a NEW root rather than reusing `whole-layer-filters-lazy/`. Reuse was the
 * first option assessed, and it fails on three counts:
 *
 *   1. The worker build's file names are ONE policy for every worker in the
 *      repo, present and future. They are patterns, not a name → root map, so
 *      there is no per-worker arm to add. Naming that single policy after the
 *      CPU filters would route a future decode or segmentation worker into the
 *      filters' directory, and a path name is a product contract, not a
 *      substring heuristic.
 *   2. A worker bundle is a separate Rollup pass that shares no chunk with the
 *      main graph, so a worker's copy of the kernels is ADDITIONAL bytes, not
 *      relocated ones. Folding them into `whole-layer-filters-lazy/` would make
 *      that root's growth unattributable: a 23rd filter and a second copy of
 *      all 22 would read identically on the gate's per-root line.
 *   3. `whole-layer-filters-lazy/` is defined by the module its single
 *      `await import()` door reaches. A worker entry is reached by
 *      `new Worker(url)` — not by an import at all. Two different fetch
 *      mechanisms in one directory is how a root stops meaning anything.
 *
 * Scope, stated because a catch-all root must state one: this root holds
 * worker-build output and nothing else. It is not a general "heavy things"
 * root, and no main-build chunk name maps to it. A worker that belongs to a
 * family with its own fence — an Agent-Run-only worker, say — needs its own
 * reserved root and its own entry in `AGENT_ON_DEMAND_JS_ROOTS`. The
 * fail-closed default charges every worker to the NON-Agent aggregate, because
 * the only worker the repo has planned is the whole-layer CPU kernel worker a
 * person reaches from the editor's own Filters menu.
 *
 * The honest cost, the same one every root here pays: a COLD first use with no
 * network degrades until the browser has been online once, because the service
 * worker runtime-caches this root on the gesture that first fetches it.
 */
export const WORKER_ON_DEMAND_OUTPUT_ROOT = 'worker-lazy';

/**
 * The three file-name kinds `config.worker.rollupOptions.output` accepts. Vite
 * supplies its own `assets/` default for all three and then spreads the repo's
 * output config over them, so configuring fewer than three leaves the omitted
 * kind on Vite's default — which is the install-precached root.
 */
export const WORKER_OUTPUT_FILE_KINDS = Object.freeze(['entry', 'chunk', 'asset'] as const);

export type WorkerOutputFileKind = (typeof WORKER_OUTPUT_FILE_KINDS)[number];

/**
 * The emitted file-name pattern for one kind of worker-build output.
 *
 * Unconditional by design, and deliberately the opposite fail direction from
 * `emittedChunkFileName`'s name map. In the main build an unreviewed chunk name
 * falling through to `assets/` is the safe answer: `assets/` is measured,
 * install-precached, and watched by the boot and shape guards. For worker
 * output `assets/` IS the failure, so there is no name to review and no
 * fall-through — everything the worker build emits routes out of install
 * precache, and a worker whose bytes should be mandatory is the case that has
 * to argue for itself.
 *
 * `scripts/check-bundle-budget.ts` re-derives all three patterns and fails if
 * any of them stops resolving under a registered on-demand root.
 */
export function workerOutputFileName(kind: WorkerOutputFileKind): string {
  return `${WORKER_ON_DEMAND_OUTPUT_ROOT}/[name]-[hash].${kind === 'asset' ? '[ext]' : 'js'}`;
}

/** Feature-specific workers use their first-use roots; other workers keep the common on-demand root. */
export function workerEntryFileName(chunk: { readonly name: string }): string {
  return ['askPreparation.worker', 'pixelPreparation.worker', 'subjectCutoutFull.worker', 'generalImageConnection.worker', 'generalImageStatus.worker'].includes(chunk.name)
    ? 'agent-lazy/[name]-[hash].js'
    : workerOutputFileName('entry');
}

// ── 5. Startup Reachability ──────────────────────────────────────────────────

const ICON_REEXPORT = /export \{([^}]*)\} from ['"]\.\/icons\/([\w-]+)\.js['"]/gu;
const ICON_IMPORT = /import\s*([^'";]*?)\s*from\s*['"]lucide-react['"]/gu;

/**
 * The lucide icon files start-up modules name. Every icon reaches the entry through the package's one barrel, so
 * `isEagerReachable` calls each icon in the app start-up code; the names in the start-up importers' own import
 * statements are the only thing that tells them apart. Answers `'unknown'` (keep them all preloaded) when an importer
 * or the barrel cannot be read as plain named imports.
 */
export function startupIconFiles(
  barrelId: string,
  getInfo: GetChunkPolicyModuleInfo,
  cache: Map<string, boolean>,
): ReadonlySet<string> | 'unknown' {
  return iconFilesNamedBy(barrelId, getInfo, importer => isEagerReachable(importer, getInfo, cache));
}

/** The icon files the chosen importers of the package's barrel name, or `'unknown'` when one cannot be read. */
export function iconFilesNamedBy(
  barrelId: string,
  getInfo: GetChunkPolicyModuleInfo,
  counts: (importer: string) => boolean,
): ReadonlySet<string> | 'unknown' {
  const barrel = getInfo(barrelId);
  if (!barrel?.code) return 'unknown';
  const fileOfName = new Map<string, string>();
  for (const [, names = '', file = ''] of barrel.code.matchAll(ICON_REEXPORT)) {
    for (const name of names.split(',')) fileOfName.set(name.replace('default as', '').trim(), file);
  }
  const files = new Set<string>();
  for (const importer of barrel.importers) {
    if (!counts(importer)) continue;
    const statements = [...(getInfo(importer)?.code ?? '').matchAll(ICON_IMPORT)];
    if (statements.length === 0) return 'unknown';
    for (const [, clause = ''] of statements) {
      const names = /^\{([^}]*)\}$/u.exec(clause)?.[1];
      if (names === undefined) return 'unknown';
      for (const name of names.split(',').map(entry => entry.trim().split(/\s+as\s+/u)[0]).filter(Boolean)) {
        const file = fileOfName.get(name!);
        if (file === undefined) return 'unknown';
        files.add(file);
      }
    }
  }
  return files;
}

/**
 * Where each icon goes, for one build: `icons` with start-up, `icons-lazy` stored with the app, or `menu-rare-icons`
 * beside the background screens when no other source names it. An unreadable importer keeps every icon in the first two.
 */
export function createIconChunkRule(cache: Map<string, boolean>, isBackground: (source: string) => boolean) {
  let startup: ReadonlySet<string> | 'unknown' | undefined;
  let installed: ReadonlySet<string> | 'unknown' | undefined;
  return (id: string, getInfo: GetChunkPolicyModuleInfo): 'icons' | 'icons-lazy' | 'menu-rare-icons' => {
    const icon = /\/dist\/esm\/icons\/([\w-]+)\.js$/u.exec(id)?.[1];
    if (icon && icon !== 'index') {
      const barrelId = id.replace(/icons\/[\w-]+\.js$/u, 'lucide-react.js');
      startup ??= startupIconFiles(barrelId, getInfo, cache);
      if (startup !== 'unknown') {
        if (startup.has(icon)) return 'icons';
        installed ??= iconFilesNamedBy(barrelId, getInfo, importer => !isBackground(importer));
        return installed === 'unknown' || installed.has(icon) ? 'icons-lazy' : 'menu-rare-icons';
      }
    }
    return isEagerReachable(id, getInfo, cache) ? 'icons' : 'icons-lazy';
  };
}

interface WalkResult {
  eager: boolean;
  /**
   * False when this result leaned on a truncated back-edge of the walk in
   * progress. A non-definitive `false` is path-dependent and must never be
   * memoized: with the cycle A ⇄ B where the entry also imports A, walking B
   * first visits A with B on the path, truncates the B edge, and would cache
   * a wrong `false` for intermediate nodes. `true` is always definitive — a
   * found entry chain does not depend on where the walk started.
   */
  definitive: boolean;
}

/**
 * True when a static-import chain links `id` to an entry module. Cycle-safe
 * (per-walk path set), memoized via the caller's `cache` (one Map per build),
 * and fail-safe: an unresolvable module counts as EAGER — the conservative
 * direction that preserves today's preloaded byte shape rather than silently
 * unpreloading something the boot path needs.
 */
export function isEagerReachable(
  id: string,
  getInfo: GetChunkPolicyModuleInfo,
  cache: Map<string, boolean>,
): boolean {
  return walk(id, getInfo, cache, new Set()).eager;
}

const CANVAS_ENTRY = '/src/ui/canvas/CanvasView.tsx';

/**
 * The sources only the canvas brings: `CanvasView` imports them, and nothing the start can reach, now or later, does so
 * without passing through the canvas. They load together right after the first picture (`EditorStage`), so they travel in
 * one file; left to Rollup they fall into dozens, and every install pays for the seams. A source that recovery or the
 * project page reads too stays out, or those would wait for the canvas. Derived from the import graph: nobody keeps a list.
 */
export function createCanvasChunkRule(): (id: string, getInfo: GetChunkPolicyModuleInfo, ids: () => Iterable<string>) => boolean {
  let canvas: Set<string> | null = null;
  return (id, getInfo, ids) => {
    if (canvas === null) {
      const all = [...ids()];
      const isCanvas = (each: string) => each.endsWith(CANVAS_ENTRY);
      const elsewhere = new Set(all.filter((each) => getInfo(each)?.isEntry));
      for (const each of elsewhere) {
        const info = getInfo(each);
        for (const imported of [...info?.importedIds ?? [], ...info?.dynamicallyImportedIds ?? []]) if (!isCanvas(imported)) elsewhere.add(imported);
      }
      canvas = new Set(all.filter(isCanvas));
      for (const each of canvas) for (const imported of getInfo(each)?.importedIds ?? []) if (!elsewhere.has(imported)) canvas.add(imported);
    }
    return canvas.has(id) && id.includes('/src/') && !id.includes('/src/ui/icons/');
  };
}

function walk(
  id: string,
  getInfo: GetChunkPolicyModuleInfo,
  cache: Map<string, boolean>,
  path: Set<string>,
): WalkResult {
  const cached = cache.get(id);
  if (cached !== undefined) {
    return { eager: cached, definitive: true };
  }
  if (path.has(id)) {
    // Back-edge of the walk in progress: this path cannot decide the module.
    return { eager: false, definitive: false };
  }

  path.add(id);
  try {
    const info = getInfo(id);

    if (info === null) {
      // Fail-safe direction (spec constraint 8): unknown counts as eager.
      cache.set(id, true);
      return { eager: true, definitive: true };
    }
    if (info.isEntry) {
      cache.set(id, true);
      return { eager: true, definitive: true };
    }

    let definitive = true;
    for (const importer of info.importers) {
      const result = walk(importer, getInfo, cache, path);
      if (result.eager) {
        cache.set(id, true);
        return { eager: true, definitive: true };
      }
      definitive &&= result.definitive;
    }

    if (definitive) {
      cache.set(id, false);
    }
    return { eager: false, definitive };
  } finally {
    path.delete(id);
  }
}

export function layerGroupingOnDemandChunkRoot(name: string): string | null {
  return (LAYER_GROUPING_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function vectorAnchorGeometryOnDemandChunkRoot(name: string): string | null {
  return (VECTOR_ANCHOR_GEOMETRY_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}
export function shapeSelectionOnDemandChunkRoot(name: string): string | null {
  return (SHAPE_SELECTION_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}
export function layerStyleSelectionOnDemandChunkRoot(name: string): string | null {
  return (LAYER_STYLE_SELECTION_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}
export function documentCloseReviewOnDemandChunkRoot(name: string): string | null {
  return (DOCUMENT_CLOSE_REVIEW_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function layerPhotographicMergeOnDemandChunkRoot(name: string): string | null {
  return (LAYER_PHOTOGRAPHIC_MERGE_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function effectSettingsReuseOnDemandChunkRoot(name: string): string | null {
  return (EFFECT_SETTINGS_REUSE_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function exportDeliveryReviewOnDemandChunkRoot(name: string): string | null {
  return (EXPORT_DELIVERY_REVIEW_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function historyReturnOnDemandChunkRoot(name: string): string | null {
  return (HISTORY_RETURN_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function cullPreviewOnDemandChunkRoot(name: string): string | null {
  return (CULL_PREVIEW_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}
export function projectMethodOnDemandChunkRoot(name: string): string | null {
  return (PROJECT_METHOD_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? 'project-method-lazy' : null;
}

export function marketplaceBatchOnDemandChunkRoot(name: string): string | null {
  return (MARKETPLACE_BATCH_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? 'marketplace-batch-lazy' : null;
}
export function paletteExtractionOnDemandChunkRoot(name: string): string | null {
  return (PALETTE_EXTRACTION_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function channelMixerReviewOnDemandChunkRoot(name: string): string | null {
  return (CHANNEL_MIXER_REVIEW_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function effectColorReviewOnDemandChunkRoot(name: string): string | null {
  return (EFFECT_COLOR_REVIEW_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function layerNamingOnDemandChunkRoot(name: string): string | null {
  return (LAYER_NAMING_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function libraryVersionReviewOnDemandChunkRoot(name: string): string | null {
  return (LIBRARY_VERSION_REVIEW_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function savedSelectionManagementOnDemandChunkRoot(name: string): string | null {
  return (SAVED_SELECTION_MANAGEMENT_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function batchExportReviewOnDemandChunkRoot(name: string): string | null {
  return (BATCH_EXPORT_REVIEW_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function catalogueCheckOnDemandChunkRoot(name: string): string | null {
  return (CATALOGUE_CHECK_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}

export function projectMethodsOnDemandChunkRoot(name: string): string | null {
  return (PROJECT_METHODS_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name) ? `${name}-lazy` : null;
}
