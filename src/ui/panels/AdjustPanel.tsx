import { layerContentPosition, layerContentSize } from '@/lib/layer/layerContentGeometry';
import { layerHasLockedAncestry, layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { croppedLayerRefusal, layerAlignTargetBounds } from '@/lib/layer/layerAlign';
import { layerSetTarget } from '@/lib/layer/layerSetTransform';
import { LayerSetTransformFields } from '@/ui/layout/LayerSetTransformFields';
import { LayerTransformFields } from '@/ui/layout/LayerTransformFields';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { POPOVER_COLLISION_PADDING } from '@/ui/primitives/menuStyles';
import { memo, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import * as Popover from '@radix-ui/react-popover';
import { clsx } from 'clsx';
import {
  AlignCenter,
  AlignCenterVertical,
  AlignEndVertical,
  AlignStartVertical,
  AlignJustify,
  AlignLeft,
  AlignRight,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignStartHorizontal,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bold,
  CaseUpper,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileImage,
  FlipHorizontal,
  FlipVertical,
  GripVertical,
  Italic,
  Layers,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  Strikethrough,
  Underline,
  X,
} from 'lucide-react';
import { SlidersHorizontal, Sparkles, Trash2 } from '@/ui/icons/startupIcons';

import { getOpDefinition, hasOp, opDefinitionsByCategory, type OpDefinition, opDisplayLabel, opFindsItsArea } from '@/engine/ops/registry';
import { hasPhotoLayer, NO_PHOTO_LAYER_REASON } from '@/lib/shell/smoothSkinRequest';
import { adjustmentUnavailable, type AdjustmentNode, type AdjustmentOpType, type AdjustmentParamValue } from '@/model/AdjustmentNode';
import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import {
  OP_PRESETS,
  isSupportedOpPresetNode,
  opPresetButtonMeta,
  validOpPresetNodeCount,
  type OpPreset,
} from '@/engine/ops/presets';
import {
  effectOpacityPercent,
  effectPresetSaveMeta,
  effectPresetSearchEmptyState,
  effectRowMetaText,
  effectStackToggleMeta,
  filterEffectPresets,
} from '@/lib/effect/effectMeta';
import { effectName, madeByMatchColor, madeByPlacedLight, matchedReference } from '@/lib/effect/effectName';
import { blendIfSummary } from '@/lib/shell/blendIfMeta';
import { HISTOGRAM_COPY, histogramUnavailableCopy } from '@/lib/shell/autoEnhanceCopy';
import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboard/clipboardText';
import { effectSoloControlMeta } from '@/lib/effect/effectSoloControlMeta';
import { startSpecs } from '@/lib/effect/patternSize';
import { LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import {
  adjacentLayerStyleOption,
  emptyLayerStyleQuickStartOptions,
  filterLayerStyleOptions,
  filterLayerStylePresets,
  firstLayerStyleOption,
  layerStyleAddOptions,
  layerStyleMetaText,
  layerStyleParamCoalesceKey,
  layerStylePresetSaveMeta,
  layerStylePresetSearchEmptyState,
  layerStyleSearchEmptyState,
  layerStyleStackToggleMeta,
} from '@/lib/layer/layerStylePicker';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { layerClipboardPayload, layerCssClassName, type LayerClipboardFormat } from '@/lib/layer/layerCss';
import { clampFinite } from '@/lib/mathUtils';
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { countOps, filterOpCategories, firstOp, flattenOps, opDescription, adjustmentSearchEmptyState } from '@/lib/shell/adjustmentSearch';
import { type InspectorDisclosureId, type InspectorDisclosurePrefs, PANEL_DOCK_AUXILIARY_RESET_EVENT } from '@/lib/shell/panelDock';
import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  inspectorDisclosurePrefsWith,
  loadInspectorDisclosurePrefs,
  persistInspectorDisclosurePrefs,
} from '@/lib/shell/panelDockView';
import type { AdjustPanelEmptyAction } from '@/lib/shell/adjustPanelState';
import {
  inspectorLayerNote,
  inspectorSelectionNote,
  layerPositionDisabledReason,
  pixelLayerFitDisabledReason,
  adjustPanelEmptyState,
} from '@/lib/shell/adjustPanelNotes';
import { layerTypeLabel } from '@/lib/layer/layerMeta';
import { textLayerClipboardPayload, textLayerHandoffDetail, type TextLayerClipboardFormat } from '@/lib/text/textCss';
import { TEXT_STYLE_PRESETS } from '@/lib/text/textStylePresets';
import { countTextStylePresets, filterTextStylePresets, textStylePresetSearchEmptyState } from '@/lib/text/textStylePicker';
import { textAlignToggleItems, textStyleToggleMeta } from '@/lib/shell/toolOptionControls';
import { applyTextDraftMutation, beginTextDraftComposition, createTextDraftSession, finishTextDraftComposition, redoTextDraft, setTextDraftSelection, undoTextDraft, type TextDraftSession } from '@/lib/text/textDraft';
import type { TextInputMutation } from '@/lib/text/textInputSplice';
import { useTextInputSplices, type TextInputCompositionChange, type TextInputRejected } from '@/ui/hooks/useTextInputSplices';
import { textCommitRefusalMessage, textInputRefusalMessage, textPlacementCopy } from '@/ui/canvas/textEditCopy';
import type { HistogramData } from '@/model/Histogram';
import { createId, findLayerById, layerSourceSize, layerStyleDefaultParams, MAX_TEXT_BASELINE_SHIFT_PX, MAX_TEXT_PARAGRAPH_METRIC_PX, type Layer, type LayerStyleType } from '@/model/Layer';
import type { Document } from '@/model/Document';
import { maxLayoutGutter } from '@/model/LayoutFrame';
import type { DocumentLutAssets } from '@/model/LutAsset';
import type { EffectDropPosition } from '@/model/EditorValueTypes';
import {
  useEditorStore,
  type DocumentMutationOptions,
  type LayerAlignKind,
  type LayerAlignTarget,
  type LayerAnchor,
} from '@/state/editorStore';
import { effectAtDefaults } from '@/state/effectStateHelpers';
import { untouchedTopEffectId } from '@/lib/effect/untouchedEffect';
import { useCanvasActions, useInlineTextScope, useInlineTextStyle } from '@/ui/canvas/CanvasActionsContext';
import { MIXED_STYLE_MARK_CLASS } from '@/ui/primitives/mixedStyleMark';
import { useInspectorTextStyle } from '@/ui/panels/adjust/useInspectorTextStyle';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { CONTACT_SHADOW_COPY } from '@/lib/layer/contactShadowCopy';
import { ColorSwatch as PickerSwatch, ConfirmDialog, DraftNumberInput, SearchInput, Select, Slider, Switch, ToggleGroup, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { FoldMotion, ListMotion } from '@/ui/primitives/layoutMotion';
import { FontBrowser } from './FontBrowser';
import { READABLE_TEXT_COPY, useReadableText } from './useReadableText';
import { readableTextOf } from '@/lib/text/readableText';
import { pointTextGrowthEligibleV1, textBoxRoomV1 } from '@/lib/text/pointTextSourcePlan';
import { alignmentInPlace } from '@/lib/text/textStyleOnPhoto';
import { BlendIfWidget } from './adjust/BlendIfWidget';
import { ParamControl, ParamControlList } from './adjust/ParamControl';
import { RangeAdjustmentEditor, rangeAdjustmentLayout } from '@/ui/panels/adjust/RangeAdjustmentEditor';
import { EffectDraftRecovery } from './adjust/EffectDraftRecovery';
import { undoColorPick } from './adjust/undoColorPick';
import { mapEffectGesture, useEffectDraftGesture, type EffectGestureFactory } from './adjust/useEffectDraftGesture';
import { useInspectorDocument, useLiveEffectNode, useLiveEffectOpacity } from './adjust/useInspectorDocument';
import { HistogramStrip } from './adjust/LevelsAndCurves';
import { EffectDraftSlider, EffectNumberInput, EffectParameterLabel, resetEffectParameter } from './adjust/ParameterSliderControls';
import { useEffectStackBrowser } from './adjust/useEffectStackBrowser';
import { useInspectorEffectSelection } from './adjust/useInspectorEffectSelection';
import { GradientRampReviewLauncher } from './adjust/GradientRampReviewLauncher';
import { useAddPickerFocus } from './adjust/useAddPickerFocus';
import { useAdjustmentHistogram } from './adjust/useAdjustmentHistogram';
import { LEVELS_INLINE_COPY } from './adjust/levelsAndCurvesCopy';
import { AdjustmentDisclosure } from './adjust/AdjustmentDisclosure';
import { InspectorMoreFold } from './adjust/InspectorMoreFold';
import { LevelsReviewLauncher } from './adjust/LevelsReviewLauncher';
import { MatchAgain } from './adjust/MatchAgain';
import { ChannelMixerReviewLauncher } from './adjust/ChannelMixerReviewLauncher';
import { EffectSettingsReuseLauncher } from './adjust/EffectSettingsReuseLauncher';
import { supportsSettingsReuse } from './adjust/supportsSettingsReuse';
import { EffectColorReviewLauncher, type OpenEffectColorReview } from './adjust/EffectColorReviewLauncher';
import { effectRowDropPosition, useEffectStackDragWorkflow } from './adjust/useEffectStackDragWorkflow';
import { useLookOnLayer, wearLook } from './adjust/useLookOnLayer';
import { useSaveLookWorkflow } from './adjust/useSaveLookWorkflow';
import { SaveLookWorkspace } from './adjust/SaveLookWorkspace';
import { STEP_KEY_RUN_HANDLERS } from '@/lib/history/stepKeyRun';
import { LookStrengthRow } from './adjust/LookStrengthRow';
import { RasterSourceDetails } from './adjust/RasterSourceDetails';
import { LOOK_GRID_CLASS, LOOK_PRESET_AUDITION_HELP_ID, LOOK_TILE, LookCell, LookPresetButton } from './adjust/LookCell';
import { useSmallPhotoPictures } from './adjust/useSmallPhotoPictures';
import { AdjustmentsMenu } from './adjust/AdjustmentsMenu';
import { hasAdjustmentsToCopy } from '@/ui/layout/adjustmentClipboardActions';
import { LookMoreMenu, type LookMenuAction } from './adjust/LookMoreMenu';
import { runSavedLookUpdate } from './adjust/updateSavedLook';
import { LooksMenuLauncher } from './adjust/LooksMenuLauncher';
import { LookRenameField } from './adjust/LookRenameField';
import { LOOK_GROUP_LABEL, LOOK_LIST_COPY, lookCopyName, lookDeletedText, lookRenamedText } from './adjust/lookListCopy';
import { groupLooks, nextLookIndex } from '@/lib/effect/lookGrid';
import { effectsSeenOn, forgetLookPreset, isWearingLookPreset } from '@/lib/effect/lookOnLayer';
import { describeLookUpdateForLayer } from '@/lib/effect/lookUpdateSummary';
import { undoLookStrengthRun } from '@/lib/effect/putLookOn';
import { setFavoriteLook, useFavoriteLookIds } from '@/lib/effect/favoriteLooks';
import { useLayerStylePresetWorkflow, admitStylePreset, focusStylePresetResult } from './adjust/useLayerStylePresetWorkflow';
import { useTextStylePresetWorkflow } from './adjust/useTextStylePresetWorkflow';
import { useSelectedTextFormatting } from '@/ui/panels/adjust/useSelectedTextFormatting';
import { useTextMetricEntry } from '@/ui/panels/adjust/useTextMetricEntry';
import { InspectorMetricCell, type MetricGlyphName } from '@/ui/panels/adjust/InspectorMetricCell';
import { INSPECTOR_TEXT_COPY } from '@/ui/panels/adjust/inspectorTextCopy';
import { textMetricValue } from '@/ui/panels/adjust/textMetricEntryModel';
import { TextMetricField, textMetricHintId } from '@/ui/panels/adjust/TextMetricField';
import { TEXT_METRIC_ENTRY_COPY, textMetricMessageIsRoutine } from '@/ui/panels/adjust/textMetricEntryCopy';
import { SELECTED_TEXT_FORMAT_COPY } from '@/ui/panels/adjust/selectedTextFormattingCopy';
import { Dialog } from '@/ui/primitives/Dialog';
import { ConfirmDialogRefusal } from '@/ui/primitives/confirmDialogCopy';
import { ClampNotice, clampNoticeText, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { LayerStyleGroupNote } from './adjust/LayerStyleGroupNote';
import { LayerStyleParamName, LayerStyleSliderControl } from './adjust/LayerStyleParamRow';
import { LayerStylePresetWorkspace } from './adjust/LayerStylePresetWorkspace';
import { TextStylePresetWorkspace } from './adjust/TextStylePresetWorkspace';
import { STYLE_PRESET_COPY, deleteStylePresetText } from './adjust/stylePresetCopy';
import { LAYER_STYLE_EDITOR_COPY } from './adjust/layerStyleEditorCopy';
import { useLayerStyleCards } from './adjust/useLayerStyleCards';
import { QuickAdjustments, QuickLightButtons } from './adjust/QuickAdjustments';
import { SAVE_LOOK_COPY, LOOK_WRITE_REASON_COPY, deleteLookText, lookChangedText, savedLookText } from './adjust/saveLookCopy';
import { Hidden, SaveLook, ShowOnlyThis, Shown } from '@/ui/icons/glyphs/correct';
import { QUICK_STYLE_GLYPHS } from '@/ui/icons/glyphs/extra-slim-adjust';
import { ContactShadow, Rasterize } from '@/ui/icons/glyphs/layer';
import { CenterOnCanvas, FitToCanvas, FitWidth } from '@/ui/icons/glyphs/place';
import { ToSelection } from '@/ui/icons/glyphs/selection';
import { CopyAsCode, EditText } from '@/ui/icons/glyphs/text';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { VectorSection } from '@/ui/layout/vectorControls';
import { useMenuEffectPreviewBindings } from '@/lib/shell/menuEffectPreview';
import { AdjustmentPickerGrid, adjustmentGridStep } from './adjust/AdjustmentPickerGrid';
import { LayerStylePresetTiles } from './adjust/LayerStylePresetTiles';
import { EffectStackSearch } from './adjust/EffectStackSearch';
import { SelectedEffectToolbar } from './adjust/SelectedEffectToolbar';
import { EffectAreaRows } from './adjust/EffectAreaRows';
import { SelectedEffectStateControls } from './adjust/SelectedEffectStateControls';
import { ADJUSTMENT_LIST_COPY, effectSectionCountLabel, effectSectionSummary, effectStackPositionText, adjustmentListActionLabel, adjustmentListEditorLabel, adjustmentListToggleLabel, unavailableAdjustmentHelp, unavailableAdjustmentTooltip } from './adjust/adjustmentListCopy';
import {
  ADJUSTMENT_PICKER_ACTIVE_OPTION_ID,
  LAYER_STYLE_PICKER_ACTIVE_OPTION_ID,
  LUT_IMPORT_ACTION_LABEL,
  LUT_IMPORT_AVAILABLE_TOOLTIP,
  LUT_IMPORT_UNAVAILABLE_ERROR,
  LUT_IMPORT_SIZE_ERROR,
  LUT_IMPORT_CHANGED_ERROR,
  LUT_IMPORT_FAILED,
  LUT_IMPORT_INPUT_LABEL,
  LUT_IMPORT_UNAVAILABLE_TOOLTIP,
  lutImportedMessage,
  lutImportFailedMessage,
  addPickerActiveOptionAnnouncement,
  adjustmentPickerActiveOptionAnnouncement,
  ADJUSTMENT_PICKER_ROUTE_LABEL,
} from './adjust/addPickerCopy';
import {
  InfoMark,
  InspectorInlineDisclosure,
  TextActionButton,
  TooltipButton,
  type InspectorDisclosureProps,
} from './adjust/inspectorPrimitives';
import { stackMoveTarget } from './stackReorder';
import { countNoun, shortenName } from '@/lib/shell/copyFormat';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import { TEXT_AREA_CLASS } from '@/ui/primitives/textFieldClass';
import { BUTTON_CHIP_GHOST, BUTTON_ICON, BUTTON_ICON_MINI, BUTTON_ICON_SMALL, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { DockPanelEmpty } from './DockPanelEmpty';

/** Parameterised adjustments and filters (excluding imported 3D LUTs) cancel on Escape while fresh and untouched. */
function isCancelableOnEscape(type: AdjustmentOpType): boolean {
  return type !== '3d-lut' && hasOp(type) && getOpDefinition(type).params.length > 0;
}
// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Shared inspector primitives           — Constants and disclosure/popover helpers centralize panel chrome without owning editor state.
//   2. Panel orchestration                   — Store selectors, lazy LUT loading, look audition, solo preview, and assembly share one reversible lifecycle.
//   3. Geometry and layout frames            — Alignment, transforms, handoff, and guide controls use store actions; frames never alter artwork.
//   4. Text editing and shared controls      — Drafts, formatting, presets, handoff, and rasterization preserve cancellation and lock refusals.
//   5. Layer-style registry and stack        — The exhaustive style-spec record drives add, reorder, edit, and preset controls for the active layer.
//   6. Effect rows and node editor           — Rows manage stack order while registered parameters use begin/preview/commit/cancel transactions.
// Search for "── N." to jump. Readers that parse this file as text: adjust/lutImportBoundary.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Shared inspector primitives ───────────────────────────────────────────

const TextStylePictures = retryableSurface(async () => ({ default: (await import('./adjust/TextStylePictures')).TextStylePictures }), 'Text Styles', 'inline');

const EMPTY_LAYER_STYLE_QUICK_STARTS = emptyLayerStyleQuickStartOptions();
const EFFECT_SOLO_HELP_ID = 'effect-solo-preview-help';
const LOOK_PRESET_HOVER_DELAY_MS = 120;
/** From look to look the next one comes sooner than the last one leaves, or the photo as it was would flash between them. */
const LOOK_PRESET_NEXT_DELAY_MS = 40;
const LOOK_MOVE_KEYS: readonly string[] = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
const TEXT_HANDOFF_FORMAT_OPTIONS: Array<{ value: TextLayerClipboardFormat; label: string }> = [
  { value: 'text', label: 'Text' },
  { value: 'css', label: 'CSS' },
  { value: 'html', label: 'HTML' },
  { value: 'html-css', label: 'HTML+CSS' },
  { value: 'svg', label: 'SVG' },
];
const LAYER_HANDOFF_FORMAT_OPTIONS: Array<{ value: LayerClipboardFormat; label: string }> = [
  { value: 'css', label: 'CSS' },
  { value: 'html', label: 'HTML' },
  { value: 'html-css', label: 'HTML+CSS' },
];
const LAYER_ANCHOR_OPTIONS: Array<{ anchor: LayerAnchor; label: string }> = [
  { anchor: 'top-left', label: 'Top left' },
  { anchor: 'top-center', label: 'Top center' },
  { anchor: 'top-right', label: 'Top right' },
  { anchor: 'center-left', label: 'Center left' },
  { anchor: 'center', label: 'Center' },
  { anchor: 'center-right', label: 'Center right' },
  { anchor: 'bottom-left', label: 'Bottom left' },
  { anchor: 'bottom-center', label: 'Bottom center' },
  { anchor: 'bottom-right', label: 'Bottom right' },
];

function InspectorDisclosure({ children, id, onOpenChange, open, summary, title }: InspectorDisclosureProps) {
  const contentId = 'inspector-disclosure-' + id;
  const wrapper = useRef<HTMLElement>(null);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <section className="border-t border-border" data-inspector-section={id} ref={wrapper}>
      <FoldMotion of={wrapper} open={open} />
      <button
        aria-controls={open ? contentId : undefined}
        aria-expanded={open}
        className="focus-ring flex min-h-7 w-full min-w-0 items-center gap-2 px-3 py-1 text-left transition-colors duration-150 ease-pro hover:bg-hover"
        onClick={() => onOpenChange(!open)}
        type="button"
      >
        <Chevron aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />
        <span className="shrink-0 text-[12px] font-semibold text-primary">{title}</span>
        <span className="numeric min-w-0 flex-1 truncate text-right text-[11px] text-secondary" title={summary || undefined}>{summary}</span>
      </button>
      {open ? <div id={contentId}>{children}</div> : null}
    </section>
  );
}

function LayerAnchorGlyph({ anchor }: { anchor: LayerAnchor }) {
  return (
    <span aria-hidden="true" className="grid h-3.5 w-3.5 grid-cols-3 gap-px">
      {LAYER_ANCHOR_OPTIONS.map((option) => (
        <span
          className={clsx(
            'h-1 w-1 rounded-full bg-control-fill',
            option.anchor === anchor && 'border-accent bg-accent',
          )}
          key={option.anchor}
        />
      ))}
    </span>
  );
}

function PropertiesEmptyActionIcon({ kind }: { kind: AdjustPanelEmptyAction['kind'] }) {
  if (kind === 'open-file') {
    return <FileImage aria-hidden="true" className="h-3.5 w-3.5" />;
  }

  if (kind === 'try-sample') {
    return <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />;
  }

  if (kind === 'add-layer') {
    return <Layers aria-hidden="true" className="h-3.5 w-3.5" />;
  }

  return <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" />;
}

interface AddPopoverProps {
  readonly children: ReactNode;
  readonly contentClassName: string;
  readonly iconClassName: string;
  /** The plus alone, named by `label` in its tooltip: for a panel whose one worded button is something else. */
  readonly iconOnly?: boolean;
  readonly label: string;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly triggerClassName: string;
  /** Prevent the default to keep focus off the Add button. */
  readonly onCloseAutoFocus?: (event: Event) => void;
  readonly triggerRef?: Ref<HTMLButtonElement>;
}

function AddPopover({
  children,
  contentClassName,
  iconClassName,
  iconOnly = false,
  label,
  onCloseAutoFocus,
  onOpenChange,
  open,
  triggerClassName,
  triggerRef,
}: AddPopoverProps) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Tooltip content={iconOnly && !open ? label : null} side="bottom">
        <Popover.Trigger asChild>
          <button aria-label={iconOnly ? label : undefined} className={triggerClassName} ref={triggerRef} type="button">
            <Plus aria-hidden="true" className={iconClassName} />
            {iconOnly ? null : 'Add'}
          </button>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          align="end"
          aria-label={label}
          collisionPadding={POPOVER_COLLISION_PADDING}
          className={clsx(
            contentClassName,
            // One height for every search: a window that shrank to its matches would jump to the other side of the button.
            'flex h-[min(680px,var(--radix-popover-content-available-height,calc(100vh-1rem)))] flex-col overflow-hidden',
          )}
          data-gimpshop-focus-layer="true"
          onCloseAutoFocus={onCloseAutoFocus}
          sideOffset={6}
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// ── 2. Panel orchestration ───────────────────────────────────────────────────

export function AdjustPanel({ active = true }: { active?: boolean }) {
  const actions = useCanvasActions();
  // Held through an effect parameter or opacity drag; the node editor, the opacity control and
  // the effect row's percentage read the live node themselves.
  const document = useInspectorDocument();
  const activeLayerId = useEditorStore((state) => state.activeLayerId);
  const selectedLayerCount = useEditorStore((state) => state.selectedLayerIds.length);
  const disclosureFocus = useEditorStore((state) => {
    const request = state.panelDockFocusRequest;
    return request?.panel === 'properties' && request.target?.kind === 'disclosure' ? request.target : null;
  });
  const selectedEffectId = useEditorStore((state) => state.selectedEffectId);
  const effectSoloTarget = useEditorStore((state) => state.effectSoloTarget);
  const bridge = useEditorStore((state) => state.resourceBridge);
  const addLayer = useEditorStore((state) => state.addLayer);
  const addEffectToActiveLayer = useEditorStore((state) => state.addEffectToActiveLayer);
  const customPresets = useEditorStore((state) => state.customPresets);
  const saveLookPreset = useEditorStore((state) => state.saveLookPreset);
  const renameCustomPreset = useEditorStore((state) => state.renameCustomPreset);
  const deleteCustomPreset = useEditorStore((state) => state.deleteCustomPreset);
  const addAdjustmentLayer = useEditorStore((state) => state.addAdjustmentLayer);
  const addLutEffect = useEditorStore((state) => state.addLutEffect);
  const setEffectStackEnabled = useEditorStore((state) => state.setEffectStackEnabled);
  const setEffectParam = useEditorStore((state) => state.setEffectParam);
  const setLayoutFrames = useEditorStore((state) => state.setLayoutFrames);
  const setEffectOpacity = useEditorStore((state) => state.setEffectOpacity);
  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const [storedDisclosures, setInspectorDisclosures] = useState<InspectorDisclosurePrefs>(loadInspectorDisclosurePrefs);
  // Text and shapes are dressed with layer styles, photos with looks. The two folds therefore start the other way round
  // on a text or shape layer, for this session only: the saved preference stays the photo's.
  const [designDisclosures, setDesignDisclosures] = useState({ looks: false, 'layer-effects': true });
  const effectSectionRef = useRef<HTMLDivElement | null>(null);
  const effectAddButtonRef = useRef<HTMLButtonElement | null>(null);
  const activeLayer = findLayerById(document?.layers, activeLayerId) ?? null;
  const designLayer = Boolean(activeLayer?.text ?? activeLayer?.vector);
  const inspectorDisclosures = designLayer ? { ...storedDisclosures, ...designDisclosures } : storedDisclosures;
  const { holdStill, look: wornLook, listed, open: lookOpen, selected: selectedNode, toggle: toggleLookEffects } = useLookOnLayer(document, activeLayer, selectedEffectId, actions?.smallPhotoSource);
  const effectListRef = useRef<HTMLDivElement>(null);
  const effectBrowser = useEffectStackBrowser({
    active,
    documentId: document?.id ?? null,
    layer: activeLayer,
    selectedNodeId: selectedNode?.id ?? null,
    listed,
    sectionRef: effectSectionRef,
    addRef: effectAddButtonRef,
  });
  const effectDrag = useEffectStackDragWorkflow({
    active, documentId: document?.id ?? null, layerId: activeLayer?.id ?? null,
    selectedNodeId: selectedNode?.id ?? null, query: effectBrowser.query, sectionRef: effectSectionRef,
    admit: effectBrowser.admit, reorder: effectBrowser.reorder, reportDrag: effectBrowser.reportDrag,
  });
  const saveLook = useSaveLookWorkflow(active, document?.id ?? null, activeLayer?.id ?? null, effectBrowser.admit);
  const hasSelection = Boolean(document?.selection?.bounds);
  const categories = useMemo(
    () => opDefinitionsByCategory().map((category) => ({ ...category, ops: category.ops.filter((op) => op.type !== '3d-lut') })).filter((category) => category.ops.length > 0),
    [],
  );
  const [addPopoverOpen, setAddPopoverOpen] = useState(false);
  const lutImportInputRef = useRef<HTMLInputElement | null>(null);
  const [adjustmentSearch, setAdjustmentSearch] = useState('');
  const [lookPresetSearch, setLookPresetSearch] = useState('');
  const [previewingLookPresetId, setPreviewingLookPresetId] = useState<string | null>(null);
  const [lookPresetAnnouncement, setLookPresetAnnouncement] = useState('');
  const previewingLookPresetIdRef = useRef<string | null>(null);
  const previewingLookPresetRef = useRef<OpPreset | null>(null);
  const previewingLookLayerIdRef = useRef<string | null>(null);
  const pendingLookPresetIdRef = useRef<string | null>(null);
  const pendingLookPresetRef = useRef<OpPreset | null>(null);
  const lookPreviewTimerRef = useRef<number | null>(null);
  const hoveredLookPresetIdRef = useRef<string | null>(null);
  const focusedLookPresetIdRef = useRef<string | null>(null);
  const focusedLookPresetRef = useRef<OpPreset | null>(null);
  const suppressLookFocusPreviewRef = useRef(false);
  const lookPressPointRef = useRef('');
  const [lookStrengthPercent, setLookStrengthPercent] = useState(100);
  const lookStrengthPercentRef = useRef(100);
  const showLookStrength = (percent: number) => { lookStrengthPercentRef.current = percent; setLookStrengthPercent(percent); };
  /** The look Strength shows while it moves when none is on: the last one tried and not yet applied. */
  const triedLookPresetRef = useRef<OpPreset | null>(null);
  const lookStrengthFrameRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    const request = saveLook.consumeReveal();
    if (!request) return;
    const root = effectSectionRef.current;
    if (!root?.isConnected || lookPresetSearch || !inspectorDisclosures.looks) return;
    const focused = globalThis.document.activeElement;
    if (focused !== request.source && !(focused === globalThis.document.body && !request.source?.isConnected)) return;
    const target = lookElement(root, request.presetId);
    if (!target) return;
    suppressLookFocusPreviewRef.current = true;
    try {
      target.focus({ preventScroll: true });
      if (globalThis.document.activeElement === target) target.scrollIntoView?.({ block: 'nearest' });
    } finally { suppressLookFocusPreviewRef.current = false; }
  });
  /** Focus for a look whose cell a render is about to move or replace; it never starts a preview. */
  const lookFocusRequestRef = useRef<{ readonly presetId: string } | null>(null);
  useLayoutEffect(() => {
    const request = lookFocusRequestRef.current;
    lookFocusRequestRef.current = null;
    if (!request) return;
    const target = lookElement(effectSectionRef.current, request.presetId);
    if (!target) return;
    suppressLookFocusPreviewRef.current = true;
    try { target.focus({ preventScroll: true }); } finally { suppressLookFocusPreviewRef.current = false; }
  });
  const [activeOpType, setActiveOpType] = useState<OpDefinition['type'] | null>(null);
  /** The one the pointer or an arrow key rests on, shown on the photo; the list's own first choice is not. */
  const [triedOpType, setTriedOpType] = useState<OpDefinition['type'] | null>(null);
  const adjustmentPreview = useMenuEffectPreviewBindings((request) => actions?.previewLookPreset(request) ?? false);
  const adjustmentSearchInputRef = useRef<HTMLInputElement | null>(null);
  const lookPresetSearchInputRef = useRef<HTMLInputElement | null>(null);
  const activeOpButtonRef = useRef<HTMLButtonElement | null>(null);
  const [renamingLookId, setRenamingLookId] = useState<string | null>(null);
  const [deletePresetId, setDeletePresetId] = useState<string | null>(null);
  const filteredCategories = useMemo(() => filterOpCategories(categories, adjustmentSearch), [categories, adjustmentSearch]);
  const visibleOpCount = countOps(filteredCategories);
  const totalOpCount = countOps(categories);
  const firstVisibleOp = firstOp(filteredCategories);
  const visibleOps = useMemo(() => flattenOps(filteredCategories), [filteredCategories]);
  const activeVisibleOp = visibleOps.find((op) => op.type === activeOpType) ?? firstVisibleOp;
  const activeVisibleOpPosition = activeVisibleOp ? visibleOps.findIndex((op) => op.type === activeVisibleOp.type) + 1 : 0;
  const canAddToLayer = activeLayer?.type === 'raster' || activeLayer?.type === 'adjustment';
  const canAddAsAdjustment = document !== null;
  const activeVisibleOpDescription = activeVisibleOp
    ? (opFindsItsArea(activeVisibleOp.type) && !hasPhotoLayer(document) ? NO_PHOTO_LAYER_REASON : opDescription(activeVisibleOp))
    : null;
  const activeVisibleOpAnnouncement = adjustmentPickerActiveOptionAnnouncement(
    activeVisibleOp?.label ?? null,
    activeVisibleOpDescription,
    activeVisibleOpPosition,
    visibleOps.length,
    canAddToLayer,
  );
  const adjustmentSearchActive = adjustmentSearch.trim().length > 0;
  const opEmptyState = filteredCategories.length === 0 ? adjustmentSearchEmptyState(adjustmentSearch) : null;

  // The new adjustment takes focus as the picker closes; the Add button would scroll the panel back to itself.
  const addedEffectRef = useRef(false);
  /** Runs an add, then brings the new adjustment's controls into view with focus on the first one. */
  const addAndOpen = useCallback((add: () => unknown): void => {
    const before = useEditorStore.getState().selectedEffectId;
    add();
    const state = useEditorStore.getState();
    if (!state.document || !state.activeLayerId || !state.selectedEffectId || state.selectedEffectId === before) return;
    addedEffectRef.current = addPopoverOpen;
    state.requestPanelDockFocus('properties', {
      kind: 'effect', documentId: state.document.id, layerId: state.activeLayerId, nodeId: state.selectedEffectId, firstControl: true,
    });
  }, [addPopoverOpen]);
  const closeAddPopover = useCallback(() => {
    setAddPopoverOpen(false);
    setActiveOpType(null);
    setTriedOpType(null);
  }, []);

  const importLut = useCallback(async (file: File | null) => {
    if (!file) return;
    const expected = document && activeLayer ? { documentId: document.id, revision: document.revision, layerId: activeLayer.id } : null;
    if (!canAddToLayer || !expected) {
      actions?.showToast(LUT_IMPORT_UNAVAILABLE_ERROR, 'refused');
      return;
    }
    const lutOp = `lut-import:${expected.documentId}`;
    const lutErrorPolicy = { ...operationNotificationPolicy(expected.documentId, 'error', lutOp), replaceKey: 'lut-import' } as const;
    if (!Number.isFinite(file.size) || file.size <= 0 || file.size > 2 * 1024 * 1024) {
      actions?.showToast(LUT_IMPORT_SIZE_ERROR, 'error', undefined, undefined, lutErrorPolicy);
      return;
    }
    try {
      // Parsing only begins after a person chooses a local file. It is an
      // optional picker surface, not part of opening/recovering/rendering an
      // existing LUT-bearing document.
      const { importLocalLutAsset, mapLocalLutImportReason } = await import('./adjust/lutImport');
      let asset: Awaited<ReturnType<typeof importLocalLutAsset>>;
      try {
        asset = await importLocalLutAsset(file, createId('lut'));
      } catch (error) {
        actions?.showToast(lutImportFailedMessage(mapLocalLutImportReason(error)), 'error', undefined, undefined, lutErrorPolicy);
        return;
      }
      let added = false;
      addAndOpen(() => { added = Boolean(addLutEffect(asset, expected)); });
      if (!added) {
        actions?.showToast(LUT_IMPORT_CHANGED_ERROR, 'error', undefined, undefined, lutErrorPolicy);
        return;
      }
      actions?.showToast(lutImportedMessage(asset.title), 'success', undefined, undefined, { ...operationNotificationPolicy(expected.documentId, 'success', lutOp), quiet: true });
      closeAddPopover();
    } catch {
      actions?.showToast(LUT_IMPORT_FAILED, 'error', undefined, undefined, lutErrorPolicy);
    }
  }, [actions, activeLayer, addAndOpen, addLutEffect, canAddToLayer, closeAddPopover, document]);
  const filteredBuiltInLookPresets = useMemo(() => filterEffectPresets(OP_PRESETS, lookPresetSearch), [lookPresetSearch]);
  const filteredCustomLookPresets = useMemo(() => filterEffectPresets(customPresets, lookPresetSearch), [customPresets, lookPresetSearch]);
  const favoriteLooks = useFavoriteLookIds();
  const lookGroups = useMemo(
    () => groupLooks(filteredBuiltInLookPresets, filteredCustomLookPresets, favoriteLooks),
    [favoriteLooks, filteredBuiltInLookPresets, filteredCustomLookPresets],
  );
  const orderedLooks = useMemo(() => lookGroups.flatMap((group) => group.presets), [lookGroups]);
  // One Tab stop for the whole grid: the look last reached, or the first one listed.
  const [rovingLookId, setRovingLookId] = useState<string | null>(null);
  const tabbableLookId = orderedLooks.some((preset) => preset.id === rovingLookId) ? rovingLookId : orderedLooks[0]?.id;
  const [settledLookStrength, setSettledLookStrength] = useState(lookStrengthPercent);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettledLookStrength(lookStrengthPercent), 150);
    return () => window.clearTimeout(timer);
  }, [lookStrengthPercent]);
  // Every look, not only the ones found, so typing in the search never starts the pictures over.
  const lookVariants = useMemo(() => [...customPresets, ...OP_PRESETS].map((preset) =>
    ({ key: preset.id, kind: 'look' as const, preset, strength: settledLookStrength / 100 })), [customPresets, settledLookStrength]);
  const lookPictures = useSmallPhotoPictures({
    enabled: active && canAddToLayer && inspectorDisclosures.looks,
    document,
    layerId: activeLayerId,
    readSource: actions?.smallPhotoSource,
    tile: LOOK_TILE,
    variants: lookVariants,
  });
  const visibleLookPresetCount = filteredBuiltInLookPresets.length + filteredCustomLookPresets.length;
  const totalLookPresetCount = OP_PRESETS.length + customPresets.length;
  const lookPresetEmptyState = visibleLookPresetCount === 0 ? effectPresetSearchEmptyState(lookPresetSearch) : null;
  const emptyState = !activeLayer ? adjustPanelEmptyState(Boolean(document)) : null;
  const visibleLookPresetIds = useMemo(
    () => new Set([...filteredBuiltInLookPresets, ...filteredCustomLookPresets].map((preset) => preset.id)),
    [filteredBuiltInLookPresets, filteredCustomLookPresets],
  );
  const setInspectorDisclosureOpen = useCallback((section: InspectorDisclosureId, open: boolean) => {
    if (designLayer && (section === 'looks' || section === 'layer-effects')) {
      setDesignDisclosures((current) => ({ ...current, [section]: open }));
      return;
    }
    setInspectorDisclosures((current) => {
      const next = inspectorDisclosurePrefsWith(current, section, open);

      if (next !== current) {
        persistInspectorDisclosurePrefs(next);
      }

      return next;
    });
  }, [designLayer]);

  // In Essentials a text shows its type and its styles; the rest waits in one fold. Something on the layer, or something
  // asked for by name, opens it.
  const foldsTextRest = useEditorStore((state) => state.experienceMode === 'essentials') && Boolean(activeLayer?.text);
  const [textRestOpen, setTextRestOpen] = useState(false);
  const [textRestSeat, setTextRestSeat] = useState<HTMLDivElement | null>(null);
  const activeEffectCount = activeLayer?.effects.length ?? 0;
  useLayoutEffect(() => {
    if (foldsTextRest && activeEffectCount > 0) setTextRestOpen(true);
  }, [activeEffectCount, activeLayerId, foldsTextRest]);
  const textRestAskedFor = useEditorStore(({ panelDockFocusRequest: request }) => foldsTextRest && request?.panel === 'properties' && request.target
    && !(request.target.kind === 'disclosure' && ['layer-effects', 'text-styles'].includes(request.target.id)) ? request.generation : null);
  useLayoutEffect(() => { if (textRestAskedFor !== null) setTextRestOpen(true); }, [textRestAskedFor]);

  const documentId = document?.id;
  useEffect(() => {
    if (active && disclosureFocus && disclosureFocus.documentId === documentId && disclosureFocus.layerId === activeLayerId) {
      setInspectorDisclosureOpen(disclosureFocus.id, true);
    }
  }, [active, activeLayerId, disclosureFocus, documentId, setInspectorDisclosureOpen]);

  const cancelPendingLookPreview = useCallback(() => {
    if (lookPreviewTimerRef.current !== null) {
      window.clearTimeout(lookPreviewTimerRef.current);
      lookPreviewTimerRef.current = null;
    }

    pendingLookPresetIdRef.current = null;
    pendingLookPresetRef.current = null;
  }, []);

  const previewLookPreset = actions?.previewLookPreset;
  const stopLookPresetPreview = useCallback((presetId?: string) => {
    const currentPresetId = previewingLookPresetIdRef.current;
    const pendingPresetId = pendingLookPresetIdRef.current;
    const currentMatches = !presetId || currentPresetId === presetId;
    const pendingMatches = !presetId || pendingPresetId === presetId;

    if (!currentMatches && !pendingMatches) {
      return false;
    }

    if (pendingMatches) {
      cancelPendingLookPreview();
    }

    if (!currentMatches) {
      return true;
    }

    if (currentPresetId && previewingLookLayerIdRef.current) {
      previewLookPreset?.({
        kind: 'hide',
        layerId: previewingLookLayerIdRef.current,
        presetId: currentPresetId,
      });
    } else if (!presetId) {
      previewLookPreset?.({ kind: 'clear' });
    }

    previewingLookPresetIdRef.current = null;
    previewingLookPresetRef.current = null;
    previewingLookLayerIdRef.current = null;
    setPreviewingLookPresetId(null);
    return true;
  }, [previewLookPreset, cancelPendingLookPreview]);

  useEffect(() => {
    const resetAuxiliaryLayout = () => {
      stopLookPresetPreview();
      setInspectorDisclosures({ ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS });
    };

    window.addEventListener(PANEL_DOCK_AUXILIARY_RESET_EVENT, resetAuxiliaryLayout);
    return () => window.removeEventListener(PANEL_DOCK_AUXILIARY_RESET_EVENT, resetAuxiliaryLayout);
  }, [stopLookPresetPreview]);

  const startLookPresetPreview = useCallback((preset: OpPreset) => {
    const strength = lookStrengthPercentRef.current / 100;
    // The look already on the photo, as strong as it is, is what the photo shows.
    if (!active || !actions || !activeLayer || !canAddToLayer || validOpPresetNodeCount(preset) === 0
      || (wornLook !== null && isWearingLookPreset(wornLook, preset) && wornLook.strength === strength)) {
      return false;
    }

    cancelPendingLookPreview();
    actions.previewEffectSolo(null);
    const shown = actions.previewLookPreset({ kind: 'show', layerId: activeLayer.id, preset, strength });

    if (!shown) {
      return false;
    }

    setLookPresetAnnouncement('');
    previewingLookPresetIdRef.current = preset.id;
    previewingLookPresetRef.current = preset;
    triedLookPresetRef.current = preset;
    previewingLookLayerIdRef.current = activeLayer.id;
    setPreviewingLookPresetId(preset.id);
    return true;
  }, [active, actions, activeLayer, canAddToLayer, cancelPendingLookPreview, wornLook]);

  const scheduleLookPresetPreview = useCallback((preset: OpPreset) => {
    cancelPendingLookPreview();
    pendingLookPresetIdRef.current = preset.id;
    pendingLookPresetRef.current = preset;
    lookPreviewTimerRef.current = window.setTimeout(() => {
      lookPreviewTimerRef.current = null;

      if (hoveredLookPresetIdRef.current === preset.id) {
        const last = previewingLookPresetIdRef.current;
        if (!startLookPresetPreview(preset) && last) stopLookPresetPreview(last);
      } else {
        pendingLookPresetIdRef.current = null;
        pendingLookPresetRef.current = null;
      }
    }, previewingLookPresetIdRef.current ? LOOK_PRESET_NEXT_DELAY_MS : LOOK_PRESET_HOVER_DELAY_MS);
  }, [cancelPendingLookPreview, startLookPresetPreview, stopLookPresetPreview]);

  // A chip the layout moves out from under a still pointer gets no pointerleave, so a hover
  // preview checks each frame that its chip is still under the pointer's last position.
  const lookHoverWatchRef = useRef<{ frame: number; x: number; y: number; move: (event: { clientX: number; clientY: number }) => void } | null>(null);
  const stopLookHoverWatch = useCallback(() => {
    const watch = lookHoverWatchRef.current;
    if (!watch) return;
    window.cancelAnimationFrame(watch.frame);
    window.removeEventListener('pointermove', watch.move, true);
    lookHoverWatchRef.current = null;
  }, []);
  useEffect(() => stopLookHoverWatch, [stopLookHoverWatch]);
  const lookLeaveTimerRef = useRef(0);
  const endLookPresetHover = useCallback((presetId: string) => {
    stopLookHoverWatch();
    suppressLookFocusPreviewRef.current = false;
    if (hoveredLookPresetIdRef.current === presetId) hoveredLookPresetIdRef.current = null;
    if (pendingLookPresetIdRef.current === presetId) cancelPendingLookPreview();
    window.clearTimeout(lookLeaveTimerRef.current);
    lookLeaveTimerRef.current = window.setTimeout(() => {
      const shown = previewingLookPresetIdRef.current;
      if (!shown || shown === focusedLookPresetIdRef.current || hoveredLookPresetIdRef.current !== null) return;
      stopLookPresetPreview(shown);
      if (focusedLookPresetRef.current) startLookPresetPreview(focusedLookPresetRef.current);
    }, LOOK_PRESET_HOVER_DELAY_MS);
  }, [cancelPendingLookPreview, startLookPresetPreview, stopLookHoverWatch, stopLookPresetPreview]);
  const watchLookPresetHover = useCallback((chip: HTMLElement, presetId: string, x: number, y: number) => {
    stopLookHoverWatch();
    const watch = { frame: 0, x, y, move: (event: { clientX: number; clientY: number }) => { watch.x = event.clientX; watch.y = event.clientY; } };
    const check = () => {
      const box = chip.getBoundingClientRect();
      // The browser hit-tests whole pixels and chips sit on half ones, so an entry can report a point just outside the box.
      if (chip.isConnected && watch.x >= box.left - 1 && watch.x <= box.right + 1 && watch.y >= box.top - 1 && watch.y <= box.bottom + 1) {
        watch.frame = window.requestAnimationFrame(check);
      } else {
        endLookPresetHover(presetId);
      }
    };
    watch.frame = window.requestAnimationFrame(check);
    window.addEventListener('pointermove', watch.move, true);
    lookHoverWatchRef.current = watch;
  }, [endLookPresetHover, stopLookHoverWatch]);

  /*
    The look slot is shared: the contextual Next strip auditions through it too
    (MAGIC2 N2). These two lifecycle paths end only the audition THIS panel
    started. They used to clear the slot outright, and the canvas authority
    republishes its identity when a preview changes tab or render state, so a
    mounted-but-hidden Inspector wiped the strip's audition the moment it
    appeared. Explicit resets (blur, hidden tab, Reset Workspace, Esc) still
    clear whatever is showing.
  */
  const stopOwnLookPresetPreview = useCallback(() => {
    if (previewingLookPresetIdRef.current !== null || pendingLookPresetIdRef.current !== null) {
      stopLookPresetPreview();
    }
  }, [stopLookPresetPreview]);

  const cancelLookStrengthFrame = useCallback(() => {
    if (lookStrengthFrameRef.current !== null) window.cancelAnimationFrame(lookStrengthFrameRef.current);
    lookStrengthFrameRef.current = null;
  }, []);

  useEffect(() => cancelLookStrengthFrame, [cancelLookStrengthFrame]);

  useEffect(() => {
    return () => {
      cancelPendingLookPreview();
      stopOwnLookPresetPreview();
    };
  }, [cancelPendingLookPreview, stopOwnLookPresetPreview]);

  useEffect(() => {
    hoveredLookPresetIdRef.current = null;
    focusedLookPresetIdRef.current = null;
    focusedLookPresetRef.current = null;
    stopOwnLookPresetPreview();
  }, [active, activeLayerId, document?.id, document?.revision, stopOwnLookPresetPreview]);

  useEffect(() => {
    triedLookPresetRef.current = null;
    setLookPresetAnnouncement('');
    showLookStrength(100);
  }, [activeLayerId, document?.id]);
  // Strength is the worn look's own, after Undo and on another photo too.
  useEffect(() => { if (wornLook) showLookStrength(Math.round(wornLook.strength * 100)); }, [activeLayerId, document?.id, wornLook]);

  useEffect(() => {
    const previewId = previewingLookPresetIdRef.current ?? pendingLookPresetIdRef.current;

    if (previewId && !visibleLookPresetIds.has(previewId)) {
      stopLookPresetPreview(previewId);
    }
  }, [stopLookPresetPreview, visibleLookPresetIds]);

  useEffect(() => {
    const clearTransientLook = () => stopLookPresetPreview();
    const clearHiddenLook = () => {
      if (window.document.visibilityState === 'hidden') {
        stopLookPresetPreview();
      }
    };

    window.addEventListener('blur', clearTransientLook);
    window.document.addEventListener('visibilitychange', clearHiddenLook);

    return () => {
      window.removeEventListener('blur', clearTransientLook);
      window.document.removeEventListener('visibilitychange', clearHiddenLook);
    };
  }, [stopLookPresetPreview]);

  // A thing from another photo opens on its light, which holds Match Again.
  useInspectorEffectSelection(document, activeLayer, selectedEffectId, listed.find(madeByPlacedLight) ?? listed[0] ?? null);

  useAddPickerFocus(addPopoverOpen, visibleOps, activeOpType, setActiveOpType, adjustmentSearchInputRef, activeOpButtonRef);

  const histogramDocumentRevision = document?.revision ?? null;
  const histogramLayerIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!active || !activeLayer || !bridge) {
      histogramLayerIdRef.current = null;
      setHistogram(null);
      return;
    }

    // captureHistogram re-runs the layer's whole effect stack into an off-screen
    // target and then blocks on a synchronous gl.readPixels. An open effect draft
    // stamps a transient (negative) revision on every preview tick of any node
    // parameter or node opacity, so recomputing here would stall the shared
    // context once per frame — for every parameter, not just the tone ops — to
    // produce a readout the commit refreshes anyway (commit and cancel both land
    // a positive revision). CanvasView's layer-thumbnail readback skips transient
    // revisions for exactly this reason. Unlike thumbnails, which are keyed per
    // layer in a map, this effect publishes one histogram for whichever layer is
    // active — so hold only a capture that already belongs to this layer. A layer
    // with none of its own still reads now, whether the panel first rendered or
    // regained `active` mid-preview; the guard can never leave another layer's
    // histogram — or nothing at all — standing in for it.
    if (
      histogramLayerIdRef.current === activeLayer.id
      && histogramDocumentRevision !== null
      && isTransientRenderRevision(histogramDocumentRevision)
    ) {
      return;
    }

    const controller = new AbortController();
    const frame = window.requestAnimationFrame(() => {
      histogramLayerIdRef.current = activeLayer.id;
      if (bridge.captureHistogramAsync) {
        void bridge.captureHistogramAsync(activeLayer, controller.signal).then((next) => {
          if (!controller.signal.aborted) {
            setHistogram(next);
          }
        });
      } else {
        setHistogram(bridge.captureHistogram(activeLayer));
      }
    });

    return () => {
      controller.abort();
      window.cancelAnimationFrame(frame);
    };
  }, [active, activeLayer, bridge, histogramDocumentRevision]);

  const runEmptyStateAction = (kind: AdjustPanelEmptyAction['kind']) => {
    if (kind === 'open-file') {
      void actions?.openFilePicker();
    } else if (kind === 'try-sample') {
      void actions?.createSample();
    } else if (kind === 'add-layer') {
      addLayer();
    } else {
      addAdjustmentLayer('curves');
    }
  };

  if (!activeLayer) {
    const state = emptyState ?? adjustPanelEmptyState(Boolean(document));
    // Digital layout is guide metadata for a feature most sessions never open, so it leads the
    // Inspector only when this document actually has a frame; otherwise it sits under the panel's
    // own content. Exactly one position renders, so the section never mounts twice and the DOM
    // order is the visual order.
    const layoutFrames = document ? <LayoutFramesSection document={document} onChange={setLayoutFrames} /> : null;
    const layoutFramesLead = (document?.layoutFrames.length ?? 0) > 0;

    return (
      <div className="space-y-3 p-3">
        <EffectDraftRecovery />
        {layoutFramesLead ? layoutFrames : null}
        <DockPanelEmpty
          action={state.actions.length > 0 ? state.actions.map((action, index) => (
            <button
              className={`btn focus-ring mo-press inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-[12px] font-medium transition-colors duration-150 ease-pro ${index === 0 ? 'btn-solid bg-action text-on-action hover:bg-action-hover' : 'btn-quiet bg-button-fill text-primary hover:bg-button-fill-hover'}`}
              title={(action.kind === 'open-file' || action.kind === 'try-sample') && !actions ? FIRST_RUN_EMPTY_COPY.editorStarting : undefined}
              disabled={(action.kind === 'open-file' || action.kind === 'try-sample') && !actions}
              key={action.kind}
              onClick={() => runEmptyStateAction(action.kind)}
              type="button"
            >
              <PropertiesEmptyActionIcon kind={action.kind} />
              {action.label}
            </button>
          )) : undefined}
          body={state.body}
          spot={state.kind === 'open-document' ? 'adjust' : 'layers'}
          title={state.title}
        />
        {layoutFramesLead ? null : layoutFrames}
      </div>
    );
  }

  const quickAdd = (type: AdjustmentOpType) => addAndOpen(() => {
    if (!canAddToLayer) addAdjustmentLayer(type);
    else if (effectBrowser.undo.settle()) effectBrowser.undo.observeMutation(() => addEffectToActiveLayer(type), opDisplayLabel(type));
  });
  const submitOp = (op: OpDefinition, asAdjustmentLayer: boolean) => {
    if (opFindsItsArea(op.type) && !hasPhotoLayer(document)) return;
    actions?.previewLookPreset({ kind: 'clear' });
    addAndOpen(() => {
      if (asAdjustmentLayer || !canAddToLayer) {
        addAdjustmentLayer(op.type);
      } else {
        // The one tried on the photo is the one added, down to its random seed.
        const label = opDisplayLabel(op.type);
        effectBrowser.undo.observeMutation(() => adjustmentPreview({ type: op.type }, label, () => addEffectToActiveLayer(op.type)).onSelect(), label);
      }
    });

    closeAddPopover();
  };
  const submitActiveOp = (asAdjustmentLayer: boolean) => {
    if (activeVisibleOp) {
      submitOp(activeVisibleOp, asAdjustmentLayer);
    }
  };
  const presetPendingDelete = customPresets.find((preset) => preset.id === deletePresetId) ?? null;
  const confirmDeletePreset = () => {
    if (deletePresetId) {
      const result = deleteCustomPreset(deletePresetId);
      if (result.code !== 'deleted') throw new ConfirmDialogRefusal(
        (result.code === 'refused' ? SAVE_LOOK_COPY.deleteRefused : SAVE_LOOK_COPY.deleteUncertain) + ' ' + LOOK_WRITE_REASON_COPY[result.reason],
      );
      if (presetPendingDelete) setLookPresetAnnouncement(lookDeletedText(presetPendingDelete.label));
      setFavoriteLook(deletePresetId, false); forgetLookPreset(deletePresetId);
    }
  };
  const layerKindLabel = layerTypeLabel(activeLayer);
  const histogramUnavailable = histogramUnavailableCopy(
    activeLayer.type,
    histogram?.sampleCount ?? null,
  );
  const effectCount = activeLayer.effects.length;
  /** Without the worn look's own effects, unless they are shown or searched for. */
  const order = effectBrowser.filtering ? activeLayer.effects : listed;
  const listedCount = order.length;
  // Over a list, the panel's own title already says Adjust and how many; the quick adds take the heading's room.
  const quickAddsStand = listedCount > 0 && !designLayer;
  const seenEffects = document ? effectsSeenOn(document, activeLayer.id) : [];
  const enabledEffectCount = activeLayer.effects.filter((effect) => effect.enabled).length;
  const unavailableEffectCount = activeLayer.effects.reduce((count, effect) => (
    count + (adjustmentUnavailable(effect) ? 1 : 0)
  ), 0);
  const allEffectsUnavailable = effectCount > 0 && unavailableEffectCount === effectCount;
  const effectStackToggle = effectStackToggleMeta(
    activeLayer.name,
    allEffectsUnavailable ? effectCount : effectCount - unavailableEffectCount,
    enabledEffectCount,
  );
  const saveLookMeta = effectPresetSaveMeta(seenEffects.length, seenEffects.filter(isSupportedOpPresetNode).length, activeLayer.type === 'group');
  const EffectStackIcon = effectStackToggle.nextEnabled ? Shown : Hidden;
  const effectSoloActive = Boolean(
    document
    && selectedEffectId
    && effectSoloTarget?.documentId === document.id
    && effectSoloTarget.layerId === activeLayer.id
    && effectSoloTarget.nodeId === selectedEffectId,
  );
  const effectSoloMeta = effectSoloControlMeta(activeLayer, selectedEffectId, effectSoloActive);
  const effectSoloDisabled = !actions || effectSoloMeta.disabled;
  const toggleEffectSolo = () => {
    if (effectSoloDisabled || !actions || !document || !selectedEffectId) {
      return;
    }

    stopLookPresetPreview();
    actions.previewEffectSolo(effectSoloActive
      ? null
      : { documentId: document.id, layerId: activeLayer.id, nodeId: selectedEffectId });
  };
  const handleLookPresetPointerMove = (preset: OpPreset, event: PointerEvent<HTMLButtonElement>) => {
    if (hoveredLookPresetIdRef.current === preset.id) return;
    // On a move, not on entering: a tile that slides under a still hand (the gallery closes, the list scrolls, Undo) is no hover.
    if ((event.pointerType !== 'mouse' && event.pointerType !== 'pen') || event.buttons !== 0 || lookPressPointRef.current === `${event.clientX},${event.clientY}`) {
      return;
    }

    hoveredLookPresetIdRef.current = preset.id;
    scheduleLookPresetPreview(preset);
    watchLookPresetHover(event.currentTarget, preset.id, event.clientX, event.clientY);
  };
  const handleLookPresetPointerLeave = endLookPresetHover;
  const handleLookPresetPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    lookPressPointRef.current = `${event.clientX},${event.clientY}`;
    suppressLookFocusPreviewRef.current = true;

    if (event.pointerType === 'touch') {
      stopLookHoverWatch();
      hoveredLookPresetIdRef.current = null;
      stopLookPresetPreview();
    }
  };
  const handleLookPresetFocus = (preset: OpPreset) => {
    setRovingLookId(preset.id);
    if (suppressLookFocusPreviewRef.current) {
      suppressLookFocusPreviewRef.current = false;
      focusedLookPresetIdRef.current = null;
      focusedLookPresetRef.current = null;
      return;
    }

    focusedLookPresetIdRef.current = preset.id;
    focusedLookPresetRef.current = preset;
    startLookPresetPreview(preset);
  };
  const handleLookPresetBlur = (presetId: string) => {
    if (focusedLookPresetIdRef.current === presetId) {
      focusedLookPresetIdRef.current = null;
      focusedLookPresetRef.current = null;
    }

    if (hoveredLookPresetIdRef.current !== presetId) {
      stopLookPresetPreview(presetId);
    }
  };
  const handleLookPresetKeyDown = (preset: OpPreset, event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      if (cancelLookPreview()) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.stopPropagation();
    } else if (LOOK_MOVE_KEYS.includes(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      const next = nextLookIndex(lookGroups.map((group) => group.presets.length), orderedLooks.indexOf(preset), event.key, lookColumns(event.currentTarget));
      if (next === null) lookPresetSearchInputRef.current?.focus();
      else focusLook(orderedLooks[next]);
    }
  };
  const focusLook = (preset: OpPreset | undefined) => {
    // A pointer press leaves this set when no focus event followed it; a key always previews.
    suppressLookFocusPreviewRef.current = false;
    const target = preset && lookElement(effectSectionRef.current, preset.id);
    if (!target) return;
    setRovingLookId(preset.id);
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'nearest' });
  };
  const toggleFavoriteLook = (preset: OpPreset) => {
    lookFocusRequestRef.current = { presetId: preset.id };
    setRovingLookId(preset.id);
    setFavoriteLook(preset.id, !favoriteLooks.has(preset.id));
  };
  const renameLook = (preset: OpPreset, label: string, refocus: boolean): string | null => {
    const result = renameCustomPreset(preset.id, label);
    if (result.code !== 'renamed') return LOOK_LIST_COPY.renameFailed + ' ' + LOOK_WRITE_REASON_COPY[result.reason];
    if (refocus) lookFocusRequestRef.current = { presetId: preset.id };
    setRenamingLookId(null);
    setLookPresetAnnouncement(lookRenamedText(result.label));
    return null;
  };
  const duplicateLook = (preset: OpPreset) => {
    const result = saveLookPreset({ id: createId('preset'), label: lookCopyName(preset.label), nodes: preset.nodes });
    if (result.code !== 'stored') {
      actions?.showToast(LOOK_LIST_COPY.duplicateFailed + ' ' + LOOK_WRITE_REASON_COPY[result.reason], 'error');
      return;
    }
    // A copy exists to become something else, so its name opens at once. A search could hide it.
    setLookPresetSearch('');
    setRenamingLookId(result.preset.id);
    setLookPresetAnnouncement(savedLookText(result.preset.label));
  };
  const runLookMenuAction = (preset: OpPreset, action: LookMenuAction) => {
    setRovingLookId(preset.id);
    stopLookPresetPreview();
    if (action === 'update') {
      runSavedLookUpdate({ preset, admit: effectBrowser.admit, showToast: actions?.showToast, announce: setLookPresetAnnouncement });
    } else if (action === 'favorite') toggleFavoriteLook(preset);
    else if (action === 'rename') setRenamingLookId(preset.id);
    else if (action === 'duplicate') duplicateLook(preset);
    else setDeletePresetId(preset.id);
  };
  const renderLookCell = (preset: OpPreset) => {
    if (preset.id === renamingLookId) {
      return <LookRenameField key={preset.id} label={preset.label}
        onCancel={() => {
          lookFocusRequestRef.current = { presetId: preset.id };
          setRenamingLookId(null);
        }}
        onCommit={(label, refocus) => renameLook(preset, label, refocus)} />;
    }
    const saved = customPresets.includes(preset);
    const favorite = favoriteLooks.has(preset.id);
    const presetMeta = opPresetButtonMeta(preset, canAddToLayer);
    const disabled = !canAddToLayer || validOpPresetNodeCount(preset) === 0;
    const previewing = previewingLookPresetId === preset.id;
    const tabbable = preset.id === tabbableLookId;

    return (
      <LookCell key={preset.id}>
        <LookPresetButton
          ariaLabel={presetMeta.ariaLabel}
          index={orderedLooks.indexOf(preset)}
          label={preset.label}
          on={isWearingLookPreset(wornLook, preset)}
          onClick={() => pressLook(preset)}
          onBlur={() => handleLookPresetBlur(preset.id)}
          onFocus={() => handleLookPresetFocus(preset)}
          onKeyDown={(event) => handleLookPresetKeyDown(preset, event)}
          onPointerCancel={() => handleLookPresetPointerLeave(preset.id)}
          onPointerDown={handleLookPresetPointerDown}
          onPointerMove={(event) => handleLookPresetPointerMove(preset, event)}
          onPointerLeave={() => handleLookPresetPointerLeave(preset.id)}
          presetId={preset.id}
          previewing={previewing}
          refusal={disabled ? presetMeta.tooltip : null}
          shelf={lookPictures}
          tabIndex={tabbable ? 0 : -1}
        />
        <LookMoreMenu favorite={favorite}
          getUpdate={saved ? () => describeLookUpdateForLayer(preset.nodes, document, activeLayer?.id ?? null, canAddToLayer) : undefined}
          label={preset.label} onAction={(action) => runLookMenuAction(preset, action)} saved={saved} tabbable={tabbable} />
      </LookCell>
    );
  };
  /** One History step: `preset` in place of the look on the photo, or that look off. */
  const changeLook = (preset: OpPreset | null, done: string, label: string) => {
    suppressLookFocusPreviewRef.current = false;
    cancelLookStrengthFrame();
    stopLookPresetPreview();
    if (!effectBrowser.admit()) return;
    // An applied look is on the photo already: Strength must not show a second copy over it.
    triedLookPresetRef.current = null;
    const outcome = wearLook(preset, lookStrengthPercentRef.current / 100, label, effectBrowser.undo);
    if (typeof outcome === 'string') actions?.showToast(outcome, 'refused');
    else setLookPresetAnnouncement(outcome ? done : SAVE_LOOK_COPY.applyUnconfirmed);
  };
  const pressLook = (preset: OpPreset) => {
    holdStill(lookElement(effectSectionRef.current, preset.id));
    const off = isWearingLookPreset(wornLook, preset);
    changeLook(off ? null : preset, lookChangedText(preset.label, off), (off ? 'Remove ' : 'Apply ') + preset.label);
  };
  const commitLookStrength = (percent: number) => {
    if (!wornLook || percent === Math.round(wornLook.strength * 100)) return;
    showLookStrength(percent);
    cancelLookStrengthFrame();
    stopLookPresetPreview();
    if (undoLookStrengthRun(wornLook.preset.id, percent / 100)) return;
    changeLook(wornLook.preset, '', wornLook.preset.label + ' ' + percent.toString() + '%');
  };
  const changeLookStrength = (percent: number) => {
    showLookStrength(percent);
    // Each preview measures and redraws the whole photo, so a drag asks for at most one a frame.
    lookStrengthFrameRef.current ??= window.requestAnimationFrame(() => {
      lookStrengthFrameRef.current = null;
      const preset = wornLook?.preset ?? triedLookPresetRef.current;
      // Back where it began, the photo already shows it, and a drag let go there commits nothing that would clear the preview.
      if (wornLook && lookStrengthPercentRef.current === Math.round(wornLook.strength * 100)) stopLookPresetPreview();
      else if (preset) startLookPresetPreview(preset);
    });
  };
  const leaveLookStrength = () => {
    cancelLookStrengthFrame();
    stopOwnLookPresetPreview();
  };
  const cancelLookPreview = (): boolean => {
    cancelLookStrengthFrame();
    const canceledPreset = previewingLookPresetRef.current ?? pendingLookPresetRef.current;
    if (!canceledPreset) return false;
    stopLookPresetPreview();
    setLookPresetAnnouncement(canceledPreset.label + ' preview canceled. Original appearance restored.');
    return true;
  };
  const showSavedLook = (presetId: string): boolean => {
    if (!useEditorStore.getState().customPresets.some(preset => preset.id === presetId)) return false;
    stopLookPresetPreview();
    setLookPresetSearch('');
    setInspectorDisclosureOpen('looks', true);
    return true;
  };

  // A confirmed save is its own result: the dialog closes onto the new look. Anything else stays open and says why.
  const saveAndShowLook = () => {
    saveLook.save();
    const saved = saveLook.show(showSavedLook);
    if (saved) setLookPresetAnnouncement(savedLookText(saved));
  };
  const applyCreatedLook = (preset: OpPreset) => {
    showLookStrength(100);
    if (canAddToLayer) changeLook(preset, savedLookText(preset.label), 'Apply ' + preset.label);
    else setLookPresetAnnouncement(savedLookText(preset.label));
    showSavedLook(preset.id);
  };

  // See the empty branch: the layout frame leads only when the document has one.
  const layoutFrames = document ? <LayoutFramesSection document={document} onChange={setLayoutFrames} /> : null;
  const layoutFramesLead = (document?.layoutFrames.length ?? 0) > 0;
  const position = layerContentPosition(activeLayer);
  const notes = [
    selectedLayerCount > 1 ? inspectorSelectionNote(selectedLayerCount, shortenName(activeLayer.name)) : null,
    inspectorLayerNote(activeLayer),
  ].filter((note) => note !== null);

  const sourceDetails = activeLayer.type === 'raster' ? (
    <InspectorDisclosure
      id="source-provenance"
      onOpenChange={(open) => setInspectorDisclosureOpen('source-provenance', open)}
      open={inspectorDisclosures['source-provenance']}
      summary={activeLayer.sourceProvenance ? 'From file' : 'Not from a file'}
      title="Source file"
    >
      <RasterSourceDetails layer={activeLayer} />
    </InspectorDisclosure>
  ) : null;

  const layerStyles = activeLayer.type === 'raster' ? (
    <InspectorDisclosure
      id="layer-effects"
      onOpenChange={(open) => setInspectorDisclosureOpen('layer-effects', open)}
      open={inspectorDisclosures['layer-effects']}
      summary={countNoun(activeLayer.styles?.length ?? 0, 'style')}
      title="Layer styles"
    >
      <LayerStylesSection active={active} layer={activeLayer} />
    </InspectorDisclosure>
  ) : null;

  return (
    // `relative` holds the screen-reader-only lines inside the scroller; without it a tall panel scrolls the whole app.
    <div className="relative flex min-h-0 flex-col pb-3" data-inspector-flat="true" {...STEP_KEY_RUN_HANDLERS}>
      {notes.length > 0 ? (
        <div className="border-b border-border px-3 py-1.5 text-[11px] leading-4 text-secondary" data-inspector-layer-notes="true">
          {notes.map((note) => <p key={note}>{note}</p>)}
        </div>
      ) : null}
      {layoutFramesLead ? layoutFrames : null}
      {activeLayer.text ? (
        <TextEditorSection
          active={active}
          layer={activeLayer}
          onTextHandoffOpenChange={(open) => setInspectorDisclosureOpen('text-handoff', open)}
          onTextStylesOpenChange={(open) => setInspectorDisclosureOpen('text-styles', open)}
          restSeat={foldsTextRest ? textRestSeat : undefined}
          textHandoffOpen={inspectorDisclosures['text-handoff']}
          textStylesOpen={inspectorDisclosures['text-styles']}
        />
      ) : null}

      {activeLayer.vector ? <div className="p-3 pt-2"><Suspense fallback={null}><VectorSection key={JSON.stringify([document?.id, activeLayer.id])} layer={activeLayer} /></Suspense></div> : null}

      {designLayer ? layerStyles : activeLayer.type === 'group' ? <LayerStyleGroupNote group={activeLayer} /> : null}

      <InspectorMoreFold holds={INSPECTOR_TEXT_COPY.moreHolds} off={!foldsTextRest} onOpenChange={setTextRestOpen} open={textRestOpen}
        title={INSPECTOR_TEXT_COPY.more}>
      {foldsTextRest ? <div ref={setTextRestSeat} /> : null}
      <div className={designLayer ? 'border-t border-border' : undefined} data-inspector-primary={activeLayer.text ? 'effects-secondary' : 'effects'} ref={effectSectionRef}>
        <input
          accept=".cube,text/plain"
          aria-hidden="true"
          aria-label={LUT_IMPORT_INPUT_LABEL}
          className="sr-only"
          onChange={(event) => {
            void importLut(event.currentTarget.files?.[0] ?? null);
            event.currentTarget.value = '';
          }}
          ref={lutImportInputRef}
          tabIndex={-1}
          type="file"
        />
        {/* At the dock's 240 px minimum the row fits on one line; anything wider drops the controls to a second line, never over the title. */}
        <div className="flex min-h-9 flex-wrap items-center gap-x-2 py-1 pl-3 pr-2" data-inspector-effects-header="true">
          {/* The layer this acts on is the dock tab's accessible name and the Layers selection; the header names the section. */}
          <div className={quickAddsStand ? 'sr-only' : 'flex min-w-0 flex-auto items-baseline gap-1.5'} title={activeLayer.name + ' · ' + layerKindLabel}>
            <span className="shrink-0 text-[12px] font-semibold text-primary">{ADJUSTMENT_LIST_COPY.sectionTitle}</span>
            {listedCount === 0
              ? <span className="sr-only">{effectSectionSummary(listedCount)}</span>
              : <span className="numeric shrink-0 self-center rounded-full bg-hover px-1.5 text-[11px] leading-4 text-secondary" data-effect-count-chip="true">
                <span aria-hidden="true">{effectSectionSummary(listedCount)}</span><span className="sr-only">{effectSectionCountLabel(listedCount)}</span>
              </span>}
          </div>
          {/* What acts on the list stands left; the ways to add keep their places at the right, so a second press adds too. */}
          <div className={clsx('flex shrink-0 items-center gap-0.5 empty:hidden', quickAddsStand ? '-ml-1.5' : 'ml-auto')}>
            {listedCount > 0 ? <><TooltipIconButton
              active={effectStackToggle.active}
              className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              disabled={allEffectsUnavailable}
              label={effectStackToggle.ariaLabel}
              onClick={() => { if (effectBrowser.admit()) setEffectStackEnabled(activeLayer.id, effectStackToggle.nextEnabled); }}
              side="bottom"
              size="sm"
              tooltip={allEffectsUnavailable ? 'The LUT files these adjustments need are missing' : effectStackToggle.tooltip}
            >
              <EffectStackIcon aria-hidden="true" className="h-4 w-4" />
            </TooltipIconButton>
            <Tooltip content={effectSoloMeta.tooltip} side="bottom">
              <button
                aria-describedby={EFFECT_SOLO_HELP_ID}
                aria-disabled={effectSoloDisabled}
                aria-label={effectSoloMeta.ariaLabel}
                aria-pressed={effectSoloActive}
                className={clsx(
                  'btn btn-ghost focus-ring mo-press inline-grid h-7 w-7 place-items-center rounded transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11',
                  effectSoloDisabled
                    ? 'cursor-not-allowed text-muted opacity-dim'
                    : effectSoloActive
                      ? 'bg-accent-surface-strong text-primary'
                      : 'text-secondary hover:bg-button-fill hover:text-primary',
                )}
                data-effect-solo-control="true"
                data-effect-soloing={effectSoloActive ? 'true' : 'false'}
                onClick={toggleEffectSolo}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.stopPropagation();
                  }
                }}
                type="button"
              >
                <ShowOnlyThis aria-hidden="true" className="h-4 w-4" />
              </button>
            </Tooltip></> : null}
            <AdjustmentsMenu canCopy={hasAdjustmentsToCopy(document)} showToast={actions?.showToast} />
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            {listedCount > 0 || designLayer ? <QuickAdjustments inTitleRow={!designLayer} onAdd={quickAdd} /> : null}
            <AddPopover
              contentClassName="z-dialog w-[404px] max-w-[calc(100vw-16px)] rounded-floating border border-hairline bg-panel-raised p-2 text-[12px] text-primary shadow-floating"
              iconClassName={designLayer ? 'h-4 w-4' : 'h-3.5 w-3.5'}
              iconOnly={designLayer}
              label="Add adjustment"
              onCloseAutoFocus={(event) => {
                if (addedEffectRef.current) event.preventDefault();
                addedEffectRef.current = false;
              }}
              open={addPopoverOpen}
              onOpenChange={(open) => {
                setAddPopoverOpen(open);
                if (!open) {
                  setActiveOpType(null);
                  setTriedOpType(null);
                }
              }}
              triggerClassName={designLayer ? BUTTON_ICON : 'focus-ring inline-flex h-7 items-center gap-0.5 rounded bg-control-fill pl-1.5 pr-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11'}
              triggerRef={effectAddButtonRef}
            >
                  <SearchInput
                    aria-describedby={ADJUSTMENT_PICKER_ACTIVE_OPTION_ID}
                    className="mb-2 shrink-0"
                    countLabel={adjustmentSearchActive ? visibleOpCount.toString() + '/' + totalOpCount.toString() : undefined}
                    inputRef={adjustmentSearchInputRef}
                    label="Search adjustments"
                    // Each new query starts at its best match; a row kept from the last one would take Enter instead.
                    onChange={(next) => { setAdjustmentSearch(next); setActiveOpType(null); setTriedOpType(null); }}
                    onClear={() => setAdjustmentSearch('')}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;

                      // Left and right belong to the caret once something is typed.
                      if (event.key === 'ArrowDown' || event.key === 'ArrowUp'
                        || ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && adjustmentSearch === '')) {
                        event.preventDefault();
                        const { key } = event;
                        const next = adjustmentGridStep(filteredCategories, activeOpType, key);
                        setActiveOpType(next);
                        setTriedOpType(next);
                        return;
                      }

                      if (event.key === 'Enter' && activeVisibleOp) {
                        event.preventDefault();
                        submitActiveOp(event.shiftKey);
                      }
                    }}
                    placeholder="Search adjustments…"
                    value={adjustmentSearch}
                  />
                  <p aria-live="polite" className="sr-only" id={ADJUSTMENT_PICKER_ACTIVE_OPTION_ID} role="status">
                    {activeVisibleOpAnnouncement}
                  </p>
                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-add-picker-results="adjustments">
                  <div className="space-y-3 pb-2 pr-1">
                    {opEmptyState ? (
                      <DockPanelEmpty
                        action={(
                          <button
                            className="btn btn-quiet focus-ring mo-press min-h-8 rounded bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                            onClick={() => clearSearchInto(adjustmentSearchInputRef, () => setAdjustmentSearch(''))}
                            type="button"
                          >
                            {opEmptyState.actionLabel}
                          </button>
                        )}
                        body={opEmptyState.body}
                        spot="searchMiss"
                        title={opEmptyState.title}
                      />
                    ) : null}
                    {!canAddToLayer && !opEmptyState ? <p className="px-2 text-[11px] text-secondary">{ADJUSTMENT_PICKER_ROUTE_LABEL}</p> : null}
                    <AdjustmentPickerGrid activeRef={activeOpButtonRef} activeType={activeOpType} canAddAsAdjustment={canAddAsAdjustment}
                      canAddToLayer={canAddToLayer} categories={filteredCategories} layerName={activeLayer.name}
                      onLeave={() => setTriedOpType(null)} onRest={(type) => { setActiveOpType(type); setTriedOpType(type); }} onSubmit={submitOp}
                      pictures={{ actions, add: addEffectToActiveLayer, binding: adjustmentPreview, document, tried: triedOpType }} />
                  </div>
                  </div>
                  <p aria-hidden="true" className="mt-2 h-8 shrink-0 text-[11px] leading-4 text-secondary">{activeVisibleOpDescription}</p>
                  <TooltipButton
                    className="focus-ring mt-2 min-h-8 w-full rounded bg-control-fill px-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
                    disabled={!canAddToLayer}
                    label={LUT_IMPORT_ACTION_LABEL}
                    onClick={() => lutImportInputRef.current?.click()}
                    tooltip={canAddToLayer ? LUT_IMPORT_AVAILABLE_TOOLTIP : LUT_IMPORT_UNAVAILABLE_TOOLTIP}
                  >
                    {LUT_IMPORT_ACTION_LABEL}
                  </TooltipButton>
            </AddPopover>
          </div>
        </div>
        <SelectedEffectToolbar
          stateToggle={selectedNode ? <SelectedEffectStateControls
            eligible={selectedEffectId === selectedNode.id && activeLayer.effects.filter((node) => node.id === selectedNode.id).length === 1}
            known={hasOp(selectedNode.type)}
            label={effectName(selectedNode)}
            node={selectedNode}
            onToggle={() => effectBrowser.mutate(selectedNode.id, 'selected-toggle')}
          /> : null}
          management={selectedNode ? <>
            <EffectAreaRows admit={effectBrowser.admit} layerId={activeLayer.id} node={selectedNode} />
            {hasOp(selectedNode.type) && supportsSettingsReuse(selectedNode.type) ? <EffectSettingsReuseLauncher
              active={active}
              documentId={document?.id ?? null}
              key={JSON.stringify(['settings', document?.id, activeLayer.id, selectedNode.id])}
              layerId={activeLayer.id}
              nodeId={selectedNode.id}
              previewConflict={() => Boolean(previewingLookPresetIdRef.current || pendingLookPresetIdRef.current)}
              sectionRef={effectSectionRef}
            /> : null}
            {selectedNode.type === 'gradient-map' ? <GradientRampReviewLauncher
              active={active}
              admit={effectBrowser.admit}
              documentId={document?.id ?? null}
              key={JSON.stringify(['ramp', document?.id, activeLayer.id, selectedNode.id])}
              layerId={activeLayer.id}
              nodeId={selectedNode.id}
              previewConflict={() => Boolean(previewingLookPresetIdRef.current || pendingLookPresetIdRef.current)}
              sectionRef={effectSectionRef}
              stack={effectBrowser.reviewStack}
            /> : null}
            {selectedNode.type === 'levels' ? <LevelsReviewLauncher active={active} sectionRef={effectSectionRef} /> : null}
            {selectedNode.type === 'channel-mixer' ? <ChannelMixerReviewLauncher
              active={active}
              documentId={document?.id ?? null}
              key={JSON.stringify(['mixer', document?.id, activeLayer.id, selectedNode.id])}
              layerId={activeLayer.id}
              nodeId={selectedNode.id}
              previewConflict={() => Boolean(previewingLookPresetIdRef.current || pendingLookPresetIdRef.current)}
              sectionRef={effectSectionRef}
            /> : null}
          </> : null}
          filtering={effectBrowser.filtering}
          hidden={Boolean(selectedNode && !effectBrowser.rows.some((row) => row.node.id === selectedNode.id))}
          index={order.findIndex((node) => node.id === selectedNode?.id)}
          known={Boolean(selectedNode && hasOp(selectedNode.type))}
          message={effectBrowser.message}
          outcome={effectDrag.message || effectBrowser.outcome}
          node={selectedNode}
          onAction={(action) => { if (selectedNode) effectBrowser.mutate(selectedNode.id, action); }}
          onBack={effectBrowser.backToStack}
          onReveal={() => effectBrowser.changeQuery('')}
          onUndo={effectBrowser.undoEffect}
          total={listedCount}
          undoLabel={effectBrowser.undo.offerLabel}
        />
        {selectedNode ? (
          <>
            {/* A duplicated layer retains effect IDs; the key keeps numeric drafts with their exact owner. */}
            <div
              aria-label={adjustmentListEditorLabel(effectName(selectedNode))}
              className="focus-ring border-b border-border px-3 py-2"
              data-effect-editor={selectedNode.id}
              onKeyDown={(event) => {
                // Escape on a parameterised adjustment or filter that was just added and never touched
                // cancels it like a dialog's Cancel: the node and its History step both go.
                if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing
                  || !isCancelableOnEscape(selectedNode.type)) return;
                const owner = useEditorStore.getState();
                if (untouchedTopEffectId(owner.document, selectedNode.type) !== selectedNode.id
                  || !owner.discardJustAddedEffect(activeLayer.id, selectedNode.id)) return;
                event.preventDefault();
                event.stopPropagation();
                // The editor that held focus has gone; Add is where the next choice starts.
                window.requestAnimationFrame(() => effectSectionRef.current
                  ?.querySelector<HTMLElement>('[data-inspector-effects-header] [aria-haspopup="dialog"]')?.focus());
              }}
              role="region"
              tabIndex={-1}
            >
              {selectedNode.disabledReason ? (
                <div className="rounded bg-warn-surface px-3 py-3 text-[12px] text-primary">
                  {unavailableAdjustmentHelp(selectedNode)}
                </div>
              ) : <EffectColorReviewLauncher
                active={active} admit={effectBrowser.admit} stack={effectBrowser.reviewStack}
                documentId={document?.id ?? null} layerId={activeLayer.id} nodeId={selectedNode.id}
                key={JSON.stringify(['effect', document?.id, activeLayer.id, selectedNode.id])}
                previewConflict={() => Boolean(previewingLookPresetIdRef.current || pendingLookPresetIdRef.current)}
                sectionRef={effectSectionRef}>
                {(openColorReview) => <LiveNodeEditor
                  active={active}
                  admit={effectBrowser.admit}
                  histogram={histogram}
                  key={JSON.stringify(['controls', document?.id, activeLayer.id, selectedNode.id])}
                  layerId={activeLayer.id}
                  lutAssets={document?.lutAssets}
                  node={selectedNode}
                  setEffectOpacity={setEffectOpacity}
                  setEffectParam={setEffectParam}
                  openColorReview={openColorReview}
                />}
              </EffectColorReviewLauncher>}
            </div>
          </>
        ) : null}
        {/*
          * The Solo button's own tooltip and accessible name already carry both facts per state,
          * so this line is a standing two-line paragraph at panel width for a control that is
          * usually idle. It stays in the accessibility tree at all times — it is the button's
          * `aria-describedby` target — but it only takes space while Solo is on, which is the
          * moment "Esc to undo" is an actual escape route.
          */}
        <p
          className={effectSoloActive
            ? 'border-b border-border bg-panel px-3 py-1.5 text-[11px] leading-4 text-accent-hover'
            : 'sr-only'}
          id={EFFECT_SOLO_HELP_ID}
        >
          {ADJUSTMENT_LIST_COPY.soloHelp}
        </p>
        {listedCount > 0 ? <EffectStackSearch
          activeAnnouncement={effectBrowser.activeAnnouncement}
          inputRef={effectBrowser.searchRef}
          matching={effectBrowser.rows.length}
          onChange={effectBrowser.changeQuery}
          onKeyDown={effectBrowser.onSearchKeyDown}
          total={listedCount}
          value={effectBrowser.query}
        /> : null}
        {listedCount === 0 ? null : (
          <div className="relative isolate space-y-0.5 py-1" ref={effectListRef}>
            <ListMotion of={effectListRef} order={effectBrowser.rows.map(({ node }) => node.id)} />
            {effectBrowser.rows.length === 0 ? <p className="px-3 py-4 text-[12px] text-secondary">{ADJUSTMENT_LIST_COPY.noMatches}</p> : null}
            {effectBrowser.rows.map(({ node, known, label, meta }) => (
              <EffectRow
                atDefaults={!known || node.type === '3d-lut' || effectAtDefaults(node, document!)}
                active={selectedNode?.id === node.id}
                browsing={effectBrowser.activeResultId === node.id && effectBrowser.browsing}
                dragging={effectDrag.sourceId === node.id}
                dropIndicator={effectDrag.destination?.nodeId === node.id ? effectDrag.destination.position : null}
                index={order.indexOf(node)}
                key={node.id}
                known={known}
                label={label}
                layerId={activeLayer?.id ?? ''}
                meta={meta}
                node={node}
                onDragEnd={effectDrag.end}
                onDragLeave={(event) => effectDrag.leave(event, node.id)}
                onDragOver={(event) => effectDrag.over(event, node.id)}
                onDragStart={(event) => effectDrag.start(event, node.id)}
                onDrop={(event) => effectDrag.drop(event, node.id)}
                onSelect={() => effectBrowser.select(node.id)}
                onDelete={() => effectBrowser.mutate(node.id, 'delete', true)}
                onReset={() => effectBrowser.mutate(node.id, 'reset', true)}
                onToggle={() => effectBrowser.mutate(node.id, 'toggle')}
                reorderDisabled={effectBrowser.filtering}
                soloing={effectSoloActive && effectSoloTarget?.nodeId === node.id}
                total={listedCount}
              />
            ))}
          </div>
        )}
        {listedCount === 0 && !designLayer ? <QuickLightButtons onAdd={quickAdd} /> : null}
        <InspectorInlineDisclosure
          id="looks"
          onOpenChange={(open) => {
            if (!open) {
              stopLookPresetPreview();
            }

            setInspectorDisclosureOpen('looks', open);
          }}
          open={inspectorDisclosures.looks}
          summary={totalLookPresetCount.toString() + ' looks'}
          title="Looks"
        >
          <div className="bg-panel px-3 py-2">
          <div className="flex items-center gap-2">
            <SearchInput
              className="h-7 min-w-0 flex-1"
              clearLabel="Clear look preset search"
              countLabel={lookPresetSearch.trim() ? visibleLookPresetCount.toString() + '/' + totalLookPresetCount.toString() : undefined}
              countTooltip={visibleLookPresetCount.toString() + ' of ' + totalLookPresetCount.toString() + ' looks'}
              inputRef={lookPresetSearchInputRef}
              label="Search look presets"
              onChange={setLookPresetSearch}
              onClear={() => setLookPresetSearch('')}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || !orderedLooks.length) return;
                // Enter only reaches the first match, already showing on the photo; a second Enter applies it.
                if (event.key !== 'ArrowDown' && event.key !== 'Enter') return;
                event.preventDefault();
                focusLook(orderedLooks[0]);
              }}
              placeholder="Search looks…"
              value={lookPresetSearch}
            />
            <TooltipIconButton
              className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              disabled={saveLookMeta.disabled}
              label={saveLookMeta.ariaLabel}
              onClick={saveLook.open}
              side="bottom"
              size="sm"
              tooltip={saveLookMeta.tooltip}
            >
              <SaveLook aria-hidden="true" className="h-4 w-4" />
            </TooltipIconButton>
            <LooksMenuLauncher active={active} canAddToLayer={canAddToLayer} canSaveCurrent={!saveLookMeta.disabled}
              documentId={document?.id ?? null} layerId={activeLayer.id} onOpenSaveLook={saveLook.open}
              onSavedLook={applyCreatedLook} previewLookPreset={previewLookPreset} stopLookPresetPreview={stopLookPresetPreview} />
          </div>
          <LookStrengthRow
            disabled={!canAddToLayer}
            onApply={() => { if (previewingLookPresetRef.current && !wornLook) pressLook(previewingLookPresetRef.current); }}
            onCancel={cancelLookPreview}
            onChange={changeLookStrength}
            onCommit={commitLookStrength}
            look={wornLook && { label: wornLook.preset.label, open: lookOpen, onToggle: () => { const first = toggleLookEffects(); if (first) effectBrowser.select(first); } }}
            onLeave={leaveLookStrength}
            percent={lookStrengthPercent}
          />
          <p className="sr-only" id={LOOK_PRESET_AUDITION_HELP_ID}>
            Arrow keys preview each look · Enter puts it on or takes it off · Esc restores the photo
          </p>
          <div aria-atomic="true" aria-live="polite" className="sr-only">{lookPresetAnnouncement}</div>
          <div className="mt-1.5 grid gap-1.5">
            {canAddToLayer ? null : <p className="text-[11px] leading-4 text-secondary">{LOOK_LIST_COPY.notOnGroups}</p>}
            {lookPresetEmptyState ? (
              <div className="flex min-h-6 min-w-0 flex-1 items-center gap-1.5 rounded bg-inset px-2 py-1 text-[11px] text-muted">
                <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1 leading-4">{lookPresetEmptyState.body}</span>
                <button
                  className="btn btn-ghost focus-ring mo-press h-5 shrink-0 rounded px-1.5 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                  onClick={() => clearSearchInto(lookPresetSearchInputRef, () => setLookPresetSearch(''))}
                  type="button"
                >
                  {lookPresetEmptyState.actionLabel}
                </button>
              </div>
            ) : null}
            {lookGroups.map((group) => (
              <div aria-label={LOOK_GROUP_LABEL[group.id]} data-look-group={group.id} key={group.id} role="group">
                {lookGroups.length > 1 || group.id !== 'built-in'
                  ? <p aria-hidden="true" className="pb-1 text-[11px] text-secondary">{LOOK_GROUP_LABEL[group.id]}</p> : null}
                <div className={LOOK_GRID_CLASS}>{group.presets.map(renderLookCell)}</div>
              </div>
            ))}
          </div>
          </div>
        </InspectorInlineDisclosure>

      </div>

      <InspectorDisclosure
        id="position"
        onOpenChange={(open) => setInspectorDisclosureOpen('position', open)}
        open={inspectorDisclosures.position}
        summary={selectedLayerCount > 1 ? countNoun(selectedLayerCount, 'layer') : activeLayer.type !== 'raster' ? '' :
          Math.round(position.x).toString()
          + ', '
          + Math.round(position.y).toString()
          + ' · '
          + Math.round(layerContentSize(activeLayer).w).toString()
          + '×'
          + Math.round(layerContentSize(activeLayer).h).toString()
        }
        title={activeLayer.text ? textPlacementCopy.canvasPosition : 'Position & transform'}
      >
        <LayerPositionSection
          handoffOpen={inspectorDisclosures['layer-handoff']}
          hasSelection={hasSelection}
          layer={activeLayer}
          onHandoffOpenChange={(open) => setInspectorDisclosureOpen('layer-handoff', open)}
        />
      </InspectorDisclosure>

      {sourceDetails}

      {/* Recovery follows the controls so starting a drag cannot move its track under the pointer. */}
      {foldsTextRest ? null : <EffectDraftRecovery />}

      <InspectorDisclosure
        id="histogram"
        onOpenChange={(open) => setInspectorDisclosureOpen('histogram', open)}
        open={inspectorDisclosures.histogram}
        summary={histogramUnavailable?.summary ?? ''}
        title={HISTOGRAM_COPY.title}
      >
        {histogramUnavailable ? (
          <p
            className="m-2 rounded bg-control-fill px-2.5 py-2 text-[11px] leading-4 text-secondary"
            role="status"
          >
            {histogramUnavailable.message}
          </p>
        ) : <HistogramStrip histogram={histogram} />}
      </InspectorDisclosure>

      <InspectorDisclosure
        id="blend-if"
        onOpenChange={(open) => setInspectorDisclosureOpen('blend-if', open)}
        open={inspectorDisclosures['blend-if']}
        summary={blendIfSummary(activeLayer.blendIf)}
        title="Blend If"
      >
        <BlendIfWidget active={active} documentId={document?.id ?? null} layer={activeLayer}
          previewConflict={() => Boolean(previewingLookPresetIdRef.current || pendingLookPresetIdRef.current)} />
      </InspectorDisclosure>

      {active && activeLayer.type === 'raster' && activeLayer.visible && !activeLayer.locked && !activeLayer.clipToBelow ? (
        <div data-inspector-contact-shadow="true">
          <button
            className="focus-ring mo-press inline-flex min-h-7 w-full items-center gap-1.5 rounded px-3 text-left text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
            onClick={() => void actions?.addContactShadow()}
            type="button"
          >
            <ContactShadow aria-hidden="true" className="-ml-0.5 h-4 w-4 shrink-0" />
            {CONTACT_SHADOW_COPY.menu}
          </button>
        </div>
      ) : null}

      {designLayer ? null : layerStyles}
      {layoutFramesLead ? null : layoutFrames}
      </InspectorMoreFold>
      {/* A draft to recover is never put away with the rest. */}
      {foldsTextRest ? <EffectDraftRecovery /> : null}
      <SaveLookWorkspace review={saveLook.review} onNameChange={saveLook.changeName} onToggle={saveLook.toggle}
        onSave={saveAndShowLook} onRefresh={saveLook.refresh} onClose={saveLook.close} onShowSavedLook={() => saveLook.show(showSavedLook)} />
      <ConfirmDialog
        key={deletePresetId ?? 'closed-look-delete'}
        body={deleteLookText(presetPendingDelete?.label)}
        confirmLabel={SAVE_LOOK_COPY.deleteAction}
        onConfirm={confirmDeletePreset}
        onOpenChange={(open) => {
          if (!open) {
            setDeletePresetId(current => current === deletePresetId ? null : current);
          }
        }}
        open={deletePresetId !== null}
        returnFocusFallback={() => lookPresetSearchInputRef.current}
        title={SAVE_LOOK_COPY.deleteTitle}
      />
    </div>
  );
}

// ── 3. Geometry and layout frames ────────────────────────────────────────────

function cropDisabledReason(document: Document | null, layer: Layer, target: LayerAlignTarget, hasSelection: boolean): string | null {
  return pixelLayerFitDisabledReason(layer, 'canvas', hasSelection, 'crop')
    ?? (document ? croppedLayerRefusal(layer, layerAlignTargetBounds(document, target), target)?.reason : null)
    ?? pixelLayerFitDisabledReason(layer, target, hasSelection, 'crop');
}

/** Reset would change nothing: the same test `resetLayerTransform` applies before it commits. */
function layerTransformAtRest(layer: Layer): boolean {
  const source = layerSourceSize(layer);
  return layer.quad === undefined && layer.offset.x === 0 && layer.offset.y === 0 && Math.abs(layer.rotation) < 1e-6
    && layer.size.w === source.w && layer.size.h === source.h;
}

function LayerPositionSection({
  handoffOpen,
  hasSelection,
  layer,
  onHandoffOpenChange,
}: {
  handoffOpen: boolean;
  hasSelection: boolean;
  layer: Layer;
  onHandoffOpenChange: (open: boolean) => void;
}) {
  const actions = useCanvasActions();
  const { runEdit: runInspectorEdit } = inlineTextDraftAdmission(actions);
  const alignLayer = useEditorStore((state) => state.alignLayer);
  const snapLayerToAnchor = useEditorStore((state) => state.snapLayerToAnchor);
  const centerLayer = useEditorStore((state) => state.centerLayer);
  const resetLayerTransform = useEditorStore((state) => state.resetLayerTransform);
  const flipLayer = useEditorStore((state) => state.flipLayer);
  const fitLayerToBounds = useEditorStore((state) => state.fitLayerToBounds);
  const fillLayerToBounds = useEditorStore((state) => state.fillLayerToBounds);
  const cropLayerToBounds = useEditorStore((state) => state.cropLayerToBounds);
  const rotateLayerByDegrees = useEditorStore((state) => state.rotateLayerByDegrees);
  const setLayerPosition = useEditorStore((state) => state.setLayerPosition);
  const [handoffFormat, setHandoffFormat] = useState<LayerClipboardFormat>('css');
  const [nudgeStep, setNudgeStep] = useState<1 | 10>(1);
  const selectedLayerIds = useEditorStore((state) => state.selectedLayerIds);
  const setDocument = useEditorStore((state) => layer.type === 'group' || state.selectedLayerIds.length > 1 ? state.document : null);
  // The store refuses these for a layer inside a locked group, so the buttons say so instead of doing nothing.
  const groupLocked = useEditorStore((state) => !layer.locked && state.document !== null && layerHasLockedAncestry(state.document, layer));
  const groupReason = groupLocked ? transformGeometryCopy.groupLockedReason : null;
  const canvasDisabledReason = layerPositionDisabledReason(layer, 'canvas', hasSelection) ?? groupReason;
  const selectionDisabledReason = layerPositionDisabledReason(layer, 'selection', hasSelection) ?? groupReason;
  const fitCanvasDisabledReason = pixelLayerFitDisabledReason(layer, 'canvas', hasSelection) ?? groupReason;
  const fitSelectionDisabledReason = pixelLayerFitDisabledReason(layer, 'selection', hasSelection) ?? groupReason;
  const fillCanvasDisabledReason = pixelLayerFitDisabledReason(layer, 'canvas', hasSelection, 'fill') ?? groupReason;
  const fillSelectionDisabledReason = pixelLayerFitDisabledReason(layer, 'selection', hasSelection, 'fill') ?? groupReason;
  const cropCanvasDisabledReason = useEditorStore((state) => cropDisabledReason(state.document, layer, 'canvas', hasSelection));
  const cropSelectionDisabledReason = useEditorStore((state) => cropDisabledReason(state.document, layer, 'selection', hasSelection));
  const canvasDisabled = Boolean(canvasDisabledReason);
  const atRest = layerTransformAtRest(layer);
  const cssClassName = layerCssClassName(layer.name);
  const handoffPayload = layerClipboardPayload(handoffFormat, layer);
  const handoffFormatLabel = LAYER_HANDOFF_FORMAT_OPTIONS.find((option) => option.value === handoffFormat)?.label ?? 'CSS';
  const copyLayerHandoff = async () => {
    try {
      await copyTextToClipboard(handoffPayload.text);
      actions?.showToast(handoffPayload.successMessage, 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, handoffPayload.errorMessage), 'error');
    }
  };
  const nudgeLayer = (axis: 'x' | 'y', delta: number) => {
    runInspectorEdit(() => setLayerPosition(layer.id, axis, layerContentPosition(layer)[axis] + delta));
  };
  // One "Relative to" choice drives Fit, Fill, Crop, Center, Anchor and Align. It lives here only: the buttons call
  // the same store actions the canvas and selection twins called, so one press is still one History command.
  const [placeTarget, setPlaceTarget] = useState<LayerAlignTarget>('canvas');
  const target: LayerAlignTarget = placeTarget === 'selection' && hasSelection ? 'selection' : 'canvas';
  const onSelection = target === 'selection';
  const targetWord = onSelection ? 'selection' : 'canvas';
  const placeFitReason = onSelection ? fitSelectionDisabledReason : fitCanvasDisabledReason;
  const placeFillReason = onSelection ? fillSelectionDisabledReason : fillCanvasDisabledReason;
  const placeCropReason = onSelection ? cropSelectionDisabledReason : cropCanvasDisabledReason;
  const placeReason = onSelection ? selectionDisabledReason : canvasDisabledReason;
  const placeButton = (
    text: string,
    label: string,
    tooltip: string,
    disabledReason: string | null,
    run: () => void,
  ) => (
    <TooltipButton
      className="focus-ring inline-flex h-7 min-h-7 min-w-0 items-center justify-center rounded bg-control-fill px-1 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
      disabled={Boolean(disabledReason)}
      label={label}
      onClick={() => runInspectorEdit(run)}
      tooltip={disabledReason ?? tooltip}
    >
      {text}
    </TooltipButton>
  );
  const alignButton = (kind: LayerAlignKind, word: string, icon: ReactNode) => (
    <TextActionButton
      disabled={Boolean(placeReason)}
      icon={icon}
      label={onSelection ? 'Align layer to selection ' + word : 'Align layer ' + word}
      onClick={() => runInspectorEdit(() => alignLayer(layer.id, kind, target))}
      tooltip={placeReason ?? (onSelection ? 'Align layer to selection ' + word : 'Align layer ' + word)}
    />
  );

  // A group, or several selected layers, move, size, turn and flip as one, as they do on the canvas.
  const set = layerSetTarget(setDocument, layer.id, selectedLayerIds);
  if (set) return <div className="p-3"><LayerSetTransformFields key={layer.id} target={set} /></div>;

  if (layer.type !== 'raster') {
    return <p className="px-3 pb-3 pt-1 text-[11px] leading-4 text-secondary">{transformGeometryCopy.noTransform}</p>;
  }

  return (
    <div className="space-y-2 p-3">
      <LayerTransformFields key={layer.id} layer={layer} showPosition />
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
        <ToggleGroup
          coarse="floor"
          items={[
            { label: '1', value: '1', tooltip: 'Nudge by 1 px' },
            { label: '10', value: '10', tooltip: 'Nudge by 10 px' },
          ]}
          label="Layer nudge step"
          onValueChange={(value) => setNudgeStep(value === '10' ? 10 : 1)}
          value={nudgeStep.toString()}
        />
        <div className="grid grid-cols-4 gap-1">
          <TextActionButton
            disabled={canvasDisabled}
            icon={<ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />}
            label={'Nudge layer left ' + nudgeStep.toString() + ' px'}
            onClick={() => nudgeLayer('x', -nudgeStep)}
            tooltip={canvasDisabledReason ?? 'Nudge layer left ' + nudgeStep.toString() + ' px'}
          />
          <TextActionButton
            disabled={canvasDisabled}
            icon={<ArrowUp aria-hidden="true" className="h-3.5 w-3.5" />}
            label={'Nudge layer up ' + nudgeStep.toString() + ' px'}
            onClick={() => nudgeLayer('y', -nudgeStep)}
            tooltip={canvasDisabledReason ?? 'Nudge layer up ' + nudgeStep.toString() + ' px'}
          />
          <TextActionButton
            disabled={canvasDisabled}
            icon={<ArrowDown aria-hidden="true" className="h-3.5 w-3.5" />}
            label={'Nudge layer down ' + nudgeStep.toString() + ' px'}
            onClick={() => nudgeLayer('y', nudgeStep)}
            tooltip={canvasDisabledReason ?? 'Nudge layer down ' + nudgeStep.toString() + ' px'}
          />
          <TextActionButton
            disabled={canvasDisabled}
            icon={<ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />}
            label={'Nudge layer right ' + nudgeStep.toString() + ' px'}
            onClick={() => nudgeLayer('x', nudgeStep)}
            tooltip={canvasDisabledReason ?? 'Nudge layer right ' + nudgeStep.toString() + ' px'}
          />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-1">
        <TooltipButton
          className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={canvasDisabled}
          label="Rotate layer left 90 degrees"
          onClick={() => runInspectorEdit(() => rotateLayerByDegrees(layer.id, -90))}
          tooltip={canvasDisabledReason ?? 'Rotate layer left 90 degrees'}
        >
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
          −90°
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={canvasDisabled || atRest}
          label="Reset layer transform"
          onClick={() => runInspectorEdit(() => resetLayerTransform(layer.id))}
          tooltip={canvasDisabledReason ?? (atRest ? transformGeometryCopy.resetAllDone : transformGeometryCopy.resetAll)}
        >
          Reset
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={canvasDisabled}
          label="Rotate layer right 90 degrees"
          onClick={() => runInspectorEdit(() => rotateLayerByDegrees(layer.id, 90))}
          tooltip={canvasDisabledReason ?? 'Rotate layer right 90 degrees'}
        >
          <RotateCw aria-hidden="true" className="h-3.5 w-3.5" />
          +90°
        </TooltipButton>
      </div>
      <div className="grid grid-cols-2 gap-1">
        <TooltipButton
          className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={canvasDisabled}
          label="Flip layer horizontal"
          onClick={() => runInspectorEdit(() => flipLayer(layer.id, 'horizontal'))}
          tooltip={canvasDisabledReason ?? 'Flip layer horizontal'}
        >
          <FlipHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
          Flip H
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={canvasDisabled}
          label="Flip layer vertical"
          onClick={() => runInspectorEdit(() => flipLayer(layer.id, 'vertical'))}
          tooltip={canvasDisabledReason ?? 'Flip layer vertical'}
        >
          <FlipVertical aria-hidden="true" className="h-3.5 w-3.5" />
          Flip V
        </TooltipButton>
      </div>
      <div className="[&>div]:w-full">
        <ToggleGroup
          coarse="floor"
          items={[
            { label: 'Canvas', value: 'canvas' },
            { label: 'Selection', value: 'selection', disabled: !hasSelection, disabledReason: hasSelection ? undefined : 'Make a selection first' },
          ]}
          label="Relative to"
          onValueChange={(value) => setPlaceTarget(value === 'selection' ? 'selection' : 'canvas')}
          value={target}
        />
      </div>
      <div className="grid grid-cols-4 gap-1">
        {placeButton(
          'Fit',
          'Fit layer to ' + targetWord,
          onSelection ? 'Fit pixel layer inside the selection' : 'Fit pixel layer inside the canvas',
          placeFitReason,
          () => (onSelection ? fitLayerToBounds(layer.id, 'selection') : fitLayerToBounds(layer.id)),
        )}
        {placeButton(
          'Fill',
          'Fill layer to ' + targetWord,
          onSelection ? 'Fill selection by cropping this pixel layer' : 'Fill canvas by cropping this pixel layer',
          placeFillReason,
          () => (onSelection ? fillLayerToBounds(layer.id, 'selection') : fillLayerToBounds(layer.id)),
        )}
        {placeButton(
          'Crop',
          'Crop layer to ' + targetWord,
          onSelection ? 'Trim this pixel layer to the selection bounds' : 'Trim this pixel layer to the canvas bounds',
          placeCropReason,
          () => (onSelection ? cropLayerToBounds(layer.id, 'selection') : cropLayerToBounds(layer.id)),
        )}
        {placeButton(
          'Center',
          'Center layer in ' + targetWord,
          'Center layer in ' + targetWord,
          placeReason,
          () => centerLayer(layer.id, target),
        )}
      </div>
      <div className="min-w-0 rounded bg-inset p-1.5">
        <div className="mb-1 truncate text-[11px] font-semibold uppercase tracking-wide text-muted">Anchor</div>
        <div className="grid grid-cols-3 gap-1">
          {LAYER_ANCHOR_OPTIONS.map((option) => {
            const label = 'Snap layer to ' + (onSelection ? 'selection ' : 'canvas ') + option.label.toLowerCase();

            return (
              <TextActionButton
                disabled={Boolean(placeReason)}
                icon={<LayerAnchorGlyph anchor={option.anchor} />}
                key={target + '-' + option.anchor}
                label={label}
                onClick={() => runInspectorEdit(() => snapLayerToAnchor(layer.id, option.anchor, target))}
                tooltip={placeReason ?? label}
              />
            );
          })}
        </div>
      </div>
      <div className="grid grid-cols-6 gap-1">
        {alignButton('left', 'left', <AlignStartVertical aria-hidden="true" className="h-3.5 w-3.5" />)}
        {alignButton('horizontal-center', 'horizontal center', <AlignCenterVertical aria-hidden="true" className="h-3.5 w-3.5" />)}
        {alignButton('right', 'right', <AlignEndVertical aria-hidden="true" className="h-3.5 w-3.5" />)}
        {alignButton('top', 'top', <AlignStartHorizontal aria-hidden="true" className="h-3.5 w-3.5" />)}
        {alignButton('vertical-center', 'vertical center', <AlignCenterHorizontal aria-hidden="true" className="h-3.5 w-3.5" />)}
        {alignButton('bottom', 'bottom', <AlignEndHorizontal aria-hidden="true" className="h-3.5 w-3.5" />)}
      </div>
      <InspectorInlineDisclosure
        id="layer-handoff"
        onOpenChange={onHandoffOpenChange}
        open={handoffOpen}
        summary={handoffFormatLabel + ' · .' + cssClassName}
        title="Developer handoff"
      >
        <div className="px-3 pb-3">
          <div className="mb-1.5 grid grid-cols-[minmax(0,1fr)_104px_auto] items-center gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Position snippet</div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-secondary">.{cssClassName}</div>
            </div>
            <Select
              label="Layer handoff format"
              onChange={(value) => setHandoffFormat(value as LayerClipboardFormat)}
              options={LAYER_HANDOFF_FORMAT_OPTIONS}
              value={handoffFormat}
            />
            <TooltipIconButton className="-ml-1" label={'Copy ' + handoffFormatLabel} onClick={() => void copyLayerHandoff()} side="bottom" size="sm" tooltip={'Copy ' + handoffFormatLabel}>
              <CopyAsCode aria-hidden="true" className="h-4 w-4" />
            </TooltipIconButton>
          </div>
          <pre
            aria-label="Layer position handoff preview"
            className="max-h-28 overflow-auto whitespace-pre-wrap break-words rounded bg-inset p-2 font-mono text-[11px] leading-4 text-secondary"
            role="group"
          >
            {handoffPayload.text}
          </pre>
        </div>
      </InspectorInlineDisclosure>
    </div>
  );
}

const LAYOUT_FRAME_GHOST_CLASS = 'btn btn-ghost focus-ring mo-press h-6 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary';

const LAYOUT_FRAME_DEFAULTS = { columns: 12, gutter: 24, margin: 64 };

/** One settled entry is one History step; the raw number input it replaces wrote one per keystroke. */
function LayoutFrameNumber({ label, max, min, onCommit, resetTo, unit, value }: {
  label: string; max: number; min: number; onCommit: (value: number) => void; resetTo: number; unit?: string; value: number;
}) {
  const [clampNotice, setClampNotice] = useState<string | null>(null);
  // A narrow frame may not hold the usual figure, so its default is the nearest one it can.
  const initial = Math.min(max, Math.max(min, resetTo));
  const commit = (next: number) => { setClampNotice(null); if (next !== value) onCommit(next); };
  return (
    <div className="[&>label]:justify-between">
      <DraftNumberInput
        aria-label={label}
        label={label}
        labelReset={{ edited: value !== initial, help: transformGeometryCopy.resetHelp, onReset: () => commit(initial) }}
        max={max}
        min={min}
        onClamp={(typed, committed) => setClampNotice(clampNoticeText(label, typed, committed, unit))}
        onCommit={commit}
        step={1}
        unit={unit}
        value={value}
        flush
        variant="inline"
      />
      <ClampNotice text={clampNotice} />
    </div>
  );
}

function LayoutFramesSection({ document, onChange }: { document: Document; onChange: (frames: Document['layoutFrames']) => void }) {
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null);
  const frame = document.layoutFrames.find((candidate) => candidate.id === selectedFrameId) ?? document.layoutFrames[0] ?? null;
  const installFrame = () => {
    const { margin } = LAYOUT_FRAME_DEFAULTS;
    const next = { id: createId('layout'), name: document.layoutFrames.length === 0 ? 'Primary digital layout' : 'Digital layout ' + (document.layoutFrames.length + 1).toString(), x: 0, y: 0, width: document.width, height: document.height, columns: LAYOUT_FRAME_DEFAULTS.columns, gutter: LAYOUT_FRAME_DEFAULTS.gutter, margin: { top: margin, right: margin, bottom: margin, left: margin }, safeArea: { top: 96, right: 96, bottom: 96, left: 96 }, visible: true };
    setSelectedFrameId(next.id); onChange([...document.layoutFrames, next]);
  };
  const update = (patch: Partial<NonNullable<typeof frame>>) => frame && onChange(document.layoutFrames.map((candidate) => candidate.id === frame.id ? { ...candidate, ...patch } : candidate));
  return (
    <div className="border-t border-border px-3 py-0.5" data-layout-frame-controls>
      <div className="flex min-h-7 items-center gap-2">
        <span className="shrink-0 text-[12px] font-semibold text-primary">Digital layout</span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-secondary" title={frame?.name}>{frame ? frame.name : 'None'}</span>
        <div className="-mr-1.5 flex shrink-0 gap-0.5">
          {frame ? <button className={LAYOUT_FRAME_GHOST_CLASS + ' h-7'} onClick={() => onChange(document.layoutFrames.filter((candidate) => candidate.id !== frame.id))} type="button">Remove</button> : null}
          <TooltipIconButton label="Add layout frame" onClick={installFrame} side="left" size="sm" tooltip="Add layout frame">
            <Plus aria-hidden="true" className="h-4 w-4" />
          </TooltipIconButton>
        </div>
      </div>
      {document.layoutFrames.length > 1 ? <div className="mt-1 flex flex-wrap gap-1" aria-label="Layout frames" role="group">{document.layoutFrames.map((candidate) => <button aria-pressed={candidate.id === frame?.id} className={LAYOUT_FRAME_GHOST_CLASS + ' max-w-full truncate aria-pressed:bg-accent-surface-strong aria-pressed:text-primary'} key={candidate.id} onClick={() => setSelectedFrameId(candidate.id)} title={candidate.name} type="button">{candidate.name}</button>)}</div> : null}
      {frame ? <div className="mt-1 space-y-0.5" key={frame.id}>
        <LayoutFrameNumber label="Columns" max={24} min={1} onCommit={(typed) => { const columns = Math.round(typed); if (columns !== frame.columns) update({ columns }); }} resetTo={LAYOUT_FRAME_DEFAULTS.columns} value={frame.columns} />
        <LayoutFrameNumber label="Gutter" max={maxLayoutGutter(frame.columns, Math.max(1, frame.width - frame.margin.left - frame.margin.right))} min={0} onCommit={(gutter) => update({ gutter })} resetTo={LAYOUT_FRAME_DEFAULTS.gutter} unit="px" value={frame.gutter} />
        <LayoutFrameNumber label="Margin" max={Math.floor(frame.width / 2)} min={0} onCommit={(next) => update({ margin: { top: next, right: next, bottom: next, left: next } })} resetTo={LAYOUT_FRAME_DEFAULTS.margin} unit="px" value={frame.margin.left} />
      </div> : null}
      {frame ? <p className="mt-1.5 pb-1.5 text-[11px] leading-4 text-secondary">Canvas guides show its margins, safe area, and columns. This never crops or moves artwork.</p> : null}
    </div>
  );
}

// ── 4. Text editing and shared controls ──────────────────────────────────────

function TextEditorSection({
  active,
  layer,
  onTextHandoffOpenChange,
  onTextStylesOpenChange,
  restSeat,
  textHandoffOpen,
  textStylesOpen,
}: {
  active: boolean;
  layer: Layer;
  onTextHandoffOpenChange: (open: boolean) => void;
  onTextStylesOpenChange: (open: boolean) => void;
  /** Where the less used settings are drawn instead: inside the panel's More fold (null until it stands). */
  restSeat?: HTMLElement | null;
  textHandoffOpen: boolean;
  textStylesOpen: boolean;
}) {
  const actions = useCanvasActions();
  const applyTextStylePreset = useEditorStore((state) => state.applyTextStylePreset);
  const centerTextLayer = useEditorStore((state) => state.centerTextLayer);
  const customTextStylePresets = useEditorStore((state) => state.customTextStylePresets);
  const fitTextLayerToBounds = useEditorStore((state) => state.fitTextLayerToBounds);
  const fitTextLayerToWidth = useEditorStore((state) => state.fitTextLayerToWidth);
  const rasterizeTextLayer = useEditorStore((state) => state.rasterizeTextLayer);
  const setTextContent = useEditorStore((state) => state.setTextContent);
  const commitTextSplices = useEditorStore((state) => state.commitTextSplices);
  const currentDocument = useEditorStore((state) => state.document);
  const textLayerToSelection = useEditorStore((state) => state.textLayerToSelection);
  const [contentDraft, setContentDraft] = useState<{
    baseContent: string;
    baseRevision: number;
    document: Document;
    layerId: string;
    retainAfterRefusal: boolean;
    session: TextDraftSession;
  } | null>(null);
  const contentCancelledRef = useRef(false);
  const contentComposingRef = useRef(false);
  const contentBlurPendingRef = useRef(false);
  const contentDraftRef = useRef<typeof contentDraft>(null);
  const contentTextAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const contentId = useId();
  const formatCancelRef = useRef<HTMLButtonElement>(null);
  const { canvasDraftIsOpen, admitEdit: admitInspectorEdit, runEdit: runInspectorEdit } = inlineTextDraftAdmission(actions);
  const textContentIsSettled = () => !canvasDraftIsOpen() && !contentComposingRef.current && !contentBlurPendingRef.current
    && !contentDraftRef.current?.retainAfterRefusal && (contentDraftRef.current?.session.current.spliceCount ?? 0) === 0;
  const selectedTextFormatting = useSelectedTextFormatting({
    active, documentId: currentDocument?.id ?? null, layerId: layer.id, textarea: contentTextAreaRef,
    settled: textContentIsSettled,
  });
  const SelectedTextFormatEditor = selectedTextFormatting.review?.Editor;
  const typeStyle = useInspectorTextStyle({ actions, layer, runEdit: runInspectorEdit, settled: textContentIsSettled, textarea: contentTextAreaRef });
  const [letterClamp, setLetterClamp] = useState<(HeldClampNotice & { layerId: string }) | null>(null);
  const [handoffFormat, setHandoffFormat] = useState<TextLayerClipboardFormat>('html-css');
  const [textColorDraft, setTextColorDraft] = useState<{ layerId: string; color: string } | null>(null);
  const [textStyleSearch, setTextStyleSearch] = useState('');
  const textStyleSearchInputRef = useRef<HTMLInputElement | null>(null);
  const textSectionRef = useRef<HTMLDivElement>(null);
  const admitTextPreset = () => {
    if (contentComposingRef.current || contentBlurPendingRef.current || contentDraftRef.current?.retainAfterRefusal
      || (contentDraftRef.current?.session.current.spliceCount ?? 0) > 0) return false;
    if (!admitStylePreset(textSectionRef.current)) return false;
    return !contentComposingRef.current && !contentBlurPendingRef.current && !contentDraftRef.current?.retainAfterRefusal
      && (contentDraftRef.current?.session.current.spliceCount ?? 0) === 0;
  };
  const textPreset = useTextStylePresetWorkflow(active, currentDocument?.id ?? null, layer.id, admitTextPreset);
  useLayoutEffect(() => {
    const request = textPreset.consumeReveal();
    if (textStylesOpen && textStyleSearch === '') focusStylePresetResult(textSectionRef.current, request, 'data-type-preset-id');
  });
  // A confirmed save closes onto the new preset, as Save Look does; a refused one stays open and says why.
  const saveAndShowType = () => { textPreset.save(); textPreset.show(showSavedType); };
  const showSavedType = (id: string) => {
    if (!useEditorStore.getState().customTextStylePresets.some(preset => preset.id === id)) return false;
    setTextStyleSearch(''); onTextStylesOpenChange(true); return true;
  };
  const filteredBuiltInTextStylePresets = useMemo(() => filterTextStylePresets(TEXT_STYLE_PRESETS, textStyleSearch), [textStyleSearch]);
  const filteredCustomTextStylePresets = useMemo(
    () => filterTextStylePresets(customTextStylePresets, textStyleSearch),
    [customTextStylePresets, textStyleSearch],
  );
  const shownTextStyleIds = useMemo(() => new Set([...filteredBuiltInTextStylePresets, ...filteredCustomTextStylePresets].map((preset) => preset.id)),
    [filteredBuiltInTextStylePresets, filteredCustomTextStylePresets]);
  const placeholderWords = useEditorStore((state) => state.toolOptions.textContent);
  const maxBoxWidth = useEditorStore(({ document }) => (document ? textBoxRoomV1(layer, document).w : 1));
  const maxBoxHeight = useEditorStore(({ document }) => (document ? textBoxRoomV1(layer, document).h : 1));
  const inlineScope = useInlineTextScope();
  const inlineDraftText = useInlineTextStyle();
  const canvasDraftIsThis = inlineScope?.layerId === layer.id;
  const readable = canvasDraftIsThis ? inlineScope?.readable ?? null : readableTextOf(layer.styles);
  const readableText = useReadableText({ actions, draft: canvasDraftIsThis, layerId: layer.id, readable, runEdit: runInspectorEdit, text: canvasDraftIsThis ? inlineDraftText ?? layer.text : layer.text });
  const visibleTextStylePresetCount = filteredBuiltInTextStylePresets.length + filteredCustomTextStylePresets.length;
  const totalTextStylePresetCount = countTextStylePresets(customTextStylePresets);
  const textStylePresetEmptyState = visibleTextStylePresetCount === 0 ? textStylePresetSearchEmptyState(textStyleSearch) : null;
  // Drop any pending content draft when its layer or document changes so a new
  // selection never inherits the previous session's unflushed textarea edit.
  useEffect(() => {
    const draft = contentDraftRef.current;
    const sameDocument = draft?.document.id === currentDocument?.id;
    const sameLayer = draft?.layerId === layer.id;
    if (
      draft
      && sameDocument
      && sameLayer
      && draft.document !== currentDocument
      && draft.session.current.spliceCount > 0
    ) {
      const retained = { ...draft, retainAfterRefusal: true };
      contentDraftRef.current = retained;
      setContentDraft(retained);
      return;
    }
    if (!sameDocument || !sameLayer || !draft?.retainAfterRefusal) {
      setContentDraft(null);
      contentDraftRef.current = null;
    }
    contentCancelledRef.current = false;
  }, [currentDocument, layer.id]);
  useEffect(() => { setTextColorDraft(null); }, [currentDocument?.id, layer.id]);
  useEffect(() => { contentDraftRef.current = contentDraft; }, [contentDraft]);
  const text = layer.text;

  const update = (partial: Partial<NonNullable<Layer['text']>>) => runInspectorEdit(() => setTextContent(layer.id, partial));
  const commitContentDraft = () => {
    if (contentCancelledRef.current) {
      contentCancelledRef.current = false;
      contentBlurPendingRef.current = false;
      contentDraftRef.current = null;
      setContentDraft(null);
      return;
    }

    const draft = contentDraftRef.current;
    if (!draft) return;
    if (draft.session.current.spliceCount > 0 && !admitInspectorEdit()) {
      const retained = { ...draft, retainAfterRefusal: true };
      contentDraftRef.current = retained;
      setContentDraft(retained);
      return;
    }
    const status = commitTextSplices(layer.id, {
      baseContent: draft.baseContent,
      baseRevision: draft.baseRevision,
      documentId: draft.document.id,
      expectedDocument: draft.document,
      finalContent: draft.session.current.currentText.content,
      splices: draft.session.splices.slice(0, draft.session.current.spliceCount),
    });
    if (status === 'committed' || status === 'unchanged') {
      contentDraftRef.current = null;
      setContentDraft(null);
    }
    else {
      const retained = { ...draft, retainAfterRefusal: true };
      contentDraftRef.current = retained;
      setContentDraft(retained);
      actions?.showToast(textCommitRefusalMessage(status), 'error');
    }
  };
  const inputSplices = useTextInputSplices({
    onCompositionChange: (change: TextInputCompositionChange) => {
      contentComposingRef.current = change.phase === 'start';
      if (change.phase === 'start') {
        const current = contentDraftRef.current;
        if (current) {
          const session = beginTextDraftComposition(setTextDraftSelection(current.session, change.selection));
          const next = { ...current, session };
          contentDraftRef.current = next;
          setContentDraft(next);
        }
      }
      if (change.phase === 'end') {
        const current = contentDraftRef.current;
        if (current) {
          const session = finishTextDraftComposition(setTextDraftSelection(current.session, change.selection));
          const next = { ...current, session };
          contentDraftRef.current = next;
          setContentDraft(next);
        }
      }
      if (change.phase === 'end' && contentBlurPendingRef.current) {
        contentBlurPendingRef.current = false;
        queueMicrotask(commitContentDraft);
      }
    },
    onMutation: (mutation: TextInputMutation) => {
      const current = contentDraftRef.current;
      if (!current) {
        return { ok: false as const, reason: 'unrepresentable-input' as const, restoreValue: text?.content ?? '' };
      }
      const applied = applyTextDraftMutation(current.session, mutation);
      if (!applied.ok) {
        return { ok: false as const, reason: 'unrepresentable-input' as const, restoreSelection: current.session.current.selection, restoreValue: current.session.current.currentText.content };
      }
      const next = { ...current, session: applied.session };
      contentDraftRef.current = next;
      setContentDraft(next);
      return { ok: true as const };
    },
    onHistoryIntent: (intent) => {
      const current = contentDraftRef.current;
      if (!current) return;
      const node = contentTextAreaRef.current;
      const selection = node
        ? { direction: node.selectionDirection ?? 'none', end: node.selectionEnd ?? 0, start: node.selectionStart ?? 0 } as const
        : current.session.current.selection;
      const draftAtSelection = setTextDraftSelection(current.session, selection);
      const session = intent === 'undo' ? undoTextDraft(draftAtSelection) : redoTextDraft(draftAtSelection);
      if (session === current.session) return;
      const next = { ...current, session };
      contentDraftRef.current = next;
      setContentDraft(next);
      queueMicrotask(() => {
        const selection = session.current.selection;
        contentTextAreaRef.current?.setSelectionRange(selection.start, selection.end, selection.direction);
      });
    },
    onRejected: (rejection: TextInputRejected) => {
      if (admitInspectorEdit()) actions?.showToast(textInputRefusalMessage(rejection.reason), 'error');
    },
    value: contentDraft?.session.current.currentText.content ?? text?.content ?? '',
  });

  const metricEntry = useTextMetricEntry({
    active, documentId: currentDocument?.id ?? null, layerId: layer.id,
    settled: textContentIsSettled,
  });

  if (!text) {
    return null;
  }

  const textSourceSize = layerSourceSize(layer);
  // X and Y count on the photo, also a little outside it; words with a mask are placed within their layer.
  const placedOnPhoto = currentDocument !== null && pointTextGrowthEligibleV1(layer);
  const maxTextX = Math.max(0, (placedOnPhoto ? currentDocument.width : textSourceSize.w) - 1);
  const maxTextY = Math.max(0, (placedOnPhoto ? currentDocument.height : textSourceSize.h) - 1);
  const locked = currentDocument ? layerHasLockedAncestry(currentDocument, layer) : layer.locked;
  // Null while the text has one style and nothing in it is selected: the layer's own fields then edit it.
  const letters = typeStyle.summary;
  const shownColor = textColorDraft?.layerId === layer.id ? textColorDraft.color : letters?.color ?? typeStyle.text?.color ?? text.color;
  const colorIsMixed = letters?.color === null && textColorDraft?.layerId !== layer.id;
  const bold = letters ? letters.bold ?? 'mixed' : text.bold;
  const italic = letters ? letters.italic ?? 'mixed' : text.italic;
  const boldMeta = textStyleToggleMeta('bold', bold === true);
  const italicMeta = textStyleToggleMeta('italic', italic === true);
  const wholeTextTooltip = (tooltip: string) => typeStyle.partial ? SELECTED_TEXT_FORMAT_COPY.wholeTextOnly(tooltip) : tooltip;
  const letterNumber = (field: 'fontSize' | 'letterSpacing' | 'fontWeight', label: string, caption: string, glyph: MetricGlyphName, min: number, max: number, step: number) => (
    // Keyed by layer: a figure left half typed never lands on the text selected next.
    <InspectorMetricCell disabled={locked} glyph={glyph} key={layer.id + ':' + field}>
      <DraftNumberInput
        aria-label={label}
        className="!text-primary"
        disabled={locked}
        label={caption}
        max={max}
        min={min}
        mixed={letters?.[field] === null}
        onClamp={(typed, committed) => setLetterClamp({ ...heldClampNotice(label, typed, committed), layerId: layer.id })}
        onCommit={(value) => { setLetterClamp(null); typeStyle.apply({ [field]: value }); }}
        step={step}
        value={Math.round((letters?.[field] ?? typeStyle.text?.[field] ?? (typeStyle.text?.bold ? 700 : 400)) * 10) / 10}
        variant="inline"
      />
    </InspectorMetricCell>
  );
  const underlineMeta = textStyleToggleMeta('underline', text.underline ?? false);
  const strikethroughMeta = textStyleToggleMeta('strikethrough', text.strikethrough ?? false);
  const canEditOnCanvas = active && !locked && !!actions?.editActiveTextOnCanvas
    && !!currentDocument && layerHasVisibleAncestry(currentDocument, layer) && !layerHasLockedAncestry(currentDocument, layer);
  const handoffPayload = textLayerClipboardPayload(handoffFormat, text, layer.name, layer.size.w, layer.size.h);
  const handoffDetail = textLayerHandoffDetail(handoffFormat, layer.name);
  const copyTextFormat = async (format: TextLayerClipboardFormat) => {
    const payload = textLayerClipboardPayload(format, text, layer.name, layer.size.w, layer.size.h);
    try {
      await copyTextToClipboard(payload.text);
      actions?.showToast(payload.successMessage, 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, payload.errorMessage), 'error');
    }
  };

  const restFolded = restSeat !== undefined;
  const fineMetrics = <>
    {letters ? letterNumber('fontWeight', 'Weight', 'Weight', 'weight', 1, 1000, 1) : <TextMetricField
      disabled={locked} entry={metricEntry} field="fontWeight" glyph="weight" label="Weight"
      max={1000} min={1} step={1} value={Math.round(text.fontWeight ?? (text.bold ? 700 : 400))}
    />}
    <TextMetricField
      caption="Line" disabled={locked} entry={metricEntry} field="lineHeight" glyph="line" label="Line height"
      max={3} min={0.5} step={0.05} value={Math.round(text.lineHeight * 100) / 100}
    />
    {letters ? letterNumber('letterSpacing', 'Letter spacing', 'Spacing', 'spacing', -20, 80, 0.5) : <TextMetricField
      caption="Spacing" disabled={locked} entry={metricEntry} field="letterSpacing" glyph="spacing" label="Letter spacing"
      max={80} min={-20} step={0.5} value={Math.round(text.letterSpacing * 10) / 10}
    />}
  </>;
  const colorRow = (
    <div className="flex h-7 min-w-0 items-center gap-2 rounded bg-control-fill px-1.5 transition-colors duration-150 ease-pro hover:bg-control-fill-hover">
      <PickerSwatch
        disabled={locked}
        disabledReason={textPlacementCopy.unlockToStyle}
        hideLabel
        label="Text color"
        onChange={(color) => setTextColorDraft({ layerId: layer.id, color })}
        mixed={colorIsMixed}
        onClose={(color) => { setTextColorDraft(null); if (letters) typeStyle.apply({ color }); else update({ color }); }}
        onOpenChange={(open) => { if (!open) setTextColorDraft(null); }}
        value={shownColor}
      />
      <span className="numeric min-w-0 truncate text-[12px] uppercase text-secondary">{colorIsMixed ? '—' : shownColor.replace('#', '')}</span>
    </div>
  );
  const fineSettings = <>
    <AdjustmentDisclosure id="text-more" title={INSPECTOR_TEXT_COPY.moreType}>
      <div className="flex items-center gap-1 text-[11px] text-secondary">{INSPECTOR_TEXT_COPY.letters}<InfoMark text={INSPECTOR_TEXT_COPY.variableHelp} /></div>
      <div className="grid grid-cols-2 gap-1.5">
        <TextMetricField disabled={locked} entry={metricEntry} field="fontStretch" label="Width %"
          max={200} min={50} step={1} value={Math.round(text.fontStretch ?? 100)} />
        <TextMetricField disabled={locked} entry={metricEntry} field="baselineShift" label="Baseline"
          max={MAX_TEXT_BASELINE_SHIFT_PX} min={-MAX_TEXT_BASELINE_SHIFT_PX} step={1} value={Math.round(text.baselineShift ?? 0)} />
      </div>
      <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2">
        <span className="text-[11px] text-secondary">Caps</span>
        <Select
          disabled={locked}
          disabledTooltip={textPlacementCopy.unlockToStyle}
          label="Letter case"
          onChange={(value) => update({ caps: value as NonNullable<NonNullable<Layer['text']>['caps']> })}
          options={[
            { value: 'none', label: 'As typed' },
            { value: 'all', label: 'All caps' },
            { value: 'small', label: 'Small caps' },
          ]}
          value={text.caps ?? 'none'}
        />
      </div>
      <div className="flex items-center gap-1 pt-1 text-[11px] text-secondary">{INSPECTOR_TEXT_COPY.paragraph}<InfoMark text={INSPECTOR_TEXT_COPY.paragraphHelp} /></div>
      <div className="grid grid-cols-2 gap-1.5">
        <TextMetricField caption="Before" disabled={locked} entry={metricEntry} field="spaceBefore" label="Space before"
          max={MAX_TEXT_PARAGRAPH_METRIC_PX} min={0} step={1} value={Math.round(text.spaceBefore ?? 0)} />
        <TextMetricField caption="After" disabled={locked} entry={metricEntry} field="spaceAfter" label="Space after"
          max={MAX_TEXT_PARAGRAPH_METRIC_PX} min={0} step={1} value={Math.round(text.spaceAfter ?? 0)} />
        <TextMetricField disabled={locked} entry={metricEntry} field="firstLineIndent" label="Indent"
          max={MAX_TEXT_PARAGRAPH_METRIC_PX} min={-MAX_TEXT_PARAGRAPH_METRIC_PX} step={1} value={Math.round(text.firstLineIndent ?? 0)} />
      </div>
    </AdjustmentDisclosure>
    <AdjustmentDisclosure id="text-box" title={INSPECTOR_TEXT_COPY.box}
      summary={text.boxWidth || text.boxHeight
        ? Math.round(text.boxWidth ?? textSourceSize.w).toString() + ' × ' + Math.round(text.boxHeight ?? textSourceSize.h).toString()
        : INSPECTOR_TEXT_COPY.noBox}>
      <div className="grid grid-cols-2 gap-1.5">
        <TextMetricField caption="X" disabled={locked} entry={metricEntry} field="x" label={textPlacementCopy.boxX}
          max={maxTextX} min={placedOnPhoto ? -maxTextX : 0} step={1} value={Math.round(textMetricValue(layer, 'x'))} />
        <TextMetricField caption="Y" disabled={locked} entry={metricEntry} field="y" label={textPlacementCopy.boxY}
          max={maxTextY} min={placedOnPhoto ? -maxTextY : 0} step={1} value={Math.round(textMetricValue(layer, 'y'))} />
        <TextMetricField caption="Width" disabled={locked} entry={metricEntry} field="boxWidth" label="Box width"
          max={maxBoxWidth} min={1} step={1} value={Math.round(text.boxWidth ?? textSourceSize.w)} />
        <TextMetricField caption="Height" disabled={locked} entry={metricEntry} field="boxHeight" label="Box height"
          max={maxBoxHeight} min={1} step={1} value={Math.round(text.boxHeight ?? textSourceSize.h)} />
      </div>
      <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2">
        <span className="text-[11px] text-secondary">Overflow</span>
        <Select
          disabled={locked}
          disabledTooltip={textPlacementCopy.unlockToStyle}
          label="Text box overflow"
          onChange={(value) => update({ overflow: value as NonNullable<Layer['text']>['overflow'], ...(text.boxWidth === undefined ? { boxWidth: textSourceSize.w } : {}), ...(text.boxHeight === undefined ? { boxHeight: textSourceSize.h } : {}) })}
          options={[
            { value: 'visible', label: 'Visible' },
            { value: 'clip', label: 'Clip' },
            { value: 'auto-fit', label: 'Auto-fit' },
          ]}
          tooltip="Box width wraps words. Auto-fit reduces the rendered size to keep lines inside the box."
          value={text.overflow ?? 'visible'}
        />
      </div>
      {(text.boxWidth || text.boxHeight) ? <button className={BUTTON_CHIP_GHOST + ' -ml-2'} disabled={locked} onClick={() => update({ boxWidth: undefined, boxHeight: undefined, overflow: 'visible' })} type="button">Remove Text Box</button> : null}
    </AdjustmentDisclosure>
    <div className="flex items-center gap-0.5 border-t border-border pt-2" data-inspector-text-quick-actions="true">
      <div aria-label="Place text" className="-ml-1.5 flex" role="group">
        <TooltipIconButton disabled={locked} label="Center text in canvas" onClick={() => runInspectorEdit(() => centerTextLayer(layer.id))} side="bottom" tooltip={locked ? 'Unlock the text layer to center it' : 'Center text in canvas'}>
          <CenterOnCanvas aria-hidden="true" className="h-4 w-4" />
        </TooltipIconButton>
        <TooltipIconButton disabled={locked} label="Fit text to canvas" onClick={() => runInspectorEdit(() => fitTextLayerToBounds(layer.id))} side="bottom" tooltip={locked ? 'Unlock the text layer to fit it' : 'Fit text to canvas'}>
          <FitToCanvas aria-hidden="true" className="h-4 w-4" />
        </TooltipIconButton>
        <TooltipIconButton disabled={locked} label="Fit text to canvas width" onClick={() => runInspectorEdit(() => fitTextLayerToWidth(layer.id))} side="bottom" tooltip={locked ? 'Unlock the text layer to fit it' : 'Fit text to canvas width'}>
          <FitWidth aria-hidden="true" className="h-4 w-4" />
        </TooltipIconButton>
        <TooltipIconButton label="Text to selection" onClick={() => runInspectorEdit(() => textLayerToSelection(layer.id))} side="bottom" tooltip="Text to selection">
          <ToSelection aria-hidden="true" className="h-4 w-4" />
        </TooltipIconButton>
      </div>
      <TooltipButton
        className={BUTTON_CHIP_GHOST + ' ml-auto'}
        disabled={locked}
        label="Rasterize text layer"
        onClick={() => runInspectorEdit(() => rasterizeTextLayer(layer.id))}
        tooltip={locked ? 'Unlock the text layer to rasterize it' : 'Rasterizing keeps the pixels and ends editable type.'}
      >
        <Rasterize aria-hidden="true" className="h-4 w-4" />
        Rasterize
      </TooltipButton>
    </div>
  </>;
  const handoff = (
    <InspectorInlineDisclosure
      id="text-handoff"
      onOpenChange={onTextHandoffOpenChange}
      open={textHandoffOpen}
      summary={handoffDetail}
      title="Developer handoff"
    >
      <div className="px-3 pb-3">
        <div className="mb-1.5 grid grid-cols-[minmax(0,1fr)_104px_auto] items-center gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Text snippet</div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-secondary">{handoffDetail}</div>
          </div>
          <Select
            label="Text handoff format"
            onChange={(value) => setHandoffFormat(value as TextLayerClipboardFormat)}
            options={TEXT_HANDOFF_FORMAT_OPTIONS}
            value={handoffFormat}
          />
          <TooltipIconButton className="-ml-1" label={'Copy ' + (TEXT_HANDOFF_FORMAT_OPTIONS.find((option) => option.value === handoffFormat)?.label ?? 'Snippet')} onClick={() => void copyTextFormat(handoffFormat)} side="bottom" size="sm" tooltip={'Copy ' + (TEXT_HANDOFF_FORMAT_OPTIONS.find((option) => option.value === handoffFormat)?.label ?? 'Snippet')}>
            <CopyAsCode aria-hidden="true" className="h-4 w-4" />
          </TooltipIconButton>
        </div>
        <pre
          aria-label="Text handoff preview"
          className="max-h-28 overflow-auto whitespace-pre-wrap break-words rounded bg-inset p-2 font-mono text-[11px] leading-4 text-secondary"
          role="group"
        >
          {handoffPayload.text}
        </pre>
      </div>
    </InspectorInlineDisclosure>
  );

  return (
    <>
      {restSeat ? createPortal(<>
        <div className="space-y-2 border-t border-border p-3 pt-2">
          <div className="grid grid-cols-2 gap-1.5">{fineMetrics}</div>
          {fineSettings}
        </div>
      </>, restSeat) : null}
      <div ref={textSectionRef} className={restFolded ? undefined : 'border-b border-border'} data-inspector-primary="text">
      <div className="space-y-2 p-3 pt-2">
        <div className="flex items-center gap-0.5">
          <label className="min-w-0 flex-1 text-[12px] font-semibold text-primary" htmlFor={contentId}>{INSPECTOR_TEXT_COPY.content}</label>
          <button
            className={BUTTON_SECONDARY + ' mr-1 !px-2.5'}
            disabled={!canEditOnCanvas}
            onClick={() => {
              if (!canEditOnCanvas || !currentDocument) return;
              if (textContentIsSettled() && actions?.editActiveTextOnCanvas?.(currentDocument.id, layer.id)) return;
              actions?.showToast(textPlacementCopy.finishCurrentEdit, 'info');
            }}
            type="button"
          >
            <EditText aria-hidden="true" className="h-4 w-4" />
            {INSPECTOR_TEXT_COPY.editOnCanvas}
          </button>
          <Tooltip content={SELECTED_TEXT_FORMAT_COPY.hint} side="bottom">
            <button aria-disabled={locked || undefined} aria-label={SELECTED_TEXT_FORMAT_COPY.launch} className={BUTTON_ICON_SMALL}
              onPointerDown={event => event.preventDefault()}
              onClick={() => { if (!locked) selectedTextFormatting.launch(); }} type="button">
              <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
          <Tooltip content="Copy this text layer's content" side="bottom">
            <button
              aria-label="Copy text layer content"
              className={BUTTON_ICON_SMALL}
              onClick={() => void copyTextFormat('text')}
              type="button"
            >
              <Copy aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        </div>
      <textarea
        aria-label={textPlacementCopy.layerContent}
        className={TEXT_AREA_CLASS.panel + ' h-14 resize-none [@media(pointer:coarse)]:h-14 [@media(max-height:600px)]:h-10'}
        dir="auto" disabled={locked}
        id={contentId}
        readOnly={locked}
        onBlur={() => {
          if (contentComposingRef.current) contentBlurPendingRef.current = true;
          else commitContentDraft();
        }}
        onChange={() => undefined}
        onFocus={(event) => {
          if (!currentDocument || !text || locked || !admitInspectorEdit()) return;
          const retained = contentDraftRef.current;
          if (retained && retained.layerId === layer.id && retained.document.id === currentDocument.id && (retained.document === currentDocument || retained.retainAfterRefusal)) return;
          const node = event.currentTarget;
          const selection = { direction: node.selectionDirection ?? 'none', end: node.selectionEnd ?? 0, start: node.selectionStart ?? 0 } as const;
          const next = { baseContent: text.content, baseRevision: currentDocument.revision, document: currentDocument, layerId: layer.id, retainAfterRefusal: false, session: createTextDraftSession(text, selection) };
          contentDraftRef.current = next;
          setContentDraft(next);
        }}
        onSelect={typeStyle.readSelection}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            contentCancelledRef.current = true;
            event.currentTarget.blur();
          }
        }}
        ref={(node) => { inputSplices.ref(node); contentTextAreaRef.current = node; }}
        spellCheck={false}
        value={contentDraft?.session.current.currentText.content ?? typeStyle.text?.content ?? text.content}
      />
      <p aria-live="polite" className="text-[11px] text-secondary empty:sr-only" role="status">{selectedTextFormatting.notice}</p>
      {selectedTextFormatting.review ? <Dialog open title={SELECTED_TEXT_FORMAT_COPY.title}
        description={SELECTED_TEXT_FORMAT_COPY.description} initialFocusRef={formatCancelRef}
        onOpenChange={open => { if (!open) selectedTextFormatting.close(); }}>
        <p className="mt-2 break-words text-[12px] text-primary">
          {SELECTED_TEXT_FORMAT_COPY.selection(selectedTextFormatting.review.layerName, selectedTextFormatting.review.phrase)}
        </p>
        {SelectedTextFormatEditor ? <SelectedTextFormatEditor
          disabled={selectedTextFormatting.review.phase !== 'review'} onApply={selectedTextFormatting.apply}
          summary={selectedTextFormatting.review.summary} /> : null}
        <p aria-live="polite" className="mt-3 text-[12px] text-secondary" role="status">{selectedTextFormatting.review.message}</p>
        <div className="mt-3 flex justify-end">
          <button className="btn btn-quiet focus-ring mo-press min-h-8 rounded bg-button-fill px-3 py-1 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-[44px]"
            onClick={selectedTextFormatting.close} ref={formatCancelRef} type="button">
            {selectedTextFormatting.review.phase === 'loading' || selectedTextFormatting.review.phase === 'review'
              ? SELECTED_TEXT_FORMAT_COPY.cancel : SELECTED_TEXT_FORMAT_COPY.close}
          </button>
        </div>
      </Dialog> : null}
      </div>
      <div className="space-y-2 border-t border-border p-3 pt-2">
        <div className="flex min-h-6 items-center gap-2">
          <p className="shrink-0 text-[12px] font-semibold text-primary">
            {typeStyle.partial ? SELECTED_TEXT_FORMAT_COPY.selectedTitle : letters ? SELECTED_TEXT_FORMAT_COPY.wholeTitle : SELECTED_TEXT_FORMAT_COPY.defaultsTitle}
          </p>
          {typeStyle.phrase ? <span className="min-w-0 flex-1 truncate text-[11px] text-secondary"><bdi dir="auto">{SELECTED_TEXT_FORMAT_COPY.phrase(typeStyle.phrase)}</bdi></span> : null}
          {typeStyle.canStyleWholeText ? <button className={BUTTON_CHIP_GHOST + ' ml-auto shrink-0'}
            onClick={typeStyle.styleWholeText} type="button">{SELECTED_TEXT_FORMAT_COPY.styleWhole}</button> : null}
          <span className="sr-only" id={textMetricHintId(metricEntry.statusId)}>{TEXT_METRIC_ENTRY_COPY.hint}</span>
        </div>
        <FontBrowser
          disabled={locked}
          mixed={letters?.fontFamily === null}
          onChange={(fontFamily) => { if (letters) typeStyle.apply({ fontFamily }); else update({ fontFamily }); }}
          previewOnText={{ range: typeStyle.contentRange }}
          triggerClassName="w-full"
          value={letters?.fontFamily ?? typeStyle.text?.fontFamily ?? text.fontFamily}
        />
        <div className="grid grid-cols-2 gap-1.5">
          {letters ? letterNumber('fontSize', 'Size', 'Size', 'size', 6, 2000, 1) : <TextMetricField
            disabled={locked} entry={metricEntry} field="fontSize" glyph="size" label="Size"
            max={2000} min={6} step={1} value={text.fontSize}
          />}
          {restFolded ? colorRow : fineMetrics}
        </div>
        <p aria-atomic="true" aria-live="polite" className={metricEntry.snapshot.message && !textMetricMessageIsRoutine(metricEntry.snapshot.message) ? 'text-[11px] leading-4 text-secondary' : 'sr-only'}
          id={metricEntry.statusId} role="status">{metricEntry.snapshot.message}</p>
        {letters ? <ClampNotice text={letterClamp?.layerId === layer.id
          ? heldClampText(letterClamp, { Size: letters.fontSize, 'Letter spacing': letters.letterSpacing, Weight: letters.fontWeight }) : null} /> : null}
        <div aria-label="Letter style" className="flex gap-0.5 rounded bg-control-fill p-0.5" role="group">
        <TextStyleToggleButton
          active={bold}
          ariaLabel={boldMeta.ariaLabel}
          disabled={locked}
          icon={<Bold aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => { if (letters) typeStyle.apply({ bold: bold !== true }); else update({ bold: !text.bold }); }}
          tooltip={locked ? textPlacementCopy.unlockToStyle : boldMeta.tooltip}
        />
        <TextStyleToggleButton
          active={italic}
          ariaLabel={italicMeta.ariaLabel}
          disabled={locked}
          icon={<Italic aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => { if (letters) typeStyle.apply({ italic: italic !== true }); else update({ italic: !text.italic }); }}
          tooltip={locked ? textPlacementCopy.unlockToStyle : italicMeta.tooltip}
        />
        <TextStyleToggleButton
          active={text.underline ?? false}
          ariaLabel={underlineMeta.ariaLabel}
          disabled={locked}
          icon={<Underline aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => update({ underline: !(text.underline ?? false) })}
          tooltip={locked ? textPlacementCopy.unlockToStyle : wholeTextTooltip(underlineMeta.tooltip)}
        />
        <TextStyleToggleButton
          active={text.strikethrough ?? false}
          ariaLabel={strikethroughMeta.ariaLabel}
          disabled={locked}
          icon={<Strikethrough aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => update({ strikethrough: !(text.strikethrough ?? false) })}
          tooltip={locked ? textPlacementCopy.unlockToStyle : wholeTextTooltip(strikethroughMeta.tooltip)}
        />
        <TextStyleToggleButton
          active={(text.caps ?? 'none') === 'all'}
          ariaLabel={(text.caps ?? 'none') === 'all' ? 'Turn all caps off' : 'Turn all caps on'}
          disabled={locked}
          icon={<CaseUpper aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => update({ caps: (text.caps ?? 'none') === 'all' ? 'none' : 'all' })}
          tooltip={locked ? textPlacementCopy.unlockToStyle : wholeTextTooltip((text.caps ?? 'none') === 'all' ? 'Show letters as typed' : 'Show every letter as a capital; the text keeps its own case')}
        />
        </div>
        <div className={restFolded ? 'grid' : 'grid grid-cols-2 gap-1.5'}>
          <div className="grid min-w-0 [&_.control-segment]:px-0">
            <ToggleGroup
              coarse="floor"
              items={textAlignToggleItems().map((item) => ({
                ...item,
                disabled: locked,
                ...(locked ? { disabledReason: textPlacementCopy.unlockToStyle } : {}),
                icon: textAlignIcon(item.value as NonNullable<Layer['text']>['align']),
                iconOnly: true,
              }))}
              label="Text alignment"
              onValueChange={(value) => update(alignmentInPlace(text, value as NonNullable<Layer['text']>['align']))}
              value={text.align}
            />
          </div>
          {restFolded ? null : colorRow}
        </div>
        <div className="flex h-7 min-w-0 items-center gap-2">
          <Tooltip content={READABLE_TEXT_COPY.hint} side="bottom">
            <span className="shrink-0"><Switch checked={readable !== null} disabledReason={locked ? textPlacementCopy.unlockToStyle : undefined} label={READABLE_TEXT_COPY.label} onChange={readableText.toggle} /></span>
          </Tooltip>
          {readable ? <>
            <div className="min-w-0 flex-1">
              <Slider ariaLabel={READABLE_TEXT_COPY.strengthLabel} label="" disabled={locked} max={100} min={0}
                onChange={readableText.setStrength} onCommit={readableText.end} value={readable.strength} valueText={readable.strength.toString() + '%'} />
            </div>
            <span aria-hidden="true" className="numeric w-8 shrink-0 text-right text-[11px] text-secondary">{readable.strength}%</span>
          </> : null}
        </div>
        {readableText.notNeeded
          ? <p className="text-[11px] leading-4 text-secondary">{READABLE_TEXT_COPY.notNeeded}</p>
          : null}
        {text.align === 'justify' && !text.boxWidth
          ? <p className="text-[11px] leading-4 text-ask">Justify needs a text box width. Until then, lines align left.</p>
          : null}
        {restFolded ? null : fineSettings}
      </div>
      <InspectorInlineDisclosure
        id="text-styles"
        onOpenChange={onTextStylesOpenChange}
        open={textStylesOpen}
        summary={countNoun(totalTextStylePresetCount, 'style')}
        title="Type styles"
      >
        <div className="px-3 pb-3">
          <div className="mb-1.5 flex items-center gap-2">
          <SearchInput
            className="h-7 min-w-0 flex-1"
            clearLabel="Clear Type Style search"
            countLabel={visibleTextStylePresetCount.toString() + '/' + totalTextStylePresetCount.toString()}
            countTooltip={
              visibleTextStylePresetCount.toString() +
              ' of ' +
              totalTextStylePresetCount.toString() +
              ' Type ' +
              (totalTextStylePresetCount === 1 ? 'Style' : 'Styles') +
              ' visible'
            }
            inputRef={textStyleSearchInputRef}
            label="Search Type Styles"
            onChange={setTextStyleSearch}
            onClear={() => setTextStyleSearch('')}
            placeholder="Search type styles…"
            value={textStyleSearch}
          />
          <Tooltip content="Save this text layer's typography as a reusable preset" side="bottom">
            <button
              aria-label="Save Type"
              className={BUTTON_ICON + ' -mr-1.5'}
              onPointerDown={event => { if (contentComposingRef.current || contentBlurPendingRef.current || contentDraftRef.current?.retainAfterRefusal) event.preventDefault(); }}
              onClick={textPreset.open}
              type="button"
            >
              <SaveLook aria-hidden="true" className="h-4 w-4" />
            </button>
          </Tooltip>
        </div>
        <div className="space-y-1.5">
          {textStylePresetEmptyState ? (
            <div className="flex min-h-6 min-w-0 flex-1 items-center gap-1.5 rounded bg-inset px-2 py-1 text-[11px] text-muted">
              <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 leading-4">{textStylePresetEmptyState.body}</span>
              <button
                className="btn btn-ghost focus-ring mo-press h-5 shrink-0 rounded px-1.5 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                onClick={() => clearSearchInto(textStyleSearchInputRef, () => setTextStyleSearch(''))}
                type="button"
              >
                {textStylePresetEmptyState.actionLabel}
              </button>
            </div>
          ) : null}
          {textStylesOpen && currentDocument ? <Suspense fallback={null}>
            <TextStylePictures columns={2} custom={customTextStylePresets} document={currentDocument} layer={layer} onDelete={textPreset.openDelete}
              onPick={(preset, photo) => { if (actions?.wearInlineTextStyle?.(preset, photo)) return; runInspectorEdit(() => applyTextStylePreset(preset.id, undefined, photo)); }}
              shown={textStyleSearch.trim() ? shownTextStyleIds : undefined} words={placeholderWords} />
          </Suspense> : null}
          </div>
        </div>
      </InspectorInlineDisclosure>
      {restFolded ? null : handoff}
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" className="text-[12px] text-secondary">{textPreset.notice}</p>
      <TextStylePresetWorkspace review={textPreset.review} onNameChange={textPreset.changeName} onSave={saveAndShowType}
        onRefresh={textPreset.refresh} onClose={textPreset.close} onShow={() => textPreset.show(showSavedType)} />
      <ConfirmDialog key={textPreset.deletion?.visit ?? 'closed-type-delete'}
        body={deleteStylePresetText(textPreset.deletion?.label ?? '')} confirmLabel={STYLE_PRESET_COPY.delete}
        onConfirm={textPreset.confirmDelete} onOpenChange={open => { if (!open && textPreset.deletion) textPreset.closeDelete(textPreset.deletion.visit); }}
        open={textPreset.deletion !== null} title={STYLE_PRESET_COPY.deleteTypeTitle} />
    </>
  );
}

/** How many looks the grid shows across right now: it follows the dock's width. */
function lookColumns(look: HTMLElement): number | undefined {
  const grid = look.closest('[data-look-cell]')?.parentElement;
  const columns = grid ? window.getComputedStyle(grid).gridTemplateColumns.split(' ').filter((track) => track.endsWith('px')).length : 0;
  return columns || undefined;
}

function lookElement(root: HTMLElement | null, presetId: string): HTMLElement | undefined {
  return [...root?.querySelectorAll<HTMLElement>('[data-look-preset-id]') ?? []]
    .find((element) => element.dataset.lookPresetId === presetId);
}

/** A clear button that unmounts with its own click seats focus in its search field first, as SearchInput does for its ×. */
function clearSearchInto(ref: { current: HTMLInputElement | null }, clear: () => void): void {
  try { ref.current?.focus({ preventScroll: true }); } catch { /* Clearing still runs if focus is refused. */ }
  clear();
}

function TextStyleToggleButton({
  active,
  ariaLabel,
  disabled = false,
  icon,
  onClick,
  tooltip,
}: {
  /** 'mixed' when only some of the letters have it. */
  active: boolean | 'mixed';
  ariaLabel: string;
  disabled?: boolean;
  icon: ReactNode;
  onClick: () => void;
  tooltip: string;
}) {
  return (
    <Tooltip content={tooltip} side="bottom">
      <button
        aria-disabled={disabled ? 'true' : undefined}
        aria-label={ariaLabel}
        aria-pressed={active}
        className={clsx(
          'btn btn-ghost focus-ring mo-press grid h-6 flex-1 place-items-center rounded-[6px] text-[12px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11',
          active === true ? 'bg-[var(--segment-thumb)] text-primary' : 'text-secondary',
          active === 'mixed' && 'relative ' + MIXED_STYLE_MARK_CLASS,
          !disabled && active !== true && 'hover:bg-button-fill-hover hover:text-primary',
        )}
        onClick={disabled ? (event) => event.preventDefault() : onClick}
        type="button"
      >
        {icon}
      </button>
    </Tooltip>
  );
}

function textAlignIcon(align: NonNullable<Layer['text']>['align']): ReactNode {
  if (align === 'center') {
    return <AlignCenter aria-hidden="true" className="h-3.5 w-3.5" />;
  }

  if (align === 'right') {
    return <AlignRight aria-hidden="true" className="h-3.5 w-3.5" />;
  }

  if (align === 'justify') {
    return <AlignJustify aria-hidden="true" className="h-3.5 w-3.5" />;
  }

  return <AlignLeft aria-hidden="true" className="h-3.5 w-3.5" />;
}

// ── 5. Layer-style registry and stack ────────────────────────────────────────

interface StyleParamSpec {
  name: string;
  label: string;
  kind: 'color' | 'slider' | 'choice';
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ value: string; label: string }>;
  /** UI-only: the row shows and accepts `value * scale` (100 turns a stored 0..1 into a percent). */
  scale?: number;
  /** UI-only unit after the readout: '%', '°' or ' px'. */
  suffix?: string;
}

const STYLE_PARAM_SPECS: Record<LayerStyleType, StyleParamSpec[]> = {
  'drop-shadow': [
    { name: 'color', label: 'Color', kind: 'color' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01, scale: 100, suffix: '%' },
    { name: 'distance', label: 'Distance', kind: 'slider', min: 0, max: 100, step: 1, suffix: ' px' },
    { name: 'angle', label: 'Angle', kind: 'slider', min: -180, max: 180, step: 1, suffix: '°' },
    { name: 'size', label: 'Size', kind: 'slider', min: 0, max: 100, step: 1, suffix: ' px' },
  ],
  'inner-shadow': [
    { name: 'color', label: 'Color', kind: 'color' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01, scale: 100, suffix: '%' },
    { name: 'distance', label: 'Distance', kind: 'slider', min: 0, max: 100, step: 1, suffix: ' px' },
    { name: 'angle', label: 'Angle', kind: 'slider', min: -180, max: 180, step: 1, suffix: '°' },
    { name: 'size', label: 'Size', kind: 'slider', min: 0, max: 100, step: 1, suffix: ' px' },
  ],
  'outer-glow': [
    { name: 'color', label: 'Color', kind: 'color' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01, scale: 100, suffix: '%' },
    { name: 'size', label: 'Size', kind: 'slider', min: 0, max: 100, step: 1, suffix: ' px' },
  ],
  'inner-glow': [
    { name: 'color', label: 'Color', kind: 'color' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01, scale: 100, suffix: '%' },
    { name: 'size', label: 'Size', kind: 'slider', min: 0, max: 100, step: 1, suffix: ' px' },
  ],
  'bevel-emboss': [
    { name: 'highlightColor', label: 'Highlight', kind: 'color' },
    { name: 'shadowColor', label: 'Shadow', kind: 'color' },
    { name: 'angle', label: 'Angle', kind: 'slider', min: -180, max: 180, step: 1, suffix: '°' },
    { name: 'size', label: 'Size', kind: 'slider', min: 1, max: 60, step: 1, suffix: ' px' },
    { name: 'depth', label: 'Depth', kind: 'slider', min: 0, max: 3, step: 0.05 },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01, scale: 100, suffix: '%' },
  ],
  stroke: [
    { name: 'color', label: 'Color', kind: 'color' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01, scale: 100, suffix: '%' },
    { name: 'width', label: 'Width', kind: 'slider', min: 1, max: 50, step: 1, suffix: ' px' },
    {
      name: 'placement',
      label: 'Placement',
      kind: 'choice',
      options: [
        { value: 'outside', label: 'Outside' },
        { value: 'center', label: 'Center' },
        { value: 'inside', label: 'Inside' },
      ],
    },
  ],
  'color-overlay': [
    { name: 'color', label: 'Color', kind: 'color' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01, scale: 100, suffix: '%' },
  ],
  'gradient-overlay': [
    { name: 'color1', label: 'Color 1', kind: 'color' },
    { name: 'color2', label: 'Color 2', kind: 'color' },
    { name: 'angle', label: 'Angle', kind: 'slider', min: -180, max: 180, step: 1, suffix: '°' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01, scale: 100, suffix: '%' },
  ],
};

type LayerStyleParamGestureOptions = Pick<DocumentMutationOptions, 'coalesceKey' | 'undoDocument'>;

interface LayerStyleColorControlProps {
  admitEdit: () => boolean;
  accessibleLabel: string;
  param: string;
  styleId: string;
  value: string;
  onSet: (value: string, options: LayerStyleParamGestureOptions) => void;
}

/**
 * Colour swatch for a layer-style param. The in-app picker reports every tick of a drag, so
 * each pick is one gesture like the sliders above: the first tick opens it with the
 * pre-pick document, and closing the picker ends it. A tick only joins the
 * open gesture while its entry is still the top of History and the document is the one it last
 * wrote; any other edit, undo, clear or reload in between starts a new gesture from the current
 * document, so a stale pre-pick document can never become an undo target.
 */
function LayerStyleColorControl({ accessibleLabel, admitEdit, param, styleId, value, onSet }: LayerStyleColorControlProps) {
  // Ownership witness, like the effect draft's (state/effectDraft.ts): the exact document, History
  // and replacement epoch this gesture last wrote. Any foreign change to them ends the gesture.
  const gesture = useRef<{
    key: string;
    undoDocument: Document;
    owned: { document: Document | null; history: object; replacementEpoch: number } | null;
  } | null>(null);
  const pickColors = useRef<{ start: string; latest: string } | null>(null);
  const shownColor = useRef(value);
  shownColor.current = value;
  // Owner changes remount this control, so its first pick must not reuse the previous mount's :1 key.
  const [gestureInstanceId] = useState(() => createId('style-gesture'));
  const gestureId = useRef(0);

  const endGesture = useCallback(() => {
    gesture.current = null;
    pickColors.current = null;
  }, []);
  const cancelPick = () => {
    const open = gesture.current;
    endGesture();
    undoColorPick(open && { key: open.key, document: open.owned?.document ?? null });
  };
  /** A pick that ends on the color it started from is not an edit. */
  const settlePick = () => {
    const colors = pickColors.current;
    if (colors && colors.latest.toLowerCase() === colors.start.toLowerCase()) cancelPick();
    else endGesture();
  };

  const write = useCallback((next: string) => {
    if (!admitEdit()) {
      endGesture();
      return;
    }
    const state = useEditorStore.getState();
    const document = state.document;
    const topKey = state.history.undoStack[state.history.undoStack.length - 1]?.coalesceKey ?? null;

    const owned = gesture.current?.owned;
    if (gesture.current && (!owned || gesture.current.key !== topKey || owned.document !== document
      || owned.history !== state.history || owned.replacementEpoch !== state.documentReplacementEpoch)) {
      endGesture();
    }

    if (!gesture.current) {
      if (!document) {
        return;
      }

      gestureId.current += 1;
      gesture.current = {
        key: layerStyleParamCoalesceKey(styleId, param, gestureId.current) + ':' + gestureInstanceId,
        undoDocument: document,
        owned: null,
      };
    }

    const openGesture = gesture.current;
    pickColors.current = { start: pickColors.current?.start ?? shownColor.current, latest: next };
    onSet(next, { coalesceKey: openGesture.key, undoDocument: openGesture.undoDocument });
    const after = useEditorStore.getState();
    openGesture.owned = { document: after.document, history: after.history, replacementEpoch: after.documentReplacementEpoch };
  }, [admitEdit, endGesture, gestureInstanceId, onSet, param, styleId]);

  return (
    <div className="flex h-7 items-center gap-2 rounded bg-control-fill px-2">
      <PickerSwatch hideLabel label={accessibleLabel} onCancel={cancelPick} onChange={write} onOpenChange={(open) => { if (!open) settlePick(); }} value={value} />
      <span className="font-mono text-[11px] uppercase text-secondary">{value}</span>
    </div>
  );
}

function LayerStylesSection({ active, layer }: { active: boolean; layer: Layer }) {
  const actions = useCanvasActions();
  const { admitEdit, runEdit } = inlineTextDraftAdmission(actions);
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const addLayerStyle = useEditorStore((state) => state.addLayerStyle);
  const applyLayerStylePreset = useEditorStore((state) => state.swapLayerStylePreset);
  const toggleLayerStyle = useEditorStore((state) => state.toggleLayerStyle);
  const duplicateLayerStyle = useEditorStore((state) => state.duplicateLayerStyle);
  const setLayerStylesEnabled = useEditorStore((state) => state.setLayerStylesEnabled);
  const reorderLayerStyle = useEditorStore((state) => state.reorderLayerStyle);
  const setLayerStyleParam = useEditorStore((state) => state.setLayerStyleParam);
  const resetLayerStyleParams = useEditorStore((state) => state.resetLayerStyleParams);
  const deleteLayerStyle = useEditorStore((state) => state.deleteLayerStyle);
  const customLayerStylePresets = useEditorStore((state) => state.customLayerStylePresets);
  const [draggingStyleId, setDraggingStyleId] = useState<string | null>(null);
  const [styleDropIndicator, setStyleDropIndicator] = useState<{ styleId: string; position: EffectDropPosition } | null>(
    null,
  );
  const [styleAddPopoverOpen, setStyleAddPopoverOpen] = useState(false);
  const [styleSearch, setStyleSearch] = useState('');
  const [stylePresetSearch, setStylePresetSearch] = useState('');
  const styleSectionRef = useRef<HTMLDivElement>(null);
  const stylePreset = useLayerStylePresetWorkflow(active, documentId, layer.id, () => admitStylePreset(styleSectionRef.current));
  useLayoutEffect(() => {
    const request = stylePreset.consumeReveal();
    if (stylePresetSearch === '') focusStylePresetResult(styleSectionRef.current, request, 'data-fx-preset-id');
  });
  const saveAndShowFX = () => { stylePreset.save(); stylePreset.show(showSavedFX); };
  const showSavedFX = (id: string) => {
    if (!useEditorStore.getState().customLayerStylePresets.some(preset => preset.id === id)) return false;
    setStylePresetSearch(''); return true;
  };
  const [activeStyleType, setActiveStyleType] = useState<LayerStyleType | null>(null);
  const styleSearchInputRef = useRef<HTMLInputElement | null>(null);
  const stylePresetSearchInputRef = useRef<HTMLInputElement | null>(null);
  const activeStyleButtonRef = useRef<HTMLButtonElement | null>(null);
  const styles = layer.styles ?? [];
  const styleCount = styles.length;
  const styleCards = useLayerStyleCards(JSON.stringify([documentId, layer.id]), styles, styleSectionRef);
  const copiedStyleCount = useEditorStore((state) => state.layerStyleClipboard?.length ?? 0);
  const [copyNotice, setCopyNotice] = useState('');
  const saveStyleMeta = layerStylePresetSaveMeta(styleCount);
  const enabledStyleCount = styles.filter((style) => style.enabled).length;
  const layerStylesToggle = layerStyleStackToggleMeta(layer.name, styleCount, enabledStyleCount);
  const LayerStylesToggleIcon = layerStylesToggle.nextEnabled ? Shown : Hidden;
  const styleOptions = useMemo(layerStyleAddOptions, []);
  const filteredStyleOptions = useMemo(() => filterLayerStyleOptions(styleOptions, styleSearch), [styleOptions, styleSearch]);
  const firstVisibleStyle = firstLayerStyleOption(filteredStyleOptions);
  const activeVisibleStyle = filteredStyleOptions.find((option) => option.type === activeStyleType) ?? firstVisibleStyle;
  const activeVisibleStylePosition = activeVisibleStyle ? filteredStyleOptions.findIndex((option) => option.type === activeVisibleStyle.type) + 1 : 0;
  const activeVisibleStyleAnnouncement = addPickerActiveOptionAnnouncement(
    activeVisibleStyle?.label ?? null,
    activeVisibleStyle?.description ?? null,
    activeVisibleStylePosition,
    filteredStyleOptions.length,
  );
  const styleSearchActive = styleSearch.trim().length > 0;
  const styleEmptyState = filteredStyleOptions.length === 0 ? layerStyleSearchEmptyState(styleSearch) : null;
  const filteredBuiltInLayerStylePresets = useMemo(() => filterLayerStylePresets(LAYER_STYLE_PRESETS, stylePresetSearch), [stylePresetSearch]);
  const filteredCustomLayerStylePresets = useMemo(
    () => filterLayerStylePresets(customLayerStylePresets, stylePresetSearch),
    [customLayerStylePresets, stylePresetSearch],
  );
  const visibleLayerStylePresetCount = filteredBuiltInLayerStylePresets.length + filteredCustomLayerStylePresets.length;
  const totalLayerStylePresetCount = LAYER_STYLE_PRESETS.length + customLayerStylePresets.length;
  const layerStylePresetEmptyState =
    visibleLayerStylePresetCount === 0 ? layerStylePresetSearchEmptyState(stylePresetSearch) : null;
  useAddPickerFocus(styleAddPopoverOpen, filteredStyleOptions, activeStyleType, setActiveStyleType, styleSearchInputRef, activeStyleButtonRef);

  const applyPresetTile = (id: string) => {
    const before = useEditorStore.getState().document;
    runEdit(() => applyLayerStylePreset(id));
    if (useEditorStore.getState().document !== before) styleCards.holdForPreset();
  };
  const closeStyleAddPopover = () => {
    setStyleAddPopoverOpen(false);
    setActiveStyleType(null);
    setStyleSearch('');
  };
  const submitStyleOption = (type: LayerStyleType) => {
    runEdit(() => addLayerStyle(type));
    closeStyleAddPopover();
  };
  const submitActiveStyle = () => {
    if (activeVisibleStyle) {
      submitStyleOption(activeVisibleStyle.type);
    }
  };
  const moveActiveStyle = (direction: -1 | 1) => {
    setActiveStyleType((currentType) => adjacentLayerStyleOption(filteredStyleOptions, currentType, direction)?.type ?? null);
  };
  return (
    <>
      <div ref={styleSectionRef} className="space-y-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[11px] text-secondary">Presets</span>
        <div className="flex shrink-0 items-center gap-0.5 -mr-1.5">
          {copiedStyleCount > 0 ? (
            <TooltipIconButton
              className="h-7 w-7"
              label={LAYER_STYLE_EDITOR_COPY.paste(copiedStyleCount)}
              onClick={() => runEdit(() => useEditorStore.getState().pasteLayerStyles([layer.id]))}
              side="bottom"
              size="sm"
              tooltip={LAYER_STYLE_EDITOR_COPY.pasteHelp(copiedStyleCount, styleCount > 0)}
            >
              <ClipboardPaste aria-hidden="true" className="h-3.5 w-3.5" />
            </TooltipIconButton>
          ) : null}
          {styleCount > 0 ? (
            <TooltipIconButton
              className="h-7 w-7"
              label={LAYER_STYLE_EDITOR_COPY.copy(styleCount)}
              onClick={() => {
                useEditorStore.getState().copyLayerStyles(layer.id);
                setCopyNotice(LAYER_STYLE_EDITOR_COPY.copied(styleCount));
              }}
              side="bottom"
              size="sm"
              tooltip={LAYER_STYLE_EDITOR_COPY.copy(styleCount)}
            >
              <ClipboardCopy aria-hidden="true" className="h-3.5 w-3.5" />
            </TooltipIconButton>
          ) : null}
          {/* With no styles there is nothing to hide or save, so the first ones to add take the seats. */}
          {styleCount > 0 ? <>
          <TooltipIconButton
            active={layerStylesToggle.active}
            className="h-7 w-7"
            label={layerStylesToggle.ariaLabel}
            onClick={() => runEdit(() => setLayerStylesEnabled(layer.id, layerStylesToggle.nextEnabled))}
            side="bottom"
            size="sm"
            tooltip={layerStylesToggle.tooltip}
          >
            <LayerStylesToggleIcon aria-hidden="true" className="h-4 w-4" />
          </TooltipIconButton>
          <TooltipIconButton disabled={saveStyleMeta.disabled} label={saveStyleMeta.ariaLabel} onClick={stylePreset.open} side="bottom" size="sm" tooltip={saveStyleMeta.tooltip}>
            <SaveLook aria-hidden="true" className="h-4 w-4" />
          </TooltipIconButton>
          </> : EMPTY_LAYER_STYLE_QUICK_STARTS.map((option) => {
            const Glyph = QUICK_STYLE_GLYPHS[option.type] ?? Plus;
            return (
              <TooltipIconButton key={option.type} label={'Add ' + option.label} onClick={() => runEdit(() => addLayerStyle(option.type))} side="bottom" size="sm" tooltip={'Add ' + option.label}>
                <Glyph aria-hidden="true" className="h-4 w-4" />
              </TooltipIconButton>
            );
          })}
          <AddPopover
            contentClassName="z-dialog w-[278px] rounded-floating border border-hairline bg-panel-raised p-2 text-[12px] text-primary shadow-floating"
            iconClassName="h-4 w-4"
            iconOnly
            label="Add layer style"
            open={styleAddPopoverOpen}
            onOpenChange={(open) => {
              if (open) setStyleAddPopoverOpen(true);
              else closeStyleAddPopover();
            }}
            triggerClassName={BUTTON_ICON}
          >
                <div className="mb-2 flex h-7 items-center gap-2 rounded bg-control-fill px-2">
                  <input
                    aria-label="Search layer styles"
                    aria-describedby={LAYER_STYLE_PICKER_ACTIVE_OPTION_ID}
                    className="focus-ring h-5 min-w-0 flex-1 rounded bg-transparent px-1 text-[12px] text-primary placeholder:text-muted"
                    onChange={(event) => setStyleSearch(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;

                      if (event.key === 'ArrowDown') {
                        event.preventDefault();
                        moveActiveStyle(1);
                        return;
                      }

                      if (event.key === 'ArrowUp') {
                        event.preventDefault();
                        moveActiveStyle(-1);
                        return;
                      }

                      if (event.key === 'Enter' && activeVisibleStyle) {
                        event.preventDefault();
                        submitActiveStyle();
                      }
                    }}
                    placeholder="Search layer styles…"
                    ref={styleSearchInputRef}
                    value={styleSearch}
                  />
                  <span className="numeric shrink-0 text-[11px] text-muted">
                    {filteredStyleOptions.length}/{styleOptions.length}
                  </span>
                  {styleSearchActive ? (
                    <Tooltip content="Clear layer style search" side="bottom">
                      <button
                        aria-label="Clear layer style search"
                        className={BUTTON_ICON_MINI}
                        onClick={() => clearSearchInto(styleSearchInputRef, () => setStyleSearch(''))}
                        type="button"
                      >
                        <X aria-hidden="true" className="h-3 w-3" />
                      </button>
                    </Tooltip>
                  ) : null}
                </div>
                <p aria-live="polite" className="sr-only" id={LAYER_STYLE_PICKER_ACTIVE_OPTION_ID} role="status">
                  {activeVisibleStyleAnnouncement}
                </p>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-add-picker-results="layer-styles">
                <div className="space-y-1 pb-2 pr-1">
                  {styleEmptyState ? (
                    <DockPanelEmpty
                      action={(
                        <button
                          className="btn btn-quiet focus-ring mo-press min-h-8 rounded bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                          onClick={() => clearSearchInto(styleSearchInputRef, () => setStyleSearch(''))}
                          type="button"
                        >
                          {styleEmptyState.actionLabel}
                        </button>
                      )}
                      body={styleEmptyState.body}
                      spot="searchMiss"
                      title={styleEmptyState.title}
                    />
                  ) : null}
                  {filteredStyleOptions.map((option) => {
                    const active = option.type === activeStyleType;

                    return (
                      <Popover.Close asChild key={option.type}>
                        <button
                          aria-current={active ? 'true' : undefined}
                          aria-label={'Add ' + option.label + ' layer style. ' + option.description}
                          className={clsx(
                            'focus-ring block min-h-[54px] w-full rounded px-2 py-1.5 text-left transition-colors duration-150 ease-pro',
                            active ? 'bg-active text-primary' : 'text-secondary hover:bg-hover hover:text-primary',
                          )}
                          onClick={() => submitStyleOption(option.type)}
                          onMouseEnter={() => setActiveStyleType(option.type)}
                          ref={active ? activeStyleButtonRef : undefined}
                          type="button"
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-[12px] font-medium">{option.label}</span>
                            <span className="shrink-0 rounded bg-control-fill px-1.5 py-0.5 text-[11px] uppercase tracking-normal text-muted">
                              {option.category}
                            </span>
                          </span>
                          <span className="mt-0.5 block text-[11px] leading-4 text-muted">{option.description}</span>
                        </button>
                      </Popover.Close>
                    );
                  })}
                </div>
                </div>
          </AddPopover>
        </div>
      </div>

        {/* The built-in presets are all in view; a search earns its row once saved ones join them. */}
      {customLayerStylePresets.length > 0 || stylePresetSearch ? <SearchInput
        className="h-7"
        clearLabel="Clear layer styles preset search"
        countLabel={visibleLayerStylePresetCount.toString() + '/' + totalLayerStylePresetCount.toString()}
        countTooltip={
          visibleLayerStylePresetCount.toString() +
          ' of ' +
          totalLayerStylePresetCount.toString() +
          ' layer styles ' +
          (totalLayerStylePresetCount === 1 ? 'preset' : 'presets') +
          ' visible'
        }
        inputRef={stylePresetSearchInputRef}
        label="Search layer style presets"
        onChange={setStylePresetSearch}
        onClear={() => setStylePresetSearch('')}
        placeholder="Search style presets…"
        value={stylePresetSearch}
      /> : null}
      <LayerStylePresetTiles builtIn={filteredBuiltInLayerStylePresets} custom={filteredCustomLayerStylePresets}
        onApply={applyPresetTile} onDelete={stylePreset.openDelete} />

      {layerStylePresetEmptyState ? (
          <div className="flex min-h-6 min-w-0 flex-1 items-center gap-1.5 rounded bg-inset px-2 py-1 text-[11px] text-muted">
            <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1 leading-4">{layerStylePresetEmptyState.body}</span>
            <button
              className="btn btn-ghost focus-ring mo-press h-5 shrink-0 rounded px-1.5 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
              onClick={() => clearSearchInto(stylePresetSearchInputRef, () => setStylePresetSearch(''))}
              type="button"
            >
              {layerStylePresetEmptyState.actionLabel}
            </button>
          </div>
        ) : null}

      {styles.map((style, index) => {
          const styleLabel = LAYER_STYLE_LABELS[style.type];
          const sameTypeStyles = styles.filter((candidate) => candidate.type === style.type);
          const sameTypePosition = sameTypeStyles.findIndex((candidate) => candidate.id === style.id) + 1;
          const styleIdentity = sameTypeStyles.length > 1 ? styleLabel + ' ' + sameTypePosition.toString() : styleLabel;
          const toggleStyleLabel = (style.enabled ? 'Hide ' : 'Show ') + styleIdentity;
          const duplicateStyleLabel = 'Duplicate ' + styleIdentity;
          const deleteStyleLabel = 'Delete ' + styleIdentity;
          const moveStyleUpLabel = 'Move ' + styleIdentity + ' up';
          const moveStyleDownLabel = 'Move ' + styleIdentity + ' down';
          const resetStyleLabel = 'Reset ' + styleIdentity + ' to defaults';
          const styleDefaults = layerStyleDefaultParams(style.type);
          const styleAtDefault =
            Object.keys(style.params).length === Object.keys(styleDefaults).length &&
            Object.keys(styleDefaults).every((key) => style.params[key] === styleDefaults[key]);
          const styleIds = styles.map((candidate) => candidate.id);
          const moveStyleUp = stackMoveTarget(styleIds, index, 'up');
          const moveStyleDown = stackMoveTarget(styleIds, index, 'down');
          const cardOpen = styleCards.isOpen(style.id);
          const CardChevron = cardOpen ? ChevronDown : ChevronRight;

          return (
            <section
              aria-label={styleIdentity + ' layer style'}
              className={clsx(
                'relative rounded bg-inset p-2 transition-opacity duration-150 ease-pro',
                draggingStyleId === style.id && 'opacity-50',
              )}
              data-layer-style-card={style.id}
              key={style.id}
              onDragOver={(event) => {
                event.preventDefault();
                setStyleDropIndicator({ styleId: style.id, position: effectRowDropPosition(event) });
              }}
              onDrop={(event) => {
                event.preventDefault();
                const sourceStyleId = event.dataTransfer.getData('application/x-gimpshop-layer-style') || draggingStyleId;
                const position =
                  styleDropIndicator?.styleId === style.id ? styleDropIndicator.position : effectRowDropPosition(event);

                if (sourceStyleId) {
                  runEdit(() => reorderLayerStyle(layer.id, sourceStyleId, style.id, position));
                }

                setDraggingStyleId(null);
                setStyleDropIndicator(null);
              }}
            >
              {styleDropIndicator?.styleId === style.id ? (
                <span
                  className={clsx(
                    'pointer-events-none absolute left-1 right-1 h-px bg-accent',
                    styleDropIndicator.position === 'above' ? 'top-0' : 'bottom-0',
                  )}
                />
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1">
                  <Tooltip content={'Drag ' + styleIdentity} side="top">
                    <button
                      aria-label={'Drag ' + styleIdentity}
                      className="focus-ring grid h-5 w-5 shrink-0 cursor-grab place-items-center rounded text-muted active:cursor-grabbing"
                      draggable
                      onDragEnd={() => {
                        setDraggingStyleId(null);
                        setStyleDropIndicator(null);
                      }}
                      onDragStart={(event) => {
                        setDraggingStyleId(style.id);
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('application/x-gimpshop-layer-style', style.id);
                      }}
                      type="button"
                    >
                      <GripVertical aria-hidden="true" className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                  <button
                    aria-expanded={cardOpen}
                    aria-label={LAYER_STYLE_EDITOR_COPY.settings(styleIdentity)}
                    className="focus-ring flex min-w-0 flex-1 items-center gap-1 rounded text-left"
                    onClick={() => styleCards.toggle(style.id)}
                    type="button"
                  >
                    <CardChevron aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />
                    <span className={clsx('min-w-0', !style.enabled && 'opacity-dim')}>
                      <span className="block truncate text-[12px] font-medium text-primary" title={styleIdentity}>{styleIdentity}</span>
                      <span className="block truncate text-[11px] text-muted" title={layerStyleMetaText(style)}>{layerStyleMetaText(style)}</span>
                    </span>
                  </button>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Tooltip content={toggleStyleLabel} side="left">
                    <button
                      aria-label={toggleStyleLabel}
                      className={BUTTON_ICON_MINI}
                      onClick={() => runEdit(() => toggleLayerStyle(style.id))}
                      type="button"
                    >
                      {style.enabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                  </Tooltip>
                  <Tooltip content={deleteStyleLabel} side="left">
                    <button
                      aria-label={deleteStyleLabel}
                      className="btn btn-hit btn-ghost focus-ring mo-press grid h-5 w-5 place-items-center rounded text-secondary hover:text-danger [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 transition-colors duration-150 ease-pro hover:bg-button-fill"
                      onClick={() => runEdit(() => deleteLayerStyle(style.id))}
                      type="button"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                </div>
              </div>
              {cardOpen ? <>
              <div className="mt-1.5 space-y-1.5">
                {STYLE_PARAM_SPECS[style.type].map((spec) => {
                  const value = style.params[spec.name];
                  const resetParam = () => {
                    const initial = styleDefaults[spec.name];
                    if (initial !== undefined) runEdit(() => setLayerStyleParam(style.id, spec.name, initial));
                  };

                  if (spec.kind === 'color') {
                    const hex = typeof value === 'string' ? value : '#000000';
                    return (
                      <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2" key={spec.name}>
                        <LayerStyleParamName accessibleLabel={styleIdentity + ' ' + spec.label} defaultValue={styleDefaults[spec.name]} label={spec.label} onReset={resetParam} value={value} />
                        <LayerStyleColorControl
                          accessibleLabel={styleIdentity + ' ' + spec.label}
                          admitEdit={admitEdit}
                          key={JSON.stringify([documentId, layer.id, style.id, spec.name])}
                          onSet={(next, options) => setLayerStyleParam(style.id, spec.name, next, options)}
                          param={spec.name}
                          styleId={style.id}
                          value={hex}
                        />
                      </div>
                    );
                  }

                  if (spec.kind === 'choice') {
                    return (
                      <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2" key={spec.name}>
                        <LayerStyleParamName accessibleLabel={styleIdentity + ' ' + spec.label} defaultValue={styleDefaults[spec.name]} label={spec.label} onReset={resetParam} value={value} />
                        <Select label={styleIdentity + ' ' + spec.label} onChange={(next) => runEdit(() => setLayerStyleParam(style.id, spec.name, next))} options={spec.options ?? []} value={typeof value === 'string' ? value : ''} />
                      </div>
                    );
                  }

                  const numeric = typeof value === 'number' ? value : 0;
                  const numericDefault = typeof styleDefaults[spec.name] === 'number' ? (styleDefaults[spec.name] as number) : undefined;
                  return (
                    <div key={JSON.stringify([documentId, layer.id, style.id, spec.name])}>
                        <LayerStyleSliderControl
                          accessibleLabel={styleIdentity + ' ' + spec.label}
                          admitEdit={admitEdit}
                          defaultValue={numericDefault}
                          onSet={(next) => setLayerStyleParam(style.id, spec.name, next)}
                          spec={spec}
                          styleId={style.id}
                          // The renderer turns shadows and the bevel's light clockwise on screen, and the gradient the other way.
                          turns={spec.name !== 'angle' ? undefined : style.type === 'gradient-overlay' ? 'counterclockwise' : 'clockwise'}
                          value={numeric}
                        />
                    </div>
                  );
                })}
              </div>
              <div className="mt-1.5 flex items-center justify-end gap-1">
                  <Tooltip content={moveStyleUpLabel} side="left">
                    <button
                      aria-label={moveStyleUpLabel}
                      className={BUTTON_ICON_MINI}
                      disabled={!moveStyleUp}
                      onClick={() => {
                        if (moveStyleUp) {
                          runEdit(() => reorderLayerStyle(layer.id, style.id, moveStyleUp.targetId, moveStyleUp.position));
                        }
                      }}
                      type="button"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                  <Tooltip content={moveStyleDownLabel} side="left">
                    <button
                      aria-label={moveStyleDownLabel}
                      className={BUTTON_ICON_MINI}
                      disabled={!moveStyleDown}
                      onClick={() => {
                        if (moveStyleDown) {
                          runEdit(() => reorderLayerStyle(layer.id, style.id, moveStyleDown.targetId, moveStyleDown.position));
                        }
                      }}
                      type="button"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                  <Tooltip content={resetStyleLabel} side="left">
                    <button
                      aria-label={resetStyleLabel}
                      className={BUTTON_ICON_MINI}
                      disabled={styleAtDefault}
                      onClick={() => runEdit(() => resetLayerStyleParams(layer.id, style.id))}
                      type="button"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                  <Tooltip content={duplicateStyleLabel} side="left">
                    <button
                      aria-label={duplicateStyleLabel}
                      className={BUTTON_ICON_MINI}
                      onClick={() => runEdit(() => duplicateLayerStyle(style.id))}
                      type="button"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
              </div>
              </> : null}
            </section>
          );
        })}
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" className="px-3 text-[12px] text-secondary">{stylePreset.notice}</p>
      <p role="status" aria-live="polite" className="sr-only">{copyNotice}</p>
      <LayerStylePresetWorkspace review={stylePreset.review} onNameChange={stylePreset.changeName} onSave={saveAndShowFX}
        onRefresh={stylePreset.refresh} onClose={stylePreset.close} onShow={() => stylePreset.show(showSavedFX)}
        paramLabel={(type, name) => STYLE_PARAM_SPECS[type].find(spec => spec.name === name)?.label ?? name} />
      <ConfirmDialog key={stylePreset.deletion?.visit ?? 'closed-fx-delete'}
        body={deleteStylePresetText(stylePreset.deletion?.label ?? '')} confirmLabel={STYLE_PRESET_COPY.delete}
        onConfirm={stylePreset.confirmDelete} onOpenChange={open => { if (!open && stylePreset.deletion) stylePreset.closeDelete(stylePreset.deletion.visit); }}
        open={stylePreset.deletion !== null} title={STYLE_PRESET_COPY.deleteFXTitle} />
    </>
  );
}

// ── 6. Effect rows and node editor ───────────────────────────────────────────

/**
 * The row's category and opacity text. The panel holds the pre-drag document through an
 * opacity drag, so this is the only part of the row that follows the live percentage.
 */
function LiveEffectRowMeta({ known, layerId, meta, node }: { known: boolean; layerId: string; meta: string; node: AdjustmentNode }) {
  const opacity = useLiveEffectOpacity(layerId, node.id);
  return <>{known && opacity !== null && opacity !== (node.opacity ?? 1) ? effectRowMetaText({ ...node, opacity }) : meta}</>;
}

interface EffectRowProps {
  active: boolean;
  /** Nothing to reset, or a reset that would lose more than settings (a LUT's file). */
  atDefaults: boolean;
  browsing: boolean;
  dragging: boolean;
  dropIndicator: EffectDropPosition | null;
  index: number;
  known: boolean;
  label: string;
  layerId: string;
  meta: string;
  node: AdjustmentNode;
  onDragEnd: () => void;
  onDragLeave: (event: React.DragEvent<HTMLElement>) => void;
  onDragOver: (event: React.DragEvent<HTMLElement>) => void;
  onDragStart: (event: React.DragEvent<HTMLElement>) => void;
  onDrop: (event: React.DragEvent<HTMLElement>) => void;
  onDelete: () => void;
  onReset: () => void;
  onSelect: () => void;
  onToggle: () => void;
  reorderDisabled: boolean;
  soloing: boolean;
  total: number;
}

/** A row's second-line action: shown with the pointer or the keyboard, in room that is always kept for it. */
function EffectRowAction({ children, label, onClick, tooltip }: { children: ReactNode; label: string; onClick: () => void; tooltip: string }) {
  return (
    <Tooltip content={tooltip} side="bottom">
      <button aria-label={label} className={BUTTON_ICON_SMALL + ' opacity-0 focus-visible:opacity-100 group-focus-within/effect:opacity-100 group-hover/effect:opacity-100 [@media(pointer:coarse)]:opacity-100'}
        onClick={(event) => { event.stopPropagation(); onClick(); }} type="button">
        {children}
      </button>
    </Tooltip>
  );
}

function EffectRow({ active, atDefaults, browsing, dragging, dropIndicator, index, known, label, layerId, meta, node, onDragEnd, onDragLeave, onDragOver, onDragStart, onDelete, onDrop, onReset, onSelect, onToggle, reorderDisabled, soloing, total }: EffectRowProps) {
  const selectLabel = adjustmentListActionLabel('select', label);
  const unavailable = adjustmentUnavailable(node);
  const toggleLabel = adjustmentListToggleLabel(label, node.enabled, unavailable);
  const VisibilityIcon = node.enabled ? Eye : EyeOff;
  const positionId = 'inspector-effect-position-' + node.id;
  // The open adjustment's own menu has Reset and Delete too; the place keeps a row's buttons from sharing their names.
  const place = effectStackPositionText(index + 1, total).toLowerCase();

  return (
    <div
      className={clsx(
        'group/effect relative mx-1.5 grid min-h-10 grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-1 rounded px-0.5 py-1 [@media(pointer:coarse)]:grid-cols-[44px_minmax(0,1fr)_auto]',
        'transition-[color,background-color,opacity] duration-150 ease-pro hover:bg-hover',
        active && 'bg-accent-surface',
        browsing && 'ring-1 ring-inset ring-control',
        soloing && 'bg-accent-muted ring-1 ring-inset ring-accent',
        dragging && 'opacity-50',
      )}
      data-effect-soloing={soloing ? 'true' : 'false'}
      data-effect-drag-id={node.id}
      draggable={!reorderDisabled}
      onClick={onSelect}
      onDragEnd={onDragEnd}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDragStart={onDragStart}
      onDrop={onDrop}
    >
      {dropIndicator ? <span className={clsx('pointer-events-none absolute left-1 right-1 h-px bg-accent', dropIndicator === 'above' ? 'top-0' : 'bottom-0')} /> : null}
      <TooltipIconButton
        className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        disabled={unavailable}
        label={toggleLabel}
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
        side="left"
        size="sm"
        tooltip={unavailable ? unavailableAdjustmentTooltip(node) : toggleLabel}
      >
        <VisibilityIcon aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
        <button aria-describedby={positionId} aria-current={active ? 'true' : undefined} aria-label={selectLabel} className={clsx('focus-ring min-w-0 rounded px-1 text-left [@media(pointer:coarse)]:min-h-11', !node.enabled && 'opacity-dim')} data-effect-select-id={node.id} type="button">
          <span className="sr-only" id={positionId}>{effectStackPositionText(index + 1, total)}</span>
          <span className="block truncate text-[12px] font-medium text-primary">{label}</span>
          <span className="block truncate text-[11px] text-secondary"><LiveEffectRowMeta known={known} layerId={layerId} meta={meta} node={node} />{node.area ? ' · ' + ADJUSTMENT_LIST_COPY.selectedArea : ''}{soloing ? ' · ' + ADJUSTMENT_LIST_COPY.solo : ''}</span>
        </button>
      <div className="relative flex items-center justify-end pr-0.5">
        <span aria-hidden="true" className="numeric pointer-events-none absolute right-2 text-[11px] text-muted transition-opacity duration-150 ease-pro group-focus-within/effect:opacity-0 group-hover/effect:opacity-0 [@media(pointer:coarse)]:opacity-0">{index + 1}</span>
        {atDefaults ? null : <EffectRowAction label={ADJUSTMENT_LIST_COPY.reset + ' ' + label + ', ' + place} onClick={onReset} tooltip={ADJUSTMENT_LIST_COPY.resetDefaults}>
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
        </EffectRowAction>}
        <EffectRowAction label={ADJUSTMENT_LIST_COPY.delete + ' ' + label + ', ' + place} onClick={onDelete} tooltip={ADJUSTMENT_LIST_COPY.delete}>
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
        </EffectRowAction>
      </div>
    </div>
  );
}

interface NodeEditorProps {
  active: boolean;
  openColorReview: OpenEffectColorReview;
  admit: () => boolean;
  histogram: HistogramData | null;
  layerId: string;
  /** The document's imported LUT files: a 3D LUT effect names its file from here, read-only. */
  lutAssets?: DocumentLutAssets;
  node: AdjustmentNode;
  setEffectOpacity: (layerId: string, nodeId: string, value: number) => void;
  setEffectParam: (layerId: string, nodeId: string, paramName: string, value: AdjustmentParamValue) => void;
}

interface EffectOpacityControlsProps {
  createGesture: EffectGestureFactory<number>;
  layerId: string;
  nodeId: string;
  setEffectOpacity: NodeEditorProps['setEffectOpacity'];
}

const STRENGTH_SCRUB = { min: 0, max: 100, step: 1 };

/**
 * Memoised with stable props and reads the live opacity itself: a parameter drag tick leaves
 * it alone, and an opacity drag tick re-renders only this row, not the node editor.
 */
const EffectOpacityControls = memo(function EffectOpacityControls({ createGesture, layerId, nodeId, setEffectOpacity }: EffectOpacityControlsProps) {
  const opacity = useLiveEffectOpacity(layerId, nodeId) ?? 1;
  const opacityPercent = effectOpacityPercent({ opacity });
  const percentGesture = mapEffectGesture(createGesture, (next: number) => next / 100);
  return <>
    <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
      <EffectParameterLabel createGesture={percentGesture} defaultValue={100} label={ADJUSTMENT_LIST_COPY.strength}
        scrub={STRENGTH_SCRUB} value={opacityPercent} />
      <EffectNumberInput createGesture={percentGesture} flush inline
        label="Effect strength percent" max={100} min={0}
        onSet={value => setEffectOpacity(layerId, nodeId, clampFinite(value, 0, 100) / 100)}
        step={1} unit="%" value={opacityPercent} />
    </div>
    <EffectDraftSlider
      createGesture={createGesture}
      defaultValue={1}
      kind="opacity"
      label="Effect strength"
      max={1}
      min={0}
      onThumbDoubleClick={() => resetEffectParameter(createGesture, 1, opacity)}
      step={0.01}
      value={opacity}
      valueText={opacityPercent.toString() + '%'}
    />
  </>;
});

/** Strength beside the closed "More settings" heading, so a faded adjustment says so; nothing at full strength. */
function EffectStrengthSummary({ layerId, nodeId }: { layerId: string; nodeId: string }) {
  const opacityPercent = effectOpacityPercent({ opacity: useLiveEffectOpacity(layerId, nodeId) ?? 1 });
  return opacityPercent === 100 ? null : <>{ADJUSTMENT_LIST_COPY.strength} {opacityPercent}%</>;
}

function LutFileLine({ lutAssets, node }: { lutAssets: DocumentLutAssets | undefined; node: AdjustmentNode }) {
  const assetId = typeof node.params.assetId === 'string' ? node.params.assetId : '';
  const asset = assetId && lutAssets && Object.prototype.hasOwnProperty.call(lutAssets, assetId) ? lutAssets[assetId] : undefined;
  const matched = madeByMatchColor(node);
  const source = matched && asset?.title ? matchedReference(asset.title) : asset?.title;
  return (
    <div className="flex items-baseline justify-between gap-2 py-1 text-[11px]">
      <span className="shrink-0 text-muted">{matched ? ADJUSTMENT_LIST_COPY.matchedTo : ADJUSTMENT_LIST_COPY.lutFile}</span>
      <span className="min-w-0 truncate text-secondary" title={source ?? undefined}>
        {source || ADJUSTMENT_LIST_COPY.lutUntitled}
      </span>
    </div>
  );
}

/**
 * The node editor with the live node. The panel above it holds the pre-drag document while a
 * parameter drag is live, so this subscription is the only render a drag tick causes here.
 */
function LiveNodeEditor(props: NodeEditorProps) {
  const live = useLiveEffectNode(props.layerId, props.node.id);
  return <NodeEditor {...props} node={live ?? props.node} />;
}

function NodeEditor({
  active,
  openColorReview,
  admit,
  histogram,
  layerId,
  lutAssets,
  node,
  setEffectOpacity,
  setEffectParam,
}: NodeEditorProps) {
  const gestures = useEffectDraftGesture(layerId, node.id);
  const rangeComposingRef = useRef(false);
  const tone = useAdjustmentHistogram(active, layerId, node.type, histogram);
  // Stable, so each memoised ParamControl skips the ticks of a sibling's drag.
  const nodeId = node.id;
  const setParam = useCallback((paramName: string, value: AdjustmentParamValue) =>
    setEffectParam(layerId, nodeId, paramName, value), [layerId, nodeId, setEffectParam]);
  const isComposing = useCallback(() => rangeComposingRef.current, []);
  const width = useEditorStore((state) => state.document?.width ?? 0);
  const height = useEditorStore((state) => state.document?.height ?? 0);
  const specs = useMemo(() => (hasOp(node.type) ? startSpecs(node.type, { height, width }) : []), [height, node.type, width]);
  if (!hasOp(node.type)) return null;
  const definition = getOpDefinition(node.type);
  const rangeLayout = rangeAdjustmentLayout(node, definition);
  // Measured from the face when Smooth Skin is added, so few people need it.
  const foldedParam = node.type === 'smooth-skin' ? 'spotSize' : 'space';
  // The light of a thing from another photo: its strength is all there is to set.
  const placed = madeByPlacedLight(node);

  return (
    <div className="min-h-0"
      onCompositionStartCapture={() => { rangeComposingRef.current = true; }}
      onCompositionEndCapture={() => { rangeComposingRef.current = false; }}>
      <div className="space-y-3 pb-2">
        {tone.composite ? <div className="text-[11px] text-secondary">{LEVELS_INLINE_COPY.compositeSource}</div> : null}
        {placed || node.type === '3d-lut' ? (
          // The LUT reference is set only by importing a file. Its registry params are choices
          // whose one option is "none", so rendering them would offer a one-click unlink. Its Strength is in plain view.
          <>
            {placed ? <MatchAgain layerId={layerId} /> : <LutFileLine lutAssets={lutAssets} node={node} />}
            <EffectOpacityControls createGesture={gestures.opacity} layerId={layerId} nodeId={nodeId}
              setEffectOpacity={setEffectOpacity} />
          </>
        ) : definition.params.length === 0 ? (
          <p className="py-2 text-[11px] text-secondary">
            {ADJUSTMENT_LIST_COPY.noSettings}
          </p>
        ) : rangeLayout ? (
          <RangeAdjustmentEditor admit={admit} createGesture={gestures.parameter} histogram={histogram}
            isComposing={isComposing} key={node.type} layout={rangeLayout} node={node} setParam={setParam} />
        ) : (
          <ParamControlList
            createGesture={gestures.parameter}
            createGroupGesture={gestures.group}
            histogram={tone.histogram}
            isComposing={isComposing}
            node={node}
            openColorReview={openColorReview}
            setParam={setParam}
            skip={foldedParam}
            specs={specs}
          />
        )}
      </div>
      {placed || node.type === '3d-lut' ? null : <AdjustmentDisclosure id="secondary" summary={<EffectStrengthSummary layerId={layerId} nodeId={nodeId} />}>
        <EffectOpacityControls createGesture={gestures.opacity} layerId={layerId} nodeId={nodeId}
          setEffectOpacity={setEffectOpacity} />
        {definition.params.filter(spec => spec.name === foldedParam).map(spec => <ParamControl
          createGesture={gestures.parameter} histogram={histogram} key={spec.name} node={node}
          setParam={setParam} spec={spec} />)}
      </AdjustmentDisclosure>}
    </div>
  );
}
