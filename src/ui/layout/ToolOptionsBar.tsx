import { resolveModifierCombineMode } from '@/lib/selection/selectionInteraction';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { paintForegroundColor, paintBackgroundColor } from '@/state/slices/workspaceSlice';
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type ReactNode, type RefObject } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { AlignCenter, AlignLeft, AlignRight, ArrowRightLeft, Bold, ChevronDown, Copy, GripVertical, Image, Italic, Maximize2, Plus, RotateCcw, SlidersHorizontal, Trash2, Upload, ZoomIn, ZoomOut } from 'lucide-react';
import { clsx } from 'clsx';

import { HEAL_AUTOMATIC_MAX_DIAMETER, HEAL_MAX_DIAMETER, healEffectiveDiameter } from '@/lib/shell/healReadout';
import { clonePaintLayerIsEligible, cloneSourceBufferPoint, cloneSourcePoint } from '@/lib/shell/cloneSource';
import { CropSessionOptions } from './CropSessionOptions';
import { CROP_PRESETS } from '@/tools/cropPresets';
import { selectCropPreset } from '@/lib/command/cropPresetCommands';
import type { BlendMode } from '@/model/types';
import type { Document } from '@/model/Document';
import type { SelectionCombineMode } from '@/model/Selection';
import { activeLayerOf, type TextContent } from '@/model/Layer';
import { DEFAULT_GRADIENT_STOPS, GRADIENT_PRESETS, instantiateGradientPreset, normalizeGradientStops } from '@/tools/paint/gradient';
import type { GradientBlendSpace, GradientColorMode, GradientShape, GradientStop, LiquifyMode, SelectCriterion } from '@/model/ToolValueTypes';
import { clipboardErrorMessage, copyHexColorToClipboard } from '@/lib/clipboard/clipboardText';
import { decodeBrushTipPngFile, decodeStoredBrushTip, MAX_CUSTOM_BRUSH_TIPS } from '@/lib/shell/brushTipLibrary';
import { EDITOR_ACTION_ERROR_COPY as EDITOR_ERROR } from '@/ui/canvas/editorActionErrorCopy';
import { ariaKeyShortcut } from '@/lib/shell/keymap';
import { TEXT_FONT_OPTIONS } from '@/lib/text/textOptions';
import { TEXT_STYLE_PRESETS, textStylePatchMatchesToolOptions, textStylePatchToToolOptions, type TextStylePreset } from '@/lib/text/textStylePresets';
import { QUICK_MASK_PAINT_HINT, QUICK_MASK_REFUSAL_HINT, QUICK_MASK_REFUSED_TOOL_IDS, toolTooltipMeta } from '@/lib/shell/toolHints';
import { toolPressRefusal } from '@/ui/canvas/hooks/toolPressBlock';
import { toolHasFamily } from '@/model/toolRegistry';
import { viewportActualSizeButtonLabel, viewportZoomActionLabel, viewportZoomActionTooltip, viewportZoomInputMeta } from '@/lib/shell/viewportZoom';
import { stepViewportZoomAtCenter, zoomViewportAtCenter, type ViewportZoomNavigationResult } from '@/lib/shell/viewportZoomNavigation';
import { useViewportZoomDraft } from '@/ui/hooks/useViewportZoomDraft';
import { ShapeSelectionHost } from './ShapeSelectionHost';
import {
  bucketConnectivityToggleItems,
  bucketEdgeToggleItems,
  bucketSampleSourceToggleItems,
  bucketScopeToggleItems,
  BRUSH_SIZE_MAX,
  BRUSH_SIZE_MIN,
  bucketToolGuideText,
  cloneAlignmentToggleItems,
  cloneSampleSourceToggleItems,
  cloneToolGuideText,
  healToolGuideText,
  compactToolNumberMeta,
  directSelectToolGuideText,
  geometryToolGuideIsSizeOnly,
  geometryToolGuideText,
  geometryToolGuideTooltip,
  gradientBlendSpaceToggleItems,
  gradientDitherToggleItems,
  gradientReverseToggleItems,
  lassoModeToggleItems,
  LIQUIFY_MODE_LABELS,
  marqueeShapeToggleItems,
  marqueeStyleToggleItems,
  paintToolFixedBehavior,
  paintToolGuideText,
  pickerIntentMeta,
  pickerLayerSampleWarningMeta,
  pickerSampleSizeToggleItems,
  pickerSourceToggleItems,
  pickerToolGuideText,
  pickerTargetToggleItems,
  selectionModeToggleItems,
  magneticSampleSourceToggleItems,
  selectionToolGuideText,
  shapeKindToggleItems,
  shapeKindUsesSides,
  textAlignToggleItems,
  textStyleToggleMeta,
  textToolGuideText,
  toolSliderMeta,
  vectorFillToggleItems,
  vectorStrokeToggleItems,
  vectorToolGuideText,
  wandConnectivityToggleItems,
  wandEdgeToggleItems,
  wandSampleSourceToggleItems,
  wandScopeToggleItems,
  wandToolGuideText,
} from '@/lib/shell/toolStatus';
import { pickerLastPickMeta } from '@/lib/shell/pickerLastPickMeta';
import { SAVED_PALETTE_SAVE_UNCONFIRMED_COPY } from '@/lib/shell/savedColors';
import { useEditorStore } from '@/state/editorStore';
import type { CropAspectRatioPreset, BlurSharpenMode, BrushPressureMode, DodgeBurnMode, DodgeBurnRange, LassoMode, MarqueeShape, MarqueeStyle, MoveAutoSelect, PickerSampleSize, PickerTarget, ShapeKind, SpongeMode, SymmetryMode, ToolOptionsState } from '@/model/EditorValueTypes';
import { VECTOR_POLYGON_DEFAULT_SIDES, VECTOR_POLYGON_MAX_SIDES, VECTOR_POLYGON_MIN_SIDES, VECTOR_SHAPE_MAX_CORNER_RADIUS } from '@/model/VectorContent';
import { getStarterBrushTips, type BrushTip } from '@/tools/paint/brushTip';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { ConfirmDialog, DraftNumberInput, NumberInput, ScrubValue, Select, Separator, Slider, ToggleGroup, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';

import { GHOST_OPTION_BUTTON_CLASS, toolOptionsBarCopy } from './toolOptionsBarCopy';
import { movableOptionGroups, nextOverflow, type ToolOptionsGroupId } from './toolOptionsOverflow';
import { ToolGeometryControls } from './ToolGeometryControls';
import { VectorAnchorGeometryHost } from './VectorAnchorGeometryHost';
import { countNoun } from '@/lib/shell/copyFormat';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Option Vocabularies             — Criteria, aspect ratios, and angle conversions feed the complete tool-control catalog.
//   2. Tool Options Orchestrator       — Active-tool derivation, handlers, and primary JSX share one store-backed closure.
//   3. Gradient Editor                 — Stops, presets, ordering, and color controls remain one editable ramp transaction.
//   4. Text Styling Controls           — Typography, presets, alignment, and style buttons share the text tool state.
//   5. Viewport and Layer Geometry     — Zoom, position, rotation, and aspect controls use one numeric interaction vocabulary.
//   6. Brush Tip Library               — Tip previews, imports, selection, and deletion remain coupled to brush state.
//   7. Status and Intent Guidance      — Fixed behavior, picker state, sampling warnings, and tool guides explain live options.
//   8. Vector Color and Numeric Primitives — Vector swatches and compact slider/number fields support the sections above.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Option Vocabularies ────────────────────────────────────────────────────

const criteria = [
  { value: 'composite', label: 'Composite' },
  { value: 'red', label: 'R' },
  { value: 'green', label: 'G' },
  { value: 'blue', label: 'B' },
  { value: 'alpha', label: 'A' },
  { value: 'hue', label: 'H' },
  { value: 'saturation', label: 'S' },
  { value: 'value', label: 'V' },
];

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
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const activeTool = useEditorStore((state) => state.activeTool);
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  const cloneSourceStatusId = useId();
  const options = useEditorStore((state) => state.toolOptions);
  // Narrowed to `.zoom`, and only while the Zoom or Hand controls show it: the
  // pan path replaces the viewport object on every pointermove, and a zoom step
  // with any other tool re-rendered the whole bar for a value it does not draw.
  const zoom = useEditorStore((state) => (state.activeTool === 'zoom' || state.activeTool === 'hand' ? state.viewport.zoom : 0));
  const updateToolOptions = useEditorStore((state) => state.updateToolOptions);
  const customTextStylePresets = useEditorStore((state) => state.customTextStylePresets);
  const foregroundColor = useEditorStore(paintForegroundColor);
  const backgroundColor = useEditorStore(paintBackgroundColor);
  const lastPickedColor = useEditorStore((state) => state.lastPickedColor);
  const savedColors = useEditorStore((state) => state.savedColors);
  const addSavedColor = useEditorStore((state) => state.addSavedColor);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);
  const fitToWindow = useEditorStore((state) => state.fitToWindow);
  const actualSize = useEditorStore((state) => state.actualSize);
  const quickMaskActive = useEditorStore((state) => state.quickMaskActive);
  const vectorSelection = useEditorStore((state) => state.vectorSelection);
  const activeLayer = activeLayerOf(document);
  const hasDocument = document !== null;
  const editingMask = Boolean(activeLayer && activeEditTarget?.layerId === activeLayer.id && activeEditTarget.kind === 'mask' && activeLayer.hasMask);
  const cloneCanPaint = activeTool === 'clone' && clonePaintLayerIsEligible(activeLayer, editingMask);
  const pickerLayerSampleAvailability = activeLayer?.type === 'raster'
    ? activeLayer.locked ? 'locked' : 'available'
    : 'missing';
  const isSelectionTool = activeTool === 'marquee' || activeTool === 'lasso' || activeTool === 'magneticLasso' || activeTool === 'wand';
  const isPaintTool = activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'clone' || activeTool === 'heal' || activeTool === 'dodgeBurn' || activeTool === 'sponge' || activeTool === 'blurSharpen' || activeTool === 'smudge';
  const quickMaskReroutesTool = quickMaskActive && toolHasFamily(activeTool, 'basic-paint');
  const quickMaskPausesTool = quickMaskActive && QUICK_MASK_REFUSED_TOOL_IDS.has(activeTool);
  const showsPaintBlendMode = !quickMaskReroutesTool && (activeTool === 'brush' || activeTool === 'pencil');
  const showsSymmetry = !quickMaskReroutesTool && (activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser');
  const geometryGuideText = geometryToolGuideText(activeTool, activeLayer);
  const paintGuideText = paintToolGuideText(activeTool, options);
  const paintFixedBehavior = paintToolFixedBehavior(activeTool);
  const selectionGuideText = selectionToolGuideText(activeTool, options);
  const activeToolMeta = toolTooltipMeta(activeTool, {
    transformMode: options.transformMode,
    activeLayer: activeLayer ? { locked: activeLayer.locked, type: activeLayer.type, vector: Boolean(activeLayer.vector) } : null,
    editingMask,
    hasDocument,
    hasSelection: Boolean(document?.selection?.bounds),
    quickMaskActive,
    pressRefusal: toolPressRefusal({ document, activeEditTarget, quickMaskActive, cloneSourceArmed: Boolean(options.cloneSourceArmed) }),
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
        aria-label="Tool options unavailable without a document"
        className="graphite-top flex h-optionsbar min-w-0 items-center gap-3 overflow-hidden border-b border-strong bg-panel-raised px-3"
        data-document-state="empty"
      >
        <div
          aria-atomic="true"
          aria-keyshortcuts={ariaKeyShortcut(activeToolMeta.shortcut)}
          aria-label={activeToolMeta.ariaLabel}
          aria-live="polite"
          className="flex min-w-0 shrink items-center gap-2 opacity-60"
          role="status"
        >
          <SlidersHorizontal aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
          <span className="truncate text-[12px] font-medium text-secondary">{activeToolMeta.label}</span>
        </div>
        <Separator orientation="vertical" />
        <div className="flex min-w-0 items-center gap-2 text-[11px] text-secondary" role="status">
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-muted" />
          <span className="truncate">Open, paste, or create a document to use tool options.</span>
        </div>
      </section>
    );
  }

  const updateZoomPercent = (percent: number) => {
    return zoomViewportAtCenter(useEditorStore.getState, percent / 100);
  };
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

    actions?.showToast('Sent ' + meta.color + ' to ' + meta.oppositeTarget + ' swatch', 'success');
  };
  const applyTextToolStylePreset = (presetId: string) => {
    const preset = TEXT_STYLE_PRESETS.find((entry) => entry.id === presetId) ?? customTextStylePresets.find((entry) => entry.id === presetId);

    if (!preset) {
      return;
    }

    updateToolOptions(textStylePatchToToolOptions(preset.patch));
    setForegroundColor(preset.patch.color);
  };
  const textToolStylePresets = [...TEXT_STYLE_PRESETS, ...customTextStylePresets];
  const activeTextToolStyleId = textToolStylePresets.find((preset) => textStylePatchMatchesToolOptions(preset.patch, options, foregroundColor))?.id ?? 'manual';

  // Groups named in TOOL_OPTIONS_OVERFLOW_ORDER are wrapped as they render, so
  // the bar knows which can leave for More and still holds their nodes when
  // they do. Everything else stays in the bar.
  const renderedGroups: Array<{ id: ToolOptionsGroupId; node: ReactNode }> = [];
  const group = (id: ToolOptionsGroupId, node: ReactNode) => {
    renderedGroups.push({ id, node });
    return <OptionsGroupSlot id={id}>{node}</OptionsGroupSlot>;
  };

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
            Brush and Text control fits at 1440 without More. */}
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
          className="flex min-w-0 shrink-0 items-center gap-2"
          role="status"
        >
          <SlidersHorizontal aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
          <span className="truncate text-[12px] font-medium text-primary">{activeToolMeta.label}</span>
        </div>
      </Tooltip>
      <Separator orientation="vertical" />
      {quickMaskReroutesTool || quickMaskPausesTool ? (
        <QuickMaskStatePill paused={quickMaskPausesTool} />
      ) : null}

      {editingMask && !quickMaskActive && (activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'bucket' || activeTool === 'gradient') ? (
        <button className={GHOST_OPTION_BUTTON_CLASS}
          onClick={() => useEditorStore.getState().swapColors()} type="button"
          title={toolOptionsBarCopy.maskSwap}>
          {foregroundColor === '#000000' ? toolOptionsBarCopy.maskHide : toolOptionsBarCopy.maskReveal}
        </button>
      ) : null}

      {isSelectionTool ? (
        <>
          <ToggleGroup
            items={selectionModeToggleItems()}
            label="Selection mode"
            onValueChange={(value) => updateToolOptions({ selectionMode: value as SelectionCombineMode })}
            value={options.selectionMode}
          />
          {(['subject', 'background'] as const).map(target => (
            <Tooltip key={target} content={target === 'subject' ? SUBJECT_SELECTION_COPY.subjectHint : SUBJECT_SELECTION_COPY.backgroundHint} side="bottom">
              <button className={GHOST_OPTION_BUTTON_CLASS} aria-disabled={!document || !actions?.openLocalSegmentationSelection} onClick={event => { if (!document) return; void actions?.openLocalSegmentationSelection(target, resolveModifierCombineMode(event, options.selectionMode)); }} type="button">
                {SUBJECT_SELECTION_COPY[target]}
              </button>
            </Tooltip>
          ))}
          {activeTool === 'marquee' ? (
            <ToggleGroup
              items={marqueeShapeToggleItems()}
              label="Marquee shape"
              onValueChange={(value) => updateToolOptions({ marqueeShape: value as MarqueeShape })}
              value={options.marqueeShape}
            />
          ) : null}
          {activeTool === 'marquee' ? (
            <ToggleGroup
              items={marqueeStyleToggleItems()}
              label="Marquee style"
              onValueChange={(value) => updateToolOptions({ marqueeStyle: value as MarqueeStyle })}
              value={options.marqueeStyle}
            />
          ) : null}
          {activeTool === 'marquee' && options.marqueeStyle === 'normal' ? (
            <AspectRatioSelect
              label="Marquee aspect ratio"
              onChange={(marqueeAspectRatio) => updateToolOptions({ marqueeAspectRatio })}
              value={options.marqueeAspectRatio}
            />
          ) : null}
          {activeTool === 'marquee' && options.marqueeStyle === 'fixed-size' ? group('marquee-size',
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
            </div>,
          ) : null}
          {activeTool === 'marquee' ? <ShapeSelectionHost editIsActive={actions?.isCanvasEditActive} /> : null}
          {activeTool === 'lasso' ? (
            <ToggleGroup
              items={lassoModeToggleItems()}
              label="Lasso mode"
              onValueChange={(value) => updateToolOptions({ lassoMode: value as LassoMode })}
              value={options.lassoMode}
            />
          ) : null}
          {activeTool === 'magneticLasso' ? (
            <>
              <CompactNumber
                {...compactToolNumberMeta('magnetic-contrast')}
                max={100}
                min={0}
                onValue={(magneticContrast) => updateToolOptions({ magneticContrast })}
                value={options.magneticContrast}
              />
              {group('magnetic-edge-source', <ToggleGroup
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
          ) : null}
          {selectionGuideText ? group('selection-guide',
            <ToolGuidePill
              content={activeTool === 'magneticLasso'
                ? 'Click to drop an anchor, Backspace removes the last one, Enter or a click on the first anchor closes the boundary, Esc cancels.'
                : 'Current combine mode, selection shape, ratio, and feather edge.'}
              text={selectionGuideText}
            />,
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
              {group('wand-criterion', <div className="w-[124px]">
                <Select
                  label="Select by"
                  onChange={(value) => updateToolOptions({ wandCriterion: value as SelectCriterion })}
                  options={criteria}
                  value={options.wandCriterion}
                />
              </div>)}
              {group('wand-contiguous', <ToggleGroup
                items={wandScopeToggleItems()}
                label="Contiguous"
                onValueChange={(value) => updateToolOptions({ wandContiguous: value === 'on' })}
                value={options.wandContiguous ? 'on' : 'off'}
              />)}
              {options.wandContiguous ? group('wand-connectivity',
                <ToggleGroup
                  items={wandConnectivityToggleItems()}
                  label="Magic wand contiguous connectivity"
                  onValueChange={(value) => updateToolOptions({ wandDiagonal: value === 'diagonal' })}
                  value={options.wandDiagonal ? 'diagonal' : 'orthogonal'}
                />,
              ) : null}
              {group('wand-sample-source', <ToggleGroup
                items={wandSampleSourceToggleItems()}
                label="Sample merged"
                onValueChange={(value) => updateToolOptions({ wandSampleMerged: value === 'on' })}
                value={options.wandSampleMerged ? 'on' : 'off'}
              />)}
              {group('wand-edge', <ToggleGroup
                items={wandEdgeToggleItems()}
                label="Magic wand edge antialiasing"
                onValueChange={(value) => updateToolOptions({ wandAntialias: value === 'on' })}
                value={options.wandAntialias ? 'on' : 'off'}
              />)}
              {group('wand-feather', <CompactNumber
                {...compactToolNumberMeta('wand-feather')}
                max={256}
                min={0}
                onValue={(wandFeather) => updateToolOptions({ wandFeather })}
                value={options.wandFeather}
              />)}
              {group('wand-preview', <ToggleGroup
                items={[
                  {
                    ariaLabel: 'Show magic wand tolerance preview',
                    label: 'Preview',
                    tooltip: 'Show a provisional selection while the pointer is over the canvas',
                    value: 'on',
                  },
                  {
                    ariaLabel: 'Hide magic wand tolerance preview',
                    label: 'Hidden',
                    tooltip: 'Hide the provisional selection until the wand is clicked',
                    value: 'off',
                  },
                ]}
                label="Magic wand tolerance preview"
                onValueChange={(value) => updateToolOptions({ wandPreview: value === 'on' })}
                value={options.wandPreview ? 'on' : 'off'}
              />)}
              {group('wand-guide', <ToolGuidePill
                content="Threshold compares the clicked pixel with candidate pixels; Merged samples the visible composite."
                text={wandToolGuideText(options)}
              />)}
            </>
          ) : null}
        </>
      ) : null}

      {isPaintTool ? (
        <>
          {(activeTool === 'clone' || activeTool === 'heal') && !quickMaskPausesTool ? (
            <CloneSourceArmToggle
              armed={options.cloneSourceArmed}
              descriptionId={activeTool === 'clone' ? cloneSourceStatusId : undefined}
              disabled={activeTool === 'clone' && !cloneCanPaint}
              onToggle={() => updateToolOptions({ cloneSourceArmed: !options.cloneSourceArmed })}
              tool={activeTool}
            />
          ) : null}
          {activeTool === 'clone' && !quickMaskPausesTool ? (
            <CloneSourceStatus armed={options.cloneSourceArmed} editingMask={editingMask} id={cloneSourceStatusId} sampleMerged={options.cloneSampleMerged} />
          ) : null}
          {activeTool === 'heal' && !quickMaskPausesTool ? (
            <ToggleGroup
              items={[
                { value: 'automatic', label: toolOptionsBarCopy.healAutomaticLabel },
                { value: 'sampled', label: toolOptionsBarCopy.healSampledLabel },
              ]}
              label={toolOptionsBarCopy.healModeLabel}
              onValueChange={(value) => updateToolOptions({ healAutomatic: value === 'automatic', cloneSourceArmed: false })}
              value={options.healAutomatic !== false ? 'automatic' : 'sampled'}
            />
          ) : null}
          {activeTool === 'clone' && !quickMaskPausesTool ? (
            <ToggleGroup
              items={cloneAlignmentToggleItems()}
              label="Clone source alignment"
              onValueChange={(value) => updateToolOptions({ cloneAligned: value === 'aligned' })}
              value={options.cloneAligned ? 'aligned' : 'fixed'}
            />
          ) : null}
          {(activeTool === 'clone' || activeTool === 'heal') && !quickMaskPausesTool ? (
            <ToggleGroup
              items={cloneSampleSourceToggleItems()}
              label={activeTool === 'heal' ? 'Heal sample source' : 'Clone sample source'}
              onValueChange={(value) => updateToolOptions({ cloneSampleMerged: value === 'merged' })}
              value={options.cloneSampleMerged ? 'merged' : 'layer'}
            />
          ) : null}
          {activeTool === 'eraser' && paintFixedBehavior && !quickMaskReroutesTool ? (
            <FixedBehaviorPill behavior={paintFixedBehavior} />
          ) : null}
          {activeTool === 'brush' || activeTool === 'eraser' ? (
            <BrushTipPicker activeTool={activeTool} options={options} updateToolOptions={updateToolOptions} />
          ) : null}
          {activeTool === 'dodgeBurn' ? (
            <>
              <ToggleGroup
                items={[
                  { value: 'dodge', label: 'Dodge', tooltip: 'Lighten pixels in the selected tonal range' },
                  { value: 'burn', label: 'Burn', tooltip: 'Darken pixels in the selected tonal range' },
                ]}
                label="Dodge or burn mode"
                onValueChange={(value) => updateToolOptions({ dodgeBurnMode: value as DodgeBurnMode })}
                value={options.dodgeBurnMode}
              />
              <ToggleGroup
                items={[
                  { value: 'shadows', label: 'Shadows', tooltip: 'Concentrate the effect in dark tones' },
                  { value: 'midtones', label: 'Midtones', tooltip: 'Concentrate the effect in middle tones' },
                  { value: 'highlights', label: 'Highlights', tooltip: 'Concentrate the effect in bright tones' },
                ]}
                label="Dodge and burn tonal range"
                onValueChange={(value) => updateToolOptions({ dodgeBurnRange: value as DodgeBurnRange })}
                value={options.dodgeBurnRange}
              />
              <SliderField ariaLabel="Dodge and burn exposure" defaultValue={50} label="Exposure" max={100} min={0} onChange={(dodgeBurnExposure) => updateToolOptions({ dodgeBurnExposure })} tooltip="Strength of the dodge or burn transform" value={options.dodgeBurnExposure} />
            </>
          ) : null}
          {activeTool === 'sponge' ? (
            <>
              <ToggleGroup
                items={[
                  { value: 'saturate', label: 'Saturate', tooltip: 'Increase HSL saturation' },
                  { value: 'desaturate', label: 'Desaturate', tooltip: 'Decrease HSL saturation' },
                ]}
                label="Sponge mode"
                onValueChange={(value) => updateToolOptions({ spongeMode: value as SpongeMode })}
                value={options.spongeMode}
              />
              <SliderField ariaLabel="Sponge rate" defaultValue={50} label="Rate" max={100} min={0} onChange={(spongeRate) => updateToolOptions({ spongeRate })} tooltip="Strength of the saturation change" value={options.spongeRate} />
            </>
          ) : null}
          {activeTool === 'blurSharpen' ? (
            <>
              <ToggleGroup
                items={[
                  { value: 'blur', label: 'Blur', tooltip: 'Smooth pixels with the GIMP Convolve blur matrix' },
                  { value: 'sharpen', label: 'Sharpen', tooltip: 'Enhance local contrast with the GIMP Convolve sharpen matrix' },
                ]}
                label="Blur or sharpen mode"
                onValueChange={(value) => updateToolOptions({ blurSharpenMode: value as BlurSharpenMode })}
                value={options.blurSharpenMode}
              />
              <SliderField ariaLabel="Blur and sharpen rate" defaultValue={50} label="Rate" max={100} min={0} onChange={(blurSharpenRate) => updateToolOptions({ blurSharpenRate })} tooltip="Interpolates the GIMP Convolve brush matrix" value={options.blurSharpenRate} />
            </>
          ) : null}
          {activeTool === 'smudge' ? (
            <>
              <SliderField ariaLabel="Smudge rate" defaultValue={50} label="Rate" max={100} min={0} onChange={(smudgeRate) => updateToolOptions({ smudgeRate })} tooltip="How strongly the persistent pickup buffer carries earlier pixels" value={options.smudgeRate} />
              {paintFixedBehavior ? <FixedBehaviorPill behavior={paintFixedBehavior} /> : null}
            </>
          ) : null}
          {showsPaintBlendMode ? group('paint-blend-mode',
            <div className="flex w-[124px] items-center gap-2">
              <span className="text-[11px] text-secondary">Mode</span>
              <div className="min-w-0 flex-1">
                <Select
                  label="Tool blend mode"
                  onChange={(value) => updateToolOptions({ paintBlendMode: value as BlendMode })}
                  options={[
                    { value: 'normal', label: 'Normal' },
                    { value: 'multiply', label: 'Multiply' },
                    { value: 'screen', label: 'Screen' },
                  ]}
                  value={options.paintBlendMode}
                />
              </div>
            </div>,
          ) : null}
          {showsSymmetry ? group('paint-symmetry',
            <div className="flex items-center gap-2">
              <div className="flex w-[154px] shrink-0 items-center gap-2">
                <span className="text-[11px] text-secondary">Symmetry</span>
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
                    tooltip="Number of rotational copies around the canvas center, from 2 to 16"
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
                        tooltip: 'Paint one copy in each radial segment',
                        value: 'rotations',
                      },
                      {
                        ariaLabel: 'Mirror each radial symmetry segment',
                        label: 'Mirrored',
                        tooltip: 'Reflect each radial segment for a classic mandala',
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
          ) : null}
          {/*
            The range is shared with the `[`/`]` keys (see BRUSH_SIZE_MAX): the
            slider used to stop at 256 while the keyboard ran to 512, so the
            readout printed values this control could not represent and one
            ArrowDown on it halved the brush.
          */}
          <SliderField {...toolSliderMeta('brush-size')} value={activeTool === 'heal' ? healEffectiveDiameter(options.brushSize, options.healAutomatic === true) : options.brushSize} min={BRUSH_SIZE_MIN} max={activeTool === 'heal' ? options.healAutomatic === true ? HEAL_AUTOMATIC_MAX_DIAMETER : HEAL_MAX_DIAMETER : BRUSH_SIZE_MAX} onChange={(brushSize) => updateToolOptions({ brushSize })} />
          {/* The fixed-edge pills hold the hardness slot, so they leave with it. */}
          {activeTool === 'pencil' && paintFixedBehavior ? group('paint-hardness',
            <FixedBehaviorPill behavior={paintFixedBehavior} />,
          ) : (activeTool === 'brush' && options.brushTipId) || (activeTool === 'eraser' && options.eraserTipId) ? group('paint-hardness',
            <FixedBehaviorPill behavior={{ label: 'Tip-defined edge', tooltip: 'Image brush tips define their own edge; hardness applies only to the procedural round tip' }} />,
          ) : group('paint-hardness',
            <SliderField {...toolSliderMeta('brush-hardness')} value={options.brushHardness} onChange={(brushHardness) => updateToolOptions({ brushHardness })} />,
          )}
          {activeTool !== 'smudge' ? group('paint-opacity', <SliderField {...toolSliderMeta('brush-opacity')} value={options.brushOpacity} onChange={(brushOpacity) => updateToolOptions({ brushOpacity })} />) : null}
          {activeTool !== 'smudge' && activeTool !== 'heal' ? group('paint-flow', <SliderField {...toolSliderMeta('brush-flow')} value={options.brushFlow} onChange={(brushFlow) => updateToolOptions({ brushFlow })} />) : null}
          {activeTool === 'brush' ? group('paint-pressure', (
            <div className="flex items-center gap-2">
              <span className="whitespace-nowrap text-[11px] text-muted [[data-options-more-content]_&]:hidden">{toolOptionsBarCopy.brushPressure}</span>
              <Select label={toolOptionsBarCopy.brushPressure} options={[...toolOptionsBarCopy.brushPressureModes]}
                value={options.brushPressure ?? 'size-and-flow'}
                onChange={value => updateToolOptions({ brushPressure: value as BrushPressureMode })} />
            </div>
          )) : null}
          {activeTool !== 'heal' ? group('paint-spacing', <CompactNumber
            {...compactToolNumberMeta('paint-spacing')}
            max={200}
            min={1}
            onValue={(brushSpacing) => updateToolOptions({ brushSpacing })}
            value={options.brushSpacing}
          />) : null}
          {activeTool !== 'heal' ? group('paint-smoothing', <SliderField
            {...toolSliderMeta('brush-smoothing')}
            value={options.brushSmoothing}
            onChange={(brushSmoothing) => updateToolOptions({ brushSmoothing })}
          />) : null}
          {activeTool === 'clone' && !quickMaskPausesTool ? group('paint-source-guide',
            <ToolGuidePill
              content={toolOptionsBarCopy.cloneRecipeTooltip}
              text={cloneToolGuideText(options)}
            />,
          ) : null}
          {activeTool === 'heal' && !quickMaskPausesTool ? group('paint-source-guide',
            <ToolGuidePill
              content={toolOptionsBarCopy.healRecipeTooltip}
              text={healToolGuideText(options)}
            />,
          ) : null}
          {paintGuideText && !quickMaskReroutesTool && !quickMaskPausesTool ? group('paint-guide',
            <ToolGuidePill
              content="Paint recipe: active behavior, blend or erase mode, brush size, edge, opacity, flow, and spacing."
              text={paintGuideText}
            />,
          ) : null}
        </>
      ) : null}

      {activeTool === 'liquify' ? (
        <>
          <ToggleGroup
            items={[
              { value: 'push', label: 'Push', tooltip: 'Shove pixels in the drag direction' },
              { value: 'grow', label: 'Grow', tooltip: 'Bulge pixels outward from the brush center' },
              { value: 'shrink', label: 'Shrink', tooltip: 'Pinch pixels inward toward the brush center' },
              { value: 'twirl', label: 'Twirl', tooltip: 'Swirl pixels around the brush center' },
            ]}
            label="Liquify mode"
            onValueChange={(value) => updateToolOptions({ liquifyMode: value as LiquifyMode })}
            value={options.liquifyMode}
          />
          <SliderField
            ariaLabel="Liquify brush size"
            defaultValue={120}
            label="Size"
            max={512}
            min={10}
            onChange={(liquifySize) => updateToolOptions({ liquifySize })}
            tooltip="Diameter of the liquify brush, in pixels."
            value={options.liquifySize}
          />
          <SliderField
            ariaLabel="Liquify strength"
            defaultValue={50}
            label="Force"
            max={100}
            min={1}
            onChange={(liquifyStrength) => updateToolOptions({ liquifyStrength })}
            tooltip="How strongly each pass warps the pixels."
            value={options.liquifyStrength}
          />
          {!quickMaskPausesTool ? (
            <ToolGuidePill
              content="Liquify warps the active raster layer; the whole stroke is one undo step. Push follows the drag; Grow, Shrink, and Twirl warp around the brush."
              text={'Liquify · ' + LIQUIFY_MODE_LABELS[options.liquifyMode] + ' · size ' + Math.round(options.liquifySize) + ' · force ' + Math.round(options.liquifyStrength) + '%'}
            />
          ) : null}
        </>
      ) : null}

      {activeTool === 'bucket' ? (
        <>
          <CompactNumber
            {...compactToolNumberMeta('bucket-threshold')}
            max={255}
            min={0}
            onValue={(bucketThreshold) => updateToolOptions({ bucketThreshold })}
            value={options.bucketThreshold}
          />
          <SliderField {...toolSliderMeta('fill-opacity')} value={options.fillOpacity} onChange={(fillOpacity) => updateToolOptions({ fillOpacity })} />
          {group('bucket-criterion', <div className="w-[124px]">
            <Select
              label="Fill by"
              onChange={(value) => updateToolOptions({ bucketCriterion: value as SelectCriterion })}
              options={criteria}
              value={options.bucketCriterion}
            />
          </div>)}
          {group('bucket-contiguous', <ToggleGroup
            items={bucketScopeToggleItems()}
            label="Contiguous fill"
            onValueChange={(value) => updateToolOptions({ bucketContiguous: value === 'on' })}
            value={options.bucketContiguous ? 'on' : 'off'}
          />)}
          {options.bucketContiguous ? group('bucket-connectivity',
            <ToggleGroup
              items={bucketConnectivityToggleItems()}
              label="Bucket fill contiguous connectivity"
              onValueChange={(value) => updateToolOptions({ bucketDiagonal: value === 'diagonal' })}
              value={options.bucketDiagonal ? 'diagonal' : 'orthogonal'}
            />,
          ) : null}
          {group('bucket-sample-source', <ToggleGroup
            items={bucketSampleSourceToggleItems()}
            label="Sample merged"
            onValueChange={(value) => updateToolOptions({ bucketSampleMerged: value === 'on' })}
            value={options.bucketSampleMerged ? 'on' : 'off'}
          />)}
          {group('bucket-edge', <ToggleGroup
            items={bucketEdgeToggleItems()}
            label="Bucket fill edge antialiasing"
            onValueChange={(value) => updateToolOptions({ bucketAntialias: value === 'on' })}
            value={options.bucketAntialias ? 'on' : 'off'}
          />)}
          {!quickMaskPausesTool ? group('bucket-guide',
            <ToolGuidePill
              content="Threshold controls which pixels receive the foreground fill from the clicked color."
              text={bucketToolGuideText(options)}
            />,
          ) : null}
        </>
      ) : null}

      {activeTool === 'gradient' ? (
        <>
          <div className="flex w-[172px] items-center gap-2">
            <span className="text-[11px] text-secondary">Shape</span>
            <div className="min-w-0 flex-1">
              <Select
                label="Gradient shape"
                onChange={(value) => updateToolOptions({ gradientShape: value as GradientShape })}
                options={[
                  { value: 'linear', label: 'Linear' },
                  { value: 'radial', label: 'Radial' },
                  { value: 'conical', label: 'Conical' },
                  { value: 'reflected', label: 'Reflected' },
                ]}
                value={options.gradientShape}
              />
            </div>
          </div>
          <div className="flex w-[182px] items-center gap-2">
            <span className="text-[11px] text-secondary">Color</span>
            <div className="min-w-0 flex-1">
              <Select
                label="Gradient color"
                onChange={(value) => updateToolOptions({ gradientColorMode: value as GradientColorMode })}
                options={[
                  { value: 'fg-bg', label: 'FG to BG' },
                  { value: 'fg-transparent', label: 'FG to transparent' },
                  { value: 'custom', label: 'Custom ramp' },
                ]}
                value={options.gradientColorMode}
              />
            </div>
          </div>
          {options.gradientColorMode === 'custom' ? (
            <GradientRampEditor
              onChange={(gradientStops) => updateToolOptions({ gradientStops })}
              stops={options.gradientStops}
            />
          ) : null}
          {group('gradient-blend-space', <div className="flex items-center gap-2">
            <span className="text-[11px] text-secondary">Space</span>
            <ToggleGroup
              items={gradientBlendSpaceToggleItems()}
              label="Gradient blend space"
              onValueChange={(value) => updateToolOptions({ gradientBlendSpace: value as GradientBlendSpace })}
              value={options.gradientBlendSpace}
            />
          </div>)}
          {group('gradient-reverse', <ToggleGroup
            items={gradientReverseToggleItems()}
            label="Reverse gradient"
            onValueChange={(value) => updateToolOptions({ gradientReverse: value === 'on' })}
            value={options.gradientReverse ? 'on' : 'off'}
          />)}
          {group('gradient-dither', <ToggleGroup
            items={gradientDitherToggleItems()}
            label="Dither"
            onValueChange={(value) => updateToolOptions({ gradientDither: value === 'on' })}
            value={options.gradientDither ? 'on' : 'off'}
          />)}
          <SliderField {...toolSliderMeta('fill-opacity')} value={options.fillOpacity} onChange={(fillOpacity) => updateToolOptions({ fillOpacity })} />
        </>
      ) : null}

      {activeTool === 'move' || activeTool === 'transform' ? (
        <>
          {activeTool === 'move' ? (
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-secondary">Auto-select</span>
              <ToggleGroup
                items={[
                  { label: 'Off', value: 'off' },
                  { label: 'Layer', value: 'layer' },
                  { label: 'Group', value: 'group' },
                ]}
                label="Move auto-select"
                onValueChange={(moveAutoSelect) => updateToolOptions({ moveAutoSelect: moveAutoSelect as MoveAutoSelect })}
                value={options.moveAutoSelect}
              />
            </div>
          ) : null}
          <ToolGeometryControls layer={activeLayer} tool={activeTool} />
        </>
      ) : null}

      {/* When the fields can edit the layer they already show its
          position, so only the size is left, as a quiet label; otherwise the
          pill says why they cannot. The tooltip keeps the whole sentence. */}
      {geometryGuideText && geometryToolGuideIsSizeOnly(activeLayer) ? (
        <Tooltip content={geometryToolGuideTooltip(activeTool, activeLayer) ?? geometryGuideText} side="bottom">
          <span className="numeric shrink-0 text-[11px] text-secondary">{geometryGuideText}</span>
        </Tooltip>
      ) : geometryGuideText ? (
        <ToolGuidePill
          content={geometryToolGuideTooltip(activeTool, activeLayer) ?? geometryGuideText}
          text={geometryGuideText}
        />
      ) : null}

      {/* Called, not mounted: its groups must register in this render so the
          bar knows them before it decides which leave for More. */}
      {activeTool === 'text' ? textToolControls({
          align: options.textAlign,
          bold: options.textBold,
          content: options.textContent,
          fontFamily: options.textFontFamily,
          fontSize: options.textFontSize,
          group,
          guideText: textToolGuideText(options),
          italic: options.textItalic,
          letterSpacing: options.textLetterSpacing,
          lineHeight: options.textLineHeight,
          onAlignChange: (textAlign) => updateToolOptions({ textAlign }),
          onApplyStylePreset: applyTextToolStylePreset,
          onBoldChange: (textBold) => updateToolOptions({ textBold }),
          onContentChange: (textContent) => updateToolOptions({ textContent }),
          onFontFamilyChange: (textFontFamily) => updateToolOptions({ textFontFamily }),
          onFontSizeChange: (textFontSize) => updateToolOptions({ textFontSize }),
          onItalicChange: (textItalic) => updateToolOptions({ textItalic }),
          onLetterSpacingChange: (textLetterSpacing) => updateToolOptions({ textLetterSpacing }),
          onLineHeightChange: (textLineHeight) => updateToolOptions({ textLineHeight }),
          selectedStylePresetId: activeTextToolStyleId,
          stylePresets: textToolStylePresets,
        }) : null}

      {activeTool === 'zoom' || activeTool === 'hand' ? (
        <ViewportZoomControls
          disabled={!hasDocument}
          onActualSize={actualSize}
          onFit={fitToWindow}
          onZoomChange={updateZoomPercent}
          zoom={zoom}
        />
      ) : null}

      {activeTool === 'picker' ? (
        <>
          <PickerIntentPill
            meta={pickerIntentMeta(options, foregroundColor, backgroundColor)}
          />
          <PickerLastPickPill
            meta={pickerLastPickMeta(lastPickedColor)}
            onCopy={copyLastPickedColor}
            onSave={saveLastPickedColor}
            onSendOpposite={sendLastPickedColorToOppositeSwatch}
          />
          <ToggleGroup
            items={pickerTargetToggleItems()}
            label="Color picker target"
            onValueChange={(pickerTarget) => updateToolOptions({ pickerTarget: pickerTarget as PickerTarget })}
            value={options.pickerTarget}
          />
          <ToggleGroup
            items={pickerSourceToggleItems()}
            label="Color picker sample source"
            onValueChange={(source) => updateToolOptions({ pickerSampleMerged: source === 'merged' })}
            value={options.pickerSampleMerged ? 'merged' : 'layer'}
          />
          <PickerLayerSampleWarningPill
            meta={pickerLayerSampleWarningMeta(options, pickerLayerSampleAvailability)}
            onUseMerged={() => updateToolOptions({ pickerSampleMerged: true })}
          />
          {group('picker-sample-size', <ToggleGroup
            items={pickerSampleSizeToggleItems()}
            label="Color picker sample size"
            onValueChange={(sampleSize) => updateToolOptions({ pickerSampleSize: Number(sampleSize) as PickerSampleSize })}
            value={options.pickerSampleSize.toString()}
          />)}
          {group('picker-guide', <ToolGuidePill
            content="Color picker recipe: click fills the selected swatch; Alt fills the opposite swatch, using the selected source and sample area."
            text={pickerToolGuideText(options)}
          />)}
        </>
      ) : null}

      {/*
        No guide pill here: the status bar's Hint says the whole sentence 26 px
        below, and the 360 px chip could only telegraph it in fragments -- "Enter
        apply · Esc…", cut mid-word. Below 1024 the Hint is hidden and the
        gesture is carried by the crop HUD's own 44 px Apply/Cancel buttons.
      */}
      {activeTool === 'crop' ? (
        <>
          <AspectRatioSelect
            label={toolOptionsBarCopy.cropAspectRatio}
            crop
            onChange={(cropAspectRatio) => { selectCropPreset(cropAspectRatio, actions?.startCropPreview); }}
            value={options.cropAspectRatio}
          />
          <CropSessionOptions restart={() => { actions?.startCropPreview?.('canvas', undefined, true); }} />
          <Tooltip content={actions?.startCropPreview ? toolOptionsBarCopy.cropStartCanvasHint : toolOptionsBarCopy.cropEntryUnavailableHint} side="bottom">
            <button
              aria-disabled={!actions?.startCropPreview}
              className={GHOST_OPTION_BUTTON_CLASS}
              onClick={(event) => { actions?.startCropPreview?.('canvas', event.currentTarget); }}
              type="button"
            >
              {toolOptionsBarCopy.cropStartCanvas}
            </button>
          </Tooltip>
          <Tooltip content={!actions?.startCropPreview ? toolOptionsBarCopy.cropEntryUnavailableHint : document?.selection?.bounds ? toolOptionsBarCopy.cropStartSelectionHint : toolOptionsBarCopy.cropSelectionUnavailableHint} side="bottom">
            <button
              aria-disabled={!actions?.startCropPreview || !document?.selection?.bounds}
              className={GHOST_OPTION_BUTTON_CLASS}
              onClick={(event) => {
                if (document?.selection?.bounds) actions?.startCropPreview?.('selection', event.currentTarget);
              }}
              type="button"
            >
              {toolOptionsBarCopy.cropStartSelection}
            </button>
          </Tooltip>
        </>
      ) : null}

      {activeTool === 'shape' || activeTool === 'pen' ? (
        <>
          {activeTool === 'shape' ? (
            <ToggleGroup
              items={shapeKindToggleItems()}
              label="Shape kind"
              onValueChange={(value) => updateToolOptions({ shapeKind: value as ShapeKind })}
              value={options.shapeKind}
            />
          ) : null}
          {activeTool === 'shape' && shapeKindUsesSides(options.shapeKind) ? (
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
          ) : null}
          {activeTool === 'shape' && options.shapeKind === 'rect' ? (
            <SliderField
              ariaLabel="Rectangle corner radius"
              defaultValue={0}
              label="Radius"
              max={VECTOR_SHAPE_MAX_CORNER_RADIUS}
              min={0}
              onChange={(shapeCornerRadius) => updateToolOptions({ shapeCornerRadius })}
              tooltip="Corner radius in document pixels; clamped to half the drag's short edge."
              value={options.shapeCornerRadius}
            />
          ) : null}
          <ToggleGroup
            items={vectorFillToggleItems()}
            label="Vector fill"
            onValueChange={(value) => updateToolOptions({ vectorFillEnabled: value === 'fill' })}
            value={options.vectorFillEnabled ? 'fill' : 'none'}
          />
          <ToggleGroup
            items={vectorStrokeToggleItems()}
            label="Vector stroke"
            onValueChange={(value) => updateToolOptions({ vectorStrokeEnabled: value === 'stroke' })}
            value={options.vectorStrokeEnabled ? 'stroke' : 'none'}
          />
          {options.vectorStrokeEnabled ? (
            <SliderField
              ariaLabel="Vector stroke width"
              defaultValue={4}
              label="Width"
              max={128}
              min={1}
              onChange={(vectorStrokeWidth) => updateToolOptions({ vectorStrokeWidth })}
              tooltip="Stroke width in document pixels, centered on the path."
              value={options.vectorStrokeWidth}
            />
          ) : null}
          {options.vectorFillEnabled || options.vectorStrokeEnabled ? group('vector-colors', <VectorColorPill
            backgroundColor={backgroundColor}
            fillEnabled={options.vectorFillEnabled}
            foregroundColor={foregroundColor}
            strokeEnabled={options.vectorStrokeEnabled}
          />) : null}
          {group('vector-guide', <ToolGuidePill
            content={activeTool === 'shape'
              ? 'Drag on the canvas to add a shape layer. New shapes are fill-only by default: fill uses the foreground swatch, and turning stroke on uses the background swatch. Both are captured at creation and editable afterwards in the Inspector.'
              : 'Click to drop corner anchors, drag to pull symmetric handles, and click the first anchor to close. An open path is always stroked so it is visible. Enter commits the path as a new layer, Backspace removes the last anchor, Esc cancels.'}
            text={vectorToolGuideText(activeTool, options) ?? ''}
          />)}
        </>
      ) : null}

      {activeTool === 'directSelect' ? (
        <>
          <VectorAnchorGeometryHost editIsActive={actions?.isCanvasEditActive} />
          <ToolGuidePill
            content="Drag an anchor or its handles on the active shape or path layer. Alt-drag breaks a tangent, Arrows nudge the selected anchor and Shift+Arrows nudge by 10 px. Select a shape or path layer to begin."
            text={directSelectToolGuideText(activeLayer, vectorSelection)}
          />
        </>
      ) : null}

      {/*
        `liquify` belongs in this exclusion list and was missing from it: it renders its own mode,
        size and strength controls above, but it is in neither `isSelectionTool` nor `isPaintTool`,
        so the fallback fired as well and the bar showed the controls AND a stray "Ready". Found by
        the first unit test this file has ever had (IMP58) — the list is hand-maintained and drifts
        silently every time a tool is added, which is exactly what `renders no fallback` now pins.
      */}
      {!isSelectionTool && !isPaintTool && activeTool !== 'bucket' && activeTool !== 'gradient' && activeTool !== 'move' && activeTool !== 'transform' && activeTool !== 'text' && activeTool !== 'zoom' && activeTool !== 'hand' && activeTool !== 'picker' && activeTool !== 'crop' && activeTool !== 'shape' && activeTool !== 'pen' && activeTool !== 'directSelect' && activeTool !== 'liquify' ? (
        <div className="text-[11px] text-secondary">Ready</div>
      ) : null}
    </>
  );

  const movableGroups = movableOptionGroups(new Set(renderedGroups.map((entry) => entry.id)));
  const overflowStack = overflow.tool === activeTool ? overflow.groups.filter((id) => movableGroups.includes(id)) : [];
  const overflowedGroups: ReadonlySet<ToolOptionsGroupId> = new Set(overflowStack);
  const moreGroups = renderedGroups.filter((entry) => overflowedGroups.has(entry.id));
  const moreOpen = moreOpenFor === activeTool && moreGroups.length > 0;

  return (
    <section
      aria-label={toolOptionsBarCopy.controlsLabel(activeToolMeta.label)}
      className="graphite-top flex h-optionsbar min-w-0 items-center overflow-hidden border-b border-strong bg-panel-raised px-3"
      data-document-state="ready"
      ref={optionsBarRef}
    >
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
        movableKey={movableGroups.join(' ')}
        onOverflow={(groups) => setOverflow({ groups, tool: activeTool })}
        overflowKey={overflowStack.join(' ')}
        paused={moreOpen}
        pinnedKey={showsSymmetry && options.symmetryMode !== 'off' ? 'paint-symmetry' : ''}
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
              <ChevronDown aria-hidden="true" className="h-3 w-3 text-muted" />
            </button>
          </Popover.Trigger>
          {/* Not portalled: the controls stay inside this region, so their
              names and the region they belong to are the same as in the bar. */}
          <Popover.Content
            align="end"
            aria-label={toolOptionsBarCopy.moreLabel(activeToolMeta.label)}
            className="z-50 flex max-h-[var(--radix-popover-content-available-height,calc(100vh-1rem))] max-w-[calc(100vw-16px)] flex-col gap-1 overflow-y-auto rounded border border-strong bg-panel-raised p-2 shadow-xl shadow-black/30"
            collisionPadding={8}
            data-options-more-content=""
            // Focus the panel, not its first control: that control's tooltip
            // would open with it and take the first Escape. Tab goes on in.
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (event.currentTarget as HTMLElement | null)?.focus();
            }}
            sideOffset={6}
            tabIndex={-1}
          >
            {moreGroups.map((entry) => (
              <div
                aria-label={toolOptionsBarCopy.moreGroupLabels[entry.id]}
                className="flex min-h-8 items-center gap-3"
                data-options-group={entry.id}
                key={entry.id}
                role="group"
              >
                <span aria-hidden="true" className="w-20 shrink-0 text-[11px] text-secondary">{toolOptionsBarCopy.moreGroupLabels[entry.id]}</span>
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
  movableKey,
  onOverflow,
  overflowKey,
  paused,
  pinnedKey,
  viewportRef,
  widths,
}: {
  contentRef: RefObject<HTMLDivElement | null>;
  moreButtonRef: RefObject<HTMLButtonElement | null>;
  movableKey: string;
  onOverflow: (groups: readonly ToolOptionsGroupId[]) => void;
  overflowKey: string;
  paused: boolean;
  pinnedKey: string;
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
    const pinned = new Set(pinnedKey === '' ? [] : pinnedKey.split(' ') as ToolOptionsGroupId[]);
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
        if (pinned.has(id) || portalGroupRef.current === id) return true;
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
          available, gap, isPinned, moreWidth: moreShown ? moreWidthRef.current : 0, needed, widthOf,
        });
        const stepDirection = Math.sign(next.length - current.length);
        if (stepDirection === 0 || (direction !== 0 && stepDirection !== direction)) break;
        direction = stepDirection;
        if (stepDirection > 0) {
          needed -= (widths.get(next[next.length - 1]) ?? 0) + gap;
          if (!moreShown) { available -= moreWidthRef.current; moreShown = true; }
        } else {
          needed += (widths.get(current[current.length - 1]) ?? 0) + gap;
          if (next.length === 0 && moreShown) { available += moreWidthRef.current; moreShown = false; }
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
  }, [contentRef, moreButtonRef, movableKey, overflowKey, paused, pinnedKey, viewportRef, widths]);

  return null;
}

// ── 3. Gradient Editor ─────────────────────────────────────────────────────────

function gradientPreviewStops(stops: readonly GradientStop[]): string {
  return stops
    .map((stop) => `${stop.color}${Math.round(stop.opacity * 255).toString(16).padStart(2, '0')} ${stop.offset * 100}%`)
    .join(', ');
}

function GradientRampEditor({
  onChange,
  stops,
}: {
  onChange: (stops: GradientStop[]) => void;
  stops: readonly GradientStop[];
}) {
  const normalized = normalizeGradientStops(stops);
  const stopButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const [focusStopId, setFocusStopId] = useState<string | null>(null);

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

    onChange(normalizeGradientStops([
      ...normalized,
      {
        id: nextGradientStopId(normalized),
        offset: (widestStart + widestEnd) / 2,
        color: '#ffffff',
        opacity: 1,
      },
    ]));
  };

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          aria-label={`Edit custom gradient with ${countNoun(normalized.length, 'color stop')}`}
          className="focus-ring flex h-7 w-28 items-center gap-2 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          type="button"
        >
          <span className="h-3 flex-1 rounded-sm border border-white/10" style={{ backgroundImage: `linear-gradient(90deg, ${cssGradient})` }} />
          {normalized.length.toString()} stops
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          className="z-50 w-[330px] rounded border border-border bg-panel p-3 shadow-2xl shadow-black/40"
          onEscapeKeyDown={(event) => {
            if (escapeBelongsToActiveDraft(event.target)) {
              event.preventDefault();
            }
          }}
          sideOffset={6}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <div className="text-[12px] font-semibold text-primary">Custom gradient</div>
              <div className="text-[11px] text-muted">Color, opacity, and exact stop position</div>
            </div>
            <button
              aria-label="Reset custom gradient"
              className="focus-ring rounded p-1 text-muted hover:bg-hover hover:text-primary"
              onClick={() => onChange(DEFAULT_GRADIENT_STOPS.map((stop) => ({ ...stop })))}
              type="button"
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mb-2 h-8 rounded border border-border" style={{ backgroundImage: `linear-gradient(90deg, ${cssGradient})` }} />
          <div className="mb-3 flex flex-wrap gap-1">
            {GRADIENT_PRESETS.map((preset) => {
              const presetStops = instantiateGradientPreset(preset);

              return (
                <button
                  className="focus-ring flex items-center gap-2 rounded border border-border bg-input px-2 py-1 text-[11px] text-secondary hover:bg-hover hover:text-primary"
                  key={preset.id}
                  onClick={() => onChange(instantiateGradientPreset(preset))}
                  type="button"
                >
                  <span aria-hidden="true" className="checkerboard h-3 w-7 shrink-0 overflow-hidden rounded-sm border border-border">
                    <span className="block h-full w-full" style={{ backgroundImage: `linear-gradient(90deg, ${gradientPreviewStops(presetStops)})` }} />
                  </span>
                  {preset.label}
                </button>
              );
            })}
          </div>
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {normalized.map((stop, index) => (
              <div className="grid grid-cols-[16px_34px_1fr_58px_28px] items-center gap-2" key={stop.id}>
                <GripVertical aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
                <input
                  aria-label={toolOptionsBarCopy.gradientStopColor(index + 1)}
                  className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0"
                  onChange={(event) => updateStop(stop.id, { color: event.currentTarget.value })}
                  type="color"
                  value={stop.color}
                />
                <input
                  aria-label={toolOptionsBarCopy.gradientStopPosition(index + 1)}
                  className="accent-accent"
                  max={100}
                  min={0}
                  onChange={(event) => updateStop(stop.id, { offset: Number(event.currentTarget.value) / 100 })}
                  type="range"
                  value={Math.round(stop.offset * 100)}
                />
                <DraftNumberInput
                  aria-label={toolOptionsBarCopy.gradientStopOpacity(index + 1)}
                  className="!h-6 !border-border !px-1 !text-[11px]"
                  label=""
                  max={100}
                  min={0}
                  onCommit={(opacity) => updateStop(stop.id, { opacity: opacity / 100 })}
                  value={stop.opacity * 100}
                />
                <button
                  aria-label={toolOptionsBarCopy.deleteGradientStop(index + 1)}
                  className="focus-ring rounded p-1 text-muted hover:bg-hover hover:text-danger disabled:cursor-not-allowed disabled:opacity-30"
                  disabled={normalized.length <= 2}
                  onClick={() => {
                    const nextStop = normalized[index + 1] ?? normalized[index - 1];
                    setFocusStopId(nextStop?.id ?? null);
                    onChange(normalized.filter((candidate) => candidate.id !== stop.id));
                  }}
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
              </div>
            ))}
          </div>
          <button
            className="focus-ring mt-3 inline-flex h-7 items-center gap-1 rounded border border-border bg-input px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary"
            onClick={addStop}
            type="button"
          >
            <Plus aria-hidden="true" className="h-3.5 w-3.5" /> Add stop
          </button>
          <Popover.Arrow className="fill-border" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// ── 4. Text Styling Controls ──────────────────────────────────────────────────

function textToolControls({
  align,
  bold,
  content,
  fontFamily,
  fontSize,
  group,
  guideText,
  italic,
  letterSpacing,
  lineHeight,
  onAlignChange,
  onApplyStylePreset,
  onBoldChange,
  onContentChange,
  onFontFamilyChange,
  onFontSizeChange,
  onItalicChange,
  onLetterSpacingChange,
  onLineHeightChange,
  selectedStylePresetId,
  stylePresets,
}: {
  align: TextContent['align'];
  bold: boolean;
  content: string;
  fontFamily: string;
  fontSize: number;
  group: (id: ToolOptionsGroupId, node: ReactNode) => ReactNode;
  guideText: string;
  italic: boolean;
  letterSpacing: number;
  lineHeight: number;
  onAlignChange: (align: TextContent['align']) => void;
  onApplyStylePreset: (presetId: string) => void;
  onBoldChange: (bold: boolean) => void;
  onContentChange: (content: string) => void;
  onFontFamilyChange: (fontFamily: string) => void;
  onFontSizeChange: (fontSize: number) => void;
  onItalicChange: (italic: boolean) => void;
  onLetterSpacingChange: (letterSpacing: number) => void;
  onLineHeightChange: (lineHeight: number) => void;
  selectedStylePresetId: string;
  stylePresets: TextStylePreset[];
}) {
  const boldMeta = textStyleToggleMeta('bold', bold);
  const italicMeta = textStyleToggleMeta('italic', italic);
  const builtInStyleOptions = stylePresets
    .filter((preset) => TEXT_STYLE_PRESETS.some((builtIn) => builtIn.id === preset.id))
    .map((preset) => ({ value: preset.id, label: preset.label }));
  const customStyleOptions = stylePresets
    .filter((preset) => !TEXT_STYLE_PRESETS.some((builtIn) => builtIn.id === preset.id))
    .map((preset) => ({ value: preset.id, label: preset.label }));
  const styleGroups = [
    { label: 'Current', options: [{ value: 'manual', label: 'Type style' }] },
    { label: 'Built-in', options: builtInStyleOptions },
    ...(customStyleOptions.length > 0 ? [{ label: 'Custom', options: customStyleOptions }] : []),
  ];

  return (
    <div className="flex items-center gap-2">
      {group('text-style-preset',
        <div className="w-[122px]">
          <Select
            groups={styleGroups}
            label="Type style preset"
            onChange={(presetId) => {
              if (presetId !== 'manual') {
                onApplyStylePreset(presetId);
              }
            }}
            value={selectedStylePresetId}
          />
        </div>,
      )}
      <label className="flex w-[220px] items-center gap-2 text-[11px] text-secondary">
        <span className="shrink-0 text-secondary">{textPlacementCopy.newTextDefaults}</span>
        <input
          className="focus-ring h-7 min-w-0 flex-1 rounded border border-border bg-input px-2 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
          onChange={(event) => onContentChange(event.currentTarget.value)}
          spellCheck={false}
          value={content}
        />
      </label>
      {group('text-font',
        <div className="flex w-[150px] items-center gap-2">
          <span className="text-[11px] text-secondary">Font</span>
          <div className="min-w-0 flex-1">
            <Select
              label="Text font"
              onChange={onFontFamilyChange}
              options={TEXT_FONT_OPTIONS}
              value={fontFamily}
            />
          </div>
        </div>,
      )}
      <CompactNumber
        {...compactToolNumberMeta('text-font-size')}
        max={400}
        min={6}
        onValue={onFontSizeChange}
        value={fontSize}
      />
      {group('text-line-height', <CompactNumber
        {...compactToolNumberMeta('text-line-height')}
        max={3}
        min={0.5}
        onValue={onLineHeightChange}
        step={0.05}
        value={lineHeight}
      />)}
      {group('text-tracking', <CompactNumber
        {...compactToolNumberMeta('text-letter-spacing')}
        max={80}
        min={-20}
        onValue={onLetterSpacingChange}
        step={0.5}
        value={letterSpacing}
      />)}
      {group('text-emphasis', <div className="flex overflow-hidden rounded border border-border bg-input">
        <TextStyleButton
          active={bold}
          ariaLabel={boldMeta.ariaLabel}
          icon={<Bold aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => onBoldChange(!bold)}
          tooltip={boldMeta.tooltip}
        />
        <TextStyleButton
          active={italic}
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
        }))}
        label="Text alignment"
        onValueChange={(textAlign) => onAlignChange(textAlign as TextContent['align'])}
        value={align}
      />)}
      {group('text-guide', <ToolGuidePill
        content="Current font, size, style, alignment, and line height."
        text={guideText}
      />)}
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
  active: boolean;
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
        className={clsx(
          'focus-ring grid h-7 w-7 place-items-center border-r border-border text-secondary transition-colors duration-150 ease-pro last:border-r-0 hover:bg-hover hover:text-primary',
          active && 'bg-active text-primary',
        )}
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

  return <AlignLeft aria-hidden="true" className="h-3.5 w-3.5" />;
}

// ── 5. Viewport and Layer Geometry ────────────────────────────────────────────

function ViewportZoomControls({
  disabled,
  onActualSize,
  onFit,
  onZoomChange,
  zoom,
}: {
  disabled: boolean;
  onActualSize: () => void;
  onFit: () => void;
  onZoomChange: (percent: number) => ViewportZoomNavigationResult;
  zoom: number;
}) {
  const hasDocument = !disabled;
  const zoomOutMeta = {
    label: viewportZoomActionLabel('zoom-out', hasDocument),
    tooltip: viewportZoomActionTooltip('zoom-out', hasDocument),
  };
  const zoomInMeta = {
    label: viewportZoomActionLabel('zoom-in', hasDocument),
    tooltip: viewportZoomActionTooltip('zoom-in', hasDocument),
  };
  const fitMeta = {
    label: viewportZoomActionLabel('fit', hasDocument),
    tooltip: viewportZoomActionTooltip('fit', hasDocument),
  };
  const actualSizeMeta = {
    // Speech input needs the "100%" the button prints (UX7 floating-chrome-3).
    label: viewportActualSizeButtonLabel(hasDocument),
    tooltip: viewportZoomActionTooltip('actual-size', hasDocument),
  };
  const zoomInputMeta = viewportZoomInputMeta(hasDocument);
  const zoomDraft = useViewportZoomDraft({
    disabled,
    currentValue: Math.round(zoom * 100).toString(),
    parser: 'finite-percent',
    applyPercent: onZoomChange,
  });

  return (
    <div className="flex items-center gap-2">
      <ViewportIconButton disabled={disabled} label={zoomOutMeta.label} onClick={() => { stepViewportZoomAtCenter(useEditorStore.getState, 'out'); }} tooltip={zoomOutMeta.tooltip}>
        <ZoomOut aria-hidden="true" className="h-3.5 w-3.5" />
      </ViewportIconButton>
      <div className="w-[86px]">
        <NumberInput
          aria-label={zoomInputMeta.ariaLabel}
          aria-describedby={zoomDraft.notice ? zoomDraft.noticeId : undefined}
          disabled={disabled}
          inputRef={zoomDraft.inputRef}
          label="Zoom"
          min={2}
          onBlur={zoomDraft.onBlur}
          onChange={zoomDraft.onChange}
          onCompositionEnd={zoomDraft.onCompositionEnd}
          onCompositionStart={zoomDraft.onCompositionStart}
          onFocus={zoomDraft.onFocus}
          onKeyDown={zoomDraft.onKeyDown}
          // The zoom draft commits once on blur and Escape reverts it, so a label drag is one zoom.
          scrub
          step={1}
          tooltip={zoomInputMeta.tooltip}
          value={zoomDraft.value}
        />
      </div>
      <ViewportIconButton disabled={disabled} label={zoomInMeta.label} onClick={() => { stepViewportZoomAtCenter(useEditorStore.getState, 'in'); }} tooltip={zoomInMeta.tooltip}>
        <ZoomIn aria-hidden="true" className="h-3.5 w-3.5" />
      </ViewportIconButton>
      <ViewportIconButton disabled={disabled} label={fitMeta.label} onClick={onFit} tooltip={fitMeta.tooltip}>
        <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
      </ViewportIconButton>
      <ViewportTextButton disabled={disabled} label={actualSizeMeta.label} onClick={onActualSize} tooltip={actualSizeMeta.tooltip}>
        100%
      </ViewportTextButton>
      {zoomDraft.notice ? <p className="max-w-[220px] shrink-0 truncate text-[11px] text-secondary" id={zoomDraft.noticeId} role="status" title={zoomDraft.notice}>{zoomDraft.notice}</p> : null}
    </div>
  );
}

function ViewportIconButton({
  children,
  disabled,
  label,
  onClick,
  tooltip,
}: {
  children: ReactNode;
  disabled: boolean;
  label: string;
  onClick: () => void;
  tooltip: string;
}) {
  return (
    <TooltipIconButton
      className="border-border bg-input hover:bg-hover"
      disabled={disabled}
      label={label}
      onClick={onClick}
      side="bottom"
      size="sm"
      tooltip={tooltip}
    >
      {children}
    </TooltipIconButton>
  );
}

function ViewportTextButton({
  children,
  disabled,
  label,
  onClick,
  tooltip,
}: {
  children: ReactNode;
  disabled: boolean;
  label: string;
  onClick: () => void;
  tooltip: string;
}) {
  if (disabled) {
    return (
      <Tooltip content={tooltip} side="bottom">
        <span
          aria-disabled="true"
          aria-label={label}
          className="focus-ring inline-flex h-7 cursor-not-allowed items-center rounded border border-border bg-input px-2 text-[11px] text-secondary opacity-40"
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
        aria-label={label}
        className={GHOST_OPTION_BUTTON_CLASS}
        onClick={onClick}
        type="button"
      >
        {children}
      </button>
    </Tooltip>
  );
}

function AspectRatioSelect<T extends CropAspectRatioPreset>({
  label,
  onChange,
  value,
  crop = false,
}: {
  label: string;
  onChange: (value: T) => void;
  value: T;
  crop?: boolean;
}) {
  const pendingCrop = useRef<{ value: T; source: Document | null } | null>(null);
  return (
    <div className="flex w-[132px] items-center gap-2">
      <span className="text-[11px] text-secondary">Ratio</span>
      <div className="min-w-0 flex-1">
        <Select
          label={label}
          onChange={(nextValue) => {
            if (!crop) onChange(nextValue as T);
            else pendingCrop.current = { value: nextValue as T, source: useEditorStore.getState().document };
          }}
          onClosed={() => {
            const pending = pendingCrop.current;
            pendingCrop.current = null;
            const live = useEditorStore.getState();
            // Crop entry requires a visible canvas; the popup hides it until its exit completes.
            if (pending && live.activeTool === 'crop' && live.document === pending.source) onChange(pending.value);
          }}
          options={crop ? [...CROP_PRESETS] : CROP_PRESETS.filter(preset => preset.value !== 'original' && preset.value !== '4:5' && preset.value !== '9:16')}
          value={value}
        />
      </div>
    </div>
  );
}

// ── 6. Brush Tip Library ───────────────────────────────────────────────────────

function BrushTipThumbnail({ dataUrl, tip }: { dataUrl?: string; tip?: BrushTip }) {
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
    ? <img alt="" className="h-8 w-8 rounded object-contain" src={dataUrl} />
    : <canvas aria-hidden="true" className="h-8 w-8 rounded object-contain" ref={ref} />;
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
      actions?.showToast('Imported brush tip “' + decoded.tip.name + '”.', 'success');
    } catch {
      actions?.showToast(EDITOR_ERROR.importBrushTip, 'error');
    }
  };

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

  return (
    <>
      <Popover.Root>
        <Popover.Trigger asChild>
          <button aria-label={toolOptionsBarCopy.brushTipTrigger(activeName)} className="focus-ring flex h-7 w-[124px] items-center gap-2 rounded border border-border bg-input px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary" type="button">
            <Image aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{activeName}</span>
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="start" className="z-50 w-[286px] rounded border border-border bg-panel p-2 shadow-xl shadow-black/30" sideOffset={6}>
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[11px] font-medium text-primary">Brush Tips</span>
              <span className="text-[11px] text-muted">{customTips.length}/{MAX_CUSTOM_BRUSH_TIPS} custom</span>
            </div>
            <div className="max-h-72 space-y-1 overflow-y-auto">
              <button aria-pressed={activeId === null} className={clsx('focus-ring flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11px] hover:bg-hover', activeId === null ? 'bg-active text-primary' : 'text-secondary')} onClick={() => void selectTip(null)} type="button">
                <span className="h-8 w-8 rounded-full border border-border bg-white" /> Round (default)
              </button>
              {starters.map((tip) => (
                <button aria-pressed={activeId === tip.id} className={clsx('focus-ring flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11px] hover:bg-hover', activeId === tip.id ? 'bg-active text-primary' : 'text-secondary')} key={tip.id} onClick={() => void selectTip(tip.id)} type="button">
                  <span className="grid h-8 w-8 place-items-center rounded bg-canvas"><BrushTipThumbnail tip={tip} /></span>
                  {tip.name}
                </button>
              ))}
              {customTips.map((stored) => (
                <div className={clsx('flex items-center rounded pr-1 hover:bg-hover', activeId === stored.id && 'bg-active')} key={stored.id}>
                  <button aria-pressed={activeId === stored.id} className="focus-ring flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1.5 text-left text-[11px] text-secondary" onClick={() => void selectTip(stored.id)} type="button">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded bg-canvas"><BrushTipThumbnail dataUrl={stored.dataUrl} tip={decodedTips[stored.id]} /></span>
                    <span className="truncate">{stored.name}</span>
                  </button>
                  <button aria-label={'Delete brush tip “' + stored.name + '”'} className="focus-ring rounded p-1 text-muted hover:bg-danger-surface hover:text-danger" onClick={() => { tipSelectionIntentRef.current += 1; setPendingDeleteId(stored.id); }} type="button"><Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button>
                </div>
              ))}
            </div>
            <button aria-describedby={brushTipLibraryFull ? 'brush-tip-library-full-hint' : undefined} className="focus-ring mt-2 flex h-7 w-full items-center justify-center gap-2 rounded border border-border bg-input text-[11px] text-secondary hover:bg-hover hover:text-primary" disabled={brushTipLibraryFull} onClick={() => fileInput.current?.click()} type="button">
              <Upload aria-hidden="true" className="h-3.5 w-3.5" /> Import Tip…
            </button>
            {brushTipLibraryFull ? <p className="mt-1 text-[11px] text-muted" id="brush-tip-library-full-hint">{toolOptionsBarCopy.brushTipLibraryFull(MAX_CUSTOM_BRUSH_TIPS)}</p> : null}
            <input accept="image/png,.png" aria-label="Import brush tip PNG" className="hidden" onChange={(event) => void importTip(event)} ref={fileInput} type="file" />
            <Popover.Arrow className="fill-border" />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {activeId ? (
        <>
          <SliderField ariaLabel="Brush tip angle" defaultValue={0} label="Angle" max={360} min={0} onChange={(value) => updateToolOptions(activeTool === 'eraser' ? { eraserTipAngle: value } : { brushTipAngle: value })} tooltip="Rotate the image tip around its center" value={angle} />
          <ToggleGroup items={[{ value: 'fixed', label: 'Fixed', tooltip: 'Keep the selected brush tip angle fixed' }, { value: 'follow', label: 'Follow', tooltip: 'Rotate the brush tip to follow stroke direction' }]} label="Brush tip rotation" onValueChange={(value) => updateToolOptions(activeTool === 'eraser' ? { eraserTipFollowDirection: value === 'follow' } : { brushTipFollowDirection: value === 'follow' })} value={followsDirection ? 'follow' : 'fixed'} />
        </>
      ) : null}
      {pendingDeleteId !== null ? (
        <ConfirmDialog body={pendingDelete ? 'Delete the custom brush tip “' + pendingDelete.name + '”? This removes its locally stored image.' : 'Delete this custom brush tip?'}
          confirmLabel="Delete Tip" failureMessage={toolOptionsBarCopy.brushTipDeleteFailed} onConfirm={confirmDelete}
          onOpenChange={(open) => { if (!open) setPendingDeleteId(null); }} open title="Delete Custom Brush Tip" />
      ) : null}
    </>
  );
}

// ── 7. Status and Intent Guidance ─────────────────────────────────────────────

/**
 * The five pills below all expand an abbreviated readout into a sentence, and
 * all five used to carry that sentence as an `aria-label` on a bare `<div>`.
 * A div with no role maps to `role=generic`, where ARIA 1.2 PROHIBITS naming:
 * Chromium discards the label and exposes the element unnamed. jsdom does not
 * implement the prohibition, so the assertions passed on markup the browser
 * dropped. The shipped answer is StatusBar's: hide the abbreviation from
 * assistive technology and put the sentence beside it as content, which no role
 * prohibits. The visible text is unchanged.
 */
function FixedBehaviorPill({ behavior }: { behavior: { label: string; tooltip: string } }) {
  return (
    <Tooltip content={behavior.tooltip} side="bottom">
      <div className="rounded border border-border bg-input px-2 py-1 text-[11px] text-secondary">
        <span aria-hidden="true">{behavior.label}</span>
        <span className="sr-only">{behavior.tooltip}</span>
      </div>
    </Tooltip>
  );
}

function PickerIntentPill({ meta }: { meta: ReturnType<typeof pickerIntentMeta> }) {
  return (
    <Tooltip content={meta.tooltip} side="bottom">
      <div className="relative flex h-7 items-center overflow-hidden rounded border border-border bg-input text-[11px] text-secondary">
        <span aria-hidden="true" className="flex h-full items-center">
          <PickerIntentSegment item={meta.primary} />
          <span className="h-full w-px bg-border" />
          <PickerIntentSegment item={meta.alternate} />
        </span>
        <span className="sr-only">{meta.ariaLabel}</span>
      </div>
    </Tooltip>
  );
}

function PickerIntentSegment({ item }: { item: ReturnType<typeof pickerIntentMeta>['primary'] }) {
  return (
    <span className="flex items-center gap-1 px-2">
      <span className="text-muted">{item.gesture}</span>
      <span aria-hidden="true" className="h-3 w-3 rounded-sm border border-border" style={{ backgroundColor: item.color }} />
      <span className="font-medium text-primary">{item.label}</span>
    </span>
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
        <div className="relative flex h-7 min-w-0 items-center gap-2 overflow-hidden rounded border border-border bg-input px-2 text-[11px] text-secondary">
          <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-sm border border-border" style={{ backgroundColor: meta.color }} />
          <span aria-hidden="true" className="shrink-0 font-medium text-primary">{meta.label}</span>
          <span aria-hidden="true" className="min-w-0 truncate text-muted">{meta.detail}</span>
          <span className="sr-only">{meta.ariaLabel}</span>
        </div>
      </Tooltip>
      <TooltipIconButton
        className="border-border bg-input hover:bg-hover"
        label={meta.copyAriaLabel}
        onClick={onCopy}
        side="bottom"
        size="sm"
        tooltip={meta.copyTooltip}
      >
        <Copy aria-hidden="true" size={14} />
      </TooltipIconButton>
      <TooltipIconButton
        className="border-border bg-input hover:bg-hover"
        label={meta.oppositeAriaLabel}
        onClick={onSendOpposite}
        side="bottom"
        size="sm"
        tooltip={meta.oppositeTooltip}
      >
        <ArrowRightLeft aria-hidden="true" size={14} />
      </TooltipIconButton>
      <TooltipIconButton
        className="border-border bg-input hover:bg-hover"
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
    <div className="relative flex h-7 max-w-[248px] items-center overflow-hidden rounded border border-border bg-input text-[11px]">
      <Tooltip content={meta.tooltip} side="bottom">
        <span aria-hidden="true" className="min-w-0 truncate px-2 text-secondary">{meta.label}</span>
      </Tooltip>
      <span className="sr-only">{meta.ariaLabel}</span>
      <Tooltip content={meta.actionTooltip} side="bottom">
        <button
          aria-label={meta.actionAriaLabel}
          className="focus-ring h-full shrink-0 border-l border-border px-2 font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover active:bg-active"
          onClick={onUseMerged}
          type="button"
        >
          {meta.actionLabel}
        </button>
      </Tooltip>
    </div>
  );
}

/**
 * The pointer route to a clone or healing source point.
 *
 * Arming makes the next canvas press set the source, so a pointer without an
 * Alt key can use the same sampling gesture. That press clears the toggle.
 *
 * `h-10` on a coarse pointer is this repository's shipped touch floor and the
 * tallest control `--optionsbar-h` (40 px) can hold without clipping.
 */
function CloneSourceArmToggle({
  armed,
  descriptionId,
  disabled,
  onToggle,
  tool,
}: {
  armed: boolean;
  descriptionId?: string;
  disabled: boolean;
  onToggle: () => void;
  tool: 'clone' | 'heal';
}) {
  const button = (
    <button
      aria-describedby={descriptionId}
      aria-pressed={armed}
      className={clsx(
        'focus-ring h-7 shrink-0 rounded border border-border px-2 text-[11px] transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:opacity-50 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:min-w-10',
        armed ? 'bg-active text-primary' : 'bg-input text-secondary',
      )}
      disabled={disabled}
      onClick={onToggle}
      type="button"
    >
      {toolOptionsBarCopy.cloneSourceArm}
    </button>
  );
  return disabled ? button : (
    <Tooltip content={tool === 'heal' ? toolOptionsBarCopy.healSourceArmTooltip : toolOptionsBarCopy.cloneSourceArmTooltip}>
      {button}
    </Tooltip>
  );
}

function CloneSourceStatus({ armed, editingMask, id, sampleMerged }: { armed: boolean; editingMask: boolean; id: string; sampleMerged: boolean }) {
  const document = useEditorStore((state) => state.document);
  const source = useEditorStore((state) => state.cloneSource);
  const point = cloneSourcePoint(source, document?.id);
  const layer = activeLayerOf(document);
  let text: string = toolOptionsBarCopy.cloneSourceNeeded;
  if (!clonePaintLayerIsEligible(layer, editingMask)) {
    text = editingMask ? toolOptionsBarCopy.cloneMaskTarget : toolOptionsBarCopy.cloneTargetNeeded;
  } else if (armed) {
    text = toolOptionsBarCopy.cloneSourcePicking;
  } else if (point && document) {
    text = cloneSourceBufferPoint(point, document, layer, sampleMerged)
      ? toolOptionsBarCopy.cloneSourceReady
      : toolOptionsBarCopy.cloneSourceInvalid;
  }
  return <span className="shrink-0 whitespace-nowrap text-[11px] text-secondary" id={id} role="status">{text}</span>;
}

function ToolGuidePill({ content, text }: { content: string; text: string }) {
  return (
    <Tooltip content={content} side="bottom">
      <div className="max-w-[360px] truncate rounded border border-border bg-input px-2 py-1 text-[11px] text-secondary">
        {text}
      </div>
    </Tooltip>
  );
}

/**
 * Names the active Quick Mask routing beside the tool identity before settings
 * begin. The canvas uses the same registry family and hint constants, so the
 * options bar cannot advertise a pixel stroke while the canvas edits a mask.
 */
function QuickMaskStatePill({ paused }: { paused: boolean }) {
  return (
    <ToolGuidePill
      content={paused ? QUICK_MASK_REFUSAL_HINT : QUICK_MASK_PAINT_HINT}
      text={paused ? toolOptionsBarCopy.quickMaskPausedState : toolOptionsBarCopy.quickMaskPaintState}
    />
  );
}

/**
 * Names the two swatches a new vector layer actually samples, so the options bar
 * never implies the tool owns its own colors: fill = foreground, stroke = background,
 * captured at creation time and editable afterwards in the Inspector.
 */
// ── 8. Vector Color and Numeric Primitives ─────────────────────────────────────

function VectorColorPill({
  backgroundColor,
  fillEnabled,
  foregroundColor,
  strokeEnabled,
}: {
  backgroundColor: string;
  fillEnabled: boolean;
  foregroundColor: string;
  strokeEnabled: boolean;
}) {
  if (!fillEnabled && !strokeEnabled) {
    return null;
  }

  const detail = [
    fillEnabled ? 'fill ' + foregroundColor.toUpperCase() + ' (foreground)' : null,
    strokeEnabled ? 'stroke ' + backgroundColor.toUpperCase() + ' (background)' : null,
  ].filter((part): part is string => part !== null).join(' · ');
  const spoken = 'New vector layer colors: ' + detail;

  return (
    <Tooltip content={'New vector layers take ' + detail + ' at creation. Change them later in the Inspector.'} side="bottom">
      <div className="flex items-center gap-2 rounded border border-border bg-input px-2 py-1 text-[11px] text-secondary">
        {fillEnabled ? (
          <span
            aria-hidden="true"
            className="h-3 w-3 rounded-sm border border-strong"
            style={{ backgroundColor: foregroundColor }}
          />
        ) : null}
        {strokeEnabled ? (
          <span
            aria-hidden="true"
            className="h-3 w-3 rounded-sm border-2 border-strong"
            style={{ borderColor: backgroundColor }}
          />
        ) : null}
        <span aria-hidden="true" className="numeric">FG/BG</span>
        <span className="sr-only">{spoken}</span>
      </div>
    </Tooltip>
  );
}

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
  onChange,
}: {
  ariaLabel: string;
  label: string;
  tooltip: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  defaultValue?: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex min-w-[140px] items-center gap-2">
      <Tooltip content={tooltip} side="bottom">
        <div className="flex shrink-0 items-center gap-2">
          <span className="shrink-0 whitespace-nowrap text-[11px] text-secondary">{label}</span>
          <div className="w-16 shrink-0"><Slider ariaLabel={ariaLabel} label={label} max={max} min={min} onChange={onChange} step={step} value={value} /></div>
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
        className="w-7 shrink-0 text-right text-[11px]"
        commit={noopTransaction}
        defaultValue={defaultValue}
        format={(next) => Math.round(next).toString()}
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

function CompactNumber({
  ariaLabel,
  label,
  tooltip,
  value,
  min,
  max,
  onValue,
  step = 1,
  defaultValue,
}: {
  ariaLabel: string;
  label: string;
  tooltip: string;
  value: number;
  min: number;
  max: number;
  onValue: (value: number) => void;
  step?: number;
  defaultValue?: number;
}) {
  const displayValue = step < 1 ? Math.round(value * 100) / 100 : Math.round(value);
  const clampToRange = (next: number) => Math.min(max, Math.max(min, next));
  const format = (next: number) => (step < 1 ? (Math.round(next * 100) / 100).toString() : Math.round(next).toString());

  return (
    <div className="flex min-w-[96px] items-center gap-2">
      {/*
        Scrubby grip fronting the click-to-type input; begin/commit are no-ops (not
        undo-tracked). The grip shows the label while the input owns the figure,
        so each value appears once and whole labels keep their natural width.
        No `pointerOnly` here — there is no sibling Slider, so this grip is the only
        keyboard route across the value's full range.
      */}
      <ScrubValue
        begin={noopTransaction}
        className="shrink-0 whitespace-nowrap text-right text-[11px]"
        commit={noopTransaction}
        defaultValue={defaultValue}
        display={label}
        format={format}
        label={ariaLabel}
        max={max}
        min={min}
        preview={(next) => onValue(clampToRange(next))}
        step={step}
        value={value}
      />
      <div className="w-[54px] shrink-0">
        <NumberInput
          aria-label={ariaLabel}
          label=""
          max={max}
          min={min}
          onChange={(event) => {
            const nextValue = event.currentTarget.valueAsNumber;

            if (Number.isFinite(nextValue)) {
              onValue(clampToRange(nextValue));
            }
          }}
          step={step}
          tooltip={tooltip}
          value={displayValue}
        />
      </div>
    </div>
  );
}
