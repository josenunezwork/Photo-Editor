/**
 * What the canvas runs only on an open photo: strokes, healing, the magnetic path, fills, their History tiles, drag
 * marks and reads for a copy. Start-up carries this doorway; the code loads together with the renderer, and
 * `CanvasView` constructs no compositor before both have arrived. So a handler that needs a photo or the compositor may
 * call these at once. Code that runs while a component renders, or before a photo is open, may not: read then, a name
 * is still undefined. Never copy one at module scope or hand it on as a value; wrap the call instead.
 */
type CanvasEditing = typeof import('./canvasEditingIndex');

export let allStrokeDabs: CanvasEditing['allStrokeDabs'];
export let beginBrushStroke: CanvasEditing['beginBrushStroke'];
export let clearPendingStrokeBounds: CanvasEditing['clearPendingStrokeBounds'];
export let combinedPendingStrokeDirtyRect: CanvasEditing['combinedPendingStrokeDirtyRect'];
export let combinedStrokeCoveredGridTileRects: CanvasEditing['combinedStrokeCoveredGridTileRects'];
export let combinedStrokeDirtyRect: CanvasEditing['combinedStrokeDirtyRect'];
export let combinedStrokeTightTileRects: CanvasEditing['combinedStrokeTightTileRects'];
export let consumePendingStrokeDabs: CanvasEditing['consumePendingStrokeDabs'];
export let coverageToTextureBytes: CanvasEditing['coverageToTextureBytes'];
export let coverageToTextureBytesRegion: CanvasEditing['coverageToTextureBytesRegion'];
export let extendBrushStroke: CanvasEditing['extendBrushStroke'];
export let forkBrushStroke: CanvasEditing['forkBrushStroke'];
export let joinBrushStroke: CanvasEditing['joinBrushStroke'];
export let selectionClipTexelShift: CanvasEditing['selectionClipTexelShift'];
export let settleJoinedStroke: CanvasEditing['settleJoinedStroke'];
export let strokeCoverageSource: CanvasEditing['strokeCoverageSource'];
export let strokeCoverageStore: CanvasEditing['strokeCoverageStore'];
export let strokeDirtyRect: CanvasEditing['strokeDirtyRect'];
export let strokeHasCoverage: CanvasEditing['strokeHasCoverage'];
export let strokePendingDirtyRect: CanvasEditing['strokePendingDirtyRect'];
export let strokeSelectionClip: CanvasEditing['strokeSelectionClip'];
export let blendHealChannel: CanvasEditing['blendHealChannel'];
export let blendHealPixelOver: CanvasEditing['blendHealPixelOver'];
export let composeMultiSourceDonor: CanvasEditing['composeMultiSourceDonor'];
export let healComposedDonor: CanvasEditing['healComposedDonor'];
export let healDabDonors: CanvasEditing['healDabDonors'];
export let healRegion: CanvasEditing['healRegion'];
export let preloadHealWasm: CanvasEditing['preloadHealWasm'];
export let applyLiquifyPath: CanvasEditing['applyLiquifyPath'];
export let composeQuickMaskSelection: CanvasEditing['composeQuickMaskSelection'];
export let largestFittingHealDiameter: CanvasEditing['largestFittingHealDiameter'];
export let SPOT_HEAL_AUTOMATIC_MAX_RADIUS: CanvasEditing['SPOT_HEAL_AUTOMATIC_MAX_RADIUS'];
export let SPOT_HEAL_MAX_REDUCTION: CanvasEditing['SPOT_HEAL_MAX_REDUCTION'];
export let spotHealAutomaticSearchPlan: CanvasEditing['spotHealAutomaticSearchPlan'];
export let spotHealDabRect: CanvasEditing['spotHealDabRect'];
export let spotHealEdgeDabRect: CanvasEditing['spotHealEdgeDabRect'];
export let spotHealSearchHasRoom: CanvasEditing['spotHealSearchHasRoom'];
export let spotHealSearchRect: CanvasEditing['spotHealSearchRect'];
export let spotHealSourceFits: CanvasEditing['spotHealSourceFits'];
export let spotHealSourceRegionIsOpaque: CanvasEditing['spotHealSourceRegionIsOpaque'];
export let calmHealRim: CanvasEditing['calmHealRim'];
export let keepToSeenTones: CanvasEditing['keepToSeenTones'];
export let DEFAULT_DECIMATION_TOLERANCE: CanvasEditing['DEFAULT_DECIMATION_TOLERANCE'];
export let LivewireWorkerHost: CanvasEditing['LivewireWorkerHost'];
export let buildCostMap: CanvasEditing['buildCostMap'];
export let computeLivewireLinkField: CanvasEditing['computeLivewireLinkField'];
export let decimatePath: CanvasEditing['decimatePath'];
export let livewireRegion: CanvasEditing['livewireRegion'];
export let regionContainsPoint: CanvasEditing['regionContainsPoint'];
export let regionExceedsBudget: CanvasEditing['regionExceedsBudget'];
export let traceLivewirePath: CanvasEditing['traceLivewirePath'];
export let contextReopenAvailable: CanvasEditing['contextReopenAvailable'];
export let reopenContextFromSources: CanvasEditing['reopenContextFromSources'];
export let restoreContextFromCheckpoint: CanvasEditing['restoreContextFromCheckpoint'];
export let brushOptionsForRasterEffect: CanvasEditing['brushOptionsForRasterEffect'];
export let cloneSessionMachine: CanvasEditing['cloneSessionMachine'];
export let coalescedDocSamples: CanvasEditing['coalescedDocSamples'];
export let convolveSessionMachine: CanvasEditing['convolveSessionMachine'];
export let discardUnchangedFullDrawable: CanvasEditing['discardUnchangedFullDrawable'];
export let liquifySessionMachine: CanvasEditing['liquifySessionMachine'];
export let populateCoalescedDocSamples: CanvasEditing['populateCoalescedDocSamples'];
export let smudgeSessionMachine: CanvasEditing['smudgeSessionMachine'];
export let strokeAxisLocker: CanvasEditing['strokeAxisLocker'];
export let tileRectsNearCoverage: CanvasEditing['tileRectsNearCoverage'];
export let tryScheduleAsyncLayerTileCommit: CanvasEditing['tryScheduleAsyncLayerTileCommit'];
export let rasterizeQuickMaskTint: CanvasEditing['rasterizeQuickMaskTint'];
export let refreshQuickMaskTintRegion: CanvasEditing['refreshQuickMaskTintRegion'];
export let drawLassoDragOverlay: CanvasEditing['drawLassoDragOverlay'];
export let drawMagneticLassoDragOverlay: CanvasEditing['drawMagneticLassoDragOverlay'];
export let drawMarqueeDragOverlay: CanvasEditing['drawMarqueeDragOverlay'];
export let drawSelectionCarryReadout: CanvasEditing['drawSelectionCarryReadout'];
export let commitBoundedRegionPixelOpTransaction: CanvasEditing['commitBoundedRegionPixelOpTransaction'];
export let BoundedRegionPixelOpIntegrityError: CanvasEditing['BoundedRegionPixelOpIntegrityError'];
export let applyBucketFillToDrawable: CanvasEditing['applyBucketFillToDrawable'];
export let bucketFillCoverage: CanvasEditing['bucketFillCoverage'];
export let bucketFillCoverageToFullBytes: CanvasEditing['bucketFillCoverageToFullBytes'];
export let bucketFillCoverageToRectBytes: CanvasEditing['bucketFillCoverageToRectBytes'];
export let computeBucketFillRegion: CanvasEditing['computeBucketFillRegion'];
export let aimHealDab: CanvasEditing['aimHealDab'];
export let clearOutside: CanvasEditing['clearOutside'];
export let isSolidWithin: CanvasEditing['isSolidWithin'];
export let isWithin: CanvasEditing['isWithin'];
export let partFitsWhenMoved: CanvasEditing['partFitsWhenMoved'];
export let readPastEdge: CanvasEditing['readPastEdge'];
export let rectOnImage: CanvasEditing['rectOnImage'];
export let HealStrokeDabs: CanvasEditing['HealStrokeDabs'];
export let HealStrokeSpacing: CanvasEditing['HealStrokeSpacing'];
export let HealStrokeTiles: CanvasEditing['HealStrokeTiles'];
export let healScratchAgain: CanvasEditing['healScratchAgain'];
export let HealScratchStroke: CanvasEditing['HealScratchStroke'];
export let preloadHealScratchRepair: CanvasEditing['preloadHealScratchRepair'];
export let recordWideWorkerHealPoint: CanvasEditing['recordWideWorkerHealPoint'];
export let settlePendingHealStroke: CanvasEditing['settlePendingHealStroke'];
export let uploadHealedRect: CanvasEditing['uploadHealedRect'];
export let WIDE_WORKER_HEAL_RADIUS: CanvasEditing['WIDE_WORKER_HEAL_RADIUS'];
export let HealStrokePixels: CanvasEditing['HealStrokePixels'];
export let documentPixelsOnLayer: CanvasEditing['documentPixelsOnLayer'];
export let healDocumentRect: CanvasEditing['healDocumentRect'];
export let healLayerIsPlain: CanvasEditing['healLayerIsPlain'];
export let healReadableLayer: CanvasEditing['healReadableLayer'];
export let healSampleOffset: CanvasEditing['healSampleOffset'];
export let healSourcePoint: CanvasEditing['healSourcePoint'];
export let turnedHealCoverage: CanvasEditing['turnedHealCoverage'];
export let turnedHealDabGeometry: CanvasEditing['turnedHealDabGeometry'];
export let createCompatibleRegionTileDiffCommandParts: CanvasEditing['createCompatibleRegionTileDiffCommandParts'];
export let fullLayerHistoryBytes: CanvasEditing['fullLayerHistoryBytes'];
export let imagePixelsRegion: CanvasEditing['imagePixelsRegion'];
export let planRegionTileHistory: CanvasEditing['planRegionTileHistory'];
export let planRegionTileHistoryFromRects: CanvasEditing['planRegionTileHistoryFromRects'];
export let regionTileRects: CanvasEditing['regionTileRects'];
export let applySelectionEdit: CanvasEditing['applySelectionEdit'];
export let coverageEffectForTool: CanvasEditing['coverageEffectForTool'];
export let coverageFlushFingerprint: CanvasEditing['coverageFlushFingerprint'];
export let spotHealLayerIsEligible: CanvasEditing['spotHealLayerIsEligible'];
export let scopedExportPixels: CanvasEditing['scopedExportPixels'];
export let scopedExportPixelsAsync: CanvasEditing['scopedExportPixelsAsync'];
export let selectedLayerClipboardRegion: CanvasEditing['selectedLayerClipboardRegion'];
export let selectedLayerPixelsToClipboardBuffer: CanvasEditing['selectedLayerPixelsToClipboardBuffer'];

let loading: Promise<void> | null = null;

/** One request however many ask; a failed one is forgotten, so the next open tries again. */
export function loadCanvasEditing(): Promise<void> {
  return loading ??= import('./canvasEditingIndex').then((code) => {
    ({
      allStrokeDabs, beginBrushStroke, clearPendingStrokeBounds, combinedPendingStrokeDirtyRect,
      combinedStrokeCoveredGridTileRects, combinedStrokeDirtyRect, combinedStrokeTightTileRects,
      consumePendingStrokeDabs, coverageToTextureBytes, coverageToTextureBytesRegion, extendBrushStroke,
      forkBrushStroke, joinBrushStroke, selectionClipTexelShift, settleJoinedStroke, strokeCoverageSource,
      strokeCoverageStore, strokeDirtyRect, strokeHasCoverage, strokePendingDirtyRect, strokeSelectionClip,
      blendHealChannel, blendHealPixelOver, composeMultiSourceDonor, healComposedDonor, healDabDonors, healRegion, preloadHealWasm, applyLiquifyPath, composeQuickMaskSelection,
      largestFittingHealDiameter, SPOT_HEAL_AUTOMATIC_MAX_RADIUS, SPOT_HEAL_MAX_REDUCTION, spotHealAutomaticSearchPlan, spotHealDabRect,
      spotHealEdgeDabRect, spotHealSearchHasRoom, spotHealSearchRect, spotHealSourceFits, spotHealSourceRegionIsOpaque, calmHealRim, keepToSeenTones,
      DEFAULT_DECIMATION_TOLERANCE, LivewireWorkerHost, buildCostMap, computeLivewireLinkField, decimatePath,
      livewireRegion, regionContainsPoint, regionExceedsBudget, traceLivewirePath, contextReopenAvailable,
      reopenContextFromSources, restoreContextFromCheckpoint, brushOptionsForRasterEffect, cloneSessionMachine,
      coalescedDocSamples, convolveSessionMachine, discardUnchangedFullDrawable, liquifySessionMachine,
      populateCoalescedDocSamples, smudgeSessionMachine, strokeAxisLocker, tileRectsNearCoverage,
      tryScheduleAsyncLayerTileCommit, rasterizeQuickMaskTint, refreshQuickMaskTintRegion, drawLassoDragOverlay,
      drawMagneticLassoDragOverlay, drawMarqueeDragOverlay, drawSelectionCarryReadout,
      BoundedRegionPixelOpIntegrityError, commitBoundedRegionPixelOpTransaction, applyBucketFillToDrawable,
      bucketFillCoverage, bucketFillCoverageToFullBytes, bucketFillCoverageToRectBytes, computeBucketFillRegion,
      aimHealDab, clearOutside, isSolidWithin, isWithin, partFitsWhenMoved, readPastEdge, rectOnImage,
      HealStrokeDabs, HealStrokeSpacing, HealStrokeTiles, HealStrokePixels, healScratchAgain, HealScratchStroke, preloadHealScratchRepair, recordWideWorkerHealPoint, settlePendingHealStroke, uploadHealedRect, WIDE_WORKER_HEAL_RADIUS,
      documentPixelsOnLayer, healDocumentRect, healLayerIsPlain, healReadableLayer, healSampleOffset,
      healSourcePoint, turnedHealCoverage, turnedHealDabGeometry, createCompatibleRegionTileDiffCommandParts,
      fullLayerHistoryBytes, imagePixelsRegion, planRegionTileHistory, planRegionTileHistoryFromRects,
      regionTileRects, applySelectionEdit, coverageEffectForTool, coverageFlushFingerprint,
      spotHealLayerIsEligible, scopedExportPixels, scopedExportPixelsAsync, selectedLayerClipboardRegion,
      selectedLayerPixelsToClipboardBuffer,
    } = code);
  }).catch((error: unknown) => {
    loading = null;
    throw error;
  });
}
