import { createContext, forwardRef, memo, Suspense, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type FocusEvent, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react';

import { clsx } from 'clsx';
import { useShallow } from 'zustand/react/shallow';
import { ArrowLeftRight, MoreHorizontal, Pin, RefreshCw, X } from 'lucide-react';
import { ColorsFromPhoto, Harmony, SaveColor } from '@/ui/icons/glyphs/correct';
import { Tints } from '@/ui/icons/glyphs/color';
import { Copy } from '@/ui/icons/glyphs/file';
import { Undo } from '@/ui/icons/glyphs/history';
import { Contrast } from '@/ui/icons/moreIcons';
import { Trash2 } from '@/ui/icons/startupIcons';
import { Pipette } from '@/ui/icons/toolIcons';

import { useCanvasActions, useInlineTextScope } from '@/ui/canvas/CanvasActionsContext';
import { isDesignDocument } from '@/lib/design/designLayerRoles';
import { retryableLazy } from '@/lib/platform/retryableLazy';
import { useEditorStore } from '@/state/editorStore';
import { maskInkColor, maskPaintActive, paintBackgroundColor, paintForegroundColor } from '@/state/slices/workspaceSlice';
import type { PickedColorReadout } from '@/model/EditorValueTypes';
import { clipboardErrorMessage, copyHexColorToClipboard, copyPaletteToClipboard, copyTextToClipboard, readHexColorFromClipboard } from '@/lib/clipboard/clipboardText';
import { PHOTO_PICK_CONTROL } from '@/lib/color/photoColorSource';
import {
  colorContrastCopyText,
  colorContrastCssTokensText,
  colorContrastSummary,
  readableForegroundSuggestionMeta,
  type ColorContrastRating,
} from '@/lib/color/colorContrast';
import { colorContrastReadoutMeta } from '@/lib/color/colorContrastReadout';
import { colorHarmonySwatches } from '@/lib/color/colorHarmony';
import { colorName } from '@/lib/shell/colorName';
import {
  hueControlMeta,
  hueFromUnit,
  hueToUnit,
  saturationValueControlMeta,
  saturationValueFromUnit,
  saturationValueToUnit,
  unitFromOffset,
} from '@/lib/color/colorPickerControls';
import { colorToneSwatches } from '@/lib/color/colorTones';
import { useSavedColorNames } from '@/lib/shell/savedColorNames';
import { clearTriedColor, tryColor, useTriedColor } from '@/lib/shell/triedColor';
import type { ColorSamplerDocumentContext, ColorSamplerReadout, PinnedColorSampler } from '@/lib/color/colorSamplers';
import { inferGridColumns, nextGridIndex } from '@/lib/shell/gridRoving';
import { SHORTCUTS, ariaKeyShortcut } from '@/lib/shell/keymap';
import { RECENT_COLORS_EMPTY, recentColorsActionMeta, recentColorsCountMeta, recentColorSwatchLabel } from '@/lib/recent/recentColorsCopy';
import { SAVED_PALETTE_SAVE_UNCONFIRMED_COPY, savedPaletteCssTokensText } from '@/lib/shell/savedColors';
import {
  generatedPaletteSaveMeta,
  SAVED_PALETTE_EMPTY,
  SAVED_PALETTE_MOVE_COPY,
  SAVED_PALETTE_UNDO_COPY,
  savedPaletteActionMeta,
  savedPaletteCapacityMeta,
  savedPaletteCssTokensMeta,
} from '@/lib/shell/savedPaletteCopy';
import {
  colorChannelInputMeta,
  colorHexInputMeta,
  colorSwatchActionLabel,
  colorSwatchLabel,
  toolbarColorTargetAriaLabel,
  toolbarColorTargetTooltip,
  toolbarResetColorsAriaLabel,
  toolbarResetColorsTooltip,
  toolbarSwapColorsAriaLabel,
  toolbarSwapColorsTooltip,
} from '@/lib/shell/toolbarColorLabels';
import { ConfirmDialog, Dropdown, IconButton, ToggleGroup, Tooltip, TooltipIconButton, type DropdownItem } from '@/ui/primitives';
import { withRememberedDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { clamp01, hsvToRgb, normalizeHexColor, rgbaToHex, type HsvColor } from '@/lib/color/color';
import { isPartialColorText, parseColorText } from '@/lib/color/colorText';
import { countNoun, gridText } from '@/lib/shell/copyFormat';
import { PaletteReviewDialog } from '@/ui/panels/color/PaletteReviewDialog';
import { layersASwatchColors } from '@/state/swatchLayers';
import { carrySwatch, pressSwatchOnLayers, swatchHint, useMarkedInContentField } from '@/ui/panels/color/swatchColoring';
import { SavedColorName } from '@/ui/panels/color/SavedColorName';
import { SampleColorActions } from '@/ui/panels/color/SampleColorActions';
import { CapturedColorComparisonLauncher } from '@/ui/panels/color/CapturedColorComparisonLauncher';
import { PALETTE_REVIEW_COPY, paletteOutcomeMessage, pickerCaptureDescription } from '@/ui/panels/color/paletteReviewCopy';
import type { PaletteMutationOutcome } from '@/ui/panels/color/paletteReviewModel';
import { usePaletteReview } from '@/ui/panels/color/usePaletteReview';
import { ColorChannelField } from '@/ui/panels/color/ColorChannelField';
import { colorEntryValue, effectiveColorEntryHsv } from '@/ui/panels/color/colorEntryModel';
import { colorEntryColor, useColorEntryWorkflow, type ColorSpectrumEntry } from '@/ui/panels/color/useColorEntryWorkflow';
import { ExtractedPaletteLauncher } from '@/ui/panels/color/ExtractedPaletteLauncher';
import { useExtractedPaletteWorkflow } from '@/ui/panels/color/useExtractedPaletteWorkflow';
import { colorPickerCopy } from '@/ui/primitives/ColorPickerPopover';
import { COLOR_SQUARE_CLASS, COLOR_STRIP_CLASS, COLOR_THUMB_CLASS, colorSquareStyle, HUE_TRACK } from '@/ui/primitives/colorField';
import { MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';
import { useBrandKitColors, useColorPick, type ColorPickSource } from '@/ui/primitives/useBrandKitColors';
import { useDocumentColors } from '@/ui/primitives/useDocumentColors';
import { ColorPanelMore } from '@/ui/panels/color/ColorPanelMore';
import { COLOR_PANEL_MORE_COPY, colorPanelMoreSummary } from '@/ui/panels/color/colorPanelMoreCopy';
import { loadColorPanelMoreOpen, saveColorPanelMoreOpen } from '@/ui/panels/color/colorPanelMoreState';
import type { ExperienceMode } from '@/lib/shell/experienceMode';
import { EXTRACTED_PALETTE_WORKFLOW_COPY } from '@/ui/panels/color/extractedPaletteCopy';
import { FIELD_FIGURE_CLASS, TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Color Models and Swatches       — Channel contracts, clamping, and base swatches define the panel's editing vocabulary.
//   2. Color Panel Closure             — Targets, clipboard actions, RGB/HSV state, palettes, and primary JSX share store state.
//   3. Saved Picks                     — Source labels, sampled channels, and pinned rows share one sampling presentation.
//   4. RGB and HSV Input Controls      — Channel fields and the spectrum control edit one synchronized color model.
//   5. Contrast Analysis               — Rating and readable-pair actions remain coupled to the active foreground/background pair.
//   6. Palette Collections             — Base, recent, and saved grids share keyboard and swatch behavior.
//   7. Harmony and Tone Suggestions    — Generated relationships stay beside the palette controls that consume them.
//   8. Swatch and Target Primitives    — Reusable color buttons preserve the panel's local selection and focus semantics.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Color Models and Swatches ──────────────────────────────────────────────

type ColorTarget = 'foreground' | 'background';

/** While a mask is the edit target the panel shows the black and white pair painting uses. */
export const COLOR_PANEL_MASK_NOTE = 'Painting a mask: colors become shades of gray.';

/** Sections share the panel's own surface and one left edge; space divides them, not boxes. */
const SECTION_CLASS = 'pt-1';

const COLOR_SWATCHES = [
  '#000000',
  '#404040',
  '#808080',
  '#bfbfbf',
  '#ffffff',
  '#ef4444',
  '#f97316',
  '#facc15',
  '#22c55e',
  '#14b8a6',
  '#3b82f6',
  '#6366f1',
  '#a855f7',
  '#ec4899',
  '#92400e',
  '#1e3a8a',
];

// When the body under the header is shorter than `COMPACT_BODY_PX` the full-size field fills it and
// pushes the hue strip out of sight. A compact panel sizes the field so the field and the hue both show whole, with
// the colour chips beside them; the rest of the panel scrolls below.
const COMPACT_BODY_PX = 180;
// The hue's 24 px hit box, its 6 px gap above, the 4 px top padding and a 6 px peek of the row below.
const COMPACT_FIELD_ALLOWANCE_PX = 40;
const COMPACT_FIELD_MIN_PX = 32;

function useCompactFieldHeight(root: HTMLElement | null, enabled: boolean): number | null {
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const body = enabled ? root?.closest<HTMLElement>('[data-pro-dock-scroll]') : null;
    if (!body || typeof ResizeObserver === 'undefined') { setHeight(null); return; }
    // The dock sizes this body from its flex share, not from what is inside, so measuring it cannot loop.
    const measure = () => {
      const available = body.clientHeight;
      setHeight(available > 0 && available < COMPACT_BODY_PX ? Math.max(COMPACT_FIELD_MIN_PX, available - COMPACT_FIELD_ALLOWANCE_PX) : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [enabled, root]);
  return height;
}

// ── 2. Color Panel Closure ────────────────────────────────────────────────────

const DesignColorSection = retryableLazy(async () => ({ default: (await import('@/ui/designs/DesignColorStrip')).DesignColorSection }));

function ColorPanelBody() {
  const actions = useCanvasActions();
  const paletteReview = usePaletteReview();
  const extractedPalette = useExtractedPaletteWorkflow();
  const [activeColorTarget, setActiveColorTarget] = useState<ColorTarget>('foreground');
  const [clearSavedColorsOpen, setClearSavedColorsOpen] = useState(false);
  const [clearPinnedReadoutsOpen, setClearPinnedReadoutsOpen] = useState(false);
  const [hexDraft, setHexDraft] = useState('');
  // Set only by Enter on an unfinished draft; cleared on next keystroke or blur so partial typing never flashes red.
  const [hexTried, setHexTried] = useState(false);
  const suppressNextColorBlur = useRef(false);
  // Async Pick/Paste belongs to its starting target and yields to newer color or draft input.
  const selectedColorTargetRef = useRef<ColorTarget>('foreground');
  const colorInputIntentRef = useRef(0);
  const colorEntry = useColorEntryWorkflow(colorInputIntentRef, selectedColorTargetRef);
  const colorEntryController = colorEntry.controller;
  const foregroundColor = useEditorStore(paintForegroundColor);
  const backgroundColor = useEditorStore(paintBackgroundColor);
  const maskPainting = useEditorStore(maskPaintActive);
  const hasDocument = useEditorStore((state) => state.document !== null);
  const isDesign = useEditorStore((state) => isDesignDocument(state.document));
  const documentRevision = useEditorStore((state) => state.document && state.document.id + ':' + state.document.revision.toString());
  const layerThumbnails = useEditorStore((state) => state.layerThumbnails);
  const documentColors = useDocumentColors(16, useMemo(() => [documentRevision, layerThumbnails], [documentRevision, layerThumbnails]));
  const recentColors = useEditorStore((state) => state.recentColors);
  const savedColors = useEditorStore((state) => state.savedColors);
  const savedPaletteUndo = useEditorStore((state) => state.savedPaletteUndo);
  const lastPickedColor = useEditorStore((state) => state.lastPickedColor);
  const lastPickedColorContext = useEditorStore((state) => state.lastPickedColorContext);
  const pinnedColorSamplers = useEditorStore((state) => state.pinnedColorSamplers);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);
  const clearRecentColors = useEditorStore((state) => state.clearRecentColors);
  const pinLastPickedColor = useEditorStore((state) => state.pinLastPickedColor);
  const renamePinnedColorSampler = useEditorStore((state) => state.renamePinnedColorSampler);
  const deletePinnedColorSampler = useEditorStore((state) => state.deletePinnedColorSampler);
  const clearPinnedColorSamplers = useEditorStore((state) => state.clearPinnedColorSamplers);
  const refreshPinnedColorSampler = useEditorStore((state) => state.refreshPinnedColorSampler);
  const brandColors = useBrandKitColors();
  const swapColors = useEditorStore((state) => state.swapColors);
  const experienceMode: ExperienceMode = useEditorStore((state) => state.experienceMode);
  const essentials = experienceMode === 'essentials';
  const [panelRoot, setPanelRoot] = useState<HTMLDivElement | null>(null);
  const compactFieldHeight = useCompactFieldHeight(panelRoot, !essentials);
  const [moreOpen, setMoreOpen] = useState(loadColorPanelMoreOpen);
  const resetColors = useEditorStore((state) => state.resetColors);
  const activeColor = activeColorTarget === 'foreground' ? foregroundColor : backgroundColor;
  const setActiveColor = activeColorTarget === 'foreground' ? setForegroundColor : setBackgroundColor;
  const swatchLayers = useEditorStore(useShallow(layersASwatchColors));
  const markedInField = useMarkedInContentField(swatchLayers);
  const wordsMarked = Boolean(useInlineTextScope()?.range) || markedInField;
  const swatchUse = useMemo<SwatchUse>(() => ({
    drag: (color) => carrySwatch(color, actions), hint: swatchHint(swatchLayers, activeColorTarget, wordsMarked),
  }), [actions, activeColorTarget, swatchLayers, wordsMarked]);
  // A swatch also colors the selected text and shapes; the color field, the sliders and the hex stay the paint's own.
  const pressSwatch = (color: string) => {
    if (activeColorTarget === 'foreground') pressSwatchOnLayers(color, actions);
    setActiveColor(color);
  };
  const parsedHexDraft = parseColorText(hexDraft);
  const hexInvalid = hexDraft.trim().length > 0 && parsedHexDraft === null && (hexTried || !isPartialColorText(hexDraft));
  const hsv = effectiveColorEntryHsv(activeColor, colorEntry.hints[activeColorTarget]);
  const hexInputMeta = colorHexInputMeta(activeColorTarget, activeColor);
  const hexErrorId = 'color-panel-active-hex-error';
  const contrast = useMemo(() => colorContrastSummary(foregroundColor, backgroundColor), [backgroundColor, foregroundColor]);
  const readableForegroundSuggestion = useMemo(() => readableForegroundSuggestionMeta(backgroundColor), [backgroundColor]);
  const moreSummary = colorPanelMoreSummary({
    lastPickHex: lastPickedColor?.hex ?? null,
    pinnedCount: pinnedColorSamplers.length,
    savedCount: savedColors.length,
  });
  const changeMoreOpen = (open: boolean) => {
    setMoreOpen(open);
    saveColorPanelMoreOpen(open);
  };

  useLayoutEffect(() => {
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      colorEntryController.observe(next, previous);
      if (next.foregroundColor !== previous.foregroundColor || next.backgroundColor !== previous.backgroundColor) {
        colorInputIntentRef.current += 1;
      }
    });

    return () => {
      colorInputIntentRef.current += 1;
      unsubscribe();
    };
  }, [colorEntryController]);

  useEffect(() => {
    setHexDraft(activeColor);
    setHexTried(false);
  }, [activeColor, activeColorTarget]);

  // A new color, another target or a closing panel ends a try; the swatch it began on may be gone without a leave event.
  useLayoutEffect(() => clearTriedColor, [activeColor, activeColorTarget, maskPainting]);
  const trySwatchAt = (node: EventTarget) => {
    const color = node instanceof Element ? node.closest<HTMLElement>('[data-try-color]')?.dataset.tryColor : undefined;
    if (!color) { clearTriedColor(); return; }
    tryColor(activeColorTarget, maskPainting ? maskInkColor(color) ?? color : color);
  };

  const selectColorTarget = (target: ColorTarget) => {
    if (selectedColorTargetRef.current !== target) {
      colorEntryController.selectTarget();
      selectedColorTargetRef.current = target;
      colorInputIntentRef.current += 1;
    }
    setActiveColorTarget(target);
  };
  const isCurrentColorInput = (target: ColorTarget, intent: number) => (
    selectedColorTargetRef.current === target && colorInputIntentRef.current === intent
  );

  const commitHexDraft = (onInvalid: 'flag' | 'revert') => {
    if (suppressNextColorBlur.current) {
      suppressNextColorBlur.current = false;
      return true;
    }
    if (parsedHexDraft) {
      if (!colorEntryController.replaceColor(activeColorTarget, parsedHexDraft)) return false;
      setHexDraft(colorEntryColor(useEditorStore.getState(), activeColorTarget));
      setHexTried(false);
      suppressNextColorBlur.current = true;
      return true;
    }

    if (hexDraft.trim().length > 0) {
      if (onInvalid === 'flag') {
        setHexTried(true);
        return false;
      }
      setHexDraft(activeColor);
      setHexTried(false);
      return true;
    }

    setHexDraft(activeColor);
    setHexTried(false);
    return true;
  };

  const eyedropper = useColorPick();
  const hexHintId = 'color-panel-active-hex-hint';
  const pickHexLabel = colorPickerCopy.eyedropper[eyedropper.source ?? 'photo'];

  const pickActiveColor = async (from: ColorPickSource) => {
    const target = selectedColorTargetRef.current;
    const intent = ++colorInputIntentRef.current;
    try {
      const picked = await eyedropper.run(from, activeColor);

      if (!picked || !isCurrentColorInput(target, intent)) {
        return;
      }

      const hex = normalizeHexColor(picked);

      if (hex) {
        if (!colorEntryController.replaceColor(target, hex)) return;
        const shown = colorEntryColor(useEditorStore.getState(), target);
        setHexDraft(shown);
      }
    } catch {
      if (isCurrentColorInput(target, intent)) {
        actions?.showToast('Could not pick a screen color.', 'error');
      }
    }
  };

  const updateHexDraft = (value: string) => {
    colorEntryController.interrupt();
    colorInputIntentRef.current += 1;
    suppressNextColorBlur.current = false;
    setHexDraft(value);
    setHexTried(false);
  };

  const copyActiveHex = async () => {
    try {
      const copied = await copyHexColorToClipboard(activeColor);
      actions?.showToast('Copied ' + copied, 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, 'Could not copy HEX color.'), 'error');
    }
  };

  const copyContrastSummary = async () => {
    try {
      await copyTextToClipboard(colorContrastCopyText(foregroundColor, backgroundColor, contrast.ratioText, contrast.rating));
      actions?.showToast('Copied contrast summary', 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, 'Could not copy contrast summary.'), 'error');
    }
  };

  const copyContrastCssTokens = async () => {
    try {
      await copyTextToClipboard(colorContrastCssTokensText(foregroundColor, backgroundColor, contrast.ratioText, contrast.rating));
      actions?.showToast('Copied color CSS tokens', 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, 'Could not copy color CSS tokens.'), 'error');
    }
  };

  const saveContrastPair = () => {
    paletteReview.controller.begin('contrast', [foregroundColor, backgroundColor]);
  };

  const pasteActiveHex = async () => {
    const target = selectedColorTargetRef.current;
    const intent = ++colorInputIntentRef.current;
    try {
      const pasted = await readHexColorFromClipboard();
      if (!isCurrentColorInput(target, intent)) {
        return;
      }
      if (!colorEntryController.replaceColor(target, pasted)) return;
      const shown = colorEntryColor(useEditorStore.getState(), target);
      setHexDraft(shown);
    } catch (error) {
      if (isCurrentColorInput(target, intent)) {
        actions?.showToast(clipboardErrorMessage(error, 'Could not paste HEX color.'), 'error');
      }
    }
  };

  const copySavedPalette = async () => {
    try {
      const count = await copyPaletteToClipboard(savedColors);
      actions?.showToast('Copied ' + count.toString() + ' saved ' + (count === 1 ? 'color' : 'colors'), 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, 'Could not copy saved palette.'), 'error');
    }
  };

  const copySavedPaletteCssTokens = async () => {
    try {
      await copyTextToClipboard(savedPaletteCssTokensText(savedColors));
      actions?.showToast('Copied saved palette CSS tokens', 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, 'Could not copy saved palette CSS tokens.'), 'error');
    }
  };

  const pasteSavedPalette = () => paletteReview.controller.paste();

  const saveActiveColor = () => {
    const outcome = paletteReview.controller.mutate('add', activeColor);
    if (outcome.status === 'unconfirmed') {
      try { actions?.showToast(SAVED_PALETTE_SAVE_UNCONFIRMED_COPY, 'error'); }
      catch { paletteReview.controller.notificationFailed(); }
    } else if (outcome.receipt?.evicted.length) notifyPaletteOutcome(outcome);
  };

  const clearSavedPalette = () => {
    const outcome = paletteReview.controller.mutate('clear');
    notifyPaletteOutcome(outcome);
    if (outcome.status === 'unconfirmed') throw new Error(PALETTE_REVIEW_COPY.unconfirmed);
  };

  const saveGeneratedPalette = (kind: RelatedColorKind, colors: readonly string[]) => {
    paletteReview.controller.begin(RELATED_COLORS[kind].save, colors);
  };

  const copyGeneratedPalette = async (label: string, colors: readonly string[]) => {
    try {
      const count = await copyPaletteToClipboard(colors);
      actions?.showToast('Copied ' + count.toString() + ' ' + label + ' ' + (count === 1 ? 'color' : 'colors'), 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, 'Could not copy generated palette.'), 'error');
    }
  };

  const copyGeneratedPaletteCssTokens = async (label: string, colors: readonly string[]) => {
    try {
      await copyTextToClipboard(savedPaletteCssTokensText(colors));
      actions?.showToast('Copied ' + label + ' CSS tokens', 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, 'Could not copy generated palette CSS tokens.'), 'error');
    }
  };

  const copyRecentPalette = async () => {
    try {
      const count = await copyPaletteToClipboard(recentColors);
      actions?.showToast('Copied ' + count.toString() + ' recent ' + (count === 1 ? 'color' : 'colors'), 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, 'Could not copy recent colors.'), 'error');
    }
  };

  const copyRecentPaletteCssTokens = async () => {
    try {
      await copyTextToClipboard(savedPaletteCssTokensText(recentColors));
      actions?.showToast('Copied recent color CSS tokens', 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, 'Could not copy recent color CSS tokens.'), 'error');
    }
  };

  const saveRecentPalette = () => {
    paletteReview.controller.begin('recent', recentColors);
  };

  const notifyPaletteOutcome = (outcome: PaletteMutationOutcome) => {
    try { actions?.showToast(paletteOutcomeMessage(outcome), outcome.status === 'unconfirmed' ? 'error' : 'success'); }
    catch { paletteReview.controller.notificationFailed(); }
  };
  const removeSavedColor = (color: string) => {
    const outcome = paletteReview.controller.mutate('remove', color);
    notifyPaletteOutcome(outcome);
    return { evicted: useEditorStore.getState().savedColors.includes(color) ? [] : [color] };
  };
  const moveSavedColor = (color: string, index: number) => {
    const outcome = paletteReview.controller.move(color, index);
    if (outcome.status === 'unconfirmed') notifyPaletteOutcome(outcome);
    return outcome.status === 'changed';
  };
  const sortSavedPalette = () => notifyPaletteOutcome(paletteReview.controller.mutate('sort'));
  const undoSavedPalette = () => {
    const outcome = paletteReview.controller.mutate('undo');
    notifyPaletteOutcome(outcome);
    return outcome.status === 'changed';
  };
  const reviewSampleColor = (hex: string, context: string) => paletteReview.controller.begin('sample', [hex], context);

  const clearRecentPalette = () => {
    const count = recentColors.length;
    clearRecentColors();
    actions?.showToast('Cleared ' + count.toString() + ' recent ' + (count === 1 ? 'color' : 'colors'), 'success');
  };

  const pinLastPickerReadout = () => {
    pinLastPickedColor();
  };

  const refreshPinnedReadout = (id: string) => {
    refreshPinnedColorSampler(id);
  };

  const deletePinnedReadout = (id: string) => {
    deletePinnedColorSampler(id);
    actions?.showToast('Removed saved pick', 'success');
  };

  const clearPinnedReadouts = () => {
    const count = pinnedColorSamplers.length;
    clearPinnedColorSamplers();
    actions?.showToast('Cleared ' + countNoun(count, 'saved pick'), 'success');
  };

  // Pro shows every section in reading order. Essentials keeps the field, targets, HEX, and
  // swatches in view and puts the rest behind one remembered disclosure; the status lines that
  // report a refused entry or a palette outcome stay outside it.
  const entryRowsClass = 'space-y-1';
  const channelFields = (
    <div className={entryRowsClass}>
      <div className="grid grid-cols-3 gap-2">
        {(['r', 'g', 'b'] as const).map(channel => <ColorChannelField
          {...colorChannelInputMeta(activeColorTarget, channel)}
          channel={channel}
          controller={colorEntryController}
          key={channel}
          snapshot={colorEntry.snapshot}
          target={activeColorTarget}
          value={colorEntryValue(activeColor, hsv, channel)}
        />)}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {(['h', 's', 'v'] as const).map(channel => <ColorChannelField
          {...colorChannelInputMeta(activeColorTarget, channel)}
          channel={channel}
          controller={colorEntryController}
          key={channel}
          snapshot={colorEntry.snapshot}
          target={activeColorTarget}
          value={colorEntryValue(activeColor, hsv, channel)}
        />)}
      </div>
    </div>
  );
  const entryStatus = (
    <>
    {maskPainting && <p className="text-[11px] leading-4 text-secondary" data-color-panel-mask-note="">{COLOR_PANEL_MASK_NOTE}</p>}
    <p aria-live="polite" aria-atomic="true" className={colorEntry.snapshot.message ? 'text-[11px] leading-4 text-primary' : 'sr-only'}
      id="color-panel-entry-status" role="status">{colorEntry.snapshot.message}</p>
    </>
  );
  const capturedColorSections = (
    <>
      <ContrastReadout
        backgroundColor={backgroundColor}
        foregroundColor={foregroundColor}
        onCopyContrast={() => void copyContrastSummary()}
        onCopyCssTokens={() => void copyContrastCssTokens()}
        onSavePair={saveContrastPair}
        onSetReadableForeground={setForegroundColor}
        rating={contrast.rating}
        ratioText={contrast.ratioText}
        readableForegroundSuggestion={readableForegroundSuggestion}
      />

      <PinnedColorReadouts
        lastPickedColor={lastPickedColor}
        lastPickedColorContext={lastPickedColorContext}
        onClear={() => setClearPinnedReadoutsOpen(true)}
        onDelete={deletePinnedReadout}
        onPin={pinLastPickerReadout}
        onRefresh={refreshPinnedReadout}
        onRename={renamePinnedColorSampler}
        onReviewSample={reviewSampleColor}
        records={pinnedColorSamplers}
      />
    </>
  );
  const recentGrid = (
    <RecentColorGrid
      activeColor={activeColor}
      colors={recentColors}
      onClear={() => clearRecentPalette()}
      onCopy={() => void copyRecentPalette()}
      onCopyCssTokens={() => void copyRecentPaletteCssTokens()}
      onSaveAll={saveRecentPalette}
      onSelect={pressSwatch}
      target={activeColorTarget}
    />
  );
  const swatchGrid = (
    <SwatchUseContext.Provider value={swatchUse}>
      {isDesign ? <Suspense fallback={null}><DesignColorSection /></Suspense> : null}
      {documentColors.length > 0 ? (
        <ColorSwatchGrid
          activeColor={activeColor}
          colors={documentColors}
          label={colorPickerCopy.document}
          onSelect={pressSwatch}
          sourceLabel={() => 'photo color'}
          target={activeColorTarget}
        />
      ) : null}
      {recentGrid}
      <ColorSwatchGrid
        activeColor={activeColor}
        colors={COLOR_SWATCHES}
        label="Swatches"
        onSelect={pressSwatch}
        target={activeColorTarget}
      />
      {brandColors.length > 0 ? (
        <ColorSwatchGrid
          activeColor={activeColor}
          colors={brandColors.map((color) => color.hex)}
          label={colorPickerCopy.brandKits}
          onSelect={pressSwatch}
          sourceLabel={(color) => (brandColors.find((entry) => entry.hex === color)?.kit ?? '') + ' color'}
          target={activeColorTarget}
        />
      ) : null}
    </SwatchUseContext.Provider>
  );
  const paletteOutcome = (
    <p aria-live="polite" aria-atomic="true"
      className="text-[11px] leading-5 text-secondary">
      {paletteReview.snapshot.outcome ? paletteOutcomeMessage(paletteReview.snapshot.outcome) : null}
      {paletteReview.snapshot.notificationFailed ? ' ' + PALETTE_REVIEW_COPY.notificationFailed : null}
    </p>
  );
  const paletteSections = (
    <SwatchUseContext.Provider value={swatchUse}>
      <SavedColorGrid
        activeColor={activeColor}
        canExtract={hasDocument && extractedPalette.available}
        colors={savedColors}
        onAdd={saveActiveColor}
        onClear={() => setClearSavedColorsOpen(true)}
        onCopy={() => void copySavedPalette()}
        onCopyCssTokens={() => void copySavedPaletteCssTokens()}
        onDelete={removeSavedColor}
        onExtract={extractedPalette.controller.open}
        onMove={moveSavedColor}
        onNameUnsaved={() => actions?.showToast('This browser did not store the name. It lasts until the tab closes.', 'error')}
        onPaste={() => void pasteSavedPalette()}
        onSelect={pressSwatch}
        onSort={sortSavedPalette}
        onUndo={undoSavedPalette}
        target={activeColorTarget}
        undoAvailable={savedPaletteUndo !== null}
      />

      <RelatedColorGrid
        activeColor={activeColor}
        onCopyAll={(kind, colors) => void copyGeneratedPalette(kind, colors)}
        onCopyCssTokens={(kind, colors) => void copyGeneratedPaletteCssTokens(kind, colors)}
        onSaveAll={saveGeneratedPalette}
        onSelect={pressSwatch}
        target={activeColorTarget}
      />
    </SwatchUseContext.Provider>
  );

  const targetChips = <ColorTargetChips active={activeColorTarget} backgroundColor={backgroundColor} foregroundColor={foregroundColor} onSelect={selectColorTarget} />;
  return (
    <div
      className={essentials ? 'space-y-3 p-3' : 'space-y-2 px-3 pb-3 pt-1'}
      onBlur={clearTriedColor}
      onDragStart={clearTriedColor}
      onFocus={(event: FocusEvent) => { if (event.target.matches(':focus-visible')) trySwatchAt(event.target); }}
      onPointerLeave={clearTriedColor}
      onPointerOver={(event) => { if (event.pointerType !== 'touch') trySwatchAt(event.target); }}
      ref={setPanelRoot}
    >
      <div className={compactFieldHeight === null ? 'grid grid-cols-1' : 'flex items-start gap-2.5'}>
        {compactFieldHeight === null ? null : targetChips}
        <div className="min-w-0 flex-1">
          <ColorSpectrumControl
            fieldHeight={compactFieldHeight}
            hsv={hsv}
            onBegin={colorEntryController.beginSpectrum}
            onCancel={colorEntryController.cancelSpectrum}
            onChange={colorEntryController.changeSpectrum}
            onCommit={colorEntryController.commitSpectrum}
            target={activeColorTarget}
          />
        </div>
      </div>

      <div className="flex items-center gap-2.5">
        {compactFieldHeight === null ? targetChips : null}
        <div className="grid min-w-0 flex-1 gap-1">
          <div className="flex h-6 items-center gap-1">
            <ColorTargetName color={activeColor} target={activeColorTarget} />
            <Tooltip content={toolbarSwapColorsTooltip(SHORTCUTS.swapColors)} letterKeys side="bottom">
              <IconButton
                aria-keyshortcuts={ariaKeyShortcut(SHORTCUTS.swapColors)}
                className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                label={toolbarSwapColorsAriaLabel(SHORTCUTS.swapColors)}
                onClick={() => { colorEntryController.replace(); swapColors(); }}
                size="sm"
              >
                <ArrowLeftRight aria-hidden="true" className="h-3.5 w-3.5" />
              </IconButton>
            </Tooltip>
            <Tooltip content={toolbarResetColorsTooltip(SHORTCUTS.defaultColors)} letterKeys side="bottom">
              <IconButton
                aria-keyshortcuts={ariaKeyShortcut(SHORTCUTS.defaultColors)}
                className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                label={toolbarResetColorsAriaLabel(SHORTCUTS.defaultColors)}
                onClick={() => { colorEntryController.replace(); resetColors(); }}
                size="sm"
              >
                <Contrast aria-hidden="true" className="h-3.5 w-3.5" />
              </IconButton>
            </Tooltip>
          </div>
          <div className="flex items-center gap-1">
            <input
              aria-describedby={hexInvalid ? hexHintId + ' ' + hexErrorId : hexHintId}
              aria-invalid={hexInvalid || undefined}
              aria-label={hexInputMeta.ariaLabel}
              // The invalid state rides the edge (3:1 floor), never the typed value, whose red would miss the 4.5:1 text
              // floor. `aria-invalid` and the error line below carry it without colour.
              className={TEXT_FIELD_CLASS.panel + FIELD_FIGURE_CLASS + ' uppercase !text-left'}
              id="color-panel-active-hex"
              onBlur={() => commitHexDraft('revert')}
              onChange={(event) => updateHexDraft(event.currentTarget.value)}
              onFocus={() => { suppressNextColorBlur.current = false; }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  if (commitHexDraft('flag')) {
                    event.currentTarget.blur();
                  } else {
                    event.preventDefault();
                  }
                }

                if (event.key === 'Escape') {
                  colorInputIntentRef.current += 1;
                  setHexDraft(activeColor);
                  setHexTried(false);
                  suppressNextColorBlur.current = true;
                  event.preventDefault();
                }
              }}
              onPaste={(event) => {
                const parsed = parseColorText(event.clipboardData.getData('text'));
                if (!parsed) return;
                event.preventDefault();
                colorEntryController.interrupt();
                colorInputIntentRef.current += 1;
                if (colorEntryController.replaceColor(activeColorTarget, parsed)) {
                  setHexDraft(colorEntryColor(useEditorStore.getState(), activeColorTarget));
                  setHexTried(false);
                  suppressNextColorBlur.current = true;
                }
              }}
              spellCheck={false}
              value={hexDraft}
            />
            {eyedropper.source ? (
              <Tooltip content={pickHexLabel} side="bottom">
                <IconButton {...{ [PHOTO_PICK_CONTROL]: '' }} active={eyedropper.active} label={pickHexLabel} onClick={() => void pickActiveColor(eyedropper.source ?? 'screen')} size="sm">
                  <Pipette aria-hidden="true" className="h-3.5 w-3.5" />
                </IconButton>
              </Tooltip>
            ) : null}
            <TooltipIconButton label="Copy hex" onClick={() => void copyActiveHex()} side="bottom" size="sm" tooltip="Copy hex">
              <Copy aria-hidden="true" className="h-4 w-4" />
            </TooltipIconButton>
            <ColorSetMenu
              items={[
                { label: 'Paste Color', onSelect: () => void pasteActiveHex() },
                ...(eyedropper.screenToo ? [{ label: 'Pick from Screen', onSelect: () => void pickActiveColor('screen') }] : []),
              ]}
              label="More ways to set this color"
            />
          </div>
        </div>
        <span className="sr-only" id={hexHintId}>{hexInputMeta.tooltip}</span>
      </div>
      {hexInvalid ? <p className="text-[11px] leading-4 text-primary" id={hexErrorId}>{hexInputMeta.error}</p> : null}
      {essentials ? (
        <>
          {entryStatus}
          {swatchGrid}
          {paletteOutcome}
          <ColorPanelMore onOpenChange={changeMoreOpen} open={moreOpen} summary={moreSummary}>
            {channelFields}
            {capturedColorSections}
            {paletteSections}
          </ColorPanelMore>
        </>
      ) : (
        <>
          {channelFields}
          {entryStatus}
          {swatchGrid}
          {paletteOutcome}
          {paletteSections}
          {capturedColorSections}
        </>
      )}

      <ConfirmDialog
        body={
          savedColors.length === 1
            ? 'Remove the saved palette color? This does not change the current foreground or background color.'
            : 'Remove all ' + savedColors.length.toString() + ' saved palette colors? This does not change the current foreground or background colors.'
        }
        confirmLabel="Clear Palette"
        facts={[
          { label: savedColors.length === 1 ? '1 saved color removed' : savedColors.length.toString() + ' saved colors removed', tone: 'danger' },
          { label: 'Foreground and background colors stay', tone: 'success' },
        ]}
        icon={Trash2}
        subtitle="Removes your saved colors only"
        failureMessage={PALETTE_REVIEW_COPY.unconfirmed}
        onConfirm={clearSavedPalette}
        onOpenChange={setClearSavedColorsOpen}
        open={clearSavedColorsOpen}
        title="Clear Saved Palette"
      />
      <ConfirmDialog
        body={
          pinnedColorSamplers.length === 1
            ? 'Remove the saved pick? This does not change the canvas or current colors.'
            : 'Remove all ' + pinnedColorSamplers.length.toString() + ' saved picks? This does not change the canvas or current colors.'
        }
        confirmLabel="Clear Saved Picks"
        facts={[
          { label: pinnedColorSamplers.length === 1 ? '1 saved pick removed' : pinnedColorSamplers.length.toString() + ' saved picks removed', tone: 'danger' },
          { label: 'Canvas and current colors stay', tone: 'success' },
        ]}
        icon={Trash2}
        subtitle="Removes your saved picks only"
        onConfirm={clearPinnedReadouts}
        onOpenChange={setClearPinnedReadoutsOpen}
        open={clearPinnedReadoutsOpen}
        title="Clear Saved Picks"
      />
      <PaletteReviewDialog controller={paletteReview.controller} snapshot={paletteReview.snapshot}
        hasCanvasActions={actions !== null} onOutcome={notifyPaletteOutcome} />
      <ExtractedPaletteLauncher onOutcome={notifyPaletteOutcome} workflow={extractedPalette} />
    </div>
  );
}

// Memo is safe here for one reason only: every call site renders `<ColorPanel />` with
// ZERO props (PanelDock's Pro dock, and the Essentials focus dock's panel switch), so the
// shallow prop compare can never fail and a re-render can only come from this component's
// own subscriptions, local state, or the CanvasActions context — none of which memo
// intercepts. Do not copy this onto a panel that receives inline arrow-function props:
// there the compare fails on every parent render and memo is pure overhead.
export const ColorPanel = memo(ColorPanelBody);

// ── 3. Saved Picks ────────────────────────────────────────────────────────────

function pickerSampleSizeLabel(sampleSize: PickedColorReadout['sampleSize']): string {
  return sampleSize === 1 ? 'Point sample' : gridText(sampleSize) + ' average';
}

/** Where a pick was read, in one line: what was sampled, how widely, and in which image. */
function pickSourceLine(sample: ColorSamplerReadout, captured: ColorSamplerDocumentContext | null): string {
  const source = sample.source === 'merged' ? 'Merged image' : captured?.layerName ? 'Layer: ' + captured.layerName : 'Active layer';
  return [source, pickerSampleSizeLabel(sample.sampleSize), captured?.documentName].filter(Boolean).join(' · ');
}

function PinnedColorReadouts({
  lastPickedColor,
  lastPickedColorContext,
  onClear,
  onDelete,
  onPin,
  onRefresh,
  onRename,
  onReviewSample,
  records,
}: {
  lastPickedColor: PickedColorReadout | null;
  lastPickedColorContext: ColorSamplerDocumentContext | null;
  onClear: () => void;
  onDelete: (id: string) => void;
  onPin: () => void;
  onRefresh: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onReviewSample: (hex: string, context: string) => void;
  records: PinnedColorSampler[];
}) {
  const headingId = 'color-panel-pinned-readouts-heading';
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLDivElement>(null);
  // The saved-colour swatches' pattern: a keyboard Delete unmounts the focused button, so remember
  // the neighbour now and move focus to it once the record is gone. Pointer deletes leave focus alone.
  const pendingDeleteFocus = useRef<{
    id: string;
    nextId: string | null;
    previousId: string | null;
    source: HTMLButtonElement;
  } | null>(null);

  useLayoutEffect(() => {
    const pending = pendingDeleteFocus.current;
    pendingDeleteFocus.current = null;
    if (!pending || records.some((record) => record.id === pending.id)) return;

    const ownerDocument = pending.source.ownerDocument;
    const activeElement = ownerDocument.activeElement;
    if (activeElement !== pending.source && activeElement !== ownerDocument.body) return;

    const section = sectionRef.current;
    const deleteButtonFor = (id: string | null) => id === null
      ? null
      : Array.from(section?.querySelectorAll<HTMLButtonElement>('button[data-saved-pick-delete]') ?? [])
        .find((button) => button.dataset.savedPickDelete === id) ?? null;
    const target = deleteButtonFor(pending.nextId)
      ?? deleteButtonFor(pending.previousId)
      ?? section?.querySelector<HTMLButtonElement>('button[data-saved-pick-save]')
      ?? headingRef.current;
    target?.focus();
  }, [records]);

  const deleteRecord = (id: string, source: HTMLButtonElement) => {
    const index = records.findIndex((record) => record.id === id);
    pendingDeleteFocus.current = source.ownerDocument.activeElement === source
      ? { id, nextId: records[index + 1]?.id ?? null, previousId: records[index - 1]?.id ?? null, source }
      : null;
    onDelete(id);
  };

  return (
    <section aria-labelledby={headingId} className={SECTION_CLASS} ref={sectionRef}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS + ' outline-none'} id={headingId} ref={headingRef} tabIndex={-1}>Saved picks</div>
          {/* The StatusBar pattern: a bare span is role=generic, where ARIA 1.2
              prohibits naming, so the count sentence was dropped. Hide the
              abbreviated readout and put the sentence beside it as content. */}
          <span className="numeric text-[11px] text-muted">
            <span aria-hidden="true">{records.length}</span>
            <span className="sr-only">
              {countNoun(records.length, 'saved pick')}
            </span>
          </span>
        </div>
        <div className="flex items-center gap-1">
          <TooltipIconButton
            data-saved-pick-save=""
            disabled={!lastPickedColor}
            label="Save the last pick"
            onClick={onPin}
            side="bottom"
            size="sm"
            tooltip={lastPickedColor ? 'Save the last pick' : 'Use the Color Picker on the canvas before saving a pick'}
          >
            <Pin aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          {records.length > 0 ? (
            <ColorSetMenu
              items={[{ label: 'Clear Saved Picks\u2026', opensDialog: true, tone: 'danger', onSelect: withRememberedDialogOpener(onClear) }]}
              label="More saved pick actions"
            />
          ) : null}
        </div>
      </div>

      {!lastPickedColor && records.length === 0 ? (
        <p className="mt-1 text-[11px] leading-4 text-muted">{COLOR_PANEL_MORE_COPY.pinnedEmpty}</p>
      ) : <>
        <p className="mt-1 text-[11px] leading-4 text-muted">
          {COLOR_PANEL_MORE_COPY.pinnedSnapshotNote}
        </p>

        {lastPickedColor ? (
          <div className="mt-2 rounded bg-panel p-2">
            <div className="flex items-center gap-2">
              {/* Decorative: the hex this swatch shows is the visible readout beside it,
                  and a bare span is role=generic, where ARIA 1.2 prohibits naming. */}
              <span
                aria-hidden="true"
                className="h-6 w-6 shrink-0 rounded shadow-[inset_0_0_0_1px_var(--control-edge)]"
                style={{ backgroundColor: lastPickedColor.hex }}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-medium text-primary">Last pick</div>
                <div className="numeric truncate text-[11px] text-secondary">
                  {lastPickedColor.hex.toUpperCase()} · ({lastPickedColor.x}, {lastPickedColor.y})
                </div>
              </div>
            </div>
            <SampleColorActions context={pickerCaptureDescription(lastPickedColor, lastPickedColorContext)} hex={lastPickedColor.hex}
              name={PALETTE_REVIEW_COPY.lastPick} onReview={onReviewSample} source={pickSourceLine(lastPickedColor, lastPickedColorContext)} />
          </div>
        ) : null}
      </>}

      {records.length > 0 ? (
        <ul aria-label="Saved picks" className="mt-2 space-y-1.5">
          {records.map((record) => (
            <PinnedColorReadoutRow
              canRefresh={lastPickedColor !== null}
              key={record.id}
              onDelete={deleteRecord}
              onRefresh={onRefresh}
              onRename={onRename}
              onReviewSample={onReviewSample}
              record={record}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function PinnedColorReadoutRow({
  canRefresh,
  onDelete,
  onRefresh,
  onRename,
  onReviewSample,
  record,
}: {
  canRefresh: boolean;
  onDelete: (id: string, source: HTMLButtonElement) => void;
  onRefresh: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onReviewSample: (hex: string, context: string) => void;
  record: PinnedColorSampler;
}) {
  const [nameDraft, setNameDraft] = useState(record.name);
  const cancellingNameRef = useRef(false);

  useEffect(() => {
    setNameDraft(record.name);
  }, [record.name]);

  const commitName = () => {
    if (cancellingNameRef.current) return;
    const name = nameDraft.trim();

    if (name.length === 0) {
      setNameDraft(record.name);
      return;
    }

    onRename(record.id, name);
  };

  return (
    <li className="rounded bg-panel p-2">
      <div className="flex items-center gap-2">
        {/* Decorative: the hex is the visible readout in this same row. */}
        <span
          aria-hidden="true"
          className="h-6 w-6 shrink-0 rounded shadow-[inset_0_0_0_1px_var(--control-edge)]"
          style={{ backgroundColor: record.hex }}
        />
        <div className="min-w-0 flex-1">
          <input
            aria-label={'Rename saved pick ' + record.name}
            className={TEXT_FIELD_CLASS.panel}
            maxLength={80}
            onBlur={commitName}
            onChange={(event) => setNameDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur();
              } else if (event.key === 'Escape') {
                setNameDraft(record.name);
                cancellingNameRef.current = true;
                try {
                  event.currentTarget.blur();
                } finally {
                  cancellingNameRef.current = false;
                }
              }
            }}
            spellCheck={false}
            value={nameDraft}
          />
          <div className="numeric px-1 text-[11px] text-secondary">
            {record.hex.toUpperCase()} · ({record.x}, {record.y})
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <TooltipIconButton
            disabled={!canRefresh}
            label={'Update ' + record.name + ' from the last pick'}
            onClick={() => onRefresh(record.id)}
            side="bottom"
            size="sm"
            tooltip={canRefresh ? 'Update from the last pick' : 'Use the Color Picker before updating this saved pick'}
          >
            <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <TooltipIconButton
            data-saved-pick-delete={record.id}
            label={'Delete saved pick ' + record.name}
            onClick={(event) => onDelete(record.id, event.currentTarget)}
            side="bottom"
            size="sm"
            tooltip="Delete saved pick"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
        </div>
      </div>
      <SampleColorActions context={pickerCaptureDescription(record, record)} hex={record.hex} name={record.name} onReview={onReviewSample} source={pickSourceLine(record, record)} />
    </li>
  );
}

// ── 4. RGB and HSV Input Controls ─────────────────────────────────────────────

const SPECTRUM_NAVIGATION_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
const SPECTRUM_KEY_RUN_IDLE_MS = 700;

function ColorSpectrumControl({
  fieldHeight,
  hsv,
  onBegin,
  onCancel,
  onChange,
  onCommit,
  target,
}: {
  /** A compact panel's field height in px; `null` keeps the full-size field. */
  fieldHeight: number | null;
  hsv: HsvColor;
  onBegin: (target: ColorTarget, input: HTMLButtonElement) => ColorSpectrumEntry | null;
  onCancel: (entry: ColorSpectrumEntry) => void;
  onChange: (entry: ColorSpectrumEntry, next: HsvColor) => boolean;
  onCommit: (entry: ColorSpectrumEntry) => void;
  target: ColorTarget;
}) {
  const drag = useRef<{ current: HsvColor; pointerId: number; entry: ColorSpectrumEntry } | null>(null);
  // Arrow keys preview on every press and publish one Recent colour per run, like a pointer drag:
  // the run ends on blur, before a pointer starts, or once the keys have been idle for a moment.
  const keyRun = useRef<{ entry: ColorSpectrumEntry; idle: number | null } | null>(null);
  const stopKeyRunTimer = () => {
    const run = keyRun.current;
    if (run?.idle != null) { window.clearTimeout(run.idle); run.idle = null; }
  };
  const finishKeyRun = () => {
    const run = keyRun.current;
    if (!run) return;
    stopKeyRunTimer();
    keyRun.current = null;
    onCommit(run.entry);
  };
  const finishKeyRunRef = useRef(finishKeyRun);
  finishKeyRunRef.current = finishKeyRun;
  useEffect(() => () => {
    const run = keyRun.current;
    if (run?.idle != null) window.clearTimeout(run.idle);
    keyRun.current = null;
  }, []);
  const stepWithKeyboard = (input: HTMLButtonElement, next: HsvColor) => {
    if (keyRun.current && keyRun.current.entry.target !== target) finishKeyRun();
    stopKeyRunTimer();
    const run = keyRun.current;
    if (run && onChange(run.entry, next)) return;
    keyRun.current = null;
    const entry = onBegin(target, input);
    if (!entry) return;
    keyRun.current = { entry, idle: null };
    onChange(entry, next);
  };
  const scheduleKeyRunEnd = (event: KeyboardEvent<HTMLButtonElement>) => {
    const run = keyRun.current;
    if (!run || !SPECTRUM_NAVIGATION_KEYS.has(event.key)) return;
    stopKeyRunTimer();
    run.idle = window.setTimeout(() => finishKeyRunRef.current(), SPECTRUM_KEY_RUN_IDLE_MS);
  };
  const hueColor = rgbaToHex(hsvToRgb(hsv.h, 1, 1));
  const activeColor = rgbaToHex(hsvToRgb(hsv.h, hsv.s, hsv.v));
  const saturationValuePoint = saturationValueToUnit(hsv.s, hsv.v);
  const hueUnit = hueToUnit(hsv.h);
  const saturationPercent = Math.round(hsv.s * 100);
  const valuePercent = Math.round(hsv.v * 100);
  const hue = hueFromUnit(hueToUnit(Math.round(hsv.h)));
  const saturationValueMeta = saturationValueControlMeta(saturationPercent, valuePercent);
  const hueMeta = hueControlMeta(hue);

  const updateSaturationValueFromPointer = (event: PointerEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const next = saturationValueFromUnit(
      unitFromOffset(event.clientX - rect.left, rect.width),
      unitFromOffset(event.clientY - rect.top, rect.height),
    );

    const current = drag.current?.current ?? hsv;
    const nextHsv = { ...current, s: next.s, v: next.v };
    if (drag.current) drag.current.current = nextHsv;
    if (drag.current) onChange(drag.current.entry, nextHsv);
  };

  const updateHueFromPointer = (event: PointerEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const current = drag.current?.current ?? hsv;
    const nextHsv = { ...current, h: hueFromUnit(unitFromOffset(event.clientX - rect.left, rect.width)) };
    if (drag.current) drag.current.current = nextHsv;
    if (drag.current) onChange(drag.current.entry, nextHsv);
  };

  const beginSaturationValueDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    if (drag.current) return;
    finishKeyRun();
    const entry = onBegin(target, event.currentTarget);
    if (!entry) return;
    drag.current = { current: { ...entry.startHsv }, pointerId: event.pointerId, entry };
    try { event.currentTarget.setPointerCapture(event.pointerId); }
    catch { drag.current = null; onCancel(entry); return; }
    updateSaturationValueFromPointer(event);
  };

  const beginHueDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    if (drag.current) return;
    finishKeyRun();
    const entry = onBegin(target, event.currentTarget);
    if (!entry) return;
    drag.current = { current: { ...entry.startHsv }, pointerId: event.pointerId, entry };
    try { event.currentTarget.setPointerCapture(event.pointerId); }
    catch { drag.current = null; onCancel(entry); return; }
    updateHueFromPointer(event);
  };

  const endDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const transaction = drag.current;
    if (!transaction || transaction.pointerId !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    onCommit(transaction.entry);
  };

  const cancelDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const transaction = drag.current;
    if (!transaction || transaction.pointerId !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    onCancel(transaction.entry);
  };

  const updateCapturedSaturationValueDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointerId === event.pointerId && event.currentTarget.hasPointerCapture(event.pointerId)) {
      updateSaturationValueFromPointer(event);
    }
  };

  const updateCapturedHueDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointerId === event.pointerId && event.currentTarget.hasPointerCapture(event.pointerId)) {
      updateHueFromPointer(event);
    }
  };

  const adjustSaturationValueWithKeyboard = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? 0.1 : 0.01;
    let nextSaturation = hsv.s;
    let nextValue = hsv.v;
    let handled = true;

    if (event.key === 'ArrowLeft') {
      nextSaturation -= step;
    } else if (event.key === 'ArrowRight') {
      nextSaturation += step;
    } else if (event.key === 'ArrowDown') {
      nextValue -= step;
    } else if (event.key === 'ArrowUp') {
      nextValue += step;
    } else if (event.key === 'Home') {
      nextSaturation = 0;
    } else if (event.key === 'End') {
      nextSaturation = 1;
    } else {
      handled = false;
    }

    if (!handled) {
      return;
    }

    event.preventDefault();
    stepWithKeyboard(event.currentTarget, { ...hsv, s: clamp01(nextSaturation), v: clamp01(nextValue) });
  };

  const adjustHueWithKeyboard = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? 10 : 1;
    let nextHue = hsv.h;
    let handled = true;

    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      nextHue -= step;
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      nextHue += step;
    } else if (event.key === 'Home') {
      nextHue = 0;
    } else if (event.key === 'End') {
      nextHue = 359;
    } else {
      handled = false;
    }

    if (!handled) {
      return;
    }

    event.preventDefault();
    stepWithKeyboard(event.currentTarget, { ...hsv, h: hueFromUnit(hueToUnit(nextHue)) });
  };

  return (
    <div aria-label="Color spectrum with saturation, value, and hue controls" role="group">
      <Tooltip content={saturationValueMeta.tooltip} side="bottom">
        <button
          aria-label={saturationValueMeta.ariaLabel}
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={saturationPercent}
          aria-valuetext={`Saturation ${saturationPercent}%, brightness ${valuePercent}%`}
className={clsx(COLOR_SQUARE_CLASS, 'h-[clamp(76px,calc(28vh-124px),176px)] [[data-experience-mode=essentials]_&]:h-44')}
          onKeyDown={adjustSaturationValueWithKeyboard}
          onKeyUp={scheduleKeyRunEnd}
          onBlur={finishKeyRun}
          onPointerDown={beginSaturationValueDrag}
          onPointerMove={updateCapturedSaturationValueDrag}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={cancelDrag}
          onPointerUp={endDrag}
          role="slider"
          style={fieldHeight === null ? colorSquareStyle(hueColor) : { ...colorSquareStyle(hueColor), height: fieldHeight }}
          type="button"
        >
          <span
            aria-hidden="true"
            className={COLOR_THUMB_CLASS}
            style={{ backgroundColor: activeColor, left: String(saturationValuePoint.x * 100) + '%', top: String(saturationValuePoint.y * 100) + '%' }}
          />
        </button>
      </Tooltip>
      <Tooltip content={hueMeta.tooltip} side="bottom">
        <button
          aria-label={hueMeta.ariaLabel}
          aria-valuemax={359}
          aria-valuemin={0}
          aria-valuenow={hue}
          aria-valuetext={hue.toString() + ' degrees'}
          // A 24px hit box around a 14px band; the band is what the picker's own strip looks like.
          className="group/field focus-ring relative mt-1.5 flex h-6 w-full cursor-ew-resize items-center touch-none"
          onKeyDown={adjustHueWithKeyboard}
          onKeyUp={scheduleKeyRunEnd}
          onBlur={finishKeyRun}
          onPointerDown={beginHueDrag}
          onPointerMove={updateCapturedHueDrag}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={cancelDrag}
          onPointerUp={endDrag}
          role="slider"
          type="button"
        >
          <span aria-hidden="true" className={clsx(COLOR_STRIP_CLASS, 'pointer-events-none [@media(pointer:coarse)]:h-6')} style={{ background: HUE_TRACK }}>
            <span className={clsx(COLOR_THUMB_CLASS, 'top-1/2')} style={{ backgroundColor: hueColor, left: String(hueUnit * 100) + '%' }} />
          </span>
        </button>
      </Tooltip>
    </div>
  );
}

// ── 5. Contrast Analysis ──────────────────────────────────────────────────────

function contrastRatingClass(rating: ColorContrastRating): string {
  if (rating === 'AAA') {
    return 'border-accent-muted bg-accent-muted text-primary';
  }

  if (rating === 'AA') {
    return 'border-border bg-panel text-primary';
  }

  // A contrast badge that is itself sub-threshold is the worst possible one.
  // `--danger` clears 3:1 as a border and nothing more, so the failing rating
  // is a solid danger frame around primary-text prose (the same treatment the
  // agent surface's refusal verdict uses) rather than a danger-coloured label.
  return 'border-danger bg-panel text-primary';
}

function ContrastReadout({
  backgroundColor,
  foregroundColor,
  onCopyContrast,
  onCopyCssTokens,
  onSavePair,
  onSetReadableForeground,
  rating,
  ratioText,
  readableForegroundSuggestion,
}: {
  backgroundColor: string;
  foregroundColor: string;
  onCopyContrast: () => void;
  onCopyCssTokens: () => void;
  onSavePair: () => void;
  onSetReadableForeground: (color: string) => void;
  rating: ColorContrastRating;
  ratioText: string;
  readableForegroundSuggestion: ReturnType<typeof readableForegroundSuggestionMeta>;
}) {
  const meta = colorContrastReadoutMeta(foregroundColor, backgroundColor, ratioText, rating);

  return (
    // `role="group"` is load-bearing, not decoration: a roleless div is role=generic,
    // where ARIA 1.2 prohibits naming, so the full sentence the manual documents
    // ("Foreground … on background … contrast 4.6:1, AA") was discarded. The group
    // role both restores that name and gives the buttons inside it a named
    // container to be entered from.
    // The readout and three 28px actions share one line at the default dock width; `flex-wrap` lets
    // the actions drop to a second line in a narrower dock instead of covering the chips.
    <div aria-label={meta.ariaLabel} className="flex min-h-8 flex-wrap items-center justify-between gap-y-1 text-[11px]" role="group">
      <Tooltip content={meta.tooltip} side="bottom">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-muted">Contrast</span>
          <span aria-hidden="true" className="inline-flex shrink-0 overflow-hidden rounded border border-border">
            <span className="h-3 w-3" style={{ backgroundColor: foregroundColor }} />
            <span className="h-3 w-3" style={{ backgroundColor }} />
          </span>
          <span className="numeric shrink-0 text-primary">{ratioText}</span>
          <span className={clsx('shrink-0 rounded border px-1.5 py-0.5 text-[11px]', contrastRatingClass(rating))}>{rating}</span>
        </div>
      </Tooltip>
      <div className="ml-auto flex items-center gap-1">
        <TooltipIconButton
          label={readableForegroundSuggestion.ariaLabel}
          onClick={() => onSetReadableForeground(readableForegroundSuggestion.color)}
          side="bottom"
          size="sm"
          tooltip={readableForegroundSuggestion.tooltip}
        >
          <Contrast aria-hidden="true" className="h-4 w-4" />
        </TooltipIconButton>
        <CapturedColorComparisonLauncher />
        <ColorSetMenu
          items={[
            { label: 'Copy Contrast Summary', onSelect: onCopyContrast },
            { ...COLOR_SET_MENU.css, onSelect: onCopyCssTokens },
            { label: 'Save Contrast Pair…', opensDialog: true, onSelect: withRememberedDialogOpener(onSavePair) },
          ]}
          label="More contrast actions"
        />
      </div>
    </div>
  );
}

// ── 6. Palette Collections ────────────────────────────────────────────────────

function useSwatchGridRoving(
  keys: readonly string[],
  preferredKey: string | null,
  fallbackColumns: number,
) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const rovingKey = activeKey && keys.includes(activeKey)
    ? activeKey
    : (preferredKey && keys.includes(preferredKey) ? preferredKey : keys[0] ?? null);

  const registerRef = (key: string) => (node: HTMLButtonElement | null) => {
    if (node) refs.current.set(key, node);
    else refs.current.delete(key);
  };

  const handleKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>): boolean => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) {
      return false;
    }
    const columns = inferGridColumns(keys.map((key) => refs.current.get(key)), fallbackColumns);
    const nextIndex = nextGridIndex(event.key, index, keys.length, columns);
    if (nextIndex === null) return false;
    event.preventDefault();
    const nextKey = keys[nextIndex];
    if (!nextKey) return true;
    setActiveKey(nextKey);
    refs.current.get(nextKey)?.focus();
    return true;
  };

  return { handleKeyDown, refs, registerRef, rovingKey, setActiveKey };
}

function ColorSwatchGrid({
  activeColor,
  colors,
  emptyLabel,
  label,
  onSelect,
  sourceLabel = () => 'palette color',
  target,
}: {
  activeColor: string;
  colors: readonly string[];
  emptyLabel?: string;
  label: string;
  onSelect: (color: string) => void;
  /** What a swatch is called in its name and tooltip. */
  sourceLabel?: (color: string) => string;
  target: ColorTarget;
}) {
  const roving = useSwatchGridRoving(colors, activeColor, 8);

  return (
    <div className={SECTION_CLASS}>
      <div className={'mb-2 ' + DIALOG_SECTION_LABEL_CLASS}>{label}</div>
      {colors.length > 0 ? (
        <div className="grid grid-cols-8 gap-1 [@media(pointer:coarse)]:grid-cols-4 [@media(pointer:coarse)]:gap-2">
          {colors.map((color, index) => {
            const swatchLabel = colorSwatchLabel(sourceLabel(color), color, target);

            return (
              <SwatchTooltip activeColor={activeColor} color={color} key={color}>
                <ColorSwatch
                  active={color === activeColor}
                  color={color}
                  label={swatchLabel}
                  onFocus={() => roving.setActiveKey(color)}
                  onKeyDown={(event) => roving.handleKeyDown(index, event)}
                  onSelect={() => onSelect(color)}
                  ref={roving.registerRef(color)}
                  tabIndex={color === roving.rovingKey ? 0 : -1}
                />
              </SwatchTooltip>
            );
          })}
        </div>
      ) : (
        <div className="h-7 rounded border border-dashed border-border px-2 py-1.5 text-center text-[11px] text-muted">
          {emptyLabel ?? 'None'}
        </div>
      )}
    </div>
  );
}

function RecentColorGrid({
  activeColor,
  colors,
  onClear,
  onCopy,
  onCopyCssTokens,
  onSaveAll,
  onSelect,
  target,
}: {
  activeColor: string;
  colors: string[];
  onClear: () => void;
  onCopy: () => void;
  onCopyCssTokens: () => void;
  onSaveAll: () => void;
  onSelect: (color: string) => void;
  target: ColorTarget;
}) {
  const canUseRecentColors = colors.length > 0;
  const copyMeta = recentColorsActionMeta('copy', colors.length);
  const copyCssTokensMeta = recentColorsActionMeta('css', colors.length);
  const saveMeta = recentColorsActionMeta('save', colors.length);
  const clearMeta = recentColorsActionMeta('clear', colors.length);
  const countMeta = recentColorsCountMeta(colors.length);
  const roving = useSwatchGridRoving(colors, activeColor, 12);

  return (
    <div className={SECTION_CLASS}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>Recent</div>
          <Tooltip content={countMeta.tooltip} side="bottom">
            {/* The StatusBar pattern; a bare span may not carry a name. */}
            <span className="numeric text-[11px] text-muted">
              <span aria-hidden="true">{countMeta.label}</span>
              <span className="sr-only">{countMeta.tooltip}</span>
            </span>
          </Tooltip>
        </div>
        <div className="flex items-center gap-1">
          <TooltipIconButton disabled={!canUseRecentColors} label={saveMeta.label} onClick={onSaveAll} side="bottom" size="sm" tooltip={saveMeta.tooltip}>
            <SaveColor aria-hidden="true" className="h-4 w-4" />
          </TooltipIconButton>
          <ColorSetMenu
            items={[
              { ...COLOR_SET_MENU.copy, ...unavailableUnless(canUseRecentColors, copyMeta.tooltip), onSelect: onCopy },
              { ...COLOR_SET_MENU.css, ...unavailableUnless(canUseRecentColors, copyCssTokensMeta.tooltip), onSelect: onCopyCssTokens },
              { label: '-' },
              { label: 'Clear Recent', ...unavailableUnless(canUseRecentColors, clearMeta.tooltip), tone: 'danger', onSelect: onClear },
            ]}
            label="More recent color actions"
          />
        </div>
      </div>
      {colors.length > 0 ? (
        <div className="grid grid-cols-12 gap-1 [&>button]:h-[18px] [&>button]:rounded-sm [@media(pointer:coarse)]:grid-cols-4 [@media(pointer:coarse)]:gap-2 [@media(pointer:coarse)]:[&>button]:h-11">
          {colors.map((color, index) => {
            const swatchLabel = recentColorSwatchLabel(color, index, target);

            return (
              <SwatchTooltip activeColor={activeColor} color={color} key={color}>
                <ColorSwatch
                  active={color === activeColor}
                  color={color}
                  label={swatchLabel}
                  onFocus={() => roving.setActiveKey(color)}
                  onKeyDown={(event) => roving.handleKeyDown(index, event)}
                  onSelect={() => onSelect(color)}
                  ref={roving.registerRef(color)}
                  tabIndex={color === roving.rovingKey ? 0 : -1}
                />
              </SwatchTooltip>
            );
          })}
        </div>
      ) : (
        <p className="text-[11px] leading-4 text-muted">{RECENT_COLORS_EMPTY}</p>
      )}
    </div>
  );
}

function SavedColorGrid({
  activeColor,
  canExtract,
  colors,
  onAdd,
  onClear,
  onCopy,
  onCopyCssTokens,
  onDelete,
  onExtract,
  onMove,
  onNameUnsaved,
  onPaste,
  onSelect,
  onSort,
  onUndo,
  target,
  undoAvailable,
}: {
  activeColor: string;
  canExtract: boolean;
  colors: string[];
  onAdd: () => void;
  onClear: () => void;
  onCopy: () => void;
  onCopyCssTokens: () => void;
  onDelete: (color: string) => { evicted: readonly string[] };
  onExtract: (element: HTMLButtonElement) => void;
  onMove: (color: string, index: number) => boolean;
  onNameUnsaved: () => void;
  onPaste: () => void;
  onSelect: (color: string) => void;
  onSort: () => void;
  onUndo: () => boolean;
  target: ColorTarget;
  undoAvailable: boolean;
}) {
  const names = useSavedColorNames();
  const undoButtonRef = useRef<HTMLButtonElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const removeButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const roving = useSwatchGridRoving(colors, activeColor, 8);
  const pendingRemovalFocus = useRef<{
    color: string;
    nextColor: string | null;
    previousColor: string | null;
    source: HTMLButtonElement;
    targetKind: 'remove' | 'swatch';
  } | null>(null);

  useLayoutEffect(() => {
    const pending = pendingRemovalFocus.current;
    pendingRemovalFocus.current = null;
    if (!pending || colors.includes(pending.color)) return;

    const activeElement = pending.source.ownerDocument.activeElement;
    if (activeElement !== pending.source && activeElement !== pending.source.ownerDocument.body) return;

    const adjacentColor = [pending.nextColor, pending.previousColor]
      .find((color) => color !== null && colors.includes(color)) ?? colors[0];
    const targetMap = pending.targetKind === 'swatch' ? roving.refs.current : removeButtonRefs.current;
    const target = (adjacentColor ? targetMap.get(adjacentColor) : null) ?? undoButtonRef.current;
    target?.focus();
  }, [colors, roving.refs]);

  // Undo leaves once it is used; hand a focused Undo to the menu beside it.
  const undoHadFocus = useRef(false);
  useLayoutEffect(() => {
    const hadFocus = undoHadFocus.current;
    undoHadFocus.current = false;
    if (hadFocus && !undoButtonRef.current) moreTriggerRef.current?.focus();
  }, [colors, undoAvailable]);

  const deleteSavedColor = (
    color: string,
    index: number,
    source: HTMLButtonElement,
    targetKind: 'remove' | 'swatch',
  ) => {
    const nextColor = colors[index + 1] ?? null;
    const previousColor = colors[index - 1] ?? null;
    pendingRemovalFocus.current = source.ownerDocument.activeElement === source
      ? { color, nextColor, previousColor, source, targetKind }
      : null;
    const receipt = onDelete(color);
    if (receipt.evicted.includes(color)) {
      roving.setActiveKey(nextColor ?? previousColor);
    } else {
      pendingRemovalFocus.current = null;
    }
  };

  const [dragged, setDragged] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [moveNotice, setMoveNotice] = useState('');
  const moveHintId = useId();
  const moveColor = (color: string, index: number) => {
    if (colors.indexOf(color) === index || !onMove(color, index)) return;
    roving.setActiveKey(color);
    setMoveNotice(SAVED_PALETTE_MOVE_COPY.moved(color, index + 1, colors.length));
  };
  const endSwatchDrag = () => {
    setDragged(null);
    setDropOn(null);
  };

  const handleSavedSwatchKeyDown = (color: string, index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (
      !event.defaultPrevented &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing &&
      (event.key === 'Delete' || event.key === 'Backspace')
    ) {
      event.preventDefault();
      deleteSavedColor(color, index, event.currentTarget, 'swatch');
      return;
    }
    if (event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && event.key.startsWith('Arrow')) {
      const columns = inferGridColumns(colors.map((entry) => roving.refs.current.get(entry)), 8);
      const next = nextGridIndex(event.key, index, colors.length, columns);
      event.preventDefault();
      if (next !== null) moveColor(color, next);
      return;
    }
    roving.handleKeyDown(index, event);
  };

  const activeSaved = colors.includes(activeColor);
  const canClear = colors.length > 0;
  const canCopy = colors.length > 0;
  const canSort = colors.length > 1;
  const capacityMeta = savedPaletteCapacityMeta(colors.length);
  const pasteMeta = savedPaletteActionMeta('paste', colors.length, activeColor, activeSaved);
  const clearMeta = savedPaletteActionMeta('clear', colors.length, activeColor, activeSaved);
  const copyMeta = savedPaletteActionMeta('copy', colors.length, activeColor, activeSaved);
  const copyCssTokensMeta = savedPaletteCssTokensMeta(colors.length);
  const sortMeta = savedPaletteActionMeta('sort', colors.length, activeColor, activeSaved);
  const saveMeta = savedPaletteActionMeta('save', colors.length, activeColor, activeSaved);
  const moreTrigger = useMemo(() => (
    <IconButton label="More palette actions" ref={moreTriggerRef} size="sm">
      <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
    </IconButton>
  ), []);
  const moreItems: DropdownItem[] = [
    { label: pasteMeta.label, opensDialog: true, onSelect: withRememberedDialogOpener(onPaste) },
    { label: copyMeta.label, disabled: !canCopy, disabledReason: canCopy ? undefined : copyMeta.tooltip, onSelect: onCopy },
    { label: copyCssTokensMeta.label, disabled: !canCopy, disabledReason: canCopy ? undefined : copyCssTokensMeta.tooltip, onSelect: onCopyCssTokens },
    { label: sortMeta.label, disabled: !canSort, disabledReason: canSort ? undefined : sortMeta.tooltip, onSelect: onSort },
    { label: '-' },
    { label: canClear ? clearMeta.label + '\u2026' : clearMeta.label, disabled: !canClear, disabledReason: canClear ? undefined : clearMeta.tooltip, opensDialog: true, tone: 'danger', onSelect: withRememberedDialogOpener(onClear) },
  ];

  return (
    <div className={SECTION_CLASS}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>Palette</div>
          <Tooltip content={capacityMeta.tooltip} side="bottom">
            {/* The StatusBar pattern; a bare span may not carry a name. */}
            <span
              className={clsx(
                'numeric text-[11px]',
                capacityMeta.full ? 'rounded bg-accent-muted px-1.5 py-0.5 text-primary' : 'text-muted',
              )}
            >
              <span aria-hidden="true">{capacityMeta.label}</span>
              <span className="sr-only">{capacityMeta.tooltip}</span>
            </span>
          </Tooltip>
        </div>
        <div className="ml-auto flex items-center gap-1">
          {undoAvailable ? (
            <Tooltip content={SAVED_PALETTE_UNDO_COPY.action} detail={SAVED_PALETTE_UNDO_COPY.available} side="bottom">
              <IconButton
                label={SAVED_PALETTE_UNDO_COPY.label}
                onClick={(event) => {
                  undoHadFocus.current = event.currentTarget.ownerDocument.activeElement === event.currentTarget;
                  onUndo();
                }}
                ref={undoButtonRef}
                size="sm"
              >
                <Undo aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Tooltip>
          ) : null}
          <TooltipIconButton
            disabled={!canExtract}
            label={EXTRACTED_PALETTE_WORKFLOW_COPY.launch}
            onClick={(event) => onExtract(event.currentTarget)}
            side="bottom"
            size="sm"
            tooltip={canExtract ? EXTRACTED_PALETTE_WORKFLOW_COPY.launch : 'Open an image to extract its colors'}
          >
            <ColorsFromPhoto aria-hidden="true" className="h-4 w-4" />
          </TooltipIconButton>
          <TooltipIconButton disabled={activeSaved} label={saveMeta.label} onClick={onAdd} side="bottom" size="sm" tooltip={saveMeta.tooltip}>
            <SaveColor aria-hidden="true" className="h-4 w-4" />
          </TooltipIconButton>
          <Dropdown
            align="end"
            items={moreItems}
            trigger={moreTrigger}
            triggerTooltip="More palette actions"
          />
        </div>
      </div>
      {colors.length > 0 ? (
        <div className="grid grid-cols-8 gap-1 [@media(pointer:coarse)]:grid-cols-4 [@media(pointer:coarse)]:gap-2">
          {colors.map((color, index) => {
            const swatchLabel = colorSwatchLabel('saved color' + (names[color] ? ' ' + names[color] : ''), color, target);
            const isRoving = color === roving.rovingKey;

            return (
              <div
                className={clsx('group relative rounded', dragged === color && 'opacity-40', dropOn === color && dragged !== color && 'shadow-[0_0_0_2px_var(--accent)]')}
                data-saved-swatch={color}
                draggable={colors.length > 1}
                key={color}
                onDragEnd={endSwatchDrag}
                onDragOver={(event) => {
                  if (dragged === null) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  setDropOn(color);
                }}
                onDragStart={() => setDragged(color)}
                onDrop={(event) => {
                  if (dragged === null) return;
                  event.preventDefault();
                  moveColor(dragged, index);
                  endSwatchDrag();
                }}
              >
                <SwatchTooltip activeColor={activeColor} color={color} name={names[color]}>
                  <ColorSwatch
                    active={color === activeColor}
                    color={color}
                    describedBy={colors.length > 1 ? moveHintId : undefined}
                    label={swatchLabel}
                    onFocus={() => roving.setActiveKey(color)}
                    onKeyDown={(event) => handleSavedSwatchKeyDown(color, index, event)}
                    onSelect={() => onSelect(color)}
                    ref={roving.registerRef(color)}
                    tabIndex={isRoving ? 0 : -1}
                  />
                </SwatchTooltip>
                {/*
                  * A touch device has no hover, and the focus reveal arrives
                  * only AFTER the tap that was meant to hit the badge — so
                  * without the coarse-pointer clause this control was both
                  * invisible and unreachable on the devices that have no other
                  * way to remove a saved colour. Same guard as LayersPanel's
                  * row action, ProjectCard's menu and ProjectDetail's cull
                  * controls.
                  *
                  * Round 5 shipped the visibility half and left a 14px target,
                  * which is the only way to remove a saved colour on a tablet.
                  * The badge could not grow on its own: at `grid-cols-8` inside
                  * `p-2` inside the panel's `p-3` a cell is ~21px at the 240px
                  * dock, so a 24px badge offset `-right-1` would cover its own
                  * swatch whole and overlap the next — a select tap becoming a
                  * delete, which is worse than a small target.
                  *
                  * So the grid grows with it, on COARSE POINTERS ONLY: four
                  * columns at `gap-2` and a 44px swatch. Content width at the
                  * 240px dock is 240 - 24 (p-3) - 2 (border) - 16 (p-2) = 198,
                  * so a cell is (198 - 3x8) / 4 = ~43px. The badge's 4px
                  * overhang against an 8px gap leaves 4px of clearance on both
                  * axes, and that clearance is a function of the gap alone — it
                  * does not shrink as the dock narrows. The fine-pointer path
                  * is byte-identical to round 5: eight columns, 24px swatches,
                  * a 14px badge revealed on hover or focus.
                  */}
                <button
                  aria-label={colorSwatchActionLabel('Remove saved color', color)}
                  className="focus-ring absolute -right-1 -top-1 grid h-3.5 w-3.5 place-items-center rounded-full border border-strong bg-panel-raised text-muted opacity-0 transition-[opacity,color,background] duration-150 ease-pro hover:bg-danger-action hover:text-white focus:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:h-6 [@media(pointer:coarse)]:w-6 [@media(pointer:coarse)]:opacity-100"
                  onClick={(event) => deleteSavedColor(color, index, event.currentTarget, 'remove')}
                  onFocus={() => roving.setActiveKey(color)}
                  ref={(node) => {
                    if (node) removeButtonRefs.current.set(color, node);
                    else removeButtonRefs.current.delete(color);
                  }}
                  tabIndex={isRoving ? 0 : -1}
                  type="button"
                >
                  <X aria-hidden="true" className="h-2.5 w-2.5" />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-[11px] leading-4 text-muted">{SAVED_PALETTE_EMPTY}</p>
      )}
      <span className="sr-only" id={moveHintId}>{SAVED_PALETTE_MOVE_COPY.hint}</span>
      {activeSaved ? <SavedColorName color={activeColor} key={activeColor} onUnsaved={onNameUnsaved} /> : null}
      <span aria-live="polite" className="sr-only">{moveNotice}</span>
    </div>
  );
}

// ── 7. Harmony and Tone Suggestions ───────────────────────────────────────────

type RelatedColorKind = 'harmony' | 'tone';

const RELATED_COLORS = {
  harmony: { grid: 'grid-cols-5', columns: 5, heading: 'Harmony', more: 'More harmony actions', save: 'harmony', swatches: colorHarmonySwatches },
  tone: { grid: 'grid-cols-6', columns: 6, heading: 'Tints & Shades', more: 'More tint and shade actions', save: 'tones', swatches: colorToneSwatches },
} as const;

const RELATED_COLOR_ITEMS = [
  { icon: <Harmony aria-hidden="true" className="h-3.5 w-3.5" />, iconOnly: true, label: RELATED_COLORS.harmony.heading, value: 'harmony' },
  { icon: <Tints aria-hidden="true" className="h-3.5 w-3.5" />, iconOnly: true, label: RELATED_COLORS.tone.heading, value: 'tone' },
];

/** Kept while the app is open, so closing the panel or changing the dock does not turn the row back. */
let lastRelatedKind: RelatedColorKind = 'harmony';

/** One row of colors made from the active one: those that go with it, or its lighter and darker versions. */
function RelatedColorGrid({
  activeColor,
  onCopyAll,
  onCopyCssTokens,
  onSaveAll,
  onSelect,
  target,
}: {
  activeColor: string;
  onCopyAll: (kind: RelatedColorKind, colors: string[]) => void;
  onCopyCssTokens: (kind: RelatedColorKind, colors: string[]) => void;
  onSaveAll: (kind: RelatedColorKind, colors: string[]) => void;
  onSelect: (color: string) => void;
  target: ColorTarget;
}) {
  const [kind, setKind] = useState(lastRelatedKind);
  const set = RELATED_COLORS[kind];
  const swatches = useMemo(() => set.swatches(activeColor), [activeColor, set]);
  const saveMeta = generatedPaletteSaveMeta(set.save, swatches.length);
  const swatchColors = swatches.map((swatch) => swatch.color);
  const swatchKeys = swatches.map((swatch) => swatch.id);
  const preferredKey = swatches.find((swatch) => swatch.color === activeColor)?.id ?? null;
  const roving = useSwatchGridRoving(swatchKeys, preferredKey, set.columns);

  return (
    <div className={SECTION_CLASS}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className={'min-w-0 truncate ' + DIALOG_SECTION_LABEL_CLASS}>{set.heading}</div>
        <div className="flex shrink-0 items-center gap-1">
          <ToggleGroup
            items={RELATED_COLOR_ITEMS}
            label="Colors made from this one"
            onValueChange={(next) => { lastRelatedKind = next === 'tone' ? 'tone' : 'harmony'; setKind(lastRelatedKind); }}
            value={kind}
          />
          <TooltipIconButton disabled={swatches.length === 0} label={saveMeta.label} onClick={() => onSaveAll(kind, swatchColors)} side="bottom" size="sm" tooltip={saveMeta.tooltip}>
            <SaveColor aria-hidden="true" className="h-4 w-4" />
          </TooltipIconButton>
          <ColorSetMenu
            items={[
              { ...COLOR_SET_MENU.copy, onSelect: () => onCopyAll(kind, swatchColors) },
              { ...COLOR_SET_MENU.css, onSelect: () => onCopyCssTokens(kind, swatchColors) },
            ]}
            label={set.more}
          />
        </div>
      </div>
      <div className={clsx('grid gap-1 [@media(pointer:coarse)]:grid-cols-3 [@media(pointer:coarse)]:gap-2', set.grid)}>
        {swatches.map((swatch, index) => {
          const swatchLabel = colorSwatchLabel(swatch.label + ' color', swatch.color, target);

          return (
            <SwatchTooltip activeColor={activeColor} color={swatch.color} key={swatch.id}>
              <ColorSwatch
                active={swatch.color === activeColor}
                color={swatch.color}
                label={swatchLabel}
                onFocus={() => roving.setActiveKey(swatch.id)}
                onKeyDown={(event) => roving.handleKeyDown(index, event)}
                onSelect={() => onSelect(swatch.color)}
                ref={roving.registerRef(swatch.id)}
                tabIndex={swatch.id === roving.rovingKey ? 0 : -1}
              />
            </SwatchTooltip>
          );
        })}
      </div>
    </div>
  );
}

// ── 8. Swatch and Target Primitives ───────────────────────────────────────────

const COLOR_SET_MENU = {
  copy: { label: 'Copy Colors' },
  css: { label: 'Copy as CSS Tokens' },
} as const;

function unavailableUnless(available: boolean, reason: string): Pick<DropdownItem, 'disabled' | 'disabledReason'> {
  return available ? {} : { disabled: true, disabledReason: reason };
}

/** The "…" beside a set's one visible action, the same seat in every card of the panel. */
function ColorSetMenu({ items, label }: { items: DropdownItem[]; label: string }) {
  return (
    <Dropdown
      align="end"
      items={items}
      trigger={(
        <IconButton label={label} size="sm">
          <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
        </IconButton>
      )}
      triggerTooltip={label}
    />
  );
}

interface SwatchUse { readonly drag: (color: string) => void; readonly hint: string }
/** What a press on a swatch does now, and where a drag of one may land. */
const SwatchUseContext = createContext<SwatchUse | null>(null);

/** Names a swatch and lays it beside the color it would replace, which may be scrolled out of sight. */
function SwatchTooltip({ activeColor, children, color, name }: { activeColor: string; children: ReactElement; color: string; name?: string }) {
  const use = useContext(SwatchUseContext);
  return (
    <Tooltip
      detail={use?.hint}
      content={(
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="flex h-3.5 w-7 shrink-0 overflow-hidden rounded-sm shadow-[0_0_0_1px_var(--control-edge)]">
            <span className="flex-1" style={{ backgroundColor: activeColor }} />
            <span className="flex-1" style={{ backgroundColor: color }} />
          </span>
          <span className="font-medium">{name ?? colorName(color)}</span>
          <span className="numeric text-secondary">{color.toUpperCase()}</span>
        </span>
      )}
      side="bottom"
    >
      {children}
    </Tooltip>
  );
}

interface ColorSwatchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'color' | 'onSelect'> {
  active: boolean;
  color: string;
  describedBy?: string;
  label?: string;
  onSelect: () => void;
}

/** `trigger` carries what the tooltip around it hands down; without it no swatch would ever show its tooltip. */
const ColorSwatch = forwardRef<HTMLButtonElement, ColorSwatchProps>(function ColorSwatch(
  { active, 'aria-describedby': tooltipId, color, describedBy, label, onClick, onSelect, ...trigger },
  ref,
) {
  const use = useContext(SwatchUseContext);
  return (
    <button
      {...trigger}
      aria-describedby={clsx(describedBy, tooltipId) || undefined}
      aria-label={label ?? colorSwatchActionLabel('Use color', color)}
      aria-pressed={active}
      className={clsx(
        'focus-ring h-6 w-full rounded border transition-[border-color,box-shadow] duration-150 ease-pro [@media(pointer:coarse)]:h-11',
        active ? 'border-accent shadow-[0_0_0_1px_var(--accent)]' : 'border-[var(--control-edge)] hover:shadow-[0_0_0_1px_var(--border-control)]',
      )}
      data-try-color={color}
      draggable={use !== null}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'copyMove';
        // A private type: no other drop target in the editor may take a swatch for a file or a layer.
        event.dataTransfer.setData('application/x-gimpshop-swatch', color);
        use?.drag(color);
      }}
      onClick={(event) => { onClick?.(event); onSelect(); }}
      ref={ref}
      style={{ backgroundColor: color }}
      type="button"
    />
  );
});

/** Which color the panel edits and what a person would call it; while a swatch is tried, the swatch's name. */
function ColorTargetName({ color, target }: { color: string; target: ColorTarget }) {
  const tried = useTriedColor(target);
  return (
    <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-primary">
      {target === 'foreground' ? 'Foreground' : 'Background'}
      <span className="ml-1.5 font-normal text-secondary">{colorName(tried ?? color)}</span>
    </span>
  );
}

const CHIP_STEP = { x: 22, y: 18 } as const;

/** The two paint colors, stacked as on the tool rail. A press picks which one the panel edits; a swap turns them round each other. */
function ColorTargetChips({ active, backgroundColor, foregroundColor, onSelect }: {
  active: ColorTarget;
  backgroundColor: string;
  foregroundColor: string;
  onSelect: (target: ColorTarget) => void;
}) {
  const chips = useRef<Record<ColorTarget, HTMLButtonElement | null>>({ background: null, foreground: null });
  const shown = useRef({ backgroundColor, foregroundColor });
  const tried: Record<ColorTarget, string | null> = { background: useTriedColor('background'), foreground: useTriedColor('foreground') };
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { backgroundColor, foregroundColor };
    if (foregroundColor === backgroundColor || before.foregroundColor !== backgroundColor || before.backgroundColor !== foregroundColor || motionStill()) return;
    const { x, y } = CHIP_STEP;
    const turn = (chip: HTMLElement | null, sign: 1 | -1) => chip?.animate?.([
      { transform: `translate(${sign * x}px, ${sign * y}px)` },
      { transform: `translate(${sign * x * 0.7}px, ${sign * y * -0.3}px)`, offset: 0.4 },
      { transform: 'none' },
    ], { duration: MOTION_MS.move, easing: MOTION_EASE.out });
    turn(chips.current.foreground, 1);
    turn(chips.current.background, -1);
  }, [backgroundColor, foregroundColor]);

  const chip = (target: ColorTarget, color: string, seat: string) => (
    <Tooltip content={toolbarColorTargetTooltip(target, color, active === target)} side="bottom">
      <button
        aria-label={toolbarColorTargetAriaLabel(target, color)}
        aria-pressed={active === target}
        className={clsx(
          'focus-ring absolute h-9 w-9 rounded',
          seat,
          active === target ? 'z-10 shadow-[inset_0_0_0_1px_var(--control-edge),0_0_0_2px_var(--bg-panel),0_0_0_4px_var(--accent)]' : 'shadow-[inset_0_0_0_1px_var(--control-edge),0_0_0_2px_var(--bg-panel)]',
        )}
        onClick={() => onSelect(target)}
        ref={(node) => { chips.current[target] = node; }}
        style={{ backgroundColor: tried[target] ?? color }}
        type="button"
      />
    </Tooltip>
  );
  return (
    <div className="relative m-1 h-[54px] w-[58px] shrink-0">
      {chip('background', backgroundColor, 'bottom-0 right-0')}
      {chip('foreground', foregroundColor, 'left-0 top-0')}
    </div>
  );
}
