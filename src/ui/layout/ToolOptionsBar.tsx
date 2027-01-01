import { combineModeWithSelection, resolveModifierCombineMode } from '@/lib/selection/selectionInteraction';
import { altKeyLabel } from '@/lib/shell/cloneSourceRoutes';
import { useHeldCombineMode } from '@/lib/selection/heldCombineMode';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { paintForegroundColor, paintBackgroundColor } from '@/state/slices/workspaceSlice';
import { createContext, Fragment, Suspense, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, ArrowLeftRight, Bold, Check, ChevronDown, Copy, Italic, Plus, RotateCcw, Upload } from 'lucide-react';
import { NewLayer } from '@/ui/icons/glyphs/layer';
import { ReadableText as ReadableTextGlyph } from '@/ui/icons/glyphs/text';
import { FindSpecks } from '@/ui/icons/glyphs/extra-slim-options';
import { openFindSpecks } from '@/ui/canvas/findSpecksState';
import { Trash2 } from '@/ui/icons/startupIcons';
import { BrushGlyph, PointGlyph } from '@/ui/primitives/askAreaGlyphs';
import { clsx } from 'clsx';

import { HEAL_AUTOMATIC_MAX_DIAMETER, HEAL_HARDNESS_MAX, HEAL_MAX_DIAMETER, healEffectiveDiameter, healEffectiveHardness } from '@/lib/shell/healReadout';
import { clonePaintLayerIsEligible, cloneSourcePoint } from '@/lib/shell/cloneSource';
import { CropOverlaySelect, CropSessionOptions } from './CropSessionOptions';
import { MARQUEE_RATIO_PRESETS } from '@/tools/cropPresets';
import { selectCropPreset } from '@/lib/command/cropPresetCommands';
import { fontWeightChoices, fontWeightName } from '@/lib/shell/fontWeights';
import { getLocalFontSessionSnapshot, subscribeLocalFontSession } from '@/lib/shell/localFontSession';
import { textStyleSummary, wholeTextStyle } from '@/lib/text/textRunFormatting';
import { linearToSrgbChannel, rgbaToHex } from '@/lib/color/color';
import type { BlendMode } from '@/model/types';
import type { SelectionCombineMode } from '@/model/Selection';
import { activeLayerOf, findLayerById, type TextContent } from '@/model/Layer';
import { DEFAULT_GRADIENT_STOPS, normalizeGradientStops, sampleGradientStops } from '@/tools/paint/gradient';
import { GRADIENT_PRESETS, instantiateGradientPreset } from '@/tools/paint/gradientPresets';
import type { GradientBlendSpace, GradientColorMode, GradientShape, GradientStop, LiquifyMode, SelectCriterion } from '@/model/ToolValueTypes';
import { sameRamp } from '@/lib/shell/gradientChoices';
import { clipboardErrorMessage, copyHexColorToClipboard } from '@/lib/clipboard/clipboardText';
import { MAX_CUSTOM_BRUSH_TIPS, type StoredBrushTip } from '@/lib/shell/brushTipLibrary';
import { decodeBrushTipPngFile, decodeStoredBrushTip } from '@/lib/shell/brushTipImages';
import { EDITOR_ACTION_ERROR_COPY as EDITOR_ERROR } from '@/ui/canvas/editorActionErrorCopy';
import { SHORTCUTS, ariaKeyShortcut } from '@/lib/shell/keymap';
import { TEXT_STYLE_PRESETS, type TextStylePreset } from '@/lib/text/textStylePresets';
import { readableTextOf, type ReadableText as ReadableTextState } from '@/lib/text/readableText';
import { alignmentInPlace, textStylePatchForPhoto, type PhotoForTextStyle } from '@/lib/text/textStyleOnPhoto';
import { textStyleInUse, textStylePatchToToolOptions } from '@/lib/text/textToolStyle';
import { QUICK_MASK_REFUSAL_HINT } from '@/lib/shell/statusHints';
import { QUICK_MASK_OTHER_TOOL_HINT, QUICK_MASK_PAINT_HINT, QUICK_MASK_REFUSED_TOOL_IDS, maskHintState, toolTooltipMeta } from '@/lib/shell/statusHintText';
import { finishAskAreaMarking, useAskAreaHint } from './askAreaHint';
import { layerSetTarget } from '@/lib/layer/layerSetTransform';
import { toolPressRefusal } from '@/ui/canvas/hooks/toolPressBlock';
import { isSteadyEnabled, steadySwitchProps } from '@/ui/canvas/hand/steadyOptions';
import { MaskTintSwatches } from '@/ui/canvas/overlay/MaskTintSwatches';
import { QUICK_SELECT_SIZE_MAX, QUICK_SELECT_SIZE_MIN } from '@/lib/shell/toolSizeLimits';
import { toolHasFamily } from '@/model/toolRegistry';
import { PhotoOnItsWay } from './PhotoOnItsWay';
import { ShapeSelectionHost } from './ShapeSelectionHost';
import { SHAPE_SELECTION_COPY } from './shapeSelectionCopy';
import { DirectSelectOptions, preloadVectorControls } from './vectorControls';
import { ViewOptions } from './ViewOptions';
import { GradientShapeGlyph, LayerColorSwatch, VectorPaintSwatch } from './OptionPieces';
import { createOneStepLayerEdit, type OneStepLayerEdit } from './oneStepLayerEdit';
import { useActivePenDraft } from '@/lib/text/activePenDraft';
import { TextBendHandle, TextBendOption } from './TextBendOption';
import { useNextShapeLook } from './useNextShapeLook';
import { CloneSourceArmToggle, CloneSourceStatus } from './CloneSourceControls';
import { CropFrameActions, GlyphAction, GlyphSegment, MoveAutoSelectControl, OptionSwitchButton, SubjectSelectActions } from './OptionGlyphControls';
import {
  BLUR_SHARPEN_GLYPHS, COMBINE_ICONS, CONNECTIVITY_GLYPHS, DODGE_BURN_GLYPHS, HEAL_GLYPHS, LASSO_GLYPHS, LIQUIFY_GLYPHS, MARQUEE_GLYPHS,
  PICK_TARGET_GLYPHS, SAMPLE_GLYPHS, SHAPE_ICONS, SOURCE_GLYPHS, SPONGE_GLYPHS, SPREAD_GLYPHS, TONE_GLYPHS,
} from './optionGlyphs';
import {
  bucketConnectivityToggleItems,
  bucketEdgeSwitchMeta,
  bucketSampleSourceToggleItems,
  bucketScopeToggleItems,
  BRUSH_SIZE_MAX,
  BRUSH_SIZE_MIN,
  LIQUIFY_SIZE_MAX,
  LIQUIFY_SIZE_MIN,
  cloneAlignmentToggleItems,
  cloneSampleSourceToggleItems,
  compactToolNumberMeta,
  geometryToolGuideIsSizeOnly,
  geometryToolGuideText,
  geometryToolGuideTooltip,
  gradientBlendSpaceToggleItems,
  lassoModeToggleItems,
  marqueeShapeToggleItems,
  newVectorPaint,
  paintToolFixedBehavior,
  pickerIntentMeta,
  pickerLayerSampleWarningMeta,
  pickerSampleSizeToggleItems,
  pickerSourceToggleItems,
  pickerTargetToggleItems,
  selectionModeToggleItems,
  magneticSampleSourceToggleItems,
  shapeKindToggleItems,
  shapeListChoice,
  shapeListOptions,
  shapeKindUsesSides,
  textAlignToggleItems,
  textStyleToggleMeta,
  toolSliderMeta,
  vectorFillSwitchMeta,
  vectorStrokeSwitchMeta,
  wandConnectivityToggleItems,
  wandEdgeSwitchMeta,
  wandPreviewSwitchMeta,
  wandSampleSourceToggleItems,
  quickSelectModeToggleItems,
  quickSelectSampleSourceToggleItems,
  wandScopeToggleItems,
} from '@/lib/shell/toolOptionControls';
import { pickerLastPickMeta } from '@/lib/shell/pickerLastPickMeta';
import { SAVED_PALETTE_SAVE_UNCONFIRMED_COPY } from '@/lib/shell/savedColors';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { useHistoryBrushRefusal, useHistoryBrushStepName } from '@/state/historyBrushStore';
import type { MarqueeAspectRatioPreset, BlurSharpenMode, BrushPressureMode, DodgeBurnMode, DodgeBurnRange, LassoMode, MarqueeShape, PickerSampleSize, PickerTarget, SpongeMode, SymmetryMode, ToolOptionsState } from '@/model/EditorValueTypes';
import { VECTOR_POLYGON_DEFAULT_SIDES, VECTOR_POLYGON_MAX_SIDES, VECTOR_POLYGON_MIN_SIDES, VECTOR_SHAPE_MAX_CORNER_RADIUS, type VectorShape } from '@/model/VectorContent';
import { MAX_ROW_STROKE_WIDTH, isLineShape, nextShapeColors } from '@/lib/vector/nextShapePaint';
import { maxCornerRadius, rectPathWithRadius, roundedRectOf } from '@/lib/vector/rectCorners';
import { changeShapeKind, clearDetachedShapeFrame, framedLayer, useDetachedShapeFrame } from '@/ui/canvas/madeFrame';
import { getStarterBrushTips, type BrushTip } from '@/tools/paint/brushTip';
import { MIXED_STYLE_MARK_CLASS } from '@/ui/primitives/mixedStyleMark';
import { useCanvasActions, useInlineTextScope, useInlineTextStyle } from '@/ui/canvas/CanvasActionsContext';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { FontBrowser } from '@/ui/panels/FontBrowser';
import { READABLE_TEXT_COPY, useReadableText } from '@/ui/panels/useReadableText';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { ColorSwatch, ConfirmDialog, DraftNumberInput, ScrubValue, Select, Separator, Slider, ToggleGroup, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import type { SliderKind } from '@/ui/primitives/sliderArt';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';

import { toolIcons } from './Toolbar';
import { BrushDabPreview, BrushStrokePreview } from './BrushStrokePreview';
import { loadRecentBrushTips, recentTipsFirst, rememberBrushTip, ROUND_TIP_ID } from '@/lib/recent/recentBrushTips';
import { retryableSurface } from './LazySurfaceBoundary';
import { TextStyleMenu } from './TextStyleMenu';
import { GHOST_OPTION_BUTTON_CLASS, MORE_OWN_LABEL_CLASS, toolOptionsBarCopy } from './toolOptionsBarCopy';
import { movableOptionGroups, nextOverflow, type ToolOptionsGroupId } from './toolOptionsOverflow';
import { useBadgePanelStore } from '@/ui/badges/badgePanelStore';
import { Badge } from '@/ui/icons/glyphs/badge';
import { ReadyShapesButton } from './ReadyShapesButton';
import { armReadyShape, pickedShapeKind, useReadyShapeArm } from './readyShapeArm';
import { useReadyShapeNumbers } from './useReadyShapeNumbers';
import { LineHeadsSegment, pathDirection, pathTakesHeads } from './LineHeadsSegment';
import { MoveSetSize } from './MoveSetPosition';
import { GradientStrip, gradientModeStops, gradientPreviewStops } from './GradientStrip';
import { ToolGeometryControls } from './ToolGeometryControls';
import { EachLayerSize, MoveAlignControls, MoveAlignMenu, MoveDistributeControls, useAlignReference } from './MoveArrangeControls';
import { countNoun, numberText, roundForDisplay } from '@/lib/shell/copyFormat';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { BUTTON_ICON_TOGGLE } from '@/ui/primitives/buttonStyles';
import { LazyMeasureOptionsBar } from '@/ui/canvas/measure/lazyMeasureOptionsBar';

/** Resting on a font shows it on all of the words; a draft's own selection is the draft's to know. */
const WHOLE_TEXT = { range: null } as const;

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Option Vocabularies             — Criteria, aspect ratios, and angle conversions feed the complete tool-control catalog.
//   2. Tool Options Orchestrator       — Active-tool derivation, handlers, and primary JSX share one store-backed closure.
//   3. Gradient Editor                 — Stops, presets, ordering, and color controls remain one editable ramp transaction.
//   4. Text Styling Controls           — Typography, presets, alignment, and style buttons share the text tool state.
//   5. Brush Tip Library               — Tip previews, imports, selection, and deletion remain coupled to brush state.
//   6. Status and Intent Guidance      — Fixed behavior, picker state, sampling warnings, and tool guides explain live options.
//   7. Vector Color and Numeric Primitives — Vector swatches and compact slider/number fields support the sections above.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Option Vocabularies ────────────────────────────────────────────────────

const GradientStopHandles = retryableSurface(async () => ({ default: (await import('./GradientStopHandles')).GradientStopHandles }), 'Gradient Stops', 'inline');
const BrushTipAngleDial = retryableSurface(async () => ({ default: (await import('./BrushTipAngleDial')).BrushTipAngleDial }), 'Tip Angle', 'inline');

/** Tool popovers are popovers, not modals: the elevated surface without a DialogIconTile header. */
const POPOVER_SURFACE_CLASS = 'z-dialog max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-16px)] rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in';
const POPOVER_QUIET_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex items-center rounded bg-button-fill text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover';
/** One width for the Hardness slider and for the words that stand in for it, so Opacity starts at the same x after either. */
const HARDNESS_SLOT_CLASS = 'w-[10.625rem]';
const POPOVER_ACTIVE_ROW_CLASS = 'bg-accent-surface text-primary';

const criteria = toolOptionsBarCopy.selectCriteria.map((criterion) => ({ ...criterion }));

function nextGradientStopId(stops: readonly GradientStop[]): string {
  const prefix = `gradient-stop-${Date.now().toString(36)}`;
  const ids = new Set(stops.map((stop) => stop.id));
  let id = prefix;
  let suffix = 0;

  while (ids.has(id)) {
    suffix += 1;
    id = `${prefix}-${suffix.toString(36)}`;
  }

  return id;
}

// ── 2. Tool Options Orchestrator ──────────────────────────────────────────────

export function ToolOptionsBar() {
  const optionsBarRef = useRef<HTMLElement>(null);
  const optionsContentRef = useRef<HTMLDivElement>(null);
  const optionsViewportRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const groupWidthsRef = useRef(new Map<ToolOptionsGroupId, number>());
  // The groups in More, in the order they left, for the tool they were
  // measured on: a tool switch starts again from a full bar without an effect.
  const [overflow, setOverflow] = useState<{ groups: readonly ToolOptionsGroupId[]; tool: string }>({ groups: [], tool: '' });
  // Open for one tool: switching tools closes it without an effect.
  const [moreOpenFor, setMoreOpenFor] = useState<string | null>(null);
  // Resting options the bar shows for this tool. One set back to its default stays until the tool changes, so it
  // never leaves from under the pointer.
  const [raised, setRaised] = useState<{ groups: readonly ToolOptionsGroupId[]; tool: string }>({ groups: [], tool: '' });
  // Exact size opens once More has closed: its host refuses to start while another surface is leaving.
  const exactSizeRef = useRef<((opener: HTMLElement) => void) | null>(null);
  const afterMoreClosesRef = useRef<(() => void) | null>(null);
  const actions = useCanvasActions();
  const inlineTextStyle = useInlineTextStyle() ?? actions?.inlineTextStyle ?? null;
  const inlineTextScope = useInlineTextScope();
  const installedFontFaces = useSyncExternalStore(subscribeLocalFontSession, getLocalFontSessionSnapshot, getLocalFontSessionSnapshot).faces;
  // Never shows effect values: holds the pre-drag document through a Properties slider drag.
  const document = useDocumentExceptEffectPreview();
  const activeTool = useEditorStore((state) => state.activeTool);
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  const cloneSourceStatusId = useId();
  const options = useEditorStore((state) => state.toolOptions);
  const updateToolOptions = useEditorStore((state) => state.updateToolOptions);
  const setTextContent = useEditorStore((state) => state.setTextContent);
  const applyTextStylePreset = useEditorStore((state) => state.applyTextStylePreset);
  const customTextStylePresets = useEditorStore((state) => state.customTextStylePresets);
  const foregroundColor = useEditorStore(paintForegroundColor);
  const backgroundColor = useEditorStore(paintBackgroundColor);
  const lastPickedColor = useEditorStore((state) => state.lastPickedColor);
  const savedColors = useEditorStore((state) => state.savedColors);
  const addSavedColor = useEditorStore((state) => state.addSavedColor);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);
  const quickMaskActive = useEditorStore((state) => state.quickMaskActive);
  const heldCombineMode = useHeldCombineMode();
  const activeLayer = activeLayerOf(document);
  const penDraft = useActivePenDraft();
  const drawnPath = activeTool === 'pen' ? penDraft : null, pathLayer = activeLayer?.vector ? activeLayer : null;
  const putTextOnPath = () => inlineTextDraftAdmission(actions).runEdit(() => {
    void import('@/lib/text/textOnPath').then((onPath) => {
      const path = drawnPath ? drawnPath.read() : pathLayer && onPath.pathOnPhoto(pathLayer);
      const added = path && onPath.putTextOnPath(path, foregroundColor, !drawnPath);
      if (!added) return;
      drawnPath?.clear();
      // Its words are chosen, so typing replaces them.
      actions?.editActiveTextOnCanvas?.(added.documentId, added.layerId);
    }, () => actions?.showToast(toolOptionsBarCopy.textOnPath.notLoaded, 'error'));
  });
  const textOnPathButton = drawnPath || pathLayer
    ? <button className={GHOST_OPTION_BUTTON_CLASS} onClick={putTextOnPath} title={toolOptionsBarCopy.textOnPath.tooltip} type="button">{toolOptionsBarCopy.textOnPath.label}</button> : null;
  const selectedLayerIds = useEditorStore((state) => state.selectedLayerIds);
  const hasDocument = document !== null;
  const needsVectorControls = activeTool === 'shape' || activeTool === 'pen' || (document?.layers.some((layer) => layer.vector) ?? false);
  useEffect(() => { if (needsVectorControls) preloadVectorControls(); }, [needsVectorControls]);
  const editingMask = Boolean(activeLayer && activeEditTarget?.layerId === activeLayer.id && activeEditTarget.kind === 'mask' && activeLayer.hasMask);
  const cloneCanPaint = activeTool === 'clone' && clonePaintLayerIsEligible(activeLayer, editingMask);
  // A lock stops edits, not reading: the pick works on a locked layer.
  const pickerLayerSampleAvailability = activeLayer?.type === 'raster' ? 'available' : 'missing';
  const isSelectionTool = activeTool === 'marquee' || activeTool === 'lasso' || activeTool === 'magneticLasso' || activeTool === 'wand' || activeTool === 'quickSelect';
  const isPaintTool = activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'clone' || activeTool === 'heal' || activeTool === 'historyBrush' || activeTool === 'dodgeBurn' || activeTool === 'sponge' || activeTool === 'blurSharpen' || activeTool === 'smudge';
  const isSizedTool = isPaintTool || activeTool === 'quickSelect' || activeTool === 'liquify';
  const quickMaskReroutesTool = quickMaskActive && toolHasFamily(activeTool, 'basic-paint');
  const quickMaskPausesTool = quickMaskActive && QUICK_MASK_REFUSED_TOOL_IDS.has(activeTool);
  const showsPaintBlendMode = !quickMaskReroutesTool && (activeTool === 'brush' || activeTool === 'pencil');
  const showsSymmetry = !quickMaskReroutesTool && (activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser');
  // The shared frame's fields say what a group or multi-selection needs said.
  const transformsSet = (activeTool === 'transform' || activeTool === 'move') && layerSetTarget(document, activeLayer?.id, selectedLayerIds) !== null;
  const geometryGuideText = transformsSet ? null : geometryToolGuideText(activeTool, activeLayer);
  const [layerEdit] = useState(createOneStepLayerEdit);
  // The shape in its frame is what the paint, width and radius here show and change, and the next shape follows it. A
  // layer of several shapes has no one style to show; the Adjust panel edits those one by one.
  const detachedShape = useDetachedShapeFrame();
  useEffect(() => { clearDetachedShapeFrame(); }, [activeTool, activeLayer?.id]);
  // A new function each time, or the store would give its last answer again when only `detachedShape` has changed.
  const layerInFrame = useEditorStore((state) => framedLayer(state));
  const framedShape = activeTool === 'shape' && layerInFrame?.vector?.shapes.length === 1 ? layerInFrame.vector.shapes[0]! : null;
  const framedRect = framedShape ? roundedRectOf(framedShape.path) : null;
  const changeFramedShape = (step: string, change: (shape: VectorShape) => VectorShape, keep?: () => void) => {
    if (layerInFrame && !actions?.isCanvasEditActive?.()) layerEdit.shape(layerInFrame.id, step, change, keep);
  };
  useNextShapeLook(framedShape, activeTool === 'shape' || activeTool === 'pen');
  const shapeColors = nextShapeColors(options, { backgroundColor, foregroundColor });
  const vectorPaint = framedShape ? { fill: framedShape.fill.enabled, stroke: framedShape.stroke.enabled }
    : newVectorPaint(activeTool === 'pen' ? 'pen' : 'shape', options);
  const drawsLine = framedShape ? isLineShape(framedShape) && framedShape.stroke.enabled : activeTool === 'shape' && options.shapeKind === 'line';
  const readyShapeArmed = useReadyShapeArm((state) => state.armed !== null);
  const readyShapeNumbers = useReadyShapeNumbers(framedShape, (change, keep) => changeFramedShape(toolOptionsBarCopy.framedShape.steps.ready, change, keep));
  const paintFixedBehavior = paintToolFixedBehavior(activeTool);
  const ActiveToolIcon = toolIcons[activeTool];
  const [alignReference, setAlignChoice] = useAlignReference();
  const askAreaHint = useAskAreaHint();
  const retouchSourceSet = useEditorStore((state) => cloneSourcePoint(state.cloneSource, state.document?.id) !== null);
  const activeToolMeta = toolTooltipMeta(activeTool, {
    ...askAreaHint,
    transformMode: options.transformMode,
    transformsSet,
    lassoMode: options.lassoMode,
    steady: isSteadyEnabled(activeTool, options),
    paintBlendMode: options.paintBlendMode,
    marqueeStyle: options.marqueeStyle,
    selectionMode: options.selectionMode,
    healSampled: options.healAutomatic === false,
    retouchSourceSet,
    historyStep: useHistoryBrushStepName(document?.id),
    activeLayer: document && activeLayer ? { locked: layerHasLockedAncestry(document, activeLayer), transparencyLocked: activeLayer.transparencyLocked, type: activeLayer.type, vector: Boolean(activeLayer.vector) && !(activeTool === 'shape' && detachedShape?.layerId === activeLayer.id) } : null,
    editingMask,
    maskState: maskHintState(activeLayer),
    hasDocument,
    hasSelection: Boolean(document?.selection?.bounds),
    quickMaskActive,
    pressRefusal: toolPressRefusal({
      document, activeEditTarget, quickMaskActive, cloneSourceArmed: Boolean(options.cloneSourceArmed), selectedLayerIds, historyRefusal: useHistoryBrushRefusal(),
    }),
  });

  // A tool switch starts its row at the left edge: a person's own scroll (touch
  // or a focused control near the end) belongs to the tool they scrolled.
  useLayoutEffect(() => {
    const viewport = optionsViewportRef.current;

    if (viewport && hasDocument) {
      viewport.scrollLeft = 0;
    }
  }, [activeTool, hasDocument]);

  if (!hasDocument) {
    return (
      <section
        aria-disabled="true"
        aria-label={toolOptionsBarCopy.noDocumentRegion}
        className="graphite-top flex h-optionsbar min-w-0 items-center gap-3 overflow-hidden border-b border-strong bg-panel-raised px-3"
        data-document-state="empty"
      >
        <div
          aria-atomic="true"
          aria-keyshortcuts={ariaKeyShortcut(activeToolMeta.shortcut)}
          aria-label={activeToolMeta.ariaLabel}
          aria-live="polite"
          className="flex min-w-0 shrink items-center gap-2 opacity-dim"
          role="status"
        >
          <ActiveToolIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
          <span className="truncate text-[12px] font-medium text-secondary">{activeToolMeta.label}</span>
        </div>
      </section>
    );
  }

  // An armed Ask Point or Brush takes the canvas's clicks from the tool, so the
  // bar shows that one mode instead of the tool's controls, which would do
  // nothing until Ask lets go. The canvas's Esc and this button end it the same way.
  if (askAreaHint.askAreaToolMode !== 'idle') {
    const askMode = askAreaHint.askAreaToolMode;
    const AskModeIcon = askMode === 'point' ? PointGlyph : BrushGlyph;
    return (
      <section
        aria-label={toolOptionsBarCopy.askModeRegion(askMode)}
        className="graphite-top flex h-optionsbar min-w-0 items-center gap-3 overflow-hidden border-b border-strong bg-panel-raised px-3"
        data-ask-area-mode={askMode}
        data-document-state="ready"
      >
        <div
          aria-atomic="true"
          aria-label={toolOptionsBarCopy.askModeLabel(askMode) + ': ' + activeToolMeta.hint}
          aria-live="polite"
          className="flex min-w-0 shrink-0 items-center gap-2"
          role="status"
        >
          <AskModeIcon size={16} armed className="text-ask" />
          <span className="truncate text-[12px] font-medium text-ask">{toolOptionsBarCopy.askModeLabel(askMode)}</span>
        </div>
        <Separator orientation="vertical" />
        <span className="min-w-0 truncate text-[12px] text-secondary">{activeToolMeta.hint}</span>
        <button className={GHOST_OPTION_BUTTON_CLASS + ' ml-auto'} onClick={finishAskAreaMarking} type="button">
          {toolOptionsBarCopy.askModeEnd(askMode)}
        </button>
      </section>
    );
  }

  const copyLastPickedColor = async () => {
    if (!lastPickedColor) {
      return;
    }

    try {
      const copied = await copyHexColorToClipboard(lastPickedColor.hex);
      actions?.showToast('Copied ' + copied, 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, 'Could not copy color.'), 'error');
    }
  };
  const saveLastPickedColor = () => {
    const meta = pickerLastPickMeta(lastPickedColor);

    if (!meta) {
      return;
    }

    const alreadySaved = savedColors.includes(meta.color.toLowerCase());
    try {
      addSavedColor(meta.color);
    } catch {
      actions?.showToast(SAVED_PALETTE_SAVE_UNCONFIRMED_COPY, 'error');
      return;
    }
    actions?.showToast(alreadySaved ? 'Moved ' + meta.color + ' to top of palette' : 'Saved ' + meta.color + ' to palette', 'success');
  };
  const sendLastPickedColorToOppositeSwatch = () => {
    const meta = pickerLastPickMeta(lastPickedColor);

    if (!meta) {
      return;
    }

    if (meta.oppositeTarget === 'foreground') {
      setForegroundColor(meta.color);
    } else {
      setBackgroundColor(meta.color);
    }

  };
  const applyTextToolStylePreset = (preset: TextStylePreset, photo: PhotoForTextStyle) => {
    if (actions?.wearInlineTextStyle?.(preset, photo)) { actions.focusInlineText?.(); return; }
    if (selectedTextLayer) inlineTextDraftAdmission(actions).runEdit(() => applyTextStylePreset(preset.id, undefined, photo));
    const worn = selectedTextLayer && findLayerById(useEditorStore.getState().document?.layers, selectedTextLayer.id)?.text;
    const patch = textStylePatchForPhoto(preset, photo);
    // New text starts with the size and ink these words got on this photo.
    const lettering = worn ? { ...patch, color: worn.color, fontSize: worn.fontSize, letterSpacing: worn.letterSpacing } : patch;
    updateToolOptions(textStylePatchToToolOptions(lettering));
    setForegroundColor(lettering.color);
  };
  const textToolStylePresets = [...TEXT_STYLE_PRESETS, ...customTextStylePresets];
  // A committed text layer selected under the Text tool, with no canvas draft open: every type setting in
  // the bar shows and edits that layer (one History entry each, through the Inspector's own action and draft
  // gate) as well as the default for new text. With no text layer selected they set the default only.
  const selectedTextLayer = !inlineTextStyle && activeLayer?.text && document && !layerHasLockedAncestry(document, activeLayer) ? activeLayer : null;
  const selectedText = selectedTextLayer?.text ?? null;
  const bendingText = inlineTextStyle ?? selectedText;
  const applyToSelectedTextLayer = (patch: Partial<TextContent>) => {
    if (!selectedTextLayer) return;
    inlineTextDraftAdmission(actions).runEdit(() => {
      const live = findLayerById(useEditorStore.getState().document?.layers, selectedTextLayer.id)?.text;
      if (live) setTextContent(selectedTextLayer.id, wholeTextStyle(live, patch));
    });
  };
  const scrubSelectedText = (field: 'fontSize' | 'letterSpacing' | 'lineHeight', value: number, keep: () => void) => {
    if (selectedTextLayer) inlineTextDraftAdmission(actions).runEdit(() => layerEdit.text(selectedTextLayer.id, field, { [field]: value }, keep));
  };
  // The style of what a choice here changes: the letters selected in the draft, or all of the text. Letters that differ
  // read as mixed; the figure behind a mixed control is the text's own.
  const editedText = inlineTextStyle ?? selectedText;
  const textStyle = editedText ? textStyleSummary(editedText, inlineTextStyle ? inlineTextScope?.range ?? null : null) : null;
  const textStyleIsMixed = textStyle !== null && [textStyle.fontFamily, textStyle.fontSize, textStyle.fontWeight, textStyle.color,
    textStyle.italic, textStyle.letterSpacing].includes(null);
  const textWeights = textStyle?.fontFamily ? fontWeightChoices(textStyle.fontFamily, installedFontFaces) : [];
  const displayedTextColor = textStyle?.color ?? editedText?.color ?? foregroundColor;
  const displayedTextOptions = editedText && textStyle
    ? {
        ...options,
        textAlign: editedText.align,
        textBold: textStyle.bold === true,
        textFontFamily: textStyle.fontFamily ?? editedText.fontFamily,
        textFontSize: textStyle.fontSize ?? editedText.fontSize,
        textItalic: textStyle.italic === true,
        textLetterSpacing: textStyle.letterSpacing ?? editedText.letterSpacing,
        textLineHeight: editedText.lineHeight,
      }
    : options;
  // Letters that differ are a style's own only where it gives the later lines a smaller size.
  const textStyleWorn = textStyleInUse(textStyleIsMixed ? textToolStylePresets.filter((preset) => preset.ready?.quietLines) : textToolStylePresets,
    textStyleIsMixed && editedText ? { ...displayedTextOptions, textBold: editedText.bold, textFontSize: editedText.fontSize, textItalic: editedText.italic } : displayedTextOptions, displayedTextColor);
  const readable = inlineTextStyle ? inlineTextScope?.readable ?? null : selectedTextLayer ? readableTextOf(selectedTextLayer.styles) : null;

  // Groups named in TOOL_OPTIONS_OVERFLOW_ORDER are wrapped as they render, so
  // the bar knows which can leave for More and still holds their nodes when
  // they do. Everything else stays in the bar.
  // `changed` marks an option few people touch: it rests in More, and joins the bar once it is off its default,
  // so a setting that shapes the result is never out of sight.
  const renderedGroups: Array<{ id: ToolOptionsGroupId; node: ReactNode; changed?: boolean }> = [];
  const group = (id: ToolOptionsGroupId, node: ReactNode, changed?: boolean) => {
    renderedGroups.push({ id, node, changed });
    return <OptionsGroupSlot id={id}>{node}</OptionsGroupSlot>;
  };

  // Which mask a stroke edits. A sized tool shows it after its sliders, so Size stays where the hand expects it.
  const maskControls = (
    <>
      {quickMaskActive ? (
        <>
          <QuickMaskStatePill mode={quickMaskPausesTool ? 'paused' : quickMaskReroutesTool ? 'paint' : 'on'} />
          {quickMaskReroutesTool && activeTool !== 'eraser' ? <QuickMaskPaintToggle color={foregroundColor} /> : null}
        </>
      ) : null}
      {editingMask && !quickMaskActive && (activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'bucket' || activeTool === 'gradient') ? (
        <MaskPaintToggle color={foregroundColor} />
      ) : null}
    </>
  );

  // Exposure and Strength are how strong these tools are, so they take Opacity's place and Opacity and Flow rest in More.
  const hasOwnStrength = activeTool === 'dodgeBurn' || activeTool === 'sponge' || activeTool === 'blurSharpen' || activeTool === 'smudge';
  const steadyProps = steadySwitchProps(activeTool, options, editingMask, quickMaskActive, updateToolOptions), steadySwitch = steadyProps ? <OptionSwitchButton {...steadyProps} /> : null;
  const opacityControl = () => isPaintTool && activeTool !== 'smudge' ? group('paint-opacity',
    <SliderField {...toolSliderMeta('brush-opacity')} kind="opacity" unit="%" value={options.brushOpacity} onChange={(brushOpacity) => updateToolOptions({ brushOpacity })} />,
    hasOwnStrength ? options.brushOpacity !== 100 : undefined,
  ) : null;
  const flowControl = () => isPaintTool && activeTool !== 'smudge' && activeTool !== 'heal' ? group('paint-flow',
    <SliderField {...toolSliderMeta('brush-flow')} kind="opacity" unit="%" value={options.brushFlow} onChange={(brushFlow) => updateToolOptions({ brushFlow })} />,
    hasOwnStrength || activeTool === 'clone' ? options.brushFlow !== 100 : undefined,
  ) : null;

  const row = (
    <>
      <Tooltip
        content={(
          <span className="block max-w-[240px]">
            <span className="flex min-w-32 items-center justify-between gap-5">
              <span>{activeToolMeta.label}</span>
              <span className="numeric text-secondary">{activeToolMeta.shortcut}</span>
            </span>
            <span className="mt-1 block leading-4 text-secondary">{activeToolMeta.hint}</span>
          </span>
        )}
        side="bottom"
      >
        {/* The identity block sits inside the `min-w-max` row, so any floor or
            decoration here is ADDED to the width the controls must share. It
            used to carry a 178 px alignment floor, an "Options" chip that only
            restated the region's name, and a shortcut chip the tooltip and
            `aria-keyshortcuts` already state; all three went (UX13) so every
            Brush and Text control fits at 1440 without More. The floor is back
            on purpose, and only as wide as the longest name: it starts every
            tool's first control at the same x, so Size never moves. */}
        {/* ARIA 1.2 maps a roleless div to role=generic, where naming is
            PROHIBITED: the browser discarded this cluster's name and exposed it
            unnamed, so the sentence it states -- and the shortcut it advertises
            -- reached nobody. `status` both permits the name and makes this the
            channel a tool shortcut is announced through: pressing B, E or V
            leaves focus on the canvas, so the rail button's aria-pressed flips
            silently and the status bar's Tool field re-renders inside a footer
            with no live region. Promoting the display that already rebuilds per
            tool follows the Curves precedent rather than adding a competing
            sentence, and the canvas deliberately caps itself at five sr-only
            channels, so it is not the place for a sixth. The label derives
            purely from `activeToolMeta`, so an option change cannot re-announce;
            the shortcut lives in the name and the tooltip. */}
        <div
          aria-atomic="true"
          aria-keyshortcuts={ariaKeyShortcut(activeToolMeta.shortcut)}
          aria-label={activeToolMeta.ariaLabel}
          aria-live="polite"
          className="flex min-w-[118px] shrink-0 items-center gap-2"
          role="status"
        >
          <ActiveToolIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
          <span className="truncate text-[12px] font-medium text-primary">{activeToolMeta.label}</span>
        </div>
      </Tooltip>
      <span className="-mx-1 h-6"><Separator orientation="vertical" /></span>
      {isSizedTool ? null : maskControls}

      {isSelectionTool ? (
        <>
          {activeTool === 'quickSelect' ? (
            <>
              <SliderField
                ariaLabel="Quick selection brush size"
                kind="size"
                eased
                unit="px"
                defaultValue={60}
                label="Size"
                max={QUICK_SELECT_SIZE_MAX}
                min={QUICK_SELECT_SIZE_MIN}
                onChange={(quickSelectSize) => updateToolOptions({ quickSelectSize })}
                tooltip={toolOptionsBarCopy.quickSelectSizeTooltip}
                value={options.quickSelectSize}
              />
              {maskControls}
              <GlyphSegment glyphs={COMBINE_ICONS}
                items={quickSelectModeToggleItems()}
                label="Selection mode"
                onValueChange={(value) => updateToolOptions({ quickSelectMode: value === 'subtract' ? 'subtract' : 'add' })}
                value={heldCombineMode ?? options.quickSelectMode}
              />
              {group('quick-select-sample-source', <GlyphSegment glyphs={SAMPLE_GLYPHS}
                items={quickSelectSampleSourceToggleItems()}
                label="Quick selection edge source"
                onValueChange={(value) => updateToolOptions({ quickSelectSampleMerged: value === 'on' })}
                value={options.quickSelectSampleMerged ? 'on' : 'off'}
              />)}
            </>
          ) : (
            <GlyphSegment glyphs={COMBINE_ICONS}
              items={selectionModeToggleItems()}
              label="Selection mode"
              onValueChange={(value) => updateToolOptions({ selectionMode: value as SelectionCombineMode })}
              value={heldCombineMode ?? options.selectionMode}
            />
          )}
          {activeTool === 'marquee' ? (
            <GlyphSegment glyphs={MARQUEE_GLYPHS}
              items={marqueeShapeToggleItems()}
              label="Marquee shape"
              onValueChange={(value) => updateToolOptions({ marqueeShape: value as MarqueeShape })}
              value={options.marqueeShape}
            />
          ) : null}
          {/* One list for how a drag is held: free, to a ratio, or to a typed size, whose fields follow it. */}
          {activeTool === 'marquee' ? (
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-secondary">{toolOptionsBarCopy.marqueeSizeCaption}</span>
              <Select
                label={toolOptionsBarCopy.marqueeSizeLabel}
                onChange={(value) => updateToolOptions(value === 'fixed-size'
                  ? { marqueeStyle: 'fixed-size' }
                  : { marqueeAspectRatio: value as MarqueeAspectRatioPreset, marqueeStyle: 'normal' })}
                options={[...MARQUEE_RATIO_PRESETS, { value: 'fixed-size', label: toolOptionsBarCopy.marqueeFixedSize }]}
                value={options.marqueeStyle === 'fixed-size' ? 'fixed-size' : options.marqueeAspectRatio}
              />
            </div>
          ) : null}
          {activeTool === 'marquee' && options.marqueeStyle === 'fixed-size' ? (
            <div className="flex items-center gap-2">
              <CompactNumber
                {...compactToolNumberMeta('marquee-fixed-width')}
                max={16384}
                min={1}
                onValue={(marqueeFixedWidth) => updateToolOptions({ marqueeFixedWidth })}
                value={options.marqueeFixedWidth}
              />
              <CompactNumber
                {...compactToolNumberMeta('marquee-fixed-height')}
                max={16384}
                min={1}
                onValue={(marqueeFixedHeight) => updateToolOptions({ marqueeFixedHeight })}
                value={options.marqueeFixedHeight}
              />
            </div>
          ) : null}
          {activeTool === 'marquee' ? <ShapeSelectionHost editIsActive={actions?.isCanvasEditActive} openRef={exactSizeRef} /> : null}
          {activeTool === 'lasso' ? (
            <GlyphSegment glyphs={LASSO_GLYPHS}
              items={lassoModeToggleItems()}
              label="Lasso mode"
              onValueChange={(value) => updateToolOptions({ lassoMode: value as LassoMode })}
              value={options.lassoMode}
            />
          ) : null}
          {activeTool === 'lasso' && steadySwitch ? group('selection-steady', steadySwitch) : null}
          {activeTool === 'magneticLasso' ? (
            <>
              <CompactNumber
                {...compactToolNumberMeta('magnetic-contrast')}
                max={100}
                min={0}
                onValue={(magneticContrast) => updateToolOptions({ magneticContrast })}
                value={options.magneticContrast}
              />
              {group('magnetic-edge-source', <GlyphSegment glyphs={SAMPLE_GLYPHS}
                items={magneticSampleSourceToggleItems()}
                label="Magnetic lasso edge source"
                onValueChange={(value) => updateToolOptions({ magneticSampleMerged: value === 'on' })}
                value={options.magneticSampleMerged ? 'on' : 'off'}
              />)}
            </>
          ) : null}
          {activeTool === 'marquee' || activeTool === 'lasso' || activeTool === 'magneticLasso' ? group('selection-feather',
            <CompactNumber
              {...compactToolNumberMeta('selection-feather')}
              max={256}
              min={0}
              onValue={(featherRadius) => updateToolOptions({ featherRadius })}
              value={options.featherRadius}
            />,
            options.featherRadius !== 0,
          ) : null}
          {activeTool === 'marquee' ? group('marquee-exact',
            <Tooltip content={SHAPE_SELECTION_COPY.tooltip} side="bottom">
              <button aria-haspopup="dialog" aria-label={SHAPE_SELECTION_COPY.launchAria} className={GHOST_OPTION_BUTTON_CLASS + ' -ml-2'} onClick={() => {
                afterMoreClosesRef.current = () => {
                  const opener = moreButtonRef.current;
                  if (opener) exactSizeRef.current?.(opener);
                };
                setMoreOpenFor(null);
              }} type="button">{SHAPE_SELECTION_COPY.launchShort}</button>
            </Tooltip>,
            false,
          ) : null}
          {activeTool === 'wand' ? (
            <>
              <div data-wand-preview-control="threshold">
                <CompactNumber
                  {...compactToolNumberMeta('wand-threshold')}
                  max={255}
                  min={0}
                  onValue={(wandThreshold) => updateToolOptions({ wandThreshold })}
                  value={options.wandThreshold}
                />
              </div>
              {group('wand-criterion', <div className="max-w-[124px]">
                <Select
                  label="Select by"
                  onChange={(value) => updateToolOptions({ wandCriterion: value as SelectCriterion })}
                  options={criteria}
                  value={options.wandCriterion}
                />
              </div>, options.wandCriterion !== 'composite')}
              {group('wand-contiguous', <GlyphSegment glyphs={SPREAD_GLYPHS}
                items={wandScopeToggleItems()}
                label="Contiguous"
                onValueChange={(value) => updateToolOptions({ wandContiguous: value === 'on' })}
                value={options.wandContiguous ? 'on' : 'off'}
              />)}
              {options.wandContiguous ? group('wand-connectivity',
                <GlyphSegment glyphs={CONNECTIVITY_GLYPHS}
                  items={wandConnectivityToggleItems()}
                  label="Magic wand contiguous connectivity"
                  onValueChange={(value) => updateToolOptions({ wandDiagonal: value === 'diagonal' })}
                  value={options.wandDiagonal ? 'diagonal' : 'orthogonal'}
                />,
                options.wandDiagonal,
              ) : null}
              {group('wand-sample-source', <GlyphSegment glyphs={SAMPLE_GLYPHS}
                items={wandSampleSourceToggleItems()}
                label="Sample merged"
                onValueChange={(value) => updateToolOptions({ wandSampleMerged: value === 'on' })}
                value={options.wandSampleMerged ? 'on' : 'off'}
              />)}
              {group('wand-edge', <OptionSwitchButton
                meta={wandEdgeSwitchMeta()}
                onToggle={() => updateToolOptions({ wandAntialias: !options.wandAntialias })}
                pressed={options.wandAntialias}
              />, !options.wandAntialias)}
              {group('wand-feather', <CompactNumber
                {...compactToolNumberMeta('wand-feather')}
                max={256}
                min={0}
                onValue={(wandFeather) => updateToolOptions({ wandFeather })}
                value={options.wandFeather}
              />, options.wandFeather !== 0)}
              {group('wand-preview', <OptionSwitchButton
                meta={wandPreviewSwitchMeta()}
                onToggle={() => updateToolOptions({ wandPreview: !options.wandPreview })}
                pressed={options.wandPreview}
              />, !options.wandPreview)}
            </>
          ) : null}
          {/* Last: these start their own selection, so they stay clear of the tool's own settings. */}
          {group('selection-subject', <div className="flex items-center gap-2">
            {/* More names the row itself. */}
            <span className="mr-1 h-6 [[data-options-more-content]_&]:hidden"><Separator orientation="vertical" /></span>
            <SubjectSelectActions
              combineHint={document?.selection?.bounds ? SUBJECT_SELECTION_COPY.combineHint(altKeyLabel()) : ''}
              disabled={!document || !actions?.openLocalSegmentationSelection}
              onReplaceBackground={() => { setMoreOpenFor(null); actions?.openBackgroundReplacement(); }}
              onSelect={(target, event) => { if (!document) return; setMoreOpenFor(null); void actions?.openLocalSegmentationSelection(target, combineModeWithSelection(resolveModifierCombineMode(event, activeTool === 'quickSelect' ? options.quickSelectMode : options.selectionMode), Boolean(document.selection?.bounds))); }}
            />
          </div>)}
        </>
      ) : null}

      {/* One order for every brush: Size, Hardness, Opacity and Flow, the tool's own strength, its modes, then the rest.
          What two tools share sits at the same x in both, so a tool switch moves none of it. */}
      {isPaintTool ? (
        <>
          {/*
            The range is shared with the `[`/`]` keys (see BRUSH_SIZE_MAX): the
            slider used to stop at 256 while the keyboard ran to 512, so the
            readout printed values this control could not represent and one
            ArrowDown on it halved the brush.
          */}
          <SliderField {...toolSliderMeta('brush-size')} kind="size" eased unit="px" value={activeTool === 'heal' ? healEffectiveDiameter(options.brushSize, options.healAutomatic === true) : options.brushSize} min={BRUSH_SIZE_MIN} max={activeTool === 'heal' ? options.healAutomatic === true ? HEAL_AUTOMATIC_MAX_DIAMETER : HEAL_MAX_DIAMETER : BRUSH_SIZE_MAX} onChange={(brushSize) => updateToolOptions({ brushSize })} />
          {/* A fixed edge is said in the slider's place and width, so Opacity stays put. Spot Healing keeps its edge
              between 80 and 95%, too narrow a range to see or to be worth a slider. */}
          {activeTool === 'pencil' && paintFixedBehavior ? group('paint-hardness',
            <FixedHardness behavior={paintFixedBehavior} />,
          ) : (activeTool === 'brush' && options.brushTipId) || (activeTool === 'eraser' && options.eraserTipId) ? group('paint-hardness',
            <FixedHardness behavior={toolOptionsBarCopy.tipEdgePill} />,
          ) : activeTool === 'heal' && options.healAutomatic !== false ? group('paint-hardness',
            <FixedHardness behavior={toolOptionsBarCopy.healEdge} />,
          ) : group('paint-hardness',
            <div className={HARDNESS_SLOT_CLASS}><SliderField {...toolSliderMeta('brush-hardness')} kind="hardness" unit="%" value={activeTool === 'heal' ? healEffectiveHardness(options.healHardness) : options.brushHardness} {...(activeTool === 'heal' ? { max: HEAL_HARDNESS_MAX, min: 0 } : {})} onChange={(hardness) => updateToolOptions(activeTool === 'heal' ? { healHardness: hardness } : { brushHardness: hardness })} /></div>,
          )}
          {steadySwitch && !quickMaskPausesTool ? group('paint-steady', steadySwitch) : null}
          {hasOwnStrength ? null : opacityControl()}
          {hasOwnStrength || activeTool === 'clone' ? null : flowControl()}
          {activeTool === 'dodgeBurn' ? <SliderField ariaLabel="Dodge and burn exposure" unit="%" defaultValue={50} label="Exposure" max={100} min={0} onChange={(dodgeBurnExposure) => updateToolOptions({ dodgeBurnExposure })} tooltip="How much each stroke lightens or darkens" value={options.dodgeBurnExposure} /> : null}
          {activeTool === 'sponge' ? <SliderField ariaLabel="Sponge strength" unit="%" defaultValue={50} label="Strength" max={100} min={0} onChange={(spongeRate) => updateToolOptions({ spongeRate })} tooltip="How much each stroke changes the color" value={options.spongeRate} /> : null}
          {activeTool === 'blurSharpen' ? <SliderField ariaLabel="Blur and sharpen strength" unit="%" defaultValue={50} label="Strength" max={100} min={0} onChange={(blurSharpenRate) => updateToolOptions({ blurSharpenRate })} tooltip={toolOptionsBarCopy.blurSharpenRateTooltip} value={options.blurSharpenRate} /> : null}
          {activeTool === 'smudge' ? <SliderField ariaLabel="Smudge strength" unit="%" defaultValue={50} label="Strength" max={100} min={0} onChange={(smudgeRate) => updateToolOptions({ smudgeRate })} tooltip={toolOptionsBarCopy.smudgeRateTooltip} value={options.smudgeRate} /> : null}
          {maskControls}
          {activeTool === 'heal' && !quickMaskPausesTool ? (
            <GlyphSegment glyphs={HEAL_GLYPHS}
              items={[
                { value: 'automatic', label: toolOptionsBarCopy.healAutomaticShort, ariaLabel: toolOptionsBarCopy.healAutomaticLabel, tooltip: toolOptionsBarCopy.healAutomaticTooltip },
                { value: 'sampled', label: toolOptionsBarCopy.healSampledLabel, tooltip: toolOptionsBarCopy.healSampledTooltip },
              ]}
              label={toolOptionsBarCopy.healModeLabel}
              onValueChange={(value) => updateToolOptions({ healAutomatic: value === 'automatic', cloneSourceArmed: false })}
              showLabels
              value={options.healAutomatic !== false ? 'automatic' : 'sampled'}
            />
          ) : null}
          {(activeTool === 'clone' || (activeTool === 'heal' && options.healAutomatic === false)) && !quickMaskPausesTool ? (
            <>
              <CloneSourceArmToggle
                armed={options.cloneSourceArmed}
                descriptionId={cloneSourceStatusId}
                disabled={activeTool === 'clone' && !cloneCanPaint}
                onToggle={() => updateToolOptions({ cloneSourceArmed: !options.cloneSourceArmed })}
                tool={activeTool}
              />
              <CloneSourceStatus
                armed={options.cloneSourceArmed}
                editingMask={editingMask}
                id={cloneSourceStatusId}
                sampleMerged={options.cloneSampleMerged}
                tool={activeTool}
              />
            </>
          ) : null}
          {(activeTool === 'clone' || (activeTool === 'heal' && options.healAutomatic === false)) && !quickMaskPausesTool ? group('paint-source-alignment',
            <GlyphSegment glyphs={SOURCE_GLYPHS}
              items={cloneAlignmentToggleItems(activeTool)}
              label={activeTool === 'heal' ? 'Healing source alignment' : 'Clone source alignment'}
              onValueChange={(value) => updateToolOptions({ cloneAligned: value === 'aligned' })}
              value={options.cloneAligned ? 'aligned' : 'fixed'}
            />,
          ) : null}
          {(activeTool === 'clone' || activeTool === 'heal') && !quickMaskPausesTool ? group('paint-sample-source',
            <GlyphSegment glyphs={SAMPLE_GLYPHS}
              items={cloneSampleSourceToggleItems()}
              label={activeTool === 'heal' ? 'Heal sample' : 'Clone sample'}
              onValueChange={(value) => updateToolOptions({ cloneSampleMerged: value === 'merged' })}
              value={options.cloneSampleMerged ? 'merged' : 'layer'}
            />,
          ) : null}
          {activeTool === 'heal' && !quickMaskPausesTool ? (
            <GlyphAction detail={toolOptionsBarCopy.findSpecksTooltip} glyph={FindSpecks} label={toolOptionsBarCopy.findSpecksLabel} onPress={openFindSpecks} showLabel />
          ) : null}
          {(activeTool === 'clone' || activeTool === 'heal') && !quickMaskPausesTool && activeLayer?.name !== toolOptionsBarCopy.retouchLayerName ? group('paint-retouch-layer',
            <GlyphAction detail={toolOptionsBarCopy.retouchLayerTooltip} glyph={NewLayer} label={toolOptionsBarCopy.retouchLayerAction} onPress={startRetouchLayer} />,
          ) : null}
          {activeTool === 'brush' || activeTool === 'eraser' ? (
            <BrushTipPicker activeTool={activeTool} options={options} updateToolOptions={updateToolOptions} />
          ) : null}
          {(activeTool === 'brush' && options.brushTipId) || (activeTool === 'eraser' && options.eraserTipId) ? group('paint-tip-angle',
            <BrushTipAngleControls activeTool={activeTool} options={options} updateToolOptions={updateToolOptions} />,
          ) : null}
          {activeTool === 'dodgeBurn' ? (
            <>
              <GlyphSegment glyphs={DODGE_BURN_GLYPHS}
                items={[
                  { value: 'dodge', label: 'Dodge', tooltip: 'Lighten' },
                  { value: 'burn', label: 'Burn', tooltip: 'Darken' },
                ]}
                label="Dodge or burn mode"
                onValueChange={(value) => updateToolOptions({ dodgeBurnMode: value as DodgeBurnMode })}
                showLabels
                value={options.dodgeBurnMode}
              />
              <GlyphSegment glyphs={TONE_GLYPHS}
                items={[
                  { value: 'shadows', label: 'Shadows', tooltip: 'Mostly the dark tones' },
                  { value: 'midtones', label: 'Midtones', tooltip: 'Mostly the middle tones' },
                  { value: 'highlights', label: 'Highlights', tooltip: 'Mostly the bright tones' },
                ]}
                label="Dodge and burn tonal range"
                onValueChange={(value) => updateToolOptions({ dodgeBurnRange: value as DodgeBurnRange })}
                showLabels="wide"
                value={options.dodgeBurnRange}
              />
            </>
          ) : null}
          {activeTool === 'sponge' ? (
            <GlyphSegment glyphs={SPONGE_GLYPHS}
              items={toolOptionsBarCopy.spongeModes}
              label="Sponge mode"
              onValueChange={(value) => updateToolOptions({ spongeMode: value as SpongeMode })}
              showLabels
              value={options.spongeMode}
            />
          ) : null}
          {activeTool === 'blurSharpen' ? (
            <GlyphSegment glyphs={BLUR_SHARPEN_GLYPHS}
              items={toolOptionsBarCopy.blurSharpenModes}
              label="Blur or sharpen mode"
              onValueChange={(value) => updateToolOptions({ blurSharpenMode: value as BlurSharpenMode })}
              showLabels
              value={options.blurSharpenMode}
            />
          ) : null}
          {hasOwnStrength ? opacityControl() : null}
          {hasOwnStrength || activeTool === 'clone' ? flowControl() : null}
          {showsPaintBlendMode ? group('paint-blend-mode',
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-secondary [[data-options-more-content]_&]:hidden">Mode</span>
              <div className="min-w-0 flex-1">
                <Select
                  label="Tool blend mode"
                  onChange={(value) => updateToolOptions({ paintBlendMode: value as BlendMode })}
                  options={[
                    { value: 'normal', label: 'Normal' },
                    { value: 'multiply', label: 'Multiply' },
                    { value: 'screen', label: 'Screen' },
                    { value: 'overlay', label: 'Overlay' },
                    { value: 'soft-light', label: 'Soft Light' },
                    { value: 'color', label: 'Color' },
                    { value: 'luminosity', label: 'Luminosity' },
                  ]}
                  value={options.paintBlendMode}
                />
              </div>
            </div>,
          ) : null}
          {showsSymmetry ? group('paint-symmetry',
            <div className="flex items-center gap-2">
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-[11px] text-secondary [[data-options-more-content]_&]:hidden">Symmetry</span>
                <div className="min-w-0 flex-1">
                  <Select
                    label="Symmetry painting mode"
                    onChange={(value) => updateToolOptions({ symmetryMode: value as SymmetryMode })}
                    options={[
                      { value: 'off', label: 'Off' },
                      { value: 'vertical', label: 'Vertical' },
                      { value: 'horizontal', label: 'Horizontal' },
                      { value: 'both', label: 'Both Axes' },
                      { value: 'radial', label: 'Radial' },
                    ]}
                    value={options.symmetryMode}
                  />
                </div>
              </div>
              {options.symmetryMode === 'radial' ? (
                <div className="shrink-0">
                  <CompactNumber
                    ariaLabel="Radial symmetry segments"
                    defaultValue={6}
                    label={toolOptionsBarCopy.symmetrySegments}
                    max={16}
                    min={2}
                    onValue={(symmetrySegments) => updateToolOptions({ symmetrySegments })}
                    tooltip="Copies around the center, from 2 to 16"
                    value={options.symmetrySegments}
                  />
                </div>
              ) : null}
              {options.symmetryMode === 'radial' ? (
                <div className="shrink-0">
                  <ToggleGroup
                    items={[
                      {
                        ariaLabel: 'Use rotations only',
                        label: 'Rotations',
                        tooltip: 'Repeat the stroke in each segment',
                        value: 'rotations',
                      },
                      {
                        ariaLabel: 'Mirror each radial symmetry segment',
                        label: 'Mirrored',
                        tooltip: 'Mirror the stroke in each segment, like a mandala',
                        value: 'mirrored',
                      },
                    ]}
                    label="Radial symmetry style"
                    onValueChange={(value) => updateToolOptions({ symmetryMirror: value === 'mirrored' })}
                    value={options.symmetryMirror ? 'mirrored' : 'rotations'}
                  />
                </div>
              ) : null}
            </div>,
            options.symmetryMode !== 'off',
          ) : null}
          {activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser' ? group('paint-pressure', (
            <div className="flex items-center gap-2">
              <span className="whitespace-nowrap text-[11px] text-secondary [[data-options-more-content]_&]:hidden">{toolOptionsBarCopy.brushPressure}</span>
              <Select label={toolOptionsBarCopy.brushPressure} options={[...toolOptionsBarCopy.brushPressureModes]}
                value={options.brushPressure ?? 'size-and-flow'}
                onChange={value => updateToolOptions({ brushPressure: value as BrushPressureMode })} />
            </div>
          ), (options.brushPressure ?? 'size-and-flow') !== 'size-and-flow') : null}
          {activeTool !== 'heal' ? group('paint-spacing', <SliderField
            ariaLabel={compactToolNumberMeta('paint-spacing').ariaLabel}
            defaultValue={10}
            label={compactToolNumberMeta('paint-spacing').label}
            max={200}
            min={1}
            onChange={(brushSpacing) => updateToolOptions({ brushSpacing })}
            tooltip={compactToolNumberMeta('paint-spacing').tooltip}
            unit="%"
            value={options.brushSpacing}
          />, options.brushSpacing !== 10) : null}
          {activeTool !== 'heal' ? group('paint-smoothing', <SliderField
            {...toolSliderMeta('brush-smoothing')}
            unit="%"
            value={options.brushSmoothing}
            onChange={(brushSmoothing) => updateToolOptions({ brushSmoothing })}
          />, options.brushSmoothing !== 0) : null}
        </>
      ) : null}

      {activeTool === 'liquify' ? (
        <>
          <SliderField
            ariaLabel="Liquify brush size"
            kind="size"
            eased
            unit="px"
            defaultValue={120}
            label="Size"
            max={LIQUIFY_SIZE_MAX}
            min={LIQUIFY_SIZE_MIN}
            onChange={(liquifySize) => updateToolOptions({ liquifySize })}
            tooltip={toolOptionsBarCopy.liquifySizeTooltip}
            value={options.liquifySize}
          />
          <SliderField
            ariaLabel="Liquify strength"
            unit="%"
            defaultValue={50}
            label="Strength"
            max={100}
            min={1}
            onChange={(liquifyStrength) => updateToolOptions({ liquifyStrength })}
            tooltip={toolOptionsBarCopy.liquifyStrengthTooltip}
            value={options.liquifyStrength}
          />
          {maskControls}
          <GlyphSegment glyphs={LIQUIFY_GLYPHS}
            items={toolOptionsBarCopy.liquifyModes()}
            label="Liquify mode"
            onValueChange={(value) => updateToolOptions({ liquifyMode: value as LiquifyMode })}
            value={options.liquifyMode}
          />
        </>
      ) : null}

      {activeTool === 'bucket' ? (
        <>
          <div data-wand-preview-control="threshold">
            <CompactNumber
              {...compactToolNumberMeta('bucket-threshold')}
              max={255}
              min={0}
              onValue={(bucketThreshold) => updateToolOptions({ bucketThreshold })}
              value={options.bucketThreshold}
            />
          </div>
          <SliderField {...toolSliderMeta('fill-opacity')} kind="opacity" unit="%" value={options.fillOpacity} onChange={(fillOpacity) => updateToolOptions({ fillOpacity })} />
          {group('bucket-criterion', <div className="max-w-[124px]">
            <Select
              label="Fill by"
              onChange={(value) => updateToolOptions({ bucketCriterion: value as SelectCriterion })}
              options={criteria}
              value={options.bucketCriterion}
            />
          </div>, options.bucketCriterion !== 'composite')}
          {group('bucket-contiguous', <GlyphSegment glyphs={SPREAD_GLYPHS}
            items={bucketScopeToggleItems()}
            label="Contiguous fill"
            onValueChange={(value) => updateToolOptions({ bucketContiguous: value === 'on' })}
            value={options.bucketContiguous ? 'on' : 'off'}
          />)}
          {options.bucketContiguous ? group('bucket-connectivity',
            <GlyphSegment glyphs={CONNECTIVITY_GLYPHS}
              items={bucketConnectivityToggleItems()}
              label="Bucket fill contiguous connectivity"
              onValueChange={(value) => updateToolOptions({ bucketDiagonal: value === 'diagonal' })}
              value={options.bucketDiagonal ? 'diagonal' : 'orthogonal'}
            />,
            options.bucketDiagonal,
          ) : null}
          {group('bucket-sample-source', <GlyphSegment glyphs={SAMPLE_GLYPHS}
            items={bucketSampleSourceToggleItems()}
            label="Sample merged"
            onValueChange={(value) => updateToolOptions({ bucketSampleMerged: value === 'on' })}
            value={options.bucketSampleMerged ? 'on' : 'off'}
          />)}
          {group('bucket-edge', <OptionSwitchButton
            meta={bucketEdgeSwitchMeta()}
            onToggle={() => updateToolOptions({ bucketAntialias: !options.bucketAntialias })}
            pressed={options.bucketAntialias}
          />, !options.bucketAntialias)}
        </>
      ) : null}

      {activeTool === 'gradient' ? (
        <>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-secondary">Shape</span>
            <div className="min-w-0">
              <ToggleGroup
                items={toolOptionsBarCopy.gradientShapes.map((shape) => ({ ...shape, icon: <GradientShapeGlyph shape={shape.value} />, iconOnly: true }))}
                label="Gradient shape"
                onValueChange={(value) => updateToolOptions({ gradientShape: value as GradientShape })}
                value={options.gradientShape}
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-secondary">Color</span>
            {options.gradientColorMode === 'custom' ? null : (
              <GradientStrip
                className="h-3 w-10 shrink-0 rounded-sm"
                reverse={options.gradientReverse}
                stops={gradientModeStops(options.gradientColorMode, options.gradientStops, foregroundColor, backgroundColor)}
              />
            )}
            <div className="max-w-[200px]">
              <Select
                label="Gradient color"
                onChange={(value) => updateToolOptions({ gradientColorMode: value as GradientColorMode })}
                options={toolOptionsBarCopy.gradientColorModes.map((mode) => ({
                  ...mode,
                  picture: <GradientStrip className="h-full w-full" reverse={options.gradientReverse} stops={gradientModeStops(mode.value, options.gradientStops, foregroundColor, backgroundColor)} />,
                }))}
                value={options.gradientColorMode}
              />
            </div>
          </div>
          {options.gradientColorMode === 'custom' ? (
            <GradientRampEditor
              blendSpace={options.gradientBlendSpace}
              onChange={(gradientStops) => updateToolOptions({ gradientStops })}
              reverse={options.gradientReverse}
              stops={options.gradientStops}
            />
          ) : null}
          <SliderField {...toolSliderMeta('fill-opacity')} kind="opacity" unit="%" value={options.fillOpacity} onChange={(fillOpacity) => updateToolOptions({ fillOpacity })} />
          {group('gradient-blend-space', <div className="flex items-center gap-2">
            <span className="text-[11px] text-secondary [[data-options-more-content]_&]:hidden">Space</span>
            <ToggleGroup
              items={gradientBlendSpaceToggleItems()}
              label="Gradient blend space"
              onValueChange={(value) => updateToolOptions({ gradientBlendSpace: value as GradientBlendSpace })}
              value={options.gradientBlendSpace}
            />
          </div>, options.gradientBlendSpace !== 'perceptual')}
          {group('gradient-reverse', <OptionSwitchButton
            meta={{ ariaLabel: toolOptionsBarCopy.gradientReverseAria, label: toolOptionsBarCopy.gradientReverseLabel, tooltip: toolOptionsBarCopy.gradientReverseTooltip }}
            onToggle={() => updateToolOptions({ gradientReverse: !options.gradientReverse })}
            pressed={options.gradientReverse}
          />)}
          {group('gradient-dither', <OptionSwitchButton
            meta={{ label: toolOptionsBarCopy.gradientDitherLabel, tooltip: toolOptionsBarCopy.gradientDitherTooltip }}
            onToggle={() => updateToolOptions({ gradientDither: !options.gradientDither })}
            pressed={options.gradientDither}
          />, !options.gradientDither)}
        </>
      ) : null}

      {activeTool === 'move' || activeTool === 'transform' ? (
        <>
          <ToolGeometryControls layer={activeLayer} tool={activeTool} />
          {activeTool === 'move' ? (
            <MoveAutoSelectControl onChange={(moveAutoSelect) => updateToolOptions({ moveAutoSelect })} value={options.moveAutoSelect} />
          ) : null}
          {activeTool === 'move' ? (
            selectedLayerIds.length < 2 ? <MoveAlignMenu onReferenceChange={setAlignChoice} reference={alignReference} /> : <>
              {group('move-align', <MoveAlignControls onReferenceChange={setAlignChoice} reference={alignReference} />)}
              {group('move-distribute', <MoveDistributeControls reference={alignReference} />)}
              {group('move-size', <EachLayerSize />)}
            </>
          ) : null}
        </>
      ) : null}

      {/* When the fields can edit the layer they already show its
          position, so only the size is left, as a quiet label (Transform has
          W and H fields, so it needs none); otherwise the
          pill says why they cannot. The tooltip keeps the whole sentence. */}
      {activeTool === 'move' && transformsSet && selectedLayerIds.length < 2 ? <MoveSetSize /> : null}
      {geometryGuideText && geometryToolGuideIsSizeOnly(activeLayer) ? activeTool === 'transform' ? null : (
        <Tooltip content={geometryToolGuideTooltip(activeTool, activeLayer) ?? geometryGuideText} side="bottom">
          <span className="flex shrink-0 items-center gap-2">
            <span className="text-[11px] text-secondary">{toolOptionsBarCopy.geometrySizeCaption}</span>
            <span className="numeric text-[11px] text-secondary">{geometryGuideText}</span>
          </span>
        </Tooltip>
      ) : geometryGuideText ? (
        <ToolGuidePill
          content={geometryToolGuideTooltip(activeTool, activeLayer) ?? geometryGuideText}
          // What the layer is; why the fields refuse it is in the tooltip.
          text={geometryGuideText.split(' · ')[0] ?? geometryGuideText}
        />
      ) : null}

      {/* Called, not mounted: its groups must register in this render so the
          bar knows them before it decides which leave for More. */}
      {activeTool === 'text' ? textToolControls({
          align: displayedTextOptions.textAlign,
          bold: displayedTextOptions.textBold,
          color: displayedTextColor,
          content: options.textContent,
          fontFamily: displayedTextOptions.textFontFamily,
          fontSize: displayedTextOptions.textFontSize,
          group,
          italic: displayedTextOptions.textItalic,
          letterSpacing: displayedTextOptions.textLetterSpacing,
          lineHeight: displayedTextOptions.textLineHeight,
          mixed: {
            bold: textStyle?.bold === null, color: textStyle?.color === null, fontFamily: textStyle?.fontFamily === null,
            fontSize: textStyle?.fontSize === null, italic: textStyle?.italic === null, letterSpacing: textStyle?.letterSpacing === null,
          },
          weight: textStyle ? textStyle.fontWeight : null,
          weights: textWeights,
          layerEdit,
          layerId: selectedTextLayer?.id,
          onAlignChange: (textAlign) => {
            actions?.updateInlineTextStyle?.({ align: textAlign });
            if (selectedText) applyToSelectedTextLayer(alignmentInPlace(selectedText, textAlign));
            updateToolOptions({ textAlign });
            actions?.focusInlineText?.();
          },
          onBoldChange: (textBold) => {
            actions?.updateInlineTextStyle?.({ bold: textBold, fontWeight: textBold ? 700 : 400 });
            applyToSelectedTextLayer({ bold: textBold });
            if (!(inlineTextStyle && inlineTextScope?.range)) updateToolOptions({ textBold });
            actions?.focusInlineText?.();
          },
          onColorChange: (color) => {
            actions?.updateInlineTextStyle?.({ color });
            // Every tick of a drag; the picker adds the settled color to Recent when it closes.
            // Styling only selected letters leaves the default color for future text alone.
            if (!(inlineTextStyle && inlineTextScope?.range)) setForegroundColor(color, false);
          },
          onLayerColorPick: (color) => {
            if (selectedTextLayer) inlineTextDraftAdmission(actions).runEdit(() => layerEdit.text(selectedTextLayer.id, 'color', { color }, () => setForegroundColor(color, false)));
          },
          onContentChange: (textContent) => updateToolOptions({ textContent }),
          onFontFamilyChange: (textFontFamily) => {
            actions?.updateInlineTextStyle?.({ fontFamily: textFontFamily });
            applyToSelectedTextLayer({ fontFamily: textFontFamily });
            if (!(inlineTextStyle && inlineTextScope?.range)) updateToolOptions({ textFontFamily });
            actions?.focusInlineText?.();
          },
          onFontSizeChange: (textFontSize) => {
            actions?.updateInlineTextStyle?.({ fontSize: textFontSize });
            applyToSelectedTextLayer({ fontSize: textFontSize });
            if (!(inlineTextStyle && inlineTextScope?.range)) updateToolOptions({ textFontSize });
          },
          onFontSizeScrub: (textFontSize) => scrubSelectedText('fontSize', textFontSize, () => updateToolOptions({ textFontSize })),
          onItalicChange: (textItalic) => {
            actions?.updateInlineTextStyle?.({ italic: textItalic });
            applyToSelectedTextLayer({ italic: textItalic });
            if (!(inlineTextStyle && inlineTextScope?.range)) updateToolOptions({ textItalic });
            actions?.focusInlineText?.();
          },
          onLetterSpacingChange: (textLetterSpacing) => {
            actions?.updateInlineTextStyle?.({ letterSpacing: textLetterSpacing });
            applyToSelectedTextLayer({ letterSpacing: textLetterSpacing });
            if (!(inlineTextStyle && inlineTextScope?.range)) updateToolOptions({ textLetterSpacing });
          },
          onLetterSpacingScrub: (textLetterSpacing) => scrubSelectedText('letterSpacing', textLetterSpacing, () => updateToolOptions({ textLetterSpacing })),
          onLineHeightChange: (textLineHeight) => {
            actions?.updateInlineTextStyle?.({ lineHeight: textLineHeight });
            applyToSelectedTextLayer({ lineHeight: textLineHeight });
            updateToolOptions({ textLineHeight });
          },
          onLineHeightScrub: (textLineHeight) => scrubSelectedText('lineHeight', textLineHeight, () => updateToolOptions({ textLineHeight })),
          onReturnFocus: inlineTextStyle ? () => actions?.focusInlineText?.() : undefined,
          // New text keeps only Bold as its default, so a weight is for the text at hand.
          onWeightChange: (fontWeight) => {
            actions?.updateInlineTextStyle?.({ fontWeight });
            applyToSelectedTextLayer({ fontWeight });
            actions?.focusInlineText?.();
          },
          bendControl: bendingText ? (
            <TextBendOption
              key={inlineTextScope?.layerId ?? selectedTextLayer?.id ?? 'draft'}
              onChange={(next) => {
                if (inlineTextStyle) actions?.updateInlineTextStyle?.(next);
                else if (selectedTextLayer) inlineTextDraftAdmission(actions).runEdit(() => layerEdit.text(selectedTextLayer.id, 'bend', next));
              }}
              onCommit={() => { if (!inlineTextStyle) layerEdit.end(); }}
              onReturnFocus={inlineTextStyle ? () => actions?.focusInlineText?.() : undefined}
              text={bendingText}
            />
          ) : textOnPathButton,
          readableControl: inlineTextStyle || selectedTextLayer
            ? <ReadableTextOption draft={inlineTextStyle !== null} layerId={inlineTextScope?.layerId ?? selectedTextLayer?.id} readable={readable} text={inlineTextStyle ?? selectedTextLayer?.text} /> : null,
          styleMenu: <TextStyleMenu active={textStyleWorn} custom={customTextStylePresets} document={document} layer={selectedTextLayer}
            onClose={inlineTextStyle ? () => actions?.focusInlineText?.() : undefined}
            onPick={applyTextToolStylePreset} words={options.textContent} />,
        }) : null}

      {activeTool === 'picker' ? (
        <>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-secondary [[data-options-more-content]_&]:hidden">Sets</span>
            <GlyphSegment glyphs={PICK_TARGET_GLYPHS}
              items={pickerTargetToggleItems().map((item) => ({ ...item, tooltip: pickerIntentMeta({ ...options, pickerTarget: item.value as PickerTarget }, foregroundColor, backgroundColor).tooltip }))}
              label="Color picker target"
              onValueChange={(pickerTarget) => updateToolOptions({ pickerTarget: pickerTarget as PickerTarget })}
              value={options.pickerTarget}
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-secondary [[data-options-more-content]_&]:hidden">Sample</span>
            <GlyphSegment glyphs={SAMPLE_GLYPHS}
              items={pickerSourceToggleItems()}
              label="Color picker sample source"
              onValueChange={(source) => updateToolOptions({ pickerSampleMerged: source === 'merged' })}
              value={options.pickerSampleMerged ? 'merged' : 'layer'}
            />
          </div>
          {group('picker-sample-size', <div className="flex items-center gap-2">
            <span className="text-[11px] text-secondary [[data-options-more-content]_&]:hidden">Area</span>
            <ToggleGroup
              items={pickerSampleSizeToggleItems()}
              label="Color picker sample size"
              onValueChange={(sampleSize) => updateToolOptions({ pickerSampleSize: Number(sampleSize) as PickerSampleSize })}
              value={options.pickerSampleSize.toString()}
            />
          </div>)}
          <PickerLayerSampleWarningPill
            meta={pickerLayerSampleWarningMeta(options, pickerLayerSampleAvailability)}
            onUseMerged={() => updateToolOptions({ pickerSampleMerged: true })}
          />
          <PickerLastPickPill
            meta={pickerLastPickMeta(lastPickedColor)}
            onCopy={copyLastPickedColor}
            onSave={saveLastPickedColor}
            onSendOpposite={sendLastPickedColorToOppositeSwatch}
          />
        </>
      ) : null}

      {activeTool === 'measure' ? <LazyMeasureOptionsBar /> : null}

      {/*
        No guide pill here: the status bar's Hint says the whole sentence 26 px
        below, and the 360 px chip could only telegraph it in fragments -- "Enter
        apply · Esc…", cut mid-word. Below 1024 the Hint is hidden and the
        gesture is carried by the crop HUD's own 44 px Apply/Cancel buttons.
      */}
      {activeTool === 'crop' ? (
        <>
          <CropSessionOptions
            choose={(preset) => { selectCropPreset(preset, actions?.startCropPreview); }}
            restart={(field) => { actions?.startCropPreview?.('canvas', field, true); }}
          />
          <span className="-mx-1 h-6"><Separator orientation="vertical" /></span>
          <CropFrameActions
            hasSelection={Boolean(document?.selection?.bounds)}
            // Read at the press: this bar draws before the canvas, whose action still holds the photo from before the last step.
            start={actions?.startCropPreview && ((from, opener) => { actions.startCropPreview?.(from, opener); })}
          />
          <span className="-mx-1 h-6"><Separator orientation="vertical" /></span>
          <CropOverlaySelect />
        </>
      ) : null}

      {activeTool === 'shape' || activeTool === 'pen' ? (
        <>
          {activeTool === 'shape' ? (
            <GlyphSegment glyphs={SHAPE_ICONS}
              items={shapeKindToggleItems()}
              label="Shape kind"
              onValueChange={(value) => {
                changeShapeKind(layerInFrame, pickedShapeKind(shapeListChoice(options)), value);
                armReadyShape(null);
                updateToolOptions(shapeListOptions(value));
              }}
              value={readyShapeArmed ? '' : shapeListChoice(options)}
            />
          ) : null}
          {activeTool === 'shape' ? <ReadyShapesButton /> : null}
          {activeTool === 'shape' && document ? (
            <GlyphAction detail={toolOptionsBarCopy.badges.detail} glyph={Badge} label={toolOptionsBarCopy.badges.label} onPress={() => useBadgePanelStore.getState().setOpen(true)} />
          ) : null}
          {activeTool === 'shape' && readyShapeNumbers ? readyShapeNumbers.knobs.map(({ label, max, min, start, tooltip, unit }, index) => (
            <SliderField
              ariaLabel={label}
              defaultValue={start}
              key={`${readyShapeNumbers.of}-${label}`}
              label={label}
              max={max}
              min={min}
              onChange={(value) => readyShapeNumbers.set(index, value)}
              onSettle={layerEdit.end}
              tooltip={tooltip}
              unit={unit}
              value={readyShapeNumbers.values[index] ?? start}
            />
          )) : framedRect ? (
            <SliderField
              ariaLabel={toolOptionsBarCopy.cornerRadiusLabel}
              unit="px"
              defaultValue={0}
              eased="length"
              key="framed-radius"
              label="Radius"
              max={Math.max(1, Math.floor(maxCornerRadius(framedRect)))}
              min={0}
              onChange={(shapeCornerRadius) => changeFramedShape(
                toolOptionsBarCopy.framedShape.steps.cornerRadius,
                (shape) => ({ ...shape, path: rectPathWithRadius(framedRect, shapeCornerRadius) }),
                () => updateToolOptions({ shapeCornerRadius }),
              )}
              onSettle={layerEdit.end}
              tooltip={toolOptionsBarCopy.framedShape.radiusTooltip}
              value={Math.round(framedRect.radius * 10) / 10}
            />
          ) : activeTool === 'shape' && !readyShapeArmed && shapeKindUsesSides(options.shapeKind) ? (
            <SliderField
              ariaLabel={options.shapeKind === 'star' ? 'Star points' : 'Polygon sides'}
              defaultValue={VECTOR_POLYGON_DEFAULT_SIDES}
              label={options.shapeKind === 'star' ? 'Points' : 'Sides'}
              max={VECTOR_POLYGON_MAX_SIDES}
              min={VECTOR_POLYGON_MIN_SIDES}
              onChange={(shapeSides) => updateToolOptions({ shapeSides })}
              tooltip={options.shapeKind === 'star' ? 'How many points the star gets.' : 'How many sides the regular polygon gets.'}
              value={options.shapeSides}
            />
          ) : activeTool === 'shape' && !readyShapeArmed && options.shapeKind === 'rect' ? (
            <SliderField
              ariaLabel={toolOptionsBarCopy.cornerRadiusLabel}
              unit="px"
              defaultValue={0}
              eased="length"
              label="Radius"
              max={VECTOR_SHAPE_MAX_CORNER_RADIUS}
              min={0}
              onChange={(shapeCornerRadius) => updateToolOptions({ shapeCornerRadius })}
              tooltip={toolOptionsBarCopy.shapeCornerRadiusTooltip}
              value={options.shapeCornerRadius}
            />
          ) : null}
          {framedShape ? vectorPaint.stroke && pathTakesHeads(framedShape.path) && (
            <LineHeadsSegment
              direction={pathDirection(framedShape.path, layerInFrame?.rotation ?? 0)}
              onChange={(heads) => {
                changeFramedShape(toolOptionsBarCopy.framedShape.steps.heads, (shape) => {
                  const { heads: _replaced, ...stroke } = shape.stroke;
                  return { ...shape, stroke: heads === 'none' ? stroke : { ...stroke, heads } };
                }, () => updateToolOptions({ shapeLineHeads: heads }));
                layerEdit.end();
              }}
              value={framedShape.stroke.heads ?? 'none'}
            />
          ) : activeTool === 'shape' && options.shapeKind === 'line' && (
            <LineHeadsSegment onChange={(shapeLineHeads) => updateToolOptions({ shapeLineHeads })} value={options.shapeLineHeads} />
          )}
          {activeTool === 'pen' || framedShape ? textOnPathButton : null}
          {/* Each paint is one thing: its switch, then its color. A line is always a stroke, so it has no switches. */}
          {drawsLine ? null : (
            <div className="flex items-center gap-2">
              <OptionSwitchButton
                meta={framedShape ? toolOptionsBarCopy.framedShape.fill : vectorFillSwitchMeta()}
                onToggle={() => {
                  const enabled = !vectorPaint.fill;
                  if (!framedShape) { updateToolOptions({ vectorFillEnabled: enabled }); return; }
                  const { fillOff, fillOn } = toolOptionsBarCopy.framedShape.steps;
                  changeFramedShape(enabled ? fillOn : fillOff, (shape) => ({ ...shape, fill: { ...shape.fill, enabled } }));
                  layerEdit.end();
                }}
                pressed={vectorPaint.fill}
              />
              {!vectorPaint.fill ? null : framedShape ? (
                <LayerColorSwatch
                  color={framedShape.fill.color}
                  edit={layerEdit}
                  key={layerInFrame?.id}
                  label={toolOptionsBarCopy.vectorColors.fill.label}
                  // A gradient has no one color; picking one replaces it.
                  mixed={Boolean(framedShape.fill.gradient)}
                  onPick={(color) => changeFramedShape(toolOptionsBarCopy.framedShape.steps.fillColor, (shape) => {
                    const { gradient: _replaced, ...fill } = shape.fill;
                    return { ...shape, fill: { ...fill, color: color.toLowerCase() } };
                  })}
                  tooltip={toolOptionsBarCopy.framedShape.fillColor}
                />
              ) : <VectorPaintSwatch color={shapeColors.fill} paint="fill" />}
            </div>
          )}
          <div className="flex items-center gap-2">
            {drawsLine ? <span aria-hidden="true" className="text-[11px] text-secondary">{vectorStrokeSwitchMeta().label}</span> : (
              <OptionSwitchButton
                meta={framedShape ? toolOptionsBarCopy.framedShape.stroke : vectorStrokeSwitchMeta()}
                // The Pen always draws one of the two, so turning off its only paint swaps to Fill.
                onToggle={() => {
                  if (framedShape) {
                    const enabled = !framedShape.stroke.enabled;
                    const { strokeOff, strokeOn } = toolOptionsBarCopy.framedShape.steps;
                    changeFramedShape(enabled ? strokeOn : strokeOff, (shape) => ({ ...shape, stroke: { ...shape.stroke, enabled } }));
                    layerEdit.end();
                  } else {
                    updateToolOptions(activeTool === 'pen' && vectorPaint.stroke && !vectorPaint.fill
                      ? { vectorFillEnabled: true, vectorStrokeEnabled: false }
                      : { vectorStrokeEnabled: !options.vectorStrokeEnabled });
                  }
                }}
                pressed={vectorPaint.stroke}
              />
            )}
            {!vectorPaint.stroke ? null : framedShape ? (
              <LayerColorSwatch
                color={framedShape.stroke.color}
                edit={layerEdit}
                key={layerInFrame?.id}
                label={toolOptionsBarCopy.vectorColors.stroke.label}
                onPick={(color) => changeFramedShape(
                  toolOptionsBarCopy.framedShape.steps.strokeColor,
                  (shape) => ({ ...shape, stroke: { ...shape.stroke, color: color.toLowerCase() } }),
                )}
                tooltip={toolOptionsBarCopy.framedShape.strokeColor}
              />
            ) : <VectorPaintSwatch color={drawsLine ? shapeColors.line : shapeColors.stroke} paint={drawsLine ? 'line' : 'stroke'} />}
          </div>
          {vectorPaint.stroke ? (
            <SliderField
              ariaLabel="Vector stroke width"
              unit="px"
              defaultValue={4}
              eased="length"
              label="Width"
              // The Adjust panel allows a wider stroke than the slider offers; the slider still has to show it.
              max={Math.max(MAX_ROW_STROKE_WIDTH, framedShape?.stroke.width ?? 0)}
              min={1}
              onChange={(vectorStrokeWidth) => {
                if (!framedShape) updateToolOptions({ vectorStrokeWidth });
                else changeFramedShape(toolOptionsBarCopy.framedShape.steps.strokeWidth, (shape) => ({ ...shape, stroke: { ...shape.stroke, width: vectorStrokeWidth } }));
              }}
              onSettle={framedShape ? layerEdit.end : undefined}
              tooltip={framedShape ? toolOptionsBarCopy.framedShape.widthTooltip : toolOptionsBarCopy.vectorStrokeWidthTooltip}
              value={framedShape ? framedShape.stroke.width : options.vectorStrokeWidth}
            />
          ) : null}
          {vectorPaint.fill || vectorPaint.stroke ? null : <p className="shrink-0 whitespace-nowrap text-[11px] text-secondary" role="status">{toolOptionsBarCopy.shapeNeedsPaint}</p>}
        </>
      ) : null}

      {activeTool === 'directSelect' ? <Suspense fallback={<div className="h-7" />}><DirectSelectOptions document={document} editIsActive={actions?.isCanvasEditActive} layer={activeLayer} /></Suspense> : null}

      {activeTool === 'hand' || activeTool === 'zoom' ? <ViewOptions steps={activeTool === 'zoom'} /> : null}
    </>
  );

  const moreRequested = moreOpenFor === activeTool;
  const raisedBefore = raised.tool === activeTool ? raised.groups : [];
  const raisedNow = moreRequested ? [] : renderedGroups.filter((entry) => entry.changed && !raisedBefore.includes(entry.id)).map((entry) => entry.id);
  if (raised.tool !== activeTool || raisedNow.length > 0) setRaised({ groups: [...raisedBefore, ...raisedNow], tool: activeTool });
  const restingGroups = renderedGroups.filter((entry) => entry.changed !== undefined && !raisedBefore.includes(entry.id) && !raisedNow.includes(entry.id)).map((entry) => entry.id);
  const movableGroups = movableOptionGroups(new Set(renderedGroups.map((entry) => entry.id).filter((id) => !restingGroups.includes(id))));
  const overflowStack = overflow.tool === activeTool ? overflow.groups.filter((id) => movableGroups.includes(id)) : [];
  const overflowedGroups: ReadonlySet<ToolOptionsGroupId> = new Set([...overflowStack, ...restingGroups]);
  const moreGroups = renderedGroups.filter((entry) => overflowedGroups.has(entry.id));
  const moreOpen = moreRequested && moreGroups.length > 0;
  // Something in More is off its default and there is no room for it in the bar.
  const moreHoldsChange = !moreOpen && moreGroups.some((entry) => entry.changed);

  return (
    <section
      aria-label={toolOptionsBarCopy.controlsLabel(activeToolMeta.label)}
      className="graphite-top relative flex h-optionsbar min-w-0 items-center overflow-hidden border-b border-strong bg-panel-raised px-3"
      data-document-state="ready"
      data-tool-options-bar="true"
      ref={optionsBarRef}
    >
      <PhotoOnItsWay place="options" />
      {activeTool === 'text' && selectedTextLayer ? (
        <Suspense fallback={null}>
          <TextBendHandle key={selectedTextLayer.id} layerId={selectedTextLayer.id} runEdit={(edit) => inlineTextDraftAdmission(actions).runEdit(edit)} />
        </Suspense>
      ) : null}
      {/* Horizontal scrolling stays as the last resort for a phone-width bar
          whose fixed groups alone do not fit; it has no buttons of its own. */}
      <div
        className="flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        ref={optionsViewportRef}
      >
        <div className="flex min-w-max items-center gap-4 pr-2" ref={optionsContentRef}>
          <OptionsOverflowContext.Provider value={overflowedGroups}>{row}</OptionsOverflowContext.Provider>
        </div>
      </div>
      <OptionsOverflowMeter
        contentRef={optionsContentRef}
        moreButtonRef={moreButtonRef}
        moreStays={restingGroups.length > 0}
        movableKey={movableGroups.join(' ')}
        onOverflow={(groups) => setOverflow({ groups, tool: activeTool })}
        overflowKey={overflowStack.join(' ')}
        paused={moreOpen}
        viewportRef={optionsViewportRef}
        widths={groupWidthsRef.current}
      />
      {moreGroups.length > 0 ? (
        <Popover.Root onOpenChange={(open) => setMoreOpenFor(open ? activeTool : null)} open={moreOpen}>
          <Popover.Trigger asChild>
            <button
              aria-label={toolOptionsBarCopy.more}
              className={GHOST_OPTION_BUTTON_CLASS + ' ml-2 flex items-center gap-1 data-[state=open]:bg-active data-[state=open]:text-primary'}
              data-options-more=""
              ref={moreButtonRef}
              type="button"
            >
              {toolOptionsBarCopy.moreVisible}
              {moreHoldsChange ? <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" data-options-more-changed="" /> : null}
              <ChevronDown aria-hidden="true" className="h-3 w-3 text-muted" />
            </button>
          </Popover.Trigger>
          {/* Not portalled: the controls stay inside this region, so their
              names and the region they belong to are the same as in the bar. */}
          <Popover.Content
            align="end"
            aria-label={toolOptionsBarCopy.moreLabel(activeToolMeta.label)}
            className={POPOVER_SURFACE_CLASS + ' flex flex-col gap-1 overflow-y-auto p-2 outline-none'}
            collisionPadding={8}
            data-options-more-content=""
            // Focus the panel, not its first control: that control's tooltip
            // would open with it and take the first Escape. Tab goes on in.
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (event.currentTarget as HTMLElement | null)?.focus();
            }}
            onCloseAutoFocus={(event) => {
              const after = afterMoreClosesRef.current;
              afterMoreClosesRef.current = null;
              if (!after) return;
              event.preventDefault();
              after();
            }}
            sideOffset={6}
            tabIndex={-1}
          >
            {moreGroups.map((entry) => (
              <div
                aria-label={toolOptionsBarCopy.moreGroupLabels[entry.id]}
                className="flex min-h-8 items-center gap-3"
                data-options-group={entry.id}
                data-options-more-own-label={toolOptionsBarCopy.moreRowsWithOwnLabel.has(entry.id) ? '' : undefined}
                key={entry.id}
                role="group"
              >
                <span aria-hidden="true" className="w-20 shrink-0 text-[11px] text-secondary">{toolOptionsBarCopy.moreRowsWithOwnLabel.has(entry.id) ? '' : toolOptionsBarCopy.moreGroupLabels[entry.id]}</span>
                {entry.node}
              </div>
            ))}
          </Popover.Content>
        </Popover.Root>
      ) : null}
    </section>
  );
}

const OptionsOverflowContext = createContext<ReadonlySet<ToolOptionsGroupId>>(new Set());

/** One movable group: in the bar, or nothing here while it is in More. */
function OptionsGroupSlot({ children, id }: { children: ReactNode; id: ToolOptionsGroupId }) {
  const overflowed = useContext(OptionsOverflowContext);

  if (overflowed.has(id)) {
    return null;
  }

  return (
    <div className="flex shrink-0 items-center" data-options-group={id}>
      {children}
    </div>
  );
}

/**
 * Measures the row after every commit that can change its fit and moves groups
 * between the bar and More in `nextOverflow`'s order, as many as the measured
 * widths call for in one commit. Frozen while More is open, so a control a
 * person is using never jumps away.
 */
function OptionsOverflowMeter({
  contentRef,
  moreButtonRef,
  moreStays,
  movableKey,
  onOverflow,
  overflowKey,
  paused,
  viewportRef,
  widths,
}: {
  contentRef: RefObject<HTMLDivElement | null>;
  moreButtonRef: RefObject<HTMLButtonElement | null>;
  /** More holds resting options, so bringing the last moved group back does not take the button away. */
  moreStays: boolean;
  movableKey: string;
  onOverflow: (groups: readonly ToolOptionsGroupId[]) => void;
  overflowKey: string;
  paused: boolean;
  viewportRef: RefObject<HTMLDivElement | null>;
  widths: Map<ToolOptionsGroupId, number>;
}) {
  const onOverflowRef = useRef(onOverflow);
  const portalGroupRef = useRef<ToolOptionsGroupId | null>(null);
  /** The More button's width and margin, last time it was shown (0 before). */
  const moreWidthRef = useRef(0);

  useLayoutEffect(() => {
    onOverflowRef.current = onOverflow;
  });

  useEffect(() => {
    const trackGroup = (event: Event) => {
      const content = contentRef.current;
      const target = event.target instanceof Element ? event.target : null;
      if (!content || !target) return;
      const groupElement = target.closest<HTMLElement>('[data-options-group]');
      if (groupElement && content.contains(groupElement)) {
        portalGroupRef.current = groupElement.dataset.optionsGroup as ToolOptionsGroupId;
        return;
      }
      if (!target.closest('[data-radix-popper-content-wrapper], [role="listbox"], [role="dialog"]')) {
        portalGroupRef.current = null;
      }
    };
    globalThis.document.addEventListener('pointerdown', trackGroup, true);
    globalThis.document.addEventListener('focusin', trackGroup, true);
    return () => {
      globalThis.document.removeEventListener('pointerdown', trackGroup, true);
      globalThis.document.removeEventListener('focusin', trackGroup, true);
    };
  }, [contentRef]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;

    if (!viewport || !content || paused) {
      return;
    }

    const movable = movableKey === '' ? [] : movableKey.split(' ') as ToolOptionsGroupId[];
    const overflowed = overflowKey === '' ? [] : overflowKey.split(' ') as ToolOptionsGroupId[];
    // The sizes the last evaluation read; a ResizeObserver callback that reports
    // the same sizes (its first callback always does) changes nothing.
    let measured = { content: -1, viewport: -1 };
    const evaluate = () => {
      for (const element of content.querySelectorAll<HTMLElement>('[data-options-group]')) {
        widths.set(element.dataset.optionsGroup as ToolOptionsGroupId, element.getBoundingClientRect().width);
      }

      const more = moreButtonRef.current;
      if (more) moreWidthRef.current = more.getBoundingClientRect().width + (Number.parseFloat(getComputedStyle(more).marginLeft) || 0);
      const gap = Number.parseFloat(getComputedStyle(content).columnGap) || 0;
      const isPinned = (id: ToolOptionsGroupId) => {
        if (portalGroupRef.current === id) return true;
        const groupElement = content.querySelector(`[data-options-group="${id}"]`);
        return Boolean(
          groupElement?.contains(globalThis.document.activeElement)
            || groupElement?.querySelector('[aria-expanded="true"], [data-state="open"]'),
        );
      };
      const widthOf = (id: ToolOptionsGroupId) => widths.get(id);
      let needed = content.getBoundingClientRect().width;
      let available = viewport.clientWidth;
      measured = { content: needed, viewport: available };
      let moreShown = more !== null;
      // Steps `nextOverflow` forward on the measured widths, so a tool switch
      // that needs several groups moved commits once instead of once per group.
      // The steps estimate (a group's own width plus one gap; the More button's
      // last measured width); the next measurement corrects any miss.
      let current: readonly ToolOptionsGroupId[] = overflowed;
      let direction = 0;
      for (let step = 0; step <= movable.length; step += 1) {
        const next = nextOverflow(movable, current, {
          available, gap, isPinned, moreWidth: moreShown && !moreStays ? moreWidthRef.current : 0, needed, widthOf,
        });
        const stepDirection = Math.sign(next.length - current.length);
        if (stepDirection === 0 || (direction !== 0 && stepDirection !== direction)) break;
        direction = stepDirection;
        if (stepDirection > 0) {
          needed -= (widths.get(next[next.length - 1]) ?? 0) + gap;
          if (!moreShown) { available -= moreWidthRef.current; moreShown = true; }
        } else {
          needed += (widths.get(current[current.length - 1]) ?? 0) + gap;
          if (next.length === 0 && moreShown && !moreStays) { available += moreWidthRef.current; moreShown = false; }
        }
        current = next;
      }

      if (current.join(' ') !== overflowKey) {
        onOverflowRef.current(current);
      }
    };

    evaluate();
    // Layout is already current when a ResizeObserver calls back, so these
    // reads are cheap; the full evaluation (every group, styles) is not.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (viewport.clientWidth === measured.viewport && content.getBoundingClientRect().width === measured.content) return;
      evaluate();
    });
    observer?.observe(viewport);
    observer?.observe(content);

    return () => observer?.disconnect();
  }, [contentRef, moreButtonRef, moreStays, movableKey, overflowKey, paused, viewportRef, widths]);

  return null;
}

// ── 3. Gradient Editor ─────────────────────────────────────────────────────────

/**
 * The color a new stop takes: the one the ramp already shows there, so adding a stop never changes the
 * gradient until the person edits it.
 */
function gradientStopAt(stops: readonly GradientStop[], offset: number, blendSpace: GradientBlendSpace): Pick<GradientStop, 'color' | 'opacity'> {
  const { a, b, g, r } = sampleGradientStops(stops, offset, blendSpace);
  return { color: rgbaToHex({ r: linearToSrgbChannel(r), g: linearToSrgbChannel(g), b: linearToSrgbChannel(b), a: 1 }), opacity: a };
}

function GradientRampEditor({
  blendSpace,
  onChange,
  reverse,
  stops,
}: {
  blendSpace: GradientBlendSpace;
  onChange: (stops: GradientStop[]) => void;
  /** The bar's strip shows what the next drag paints; the editor below it keeps the stops' own order. */
  reverse: boolean;
  stops: readonly GradientStop[];
}) {
  const normalized = normalizeGradientStops(stops);
  const stopButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const [focusStopId, setFocusStopId] = useState<string | null>(null);
  // Why a typed stop position or opacity became 0 or 100, under that stop's row until its next commit.
  const [stopNotice, setStopNotice] = useState(null as { id: string; text: string } | null);

  useEffect(() => {
    if (!focusStopId) {
      return;
    }

    stopButtonRefs.current.get(focusStopId)?.focus();
    setFocusStopId(null);
  }, [focusStopId, normalized]);
  const cssGradient = gradientPreviewStops(normalized);
  const updateStop = (id: string, patch: Partial<GradientStop>) => {
    onChange(normalizeGradientStops(normalized.map((stop) => stop.id === id ? { ...stop, ...patch } : stop)));
  };
  const removeStop = (id: string) => {
    if (normalized.length <= 2) return;
    const index = normalized.findIndex((stop) => stop.id === id);
    setFocusStopId((normalized[index + 1] ?? normalized[index - 1])?.id ?? null);
    onChange(normalized.filter((stop) => stop.id !== id));
  };
  const addStopAt = (offset: number) => {
    onChange(normalizeGradientStops([
      ...normalized,
      { id: nextGradientStopId(normalized), offset, ...gradientStopAt(normalized, offset, blendSpace) },
    ]));
  };
  const addStop = () => {
    let widestStart = 0;
    let widestEnd = 1;
    let widestGap = -1;

    for (let index = 1; index < normalized.length; index += 1) {
      const left = normalized[index - 1];
      const right = normalized[index];

      if (left && right && right.offset - left.offset > widestGap) {
        widestStart = left.offset;
        widestEnd = right.offset;
        widestGap = right.offset - left.offset;
      }
    }

    addStopAt((widestStart + widestEnd) / 2);
  };

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          aria-label={`Edit custom gradient with ${countNoun(normalized.length, 'color stop')}`}
          className="btn btn-quiet focus-ring mo-press numeric flex h-7 w-28 items-center gap-2 rounded bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
          type="button"
        >
          <GradientStrip className="h-3 flex-1 rounded-sm" reverse={reverse} stops={cssGradient} />
          {normalized.length.toString()} stops
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          aria-label="Custom gradient"
          className={POPOVER_SURFACE_CLASS + ' flex w-[330px] flex-col overflow-hidden'}
          collisionPadding={8}
          onEscapeKeyDown={(event) => {
            if (escapeBelongsToActiveDraft(event.target)) {
              event.preventDefault();
            }
          }}
          sideOffset={6}
        >
          <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
            <div className={DIALOG_SECTION_LABEL_CLASS}>Custom gradient</div>
            <TooltipIconButton
              label="Reset custom gradient"
              onClick={() => onChange(DEFAULT_GRADIENT_STOPS.map((stop) => ({ ...stop })))}
              side="bottom"
              size="sm"
              tooltip={toolOptionsBarCopy.resetGradient}
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
            </TooltipIconButton>
          </div>
          <Tooltip content={toolOptionsBarCopy.gradientAddStopHere} side="top">
            <button
              aria-label={toolOptionsBarCopy.gradientAddStopHere}
              className="focus-ring block w-full shrink-0 cursor-copy rounded"
              onClick={(event) => {
                const bounds = event.currentTarget.getBoundingClientRect();
                // A key press has no pointer position; it takes the widest gap, as Add stop does.
                if (event.detail === 0 || bounds.width <= 0) addStop();
                else addStopAt(Math.round(Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)) * 100) / 100);
              }}
              type="button"
            >
              <GradientStrip className="h-8 rounded" stops={cssGradient} />
            </button>
          </Tooltip>
          <div className="mb-2 shrink-0">
            <Suspense fallback={<div className="h-6" />}><GradientStopHandles onMove={(id, offset) => updateStop(id, { offset })} onRemove={removeStop} stops={normalized} /></Suspense>
          </div>
          <div className="mb-3 flex shrink-0 flex-wrap gap-1">
            {GRADIENT_PRESETS.map((preset) => {
              const presetStops = instantiateGradientPreset(preset);

              return (
                <button
                  aria-pressed={sameRamp(presetStops, normalized)}
                  className={POPOVER_QUIET_BUTTON_CLASS + ' gap-2 px-2 py-1 aria-pressed:bg-accent-surface-strong'}
                  key={preset.id}
                  onClick={() => onChange(instantiateGradientPreset(preset))}
                  type="button"
                >
                  <GradientStrip className="h-3 w-7 shrink-0 rounded-sm" stops={gradientPreviewStops(presetStops)} />
                  {preset.label}
                </button>
              );
            })}
          </div>
          <div aria-hidden="true" className="mb-1 grid shrink-0 grid-cols-[22px_1fr_1fr_28px] gap-2 pr-1 text-[11px] text-muted">
            <span className="col-start-2">Position</span>
            <span>Opacity</span>
          </div>
          <div className="max-h-56 min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain pb-1 pr-1">
            {normalized.map((stop, index) => (
              <Fragment key={stop.id}>
              <div className="grid grid-cols-[22px_1fr_1fr_28px] items-center gap-2">
                <ColorSwatch
                  hideLabel
                  label={toolOptionsBarCopy.gradientStopColor(index + 1)}
                  onChange={(color) => updateStop(stop.id, { color })}
                  value={stop.color}
                />
                <div className="flex min-w-0 items-center gap-0.5 text-[11px] text-muted">
                  <DraftNumberInput
                    aria-label={toolOptionsBarCopy.gradientStopPosition(index + 1)}
                    className="!h-6 !px-1 !text-[11px]"
                    label=""
                    math
                    max={100}
                    min={0}
                    onClamp={(typed, committed) => setStopNotice({ id: stop.id, text: clampNoticeText(toolOptionsBarCopy.gradientStopPosition(index + 1), typed, committed, '%') })}
                    onCommit={(position) => { setStopNotice(null); updateStop(stop.id, { offset: position / 100 }); }}
                    value={roundForDisplay(stop.offset * 100, 1)}
                  />
                  <span aria-hidden="true">%</span>
                </div>
                <div className="flex min-w-0 items-center gap-0.5 text-[11px] text-muted" data-gradient-stop-opacity="">
                  <DraftNumberInput
                    aria-label={toolOptionsBarCopy.gradientStopOpacity(index + 1)}
                    className="!h-6 !px-1 !text-[11px]"
                    label=""
                    math
                    max={100}
                    min={0}
                    onClamp={(typed, committed) => setStopNotice({ id: stop.id, text: clampNoticeText(toolOptionsBarCopy.gradientStopOpacity(index + 1), typed, committed, '%') })}
                    onCommit={(opacity) => { setStopNotice(null); updateStop(stop.id, { opacity: opacity / 100 }); }}
                    value={roundForDisplay(stop.opacity * 100, 1)}
                  />
                  <span aria-hidden="true">%</span>
                </div>
                {/* aria-disabled, not disabled: a disabled button takes no focus or hover, so it could not say why. */}
                <Tooltip content={normalized.length <= 2 ? toolOptionsBarCopy.gradientMinimumStops : toolOptionsBarCopy.deleteGradientStopTooltip} side="bottom">
                <button
                  aria-disabled={normalized.length <= 2 ? 'true' : undefined}
                  aria-label={toolOptionsBarCopy.deleteGradientStop(index + 1)}
                  className="btn btn-ghost focus-ring mo-press grid h-7 w-7 shrink-0 place-items-center rounded text-muted hover:text-danger transition-colors duration-150 ease-pro hover:bg-button-fill"
                  onClick={() => removeStop(stop.id)}
                  ref={(node) => {
                    if (node) {
                      stopButtonRefs.current.set(stop.id, node);
                    } else {
                      stopButtonRefs.current.delete(stop.id);
                    }
                  }}
                  type="button"
                >
                  <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
                </Tooltip>
              </div>
              <ClampNotice text={stopNotice?.id === stop.id ? stopNotice.text : null} />
              </Fragment>
            ))}
          </div>
          <button
            className={POPOVER_QUIET_BUTTON_CLASS + ' mt-3 h-7 shrink-0 gap-1.5 self-start px-2.5'}
            onClick={addStop}
            type="button"
          >
            <Plus aria-hidden="true" className="h-3.5 w-3.5" /> Add stop
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// ── 4. Text Styling Controls ──────────────────────────────────────────────────

/**
 * The color of an open draft, or of text still to be made; a committed layer has `LayerColorSwatch`. Each tick goes to
 * `onLive`, except over letters of different colors: the draft would lose which was which, and Escape could not put them
 * back, so there the pick shows here and reaches the text once, when the picking ends.
 */
function TextColorSwatch({ color, label, mixed, onLive, onPick }: {
  color: string; label: string; mixed: boolean; onLive: (color: string) => void; onPick: (color: string) => void;
}) {
  const live = useRef(false);
  const openedWith = useRef(color);
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const pickRef = useRef(onPick);
  useLayoutEffect(() => { pickRef.current = onPick; }, [onPick]);
  const hold = useCallback((next: string | null) => { draftRef.current = next; setDraft(next); }, []);
  const settle = useCallback(() => {
    const next = draftRef.current;
    hold(null);
    if (next !== null) pickRef.current(next);
  }, [hold]);
  useEffect(() => settle, [settle]);
  // A press on canvas text opens its edit before the picker hears the press and closes, and an open edit refuses the
  // pick. Capture on the window settles it first.
  const picking = draft !== null;
  useEffect(() => {
    if (!picking) return undefined;
    const onPress = (event: Event) => {
      if (!(event.target instanceof Element && event.target.closest('[data-radix-popper-content-wrapper]'))) settle();
    };
    window.addEventListener('pointerdown', onPress, true);
    return () => window.removeEventListener('pointerdown', onPress, true);
  }, [picking, settle]);
  return (
    <ColorSwatch
      hideLabel
      label={label}
      mixed={mixed && draft === null}
      onCancel={() => {
        if (live.current && color !== openedWith.current) onLive(openedWith.current);
        hold(null);
      }}
      onChange={(next) => { if (live.current) onLive(next); else hold(next); }}
      onOpenChange={(open) => {
        if (!open) { settle(); return; }
        live.current = !mixed;
        openedWith.current = color;
      }}
      value={draft ?? color}
    />
  );
}

function textToolControls({
  align,
  bold,
  color,
  content,
  fontFamily,
  fontSize,
  group,
  italic,
  letterSpacing,
  layerEdit,
  layerId,
  lineHeight,
  mixed,
  onAlignChange,
  onBoldChange,
  onColorChange,
  onContentChange,
  onFontFamilyChange,
  onFontSizeChange,
  onFontSizeScrub,
  onItalicChange,
  onLayerColorPick,
  onLetterSpacingChange,
  onLetterSpacingScrub,
  onLineHeightChange,
  onLineHeightScrub,
  onReturnFocus,
  onWeightChange,
  readableControl,
  bendControl,
  styleMenu,
  weight,
  weights,
}: {
  align: TextContent['align'];
  bold: boolean;
  color: string;
  content: string;
  fontFamily: string;
  fontSize: number;
  group: (id: ToolOptionsGroupId, node: ReactNode, changed?: boolean) => ReactNode;
  italic: boolean;
  letterSpacing: number;
  layerEdit: OneStepLayerEdit;
  /** The committed layer being edited: a scrub or a color pick shows on it at once, through `layerEdit`, as one Undo step. */
  layerId: string | undefined;
  lineHeight: number;
  /** Fields in which the letters these controls change differ from each other. */
  mixed: { readonly [K in 'bold' | 'color' | 'fontFamily' | 'fontSize' | 'italic' | 'letterSpacing']: boolean };
  onAlignChange: (align: TextContent['align']) => void;
  onBoldChange: (bold: boolean) => void;
  onColorChange: (color: string) => void;
  onContentChange: (content: string) => void;
  onFontFamilyChange: (fontFamily: string) => void;
  onFontSizeChange: (fontSize: number) => void;
  onFontSizeScrub: (fontSize: number) => void;
  onItalicChange: (italic: boolean) => void;
  onLayerColorPick: (color: string) => void;
  onLetterSpacingChange: (letterSpacing: number) => void;
  onLetterSpacingScrub: (letterSpacing: number) => void;
  onLineHeightChange: (lineHeight: number) => void;
  onLineHeightScrub: (lineHeight: number) => void;
  /** A bar text field (size, font search) hands focus back to an open draft on Enter or Escape. */
  onReturnFocus?: () => void;
  onWeightChange: (weight: number) => void;
  /** Null while there are no words for it to act on. */
  readableControl: ReactNode;
  /** Bend, for a selected text layer or open text draft. */
  bendControl: ReactNode;
  styleMenu: ReactNode;
  /** Null when the letters differ. */
  weight: number | null;
  /** The font's own weights; empty when it has none beyond Bold, and then there is no Weight control. */
  weights: readonly number[];
}) {
  const weightOptions = [
    ...(weight === null ? [{ value: 'mixed', label: '—', disabled: true }] : []),
    ...[...new Set(weight === null ? weights : [...weights, Math.round(weight)])].sort((left, right) => left - right)
      .map((choice) => ({ value: choice.toString(), label: fontWeightName(choice) })),
  ];
  const boldMeta = textStyleToggleMeta('bold', bold);
  const italicMeta = textStyleToggleMeta('italic', italic);
  return (
    <div className="flex items-center gap-2" onKeyDown={(event) => {
      // The color picker's fields bubble here through its portal; taking focus would close it before it can cancel.
      if ((event.key === 'Enter' || event.key === 'Escape') && event.target instanceof HTMLInputElement
        && !event.target.closest('[data-color-picker]')) onReturnFocus?.();
    }}>
      {group('text-style-preset', styleMenu)}
      {group('text-font',
        <div className="flex w-[150px] items-center gap-2">
          <span className="text-[11px] text-secondary [[data-options-more-content]_&]:hidden">Font</span>
          <div className="min-w-0 flex-1">
            <FontBrowser
              align="start"
              mixed={mixed.fontFamily}
              onChange={onFontFamilyChange}
              onClose={onReturnFocus}
              previewOnText={WHOLE_TEXT}
              triggerClassName="w-full"
              value={fontFamily}
            />
          </div>
        </div>,
      )}
      {weights.length > 0 ? group('text-weight',
        <div className="max-w-[104px]">
          <Select
            label="Text weight"
            onChange={(value) => { if (value !== 'mixed') onWeightChange(Number(value)); }}
            options={weightOptions}
            value={weight === null ? 'mixed' : Math.round(weight).toString()}
          />
        </div>,
      ) : null}
      <CompactNumber
        {...compactToolNumberMeta('text-font-size')}
        max={2000}
        min={6}
        layerScrub={layerId === undefined ? undefined : { end: layerEdit.end, tick: onFontSizeScrub }}
        mixed={mixed.fontSize}
        onValue={onFontSizeChange}
        value={fontSize}
      />
      {group('text-color',
        layerId === undefined
          ? <TextColorSwatch color={color} key="draft" label="Text color" mixed={mixed.color} onLive={onColorChange} onPick={onColorChange} />
          : <LayerColorSwatch color={color} edit={layerEdit} key={layerId} label="Text color" mixed={mixed.color} onPick={onLayerColorPick} />,
      )}
      {group('text-emphasis', <div className="flex overflow-hidden rounded bg-control-fill">
        <TextStyleButton
          active={mixed.bold ? 'mixed' : bold}
          ariaLabel={boldMeta.ariaLabel}
          icon={<Bold aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => onBoldChange(!bold)}
          tooltip={boldMeta.tooltip}
        />
        <TextStyleButton
          active={mixed.italic ? 'mixed' : italic}
          ariaLabel={italicMeta.ariaLabel}
          icon={<Italic aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => onItalicChange(!italic)}
          tooltip={italicMeta.tooltip}
        />
      </div>)}
      {group('text-alignment', <ToggleGroup
        items={textAlignToggleItems().map((item) => ({
          ...item,
          icon: textAlignIcon(item.value as TextContent['align']),
          iconOnly: true,
        }))}
        label="Text alignment"
        onValueChange={(textAlign) => onAlignChange(textAlign as TextContent['align'])}
        value={align}
      />)}
      {group('text-line-height', <CompactNumber
        {...compactToolNumberMeta('text-line-height')}
        max={3}
        min={0.5}
        layerScrub={layerId === undefined ? undefined : { end: layerEdit.end, tick: onLineHeightScrub }}
        onValue={onLineHeightChange}
        step={0.05}
        value={lineHeight}
      />, lineHeight !== 1.25)}
      {group('text-tracking', <CompactNumber
        {...compactToolNumberMeta('text-letter-spacing')}
        max={80}
        min={-20}
        layerScrub={layerId === undefined ? undefined : { end: layerEdit.end, tick: onLetterSpacingScrub }}
        mixed={mixed.letterSpacing}
        onValue={onLetterSpacingChange}
        step={0.5}
        value={letterSpacing}
      />, letterSpacing !== 0 || mixed.letterSpacing)}
      {bendControl ? group('text-bend', bendControl) : null}
      {readableControl ? group('text-readable', readableControl) : null}
      {group('text-placeholder', <div className="flex items-center gap-2">
        <span aria-hidden="true" className="shrink-0 text-[11px] text-secondary [[data-options-more-content]_&]:hidden">{textPlacementCopy.newTextDefaults}</span>
        <input
          aria-label={textPlacementCopy.newTextDefaults}
          className={FIELD_CLASS.panel + ' w-[122px]'}
          onChange={(event) => onContentChange(event.currentTarget.value)}
          spellCheck={false}
          value={content}
        />
      </div>, false)}
    </div>
  );
}

function TextStyleButton({
  active,
  ariaLabel,
  icon,
  onClick,
  tooltip,
}: {
  /** 'mixed' when only some of the letters have it; the next press gives it to all of them. */
  active: boolean | 'mixed';
  ariaLabel: string;
  icon: ReactNode;
  onClick: () => void;
  tooltip: string;
}) {
  return (
    <Tooltip content={tooltip}>
      <button
        aria-label={ariaLabel}
        aria-pressed={active}
        className={clsx(BUTTON_ICON_TOGGLE, active === 'mixed' && 'relative ' + MIXED_STYLE_MARK_CLASS)}
        onClick={onClick}
        type="button"
      >
        {icon}
      </button>
    </Tooltip>
  );
}

function textAlignIcon(align: TextContent['align']): ReactNode {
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

// ── 5. Brush Tip Library ───────────────────────────────────────────────────────

function BrushTipThumbnail({ dataUrl, size = 'h-8 w-8', tip }: { dataUrl?: string; size?: string; tip?: BrushTip }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!tip || !ref.current) return;
    const canvas = ref.current;
    canvas.width = tip.width;
    canvas.height = tip.height;
    const context = canvas.getContext('2d');
    if (!context) return;
    const image = context.createImageData(tip.width, tip.height);
    for (let index = 0; index < tip.mask.length; index += 1) {
      const offset = index * 4;
      image.data[offset] = 236;
      image.data[offset + 1] = 236;
      image.data[offset + 2] = 240;
      image.data[offset + 3] = Math.round((tip.mask[index] ?? 0) * 255);
    }
    context.putImageData(image, 0, 0);
  }, [tip]);
  return dataUrl && !tip
    ? <img alt="" className={size + ' rounded object-contain'} src={dataUrl} />
    : <canvas aria-hidden="true" className={size + ' rounded object-contain'} ref={ref} />;
}

function BrushTipPicker({
  activeTool,
  options,
  updateToolOptions,
}: {
  activeTool: 'brush' | 'eraser';
  options: ToolOptionsState;
  updateToolOptions: (options: Partial<ToolOptionsState>) => void;
}) {
  const actions = useCanvasActions();
  const customTips = useEditorStore((state) => state.customBrushTips);
  const decodedTips = useEditorStore((state) => state.decodedBrushTips);
  const addCustomBrushTip = useEditorStore((state) => state.addCustomBrushTip);
  const cacheDecodedBrushTip = useEditorStore((state) => state.cacheDecodedBrushTip);
  const deleteCustomBrushTip = useEditorStore((state) => state.deleteCustomBrushTip);
  const fileInput = useRef<HTMLInputElement>(null);
  const tipSelectionIntentRef = useRef(0);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  // Read as the list opens, so the rows never move under the pointer.
  const [recentTips, setRecentTips] = useState<readonly string[]>([]);
  const zoom = useEditorStore((state) => (listOpen ? state.viewport.zoom : 1));
  const foreground = useEditorStore(paintForegroundColor);
  const starters = getStarterBrushTips();
  const activeId = activeTool === 'eraser' ? options.eraserTipId : options.brushTipId;
  const angle = activeTool === 'eraser' ? options.eraserTipAngle : options.brushTipAngle;
  const followsDirection = activeTool === 'eraser' ? options.eraserTipFollowDirection : options.brushTipFollowDirection;
  const activeTip = activeId ? starters.find((tip) => tip.id === activeId) ?? decodedTips[activeId] : undefined;
  const activeStored = customTips.find((tip) => tip.id === activeId);
  const activeName = activeTip?.name ?? activeStored?.name ?? 'Round';
  const pendingDelete = customTips.find((tip) => tip.id === pendingDeleteId) ?? null;
  const brushTipLibraryFull = customTips.length >= MAX_CUSTOM_BRUSH_TIPS;

  useEffect(() => () => {
    tipSelectionIntentRef.current += 1;
  }, [activeTool]);

  const setTipId = (id: string | null) => updateToolOptions(activeTool === 'eraser' ? { eraserTipId: id } : { brushTipId: id });
  const selectTip = async (id: string | null) => {
    const intent = ++tipSelectionIntentRef.current;
    if (!id) {
      setTipId(null);
      return;
    }
    if (starters.some((tip) => tip.id === id) || decodedTips[id]) {
      setTipId(id);
      return;
    }
    const stored = customTips.find((tip) => tip.id === id);
    if (!stored) return;
    const isCurrentStoredTip = () => useEditorStore.getState().customBrushTips.find((tip) => tip.id === id) === stored;
    try {
      const tip = await decodeStoredBrushTip(stored);
      if (tipSelectionIntentRef.current !== intent || !isCurrentStoredTip()) return;
      cacheDecodedBrushTip(tip);
      setTipId(id);
    } catch {
      if (tipSelectionIntentRef.current === intent && isCurrentStoredTip()) {
        actions?.showToast(EDITOR_ERROR.readBrushTip, 'error');
      }
    }
  };

  const importTip = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    const intent = ++tipSelectionIntentRef.current;
    if (customTips.length >= MAX_CUSTOM_BRUSH_TIPS) {
      actions?.showToast('Brush tip library is full. Delete a custom tip before importing another.', 'info');
      return;
    }
    const baseName = file.name.replace(/\.png$/i, '').trim() || 'Imported Tip';
    const randomId = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Date.now().toString(36) + '-' + file.lastModified.toString(36);
    try {
      const decoded = await decodeBrushTipPngFile(file, 'custom:' + randomId, baseName);
      const result = addCustomBrushTip(decoded.stored, decoded.tip);
      if (result === 'storage-error') {
        actions?.showToast('Could not save the brush tip. Local storage may be full or disabled.', 'error');
        return;
      }
      if (result === 'full') {
        actions?.showToast('Brush tip library is full. Delete a custom tip before importing another.', 'info');
        return;
      }
      if (tipSelectionIntentRef.current === intent) {
        setTipId(decoded.tip.id);
      }
    } catch {
      actions?.showToast(EDITOR_ERROR.importBrushTip, 'error');
    }
  };

  /*
   * The trash button that opened the confirmation lives in the row it deletes,
   * so the dialog's opener is gone after Delete Tip and focus fell to the
   * canvas. Return to the "Round" choice while the popover is still
   * open, else to the popover's trigger, which is always mounted.
   */
  const tipTriggerRef = useRef<HTMLButtonElement | null>(null);
  const roundTipRef = useRef<HTMLButtonElement | null>(null);
  const tipListRef = useRef<HTMLDivElement | null>(null);
  const moveTipFocus = (event: ReactKeyboardEvent<HTMLElement>) => {
    const tips = [...(tipListRef.current?.querySelectorAll<HTMLButtonElement>('button[aria-pressed]') ?? [])];
    const from = tips.indexOf(event.target as HTMLButtonElement);
    const to = event.key === 'ArrowDown' ? from + 1 : event.key === 'ArrowUp' ? from - 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? tips.length - 1 : null;
    if (from < 0 || to === null) return;
    event.preventDefault();
    tips[Math.min(tips.length - 1, Math.max(0, to))]?.focus();
  };
  const tipDeleteFocusFallback = () => (roundTipRef.current?.isConnected ? roundTipRef.current : tipTriggerRef.current);

  const confirmDelete = () => {
    if (!pendingDeleteId) return;
    tipSelectionIntentRef.current += 1;
    const result = deleteCustomBrushTip(pendingDeleteId);
    if (result === 'storage-error') {
      actions?.showToast(toolOptionsBarCopy.brushTipDeleteFailed, 'error');
      throw new Error(toolOptionsBarCopy.brushTipDeleteFailed);
    }
    if (options.brushTipId === pendingDeleteId) updateToolOptions({ brushTipId: null });
    if (options.eraserTipId === pendingDeleteId) updateToolOptions({ eraserTipId: null });
    setPendingDeleteId(null);
    actions?.showToast('Deleted the custom brush tip.', 'success');
  };

  // A pick closes the list: it hangs over the photo, and the next press there should paint.
  const pickTip = (id: string | null) => {
    setListOpen(false);
    rememberBrushTip(id ?? ROUND_TIP_ID);
    void selectTip(id);
  };
  const strokeLook = { color: activeTool === 'eraser' ? null : foreground, hardness: options.brushHardness, spacing: options.brushSpacing };
  const turn = { angle, followsStroke: followsDirection };
  const still = { angle: 0, followsStroke: false };
  const rows: { id: string; name: string; tip?: BrushTip; stored?: StoredBrushTip }[] = recentTipsFirst([
    { id: ROUND_TIP_ID, name: 'Round' },
    ...starters.map((tip) => ({ id: tip.id, name: tip.name, tip })),
    ...customTips.map((stored) => ({ id: stored.id, name: stored.name, stored, ...(decodedTips[stored.id] ? { tip: decodedTips[stored.id]! } : {}) })),
  ], recentTips);

  return (
    <>
      <Popover.Root onOpenChange={(open) => {
        if (open) setRecentTips(loadRecentBrushTips());
        setListOpen(open);
      }} open={listOpen}>
        <Tooltip content={toolOptionsBarCopy.brushTipTrigger(activeName)} side="bottom">
        <Popover.Trigger asChild>
          <button aria-label={toolOptionsBarCopy.brushTipTrigger(activeName)} data-options-list="brush-tips" ref={tipTriggerRef} className="btn btn-quiet focus-ring mo-press flex h-7 w-[116px] items-center gap-2 rounded bg-button-fill pl-1 pr-2 text-[11px] font-medium text-primary hover:bg-button-fill-hover" type="button">
            {activeId === null || activeTip ? (
              <span className="flex min-w-0 flex-1">
                <BrushStrokePreview {...strokeLook} {...(activeTip ? { ...turn, tip: activeTip } : still)} diameter={9} height={20} width={80} />
              </span>
            ) : (
              <>
                <span className="grid h-5 w-5 shrink-0 place-items-center overflow-hidden rounded-sm bg-[var(--brush-ground-dark)]"><BrushTipThumbnail dataUrl={activeStored?.dataUrl} size="h-4 w-4" /></span>
                <span className="min-w-0 flex-1 truncate text-left">{activeName}</span>
              </>
            )}
            <ChevronDown aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />
          </button>
        </Popover.Trigger>
        </Tooltip>
        <Popover.Portal>
          <Popover.Content align="start" aria-label={toolOptionsBarCopy.brushTipsHeading} className={POPOVER_SURFACE_CLASS + ' flex w-[360px] flex-col overflow-hidden'} collisionPadding={8} sideOffset={6} onOpenAutoFocus={(event) => {
            // Open on the tip in use, scrolled into view, so the arrows start from it.
            const current = tipListRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
            if (!current) return;
            event.preventDefault();
            current.focus();
          }}>
            <div className="mb-2 flex shrink-0 items-center justify-between px-1">
              <span className={DIALOG_SECTION_LABEL_CLASS}>{toolOptionsBarCopy.brushTipsHeading}</span>
              <span className="numeric text-[11px] text-secondary">{toolOptionsBarCopy.brushTipSize(options.brushSize)}</span>
            </div>
            <div className="max-h-80 min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain pb-1" onKeyDown={moveTipFocus} ref={tipListRef}>
              {rows.map(({ id, name, stored, tip }) => {
                const round = id === ROUND_TIP_ID;
                const active = round ? activeId === null : activeId === id;
                const look = { ...strokeLook, ...(tip ? { ...turn, tip } : still) };
                return (
                  <div className={clsx('flex items-center rounded transition-colors duration-150 ease-pro hover:bg-hover', stored && 'pr-1', active && POPOVER_ACTIVE_ROW_CLASS)} key={id}>
                    <button aria-label={name} aria-pressed={active} className={clsx('focus-ring flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1 text-left text-[12px]', active ? 'text-primary' : 'text-secondary')} onClick={() => pickTip(round ? null : id)} ref={round ? roundTipRef : undefined} type="button">
                      {round || tip
                        ? <BrushDabPreview {...look} diameter={options.brushSize * zoom} edge={44} />
                        : <span className="grid h-11 w-11 shrink-0 place-items-center rounded bg-[var(--brush-ground-dark)]"><BrushTipThumbnail dataUrl={stored?.dataUrl} /></span>}
                      <span className="min-w-0 flex-1 truncate">{name}</span>
                      {active ? <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> : null}
                      {round || tip ? <BrushStrokePreview {...look} diameter={22} height={44} width={stored ? 128 : 160} /> : null}
                    </button>
                    {stored ? (
                      <Tooltip content={'Delete brush tip “' + stored.name + '”'} side="top">
                        <button aria-label={'Delete brush tip “' + stored.name + '”'} className="btn btn-ghost btn-danger-ghost focus-ring mo-press grid h-7 w-7 shrink-0 place-items-center rounded text-muted hover:text-danger transition-colors duration-150 ease-pro hover:bg-danger-surface" onClick={() => { tipSelectionIntentRef.current += 1; setPendingDeleteId(stored.id); }} type="button"><Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button>
                      </Tooltip>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <button aria-describedby={brushTipLibraryFull ? 'brush-tip-library-full-hint' : undefined} className={POPOVER_QUIET_BUTTON_CLASS + ' mt-2 h-7 w-full shrink-0 justify-center gap-1.5'} disabled={brushTipLibraryFull} onClick={() => fileInput.current?.click()} type="button">
              <Upload aria-hidden="true" className="h-3.5 w-3.5" /> Import Tip…
            </button>
            {customTips.length > 0 && !brushTipLibraryFull ? <p className="numeric mt-1 shrink-0 text-[11px] text-muted">{customTips.length} of {MAX_CUSTOM_BRUSH_TIPS} imported</p> : null}
            {brushTipLibraryFull ? <p className="mt-1 shrink-0 text-[11px] text-muted" id="brush-tip-library-full-hint">{toolOptionsBarCopy.brushTipLibraryFull(MAX_CUSTOM_BRUSH_TIPS)}</p> : null}
            <input accept="image/png,.png" aria-label="Import brush tip PNG" className="hidden" onChange={(event) => void importTip(event)} ref={fileInput} type="file" />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {pendingDeleteId !== null ? (
        <ConfirmDialog body={pendingDelete ? 'Delete the custom brush tip “' + pendingDelete.name + '”? This removes its locally stored image.' : 'Delete this custom brush tip?'}
          confirmLabel="Delete Tip" facts={[{ label: 'Removes the stored image from this browser', tone: 'danger' }, { label: 'Strokes already painted are not changed', tone: 'muted' }]} icon={Trash2} subtitle="Custom brush tip" tone="danger" failureMessage={toolOptionsBarCopy.brushTipDeleteFailed} onConfirm={confirmDelete}
          onOpenChange={(open) => { if (!open) setPendingDeleteId(null); }} open returnFocusFallback={tipDeleteFocusFallback} title="Delete Custom Brush Tip" />
      ) : null}
    </>
  );
}

/** How an image tip turns, for the tool whose tip it is. */
function BrushTipAngleControls({ activeTool, options, updateToolOptions }: {
  activeTool: 'brush' | 'eraser'; options: ToolOptionsState; updateToolOptions: (options: Partial<ToolOptionsState>) => void;
}) {
  const angle = activeTool === 'eraser' ? options.eraserTipAngle : options.brushTipAngle;
  const followsDirection = activeTool === 'eraser' ? options.eraserTipFollowDirection : options.brushTipFollowDirection;
  return (
    <div className="flex items-center gap-4">
      <Suspense fallback={<div className="h-7 w-[132px]" />}><BrushTipAngleDial labelClassName={MORE_OWN_LABEL_CLASS} onChange={(value) => updateToolOptions(activeTool === 'eraser' ? { eraserTipAngle: value } : { brushTipAngle: value })} value={angle} /></Suspense>
      <ToggleGroup items={[{ value: 'fixed', label: 'Fixed angle', tooltip: 'Keep the tip at the angle you set' }, { value: 'follow', label: 'Follows stroke', tooltip: 'Turn the tip to follow the stroke' }]} label="Brush tip rotation" onValueChange={(value) => updateToolOptions(activeTool === 'eraser' ? { eraserTipFollowDirection: value === 'follow' } : { brushTipFollowDirection: value === 'follow' })} value={followsDirection ? 'follow' : 'fixed'} />
    </div>
  );
}

/** An on/off option: its name and the form controls' switch, so it never reads as the chosen one of several. */
// ── 6. Status and Intent Guidance ─────────────────────────────────────────────

/**
 * The readouts below all expand an abbreviated readout into a sentence, and
 * all used to carry that sentence as an `aria-label` on a bare `<div>`.
 * A div with no role maps to `role=generic`, where ARIA 1.2 PROHIBITS naming:
 * Chromium discards the label and exposes the element unnamed. jsdom does not
 * implement the prohibition, so the assertions passed on markup the browser
 * dropped. The shipped answer is StatusBar's: hide the abbreviation from
 * assistive technology and put the sentence beside it as content, which no role
 * prohibits. The visible text is unchanged.
 */
function FixedHardness({ behavior }: { behavior: { label: string; tooltip: string } }) {
  return (
    <Tooltip content={behavior.tooltip} side="bottom">
      <div className={'flex h-7 items-center gap-2 whitespace-nowrap text-[11px] text-secondary ' + HARDNESS_SLOT_CLASS}>
        <span aria-hidden="true" className={MORE_OWN_LABEL_CLASS}>{toolSliderMeta('brush-hardness').label}</span>
        <span aria-hidden="true" className="text-primary">{behavior.label}</span>
        <span className="sr-only">{behavior.tooltip}</span>
      </div>
    </Tooltip>
  );
}

function PickerLastPickPill({
  meta,
  onCopy,
  onSave,
  onSendOpposite,
}: {
  meta: ReturnType<typeof pickerLastPickMeta>;
  onCopy: () => void;
  onSave: () => void;
  onSendOpposite: () => void;
}) {
  if (!meta) {
    return null;
  }

  return (
    <div className="flex h-7 max-w-[372px] items-center gap-1">
      <Tooltip content={meta.tooltip} side="bottom">
        <div className="relative flex h-7 min-w-0 items-center gap-2 overflow-hidden rounded bg-control-fill px-2 text-[11px] text-secondary">
          <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-sm border border-border" style={{ backgroundColor: meta.color }} />
          <span aria-hidden="true" className="shrink-0 font-medium text-primary">{meta.label}</span>
          <span aria-hidden="true" className="shrink-0 text-muted">{meta.target}</span>
          <span className="sr-only">{meta.ariaLabel}</span>
        </div>
      </Tooltip>
      <TooltipIconButton
        className="border-transparent bg-control-fill hover:bg-control-fill-hover"
        label={meta.copyAriaLabel}
        onClick={onCopy}
        side="bottom"
        size="sm"
        tooltip={meta.copyTooltip}
      >
        <Copy aria-hidden="true" size={14} />
      </TooltipIconButton>
      <TooltipIconButton
        className="border-transparent bg-control-fill hover:bg-control-fill-hover"
        label={meta.oppositeAriaLabel}
        onClick={onSendOpposite}
        side="bottom"
        size="sm"
        tooltip={meta.oppositeTooltip}
      >
        <ArrowLeftRight aria-hidden="true" size={14} />
      </TooltipIconButton>
      <TooltipIconButton
        className="border-transparent bg-control-fill hover:bg-control-fill-hover"
        label={meta.saveAriaLabel}
        onClick={onSave}
        side="bottom"
        size="sm"
        tooltip={meta.saveTooltip}
      >
        <Plus aria-hidden="true" size={14} />
      </TooltipIconButton>
    </div>
  );
}

function PickerLayerSampleWarningPill({
  meta,
  onUseMerged,
}: {
  meta: ReturnType<typeof pickerLayerSampleWarningMeta>;
  onUseMerged: () => void;
}) {
  if (!meta) {
    return null;
  }

  return (
    <div className="relative flex h-7 max-w-[248px] items-center overflow-hidden rounded bg-control-fill text-[11px]">
      <Tooltip content={meta.tooltip} side="bottom">
        <span aria-hidden="true" className="min-w-0 truncate px-2 text-secondary">{meta.label}</span>
      </Tooltip>
      <span className="sr-only">{meta.ariaLabel}</span>
      <Tooltip content={meta.actionTooltip} side="bottom">
        <button
          aria-label={meta.actionAriaLabel}
          className="focus-ring h-full shrink-0 px-2 font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover active:bg-active"
          onClick={onUseMerged}
          type="button"
        >
          {meta.actionLabel}
        </button>
      </Tooltip>
    </div>
  );
}

/** An empty layer shows nothing to copy, so All layers comes on with it. A refused layer leaves the options alone. */
function startRetouchLayer() {
  const before = useEditorStore.getState();
  before.addLayer({ name: toolOptionsBarCopy.retouchLayerName });
  if (useEditorStore.getState().document !== before.document) before.updateToolOptions({ cloneSampleMerged: true });
}

function ToolGuidePill({ content, text }: { content: string; text: string }) {
  return (
    <Tooltip content={content} side="bottom">
      <div className="h-7 max-w-[360px] truncate rounded bg-control-fill px-2 text-[11px] leading-7 text-secondary">
        {text}
      </div>
    </Tooltip>
  );
}

const maskPaintSwatch = (isBlack: boolean) => (
  <span
    aria-hidden="true"
    className={'h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-inset ring-border ' + (isBlack ? 'bg-black' : 'bg-white')}
  />
);

/** White paints the selection in and black paints it out, whatever the painting colors are. */
function QuickMaskPaintToggle({ color }: { color: string }) {
  return (
    <div className="shrink-0">
      <ToggleGroup
        items={[
          { icon: maskPaintSwatch(false), label: toolOptionsBarCopy.quickMaskSelect, tooltip: toolOptionsBarCopy.quickMaskPaintTooltip('Select', false), value: 'select' },
          { icon: maskPaintSwatch(true), label: toolOptionsBarCopy.quickMaskRemove, tooltip: toolOptionsBarCopy.quickMaskPaintTooltip('Remove', true), value: 'remove' },
        ]}
        label={toolOptionsBarCopy.quickMaskPaint}
        onValueChange={(value) => useEditorStore.getState().setForegroundColor(value === 'remove' ? '#000000' : '#ffffff', false)}
        value={color === '#000000' ? 'remove' : color === '#ffffff' ? 'select' : ''}
      />
    </div>
  );
}

/** Black hides and white reveals, inverted mask or not; with a grey picked, neither is on. */
function MaskPaintToggle({ color }: { color: string }) {
  const swatch = maskPaintSwatch;
  return (
    <div className="shrink-0">
      <ToggleGroup
        items={[
          { icon: swatch(true), label: toolOptionsBarCopy.maskHide, tooltip: toolOptionsBarCopy.maskPaintTooltip('Hide', true), value: 'hide' },
          { icon: swatch(false), label: toolOptionsBarCopy.maskReveal, tooltip: toolOptionsBarCopy.maskPaintTooltip('Reveal', false), value: 'reveal' },
        ]}
        label={toolOptionsBarCopy.maskPaint}
        onValueChange={(value) => useEditorStore.getState().setForegroundColor(value === 'hide' ? '#000000' : '#ffffff', false)}
        value={color === '#000000' ? 'hide' : color === '#ffffff' ? 'reveal' : ''}
      />
    </div>
  );
}

/**
 * Names the active Quick Mask routing beside the tool identity before settings
 * begin. The canvas uses the same registry family and hint constants, so the
 * options bar cannot advertise a pixel stroke while the canvas edits a mask.
 */
function QuickMaskStatePill({ mode }: { mode: 'paint' | 'paused' | 'on' }) {
  const content = mode === 'paused' ? QUICK_MASK_REFUSAL_HINT : mode === 'paint' ? QUICK_MASK_PAINT_HINT : QUICK_MASK_OTHER_TOOL_HINT;
  const text = mode === 'paused' ? toolOptionsBarCopy.quickMaskPausedState : mode === 'paint' ? toolOptionsBarCopy.quickMaskPaintState : 'Quick Mask · On';
  return (
    <div className="flex shrink-0 items-center gap-1">
      <ToolGuidePill content={content} text={text} />
      <button
        aria-keyshortcuts={ariaKeyShortcut(SHORTCUTS.quickMask)}
        className={GHOST_OPTION_BUTTON_CLASS}
        onClick={() => useEditorStore.getState().toggleQuickMask()}
        type="button"
      >
        {toolOptionsBarCopy.exitQuickMask}
      </button>
      <MaskTintSwatches />
    </div>
  );
}

// ── 7. Vector Color and Numeric Primitives ─────────────────────────────────────

const noopTransaction = () => {};

function SliderField({
  ariaLabel,
  label,
  tooltip,
  value,
  min = 0,
  max = 100,
  step = 1,
  defaultValue,
  eased = false,
  kind,
  onChange,
  onSettle,
  unit,
}: {
  ariaLabel: string;
  label: string;
  tooltip: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  defaultValue?: number;
  /**
   * For a brush size: a longer track, most of it for small sizes, and Shift-drag for a finer step. `'length'` for a
   * line's width or a corner's radius, which is read and set to a tenth.
   */
  eased?: boolean | 'length';
  /** What the value means, drawn as the track (see `SliderKind`). */
  kind?: SliderKind;
  onChange: (value: number) => void;
  /** A drag, a typed figure or a held key is over, for a value that is a layer's: until then its ticks are one Undo step. */
  onSettle?: () => void;
  /** Appended to the readout: "px" (spaced), "%" or "°". Omit for a bare count. */
  unit?: 'px' | '%' | '°';
}) {
  const isLength = eased === 'length';
  const format = (next: number) => numberText(next, isLength ? 1 : 0) + (unit === 'px' ? ' px' : unit ?? '');
  return (
    // The slider sends no commit for a drag that ends on the value it began with; the release still ends the step.
    <div className="flex min-w-[140px] items-center gap-2" onLostPointerCapture={onSettle}>
      <Tooltip content={tooltip} side="bottom">
        <div className="flex shrink-0 items-center gap-2">
          <span className={clsx('shrink-0 whitespace-nowrap text-[11px] text-secondary', MORE_OWN_LABEL_CLASS)}>{label}</span>
          <div className={clsx('shrink-0', isLength ? 'w-[176px]' : eased ? 'w-[140px]' : 'w-16')}><Slider ariaLabel={ariaLabel} defaultValue={defaultValue} eased={eased} fineDrag={Boolean(eased)} kind={kind} label={label} max={max} min={min} onChange={onChange} onCommit={onSettle} step={step} value={value} valueText={format(value)} /></div>
        </div>
      </Tooltip>
      {/*
        Scrubby readout: tool options aren't undo-tracked, so begin/commit are no-ops.
        `pointerOnly` because the Slider above owns this value's keyboard route and
        its accessible name; without it the pair published two adjacent tab stops
        called "Brush size" and "Brush size value" carrying the same aria-valuenow.
      */}
      <ScrubValue
        begin={noopTransaction}
        className={clsx('shrink-0 whitespace-nowrap text-left text-[11px]', unit === 'px' ? 'w-[52px]' : 'w-10')}
        commit={onSettle ?? noopTransaction}
        defaultValue={defaultValue}
        fineStep={isLength ? 0.1 : undefined}
        format={format}
        label={ariaLabel}
        max={max}
        min={min}
        pointerOnly
        preview={onChange}
        step={step}
        value={value}
      />
    </div>
  );
}

/**
 * Why a typed number became a different one: "Spacing set to the 200% maximum."
 * The shared leaf primitive's sentence, so the bar never loads a dialog chunk for it.
 */
function compactClampNotice(field: string, typed: number, committed: number, unit?: string): string {
  return clampNoticeText(field, typed, committed, unit);
}

function ReadableTextOption({ draft, layerId, readable, text }: { draft: boolean; layerId: string | undefined; readable: ReadableTextState | null; text: TextContent | null | undefined }) {
  const actions = useCanvasActions();
  const { end, notNeeded, setStrength, toggle } = useReadableText({ actions, draft, layerId, readable, runEdit: (edit) => inlineTextDraftAdmission(actions).runEdit(edit), text });
  return (
    <div className="flex items-center gap-2">
      <Tooltip content={READABLE_TEXT_COPY.hint}>
        <button aria-label={READABLE_TEXT_COPY.label} aria-pressed={readable !== null} className={BUTTON_ICON_TOGGLE}
          onClick={() => { toggle(); actions?.focusInlineText?.(); }} type="button">
          <ReadableTextGlyph aria-hidden="true" className="h-4 w-4" />
        </button>
      </Tooltip>
      {readable ? <CompactNumber
        ariaLabel={READABLE_TEXT_COPY.strengthLabel}
        fieldUnit="%"
        label={READABLE_TEXT_COPY.strength}
        layerScrub={{ end, tick: setStrength }}
        max={100}
        min={0}
        onValue={(value) => { setStrength(value); end(); }}
        tooltip={notNeeded ? READABLE_TEXT_COPY.notNeeded : READABLE_TEXT_COPY.strengthLabel}
        value={readable.strength}
      /> : null}
    </div>
  );
}

function CompactNumber({
  ariaLabel,
  layerScrub,
  label,
  tooltip,
  value,
  min,
  max,
  mixed = false,
  onValue,
  step = 1,
  defaultValue,
  fieldUnit,
  unit,
}: {
  ariaLabel: string;
  /** For a figure of a committed layer: a scrub ticks here instead of `onValue`, and `end` closes its one Undo step. */
  layerScrub?: { end: () => void; tick: (value: number) => void };
  label: string;
  tooltip: string;
  value: number;
  min: number;
  max: number;
  /** The letters this sets differ: the field shows "—", and a scrub starts from `value`. */
  mixed?: boolean;
  onValue: (value: number) => void;
  step?: number;
  defaultValue?: number;
  /** Quiet suffix inside the field ("px", "%"); only where the widest value still fits the 54px field ("px" clips three digits, "%" does not). */
  fieldUnit?: string;
  /** Unit named in the clamp notice, e.g. "%" for spacing. */
  unit?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const ofLayer = layerScrub !== undefined;
  // A press on another canvas text opens its edit before this field blurs, and the typed figure would land there.
  useEffect(() => {
    if (!ofLayer) return undefined;
    const settleTyped = (event: Event) => {
      const root = rootRef.current;
      const field = root?.querySelector<HTMLInputElement>('input[data-unsettled-number]');
      if (field && !(event.target instanceof Node && root?.contains(event.target))) field.blur();
    };
    window.addEventListener('pointerdown', settleTyped, true);
    return () => window.removeEventListener('pointerdown', settleTyped, true);
  }, [ofLayer]);
  const displayValue = step < 1 ? Math.round(value * 100) / 100 : Math.round(value);
  const clampToRange = (next: number) => Math.min(max, Math.max(min, next));
  const format = (next: number) => (step < 1 ? (Math.round(next * 100) / 100).toString() : Math.round(next).toString());
  /*
   * A typed figure outside min/max is clamped on commit; this says so. The
   * notice remembers the value it explains and shows only while the field still
   * holds it, so a later scrub, shortcut or preset retires it without an effect
   * racing the commit that set it. The next keystroke clears it too.
   */
  const [clampNotice, setClampNotice] = useState(null as { committed: number; text: string } | null);
  const shownNotice = clampNotice !== null && clampNotice.committed === value ? clampNotice.text : null;

  return (
    <div className="relative -ml-1 flex min-w-[96px] items-center gap-2 [[data-options-more-content]_&]:ml-0" ref={rootRef} onInput={() => { if (clampNotice !== null) setClampNotice(null); }}>
      {/*
        Scrubby grip fronting the click-to-type input; begin is a no-op (not
        undo-tracked). The grip shows the label while the input owns the figure,
        so each value appears once and whole labels keep their natural width.
        No `pointerOnly` here — there is no sibling Slider, so this grip is the only
        keyboard route across the value's full range.
      */}
      <ScrubValue
        begin={noopTransaction}
        className={clsx('shrink-0 whitespace-nowrap text-right text-[11px]', MORE_OWN_LABEL_CLASS)}
        commit={layerScrub?.end ?? noopTransaction}
        defaultValue={defaultValue}
        display={label}
        format={format}
        label={ariaLabel}
        max={max}
        min={min}
        preview={(next) => (layerScrub?.tick ?? onValue)(clampToRange(next))}
        step={step}
        value={value}
      />
      {/*
        The typed figure is a draft committed once on blur/Enter (clamped to
        min/max; Escape reverts). Clamping each keystroke snapped the first digit
        of "48" to a minimum of 6, so the field ended at "68".
      */}
      <div className="w-[54px] shrink-0">
        <DraftNumberInput
          aria-label={ariaLabel}
          label=""
          math
          max={max}
          min={min}
          mixed={mixed}
          onClamp={(typed, committed) => setClampNotice({ committed, text: compactClampNotice(label, typed, committed, unit) })}
          onCommit={onValue}
          scrub={false}
          step={step}
          tooltip={tooltip}
          unit={fieldUnit}
          value={displayValue}
        />
      </div>
      {shownNotice ? (
        <p aria-atomic="true" className="numeric pointer-events-none absolute right-0 top-full z-dialog mt-1 whitespace-nowrap rounded border border-border bg-panel px-2 py-0.5 text-[11px] leading-4 text-secondary shadow-md" role="status">
          {shownNotice}
        </p>
      ) : null}
    </div>
  );
}
