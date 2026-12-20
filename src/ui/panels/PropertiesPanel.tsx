import { layerTransformPosition, layerTransformSize } from '@/lib/layer/layerQuad';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { croppedLayerRefusal, layerAlignTargetBounds } from '@/lib/layer/layerAlign';
import { LayerTransformFields } from '@/ui/layout/LayerTransformFields';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { clsx } from 'clsx';
import {
  AlignCenter,
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignHorizontalJustifyStart,
  AlignJustify,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bold,
  CaseUpper,
  Copy,
  Crop,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileImage,
  FileText,
  FlipHorizontal,
  FlipVertical,
  GripVertical,
  Italic,
  Layers,
  Maximize2,
  Plus,
  RotateCcw,
  RotateCw,
  Ruler,
  Scissors,
  Search,
  SlidersHorizontal,
  Sparkles,
  SquareDashed,
  Strikethrough,
  Trash2,
  Underline,
  X,
} from 'lucide-react';

import {
  getOpDefinition,
  hasOp,
  opDefinitionsByCategory,
  type OpDefinition,
} from '@/engine/ops/registry';
import type {
  AdjustmentNode,
  AdjustmentOpType,
  AdjustmentParamValue,
} from '@/model/AdjustmentNode';
import { LAYER_STYLE_PRESETS, layerStylePresetButtonMeta } from '@/engine/layerStylePresets';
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
  emptyEffectQuickStartOptions,
  filterEffectPresets,
} from '@/lib/effect/effectMeta';
import { blendIfSummary } from '@/lib/shell/blendIfMeta';
import { HISTOGRAM_COPY, histogramUnavailableCopy } from '@/lib/shell/autoEnhanceCopy';
import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboard/clipboardText';
import { effectSoloControlMeta } from '@/lib/effect/effectSoloPreview';
import {
  LAYER_STYLE_LABELS,
  adjacentLayerStyleOption,
  emptyLayerStyleQuickStartOptions,
  filterLayerStylePresets,
  filterLayerStyleOptions,
  firstLayerStyleOption,
  layerStyleAddOptions,
  layerStyleMetaText,
  layerStyleParamCoalesceKey,
  layerStylePresetSaveMeta,
  layerStylePresetSearchEmptyState,
  layerStyleSearchEmptyState,
  layerStyleStackToggleMeta,
} from '@/lib/layer/layerStyleMeta';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { layerClipboardPayload, layerCssClassName, type LayerClipboardFormat } from '@/lib/layer/layerCss';
import { clampFinite } from '@/lib/mathUtils';
import { adjacentOp, countOps, filterOpCategories, firstOp, flattenOps, opDescription, opSearchEmptyState } from '@/lib/shell/opSearch';
import { sourceByteSizeLabel, sourceFingerprintLabel } from '@/lib/image/sourceProvenance';
import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  PANEL_DOCK_AUXILIARY_RESET_EVENT,
  inspectorDisclosurePrefsWith,
  loadInspectorDisclosurePrefs,
  persistInspectorDisclosurePrefs,
  type InspectorDisclosureId,
  type InspectorDisclosurePrefs,
} from '@/lib/shell/panelDock';
import {
  layerPositionDisabledReason,
  layerStyleSliderRange,
  pixelLayerFitDisabledReason,
  propertiesPanelEmptyState,
  type PropertiesPanelEmptyAction,
} from '@/lib/shell/propertiesPanelState';
import { layerTypeLabel } from '@/lib/layer/layerMeta';
import { textLayerClipboardPayload, textLayerHandoffDetail, type TextLayerClipboardFormat } from '@/lib/text/textCss';
import {
  TEXT_STYLE_PRESETS,
  countTextStylePresets,
  filterTextStylePresets,
  textStylePresetButtonMeta,
  textStylePresetSearchEmptyState,
} from '@/lib/text/textStylePresets';
import { textAlignToggleItems, textStyleToggleMeta } from '@/lib/shell/toolStatus';
import { applyTextDraftMutation, beginTextDraftComposition, createTextDraftSession, finishTextDraftComposition, redoTextDraft, setTextDraftSelection, undoTextDraft, type TextDraftSession } from '@/lib/text/textDraft';
import type { TextInputMutation } from '@/lib/text/textInputSplice';
import { useTextInputSplices, type TextInputCompositionChange, type TextInputRejected } from '@/ui/hooks/useTextInputSplices';
import { textCommitRefusalMessage, textInputRefusalMessage, textPlacementCopy } from '@/ui/canvas/textEditCopy';
import type { HistogramData } from '@/model/Histogram';
import { createId, findLayerById, layerSourceSize, layerStyleDefaultParams, MAX_TEXT_BASELINE_SHIFT_PX, MAX_TEXT_PARAGRAPH_METRIC_PX, type Layer, type LayerStyleType } from '@/model/Layer';
import type { Document } from '@/model/Document';
import type { DocumentLutAssets } from '@/model/LutAsset';
import type { EffectDropPosition } from '@/model/EditorValueTypes';
import {
  useEditorStore,
  type DocumentMutationOptions,
  type LayerAlignKind,
  type LayerAlignTarget,
  type LayerAnchor,
} from '@/state/editorStore';
import { untouchedTopEffectId } from '@/lib/effect/untouchedEffect';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { CONTACT_SHADOW_COPY } from '@/lib/layer/contactShadowCopy';
import { ColorSwatch as PickerSwatch, ConfirmDialog, DraftNumberInput, NumberInput, ScrubValue, SearchInput, Select, Slider, ToggleGroup, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { FontBrowser } from './FontBrowser';
import { BlendIfWidget } from './properties/BlendIfWidget';
import { ParamControl, ParamControlList } from './properties/ParamControl';
import { RangeAdjustmentEditor, rangeAdjustmentLayout } from '@/ui/panels/properties/RangeAdjustmentEditor';
import { EffectDraftRecovery } from './properties/EffectDraftRecovery';
import { mapEffectGesture, useEffectDraftGesture, type EffectGestureFactory } from './properties/useEffectDraftGesture';
import { useInspectorDocument, useLiveEffectNode, useLiveEffectOpacity } from './properties/useInspectorDocument';
import { HistogramStrip } from './properties/ToneWidgets';
import { EffectDraftSlider, EffectNumberInput, EffectParameterLabel, formatNumber } from './properties/ParameterSliderControls';
import { VectorSection } from './properties/VectorSection';
import { useEffectStackBrowser } from './properties/useEffectStackBrowser';
import { useInspectorEffectSelection } from './properties/useInspectorEffectSelection';
import { GradientRampReviewLauncher } from './properties/GradientRampReviewLauncher';
import { useAdjustmentHistogram } from './properties/useAdjustmentHistogram';
import { LEVELS_INLINE_COPY } from './properties/toneWidgetsCopy';
import { AdjustmentDisclosure } from './properties/AdjustmentDisclosure';
import { LevelsReviewLauncher } from './properties/LevelsReviewLauncher';
import { ChannelMixerReviewLauncher } from './properties/ChannelMixerReviewLauncher';
import { EffectSettingsReuseLauncher } from './properties/EffectSettingsReuseLauncher';
import { supportsSettingsReuse } from './properties/effectSettingsReuseOwner';
import { EffectColorReviewLauncher, type OpenEffectColorReview } from './properties/EffectColorReviewLauncher';
import { effectRowDropPosition, useEffectStackDragWorkflow } from './properties/useEffectStackDragWorkflow';
import { useSaveLookWorkflow } from './properties/useSaveLookWorkflow';
import { SaveLookWorkspace } from './properties/SaveLookWorkspace';
import { useLayerStylePresetWorkflow, admitStylePreset, focusStylePresetResult } from './properties/useLayerStylePresetWorkflow';
import { useTextStylePresetWorkflow } from './properties/useTextStylePresetWorkflow';
import { useSelectedTextFormatting } from '@/ui/panels/properties/useSelectedTextFormatting';
import { useTextMetricEntry } from '@/ui/panels/properties/useTextMetricEntry';
import { TextMetricField, textMetricHintId } from '@/ui/panels/properties/TextMetricField';
import { TEXT_METRIC_ENTRY_COPY } from '@/ui/panels/properties/textMetricEntryCopy';
import { SELECTED_TEXT_FORMAT_COPY } from '@/ui/panels/properties/selectedTextFormattingCopy';
import { Dialog } from '@/ui/primitives/Dialog';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { LayerStylePresetWorkspace } from './properties/LayerStylePresetWorkspace';
import { TextStylePresetWorkspace } from './properties/TextStylePresetWorkspace';
import { STYLE_PRESET_COPY, deleteStylePresetText } from './properties/stylePresetCopy';
import { SAVE_LOOK_COPY, LOOK_WRITE_REASON_COPY, deleteLookText, lookAppliedText, lookUndoLabel } from './properties/saveLookCopy';
import { EffectStackSearch } from './properties/EffectStackSearch';
import { SelectedEffectToolbar } from './properties/SelectedEffectToolbar';
import { SelectedEffectStateControls } from './properties/SelectedEffectStateControls';
import { EFFECT_WORKSPACE_COPY, effectSectionCountLabel, effectSectionSummary, effectStackPositionText, effectWorkspaceActionLabel, effectWorkspaceEditorLabel, effectWorkspaceToggleLabel } from './properties/effectWorkspaceCopy';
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
  lutImportFailedMessage,
  addPickerActiveOptionAnnouncement,
  adjustmentPickerActiveOptionAnnouncement,
  adjustmentPickerNewLayerActionLabel,
  adjustmentPickerPrimaryActionLabel,
  ADJUSTMENT_PICKER_NEW_LAYER_TEXT,
  ADJUSTMENT_PICKER_ROUTE_LABEL,
} from './properties/addPickerCopy';
import {
  InspectorInlineDisclosure,
  TextActionButton,
  TooltipButton,
  type InspectorDisclosureProps,
} from './properties/inspectorPrimitives';
import { stackMoveTarget } from './stackReorder';
import { countNoun } from '@/lib/shell/copyFormat';

/** Parameterised adjustments and filters (excluding imported 3D LUTs) cancel on Escape while fresh and untouched. */
function isCancelableOnEscape(type: AdjustmentOpType): boolean {
  return type !== '3d-lut' && hasOp(type) && getOpDefinition(type).params.length > 0;
}
// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Shared inspector primitives           — Constants and disclosure/popover helpers centralize panel chrome without owning editor state.
//   2. Panel orchestration                   — Store selectors, lazy LUT loading, look audition, solo preview, and assembly share one reversible lifecycle.
//   3. Source provenance and preset dialogs  — Source truth and reusable-preset forms stay presentation-only and reject blank names.
//   4. Geometry and layout frames            — Alignment, transforms, handoff, and guide controls use store actions; frames never alter artwork.
//   5. Text editing and shared controls      — Drafts, formatting, presets, handoff, and rasterization preserve cancellation and lock refusals.
//   6. Layer-style registry and stack        — The exhaustive style-spec record drives add, reorder, edit, and preset controls for the active layer.
//   7. Effect rows and node editor           — Rows manage stack order while registered parameters use begin/preview/commit/cancel transactions.
// Search for "── N." to jump. Readers that parse this file as text: properties/lutImportBoundary.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Shared inspector primitives ───────────────────────────────────────────

const EMPTY_EFFECT_QUICK_STARTS = emptyEffectQuickStartOptions();
const EMPTY_LAYER_STYLE_QUICK_STARTS = emptyLayerStyleQuickStartOptions();
const LOOK_PRESET_AUDITION_HELP_ID = 'look-preset-audition-help';
const EFFECT_SOLO_HELP_ID = 'effect-solo-preview-help';
const LOOK_PRESET_HOVER_DELAY_MS = 120;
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
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <section className="border-t border-border" data-inspector-section={id}>
      <button
        aria-controls={open ? contentId : undefined}
        aria-expanded={open}
        className="focus-ring flex min-h-7 w-full min-w-0 items-center gap-2 px-3 py-1 text-left transition-colors duration-150 ease-pro hover:bg-hover"
        onClick={() => onOpenChange(!open)}
        type="button"
      >
        <Chevron aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />
        <span className="shrink-0 text-[12px] font-semibold text-primary">{title}</span>
        <span className="numeric min-w-0 flex-1 truncate text-right text-[11px] text-secondary">{summary}</span>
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

function PropertiesEmptyActionIcon({ kind }: { kind: PropertiesPanelEmptyAction['kind'] }) {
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
  readonly label: string;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly triggerClassName: string;
  readonly triggerRef?: Ref<HTMLButtonElement>;
}

function AddPopover({
  children,
  contentClassName,
  iconClassName,
  label,
  onOpenChange,
  open,
  triggerClassName,
  triggerRef,
}: AddPopoverProps) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button className={triggerClassName} ref={triggerRef} type="button">
          <Plus aria-hidden="true" className={iconClassName} />
          Add
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          aria-label={label}
          collisionPadding={8}
          className={clsx(
            contentClassName,
            'flex max-h-[var(--radix-popover-content-available-height,calc(100vh-1rem))] flex-col overflow-hidden',
          )}
          data-gimpshop-focus-layer="true"
          sideOffset={6}
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// ── 2. Panel orchestration ───────────────────────────────────────────────────

export function PropertiesPanel({ active = true }: { active?: boolean }) {
  const actions = useCanvasActions();
  // Held through an effect parameter or opacity drag; the node editor, the opacity control and
  // the effect row's percentage read the live node themselves.
  const document = useInspectorDocument();
  const activeLayerId = useEditorStore((state) => state.activeLayerId);
  const disclosureFocus = useEditorStore((state) => {
    const request = state.panelDockFocusRequest;
    return request?.panel === 'properties' && request.target?.kind === 'disclosure' ? request.target : null;
  });
  const selectedEffectId = useEditorStore((state) => state.selectedEffectId);
  const effectSoloTarget = useEditorStore((state) => state.effectSoloTarget);
  const bridge = useEditorStore((state) => state.resourceBridge);
  const addLayer = useEditorStore((state) => state.addLayer);
  const addEffectToActiveLayer = useEditorStore((state) => state.addEffectToActiveLayer);
  const applyPresetDefinition = useEditorStore((state) => state.applyPresetDefinition);
  const customPresets = useEditorStore((state) => state.customPresets);
  const deleteCustomPreset = useEditorStore((state) => state.deleteCustomPreset);
  const addAdjustmentLayer = useEditorStore((state) => state.addAdjustmentLayer);
  const addLutEffect = useEditorStore((state) => state.addLutEffect);
  const setEffectStackEnabled = useEditorStore((state) => state.setEffectStackEnabled);
  const setEffectParam = useEditorStore((state) => state.setEffectParam);
  const setLayoutFrames = useEditorStore((state) => state.setLayoutFrames);
  const setEffectOpacity = useEditorStore((state) => state.setEffectOpacity);
  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const [inspectorDisclosures, setInspectorDisclosures] = useState<InspectorDisclosurePrefs>(loadInspectorDisclosurePrefs);
  const effectSectionRef = useRef<HTMLDivElement | null>(null);
  const effectAddButtonRef = useRef<HTMLButtonElement | null>(null);
  const activeLayer = findLayerById(document?.layers, activeLayerId) ?? null;
  const selectedNode = activeLayer?.effects.find((effect) => effect.id === selectedEffectId) ?? activeLayer?.effects[0] ?? null;
  const effectBrowser = useEffectStackBrowser({
    active,
    documentId: document?.id ?? null,
    layer: activeLayer,
    selectedNodeId: selectedNode?.id ?? null,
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
  const [opSearch, setOpSearch] = useState('');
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
  useLayoutEffect(() => {
    const request = saveLook.consumeReveal();
    if (!request) return;
    const root = effectSectionRef.current;
    if (!root?.isConnected || lookPresetSearch || !inspectorDisclosures.looks) return;
    const focused = globalThis.document.activeElement;
    if (focused !== request.source && !(focused === globalThis.document.body && !request.source?.isConnected)) return;
    const target = [...root.querySelectorAll<HTMLElement>('[data-look-preset-id]')]
      .find(element => element.dataset.lookPresetId === request.presetId);
    if (!target?.isConnected) return;
    suppressLookFocusPreviewRef.current = true;
    try {
      target.focus({ preventScroll: true });
      if (globalThis.document.activeElement === target) target.scrollIntoView({ block: 'nearest' });
    } finally { suppressLookFocusPreviewRef.current = false; }
  });
  const [activeOpType, setActiveOpType] = useState<OpDefinition['type'] | null>(null);
  const opSearchInputRef = useRef<HTMLInputElement | null>(null);
  const lookPresetSearchInputRef = useRef<HTMLInputElement | null>(null);
  const activeOpButtonRef = useRef<HTMLButtonElement | null>(null);
  const [deletePresetId, setDeletePresetId] = useState<string | null>(null);
  const filteredCategories = useMemo(() => filterOpCategories(categories, opSearch), [categories, opSearch]);
  const visibleOpCount = countOps(filteredCategories);
  const totalOpCount = countOps(categories);
  const firstVisibleOp = firstOp(filteredCategories);
  const visibleOps = useMemo(() => flattenOps(filteredCategories), [filteredCategories]);
  const activeVisibleOp = visibleOps.find((op) => op.type === activeOpType) ?? firstVisibleOp;
  const activeVisibleOpPosition = activeVisibleOp ? visibleOps.findIndex((op) => op.type === activeVisibleOp.type) + 1 : 0;
  const canAddToLayer = activeLayer?.type === 'raster' || activeLayer?.type === 'adjustment';
  const canAddAsAdjustment = document !== null;
  const activeVisibleOpAnnouncement = adjustmentPickerActiveOptionAnnouncement(
    activeVisibleOp?.label ?? null,
    activeVisibleOp ? opDescription(activeVisibleOp) : null,
    activeVisibleOpPosition,
    visibleOps.length,
    canAddToLayer,
  );
  const opSearchActive = opSearch.trim().length > 0;
  const opEmptyState = filteredCategories.length === 0 ? opSearchEmptyState(opSearch) : null;

  const closeAddPopover = useCallback(() => {
    setAddPopoverOpen(false);
    setActiveOpType(null);
  }, []);

  const importLut = useCallback(async (file: File | null) => {
    if (!file) return;
    const expected = document && activeLayer ? { documentId: document.id, revision: document.revision, layerId: activeLayer.id } : null;
    if (!canAddToLayer || !expected) {
      actions?.showToast(LUT_IMPORT_UNAVAILABLE_ERROR, 'error');
      return;
    }
    if (!Number.isFinite(file.size) || file.size <= 0 || file.size > 2 * 1024 * 1024) {
      actions?.showToast(LUT_IMPORT_SIZE_ERROR, 'error');
      return;
    }
    try {
      // Parsing only begins after a person chooses a local file. It is an
      // optional picker surface, not part of opening/recovering/rendering an
      // existing LUT-bearing document.
      const { importLocalLutAsset, mapLocalLutImportReason } = await import('./properties/lutImport');
      let asset: Awaited<ReturnType<typeof importLocalLutAsset>>;
      try {
        asset = await importLocalLutAsset(file, createId('lut'));
      } catch (error) {
        actions?.showToast(lutImportFailedMessage(mapLocalLutImportReason(error)), 'error');
        return;
      }
      const before = useEditorStore.getState();
      if (!addLutEffect(asset, expected)) {
        actions?.showToast(LUT_IMPORT_CHANGED_ERROR, 'error');
        return;
      }
      closeAddPopover();
      showDocumentEditSuccess(actions?.showToast, 'Imported 3D LUT.', before);
    } catch {
      actions?.showToast(LUT_IMPORT_FAILED, 'error');
    }
  }, [actions, activeLayer, addLutEffect, canAddToLayer, closeAddPopover, document]);
  const filteredBuiltInLookPresets = useMemo(() => filterEffectPresets(OP_PRESETS, lookPresetSearch), [lookPresetSearch]);
  const filteredCustomLookPresets = useMemo(() => filterEffectPresets(customPresets, lookPresetSearch), [customPresets, lookPresetSearch]);
  const visibleLookPresetCount = filteredBuiltInLookPresets.length + filteredCustomLookPresets.length;
  const totalLookPresetCount = OP_PRESETS.length + customPresets.length;
  const lookPresetEmptyState = visibleLookPresetCount === 0 ? effectPresetSearchEmptyState(lookPresetSearch) : null;
  const emptyState = !activeLayer ? propertiesPanelEmptyState(Boolean(document)) : null;
  const visibleLookPresetIds = useMemo(
    () => new Set([...filteredBuiltInLookPresets, ...filteredCustomLookPresets].map((preset) => preset.id)),
    [filteredBuiltInLookPresets, filteredCustomLookPresets],
  );
  const setInspectorDisclosureOpen = useCallback((section: InspectorDisclosureId, open: boolean) => {
    setInspectorDisclosures((current) => {
      const next = inspectorDisclosurePrefsWith(current, section, open);

      if (next !== current) {
        persistInspectorDisclosurePrefs(next);
      }

      return next;
    });
  }, []);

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
    if (!active || !actions || !activeLayer || !canAddToLayer || validOpPresetNodeCount(preset) === 0) {
      return false;
    }

    cancelPendingLookPreview();
    actions.previewEffectSolo(null);
    const shown = actions.previewLookPreset({ kind: 'show', layerId: activeLayer.id, preset });

    if (!shown) {
      return false;
    }

    setLookPresetAnnouncement('');
    previewingLookPresetIdRef.current = preset.id;
    previewingLookPresetRef.current = preset;
    previewingLookLayerIdRef.current = activeLayer.id;
    setPreviewingLookPresetId(preset.id);
    return true;
  }, [active, actions, activeLayer, canAddToLayer, cancelPendingLookPreview]);

  const scheduleLookPresetPreview = useCallback((preset: OpPreset) => {
    cancelPendingLookPreview();
    pendingLookPresetIdRef.current = preset.id;
    pendingLookPresetRef.current = preset;
    lookPreviewTimerRef.current = window.setTimeout(() => {
      lookPreviewTimerRef.current = null;

      if (hoveredLookPresetIdRef.current === preset.id) {
        startLookPresetPreview(preset);
      } else {
        pendingLookPresetIdRef.current = null;
        pendingLookPresetRef.current = null;
      }
    }, LOOK_PRESET_HOVER_DELAY_MS);
  }, [cancelPendingLookPreview, startLookPresetPreview]);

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
  const endLookPresetHover = useCallback((presetId: string) => {
    stopLookHoverWatch();
    suppressLookFocusPreviewRef.current = false;

    if (hoveredLookPresetIdRef.current === presetId) {
      hoveredLookPresetIdRef.current = null;
    }

    if (focusedLookPresetIdRef.current !== presetId) {
      const wasPreviewing = previewingLookPresetIdRef.current === presetId;
      const focusedPreset = focusedLookPresetRef.current;
      stopLookPresetPreview(presetId);

      if (wasPreviewing && focusedPreset && focusedPreset.id !== presetId) {
        startLookPresetPreview(focusedPreset);
      }
    } else if (pendingLookPresetIdRef.current === presetId) {
      cancelPendingLookPreview();
    }
  }, [cancelPendingLookPreview, startLookPresetPreview, stopLookHoverWatch, stopLookPresetPreview]);
  const watchLookPresetHover = useCallback((chip: HTMLElement, presetId: string, x: number, y: number) => {
    stopLookHoverWatch();
    const watch = { frame: 0, x, y, move: (event: { clientX: number; clientY: number }) => { watch.x = event.clientX; watch.y = event.clientY; } };
    const check = () => {
      const box = chip.getBoundingClientRect();
      if (chip.isConnected && watch.x >= box.left && watch.x <= box.right && watch.y >= box.top && watch.y <= box.bottom) {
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
    setLookPresetAnnouncement('');
  }, [activeLayerId, document?.id]);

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

  useInspectorEffectSelection(document, activeLayer, selectedEffectId);

  useEffect(() => {
    if (!addPopoverOpen) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      opSearchInputRef.current?.focus();
      opSearchInputRef.current?.select();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [addPopoverOpen]);

  useEffect(() => {
    if (!addPopoverOpen) {
      return;
    }

    const activeStillVisible = activeOpType ? visibleOps.some((op) => op.type === activeOpType) : false;
    const nextActiveType = activeStillVisible ? activeOpType : (visibleOps[0]?.type ?? null);

    if (nextActiveType !== activeOpType) {
      setActiveOpType(nextActiveType);
    }
  }, [activeOpType, addPopoverOpen, visibleOps]);

  useEffect(() => {
    if (!addPopoverOpen || !activeOpType) {
      return;
    }

    activeOpButtonRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeOpType, addPopoverOpen]);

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

  const runEmptyStateAction = (kind: PropertiesPanelEmptyAction['kind']) => {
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
    const state = emptyState ?? propertiesPanelEmptyState(Boolean(document));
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
        <div className="rounded bg-inset px-3 py-5 text-center">
          <SlidersHorizontal aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
          <div className="text-[12px] font-medium text-secondary">{state.title}</div>
          <div className="mx-auto mt-1 max-w-[220px] text-[11px] leading-4 text-muted">{state.body}</div>
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {state.actions.map((action, index) => (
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
            ))}
          </div>
        </div>
        {layoutFramesLead ? null : layoutFrames}
      </div>
    );
  }

  const submitOp = (op: OpDefinition, asAdjustmentLayer: boolean) => {
    if (asAdjustmentLayer || !canAddToLayer) {
      addAdjustmentLayer(op.type);
    } else {
      effectBrowser.undo.observeMutation(() => addEffectToActiveLayer(op.type), op.label);
    }

    closeAddPopover();
  };
  const submitActiveOp = (asAdjustmentLayer: boolean) => {
    if (activeVisibleOp) {
      submitOp(activeVisibleOp, asAdjustmentLayer);
    }
  };
  const moveActiveOp = (direction: -1 | 1) => {
    setActiveOpType((currentType) => adjacentOp(filteredCategories, currentType, direction)?.type ?? null);
  };
  const presetPendingDelete = customPresets.find((preset) => preset.id === deletePresetId) ?? null;
  const confirmDeletePreset = () => {
    if (deletePresetId) {
      const result = deleteCustomPreset(deletePresetId);
      if (result.code !== 'deleted') throw new Error(
        (result.code === 'refused' ? SAVE_LOOK_COPY.deleteRefused : SAVE_LOOK_COPY.deleteUncertain) + ' ' + LOOK_WRITE_REASON_COPY[result.reason],
      );
    }
  };
  const layerKindLabel = layerTypeLabel(activeLayer);
  const histogramUnavailable = histogramUnavailableCopy(
    activeLayer.type,
    histogram?.sampleCount ?? null,
  );
  const effectCount = activeLayer.effects.length;
  const supportedLookEffectCount = activeLayer.effects.filter(isSupportedOpPresetNode).length;
  const enabledEffectCount = activeLayer.effects.filter((effect) => effect.enabled).length;
  const unavailableEffectCount = activeLayer.effects.reduce((count, effect) => (
    count + (effect.disabledReason === 'missing-lut-asset' && !effect.enabled ? 1 : 0)
  ), 0);
  const allEffectsUnavailable = effectCount > 0 && unavailableEffectCount === effectCount;
  const effectStackToggle = effectStackToggleMeta(
    activeLayer.name,
    allEffectsUnavailable ? effectCount : effectCount - unavailableEffectCount,
    enabledEffectCount,
  );
  const saveLookMeta = effectPresetSaveMeta(effectCount, supportedLookEffectCount, activeLayer.type === 'group');
  const EffectStackIcon = effectStackToggle.nextEnabled ? Eye : EyeOff;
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
  const handleLookPresetPointerEnter = (preset: OpPreset, event: PointerEvent<HTMLButtonElement>) => {
    if ((event.pointerType !== 'mouse' && event.pointerType !== 'pen') || event.buttons !== 0) {
      return;
    }

    hoveredLookPresetIdRef.current = preset.id;
    scheduleLookPresetPreview(preset);
    watchLookPresetHover(event.currentTarget, preset.id, event.clientX, event.clientY);
  };
  const handleLookPresetPointerLeave = endLookPresetHover;
  const handleLookPresetPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    suppressLookFocusPreviewRef.current = true;

    if (event.pointerType === 'touch') {
      stopLookHoverWatch();
      hoveredLookPresetIdRef.current = null;
      stopLookPresetPreview();
    }
  };
  const handleLookPresetFocus = (preset: OpPreset) => {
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
  const handleLookPresetKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape') {
      const canceledPreset = previewingLookPresetRef.current ?? pendingLookPresetRef.current;

      if (canceledPreset) {
        event.preventDefault();
        event.stopPropagation();
        stopLookPresetPreview();
        setLookPresetAnnouncement(canceledPreset.label + ' preview canceled. Original appearance restored.');
      }
      return;
    }

    if (['Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.stopPropagation();
    }
  };
  const applyLookPreset = (preset: OpPreset) => {
    suppressLookFocusPreviewRef.current = false;
    stopLookPresetPreview(preset.id);
    if (!effectBrowser.admit()) return;
    const owner = useEditorStore.getState();
    const documentId = owner.document?.id;
    const layerId = owner.activeLayerId;
    const replacementEpoch = owner.documentReplacementEpoch;
    const stillCurrent = () => {
      const state = useEditorStore.getState();
      return state.document?.id === documentId && state.activeLayerId === layerId && state.documentReplacementEpoch === replacementEpoch;
    };
    try {
      const published = effectBrowser.undo.observeMutation(() => applyPresetDefinition(preset), lookUndoLabel(preset.label));
      if (stillCurrent()) setLookPresetAnnouncement(published ? lookAppliedText(preset.label, validOpPresetNodeCount(preset)) : SAVE_LOOK_COPY.applyUnconfirmed);
    } catch {
      effectBrowser.undo.retire();
      if (stillCurrent()) setLookPresetAnnouncement(SAVE_LOOK_COPY.applyUnconfirmed);
    }
  };
  const showSavedLook = (presetId: string): boolean => {
    if (!useEditorStore.getState().customPresets.some(preset => preset.id === presetId)) return false;
    stopLookPresetPreview();
    setLookPresetSearch('');
    setInspectorDisclosureOpen('looks', true);
    return true;
  };

  // See the empty branch: the layout frame leads only when the document has one.
  const layoutFrames = document ? <LayoutFramesSection document={document} onChange={setLayoutFrames} /> : null;
  const layoutFramesLead = (document?.layoutFrames.length ?? 0) > 0;
  const position = layerTransformPosition(activeLayer);

  const sourceDetails = activeLayer.type === 'raster' ? (
    <InspectorDisclosure
      id="source-provenance"
      onOpenChange={(open) => setInspectorDisclosureOpen('source-provenance', open)}
      open={inspectorDisclosures['source-provenance']}
      summary={activeLayer.sourceProvenance ? 'From file' : 'No file details'}
      title="Source file"
    >
      <RasterSourceDetails layer={activeLayer} />
    </InspectorDisclosure>
  ) : null;

  return (
    <div className="flex min-h-0 flex-col pb-3" data-inspector-flat="true">
      {layoutFramesLead ? layoutFrames : null}
      {activeLayer.text ? (
        <TextEditorSection
          active={active}
          layer={activeLayer}
          onTextHandoffOpenChange={(open) => setInspectorDisclosureOpen('text-handoff', open)}
          onTextStylesOpenChange={(open) => setInspectorDisclosureOpen('text-styles', open)}
          textHandoffOpen={inspectorDisclosures['text-handoff']}
          textStylesOpen={inspectorDisclosures['text-styles']}
        />
      ) : null}

      {activeLayer.vector ? <div className="px-3 py-2"><VectorSection key={JSON.stringify([document?.id, activeLayer.id])} layer={activeLayer} /></div> : null}

      {activeLayer.text ? sourceDetails : null}

      <div data-inspector-primary={activeLayer.text ? 'effects-secondary' : 'effects'} ref={effectSectionRef}>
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
        <div className="flex min-h-9 items-center gap-1.5 px-3 py-1" data-inspector-effects-header="true">
          {/* The layer this acts on is the dock tab's accessible name and the Layers selection; the header names the section. */}
          <div className="flex min-w-0 flex-1 items-baseline gap-1.5" title={activeLayer.name + ' · ' + layerKindLabel}>
            <span className="shrink-0 text-[12px] font-semibold text-primary">{EFFECT_WORKSPACE_COPY.sectionTitle}</span>
            {effectCount === 0
              ? <span className="shrink-0 text-[11px] text-secondary">{effectSectionSummary(effectCount)}</span>
              : <span className="numeric shrink-0 self-center rounded-full bg-hover px-1.5 text-[11px] leading-4 text-secondary" data-effect-count-chip="true">
                <span aria-hidden="true">{effectSectionSummary(effectCount)}</span><span className="sr-only">{effectSectionCountLabel(effectCount)}</span>
              </span>}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <TooltipIconButton
              active={effectStackToggle.active}
              className="h-6 w-6 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              disabled={effectCount === 0 || allEffectsUnavailable}
              label={effectStackToggle.ariaLabel}
              onClick={() => { if (effectBrowser.admit()) setEffectStackEnabled(activeLayer.id, effectStackToggle.nextEnabled); }}
              side="bottom"
              size="sm"
              tooltip={allEffectsUnavailable ? 'Every LUT asset in this stack is unavailable' : effectStackToggle.tooltip}
            >
              <EffectStackIcon aria-hidden="true" className="h-3.5 w-3.5" />
            </TooltipIconButton>
            <Tooltip content={effectSoloMeta.tooltip} side="bottom">
              <button
                aria-describedby={EFFECT_SOLO_HELP_ID}
                aria-disabled={effectSoloDisabled}
                aria-label={effectSoloMeta.ariaLabel}
                aria-pressed={effectSoloActive}
                className={clsx(
                  'focus-ring inline-flex h-7 items-center justify-center rounded px-1.5 text-[12px] font-medium transition-colors duration-150 ease-pro',
                  effectSoloDisabled
                    ? 'cursor-not-allowed text-muted opacity-40'
                    : effectSoloActive
                      ? 'bg-accent-surface text-primary'
                      : 'text-secondary hover:bg-hover hover:text-primary',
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
                Solo
              </button>
            </Tooltip>
            <AddPopover
              contentClassName="z-50 w-[292px] rounded bg-panel-raised p-2 text-[12px] text-primary shadow-xl shadow-black/30"
              iconClassName="h-3.5 w-3.5"
              label="Add adjustment"
              open={addPopoverOpen}
              onOpenChange={(open) => {
                setAddPopoverOpen(open);
                if (!open) {
                  setActiveOpType(null);
                }
              }}
              triggerClassName="focus-ring inline-flex min-h-8 items-center gap-0.5 rounded bg-control-fill pl-1.5 pr-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11"
              triggerRef={effectAddButtonRef}
            >
                  <TooltipButton
                    className="focus-ring mb-2 min-h-8 w-full rounded bg-control-fill px-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
                    disabled={!canAddToLayer}
                    label={LUT_IMPORT_ACTION_LABEL}
                    onClick={() => lutImportInputRef.current?.click()}
                    tooltip={canAddToLayer ? LUT_IMPORT_AVAILABLE_TOOLTIP : LUT_IMPORT_UNAVAILABLE_TOOLTIP}
                  >
                    {LUT_IMPORT_ACTION_LABEL}
                  </TooltipButton>
                  <div className="mb-2 flex h-7 items-center gap-2 rounded bg-control-fill px-2">
                    <input
                      aria-label="Search filters and adjustments"
                      aria-describedby={ADJUSTMENT_PICKER_ACTIVE_OPTION_ID}
                      className="focus-ring h-5 min-w-0 flex-1 rounded bg-transparent px-1 text-[12px] text-primary placeholder:text-muted"
                      onChange={(event) => setOpSearch(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;

                        if (event.key === 'ArrowDown') {
                          event.preventDefault();
                          moveActiveOp(1);
                          return;
                        }

                        if (event.key === 'ArrowUp') {
                          event.preventDefault();
                          moveActiveOp(-1);
                          return;
                        }

                        if (event.key === 'Enter' && activeVisibleOp) {
                          event.preventDefault();
                          submitActiveOp(event.shiftKey);
                        }
                      }}
                      placeholder="Search filters & adjustments…"
                      ref={opSearchInputRef}
                      value={opSearch}
                    />
                    <span className="numeric shrink-0 text-[11px] text-muted">
                      {visibleOpCount}/{totalOpCount}
                    </span>
                    {opSearchActive ? (
                      <Tooltip content="Clear filter search" side="bottom">
                        <button
                          aria-label="Clear filter search"
                          className="focus-ring grid h-5 w-5 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                          onClick={() => clearSearchInto(opSearchInputRef, () => setOpSearch(''))}
                          type="button"
                        >
                          <X aria-hidden="true" className="h-3 w-3" />
                        </button>
                      </Tooltip>
                    ) : null}
                  </div>
                  <p aria-live="polite" className="sr-only" id={ADJUSTMENT_PICKER_ACTIVE_OPTION_ID} role="status">
                    {activeVisibleOpAnnouncement}
                  </p>
                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-add-picker-results="adjustments">
                  <div className="space-y-3 pb-2 pr-1">
                    {opEmptyState ? (
                      <div className="rounded bg-inset px-3 py-5 text-center">
                        <Search aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
                        <div className="text-[12px] font-medium text-secondary">{opEmptyState.title}</div>
                        <div className="mx-auto mt-1 max-w-[210px] text-[11px] leading-4 text-muted">{opEmptyState.body}</div>
                        <button
                          className="btn btn-quiet focus-ring mo-press mt-3 min-h-8 rounded bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                          onClick={() => clearSearchInto(opSearchInputRef, () => setOpSearch(''))}
                          type="button"
                        >
                          {opEmptyState.actionLabel}
                        </button>
                      </div>
                    ) : null}
                    {filteredCategories.map((category) => (
                      <div key={category.category}>
                        <div className="mb-1 px-1 text-[11px] uppercase tracking-normal text-secondary">{category.category}</div>
                        <div className="space-y-1">
                          {category.ops.map((op) => {
                            const active = op.type === activeOpType;
                            const description = opDescription(op);
                            const primaryLabel = adjustmentPickerPrimaryActionLabel(op.label, activeLayer.name, description, canAddToLayer);
                            const addAdjustmentLayerLabel = adjustmentPickerNewLayerActionLabel(op.label);

                            return (
                              <div
                                className={canAddToLayer ? 'grid grid-cols-[minmax(0,1fr)_60px] gap-1' : 'grid grid-cols-1'}
                                key={op.type}
                                onMouseEnter={() => setActiveOpType(op.type)}
                              >
                                <Popover.Close asChild>
                                  <button
                                    aria-current={active ? 'true' : undefined}
                                    aria-label={primaryLabel}
                                    className={clsx(
                                      'focus-ring min-h-[50px] min-w-0 rounded px-2 py-1.5 text-left transition-colors duration-150 ease-pro disabled:cursor-not-allowed disabled:opacity-40',
                                      active ? 'bg-active text-primary' : 'text-secondary hover:bg-hover hover:text-primary',
                                    )}
                                    disabled={!canAddToLayer && !canAddAsAdjustment}
                                    onClick={() => submitOp(op, false)}
                                    ref={active ? activeOpButtonRef : undefined}
                                    type="button"
                                  >
                                    <span className="block truncate text-[12px] font-medium">{op.label}</span>
                                    <span className="mt-0.5 block text-[11px] leading-4 text-secondary">{description}</span>
                                    {!canAddToLayer ? <span className="mt-1 block text-[11px] text-secondary">{ADJUSTMENT_PICKER_ROUTE_LABEL}</span> : null}
                                  </button>
                                </Popover.Close>
                                {canAddToLayer && canAddAsAdjustment ? (
                                  <Tooltip content={addAdjustmentLayerLabel} side="left">
                                    <Popover.Close asChild>
                                      <button
                                        aria-label={addAdjustmentLayerLabel}
                                        className="focus-ring flex h-full min-h-[50px] w-[60px] flex-col items-center justify-center gap-0.5 rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                                        onClick={() => submitOp(op, true)}
                                        type="button"
                                      >
                                        <Layers aria-hidden="true" className="h-3.5 w-3.5" />
                                        <span className="text-[11px] leading-3">{ADJUSTMENT_PICKER_NEW_LAYER_TEXT}</span>
                                      </button>
                                    </Popover.Close>
                                  </Tooltip>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                  </div>
            </AddPopover>
          </div>
        </div>
        <SelectedEffectToolbar
          stateToggle={selectedNode ? <SelectedEffectStateControls
            eligible={selectedEffectId === selectedNode.id && activeLayer.effects.filter((node) => node.id === selectedNode.id).length === 1}
            known={hasOp(selectedNode.type)}
            label={hasOp(selectedNode.type) ? getOpDefinition(selectedNode.type).label : selectedNode.type}
            node={selectedNode}
            onToggle={() => effectBrowser.mutate(selectedNode.id, 'selected-toggle')}
          /> : null}
          management={selectedNode ? <>
            {hasOp(selectedNode.type) && supportsSettingsReuse(selectedNode.type) ? <EffectSettingsReuseLauncher
              active={active}
              documentId={document?.id ?? null}
              key={JSON.stringify([document?.id, activeLayer.id, selectedNode.id])}
              layerId={activeLayer.id}
              nodeId={selectedNode.id}
              previewConflict={() => Boolean(previewingLookPresetIdRef.current || pendingLookPresetIdRef.current)}
              sectionRef={effectSectionRef}
            /> : null}
            {selectedNode.type === 'gradient-map' ? <GradientRampReviewLauncher
              active={active}
              browser={effectBrowser}
              documentId={document?.id ?? null}
              key={JSON.stringify([document?.id, activeLayer.id, selectedNode.id])}
              layerId={activeLayer.id}
              nodeId={selectedNode.id}
              previewConflict={() => Boolean(previewingLookPresetIdRef.current || pendingLookPresetIdRef.current)}
              sectionRef={effectSectionRef}
            /> : null}
            {selectedNode.type === 'levels' ? <LevelsReviewLauncher active={active} sectionRef={effectSectionRef} /> : null}
            {selectedNode.type === 'channel-mixer' ? <ChannelMixerReviewLauncher
              active={active}
              documentId={document?.id ?? null}
              key={JSON.stringify([document?.id, activeLayer.id, selectedNode.id])}
              layerId={activeLayer.id}
              nodeId={selectedNode.id}
              previewConflict={() => Boolean(previewingLookPresetIdRef.current || pendingLookPresetIdRef.current)}
              sectionRef={effectSectionRef}
            /> : null}
          </> : null}
          filtering={effectBrowser.filtering}
          hidden={Boolean(selectedNode && !effectBrowser.rows.some((row) => row.node.id === selectedNode.id))}
          index={activeLayer.effects.findIndex((node) => node.id === selectedNode?.id)}
          known={Boolean(selectedNode && hasOp(selectedNode.type))}
          message={effectDrag.message || effectBrowser.message}
          node={selectedNode}
          onAction={(action) => { if (selectedNode) effectBrowser.mutate(selectedNode.id, action); }}
          onBack={effectBrowser.backToStack}
          onReveal={() => effectBrowser.changeQuery('')}
          onUndo={effectBrowser.undoEffect}
          total={effectCount}
          undoLabel={effectBrowser.undo.offerLabel}
        />
        {selectedNode ? (
          <>
            {/* A duplicated layer retains effect IDs; the key keeps numeric drafts with their exact owner. */}
            <div
              aria-label={effectWorkspaceEditorLabel(hasOp(selectedNode.type) ? getOpDefinition(selectedNode.type).label : selectedNode.type)}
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
              }}
              role="region"
              tabIndex={-1}
            >
              {selectedNode.disabledReason === 'missing-lut-asset' ? (
                <div className="rounded bg-warn-surface px-3 py-3 text-[12px] text-primary">
                  {EFFECT_WORKSPACE_COPY.missingLutHelp}
                </div>
              ) : <EffectColorReviewLauncher
                active={active} admit={effectBrowser.admit} dispatch={effectBrowser.applyReviewedColor}
                documentId={document?.id ?? null} layerId={activeLayer.id} nodeId={selectedNode.id}
                key={JSON.stringify([document?.id, activeLayer.id, selectedNode.id])}
                previewConflict={() => Boolean(previewingLookPresetIdRef.current || pendingLookPresetIdRef.current)}
                sectionRef={effectSectionRef}>
                {(openColorReview) => <LiveNodeEditor
                  active={active}
                  admit={effectBrowser.admit}
                  histogram={histogram}
                  key={JSON.stringify([document?.id, activeLayer.id, selectedNode.id])}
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
          {EFFECT_WORKSPACE_COPY.soloHelp}
        </p>
        {effectCount > 0 ? <EffectStackSearch
          activeAnnouncement={effectBrowser.activeAnnouncement}
          inputRef={effectBrowser.searchRef}
          matching={effectBrowser.rows.length}
          onChange={effectBrowser.changeQuery}
          onKeyDown={effectBrowser.onSearchKeyDown}
          total={effectCount}
          value={effectBrowser.query}
        /> : null}
        {activeLayer.effects.length === 0 ? (
          <div className="px-3 pb-2" data-inspector-effects-empty="true">
            <p className="text-[11px] leading-4 text-secondary">{EFFECT_WORKSPACE_COPY.emptyLead}</p>
            <div className="mt-1 flex gap-1">
              {EMPTY_EFFECT_QUICK_STARTS.map((option) => (
                <button
                  className="focus-ring inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-full bg-control-fill px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
                  key={option.type}
                  onClick={() => {
                    if (canAddToLayer) {
                      addEffectToActiveLayer(option.type);
                    } else {
                      addAdjustmentLayer(option.type);
                    }
                  }}
                  type="button"
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div>
            {effectBrowser.rows.length === 0 ? <p className="px-3 py-4 text-[12px] text-secondary">{EFFECT_WORKSPACE_COPY.noMatches}</p> : null}
            {effectBrowser.rows.map(({ node, index, known, label, meta }) => (
              <EffectRow
                active={selectedNode?.id === node.id}
                browsing={effectBrowser.activeResultId === node.id && effectBrowser.browsing}
                dragging={effectDrag.sourceId === node.id}
                dropIndicator={effectDrag.destination?.nodeId === node.id ? effectDrag.destination.position : null}
                index={index}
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
                onToggle={() => effectBrowser.mutate(node.id, 'toggle')}
                reorderDisabled={effectBrowser.filtering}
                soloing={effectSoloActive && effectSoloTarget?.nodeId === node.id}
                total={effectCount}
              />
            ))}
          </div>
        )}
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
            <span className="shrink-0 text-[11px] text-secondary">Presets</span>
            <SearchInput
              className="h-7 min-w-0 flex-1"
              clearLabel="Clear look preset search"
              countLabel={visibleLookPresetCount.toString() + '/' + totalLookPresetCount.toString()}
              countTooltip={
                visibleLookPresetCount.toString() +
                ' of ' +
                totalLookPresetCount.toString() +
                ' look ' +
                (totalLookPresetCount === 1 ? 'preset' : 'presets') +
                ' visible'
              }
              inputRef={lookPresetSearchInputRef}
              label="Search look presets"
              onChange={setLookPresetSearch}
              onClear={() => setLookPresetSearch('')}
              placeholder="Search looks…"
              value={lookPresetSearch}
            />
          </div>
          <p className="mt-1 text-[11px] leading-4 text-muted" id={LOOK_PRESET_AUDITION_HELP_ID}>
            Hover or focus to preview · click or press Enter to apply · Esc restores
          </p>
          <div aria-atomic="true" aria-live="polite" className="sr-only">
            {lookPresetAnnouncement}
          </div>
          <div className="mt-1.5 flex flex-1 flex-wrap gap-1">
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
            {filteredBuiltInLookPresets.map((preset) => {
              const presetMeta = opPresetButtonMeta(preset, canAddToLayer);
              const disabled = !canAddToLayer || validOpPresetNodeCount(preset) === 0;

              return (
                <LookPresetButton
                  className="btn btn-quiet focus-ring mo-press min-h-7 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                  disabled={disabled}
                  key={preset.id}
                  label={presetMeta.ariaLabel}
                  onApply={() => applyLookPreset(preset)}
                  onBlur={() => handleLookPresetBlur(preset.id)}
                  onFocus={() => handleLookPresetFocus(preset)}
                  onKeyDown={handleLookPresetKeyDown}
                  onPointerCancel={() => handleLookPresetPointerLeave(preset.id)}
                  onPointerDown={handleLookPresetPointerDown}
                  onPointerEnter={(event) => handleLookPresetPointerEnter(preset, event)}
                  onPointerLeave={() => handleLookPresetPointerLeave(preset.id)}
                  presetId={preset.id}
                  previewing={previewingLookPresetId === preset.id}
                  tooltip={disabled ? presetMeta.tooltip : lookPresetAuditionTooltip(preset)}
                >
                  {preset.label}
                </LookPresetButton>
              );
            })}
            {filteredCustomLookPresets.map((preset) => {
              const presetMeta = opPresetButtonMeta(preset, canAddToLayer);
              const disabled = !canAddToLayer || validOpPresetNodeCount(preset) === 0;

              return (
                <span
                  className="inline-flex h-6 items-center rounded-full bg-accent-muted px-0.5 text-[12px] text-primary"
                  key={preset.id}
                >
                  <LookPresetButton
                    className="focus-ring h-full rounded-l-full pl-2 pr-1 text-primary transition-colors duration-150 ease-pro hover:text-accent-hover disabled:cursor-default disabled:text-muted"
                    disabled={disabled}
                    label={presetMeta.ariaLabel}
                    onApply={() => applyLookPreset(preset)}
                    onBlur={() => handleLookPresetBlur(preset.id)}
                    onFocus={() => handleLookPresetFocus(preset)}
                    onKeyDown={handleLookPresetKeyDown}
                    onPointerCancel={() => handleLookPresetPointerLeave(preset.id)}
                    onPointerDown={handleLookPresetPointerDown}
                    onPointerEnter={(event) => handleLookPresetPointerEnter(preset, event)}
                    onPointerLeave={() => handleLookPresetPointerLeave(preset.id)}
                    presetId={preset.id}
                    previewing={previewingLookPresetId === preset.id}
                    tooltip={disabled ? presetMeta.tooltip : lookPresetAuditionTooltip(preset)}
                  >
                    {preset.label}
                  </LookPresetButton>
                  <Tooltip content={'Delete ' + preset.label} side="bottom">
                    <button
                      aria-label={'Delete ' + preset.label}
                      className="focus-ring grid h-full w-5 place-items-center rounded-r text-muted transition-colors duration-150 ease-pro hover:text-danger"
                      onClick={() => setDeletePresetId(preset.id)}
                      type="button"
                    >
                      ×
                    </button>
                  </Tooltip>
                </span>
              );
            })}
            <TooltipButton
              className="focus-ring h-6 rounded bg-control-fill px-2 text-[11px] text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary"
              disabled={saveLookMeta.disabled}
              label={saveLookMeta.ariaLabel}
              onClick={saveLook.open}
              tooltip={saveLookMeta.tooltip}
            >
              + Save look
            </TooltipButton>
          </div>
          </div>
        </InspectorInlineDisclosure>

      </div>

      {active && activeLayer.type === 'raster' && activeLayer.visible && !activeLayer.locked && !activeLayer.clipToBelow ? (
        <div className="px-3 pb-2" data-inspector-contact-shadow="true">
          <button
            className="btn btn-quiet focus-ring mo-press min-h-8 w-full rounded bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            onClick={() => void actions?.addContactShadow()}
            type="button"
          >
            {CONTACT_SHADOW_COPY.menu}
          </button>
        </div>
      ) : null}

      <InspectorDisclosure
        id="position"
        onOpenChange={(open) => setInspectorDisclosureOpen('position', open)}
        open={inspectorDisclosures.position}
        summary={
          Math.round(position.x).toString()
          + ', '
          + Math.round(position.y).toString()
          + ' · '
          + Math.round(layerTransformSize(activeLayer).w).toString()
          + '×'
          + Math.round(layerTransformSize(activeLayer).h).toString()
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

      {!activeLayer.text ? sourceDetails : null}

      {/* Recovery follows the controls so starting a drag cannot move its track under the pointer. */}
      <EffectDraftRecovery />

      <InspectorDisclosure
        id="histogram"
        onOpenChange={(open) => setInspectorDisclosureOpen('histogram', open)}
        open={inspectorDisclosures.histogram}
        summary={histogramUnavailable?.summary ?? (histogram ? histogram.sampleCount.toLocaleString() + ' samples' : 'Tone readout')}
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

      {activeLayer.type === 'raster' ? (
        <InspectorDisclosure
          id="layer-effects"
          onOpenChange={(open) => setInspectorDisclosureOpen('layer-effects', open)}
          open={inspectorDisclosures['layer-effects']}
          summary={countNoun(activeLayer.styles?.length ?? 0, 'style')}
          title="Layer styles"
        >
          <LayerStylesSection active={active} layer={activeLayer} />
        </InspectorDisclosure>
      ) : null}
      {layoutFramesLead ? null : layoutFrames}
      <SaveLookWorkspace review={saveLook.review} onNameChange={saveLook.changeName} onToggle={saveLook.toggle}
        onSave={saveLook.save} onRefresh={saveLook.refresh} onClose={saveLook.close} onShowSavedLook={() => saveLook.show(showSavedLook)} />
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
        title={SAVE_LOOK_COPY.deleteTitle}
      />
    </div>
  );
}

// ── 3. Source provenance and preset dialogs ──────────────────────────────────

function RasterSourceDetails({ layer }: { layer: Layer }) {
  const provenance = layer.sourceProvenance;

  if (!provenance) {
    return (
      <div aria-label="Raster source provenance" data-source-link-state="not-linked" role="group">
        <div className="flex items-center gap-1.5 px-3 pt-2 text-[11px] uppercase tracking-normal text-muted">
          <FileImage aria-hidden="true" className="h-3.5 w-3.5" />
          No original-file metadata
        </div>
        <p className="px-3 py-2 text-[11px] leading-4 text-muted">
          Not linked to a file on disk, so it cannot reload from one.
        </p>
      </div>
    );
  }

  const modified = provenance.original.lastModified === null
    ? 'Unavailable'
    : new Date(provenance.original.lastModified).toLocaleString();
  const exactByteSize = provenance.original.byteSize.toLocaleString() + ' bytes';

  return (
    <div
      aria-label="Raster source provenance"
      data-source-link-state={provenance.capabilities.linkedFile}
      role="group"
    >
      <div className="flex items-center gap-1 px-3 pt-2">
        <span className="rounded bg-accent-muted px-1.5 py-0.5 text-[11px] uppercase tracking-normal text-primary">
          Embedded pixels
        </span>
      </div>
      <dl className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-2 gap-y-1.5 px-3 py-2 text-[11px] leading-4">
        <dt className="text-muted">Imported</dt>
        <dd className="text-secondary">{provenance.importMode === 'open' ? 'Opened as document' : 'Placed as layer'}</dd>
        <dt className="text-muted">File</dt>
        <dd className="break-all text-secondary">{provenance.original.name}</dd>
        <dt className="text-muted">Type</dt>
        <dd className="break-all font-mono text-secondary">{provenance.original.type}</dd>
        <dt className="text-muted">File size</dt>
        <dd className="text-secondary" title={exactByteSize}>
          {sourceByteSizeLabel(provenance.original.byteSize)}
        </dd>
        <dt className="text-muted">Modified</dt>
        <dd className="text-secondary">{modified}</dd>
        <dt className="text-muted">File check</dt>
        <dd>
          <div className="text-secondary">{sourceFingerprintLabel(provenance)}</div>
          {provenance.original.fingerprint ? (
            <code className="block break-all font-mono text-[11px] leading-3 text-muted">
              {provenance.original.fingerprint.value}
            </code>
          ) : null}
        </dd>
      </dl>
      <p className="border-t border-border bg-panel px-3 py-2 text-[11px] leading-4 text-muted">
        The decoded pixels travel with this document. The original encoded file bytes and a live file handle are not retained; updating from disk requires reimporting the file.
      </p>
    </div>
  );
}

// ── 4. Geometry and layout frames ────────────────────────────────────────────

function cropDisabledReason(document: Document | null, layer: Layer, target: LayerAlignTarget, hasSelection: boolean): string | null {
  return pixelLayerFitDisabledReason(layer, 'canvas', hasSelection, 'crop')
    ?? (document ? croppedLayerRefusal(layer, layerAlignTargetBounds(document, target), target)?.reason : null)
    ?? pixelLayerFitDisabledReason(layer, target, hasSelection, 'crop');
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
  const canvasDisabledReason = layerPositionDisabledReason(layer, 'canvas', hasSelection);
  const selectionDisabledReason = layerPositionDisabledReason(layer, 'selection', hasSelection);
  const fitCanvasDisabledReason = pixelLayerFitDisabledReason(layer, 'canvas', hasSelection);
  const fitSelectionDisabledReason = pixelLayerFitDisabledReason(layer, 'selection', hasSelection);
  const fillCanvasDisabledReason = pixelLayerFitDisabledReason(layer, 'canvas', hasSelection, 'fill');
  const fillSelectionDisabledReason = pixelLayerFitDisabledReason(layer, 'selection', hasSelection, 'fill');
  const cropCanvasDisabledReason = useEditorStore((state) => cropDisabledReason(state.document, layer, 'canvas', hasSelection));
  const cropSelectionDisabledReason = useEditorStore((state) => cropDisabledReason(state.document, layer, 'selection', hasSelection));
  const canvasDisabled = Boolean(canvasDisabledReason);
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
    runInspectorEdit(() => setLayerPosition(layer.id, axis, layerTransformPosition(layer)[axis] + delta));
  };
  const centerButton = (target: LayerAlignTarget, label: string, disabledReason: string | null) => (
    <TooltipButton
      className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
      disabled={Boolean(disabledReason)}
      label={label}
      onClick={() => runInspectorEdit(() => centerLayer(layer.id, target))}
      tooltip={disabledReason ?? label}
    >
      <AlignCenter aria-hidden="true" className="h-3.5 w-3.5" />
      {target === 'selection' ? 'Selection' : 'Canvas'}
    </TooltipButton>
  );
  const alignButton = (
    kind: LayerAlignKind,
    target: LayerAlignTarget,
    label: string,
    icon: ReactNode,
    disabledReason: string | null,
  ) => (
    <TextActionButton
      disabled={Boolean(disabledReason)}
      icon={icon}
      label={label}
      onClick={() => runInspectorEdit(() => alignLayer(layer.id, kind, target))}
      tooltip={disabledReason ?? label}
    />
  );
  const anchorPad = (target: LayerAlignTarget, disabledReason: string | null) => (
    <div className="min-w-0 rounded bg-inset p-1.5">
      <div className="mb-1 truncate text-[11px] uppercase tracking-normal text-muted">
        {target === 'selection' ? 'Selection Anchor' : 'Canvas Anchor'}
      </div>
      <div className="grid grid-cols-3 gap-1">
        {LAYER_ANCHOR_OPTIONS.map((option) => {
          const label = 'Snap layer to ' + (target === 'selection' ? 'selection ' : 'canvas ') + option.label.toLowerCase();

          return (
            <TextActionButton
              disabled={Boolean(disabledReason)}
              icon={<LayerAnchorGlyph anchor={option.anchor} />}
              key={target + '-' + option.anchor}
              label={label}
              onClick={() => runInspectorEdit(() => snapLayerToAnchor(layer.id, option.anchor, target))}
              tooltip={disabledReason ?? label}
            />
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-2 p-3">
      <LayerTransformFields key={layer.id} layer={layer} showPosition />
      <div className="grid grid-cols-[auto_1fr] items-center gap-2">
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
          -90
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={canvasDisabled}
          label="Reset layer transform"
          onClick={() => runInspectorEdit(() => resetLayerTransform(layer.id))}
          tooltip={canvasDisabledReason ?? 'Reset layer position and rotation'}
        >
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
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
          +90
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
      <div className="grid grid-cols-2 gap-1">
        <TooltipButton
          className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={Boolean(fitCanvasDisabledReason)}
          label="Fit layer to canvas"
          onClick={() => runInspectorEdit(() => fitLayerToBounds(layer.id))}
          tooltip={fitCanvasDisabledReason ?? 'Fit pixel layer inside the canvas'}
        >
          <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
          Fit Canvas
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={Boolean(fitSelectionDisabledReason)}
          label="Fit layer to selection"
          onClick={() => runInspectorEdit(() => fitLayerToBounds(layer.id, 'selection'))}
          tooltip={fitSelectionDisabledReason ?? 'Fit pixel layer inside the selection'}
        >
          <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
          Fit Selection
        </TooltipButton>
      </div>
      <div className="grid grid-cols-2 gap-1">
        <TooltipButton
          className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={Boolean(fillCanvasDisabledReason)}
          label="Fill layer to canvas"
          onClick={() => runInspectorEdit(() => fillLayerToBounds(layer.id))}
          tooltip={fillCanvasDisabledReason ?? 'Fill canvas by cropping this pixel layer'}
        >
          <Crop aria-hidden="true" className="h-3.5 w-3.5" />
          Fill Canvas
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={Boolean(fillSelectionDisabledReason)}
          label="Fill layer to selection"
          onClick={() => runInspectorEdit(() => fillLayerToBounds(layer.id, 'selection'))}
          tooltip={fillSelectionDisabledReason ?? 'Fill selection by cropping this pixel layer'}
        >
          <Crop aria-hidden="true" className="h-3.5 w-3.5" />
          Fill Selection
        </TooltipButton>
      </div>
      <div className="grid grid-cols-2 gap-1">
        <TooltipButton
          className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={Boolean(cropCanvasDisabledReason)}
          label="Crop layer to canvas"
          onClick={() => runInspectorEdit(() => cropLayerToBounds(layer.id))}
          tooltip={cropCanvasDisabledReason ?? 'Trim this pixel layer to the canvas bounds'}
        >
          <Scissors aria-hidden="true" className="h-3.5 w-3.5" />
          Crop Canvas
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex min-h-8 items-center justify-center gap-1.5 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={Boolean(cropSelectionDisabledReason)}
          label="Crop layer to selection"
          onClick={() => runInspectorEdit(() => cropLayerToBounds(layer.id, 'selection'))}
          tooltip={cropSelectionDisabledReason ?? 'Trim this pixel layer to the selection bounds'}
        >
          <Scissors aria-hidden="true" className="h-3.5 w-3.5" />
          Crop Selection
        </TooltipButton>
      </div>
      <div className="grid grid-cols-2 gap-1">
        {centerButton('canvas', 'Center layer in canvas', canvasDisabledReason)}
        {centerButton('selection', 'Center layer in selection', selectionDisabledReason)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {anchorPad('canvas', canvasDisabledReason)}
        {anchorPad('selection', selectionDisabledReason)}
      </div>
      <div className="grid grid-cols-6 gap-1">
        {alignButton(
          'left',
          'canvas',
          'Align layer left',
          <AlignHorizontalJustifyStart aria-hidden="true" className="h-3.5 w-3.5" />,
          canvasDisabledReason,
        )}
        {alignButton(
          'horizontal-center',
          'canvas',
          'Align layer horizontal center',
          <AlignHorizontalJustifyCenter aria-hidden="true" className="h-3.5 w-3.5" />,
          canvasDisabledReason,
        )}
        {alignButton(
          'right',
          'canvas',
          'Align layer right',
          <AlignHorizontalJustifyEnd aria-hidden="true" className="h-3.5 w-3.5" />,
          canvasDisabledReason,
        )}
        {alignButton(
          'top',
          'canvas',
          'Align layer top',
          <AlignVerticalJustifyStart aria-hidden="true" className="h-3.5 w-3.5" />,
          canvasDisabledReason,
        )}
        {alignButton(
          'vertical-center',
          'canvas',
          'Align layer vertical center',
          <AlignVerticalJustifyCenter aria-hidden="true" className="h-3.5 w-3.5" />,
          canvasDisabledReason,
        )}
        {alignButton(
          'bottom',
          'canvas',
          'Align layer bottom',
          <AlignVerticalJustifyEnd aria-hidden="true" className="h-3.5 w-3.5" />,
          canvasDisabledReason,
        )}
      </div>
      <div className="grid grid-cols-6 gap-1">
        {alignButton(
          'left',
          'selection',
          'Align layer to selection left',
          <AlignHorizontalJustifyStart aria-hidden="true" className="h-3.5 w-3.5" />,
          selectionDisabledReason,
        )}
        {alignButton(
          'horizontal-center',
          'selection',
          'Align layer to selection horizontal center',
          <AlignHorizontalJustifyCenter aria-hidden="true" className="h-3.5 w-3.5" />,
          selectionDisabledReason,
        )}
        {alignButton(
          'right',
          'selection',
          'Align layer to selection right',
          <AlignHorizontalJustifyEnd aria-hidden="true" className="h-3.5 w-3.5" />,
          selectionDisabledReason,
        )}
        {alignButton(
          'top',
          'selection',
          'Align layer to selection top',
          <AlignVerticalJustifyStart aria-hidden="true" className="h-3.5 w-3.5" />,
          selectionDisabledReason,
        )}
        {alignButton(
          'vertical-center',
          'selection',
          'Align layer to selection vertical center',
          <AlignVerticalJustifyCenter aria-hidden="true" className="h-3.5 w-3.5" />,
          selectionDisabledReason,
        )}
        {alignButton(
          'bottom',
          'selection',
          'Align layer to selection bottom',
          <AlignVerticalJustifyEnd aria-hidden="true" className="h-3.5 w-3.5" />,
          selectionDisabledReason,
        )}
      </div>
      <InspectorInlineDisclosure
        id="layer-handoff"
        onOpenChange={onHandoffOpenChange}
        open={handoffOpen}
        summary={handoffFormatLabel + ' · .' + cssClassName}
        title="Developer handoff"
      >
        <div className="px-3 pb-3">
          <div className="mb-1.5 grid grid-cols-[minmax(0,1fr)_104px] items-center gap-2">
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-normal text-muted">Position snippet</div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-secondary">.{cssClassName}</div>
            </div>
            <Select
              label="Layer handoff format"
              onChange={(value) => setHandoffFormat(value as LayerClipboardFormat)}
              options={LAYER_HANDOFF_FORMAT_OPTIONS}
              value={handoffFormat}
            />
          </div>
          <pre
            aria-label="Layer position handoff preview"
            className="max-h-28 overflow-auto whitespace-pre-wrap break-words rounded bg-inset p-2 font-mono text-[11px] leading-4 text-secondary"
            role="group"
          >
            {handoffPayload.text}
          </pre>
          <button
            className="focus-ring mt-1.5 inline-flex min-h-8 w-full items-center justify-center gap-1.5 rounded bg-control-fill text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
            onClick={() => void copyLayerHandoff()}
            type="button"
          >
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
            Copy {handoffFormatLabel}
          </button>
        </div>
      </InspectorInlineDisclosure>
    </div>
  );
}

const LAYOUT_FRAME_GHOST_CLASS = 'focus-ring h-6 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary';

function LayoutFramesSection({ document, onChange }: { document: Document; onChange: (frames: Document['layoutFrames']) => void }) {
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null);
  const frame = document.layoutFrames.find((candidate) => candidate.id === selectedFrameId) ?? document.layoutFrames[0] ?? null;
  const installFrame = () => {
    const next = { id: createId('layout'), name: document.layoutFrames.length === 0 ? 'Primary digital layout' : 'Digital layout ' + (document.layoutFrames.length + 1).toString(), x: 0, y: 0, width: document.width, height: document.height, columns: 12, gutter: 24, margin: { top: 64, right: 64, bottom: 64, left: 64 }, safeArea: { top: 96, right: 96, bottom: 96, left: 96 }, visible: true };
    setSelectedFrameId(next.id); onChange([...document.layoutFrames, next]);
  };
  const update = (patch: Partial<NonNullable<typeof frame>>) => frame && onChange(document.layoutFrames.map((candidate) => candidate.id === frame.id ? { ...candidate, ...patch } : candidate));
  return (
    <div className="border-t border-border px-3 py-0.5" data-layout-frame-controls>
      <div className="flex min-h-7 items-center gap-2">
        <span className="shrink-0 text-[12px] font-semibold text-primary">Digital layout</span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-secondary">{frame ? frame.name : 'None'}</span>
        {frame ? <div className="flex shrink-0 gap-1"><button className={LAYOUT_FRAME_GHOST_CLASS} onClick={installFrame} type="button">Add</button><button className={LAYOUT_FRAME_GHOST_CLASS} onClick={() => onChange(document.layoutFrames.filter((candidate) => candidate.id !== frame.id))} type="button">Remove</button></div> : <button className={LAYOUT_FRAME_GHOST_CLASS} onClick={installFrame} type="button">Add frame</button>}
      </div>
      {document.layoutFrames.length > 1 ? <div className="mt-1 flex flex-wrap gap-1" aria-label="Layout frames" role="group">{document.layoutFrames.map((candidate) => <button aria-pressed={candidate.id === frame?.id} className={LAYOUT_FRAME_GHOST_CLASS + ' aria-pressed:bg-accent-surface aria-pressed:text-primary'} key={candidate.id} onClick={() => setSelectedFrameId(candidate.id)} type="button">{candidate.name}</button>)}</div> : null}
      {frame ? <div className="mt-2 grid grid-cols-3 gap-1.5">
        <NumberInput label="Columns" max={24} min={1} onChange={(event) => update({ columns: event.currentTarget.valueAsNumber })} step={1} value={frame.columns} />
        <NumberInput label="Gutter" max={frame.width} min={0} onChange={(event) => update({ gutter: event.currentTarget.valueAsNumber })} step={1} value={frame.gutter} />
        <NumberInput label="Margin" max={Math.floor(frame.width / 2)} min={0} onChange={(event) => { const next = event.currentTarget.valueAsNumber; update({ margin: { top: next, right: next, bottom: next, left: next } }); }} step={1} value={frame.margin.left} />
      </div> : null}
      {frame ? <p className="mt-1.5 pb-1.5 text-[11px] leading-4 text-secondary">Canvas guides show its margins, safe area, and columns. This never crops or moves artwork.</p> : null}
    </div>
  );
}

// ── 5. Text editing and shared controls ──────────────────────────────────────

function TextEditorSection({
  active,
  layer,
  onTextHandoffOpenChange,
  onTextStylesOpenChange,
  textHandoffOpen,
  textStylesOpen,
}: {
  active: boolean;
  layer: Layer;
  onTextHandoffOpenChange: (open: boolean) => void;
  onTextStylesOpenChange: (open: boolean) => void;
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
  const showSavedType = (id: string) => {
    if (!useEditorStore.getState().customTextStylePresets.some(preset => preset.id === id)) return false;
    setTextStyleSearch(''); onTextStylesOpenChange(true); return true;
  };
  const filteredBuiltInTextStylePresets = useMemo(() => filterTextStylePresets(TEXT_STYLE_PRESETS, textStyleSearch), [textStyleSearch]);
  const filteredCustomTextStylePresets = useMemo(
    () => filterTextStylePresets(customTextStylePresets, textStyleSearch),
    [customTextStylePresets, textStyleSearch],
  );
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
  const maxTextX = Math.max(0, textSourceSize.w - 1);
  const maxTextY = Math.max(0, textSourceSize.h - 1);
  const boldMeta = textStyleToggleMeta('bold', text.bold);
  const italicMeta = textStyleToggleMeta('italic', text.italic);
  const underlineMeta = textStyleToggleMeta('underline', text.underline ?? false);
  const strikethroughMeta = textStyleToggleMeta('strikethrough', text.strikethrough ?? false);
  const locked = layer.locked;
  const canEditOnCanvas = active && !locked && !!actions?.editActiveTextOnCanvas
    && !!currentDocument && layerHasVisibleAncestry(currentDocument, layer);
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

  return (
    <>
      <div ref={textSectionRef} className="space-y-2 border-b border-border p-3" data-inspector-primary="text">
        <div className="flex items-center justify-between">
          <label className="text-[11px] uppercase tracking-normal text-muted" htmlFor={contentId}>{textPlacementCopy.layerContent}</label>
          <Tooltip content="Copy this text layer's content" side="bottom">
            <button
              aria-label="Copy text layer content"
              className="focus-ring grid h-6 w-6 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => void copyTextFormat('text')}
              type="button"
            >
              <FileText aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        </div>
      <textarea
        aria-label={textPlacementCopy.layerContent}
        className="focus-ring h-16 w-full resize-none rounded bg-control-fill px-2 py-1.5 text-[12px] text-primary [@media(pointer:coarse)]:h-14 [@media(max-height:600px)]:h-10"
        disabled={locked}
        id={contentId}
        readOnly={locked}
        onBlur={() => {
          if (contentComposingRef.current) contentBlurPendingRef.current = true;
          else commitContentDraft();
        }}
        onChange={() => undefined}
        onFocus={(event) => {
          if (!currentDocument || !text || layer.locked || !admitInspectorEdit()) return;
          const retained = contentDraftRef.current;
          if (retained && retained.layerId === layer.id && retained.document.id === currentDocument.id && (retained.document === currentDocument || retained.retainAfterRefusal)) return;
          const node = event.currentTarget;
          const selection = { direction: node.selectionDirection ?? 'none', end: node.selectionEnd ?? 0, start: node.selectionStart ?? 0 } as const;
          const next = { baseContent: text.content, baseRevision: currentDocument.revision, document: currentDocument, layerId: layer.id, retainAfterRefusal: false, session: createTextDraftSession(text, selection) };
          contentDraftRef.current = next;
          setContentDraft(next);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            contentCancelledRef.current = true;
            event.currentTarget.blur();
          }
        }}
        ref={(node) => { inputSplices.ref(node); contentTextAreaRef.current = node; }}
        spellCheck={false}
        value={contentDraft?.session.current.currentText.content ?? text.content}
      />
      <button
        className="btn btn-quiet focus-ring mo-press min-h-8 w-full rounded bg-button-fill px-2 py-1 text-[11px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-[44px]"
        disabled={!canEditOnCanvas}
        onClick={() => {
          if (!canEditOnCanvas || !currentDocument) return;
          if (textContentIsSettled() && actions?.editActiveTextOnCanvas?.(currentDocument.id, layer.id)) return;
          actions?.showToast(textPlacementCopy.finishCurrentEdit, 'info');
        }}
        type="button"
      >
        {textPlacementCopy.editOnCanvas}
      </button>
      <Tooltip content={SELECTED_TEXT_FORMAT_COPY.hint} side="bottom">
      <button aria-disabled={locked} className="btn btn-quiet focus-ring mo-press min-h-8 w-full rounded bg-button-fill px-2 py-1 text-[11px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-[44px]"
        onPointerDown={event => event.preventDefault()}
        onClick={() => { if (!locked) selectedTextFormatting.launch(); }} type="button">
        {SELECTED_TEXT_FORMAT_COPY.launch}
      </button>
      </Tooltip>
      <p aria-live="polite" className="text-[11px] text-secondary" role="status">{selectedTextFormatting.notice}</p>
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
      <div className="space-y-1.5" data-inspector-text-quick-actions="true">
        <div aria-label="Place text" className="flex gap-1" role="group">
          <TooltipIconButton disabled={locked} label="Center text in canvas" onClick={() => runInspectorEdit(() => centerTextLayer(layer.id))} side="bottom" tooltip={locked ? 'Unlock the text layer to center it' : 'Center text in canvas'}>
            <AlignCenter aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <TooltipIconButton disabled={locked} label="Fit text to canvas" onClick={() => runInspectorEdit(() => fitTextLayerToBounds(layer.id))} side="bottom" tooltip={locked ? 'Unlock the text layer to fit it' : 'Fit text to canvas'}>
            <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <TooltipIconButton disabled={locked} label="Fit text to canvas width" onClick={() => runInspectorEdit(() => fitTextLayerToWidth(layer.id))} side="bottom" tooltip={locked ? 'Unlock the text layer to fit it' : 'Fit text to canvas width'}>
            <Ruler aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <TooltipIconButton label="Text to selection" onClick={() => runInspectorEdit(() => textLayerToSelection(layer.id))} side="bottom" tooltip="Text to selection">
            <SquareDashed aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
        </div>
        <div className="space-y-1 border-t border-border pt-1.5">
          <TextQuickAction
            destructive
            disabled={locked}
            icon={<Layers aria-hidden="true" className="h-3.5 w-3.5" />}
            label="Rasterize text layer"
            onClick={() => runInspectorEdit(() => rasterizeTextLayer(layer.id))}
            tooltip={locked ? 'Unlock the text layer to rasterize it' : 'Rasterizing keeps the pixels and ends editable type.'}
          />
        </div>
      </div>
      <div className="border-t border-border pt-2">
        <p className="text-[11px] uppercase tracking-normal text-muted">{SELECTED_TEXT_FORMAT_COPY.defaultsTitle}</p>
        <p className="mt-1 text-[11px] leading-4 text-muted" id={textMetricHintId(metricEntry.statusId)}>
          <span aria-hidden="true">{TEXT_METRIC_ENTRY_COPY.shortHint}</span><span className="sr-only">{TEXT_METRIC_ENTRY_COPY.hint}</span>
        </p>
      </div>
      <p aria-atomic="true" aria-live="polite" className="min-h-4 text-[11px] text-secondary" id={metricEntry.statusId} role="status">{metricEntry.snapshot.message}</p>
      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Font</span>
        <FontBrowser disabled={locked} onChange={(fontFamily) => update({ fontFamily })} value={text.fontFamily} />
      </div>
      <div className="border-t border-border pt-2">
        <p className="mb-1.5 text-[11px] uppercase tracking-normal text-muted">{textPlacementCopy.boxInLayer}</p>
        <div className="grid grid-cols-2 gap-2">
          <TextMetricField
            disabled={locked}
            entry={metricEntry}
            field="x"
            label={textPlacementCopy.boxX}
            max={maxTextX}
            min={0}
            step={1}
            value={Math.round(text.x)}
          />
          <TextMetricField
            disabled={locked}
            entry={metricEntry}
            field="y"
            label={textPlacementCopy.boxY}
            max={maxTextY}
            min={0}
            step={1}
            value={Math.round(text.y)}
          />
          <TextMetricField
            disabled={locked}
            entry={metricEntry}
            field="boxWidth"
            label="Box W"
            max={textSourceSize.w}
            min={1}
            step={1}
            value={Math.round(text.boxWidth ?? textSourceSize.w)}
          />
          <TextMetricField
            disabled={locked}
            entry={metricEntry}
            field="boxHeight"
            label="Box H"
            max={textSourceSize.h}
            min={1}
            step={1}
            value={Math.round(text.boxHeight ?? textSourceSize.h)}
          />
        </div>
        <div className="mt-2 grid grid-cols-[64px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Overflow</span>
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
        {(text.boxWidth || text.boxHeight) ? <button className="btn btn-quiet focus-ring mo-press mt-2 min-h-7 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:min-h-11" disabled={locked} onClick={() => update({ boxWidth: undefined, boxHeight: undefined, overflow: 'visible' })} type="button">Return to point text</button> : null}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <TextMetricField
          disabled={locked}
          entry={metricEntry}
          field="fontSize"
          label="Size"
          max={400}
          min={6}
          step={1}
          value={text.fontSize}
        />
        <TextMetricField
          disabled={locked}
          entry={metricEntry}
          field="lineHeight"
          label="Line"
          max={3}
          min={0.5}
          step={0.05}
          value={Math.round(text.lineHeight * 100) / 100}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <TextMetricField
          disabled={locked}
          entry={metricEntry}
          field="letterSpacing"
          label="Track"
          max={80}
          min={-20}
          step={0.5}
          value={Math.round(text.letterSpacing * 10) / 10}
        />
        <TextMetricField
          disabled={locked}
          entry={metricEntry}
          field="fontWeight"
          label="Weight"
          max={1000}
          min={1}
          step={1}
          value={Math.round(text.fontWeight ?? (text.bold ? 700 : 400))}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <TextMetricField
          disabled={locked}
          entry={metricEntry}
          field="fontStretch"
          label="Width %"
          max={200}
          min={50}
          step={1}
          value={Math.round(text.fontStretch ?? 100)}
        />
        <div className="flex items-end pb-1 text-[11px] leading-4 text-muted">
          Variable fonts map Weight to wght and Width to wdth.
        </div>
      </div>
      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Align</span>
        <ToggleGroup
          coarse="floor"
          items={textAlignToggleItems().map((item) => ({
            ...item,
            disabled: locked,
            ...(locked ? { disabledReason: textPlacementCopy.unlockToStyle } : {}),
            icon: textAlignIcon(item.value as NonNullable<Layer['text']>['align']),
          }))}
          label="Text alignment"
          onValueChange={(value) => update({ align: value as NonNullable<Layer['text']>['align'] })}
          value={text.align}
        />
      </div>
      {text.align === 'justify' && !text.boxWidth
        ? <p className="text-[11px] leading-4 text-warn">Justify needs a fixed box width — there is no measure to spread lines across yet, so this layer still sets flush left.</p>
        : null}
      <div className="grid grid-cols-2 gap-2">
        <TextMetricField
          disabled={locked}
          entry={metricEntry}
          field="spaceBefore"
          label="Space before"
          max={MAX_TEXT_PARAGRAPH_METRIC_PX}
          min={0}
          step={1}
          value={Math.round(text.spaceBefore ?? 0)}
        />
        <TextMetricField
          disabled={locked}
          entry={metricEntry}
          field="spaceAfter"
          label="Space after"
          max={MAX_TEXT_PARAGRAPH_METRIC_PX}
          min={0}
          step={1}
          value={Math.round(text.spaceAfter ?? 0)}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <TextMetricField
          disabled={locked}
          entry={metricEntry}
          field="firstLineIndent"
          label="Indent"
          max={MAX_TEXT_PARAGRAPH_METRIC_PX}
          min={-MAX_TEXT_PARAGRAPH_METRIC_PX}
          step={1}
          value={Math.round(text.firstLineIndent ?? 0)}
        />
        <TextMetricField
          disabled={locked}
          entry={metricEntry}
          field="baselineShift"
          label="Baseline"
          max={MAX_TEXT_BASELINE_SHIFT_PX}
          min={-MAX_TEXT_BASELINE_SHIFT_PX}
          step={1}
          value={Math.round(text.baselineShift ?? 0)}
        />
      </div>
      <p className="text-[11px] leading-4 text-muted">Paragraph spacing and indent apply to every paragraph in this layer; a negative indent hangs the first line.</p>
      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Caps</span>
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
      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Color</span>
        <div className="flex h-7 items-center gap-2 rounded bg-control-fill px-2">
          <PickerSwatch
            disabled={locked}
            disabledReason={textPlacementCopy.unlockToStyle}
            hideLabel
            label="Text color"
            onChange={(color) => setTextColorDraft({ layerId: layer.id, color })}
            onClose={(color) => { setTextColorDraft(null); update({ color }); }}
            onOpenChange={(open) => { if (!open) setTextColorDraft(null); }}
            value={textColorDraft?.layerId === layer.id ? textColorDraft.color : text.color}
          />
          <span className="font-mono text-[11px] uppercase text-secondary">{textColorDraft?.layerId === layer.id ? textColorDraft.color : text.color}</span>
        </div>
      </div>
      <div className="flex gap-1">
        <TextStyleToggleButton
          active={text.bold}
          ariaLabel={boldMeta.ariaLabel}
          disabled={locked}
          icon={<Bold aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => update({ bold: !text.bold })}
          tooltip={locked ? textPlacementCopy.unlockToStyle : boldMeta.tooltip}
        />
        <TextStyleToggleButton
          active={text.italic}
          ariaLabel={italicMeta.ariaLabel}
          disabled={locked}
          icon={<Italic aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => update({ italic: !text.italic })}
          tooltip={locked ? textPlacementCopy.unlockToStyle : italicMeta.tooltip}
        />
        <TextStyleToggleButton
          active={text.underline ?? false}
          ariaLabel={underlineMeta.ariaLabel}
          disabled={locked}
          icon={<Underline aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => update({ underline: !(text.underline ?? false) })}
          tooltip={locked ? textPlacementCopy.unlockToStyle : underlineMeta.tooltip}
        />
        <TextStyleToggleButton
          active={text.strikethrough ?? false}
          ariaLabel={strikethroughMeta.ariaLabel}
          disabled={locked}
          icon={<Strikethrough aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => update({ strikethrough: !(text.strikethrough ?? false) })}
          tooltip={locked ? textPlacementCopy.unlockToStyle : strikethroughMeta.tooltip}
        />
        <TextStyleToggleButton
          active={(text.caps ?? 'none') === 'all'}
          ariaLabel={(text.caps ?? 'none') === 'all' ? 'Turn all caps off' : 'Turn all caps on'}
          disabled={locked}
          icon={<CaseUpper aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => update({ caps: (text.caps ?? 'none') === 'all' ? 'none' : 'all' })}
          tooltip={locked ? textPlacementCopy.unlockToStyle : (text.caps ?? 'none') === 'all' ? 'All caps is enabled; click to paint the characters as typed.' : 'Paint every character as a capital. The stored text keeps its own case.'}
        />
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
        </div>
        <div className="flex flex-wrap gap-1">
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
          {filteredBuiltInTextStylePresets.map((preset) => {
            const presetMeta = textStylePresetButtonMeta(preset);

            return (
              <TooltipButton
                className="focus-ring min-h-7 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
                disabled={locked}
                key={preset.id}
                label={presetMeta.ariaLabel}
                onClick={() => runInspectorEdit(() => applyTextStylePreset(preset.id))}
                tooltip={locked ? textPlacementCopy.unlockToStyle : presetMeta.tooltip}
              >
                {preset.label}
              </TooltipButton>
            );
          })}
          {filteredCustomTextStylePresets.map((preset) => {
            const presetMeta = textStylePresetButtonMeta(preset);

            return (
            <span
              className="inline-flex h-6 items-center rounded bg-accent-muted text-[11px] text-secondary"
              key={preset.id}
              data-type-preset-id={preset.id}
            >
              <TooltipButton
                className="focus-ring h-full rounded-l pl-2 pr-1 text-primary transition-colors duration-150 ease-pro hover:text-accent-hover"
                disabled={locked}
                label={presetMeta.ariaLabel}
                onClick={() => runInspectorEdit(() => applyTextStylePreset(preset.id))}
                tooltip={locked ? textPlacementCopy.unlockToStyle : presetMeta.tooltip}
              >
                {preset.label}
              </TooltipButton>
              <Tooltip content={'Delete ' + preset.label} side="bottom">
                <button
                  aria-label={'Delete ' + preset.label}
                  className="focus-ring grid h-full w-5 place-items-center rounded-r text-muted transition-colors duration-150 ease-pro hover:text-danger"
                  onClick={() => textPreset.openDelete(preset.id)}
                  type="button"
                >
                  ×
                </button>
              </Tooltip>
            </span>
            );
          })}
          <Tooltip content="Save this text layer's typography as a reusable preset" side="bottom">
            <button
              className="btn btn-quiet focus-ring mo-press h-6 rounded bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              onPointerDown={event => { if (contentComposingRef.current || contentBlurPendingRef.current || contentDraftRef.current?.retainAfterRefusal) event.preventDefault(); }}
              onClick={textPreset.open}
              type="button"
            >
              + Save Type
            </button>
          </Tooltip>
          </div>
        </div>
      </InspectorInlineDisclosure>
      <InspectorInlineDisclosure
        id="text-handoff"
        onOpenChange={onTextHandoffOpenChange}
        open={textHandoffOpen}
        summary={handoffDetail}
        title="Developer handoff"
      >
        <div className="px-3 pb-3">
          <div className="mb-1.5 grid grid-cols-[minmax(0,1fr)_104px] items-center gap-2">
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-normal text-muted">Text snippet</div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-secondary">{handoffDetail}</div>
            </div>
            <Select
              label="Text handoff format"
              onChange={(value) => setHandoffFormat(value as TextLayerClipboardFormat)}
              options={TEXT_HANDOFF_FORMAT_OPTIONS}
              value={handoffFormat}
            />
          </div>
          <pre
            aria-label="Text handoff preview"
            className="max-h-28 overflow-auto whitespace-pre-wrap break-words rounded bg-inset p-2 font-mono text-[11px] leading-4 text-secondary"
            role="group"
          >
            {handoffPayload.text}
          </pre>
          <button
            className="focus-ring mt-1.5 inline-flex min-h-8 w-full items-center justify-center gap-1.5 rounded bg-control-fill text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
            onClick={() => void copyTextFormat(handoffFormat)}
            type="button"
          >
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
            Copy {TEXT_HANDOFF_FORMAT_OPTIONS.find((option) => option.value === handoffFormat)?.label ?? 'Snippet'}
          </button>
        </div>
      </InspectorInlineDisclosure>
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" className="text-[12px] text-secondary">{textPreset.notice}</p>
      <TextStylePresetWorkspace review={textPreset.review} onNameChange={textPreset.changeName} onSave={textPreset.save}
        onRefresh={textPreset.refresh} onClose={textPreset.close} onShow={() => textPreset.show(showSavedType)} />
      <ConfirmDialog key={textPreset.deletion?.visit ?? 'closed-type-delete'}
        body={deleteStylePresetText(textPreset.deletion?.label ?? '')} confirmLabel={STYLE_PRESET_COPY.delete}
        onConfirm={textPreset.confirmDelete} onOpenChange={open => { if (!open && textPreset.deletion) textPreset.closeDelete(textPreset.deletion.visit); }}
        open={textPreset.deletion !== null} title={STYLE_PRESET_COPY.deleteTypeTitle} />
    </>
  );
}

/**
 * The Inspector's one labelled text action: *Rasterize text layer*.
 *
 * The four framing actions (center, fit, fit width, to selection) sit above it as one row
 * of icon buttons whose tooltip and accessible name are the same full name (a 288 px
 * dock cannot hold four labelled buttons in one row without truncating). Rasterizing is
 * different — it ends editable type — so it keeps a visible label, and two things matter:
 *
 *  1. **The visible label IS the accessible name.** One `label` prop feeds both, so WCAG
 *     2.5.3 (Label in Name) holds by construction.
 *  2. **`destructive` tints at rest, not only on hover.** Colour alone would be a WCAG
 *     1.4.1 problem, so the caller also separates this button behind a rule and a plain
 *     sentence saying what rasterizing costs. The hover treatment
 *     (`hover:bg-danger-surface hover:text-danger`) is the same one
 *     ProjectPanel, ProjectDetail, and SyncControls use for a secondary destructive
 *     control. `min-h-7` (not `h-7`) means a wide font stack wraps instead of clipping.
 */
function TextQuickAction({
  destructive = false,
  disabled = false,
  icon,
  label,
  onClick,
  tooltip,
}: {
  destructive?: boolean;
  disabled?: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  tooltip: string;
}) {
  return (
    <TooltipButton
      className={clsx(
        'focus-ring inline-flex min-h-8 w-full items-center justify-start gap-1.5 rounded bg-control-fill px-2 py-1 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro [@media(pointer:coarse)]:min-h-11',
        // TooltipButton appends its own `hover:` colours when disabled, and two
        // `hover:` classes of equal specificity resolve by stylesheet order, not
        // by which one is written last here. Dropping the danger hover while disabled
        // keeps that outcome out of Tailwind's hands.
        !disabled && (destructive
          ? 'hover:bg-danger-surface hover:text-danger'
          : 'hover:bg-control-fill-hover hover:text-primary'),
      )}
      disabled={disabled}
      label={label}
      onClick={onClick}
      tooltip={tooltip}
    >
      <span
        aria-hidden="true"
        className={clsx('grid h-3.5 w-3.5 shrink-0 place-items-center', destructive && 'text-danger')}
      >
        {icon}
      </span>
      <span className="min-w-0">{label}</span>
    </TooltipButton>
  );
}

/** A clear button that unmounts with its own click seats focus in its search field first, as SearchInput does for its ×. */
function clearSearchInto(ref: { current: HTMLInputElement | null }, clear: () => void): void {
  try { ref.current?.focus({ preventScroll: true }); } catch { /* Clearing still runs if focus is refused. */ }
  clear();
}

function lookPresetAuditionTooltip(preset: OpPreset): string {
  const count = validOpPresetNodeCount(preset);
  return 'Preview ' + preset.label + ' · click or press Enter to apply '
    + count.toString() + ' editable adjustment ' + (count === 1 ? 'node' : 'nodes');
}

function LookPresetButton({
  children,
  className,
  disabled,
  label,
  onApply,
  onBlur,
  onFocus,
  onKeyDown,
  onPointerCancel,
  onPointerDown,
  onPointerEnter,
  onPointerLeave,
  presetId,
  previewing,
  tooltip,
}: {
  children: ReactNode;
  className: string;
  disabled: boolean;
  label: string;
  onApply: () => void;
  onBlur: () => void;
  onFocus: (event: FocusEvent<HTMLButtonElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onPointerCancel: () => void;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerEnter: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerLeave: () => void;
  presetId: string;
  previewing: boolean;
  tooltip: string;
}) {
  const controlClassName = clsx(
    className,
    previewing && 'border-accent-muted bg-accent-surface text-accent-hover',
    disabled && 'cursor-not-allowed opacity-40 hover:text-muted',
  );

  if (disabled) {
    return (
      <Tooltip content={tooltip} side="bottom">
        <span
          aria-disabled="true"
          aria-label={label}
          className={controlClassName}
          data-look-preset-id={presetId}
          data-look-previewing="false"
          role="button"
          tabIndex={0}
        >
          {children}
        </span>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={tooltip} side="bottom">
      <button
        aria-describedby={LOOK_PRESET_AUDITION_HELP_ID}
        aria-label={label}
        className={controlClassName}
        data-look-preset-id={presetId}
        data-look-previewing={previewing ? 'true' : 'false'}
        onBlur={onBlur}
        onClick={onApply}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        onPointerCancel={onPointerCancel}
        onPointerDown={onPointerDown}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        type="button"
      >
        {children}
      </button>
    </Tooltip>
  );
}

function TextStyleToggleButton({
  active,
  ariaLabel,
  disabled = false,
  icon,
  onClick,
  tooltip,
}: {
  active: boolean;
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
          'focus-ring grid h-7 flex-1 place-items-center rounded text-[12px] transition-colors duration-150 ease-pro',
          active ? 'bg-accent-muted text-primary' : 'bg-control-fill text-secondary',
          disabled ? 'cursor-not-allowed opacity-40' : !active && 'hover:bg-control-fill-hover hover:text-primary',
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

// ── 6. Layer-style registry and stack ────────────────────────────────────────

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

interface LayerStyleSliderControlProps {
  admitEdit: () => boolean;
  accessibleLabel: string;
  spec: StyleParamSpec;
  styleId: string;
  value: number;
  defaultValue?: number;
  onSet: (value: number, options?: LayerStyleParamGestureOptions) => void;
}

/** Themed numeric row for a layer-style param, mirroring the Effect node editor's ScalarSliderControl. */
function LayerStyleSliderControl({ accessibleLabel, admitEdit, spec, styleId, value: storedValue, defaultValue: storedDefault, onSet: setStored }: LayerStyleSliderControlProps) {
  // Every control below works in display units; only the write divides back to the stored value.
  const scale = spec.scale ?? 1;
  const toDisplay = (stored: number) => (scale === 1 ? stored : Number((stored * scale).toFixed(6)));
  const step = toDisplay(spec.step ?? 1);
  const value = toDisplay(storedValue);
  // A scaled style can sit past the slider's usual end; the range widens to it and holds while this control lives.
  const heldRange = useRef(undefined as { min: number; max: number } | undefined);
  const { min, max } = heldRange.current = layerStyleSliderRange(toDisplay(spec.min ?? 0), toDisplay(spec.max ?? 100), value, heldRange.current);
  const defaultValue = storedDefault === undefined ? undefined : toDisplay(storedDefault);
  const onSet = useCallback((next: number, options?: LayerStyleParamGestureOptions) => {
    setStored(scale === 1 ? next : next / scale, options);
  }, [scale, setStored]);
  const stepDecimals = (String(step).split('.')[1] ?? '').length;
  const format = spec.suffix ? (next: number) => String(Number(next.toFixed(stepDecimals))) : formatNumber;
  // The document as it was when this gesture began. `runDocumentCommand` retains it as the merged
  // command's undo target, so a whole drag collapses to one history entry that returns to the
  // pre-drag look rather than to the penultimate step. Copied from BlendIfWidget, the shipped
  // answer for exactly this shape.
  const gesture = useRef<{ key: string; undoDocument: Document } | null>(null);
  // Owner changes remount this control, so its first drag must not reuse the previous mount's :1 key.
  const [gestureInstanceId] = useState(() => createId('style-gesture'));
  const gestureId = useRef(0);
  // Why a typed figure became the field's min or max, until the next typed commit.
  const [clampNotice, setClampNotice] = useState(null as string | null);

  const write = useCallback((next: number) => {
    if (!admitEdit()) {
      gesture.current = null;
      return;
    }
    if (!gesture.current) {
      const document = useEditorStore.getState().document;

      if (!document) {
        return;
      }

      gestureId.current += 1;
      gesture.current = {
        key: layerStyleParamCoalesceKey(styleId, spec.name, gestureId.current) + ':' + gestureInstanceId,
        undoDocument: document,
      };
    }

    onSet(next, { coalesceKey: gesture.current.key, undoDocument: gesture.current.undoDocument });
  }, [admitEdit, gestureInstanceId, onSet, spec.name, styleId]);

  // The ref IS the open gesture, so clearing it ends one. A new scrub must also close anything
  // a cancelled pointer left open, which is why `begin` and `commit` are the same act here.
  const endGesture = useCallback(() => {
    gesture.current = null;
  }, []);

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-muted">
        <span>{spec.label}</span>
        <ScrubValue
          begin={endGesture}
          className="-mr-1"
          commit={endGesture}
          defaultValue={defaultValue}
          format={format}
          label={spec.label}
          max={max}
          min={min}
          pointerOnly
          preview={write}
          step={step}
          suffix={spec.suffix ?? ''}
          value={value}
        />
      </div>
      <div className="grid grid-cols-[1fr_68px] items-center gap-2">
        <Slider
          label={accessibleLabel}
          max={max}
          min={min}
          onChange={write}
          onCommit={endGesture}
          step={step}
          value={value}
        />
        {/* The row above prints the label; a visible copy here overflowed the 68 px cell and pushed the Inspector sideways. */}
        <DraftNumberInput
          aria-label={accessibleLabel}
          label=""
          max={max}
          min={min}
          onClamp={(typed, committed) => setClampNotice(clampNoticeText(spec.label, typed, committed, spec.suffix?.trim()))}
          onCommit={(next) => {
            setClampNotice(null);
            // A settled numeric edit gets its own history entry after any pointer gesture.
            endGesture();
            if (admitEdit()) onSet(next);
          }}
          step={step}
          value={value}
        />
      </div>
      <ClampNotice text={clampNotice} />
    </div>
  );
}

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
  const lastWritten = useRef<string | null>(null);
  // Owner changes remount this control, so its first pick must not reuse the previous mount's :1 key.
  const [gestureInstanceId] = useState(() => createId('style-gesture'));
  const gestureId = useRef(0);

  const endGesture = useCallback(() => {
    gesture.current = null;
    lastWritten.current = null;
  }, []);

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
    lastWritten.current = next;
    onSet(next, { coalesceKey: openGesture.key, undoDocument: openGesture.undoDocument });
    const after = useEditorStore.getState();
    openGesture.owned = { document: after.document, history: after.history, replacementEpoch: after.documentReplacementEpoch };
  }, [admitEdit, endGesture, gestureInstanceId, onSet, param, styleId]);

  return (
    <div className="flex h-7 items-center gap-2 rounded bg-control-fill px-2">
      <PickerSwatch hideLabel label={accessibleLabel} onChange={write} onOpenChange={(open) => { if (!open) endGesture(); }} value={value} />
      <span className="font-mono text-[11px] uppercase text-secondary">{value}</span>
    </div>
  );
}

function LayerStylesSection({ active, layer }: { active: boolean; layer: Layer }) {
  const actions = useCanvasActions();
  const { admitEdit, runEdit } = inlineTextDraftAdmission(actions);
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const addLayerStyle = useEditorStore((state) => state.addLayerStyle);
  const applyLayerStylePreset = useEditorStore((state) => state.applyLayerStylePreset);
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
  const saveStyleMeta = layerStylePresetSaveMeta(styleCount);
  const enabledStyleCount = styles.filter((style) => style.enabled).length;
  const layerStylesToggle = layerStyleStackToggleMeta(layer.name, styleCount, enabledStyleCount);
  const LayerStylesToggleIcon = layerStylesToggle.nextEnabled ? Eye : EyeOff;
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
  useEffect(() => {
    if (!styleAddPopoverOpen) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      styleSearchInputRef.current?.focus();
      styleSearchInputRef.current?.select();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [styleAddPopoverOpen]);

  useEffect(() => {
    if (!styleAddPopoverOpen) {
      return;
    }

    const activeStillVisible = activeStyleType ? filteredStyleOptions.some((option) => option.type === activeStyleType) : false;
    const nextActiveType = activeStillVisible ? activeStyleType : (filteredStyleOptions[0]?.type ?? null);

    if (nextActiveType !== activeStyleType) {
      setActiveStyleType(nextActiveType);
    }
  }, [activeStyleType, filteredStyleOptions, styleAddPopoverOpen]);

  useEffect(() => {
    if (!styleAddPopoverOpen || !activeStyleType) {
      return;
    }

    activeStyleButtonRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeStyleType, styleAddPopoverOpen]);

  const closeStyleAddPopover = () => {
    setStyleAddPopoverOpen(false);
    setActiveStyleType(null);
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
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-secondary">Styles on this layer</span>
        <div className="flex items-center gap-1">
          <TooltipIconButton
            active={layerStylesToggle.active}
            className="h-6 w-6"
            disabled={styleCount === 0}
            label={layerStylesToggle.ariaLabel}
            onClick={() => runEdit(() => setLayerStylesEnabled(layer.id, layerStylesToggle.nextEnabled))}
            side="bottom"
            size="sm"
            tooltip={layerStylesToggle.tooltip}
          >
            <LayerStylesToggleIcon aria-hidden="true" className="h-3 w-3" />
          </TooltipIconButton>
          <AddPopover
            contentClassName="z-50 w-[278px] rounded bg-panel-raised p-2 text-[12px] text-primary shadow-xl shadow-black/30"
            iconClassName="h-3 w-3"
            label="Add layer style"
            open={styleAddPopoverOpen}
            onOpenChange={(open) => {
              setStyleAddPopoverOpen(open);
              if (!open) {
                setActiveStyleType(null);
              }
            }}
            triggerClassName="focus-ring inline-flex min-h-7 items-center gap-1 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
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
                        className="focus-ring grid h-5 w-5 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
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
                    <div className="rounded bg-inset px-3 py-5 text-center">
                      <Search aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
                      <div className="text-[12px] font-medium text-secondary">{styleEmptyState.title}</div>
                      <div className="mx-auto mt-1 max-w-[210px] text-[11px] leading-4 text-muted">{styleEmptyState.body}</div>
                      <button
                        className="btn btn-quiet focus-ring mo-press mt-3 min-h-8 rounded bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                        onClick={() => clearSearchInto(styleSearchInputRef, () => setStyleSearch(''))}
                        type="button"
                      >
                        {styleEmptyState.actionLabel}
                      </button>
                    </div>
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

      <SearchInput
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
      />

      <div className="flex flex-wrap gap-1">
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
        {filteredBuiltInLayerStylePresets.map((preset) => {
          const presetMeta = layerStylePresetButtonMeta(preset);

          return (
            <TooltipButton
              className="focus-ring min-h-7 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
              key={preset.id}
              label={presetMeta.ariaLabel}
              onClick={() => runEdit(() => applyLayerStylePreset(preset.id))}
              tooltip={presetMeta.tooltip}
            >
              {preset.label}
            </TooltipButton>
          );
        })}
        {filteredCustomLayerStylePresets.map((preset) => {
          const presetMeta = layerStylePresetButtonMeta(preset);

          return (
            <span
              className="inline-flex h-6 items-center rounded bg-accent-muted text-[11px] text-secondary"
              key={preset.id}
              data-fx-preset-id={preset.id}
            >
              <TooltipButton
                className="focus-ring h-full rounded-l pl-2 pr-1 text-primary transition-colors duration-150 ease-pro hover:text-accent-hover"
                label={presetMeta.ariaLabel}
                onClick={() => runEdit(() => applyLayerStylePreset(preset.id))}
                tooltip={presetMeta.tooltip}
              >
                {preset.label}
              </TooltipButton>
              <Tooltip content={'Delete ' + preset.label} side="bottom">
                <button
                  aria-label={'Delete ' + preset.label}
                  className="focus-ring grid h-full w-5 place-items-center rounded-r text-muted transition-colors duration-150 ease-pro hover:text-danger"
                  onClick={() => stylePreset.openDelete(preset.id)}
                  type="button"
                >
                  ×
                </button>
              </Tooltip>
            </span>
          );
        })}
        <TooltipButton
          className="focus-ring h-6 rounded bg-control-fill px-2 text-[11px] text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary"
          disabled={saveStyleMeta.disabled}
          label={saveStyleMeta.ariaLabel}
          onClick={stylePreset.open}
          tooltip={saveStyleMeta.tooltip}
        >
          + Save styles
        </TooltipButton>
      </div>

      {styles.length === 0 ? (
        <div className="rounded bg-inset px-3 py-4 text-center">
          <Sparkles aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
          <div className="text-[12px] font-medium text-secondary">No layer styles yet</div>
          <div className="mx-auto mt-1 max-w-[220px] text-[11px] leading-4 text-muted">
            Add a common finish, or use presets for full style stacks.
          </div>
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {EMPTY_LAYER_STYLE_QUICK_STARTS.map((option) => (
              <button
                className="btn btn-quiet focus-ring mo-press min-h-8 rounded bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                key={option.type}
                onClick={() => runEdit(() => addLayerStyle(option.type))}
                type="button"
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        styles.map((style, index) => {
          const styleLabel = LAYER_STYLE_LABELS[style.type];
          const sameTypeStyles = styles.filter((candidate) => candidate.type === style.type);
          const sameTypePosition = sameTypeStyles.findIndex((candidate) => candidate.id === style.id) + 1;
          const styleIdentity = sameTypeStyles.length > 1 ? styleLabel + ' ' + sameTypePosition.toString() : styleLabel;
          const toggleStyleLabel = (style.enabled ? 'Disable ' : 'Enable ') + styleIdentity;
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

          return (
            <section
              aria-label={styleIdentity + ' layer style'}
              className={clsx(
                'relative rounded bg-inset p-2 transition-opacity duration-150 ease-pro',
                draggingStyleId === style.id && 'opacity-50',
              )}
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
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1">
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
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-medium text-primary">{styleIdentity}</div>
                    <div className="truncate text-[11px] text-muted">{layerStyleMetaText(style)}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1 [@media(pointer:coarse)]:grid [@media(pointer:coarse)]:grid-cols-3 [@media(pointer:coarse)]:gap-1">
                  <Tooltip content={moveStyleUpLabel} side="left">
                    <button
                      aria-label={moveStyleUpLabel}
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-primary disabled:pointer-events-none disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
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
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-primary disabled:pointer-events-none disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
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
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-primary disabled:pointer-events-none disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                      disabled={styleAtDefault}
                      onClick={() => runEdit(() => resetLayerStyleParams(layer.id, style.id))}
                      type="button"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                  <Tooltip content={toggleStyleLabel} side="left">
                    <button
                      aria-label={toggleStyleLabel}
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                      onClick={() => runEdit(() => toggleLayerStyle(style.id))}
                      type="button"
                    >
                      {style.enabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                  </Tooltip>
                  <Tooltip content={duplicateStyleLabel} side="left">
                    <button
                      aria-label={duplicateStyleLabel}
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                      onClick={() => runEdit(() => duplicateLayerStyle(style.id))}
                      type="button"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                  <Tooltip content={deleteStyleLabel} side="left">
                    <button
                      aria-label={deleteStyleLabel}
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-danger [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                      onClick={() => runEdit(() => deleteLayerStyle(style.id))}
                      type="button"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                </div>
              </div>
              <div className="space-y-1.5">
                {STYLE_PARAM_SPECS[style.type].map((spec) => {
                  const value = style.params[spec.name];

                  if (spec.kind === 'color') {
                    const hex = typeof value === 'string' ? value : '#000000';
                    return (
                      <div className="grid grid-cols-[64px_1fr] items-center gap-2" key={spec.name}>
                        <span className="text-[11px] text-muted">{spec.label}</span>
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
                      <div className="grid grid-cols-[64px_1fr] items-center gap-2" key={spec.name}>
                        <span className="text-[11px] text-muted">{spec.label}</span>
                        <Select label={styleIdentity + ' ' + spec.label} onChange={(next) => runEdit(() => setLayerStyleParam(style.id, spec.name, next))} options={spec.options ?? []} value={typeof value === 'string' ? value : ''} />
                      </div>
                    );
                  }

                  const numeric = typeof value === 'number' ? value : 0;
                  const numericDefault = typeof styleDefaults[spec.name] === 'number' ? (styleDefaults[spec.name] as number) : undefined;
                  return (
                    <LayerStyleSliderControl
                      accessibleLabel={styleIdentity + ' ' + spec.label}
                      admitEdit={admitEdit}
                      defaultValue={numericDefault}
                      key={JSON.stringify([documentId, layer.id, style.id, spec.name])}
                      onSet={(next, options) => setLayerStyleParam(style.id, spec.name, next, options)}
                      spec={spec}
                      styleId={style.id}
                      value={numeric}
                    />
                  );
                })}
              </div>
            </section>
          );
        })
      )}
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" className="px-3 text-[12px] text-secondary">{stylePreset.notice}</p>
      <LayerStylePresetWorkspace review={stylePreset.review} onNameChange={stylePreset.changeName} onSave={stylePreset.save}
        onRefresh={stylePreset.refresh} onClose={stylePreset.close} onShow={() => stylePreset.show(showSavedFX)}
        paramLabel={(type, name) => STYLE_PARAM_SPECS[type].find(spec => spec.name === name)?.label ?? name} />
      <ConfirmDialog key={stylePreset.deletion?.visit ?? 'closed-fx-delete'}
        body={deleteStylePresetText(stylePreset.deletion?.label ?? '')} confirmLabel={STYLE_PRESET_COPY.delete}
        onConfirm={stylePreset.confirmDelete} onOpenChange={open => { if (!open && stylePreset.deletion) stylePreset.closeDelete(stylePreset.deletion.visit); }}
        open={stylePreset.deletion !== null} title={STYLE_PRESET_COPY.deleteFXTitle} />
    </>
  );
}

// ── 7. Effect rows and node editor ───────────────────────────────────────────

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
  onSelect: () => void;
  onToggle: () => void;
  reorderDisabled: boolean;
  soloing: boolean;
  total: number;
}

function EffectRow({ active, browsing, dragging, dropIndicator, index, known, label, layerId, meta, node, onDragEnd, onDragLeave, onDragOver, onDragStart, onDrop, onSelect, onToggle, reorderDisabled, soloing, total }: EffectRowProps) {
  const selectLabel = effectWorkspaceActionLabel('select', label);
  const unavailable = node.disabledReason === 'missing-lut-asset' && !node.enabled;
  const toggleLabel = effectWorkspaceToggleLabel(label, node.enabled, unavailable);
  const VisibilityIcon = node.enabled ? Eye : EyeOff;
  const positionId = 'inspector-effect-position-' + node.id;

  return (
    <div
      className={clsx(
        'relative grid min-h-[38px] grid-cols-[22px_minmax(0,1fr)_28px] items-center gap-1 border-b border-border px-2 py-1.5 last:border-b-0 [@media(pointer:coarse)]:grid-cols-[22px_minmax(0,1fr)_44px]',
        'transition-colors duration-150 ease-pro hover:bg-hover',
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
      <Tooltip content={effectStackPositionText(index + 1, total)} side="left">
        <span className="numeric text-center text-[11px] text-secondary">{index + 1}</span>
      </Tooltip>
      <Tooltip content={selectLabel} side="left">
        <button aria-describedby={positionId} aria-current={active ? 'true' : undefined} aria-label={selectLabel} className="focus-ring min-w-0 rounded px-1 text-left [@media(pointer:coarse)]:min-h-11" data-effect-select-id={node.id} type="button">
          <span className="sr-only" id={positionId}>{effectStackPositionText(index + 1, total)}</span>
          <span className="block truncate text-[12px] font-medium text-primary">{label}</span>
          <span className="block truncate text-[11px] text-secondary"><LiveEffectRowMeta known={known} layerId={layerId} meta={meta} node={node} />{soloing ? ' · ' + EFFECT_WORKSPACE_COPY.solo : ''}</span>
        </button>
      </Tooltip>
      <TooltipIconButton
        active={!node.enabled}
        className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        disabled={unavailable}
        label={toggleLabel}
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
        side="left"
        size="sm"
        tooltip={unavailable ? EFFECT_WORKSPACE_COPY.lutUnavailableTooltip : toggleLabel}
      >
        <VisibilityIcon aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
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

/**
 * Memoised with stable props and reads the live opacity itself: a parameter drag tick leaves
 * it alone, and an opacity drag tick re-renders only this row, not the node editor.
 */
const EffectOpacityControls = memo(function EffectOpacityControls({ createGesture, layerId, nodeId, setEffectOpacity }: EffectOpacityControlsProps) {
  const opacity = useLiveEffectOpacity(layerId, nodeId) ?? 1;
  const opacityPercent = effectOpacityPercent({ opacity });
  return <>
    <div className="flex items-center justify-between text-[11px] text-muted">
      <EffectParameterLabel createGesture={createGesture} defaultValue={1} label="Strength" value={opacity} />
      <span className="numeric text-secondary">{opacityPercent}%</span>
    </div>
    <div className="mt-1 grid grid-cols-[1fr_56px] items-center gap-2">
      <EffectDraftSlider
        createGesture={createGesture}
        label="Effect strength"
        max={1}
        min={0}
        step={0.01}
        value={opacity}
      />
      <EffectNumberInput createGesture={mapEffectGesture(createGesture, (next: number) => next / 100)}
        label="Effect strength percent" max={100} min={0}
        onSet={value => setEffectOpacity(layerId, nodeId, clampFinite(value, 0, 100) / 100)}
        step={1} value={opacityPercent} />
    </div>
  </>;
});

function LutFileLine({ lutAssets, node }: { lutAssets: DocumentLutAssets | undefined; node: AdjustmentNode }) {
  const assetId = typeof node.params.assetId === 'string' ? node.params.assetId : '';
  const asset = assetId && lutAssets && Object.prototype.hasOwnProperty.call(lutAssets, assetId) ? lutAssets[assetId] : undefined;
  return (
    <div className="flex items-baseline justify-between gap-2 py-1 text-[11px]">
      <span className="shrink-0 text-muted">{EFFECT_WORKSPACE_COPY.lutFile}</span>
      <span className="min-w-0 truncate text-secondary" title={asset?.title ?? undefined}>
        {asset?.title || EFFECT_WORKSPACE_COPY.lutUntitled}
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
  if (!hasOp(node.type)) return null;
  const definition = getOpDefinition(node.type);
  const rangeLayout = rangeAdjustmentLayout(node, definition);

  return (
    <div className="min-h-0"
      onCompositionStartCapture={() => { rangeComposingRef.current = true; }}
      onCompositionEndCapture={() => { rangeComposingRef.current = false; }}>
      <div className="space-y-3 pb-2">
        {tone.composite ? <div className="text-[11px] text-secondary">{LEVELS_INLINE_COPY.compositeSource}</div> : null}
        {node.type === '3d-lut' ? (
          // The LUT reference is set only by importing a file. Its registry params are choices
          // whose one option is "none", so rendering them would offer a one-click unlink.
          <LutFileLine lutAssets={lutAssets} node={node} />
        ) : definition.params.length === 0 ? (
          <p className="py-2 text-[11px] text-secondary">
            {EFFECT_WORKSPACE_COPY.noSettings}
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
            skip="space"
            specs={definition.params}
          />
        )}
      </div>
      <AdjustmentDisclosure id="secondary">
        <EffectOpacityControls createGesture={gestures.opacity} layerId={layerId} nodeId={nodeId}
          setEffectOpacity={setEffectOpacity} />
        {definition.params.filter(spec => spec.name === 'space').map(spec => <ParamControl
          createGesture={gestures.parameter} histogram={histogram} key={spec.name} node={node}
          setParam={setParam} spec={spec} />)}
      </AdjustmentDisclosure>
    </div>
  );
}
