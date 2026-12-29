import { persistRecentColors } from '@/lib/recent/recentColors';
import { getSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { assertFullResolutionReady, forgetFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { createDocumentCleanHistory } from './documentCleanHistory';
import { createGroupFoldHistory } from './groupFoldHistory';
import { createLayerVisibilityHistory, showsSameLayers } from './layerVisibilityHistory';
import { recordMaskWrites, refreshMaskTokens, type MaskOrigin } from './maskOrigins';
import { effectActionHistoryLabel, effectOpacityHistoryLabel, effectParameterHistoryLabel } from '@/lib/effect/effectHistoryCopy';
import { effectName, madeByPlacedLight } from '@/lib/effect/effectName';
import { planNewPointTextLayerV1, planPointTextLayerV1, planPointTextPlacementV1, pointTextAtDraftOriginV1, pointTextPlacementEligibleV1, textBoxReachV1, textBoxRoomV1, type PointTextPlacementOperation } from '@/lib/text/pointTextSourcePlan';
import { textBoxShowingWords } from '@/lib/text/textBoxGrowth';
import { TEXT_PERSPECTIVE_REFUSAL, TEXT_SOURCE_MEASUREMENT_REFUSAL, TEXT_SOURCE_GROWTH_REFUSAL } from '@/lib/text/textSourceCopy';
import { create } from 'zustand';
import { tileRectsForDirtyRect } from '@/engine/gl/rasterTileRects';
import { canSizeTextLayer, createTextSourceHistory, TextMemoryRefusedError } from './textSourceHistory';
import { createVectorSourceHistory, rasterizedShapeReplay } from './vectorSourceHistory';
import { createMaskRoom } from './maskRoom';
import { canGrowVectorLayer } from './vectorTileChange';
import { layerUngroupLockedReason, projectLayerUngroup, ungroupSelectionIds } from '@/lib/layer/layerUngroup';
import { planLayerGrouping, projectLayerGrouping } from '@/lib/layer/layerGrouping';
import { conflictEffectDraft, effectDraftWitness, ownsEffectDraft, type ActiveEffectDraft, type EffectDraft, type EffectDraftBeginResult, type EffectDraftKind, type EffectDraftResult, type EffectDraftToken } from './effectDraft';
import { newNodeForPhoto, type AdjustmentInitialSettings } from '@/lib/effect/patternSize';
import { EFFECT_DRAFT_COPY } from '@/lib/effect/effectDraftCopy';
import { conflictLayerOpacityDraft, layerOpacityWitness, ownsLayerOpacityDraft, type ActiveLayerOpacityDraft, type LayerOpacityDraft, type LayerOpacityBeginResult, type LayerOpacityResult, type LayerOpacityToken } from './layerOpacityDraft';
import { LAYER_OPACITY_DRAFT_COPY } from '@/lib/layer/layerOpacityDraftCopy';
import {
  attachHistoryRecordedWitnessV1,
  bindHistoryRecipeMintWitnessPlanV1,
  consumeHistoryRecipeMintWitnessV1,
  createExactHistoryRecipeMintWitnessV1,
  type HistoryRecipeMintProducerV1,
  type HistoryRecipeMintWitnessV1,
  recordedAddTextPayloadV1,
  recordedSelectionPayloadV1,
} from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { AutomationMintedRecipeStep, AutomationMintedStepParams } from '@/lib/automation/recipe/recipeTypes';
import { createWorkspaceSlice, startingLineStrokeWidth, type MaskGrays, type PanelDockFocusRequest, type SavedPaletteMutationReceipt, type WorkspaceSliceActions } from './slices/workspaceSlice';
import { createLayerStylePresetSlice, createOperationPresetSlice, createTextStylePresetSlice, type LookPresetSaveResult, type LookPresetUpdateResult, type LookPresetDeleteResult, type LookPresetRenameResult, type LayerStylePresetSaveResult, type TextStylePresetSaveResult, type StylePresetDeleteResult } from './slices/presetSlices';
import { createBrushTipLibrarySlice, type BrushTipLibrarySlice } from './slices/brushTipSlice';
import {
  createSavedSelectionSlice,
  savedSelectionRequestIsCurrent,
  type SavedSelectionSlice,
  type SavedSelectionDialogRequest,
  type SavedSelectionMetadataResult,
} from './slices/selectionSlices';
import { createSavedSelectionHistory, savedSelectionMovePatch, type MovedSavedSelections, type SavedSelectionMetadataKind } from './savedSelectionHistory';
import { EMPTY_SAVED_SELECTIONS, type SavedSelection } from '@/model/SavedSelection';
import { SAVED_SELECTION_METADATA_COPY, savedSelectionCommandLabel } from '@/lib/selection/savedSelectionCopy';
import { useDocumentTabsStore } from './documentTabsStore';
import { CHANNELS_SLICE_RESET, createChannelsSlice, type ChannelsSlice } from './slices/channelsSlice';
import { createQuickMaskSlice, type QuickMaskSlice } from './slices/quickMaskSlice';
import { createColorSamplerSlice, type ColorSamplerSlice } from './slices/colorSamplerSlice';
import { createRecentFilesSlice, type RecentFilesSlice } from './slices/recentFilesSlice';
import { createGuideSlice, type GuideSlice } from './slices/guideSlice';
import { createAnnotationSlice, type AnnotationSlice } from './slices/annotationSlice';
import { createLayerPropertyDraftSlice, type LayerPropertyDraftSlice } from './slices/layerPropertyDraftSlice';
import { createLayerStyleSlice, layerStyleTargetRefusal, type LayerStyleSlice } from './slices/layerStyleSlice';
import { createLayerPlacementSlice, type LayerPlacementSlice } from './slices/layerPlacementSlice';
import {
  createLayerMaskSlice,
  type LayerMaskSlice,
  type MaskPropertiesDraftBeginResult,
  type MaskPropertiesDraftResult,
  type MaskPropertiesDraftToken,
} from './slices/layerMaskSlice';
import { createLayerStackSlice, type LayerStackSlice } from './slices/layerStackSlice';
import { createPhotoFrameSlice, type PhotoFrameSlice } from './slices/photoFrameSlice';
import { createAddFromAnotherPhotoSlice, fitted, shadowOfThing, softened, type AddFromAnotherPhotoSlice } from './slices/addFromAnotherPhoto';
import type { LayerResourceBridge } from './layerResourceBridge';
import { layerInTextStyle, layerWithReadableRefit, layerWithReadableText } from './textStyleLayer';
import { createLayerStyleSelectionSlice, type LayerStyleSelectionSlice } from './slices/layerStyleSelectionSlice';
import { createViewportSlice, fitViewport, fitViewportForDocument, hasMeasuredCanvas, type ViewportSlice } from './slices/viewportSlice';
import { createLayerThumbnailSlice, type LayerThumbnail, type LayerThumbnailSlice } from './slices/layerThumbnailSlice';
import {
  estimateDocumentRetainedBytes, parkDocumentSelection, unparkDocumentSelection, type DocumentSaveDestination,
} from '@/lib/document/documentTabs';
import { billRetainedSelectionMask, documentPairRetainedBuffers, inheritSelectionCommandEndpoints, registerSelectionCommandEndpoints } from './selectionMemoryBilling';
import {
  DocumentIdentityWeakMap, encodeSelectionMask8, existingSelectionHistoryEndpoint, selectionHistoryEndpoint,
  selectionMask8ExpectedLength,
  type SelectionHistoryEndpoint, type SelectionMask8Snapshot,
} from '@/model/selectionMask8';
import {
  colorSamplerContext,
  customPresetLabel,
  documentWithActiveLayerInvariant,
  layerName,
  stringListsEqual,
} from './editorStateHelpers';
import {
  LAYER_BOUNDS_SELECTION_LABELS,
  insertLayer,
  insertionIndexAboveActive,
  insertionIndexForWords,
  layerCountHistoryLabel,
  normalizeSelectedLayerIds,
  operationLayerIdsForRequestedLayer,
  parentForNewLayer,
  setDocumentForLayerMutation,
  updateLayerSet,
  withLayerBlendIf,
  type LayerFlipAxis,
} from './layerStateHelpers';
import {
  MAX_TEXT_FONT_SIZE,
  MAX_TEXT_LETTER_SPACING,
  MAX_TEXT_LINE_HEIGHT,
  MIN_TEXT_FONT_SIZE,
  MIN_TEXT_LETTER_SPACING,
  MIN_TEXT_LINE_HEIGHT,
  TEXT_BOX_FIT_LABELS,
  TEXT_FIT_LABELS,
  clampFiniteNumber,
  normalizeTextUpdate,
  textLayerRequest,
  type TextFitTarget,
} from './textStateHelpers';
import { offsetKeepingWordsOnPhoto, wordsKeptOnPhoto } from './textKeptOnPhoto';
import { centerTextLayerOnCanvas, selectTextLayerInk } from './textLayerInk';
import { isSameUniformTextPlan, planUniformTextScale } from './textUniformScale';
import {
  committedRevisionAfterPreview,
  duplicateEffectNode,
  duplicateLayerStyleInActiveLayer,
  findLayerEffect,
  removeEffect,
  reorderEffect,
  resetEffectParamsValue,
  setEffectOpacityValue,
  setEffectParamValue,
  setEffectStackEnabledValue,
  updateEffect,
  withTransientRevision,
} from './effectStateHelpers';

import { autoCommandParams } from '@/lib/autoEnhance';
import { requestSmoothSkin } from '@/lib/shell/smoothSkinRequest';
import {
  autoEnhanceHistogramRefusalMessage,
  NO_COLOR_CAST_FOUND,
  PHOTO_ALREADY_BALANCED,
  type AutoEnhanceCommandLabel,
} from '@/lib/shell/autoEnhanceCopy';
import { measureLookPhoto } from '@/lib/shell/lookPhotoAdaptationLoader';
import { buildResizedCanvasDocumentV1, hasCanvasSizedMaskV1 } from '@/lib/automation/agent/recipe/agentRecipeDocumentBuilders';
import { instantiateStylePreset, type LayerStylePreset } from '@/engine/layerStylePresets';
import { instantiateOpPresetNodes, opPresetInstanceKey, type OpPreset } from '@/engine/ops/presets';
import { createAdjustmentNode, opFindsItsArea, stableParamHash, opDisplayLabel } from '@/engine/ops/registry';
import type { EffectSoloTarget } from '@/lib/effect/effectSoloPreview';
import { LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import type { EssentialPanelDockPanelId, PanelColumnId, PanelDockPanelId } from '@/lib/shell/panelDock';
import { mergeEditorStoreSlices, type EditorStoreCore } from './editorStoreSlices';
import { createParkedTabCommands, withSizeLinkKept, type ParkedTabCommands } from './parkedTabCommands';
import { noteMeasuredOnPhoto } from '@/lib/effect/measuredOnPhoto';
import type { CloneSource } from '@/lib/shell/cloneSource';
import { adjustmentUnavailable, type AdjustmentNode, type AdjustmentOpType, type AdjustmentParamValue } from '@/model/AdjustmentNode';
import type { Homography } from '@/lib/homography';
import { layerUnitMap, moveAdjustmentArea, rebaseAdjustmentAreas, remapAdjustmentAreas } from '@/model/AdjustmentArea';
import { normalizeLayoutFrames, type LayoutFrame } from '@/model/LayoutFrame';
import {
  bumpRevision,
  createBlankDocument,
  pruneUnreferencedLutAssets,
  replaceLayers,
  setDocumentActiveLayer,
  setDocumentSelection,
  updateLayer,
  type Document,
} from '@/model/Document';
import { lutAssetByteLength, type LutAsset } from '@/model/LutAsset';
import { buildLutEffect } from '@/lib/layer/lutEffect';
import { activeLayerOf, createAdjustmentLayer, createGroupLayer, createId, createRasterLayer, createSmartObjectContent, createTextContent, findLayerById, isTextBendActive, layerSourceSize, normalizeBlendIf, normalizeTextRuns, parseTextBend, parseTextTypographyDefaults, type AdjustmentScope, type BlendIf, type Layer, type TextContent } from '@/model/Layer';
import { canLayerClipToBelow, insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { addAdjustmentsOverRepairs, topRepairOver } from '@/lib/layer/repairLayers';
import { applyTextSplices, type TextSplice, type TextSpliceFailureReason } from '@/lib/text/textSplice';
import { keepTextLinesInPlace } from '@/lib/text/textLinePlace';
import { calmSpotAndShadeForNewText, type ReadableText } from '@/lib/text/readableText';
import type { PhotoForTextStyle } from '@/lib/text/textStyleOnPhoto';
import { formatTextRuns, type TextFormatRange, type TextRunFormatChange, type TextRunFormatFailure } from '@/lib/text/textRunFormatting';
import { BACKGROUND_REPLACEMENT_COPY } from '@/lib/selection/backgroundReplacementCopy';
import { cleanCutoutEdges, cutoutEdgeBytes } from './cutoutEdgeWrite';
import { canReplaceBackground, planNewBackground, type PhotoMaskTarget } from '@/lib/selection/photoMaskLayers';
import type { ContactShadow } from '@/lib/layer/contactShadow';
import { CONTACT_SHADOW_COPY } from '@/lib/layer/contactShadowCopy';
import type { ShapeWithWords } from '@/model/shapeWithWords';
import { growShapeLayer, planNewShapeLayer, planRasterizedShape } from '@/lib/vector/shapeSourcePlan';
import { openCodeLogos } from '@/lib/vector/codeLogo';
import { decimatePolyline, flattenVectorPath, renderVectorToPixels, vectorPaintBounds } from '@/lib/vector/vector';
import { reconcileAnchorRef, type VectorAnchorRef } from '@/lib/vector/vectorPathEdit';
import { SHAPE_LAYER_NAMES } from '@/lib/vector/vectorLayer';
import { textLayerNameAfterEdit } from '@/lib/text/textLayerName';
import {
  shapePathFromRect,
  validateVectorContent,
  type VectorContent,
  type VectorFill,
  type VectorPath,
  type VectorShapeKind,
  type VectorStroke,
} from '@/model/VectorContent';
import { codeLayerNameAfterEdit } from '@/model/VectorCode';
import { fittedTextFontSize, fittedTextFontSizeForBounds, textPositionForBoundsCenter, textToSelection, type TextCenterAxis } from '@/lib/text/textSelection';
import { featherSelectionFast } from '@/lib/selection/featherSelectionFast';
import { layerMovedToOffset, layerQuadFromCorners } from '@/lib/layer/layerQuad';
import { layerContentBounds, layerContentCorners, layerContentSourceBox, setLayerAlphaReader, setLayerMaskBoundsReader, setLayerPixelBoundsReader } from '@/lib/layer/layerContentBounds';
import { documentSelectionToSource, layerDocumentCorners, layerHasLockedAncestry, layerRotationCenter, sourceSelectionToDocument } from '@/lib/layer/layerTransform';
import {
  croppedLayerRect,
  croppedLayerRefusal,
  layerAlignTargetBounds,
  LAYER_CROP_LABELS,
  type LayerFitTarget,
} from '@/lib/layer/layerAlign';
import type { TextStylePreset } from '@/lib/text/textStylePresets';
import { rememberPresetAddedStyles, stylesWithPresetAdded } from '@/lib/layer/presetAddedStyles';
import { normalizeHexColor } from '@/lib/color/color';
import type { AppearanceState, ThemeMode } from '@/lib/platform/appearance';
import type { ExperienceMode } from '@/lib/shell/experienceMode';
import type { BlendMode, Point } from '@/model/types';
import {
  combineSelections,
  combineSelectionsOwned,
  createFullSelection,
  createSelectionFromMask,
  invertSelection as invertSelectionMask,
  isKnownFullSelection,
  rasterizePolygon,
  type Selection,
  type SelectionCombineMode,
} from '@/model/Selection';
import type { DrawableKind } from '@/engine/Compositor';
import type { ColorSamplerDocumentContext } from '@/lib/color/colorSamplers';
import { admitDocumentByteGrowth, admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { isPublishingPointMove } from '@/lib/document/canvasPointMoves';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { layingPixelsAnew } from '@/lib/document/layerPixelRecord';

import {
  clearHistory as clearHistoryState,
  detachOldestSteps,
  createHistoryState,
  detachHistory,
  disposeHistoryCommands,
  estimateRetainedMemory,
  historyRetainedBufferBytes,
  initiateHistorySpills,
  planPushCommand,
  redoCommand,
  registerCommandBottomEvictionResources,
  withFreedCopies,
  undoCommand,
  warmHistoryNearCursor,
  type Command,
  type CommandSpillController,
  notifyHistoryCommandUndone,
  type HistoryPushPlan,
  type HistoryState,
  type HistoryTrimSignal,
} from './history';
import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { historyStepTaken, isMemoryRefusal, type HistoryRoom } from './memoryLimitNotice';
import { pixelFailureReason } from './graphicsMemoryNotice';
import { createMemoryRefusalNotices } from './memoryRefusalNotices';
import { createHistoryReplayQueue } from './historyReplayQueue';
import { createLayerCropReplay } from './layerCropReplay';
import { createLayerSelectionCapture } from './layerSelectionCapture';
import { createSourceLayerPixels } from './sourceLayerPixels';
import { HistoryThumbnailCache, historyThumbnailKey } from '@/lib/history/historyVisuals';
import { heldStepKeyRun } from '@/lib/history/stepKeyRun';
import { decideGestureUndoTarget, gestureUndoDocuments } from './gestureUndoTarget';
import { notedStepDocuments, noteStepDocuments, type StepDocuments } from './historyStepDocuments';
import { publishCanvasPointer } from './canvasPointerStore';

import type {
  ToolId,
  Viewport,
  CursorPosition,
  NewDocumentFill,
  CanvasAnchor,
  EffectDropPosition,
  TextLayerOptions,
  PickedColorReadout,
  ChannelTarget,
  ToolOptionsState,
} from '@/model/EditorValueTypes';
// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Shared API and resource bridge       — Public exports and compositor hooks keep model changes paired with GPU ownership.
//   2. Drafts and recipe-mint helpers       — Preview drafts bind exact before/after documents to trusted history evidence.
//   3. Document-session snapshots           — Capture shape and identity equality define exact open-tab restoration.
//   4. Mutation authority and failure data  — Opaque tokens, quarantine records, and warnings keep transitions fail-closed.
//   5. Editor state contract                — One interface composes extracted slice state with every public store action, layer placement and layer styles included.
//   6. Publication identity registries      — WeakMaps bind exact documents to command witnesses and published lineage.
//   7. Atomic store implementation          — One Zustand closure publishes document, history, resource, and slice state atomically; placement and style actions commit from their slices through a port.
//   8. Publication lineage queries          — Read-only helpers expose evidence only for the exact current document.
// Search for "── N." to jump. Readers that parse this file as text: src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.test.ts.
// 2026-09-16 (ADR 0068 §2 addendum): the nine layer-placement actions are slices/layerPlacementSlice.ts
// and the seven layer-style actions are slices/layerStyleSlice.ts; both commit through a
// commitDocumentChange port over runDocumentCommand. flipLayer, cropLayerToBounds and
// duplicateLayerStyle stayed because they read other closure-private helpers. A chmod-000 probe of
// this file failed 483 suites — 11 read it as text, 472 import it — and the two readers named above
// are the only ones pinned to this exact path, so re-run the probe before moving anything else out.
// 2026-12-07: the resource-bridge contract is layerResourceBridge.ts (types only), the ten layer-mask
// members are slices/layerMaskSlice.ts and the sixteen layer-stack actions (create, duplicate, delete,
// reorder, per-layer flags, group collapse) are slices/layerStackSlice.ts, through the same kind of
// port. None of the text readers above matched a moved line. Group/ungroup, crop, flip and
// replaceLayerBackground stayed: they reach closure-private recovery or publication helpers.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Shared API and resource bridge ────────────────────────────────────────

export type { LayerAlignKind, LayerAlignTarget, LayerAnchor, LayerFitTarget } from '@/lib/layer/layerAlign';
export { DEFAULT_BACKGROUND_COLOR, DEFAULT_FOREGROUND_COLOR } from './editorStateHelpers';
export { normalizeLayerOperationIds, normalizeSelectedLayerIds } from './layerStateHelpers';
export type { LayerFlipAxis, LayerSelectionOperationKind } from './layerStateHelpers';

export type PanelId = PanelDockPanelId;

export interface ActiveEditTarget {
  kind: DrawableKind;
  layerId: string;
}

export interface TextSpliceCommitRequest {
  readonly layout?: import('@/lib/text/textDraft').TextDraftLayout;
  /** Exact source object captured when the local text transaction began. */
  readonly expectedDocument: Document;
  readonly documentId: string;
  readonly baseRevision: number;
  readonly baseContent: string;
  readonly finalContent: string;
  readonly splices: readonly TextSplice[];
  /** Styles of single letters in `finalContent` as the draft shows them; null for none. Left out, the splices carry the stored ones. */
  readonly runs?: TextContent['runs'] | null;
  /** The shadow chosen during the edit; null takes it away. Left out, the layer keeps its own. */
  readonly readable?: ReadableText | null;
}

export interface TextRunStyleCommitRequest extends TextFormatRange {
  readonly expectedDocument: Document;
  readonly expectedText: TextContent;
  readonly replacementEpoch: number;
  readonly revision: number;
  readonly change: TextRunFormatChange;
}

export type TextRunStyleCommitStatus = 'committed' | 'unchanged' | 'document-stale'
  | 'target-unavailable' | 'resource-unavailable' | 'mutation-refused' | 'publication-unconfirmed'
  | TextRunFormatFailure;

export type TextSpliceCommitStatus =
  | 'committed'
  | 'unchanged'
  | 'document-stale'
  | 'target-unavailable'
  | 'content-stale'
  | TextSpliceFailureReason
  | 'final-content-mismatch'
  | 'publication-unconfirmed';

// True when `selection` already selects every pixel fully and unfeathered, so Select All has
// nothing to change. A uniform 0.5 mask fails on its first value; only a real full mask is scanned.
function selectionIsFullyOpaque(selection: Selection | null, width: number, height: number): boolean {
  const bounds = selection?.bounds;
  if (!selection || selection.width !== width || selection.height !== height || selection.feather !== 0
    || !bounds || bounds.x !== 0 || bounds.y !== 0 || bounds.w !== width || bounds.h !== height) {
    return false;
  }
  if (isKnownFullSelection(selection)) return true;
  const { data } = selection;
  for (let index = 0; index < data.length; index += 1) {
    if (data[index] !== 1) return false;
  }
  return true;
}

function sameTextStyleFields(left: object, right: object): boolean {
  const leftEntries = Object.entries(left);
  const rightEntries = Object.entries(right);
  return leftEntries.length === rightEntries.length
    && leftEntries.every(([key, value]) => Object.is(value, (right as Record<string, unknown>)[key]));
}

function textContentEquivalent(left: TextContent, right: TextContent): boolean {
  const { paragraphs: leftParagraphs, runs: leftRuns, ...leftBase } = left;
  const { paragraphs: rightParagraphs, runs: rightRuns, ...rightBase } = right;
  if (!sameTextStyleFields(leftBase, rightBase)) return false;
  if ((leftRuns?.length ?? 0) !== (rightRuns?.length ?? 0) || (leftParagraphs?.length ?? 0) !== (rightParagraphs?.length ?? 0)) return false;
  if (!(leftRuns ?? []).every((run, index) => {
    const candidate = rightRuns?.[index];
    return candidate !== undefined && run.start === candidate.start && run.end === candidate.end && sameTextStyleFields(run.style, candidate.style);
  })) return false;
  return (leftParagraphs ?? []).every((paragraph, index) => {
    const candidate = rightParagraphs?.[index];
    return candidate !== undefined && paragraph.index === candidate.index && sameTextStyleFields(paragraph.style, candidate.style);
  });
}

export type { LayerThumbnail } from './slices/layerThumbnailSlice';
export type { LayerResourceBridge, ScopeSourceData } from './layerResourceBridge';
export type { LayerBatchNamingMember, LayerBatchNamingRequest } from './slices/layerStackSlice';

/** Allocate transparent GPU resources for the raster layers in a newly created blank document. */
export function initializeBlankDocumentResources(
  document: Document,
  bridge: LayerResourceBridge | null,
): void {
  if (!bridge) {
    return;
  }

  for (const layer of document.layers) {
    if (layer.type === 'raster') {
      bridge.createLayer(layer, [0, 0, 0, 0]);
    }
  }
}

// ── 2. Drafts and recipe-mint helpers ────────────────────────────────────────

type OperatorHistoryRecipeMintProducerV1 = Extract<HistoryRecipeMintProducerV1, 'operator-add-adjustment' | 'operator-add-effect' | 'operator-layer-properties'>;

interface OperatorHistoryRecipeMintV1 {
  readonly producer: OperatorHistoryRecipeMintProducerV1;
  readonly step: AutomationMintedRecipeStep;
  readonly supersedesKey: string | null;
}

function operatorNodeRecipeMintV1(
  node: AdjustmentNode,
  adjustment: boolean,
): OperatorHistoryRecipeMintV1 | null {
  if (node.type === '3d-lut' || opFindsItsArea(node.type)) return null;
  return {
    producer: adjustment ? 'operator-add-adjustment' : 'operator-add-effect',
    step: {
      type: adjustment ? 'minted-adjustment-add' : 'minted-effect-add',
      op: node.type,
      scope: adjustment ? 'document' : 'layer',
      params: node.params as unknown as AutomationMintedStepParams,
      opacityBps: Math.round((node.opacity ?? 1) * 10_000),
    },
    supersedesKey: node.id,
  };
}

function operatorLayerPropertyRecipeMintV1(
  step: Extract<AutomationMintedRecipeStep, { type: 'minted-layer-property' }>,
): OperatorHistoryRecipeMintV1 {
  return { producer: 'operator-layer-properties', step, supersedesKey: null };
}

function operatorNodeRecipeMintFromDocumentV1(
  document: Document,
  layerId: string,
  nodeId: string,
): OperatorHistoryRecipeMintV1 | null {
  const layer = findLayerById(document.layers, layerId);
  const node = layer?.effects.find((effect) => effect.id === nodeId);
  return node
    ? operatorNodeRecipeMintV1(node, layer?.type === 'adjustment' && layer.effects[0]?.id === node.id)
    : null;
}

function attachOperatorHistoryRecipeMintWitnessV1(
  command: Command,
  before: Document,
  after: Document,
  mint: OperatorHistoryRecipeMintV1 | null,
): void {
  if (!mint) return;
  const witness = createExactHistoryRecipeMintWitnessV1(mint.step, {
    parentRecipeDigest: null,
    parentRecipeId: null,
    producer: mint.producer,
    stepIndex: null,
    supersedesKey: mint.supersedesKey,
  }, before);
  bindHistoryRecipeMintWitnessPlanV1(witness, before, after);
  command.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(witness, before, after, command) ?? undefined;
}

// ── 3. Document-session snapshots ────────────────────────────────────────────

/** Exact in-memory state owned by one open document tab. GPU resources remain
 * in the shared compositor and history commands keep their live closures. */
export interface EditorDocumentSession {
  document: Document | null;
  dirty: boolean;
  savedProjectName: string | null;
  savedProjectDestination?: DocumentSaveDestination | null;
  viewport: Viewport;
  /** The canvas box `viewport` was kept against; null while it waited for the editor's. */
  viewportBox?: EditorState['canvasSize'] | null;
  /** The view was still the editor's own fit, so it fits again whatever box it returns to. */
  viewportFollowsCanvas?: boolean;
  activeLayerId: string | null;
  selectedLayerIds: string[];
  history: HistoryState;
  layerThumbnails: Record<string, LayerThumbnail>;
  pendingInitialFit: boolean;
  opacityDraft: LayerOpacityDraft | null;
  effectDraft: EffectDraft | null;
  selectedEffectId: string | null;
  activeEditTarget: ActiveEditTarget | null;
  quickMaskActive: boolean;
  channelTarget: ChannelTarget;
  lastPickedColor: PickedColorReadout | null;
  lastPickedColorContext: ColorSamplerDocumentContext | null;
  compareEffectsEnabled: boolean;
  compareEffectsSplit: number;
  compareEffectsPeek: boolean;
  effectSoloTarget: EffectSoloTarget | null;
  documentStartContext: 'blank-canvas' | null;
}

/** Exact post-push state that CanvasView may capture only after rendering and idle. */
export interface HistoryThumbnailCaptureTarget {
  readonly document: Document;
  readonly entryIndex: number;
  readonly key: string;
  readonly revision: number;
  /**
   * CR8 §1.6 — the exact `Command` object this target was minted for.
   *
   * `entryIndex` is derived from the current stack length, and a stack length
   * is not an identity: a new command clears redo, coalescing replaces the top
   * command, and trimming removes old ones (`src/lib/history/history.ts`), so
   * the same index can name three different edits within one session. Command
   * identity is the property that survives undo/redo and does not survive
   * branching — the invariant `historyVisuals.ts` already states. A consumer
   * that caches anything against a committed edit must key on this, and treat
   * `entryIndex` as presentation metadata.
   */
  readonly command: Command;
  /**
   * A monotonic per-mint sequence number, so a consumer holding a pending
   * asynchronous capture can tell that a newer commit has superseded it and
   * DROP the older work rather than queue it. It counts targets minted by this
   * store instance; it is not a document, session, or revision number, and it
   * carries no authority.
   */
  readonly generation: number;
}

/** Exact identity check used before declaring an isolated session restored. The view's box and whether it follows that box are the window's, not the document's: a resize during the work is no damage. */
export function editorDocumentSessionsEqual(left: EditorDocumentSession, right: EditorDocumentSession): boolean {
  return left.document === right.document
    && left.dirty === right.dirty
    && left.savedProjectName === right.savedProjectName
    && left.savedProjectDestination === right.savedProjectDestination
    && left.viewport === right.viewport
    && left.activeLayerId === right.activeLayerId
    && stringListsEqual(left.selectedLayerIds, right.selectedLayerIds)
    && left.history === right.history
    && left.layerThumbnails === right.layerThumbnails
    && left.pendingInitialFit === right.pendingInitialFit
    && left.opacityDraft === right.opacityDraft
    && left.effectDraft === right.effectDraft
    && left.selectedEffectId === right.selectedEffectId
    && left.activeEditTarget === right.activeEditTarget
    && left.quickMaskActive === right.quickMaskActive
    && left.channelTarget === right.channelTarget
    && left.lastPickedColor === right.lastPickedColor
    && left.lastPickedColorContext === right.lastPickedColorContext
    && left.compareEffectsEnabled === right.compareEffectsEnabled
    && left.compareEffectsSplit === right.compareEffectsSplit
    && left.compareEffectsPeek === right.compareEffectsPeek
    && left.effectSoloTarget === right.effectSoloTarget
    && left.documentStartContext === right.documentStartContext;
}

// ── 4. Mutation authority and failure data ───────────────────────────────────

type DocumentStartContext = 'blank-canvas' | null;

export interface DocumentMutationOptions {
  readonly consumesFreshCanvas?: boolean;
  /** Groups only commands whose undo/resource contract is explicitly compatible. */
  readonly coalesceKey?: string;
  /**
   * Model-only coalescing may retain an earlier document for the merged undo.
   * Resource-backed edits that retain snapshots must leave this absent because
   * those snapshots are retired when a prior command is replaced.
   * `updateVectorContent` is the vetted exception: it copies the retained
   * pre-run source into the successor command before coalescing retires the
   * predecessor's snapshots.
   */
  readonly undoDocument?: Document;
  /**
   * Explicit authority for a mutation performed while a transient automation
   * document is isolated. Normal editor work deliberately does not need one.
   */
  readonly isolationToken?: DocumentIsolationToken;
  /** A project Keep can still roll back until the Library transaction settles. */
  readonly deferHistoryCleanup?: (cleanup: () => void) => void;
  /** Trusted local metadata for the History → recipe recorder; never provider input. */
  readonly recipeMintWitness?: HistoryRecipeMintWitnessV1;
  /** Trusted local origin for the one mask this command creates from an area. */
  readonly maskOrigin?: MaskOrigin;
  /** Exact layer selection published with the completed document and restored by Redo. */
  readonly selectedLayerIdsAfter?: readonly string[];
}

/**
 * Lifecycle hooks for a completed document resource command. They own only
 * retained command data (for example, byte-exact CPU snapshots), not live
 * document resources. Hooks run after the command has permanently left
 * history; ordinary undo and redo keep that data available.
 */
export interface CompletedDocumentResourceCommandOptions extends DocumentMutationOptions {
  /** Refit when reorienting an image between portrait and landscape. */
  readonly fitViewportOnAspectChange?: boolean;
  readonly fitViewportOnSizeChange?: boolean;
  readonly spillController?: CommandSpillController;
  /** Preferred explicit name for releasing retained Agent/raw-CPU snapshots. */
  readonly disposeRetainedSnapshots?: () => void;
  /** Compatibility alias for a retained-command retirement hook. */
  readonly onRetire?: () => void;
  /**
   * Checked restoration for this exact active History command, independently
   * of its initial isolation grant. Compensation restores and verifies the
   * direction's resource predecessor; callbacks never authorize direct replay.
   */
  readonly resourceReplayRecovery?: CompletedDocumentResourceReplayRecovery;
}

export interface CompletedDocumentResourceReplayRecovery {
  /** Restore the exact pre-Redo resources after a failed Redo attempt. */
  readonly compensateRedo: () => void;
  /** Restore the exact pre-Undo resources after a failed Undo attempt. */
  readonly compensateUndo: () => void;
  /** Verify the exact post-Redo resources after each observable publication boundary. */
  readonly verifyPublishedRedo: () => void;
  /** Verify the exact post-Undo resources after each observable publication boundary. */
  readonly verifyPublishedUndo: () => void;
}

/** Retained CPU data for resource-only commands (for example raster tile pairs). */
export interface CompletedResourceCommandOptions extends DocumentMutationOptions {
  readonly disposeRetainedSnapshots?: () => void;
  readonly onRetire?: () => void;
  readonly spillController?: CommandSpillController;
}

/**
 * Strict isolation is for reviewed transient documents: every document mutation
 * must carry the live capability.  The permissive mode is deliberately narrower
 * than "no isolation": it keeps the UI/replacement fence, but preserves the
 * long-standing generic variant runner whose ordinary Canvas/store commands
 * cannot propagate a capability yet.  Do not use permissive isolation for a
 * reviewed export or other operation that needs an exact commit witness.
 */
export interface DocumentIsolationOptions {
  readonly mode?: 'strict' | 'permissive';
}

/** The exact document state produced by one completed history command. */
export interface DocumentCommitWitness {
  readonly documentId: string;
  readonly revision: number;
}

export type ExpectedCommandUndoSettledOutcome =
  | Readonly<{ code: 'undone'; preimage: Document | null }>
  | Readonly<{ code: 'refused'; reason: 'not-top' | 'unavailable' }>
  /**
   * A pending stroke or slider change was saved to History before the check, so the expected command is no
   * longer on top. `redoChanged` is true when saving it discarded steps that Redo offered before.
   */
  | Readonly<{ code: 'refused'; reason: 'pending-edit-saved'; redoChanged: boolean }>;

/**
 * `settled` rejects with the replay's own error when a hydrated replay fails after it started, exactly as the
 * synchronous call throws for a resident command.
 */
export type ExpectedCommandUndoOutcome =
  | ExpectedCommandUndoSettledOutcome
  | Readonly<{ code: 'hydrating'; settled: Promise<ExpectedCommandUndoSettledOutcome> }>;

declare const documentIsolationTokenBrand: unique symbol;

/**
 * Opaque capability for the currently isolated transient document. Consumers
 * can pass a token back to the store, but cannot manufacture an accepted one.
 */
export interface DocumentIsolationToken {
  readonly [documentIsolationTokenBrand]: 'DocumentIsolationToken';
}

declare const documentTransitionTokenBrand: unique symbol;

/** Opaque capability for the one document-tab transition currently in flight. */
export interface DocumentTransitionToken {
  readonly [documentTransitionTokenBrand]: 'DocumentTransitionToken';
}

/** The only mutation stages a Studio publication may truthfully quarantine. */
export type StudioPublicationMutationPhase = 'publishing' | 'restoring';

/**
 * Fail-closed reasons for a Studio publication transition. This is deliberately
 * not the automation-isolation vocabulary: publication owns a document-tab
 * transition, never a general automation execution lease.
 */
export type StudioPublicationQuarantineReason =
  | 'publication-integrity-failed'
  | 'restore-integrity-failed'
  | 'subscriber-notification-failed';

/** Read-only operator state for a token-bound Studio publication failure. */
export interface StudioPublicationTransitionQuarantine {
  readonly kind: 'studio-publication';
  readonly phase: StudioPublicationMutationPhase;
  readonly reason: StudioPublicationQuarantineReason;
  readonly documentId: string | null;
  readonly documentReplacementEpoch: number;
}

export interface AutomationIsolationQuarantine {
  readonly documentId: string;
  readonly reason: 'inverse-rollback-failed' | 'restore-integrity-failed';
}

export interface DocumentRevertResources {
  /** The saved copy's stored selections; undefined keeps the current ones (its format does not hold any). */
  readonly savedSelections?: readonly SavedSelection[];
  /** What the edited layers hold; History bills at most the room it has left (see `commitDocumentRevert`). */
  readonly memoryBytes: number;
  /** Frees one layer of the edited photo, once Undo can no longer reach it. */
  readonly disposeBeforeLayer: (layerId: string) => void;
  /** Frees every reloaded layer, once Redo can no longer reach them. */
  readonly disposeReloaded: () => void;
}

/** After `stale` or `too-large` nothing changed and the reloaded layers still belong to the caller. */
export type DocumentRevertResult =
  | { readonly status: 'committed'; readonly witness: DocumentCommitWitness }
  | { readonly status: 'stale' | 'too-large' | 'unconfirmed' };

/**
 * Transient signal that the last edit was too large for the undo memory budget. The edit is still
 * applied and remains undoable (history keeps the newest entry rather than silently dropping it), but
 * every earlier undo step had to be cleared to make room. The UI consumes this to surface a one-time
 * toast and then clears it via {@link EditorState.dismissHistoryMemoryWarning}.
 */
export interface HistoryMemoryWarning {
  id: number;
  message: string;
}

export const HISTORY_MEMORY_WARNING_MESSAGE =
  'This edit is too large to keep earlier undo history — only this step can be undone.';

/**
 * The ordinary case the sentence above does not cover: eviction succeeded, so the stack is back under
 * budget, but the oldest edits on this document were spent to get there. Said once per document.
 */
export const HISTORY_MEMORY_EVICTION_WARNING_MESSAGE =
  'Undo history is full — the oldest edits on this document can no longer be undone.';

/**
 * Transient signal that a geometry/creation gesture was refused by the byte-admission seam
 * (`src/lib/document/documentByteAdmission.ts`): applying it would have grown the document's retained GPU
 * bytes past the in-session ceiling. The gesture performed no work — no texture, no history entry,
 * no document change. The UI consumes this exactly like {@link HistoryMemoryWarning}: a one-time
 * toast keyed by a monotonic id, cleared via {@link EditorState.dismissDocumentByteAdmissionWarning}.
 */
export interface DocumentByteAdmissionWarning {
  id: number;
  message: string;
  /** The History steps the notice offers to clear. */
  room?: HistoryRoom | null;
}

class CleanupAggregateError extends Error {
  readonly errors: readonly unknown[];

  constructor(errors: readonly unknown[], message: string) {
    super(message);
    this.name = 'AggregateError';
    this.errors = errors;
  }
}

class UncertainDocumentResourceReplayCallbackError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'UncertainDocumentResourceReplayCallbackError';
  }
}

function assertSynchronousDocumentResourceReplayCallbackResult(result: unknown): void {
  if (result === null || (typeof result !== 'object' && typeof result !== 'function')) {
    return;
  }

  let then: unknown;
  try {
    then = Reflect.get(result, 'then');
  } catch (error) {
    throw new UncertainDocumentResourceReplayCallbackError(
      'Document resource replay could not prove that its callback completed synchronously.',
      { cause: error },
    );
  }
  if (typeof then !== 'function') {
    return;
  }

  // The callback has already returned, so the work may already be running.
  // Observe a later rejection while the store immediately fails closed.
  try {
    void Promise.resolve(result).catch(() => undefined);
  } catch (error) {
    throw new UncertainDocumentResourceReplayCallbackError(
      'Document resource replay could not observe an asynchronous callback safely.',
      { cause: error },
    );
  }
  throw new UncertainDocumentResourceReplayCallbackError(
    'Document resource replay callbacks must complete synchronously.',
  );
}

// ── 5. Editor state contract ─────────────────────────────────────────────────

type LayerSelectionResult = 'applied' | 'no-document' | 'no-layer' | 'unavailable' | 'empty' | 'superseded';

const ALPHA_SELECTION_LABELS: Record<SelectionCombineMode, string> = {
  add: 'Add alpha to selection',
  intersect: 'Intersect alpha with selection',
  replace: 'Alpha to selection',
  subtract: 'Subtract alpha from selection',
};

export interface EditorState extends ParkedTabCommands, AddFromAnotherPhotoSlice, AnnotationSlice, BrushTipLibrarySlice, ChannelsSlice, ColorSamplerSlice, GuideSlice, LayerPlacementSlice, LayerMaskSlice, LayerPropertyDraftSlice, LayerStackSlice, LayerStyleSelectionSlice, LayerStyleSlice, LayerThumbnailSlice, PhotoFrameSlice, QuickMaskSlice, RecentFilesSlice, SavedSelectionSlice, ViewportSlice {
  /**
   * True while an automation variant owns a disposable document/history branch.
   * The app shell uses this as a global UI mutation lease: automation may keep
   * executing through the store, while interactive controls are held inert until
   * the source session is restored.
   */
  automationDocumentIsolationActive: boolean;
  /** Fatal, truthful guard: this branch was not proven restored and needs operator recovery. */
  automationIsolationQuarantine: AutomationIsolationQuarantine | null;
  /** Monotonic identity witness for document replacement, never persisted in a session. */
  readonly documentReplacementEpoch: number;
  /** A publication-only transition failure. It does not confer automation authority. */
  studioPublicationTransitionQuarantine: StudioPublicationTransitionQuarantine | null;
  activeTool: ToolId;
  appearance: AppearanceState;
  experienceMode: ExperienceMode;
  maskForegroundWhite: boolean;
  maskGrays: MaskGrays;
  foregroundColor: string;
  backgroundColor: string;
  recentColors: string[];
  savedColors: string[];
  savedPaletteUndo: string[] | null;
  toolOptions: ToolOptionsState;
  cloneSource: CloneSource | null;
  textFontSizeAutomatic: boolean;
  textFontSizeSetOn: number | null;
  vectorStrokeWidthAutomatic: boolean;
  activeEssentialPanel: EssentialPanelDockPanelId;
  collapsedPanels: Record<PanelId, boolean>;
  panelOrder: readonly PanelColumnId[];
  hiddenPanels: readonly PanelColumnId[];
  panelDockFocusRequest: PanelDockFocusRequest | null;
  panelDockFocusGeneration: number;
  panelWidth: number;
  showRulers: boolean;
  showGuides: boolean;
  showAnnotations: boolean;
  snapToGuides: boolean;
  showPixelGrid: boolean;
  showPanels: boolean;
  showPerfHud: boolean;
  zenMode: boolean;
  /**
   * IMP8 PM-first shell: when true the full-bleed Project Hub covers the editor
   * (an orthogonal UI-mode flag, sibling to {@link zenMode}). Initial state is
   * true so every boot lands on the hub. Invariant: `document === null` ⇒
   * `hubOpen === true`; see {@link EditorState.setHubOpen}.
   */
  hubOpen: boolean;
  compareEffectsEnabled: boolean;
  compareEffectsSplit: number;
  compareEffectsPeek: boolean;
  effectSoloTarget: EffectSoloTarget | null;
  documentStartContext: DocumentStartContext;
  document: Document | null;
  dirty: boolean;
  savedProjectName: string | null;
  savedProjectDestination: DocumentSaveDestination | null;
  activeLayerId: string | null;
  selectedLayerIds: string[];
  history: HistoryState;
  /** Encoded composite previews for the active document; never part of command history. */
  historyThumbnailCache: HistoryThumbnailCache;
  /** Increments whenever the document-scoped thumbnail cache changes. */
  historyThumbnailVersion: number;
  /** Latest pushed state awaiting CanvasView's post-render idle capture. */
  historyThumbnailCaptureTarget: HistoryThumbnailCaptureTarget | null;
  historyMemoryWarning: HistoryMemoryWarning | null;
  documentByteAdmissionWarning: DocumentByteAdmissionWarning | null;
  opacityDraft: LayerOpacityDraft | null;
  effectDraft: EffectDraft | null;
  selectedEffectId: string | null;
  activeEditTarget: ActiveEditTarget | null;
  resourceBridge: LayerResourceBridge | null;
  setActiveTool: (tool: ToolId) => void;
  setAppearanceTheme: (theme: ThemeMode) => void;
  toggleAppearanceTheme: () => void;
  setExperienceMode: (mode: ExperienceMode) => void;
  toggleExperienceMode: () => void;
  setForegroundColor: WorkspaceSliceActions['setForegroundColor'];
  setBackgroundColor: WorkspaceSliceActions['setBackgroundColor'];
  publishRecentColor: (color: string) => void;
  clearRecentColors: () => void;
  addSavedColor: (color: string) => SavedPaletteMutationReceipt;
  addSavedColors: (colors: readonly string[]) => SavedPaletteMutationReceipt;
  clearSavedColors: () => SavedPaletteMutationReceipt;
  deleteSavedColor: (color: string) => SavedPaletteMutationReceipt;
  moveSavedColor: (color: string, index: number) => SavedPaletteMutationReceipt;
  sortSavedColorsByHue: () => SavedPaletteMutationReceipt;
  undoSavedPaletteChange: () => boolean;
  swapColors: () => void;
  resetColors: WorkspaceSliceActions['resetColors'];
  updateToolOptions: (options: Partial<ToolOptionsState>) => void;
  setCloneSource: (source: CloneSource | null) => void;
  setActiveEssentialPanel: (panel: EssentialPanelDockPanelId) => void;
  setAllPanelsCollapsed: (collapsed: boolean) => void;
  focusPanel: (panel: PanelId) => void;
  requestPanelDockFocus: (panel: PanelId, target?: PanelDockFocusRequest['target']) => void;
  acknowledgePanelDockFocus: (generation: number) => void;
  setPanelWidth: (width: number) => void;
  togglePanel: (panel: PanelId) => void;
  movePanel: WorkspaceSliceActions['movePanel'];
  hidePanel: WorkspaceSliceActions['hidePanel'];
  showPanel: WorkspaceSliceActions['showPanel'];
  resetPanels: WorkspaceSliceActions['resetPanels'];
  toggleRulers: () => void;
  toggleGuides: () => void;
  toggleAnnotations: () => void;
  toggleGuideSnapping: () => void;
  togglePixelGrid: () => void;
  togglePanels: () => void;
  togglePerfHud: () => void;
  toggleZenMode: () => void;
  setZenMode: (zenMode: boolean) => void;
  /**
   * Opens ({@code true}) or leaves ({@code false}) the Project Hub. Leaving is a
   * guarded no-op when no live document exists, upholding the invariant that the
   * hub stays open with no document to return to. Explicit Ask navigation uses
   * leaveHubForAsk instead, because its empty state supports starting without a photo.
   */
  setHubOpen: (open: boolean) => void;
  /** Human Ask navigation only; changes no document, mode, panels, or execution state. */
  leaveHubForAsk: () => void;
  setCompareEffectsEnabled: (enabled: boolean) => void;
  toggleCompareEffects: () => void;
  setCompareEffectsSplit: (split: number) => void;
  setCompareEffectsPeek: (peek: boolean) => void;
  setEffectSoloTarget: (target: EffectSoloTarget | null) => void;
  resetWorkspace: () => void;
  /** Acquire the mutation barrier covering an asynchronous document-tab transition. */
  acquireDocumentTransition: () => DocumentTransitionToken;
  /** Release the exact transition capability after isolation or failure cleanup. */
  releaseDocumentTransition: (token: DocumentTransitionToken) => void;
  /** Fail closed while retaining the exact active publication transition token. */
  quarantineStudioPublicationTransition: (
    token: DocumentTransitionToken,
    phase: StudioPublicationMutationPhase,
    reason: StudioPublicationQuarantineReason,
  ) => void;
  /**
   * The sole programmatic quarantine exit: restores the exact session captured
   * before this token was issued. A browser reload is the other recovery path,
   * because it drops this in-memory capability altogether.
   */
  recoverStudioPublicationTransition: (token: DocumentTransitionToken) => void;
  /** Reject supported programmatic mutations while a transition capability is live. */
  assertDocumentTransitionIdle: () => void;
  /** Acquire exclusive mutation authority for the current transient document. */
  acquireDocumentIsolation: (documentId: string, options?: DocumentIsolationOptions) => DocumentIsolationToken;
  /** Release a previously acquired document-isolation capability after proving restoration. */
  releaseDocumentIsolation: (token: DocumentIsolationToken, postcondition: () => boolean, finalize?: () => void) => void;
  /** Throws unless {@link token} is the currently active capability. */
  /** Preflight a document/GPU mutation before it can touch transient pixels. */
  assertDocumentMutationAuthority: (token?: DocumentIsolationToken) => void;
  assertDocumentIsolation: (token: DocumentIsolationToken) => void;
  /** True only for an exact document object published through this capability. */
  isolationOwnsDocument: (token: DocumentIsolationToken, document: Document) => boolean;
  /** Marks a failed automation restore as operator-recovery-required without releasing it. */
  quarantineDocumentIsolation: (token: DocumentIsolationToken, reason: AutomationIsolationQuarantine['reason']) => void;
  captureDocumentSession: () => EditorDocumentSession;
  /**
   * Parks an inactive tab's session (ADR 0258 phase 2): its document keeps its identity, but its selection is held
   * as the 8-bit snapshot it shares with selection history, so the Float32 mask can be collected. Refuses (false)
   * the live document and any document a transition or isolation may still restore. Restore un-parks.
   */
  parkDocumentSession: (session: EditorDocumentSession) => boolean;
  restoreDocumentSession: (
    session: EditorDocumentSession,
    isolationToken?: DocumentIsolationToken,
    transitionToken?: DocumentTransitionToken,
  ) => void;
  /**
   * Runs work on a disposable history branch, then restores the complete
   * document session even when the work throws. Used by automation variants so
   * one variant cannot leak pixels, history, or UI state into the next.
   */
  withRevertedDocumentState: <T>(work: (isolationToken: DocumentIsolationToken) => Promise<T> | T) => Promise<T>;
  /**
   * Dispose a detached session. During a running tab transition, callers must
   * prove ownership with its exact token; the captured rollback session is
   * never disposable through this escape hatch.
   */
  disposeDocumentSession: (session: EditorDocumentSession, transitionToken?: DocumentTransitionToken) => void;
  setDocument: (
    document: Document | null,
    options?: {
      dirty?: boolean;
      savedProjectName?: string | null;
      savedProjectDestination?: DocumentSaveDestination | null;
      startContext?: DocumentStartContext;
      isolationToken?: DocumentIsolationToken;
      transitionToken?: DocumentTransitionToken;
      initialSavedSelections?: readonly SavedSelection[];
    },
  ) => void;
  previewDocument: (document: Document) => void;
  /** File ▸ Revert to Saved as one History entry. `reloaded` keeps the document id and brings fresh, already uploaded layers. */
  commitDocumentRevert: (before: Document, reloaded: Document, resources: DocumentRevertResources) => DocumentRevertResult;
  commitDocumentChange: (
    label: string,
    before: Document,
    after: Document,
    options?: DocumentMutationOptions,
  ) => DocumentCommitWitness | null;
  commitCompletedDocumentResourceCommand: (
    label: string,
    before: Document,
    after: Document,
    redo: () => void,
    undo: () => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: CompletedDocumentResourceCommandOptions,
  ) => DocumentCommitWitness | null;
  commitCompletedResourceCommand: (
    label: string,
    redo: () => void,
    undo: () => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: CompletedResourceCommandOptions,
  ) => DocumentCommitWitness | null;
  markDocumentDirty: () => void;
  /** The file this history was saved to now holds another document: Undo must not call it saved. */
  forgetDocumentSave: (history: HistoryState) => void;
  markDocumentSaved: (projectName?: string | null, destination?: DocumentSaveDestination,
    expected?: { readonly document: Document; readonly savedSelections: SavedSelection[]; /** False keeps the document dirty: the save left something out. */ readonly complete?: boolean }) => void;
  newDocument: (width: number, height: number, fill: NewDocumentFill) => void;
  resizeCanvas: (width: number, height: number, anchor?: CanvasAnchor, options?: DocumentMutationOptions) => void;
  setActiveLayer: (layerId: string) => void;
  setLayerSelection: (layerIds: readonly string[], activeLayerId?: string) => void;
  /** Publishes to the canvas pointer store, not to this store; see canvasPointerStore.ts. */
  setCursor: (cursor: CursorPosition | null) => void;
  setResourceBridge: (bridge: LayerResourceBridge | null) => void;
  setActiveEditTarget: (target: ActiveEditTarget | null) => void;
  applySelection: (selection: Selection, mode?: SelectionCombineMode, label?: string, marqueeShape?: ToolOptionsState['marqueeShape']) => void;
  /** A keyed run (`coalesceKey`) merges into one History entry that undoes to `undoDocument`, the run's start. */
  setSelectionDirect: (
    selection: Selection | null,
    label?: string,
    options?: Pick<DocumentMutationOptions, 'coalesceKey' | 'undoDocument'>,
  ) => void;
  selectAll: () => void;
  selectNone: () => void;
  /** The selection the last deselect let go of, and the document it belongs to. One is kept, for Reselect. */
  droppedSelection: { readonly documentId: string; readonly selection: Selection } | null;
  /** Brings back `droppedSelection` when it still fits the open document, as one History step. */
  reselect: () => void;
  invertSelection: () => void;
  featherActiveSelection: (radius: number) => void;
  undo: (request?: HistoryRequest) => void;
  /**
   * Flushes any pending raster or slider draft first, then undoes `expectedCommand` only if it
   * still sits on top of History and owns the current document. Returns the verified preimage
   * document when replay restores that exact predecessor without intervening mutations.
   * Callers can refuse while another edit is pending, including after a checkpoint loads.
   */
  undoExpectedCommand: (expectedCommand: Command, options?: { readonly refusePendingEdits?: boolean }) => ExpectedCommandUndoOutcome;
  /** Steps Undo/Redo like a press, returning a Promise only while awaiting a spilled load or an active history load queue. */
  stepHistoryForAutomation: (direction: 'undo' | 'redo', beforeReplay?: () => boolean) => void | Promise<void>;
  redo: (request?: HistoryRequest) => void;
  /**
   * Returns 'loading' when steps on the path are still on disk: the cursor has not moved, and the jump
   * runs once they are read. `whenLoaded` is then called exactly once, after that deferred jump ran or
   * was dropped (a failed read, a newer edit); it is never called for a jump that returns 'ran'.
   * A jump to an earlier step moves nothing while an open opacity or adjustment draft would clear Redo by settling.
   */
  jumpToHistory: (entryIndex: number, whenLoaded?: () => void) => 'ran' | 'loading';
  clearHistory: () => void;
  /** Gives up the steps a refused edit offered to clear, as far as History still holds them. Answers how many went. */
  clearHistoryRoom: (room: HistoryRoom) => number;
  dismissHistoryMemoryWarning: () => void;
  dismissDocumentByteAdmissionWarning: () => void;
  flipLayer: (layerId: string | undefined, axis: LayerFlipAxis) => void;
  cropLayerToBounds: (layerId?: string, target?: LayerFitTarget) => void;
  /** `options` lets a quick run of opacity keys merge into one History entry (see `setLayerBlendIf`), or target only `layerId`. */
  setLayerOpacity: (layerId: string, opacity: number, options?: Pick<DocumentMutationOptions, 'coalesceKey'> & { includeSelection?: boolean }) => void;
  beginLayerOpacityChange: (layerId: string) => LayerOpacityBeginResult;
  previewLayerOpacity: (token: LayerOpacityToken, opacity: number) => LayerOpacityResult;
  commitLayerOpacityChange: (token: LayerOpacityToken) => LayerOpacityResult;
  cancelLayerOpacityChange: (token: LayerOpacityToken) => LayerOpacityResult;
  keepLayerOpacityCurrentState: (token: LayerOpacityToken) => LayerOpacityResult;
  setLayerBlendMode: (layerId: string, blendMode: BlendMode, includeSelection?: boolean) => void;
  setLayerClipToBelow: (layerId: string, clipToBelow: boolean, includeSelection?: boolean) => void;
  /**
   * Mark a raster layer as a Smart Object, so destructive pixel tools refuse it. Model-only: the
   * pixels are untouched, which is why this needs no resource hooks and no byte admission.
   */
  convertToSmartObject: (layerId?: string) => void;
  /** Drop the marker. The pixels already ARE the contents, so nothing is re-rendered. */
  rasterizeSmartObject: (layerId?: string) => void;
  /**
   * Blend If is model-only — no pixels, no GPU resources — so a live slider drag coalesces through
   * `coalesceKey` + `undoDocument` rather than needing its own draft state. Pass a key stable for
   * the whole gesture and the document captured at pointer-down, and the run collapses to one
   * history entry whose undo returns to the pre-drag state.
   */
  setLayerBlendIf: (
    layerId: string,
    blendIf: BlendIf,
    options?: { coalesceKey?: string; undoDocument?: Document },
  ) => void;
  setAdjustmentScope: (layerId: string, scope: AdjustmentScope) => void;
  selectEffect: (nodeId: string | null) => void;
  addEffectToActiveLayer: (type: AdjustmentOpType, settings?: AdjustmentInitialSettings) => void;
  applyPreset: (presetId: string, options?: DocumentMutationOptions) => void;
  /** Applies a caller-owned immutable preset definition without resolving mutable preset storage; `strength` (0..1) fades it for this use. */
  applyPresetDefinition: (preset: OpPreset, options?: DocumentMutationOptions, strength?: number) => void;
  customPresets: OpPreset[];
  saveCurrentLayerAsPreset: (label?: string) => void;
  saveLookPreset: (candidate: OpPreset) => LookPresetSaveResult;
  updateCustomPreset: (presetId: string, nodes: readonly OpPreset['nodes'][number][], options?: { readonly allowEmpty?: boolean }) => LookPresetUpdateResult;
  renameCustomPreset: (presetId: string, label: string) => LookPresetRenameResult;
  deleteCustomPreset: (presetId: string) => LookPresetDeleteResult;
  applyAutoLevels: () => void;
  applyAutoColor: () => void;
  applyAutoContrast: () => void;
  applyAutoWhiteBalance: () => void;
  /** Gives back the running work, so that a program that asked for it can wait for the turned photo. */
  flipDocument: (axis: 'horizontal' | 'vertical') => unknown;
  rotateDocument: (clockwise: boolean | 'half') => unknown;
  duplicateLayerStyle: (styleId: string) => void;
  applyLayerStylePreset: (presetId: string, options?: DocumentMutationOptions, scale?: number) => void;
  /** A person choosing a preset: it takes the place of the styles the last preset added. Recipes use `applyLayerStylePreset`, which only adds. */
  swapLayerStylePreset: (presetId: string) => void;
  customLayerStylePresets: LayerStylePreset[];
  saveCurrentLayerStylesAsPreset: (label?: string) => void;
  saveLayerStylePreset: (candidate: LayerStylePreset) => LayerStylePresetSaveResult;
  deleteCustomLayerStylePreset: (presetId: string) => StylePresetDeleteResult;
  addTextLayer: (request?: Point | TextLayerOptions, options?: DocumentMutationOptions) => void;
  cancelTextLayerCreation: (layerId: string, creationCommand: Command) => boolean;
  /**
   * Removes the layer's top effect when the newest History entry is the one that added it and
   * nothing has changed since, leaving no Undo or Redo entry behind. Returns false and changes
   * nothing otherwise. The caller decides the node is untouched (every parameter at its default).
   */
  discardJustAddedEffect: (layerId: string, nodeId: string) => boolean;
  /** `photo` tells which ink reads under the words; without it the photo is taken for a dark, calm one. */
  applyTextStylePreset: (presetId: string, options?: DocumentMutationOptions, photo?: PhotoForTextStyle) => void;
  customTextStylePresets: TextStylePreset[];
  saveCurrentTextStyleAsPreset: (label?: string) => void;
  saveTextStylePreset: (candidate: TextStylePreset) => TextStylePresetSaveResult;
  deleteCustomTextStylePreset: (presetId: string) => StylePresetDeleteResult;
  rasterizeTextLayer: (layerId?: string) => void;
  textLayerToSelection: (layerId?: string, mode?: SelectionCombineMode) => void;
  layerBoundsToSelection: (layerId?: string, mode?: SelectionCombineMode) => void;
  centerTextLayer: (layerId?: string, axis?: TextCenterAxis) => void;
  fitTextLayerToWidth: (layerId?: string, target?: TextFitTarget) => void;
  fitTextLayerToBounds: (layerId?: string, target?: TextFitTarget) => void;
  setTextContent: (layerId: string, partial: Partial<TextContent>) => void;
  scaleTextLayerUniformly: (layerId: string, scale: number, nextOffset: Point, undoDocument?: Document, label?: string) => boolean;
  /** Commits exact ordered input deltas against the current styled text sidecars. */
  commitTextSplices: (layerId: string, request: TextSpliceCommitRequest) => TextSpliceCommitStatus;
  commitTextRunStyle: (layerId: string, request: TextRunStyleCommitRequest) => TextRunStyleCommitStatus;
  setLayoutFrames: (frames: readonly LayoutFrame[]) => void;
  addShapeLayer: (
    kind: VectorShapeKind,
    rect: { x: number; y: number; w: number; h: number },
    options: { sides?: number; cornerRadius?: number; fill: VectorFill; stroke: VectorStroke },
  ) => void;
  /** False when the path was not added: the person has been told why, and the caller still holds the path. */
  addPathLayer: (path: VectorPath, style: { fill: VectorFill; stroke: VectorStroke }) => boolean;
  /**
   * Puts a group with its live shape and text on top of everything as one History step, and selects `selectedLayerId`.
   * Null when there was no room. `cancelTextLayerCreation` takes the step back while nothing came after it.
   * `replaces` is a text layer whose words it took over, which goes in the same step.
   */
  addShapeWithWords: (made: ShapeWithWords, label: string, selectedLayerId: string, replaces?: string) => Command | null;
  /** Puts shapes made elsewhere on top as one layer and one History step. False when they are not right, or there was no room. `name` stands as it is, else `baseName` gets a number. */
  addVectorLayer: (content: VectorContent, baseName: string, label: string, name?: string) => boolean;
  /** Puts a group with its live texts on top of everything as one History step, and selects it. False when there was no room. */
  addTextGroup: (group: Layer, textLayers: readonly Layer[], label: string) => boolean;
  addContactShadow: (source: Document, target: Layer, shadow: ContactShadow) => boolean;
  /**
   * The one anchor the Direct Selection (A) tool has selected on the ACTIVE
   * vector layer, or null. Indices are positional, so the owner of this field
   * (the canvas interaction layer) clears it on layer/document/tool change and
   * `updateVectorContent` reconciles it after every committed edit.
   */
  vectorSelection: VectorAnchorRef | null;
  setVectorSelection: (ref: VectorAnchorRef | null) => void;
  updateVectorContent: (
    layerId: string,
    content: VectorContent,
    label: string,
    options?: Pick<DocumentMutationOptions, 'coalesceKey' | 'undoDocument'> & { readonly offsetDelta?: Point },
  ) => void;
  rasterizeVectorLayer: (layerId?: string) => void;
  vectorLayerToSelection: (layerId?: string) => void;
  addAdjustmentLayer: (type: AdjustmentOpType, settings?: AdjustmentInitialSettings) => void;
  /** Local-file-picker LUT import. Deliberately not exposed to automation. */
  addLutEffect: (asset: LutAsset, expected: { documentId: string; revision: number; layerId: string }, review?: { source: Document; opacity: number; label: string; isolationToken?: DocumentIsolationToken }) => boolean;
  toggleEffect: (layerId: string, nodeId: string) => void;
  setAdjustmentArea: (layerId: string, nodeId: string, to: 'selection' | 'whole') => void;
  duplicateEffect: (layerId: string, nodeId: string) => void;
  setEffectStackEnabled: (layerId: string, enabled: boolean) => void;
  deleteEffect: (layerId: string, nodeId: string) => void;
  /** Removes several effect nodes as one History command; false when none is on the document. `changed` nodes replace those with their ids in the same step. */
  deleteEffects: (label: string, removals: readonly Readonly<{ layerId: string; nodeId: string }>[], changed?: readonly Readonly<{ layerId: string; node: AdjustmentNode }>[]) => boolean;
  reorderEffect: (layerId: string, nodeId: string, targetNodeId: string, position?: EffectDropPosition) => void;
  setEffectParam: (layerId: string, nodeId: string, paramName: string, value: AdjustmentParamValue) => void;
  resetEffectParams: (layerId: string, nodeId: string) => void;
  setEffectOpacity: (layerId: string, nodeId: string, value: number) => void;
  setEffectsOpacity: (layerId: string, values: readonly { nodeId: string; opacity: number }[]) => void;
  previewEffectOpacity: (token: EffectDraftToken, value: number) => EffectDraftResult;
  beginEffectParamChange: (layerId: string, nodeId: string, kind?: EffectDraftKind) => EffectDraftBeginResult;
  previewEffectParam: (token: EffectDraftToken, paramName: string, value: AdjustmentParamValue) => EffectDraftResult;
  commitEffectParamChange: (token: EffectDraftToken) => EffectDraftResult;
  /** Restore an effect preview exactly, without creating a history command. */
  cancelEffectParamChange: (token: EffectDraftToken) => EffectDraftResult;
  keepEffectDraftCurrentState: (token: EffectDraftToken) => EffectDraftResult;
  /** Without a target the active layer keeps the subject. One Undo takes back the mask, the backdrop and any group made for them. */
  replaceLayerBackground: (source: Document, expectedBridge: LayerResourceBridge, subject: Selection | null, color: string | null,
    target?: PhotoMaskTarget, label?: string) => boolean;
  /**
   * Menu selection commands report empty coverage; an explicit combine mode
   * also permits clearing a selection by intersecting with an empty mask.
   * Widening from `void` is additive — the value is ignored by every caller
   * that does not want it — and 'empty' is returned BEFORE any commit, so a
   * mask with no coverage leaves the current selection and History alone.
   */
  selectFromActiveLayerMask: (mode?: SelectionCombineMode, signal?: AbortSignal, layerId?: string | null) => Promise<LayerSelectionResult>;
  selectLuminosity: () => Promise<LayerSelectionResult>;
  alphaToSelection: (layerId?: string | null, mode?: SelectionCombineMode) => Promise<LayerSelectionResult>;
  groupActiveLayer: (includeSelection?: boolean, name?: string) => void;
  ungroupLayer: (layerId: string) => void;
}

function normalizeEffectParamForCompare(type: AdjustmentOpType, key: string, value: AdjustmentParamValue): unknown {
  if (type === 'curves' && key === 'curves' && value && typeof value === 'object' && !Array.isArray(value)) {
    const map = value as Record<string, unknown>;
    const stripped: Record<string, unknown> = {};
    for (const channel of Object.keys(map)) {
      const points = map[channel];
      stripped[channel] = Array.isArray(points)
        ? points.map((point) => (
          point && typeof point === 'object' && 'x' in point && 'y' in point
            ? { x: (point as { x: unknown }).x, y: (point as { y: unknown }).y }
            : point
        ))
        : points;
    }
    return stripped;
  }
  return value;
}

function layerOpacityDraftChanged(draft: ActiveLayerOpacityDraft, current: Document): boolean {
  return draft.layerIds.some((layerId) => findLayerById(draft.before.layers, layerId)?.opacity
    !== findLayerById(current.layers, layerId)?.opacity);
}

function effectNodesEqualByValue(before: AdjustmentNode | null, after: AdjustmentNode | null): boolean {
  if (before === after) return true;
  if (!before || !after) return false;
  if (before.enabled !== after.enabled || (before.opacity ?? 1) !== (after.opacity ?? 1)) return false;
  const beforeKeys = Object.keys(before.params);
  const afterKeys = Object.keys(after.params);
  if (beforeKeys.length !== afterKeys.length) return false;
  return beforeKeys.every((key) =>
    Object.prototype.hasOwnProperty.call(after.params, key)
    && stableParamHash(normalizeEffectParamForCompare(before.type, key, before.params[key]!))
      === stableParamHash(normalizeEffectParamForCompare(after.type, key, after.params[key]!)),
  );
}

/**
 * Whether settling the open opacity or adjustment draft would add a History step, and so clear Redo. The History
 * panel words its notice from this same answer. A mask property draft is left out on purpose: a click finds one
 * open only in the short wait after a finished key burst, and that finished edit is about to clear Redo whatever
 * the jump does.
 */
export function settlingDraftClearsRedo(
  { document, history, opacityDraft, effectDraft }: Pick<EditorState, 'document' | 'history' | 'opacityDraft' | 'effectDraft'>,
): boolean {
  if (!document || history.redoStack.length === 0) return false;
  return (opacityDraft?.phase === 'active' && layerOpacityDraftChanged(opacityDraft, document))
    || (effectDraft?.phase === 'active' && !effectNodesEqualByValue(
      findLayerEffect(effectDraft.before, effectDraft.layerId, effectDraft.nodeId),
      findLayerEffect(document, effectDraft.layerId, effectDraft.nodeId)));
}

// ── 6. Publication identity registries ───────────────────────────────────────

// Commands with exact before/after document identities can recover the narrow
// Zustand subscriber-throw case without swallowing resource failures.
interface CompletedDocumentCommandWitness {
  readonly before: Document;
  readonly after: Document;
  readonly supportsIsolatedResourceReplay?: boolean;
  readonly requiresNativeReplayPublication?: boolean;
  readonly refitViewport?: boolean;
  nativeReplayPublication?: 'undo' | 'redo' | null;
  /**
   * `pushCompletedCommand` bumps the already-completed model independently of
   * the command's later Redo target. Capture that exact first postimage before
   * subscribers run so a synchronous follow-up cannot erase its identity.
   */
  initialPublishedAfter: Document | null;
  resourceReplayPublication: {
    readonly direction: 'redo' | 'undo';
    readonly target: Document;
    readonly verify: () => void;
  } | null;
}

const completedDocumentCommandWitnesses = new WeakMap<Command, CompletedDocumentCommandWitness>();
const coalescedResourceHooks = new WeakMap<Command, { readonly redo: () => void; readonly undo: () => void; readonly freshStartContext: DocumentStartContext }>();
const verifiedUndoPublications = new WeakMap<HistoryState, { readonly command: Command; readonly preimage: Document }>();

/** What Select ▸ Reselect would bring back now: nothing while a selection is active, or for another document or size. */
export function reselectableSelection({ document, droppedSelection }: Pick<EditorState, 'document' | 'droppedSelection'>): Selection | null {
  if (!document || document.selection?.bounds || droppedSelection?.documentId !== document.id) return null;
  const { selection } = droppedSelection;
  return selection.width === document.width && selection.height === document.height ? selection : null;
}

/** The current cursor must still be the one History verified after replay settled. */
export function verifiedUndoCommandForDocument(document: Document | null, history: HistoryState): Command | null {
  const state = useEditorStore.getState();
  if (!document || state.document !== document || state.history !== history
    || state.automationIsolationQuarantine || state.studioPublicationTransitionQuarantine) return null;
  const undo = verifiedUndoPublications.get(history);
  return undo?.preimage === document ? undo.command : null;
}

/** Batch publication is limited to commands with an exact document predecessor. */
export function documentCommandHasUndoPreimage(command: Command, before: Document): boolean {
  return completedDocumentCommandWitnesses.get(command)?.before === before
    || completedResourceCommandWitnesses.get(command)?.predecessor === before;
}

/** Resource Redo publishes the History witness, which can differ by identity from the initial commit. */
export function matchesDocumentResourceRedo(command: Command, before: Document, after: Document): boolean {
  const witness = completedDocumentCommandWitnesses.get(command);
  return witness?.supportsIsolatedResourceReplay === true && witness.before === before && witness.after === after;
}

/** Whether `document` is what `command` left, apart from layers shown, hidden or folded since. It may belong to a background tab. */
export function documentStandsAtCommandResult(document: Document, command: Command): boolean {
  const witness = completedDocumentCommandWitnesses.get(command);
  if (witness) return documentMatchesHistoryCheckpoint(document, witness.after) || documentMatchesHistoryCheckpoint(document, witness.initialPublishedAfter);
  const resource = completedResourceCommandWitnesses.get(command);
  return !!resource && (documentMatchesHistoryCheckpoint(document, resource.initialPublishedAfter) || documentMatchesHistoryCheckpoint(document, resource.redoDocument));
}

/** Read-only document snapshots stored for a History command; never mutates editor state. */
export function historyCommandDocumentSnapshots(command: Command): StepDocuments | null {
  return completedDocumentCommandWitnesses.get(command) ?? notedStepDocuments(command);
}

interface CompletedResourceCommandWitness {
  predecessor: Document | null;
  initialPublishedAfter: Document | null;
  undoDocument: Document | null;
  redoDocument: Document | null;
}

// Resource commands mutate backing pixels first and publish only a revision
// bump. Keep the exact document objects produced by their later undo/redo
// bumps so subscriber-throw recovery can distinguish publication from a
// pre-publication resource failure.
const completedResourceCommandWitnesses = new WeakMap<Command, CompletedResourceCommandWitness>();

/**
 * Documents History holds through command witnesses whose own `selection` data property is this exact Selection
 * object (read through the descriptor, so a parked document is never decoded). A command built only from closures,
 * with no witness, is not reached.
 */
function historyDocumentsSharingSelection(history: HistoryState, selection: Selection): Document[] {
  const found = new Set<Document>();
  const consider = (document: Document | null | undefined): void => {
    if (document && Object.getOwnPropertyDescriptor(document, 'selection')?.value === selection) found.add(document);
  };
  for (const command of [...history.undoStack, ...history.redoStack]) {
    const documentWitness = completedDocumentCommandWitnesses.get(command);
    if (documentWitness) {
      consider(documentWitness.before);
      consider(documentWitness.after);
      consider(documentWitness.initialPublishedAfter);
      consider(documentWitness.resourceReplayPublication?.target);
    }
    const resourceWitness = completedResourceCommandWitnesses.get(command);
    if (resourceWitness) {
      consider(resourceWitness.predecessor);
      consider(resourceWitness.initialPublishedAfter);
      consider(resourceWitness.undoDocument);
      consider(resourceWitness.redoDocument);
    }
    for (const ref of historyCommandDocuments.get(command) ?? []) consider(ref.deref());
  }
  return [...found];
}

// Deeper selection history (ADR 0258 draft, "Older selections deeper in history"). A command built only from
// closures has no witness, so the documents it published or started from are recorded here, weakly: the closures
// already keep them alive while the command is in History, and the record must not keep anything alive itself.
const historyCommandDocuments = new WeakMap<Command, Array<WeakRef<Document>>>();

function recordHistoryCommandDocuments(command: Command, ...documents: ReadonlyArray<Document | null | undefined>): void {
  let refs = historyCommandDocuments.get(command);
  for (const document of documents) {
    if (!document || refs?.some((ref) => ref.deref() === document)) continue;
    refs ??= [];
    refs.push(new WeakRef(document));
  }
  if (refs) historyCommandDocuments.set(command, refs);
}

/** The 8-bit snapshot a retired Selection (or a decoded copy of one) was parked on, so a later re-park never encodes. */
const historySnapshotsBySelection = new WeakMap<Selection, SelectionMask8Snapshot>();
/** History documents parked by the retire step, with their snapshot (read when the store unparks one). */
const historyParkedSnapshots = new WeakMap<Document, SelectionMask8Snapshot>();

let historySelectionCompactionEnabled = true;
const historySelectionCompactionCounters = { parkedDocuments: 0, encodes: 0 };

/** Test control: a run with this off keeps every history document's Float32 selection, as main did. */
export function setHistorySelectionCompactionEnabled(enabled: boolean): void {
  historySelectionCompactionEnabled = enabled;
}

/** History documents the retire step parked and the encodes it made, since load (tests and the bench). */
export function historySelectionCompactionStats(): { parkedDocuments: number; encodes: number } {
  return { ...historySelectionCompactionCounters };
}

/** The selection a document holds as a plain data property, or undefined when it is parked (never decodes). */
function ownSelectionValue(document: Document): Selection | null | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(document, 'selection');
  return descriptor && 'value' in descriptor ? descriptor.value as Selection | null : undefined;
}

// A commit witness is created inside the Zustand updater before synchronous
// subscribers can replace the document or history. Retain its exact command
// identity so callers can later distinguish a live History owner from a
// same-id/revision replacement that erased document-scoped publication state.
const commandsByDocumentCommitWitness = new WeakMap<DocumentCommitWitness, WeakRef<Command>>();

// This deliberately keys by object identity, not document id/revision. Agent
// receipts need to prove which command published the exact reviewed document;
// a subscriber may otherwise replace it with an indistinguishable clone.
const publishedCommandsByDocument = new DocumentIdentityWeakMap<Command>();
/** The command that published the document a fold or a shown or hidden layer changed: still the newest, so an offer to undo it can still do so. */
const commandsUnderViewChange = new DocumentIdentityWeakMap<Command>();
/** Opaque lineage labels are weakly associated with exact published documents. */
const publishedDocumentLineage = new DocumentIdentityWeakMap<object>();
// File ancestry is separate from command ownership and History checkpoints.
// Replay carries only the label established by native publication; an
// unproven current replacement cannot donate ancestry to a command target.
const publishedFileLineageByCommand = new WeakMap<Command, object>();

// Focus changes preserve one logical History checkpoint. Resource-only replay
// restores the checkpoint belonging to its exact native target. Content edits
// receive separate identities; opened-file lineage spans those edits and cannot
// serve as this replay fence.
const documentHistoryCheckpoints = new DocumentIdentityWeakMap<object>();

function linkDocumentHistoryCheckpoint(target: Document, wrapper: Document): void {
  const checkpoint = documentHistoryCheckpoints.get(target) ?? Object.freeze({});
  documentHistoryCheckpoints.set(target, checkpoint);
  documentHistoryCheckpoints.set(wrapper, checkpoint);
}

export function documentMatchesHistoryCheckpoint(document: Document | null, target: Document | null): boolean {
  if (!document || !target) return false;
  if (document === target) return true;
  const checkpoint = documentHistoryCheckpoints.get(target);
  return checkpoint !== undefined && documentHistoryCheckpoints.get(document) === checkpoint;
}

/** Whether a recovery copy of `captured` holds `document`: an eye press and sizes made from it keep the History checkpoint, so those must match too. */
export function recoveryCopyHoldsDocument(document: Document, captured: Document): boolean {
  return documentMatchesHistoryCheckpoint(document, captured) && showsSameLayers(document, captured)
    && document.sizeLink?.family === captured.sizeLink?.family;
}

function linkPublishedDocuments(command: Command, published: Document, exactPredecessor?: Document): void {
  const documentWitness = completedDocumentCommandWitnesses.get(command);
  const predecessor = exactPredecessor ?? documentWitness?.before ?? completedResourceCommandWitnesses.get(command)?.predecessor ?? null;
  if (!predecessor) return;
  publishedFileLineageByCommand.set(command, linkPublishedDocumentPair(predecessor, published));
}

function linkPublishedDocumentPair(predecessor: Document, published: Document): object {
  const token = publishedDocumentLineage.get(predecessor) ?? Object.freeze({});
  publishedDocumentLineage.set(predecessor, token);
  publishedDocumentLineage.set(published, token);
  return token;
}

let pendingRasterCommitFlush: (() => void) | null = null;
let flushingPendingRasterCommit = false;
let isHistoryTransactionBusy: () => boolean = () => false;

let landLayerPropertyDraft: () => void = () => {};

/**
 * Settles any in-flight asynchronous PBO stroke commit before History or tab state moves, then writes
 * a live style or Blend If drag as its own step, so the command that follows cannot swallow or revert it.
 */
export function flushPendingRasterCommit(): void {
  settleReleasedStroke();
  landLayerPropertyDraft();
}

/** The stroke half alone: a preview tick settles a stroke without ending its own drag. */
function settleReleasedStroke(): void {
  const flush = pendingRasterCommitFlush;
  if (!flush || flushingPendingRasterCommit || isHistoryTransactionBusy()) {
    return;
  }
  flushingPendingRasterCommit = true;
  try {
    pendingRasterCommitFlush = null;
    flush();
  } finally {
    flushingPendingRasterCommit = false;
  }
}

export function hasPendingRasterCommit(): boolean {
  return pendingRasterCommitFlush !== null;
}

/**
 * Why a stroke still in progress is ending early. `command`: the person's own command, run now
 * (Undo, Delete layer, Merge); the stroke goes silently, as with Escape. `arrival`: something that
 * landed on its own schedule (a Keep finishing after an await, a photo opening, a merge read back
 * earlier); the canvas tells the person, because they did not ask for it at that moment.
 */
export type LiveRasterGestureEnd = 'command' | 'arrival';

let liveRasterGesture: { readonly rollBack: (cause: LiveRasterGestureEnd) => void; readonly isLive: () => boolean } | null = null;

/**
 * The canvas registers how to roll back a stroke whose pointer is still down. Such a stroke has
 * written pixels that no History step owns yet, so a command that captures the layer under it
 * (Delete layer keeps a copy for Undo) would retain the half-made stroke, and Undo would later
 * restore pixels History cannot account for. The pending-commit registry above cannot cover this:
 * it holds only a stroke that was already released. `isLive` lets a background command wait for
 * the release instead (liveRasterGestureSettled).
 */
export function registerLiveRasterGesture(rollBack: (cause: LiveRasterGestureEnd) => void, isLive: () => boolean = () => true): () => void {
  const gesture = { rollBack, isLive };
  liveRasterGesture = gesture;
  return () => {
    if (liveRasterGesture === gesture) liveRasterGesture = null;
  };
}

/** True while a pointer is down on a stroke that has written pixels no History step owns. */
export function hasLiveRasterGesture(): boolean {
  return liveRasterGesture?.isLive() === true;
}

/**
 * Rolls a live stroke back, as Escape does; it writes no History. For code that reads layer pixels
 * for a command before the store sees that command (the merges read the composite first).
 */
export function rollBackLiveRasterGesture(cause: LiveRasterGestureEnd = 'command'): void {
  const gesture = liveRasterGesture;
  if (!gesture || !gesture.isLive() || flushingPendingRasterCommit || isHistoryTransactionBusy()) return;
  // Cleared for the call: the roll-back is the gesture's end, and anything it triggers must not re-enter it.
  liveRasterGesture = null;
  try {
    gesture.rollBack(cause);
  } finally {
    if (liveRasterGesture === null) liveRasterGesture = gesture;
  }
}

/** How long a background command waits for the pointer to lift before it goes ahead and the stroke is rolled back. */
export const LIVE_RASTER_GESTURE_WAIT_MS = 4000;
const LIVE_RASTER_GESTURE_POLL_MS = 30;

/**
 * A command that lands on its own schedule (a Keep or Undo continuing after an await) awaits this
 * immediately before its final checks, then runs without yielding. It resolves once no stroke is
 * in progress: normally because the person lifted the pointer, so the stroke reaches History and
 * the command judges the photo as it then is. Past the bound the stroke is rolled back as an
 * `arrival`, with the notice, so a held pointer cannot park the command for good. A synchronous
 * store command cannot wait; called by the person it rolls back at once (`command`).
 */
export async function liveRasterGestureSettled(maxWaitMs: number = LIVE_RASTER_GESTURE_WAIT_MS): Promise<void> {
  const deadline = Date.now() + maxWaitMs;
  while (hasLiveRasterGesture()) {
    if (Date.now() >= deadline) {
      rollBackLiveRasterGesture('arrival');
      return;
    }
    await new Promise<void>((resolve) => { setTimeout(resolve, LIVE_RASTER_GESTURE_POLL_MS); });
  }
}

/**
 * Called wherever History is about to move or a command is about to run: rolls a live stroke back
 * and then settles a released one. Not for session capture, autosave or layer selection, which must
 * leave a stroke in progress alone, nor for a completed command, whose pixels are already written.
 * `byAutomation`: the command carries a document-isolation token, which only automation holds, so
 * it is never the person's own and a stroke it ends is an `arrival`.
 */
function settleRasterEditsBeforeHistoryMoves(byAutomation = false): void {
  rollBackLiveRasterGesture(byAutomation ? 'arrival' : 'command');
  flushPendingRasterCommit();
}

/**
 * Called where the open document is about to be replaced (another photo, another tab, a restored
 * session). A stroke still in progress belongs to the outgoing photo: left alone it would stay in
 * that photo's pixels with no History step, and the canvas would go on painting a layer that is no
 * longer shown. Replacement is never the stroke's own command, so the person is told.
 */
function settleRasterEditsBeforeDocumentIsReplaced(): void {
  rollBackLiveRasterGesture('arrival');
  flushPendingRasterCommit();
}

let isMaskPropertiesDraftActive: () => boolean = () => false;

/** True while a Mask Properties slider previews live; autosave waits for it rather than ending the drag. */
export function hasActiveMaskPropertiesDraft(): boolean {
  return isMaskPropertiesDraftActive();
}

export function registerPendingRasterCommit(flush: () => void): () => void {
  if (pendingRasterCommitFlush && pendingRasterCommitFlush !== flush) {
    flushPendingRasterCommit();
  }
  pendingRasterCommitFlush = flush;
  return () => {
    if (pendingRasterCommitFlush === flush) {
      pendingRasterCommitFlush = null;
    }
  };
}

/**
 * Attempt-local evidence for the narrow window where a command publishes its
 * document before Zustand synchronously notifies subscribers. A notification
 * may throw after that publication, so `executeCommand` cannot infer success
 * merely from a thrown `do()`. Only `setDocumentFromCommand` may populate this
 * record; a subscriber's direct `setState` substitution therefore never earns
 * command ownership.
 */
interface CommandDocumentPublicationAttempt {
  readonly command: Command;
  readonly sourceDocument: Document | null;
  readonly sourceHistory: HistoryState;
  publishedDocument: Document | null;
  phase: 'executing' | 'recovering-from-notification' | 'history-published';
}

interface IsolatedHistoryReplay {
  readonly token: DocumentIsolationToken;
  readonly command: Command;
  readonly deferHistoryCleanup?: DocumentMutationOptions['deferHistoryCleanup'];
}

/**
 * How an Undo or Redo was asked for. `'press'` is the person's own press (a shortcut, the Edit menu or the History
 * panel buttons): made while an earlier press still waits on a step loading from disk, it waits too and runs in
 * order. Nothing means code: it acts on the top step at once, as code that checked that step expects. An isolated
 * replay names the exact resident command it may replay.
 */
type HistoryRequest = IsolatedHistoryReplay | 'press';

interface ActiveHistoryReplay {
  readonly command: Command;
  readonly direction: 'redo' | 'undo';
  readonly isolationToken?: DocumentIsolationToken;
  readonly sourceHistory: HistoryState;
  readonly retainedCommands: Set<Command>;
  phase: 'replaying' | 'model-verified' | 'cursor-verified';
  terminalFailure: boolean;
  publishedUndoDocument: Document | null;
}

interface SavedSelectionMetadataPublication {
  readonly documentId: string;
  readonly before: SavedSelection[];
  readonly after: SavedSelection[];
  readonly kind: SavedSelectionMetadataKind | 'revert';
  readonly request?: SavedSelectionDialogRequest;
}

// ── 7. Atomic store implementation ───────────────────────────────────────────

export const useEditorStore = create<EditorState>((rawSet, get, api) => {
  const savedSelectionHistory = createSavedSelectionHistory();
  const cleanHistory = createDocumentCleanHistory();
  const groupFolds = createGroupFoldHistory();
  const layerVisibility = createLayerVisibilityHistory();
  const createDocumentHistory = (clean: boolean, document?: Document | null): HistoryState => {
    const history = createHistoryState();
    cleanHistory.initialize(history, clean, document);
    return history;
  };
  const retiredSavedSelectionRequests = new WeakSet<SavedSelectionDialogRequest>();
  const issuedEffectTokens = new WeakSet<EffectDraftToken>();
  const settledEffectTokens = new WeakSet<EffectDraftToken>();
  let effectAdmissionGeneration = 0;
  const effectSettlementReceipts = new WeakMap<EffectDraftToken, ReturnType<typeof effectDraftWitness>>();
  const effectCommitReceipts = new WeakMap<EffectDraftToken, {
    command: WeakRef<Command>; witness: ReturnType<typeof effectDraftWitness>;
  }>();
  const effectCommitIsCurrent = (token: EffectDraftToken): boolean => {
    const receipt = effectCommitReceipts.get(token);
    const state = get();
    return !!receipt && state.effectDraft === null && ownsEffectDraft(receipt.witness, state)
      && receipt.command.deref() === state.history.undoStack[state.history.undoStack.length - 1];
  };
  let retiringEffectDraft: EffectDraft | null = null;
  let publishingEffectDraft: ActiveEffectDraft | null = null;
  const restoredEffectDraft = (draft: EffectDraft | null, document: Document | null): EffectDraft | null => {
    if (!draft) return null;
    const token = Object.freeze({}) as EffectDraftToken;
    issuedEffectTokens.add(token);
    effectAdmissionGeneration += 1;
    return {
      version: 1, phase: 'conflict', token, layerId: draft.layerId, nodeId: draft.nodeId,
      kind: draft.kind, positiveRevisionFloor: Math.max(0, draft.positiveRevisionFloor ?? 0,
        document?.revision ?? 0, 'before' in draft ? draft.before?.revision ?? 0 : 0),
    };
  };
  const issuedOpacityTokens = new WeakSet<LayerOpacityToken>();
  const settledOpacityTokens = new WeakSet<LayerOpacityToken>();
  let opacityAdmissionGeneration = 0;
  const opacitySettlementReceipts = new WeakMap<LayerOpacityToken, ReturnType<typeof layerOpacityWitness>>();
  const opacityCommitReceipts = new WeakMap<LayerOpacityToken, {
    command: WeakRef<Command>; witness: ReturnType<typeof layerOpacityWitness>;
  }>();
  const opacityCommitIsCurrent = (token: LayerOpacityToken): boolean => {
    const receipt = opacityCommitReceipts.get(token);
    const state = get();
    return !!receipt && state.opacityDraft === null && ownsLayerOpacityDraft(receipt.witness, state)
      && receipt.command.deref() === state.history.undoStack[state.history.undoStack.length - 1];
  };
  let retiringLayerOpacityDraft: LayerOpacityDraft | null = null;
  let publishingLayerOpacityDraft: ActiveLayerOpacityDraft | null = null;
  interface ActiveMaskPropertiesDraft {
    readonly token: MaskPropertiesDraftToken;
    readonly layerId: string;
    readonly before: Document;
    readonly beforeSelectedLayerIds: readonly string[];
    readonly witness: ReturnType<typeof layerOpacityWitness>;
    /** Set for a style or Blend If drag: an edit arriving mid-drag commits it under this name instead of reverting it. */
    readonly landLabel: string | null;
  }
  const issuedMaskDraftTokens = new WeakSet<MaskPropertiesDraftToken>();
  const settledMaskDraftTokens = new WeakSet<MaskPropertiesDraftToken>();
  const conflictedMaskDraftTokens = new WeakSet<MaskPropertiesDraftToken>();
  const maskDraftSettlementReceipts = new WeakMap<MaskPropertiesDraftToken, ReturnType<typeof layerOpacityWitness>>();
  const maskDraftCommitReceipts = new WeakMap<MaskPropertiesDraftToken, {
    command: WeakRef<Command>; witness: ReturnType<typeof layerOpacityWitness>;
  }>();
  const maskDraftCommitIsCurrent = (token: MaskPropertiesDraftToken): boolean => {
    const receipt = maskDraftCommitReceipts.get(token);
    const state = get();
    return !!receipt && activeMaskPropertiesDraft === null && ownsLayerOpacityDraft(receipt.witness, state)
      && state.opacityDraft === null
      && receipt.command.deref() === state.history.undoStack[state.history.undoStack.length - 1];
  };
  let activeMaskPropertiesDraft: ActiveMaskPropertiesDraft | null = null;
  let retiringMaskPropertiesDraft: ActiveMaskPropertiesDraft | null = null;
  let publishingMaskPropertiesDraft: ActiveMaskPropertiesDraft | null = null;
  const restoredLayerOpacityDraft = (draft: LayerOpacityDraft | null, document: Document | null): LayerOpacityDraft | null => {
    if (!draft) return null;
    const token = Object.freeze({}) as LayerOpacityToken;
    issuedOpacityTokens.add(token);
    opacityAdmissionGeneration += 1;
    return {
      version: 1, phase: 'conflict', token, requestedLayerId: draft.requestedLayerId, positiveRevisionFloor: Math.max(0, draft.positiveRevisionFloor ?? 0,
        document?.revision ?? 0, 'before' in draft ? draft.before?.revision ?? 0 : 0),
    };
  };
  // Normalize ownership before subscribers see any native or slice publication.
  // Only exact settlement may retire a live record while changing its witnesses.
  const set: typeof rawSet = (update, replace) => rawSet((current) => {
    let patch = typeof update === 'function' ? update(current) : update;
    const live = get();
    if (Object.is(patch, live)) return patch;
    if (live.savedSelectionDialogRequest || patch.savedSelectionDialogRequest) {
      const proposed = replace ? patch as EditorState : { ...live, ...patch };
      const request = proposed.savedSelectionDialogRequest;
      if (live.savedSelectionDialogRequest && (live.savedSelectionDialogRequest !== request
        || !savedSelectionRequestIsCurrent(live.savedSelectionDialogRequest, proposed))) {
        retiredSavedSelectionRequests.add(live.savedSelectionDialogRequest);
      }
      if (request && (retiredSavedSelectionRequests.has(request) || !savedSelectionRequestIsCurrent(request, proposed))) {
        retiredSavedSelectionRequests.add(request);
        patch = { ...patch, savedSelectionDialog: null, savedSelectionDialogRequest: null };
      }
    }
    if (live.opacityDraft || patch.opacityDraft) {
      const next = replace ? patch as EditorState : { ...live, ...patch };
      let draft = next.opacityDraft;
      if (!draft && live.opacityDraft && retiringLayerOpacityDraft !== live.opacityDraft
        && next.document?.id === live.document?.id && next.documentReplacementEpoch === live.documentReplacementEpoch) {
        draft = conflictLayerOpacityDraft(live.opacityDraft);
      }
      if (draft && (draft.version !== 1 || !issuedOpacityTokens.has(draft.token) || settledOpacityTokens.has(draft.token)
        || (draft.phase === 'active' && draft !== live.opacityDraft && draft !== publishingLayerOpacityDraft))) {
        draft = restoredLayerOpacityDraft(draft, next.document);
      } else if (draft?.phase === 'active' && !ownsLayerOpacityDraft(draft, next)) {
        draft = conflictLayerOpacityDraft(draft);
      }
      if (draft === publishingLayerOpacityDraft) publishingLayerOpacityDraft = null;
      if (draft && next.document && next.document.revision > draft.positiveRevisionFloor) {
        draft = { ...draft, positiveRevisionFloor: next.document.revision };
      }
      if (draft !== next.opacityDraft) patch = { ...patch, opacityDraft: draft };
    }
    if (activeMaskPropertiesDraft) {
      const next = replace ? patch as EditorState : { ...live, ...patch };
      const currentDraft = activeMaskPropertiesDraft;
      if (retiringMaskPropertiesDraft === currentDraft) {
        // Deliberate commit, cancel, or retirement clears the active draft itself.
      } else if (publishingMaskPropertiesDraft !== null) {
        publishingMaskPropertiesDraft = null;
      } else if (!ownsLayerOpacityDraft(currentDraft.witness, next) || next.opacityDraft !== null) {
        conflictedMaskDraftTokens.add(currentDraft.token);
        activeMaskPropertiesDraft = null;
        if (next.document === live.document && live.document !== currentDraft.before
          && ownsLayerOpacityDraft(currentDraft.witness, live)) {
          patch = { ...patch, document: currentDraft.before };
        }
      }
    }
    if (!live.effectDraft && !patch.effectDraft) return patch;
    const next = replace ? patch as EditorState : { ...live, ...patch };
    let draft = next.effectDraft;
    if (!draft && live.effectDraft && retiringEffectDraft !== live.effectDraft
      && next.document?.id === live.document?.id && next.documentReplacementEpoch === live.documentReplacementEpoch) {
      draft = conflictEffectDraft(live.effectDraft);
    }
    if (draft && (draft.version !== 1 || !issuedEffectTokens.has(draft.token) || settledEffectTokens.has(draft.token)
      || (draft.phase === 'active' && draft !== live.effectDraft && draft !== publishingEffectDraft))) {
      draft = restoredEffectDraft(draft, next.document);
    } else if (draft?.phase === 'active' && !ownsEffectDraft(draft, next)) {
      draft = conflictEffectDraft(draft);
    }
    if (draft === publishingEffectDraft) publishingEffectDraft = null;
    if (draft && next.document && next.document.revision > draft.positiveRevisionFloor) {
      draft = { ...draft, positiveRevisionFloor: next.document.revision };
    }
    return draft === next.effectDraft ? patch : { ...patch, effectDraft: draft };
  }, replace);
  api.setState = set;
  const retainEffectConflict = (draft: EffectDraft, documentId: string | null, replacementEpoch: number, admissionGeneration: number): void => {
    try {
      set((state) => effectAdmissionGeneration === admissionGeneration
        && (state.document?.id ?? null) === documentId
        && state.documentReplacementEpoch === replacementEpoch
        && (!state.effectDraft || state.effectDraft.token === draft.token)
        ? { effectDraft: conflictEffectDraft(draft) } : state);
    } catch { /* A notification failure does not widen the recovery record's ownership. */ }
  };
  const settleEffectState = (draft: EffectDraft, update: (state: EditorState) => Partial<EditorState>): boolean => {
    const ownerDocumentId = get().document?.id ?? null;
    const ownerReplacementEpoch = get().documentReplacementEpoch;
    const ownerAdmissionGeneration = effectAdmissionGeneration;
    const previous = retiringEffectDraft;
    const publication: { witness: ReturnType<typeof effectDraftWitness> | null } = { witness: null };
    retiringEffectDraft = draft;
    try {
      set((state) => {
        if (state.effectDraft !== draft) return state;
        const patch = update(state);
        if (patch === state) return state;
        publication.witness = effectDraftWitness({ ...state, ...patch });
        return patch;
      });
    } catch { /* Inspect the exact live publication after subscriber notification. */ }
    finally { retiringEffectDraft = previous; }
    const state = get();
    if (state.effectDraft === null && publication.witness && ownsEffectDraft(publication.witness, state)) {
      settledEffectTokens.add(draft.token);
      effectSettlementReceipts.set(draft.token, publication.witness);
      return true;
    }
    if (state.effectDraft === draft && draft.phase === 'active' && ownsEffectDraft(draft, state)) return false;
    retainEffectConflict(draft, ownerDocumentId, ownerReplacementEpoch, ownerAdmissionGeneration);
    return false;
  };
  const currentOwnedEffectDraft = (token: EffectDraftToken): ActiveEffectDraft | null => {
    const state = get();
    const draft = state.effectDraft;
    if (!draft || draft.token !== token || !issuedEffectTokens.has(token)) return null;
    if (draft.phase !== 'active') return null;
    if (ownsEffectDraft(draft, state)) return draft;
    try { set({ effectDraft: conflictEffectDraft(draft) }); } catch { /* Preserve the conflict despite subscriber failure. */ }
    return null;
  };
  const effectDraftRefusal = (token: EffectDraftToken): EffectDraftResult => {
    if (!settledEffectTokens.has(token)) return { status: get().effectDraft?.token === token && get().effectDraft?.phase === 'conflict' ? 'conflict' : 'refused' };
    const receipt = effectSettlementReceipts.get(token);
    return { status: 'unchanged', undoReady: effectCommitReceipts.has(token) ? effectCommitIsCurrent(token)
      : !!receipt && get().effectDraft === null && ownsEffectDraft(receipt, get()) };
  };
  const retainOpacityConflict = (draft: LayerOpacityDraft, documentId: string | null, replacementEpoch: number, admissionGeneration: number): void => {
    try {
      set((state) => opacityAdmissionGeneration === admissionGeneration
        && (state.document?.id ?? null) === documentId
        && state.documentReplacementEpoch === replacementEpoch
        && (!state.opacityDraft || state.opacityDraft.token === draft.token)
        ? { opacityDraft: conflictLayerOpacityDraft(draft) } : state);
    } catch { /* A notification failure does not widen the recovery record's ownership. */ }
  };
  const settleOpacityState = (draft: LayerOpacityDraft, update: (state: EditorState) => Partial<EditorState>): boolean => {
    const ownerDocumentId = get().document?.id ?? null;
    const ownerReplacementEpoch = get().documentReplacementEpoch;
    const ownerAdmissionGeneration = opacityAdmissionGeneration;
    const previous = retiringLayerOpacityDraft;
    const publication: { witness: ReturnType<typeof layerOpacityWitness> | null } = { witness: null };
    retiringLayerOpacityDraft = draft;
    try {
      set((state) => {
        if (state.opacityDraft !== draft) return state;
        const patch = update(state);
        if (patch === state) return state;
        publication.witness = layerOpacityWitness({ ...state, ...patch });
        return patch;
      });
    } catch { /* Inspect the exact live publication after subscriber notification. */ }
    finally { retiringLayerOpacityDraft = previous; }
    const state = get();
    if (state.opacityDraft === null && publication.witness && ownsLayerOpacityDraft(publication.witness, state)) {
      settledOpacityTokens.add(draft.token);
      opacitySettlementReceipts.set(draft.token, publication.witness);
      return true;
    }
    if (state.opacityDraft === draft && draft.phase === 'active' && ownsLayerOpacityDraft(draft, state)) return false;
    retainOpacityConflict(draft, ownerDocumentId, ownerReplacementEpoch, ownerAdmissionGeneration);
    return false;
  };
  const currentOwnedLayerOpacityDraft = (token: LayerOpacityToken): ActiveLayerOpacityDraft | null => {
    const state = get();
    const draft = state.opacityDraft;
    if (!draft || draft.token !== token || !issuedOpacityTokens.has(token)) return null;
    if (draft.phase !== 'active') return null;
    if (ownsLayerOpacityDraft(draft, state)) return draft;
    try { set({ opacityDraft: conflictLayerOpacityDraft(draft) }); } catch { /* Preserve the conflict despite subscriber failure. */ }
    return null;
  };
  const opacityDraftRefusal = (token: LayerOpacityToken): LayerOpacityResult => {
    if (!settledOpacityTokens.has(token)) return { status: get().opacityDraft?.token === token && get().opacityDraft?.phase === 'conflict' ? 'conflict' : 'refused' };
    const receipt = opacitySettlementReceipts.get(token);
    return { status: 'unchanged', undoReady: opacityCommitReceipts.has(token) ? opacityCommitIsCurrent(token)
      : !!receipt && get().opacityDraft === null && ownsLayerOpacityDraft(receipt, get()) };
  };
  const retireActiveMaskPropertiesDraftToBefore = (): void => {
    landLayerPropertyDraft();
    const draft = activeMaskPropertiesDraft;
    if (!draft) return;
    const state = get();
    conflictedMaskDraftTokens.add(draft.token);
    if (!ownsLayerOpacityDraft(draft.witness, state) || state.opacityDraft !== null || state.document === draft.before) {
      activeMaskPropertiesDraft = null;
      return;
    }
    const previous = retiringMaskPropertiesDraft;
    retiringMaskPropertiesDraft = draft;
    try {
      set((current) => {
        if (activeMaskPropertiesDraft !== draft || !ownsLayerOpacityDraft(draft.witness, current) || current.opacityDraft !== null) {
          return current;
        }
        recordIsolationDocument(current, undefined, draft.before);
        activeMaskPropertiesDraft = null;
        return {
          ...setDocumentForLayerMutation(draft.before, current, draft.beforeSelectedLayerIds),
          historyThumbnailCaptureTarget: null,
        };
      });
    } catch { /* Preserve retirement even if a subscriber throws. */ }
    finally {
      if (activeMaskPropertiesDraft === draft) activeMaskPropertiesDraft = null;
      retiringMaskPropertiesDraft = previous;
    }
  };
  const currentOwnedMaskPropertiesDraft = (token: MaskPropertiesDraftToken): ActiveMaskPropertiesDraft | null => {
    const state = get();
    const draft = activeMaskPropertiesDraft;
    if (!draft || draft.token !== token || !issuedMaskDraftTokens.has(token)) return null;
    if (ownsLayerOpacityDraft(draft.witness, state) && state.opacityDraft === null) return draft;
    retireActiveMaskPropertiesDraftToBefore();
    return null;
  };
  const maskDraftRefusal = (token: MaskPropertiesDraftToken): MaskPropertiesDraftResult => {
    if (conflictedMaskDraftTokens.has(token)) return { status: 'conflict' };
    if (!settledMaskDraftTokens.has(token)) return { status: 'refused' };
    const receipt = maskDraftSettlementReceipts.get(token);
    return {
      status: 'unchanged',
      undoReady: maskDraftCommitReceipts.has(token)
        ? maskDraftCommitIsCurrent(token)
        : !!receipt && activeMaskPropertiesDraft === null && get().opacityDraft === null && ownsLayerOpacityDraft(receipt, get()),
    };
  };
  const settleMaskDraftState = (
    draft: ActiveMaskPropertiesDraft,
    update: (state: EditorState) => Partial<EditorState>,
  ): boolean => {
    const previous = retiringMaskPropertiesDraft;
    const publication: { witness: ReturnType<typeof layerOpacityWitness> | null } = { witness: null };
    retiringMaskPropertiesDraft = draft;
    try {
      set((state) => {
        if (activeMaskPropertiesDraft !== draft || !ownsLayerOpacityDraft(draft.witness, state) || state.opacityDraft !== null) return state;
        const patch = update(state);
        if (patch === state) return state;
        publication.witness = layerOpacityWitness({ ...state, ...patch });
        activeMaskPropertiesDraft = null;
        return patch;
      });
    } catch { /* Inspect the exact live publication after subscriber notification. */ }
    finally { retiringMaskPropertiesDraft = previous; }
    const state = get();
    if (activeMaskPropertiesDraft === null && publication.witness
      && ownsLayerOpacityDraft(publication.witness, state) && state.opacityDraft === null) {
      settledMaskDraftTokens.add(draft.token);
      maskDraftSettlementReceipts.set(draft.token, publication.witness);
      return true;
    }
    if (activeMaskPropertiesDraft === draft && ownsLayerOpacityDraft(draft.witness, state) && state.opacityDraft === null) return false;
    conflictedMaskDraftTokens.add(draft.token);
    if (activeMaskPropertiesDraft === draft) activeMaskPropertiesDraft = null;
    return false;
  };
  const assertEffectDraftSettled = (): void => {
    if (get().effectDraft) throw new Error(EFFECT_DRAFT_COPY.blocked);
    if (get().opacityDraft) throw new Error(LAYER_OPACITY_DRAFT_COPY.blocked);
  };
  // A command whose do/undo closure is currently publishing its document
  // revision. Reentrant subscribers must not dispose it if their follow-up
  // temporarily clears its redo branch before the outer history transition
  // has been reconciled.
  const historyCommandsInFlight = new Set<Command>();
  const resourceReplayQuarantinedCommands = new Set<Command>();
  const tombstonedHistoryCommands = new WeakSet<Command>();
  let activeHistoryTransaction: Command | null = null;
  let activeHistoryReplay: ActiveHistoryReplay | null = null;
  let activeCommandDocumentPublication: CommandDocumentPublicationAttempt | null = null;
  let historyJumpDepth = 0;
  const historyTransactionSentinel: Command = { label: 'History transition', do: () => undefined, undo: () => undefined };
  let documentReplacementEpoch = 0;
  let activeDocumentTransition: {
    readonly token: DocumentTransitionToken;
    /** Captured before any token-authorized replacement can occur. */
    readonly rollbackSession: EditorDocumentSession;
    readonly rollbackSavedSelectionEntries: SavedSelection[];
    phase: 'running' | 'quarantined' | 'recovering';
    quarantine: StudioPublicationTransitionQuarantine | null;
  } | null = null;
  const createHistoryThumbnailCache = (history?: HistoryState): HistoryThumbnailCache => new HistoryThumbnailCache(() => {
    set((state) => ({ historyThumbnailVersion: state.historyThumbnailVersion + 1 }));
  }, history);
  /** The cache for the next photo in front; the pictures of the one leaving wait with its history. */
  const nextHistoryThumbnailCache = (history?: HistoryState): HistoryThumbnailCache => {
    const { historyThumbnailCache: leaving, history: left } = get();
    leaving.keepFor(left);
    leaving.clear();
    return createHistoryThumbnailCache(history);
  };
  let historyThumbnailTargetGeneration = 0;
  const historyThumbnailTarget = (
    document: Document | null,
    history: HistoryState,
    command: Command,
  ): HistoryThumbnailCaptureTarget | null => {
    if (!document || history.undoStack[history.undoStack.length - 1] !== command) {
      return null;
    }

    const entryIndex = history.undoStack.length - 1;
    historyThumbnailTargetGeneration += 1;
    return Object.freeze({
      command,
      document,
      entryIndex,
      generation: historyThumbnailTargetGeneration,
      key: historyThumbnailKey(document.id, command, entryIndex),
      revision: document.revision,
    });
  };
  const assertHistoryTransactionIdle = (): void => {
    if (activeHistoryTransaction !== null) {
      throw new Error('An undo or redo transition is already running.');
    }
  };
  isHistoryTransactionBusy = () => activeHistoryTransaction !== null;
  isMaskPropertiesDraftActive = () => activeMaskPropertiesDraft !== null;
  landLayerPropertyDraft = () => {
    const draft = activeMaskPropertiesDraft;
    if (!draft?.landLabel || retiringMaskPropertiesDraft === draft || activeHistoryTransaction !== null) return;
    const label = draft.landLabel;
    modelDraft.commit(draft.token, () => ({ label }));
  };
  const isRejectedNestedHistoryTransition = (error: unknown): boolean => {
    if (activeHistoryTransaction === null) {
      return false;
    }
    if (error instanceof Error && error.message === 'An undo or redo transition is already running.') {
      return true;
    }
    // history.ts intentionally owns its own aggregate-error type. Recognize
    // only an aggregate made entirely of the same rejected no-op.
    if (typeof error === 'object' && error !== null && 'errors' in error) {
      const errors = (error as { errors?: unknown }).errors;
      return Array.isArray(errors) && errors.length > 0 && errors.every(isRejectedNestedHistoryTransition);
    }
    return false;
  };
  let activeDocumentIsolation: {
    readonly token: DocumentIsolationToken;
    readonly documentId: string;
    readonly mode: 'strict' | 'permissive';
    phase: 'running' | 'releasing' | 'quarantined';
    readonly ownedDocuments: Set<Document>;
    /** The disposable branch does not replace the source's retained history bytes. */
    readonly sourceHistory: HistoryState;
  } | null = null;

  const savedSelectionRetentionSources = () => {
    const state = get();
    const tabs = useDocumentTabsStore.getState();
    const sessions = tabs.tabs.filter((tab) => tab.id !== tabs.activeTabId)
      .flatMap((tab) => tab.session ? [tab.session] : []);
    const rollback = activeDocumentTransition?.rollbackSession;
    const protectedDocumentIds = [state.document?.id, ...tabs.tabs.map((tab) => tab.session?.document?.id), rollback?.document?.id]
      .filter((id): id is string => id !== undefined);
    return {
      protectedDocumentIds,
      histories: [state.history, ...sessions.map((session) => session.history), ...(rollback ? [rollback.history] : [])],
      commands: [...historyCommandsInFlight, ...resourceReplayQuarantinedCommands,
        ...(activeHistoryReplay?.retainedCommands ?? []), ...(activeHistoryTransaction ? [activeHistoryTransaction] : [])],
      retainedTargets: rollback?.document && activeDocumentTransition ? [{
        documentId: rollback.document.id, entries: activeDocumentTransition.rollbackSavedSelectionEntries,
      }] : [],
    };
  };

  const isActiveIsolationToken = (token: DocumentIsolationToken | undefined): boolean =>
    activeDocumentIsolation !== null && token === activeDocumentIsolation.token;

  const assertDocumentTransitionAllowed = (token?: DocumentTransitionToken): void => {
    if (token !== undefined && token !== activeDocumentTransition?.token) {
      throw new Error('The document-transition capability is not active.');
    }
    if (activeDocumentTransition?.phase === 'quarantined') {
      throw new Error('Studio publication recovery is required before editing can continue.');
    }
    if (activeDocumentTransition !== null && token !== activeDocumentTransition.token) {
      throw new Error('A document tab is still loading; wait before changing the editor document.');
    }
  };

  const restoreHeldStudioPublicationQuarantine = (
    transition: NonNullable<typeof activeDocumentTransition>,
  ): void => {
    const quarantine = transition.quarantine;
    if (!quarantine) {
      throw new Error('Studio publication quarantine state is missing.');
    }
    transition.phase = 'quarantined';
    try {
      set({ studioPublicationTransitionQuarantine: quarantine });
    } catch (error) {
      if (get().studioPublicationTransitionQuarantine !== quarantine) {
        throw error;
      }
    }
    if (get().studioPublicationTransitionQuarantine !== quarantine) {
      throw new Error('Studio publication quarantine was not published by the host.');
    }
  };

  const recordIsolationDocument = (state: EditorState, token: DocumentIsolationToken | undefined, document: Document | null): void => {
    const isolation = activeDocumentIsolation;
    if (!isolation || !document) return;
    if (isolation.phase !== 'running' || !state.automationDocumentIsolationActive) {
      throw new Error('Automation recovery is required before editing can continue.');
    }
    if (!isActiveIsolationToken(token) && (token !== undefined || isolation.mode !== 'permissive')) return;
    if (!state.document || !isolation.ownedDocuments.has(state.document) || document.id !== isolation.documentId) {
      throw new Error('Automation lost ownership of the active document.');
    }
    isolation.ownedDocuments.add(document);
  };

  const assertDocumentMutationAllowed = (
    token?: DocumentIsolationToken,
    transitionToken?: DocumentTransitionToken,
  ): void => {
    assertDocumentTransitionAllowed(transitionToken);
    if (!transitionToken) assertFullResolutionReady(get().document?.id);
    if (activeDocumentIsolation && (activeDocumentIsolation.phase !== 'running' || !get().automationDocumentIsolationActive)) {
      throw new Error('Automation recovery is required before editing can continue.');
    }
    if (token !== undefined && !isActiveIsolationToken(token)) {
      throw new Error('The document-isolation capability is not active.');
    }

    if (activeDocumentIsolation) {
      const current = get().document;
      if (
        !current
        || current.id !== activeDocumentIsolation.documentId
        || !activeDocumentIsolation.ownedDocuments.has(current)
      ) {
        throw new Error('Automation lost ownership of the active document.');
      }
    }

    if (activeDocumentIsolation?.mode === 'strict' && !isActiveIsolationToken(token)) {
      throw new Error('Automation owns the active document until the variant is restored.');
    }
  };

  const assertIsolationWorkspaceAllowed = (): void => {
    if (activeDocumentIsolation && (activeDocumentIsolation.phase !== 'running' || !get().automationDocumentIsolationActive)) {
      throw new Error('Automation recovery is required before editing can continue.');
    }
  };

  const assertSavedSelectionMetadataAllowed = (): void => {
    assertDocumentMutationAllowed();
    const state = get();
    const tabs = useDocumentTabsStore.getState();
    if (activeDocumentIsolation !== null || state.automationDocumentIsolationActive
      || state.automationIsolationQuarantine !== null || tabs.automationIsolation !== null
      || tabs.automationLease !== null || tabs.busy || tabs.transitioning
      || state.effectDraft || state.opacityDraft || activeMaskPropertiesDraft !== null || (state.document && state.document.revision < 0)) {
      throw new Error(SAVED_SELECTION_METADATA_COPY.refused);
    }
  };

  const admitSavedSelectionMetadata = (
    document: Document,
    entries: SavedSelection[],
    kind: SavedSelectionMetadataKind,
    request?: SavedSelectionDialogRequest,
  ): 'admitted' | 'refused' | 'stale' => {
    const state = get();
    const requestMatchesKind = !request || (request.mode === 'manage'
      ? kind === 'rename' || kind === 'delete'
      : kind !== 'rename' && request.mode === (kind === 'delete' ? 'delete' : 'save'));
    if (state.document !== document || (state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS) !== entries
      || (request && (!savedSelectionRequestIsCurrent(request, state)
        || !requestMatchesKind))) return 'stale';
    try {
      assertHistoryTransactionIdle();
      assertSavedSelectionMetadataAllowed();
      return 'admitted';
    } catch { return 'refused'; }
  };

  const quarantineCompletedDocumentResourceReplay = (
    documentId: string,
    retainedHistory?: HistoryState,
  ): readonly unknown[] => {
    const publicationErrors: unknown[] = [];
    const replay = activeHistoryReplay;
    const quarantineHistory = retainedHistory ?? replay?.sourceHistory;
    if (replay) {
      // Install the terminal marker and retain the exact replay command before
      // inspecting any History object that a subscriber has already observed.
      replay.terminalFailure = true;
      resourceReplayQuarantinedCommands.add(replay.command);
    }
    const isolation = activeDocumentIsolation;
    if (isolation) {
      // A callback may have opened a strict isolation and failed before it
      // could release it. Preserve that exact private capability and owner.
      isolation.phase = 'quarantined';
    } else {
      activeDocumentIsolation = {
        token: Object.freeze({}) as DocumentIsolationToken,
        documentId,
        mode: 'strict',
        phase: 'quarantined',
        ownedDocuments: new Set(),
        sourceHistory: quarantineHistory ?? get().history,
      };
    }

    // The private isolation above is the fail-closed boundary. Everything
    // below may inspect state or History objects already exposed to synchronous
    // subscribers, so failures are reported without releasing that boundary.
    try {
      const currentDocument = get().document;
      if (currentDocument?.id === documentId) {
        activeDocumentIsolation?.ownedDocuments.add(currentDocument);
      }
    } catch (error) {
      publicationErrors.push(error);
    }
    if (replay) {
      for (const command of replay.retainedCommands) {
        resourceReplayQuarantinedCommands.add(command);
      }
    }
    if (quarantineHistory) {
      try {
        for (const command of quarantineHistory.undoStack) resourceReplayQuarantinedCommands.add(command);
        for (const command of quarantineHistory.redoStack) resourceReplayQuarantinedCommands.add(command);
      } catch (error) {
        // The private block is already installed. Preserve it and report any
        // subscriber mutation that made the exposed History non-inspectable.
        publicationErrors.push(error);
      }
    }

    const held = activeDocumentIsolation;
    if (held === null) {
      publicationErrors.push(new Error('Document resource replay quarantine was not retained by the host.'));
      return publicationErrors;
    }
    const quarantine = Object.freeze<AutomationIsolationQuarantine>({
      documentId: held.documentId,
      reason: 'restore-integrity-failed',
    });
    cleanHistory.invalidate(quarantineHistory ?? get().history);
    const publish = (): boolean => {
      try {
        set({
          automationDocumentIsolationActive: true,
          automationIsolationQuarantine: quarantine,
          dirty: get().document !== null,
          ...(quarantineHistory ? { history: quarantineHistory } : {}),
        });
      } catch (error) {
        publicationErrors.push(error);
      }
      const published = get();
      return published.automationDocumentIsolationActive === true
        && published.automationIsolationQuarantine === quarantine
        && (!quarantineHistory || published.history === quarantineHistory);
    };

    if (!publish() && !publish()) {
      publicationErrors.push(new Error('Document resource replay quarantine was not published by the host.'));
    }
    return publicationErrors;
  };

  const retainHistoryCommandsForActiveReplay = (history: HistoryState): void => {
    const replay = activeHistoryReplay;
    if (!replay) return;
    for (const command of history.undoStack) replay.retainedCommands.add(command);
    for (const command of history.redoStack) replay.retainedCommands.add(command);
  };

  const verifyCompletedDocumentResourceReplayAfterHistoryPublication = (
    command: Command,
    commandWitness: CompletedDocumentCommandWitness | undefined,
    direction: 'redo' | 'undo',
    settledHistory: HistoryState,
    cursorPublicationComplete: boolean,
    notificationErrors: readonly unknown[],
    fatalError: unknown | null,
  ): void => {
    const publication = commandWitness?.resourceReplayPublication;
    if (!publication) {
      if (fatalError !== null) throw fatalError;
      return;
    }

    const assertBoundary = (): void => {
      const replay = activeHistoryReplay;
      const state = get();
      if (activeHistoryTransaction !== command
        || completedDocumentCommandWitnesses.get(command) !== commandWitness
        || replay?.command !== command
        || replay.direction !== direction
        || replay.phase !== 'model-verified'
        || publication.direction !== direction
        || state.document !== publication.target
        || state.history !== settledHistory
        || (replay.isolationToken ? !isActiveIsolationToken(replay.isolationToken) : activeDocumentIsolation !== null)) {
        throw new Error('Document resource replay lost its verified publication boundary.');
      }
    };

    try {
      assertBoundary();
      const verificationResult: unknown = publication.verify();
      assertSynchronousDocumentResourceReplayCallbackResult(verificationResult);
      assertBoundary();
      if (!cursorPublicationComplete) {
        throw new Error('Document resource replay did not retain its published History cursor.');
      }
    } catch (verificationError) {
      const errors = [
        ...notificationErrors,
        ...(fatalError !== null ? [fatalError] : []),
        verificationError,
        ...quarantineCompletedDocumentResourceReplay(commandWitness.before.id, settledHistory),
      ];
      throw new CleanupAggregateError(
        errors,
        'Document resource replay was published, but resource verification failed.',
      );
    }

    commandWitness.resourceReplayPublication = null;
    const replay = activeHistoryReplay;
    if (replay) replay.phase = 'cursor-verified';
    if (fatalError !== null) throw fatalError;
  };

  const assertDocumentReplacementAllowed = (
    token?: DocumentIsolationToken,
    transitionToken?: DocumentTransitionToken,
  ): void => {
    assertDocumentTransitionAllowed(transitionToken);
    if (activeDocumentIsolation && (activeDocumentIsolation.phase !== 'running' || !get().automationDocumentIsolationActive)) {
      throw new Error('Automation recovery is required before editing can continue.');
    }
    if (token !== undefined && !isActiveIsolationToken(token)) {
      throw new Error('The document-isolation capability is not active.');
    }

    if (activeDocumentIsolation !== null) {
      // Replacing an isolated document is reserved for restoreDocumentSession;
      // accepting the token here would let an arbitrary callback replace the
      // transient document underneath a reviewed operation.
      void token;
      throw new Error('Automation owns the active document until the variant is restored.');
    }
    assertEffectDraftSettled();
  };

  const autoLineStrokeFor = (state: Pick<EditorState, 'activeTool' | 'toolOptions' | 'vectorStrokeWidthAutomatic'>, next: Document | null) => (
    next && state.activeTool === 'shape' && state.toolOptions.shapeKind === 'line' && state.vectorStrokeWidthAutomatic
      ? { toolOptions: { ...state.toolOptions, vectorStrokeWidth: startingLineStrokeWidth(next.width, next.height) } }
      : {}
  );

  // The public restore action opens its own transaction. Variant cleanup is
  // already inside one, so it uses this shared body to avoid a reentrancy gap.
  const restoreDocumentSessionWithinTransaction = (
    session: EditorDocumentSession,
    isolationToken?: DocumentIsolationToken,
    transitionToken?: DocumentTransitionToken,
  ): void => {
    assertDocumentMutationAllowed(isolationToken, transitionToken);
    // A parked inactive tab becomes live: its selection is a plain Float32 property again (decoded once if needed).
    if (session.document) unparkDocumentSelection(session.document);
    const transition = activeDocumentTransition;
    const restoreMetadata = transition && transitionToken === transition.token
      && session.document === transition.rollbackSession.document && session.history === transition.rollbackSession.history
      && session.document !== null;
    const savedSelections = restoreMetadata && transition && session.document
      ? savedSelectionHistory.plan(get().savedSelections, session.document.id,
        transition.rollbackSavedSelectionEntries, savedSelectionRetentionSources(), undefined, false) : null;
    if (restoreMetadata && !savedSelections) throw new Error(SAVED_SELECTION_METADATA_COPY.capacity);
    documentReplacementEpoch += 1;
    const historyThumbnailCache = nextHistoryThumbnailCache(session.history);
    const document = documentWithActiveLayerInvariant(session.document);
    const normalizedLayerState = document
      ? setDocumentForLayerMutation(document, session, session.selectedLayerIds)
      : null;
    const publicationErrors: unknown[] = [];
    try {
      publishCanvasPointer(null);
      set({
        ...(savedSelections ? { savedSelections } : {}),
        documentReplacementEpoch,
        document,
        dirty: session.dirty,
        savedProjectName: session.savedProjectName,
        savedProjectDestination: session.savedProjectDestination ?? null,
        viewport: session.viewport,
        activeLayerId: normalizedLayerState?.activeLayerId ?? null,
        selectedLayerIds: normalizedLayerState?.selectedLayerIds ?? [],
        vectorSelection: null,
        history: session.history,
        layerThumbnails: session.layerThumbnails,
        pendingInitialFit: session.pendingInitialFit,
        // A view the person chose is translated by box changes, never re-fitted; a fitted one goes on following.
        viewportFollowsCanvas: session.viewportFollowsCanvas ?? false,
        // This view was kept against the box on screen, unlike a saved view that was still waiting for the editor's.
        ...(get().measuredCanvasSize === null && hasMeasuredCanvas(get().canvasSize) ? { measuredCanvasSize: get().canvasSize } : {}),
        opacityDraft: restoredLayerOpacityDraft(session.opacityDraft, document),
        effectDraft: restoredEffectDraft(session.effectDraft, document),
        selectedEffectId: normalizedLayerState?.selectedEffectId ?? null,
        activeEditTarget: normalizedLayerState?.activeEditTarget ?? null,
        quickMaskActive: session.quickMaskActive,
        channelTarget: session.channelTarget,
        channelView: CHANNELS_SLICE_RESET.channelView,
        lastPickedColor: session.lastPickedColor,
        lastPickedColorContext: session.lastPickedColorContext,
        compareEffectsEnabled: normalizedLayerState?.compareEffectsEnabled ?? false,
        compareEffectsSplit: session.compareEffectsSplit,
        compareEffectsPeek: normalizedLayerState?.compareEffectsPeek ?? false,
        effectSoloTarget: normalizedLayerState?.effectSoloTarget ?? null,
        documentStartContext: session.documentStartContext,
        historyThumbnailCache,
        historyThumbnailVersion: 0,
        historyThumbnailCaptureTarget: null,
        ...autoLineStrokeFor(get(), document),
      });
    } catch (error) { publicationErrors.push(error); }
    refreshMaskTokens(get().document, get().resourceBridge);
    if (restoreMetadata && transition && session.document
      && (get().document !== document || get().history !== session.history
        || (get().savedSelections[session.document.id] ?? EMPTY_SAVED_SELECTIONS) !== transition.rollbackSavedSelectionEntries)) {
      if (transition.phase === 'running') {
        get().quarantineStudioPublicationTransition(transition.token, 'restoring', 'restore-integrity-failed');
      }
      throw new Error('The rollback session did not retain its exact stored selections.');
    }
    if (publicationErrors.length > 0) throw publicationErrors[0];
  };

  const linkCommandFileLineage = (state: EditorState, document: Document): void => {
    if (!state.document || state.document === document) return;
    const attempt = activeCommandDocumentPublication;
    const replay = activeHistoryReplay;
    if (attempt?.command === activeHistoryTransaction && attempt.phase === 'executing'
      && state.document === attempt.sourceDocument && state.history === attempt.sourceHistory) {
      linkPublishedDocuments(attempt.command, document, state.document);
    } else if (replay?.command === activeHistoryTransaction && replay.phase === 'replaying'
      && state.history === replay.sourceHistory) {
      const lineage = publishedFileLineageByCommand.get(replay.command);
      if (lineage && publishedDocumentLineage.get(state.document) === lineage) {
        linkPublishedDocumentPair(state.document, document);
      }
    }
  };

  const setDocumentFromCommand = (
    document: Document,
    isolationToken?: DocumentIsolationToken,
    selectedLayerIds?: readonly string[],
    activeEditTarget?: ActiveEditTarget | null,
    refitViewport?: boolean,
    savedSelectionPatch?: (state: EditorState) => Partial<EditorState> | null,
  ) => {
    assertDocumentMutationAllowed(isolationToken);
    const previousDocument = get().document;
    try {
      set((state) => {
        recordIsolationDocument(state, isolationToken, document);
        const mutation = { ...savedSelectionPatch?.(state), ...setDocumentForLayerMutation(document, activeEditTarget === undefined ? state : { ...state, activeEditTarget }, selectedLayerIds) };
        // Record the exact native edge after preparation, before subscribers
        // can replace either endpoint. This grants no History ownership.
        linkCommandFileLineage(state, document);
        return refitViewport && (state.viewportFollowsCanvas || state.pendingInitialFit)
          ? { ...mutation, ...fitViewportForDocument(document, state) }
          : mutation;
      });
    } finally {
      // Zustand applies state before notifying subscribers. Run this in finally
      // so a subscriber throw still leaves evidence, but only for the exact
      // document object that this command publisher installed.
      const attempt = activeCommandDocumentPublication;
      if (attempt?.command === activeHistoryTransaction
        && attempt.phase === 'executing'
        && get().document === document) {
        attempt.publishedDocument = document;
      }
      const replay = activeHistoryReplay;
      if (replay?.command === activeHistoryTransaction && replay.direction === 'undo'
        && replay.phase === 'replaying' && get().document === document) {
        replay.publishedUndoDocument = document;
      }
      if (activeHistoryTransaction && activeHistoryTransaction !== historyTransactionSentinel && get().document === document) {
        recordHistoryCommandDocuments(activeHistoryTransaction, document);
        // Undo/Redo across a selection step: the selection it leaves re-parks on its known snapshot (no encode).
        if (replay?.command === activeHistoryTransaction && replay.phase === 'replaying') {
          retireReplacedSelection(previousDocument, document, false);
        }
      }
      const witness = replay && completedDocumentCommandWitnesses.get(replay.command);
      if (replay && witness?.requiresNativeReplayPublication && get().document === document
        && (replay.direction === 'undo' ? witness.before === document : witness.after === document)) {
        witness.nativeReplayPublication = replay.direction;
      }
    }
  };
  // Both throw when the graphics card has no room, and the layer keeps the pixels it had.
  const { renderTextLayerPixels, renderVectorLayerPixels } = createSourceLayerPixels(() => get().resourceBridge);

  // Applies decideGestureUndoTarget to a command's options. Call after settling any pending raster
  // commit. Returns `options` itself when nothing changes, so a second resolve is a no-op.
  const resolveGestureUndoOptions = <T extends Pick<DocumentMutationOptions, 'coalesceKey' | 'undoDocument'>>(
    options: T | undefined,
  ): T | undefined => {
    if (!options) return options;
    const top = get().history.undoStack.at(-1);
    const decision = decideGestureUndoTarget({
      coalesceKey: options.coalesceKey,
      topCoalesceKey: top?.coalesceKey,
      recorded: top ? gestureUndoDocuments.get(top) : undefined,
      supplied: options.undoDocument,
      current: get().document,
    });
    if (decision.undoDocument === options.undoDocument && decision.coalesce) return options;
    const { undoDocument: _supplied, ...rest } = options;
    const next = { ...rest, ...(decision.undoDocument ? { undoDocument: decision.undoDocument } : {}) };
    return (decision.coalesce ? next : { ...next, coalesceKey: undefined }) as T;
  };

  /**
   * Makes a finished draft's `command` part of the run of step keys it was made in, if any, and answers the document
   * its entry undoes to: the run's start once the run has an entry on top of History, else `before`.
   */
  const joinStepKeyRun = (command: Command, before: Document, selectedLayerIds: readonly string[]): Document => {
    const coalesceKey = heldStepKeyRun();
    if (coalesceKey === undefined) return before;
    const resolved = resolveGestureUndoOptions<Pick<DocumentMutationOptions, 'coalesceKey' | 'undoDocument'>>({ coalesceKey });
    const undoDocument = resolved?.undoDocument ?? before;
    command.coalesceKey = resolved?.coalesceKey;
    gestureUndoDocuments.set(command, undoDocument);
    command.undo = () => setDocumentFromCommand(undoDocument, undefined, selectedLayerIds);
    return undoDocument;
  };

  /** The document the held run of step keys began on, while the run's entry tops History. */
  const stepKeyRunStart = (): Document | undefined => {
    const top = get().history.undoStack.at(-1);
    return top?.coalesceKey !== undefined && top.coalesceKey === heldStepKeyRun() ? gestureUndoDocuments.get(top) : undefined;
  };

  const commandWithFreshCanvasLifecycle = (
    command: Command,
    options: DocumentMutationOptions | undefined,
  ): { command: Command; consumesFreshCanvas: boolean } => {
    const startContext = get().documentStartContext;
    const consumesFreshCanvas = options?.consumesFreshCanvas === true && startContext === 'blank-canvas';

    const withCoalesceKey = options?.coalesceKey && command.coalesceKey !== options.coalesceKey
      ? { ...command, coalesceKey: options.coalesceKey }
      : command;
    if (!consumesFreshCanvas) {
      return { command: withCoalesceKey, consumesFreshCanvas: false };
    }

    return {
      consumesFreshCanvas: true,
      command: {
        ...withCoalesceKey,
        do: () => {
          command.do();
          set({ documentStartContext: null });
        },
        undo: () => {
          command.undo();
          set({ documentStartContext: startContext });
        },
      },
    };
  };

  // Turns history.ts's pure trim signal into a store-level warning. history.ts never touches UI; the
  // store records a one-time warning that CanvasView renders as a toast (see dismissHistoryMemoryWarning).
  let nextHistoryWarningId = 0;
  // The eviction sentence is news once per document. `documentReplacementEpoch` (declared above)
  // increments at exactly the three document transitions, so latching on it keeps a rotate-heavy
  // session to one toast without a second identity to keep in sync.
  let historyEvictionWarningEpoch: number | null = null;
  const buildHistoryTrimSignalHandler = (
    warningRef: { warning: HistoryMemoryWarning | null },
  ): ((signal: HistoryTrimSignal) => void) => {
    return (signal) => {
      if (signal.keptOversizedEntry) {
        nextHistoryWarningId += 1;
        warningRef.warning = { id: nextHistoryWarningId, message: HISTORY_MEMORY_WARNING_MESSAGE };
        return;
      }

      if (signal.evictedForMemory <= 0 || historyEvictionWarningEpoch === documentReplacementEpoch) {
        return;
      }

      historyEvictionWarningEpoch = documentReplacementEpoch;
      nextHistoryWarningId += 1;
      warningRef.warning = { id: nextHistoryWarningId, message: HISTORY_MEMORY_EVICTION_WARNING_MESSAGE };
    };
  };

  // Redo can evict for memory too, but the redo publication has three fail-closed reconciliation
  // branches; the warning is published non-fatally afterwards, exactly like the cleanup warning below.
  const publishHistoryEvictionWarning = (): void => {
    if (historyEvictionWarningEpoch === documentReplacementEpoch) {
      return;
    }

    historyEvictionWarningEpoch = documentReplacementEpoch;
    nextHistoryWarningId += 1;
    try {
      set({ historyMemoryWarning: { id: nextHistoryWarningId, message: HISTORY_MEMORY_EVICTION_WARNING_MESSAGE } });
    } catch {
      // A throwing subscriber cannot make an already-published redo fail.
    }
  };

  const publishHistoryCleanupWarning = (): void => {
    // Cleanup is deliberately non-fatal after publication. Do not surface a
    // driver/browser exception outside this local UI channel (or to a provider).
    nextHistoryWarningId += 1;
    try {
      set({
        historyMemoryWarning: {
          id: nextHistoryWarningId,
          message: 'An older undo snapshot could not be fully released. Your latest edit is still saved.',
        },
      });
    } catch {
      // A throwing subscriber cannot make an already-published edit fail.
    }
  };

  // Byte-admission guard for the store-shaped geometry/creation gestures (IMP19 lane C): asks the
  // documentTabs byte policy whether the pure after-model still fits before any resource-bridge
  // call or history entry exists. A refusal is never a silent early-return — it publishes a
  // one-time warning on the HistoryMemoryWarning toast channel and reports `false` to the caller.
  const { historyStepError, tellGraphicsMemoryRefusal, tellHistoryStepRefusal, tellOverLimit, tellRefusedEdit, tellStepsUnread } = createMemoryRefusalNotices(get, set);
  const admitDocumentGrowthOrWarn = (beforeDocument: Document, afterDocument: Document): boolean => {
    const verdict = admitDocumentByteGrowth({
      beforeDocument,
      afterDocument,
      historyBytes: get().history.estimatedMemoryBytes,
      history: get().history,
    });

    if (verdict.admitted) {
      return true;
    }

    tellOverLimit(verdict.refusal, get().history, beforeDocument);
    return false;
  };

  const maskRoom = createMaskRoom({
    getDocument: () => get().document,
    getBridge: () => get().resourceBridge,
    admitted: (beforeDocument, afterDocument) => admitDocumentByteGrowth({ beforeDocument, afterDocument, historyBytes: get().history.estimatedMemoryBytes }).admitted,
  });

  const admitSourceHistoryOrWarn = (
    layer: Layer,
    additionalCommandHistoryBytes: number,
    workingBytesPerPixel: number,
    undoDocument?: Document,
    workingBytesOverride?: number,
  ): boolean => {
    const state = get();
    if (!state.document) return false;
    const size = layerSourceSize(layer);
    // Reserve cumulative pixel allocations within the operation, including
    // readbacks that may await GC, not only the largest live phase. No credit
    // is taken for history retired only after successful publication.
    const workingBytes = workingBytesOverride ?? ([size.w, size.h].every(value => Number.isSafeInteger(value) && value > 0)
      ? size.w * size.h * workingBytesPerPixel : Number.NaN);
    const sources = savedSelectionRetentionSources();
    const histories = new Set([...sources.histories, ...(activeDocumentIsolation ? [activeDocumentIsolation.sourceHistory] : [])]);
    const commands = new Set(sources.commands);
    let untrackedBytes = 0;
    for (const history of histories) {
      for (const command of [...history.undoStack, ...history.redoStack]) commands.add(command);
      untrackedBytes += Number.isSafeInteger(history.estimatedMemoryBytes) && history.estimatedMemoryBytes >= 0
        ? Math.max(0, history.estimatedMemoryBytes - estimateRetainedMemory(history.undoStack, history.redoStack)) : Number.NaN;
    }
    const documents = new Map([[state.document.id, estimateDocumentRetainedBytes(state.document)]]);
    const tabs = useDocumentTabsStore.getState();
    for (const document of [...tabs.tabs.filter(tab => tab.id !== tabs.activeTabId).map(tab => tab.session?.document),
      activeDocumentTransition?.rollbackSession.document]) {
      if (document) documents.set(document.id, Math.max(documents.get(document.id) ?? 0, estimateDocumentRetainedBytes(document)));
    }
    const existingHistoryBytes = estimateRetainedMemory([...commands], []);
    const expectedHistoryBytes = additionalCommandHistoryBytes === 0 ? existingHistoryBytes : estimateRetainedMemory([
      ...commands,
      { label: '', do: () => {}, undo: () => {}, memoryBytes: additionalCommandHistoryBytes,
        retainedSelectionBuffers: documentPairRetainedBuffers(undoDocument ?? state.document, state.document) },
    ], []);
    const openPhotosBytes = [...documents.values()].reduce((sum, bytes) => sum + bytes, 0);
    const verdict = admitPredictedDocumentByteGrowth({
      beforeDocument: state.document,
      predictedAfterRetainedBytes: openPhotosBytes + workingBytes,
      // Source replacement keeps the selection, so the live mask history and the
      // document both reach is credited once on both sides of the comparison.
      historyBytes: existingHistoryBytes + untrackedBytes - (state.document.selection
        ? Math.min(existingHistoryBytes, state.document.selection.data.byteLength,
          historyRetainedBufferBytes([...commands], [], state.document.selection.data.buffer))
        : 0),
      additionalCommandHistoryBytes: expectedHistoryBytes - existingHistoryBytes,
    });
    if (verdict.admitted) return true;
    tellOverLimit(verdict.refusal, state.history, state.document, undefined, openPhotosBytes - documents.get(state.document.id)!);
    return false;
  };

  const vectorSourceHistory = createVectorSourceHistory({
    drawing: { render: (...region) => renderVectorToPixels(...region), paintBounds: vectorPaintBounds, tileRects: tileRectsForDirtyRect },
    getBridge: () => get().resourceBridge,
    admit: (layer, keptBytes, workingBytes, undoDocument) => admitSourceHistoryOrWarn(layer, keptBytes, 0, undoDocument, workingBytes),
    refusal: () => get().documentByteAdmissionWarning!.message,
    onCleanupFailure: publishHistoryCleanupWarning,
  });

  const disposeCommandsThatRemainDetached = (candidates: readonly Command[]): void => {
    // Disposal releases retained resource/history closures and is therefore a
    // document mutation for transition purposes. A publication quarantine must
    // never be able to tear down its live rollback/session evidence.
    assertDocumentTransitionAllowed();
    const errors: unknown[] = [];
    const seen = new Set<Command>();
    const disposed = new Set<Command>();

    for (const command of candidates) {
      if (seen.has(command)) {
        continue;
      }
      seen.add(command);

      // Check immediately before each disposer. A prior disposer is arbitrary
      // code and can reattach a later command through a synchronous store call.
      const current = get().history;
      if (historyCommandsInFlight.has(command)
        || resourceReplayQuarantinedCommands.has(command)
        || (savedSelectionHistory.witness(command) && savedSelectionHistory.retainedCommands(savedSelectionRetentionSources()).has(command))
        || current.undoStack.includes(command)
        || current.redoStack.includes(command)) {
        continue;
      }
      try {
        tombstonedHistoryCommands.add(command);
        disposed.add(command);
        disposeHistoryCommands([command]);
      } catch (error) {
        // A retired-resource disposer can synchronously try Undo. The active
        // rollback/undo transaction has already made that a harmless no-op;
        // do not turn its rejected reentry into a false resource leak.
        if (!isRejectedNestedHistoryTransition(error)) {
          errors.push(error);
        }
      } finally {
        // A disposer is arbitrary code. If it reattaches its own command after
        // freeing its backing resource, remove that now-invalid timeline entry
        // before another user action can invoke it.
        const afterDispose = get().history;
        if (afterDispose.undoStack.includes(command) || afterDispose.redoStack.includes(command)) {
          const undoStack = afterDispose.undoStack.filter((entry) => entry !== command);
          const redoStack = afterDispose.redoStack.filter((entry) => entry !== command);
          const detachedHistory = {
            ...afterDispose,
            undoStack,
            redoStack,
            estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack),
          };
          try {
            set({ history: detachedHistory });
          } catch (error) {
            if (get().history !== detachedHistory) {
              errors.push(error);
            }
          }
        }
      }
    }

    // A later disposer can reattach an earlier command after that earlier
    // command's local post-dispose check. Sweep every command whose disposer
    // ran before returning so no freed closure remains reachable.
    if (disposed.size > 0) {
      const current = get().history;
      if (current.undoStack.some((command) => disposed.has(command))
        || current.redoStack.some((command) => disposed.has(command))) {
        const undoStack = current.undoStack.filter((command) => !disposed.has(command));
        const redoStack = current.redoStack.filter((command) => !disposed.has(command));
        const detachedHistory = {
          ...current,
          undoStack,
          redoStack,
          estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack),
        };
        try {
          set({ history: detachedHistory });
        } catch (error) {
          if (get().history !== detachedHistory) {
            errors.push(error);
          }
        }
      }
    }

    if (errors.length > 0) {
      throw new CleanupAggregateError(errors, 'Could not dispose every detached history resource.');
    }
  };

  const disposeRetiredHistoryAfterPublish = (plan: HistoryPushPlan): void => {
    assertDocumentTransitionAllowed();
    initiateHistorySpills(plan.spilledCommands);
    try {
      disposeCommandsThatRemainDetached(plan.retiredCommands);
    } catch {
      publishHistoryCleanupWarning();
    }
  };

  const settleHistoryCleanup = (plan: HistoryPushPlan, defer?: DocumentMutationOptions['deferHistoryCleanup']): void => {
    if (defer) defer(() => disposeRetiredHistoryAfterPublish(plan));
    else disposeRetiredHistoryAfterPublish(plan);
  };

  let pendingHistoryHydrationEpoch = 0;
  const latestHydrationRequestByCommand = new WeakMap<Command, number>();
  /** Returns whether this request is still the one that will resume: unsettled, unsuperseded, same timeline. */
  const scheduleSpilledReplayContinuation = (
    commands: readonly Command[],
    resume: (releaseUnreplayed: () => void) => void,
    onAborted?: (cause: 'superseded' | 'load-failed') => void,
  ): (() => boolean) => {
    const expectedDocument = get().document;
    const expectedHistory = get().history;
    const expectedReplacementEpoch = documentReplacementEpoch;
    const requestEpoch = ++pendingHistoryHydrationEpoch;
    let settled = false;
    const isCurrent = () => !settled
      && requestEpoch === pendingHistoryHydrationEpoch
      && documentReplacementEpoch === expectedReplacementEpoch
      && get().document === expectedDocument
      && get().history === expectedHistory;
    // A structural checkpoint is loaded only for the traversal that asked for it (it is never prefetched), so
    // one that ends up not replaying goes back to disk, unless a newer traversal is waiting on the same tiles.
    const checkpoints = commands.filter((command) => command.spill?.prefetch === false && command.spill.needsHydration());
    for (const command of checkpoints) latestHydrationRequestByCommand.set(command, requestEpoch);
    const releaseUnreplayed = () => {
      for (const command of checkpoints) {
        if (latestHydrationRequestByCommand.get(command) !== requestEpoch) continue;
        latestHydrationRequestByCommand.delete(command);
        if (historyCommandsInFlight.has(command) || command.spill?.needsHydration()) continue;
        void command.spill?.beginSpill();
      }
    };
    const abort = (cause: 'superseded' | 'load-failed') => {
      releaseUnreplayed();
      onAborted?.(cause);
    };

    void Promise.all(
      commands.map((command) => (command.spill?.needsHydration() ? command.spill.hydrate() : Promise.resolve(true))),
    ).then((outcomes) => outcomes.every(Boolean), () => false).then((isLoaded) => {
      settled = true;
      if (requestEpoch !== pendingHistoryHydrationEpoch) {
        abort('superseded');
        return;
      }
      const current = get();
      if (
        activeHistoryTransaction !== null
        || documentReplacementEpoch !== expectedReplacementEpoch
        || current.document !== expectedDocument
        || current.history !== expectedHistory
        || current.effectDraft !== null
        || current.opacityDraft !== null
        || activeMaskPropertiesDraft !== null
      ) {
        abort('superseded');
        return;
      }
      // Asked last, so that nobody reads about steps of a photo they have left or edited since.
      if (!isLoaded) {
        abort('load-failed');
        return;
      }
      resume(releaseUnreplayed);
    });
    return isCurrent;
  };

  const historyReplayQueue = createHistoryReplayQueue({
    getHistory: () => get().history,
    step: (direction, request) => { get()[direction](request); },
    jumpToHistory: (entryIndex, whenLoaded) => get().jumpToHistory(entryIndex, whenLoaded),
    scheduleSpilledReplayContinuation,
    tellStepsUnread,
  });

  const historyContainsFollowUp = (
    current: HistoryState,
    before: HistoryState,
    documentReplacementEpochBefore: number,
  ): boolean => {
    // Document-tab replacement owns a fresh timeline. A new command from that
    // replacement must never be mistaken for a follow-up to this command.
    if (documentReplacementEpoch !== documentReplacementEpochBefore) {
      return false;
    }
    const priorCommands = new Set<Command>([...before.undoStack, ...before.redoStack]);
    return [...current.undoStack, ...current.redoStack].some((command) => !priorCommands.has(command));
  };

  const sanitizeTombstonedHistory = (): void => {
    const history = get().history;
    const undoStack = history.undoStack.filter((command) => !tombstonedHistoryCommands.has(command));
    const redoStack = history.redoStack.filter((command) => !tombstonedHistoryCommands.has(command));
    if (undoStack.length === history.undoStack.length && redoStack.length === history.redoStack.length) {
      return;
    }
    set({
      history: {
        ...history,
        undoStack,
        redoStack,
        estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack),
      },
    });
  };

  // Selection history (docs/adr/0258-draft-8-bit-selection-masks-in-undo-history.md). The command holds its endpoints through shared
  // `SelectionHistoryEndpoint`s rather than the Documents. When a document a selection command produced becomes the
  // Undo endpoint of the next one, it has left the live document for good, so its mask is compacted to an 8-bit
  // snapshot (one encode, here, before billing) and the Float32 is released from both commands. A document any other
  // command produced is held as is: that command keeps its Float32 alive anyway. The closures below reference only
  // the endpoints, never `before`/`after`, so the compacted Float32 is unreachable from history.
  const selectionHistoryCommand = (label: string, before: Document, after: Document): Command => {
    const beforeEndpoint = existingSelectionHistoryEndpoint(before);
    if (beforeEndpoint && !beforeEndpoint.compacted) beforeEndpoint.compact();
    const afterEndpoint = selectionHistoryEndpoint(after);
    const command = selectionEndpointCommand(label, beforeEndpoint ? () => beforeEndpoint.resolve() : constantDocument(before),
      afterEndpoint);
    registerSelectionCommandEndpoints(command, { before: beforeEndpoint, after: afterEndpoint });
    return command;
  };
  // A Selection that stopped being the live one (ADR 0258 draft, "Older selections deeper in history"). Every History
  // document still holding it as a plain property (a paint or adjustment step after the selection, reached through a
  // witness or the documents recorded for a closure-only command) is parked in place on one 8-bit snapshot, so the
  // same Document objects stay in History and Undo returns them; their selection reads the original while anything
  // else holds it, otherwise one shared decoded copy. One encode per Selection: an endpoint a selection command made
  // for one of these documents is compacted and its bytes reused, and a decoded copy re-parks on its known snapshot.
  // `encode` is false on Undo/Redo, which only re-park on a known snapshot. Direct Float32 billing descriptors
  // (History and `extraCommands`, the command about to be pushed) are re-billed to the snapshot.
  const parkRetiredHistorySelection = (
    retired: Selection | null | undefined,
    history: HistoryState,
    encode: boolean,
    extraCommands: readonly Command[] = [],
  ): void => {
    if (!historySelectionCompactionEnabled || !retired) return;
    const live = get().document;
    // A live document still parked (between publication and the unparking subscriber) is left alone.
    const liveSelection = live ? ownSelectionValue(live) : null;
    if (liveSelection === undefined || liveSelection === retired) return;
    const rollback = activeDocumentTransition?.rollbackSession.document;
    const searched = extraCommands.length ? { ...history, undoStack: [...history.undoStack, ...extraCommands] } : history;
    const sharing = historyDocumentsSharingSelection(searched, retired).filter((document) => document !== live);
    // A History document that may not be parked (the transition rollback, or one an isolation owns) keeps the Float32
    // alive, so nothing is released: leave every document and billing descriptor as main holds them.
    if (sharing.length === 0 || sharing.some((document) => document === rollback
      || activeDocumentIsolation?.ownedDocuments.has(document))) return;
    let snapshot = historySnapshotsBySelection.get(retired) ?? null;
    if (!snapshot) {
      const endpoint = sharing.map(existingSelectionHistoryEndpoint)
        .find((existing): existing is SelectionHistoryEndpoint => existing !== null) ?? null;
      if (endpoint && !endpoint.compacted && encode && endpoint.compact()) historySelectionCompactionCounters.encodes += 1;
      const retained = endpoint?.compacted ? endpoint.retainedBuffer() : null;
      const storage = endpoint?.snapshotStorage ?? null;
      if (retained && retained.byteLength === selectionMask8ExpectedLength({ width: retired.width, height: retired.height, storage })) {
        snapshot = {
          width: retired.width,
          height: retired.height,
          bounds: retired.bounds ? { ...retired.bounds } : null,
          feather: retired.feather,
          blockSummary: getSelectionBlockSummary(retired),
          ...(storage ? { storage: { ...storage } } : {}),
          bytes: new Uint8Array(retained.buffer),
        };
      } else if (encode) {
        snapshot = encodeSelectionMask8(retired);
        historySelectionCompactionCounters.encodes += 1;
      }
      if (!snapshot) return;
      historySnapshotsBySelection.set(retired, snapshot);
    }
    const replacement = { buffer: snapshot.bytes.buffer, byteLength: snapshot.bytes.buffer.byteLength };
    const floatBuffer = retired.data.buffer;
    let everyDocumentParked = true;
    for (const document of sharing) {
      if (!parkDocumentSelection(document, snapshot)) {
        // Already parked on this snapshot is fine; any other refusal leaves that document's Float32 in History.
        if (historyParkedSnapshots.get(document) !== snapshot) everyDocumentParked = false;
        continue;
      }
      historyParkedSnapshots.set(document, snapshot);
      historySelectionCompactionCounters.parkedDocuments += 1;
    }
    // Re-bill to the snapshot only when History no longer holds the Float32 through any document.
    if (!everyDocumentParked) return;
    const estimateBefore = estimateRetainedMemory(history.undoStack, history.redoStack);
    for (const command of [...history.undoStack, ...history.redoStack, ...extraCommands]) {
      const buffers = command.retainedSelectionBuffers;
      if (!buffers?.some((descriptor) => descriptor.buffer === floatBuffer) || Object.isFrozen(command)) continue;
      command.retainedSelectionBuffers = buffers.map((descriptor) => (descriptor.buffer === floatBuffer ? replacement : descriptor));
    }
    // Correct the cached total in place, as tab parking does (the history object keeps its identity).
    const released = estimateBefore - estimateRetainedMemory(history.undoStack, history.redoStack);
    if (released > 0 && Number.isSafeInteger(history.estimatedMemoryBytes) && !Object.isFrozen(history)) {
      history.estimatedMemoryBytes = Math.max(0, history.estimatedMemoryBytes - released);
    }
  };
  /** Parks the selection `before` held when `after` (now live) holds another one. Memory only: never throws. */
  const retireReplacedSelection = (
    before: Document | null,
    after: Document | null,
    encode: boolean,
    extraCommands: readonly Command[] = [],
  ): void => {
    if (!before || !after || get().document !== after) return;
    const retired = ownSelectionValue(before);
    if (!retired || retired === ownSelectionValue(after)) return;
    try {
      parkRetiredHistorySelection(retired, get().history, encode, extraCommands);
    } catch {
      // A refused park or a failed encode leaves History exactly as main holds it (Float32), which is still correct.
    }
  };
  const constantDocument = (document: Document) => () => document;
  const selectionEndpointCommand = (
    label: string,
    resolveBefore: () => Document,
    afterEndpoint: SelectionHistoryEndpoint,
  ): Command => ({
    label,
    do: () => setDocumentFromCommand(afterEndpoint.resolve()),
    undo: () => setDocumentFromCommand(resolveBefore()),
  });

  const executeCommand = (command: Command, options?: DocumentMutationOptions) => {
    assertHistoryTransactionIdle();
    settleRasterEditsBeforeHistoryMoves(options?.isolationToken !== undefined);
    retireActiveMaskPropertiesDraftToBefore();
    assertDocumentMutationAllowed(options?.isolationToken);
    const contextualCommand = commandWithFreshCanvasLifecycle(command, options).command;
    const nativeWitness = completedDocumentCommandWitnesses.get(command);
    if (nativeWitness) completedDocumentCommandWitnesses.set(contextualCommand, nativeWitness);
    const gestureUndoDocument = gestureUndoDocuments.get(command);
    if (gestureUndoDocument) gestureUndoDocuments.set(contextualCommand, gestureUndoDocument);
    const resourceHooks = coalescedResourceHooks.get(command);
    if (resourceHooks) coalescedResourceHooks.set(contextualCommand, resourceHooks);
    inheritSelectionCommandEndpoints(command, contextualCommand);
    const source = get();
    const publicationAttempt: CommandDocumentPublicationAttempt = {
      command: contextualCommand,
      sourceDocument: source.document,
      sourceHistory: source.history,
      publishedDocument: null,
      phase: 'executing',
    };
    try {
      activeHistoryTransaction = contextualCommand;
      activeCommandDocumentPublication = publicationAttempt;
      try {
        contextualCommand.do();
      } catch (error) {
        // A command publisher records only the exact object it installed.
        // Recover solely from the post-publication subscriber-throw shape:
        // no later document or history mutation may have intervened. In
        // particular, do not convert a resource/preflight failure, a nested
        // command attempt, or a direct state substitution into a history entry.
        const publishedDocument = publicationAttempt.publishedDocument;
        const publishedExactlyOnce = publishedDocument !== null
          && publishedDocument !== publicationAttempt.sourceDocument
          && get().document === publishedDocument
          && get().history === publicationAttempt.sourceHistory;
        if (!publishedExactlyOnce) {
          tellGraphicsMemoryRefusal(error, 'edit');
          throw error;
        }
        publicationAttempt.phase = 'recovering-from-notification';
      }
      billRetainedSelectionMask(contextualCommand, publicationAttempt.sourceDocument, publicationAttempt.publishedDocument);
      recordHistoryCommandDocuments(contextualCommand, publicationAttempt.sourceDocument, publicationAttempt.publishedDocument);
      noteStepDocuments(contextualCommand, gestureUndoDocument ?? publicationAttempt.sourceDocument, publicationAttempt.publishedDocument);
      retireReplacedSelection(publicationAttempt.sourceDocument, publicationAttempt.publishedDocument, true, [contextualCommand]);
      const warningRef: { warning: HistoryMemoryWarning | null } = { warning: null };
      const planRef: { value: HistoryPushPlan | null } = { value: null };
      try {
        set((state) => {
          const plan = planPushCommand(state.history, contextualCommand);
          cleanHistory.push(state.history, plan.history, contextualCommand);
          groupFolds.record(state.history, contextualCommand);
          recordMaskWrites(contextualCommand, publicationAttempt.sourceDocument, state.document, state.resourceBridge, options?.maskOrigin);
          layerVisibility.record(state.history, contextualCommand, publicationAttempt.sourceDocument, state.document);
          planRef.value = plan;
          if (plan.trimSignal) {
            buildHistoryTrimSignalHandler(warningRef)(plan.trimSignal);
          }
          return {
            history: plan.history,
            historyThumbnailCaptureTarget: historyThumbnailTarget(state.document, plan.history, contextualCommand),
            historyMemoryWarning: warningRef.warning ?? state.historyMemoryWarning,
            dirty: state.document !== null,
          };
        });
      } catch (error) {
        const published = get();
        const plan = planRef.value;
        const commandRemainsReachable = plan !== null
          && (published.history.undoStack.includes(contextualCommand) || published.history.redoStack.includes(contextualCommand));
        if (!commandRemainsReachable) {
          throw error;
        }
      }
      if (planRef.value) {
        const published = get();
        const publishedDocument = publicationAttempt.publishedDocument;
        if (publishedDocument
          && published.document === publishedDocument
          && (published.history.undoStack.includes(contextualCommand) || published.history.redoStack.includes(contextualCommand))) {
          // Associate the exact published object before retired-resource
          // cleanup. A cleanup subscriber must not be able to make a copied or
          // substituted document inherit this command's witness.
          publishedCommandsByDocument.set(publishedDocument, contextualCommand);
        }
        publicationAttempt.phase = 'history-published';
        disposeRetiredHistoryAfterPublish(planRef.value);
      }
    } finally {
      activeCommandDocumentPublication = null;
      activeHistoryTransaction = null;
    }
  };

  const pushCompletedCommand = (
    command: Command,
    options?: DocumentMutationOptions,
    completedDocument?: Document,
    expectedPredecessor?: Document,
    completedSelectedLayerIds?: readonly string[],
    completedEffectDraft?: ActiveEffectDraft,
    savedSelectionMetadata?: SavedSelectionMetadataPublication,
    completedOpacityDraft?: ActiveLayerOpacityDraft,
    completedMaskDraft?: ActiveMaskPropertiesDraft,
    movedSavedSelections?: MovedSavedSelections | null,
  ): DocumentCommitWitness | null => {
    assertHistoryTransactionIdle();
    // Committing a drag must not land that same drag again from the flush.
    if (completedMaskDraft) settleReleasedStroke();
    else flushPendingRasterCommit();
    if (!completedMaskDraft) retireActiveMaskPropertiesDraftToBefore();
    assertDocumentMutationAllowed(options?.isolationToken);
    if (options?.deferHistoryCleanup && !isActiveIsolationToken(options.isolationToken)) {
      throw new Error('Only an isolated document can defer History cleanup.');
    }
    if (savedSelectionMetadata) assertSavedSelectionMetadataAllowed();
    const contextual = commandWithFreshCanvasLifecycle(command, options);
    if (savedSelectionMetadata && contextual.command !== command) {
      throw new Error('Saved-selection metadata commands cannot change command identity.');
    }
    // The fresh-canvas wrapper is the command ultimately published in history.
    // Preserve exact immutable lineage metadata on it; otherwise an
    // authoritative successor cannot be distinguished from a same-id clone by
    // consumers such as the opened-file save binding.
    const completedDocumentWitness = completedDocumentCommandWitnesses.get(command);
    if (completedDocumentWitness) completedDocumentCommandWitnesses.set(contextual.command, completedDocumentWitness);
    const gestureUndoDocument = gestureUndoDocuments.get(command);
    if (gestureUndoDocument) gestureUndoDocuments.set(contextual.command, gestureUndoDocument);
    const resourceHooks = coalescedResourceHooks.get(command);
    if (resourceHooks) coalescedResourceHooks.set(contextual.command, resourceHooks);
    const completedResourceWitness = completedResourceCommandWitnesses.get(command);
    if (completedResourceWitness) completedResourceCommandWitnesses.set(contextual.command, completedResourceWitness);
    // `bumpRevision` below only replaces the wrapper object, so the selection
    // identity the estimator compares is already decided here — and computing
    // it outside the updater keeps that updater free of side effects.
    billRetainedSelectionMask(contextual.command, completedEffectDraft?.before ?? completedOpacityDraft?.before ?? completedMaskDraft?.before ?? get().document, completedDocument ?? get().document);
    recordHistoryCommandDocuments(contextual.command, completedEffectDraft?.before ?? completedOpacityDraft?.before ?? completedMaskDraft?.before ?? get().document,
      completedDocument);
    const warningRef: { warning: HistoryMemoryWarning | null } = { warning: null };
    const witnessRef: { value: DocumentCommitWitness | null } = { value: null };
    const planRef: { value: HistoryPushPlan | null } = { value: null };
    const publishedDocumentRef: { value: Document | null } = { value: null };
    const effectPublicationRef: { witness: ReturnType<typeof effectDraftWitness> | null } = { witness: null };
    const opacityPublicationRef: { witness: ReturnType<typeof layerOpacityWitness> | null } | null = completedOpacityDraft ? { witness: null } : null;
    const maskPublicationRef: { witness: ReturnType<typeof layerOpacityWitness> | null } | null = completedMaskDraft ? { witness: null } : null;
    let predecessorMismatch = false;

    activeHistoryTransaction = contextual.command;
    const previousRetiringEffectDraft = retiringEffectDraft;
    if (completedEffectDraft) retiringEffectDraft = completedEffectDraft;
    const previousRetiringOpacityDraft = retiringLayerOpacityDraft;
    if (completedOpacityDraft) retiringLayerOpacityDraft = completedOpacityDraft;
    const previousRetiringMaskDraft = retiringMaskPropertiesDraft;
    if (completedMaskDraft) retiringMaskPropertiesDraft = completedMaskDraft;
    try {
      try {
        set((state) => {
        // The completed command was planned from this exact model object. A
        // same-id/revision replacement is still a different editor state and
        // must never be overwritten by an old undoable command.
        if ((expectedPredecessor !== undefined && state.document !== expectedPredecessor)
          || (completedEffectDraft && (state.effectDraft !== completedEffectDraft || !ownsEffectDraft(completedEffectDraft, state)))
          || (completedOpacityDraft && (state.opacityDraft !== completedOpacityDraft || !ownsLayerOpacityDraft(completedOpacityDraft, state)))
          || (completedMaskDraft && (activeMaskPropertiesDraft !== completedMaskDraft || !ownsLayerOpacityDraft(completedMaskDraft.witness, state) || state.opacityDraft !== null))
          || (savedSelectionMetadata && ((state.savedSelections[savedSelectionMetadata.documentId] ?? EMPTY_SAVED_SELECTIONS) !== savedSelectionMetadata.before
            || (savedSelectionMetadata.request && !savedSelectionRequestIsCurrent(savedSelectionMetadata.request, state))))) {
          predecessorMismatch = true;
          return state;
        }
        let savedSelections: Record<string, SavedSelection[]> | null = null;
        if (savedSelectionMetadata) {
          assertSavedSelectionMetadataAllowed();
          savedSelections = savedSelectionHistory.plan(state.savedSelections, savedSelectionMetadata.documentId,
            savedSelectionMetadata.after, savedSelectionRetentionSources(), contextual.command);
          if (!savedSelections) throw new Error(SAVED_SELECTION_METADATA_COPY.capacity);
        }
        const completed = completedDocument ?? state.document;
        const document = completedEffectDraft || completedOpacityDraft || completedMaskDraft || savedSelectionMetadata ? completed : completed ? bumpRevision(completed) : completed;
        const requestedSelection = completedSelectedLayerIds
          ?? (document?.activeLayerId === state.document?.activeLayerId
            ? state.selectedLayerIds
            : document?.activeLayerId ? [document.activeLayerId] : []);
        const layerMutationState = document
          ? setDocumentForLayerMutation(document, state, requestedSelection)
          : null;
        publishedDocumentRef.value = document;

        recordIsolationDocument(state, options?.isolationToken, document);

        if (document) {
          // This must be constructed in the updater. Zustand subscribers run
          // synchronously after set(), so reading get().document afterwards can
          // observe a re-entrant N+1 mutation rather than this commit's N.
          witnessRef.value = Object.freeze({ documentId: document.id, revision: document.revision });
          commandsByDocumentCommitWitness.set(witnessRef.value, new WeakRef(contextual.command));
        }

        const nextState = {
          ...(savedSelections ? { savedSelections } : savedSelectionMovePatch(state, movedSavedSelections, 'redo')),
          ...(completedEffectDraft ? { effectDraft: null } : {}),
          ...(completedOpacityDraft ? { opacityDraft: null } : {}),
          ...(completedDocumentWitness?.refitViewport && document ? fitViewportForDocument(document, state) : {}),
          document,
          activeLayerId: layerMutationState?.activeLayerId ?? null,
          selectedLayerIds: layerMutationState?.selectedLayerIds ?? [],
          activeEditTarget: layerMutationState?.activeEditTarget ?? null,
          compareEffectsEnabled: layerMutationState?.compareEffectsEnabled ?? false,
          compareEffectsPeek: layerMutationState?.compareEffectsPeek ?? false,
          effectSoloTarget: layerMutationState?.effectSoloTarget ?? null,
          selectedEffectId: layerMutationState?.selectedEffectId ?? null,
          documentStartContext: contextual.consumesFreshCanvas ? null : state.documentStartContext,
          history: (() => {
            const plan = planPushCommand(state.history, contextual.command);
            cleanHistory.push(state.history, plan.history, contextual.command);
            groupFolds.record(state.history, contextual.command);
            recordMaskWrites(contextual.command, completedMaskDraft?.before ?? state.document, document, state.resourceBridge, options?.maskOrigin);
            layerVisibility.record(state.history, contextual.command, state.document, document);
            if (savedSelectionMetadata?.kind === 'revert') cleanHistory.landOnSaved(plan.history, contextual.command, document);
            planRef.value = plan;
            if (plan.trimSignal) {
              buildHistoryTrimSignalHandler(warningRef)(plan.trimSignal);
            }
            return plan.history;
          })(),
          historyThumbnailCaptureTarget: options?.deferHistoryCleanup ? state.historyThumbnailCaptureTarget : planRef.value
            ? historyThumbnailTarget(document, planRef.value.history, contextual.command)
            : null,
          historyMemoryWarning: options?.deferHistoryCleanup ? state.historyMemoryWarning : warningRef.warning ?? state.historyMemoryWarning,
          pendingInitialFit: false,
          dirty: document !== null && savedSelectionMetadata?.kind !== 'revert',
        };
        if (completedEffectDraft && document) effectPublicationRef.witness = effectDraftWitness({ ...state, ...nextState });
        if (opacityPublicationRef && document) opacityPublicationRef.witness = layerOpacityWitness({ ...state, ...nextState });
        if (maskPublicationRef && document) maskPublicationRef.witness = layerOpacityWitness({ ...state, ...nextState });
        // This is the last fallible-publication preparation step. Record the
        // actual first postimage only after every plan/ownership calculation
        // above has completed, immediately before Zustand applies `nextState`.
        if (completedDocumentWitness && completedDocumentWitness.initialPublishedAfter === null) {
          completedDocumentWitness.initialPublishedAfter = document;
          if (document) linkDocumentHistoryCheckpoint(completedDocumentWitness.after, document);
        }
        if (completedResourceWitness && completedResourceWitness.initialPublishedAfter === null) {
          completedResourceWitness.initialPublishedAfter = document;
        }
        if (document) linkPublishedDocuments(contextual.command, document);
        if (completedMaskDraft) activeMaskPropertiesDraft = null;
        return nextState;
        });
        if (predecessorMismatch) return null;
        recordHistoryCommandDocuments(contextual.command, publishedDocumentRef.value);
      } catch (error) {
        const published = get();
        const plan = planRef.value;
        const commandRemainsReachable = plan !== null
          && (published.history.undoStack.includes(contextual.command) || published.history.redoStack.includes(contextual.command));
        const metadataPublished = !savedSelectionMetadata || (plan !== null
          && published.document === publishedDocumentRef.value && published.history === plan.history
          && (published.savedSelections[savedSelectionMetadata.documentId] ?? EMPTY_SAVED_SELECTIONS) === savedSelectionMetadata.after);

      // Zustand applies the next state before synchronously notifying
      // subscribers. A subscriber may also publish a follow-up command before
      // it throws, so current-state equality with the outer plan is too strict:
      // the exact outer command remaining anywhere in the live timeline proves
      // history ownership. Its plan's retired commands are already detached and
      // must still be released below; the exact-document resolver intentionally
      // remains unset unless the outer document is still current.
        if (commandRemainsReachable && !metadataPublished && plan) settleHistoryCleanup(plan, options?.deferHistoryCleanup);
        if (!commandRemainsReachable || !metadataPublished) {
          throw error;
        }
      }

      if (planRef.value) {
        const plan = planRef.value;
        const published = get();
        if (published.document === publishedDocumentRef.value
          && published.history === plan.history
          && published.history.undoStack[published.history.undoStack.length - 1] === contextual.command
          && publishedDocumentRef.value
          && (!savedSelectionMetadata || (published.savedSelections[savedSelectionMetadata.documentId] ?? EMPTY_SAVED_SELECTIONS) === savedSelectionMetadata.after)) {
          publishedCommandsByDocument.set(publishedDocumentRef.value, contextual.command);
        }
        if (completedEffectDraft && effectPublicationRef.witness
          && published.effectDraft?.token !== completedEffectDraft.token
          && (published.history.undoStack.includes(contextual.command) || published.history.redoStack.includes(contextual.command))) {
          effectCommitReceipts.set(completedEffectDraft.token, {
            command: new WeakRef(contextual.command), witness: effectPublicationRef.witness,
          });
          settledEffectTokens.add(completedEffectDraft.token);
        }
        if (completedOpacityDraft && opacityPublicationRef?.witness
          && published.opacityDraft?.token !== completedOpacityDraft.token
          && (published.history.undoStack.includes(contextual.command) || published.history.redoStack.includes(contextual.command))) {
          opacityCommitReceipts.set(completedOpacityDraft.token, {
            command: new WeakRef(contextual.command), witness: opacityPublicationRef.witness,
          });
          settledOpacityTokens.add(completedOpacityDraft.token);
        }
        if (completedMaskDraft && maskPublicationRef?.witness
          && activeMaskPropertiesDraft?.token !== completedMaskDraft.token
          && (published.history.undoStack.includes(contextual.command) || published.history.redoStack.includes(contextual.command))) {
          maskDraftCommitReceipts.set(completedMaskDraft.token, {
            command: new WeakRef(contextual.command), witness: maskPublicationRef.witness,
          });
          settledMaskDraftTokens.add(completedMaskDraft.token);
        }
        settleHistoryCleanup(plan, options?.deferHistoryCleanup);
        options?.deferHistoryCleanup?.(() => {
          if (get().history !== plan.history || get().document !== publishedDocumentRef.value) return;
          set(state => ({
            historyThumbnailCaptureTarget: historyThumbnailTarget(state.document, plan.history, contextual.command),
            historyMemoryWarning: warningRef.warning ?? state.historyMemoryWarning,
          }));
        });
        if (savedSelectionMetadata) {
          const current = get();
          if (current.document !== publishedDocumentRef.value || current.history !== plan.history
            || current.history.undoStack[current.history.undoStack.length - 1] !== contextual.command
            || (current.savedSelections[savedSelectionMetadata.documentId] ?? EMPTY_SAVED_SELECTIONS) !== savedSelectionMetadata.after
            || !savedSelectionHistory.witness(contextual.command)) {
            throw new Error(SAVED_SELECTION_METADATA_COPY.unconfirmed);
          }
        }
      }

      return witnessRef.value;
    } finally {
      retiringEffectDraft = previousRetiringEffectDraft;
      retiringLayerOpacityDraft = previousRetiringOpacityDraft;
      retiringMaskPropertiesDraft = previousRetiringMaskDraft;
      activeHistoryTransaction = null;
    }
  };

  const replaySavedSelectionMetadata = (
    command: Command,
    direction: 'redo' | 'undo',
    targetSelectedLayerIds?: readonly string[],
  ): void => {
    const witness = savedSelectionHistory.witness(command);
    const nativeWitness = completedDocumentCommandWitnesses.get(command);
    if (!witness?.before || !witness.after || !nativeWitness) {
      throw new Error('Saved-selection History no longer retains its exact metadata.');
    }
    const expectedEntries = direction === 'undo' ? witness.after : witness.before;
    const targetEntries = direction === 'undo' ? witness.before : witness.after;
    const target = direction === 'undo' ? nativeWitness.before : nativeWitness.after;
    const sourceHistory = get().history;
    const assertReplayOwner = (): void => {
      assertSavedSelectionMetadataAllowed();
      const state = get();
      const replay = activeHistoryReplay;
      const expectedDocument = direction === 'undo'
        ? documentMatchesHistoryCheckpoint(state.document, nativeWitness.after)
          || documentMatchesHistoryCheckpoint(state.document, nativeWitness.initialPublishedAfter)
        : documentMatchesHistoryCheckpoint(state.document, nativeWitness.before);
      const cursor = direction === 'undo' ? state.history.undoStack : state.history.redoStack;
      if (activeHistoryTransaction !== command || replay?.command !== command || replay.direction !== direction
        || replay.sourceHistory !== sourceHistory || replay.phase !== 'replaying' || state.history !== sourceHistory
        || cursor[cursor.length - 1] !== command || !expectedDocument
        || savedSelectionHistory.witness(command) !== witness || completedDocumentCommandWitnesses.get(command) !== nativeWitness
        || (state.savedSelections[witness.documentId] ?? EMPTY_SAVED_SELECTIONS) !== expectedEntries) {
        throw new Error('Saved-selection History lost its exact replay boundary.');
      }
    };
    assertReplayOwner();
    nativeWitness.resourceReplayPublication = null;
    let prepared = false;
    let publicationError: unknown = null;
    try {
      set((state) => {
        assertReplayOwner();
        const savedSelections = savedSelectionHistory.plan(state.savedSelections, witness.documentId,
          targetEntries, savedSelectionRetentionSources(), command, false);
        if (!savedSelections) throw new Error(SAVED_SELECTION_METADATA_COPY.capacity);
        const patch = {
          ...setDocumentForLayerMutation(target, state, targetSelectedLayerIds),
          ...(nativeWitness.refitViewport && (state.viewportFollowsCanvas || state.pendingInitialFit)
            ? fitViewportForDocument(target, state) : {}),
          savedSelections, dirty: true,
        };
        prepared = true;
        return patch;
      });
    } catch (error) { publicationError = error; }
    if (!prepared) {
      if (publicationError !== null) throw publicationError;
      throw new Error('Saved-selection History did not prepare its metadata publication.');
    }
    const verify = (): void => {
      const state = get();
      if (activeHistoryTransaction !== command || activeHistoryReplay?.command !== command
        || activeHistoryReplay.direction !== direction || savedSelectionHistory.witness(command) !== witness
        || completedDocumentCommandWitnesses.get(command) !== nativeWitness || state.document !== target
        || (state.savedSelections[witness.documentId] ?? EMPTY_SAVED_SELECTIONS) !== targetEntries
        || activeDocumentIsolation !== null) throw new Error('Saved-selection History lost its published metadata tuple.');
    };
    try {
      verify();
      if (get().history !== sourceHistory || activeHistoryReplay?.phase !== 'replaying') {
        throw new Error('Saved-selection History lost its source cursor during metadata publication.');
      }
    } catch (error) {
      throw new CleanupAggregateError([
        ...(publicationError !== null ? [publicationError] : []), error,
        ...quarantineCompletedDocumentResourceReplay(witness.documentId, sourceHistory),
      ], 'Saved-selection replay publication could not be confirmed.');
    }
    nativeWitness.resourceReplayPublication = { direction, target, verify };
    if (activeHistoryReplay) activeHistoryReplay.phase = 'model-verified';
    if (publicationError !== null) throw publicationError;
  };

  const releaseDocumentSwapCommand = (command: Command): void => {
    savedSelectionHistory.dispose(command);
    const native = completedDocumentCommandWitnesses.get(command);
    if (native) for (const published of [native.before, native.after, native.initialPublishedAfter]) {
      if (published && publishedCommandsByDocument.get(published) === command) publishedCommandsByDocument.delete(published);
    }
    completedDocumentCommandWitnesses.delete(command);
    command.retainedSelectionBuffers = undefined;
  };

  const commitSavedSelectionMetadata = (
    document: Document,
    beforeEntries: SavedSelection[],
    afterEntries: SavedSelection[],
    kind: SavedSelectionMetadataKind,
    request?: SavedSelectionDialogRequest,
  ): SavedSelectionMetadataResult => {
    const admission = admitSavedSelectionMetadata(document, beforeEntries, kind, request);
    if (admission !== 'admitted') return admission;
    const command: Command = {
      label: savedSelectionCommandLabel(kind), icon: 'selection',
      do: () => replaySavedSelectionMetadata(command, 'redo'),
      undo: () => replaySavedSelectionMetadata(command, 'undo'),
      dispose: () => releaseDocumentSwapCommand(command),
    };
    savedSelectionHistory.register(command, document.id, beforeEntries, afterEntries);
    if (!savedSelectionHistory.plan(get().savedSelections, document.id, afterEntries, savedSelectionRetentionSources(), command)) {
      command.dispose?.();
      return 'too-large';
    }
    const after = bumpRevision(document);
    completedDocumentCommandWitnesses.set(command, {
      before: document, after, initialPublishedAfter: null, resourceReplayPublication: null,
    });
    try {
      const published = pushCompletedCommand(command, undefined, after, document, undefined, undefined, {
        documentId: document.id, before: beforeEntries, after: afterEntries, kind, request,
      });
      if (published) return 'committed';
      command.dispose?.();
      return 'stale';
    } catch (error) {
      const state = get();
      const native = completedDocumentCommandWitnesses.get(command);
      if (native?.initialPublishedAfter) {
        resourceReplayQuarantinedCommands.add(command);
        quarantineCompletedDocumentResourceReplay(document.id, state.history);
        return 'unconfirmed';
      }
      const retained = savedSelectionHistory.retainedCommands(savedSelectionRetentionSources()).has(command);
      if (!retained) command.dispose?.();
      if (state.document === document && (state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS) === beforeEntries
        && error instanceof Error && error.message === SAVED_SELECTION_METADATA_COPY.capacity) return 'too-large';
      return 'unconfirmed';
    }
  };

  /**
   * File ▸ Revert to Saved: the whole document and its stored selections change places with the reloaded saved copy,
   * as one entry on the existing timeline. Never route this through `setDocument`, which starts a new timeline and so
   * would destroy the work Undo has to bring back. `after` arrives with its own layer ids and textures, and every
   * texture of `before` stays resident until this entry leaves the bottom of History.
   */
  const commitDocumentRevert: EditorState['commitDocumentRevert'] = (before, reloaded, resources) => {
    const beforeEntries = get().savedSelections[before.id] ?? EMPTY_SAVED_SELECTIONS;
    const afterEntries = resources.savedSelections === undefined ? beforeEntries
      : resources.savedSelections.length > 0 ? [...resources.savedSelections] : EMPTY_SAVED_SELECTIONS;
    const admissionRefused = (): boolean => {
      if (get().document !== before) return true;
      try { assertHistoryTransactionIdle(); assertSavedSelectionMetadataAllowed(); return false; } catch { return true; }
    };
    if (reloaded.id !== before.id || admissionRefused()) return { status: 'stale' };
    // A settled stroke is a new document, so the caller's `before` would no longer be what is on the canvas.
    flushPendingRasterCommit();
    if (admissionRefused()) return { status: 'stale' };
    const after: Document = { ...reloaded, revision: bumpRevision(before).revision };
    const beforeSelectedLayerIds = [...get().selectedLayerIds];
    let applied = true;
    const command: Command = {
      label: 'Revert to Saved', icon: 'file', memoryBytes: resources.memoryBytes, structuralSnapshot: true,
      do: () => { replaySavedSelectionMetadata(command, 'redo'); applied = true; },
      undo: () => { replaySavedSelectionMetadata(command, 'undo', beforeSelectedLayerIds); applied = false; },
      dispose: () => {
        releaseDocumentSwapCommand(command);
        // Applied, the reloaded layers belong to the photo and to every later step; undone, nothing else can reach them.
        if (!applied) resources.disposeReloaded();
      },
    };
    savedSelectionHistory.register(command, before.id, beforeEntries, afterEntries);
    // The step is billed only up to the room left, so its layers never push the earlier steps out of History. What it
    // cannot shed, its selections, may still not fit: then it refuses here, before anything changes.
    command.retainedSelectionBuffers = documentPairRetainedBuffers(before, after);
    const { undoStack, maxMemoryBytes } = get().history;
    const stackBytes = (memoryBytes: number, spilled?: ReadonlySet<Command>) =>
      estimateRetainedMemory([...undoStack, { ...command, memoryBytes }], [], spilled);
    const spillable = new Set(undoStack.filter((step) => step.spill?.canSpill()));
    command.memoryBytes = Math.max(0, Math.min(resources.memoryBytes, maxMemoryBytes - stackBytes(0)));
    if (undoStack.length > 0 && stackBytes(0, spillable) > maxMemoryBytes) {
      releaseDocumentSwapCommand(command);
      return { status: 'too-large' };
    }
    if (!savedSelectionHistory.plan(get().savedSelections, before.id, afterEntries, savedSelectionRetentionSources(), command)) {
      releaseDocumentSwapCommand(command);
      return { status: 'too-large' };
    }
    completedDocumentCommandWitnesses.set(command, {
      before, after, initialPublishedAfter: null, resourceReplayPublication: null,
      refitViewport: before.width !== after.width || before.height !== after.height,
    });
    try {
      const witness = pushCompletedCommand(command, undefined, after, before, undefined, undefined, {
        documentId: before.id, before: beforeEntries, after: afterEntries, kind: 'revert',
      });
      if (!witness) {
        releaseDocumentSwapCommand(command);
        return { status: 'stale' };
      }
      registerCommandBottomEvictionResources(command, before.layers.map((layer) => layer.id), (layerId) => {
        if (!get().document?.layers.some((layer) => layer.id === layerId)) resources.disposeBeforeLayer(layerId);
      });
      return { status: 'committed', witness };
    } catch {
      const native = completedDocumentCommandWitnesses.get(command);
      if (native?.initialPublishedAfter) {
        resourceReplayQuarantinedCommands.add(command);
        quarantineCompletedDocumentResourceReplay(before.id, get().history);
        return { status: 'unconfirmed' };
      }
      releaseDocumentSwapCommand(command);
      return { status: 'stale' };
    }
  };

  const previewOwnedEffect = (
    token: EffectDraftToken,
    kind: EffectDraftKind,
    update: (document: Document, draft: ActiveEffectDraft) => Document,
  ): EffectDraftResult => {
    try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
    const draft = currentOwnedEffectDraft(token);
    if (!draft) return effectDraftRefusal(token);
    if (draft.kind !== kind) return { status: 'refused' };
    let publishedDraft: ActiveEffectDraft | null = null;
    try {
      set((state) => {
        if (state.effectDraft !== draft || !ownsEffectDraft(draft, state)) return state;
        const document = withTransientRevision(update(state.document!, draft));
        const mutation = setDocumentForLayerMutation(document, state);
        const next = { ...state, ...mutation };
        publishedDraft = { ...draft, ...effectDraftWitness(next) };
        recordIsolationDocument(state, undefined, document);
        publishingEffectDraft = publishedDraft;
        return { ...mutation, effectDraft: publishedDraft };
      });
    } catch { /* Subscribers run after both document and ownership are published. */ }
    finally { publishingEffectDraft = null; }
    const current = get();
    return publishedDraft && current.effectDraft === publishedDraft && ownsEffectDraft(publishedDraft, current)
      ? { status: 'previewed' } : effectDraftRefusal(token);
  };

  const bumpCurrentDocument = (
    isolationToken?: DocumentIsolationToken,
    onPublished?: (document: Document | null) => void,
  ) => {
    assertDocumentMutationAllowed(isolationToken);
    set((state) => {
      const document = state.document ? bumpRevision(state.document) : state.document;
      recordIsolationDocument(state, isolationToken, document);
      onPublished?.(document);
      return { document, pendingInitialFit: false, dirty: state.document !== null };
    });
  };

  // Build a history-command dispose() that frees the given ephemeral GPU snapshot textures when the command
  // leaves history permanently. Returns undefined when there is nothing to free.
  const disposeBackups = (backupIds?: string[]): (() => void) | undefined => {
    if (!backupIds || backupIds.length === 0) {
      return undefined;
    }

    const ids = [...backupIds];
    return withFreedCopies(() => {
      const bridge = get().resourceBridge;

      if (!bridge) {
        return;
      }

      const errors: unknown[] = [];
      for (const id of ids) {
        try {
          bridge.disposeBackup(id);
        } catch (error) {
          errors.push(error);
        }
      }

      if (errors.length > 0) {
        throw new CleanupAggregateError(errors, 'Could not dispose every document backup.');
      }
    }, ids);
  };

  // History may reach a command through several legitimate retirement paths
  // (trim, divergent redo cleanup, clear, or detached-session cleanup). Keep
  // the retained snapshot lifecycle idempotent even if an external cleanup
  // caller presents the same command more than once.
  const disposeCompletedDocumentResourceCommandRetainedData = (
    backupIds: string[] | undefined,
    options: CompletedDocumentResourceCommandOptions | undefined,
  ): (() => void) | undefined => {
    const disposers = [
      disposeBackups(backupIds),
      options?.disposeRetainedSnapshots,
      options?.onRetire,
    ].filter((disposer): disposer is () => void => disposer !== undefined);
    const uniqueDisposers = [...new Set(disposers)];

    if (uniqueDisposers.length === 0) {
      return undefined;
    }

    let disposed = false;
    return withFreedCopies(() => {
      if (disposed) {
        return;
      }
      disposed = true;

      const errors: unknown[] = [];
      for (const dispose of uniqueDisposers) {
        try {
          dispose();
        } catch (error) {
          errors.push(error);
        }
      }

      if (errors.length > 0) {
        throw new CleanupAggregateError(errors, 'Could not dispose every retained completed command resource.');
      }
    }, backupIds ?? []);
  };

  const runDocumentCommand = (
    label: string,
    buildNext: (document: Document) => Document,
    resourceDo?: (before: Document, after: Document) => void,
    resourceUndo?: (before: Document, after: Document) => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: DocumentMutationOptions,
    selectAfter?: (
      before: Document,
      after: Document,
      beforeSelectedLayerIds: readonly string[],
    ) => readonly string[],
    retainReplayWitness = false,
    editTargetAfter?: ActiveEditTarget,
  ) => {
    settleRasterEditsBeforeHistoryMoves();
    retireActiveMaskPropertiesDraftToBefore();
    const beforeState = get();
    const before = beforeState.document;

    if (!before) {
      return;
    }

    options = resolveGestureUndoOptions(options);
    const beforeSelectedLayerIds = normalizeSelectedLayerIds(before, beforeState.selectedLayerIds);
    const undoDocument = options?.undoDocument ?? before;
    const undoSelectedLayerIds = undoDocument === before
      ? beforeSelectedLayerIds
      : normalizeSelectedLayerIds(undoDocument, beforeSelectedLayerIds);

    const after = buildNext(before);

    if (after === before) {
      return;
    }

    const requestedAfterSelection = selectAfter?.(before, after, beforeSelectedLayerIds)
      ?? (after.activeLayerId === before.activeLayerId
        ? beforeSelectedLayerIds
        : after.activeLayerId ? [after.activeLayerId] : []);
    const afterSelectedLayerIds = normalizeSelectedLayerIds(after, requestedAfterSelection);
    const afterEditTarget = editTargetAfter ?? setDocumentForLayerMutation(after, beforeState, afterSelectedLayerIds).activeEditTarget;
    const beforeEditTarget = beforeState.activeEditTarget;

    const nativeReplayWitness: CompletedDocumentCommandWitness | null = retainReplayWitness ? {
      before: undoDocument, after, initialPublishedAfter: null, resourceReplayPublication: null,
      requiresNativeReplayPublication: true, nativeReplayPublication: null,
    } : null;
    const command: Command = {
      label,
      do: () => {
        if (nativeReplayWitness) nativeReplayWitness.nativeReplayPublication = null;
        resourceDo?.(before, after);
        setDocumentFromCommand(after, options?.isolationToken, afterSelectedLayerIds, afterEditTarget);
      },
      undo: () => {
        if (nativeReplayWitness) nativeReplayWitness.nativeReplayPublication = null;
        resourceUndo?.(undoDocument, after);
        setDocumentFromCommand(undoDocument, options?.isolationToken, undoSelectedLayerIds, beforeEditTarget);
      },
      memoryBytes,
      structuralSnapshot: (memoryBytes ?? 0) > 0
        && (
          retainReplayWitness
          || Boolean(resourceDo || resourceUndo)
          || before.width !== after.width
          || before.height !== after.height
          || before.layers.length !== after.layers.length
        )
        ? true
        : undefined,
      dispose: disposeCompletedDocumentResourceCommandRetainedData(backupIds, options),
    };
    if (nativeReplayWitness) completedDocumentCommandWitnesses.set(command, nativeReplayWitness);
    if (options?.coalesceKey) gestureUndoDocuments.set(command, undoDocument);
    if (options?.coalesceKey && (resourceDo || resourceUndo)) {
      const startContext = get().documentStartContext;
      coalescedResourceHooks.set(command, {
        redo: () => resourceDo?.(before, after),
        undo: () => resourceUndo?.(undoDocument, after),
        freshStartContext: options.consumesFreshCanvas === true && startContext === 'blank-canvas' ? startContext : null,
      });
    }
    executeCommand(command, options);
  };

  /**
   * Publishes a document that differs only in folded groups, shown layers or its other sizes: no History. It keeps
   * the checkpoint of `before`, without which the next Undo or Redo of a retained-pixel command refuses to run.
   */
  const publishViewedDocument = (before: Document, document: Document, patch?: Pick<EditorState, 'dirty'>): void => {
    set((state) => {
      if (state.document !== before) return state;
      recordIsolationDocument(state, undefined, document);
      carryHistoryOver(before, document);
      return { document, ...patch };
    });
  };
  const carryHistoryOver = (before: Document, document: Document): void => {
    linkDocumentHistoryCheckpoint(before, document);
    linkPublishedDocumentPair(before, document);
    const command = publishedCommandsByDocument.get(before) ?? commandsUnderViewChange.get(before);
    if (command) commandsUnderViewChange.set(document, command);
  };

  const setGroupsCollapsed = (collapsedAfter: (group: Layer) => boolean): void => {
    assertHistoryTransactionIdle();
    flushPendingRasterCommit();
    retireActiveMaskPropertiesDraftToBefore();
    assertDocumentMutationAllowed();
    const { document } = get();
    if (!document) return;
    const parentIds = new Set(document.layers.map((layer) => layer.parentId));
    let changed = false;
    const layers = document.layers.map((layer) => {
      if (layer.type !== 'group' || !parentIds.has(layer.id)) return layer;
      const collapsed = collapsedAfter(layer);
      if (collapsed === layer.collapsed) return layer;
      changed = true;
      return { ...layer, collapsed };
    });
    if (!changed) return;
    const folded = { ...document, layers };
    groupFolds.fold(document, folded);
    publishViewedDocument(document, folded);
  };

  const changeLayerVisibility = (buildNext: (document: Document) => Document): void => {
    assertHistoryTransactionIdle();
    settleRasterEditsBeforeHistoryMoves();
    retireActiveMaskPropertiesDraftToBefore();
    assertDocumentMutationAllowed();
    const { document } = get();
    if (!document) return;
    const after = buildNext(document);
    if (after === document) return;
    publishViewedDocument(document, layerVisibility.change(document, after), { dirty: true });
  };

  /** An isolated replay must publish its command's exact document for its owner to verify, so the view waits for the release. */
  let viewHeldForRelease: { readonly command: Command; readonly history: HistoryState; readonly before: Document; readonly replayed: Document } | null = null;

  /** Puts back the folds and the shown and hidden layers a replay of `command` over `before` took from an older document. */
  const keepViewAfterReplay = (command: Command, history: HistoryState, before: Document | null): void => {
    const state = get();
    refreshMaskTokens(state.document, state.resourceBridge);
    if (!before || !state.document || state.history !== history
      || state.automationIsolationQuarantine || state.studioPublicationTransitionQuarantine) return;
    if (activeDocumentIsolation) {
      viewHeldForRelease = { command, history, before, replayed: state.document };
      return;
    }
    const document = withSizeLinkKept(command, before, groupFolds.keep(command, layerVisibility.keep(command, before, state.document)));
    const dirty = state.dirty && !(layerVisibility.hasChanged(document.id) && cleanHistory.isCleanShowing(history, document));
    if (document === state.document) {
      if (dirty !== state.dirty) set({ dirty });
      return;
    }
    const verified = verifiedUndoPublications.get(history);
    if (verified?.preimage === state.document) verifiedUndoPublications.set(history, { ...verified, preimage: document });
    publishViewedDocument(state.document, document, { dirty });
  };

  const textLayerCreations = new WeakMap<Command, { before: Document; after: Document; epoch: number }>();
  // Only these commands may be cancelled by Escape as a whole new layer (not a duplicate or paste).
  const adjustmentLayerCreations = new WeakSet<Command>();

  const runTextDocumentCommand = (
    label: string,
    layerId: string,
    buildNext: (document: Document) => Document,
    options?: DocumentMutationOptions & { preserveTextSourceSize?: boolean; keepsTextCorner?: boolean },
    onResourceEntry?: () => void,
  ) => {
    settleRasterEditsBeforeHistoryMoves(options?.isolationToken !== undefined);
    options = resolveGestureUndoOptions(options);
    const source = get();
    const layer = findLayerById(source.document?.layers, layerId);
    if (!source.document) return false;
    if (!layer?.text) {
      runDocumentCommand(label, buildNext, undefined, undefined, undefined, undefined, options);
      return true;
    }
    if (options?.undoDocument && options.undoDocument !== source.document) {
      throw new Error('Text source history cannot use an earlier undo document.');
    }
    if (source.resourceBridge && options?.coalesceKey) {
      throw new Error('Text source history cannot coalesce resource-backed commands.');
    }
    const sourceDocument = source.document;
    const bridgeMethods = source.resourceBridge && {
      copy: source.resourceBridge.copyLayerChecked, restore: source.resourceBridge.restoreLayerChecked,
      replace: source.resourceBridge.replaceLayerPixelsChecked, install: source.resourceBridge.installLayerPixelsChecked,
      readTiles: source.resourceBridge.captureDrawableTiles, writeTiles: source.resourceBridge.restoreDrawableTiles,
      maxTextureSize: source.resourceBridge.maxTextureSize,
    };
    const built = buildNext(sourceDocument);
    const builtLayer = findLayerById(built.layers, layerId);
    if (built === sourceDocument || !builtLayer?.text || (textContentEquivalent(layer.text, builtLayer.text) && builtLayer.styles === layer.styles)) return true;
    const candidateLayer = layerWithReadableRefit(layer, builtLayer);
    if (!candidateLayer.text) return true;
    const candidate = candidateLayer.styles === builtLayer.styles ? built : { ...built, layers: built.layers.map(entry => entry === builtLayer ? candidateLayer : entry) };
    const plan = source.resourceBridge && !options?.preserveTextSourceSize
      ? planPointTextLayerV1(candidateLayer, candidateLayer.text, options?.keepsTextCorner)
      : { kind: 'legacy-source' as const, layer: candidateLayer };
    if (get().document !== sourceDocument || get().history !== source.history || get().resourceBridge !== source.resourceBridge
      || get().documentReplacementEpoch !== source.documentReplacementEpoch
      || get().activeLayerId !== source.activeLayerId || get().selectedLayerIds !== source.selectedLayerIds
      || get().activeEditTarget !== source.activeEditTarget || findLayerById(get().document?.layers, layerId) !== layer
      || (source.resourceBridge && bridgeMethods && (source.resourceBridge.copyLayerChecked !== bridgeMethods.copy
        || source.resourceBridge.restoreLayerChecked !== bridgeMethods.restore || source.resourceBridge.replaceLayerPixelsChecked !== bridgeMethods.replace
        || source.resourceBridge.installLayerPixelsChecked !== bridgeMethods.install || source.resourceBridge.captureDrawableTiles !== bridgeMethods.readTiles
        || source.resourceBridge.restoreDrawableTiles !== bridgeMethods.writeTiles || source.resourceBridge.maxTextureSize !== bridgeMethods.maxTextureSize))) return false;
    if (plan.kind === 'refused') {
      tellRefusedEdit(plan.reason === 'past-horizon' ? TEXT_PERSPECTIVE_REFUSAL : TEXT_SOURCE_MEASUREMENT_REFUSAL);
      return false;
    }
    const after = plan.kind === 'resize'
      ? { ...candidate, layers: candidate.layers.map(entry => entry === candidateLayer ? plan.layer : entry) }
      : candidate;
    const { sourceSize } = plan.layer;
    if (source.resourceBridge && (sourceSize.w !== layer.sourceSize.w || sourceSize.h !== layer.sourceSize.h)
      && !canSizeTextLayer(source.resourceBridge, sourceSize)) {
      tellRefusedEdit(TEXT_SOURCE_GROWTH_REFUSAL);
      return false;
    }
    const beforeId = createId('text-before');
    let resources: ReturnType<typeof createTextSourceHistory>;
    try {
      resources = createTextSourceHistory({
        layer,
        plannedLayer: plan.layer,
        beforeId,
        getState: get,
        renderCurrent: renderTextLayerPixels,
        admit: (keptBytes, workingBytes) => admitSourceHistoryOrWarn(layer, keptBytes, 0, undefined, workingBytes),
        onResourceEntry,
        onCleanupFailure: publishHistoryCleanupWarning,
      });
    } catch (error) {
      if (error instanceof TextMemoryRefusedError || tellGraphicsMemoryRefusal(error, 'edit')) return false;
      throw error;
    }
    const historyOptions = { ...options, onRetire: resources.retire };
    try {
      runDocumentCommand(label, (document) => document === sourceDocument ? after : document,
        resources.redo, resources.undo,
        resources.usesGpuBackup ? [beforeId] : undefined, resources.memoryBytes,
        historyOptions, undefined, true);
      return after;
    } catch (error) {
      // There was no room, on the card or within the limit, and the notice has said so.
      if (error instanceof TextMemoryRefusedError || error instanceof TextureRefusedError) return false;
      throw error;
    }
  };

  const runPointTextPlacement = (document: Document, layer: Layer, label: string,
    target: Readonly<{ x: number; y: number; w: number; h: number }>, operation: PointTextPlacementOperation): boolean => {
    if (!layer.text || !get().resourceBridge || !pointTextPlacementEligibleV1(layer)) return false;
    const source = get();
    const bridge = source.resourceBridge;
    const methods = bridge && { copy: bridge.copyLayerChecked, restore: bridge.restoreLayerChecked,
      replace: bridge.replaceLayerPixelsChecked, install: bridge.installLayerPixelsChecked,
      readTiles: bridge.captureDrawableTiles, writeTiles: bridge.restoreDrawableTiles,
      maxTextureSize: bridge.maxTextureSize };
    const plannedText = planPointTextPlacementV1(layer, target, operation, MIN_TEXT_FONT_SIZE, MAX_TEXT_FONT_SIZE);
    if (get().document !== document || get().history !== source.history || get().resourceBridge !== source.resourceBridge
      || get().documentReplacementEpoch !== source.documentReplacementEpoch || get().activeLayerId !== source.activeLayerId
      || get().selectedLayerIds !== source.selectedLayerIds || get().activeEditTarget !== source.activeEditTarget
      || findLayerById(get().document?.layers, layer.id) !== layer
      || (bridge && methods && (bridge.copyLayerChecked !== methods.copy || bridge.restoreLayerChecked !== methods.restore
        || bridge.replaceLayerPixelsChecked !== methods.replace || bridge.installLayerPixelsChecked !== methods.install
        || bridge.captureDrawableTiles !== methods.readTiles || bridge.restoreDrawableTiles !== methods.writeTiles
        || bridge.maxTextureSize !== methods.maxTextureSize))) return true;
    if (!plannedText) {
      tellRefusedEdit(TEXT_SOURCE_MEASUREMENT_REFUSAL);
      return true;
    }
    runTextDocumentCommand(label, layer.id, current => updateLayer(current, layer.id,
      targetLayer => targetLayer === layer ? { ...targetLayer, text: plannedText } : targetLayer));
    return true;
  };

  const runOperatorDocumentCommand = (
    label: string,
    before: Document,
    after: Document,
    mint: OperatorHistoryRecipeMintV1 | null,
    icon?: Command['icon'],
    options?: Pick<DocumentMutationOptions, 'coalesceKey'>,
  ): void => {
    if (after === before) return;
    after = maskRoom.give(before, after);
    // A keyed run merges into its first entry, which keeps undoing to the document before the run.
    const resolved = resolveGestureUndoOptions<Pick<DocumentMutationOptions, 'coalesceKey' | 'undoDocument'>>(options);
    const undoDocument = resolved?.undoDocument ?? before;
    const beforeSelectedLayerIds = normalizeSelectedLayerIds(before, get().selectedLayerIds);
    const afterSelectedLayerIds = normalizeSelectedLayerIds(after, beforeSelectedLayerIds);
    const undoSelectedLayerIds = undoDocument === before ? beforeSelectedLayerIds : normalizeSelectedLayerIds(undoDocument, beforeSelectedLayerIds);
    const command: Command = {
      label,
      ...(icon ? { icon } : {}),
      do: () => setDocumentFromCommand(after, undefined, afterSelectedLayerIds),
      undo: () => setDocumentFromCommand(undoDocument, undefined, undoSelectedLayerIds),
    };
    maskRoom.follow(command, undoDocument, after);
    attachOperatorHistoryRecipeMintWitnessV1(command, before, after, mint);
    if (resolved?.coalesceKey) gestureUndoDocuments.set(command, undoDocument);
    executeCommand(command, resolved);
  };

  /** What is on the texture is the drawn shape or words already, so Undo draws nothing again: a 'reversible-edit', not destructive. */
  const rasterizeDrawnLayer = (document: Document, layer: Layer, label: string): void => {
    const bridge = get().resourceBridge;
    const after = (wide: Layer) => updateLayer(document, layer.id, () => wide);
    const plain = planRasterizedShape(document, layer, !bridge || bridge.regridLayer ? bridge?.maxTextureSize ?? Infinity : 0,
      (wide) => admitDocumentByteGrowth({ beforeDocument: document, afterDocument: after(wide), historyBytes: 0 }).admitted);
    if (plain.refused && !admitDocumentGrowthOrWarn(document, after(plain.layer))) return;
    const replay = rasterizedShapeReplay(() => get().resourceBridge, layer, plain);
    runDocumentCommand(
      label,
      (currentDocument) => updateLayer(currentDocument, layer.id, (current) => (
        (current.text ?? current.vector) && !current.locked ? plain.layer : current
      )),
      replay?.redo,
      replay?.undo,
    );
  };

  /**
   * Shared body for addShapeLayer/addPathLayer: a raster layer carrying a
   * vector sidecar, rasterized once inside the same history
   * transaction (mirrors addTextLayer's two-stage allocation guard).
   */
  const insertVectorLayer = (content: VectorContent, baseName: string, label: string,
    placement?: { below: Layer; effects: AdjustmentNode[]; opacity: number }, name?: string): boolean => {
    const before = get().document;

    if (!before) {
      return false;
    }

    const whole = createRasterLayer({
      name: name ?? layerName(before, baseName),
      width: before.width,
      height: before.height,
      parentId: placement ? placement.below.parentId : parentForNewLayer(before),
    });
    if (placement) {
      whole.opacity = placement.opacity;
      whole.effects = placement.effects;
    }
    const index = placement ? before.layers.indexOf(placement.below) : insertionIndexAboveActive(before, whole.parentId);
    const bridge = get().resourceBridge;
    const layer = planNewShapeLayer(whole, content, bridge?.maxTextureSize ?? Infinity, bridge?.effectReach?.(whole.effects, before));
    // A layer placed under another belongs to it, so that one stays chosen and the next step works on it.
    const insert = (document: Document) => placement
      ? { ...insertLayer(document, layer, index), activeLayerId: placement.below.id } : insertLayer(document, layer, index);
    if (!admitDocumentGrowthOrWarn(before, insert(before))) return false;

    runDocumentCommand(
      label,
      insert,
      () => {
        const bridge = get().resourceBridge;

        try {
          bridge?.createLayer(layer);
          renderVectorLayerPixels(layer);
        } catch (error) {
          // Texture creation and the initial rasterized upload are two
          // allocations; either can fail after the layer id is resident. Keep
          // the document/history transaction all-or-nothing, like Add Layer.
          bridge?.disposeLayer(layer.id);
          throw error;
        }
      },
      () => get().resourceBridge?.disposeLayer(layer.id),
      undefined,
      undefined,
      { consumesFreshCanvas: true },
      placement && (() => [placement.below.id]),
    );
    if (placement) return true;

    set({
      activeLayerId: layer.id,
      selectedLayerIds: [layer.id],
      effectSoloTarget: null,
      selectedEffectId: null,
    });
    return true;
  };

  /** What is chosen after an adjustment was added, and after its Undo: the layer it was given over the repairs of a photo, if any, alone. */
  const chosenByAdding = (before: Document, after: Document) => after.activeLayerId === before.activeLayerId || !after.activeLayerId
    ? { done: undefined, undone: undefined }
    : { done: [after.activeLayerId], undone: [...get().selectedLayerIds] };

  const appendConfiguredNode = (node: AdjustmentNode, label: string) => {
    settleRasterEditsBeforeHistoryMoves();
    const before = get().document;
    const layer = activeLayerOf(before);

    if (!before || !layer || layer.type === 'group') {
      return;
    }

    const added = addAdjustmentsOverRepairs(before, layer, [node], label);
    if (!added.ok) return tellRefusedEdit(added.message);
    const after = added.document, chosen = chosenByAdding(before, after);

    executeCommand({
      label,
      do: () => {
        setDocumentFromCommand(after, undefined, chosen.done);
        set({ effectSoloTarget: null, selectedEffectId: node.id });
      },
      undo: () => {
        setDocumentFromCommand(before, undefined, chosen.undone);
        set({ effectSoloTarget: null, selectedEffectId: null });
      },
    });
  };

  const buildAutoNode = (label: AutoEnhanceCommandLabel) => {
    settleRasterEditsBeforeHistoryMoves();
    const document = get().document;
    const layer = activeLayerOf(document);

    if (!document || !layer || layer.type === 'group') {
      return;
    }

    const bridge = get().resourceBridge;
    const histogram = (bridge?.captureSelectionHistogram ?? bridge?.captureHistogram)?.(layer);

    if (!histogram || histogram.sampleCount === 0) {
      // Auto enhance performed no document or history work.
      const reason = autoEnhanceHistogramRefusalMessage(label, layer.type, histogram ? 'empty' : 'unavailable');
      tellRefusedEdit(histogram ? reason : pixelFailureReason(reason));
      return;
    }

    const params = autoCommandParams(label, histogram);
    if (!params) return tellRefusedEdit(label === 'Auto White Balance' ? NO_COLOR_CAST_FOUND : PHOTO_ALREADY_BALANCED);
    const node = createAdjustmentNode(label === 'Auto White Balance' ? 'channel-mixer' : 'levels');
    node.params = { ...node.params, ...params };
    noteMeasuredOnPhoto(node.id, label, node.params, label);
    appendConfiguredNode(node, label);
  };

  const applyLayerStylePresetDefinition = (preset: LayerStylePreset, options?: DocumentMutationOptions, swap = false) => {
    if (preset.styles.length === 0) return;
    const target = activeLayerOf(get().document);
    const refusal = target ? layerStyleTargetRefusal(target) : null;
    if (refusal) {
      tellRefusedEdit(refusal);
      return;
    }
    const styles = instantiateStylePreset(preset);
    rememberPresetAddedStyles(styles);
    runDocumentCommand('Apply ' + preset.label, (document) => {
      const layer = activeLayerOf(document);
      return !layer || layer.type !== 'raster'
        ? document
        : updateLayer(document, layer.id, (current) => ({ ...current, styles: stylesWithPresetAdded(current.styles, styles, swap) }));
    }, undefined, undefined, undefined, undefined, options);
  };

  const applyTextStylePresetDefinition = (preset: TextStylePreset, options?: DocumentMutationOptions, photo?: PhotoForTextStyle) => {
    const targetId = get().document?.activeLayerId;
    if (!targetId) return;
    const held = get().document;
    const target = findLayerById(held?.layers, targetId);
    if (held && target?.text && layerHasLockedAncestry(held, target)) {
      tellRefusedEdit('Unlock the text layer or its group to change its style.'); // textPlacementCopy.unlockToStyle (a UI module)
      return;
    }
    runTextDocumentCommand('Apply ' + preset.label + ' text style', targetId, (document) => {
      const layer = findLayerById(document.layers, targetId);
      if (!layer?.text || layer.locked) return document;
      return updateLayer(document, targetId, (current) => layerInTextStyle(current, preset, photo ?? document, Boolean(get().resourceBridge)));
    }, options);
  };

  /**
   * The unsaved mark as a replay lands. Once layers have been shown or hidden, the saved position alone does not prove
   * the photo saved, and a passing clean mark could drop its recovery copy: it stays unsaved until `keepViewAfterReplay`.
   */
  const dirtyAfterReplay = (before: HistoryState, after: HistoryState, command: Command,
    direction: 'undo' | 'redo'): boolean => {
    const { document } = get();
    const clean = cleanHistory.replay(before, after, command, direction);
    return document !== null && (!clean || layerVisibility.hasChanged(document.id));
  };

  const replaySelectedUndoCommand = (
    result: { readonly command: Command; readonly history: HistoryState },
    historyBefore: HistoryState,
    documentReplacementEpochBefore: number,
    isolationToken?: DocumentIsolationToken,
  ): Document | null => {
    const witness = completedDocumentCommandWitnesses.get(result.command);
    const resourceWitness = completedResourceCommandWitnesses.get(result.command);
    activeHistoryTransaction = result.command;
    activeHistoryReplay = {
      command: result.command,
      direction: 'undo',
      isolationToken,
      sourceHistory: historyBefore,
      retainedCommands: new Set([
        result.command,
        ...historyBefore.undoStack,
        ...historyBefore.redoStack,
        ...result.history.undoStack,
        ...result.history.redoStack,
      ]),
      phase: 'replaying',
      terminalFailure: false,
      publishedUndoDocument: null,
    };
    historyCommandsInFlight.add(result.command);
    let reconciled = false;
    let cursorPublicationHistory: HistoryState | null = null;
    const cursorNotificationErrors: unknown[] = [];
    let cursorFatalError: unknown | null = null;
    let verifiedPreimage: Document | null = null;
    try {
      try {
        try {
          result.command.undo();
        } catch (error) {
          if (activeHistoryReplay?.terminalFailure) throw error;
          // A subscriber can throw after publication and may synchronously add
          // a follow-up command. The inverse is already applied: move this
          // command out of every live undo stack without replaying it.
          const expectedDocument = witness?.requiresNativeReplayPublication && witness.nativeReplayPublication !== 'undo'
            ? null : witness?.before ?? resourceWitness?.undoDocument;
          const current = get().history;
          // Absence of a resource-only witness is not evidence of publication.
          const resourcePublicationObserved = resourceWitness !== undefined && resourceWitness.undoDocument !== null;
          if (!expectedDocument || (!resourcePublicationObserved && get().document !== expectedDocument)) throw error;
          if (current !== historyBefore && historyContainsFollowUp(current, historyBefore, documentReplacementEpochBefore)) {
            const undoStack = current.undoStack.filter((command) => command !== result.command);
            const redoStack = [...current.redoStack.filter((command) => command !== result.command), result.command];
            const reconciledHistory = {
              ...current,
              undoStack,
              redoStack,
              estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack),
            };
            cursorPublicationHistory = reconciledHistory;
            retainHistoryCommandsForActiveReplay(reconciledHistory);
            try {
              set({ history: reconciledHistory, dirty: get().document !== null });
            } catch (publicationError) {
              if (get().history !== reconciledHistory
                || (!resourcePublicationObserved && get().document !== expectedDocument)) throw publicationError;
              cursorNotificationErrors.push(publicationError);
            }
            reconciled = true;
          } else if (current !== historyBefore) {
            // An explicit Clear History detached the timeline; never recreate
            // the just-inverted command from stale history.
            cursorPublicationHistory = result.history;
            reconciled = true;
          } else {
            // Same-history subscriber failure: ordinary result publication below
            // completes the single undo transition.
          }
        }
        if (!reconciled && get().history !== historyBefore) {
          // A subscriber is allowed to return normally after publishing a
          // follow-up. The same reconciliation is required; otherwise the
          // stale `result.history` below silently erases that follow-up.
          const current = get().history;
          if (historyContainsFollowUp(current, historyBefore, documentReplacementEpochBefore)) {
            const undoStack = current.undoStack.filter((command) => command !== result.command);
            const redoStack = [...current.redoStack.filter((command) => command !== result.command), result.command];
            const reconciledHistory = {
              ...current,
              undoStack,
              redoStack,
              estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack),
            };
            cursorPublicationHistory = reconciledHistory;
            retainHistoryCommandsForActiveReplay(reconciledHistory);
            set({ history: reconciledHistory, dirty: get().document !== null });
          } else {
            cursorPublicationHistory = result.history;
          }
          reconciled = true;
        }
        if (!reconciled) {
          cursorPublicationHistory = result.history;
          try {
            set({ history: result.history, dirty: dirtyAfterReplay(historyBefore, result.history, result.command, 'undo') });
          } catch (error) {
            const expectedDocument = witness?.before ?? resourceWitness?.undoDocument;
            if (!expectedDocument || get().history !== result.history || get().document !== expectedDocument) throw error;
            cursorNotificationErrors.push(error);
          }
        }
      } catch (error) {
        cursorFatalError = error;
      }
      const currentHistory = get().history;
      const expectedCursorHistory = cursorPublicationHistory ?? result.history;
      const cursorPublicationComplete = currentHistory === expectedCursorHistory;
      const settledHistory = cursorPublicationComplete || currentHistory !== historyBefore
        ? expectedCursorHistory
        : historyBefore;
      verifyCompletedDocumentResourceReplayAfterHistoryPublication(
        result.command,
        witness,
        'undo',
        settledHistory,
        cursorPublicationComplete,
        cursorNotificationErrors,
        cursorFatalError,
      );
      // Ask Keeps already carry native replay witnesses. Ordinary edits need no extra
      // reference to their predecessor just to make it available for draft restoration.
      const expectedPreimage = witness?.before
        ?? (resourceWitness?.predecessor && resourceWitness.undoDocument
          && documentMatchesHistoryCheckpoint(resourceWitness.undoDocument, resourceWitness.predecessor)
          ? resourceWitness.undoDocument
          : null);
      const publishedUndoDocument = activeHistoryReplay?.publishedUndoDocument ?? null;
      const stateAfter = get();
      if (
        cursorFatalError === null
        && cursorPublicationComplete
        && !reconciled
        && expectedPreimage !== null
        && publishedUndoDocument === expectedPreimage
        && stateAfter.document === expectedPreimage
        && stateAfter.history === result.history
        && stateAfter.history.redoStack[stateAfter.history.redoStack.length - 1] === result.command
        && !stateAfter.history.undoStack.includes(result.command)
      ) {
        verifiedPreimage = expectedPreimage;
      }
    } finally {
      const terminalReplayFailure = activeHistoryReplay?.terminalFailure === true
        || resourceReplayQuarantinedCommands.has(result.command);
      if (terminalReplayFailure) verifiedPreimage = null;
      activeHistoryReplay = null;
      historyCommandsInFlight.delete(result.command);
      try {
        if (!terminalReplayFailure) {
          const current = get().history;
          if (!current.undoStack.includes(result.command) && !current.redoStack.includes(result.command)) {
            try {
              disposeCommandsThatRemainDetached([result.command]);
            } catch {
              publishHistoryCleanupWarning();
            }
          }
        }
      } finally {
        activeHistoryTransaction = null;
      }
      if (historyJumpDepth === 0) {
        try { warmHistoryNearCursor(get().history); } catch { /* A prefetch must never replace the replay's own outcome. */ }
      }
    }
    if (verifiedPreimage !== null) {
      verifiedUndoPublications.set(result.history, { command: result.command, preimage: verifiedPreimage });
      notifyHistoryCommandUndone(result.command);
    }
    return verifiedPreimage;
  };

  const assertIsolatedHistoryReplay = (replay: IsolatedHistoryReplay, command: Command | undefined): void => {
    // While a caller holds the document, permit only its exact, already resident resource command.
    if (!isActiveIsolationToken(replay.token) || activeDocumentIsolation?.mode !== 'strict'
      || !command || command !== replay.command || command.spill?.needsHydration()
      || !completedDocumentCommandWitnesses.get(command)?.supportsIsolatedResourceReplay) {
      throw new Error('The requested resource command cannot be replayed under document isolation.');
    }
    assertEffectDraftSettled();
  };

  const runExpectedCommandUndo = (expectedCommand: Command, allowHydration: boolean, refusePendingEdits: boolean): ExpectedCommandUndoOutcome => {
    const current = get();
    if (activeHistoryTransaction !== null
      || refusePendingEdits && (hasPendingRasterCommit() || current.opacityDraft || current.effectDraft || activeMaskPropertiesDraft)) {
      return Object.freeze({ code: 'refused', reason: 'unavailable' });
    }
    const historyAtRequest = get().history;
    const outcome = undoExpectedCommandAfterPendingEdits(expectedCommand, allowHydration, refusePendingEdits);
    const historyNow = get().history;
    // Saving a pending stroke or slider change is the one History change a refusal can leave behind;
    // the caller must be able to say so rather than claim nothing changed.
    if (outcome.code === 'refused' && historyNow !== historyAtRequest
      && historyNow.undoStack.some((command) => !historyAtRequest.undoStack.includes(command))) {
      return Object.freeze({
        code: 'refused',
        reason: 'pending-edit-saved',
        redoChanged: historyAtRequest.redoStack.some((command) => !historyNow.redoStack.includes(command)),
      });
    }
    return outcome;
  };

  const undoExpectedCommandAfterPendingEdits = (expectedCommand: Command, allowHydration: boolean,
    refusePendingEdits: boolean): ExpectedCommandUndoOutcome => {
    settleRasterEditsBeforeHistoryMoves();
    try {
      assertDocumentMutationAllowed();
    } catch {
      return Object.freeze({ code: 'refused', reason: 'unavailable' });
    }
    const maskDraft = activeMaskPropertiesDraft;
    if (maskDraft) {
      const committed = get().commitMaskPropertiesDraft(maskDraft.token);
      if (committed.status !== 'committed' && committed.status !== 'unchanged') {
        return Object.freeze({ code: 'refused', reason: 'unavailable' });
      }
      if (activeMaskPropertiesDraft || committed.undoReady !== true) {
        return Object.freeze({ code: 'refused', reason: 'unavailable' });
      }
    }
    const opacityDraft = get().opacityDraft;
    if (opacityDraft) {
      const committed = get().commitLayerOpacityChange(opacityDraft.token);
      if (committed.status !== 'committed' && committed.status !== 'unchanged') {
        return Object.freeze({ code: 'refused', reason: 'unavailable' });
      }
      if (get().opacityDraft || committed.undoReady !== true) {
        return Object.freeze({ code: 'refused', reason: 'unavailable' });
      }
    }
    const draft = get().effectDraft;
    if (draft) {
      const committed = get().commitEffectParamChange(draft.token);
      if (committed.status !== 'committed' && committed.status !== 'unchanged') {
        return Object.freeze({ code: 'refused', reason: 'unavailable' });
      }
      if (get().effectDraft) {
        return Object.freeze({ code: 'refused', reason: 'unavailable' });
      }
      if (committed.status === 'committed' ? !effectCommitIsCurrent(draft.token)
        : effectDraftRefusal(draft.token).undoReady !== true) {
        return Object.freeze({ code: 'refused', reason: 'unavailable' });
      }
    }
    sanitizeTombstonedHistory();
    if (draft && effectDraftRefusal(draft.token).undoReady !== true) {
      return Object.freeze({ code: 'refused', reason: 'unavailable' });
    }
    if (opacityDraft && opacityDraftRefusal(opacityDraft.token).undoReady !== true) {
      return Object.freeze({ code: 'refused', reason: 'unavailable' });
    }
    if (maskDraft && maskDraftRefusal(maskDraft.token).undoReady !== true) {
      return Object.freeze({ code: 'refused', reason: 'unavailable' });
    }
    const documentBefore = get().document;
    const historyBefore = get().history;
    const documentReplacementEpochBefore = documentReplacementEpoch;
    const result = undoCommand(historyBefore);
    if (!result.command) {
      return Object.freeze({ code: 'refused', reason: 'not-top' });
    }
    if (tombstonedHistoryCommands.has(result.command)) {
      sanitizeTombstonedHistory();
      return Object.freeze({ code: 'refused', reason: 'unavailable' });
    }
    if (
      result.command !== expectedCommand
      || !documentBefore
      // Redo publishes the command's own result, which can be another object than the one first published.
      || ((publishedCommandsByDocument.get(documentBefore) ?? commandsUnderViewChange.get(documentBefore)) !== expectedCommand
        && completedDocumentCommandWitnesses.get(expectedCommand)?.after !== documentBefore)
    ) {
      return Object.freeze({ code: 'refused', reason: 'not-top' });
    }
    if (result.command.spill?.needsHydration()) {
      if (!allowHydration) {
        return Object.freeze({ code: 'refused', reason: 'unavailable' });
      }
      let settleHydration!: (outcome: ExpectedCommandUndoSettledOutcome) => void;
      let failHydratedReplay!: (error: unknown) => void;
      const settled = new Promise<ExpectedCommandUndoSettledOutcome>((resolve, reject) => {
        settleHydration = resolve;
        failHydratedReplay = reject;
      });
      scheduleSpilledReplayContinuation(
        [result.command],
        (releaseUnreplayed) => {
          let resumed: ExpectedCommandUndoOutcome;
          try {
            resumed = runExpectedCommandUndo(expectedCommand, false, refusePendingEdits);
          } catch (error) {
            // A replay that fails after it started may already have moved the cursor and quarantined the
            // document; the resident path throws that same error, so it is never reported as a refusal.
            failHydratedReplay(error);
            return;
          }
          if (resumed.code !== 'undone') releaseUnreplayed();
          settleHydration(resumed.code === 'hydrating' ? Object.freeze({ code: 'refused', reason: 'unavailable' }) : resumed);
        },
        (cause) => settleHydration(Object.freeze({ code: 'refused', reason: cause === 'load-failed' ? 'unavailable' : 'not-top' })),
      );
      return Object.freeze({ code: 'hydrating', settled });
    }
    const preimage = replaySelectedUndoCommand(
      { command: result.command, history: result.history },
      historyBefore,
      documentReplacementEpochBefore,
    );
    keepViewAfterReplay(result.command, result.history, documentBefore);
    return Object.freeze({ code: 'undone', preimage: preimage && (verifiedUndoPublications.get(result.history)?.preimage ?? preimage) });
  };

  // Reading a layer's pixels takes a moment: any change to the photo meanwhile drops the result, and a second
  // request replaces the first.
  const { selectFromLayer, abortPendingLayerSelection } = createLayerSelectionCapture({
    get,
    subscribe: api.subscribe,
    assertDocumentMutationAllowed,
    flushPendingRasterCommit,
    hasPendingRasterCommit,
    alphaSelectionLabels: ALPHA_SELECTION_LABELS,
  });

  /** One live model preview at a time (mask properties, layer styles, Blend If): no History until its commit. */
  const modelDraft = {
    begin: (layerId: string, landLabel: string | null): MaskPropertiesDraftBeginResult => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      const state = get();
      const document = state.document;
      if (!document || document.revision < 0 || state.effectDraft || state.opacityDraft || activeMaskPropertiesDraft) {
        return { status: 'refused' };
      }
      const layer = findLayerById(document.layers, layerId);
      if (!layer || (landLabel === null && !layer.hasMask)) return { status: 'refused' };
      const token = Object.freeze({}) as MaskPropertiesDraftToken;
      issuedMaskDraftTokens.add(token);
      activeMaskPropertiesDraft = {
        token,
        layerId,
        before: document,
        beforeSelectedLayerIds: normalizeSelectedLayerIds(document, state.selectedLayerIds),
        witness: layerOpacityWitness(state),
        landLabel,
      };
      return { status: 'started', token };
    },
    preview: (token: MaskPropertiesDraftToken, applyPreview: (document: Document, layerId: string) => Document): MaskPropertiesDraftResult => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      const draft = currentOwnedMaskPropertiesDraft(token);
      if (!draft) return maskDraftRefusal(token);
      let unchanged = false;
      let publishedDraft = null as ActiveMaskPropertiesDraft | null;
      try {
        set((state) => {
          if (activeMaskPropertiesDraft !== draft || !ownsLayerOpacityDraft(draft.witness, state) || state.opacityDraft !== null) {
            return state;
          }
          const updated = applyPreview(state.document!, draft.layerId);
          if (updated === state.document) {
            unchanged = true;
            return state;
          }
          const preview = withTransientRevision(updated);
          const mutation = setDocumentForLayerMutation(preview, state);
          publishedDraft = { ...draft, witness: layerOpacityWitness({ ...state, ...mutation }) };
          recordIsolationDocument(state, undefined, preview);
          publishingMaskPropertiesDraft = publishedDraft;
          activeMaskPropertiesDraft = publishedDraft;
          return mutation;
        });
      } catch { /* Judge ownership after synchronous notification. */ }
      finally { publishingMaskPropertiesDraft = null; }
      if (unchanged) return { status: 'previewed' };
      const current = get();
      return publishedDraft && activeMaskPropertiesDraft === publishedDraft
        && ownsLayerOpacityDraft(publishedDraft.witness, current) && current.opacityDraft === null
        ? { status: 'previewed' } : maskDraftRefusal(token);
    },
    commit: (
      token: MaskPropertiesDraftToken,
      planCommit: (before: Document, after: Document, layerId: string) => { label: string } | null,
    ): MaskPropertiesDraftResult => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      const draft = currentOwnedMaskPropertiesDraft(token);
      if (!draft) return maskDraftRefusal(token);
      const after = get().document!;
      const runStart = stepKeyRunStart();
      const runUnchanged = runStart !== undefined && planCommit(runStart, after, draft.layerId) === null;
      const planned = runUnchanged ? null : planCommit(draft.before, after, draft.layerId);
      if (!planned) {
        if (after === draft.before) {
          activeMaskPropertiesDraft = null;
          settledMaskDraftTokens.add(token);
          maskDraftSettlementReceipts.set(token, draft.witness);
          return { status: 'unchanged', undoReady: true };
        }
        settleMaskDraftState(draft, (state) => {
          if (!ownsLayerOpacityDraft(draft.witness, state) || state.opacityDraft !== null) return state;
          recordIsolationDocument(state, undefined, draft.before);
          return {
            ...setDocumentForLayerMutation(draft.before, state, draft.beforeSelectedLayerIds),
            historyThumbnailCaptureTarget: null,
          };
        });
        if (runUnchanged && settledMaskDraftTokens.has(token)) {
          get().undo();
          return { status: 'unchanged', undoReady: true };
        }
        return maskDraftRefusal(token);
      }
      const before = draft.before;
      const committed = { ...after, revision: before.revision + 1 };
      const selectedLayerIds = draft.beforeSelectedLayerIds;
      const command: Command = {
        label: planned.label,
        do: () => setDocumentFromCommand(committed, undefined, selectedLayerIds),
        undo: () => setDocumentFromCommand(before, undefined, selectedLayerIds),
      };
      const undoDocument = joinStepKeyRun(command, before, selectedLayerIds);
      try {
        completedDocumentCommandWitnesses.set(command, {
          before: undoDocument, after: committed, initialPublishedAfter: null, resourceReplayPublication: null,
        });
        pushCompletedCommand(command, undefined, committed, after, selectedLayerIds, undefined, undefined, undefined, draft);
      } catch { /* Preserve conflict/refusal handling below. */ }
      if (maskDraftCommitReceipts.has(token)) return { status: 'committed', undoReady: maskDraftCommitIsCurrent(token) };
      if (activeMaskPropertiesDraft === draft && ownsLayerOpacityDraft(draft.witness, get()) && get().opacityDraft === null) {
        return { status: 'refused' };
      }
      conflictedMaskDraftTokens.add(token);
      if (activeMaskPropertiesDraft === draft) activeMaskPropertiesDraft = null;
      return maskDraftRefusal(token);
    },
    cancel: (token: MaskPropertiesDraftToken): MaskPropertiesDraftResult => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      const draft = currentOwnedMaskPropertiesDraft(token);
      if (!draft) return maskDraftRefusal(token);
      if (get().document === draft.before) {
        activeMaskPropertiesDraft = null;
        settledMaskDraftTokens.add(token);
        maskDraftSettlementReceipts.set(token, draft.witness);
        return { status: 'cancelled' };
      }
      settleMaskDraftState(draft, (state) => {
        if (!ownsLayerOpacityDraft(draft.witness, state) || state.opacityDraft !== null) return state;
        recordIsolationDocument(state, undefined, draft.before);
        return {
          ...setDocumentForLayerMutation(draft.before, state, draft.beforeSelectedLayerIds),
          historyThumbnailCaptureTarget: null,
        };
      });
      return { status: settledMaskDraftTokens.has(token) ? 'cancelled' : 'refused' };
    },
  };

  const state: EditorStoreCore = {
    automationDocumentIsolationActive: false,
    automationIsolationQuarantine: null,
    documentReplacementEpoch: 0,
    studioPublicationTransitionQuarantine: null,
    documentStartContext: null,
    document: null,
    dirty: false,
    savedProjectName: null,
    savedProjectDestination: null,
    activeLayerId: null,
    selectedLayerIds: [],
    history: createHistoryState(),
    historyThumbnailCache: createHistoryThumbnailCache(),
    historyThumbnailVersion: 0,
    historyThumbnailCaptureTarget: null,
    historyMemoryWarning: null,
    documentByteAdmissionWarning: null,
    opacityDraft: null,
    effectDraft: null,
    selectedEffectId: null,
    activeEditTarget: null,
    vectorSelection: null,
    resourceBridge: null,
    acquireDocumentTransition: () => {
      // A transition baseline must be a settled, complete session rather than
      // a subscriber-observed midpoint of an undo/redo or command publish.
      assertHistoryTransactionIdle();
      settleRasterEditsBeforeDocumentIsReplaced();
      retireActiveMaskPropertiesDraftToBefore();
      if (activeDocumentIsolation !== null || get().automationDocumentIsolationActive) {
        throw new Error('An automation variant is still restoring the active document.');
      }
      if (activeDocumentTransition !== null) {
        throw new Error('Another document tab is still loading.');
      }
      assertEffectDraftSettled();
      const token = Object.freeze({}) as DocumentTransitionToken;
      const rollbackSession = get().captureDocumentSession();
      activeDocumentTransition = {
        token,
        rollbackSession,
        rollbackSavedSelectionEntries: rollbackSession.document
          ? get().savedSelections[rollbackSession.document.id] ?? EMPTY_SAVED_SELECTIONS : EMPTY_SAVED_SELECTIONS,
        phase: 'running',
        quarantine: null,
      };
      return token;
    },
    releaseDocumentTransition: (token) => {
      if (token !== activeDocumentTransition?.token) {
        throw new Error('The document-transition capability is not active.');
      }
      if (activeDocumentTransition.phase !== 'running') {
        throw new Error('Studio publication recovery is required before editing can continue.');
      }
      activeDocumentTransition = null;
    },
    quarantineStudioPublicationTransition: (token, phase, reason) => {
      if (token !== activeDocumentTransition?.token) {
        throw new Error('The document-transition capability is not active.');
      }
      if (activeDocumentTransition.phase !== 'running') {
        throw new Error('Studio publication recovery is required before editing can continue.');
      }
      activeDocumentTransition.phase = 'quarantined';
      const quarantine: StudioPublicationTransitionQuarantine = Object.freeze({
        kind: 'studio-publication',
        phase,
        reason,
        documentId: get().document?.id ?? null,
        documentReplacementEpoch,
      });
      activeDocumentTransition.quarantine = quarantine;
      try {
        set({ studioPublicationTransitionQuarantine: quarantine });
      } catch (error) {
        // Zustand may publish before a subscriber throws. The closure-held
        // transition remains quarantined either way, so no thrown observer can
        // reopen document mutation authority.
        if (get().studioPublicationTransitionQuarantine !== quarantine) {
          throw error;
        }
      }
      if (get().studioPublicationTransitionQuarantine !== quarantine) {
        throw new Error('Studio publication quarantine was not published by the host.');
      }
    },
    recoverStudioPublicationTransition: (token) => {
      const transition = activeDocumentTransition;
      if (token !== transition?.token) {
        throw new Error('The document-transition capability is not active.');
      }
      if (transition.phase !== 'quarantined' || transition.quarantine === null) {
        throw new Error('Studio publication recovery is not required.');
      }

      transition.phase = 'recovering';
      try {
        assertHistoryTransactionIdle();
        activeHistoryTransaction = historyTransactionSentinel;
        try {
          restoreDocumentSessionWithinTransaction(transition.rollbackSession, undefined, token);
        } finally {
          activeHistoryTransaction = null;
        }
        if (!editorDocumentSessionsEqual(get().captureDocumentSession(), transition.rollbackSession)
          || (transition.rollbackSession.document && (get().savedSelections[transition.rollbackSession.document.id] ?? EMPTY_SAVED_SELECTIONS) !== transition.rollbackSavedSelectionEntries)) {
          throw new Error('Studio publication recovery did not restore the exact document session.');
        }
        try {
          set({ studioPublicationTransitionQuarantine: null });
        } catch (error) {
          if (get().studioPublicationTransitionQuarantine !== null) {
            throw error;
          }
        }
        // `set` synchronously notifies subscribers. Audit after the clear so a
        // subscriber cannot swap the restored session, reintroduce a stale
        // quarantine, or replace the held transition underneath this release.
        if (activeDocumentTransition !== transition
          || transition.phase !== 'recovering'
          || get().studioPublicationTransitionQuarantine !== null
          || (!editorDocumentSessionsEqual(get().captureDocumentSession(), transition.rollbackSession)
          || (transition.rollbackSession.document && (get().savedSelections[transition.rollbackSession.document.id] ?? EMPTY_SAVED_SELECTIONS) !== transition.rollbackSavedSelectionEntries))) {
          throw new Error('Studio publication recovery changed while its release was being published.');
        }
        activeDocumentTransition = null;
      } catch (error) {
        // Recovering is a mutation phase too. Return to the held quarantine on
        // every failure, including a subscriber exception after publication.
        if (activeDocumentTransition === transition) {
          restoreHeldStudioPublicationQuarantine(transition);
        }
        throw error;
      }
    },
    assertDocumentTransitionIdle: () => {
      assertDocumentTransitionAllowed();
    },
    captureDocumentSession: () => {
      flushPendingRasterCommit();
      retireActiveMaskPropertiesDraftToBefore();
      const state = get();

      return {
        document: state.document,
        dirty: state.dirty,
        savedProjectName: state.savedProjectName,
        savedProjectDestination: state.savedProjectDestination,
        viewport: state.viewport,
        viewportBox: state.measuredCanvasSize,
        viewportFollowsCanvas: state.viewportFollowsCanvas,
        activeLayerId: state.activeLayerId,
        selectedLayerIds: state.selectedLayerIds,
        history: state.history,
        layerThumbnails: state.layerThumbnails,
        pendingInitialFit: state.pendingInitialFit,
        opacityDraft: state.opacityDraft?.phase === 'active' ? conflictLayerOpacityDraft(state.opacityDraft) : state.opacityDraft,
        effectDraft: state.effectDraft?.phase === 'active' ? conflictEffectDraft(state.effectDraft) : state.effectDraft,
        selectedEffectId: state.selectedEffectId,
        activeEditTarget: state.activeEditTarget,
        quickMaskActive: state.quickMaskActive,
        channelTarget: state.channelTarget,
        lastPickedColor: state.lastPickedColor,
        lastPickedColorContext: state.lastPickedColorContext,
        compareEffectsEnabled: state.compareEffectsEnabled,
        compareEffectsSplit: state.compareEffectsSplit,
        compareEffectsPeek: state.compareEffectsPeek,
        effectSoloTarget: state.effectSoloTarget,
        documentStartContext: state.documentStartContext,
      };
    },
    acquireDocumentIsolation: (documentId, options = {}) => {
      // A tab transition has its own exact capability and rollback witness.
      // Never overlap it with the permissive/strict automation authority.
      assertDocumentTransitionAllowed();
      flushPendingRasterCommit();
      retireActiveMaskPropertiesDraftToBefore();
      const document = get().document;

      if (!document || document.id !== documentId) {
        throw new Error('The requested automation document is no longer active.');
      }

      if (activeDocumentIsolation !== null) {
        throw new Error('Another automation variant is still restoring the active document.');
      }

      assertEffectDraftSettled();
      const token = Object.freeze({}) as DocumentIsolationToken;
      activeDocumentIsolation = {
        token,
        documentId,
        mode: options.mode ?? 'strict',
        phase: 'running',
        ownedDocuments: new Set([document]),
        sourceHistory: get().history,
      };

      try {
        set({ automationDocumentIsolationActive: true, automationIsolationQuarantine: null });
        if (!get().automationDocumentIsolationActive) {
          throw new Error('Document-isolation acquisition was not published by the host.');
        }
      } catch (error) {
        // Opening a transient tab happened before this capability could be
        // installed. A subscriber failure therefore fails closed: keep the
        // capability quarantined and restore the public guard instead of
        // leaving an editable, unowned transient document behind.
        activeDocumentIsolation.phase = 'quarantined';
        try {
          set({
            automationDocumentIsolationActive: true,
            automationIsolationQuarantine: { documentId, reason: 'restore-integrity-failed' },
          });
        } catch (quarantineError) {
          throw new CleanupAggregateError([error, quarantineError], 'Could not acquire document isolation safely.');
        }
        throw error;
      }

      return token;
    },
    releaseDocumentIsolation: (token, postcondition, finalize) => {
      if (!isActiveIsolationToken(token)) {
        throw new Error('The document-isolation capability is not active.');
      }
      if (activeDocumentIsolation?.phase !== 'running') {
        throw new Error('Automation recovery is required before editing can continue.');
      }
      if (typeof postcondition !== 'function') {
        throw new Error('A document-isolation release postcondition is required.');
      }
      activeDocumentIsolation.phase = 'releasing';
      try {
        set({ automationDocumentIsolationActive: false, automationIsolationQuarantine: null });
        if (get().automationDocumentIsolationActive !== false) {
          throw new Error('Automation isolation release did not publish its public guard.');
        }
        if (!postcondition()) {
          throw new Error('Automation isolation release postcondition failed.');
        }
        finalize?.();
      } catch (error) {
        // Best effort retry: a subscriber can throw after Zustand has applied
        // the state, but host adapters may also throw before publication.
        try {
          activeDocumentIsolation.phase = 'quarantined';
          set({
            automationDocumentIsolationActive: true,
            automationIsolationQuarantine: { documentId: activeDocumentIsolation.documentId, reason: 'restore-integrity-failed' },
          });
        } catch (retryError) {
          throw new CleanupAggregateError([error, retryError], 'Could not release document isolation.');
        }
        throw error;
      }
      activeDocumentIsolation = null;
      const held = viewHeldForRelease;
      viewHeldForRelease = null;
      // The release has already succeeded: a subscriber that throws here must not report it as failed.
      try {
        if (held && get().document === held.replayed) keepViewAfterReplay(held.command, held.history, held.before);
      } catch { /* The kept view was published before the subscriber ran. */ }
    },
    assertDocumentIsolation: (token) => {
      if (!isActiveIsolationToken(token)) {
        throw new Error('The document-isolation capability is not active.');
      }
    },
    assertDocumentMutationAuthority: (token) => {
      assertDocumentMutationAllowed(token);
    },
    isolationOwnsDocument: (token, document) =>
      isActiveIsolationToken(token)
      && activeDocumentIsolation?.phase === 'running'
      && activeDocumentIsolation.ownedDocuments.has(document),
    quarantineDocumentIsolation: (token, reason) => {
      if (!isActiveIsolationToken(token)) {
        throw new Error('The document-isolation capability is not active.');
      }
      const isolation = activeDocumentIsolation;
      if (!isolation) {
        throw new Error('The document-isolation capability is not active.');
      }
      isolation.phase = 'quarantined';
      set({
        automationDocumentIsolationActive: true,
        automationIsolationQuarantine: { documentId: isolation.documentId, reason },
      });
    },
    parkDocumentSession: (session) => {
      const document = session.document;
      const selection = document?.selection;
      if (!document || !selection || document === get().document) return false;
      const rollback = activeDocumentTransition?.rollbackSession;
      if (rollback?.document === document || activeDocumentIsolation?.ownedDocuments.has(document)) return false;
      const { history } = session;
      // History documents a paint or other non-selection step left on this same Selection object (ADR 0258 draft,
      // "Paint after a selection"). They are parked on the same snapshot, so none keeps the Float32 alive. Reuse the
      // endpoint a selection command already made for one of them: one encode, and it already bills its commands.
      const sharing = historyDocumentsSharingSelection(history, selection)
        .filter((shared) => shared !== document && shared !== get().document && rollback?.document !== shared
          && !activeDocumentIsolation?.ownedDocuments.has(shared));
      const endpoint = [document, ...sharing].map(existingSelectionHistoryEndpoint)
        .find((existing): existing is SelectionHistoryEndpoint => existing !== null) ?? selectionHistoryEndpoint(document);
      const estimateBefore = estimateRetainedMemory(history.undoStack, history.redoStack);
      if (!endpoint.compacted && !endpoint.compact()) return false;
      const retained = endpoint.retainedBuffer();
      if (!retained) return false;
      // Commands that billed the Float32 directly (documentPairSelectionBuffers) would keep its buffer alive.
      const floatBuffer = selection.data.buffer;
      for (const command of [...history.undoStack, ...history.redoStack]) {
        const buffers = command.retainedSelectionBuffers;
        if (!buffers?.some((descriptor) => descriptor.buffer === floatBuffer) || Object.isFrozen(command)) continue;
        command.retainedSelectionBuffers = buffers.map((descriptor) => (descriptor.buffer === floatBuffer ? retained : descriptor));
      }
      // Correct the session's cached total in place (the history object keeps its identity, which dirty tracking and
      // session equality compare).
      const released = estimateBefore - estimateRetainedMemory(history.undoStack, history.redoStack);
      if (released > 0 && Number.isSafeInteger(history.estimatedMemoryBytes) && !Object.isFrozen(history)) {
        history.estimatedMemoryBytes = Math.max(0, history.estimatedMemoryBytes - released);
      }
      const snapshot = {
        width: selection.width,
        height: selection.height,
        bounds: selection.bounds ? { ...selection.bounds } : null,
        feather: selection.feather,
        blockSummary: getSelectionBlockSummary(selection),
        ...(endpoint.snapshotStorage ? { storage: { ...endpoint.snapshotStorage } } : {}),
        bytes: new Uint8Array(retained.buffer),
      };
      for (const shared of sharing) parkDocumentSelection(shared, snapshot);
      return parkDocumentSelection(document, snapshot);
    },
    restoreDocumentSession: (session, isolationToken, transitionToken) => {
      assertHistoryTransactionIdle();
      settleRasterEditsBeforeDocumentIsReplaced();
      retireActiveMaskPropertiesDraftToBefore();
      assertDocumentMutationAllowed(isolationToken, transitionToken);
      assertEffectDraftSettled();
      activeHistoryTransaction = historyTransactionSentinel;
      try {
        restoreDocumentSessionWithinTransaction(session, isolationToken, transitionToken);
      } finally {
        activeHistoryTransaction = null;
      }
      // Nothing is loaded back from disk here. Ask and the isolation rollback visit tabs without undoing, and
      // decoding the steps beside the cursor on every return blocked the main thread for over a second on a
      // large photo. A press made before its step arrives waits for it (waitForSpilledHistorySteps).
    },
    withRevertedDocumentState: async <T,>(work: (isolationToken: DocumentIsolationToken) => Promise<T> | T): Promise<T> => {
      const source = get().captureDocumentSession();

      if (!source.document) {
        throw new Error('Open or create a document before running an automation variant.');
      }

      const sourceWorkspace = {
        backgroundColor: get().backgroundColor,
        foregroundColor: get().foregroundColor,
        historyMemoryWarning: get().historyMemoryWarning,
        documentByteAdmissionWarning: get().documentByteAdmissionWarning,
        recentColors: get().recentColors,
      };
      // Resource command closures intentionally read the live bridge so normal
      // undo/redo follows a recovered canvas. A disposable variant cannot make
      // that tradeoff: its inverse and retirement must prove they still own the
      // exact runtime that produced the branch, or leave it quarantined.
      const sourceResourceBridge = get().resourceBridge;
      const isolationToken = get().acquireDocumentIsolation(source.document.id, { mode: 'permissive' });
      let result: T | undefined;
      // A flag, not `workError` truthiness: a reasonless rejection must not resolve as success.
      let workFailed = false;
      let workError: unknown;
      const cleanupErrors: unknown[] = [];

      // This boundary starts immediately after acquisition.  In particular, a
      // subscriber that throws while we install the disposable history must not
      // strand the capability or replace the caller's source history.
      try {
        // The source history must remain completely untouched: variant commands
        // may coalesce, clear redo, and trim by memory/depth. An unbounded,
        // disposable branch isolates those effects and is cleared after undo.
        set({
          history: createHistoryState(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
          historyMemoryWarning: null,
          documentByteAdmissionWarning: null,
        });
        result = await work(isolationToken);
      } catch (error) {
        workFailed = true;
        workError = error;
      } finally {
        let inverseRollbackFailed = false;
        let branchIntegrityFailed = false;
        const variantResourceBridgeIsIntact = (): boolean => get().resourceBridge === sourceResourceBridge;
        let branch = get().history;
        const publicBranch = branch;

        // Inverse publication, branch disposal, and source restoration are one
        // non-reentrant history transition. A revision subscriber must never be
        // able to insert a completed command into this stale rollback branch.
        activeHistoryTransaction = historyTransactionSentinel;
        try {
        if (!variantResourceBridgeIsIntact()) {
          inverseRollbackFailed = true;
          branchIntegrityFailed = true;
          cleanupErrors.push(new Error('Automation isolation lost its resource runtime while reverting the variant branch.'));
        }
        while (!inverseRollbackFailed && branch.undoStack.length > 0) {
          const command = branch.undoStack[branch.undoStack.length - 1];

          if (!command) {
            break;
          }

          try {
            // Do not move a command to redo until its inverse completed. If a
            // GPU inverse fails, older commands depend on its still-applied
            // state and must remain untouched in undo order.
            historyCommandsInFlight.add(command);
            command.undo();
          } catch (error) {
            inverseRollbackFailed = true;
            cleanupErrors.push(error);
            break;
          } finally {
            historyCommandsInFlight.delete(command);
          }

          const documentWitness = completedDocumentCommandWitnesses.get(command);
          const resourceWitness = completedResourceCommandWitnesses.get(command);
          const expectedDocument = documentWitness?.before ?? resourceWitness?.undoDocument;
          if (get().history !== publicBranch
            || !variantResourceBridgeIsIntact()
            || (resourceWitness && (!resourceWitness.undoDocument || get().document !== resourceWitness.undoDocument))
            || (documentWitness && get().document !== expectedDocument)) {
            inverseRollbackFailed = true;
            branchIntegrityFailed = true;
            cleanupErrors.push(new Error('Automation isolation integrity check failed while reverting the variant branch.'));
            break;
          }

          const undo = undoCommand(branch);
          branch = undo.history;
        }

        if (!inverseRollbackFailed) {
          // The local `branch` has moved every command to redo, but the public
          // store still points at the pre-undo branch. Detach it before any
          // disposer runs: cleanup hooks are arbitrary code and may otherwise
          // call undo against already-inverted variant commands.
          let detachError: unknown = null;
          let detachedHistory: HistoryState | null = null;
          try {
            detachedHistory = detachHistory(publicBranch);
            set({ history: detachedHistory });
          } catch (error) {
            detachError = error;
          }

          if (detachedHistory === null || get().history !== detachedHistory) {
            inverseRollbackFailed = true;
            branchIntegrityFailed = true;
            cleanupErrors.push(new Error('Automation isolation integrity check failed while detaching the variant branch.'));
          } else {
            try {
              disposeCommandsThatRemainDetached([...branch.undoStack, ...branch.redoStack]);
            } catch (error) {
              // Resource disposal is best effort. It is reported, but successful
              // inverse operations still permit exact source restoration.
              cleanupErrors.push(error);
            }
            if (!variantResourceBridgeIsIntact()) {
              inverseRollbackFailed = true;
              branchIntegrityFailed = true;
              cleanupErrors.push(new Error('Automation isolation lost its resource runtime while retiring the variant branch.'));
            }
          }
          if (detachError) {
            cleanupErrors.push(detachError);
          }
        } else if (!branchIntegrityFailed) {
          try {
            // Keep the branch and its backing resources quarantined in state.
            // Publishing the source model or releasing the capability here
            // would falsely claim exact rollback after a failed GPU inverse.
            set({ history: branch });
          } catch (error) {
            cleanupErrors.push(error);
          }
        }

        if (!inverseRollbackFailed) {
          try {
            restoreDocumentSessionWithinTransaction(source, isolationToken);
          } catch (error) {
            cleanupErrors.push(error);
          }
          const restored = get();
          const sourceSessionPublished =
            restored.document !== source.document
              ? false
              : restored.dirty === source.dirty
                && restored.savedProjectName === source.savedProjectName
                && restored.viewport === source.viewport
                && restored.activeLayerId === source.activeLayerId
                && stringListsEqual(restored.selectedLayerIds, source.selectedLayerIds)
                && restored.history === source.history
                && restored.layerThumbnails === source.layerThumbnails
                && restored.pendingInitialFit === source.pendingInitialFit
                && restored.opacityDraft === source.opacityDraft
                && restored.effectDraft === source.effectDraft
                && restored.selectedEffectId === source.selectedEffectId
                && restored.activeEditTarget === source.activeEditTarget
                && restored.quickMaskActive === source.quickMaskActive
                && restored.lastPickedColor === source.lastPickedColor
                && restored.lastPickedColorContext === source.lastPickedColorContext
                && restored.compareEffectsEnabled === source.compareEffectsEnabled
                && restored.compareEffectsSplit === source.compareEffectsSplit
                && restored.compareEffectsPeek === source.compareEffectsPeek
                && restored.effectSoloTarget === source.effectSoloTarget
                && restored.documentStartContext === source.documentStartContext;
          if (!sourceSessionPublished) {
            cleanupErrors.push(new Error('Automation isolation integrity check failed while restoring the source session.'));
          }
          try {
            set(sourceWorkspace);
          } catch (error) {
            cleanupErrors.push(error);
          }
          const restoredWorkspace = get();
          const sourceWorkspacePublished =
            restoredWorkspace.backgroundColor !== sourceWorkspace.backgroundColor
              ? false
              : restoredWorkspace.foregroundColor === sourceWorkspace.foregroundColor
                && restoredWorkspace.historyMemoryWarning === sourceWorkspace.historyMemoryWarning
                && restoredWorkspace.documentByteAdmissionWarning === sourceWorkspace.documentByteAdmissionWarning
                && restoredWorkspace.recentColors === sourceWorkspace.recentColors;
          const sourceResourceRuntimePublished = variantResourceBridgeIsIntact();
          if (!sourceWorkspacePublished) {
            cleanupErrors.push(new Error('Automation isolation integrity check failed while restoring the source workspace.'));
          }
          if (!sourceResourceRuntimePublished) {
            cleanupErrors.push(new Error('Automation isolation integrity check failed while restoring the source resource runtime.'));
          }
          if (sourceSessionPublished && sourceWorkspacePublished && sourceResourceRuntimePublished) {
            try {
              get().releaseDocumentIsolation(isolationToken, () => {
                const current = get();
                return editorDocumentSessionsEqual(current.captureDocumentSession(), source)
                  && current.backgroundColor === sourceWorkspace.backgroundColor
                  && current.foregroundColor === sourceWorkspace.foregroundColor
                  && current.historyMemoryWarning === sourceWorkspace.historyMemoryWarning
                  && current.documentByteAdmissionWarning === sourceWorkspace.documentByteAdmissionWarning
                  && current.recentColors === sourceWorkspace.recentColors;
              });
            } catch (error) {
              cleanupErrors.push(error);
            }
          } else {
            try {
              get().quarantineDocumentIsolation(isolationToken, 'restore-integrity-failed');
            } catch (error) {
              cleanupErrors.push(error);
            }
          }
        } else {
          try {
            get().quarantineDocumentIsolation(isolationToken, branchIntegrityFailed ? 'restore-integrity-failed' : 'inverse-rollback-failed');
          } catch (error) {
            cleanupErrors.push(error);
          }
          cleanupErrors.push(new Error('Automation rollback did not complete; the isolated branch remains quarantined for recovery.'));
        }
        } finally {
          activeHistoryTransaction = null;
        }
      }

      if (workFailed && cleanupErrors.length > 0) {
        throw new CleanupAggregateError([workError, ...cleanupErrors], 'Automation variant failed and cleanup was incomplete.');
      }
      if (workFailed) throw workError;
      if (cleanupErrors.length > 0) {
        throw new CleanupAggregateError(cleanupErrors, 'Automation variant cleanup was incomplete.');
      }

      return result as T;
    },
    disposeDocumentSession: (session, transitionToken) => {
      if (session.document && session.document.id === get().document?.id) {
        flushPendingRasterCommit();
      }
      const transition = activeDocumentTransition;
      if (transition === null) {
        if (transitionToken !== undefined) {
          throw new Error('The document-transition capability is not active.');
        }
      } else {
        if (transitionToken !== transition.token) {
          throw new Error(transition.phase === 'running'
            ? 'A document tab is still loading; wait before changing the editor document.'
            : 'Studio publication recovery is required before editing can continue.');
        }
        if (transition.phase !== 'running') {
          throw new Error('Studio publication recovery is required before editing can continue.');
        }
        // Captured sessions retain the exact source document/history/resource
        // identities needed to recover this transition. Reject both the
        // object and any snapshot that aliases those disposable resources.
        const rollback = transition.rollbackSession;
        if (session === rollback
          || (session.document !== null && session.document === rollback.document)
          || session.history === rollback.history
          || session.layerThumbnails === rollback.layerThumbnails) {
          throw new Error('The document-transition rollback session cannot be disposed.');
        }
      }
      if (session.document) {
        forgetFullResolutionUpgrade(session.document.id);
        groupFolds.forget(session.document.id);
        layerVisibility.forget(session.document.id);
      }
      const errors: unknown[] = [];
      try {
        clearHistoryState(session.history);
      } catch (error) {
        errors.push(error);
      }
      const bridge = get().resourceBridge;

      if (bridge && session.document) {
        for (const layer of session.document.layers) {
          // disposeLayer is intentionally idempotent. Raster layers own a source
          // texture, masked groups/adjustments their mask and one pixel in the
          // same resource entry. Visiting every model id also cleans up a non-raster
          // backing texture left by an older document version.
          try {
            bridge.disposeLayer(layer.id);
          } catch (error) {
            errors.push(error);
          }
        }
      }

      if (errors.length > 0) {
        throw new CleanupAggregateError(errors, 'Could not dispose the document session completely.');
      }
    },
    setDocument: (document, options) => {
      assertHistoryTransactionIdle();
      // Checked before the stroke is rolled back too: a refused replacement must leave a stroke in progress alone.
      assertDocumentReplacementAllowed(options?.isolationToken, options?.transitionToken);
      settleRasterEditsBeforeDocumentIsReplaced();
      assertDocumentReplacementAllowed(options?.isolationToken, options?.transitionToken);
      const installedDocument = documentWithActiveLayerInvariant(document);
      if (installedDocument) void openCodeLogos(installedDocument.layers);
      if (!installedDocument && options?.initialSavedSelections?.length) throw new Error(SAVED_SELECTION_METADATA_COPY.hydrationOwnership);
      if (options?.initialSavedSelections !== undefined && (!options.transitionToken
        || options.transitionToken !== activeDocumentTransition?.token || activeDocumentTransition.phase !== 'running')) {
        throw new Error(SAVED_SELECTION_METADATA_COPY.hydrationOwnership);
      }
      const initialSavedSelections = options?.initialSavedSelections?.length
        ? [...options.initialSavedSelections] : EMPTY_SAVED_SELECTIONS;
      Object.freeze(initialSavedSelections);
      if (installedDocument && !savedSelectionHistory.plan(get().savedSelections, installedDocument.id,
        initialSavedSelections, savedSelectionRetentionSources())) throw new Error(SAVED_SELECTION_METADATA_COPY.openingCapacity);
      let metadataPrepared = false;
      const publicationErrors: unknown[] = [];
      activeHistoryTransaction = historyTransactionSentinel;
      try {
      documentReplacementEpoch += 1;
      const historyThumbnailCache = nextHistoryThumbnailCache();
      publishCanvasPointer(null);
      set((state) => {
        const canFit = installedDocument !== null && hasMeasuredCanvas(state.canvasSize);
        const savedSelections = installedDocument ? savedSelectionHistory.plan(state.savedSelections, installedDocument.id,
          initialSavedSelections, savedSelectionRetentionSources()) : state.savedSelections;
        if (!savedSelections) throw new Error(SAVED_SELECTION_METADATA_COPY.openingCapacity);

        metadataPrepared = true;
        return {
          savedSelections,
          documentReplacementEpoch,
          document: installedDocument,
          dirty: options?.dirty ?? false,
          savedProjectName: options?.savedProjectName ?? null,
          savedProjectDestination: options?.savedProjectDestination ?? null,
          activeLayerId: installedDocument?.activeLayerId ?? null,
          selectedLayerIds: installedDocument?.activeLayerId ? [installedDocument.activeLayerId] : [],
          vectorSelection: null,
          history: createDocumentHistory(!(options?.dirty ?? false), installedDocument),
          historyThumbnailCache,
          historyThumbnailVersion: 0,
          historyThumbnailCaptureTarget: null,
          historyMemoryWarning: null,
          documentByteAdmissionWarning: null,
          layerThumbnails: {},
          opacityDraft: null,
          effectDraft: null,
          selectedEffectId: null,
          activeEditTarget: installedDocument?.activeLayerId ? { kind: 'layer', layerId: installedDocument.activeLayerId } : null,
          quickMaskActive: false,
          ...CHANNELS_SLICE_RESET,
          lastPickedColor: null,
          lastPickedColorContext: null,
          compareEffectsEnabled: false,
          compareEffectsSplit: 0.5,
          compareEffectsPeek: false,
          effectSoloTarget: null,
          documentStartContext: installedDocument ? (options?.startContext ?? null) : null,
          pendingInitialFit: installedDocument !== null && !canFit,
          viewport: canFit ? fitViewport(installedDocument, state.canvasSize) : state.viewport,
          viewportFollowsCanvas: canFit,
          ...autoLineStrokeFor(state, installedDocument),
        };
      });
      } catch (error) { publicationErrors.push(error); }
      finally { activeHistoryTransaction = null; }
      if (metadataPrepared && (get().document !== installedDocument
          || (installedDocument && (get().savedSelections[installedDocument.id] ?? EMPTY_SAVED_SELECTIONS) !== initialSavedSelections))) {
        throw new Error(SAVED_SELECTION_METADATA_COPY.unconfirmed);
      }
      if (publicationErrors.length > 0) throw publicationErrors[0];
    },
    previewDocument: (document) => {
      assertHistoryTransactionIdle();
      assertDocumentMutationAllowed();
      set((state) => {
        recordIsolationDocument(state, undefined, document);
        return setDocumentForLayerMutation(document, state);
      });
    },
    commitDocumentRevert,
    commitDocumentChange: (label, before, after, options) => {
      if (before === after) {
        return null;
      }

      // `pushCompletedCommand` publishes the unbumped completed document once.
      // Later redo must publish the corresponding committed revision rather than
      // the pre-commit draft captured by the Agent transaction.
      const committedAfter = bumpRevision(after);
      // Only a caller that names its run's start gets one; other keyed commits stay unrecorded.
      const resolved = options?.undoDocument ? resolveGestureUndoOptions(options) : options;
      const undoDocument = resolved?.undoDocument ?? before;
      const top = get().history.undoStack.at(-1);
      const inheritedResources = resolved?.coalesceKey && top?.coalesceKey === resolved.coalesceKey
        ? coalescedResourceHooks.get(top)
        : undefined;
      const beforeSelectedLayerIds = normalizeSelectedLayerIds(before, get().selectedLayerIds);
      const undoSelectedLayerIds = undoDocument === before ? beforeSelectedLayerIds : normalizeSelectedLayerIds(undoDocument, beforeSelectedLayerIds);
      const afterSelectedLayerIds = normalizeSelectedLayerIds(
        committedAfter,
        options?.selectedLayerIdsAfter
          ?? (committedAfter.activeLayerId === before.activeLayerId
            ? beforeSelectedLayerIds
            : committedAfter.activeLayerId ? [committedAfter.activeLayerId] : []),
      );
      let movedSavedSelections: MovedSavedSelections | null = null;
      const command: Command = {
        label,
        do: () => {
          inheritedResources?.redo();
          setDocumentFromCommand(committedAfter, options?.isolationToken, afterSelectedLayerIds, undefined, false, (state) => savedSelectionMovePatch(state, movedSavedSelections, 'redo'));
          if (inheritedResources?.freshStartContext) set({ documentStartContext: null });
        },
        undo: () => {
          inheritedResources?.undo();
          setDocumentFromCommand(undoDocument, options?.isolationToken, undoSelectedLayerIds, undefined, false, (state) => savedSelectionMovePatch(state, movedSavedSelections, 'undo'));
          if (inheritedResources?.freshStartContext) set({ documentStartContext: inheritedResources.freshStartContext });
        },
        // The pixels it brings back are held on.
        ...(inheritedResources ? { memoryBytes: top?.memoryBytes, structuralSnapshot: top?.structuralSnapshot } : {}),
        ...(options?.recipeMintWitness ? { recipeMintWitness: undefined } : {}),
      };
      if (options?.recipeMintWitness) command.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(options.recipeMintWitness, before, committedAfter, command) ?? undefined;
      completedDocumentCommandWitnesses.set(command, {
        before: undoDocument,
        after: committedAfter,
        initialPublishedAfter: null,
        resourceReplayPublication: null,
      });
      if (options?.undoDocument && resolved?.coalesceKey) gestureUndoDocuments.set(command, undoDocument);
      if (inheritedResources) coalescedResourceHooks.set(command, inheritedResources);
      movedSavedSelections = savedSelectionHistory.followPublishing(get().savedSelections, command, before.id, savedSelectionRetentionSources);
      return pushCompletedCommand(command, resolved, after, before, afterSelectedLayerIds, undefined, undefined, undefined, undefined, movedSavedSelections);
    },
    commitCompletedDocumentResourceCommand: (label, before, after, redo, undo, backupIds, memoryBytes, options) => {
      const refitViewport = (options?.fitViewportOnSizeChange === true && (before.width !== after.width || before.height !== after.height))
        || (options?.fitViewportOnAspectChange === true && before.width * after.height !== after.width * before.height);
      const replayRecovery = options?.resourceReplayRecovery
        ? Object.freeze({
          compensateRedo: options.resourceReplayRecovery.compensateRedo,
          compensateUndo: options.resourceReplayRecovery.compensateUndo,
          verifyPublishedRedo: options.resourceReplayRecovery.verifyPublishedRedo,
          verifyPublishedUndo: options.resourceReplayRecovery.verifyPublishedUndo,
        })
        : undefined;
      const committedAfter = bumpRevision(after);
      const beforeSelectedLayerIds = normalizeSelectedLayerIds(before, get().selectedLayerIds);
      const afterSelectedLayerIds = normalizeSelectedLayerIds(
        committedAfter,
        options?.selectedLayerIdsAfter
          ?? (committedAfter.activeLayerId === before.activeLayerId
            ? beforeSelectedLayerIds
            : committedAfter.activeLayerId ? [committedAfter.activeLayerId] : []),
      );
      const commandWitness: CompletedDocumentCommandWitness = {
        before,
        after: committedAfter,
        refitViewport,
        supportsIsolatedResourceReplay: options?.isolationToken !== undefined && (!replayRecovery || options.deferHistoryCleanup !== undefined),
        initialPublishedAfter: null,
        resourceReplayPublication: null,
      };
      let movedSavedSelections: MovedSavedSelections | null = null;
      let replayDirection: 'redo' | 'undo' | null = null;
      const replay = (
        direction: 'redo' | 'undo',
        mutateResources: () => void,
        target: Document,
        selectedLayerIds: readonly string[],
      ): void => {
        const isolationToken = options?.isolationToken;
        if (isolationToken === undefined && !replayRecovery) {
          mutateResources();
          setDocumentFromCommand(target, undefined, selectedLayerIds, undefined, refitViewport, (state) => savedSelectionMovePatch(state, movedSavedSelections, direction));
          return;
        }

        const transaction = activeHistoryTransaction;
        if (transaction === null) {
          if (replayRecovery) {
            throw new Error('Recovery-enabled document resource commands can only be replayed by History.');
          }
          // Preserve the established direct-call behavior while the original
          // strict capability is live. Once it is released, the stale token
          // rejects before any retained resource callback can run.
          assertDocumentMutationAllowed(isolationToken);
          mutateResources();
          setDocumentFromCommand(target, isolationToken, selectedLayerIds, undefined, refitViewport, (state) => savedSelectionMovePatch(state, movedSavedSelections, direction));
          return;
        }

        const replayToken = activeHistoryReplay?.isolationToken;
        const predecessor = get().document;
        const assertReplayAdmitted = (): void => {
          const replay = activeHistoryReplay;
          const history = get().history;
          const currentDocument = get().document;
          const ownsTransaction = completedDocumentCommandWitnesses.get(transaction) === commandWitness;
          const ownsReplay = replay?.command === transaction
            && replay.direction === direction
            && replay.sourceHistory === history
            && replay.phase === 'replaying';
          // A neighboring replay or layer focus change can republish the same
          // History checkpoint. Once replay starts, its predecessor must stay exact.
          const isExpectedDirection = direction === 'undo'
            ? history.undoStack[history.undoStack.length - 1] === transaction
              && (documentMatchesHistoryCheckpoint(currentDocument, commandWitness.after)
                || documentMatchesHistoryCheckpoint(currentDocument, commandWitness.initialPublishedAfter))
            : history.redoStack[history.redoStack.length - 1] === transaction
              && documentMatchesHistoryCheckpoint(currentDocument, commandWitness.before);
          if (!ownsTransaction || !ownsReplay || !isExpectedDirection || currentDocument !== predecessor
            || (replayToken ? !commandWitness.supportsIsolatedResourceReplay || !isActiveIsolationToken(replayToken) : activeDocumentIsolation !== null)) {
            throw new Error('An undo or redo transition is already running.');
          }
        };

        if (replayDirection !== null) {
          throw new Error('An undo or redo transition is already running.');
        }
        assertReplayAdmitted();

        replayDirection = direction;
        commandWitness.resourceReplayPublication = null;
        try {
          try {
            // The active History replay owns this direction. The original
            // commit's isolation token never authorizes a later replay.
            assertDocumentMutationAllowed(replayToken);
            const callbackResult: unknown = mutateResources();
            if (replayRecovery) {
              assertSynchronousDocumentResourceReplayCallbackResult(callbackResult);
            }
            assertReplayAdmitted();
            let modelPublicationError: unknown | null = null;
            try {
              setDocumentFromCommand(target, replayToken, selectedLayerIds, undefined, refitViewport, (state) => savedSelectionMovePatch(state, movedSavedSelections, direction));
            } catch (error) {
              modelPublicationError = error;
            }

            if (replayRecovery && get().document === target) {
              const modelHistory = get().history;
              const verify = direction === 'redo'
                ? replayRecovery.verifyPublishedRedo
                : replayRecovery.verifyPublishedUndo;
              const assertModelBoundary = (): void => {
                const activeReplay = activeHistoryReplay;
                const state = get();
                if (activeHistoryTransaction !== transaction
                  || completedDocumentCommandWitnesses.get(transaction) !== commandWitness
                  || activeReplay?.command !== transaction
                  || activeReplay.direction !== direction
                  || activeReplay.phase !== 'replaying'
                  || replayDirection !== direction
                  || state.document !== target
                  || state.history !== modelHistory
                  || (replayToken ? !isActiveIsolationToken(replayToken) : activeDocumentIsolation !== null)) {
                  throw new Error('Document resource replay lost its model publication boundary.');
                }
              };
              try {
                assertModelBoundary();
                const verificationResult: unknown = verify();
                assertSynchronousDocumentResourceReplayCallbackResult(verificationResult);
                assertModelBoundary();
              } catch (verificationError) {
                const errors = [
                  ...(modelPublicationError !== null ? [modelPublicationError] : []),
                  verificationError,
                  ...quarantineCompletedDocumentResourceReplay(commandWitness.before.id),
                ];
                throw new CleanupAggregateError(
                  errors,
                  'Document resource replay was published, but resource verification failed.',
                );
              }
              commandWitness.resourceReplayPublication = { direction, target, verify };
              const activeReplay = activeHistoryReplay;
              if (activeReplay) activeReplay.phase = 'model-verified';
            }
            if (modelPublicationError !== null) throw modelPublicationError;
            if (replayRecovery && get().document !== target) {
              throw new Error('Document resource replay lost its exact published model.');
            }
          } catch (error) {
            if (activeHistoryReplay?.terminalFailure) throw error;
            const callbackCompletionUncertain = error instanceof UncertainDocumentResourceReplayCallbackError;
            if (!replayRecovery || (!callbackCompletionUncertain && get().document === target)) {
              // Zustand applies a target model before notifying subscribers.
              // Its exact identity therefore proves the direction committed;
              // the outer History transition owns cursor reconciliation.
              throw error;
            }

            const recoveryErrors: unknown[] = [error];
            let restored = false;
            if (!callbackCompletionUncertain && get().document === predecessor) {
              try {
                const compensate = direction === 'redo'
                  ? replayRecovery.compensateRedo
                  : replayRecovery.compensateUndo;
                const compensationResult: unknown = compensate();
                assertSynchronousDocumentResourceReplayCallbackResult(compensationResult);
                assertReplayAdmitted();
                if (get().document !== predecessor) {
                  throw new Error('Document resource replay compensation changed the model predecessor.');
                }
                restored = true;
              } catch (compensationError) {
                recoveryErrors.push(compensationError);
              }
            } else if (!callbackCompletionUncertain) {
              recoveryErrors.push(new Error('Document resource replay lost its exact model predecessor.'));
            }

            if (restored) {
              throw error;
            }
            recoveryErrors.push(...quarantineCompletedDocumentResourceReplay(commandWitness.before.id));
            throw new CleanupAggregateError(
              recoveryErrors,
              'Document resource replay failed and recovery is required.',
            );
          }
        } finally {
          replayDirection = null;
        }
      };
      // A resource-backed model change can carry the old adjustments in its pixels.
      // Record which nodes it retires so absence alone never authorizes replay.
      let rasterizedAdjustments: AdjustmentNode[] | undefined;
      if (before.id === after.id && before.layers !== after.layers && before.layers.some(layer => layer.effects.length > 0)) {
        const survivingIds = new Set(after.layers.flatMap(layer => layer.effects.map(node => node.id)));
        rasterizedAdjustments = before.layers.flatMap(layer => layer.effects.filter(node => !survivingIds.has(node.id)));
      }
      // After a flip or a turn the picture lies elsewhere at the same size: Reselect would mark the wrong part of it.
      const movesPicture = isPublishingPointMove();
      const forgetMovedSelection = () => {
        if (movesPicture && get().droppedSelection?.documentId === before.id) set({ droppedSelection: null });
      };
      const command: Command =
        {
          label,
          do: () => {
            replay('redo', redo, committedAfter, afterSelectedLayerIds);
            forgetMovedSelection();
          },
          undo: () => {
            replay('undo', undo, before, beforeSelectedLayerIds);
            forgetMovedSelection();
          },
          memoryBytes,
          structuralSnapshot: (memoryBytes ?? 0) > 0 || options?.spillController ? true : undefined,
          ...(rasterizedAdjustments?.length ? { rasterizedAdjustments } : {}),
          spill: options?.spillController,
          dispose: disposeCompletedDocumentResourceCommandRetainedData(backupIds, options),
          coalesceKey: options?.coalesceKey,
          ...(options?.recipeMintWitness ? { recipeMintWitness: undefined } : {}),
        };
      if (options?.recipeMintWitness) command.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(options.recipeMintWitness, before, committedAfter, command) ?? undefined;
      completedDocumentCommandWitnesses.set(command, commandWitness);
      movedSavedSelections = savedSelectionHistory.followPublishing(get().savedSelections, command, before.id, savedSelectionRetentionSources);
      // Resource callers may already have performed a GPU mutation before
      // publication. Their established recovery/retirement path owns that
      // case, so the model-only exact-predecessor fence is not applicable.
      const witness = pushCompletedCommand(command, options, after, undefined, afterSelectedLayerIds, undefined, undefined, undefined, undefined, movedSavedSelections);
      if (witness) forgetMovedSelection();
      return witness;
    },
    commitCompletedResourceCommand: (label, redo, undo, backupIds, memoryBytes, options) => {
      flushPendingRasterCommit();
      const publication: CompletedResourceCommandWitness = {
        predecessor: get().document,
        initialPublishedAfter: null,
        undoDocument: null,
        redoDocument: null,
      };
      const command: Command = {
        label,
        do: () => {
          publication.redoDocument = null;
          const predecessor = get().document;
          const restoresCheckpoint = documentMatchesHistoryCheckpoint(predecessor, publication.predecessor);
          redo();
          bumpCurrentDocument(options?.isolationToken, (document) => {
            publication.redoDocument = document;
            if (restoresCheckpoint && publication.initialPublishedAfter && document) {
              linkDocumentHistoryCheckpoint(publication.initialPublishedAfter, document);
            }
            if (predecessor && document) linkPublishedDocumentPair(predecessor, document);
          });
        },
        undo: () => {
          publication.undoDocument = null;
          const predecessor = get().document;
          const restoresCheckpoint = documentMatchesHistoryCheckpoint(predecessor, publication.initialPublishedAfter);
          undo();
          bumpCurrentDocument(options?.isolationToken, (document) => {
            publication.undoDocument = document;
            if (restoresCheckpoint && publication.predecessor && document) {
              linkDocumentHistoryCheckpoint(publication.predecessor, document);
            }
            if (restoresCheckpoint && document && activeHistoryReplay?.command === activeHistoryTransaction
              && activeHistoryReplay.direction === 'undo' && activeHistoryReplay.phase === 'replaying') {
              activeHistoryReplay.publishedUndoDocument = document;
            }
            if (predecessor && document) linkPublishedDocumentPair(predecessor, document);
          });
        },
        memoryBytes,
        spill: options?.spillController,
        dispose: disposeCompletedDocumentResourceCommandRetainedData(backupIds, options),
        coalesceKey: options?.coalesceKey,
      };
      completedResourceCommandWitnesses.set(command, publication);
      return pushCompletedCommand(command, options);
    },
    markDocumentDirty: () => {
      assertHistoryTransactionIdle();
      assertDocumentMutationAllowed();
      cleanHistory.invalidate(get().history);
      bumpCurrentDocument();
    },
    forgetDocumentSave: (history) => {
      cleanHistory.forget(history);
      // The document object stays the same, so a save of it that is still running can finish.
      if (get().history === history) set({ dirty: true, savedProjectDestination: null });
    },
    markDocumentSaved: (projectName, destination, expected) => {
      assertDocumentMutationAllowed();
      set((state) => {
        if (expected && (state.document !== expected.document
          || (state.savedSelections[expected.document.id] ?? EMPTY_SAVED_SELECTIONS) !== expected.savedSelections)) {
          throw new Error(SAVED_SELECTION_METADATA_COPY.stale);
        }
        const complete = expected?.complete !== false;
        // The file now lacks a mask. Leaving the older clean marker would let Undo mark the photo saved, and autosave would then delete the mask's only copy.
        if (!complete) cleanHistory.invalidate(state.history);
        else if (destination !== 'downloaded') cleanHistory.save(state.history, state.document);
        return {
          dirty: !complete || (destination === 'downloaded' ? state.dirty : false),
          savedProjectName: projectName === undefined ? state.savedProjectName : projectName,
          savedProjectDestination: destination === undefined ? state.savedProjectDestination : destination,
        };
      });
    },
    newDocument: (width, height) => {
      assertHistoryTransactionIdle();
      // Checked before the stroke is rolled back too: a refused replacement must leave a stroke in progress alone.
      assertDocumentReplacementAllowed();
      settleRasterEditsBeforeDocumentIsReplaced();
      assertDocumentReplacementAllowed();
      documentReplacementEpoch += 1;
      const document = createBlankDocument(width, height);
      const historyThumbnailCache = nextHistoryThumbnailCache();
      activeHistoryTransaction = historyTransactionSentinel;
      try {
      publishCanvasPointer(null);
      set((state) => {
        const canFit = hasMeasuredCanvas(state.canvasSize);

        return {
          documentReplacementEpoch,
          document,
          dirty: true,
          savedProjectName: null,
          savedProjectDestination: null,
          activeLayerId: document.activeLayerId,
          selectedLayerIds: document.activeLayerId ? [document.activeLayerId] : [],
          vectorSelection: null,
          history: createDocumentHistory(false),
          historyThumbnailCache,
          historyThumbnailVersion: 0,
          historyThumbnailCaptureTarget: null,
          historyMemoryWarning: null,
          documentByteAdmissionWarning: null,
          layerThumbnails: {},
          opacityDraft: null,
          effectDraft: null,
          selectedEffectId: null,
          activeEditTarget: document.activeLayerId ? { kind: 'layer', layerId: document.activeLayerId } : null,
          quickMaskActive: false,
          ...CHANNELS_SLICE_RESET,
          lastPickedColor: null,
          lastPickedColorContext: null,
          compareEffectsEnabled: false,
          compareEffectsSplit: 0.5,
          compareEffectsPeek: false,
          effectSoloTarget: null,
          documentStartContext: 'blank-canvas',
          pendingInitialFit: !canFit,
          viewport: canFit ? fitViewport(document, state.canvasSize) : state.viewport,
          viewportFollowsCanvas: canFit,
        };
      });
      } finally {
        activeHistoryTransaction = null;
      }
    },
    resizeCanvas: (width, height, anchor = 'top-left', options) => {
      get().assertDocumentMutationAuthority(options?.isolationToken);
      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));
      const operation: DocumentGeometryOperation = { kind: 'resize-canvas', width: safeWidth, height: safeHeight, anchor };
      const geometryHost = get().resourceBridge?.executeManualDocumentGeometry;
      if (geometryHost && options?.isolationToken === undefined) {
        geometryHost(operation);
        return;
      }
      if (options?.isolationToken === undefined) return;
      settleRasterEditsBeforeHistoryMoves();
      const before = get().document;
      if (before && (before.width !== safeWidth || before.height !== safeHeight) && hasCanvasSizedMaskV1(before)) {
        throw new Error('An automation can’t change the canvas size while a look or a group has a mask. Use Canvas Size in the Image menu, or remove the mask.');
      }

      // Growth admission before any command or resource work. The resize
      // builder is a pure model map, so previewing the after-state here is
      // side-effect free; shrinks always admit.
      const after = before && buildResizedCanvasDocumentV1(before, safeWidth, safeHeight, anchor);
      if (!before || !after || after === before || !admitDocumentGrowthOrWarn(before, after)) return;

      get().commitDocumentChange('Canvas size', before, after, options);
      const resized = get().document;
      const resizeCommand = resized && resized !== before ? publishedCommandsByDocument.get(resized) : undefined;
      if (before && resized && resizeCommand?.label === 'Canvas size') {
        attachHistoryRecordedWitnessV1(resizeCommand, { kind: 'resize-canvas', width: safeWidth, height: safeHeight, anchor, of: { width: before.width, height: before.height } }, before, resized);
      }
    },
    setActiveLayer: (layerId) => {
      flushPendingRasterCommit();
      retireActiveMaskPropertiesDraftToBefore();
      assertDocumentMutationAllowed();
      set((state) => {
        if (!state.document) {
          return { activeLayerId: null, selectedLayerIds: [] };
        }

        const document = setDocumentActiveLayer(state.document, layerId);
        const activeLayerChanged = document.activeLayerId !== state.document.activeLayerId;
        recordIsolationDocument(state, undefined, document);
        linkDocumentHistoryCheckpoint(state.document, document);
        if (document !== state.document) linkPublishedDocumentPair(state.document, document);

        return {
          document,
          activeLayerId: document.activeLayerId,
          selectedLayerIds: document.activeLayerId ? [document.activeLayerId] : [],
          activeEditTarget: document.activeLayerId ? { kind: 'layer' as const, layerId: document.activeLayerId } : null,
          effectSoloTarget: activeLayerChanged ? null : state.effectSoloTarget,
          selectedEffectId: activeLayerChanged ? null : state.selectedEffectId,
        };
      });
    },
    setLayerSelection: (layerIds, requestedActiveLayerId) => {
      flushPendingRasterCommit();
      retireActiveMaskPropertiesDraftToBefore();
      assertDocumentMutationAllowed();
      set((state) => {
        if (!state.document) {
          return { activeLayerId: null, selectedLayerIds: [] };
        }

        const validIds = new Set(state.document.layers.map((layer) => layer.id));
        const requestedIds = layerIds.filter((layerId) => validIds.has(layerId));
        const activeLayerId = requestedActiveLayerId && validIds.has(requestedActiveLayerId)
          ? requestedActiveLayerId
          : state.activeLayerId && requestedIds.includes(state.activeLayerId)
            ? state.activeLayerId
            : requestedIds[requestedIds.length - 1]
              ?? state.document.activeLayerId
              ?? state.document.layers[state.document.layers.length - 1]?.id
              ?? null;
        const document = activeLayerId
          ? setDocumentActiveLayer(state.document, activeLayerId)
          : state.document;
        const activeLayerChanged = document.activeLayerId !== state.document.activeLayerId;
        const selectedLayerIds = normalizeSelectedLayerIds(document, requestedIds, document.activeLayerId);
        recordIsolationDocument(state, undefined, document);
        linkDocumentHistoryCheckpoint(state.document, document);
        if (document !== state.document) linkPublishedDocumentPair(state.document, document);

        return {
          document,
          activeLayerId: document.activeLayerId,
          selectedLayerIds,
          activeEditTarget: document.activeLayerId
            ? { kind: 'layer' as const, layerId: document.activeLayerId }
            : null,
          effectSoloTarget: activeLayerChanged ? null : state.effectSoloTarget,
          selectedEffectId: activeLayerChanged ? null : state.selectedEffectId,
        };
      });
    },
    setCursor: publishCanvasPointer,
    setResourceBridge: (bridge) => {
      if (bridge !== get().resourceBridge) {
        flushPendingRasterCommit();
      }
      setLayerPixelBoundsReader(bridge?.readLayerPixelBounds ?? null);
      setLayerMaskBoundsReader(bridge?.readLayerMaskBounds ?? null);
      setLayerAlphaReader(bridge?.readLayerAlphaNear ?? null);
      set({ resourceBridge: bridge });
      refreshMaskTokens(get().document, bridge);
    },
    setActiveEditTarget: (target) => {
      flushPendingRasterCommit();
      assertDocumentMutationAllowed();
      set({ activeEditTarget: target });
    },
    applySelection: (selection, mode, label = 'Change selection', marqueeShape) => {
      flushPendingRasterCommit();
      const before = get().document;

      if (!before) {
        return;
      }

      const resolvedMode = mode ?? get().toolOptions.selectionMode;
      const combined = selection.width === before.width && selection.height === before.height
        ? combineSelectionsOwned(before.selection, selection, resolvedMode, before.width, before.height)
        : combineSelections(before.selection, selection, resolvedMode, before.width, before.height);
      const after = setDocumentSelection(before, combined);
      const command = selectionHistoryCommand(label, before, after);
      attachHistoryRecordedWitnessV1(command, recordedSelectionPayloadV1(label, resolvedMode, selection.bounds, before.width, before.height, marqueeShape ?? get().toolOptions.marqueeShape), before, after);
      executeCommand(command);
    },
    setSelectionDirect: (selection, label = 'Change selection', options) => {
      flushPendingRasterCommit();
      const before = get().document;

      if (!before || before.selection === selection) {
        return;
      }

      const resolved = resolveGestureUndoOptions(options);
      const undoDocument = resolved?.undoDocument ?? before;
      const after = setDocumentSelection(before, selection);
      const command = selectionHistoryCommand(label, undoDocument, after);
      attachHistoryRecordedWitnessV1(command, recordedSelectionPayloadV1(label, 'replace', selection?.bounds, before.width, before.height, get().toolOptions.marqueeShape), undoDocument, after);
      if (resolved?.coalesceKey) gestureUndoDocuments.set(command, undoDocument);
      executeCommand(command, resolved);
      if (selection === null && before.selection?.bounds) set({ droppedSelection: { documentId: before.id, selection: before.selection } });
    },
    droppedSelection: null,
    reselect: () => {
      const dropped = reselectableSelection(get());
      if (dropped) get().setSelectionDirect(dropped, 'Reselect');
    },
    selectAll: () => {
      const document = get().document;

      if (!document || selectionIsFullyOpaque(document.selection, document.width, document.height)) {
        return;
      }

      get().setSelectionDirect(createFullSelection(document.width, document.height), 'Select all');
    },
    selectNone: () => {
      abortPendingLayerSelection();
      get().setSelectionDirect(null, 'Select none');
    },
    invertSelection: () => {
      const document = get().document;

      // Inverting no selection would install an all-zero mask, which clips every later edit to nothing.
      if (!document?.selection) {
        return;
      }

      get().setSelectionDirect(invertSelectionMask(document.selection, document.width, document.height), 'Invert selection');
    },
    featherActiveSelection: (radius) => {
      const selection = get().document?.selection;

      if (selection) {
        get().setSelectionDirect(featherSelectionFast(selection, radius, true), 'Feather selection');
      }
    },
    undo: (request) => {
      const replay = request === 'press' ? undefined : request;
      assertHistoryTransactionIdle();
      if (replay) assertIsolatedHistoryReplay(replay, get().history.undoStack.at(-1));
      settleRasterEditsBeforeHistoryMoves(replay !== undefined);
      assertDocumentMutationAllowed(replay?.token);
      const maskDraft = activeMaskPropertiesDraft;
      if (maskDraft) {
        const result = get().commitMaskPropertiesDraft(maskDraft.token);
        if (result.status !== 'committed' && result.status !== 'unchanged') return;
        if (activeMaskPropertiesDraft || result.undoReady !== true) return;
      }
      const opacityDraft = get().opacityDraft;
      if (opacityDraft) {
        const result = get().commitLayerOpacityChange(opacityDraft.token);
        if (result.status !== 'committed' && result.status !== 'unchanged') return;
        if (get().opacityDraft || result.undoReady !== true) return;
      }
      const draft = get().effectDraft;
      if (draft) {
        const result = get().commitEffectParamChange(draft.token);
        if (result.status !== 'committed' && result.status !== 'unchanged') return;
        if (get().effectDraft) return;
        if (result.status === 'committed' ? !effectCommitIsCurrent(draft.token)
          : effectDraftRefusal(draft.token).undoReady !== true) return;
      }
      sanitizeTombstonedHistory();
      if (draft && effectDraftRefusal(draft.token).undoReady !== true) return;
      if (opacityDraft && opacityDraftRefusal(opacityDraft.token).undoReady !== true) return;
      if (maskDraft && maskDraftRefusal(maskDraft.token).undoReady !== true) return;
      if (request === 'press' && historyReplayQueue.queueBehindLoading('undo')) return;
      const historyBefore = get().history;
      const documentReplacementEpochBefore = documentReplacementEpoch;
      const documentBefore = get().document;
      const result = undoCommand(historyBefore);

      if (!result.command) {
        return;
      }
      if (tombstonedHistoryCommands.has(result.command)) {
        // A hostile synchronous subscriber can reinsert a tombstoned command
        // during the observable sanitization publish. Selection itself is the
        // authority boundary: never invoke a freed closure.
        sanitizeTombstonedHistory();
        return;
      }
      if (result.command.spill?.needsHydration()) {
        historyReplayQueue.waitForSpilled('undo', [result.command]);
        return;
      }

      try {
        replaySelectedUndoCommand(
          { command: result.command, history: result.history },
          historyBefore,
          documentReplacementEpochBefore,
          replay?.token,
        );
      } catch (thrown) {
        const error = historyStepError(thrown, documentBefore);
        // Told, so a press ends here. A program that asked still needs to know that nothing was undone.
        if (tellHistoryStepRefusal(error, 'undo') && request === 'press') return;
        throw error;
      }
      keepViewAfterReplay(result.command, result.history, documentBefore);
    },
    undoExpectedCommand: (expectedCommand, options) => runExpectedCommandUndo(expectedCommand, true, options?.refusePendingEdits === true),
    stepHistoryForAutomation: (direction, beforeReplay) => historyReplayQueue.stepForAutomation(direction, beforeReplay),
    redo: (request) => {
      const replay = request === 'press' ? undefined : request;
      assertHistoryTransactionIdle();
      if (replay) assertIsolatedHistoryReplay(replay, get().history.redoStack.at(-1));
      settleRasterEditsBeforeHistoryMoves(replay !== undefined);
      assertDocumentMutationAllowed(replay?.token);
      if (get().effectDraft || get().opacityDraft || activeMaskPropertiesDraft) return;
      sanitizeTombstonedHistory();
      if (request === 'press' && historyReplayQueue.queueBehindLoading('redo')) return;
      const historyBefore = get().history;
      const documentReplacementEpochBefore = documentReplacementEpoch;
      const documentBefore = get().document;
      const result = redoCommand(historyBefore);

      if (!result.command) {
        return;
      }
      if (tombstonedHistoryCommands.has(result.command)) {
        sanitizeTombstonedHistory();
        return;
      }
      if (result.command.spill?.needsHydration()) {
        historyReplayQueue.waitForSpilled('redo', [result.command]);
        return;
      }

      const witness = completedDocumentCommandWitnesses.get(result.command);
      const resourceWitness = completedResourceCommandWitnesses.get(result.command);
      activeHistoryTransaction = result.command;
      activeHistoryReplay = {
        command: result.command,
        direction: 'redo',
        isolationToken: replay?.token,
        sourceHistory: historyBefore,
        retainedCommands: new Set([
          result.command,
          ...historyBefore.undoStack,
          ...historyBefore.redoStack,
          ...result.history.undoStack,
          ...result.history.redoStack,
        ]),
        phase: 'replaying',
        terminalFailure: false,
        publishedUndoDocument: null,
      };
      historyCommandsInFlight.add(result.command);
      let reconciled = false;
      let cursorPublicationHistory: HistoryState | null = null;
      const cursorNotificationErrors: unknown[] = [];
      let cursorFatalError: unknown | null = null;
      try {
        try {
        try {
          result.command.do();
        } catch (error) {
          if (activeHistoryReplay?.terminalFailure) throw error;
          const expectedDocument = witness?.requiresNativeReplayPublication && witness.nativeReplayPublication !== 'redo'
            ? null : witness?.after ?? resourceWitness?.redoDocument;
          const current = get().history;
          // Completed document commands use their separate model witness.
          const resourcePublicationObserved = resourceWitness !== undefined && resourceWitness.redoDocument !== null;
          if (!expectedDocument || (!resourcePublicationObserved && get().document !== expectedDocument)) throw error;
          if (current !== historyBefore && historyContainsFollowUp(current, historyBefore, documentReplacementEpochBefore)) {
            // Reinsert the already-reapplied command immediately after the
            // pre-redo past, so a subscriber follow-up remains the latest undo.
            const suffix = current.undoStack.filter((command) => !historyBefore.undoStack.includes(command) && command !== result.command);
            const undoStack = [...historyBefore.undoStack, result.command, ...suffix];
            const redoStack = current.redoStack.filter((command) => command !== result.command);
            const reconciledHistory = {
              ...current,
              undoStack,
              redoStack,
              estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack),
            };
            cursorPublicationHistory = reconciledHistory;
            retainHistoryCommandsForActiveReplay(reconciledHistory);
            try {
              set({ history: reconciledHistory, dirty: get().document !== null });
            } catch (publicationError) {
              if (get().history !== reconciledHistory
                || (!resourcePublicationObserved && get().document !== expectedDocument)) throw publicationError;
              cursorNotificationErrors.push(publicationError);
            }
            reconciled = true;
          } else if (current !== historyBefore) {
            cursorPublicationHistory = result.history;
            reconciled = true;
          }
        }
        if (!reconciled && get().history !== historyBefore) {
          const current = get().history;
          if (historyContainsFollowUp(current, historyBefore, documentReplacementEpochBefore)) {
            const suffix = current.undoStack.filter((command) => !historyBefore.undoStack.includes(command) && command !== result.command);
            const undoStack = [...historyBefore.undoStack, result.command, ...suffix];
            const redoStack = current.redoStack.filter((command) => command !== result.command);
            const reconciledHistory = {
              ...current,
              undoStack,
              redoStack,
              estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack),
            };
            cursorPublicationHistory = reconciledHistory;
            retainHistoryCommandsForActiveReplay(reconciledHistory);
            set({ history: reconciledHistory, dirty: get().document !== null });
          } else {
            cursorPublicationHistory = result.history;
          }
          reconciled = true;
        }
        if (!reconciled) {
          cursorPublicationHistory = result.history;
          try {
            set({ history: result.history, dirty: dirtyAfterReplay(historyBefore, result.history, result.command, 'redo') });
          } catch (error) {
            const expectedDocument = witness?.after ?? resourceWitness?.redoDocument;
            if (!expectedDocument || get().history !== result.history || get().document !== expectedDocument) throw error;
            cursorNotificationErrors.push(error);
          }
        }
        } catch (error) {
          cursorFatalError = historyStepError(error, documentBefore);
        }
        const currentHistory = get().history;
        const expectedCursorHistory = cursorPublicationHistory ?? result.history;
        const cursorPublicationComplete = currentHistory === expectedCursorHistory;
        const settledHistory = cursorPublicationComplete || currentHistory !== historyBefore
          ? expectedCursorHistory
          : historyBefore;
        verifyCompletedDocumentResourceReplayAfterHistoryPublication(
          result.command,
          witness,
          'redo',
          settledHistory,
          cursorPublicationComplete,
          cursorNotificationErrors,
          cursorFatalError,
        );
      } catch (error) {
        // Told below, so a press ends here, as it does for Undo.
        if (request !== 'press' || !isMemoryRefusal(error)) throw error;
        return;
      } finally {
        const terminalReplayFailure = activeHistoryReplay?.terminalFailure === true
          || resourceReplayQuarantinedCommands.has(result.command);
        activeHistoryReplay = null;
        historyCommandsInFlight.delete(result.command);
        try {
          if (!terminalReplayFailure) {
            const current = get().history;
            if (!current.undoStack.includes(result.command) && !current.redoStack.includes(result.command)) {
              try {
                disposeCommandsThatRemainDetached([result.command]);
              } catch {
                publishHistoryCleanupWarning();
              }
            }
            // Redo can push the far end of the undo stack past the depth/memory
            // bound. Release those commands here, after publication, so the
            // helper's re-check sees the timeline they were detached from;
            // dropping one without running its disposer strands its memory.
            settleHistoryCleanup(result, replay?.deferHistoryCleanup);
            // Redo-side memory eviction is spent work too; name it where the user is.
            if (result.trimSignal && result.trimSignal.evictedForMemory > 0) {
              if (replay?.deferHistoryCleanup) replay.deferHistoryCleanup(publishHistoryEvictionWarning);
              else publishHistoryEvictionWarning();
            }
          }
        } finally {
          activeHistoryTransaction = null;
          tellHistoryStepRefusal(cursorFatalError, 'redo');
        }
        if (historyJumpDepth === 0) {
          try { warmHistoryNearCursor(get().history); } catch { /* A prefetch must never replace the replay's own outcome. */ }
        }
      }
      keepViewAfterReplay(result.command, result.history, documentBefore);
    },
    jumpToHistory: (entryIndex, whenLoaded) => {
      assertHistoryTransactionIdle();
      settleRasterEditsBeforeHistoryMoves();
      assertDocumentMutationAllowed();
      sanitizeTombstonedHistory();
      const targetUndoLength = Math.max(0, entryIndex + 1);
      // The first Undo of a backward jump would settle the draft as a new step and drop the Redo steps the
      // person still sees listed, so the jump waits for them to finish or cancel it.
      if (targetUndoLength < get().history.undoStack.length && settlingDraftClearsRedo(get())) return 'ran';
      // A jump names where History ends up, so presses still waiting on a load before it no longer matter.
      historyReplayQueue.clear();
      // Load every step on the path before moving at all. Stepping as far as the first step still on
      // disk and waiting there left the photo on a state the person never chose for the length of the load.
      {
        const { undoStack, redoStack } = get().history;
        const path = targetUndoLength <= undoStack.length
          ? undoStack.slice(targetUndoLength)
          : redoStack.slice(Math.max(0, redoStack.length - (targetUndoLength - undoStack.length)));
        const needed = path.filter((entry) => entry.spill?.needsHydration());
        if (needed.length > 0 && !get().effectDraft && !get().opacityDraft && !activeMaskPropertiesDraft) {
          historyReplayQueue.waitForSpilled({ jumpTo: entryIndex, whenLoaded }, needed);
          return 'loading';
        }
      }
      // Route every step through the same publication/reconciliation boundary
      // as ordinary Undo/Redo. Holding a stale local history while command
      // closures notify subscribers can otherwise double-apply an inverse or
      // overwrite a subscriber's follow-up command at the final set().
      historyJumpDepth += 1;
      try {
      while (get().history.undoStack.length > targetUndoLength) {
        const currentUndo = get().history.undoStack;
        const nextToUndo = currentUndo[currentUndo.length - 1];
        if (nextToUndo?.spill?.needsHydration()) {
          const needed = currentUndo
            .slice(targetUndoLength)
            .filter((entry) => entry.spill?.needsHydration());
          historyReplayQueue.waitForSpilled({ jumpTo: entryIndex, whenLoaded }, needed);
          return 'loading';
        }
        const before = get().history;
        if (!historyStepTaken(() => { get().undo(); }) || get().history === before) {
          break;
        }
      }

      // Count remaining redo steps upfront so memory-ceiling eviction inside redo()
      // (which shrinks undoStack.length) never causes the loop to overshoot past the target.
      let remainingRedo = Math.max(0, targetUndoLength - get().history.undoStack.length);
      while (remainingRedo > 0) {
        const currentRedo = get().history.redoStack;
        const nextToRedo = currentRedo[currentRedo.length - 1];
        if (nextToRedo?.spill?.needsHydration()) {
          const needed = currentRedo
            .slice(Math.max(0, currentRedo.length - remainingRedo))
            .filter((entry) => entry.spill?.needsHydration());
          historyReplayQueue.waitForSpilled({ jumpTo: get().history.undoStack.length + remainingRedo - 1, whenLoaded }, needed);
          return 'loading';
        }
        const before = get().history;
        if (!historyStepTaken(() => { get().redo(); }) || get().history === before) {
          break;
        }
        remainingRedo -= 1;
      }
      return 'ran';
      } finally {
        historyJumpDepth -= 1;
        if (historyJumpDepth === 0) {
          try { warmHistoryNearCursor(get().history); } catch { /* A prefetch must never replace the replay's own outcome. */ }
        }
      }
    },
    clearHistory: () => {
      assertHistoryTransactionIdle();
      settleRasterEditsBeforeHistoryMoves();
      assertDocumentMutationAllowed();
      activeHistoryTransaction = historyTransactionSentinel;
      try {
      const history = get().history;
      // Clear History is an explicit user gesture that empties the timeline, so a later eviction is
      // genuinely new information. This re-arm is deliberate, not an oversight: it is pinned by
      // 're-arms the eviction warning after the user clears history'.
      historyEvictionWarningEpoch = null;
      get().historyThumbnailCache.clear();
      // Detach first. A throwing GPU disposer must never leave timeline entries
      // installed after their resources have been released.
      const detached = detachHistory(history);
      cleanHistory.carry(history, detached);
      let publicationError: unknown = null;
      try {
        set({ history: detached, historyThumbnailCaptureTarget: null });
      } catch (error) {
        publicationError = error;
      }

      // Zustand publishes before notifying subscribers. A subscriber can throw
      // after detachment (or publish a later command). Dispose only commands
      // that are still detached from the current timeline, so that an unusual
      // reentrant restoration cannot free a command it made reachable again.
      let cleanupError: unknown = null;
      try {
        disposeCommandsThatRemainDetached([...history.undoStack, ...history.redoStack]);
      } catch (error) {
        cleanupError = error;
      }

      if (publicationError && cleanupError) {
        throw new CleanupAggregateError([publicationError, cleanupError], 'History was cleared, but notification and cleanup both failed.');
      }
      if (publicationError) {
        throw publicationError;
      }
      if (cleanupError) {
        throw cleanupError;
      }
      } finally {
        activeHistoryTransaction = null;
      }
    },
    clearHistoryRoom: ({ lastUndo, lastUndone }) => {
      assertHistoryTransactionIdle();
      settleRasterEditsBeforeHistoryMoves();
      assertDocumentMutationAllowed();
      const history = get().history;
      const through = (stack: readonly Command[], last: WeakRef<Command> | null) => {
        const command = last?.deref();
        return command ? stack.indexOf(command) + 1 : 0;
      };
      const undoSteps = through(history.undoStack, lastUndo);
      const undoneSteps = through(history.redoStack, lastUndone);
      if (undoSteps + undoneSteps === 0) return 0;
      activeHistoryTransaction = historyTransactionSentinel;
      try {
        const detached = detachOldestSteps(history, undoSteps, undoneSteps);
        cleanHistory.carry(history, detached.history);
        try {
          set({ history: detached.history });
        } finally {
          // Published before its subscribers ran, so the steps are released even when one of them throws.
          try { disposeCommandsThatRemainDetached(detached.retiredCommands); } catch { publishHistoryCleanupWarning(); }
        }
        return undoSteps + undoneSteps;
      } finally {
        activeHistoryTransaction = null;
      }
    },
    dismissHistoryMemoryWarning: () => {
      assertIsolationWorkspaceAllowed();
      set((state) => (state.historyMemoryWarning ? { historyMemoryWarning: null } : {}));
    },
    dismissDocumentByteAdmissionWarning: () => {
      assertIsolationWorkspaceAllowed();
      set((state) => (state.documentByteAdmissionWarning ? { documentByteAdmissionWarning: null } : {}));
    },
    flipLayer: (layerId, axis) => {
      // A pending stroke must capture its postimage before the flip changes it.
      settleRasterEditsBeforeHistoryMoves();
      const document = get().document;
      const bridge = get().resourceBridge;
      const targetId = layerId ?? document?.activeLayerId ?? undefined;
      const layer = findLayerById(document?.layers, targetId) ?? null;

      if (!document || !layer || layer.type !== 'raster' || layerHasLockedAncestry(document, layer)) {
        return;
      }

      const horizontal = axis === 'horizontal';
      const vertical = axis === 'vertical';
      const label = horizontal ? 'Flip layer horizontal' : 'Flip layer vertical';
      // A linked mask's offset is a document-space shift from the layer's centre; the flip
      // mirrors the layer about that centre, so the shift mirrors too and the mask stays on
      // the same part of the layer. An unlinked mask keeps its offset. Read from the layer the
      // command updates, never from `layer`: an open mask-properties preview is retired first.
      const flippedMask = (current: Layer): Partial<Layer> => {
        const offset = current.hasMask && current.maskLinked !== false ? current.maskProperties?.offset : undefined;
        if (!offset || !((horizontal && offset.x !== 0) || (vertical && offset.y !== 0))) return {};
        return { maskProperties: { ...current.maskProperties, offset: { x: horizontal ? -offset.x : offset.x, y: vertical ? -offset.y : offset.y } } };
      };
      const flipMovesMask = Object.keys(flippedMask(layer)).length > 0;
      const flipMovesAreas = layer.effects.some((node) => node.area);

      // Mirrored about the middle of the paint, words or shape, not of the frame, which is often the whole canvas.
      const seen = layerContentBounds(layer);
      const cx = seen.x + seen.w / 2;
      const cy = seen.y + seen.h / 2;
      const mirrored = (point: Point): Point => ({
        x: horizontal ? 2 * cx - point.x : point.x,
        y: vertical ? 2 * cy - point.y : point.y,
      });

      if (layer.text || layer.vector) {
        // Text and vector layers re-rasterize from their sidecars on every edit;
        // reflecting the layer quad preserves the flip non-destructively instead of
        // mutating source pixels that the next edit would overwrite.
        const quad = layerQuadFromCorners(layerDocumentCorners(layer).map(mirrored));
        if (!quad) {
          return;
        }
        runDocumentCommand(label, (currentDocument) => updateLayer(currentDocument, layer.id, (current) => (
          current.type === 'raster' && !current.locked && (current.text || current.vector)
            ? { ...current, quad, ...flippedMask(current) }
            : current
        )));
        return;
      }

      if (!bridge) {
        return;
      }

      // Upright paint mirrors inside its own box and the frame stays put, so the whole canvas can still be painted on.
      // A turned, bent or masked layer mirrors whole and its frame moves instead.
      const paint = layerContentSourceBox(layer);
      const within = paint && !layer.quad && !layer.hasMask && layer.rotation === 0 ? paint : null;
      const box = within ?? { x: 0, y: 0, w: layer.sourceSize.w, h: layer.sourceSize.h };
      const unitMirror: Homography = horizontal
        ? [-1, 0, (2 * box.x + box.w) / layer.sourceSize.w, 0, 1, 0, 0, 0, 1]
        : [1, 0, 0, 0, -1, (2 * box.y + box.h) / layer.sourceSize.h, 0, 0, 1];
      const mirror = new Map([[layer.id, { kind: 'mirror' as const, horizontal, vertical, within }]]);
      const runFlip = () => {
        const live = get().resourceBridge;
        if (within) live?.flipLayer(layer.id, horizontal, vertical, within);
        else live?.flipLayer(layer.id, horizontal, vertical);
      };
      // As planDocumentGeometry: a quad carries the reflection, so only an affine layer negates its rotation.
      const nextRotation = layer.quad || layer.rotation === 0 ? layer.rotation : -layer.rotation;
      let nextQuad = layer.quad;
      let nextOffset = layer.offset;

      if (layer.quad) {
        // The physical source flip reverses source corners; reflect the visible quad
        // and permute corner indices to keep correspondence.
        const reflected = layerDocumentCorners(layer).map(mirrored);
        const order = horizontal ? [1, 0, 3, 2] : [3, 2, 1, 0];
        const quad = layerQuadFromCorners(order.map((index) => reflected[index]!));
        if (!quad) {
          return;
        }
        nextQuad = quad;
      } else if (paint && !within) {
        const center = layerRotationCenter(layer);
        const moved = mirrored(center);
        nextOffset = { x: layer.offset.x + moved.x - center.x, y: layer.offset.y + moved.y - center.y };
      }

      if (nextRotation !== layer.rotation || nextQuad !== layer.quad || nextOffset !== layer.offset || flipMovesMask || flipMovesAreas) {
        layingPixelsAnew(mirror, runDocumentCommand)(
          label,
          (currentDocument) => updateLayer(currentDocument, layer.id, (current) => (
            current.type === 'raster' && !current.locked
              ? {
                ...current,
                offset: nextOffset,
                rotation: nextRotation,
                effects: remapAdjustmentAreas(current.effects, unitMirror),
                ...(nextQuad ? { quad: nextQuad } : {}),
                ...flippedMask(current),
              }
              : current
          )),
          runFlip,
          runFlip,
        );
        return;
      }

      runFlip();
      layingPixelsAnew(mirror, get().commitCompletedResourceCommand)(label, runFlip, runFlip);
    },
    cropLayerToBounds: (layerId, target = 'canvas') => {
      settleRasterEditsBeforeHistoryMoves();
      const document = get().document;
      const bridge = get().resourceBridge;
      const targetId = layerId ?? document?.activeLayerId ?? undefined;
      const layer = findLayerById(document?.layers, targetId) ?? null;
      const bounds = document ? layerAlignTargetBounds(document, target) : null;

      if (!document || !bridge || !layer || layer.type !== 'raster' || layer.text || layer.vector || layerHasLockedAncestry(document, layer) || !bounds) {
        return;
      }

      const cropped = croppedLayerRefusal(layer, bounds, target) === null ? croppedLayerRect(layer, bounds) : null;

      if (!cropped) {
        return;
      }

      const layerBackup = createId('crop-layer-backup');
      const maskBackup = layer.hasMask ? createId('crop-mask-backup') : null;
      const backups = maskBackup ? [layerBackup, maskBackup] : [layerBackup];
      try {
        bridge.copyLayer(layer.id, layerBackup);
        if (maskBackup) bridge.copyMask(layer.id, maskBackup);
      } catch (error) {
        for (const id of backups) bridge.disposeBackup(id);
        if (tellGraphicsMemoryRefusal(error, 'edit')) return;
        throw error;
      }

      const maskOffset = maskBackup ? layer.maskProperties?.offset : undefined;
      const maskSourceRect = maskOffset && (maskOffset.x !== 0 || maskOffset.y !== 0)
        ? {
          ...cropped.sourceRect,
          x: cropped.sourceRect.x - maskOffset.x * (layer.sourceSize.w / layer.size.w),
          y: cropped.sourceRect.y - maskOffset.y * (layer.sourceSize.h / layer.size.h),
        }
        : cropped.sourceRect;

      const before = document;
      const after = updateLayer(document, layer.id, (current) => {
        const placed = { ...current, offset: cropped.offset, sourceSize: cropped.sourceSize, size: cropped.size };
        placed.effects = rebaseAdjustmentAreas(current.effects, layerUnitMap(current, 0, 0), layerUnitMap(placed, 0, 0));
        if (!maskBackup || !current.maskProperties?.offset) return placed;
        const { offset: _maskOffset, ...restMaskProperties } = current.maskProperties;
        return {
          ...placed,
          maskProperties: Object.keys(restMaskProperties).length > 0 ? restMaskProperties : undefined,
        };
      });
      const { redo, undo } = createLayerCropReplay(() => get().resourceBridge, {
        layerId: layer.id, layerBackup, maskBackup, sourceRect: cropped.sourceRect, maskSourceRect, size: cropped.sourceSize,
      });

      let cropMade = false;
      layingPixelsAnew(new Map([[layer.id, { kind: 'cut', rect: cropped.sourceRect, to: cropped.sourceSize }]]), executeCommand)({
        label: LAYER_CROP_LABELS[target],
        do: () => {
          try {
            redo();
          } catch (error) {
            // A refused crop never reaches History, which would otherwise let go of these.
            if (!cropMade) for (const id of backups) bridge.disposeBackup(id);
            throw error;
          }
          cropMade = true;
          setDocumentFromCommand(after);
        },
        undo: () => {
          undo();
          setDocumentFromCommand(before);
        },
        dispose: disposeBackups(backups),
        memoryBytes: layer.sourceSize.w * layer.sourceSize.h * 8 * (maskBackup ? 2 : 1),
        structuralSnapshot: true,
      });
    },
    setLayerOpacity: (layerId, opacity, options) => {
      flushPendingRasterCommit();
      retireActiveMaskPropertiesDraftToBefore();
      const nextOpacity = Math.min(1, Math.max(0, opacity));
      const before = get().document;
      if (!before) return;
      const layerIds = operationLayerIdsForRequestedLayer(before, get().selectedLayerIds, layerId, 'property', options?.includeSelection ?? true);
      const after = updateLayerSet(before, layerIds, (layer) => (
        layer.opacity === nextOpacity ? layer : { ...layer, opacity: nextOpacity }
      ));
      runOperatorDocumentCommand(
        'Change layer opacity',
        before,
        after,
        layerIds.length === 1
          ? operatorLayerPropertyRecipeMintV1({ type: 'minted-layer-property', opacityBps: Math.round(nextOpacity * 10_000) })
          : null,
        undefined,
        options,
      );
    },
    beginLayerOpacityChange: (layerId) => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      const state = get();
      const document = state.document;
      if (state.opacityDraft) return { status: state.opacityDraft.phase === 'conflict' ? 'conflict' : 'refused' };
      if (!document || document.revision < 0 || state.effectDraft || activeMaskPropertiesDraft || !findLayerById(document.layers, layerId)) return { status: 'refused' };
      const layerIds = operationLayerIdsForRequestedLayer(document, state.selectedLayerIds, layerId, 'property');
      if (layerIds.length === 0) return { status: 'refused' };
      const token = Object.freeze({}) as LayerOpacityToken;
      issuedOpacityTokens.add(token);
      opacityAdmissionGeneration += 1;
      const draft: ActiveLayerOpacityDraft = {
        version: 1, phase: 'active', token, requestedLayerId: layerId, layerIds, before: document,
        beforeSelectedLayerIds: normalizeSelectedLayerIds(document, state.selectedLayerIds),
        positiveRevisionFloor: document.revision, ...layerOpacityWitness(state),
      };
      publishingLayerOpacityDraft = draft;
      try { set({ opacityDraft: draft }); } catch { /* Judge admission after synchronous notification. */ }
      finally { publishingLayerOpacityDraft = null; }
      return get().opacityDraft === draft && ownsLayerOpacityDraft(draft, get())
        ? { status: 'started', token } : { status: 'refused' };
    },
    previewLayerOpacity: (token, opacity) => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      if (!Number.isFinite(opacity)) return { status: 'refused' };
      const draft = currentOwnedLayerOpacityDraft(token);
      if (!draft) return opacityDraftRefusal(token);
      const nextOpacity = Math.min(1, Math.max(0, opacity));
      let publishedDraft: ActiveLayerOpacityDraft | null = null;
      try {
        set((state) => {
          if (state.opacityDraft !== draft || !ownsLayerOpacityDraft(draft, state)) return state;
          const preview = updateLayerSet(state.document!, draft.layerIds, (layer) => (
            layer.opacity === nextOpacity ? layer : { ...layer, opacity: nextOpacity }
          ));
          const mutation = setDocumentForLayerMutation(preview, state);
          publishedDraft = { ...draft, ...layerOpacityWitness({ ...state, ...mutation }),
            positiveRevisionFloor: Math.max(draft.positiveRevisionFloor, preview.revision) };
          recordIsolationDocument(state, undefined, preview);
          publishingLayerOpacityDraft = publishedDraft;
          return { ...mutation, opacityDraft: publishedDraft };
        });
      } catch { /* The preview and its successor witness publish before subscribers. */ }
      finally { publishingLayerOpacityDraft = null; }
      const current = get();
      return publishedDraft && current.opacityDraft === publishedDraft && ownsLayerOpacityDraft(publishedDraft, current)
        ? { status: 'previewed' } : opacityDraftRefusal(token);
    },
    commitLayerOpacityChange: (token) => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      const draft = currentOwnedLayerOpacityDraft(token);
      if (!draft) return opacityDraftRefusal(token);
      const ownerAdmissionGeneration = opacityAdmissionGeneration;
      const after = get().document!;
      const runStart = stepKeyRunStart();
      const runUnchanged = runStart !== undefined && !layerOpacityDraftChanged({ ...draft, before: runStart }, after);
      if (runUnchanged || !layerOpacityDraftChanged(draft, after)) {
        settleOpacityState(draft, (state) => {
          if (!ownsLayerOpacityDraft(draft, state)) return state;
          recordIsolationDocument(state, undefined, draft.before);
          return { ...setDocumentForLayerMutation(draft.before, state, draft.beforeSelectedLayerIds), opacityDraft: null };
        });
        if (runUnchanged && settledOpacityTokens.has(token)) {
          get().undo();
          return { status: 'unchanged', undoReady: true };
        }
        return opacityDraftRefusal(token);
      }
      const before = draft.before;
      const committed = { ...after, revision: before.revision + 1 };
      const selectedLayerIds = draft.beforeSelectedLayerIds;
      const command: Command = {
        label: 'Change layer opacity',
        do: () => setDocumentFromCommand(committed, undefined, selectedLayerIds),
        undo: () => setDocumentFromCommand(before, undefined, selectedLayerIds),
      };
      const undoDocument = joinStepKeyRun(command, before, selectedLayerIds);
      try {
        completedDocumentCommandWitnesses.set(command, {
          before: undoDocument, after: committed, initialPublishedAfter: null, resourceReplayPublication: null,
        });
        const committedOpacity = findLayerById(committed.layers, draft.requestedLayerId)?.opacity;
        attachOperatorHistoryRecipeMintWitnessV1(command, before, committed,
          draft.layerIds.length === 1 && committedOpacity !== undefined
            ? operatorLayerPropertyRecipeMintV1({ type: 'minted-layer-property', opacityBps: Math.round(committedOpacity * 10_000) }) : null);
        pushCompletedCommand(command, undefined, committed, after, selectedLayerIds, undefined, undefined, draft);
      } catch { /* An unpublished command leaves the exact draft available for recovery. */ }
      if (opacityCommitReceipts.has(token)) return { status: 'committed', undoReady: opacityCommitIsCurrent(token) };
      if (get().opacityDraft === draft && ownsLayerOpacityDraft(draft, get())) return { status: 'refused' };
      retainOpacityConflict(draft, before.id, draft.replacementEpoch, ownerAdmissionGeneration);
      return opacityDraftRefusal(token);
    },
    cancelLayerOpacityChange: (token) => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      const draft = currentOwnedLayerOpacityDraft(token);
      if (!draft) return opacityDraftRefusal(token);
      settleOpacityState(draft, (state) => {
        if (!ownsLayerOpacityDraft(draft, state)) return state;
        recordIsolationDocument(state, undefined, draft.before);
        return { ...setDocumentForLayerMutation(draft.before, state, draft.beforeSelectedLayerIds),
          opacityDraft: null, historyThumbnailCaptureTarget: null };
      });
      return { status: settledOpacityTokens.has(token) ? 'cancelled' : 'refused' };
    },
    keepLayerOpacityCurrentState: (token) => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      const draft = get().opacityDraft;
      if (!draft || draft.token !== token || draft.phase !== 'conflict' || !issuedOpacityTokens.has(token)) return { status: 'refused' };
      const before = get().document;
      const kept = before && before.revision <= 0
        ? { ...before, revision: Math.max(0, draft.positiveRevisionFloor) + 1 } : before;
      settleOpacityState(draft, (state) => {
        if (state.opacityDraft !== draft || state.document !== before) return state;
        recordIsolationDocument(state, undefined, kept);
        return { document: kept, opacityDraft: null, dirty: state.dirty || kept !== null };
      });
      return { status: settledOpacityTokens.has(token) ? 'kept' : 'refused' };
    },
    setLayerBlendMode: (layerId, blendMode, includeSelection = true) => {
      flushPendingRasterCommit();
      retireActiveMaskPropertiesDraftToBefore();
      const before = get().document;
      if (!before) return;
      const layerIds = operationLayerIdsForRequestedLayer(
        before,
        get().selectedLayerIds,
        layerId,
        'property',
        includeSelection,
      );
      const targets = before.layers.filter((layer) => layerIds.includes(layer.id));

      if (
        targets.length === 0
        || targets.some((layer) => layer.type === 'adjustment')
        || (blendMode === 'pass-through' && targets.some((layer) => layer.type !== 'group'))
      ) {
        return;
      }

      const after = updateLayerSet(before, layerIds, (layer) => (
        layer.blendMode === blendMode
          ? layer
          : { ...layer, blendMode }
      ));
      runOperatorDocumentCommand(
        'Change blend mode',
        before,
        after,
        layerIds.length === 1
          ? operatorLayerPropertyRecipeMintV1({ type: 'minted-layer-property', blendMode })
          : null,
      );
    },
    setLayerBlendIf: (layerId, blendIf, options) => {
      const next = normalizeBlendIf(blendIf);
      runDocumentCommand(
        'Change Blend If',
        (document) => {
          const layerIds = operationLayerIdsForRequestedLayer(
            document,
            get().selectedLayerIds,
            layerId,
            'property',
          );
          return withLayerBlendIf(document, layerIds, next);
        },
        undefined,
        undefined,
        undefined,
        undefined,
        options?.coalesceKey
          ? { coalesceKey: options.coalesceKey, undoDocument: options.undoDocument }
          : undefined,
      );
    },
    convertToSmartObject: (layerId) => {
      runDocumentCommand('Convert to Smart Object', (document) => {
        const targetId = layerId ?? document.activeLayerId;
        const layer = findLayerById(document.layers, targetId) ?? null;

        if (!layer || layer.type !== 'raster' || layerHasLockedAncestry(document, layer) || layer.smartObject) {
          return document;
        }

        if (layer.text || layer.vector) {
          // Those layers already re-rasterize from a sidecar on every edit, so they are protected
          // from destructive paint by a different mechanism. Two markers would fight.
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({
          ...current,
          smartObject: createSmartObjectContent(current.sourceProvenance?.original.name ?? current.name),
        }));
      });
    },
    rasterizeSmartObject: (layerId) => {
      runDocumentCommand('Rasterize Smart Object', (document) => {
        const targetId = layerId ?? document.activeLayerId;
        const layer = findLayerById(document.layers, targetId) ?? null;

        if (!layer || !layer.smartObject || layerHasLockedAncestry(document, layer)) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => {
          // Detach the marker only. The pixels on the texture already are the contents, so undo
          // restoring the marker needs no re-render — the same argument `rasterizeVectorLayer` makes.
          const { smartObject: _smartObject, ...rest } = current;
          return rest;
        });
      });
    },
    setLayerClipToBelow: (layerId, clipToBelow, includeSelection = true) => {
      runDocumentCommand(clipToBelow ? 'Create clipping mask' : 'Release clipping mask', (document) => {
        const targetIds = new Set(operationLayerIdsForRequestedLayer(
          document,
          get().selectedLayerIds,
          layerId,
          'property',
          includeSelection,
        ));
        // Bottom to top over the evolving stack, so a layer clipped first stays walkable for the
        // selected layers above it and they all reach the same base.
        const layers = [...document.layers];
        let changed = false;

        layers.forEach((layer, index) => {
          if (
            !targetIds.has(layer.id)
            || layer.clipToBelow === clipToBelow
            || (clipToBelow && !canLayerClipToBelow(layers, layer.id))
          ) {
            return;
          }

          layers[index] = {
            ...layer,
            adjustmentScope: layer.type === 'adjustment'
              ? clipToBelow ? 'clipping-base' : 'backdrop'
              : 'backdrop',
            clipToBelow,
          };
          changed = true;
        });

        return changed ? replaceLayers(document, layers, document.activeLayerId) : document;
      });
    },
    setAdjustmentScope: (layerId, scope) => {
      runDocumentCommand('Change adjustment scope', (document) => {
        const layer = findLayerById(document.layers, layerId);

        if (!layer || layer.type !== 'adjustment') {
          return document;
        }

        const parentIsGroup = Boolean(
          layer.parentId
          && document.layers.some((candidate) => candidate.id === layer.parentId && candidate.type === 'group'),
        );
        const scopeAvailable = scope === 'backdrop'
          || (scope === 'group' && parentIsGroup)
          || (scope === 'clipping-base' && canLayerClipToBelow(document.layers, layerId));
        const clipToBelow = scope === 'clipping-base';

        if (!scopeAvailable || (layer.adjustmentScope === scope && layer.clipToBelow === clipToBelow)) {
          return document;
        }

        return updateLayer(document, layerId, (current) => ({
          ...current,
          adjustmentScope: scope,
          clipToBelow,
        }));
      });
    },
    selectEffect: (nodeId) => {
      assertDocumentMutationAllowed();
      set((state) => ({
        effectSoloTarget: state.effectSoloTarget?.nodeId === nodeId ? state.effectSoloTarget : null,
        selectedEffectId: nodeId,
      }));
    },
    addEffectToActiveLayer: (type, settings) => {
      // It looks for the skin first, and adds itself there.
      if (type === 'smooth-skin') return requestSmoothSkin();
      flushPendingRasterCommit();
      const before = get().document;
      const layer = activeLayerOf(before);

      if (!before || !layer || layer.type === 'group') {
        return;
      }

      const node = newNodeForPhoto(type, before, settings);
      const label = opDisplayLabel(type);
      const added = addAdjustmentsOverRepairs(before, layer, [node], label);
      if (!added.ok) return tellRefusedEdit(added.message);
      const after = maskRoom.give(before, added.document), chosen = chosenByAdding(before, after);
      const command: Command = {
        icon: 'adjustment',
        label: 'Add ' + label,
        do: () => {
          setDocumentFromCommand(after, undefined, chosen.done);
          set({ effectSoloTarget: null, selectedEffectId: node.id });
        },
        undo: () => {
          setDocumentFromCommand(before, undefined, chosen.undone);
          set({ effectSoloTarget: null, selectedEffectId: null });
        },
      };
      maskRoom.follow(command, before, after);
      attachOperatorHistoryRecipeMintWitnessV1(command, before, after, operatorNodeRecipeMintV1(node, after.activeLayerId !== layer.id));
      executeCommand(command);
    },
    addLutEffect: (asset, expected, review) => {
      const before = get().document;
      const layer = activeLayerOf(before);
      if (!before || before.id !== expected.documentId || before.revision !== expected.revision || !layer || layer.id !== expected.layerId || layer.type === 'group') return false;
      if (review && (before !== review.source || layer.type !== 'raster' || layer.locked
        || hasPendingRasterCommit() || !Number.isFinite(review.opacity) || review.opacity <= 0 || review.opacity > 1)) return false;
      const draft = buildLutEffect(before, layer.id, asset, review?.opacity);
      if (!draft.ok) { tellRefusedEdit(draft.message); return false; }
      const { node, addedAsset } = draft;
      const after = review ? { ...draft.after, revision: before.revision + 1 } : draft.after;
      executeCommand({
        label: review?.label ?? 'Import LUT File',
        do: () => { setDocumentFromCommand(after, review?.isolationToken); set({ selectedEffectId: node.id, effectSoloTarget: null }); },
        undo: () => { setDocumentFromCommand(before, review?.isolationToken); set({ selectedEffectId: null, effectSoloTarget: null }); },
        memoryBytes: addedAsset ? lutAssetByteLength(asset) : 0,
      }, review && { isolationToken: review.isolationToken });
      return true;
    },
    applyPresetDefinition: (preset, options, strength) => {
      flushPendingRasterCommit();
      const before = get().document;
      const layer = activeLayerOf(before);

      if (!before || !layer || layer.type === 'group' || preset.nodes.length === 0) {
        return;
      }

      // Clone at this boundary so an immutable durable job can never share a
      // mutable object with UI or storage state after it was reviewed.
      const captured = JSON.parse(JSON.stringify(preset)) as OpPreset;
      const nodes = instantiateOpPresetNodes(
        captured,
        opPresetInstanceKey(before.id, before.revision, layer.id, captured.id),
        measureLookPhoto(() => get().resourceBridge?.captureCompositeSample(256), { document: before, layerId: layer.id }),
        strength,
      );
      if (nodes.length === 0) return;

      const added = addAdjustmentsOverRepairs(before, layer, nodes, captured.label);
      if (!added.ok) return tellRefusedEdit(added.message);
      const after = added.document, chosen = chosenByAdding(before, after);
      const lastId = nodes[nodes.length - 1]?.id ?? null;
      executeCommand({
        label: 'Apply ' + captured.label,
        do: () => {
          setDocumentFromCommand(after, options?.isolationToken, chosen.done);
          set({ effectSoloTarget: null, selectedEffectId: lastId });
        },
        undo: () => {
          setDocumentFromCommand(before, options?.isolationToken, chosen.undone);
          set({ effectSoloTarget: null, selectedEffectId: null });
        },
      }, options);
    },
    applyAutoLevels: () => buildAutoNode('Auto Levels'),
    applyAutoColor: () => buildAutoNode('Auto Color'),
    applyAutoContrast: () => buildAutoNode('Auto Contrast'),
    applyAutoWhiteBalance: () => buildAutoNode('Auto White Balance'),
    flipDocument: (axis) => {
      get().assertDocumentMutationAuthority();
      const geometryHost = get().resourceBridge?.executeManualDocumentGeometry;
      return geometryHost?.({ kind: axis === 'horizontal' ? 'flip-horizontal' : 'flip-vertical' });
    },
    rotateDocument: (clockwise) => {
      get().assertDocumentMutationAuthority();
      const geometryHost = get().resourceBridge?.executeManualDocumentGeometry;
      return geometryHost?.({ kind: clockwise === 'half' ? 'rotate-180' : clockwise ? 'rotate-90-cw' : 'rotate-90-ccw' });
    },
    duplicateLayerStyle: (styleId) => {
      flushPendingRasterCommit();
      const before = get().document;

      if (!before) {
        return;
      }

      const duplicated = duplicateLayerStyleInActiveLayer(before, styleId);

      if (!duplicated) {
        return;
      }

      executeCommand({
        label: 'Duplicate ' + LAYER_STYLE_LABELS[duplicated.style.type],
        do: () => setDocumentFromCommand(duplicated.document),
        undo: () => setDocumentFromCommand(before),
      });
    },
    addTextLayer: (request, mutationOptions) => {
      const beforeState = get();
      const before = beforeState.document;

      if (!before) {
        return;
      }

      const options = textLayerRequest(request);
      const baseText = createTextContent(before.width, before.height);
      const position = options.position;
      // Whitespace is significant in reviewed automation text. Trim only to
      // determine whether the supplied value is blank; otherwise retain the
      // exact string that was approved (including line endings).
      const content = options.content?.trim() ? options.content : baseText.content;
      const runs = content === options.content ? normalizeTextRuns(content, options.runs) : undefined;
      const fontFamily = options.fontFamily?.trim() || baseText.fontFamily;
      const fontSize = clampFiniteNumber(options.fontSize, baseText.fontSize, MIN_TEXT_FONT_SIZE, MAX_TEXT_FONT_SIZE);
      const letterSpacing = clampFiniteNumber(options.letterSpacing, baseText.letterSpacing, MIN_TEXT_LETTER_SPACING, MAX_TEXT_LETTER_SPACING, 10);
      const lineHeight = clampFiniteNumber(options.lineHeight, baseText.lineHeight, MIN_TEXT_LINE_HEIGHT, MAX_TEXT_LINE_HEIGHT, 100);
      const color = normalizeHexColor(options.color ?? '') ?? baseText.color;
      const align = options.align ?? baseText.align;
      const bold = typeof options.bold === 'boolean' ? options.bold : baseText.bold;
      const fontWeight = clampFiniteNumber(options.fontWeight, bold ? 700 : 400, 1, 1000);
      const fontStretch = clampFiniteNumber(options.fontStretch, baseText.fontStretch ?? 100, 50, 200);
      const italic = typeof options.italic === 'boolean' ? options.italic : baseText.italic;
      const boxWidth = options.boxWidth === undefined ? undefined : clampFiniteNumber(options.boxWidth, before.width, 1, before.width);
      const boxHeight = options.boxHeight === undefined ? undefined : clampFiniteNumber(options.boxHeight, before.height, 1, before.height);
      const overflow = options.overflow === 'clip' || options.overflow === 'auto-fit' || options.overflow === 'visible'
        ? options.overflow
        : baseText.overflow;
      const caps = parseTextTypographyDefaults({ caps: options.caps });
      const bend = parseTextBend(options.bend);
      const text = {
        ...baseText, ...caps, align, bold, color, content, fontFamily, fontSize, fontWeight, fontStretch, italic, letterSpacing, lineHeight, overflow,
        ...(boxWidth ? { boxWidth } : {}), ...(boxHeight ? { boxHeight } : {}), ...(runs ? { runs } : {}), ...(isTextBendActive(bend) ? { bend } : {}),
        ...(position ? {
          x: Math.max(0, Math.min(before.width - 1, Math.round(position.x))),
          y: Math.max(0, Math.min(before.height - 1, Math.round(position.y))),
        } : {}),
      };
      let layer = createRasterLayer({
        name: options.name?.trim() ? options.name : layerName(before, 'Text'),
        width: before.width,
        height: before.height,
        parentId: parentForNewLayer(before),
      });
      layer.text = text;
      layer = planNewPointTextLayerV1(layer);
      let autoReadable = options.readable;
      if (!mutationOptions && !position && !autoReadable && !boxWidth && !boxHeight && !isTextBendActive(bend) && beforeState.resourceBridge?.captureCompositeSample) {
        try {
          const sample = beforeState.resourceBridge.captureCompositeSample(128);
          const avoid = before.layers.filter((l) => l.visible && (l.text || l.vector)).map(layerContentBounds);
          const placed = sample ? calmSpotAndShadeForNewText(sample, before.width, before.height, layerContentBounds(layer), text.color, avoid) : null;
          if (placed) {
            if (placed.dx !== 0 || placed.dy !== 0) {
              layer = planNewPointTextLayerV1({ ...layer, text: { ...layer.text!, x: layer.text!.x + placed.dx, y: layer.text!.y + placed.dy } });
            }
            if (placed.shade) autoReadable = placed.shade;
          }
        } catch { /* Non-fatal: keep default placement if readback is unavailable. */ }
      }
      if (autoReadable) layer = layerWithReadableText(layer, autoReadable);
      if (get().document !== before || get().history !== beforeState.history
        || get().documentReplacementEpoch !== beforeState.documentReplacementEpoch || get().resourceBridge !== beforeState.resourceBridge) return;
      if (Math.max(layer.sourceSize.w, layer.sourceSize.h) > (beforeState.resourceBridge?.maxTextureSize ?? Infinity)) { tellRefusedEdit(TEXT_SOURCE_GROWTH_REFUSAL); return; }
      const index = insertionIndexForWords(before, layer.parentId);
      if (!admitDocumentGrowthOrWarn(before, insertLayer(before, layer, index))) return;

      runDocumentCommand(
        'Add text layer',
        (document) => insertLayer(document, layer, index),
        () => {
          const bridge = get().resourceBridge;

          try {
            bridge?.createLayer(layer);
            renderTextLayerPixels(layer);
          } catch (error) {
            // Text rendering is a two-stage allocation: either texture
            // creation or the initial glyph upload can fail after the layer
            // id has become resident. Keep the document/history transaction
            // all-or-nothing, just like Add Layer.
            bridge?.disposeLayer(layer.id);
            throw error;
          }
        },
        () => get().resourceBridge?.disposeLayer(layer.id),
        undefined,
        undefined,
        { ...mutationOptions, consumesFreshCanvas: true },
      );

      const after = get().document;
      const creationCommand = after && publishedCommandsByDocument.get(after);
      if (after && creationCommand && findLayerById(after.layers, layer.id) === layer) {
        textLayerCreations.set(creationCommand, { before, after, epoch: get().documentReplacementEpoch });
        attachHistoryRecordedWitnessV1(creationCommand, recordedAddTextPayloadV1(text.content,
          { align: text.align, bold: text.bold, color: text.color, fontSize: text.fontSize, italic: text.italic, name: layer.name },
          position ? { x: text.x, y: text.y } : null, before.width, before.height), before, after);
      }
      set({
        activeLayerId: layer.id,
        selectedLayerIds: [layer.id],
        effectSoloTarget: null,
        selectedEffectId: null,
      });
    },
    cancelTextLayerCreation: (layerId, creationCommand) => {
      assertHistoryTransactionIdle();
      assertDocumentMutationAllowed();
      const state = get();
      const witness = textLayerCreations.get(creationCommand);
      const created = findLayerById(witness?.after.layers, layerId);
      // Only the exact, still-unedited creation can be discarded. A later edit
      // or a substituted document must retain its own layer and timeline.
      if (state.effectDraft || state.opacityDraft || activeMaskPropertiesDraft || !witness || witness.epoch !== state.documentReplacementEpoch || !created?.text || findLayerById(witness.before.layers, layerId)
        || state.history.undoStack.at(-1) !== creationCommand || state.document?.id !== witness.after.id
        || state.document.layers.length !== witness.after.layers.length
        || state.document.layers.some((layer, index) => layer !== witness.after.layers[index])) return false;
      get().undo();
      const undone = get();
      if (undone.document !== witness.before || undone.history.redoStack.at(-1) !== creationCommand) return false;
      const redoStack = undone.history.redoStack.slice(0, -1);
      const history = { ...undone.history, redoStack,
        estimatedMemoryBytes: estimateRetainedMemory(undone.history.undoStack, redoStack) };
      cleanHistory.carry(undone.history, history);
      activeHistoryTransaction = historyTransactionSentinel;
      try {
        try { set({ history }); } finally { disposeCommandsThatRemainDetached([creationCommand]); }
      } finally { activeHistoryTransaction = null; }
      return get().history === history;
    },
    discardJustAddedEffect: (layerId, nodeId) => {
      const state = get();
      if (activeHistoryTransaction !== null || state.effectDraft || state.opacityDraft || activeMaskPropertiesDraft || hasPendingRasterCommit()) return false;
      try { assertDocumentMutationAllowed(); } catch { return false; }
      const document = state.document;
      const layer = findLayerById(document?.layers, layerId);
      const command = state.history.undoStack.at(-1);
      if (!document || !layer || layer.effects.at(-1)?.id !== nodeId || !command
        || commandPublishedForDocument(document) !== command) return false;
      get().undo();
      const undone = get();
      const undoneLayer = findLayerById(undone.document?.layers, layerId);
      const removedOnlyThatNode = undone.history.redoStack.at(-1) === command && undone.document?.id === document.id
        && undoneLayer !== null && undoneLayer !== undefined && undoneLayer.effects.length === layer.effects.length - 1
        && undoneLayer.effects.every((node, index) => node === layer.effects[index])
        && undone.document.layers.length === document.layers.length
        && undone.document.layers.every((entry, index) => entry === document.layers[index] || entry.id === layerId);
      const layerIndex = document.layers.indexOf(layer);
      const removedJustAddedAdjustmentLayer = adjustmentLayerCreations.has(command)
        && undone.history.redoStack.at(-1) === command && undone.document?.id === document.id
        && layer.type === 'adjustment' && layer.effects.length === 1 && undoneLayer === undefined
        && layerIndex >= 0 && undone.document.layers.length === document.layers.length - 1
        && undone.document.layers.every((entry, index) => entry === document.layers[index < layerIndex ? index : index + 1]);
      if (!removedOnlyThatNode && !removedJustAddedAdjustmentLayer) {
        // Not the plain addition this gesture expected: put the timeline back exactly as it was.
        if (undone.history.redoStack.at(-1) === command) get().redo();
        return false;
      }
      const redoStack = undone.history.redoStack.slice(0, -1);
      const history = { ...undone.history, redoStack,
        estimatedMemoryBytes: estimateRetainedMemory(undone.history.undoStack, redoStack) };
      cleanHistory.carry(undone.history, history);
      activeHistoryTransaction = historyTransactionSentinel;
      try {
        try {
          set({ history, ...(undone.selectedEffectId === nodeId ? { selectedEffectId: null } : {}) });
        } finally { disposeCommandsThatRemainDetached([command]); }
      } finally { activeHistoryTransaction = null; }
      return get().history === history;
    },
    rasterizeTextLayer: (layerId) => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = findLayerById(document?.layers, targetId) ?? null;

      if (!document || !layer?.text || layerHasLockedAncestry(document, layer)) {
        return;
      }

      rasterizeDrawnLayer(document, layer, 'Rasterize text layer');
    },
    textLayerToSelection: (layerId, mode = 'replace') => selectTextLayerInk(get, layerId, mode),
    layerBoundsToSelection: (layerId, mode = 'replace') => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = findLayerById(document?.layers, targetId) ?? null;

      if (!document || !targetId || !layer || layer.type === 'group' || layer.size.w <= 0 || layer.size.h <= 0) {
        return;
      }

      const selection = rasterizePolygon(
        layerContentCorners(layer),
        { width: document.width, height: document.height, antialias: true },
      );

      if (!selection.bounds) {
        return;
      }

      get().applySelection(selection, mode, LAYER_BOUNDS_SELECTION_LABELS[mode]);
    },
    centerTextLayer: (layerId, axis = 'both') => centerTextLayerOnCanvas({
      get,
      runDocumentCommand,
      runTextDocumentCommand,
      runPointTextPlacement,
    }, layerId, axis),
    fitTextLayerToWidth: (layerId, target = 'canvas') => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = findLayerById(document?.layers, targetId) ?? null;

      if (!document || !targetId || !layer?.text || layer.locked) {
        return;
      }

      const fitBounds = target === 'selection'
        ? document.selection?.bounds ?? null
        : { x: 0, y: 0, w: document.width, h: document.height };

      if (!fitBounds || fitBounds.w <= 0) {
        return;
      }

      if (runPointTextPlacement(document, layer, TEXT_FIT_LABELS[target], fitBounds, 'fit-width')) return;
      const sourceSize = layerSourceSize(layer);
      const currentSelection = textToSelection(layer.text, sourceSize.w, sourceSize.h);

      if (!currentSelection.bounds) {
        return;
      }

      const fontSize = fittedTextFontSize(layer.text.fontSize, currentSelection.bounds.w, fitBounds.w, MIN_TEXT_FONT_SIZE, MAX_TEXT_FONT_SIZE);
      const sizedText = normalizeTextUpdate(layer.text, { fontSize }, sourceSize.w, sourceSize.h);
      const sizedSelection = textToSelection(sizedText, sourceSize.w, sourceSize.h);

      if (!sizedSelection.bounds) {
        return;
      }

      const fitCenterX = fitBounds.x + fitBounds.w / 2 - layer.offset.x;
      const patch = {
        ...textPositionForBoundsCenter(sizedText, sizedSelection.bounds, fitCenterX, sizedText.y, 'horizontal'),
        fontSize,
      };
      const maxX = Math.max(0, sourceSize.w - 1);
      const residualX = !layer.hasMask && layer.rotation === 0 && !layer.quad
        ? (patch.x < 0 ? patch.x : patch.x > maxX ? patch.x - maxX : 0)
        : 0;
      const nextText = normalizeTextUpdate(layer.text, patch, sourceSize.w, sourceSize.h);
      const applyFit = (current: Layer): Layer => {
        if (!current.text || current.locked) return current;
        const updated = { ...current, text: normalizeTextUpdate(current.text, patch, sourceSize.w, sourceSize.h) };
        return residualX !== 0 ? layerMovedToOffset(updated, { x: updated.offset.x + residualX, y: updated.offset.y }) : updated;
      };

      if (!textContentEquivalent(layer.text, nextText)) {
        runTextDocumentCommand(
          TEXT_FIT_LABELS[target], targetId,
          (currentDocument) => updateLayer(currentDocument, targetId, applyFit),
          { preserveTextSourceSize: true },
        );
      } else if (residualX !== 0) {
        runDocumentCommand(
          TEXT_FIT_LABELS[target],
          (currentDocument) => updateLayer(currentDocument, targetId, applyFit),
        );
      }
    },
    fitTextLayerToBounds: (layerId, target = 'canvas') => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = findLayerById(document?.layers, targetId) ?? null;

      if (!document || !targetId || !layer?.text || layer.locked) {
        return;
      }

      const fitBounds = target === 'selection'
        ? document.selection?.bounds ?? null
        : { x: 0, y: 0, w: document.width, h: document.height };

      if (!fitBounds || fitBounds.w <= 0 || fitBounds.h <= 0) {
        return;
      }

      if (runPointTextPlacement(document, layer, TEXT_BOX_FIT_LABELS[target], fitBounds, 'fit-bounds')) return;
      const sourceSize = layerSourceSize(layer);
      const currentSelection = textToSelection(layer.text, sourceSize.w, sourceSize.h);

      if (!currentSelection.bounds) {
        return;
      }

      const fontSize = fittedTextFontSizeForBounds(layer.text.fontSize, currentSelection.bounds, fitBounds, MIN_TEXT_FONT_SIZE, MAX_TEXT_FONT_SIZE);
      const sizedText = normalizeTextUpdate(layer.text, { fontSize }, sourceSize.w, sourceSize.h);
      const sizedSelection = textToSelection(sizedText, sourceSize.w, sourceSize.h);

      if (!sizedSelection.bounds) {
        return;
      }

      const patch = {
        ...textPositionForBoundsCenter(
          sizedText,
          sizedSelection.bounds,
          fitBounds.x + fitBounds.w / 2 - layer.offset.x,
          fitBounds.y + fitBounds.h / 2 - layer.offset.y,
        ),
        fontSize,
      };
      const maxX = Math.max(0, sourceSize.w - 1);
      const maxY = Math.max(0, sourceSize.h - 1);
      const canShiftOffset = !layer.hasMask && layer.rotation === 0 && !layer.quad;
      const residualX = canShiftOffset
        ? (patch.x < 0 ? patch.x : patch.x > maxX ? patch.x - maxX : 0)
        : 0;
      const residualY = canShiftOffset
        ? (patch.y < 0 ? patch.y : patch.y > maxY ? patch.y - maxY : 0)
        : 0;
      const nextText = normalizeTextUpdate(layer.text, patch, sourceSize.w, sourceSize.h);
      const applyFit = (current: Layer): Layer => {
        if (!current.text || current.locked) return current;
        const updated = { ...current, text: normalizeTextUpdate(current.text, patch, sourceSize.w, sourceSize.h) };
        return residualX !== 0 || residualY !== 0
          ? layerMovedToOffset(updated, { x: updated.offset.x + residualX, y: updated.offset.y + residualY })
          : updated;
      };

      if (!textContentEquivalent(layer.text, nextText)) {
        runTextDocumentCommand(
          TEXT_BOX_FIT_LABELS[target], targetId,
          (currentDocument) => updateLayer(currentDocument, targetId, applyFit),
          { preserveTextSourceSize: true },
        );
      } else if (residualX !== 0 || residualY !== 0) {
        runDocumentCommand(
          TEXT_BOX_FIT_LABELS[target],
          (currentDocument) => updateLayer(currentDocument, targetId, applyFit),
        );
      }
    },
    setTextContent: (layerId, partial) => {
      runTextDocumentCommand(
        'Edit text', layerId,
        (document) => updateLayer(document, layerId, (current) => {
          if (!current.text || current.locked) {
            return current;
          }

          const sourceSize = layerSourceSize(current);
          const room = get().resourceBridge ? textBoxRoomV1(current, document) : undefined;
          const next = normalizeTextUpdate(current.text, partial, sourceSize.w, sourceSize.h, room);
          const text = wordsKeptOnPhoto(current, textBoxShowingWords(current.text, 'runs' in partial && partial.y === undefined ? keepTextLinesInPlace(current.text, next) : next,
            textBoxReachV1(current, get().resourceBridge ? document : null).bottom), document);
          return { ...current, name: textLayerNameAfterEdit(current.name, current.text.content, text.content), text, ...(text.fontSize === current.text.fontSize && text.fontFamily === current.text.fontFamily ? {} : { offset: offsetKeepingWordsOnPhoto(current, text, document) }) };
        }),
        { keepsTextCorner: partial.x !== undefined || partial.y !== undefined },
      );
    },
    scaleTextLayerUniformly: (layerId, scale, nextOffset, undoDocument, label) => {
      const source = get();
      const sourceDocument = source.document;
      if (!sourceDocument || (undoDocument && undoDocument !== sourceDocument)) {
        return false;
      }
      const layer = findLayerById(sourceDocument.layers, layerId);
      const plan = layer && planUniformTextScale(layer, scale, nextOffset, Boolean(source.resourceBridge));
      if (!layer || !plan || isSameUniformTextPlan(layer, plan)) return false;
      const sourceSize = layerSourceSize(layer);
      const { w: nextW, h: nextH } = plan.sourceSize;

      const bridge = source.resourceBridge;
      const resizesSource = nextW !== sourceSize.w || nextH !== sourceSize.h;
      if (bridge && resizesSource && !canSizeTextLayer(bridge, plan.sourceSize)) return false;

      if (get().document !== sourceDocument || get().history !== source.history
        || get().documentReplacementEpoch !== source.documentReplacementEpoch
        || get().resourceBridge !== source.resourceBridge
        || findLayerById(get().document?.layers, layerId) !== layer) {
        return false;
      }

      const ran = runTextDocumentCommand(
        label?.trim() || 'Free transform',
        layerId,
        (document) => updateLayer(document, layerId, (current) => (
          current === layer
            ? { ...current, ...plan }
            : current
        )),
        { ...(undoDocument ? { undoDocument } : {}), preserveTextSourceSize: true },
      );

      return ran && get().document !== sourceDocument;
    },
    commitTextRunStyle: (layerId, request) => {
      const source = get();
      const result: { status: TextRunStyleCommitStatus; after: Document | null; resourceEntered: boolean } = {
        status: 'document-stale', after: null, resourceEntered: false,
      };
      try {
        const ran = runTextDocumentCommand(
          'Format selected text', layerId,
          (document) => {
            if (document !== request.expectedDocument || document.revision !== request.revision
              || source.documentReplacementEpoch !== request.replacementEpoch) return document;
            const layer = findLayerById(document.layers, layerId);
            if (source.activeLayerId !== layerId || !layer?.text || layer.locked || layer.text !== request.expectedText) {
              result.status = 'target-unavailable';
              return document;
            }
            const formatted = formatTextRuns(layer.text, request, request.change);
            if (!formatted.ok) { result.status = formatted.reason; return document; }
            if (!formatted.changed) { result.status = 'unchanged'; return document; }
            if (!source.resourceBridge?.copyLayerChecked || !source.resourceBridge.restoreLayerChecked
              || (!source.resourceBridge.replaceLayerPixelsChecked && !source.resourceBridge.installLayerPixelsChecked)) {
              result.status = 'resource-unavailable';
              return document;
            }
            result.after = updateLayer(document, layerId, current => ({ ...current, text: textBoxShowingWords(request.expectedText,
              keepTextLinesInPlace(request.expectedText, formatted.text), textBoxReachV1(current, document).bottom) }));
            return result.after;
          },
          undefined,
          () => { result.resourceEntered = true; },
        );
        if (!ran && result.after) return 'mutation-refused';
        if (ran && typeof ran === 'object' && result.after) result.after = ran;
      } catch {
        // Resource entry can precede model publication; neither a thrown bridge
        // nor a later notification failure proves that the pixels stayed intact.
        return result.resourceEntered || get().document !== source.document || get().history !== source.history
          ? 'publication-unconfirmed' : 'mutation-refused';
      }
      if (!result.after) return result.status;
      const state = get();
      const command = publishedCommandsByDocument.get(result.after);
      return state.document === result.after && command !== undefined
        && state.history.undoStack[state.history.undoStack.length - 1] === command
        ? 'committed' : 'publication-unconfirmed';
    },
    commitTextSplices: (layerId, request) => {
      const source = get();
      const result: { status: TextSpliceCommitStatus; resourceEntered: boolean; after: Document | null } = {
        status: 'document-stale', resourceEntered: false, after: null,
      };

      try {
        const ran = runTextDocumentCommand(
          'Edit text', layerId,
          (document) => {
            // The caller's visible buffer is tied to this exact document. A
            // same-id replacement must not receive an old edit intent.
            if (document !== request.expectedDocument
              || document.id !== request.documentId
              || document.revision !== request.baseRevision) {
              result.status = 'document-stale';
              return document;
            }

            const layer = findLayerById(document.layers, layerId);
            if (!layer?.text || layer.locked) {
              result.status = 'target-unavailable';
              return document;
            }

            // Replay against CURRENT sidecars only after proving that the
            // current text still is the input surface's exact base string.
            if (layer.text.content !== request.baseContent) {
              result.status = 'content-stale';
              return document;
            }

            const replayed = applyTextSplices(layer.text, request.splices);
            if (!replayed.ok) {
              result.status = replayed.reason;
              return document;
            }
            if (replayed.text.content !== request.finalContent) {
              result.status = 'final-content-mismatch';
              return document;
            }
            const size = layerSourceSize(layer);
            let finalText = request.layout || request.runs !== undefined ? normalizeTextUpdate(replayed.text, {
              ...(request.runs !== undefined ? { runs: request.runs ?? undefined } : {}),
              ...(request.layout ? {
              // Admission rounds an origin, so an unmoved fractional one is left out rather than nudged.
              ...(request.layout.x !== undefined && request.layout.x !== layer.text.x ? { x: request.layout.x } : {}),
              ...(request.layout.y !== undefined && request.layout.y !== layer.text.y ? { y: request.layout.y } : {}),
              ...Object.prototype.hasOwnProperty.call(request.layout, 'boxWidth') ? { boxWidth: request.layout.boxWidth } : {},
              ...Object.prototype.hasOwnProperty.call(request.layout, 'boxHeight') ? { boxHeight: request.layout.boxHeight } : {},
              ...(request.layout.overflow !== undefined ? { overflow: request.layout.overflow } : {}),
              ...(request.layout.fontSize !== undefined ? { fontSize: request.layout.fontSize } : {}),
              ...(request.layout.fontFamily !== undefined ? { fontFamily: request.layout.fontFamily } : {}),
              ...(request.layout.bold !== undefined ? { bold: request.layout.bold } : {}),
              ...(request.layout.fontWeight !== undefined ? { fontWeight: request.layout.fontWeight } : {}),
              ...(request.layout.italic !== undefined ? { italic: request.layout.italic } : {}),
              ...(request.layout.align !== undefined ? { align: request.layout.align } : {}),
              ...(request.layout.lineHeight !== undefined ? { lineHeight: request.layout.lineHeight } : {}),
              ...(request.layout.letterSpacing !== undefined ? { letterSpacing: request.layout.letterSpacing } : {}),
              ...(request.layout.color !== undefined ? { color: request.layout.color } : {}),
              ...(request.layout.caps !== undefined ? { caps: request.layout.caps } : {}),
              ...(Object.prototype.hasOwnProperty.call(request.layout, 'bend') ? { bend: request.layout.bend } : {}),
              } : {}),
            }, size.w, size.h, get().resourceBridge ? textBoxRoomV1(layer, document) : undefined) : keepTextLinesInPlace(layer.text, replayed.text);
            // Admission keeps an origin inside the layer; one that keeps recolored lines in place may sit just above it.
            const keptY = request.layout?.y;
            if (request.layout && get().resourceBridge) finalText = pointTextAtDraftOriginV1(layer, finalText, request.layout);
            if (finalText.runs?.length && keptY !== undefined && keptY < 0 && keptY >= -finalText.fontSize / 2) finalText = { ...finalText, y: keptY };
            if (textContentEquivalent(finalText, layer.text) && request.readable === undefined) {
              result.status = 'unchanged';
              return document;
            }

            result.status = 'committed';
            result.after = updateLayer(document, layerId, (current) => {
              if (!current.text || current.locked) return current;
              const next = { ...current, name: textLayerNameAfterEdit(current.name, current.text.content, finalText.content), text: finalText };
              return request.readable === undefined ? next : layerWithReadableText(next, request.readable);
            });
            return result.after;
          },
          undefined,
          () => { result.resourceEntered = true; },
        );
        if (!ran && result.after) return 'target-unavailable';
        if (ran && typeof ran === 'object' && result.after) result.after = ran;
      } catch {
        return result.resourceEntered || get().document !== source.document || get().history !== source.history
          ? 'publication-unconfirmed' : 'target-unavailable';
      }
      if (result.status !== 'committed' || !result.after) return result.status;
      const state = get();
      const command = publishedCommandsByDocument.get(result.after);
      return state.document === result.after && command !== undefined
        && state.history.undoStack[state.history.undoStack.length - 1] === command
        ? 'committed' : 'publication-unconfirmed';
    },
    setLayoutFrames: (frames) => {
      runDocumentCommand('Change layout frames', (document) => bumpRevision({
        ...document,
        layoutFrames: normalizeLayoutFrames(frames, { w: document.width, h: document.height }),
      }));
    },
    addShapeLayer: (kind, rect, options) => {
      const content = validateVectorContent({
        shapes: [{
          id: createId('shape'),
          path: shapePathFromRect(kind, rect, options.sides, { cornerRadius: options.cornerRadius }),
          fill: options.fill,
          stroke: options.stroke,
        }],
      });

      if (!content) {
        return;
      }

      insertVectorLayer(content, kind === 'line' && options.stroke.heads ? 'Arrow' : SHAPE_LAYER_NAMES[kind], 'Add shape layer');
    },
    addPathLayer: (path, style) => get().addVectorLayer({ shapes: [{ id: createId('shape'), path, fill: style.fill, stroke: style.stroke }] }, 'Path', 'Add path layer'),
    addVectorLayer: (made, baseName, label, name) => {
      const content = validateVectorContent(made);
      if (!content) return false;
      try {
        return insertVectorLayer(content, baseName, label, undefined, name);
      } catch (error) {
        // The graphics card had no room, and the notice has said so.
        if (error instanceof TextureRefusedError) return false;
        throw error;
      }
    },
    addShapeWithWords: ({ group, shape, text }, label, selectedLayerId, replaces) => {
      settleRasterEditsBeforeHistoryMoves();
      const before = get().document;
      if (!before) return null;
      const made = [group, shape, text];
      const old = findLayerById(before.layers, replaces);
      if (replaces && (!old?.text || old.locked || old.hasMask)) return null;
      const kept = old && createId('replaced-text');
      const withMade = (document: Document) => replaceLayers(document, [...document.layers.filter((layer) => layer !== old), ...made], selectedLayerId);
      if (!admitDocumentGrowthOrWarn(before, withMade(before))) return null;
      const dispose = () => { for (const { id } of [shape, text]) get().resourceBridge?.disposeLayer(id); };
      const bringBack = () => { dispose(); if (old && kept) get().resourceBridge?.replaceLayer(kept, old.id); };
      let hasCopy = false;
      const oldSize = old && layerSourceSize(old);
      try {
        runDocumentCommand(label, withMade, () => {
          try {
            for (const layer of [shape, text]) get().resourceBridge?.createLayer(layer);
            renderVectorLayerPixels(shape);
            renderTextLayerPixels(text);
            if (old && kept) {
              if (!hasCopy) get().resourceBridge?.copyLayer(old.id, kept);
              hasCopy = true;
              get().resourceBridge?.disposeLayer(old.id);
            }
          } catch (error) {
            dispose();
            throw error;
          }
        }, bringBack, kept ? [kept] : undefined, oldSize ? oldSize.w * oldSize.h * 8 : undefined, { consumesFreshCanvas: true });
      } catch (error) {
        // The graphics card had no room, and the notice has said so.
        if (error instanceof TextureRefusedError) return null;
        throw error;
      }
      const after = get().document;
      const command = after && publishedCommandsByDocument.get(after);
      if (!after || !command || after === before) return null;
      textLayerCreations.set(command, { before, after, epoch: get().documentReplacementEpoch });
      set({ activeLayerId: selectedLayerId, selectedLayerIds: [selectedLayerId], effectSoloTarget: null, selectedEffectId: null });
      return command;
    },
    addTextGroup: (group, textLayers, label) => {
      settleRasterEditsBeforeHistoryMoves();
      const before = get().document;
      if (!before) return false;
      const withMade = (document: Document) => replaceLayers(document, [...document.layers, group, ...textLayers], group.id);
      if (!admitDocumentGrowthOrWarn(before, withMade(before))) return false;
      const dispose = () => { for (const { id } of textLayers) get().resourceBridge?.disposeLayer(id); };
      try {
        runDocumentCommand(label, withMade, () => {
          try {
            for (const layer of textLayers) get().resourceBridge?.createLayer(layer);
            for (const layer of textLayers) renderTextLayerPixels(layer);
          } catch (error) {
            dispose();
            throw error;
          }
        }, dispose, undefined, undefined, { consumesFreshCanvas: true });
      } catch (error) {
        // The graphics card had no room, and the notice has said so.
        if (error instanceof TextureRefusedError) return false;
        throw error;
      }
      if (get().document === before) return false;
      set({ activeLayerId: group.id, selectedLayerIds: [group.id], effectSoloTarget: null, selectedEffectId: null });
      return true;
    },
    addContactShadow: (source, target, shadow) => {
      const state = get();
      if (state.document !== source || activeLayerOf(source) !== target || !state.resourceBridge
        || target.type !== 'raster' || target.locked || target.clipToBelow || hasPendingRasterCommit()) return false;
      const content = validateVectorContent({
        shapes: [{
          id: createId('shape'),
          path: shapePathFromRect('ellipse', shadow.rect),
          fill: { color: '#000000', alpha: 1, enabled: true },
          stroke: { color: '#000000', alpha: 1, enabled: false, width: 0 },
        }],
      });
      if (!content || !Number.isFinite(shadow.blur) || shadow.blur <= 0 || shadow.blur > 300) return false;
      const blur = createAdjustmentNode('gaussian-blur');
      blur.params.stdDevX = shadow.blur;
      blur.params.stdDevY = shadow.blur;
      return insertVectorLayer(content, CONTACT_SHADOW_COPY.layer, CONTACT_SHADOW_COPY.history,
        { below: target, effects: [blur], opacity: 0.35 }) ?? false;
    },
    setVectorSelection: (ref) => {
      set((state) => (state.vectorSelection === ref ? {} : { vectorSelection: ref }));
    },
    updateVectorContent: (layerId, content, label, requestedOptions) => {
      // Settle first: the pre-run source and undo target below must come from the settled document.
      flushPendingRasterCommit();
      const document = get().document;
      const options = resolveGestureUndoOptions(requestedOptions);
      const layer = findLayerById(document?.layers, layerId) ?? null;

      if (!document || !layer?.vector || layer.locked) {
        return;
      }

      const next = validateVectorContent(content);

      if (!next) {
        return;
      }

      const previousLayer = findLayerById((options?.undoDocument ?? document).layers, layerId);
      if (!previousLayer?.vector) return;
      const bridge = get().resourceBridge;
      const growth = !bridge || canGrowVectorLayer(bridge) ? growShapeLayer(layer, next, document, bridge?.maxTextureSize ?? Infinity) : null;
      const shift = requestedOptions?.offsetDelta;
      const shiftOffset = (target: Layer): Layer => (shift && Number.isFinite(shift.x) && Number.isFinite(shift.y) && (shift.x || shift.y) ? { ...target, offset: { x: target.offset.x + shift.x, y: target.offset.y + shift.y } } : target);
      const shiftedGrowth = growth && { ...growth, layer: shiftOffset(growth.layer) };
      const drawn = shiftedGrowth?.layer.vector ?? next;
      let source: ReturnType<typeof vectorSourceHistory.prepare>;
      try {
        source = vectorSourceHistory.prepare({ layer, previousLayer, next: drawn, growth: shiftedGrowth,
          undoDocument: options?.undoDocument === document ? undefined : options?.undoDocument });
      } catch (error) {
        if (tellGraphicsMemoryRefusal(error, 'edit')) return;
        throw error;
      }
      if (source === 'refused') return;
      const historyOptions = { ...options, ...(source?.ownStep ? { coalesceKey: undefined, undoDocument: undefined } : {}), onRetire: source?.retire };
      try {
        runDocumentCommand(
          label.trim() || 'Edit vector shape',
          (currentDocument) => updateLayer(currentDocument, layerId, (current) => (
            current.vector && !current.locked
              ? { ...shiftOffset(growth?.layer ?? { ...current, vector: next }), name: codeLayerNameAfterEdit(current.name, current.vector.code, next.code) } : current
          )),
          source?.redo,
          source?.undo,
          source?.backupIds,
          source?.memoryBytes,
          historyOptions,
        );
      } catch (error) {
        // The graphics card had no room, and the notice has said so.
        if (error instanceof TextureRefusedError) return;
        throw error;
      }

      // Structural edits (delete anchor) shift the positional indices; clamp
      // the selection against the committed content rather than letting the
      // next gesture edit a different anchor than the one highlighted.
      set((state) => {
        const reconciled = reconcileAnchorRef(drawn, state.vectorSelection);
        return reconciled === state.vectorSelection ? {} : { vectorSelection: reconciled };
      });
    },
    rasterizeVectorLayer: (layerId) => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = findLayerById(document?.layers, targetId) ?? null;

      if (!document || !layer?.vector || layer.locked) {
        return;
      }

      rasterizeDrawnLayer(document, layer, 'Rasterize vector layer');
    },
    vectorLayerToSelection: (layerId) => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = findLayerById(document?.layers, targetId) ?? null;

      if (!document || !targetId || !layer?.vector) {
        return;
      }

      const sourceSize = layerSourceSize(layer);

      if (sourceSize.w <= 0 || sourceSize.h <= 0) {
        return;
      }

      const mask = new Float32Array(sourceSize.w * sourceSize.h);
      let covered = false;

      for (const shape of layer.vector.shapes) {
        for (const subpath of flattenVectorPath(shape.path)) {
          if (!subpath.closed) {
            continue;
          }

          // Decimate before rasterizing: adaptive flattening emits far more
          // vertices than a selection scanline needs (Lane C's O(W·H·N) note).
          const points = decimatePolyline(subpath.points);

          if (points.length < 3) {
            continue;
          }

          const partial = rasterizePolygon(points, { width: sourceSize.w, height: sourceSize.h, antialias: true });

          for (let index = 0; index < mask.length; index += 1) {
            const value = partial.data[index] ?? 0;

            if (value > (mask[index] ?? 0)) {
              mask[index] = value;
            }
          }

          covered = true;
        }
      }

      if (!covered) {
        return;
      }

      const localSelection = createSelectionFromMask(sourceSize.w, sourceSize.h, mask);
      const selection = sourceSelectionToDocument(localSelection, layer, document);

      if (!selection.bounds) {
        return;
      }

      get().applySelection(selection, 'replace', 'Vector path to selection');
    },
    addAdjustmentLayer: (type, settings) => {
      if (type === 'smooth-skin') return requestSmoothSkin();
      flushPendingRasterCommit();
      const before = get().document;

      if (!before) {
        return;
      }

      const beforeSelectedLayerIds = [...get().selectedLayerIds];
      const beforeEditTarget = get().activeEditTarget;
      const beforeSelectedEffectId = get().selectedEffectId;
      const node = newNodeForPhoto(type, before, settings);
      const label = opDisplayLabel(type);
      const repair = topRepairOver(before, activeLayerOf(before));
      const layer = createAdjustmentLayer({
        name: label,
        width: before.width,
        height: before.height,
        effects: [node],
        parentId: repair ? repair.parentId : parentForNewLayer(before),
      });
      const index = repair ? insertionIndexAboveClippingRun(before.layers, repair.id, repair.parentId) : insertionIndexAboveActive(before, layer.parentId);
      // The selection becomes the layer's mask and is cleared: left live it would multiply the soft edges twice,
      // and without the mask the adjustment would flood the photo on Deselect.
      // Agents get the same clearing as people. One revision step, not setDocumentSelection's second one: recordings
      // and the agent executor accept only `before.revision + 1`.
      const masked = Boolean(before.selection?.bounds && get().resourceBridge);
      const after = masked
        ? { ...insertLayer(before, { ...layer, hasMask: true }, index), selection: null }
        : insertLayer(before, layer, index);
      if (masked && !admitDocumentGrowthOrWarn(before, after)) return;
      const liveBridge = (): LayerResourceBridge => {
        const bridge = get().resourceBridge;
        if (!bridge) throw new Error('The canvas backing store is unavailable for layer-mask history.');
        return bridge;
      };
      const installMask = (): void => {
        const bridge = liveBridge();
        // Read from `before` each time: History already bills and compacts that selection, a copy would be a second one.
        const coverage = before.selection!;
        try {
          bridge.createMask(layer, 1);
          (bridge.uploadMaskTopDown ?? bridge.uploadMask)(layer.id, coverage.width, coverage.height, coverage.data);
          if (get().resourceBridge !== bridge) throw new Error('The canvas backing store changed while creating the mask.');
        } catch (error) {
          try { bridge.disposeLayer(layer.id); } catch { /* Preserve the allocation/upload failure. */ }
          throw error;
        }
      };

      const command: Command = {
        label: 'Add ' + label + ' adjustment layer',
        do: () => {
          if (masked) installMask();
          setDocumentFromCommand(after, undefined, beforeSelectedLayerIds.length > 1 ? [...beforeSelectedLayerIds, layer.id] : [layer.id]);
          set({ effectSoloTarget: null, selectedEffectId: node.id });
        },
        undo: () => {
          // disposeLayer, not deleteMask: a non-raster layer's mask also owns a stand-in source texture.
          if (masked) liveBridge().disposeLayer(layer.id);
          setDocumentFromCommand(before, undefined, beforeSelectedLayerIds, beforeEditTarget);
          set({ effectSoloTarget: null, selectedEffectId: beforeSelectedEffectId });
        },
      };
      attachOperatorHistoryRecipeMintWitnessV1(command, before, after, operatorNodeRecipeMintV1(node, true));
      adjustmentLayerCreations.add(command);
      executeCommand(command, masked ? { maskOrigin: { layerId: layer.id, before, fromSelection: true } } : undefined);
      if (masked) set({ droppedSelection: { documentId: before.id, selection: before.selection! } });
    },
    toggleEffect: (layerId, nodeId) => {
      const document = get().document;
      const current = document ? findLayerEffect(document, layerId, nodeId) : null;
      if (current && adjustmentUnavailable(current)) return;
      runDocumentCommand(effectActionHistoryLabel(current?.enabled ? 'Hide' : 'Show', current), (document) =>
        maskRoom.give(document, updateEffect(document, layerId, nodeId, (node) => (
          adjustmentUnavailable(node) ? node : { ...node, enabled: !node.enabled }
        ))),
        maskRoom.redo, maskRoom.undo,
      );
    },
    setAdjustmentArea: (layerId, nodeId, to) => {
      const { document } = get();
      const moved = document ? moveAdjustmentArea(document, layerId, nodeId, to) : null;
      if (moved && !moved.ok) return tellRefusedEdit(moved.message);
      runDocumentCommand(to === 'whole' ? 'Cover whole layer' : 'Use current selection', (current) => {
        const next = moveAdjustmentArea(current, layerId, nodeId, to);
        return next.ok ? next.document : current;
      });
    },
    duplicateEffect: (layerId, nodeId) => {
      flushPendingRasterCommit();
      const before = get().document;

      if (!before) {
        return;
      }

      const duplicated = duplicateEffectNode(before, layerId, nodeId);

      if (!duplicated) {
        return;
      }

      const label = effectName(duplicated.node);
      executeCommand({
        label: 'Duplicate ' + label,
        do: () => {
          setDocumentFromCommand(duplicated.document);
          set({ effectSoloTarget: null, selectedEffectId: duplicated.node.id });
        },
        undo: () => {
          setDocumentFromCommand(before);
          set({ effectSoloTarget: null, selectedEffectId: nodeId });
        },
      });
    },
    setEffectStackEnabled: (layerId, enabled) => {
      runDocumentCommand(
        enabled ? 'Show adjustments' : 'Hide adjustments',
        (document) => maskRoom.give(document, setEffectStackEnabledValue(document, layerId, enabled)),
        maskRoom.redo, maskRoom.undo,
      );
    },
    deleteEffect: (layerId, nodeId) => {
      const document = get().document;
      runDocumentCommand(
        effectActionHistoryLabel('Delete', document ? findLayerEffect(document, layerId, nodeId) : null),
        (document) => removeEffect(document, layerId, nodeId),
        () => get().resourceBridge?.invalidateEffectCache(nodeId),
      );
      set((state) => ({
        effectSoloTarget: state.effectSoloTarget?.nodeId === nodeId ? null : state.effectSoloTarget,
        selectedEffectId: state.selectedEffectId === nodeId ? null : state.selectedEffectId,
      }));
    },
    deleteEffects: (label, requested, changes = []) => {
      const before = get().document;
      const removals = requested.filter(removal => findLayerById(before?.layers, removal.layerId)?.effects.some(effect => effect.id === removal.nodeId));
      const changed = changes.filter(change => findLayerById(before?.layers, change.layerId)?.effects.some(effect => effect.id === change.node.id));
      if (removals.length + changed.length === 0) return false;
      runDocumentCommand(
        label,
        (document) => changed.reduce((next, { layerId, node }) => updateLayer(next, layerId, layer => ({ ...layer, effects: layer.effects.map(effect => effect.id === node.id ? node : effect) })),
          removals.reduce((next, removal) => removeEffect(next, removal.layerId, removal.nodeId), document)),
        () => { for (const nodeId of [...removals.map(removal => removal.nodeId), ...changed.map(change => change.node.id)]) get().resourceBridge?.invalidateEffectCache(nodeId); },
      );
      const removed = new Set(removals.map(removal => removal.nodeId));
      set((state) => ({
        effectSoloTarget: state.effectSoloTarget && removed.has(state.effectSoloTarget.nodeId) ? null : state.effectSoloTarget,
        selectedEffectId: state.selectedEffectId && removed.has(state.selectedEffectId) ? null : state.selectedEffectId,
      }));
      return get().document !== before;
    },
    reorderEffect: (layerId, nodeId, targetNodeId, position) => {
      runDocumentCommand('Reorder adjustments', (document) => reorderEffect(document, layerId, nodeId, targetNodeId, position));
    },
    setEffectParam: (layerId, nodeId, paramName, value) => {
      flushPendingRasterCommit();
      retireActiveMaskPropertiesDraftToBefore();
      const before = get().document;
      if (!before) return;
      const after = setEffectParamValue(before, layerId, nodeId, paramName, value);
      runOperatorDocumentCommand(
        effectParameterHistoryLabel(findLayerEffect(before, layerId, nodeId), [paramName]),
        before,
        after,
        operatorNodeRecipeMintFromDocumentV1(after, layerId, nodeId),
        'adjustment',
      );
    },
    resetEffectParams: (layerId, nodeId) => {
      flushPendingRasterCommit();
      retireActiveMaskPropertiesDraftToBefore();
      const before = get().document;
      const node = before ? findLayerEffect(before, layerId, nodeId) : null;
      const label = node ? 'Reset ' + effectName(node) : 'Reset effect';
      if (!before) return;
      const after = resetEffectParamsValue(before, layerId, nodeId);
      runOperatorDocumentCommand(label, before, after, operatorNodeRecipeMintFromDocumentV1(after, layerId, nodeId));
    },
    setEffectOpacity: (layerId, nodeId, value) => {
      flushPendingRasterCommit();
      retireActiveMaskPropertiesDraftToBefore();
      const before = get().document;
      if (!before) return;
      const after = setEffectOpacityValue(before, layerId, nodeId, value);
      runOperatorDocumentCommand(
        effectOpacityHistoryLabel([findLayerEffect(before, layerId, nodeId)]),
        before,
        after,
        operatorNodeRecipeMintFromDocumentV1(after, layerId, nodeId),
        'adjustment',
      );
    },
    setEffectsOpacity: (layerId, values) => {
      flushPendingRasterCommit();
      retireActiveMaskPropertiesDraftToBefore();
      const before = get().document;
      if (!before || new Set(values.map(({ nodeId }) => nodeId)).size !== values.length
        || values.some(({ nodeId, opacity }) => !Number.isFinite(opacity) || !findLayerEffect(before, layerId, nodeId))) return;
      const after = values.reduce((document, { nodeId, opacity }) =>
        setEffectOpacityValue(document, layerId, nodeId, opacity), before);
      runOperatorDocumentCommand(
        effectOpacityHistoryLabel(values.map(({ nodeId }) => findLayerEffect(before, layerId, nodeId))),
        before, after, null, 'adjustment');
    },
    previewEffectOpacity: (token, value) => previewOwnedEffect(token, 'opacity', (document, draft) =>
      setEffectOpacityValue(document, draft.layerId, draft.nodeId, value)),
    beginEffectParamChange: (layerId, nodeId, kind = 'param') => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      const state = get();
      const document = state.document;
      if (state.effectDraft) return { status: state.effectDraft.phase === 'conflict' ? 'conflict' : 'refused' };
      if (!document || document.revision < 0 || state.opacityDraft || activeMaskPropertiesDraft || !findLayerEffect(document, layerId, nodeId)) return { status: 'refused' };
      const token = Object.freeze({}) as EffectDraftToken;
      issuedEffectTokens.add(token);
      effectAdmissionGeneration += 1;
      const draft: ActiveEffectDraft = {
        version: 1, phase: 'active', token, layerId, nodeId, kind, before: document,
        beforeSelectedLayerIds: [...state.selectedLayerIds], positiveRevisionFloor: document.revision,
        ...effectDraftWitness(state),
      };
      publishingEffectDraft = draft;
      try { set({ effectDraft: draft }); } catch { /* Publication is judged from the exact live record. */ }
      finally { publishingEffectDraft = null; }
      return get().effectDraft === draft && ownsEffectDraft(draft, get())
        ? { status: 'started', token } : { status: 'refused' };
    },
    previewEffectParam: (token, paramName, value) => previewOwnedEffect(token, 'param', (document, draft) =>
      setEffectParamValue(document, draft.layerId, draft.nodeId, paramName, value)),
    commitEffectParamChange: (token) => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      const draft = currentOwnedEffectDraft(token);
      if (!draft) return effectDraftRefusal(token);
      const ownerAdmissionGeneration = effectAdmissionGeneration;
      const after = get().document!;
      const committed = maskRoom.give(draft.before, committedRevisionAfterPreview(after, draft.before));
      const beforeNode = findLayerEffect(draft.before, draft.layerId, draft.nodeId);
      const afterNode = findLayerEffect(after, draft.layerId, draft.nodeId);
      // Taps that came back to where their run began are not an edit: the run's step goes, as a drag's would.
      const runStart = stepKeyRunStart();
      const runUnchanged = runStart !== undefined
        && effectNodesEqualByValue(findLayerEffect(runStart, draft.layerId, draft.nodeId), afterNode);
      if (runUnchanged || effectNodesEqualByValue(beforeNode, afterNode)) {
        settleEffectState(draft, (state) => {
          if (!ownsEffectDraft(draft, state)) return state;
          recordIsolationDocument(state, undefined, draft.before);
          return {
            ...(after === draft.before ? {} : setDocumentForLayerMutation(draft.before, state, draft.beforeSelectedLayerIds)),
            effectDraft: null,
            historyThumbnailCaptureTarget: null,
          };
        });
        if (runUnchanged && settledEffectTokens.has(token)) {
          get().undo();
          return { status: 'unchanged', undoReady: true };
        }
        return effectDraftRefusal(token);
      }
      const before = draft.before;
      const selectedLayerIds = draft.beforeSelectedLayerIds;
      const command: Command = {
        icon: 'adjustment',
        label: draft.kind === 'opacity' ? effectOpacityHistoryLabel([findLayerEffect(before, draft.layerId, draft.nodeId)]) : effectParameterHistoryLabel(
          findLayerEffect(before, draft.layerId, draft.nodeId),
          Object.keys(findLayerEffect(committed, draft.layerId, draft.nodeId)?.params ?? {}).filter((name) =>
            !Object.is(findLayerEffect(before, draft.layerId, draft.nodeId)?.params[name],
              findLayerEffect(committed, draft.layerId, draft.nodeId)?.params[name])),
        ),
        do: () => setDocumentFromCommand(committed, undefined, selectedLayerIds),
        undo: () => setDocumentFromCommand(before, undefined, selectedLayerIds),
      };
      const undoDocument = joinStepKeyRun(command, before, selectedLayerIds);
      maskRoom.follow(command, undoDocument, committed);
      const narrowMask = maskRoom.redo(before, committed);
      try {
        completedDocumentCommandWitnesses.set(command, {
          before: undoDocument, after: committed, initialPublishedAfter: null, resourceReplayPublication: null,
        });
        attachOperatorHistoryRecipeMintWitnessV1(command, before, committed,
          operatorNodeRecipeMintFromDocumentV1(committed, draft.layerId, draft.nodeId));
        pushCompletedCommand(command, undefined, committed, after, selectedLayerIds, draft);
      } catch { /* Pre-publication failure leaves the exact draft available for recovery. */ }
      if (effectCommitReceipts.has(token)) return { status: 'committed', undoReady: effectCommitIsCurrent(token) };
      narrowMask();
      if (get().effectDraft === draft && ownsEffectDraft(draft, get())) return { status: 'refused' };
      retainEffectConflict(draft, draft.before.id, draft.replacementEpoch, ownerAdmissionGeneration);
      return effectDraftRefusal(token);
    },
    cancelEffectParamChange: (token) => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      const draft = currentOwnedEffectDraft(token);
      if (!draft) return effectDraftRefusal(token);
      try {
        settleEffectState(draft, (state) => {
          if (state.effectDraft !== draft || !ownsEffectDraft(draft, state)) return state;
          recordIsolationDocument(state, undefined, draft.before);
          return { ...setDocumentForLayerMutation(draft.before, state, draft.beforeSelectedLayerIds),
            effectDraft: null, historyThumbnailCaptureTarget: null };
        });
      } catch { /* A subscriber may throw after the cancellation was published. */ }
      return { status: settledEffectTokens.has(token) ? 'cancelled' : 'refused' };
    },
    keepEffectDraftCurrentState: (token) => {
      try { assertHistoryTransactionIdle(); assertDocumentMutationAllowed(); } catch { return { status: 'refused' }; }
      const draft = get().effectDraft;
      if (!draft || draft.token !== token || draft.phase !== 'conflict' || !issuedEffectTokens.has(token)) return { status: 'refused' };
      const before = get().document;
      const kept = before && before.revision <= 0
        ? { ...before, revision: Math.max(0, draft.positiveRevisionFloor) + 1 } : before;
      try {
        settleEffectState(draft, (state) => {
          if (state.effectDraft !== draft || state.document !== before) return state;
          return { document: kept, effectDraft: null, dirty: state.dirty || kept !== state.document };
        });
      } catch { /* Only the live publication determines whether recovery succeeded. */ }
      return { status: settledEffectTokens.has(token) ? 'kept' : 'refused' };
    },
    replaceLayerBackground: (source, expectedBridge, subject, color, target, label = BACKGROUND_REPLACEMENT_COPY.history) => {
      const state = get();
      const layer = target?.layer ?? activeLayerOf(source);
      if (state.document !== source || state.resourceBridge !== expectedBridge || hasPendingRasterCommit()
        || !layer || !canReplaceBackground(source, layer, subject, color, target)) return false;

      const { backdrop, fill, layers: plannedLayers } = planNewBackground(source, layer, color, layerName(source, BACKGROUND_REPLACEMENT_COPY.layer), target);
      const { ground } = target ?? {};
      const maybeShadow = ground ? shadowOfThing(source, layer) : null;
      const oldShadow = maybeShadow && ground && source.layers.indexOf(maybeShadow) === source.layers.indexOf(ground) + 1 ? maybeShadow : null;
      const clearPlacedFit = Boolean(ground && (oldShadow || layer.effects.some(madeByPlacedLight)));
      const layers = plannedLayers
        .filter((kept) => kept !== oldShadow)
        .map((entry) => (clearPlacedFit && entry.id === layer.id
          ? { ...entry, effects: fitted(entry.effects, { light: null, blur: 0, grain: null }), maskProperties: softened(entry, 0) }
          : entry));
      const newGround = label === BACKGROUND_REPLACEMENT_COPY.history;
      // A mask made from the selection takes it, as in `addLayerMask`; a mended cut-out began as that selection.
      const taken = !layer.hasMask && subject && (newGround || subject === source.selection) ? source.selection : null;
      const replaced = clearPlacedFit ? pruneUnreferencedLutAssets(replaceLayers(source, layers, layer.id)) : replaceLayers(source, layers, layer.id);
      const after = taken ? { ...replaced, selection: null } : replaced;
      if (!admitDocumentGrowthOrWarn(source, after)) return false;
      const coverage = !layer.hasMask && subject ? documentSelectionToSource(subject, layer) : null;
      const edges = target?.edges?.() ?? [], oldGround = ground ? createId('replaced-ground') : null, oldShadowBackup = oldShadow ? createId('replaced-shadow') : null;
      const chosen = layer.id === source.activeLayerId;
      // After Replace or Remove Background the next color or word is for the picture; after Add Mask a person goes on in the mask.
      const afterTarget: ActiveEditTarget | null = coverage ? { kind: label === BACKGROUND_REPLACEMENT_COPY.maskHistory ? 'mask' : 'layer', layerId: layer.id } : chosen ? state.activeEditTarget : null;
      const afterSelected = chosen ? state.selectedLayerIds : [layer.id];
      const releaseMask = (bridge: LayerResourceBridge) => { if (layer.type === 'raster') bridge.deleteMask(layer.id); else bridge.disposeLayer(layer.id); };
      if (get().document !== source || get().resourceBridge !== expectedBridge) return false;

      let restoreEdges: ((live: LayerResourceBridge) => void) | null = null, groundKept = false;
      const backups = [...(oldGround ? [oldGround] : []), ...(oldShadowBackup ? [oldShadowBackup] : [])];
      executeCommand({
        label,
        memoryBytes: (coverage?.data.byteLength ?? 0) + cutoutEdgeBytes(edges) + (oldGround && ground ? ground.size.w * ground.size.h * 8 : 0) + (oldShadowBackup && oldShadow ? oldShadow.size.w * oldShadow.size.h * 8 : 0),
        dispose: disposeBackups(backups.length > 0 ? backups : undefined),
        do: () => {
          const bridge = get().resourceBridge;
          if (!bridge) throw new Error('The backdrop source is unavailable.');
          let maskAttempted = false;
          restoreEdges = null;
          try {
            if (backdrop) bridge.createLayer(backdrop, fill);
            if (coverage) {
              maskAttempted = true;
              bridge.createMask(layer, 1);
              (bridge.uploadMaskTopDown ?? bridge.uploadMask)(layer.id, coverage.width, coverage.height, coverage.data);
            }
            restoreEdges = cleanCutoutEdges(bridge, edges);
            if (oldGround && ground && !groundKept) bridge.copyLayer(ground.id, oldGround);
            if (oldShadowBackup && oldShadow && !groundKept) bridge.copyLayer(oldShadow.id, oldShadowBackup);
            groundKept = true;
            if (get().resourceBridge !== bridge) throw new Error('The backdrop backing store changed.');
          } catch (error) {
            restoreEdges?.(bridge);
            if (maskAttempted) {
              try { releaseMask(bridge); } catch { /* Preserve the install failure. */ }
            }
            if (backdrop) {
              try { bridge.disposeLayer(backdrop.id); } catch { /* Preserve the install failure. */ }
            }
            throw error;
          }
          if (oldGround && ground) bridge.disposeLayer(ground.id);
          if (oldShadowBackup && oldShadow) bridge.disposeLayer(oldShadow.id);
          setDocumentFromCommand(after, undefined, afterSelected, afterTarget);
          if (taken) set({ droppedSelection: { documentId: source.id, selection: taken } });
        },
        undo: () => {
          const bridge = get().resourceBridge;
          if (!bridge) throw new Error('The backdrop backing store is unavailable.');
          restoreEdges?.(bridge);
          if (coverage) releaseMask(bridge);
          if (backdrop) bridge.disposeLayer(backdrop.id);
          if (oldGround && ground) bridge.replaceLayer(oldGround, ground.id);
          if (oldShadowBackup && oldShadow) bridge.replaceLayer(oldShadowBackup, oldShadow.id);
          setDocumentFromCommand(source, undefined, state.selectedLayerIds, state.activeEditTarget);
        },
      }, taken && subject === taken && !backdrop && layer.type === 'raster' ? { maskOrigin: { layerId: layer.id, before: source, fromSelection: true } } : undefined);
      return get().document === after;
    },
    selectFromActiveLayerMask: (mode, signal, layerId) => selectFromLayer('mask', layerId ?? null, mode, signal),
    selectLuminosity: () => selectFromLayer('luminosity'),
    alphaToSelection: (layerId, mode) => selectFromLayer('alpha', layerId, mode),
    groupActiveLayer: (includeSelection = true, name) => {
      const beforeState = get();
      const before = beforeState.document;
      if (!before) return;
      const plan = planLayerGrouping(before, beforeState.selectedLayerIds, includeSelection);
      if (!plan) return;
      const group = createGroupLayer({
        name: name?.trim() || layerName(before, 'Group'),
        width: before.width,
        height: before.height,
        parentId: plan.parentId,
      });
      runDocumentCommand(layerCountHistoryLabel('Group', plan.rootIds.length), (document) => projectLayerGrouping(document, plan, group),
        undefined, undefined, undefined, undefined, undefined, () => [group.id]);
    },
    ungroupLayer: (layerId) => {
      const before = get().document;
      const group = before ? findLayerById(before.layers, layerId) : null;
      if (!before || !group || group.type !== 'group' || layerUngroupLockedReason(before, group)) return;
      const maskBackup = group.hasMask ? createId('ungroup-mask-backup') : null;
      let maskCaptured = false;
      const resourceBridge = () => {
        const bridge = get().resourceBridge;
        if (!bridge) throw new Error('Ungroup mask resources are unavailable.');
        return bridge;
      };
      runDocumentCommand(
        'Ungroup layer',
        (document) => projectLayerUngroup(document, layerId),
        maskBackup ? () => {
          const bridge = resourceBridge();
          if (!maskCaptured) {
            try { bridge.copyMask(group.id, maskBackup); }
            catch (error) { bridge.disposeBackup(maskBackup); throw error; }
            maskCaptured = true;
          }
          bridge.disposeLayer(group.id);
        } : undefined,
        maskBackup ? () => {
          const bridge = resourceBridge();
          try {
            bridge.createMask(group, 1);
            bridge.replaceMask(maskBackup, group.id);
          } catch (error) {
            // createMask can install the group's drawable before mask allocation fails.
            try { bridge.disposeLayer(group.id); }
            catch (cleanupError) {
              throw new CleanupAggregateError([
                error,
                cleanupError,
                ...quarantineCompletedDocumentResourceReplay(before.id),
              ], 'Document resource replay failed and recovery is required.');
            }
            throw error;
          }
        } : undefined,
        maskBackup ? [maskBackup] : undefined,
        maskBackup ? layerSourceSize(group).w * layerSourceSize(group).h * 8 : undefined,
        undefined,
        (beforeDocument, after, selectedLayerIds) => ungroupSelectionIds(beforeDocument, after, layerId, selectedLayerIds),
      );
    },
  };

  return mergeEditorStoreSlices(state, createParkedTabCommands({
      assertIdle: () => {
        assertHistoryTransactionIdle();
        assertDocumentTransitionAllowed();
        if (activeDocumentIsolation) throw new Error('Automation owns the active document until the variant is restored.');
      },
      publishFromCommand: (document, selectedLayerIds) => setDocumentFromCommand(document, undefined, selectedLayerIds),
      recordCommit: (command, before, after, plan, previous) => {
        billRetainedSelectionMask(command, before, after);
        recordHistoryCommandDocuments(command, before, after);
        completedDocumentCommandWitnesses.set(command, { before, after, initialPublishedAfter: after, resourceReplayPublication: null });
        // The tab's open file may only be overwritten by a document descended from the one it was read into.
        linkPublishedDocuments(command, after, before);
        publishedCommandsByDocument.set(after, command);
        cleanHistory.push(previous, plan.history, command);
        groupFolds.record(previous, command);
        layerVisibility.record(previous, command, before, after);
      },
      recordUndo: (command, previous, next) => cleanHistory.replay(previous, next, command, 'undo'),
      park: (session) => { get().parkDocumentSession(session); },
      settle: disposeRetiredHistoryAfterPublish,
      shown: () => get().document,
      publishUnseen: (before, after, dirty) => {
        assertDocumentMutationAllowed();
        if (dirty) cleanHistory.invalidate(get().history);
        publishViewedDocument(before, after, { dirty: dirty || get().dirty });
      },
      carryHistory: carryHistoryOver,
    }), createWorkspaceSlice({ set, get, assertWorkspaceMutationAllowed: assertIsolationWorkspaceAllowed }), createBrushTipLibrarySlice({ set, get }), createQuickMaskSlice({ set, get, assertDocumentMutationAllowed }), createChannelsSlice({ set, get }), createColorSamplerSlice({
      set,
      get,
      assertWorkspaceMutationAllowed: assertIsolationWorkspaceAllowed,
      colorSamplerContext,
    }), createRecentFilesSlice({ set }), createGuideSlice({
      get,
      commitDocumentChange: (label, buildNext) => runDocumentCommand(label, buildNext),
    }), createAnnotationSlice({
      get,
      commitDocumentChange: (label, buildNext, options) => runDocumentCommand(
        label,
        buildNext,
        undefined,
        undefined,
        undefined,
        undefined,
        options?.coalesceKey ? { coalesceKey: options.coalesceKey, undoDocument: options.undoDocument } : undefined,
      ),
    }), createLayerPlacementSlice({
      get,
      commitDocumentChange: (label, buildNext) => runDocumentCommand(label, buildNext),
    }), createLayerStyleSelectionSlice({
      get,
      commitDocumentChange: (label, buildNext) => runDocumentCommand(label, buildNext),
    }), createLayerStyleSlice({
      get,
      set,
      refuse: (message) => tellRefusedEdit(message),
      commitDocumentChange: (label, buildNext, resourceDo, resourceUndo, backupIds, memoryBytes, options) => runDocumentCommand(
        label,
        buildNext,
        resourceDo,
        resourceUndo,
        backupIds,
        memoryBytes,
        options,
      ),
    }), createLayerMaskSlice({
      set,
      get,
      settlePendingStroke: () => {
        settleRasterEditsBeforeHistoryMoves();
        retireActiveMaskPropertiesDraftToBefore();
      },
      commitDocumentChange: (label, buildNext, resourceDo, resourceUndo, backupIds, memoryBytes) => runDocumentCommand(
        label,
        buildNext,
        resourceDo,
        resourceUndo,
        backupIds,
        memoryBytes,
      ),
      executeCommand: (command, options) => executeCommand(command, options),
      publishCommandDocument: (document) => setDocumentFromCommand(document),
      admitDocumentGrowthOrWarn,
      roomForMask: maskRoom.roomForMask,
      maskPropertiesDraft: { ...modelDraft, begin: (layerId) => modelDraft.begin(layerId, null) },
    }), createLayerPropertyDraftSlice({
      get,
      settleReleasedStroke,
      modelDraft,
    }), createLayerStackSlice({
      get,
      settlePendingStroke: () => {
        settleRasterEditsBeforeHistoryMoves();
        retireActiveMaskPropertiesDraftToBefore();
      },
      runDocumentCommand,
      setGroupsCollapsed,
      changeLayerVisibility,
      admitDocumentGrowthOrWarn,
      renderTextLayerPixels,
      renderVectorLayerPixels,
    }), createAddFromAnotherPhotoSlice({
      get,
      settlePendingStroke: () => {
        settleRasterEditsBeforeHistoryMoves();
        retireActiveMaskPropertiesDraftToBefore();
      },
      runDocumentCommand,
      admitDocumentGrowthOrWarn,
    }), createPhotoFrameSlice({
      get,
      settlePendingStroke: () => {
        settleRasterEditsBeforeHistoryMoves();
        retireActiveMaskPropertiesDraftToBefore();
      },
      runDocumentCommand,
      renderVectorLayerPixels,
      admitDocumentGrowthOrWarn,
    }), createViewportSlice({ set, assertWorkspaceMutationAllowed: assertIsolationWorkspaceAllowed }), createLayerThumbnailSlice({ set, assertWorkspaceMutationAllowed: assertIsolationWorkspaceAllowed }), createSavedSelectionSlice({
      set,
      get,
      createId,
      applySelection: (selection, mode, label) => get().applySelection(selection, mode, label),
      admitMetadata: admitSavedSelectionMetadata,
      commitMetadata: commitSavedSelectionMetadata,
      hydrateMetadata: (documentId, records, transitionToken) => {
        assertHistoryTransactionIdle();
        if (!transitionToken || transitionToken !== activeDocumentTransition?.token
          || activeDocumentTransition.phase !== 'running' || get().document?.id !== documentId) {
          throw new Error(SAVED_SELECTION_METADATA_COPY.hydrationOwnership);
        }
        assertDocumentMutationAllowed(undefined, transitionToken);
        const document = get().document;
        const entries = records.length ? [...records] : EMPTY_SAVED_SELECTIONS;
        Object.freeze(entries);
        let metadataPrepared = false;
        const publicationErrors: unknown[] = [];
        activeHistoryTransaction = historyTransactionSentinel;
        try {
          set((state) => {
            if (state.document !== document || transitionToken !== activeDocumentTransition?.token) {
              throw new Error(SAVED_SELECTION_METADATA_COPY.hydrationOwnership);
            }
            const savedSelections = savedSelectionHistory.plan(state.savedSelections, documentId, entries, savedSelectionRetentionSources());
            if (!savedSelections) throw new Error(SAVED_SELECTION_METADATA_COPY.openingCapacity);
            metadataPrepared = true;
            return { savedSelections };
          });
        } catch (error) { publicationErrors.push(error); }
        finally { activeHistoryTransaction = null; }
        if (metadataPrepared && (get().document !== document
            || (get().savedSelections[documentId] ?? EMPTY_SAVED_SELECTIONS) !== entries)) {
          throw new Error(SAVED_SELECTION_METADATA_COPY.unconfirmed);
        }
        if (publicationErrors.length > 0) throw publicationErrors[0];
      },
    }), createOperationPresetSlice({
      set,
      get,
      createId,
      customPresetLabel,
      applyPreset: (preset, options) => get().applyPresetDefinition(preset, options as DocumentMutationOptions),
    }), createLayerStylePresetSlice({
      set,
      get,
      createId,
      customPresetLabel,
      applyLayerStylePreset: (preset, options, swap) => applyLayerStylePresetDefinition(preset, options as DocumentMutationOptions, swap),
    }), createTextStylePresetSlice({
      set,
      get,
      createId,
      customPresetLabel,
      applyTextStylePreset: (preset, options, photo) => applyTextStylePresetDefinition(preset, options as DocumentMutationOptions, photo),
    }));
});

// A parked tab document (ADR 0258 phase 2) published by any path other than restore still reads a valid selection
// through its accessor; making it plain here keeps the live selection one stable Float32 object.
useEditorStore.subscribe((state) => {
  if (!state.document) return;
  const snapshot = historyParkedSnapshots.get(state.document);
  if (unparkDocumentSelection(state.document) && snapshot) {
    // A History document parked by the retire step became live: its (decoded or original) Selection re-parks on the
    // same snapshot when it is replaced again, without encoding.
    const selection = ownSelectionValue(state.document);
    if (selection) historySnapshotsBySelection.set(selection, snapshot);
  }
});

// Here rather than in each writer, so a rolled-back automation run also puts the stored list back.
useEditorStore.subscribe((state, previous) => {
  if (state.recentColors !== previous.recentColors) persistRecentColors(state.recentColors, previous.recentColors);
});

// The mask kept for Reselect is a full-size buffer (about 96 MB at 24 MP), so it goes with the last tab that could use it.
// Both stores are watched because a closing tab leaves its list and the editor in either order.
const releaseUnreachableDroppedSelection = () => {
  const { document, droppedSelection } = useEditorStore.getState();
  if (!droppedSelection || document?.id === droppedSelection.documentId) return;
  if (useDocumentTabsStore.getState().tabs.some((tab) => tab.session?.document?.id === droppedSelection.documentId)) return;
  useEditorStore.setState({ droppedSelection: null });
};
useEditorStore.subscribe((state, previous) => {
  if (state.droppedSelection && state.document?.id !== previous.document?.id) releaseUnreachableDroppedSelection();
});
useDocumentTabsStore.subscribe((state, previous) => {
  if (state.tabs !== previous.tabs) releaseUnreachableDroppedSelection();
});

// ── 8. Publication lineage queries ───────────────────────────────────────────

/**
 * Resolves the command that atomically published the exact current document.
 * This is intentionally local-only and identity-based: copies, stale documents,
 * and subscriber-replaced states must not inherit another command's authority.
 */
export function commandPublishedForDocument(document: Document | null): Command | null {
  if (!document || useEditorStore.getState().document !== document) {
    return null;
  }

  return publishedCommandsByDocument.get(document) ?? null;
}

/**
 * As {@link commandPublishedForDocument}, but still answers after layers were shown, hidden or folded, which add no
 * History step. For offers to undo that command; a caller that must prove an untouched document keeps the exact one.
 */
export function newestCommandForDocument(document: Document | null): Command | null {
  return commandPublishedForDocument(document)
    ?? (document && useEditorStore.getState().document === document ? commandsUnderViewChange.get(document) ?? null : null);
}

/** Resolves the exact command that produced a completed-document witness. */
export function commandPublishedForWitness(witness: DocumentCommitWitness | null): Command | null {
  return witness ? commandsByDocumentCommitWitness.get(witness)?.deref() ?? null : null;
}

/**
 * Proves that two exact document objects are connected by native command
 * publications or active-layer wrappers. A bound opened-file capability can
 * follow edits and Undo/Redo without admitting a same-id clone.
 */
export function documentsSharePublishedLineage(first: Document, second: Document): boolean {
  if (useEditorStore.getState().document !== second) return false;
  const token = publishedDocumentLineage.get(first);
  return token !== undefined && token === publishedDocumentLineage.get(second);
}
