import { forwardRef, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEventHandler, type KeyboardEvent, type KeyboardEventHandler, type PointerEvent } from 'react';

import { clsx } from 'clsx';
import { Clipboard, ClipboardPaste, Code2, Contrast, Copy, History, MoreHorizontal, Palette, Pin, Pipette, Plus, RefreshCw, RotateCcw, Shuffle, Trash2, Undo2, X } from 'lucide-react';

import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { DEFAULT_BACKGROUND_COLOR, DEFAULT_FOREGROUND_COLOR, useEditorStore } from '@/state/editorStore';
import { maskPaintActive, paintBackgroundColor, paintForegroundColor } from '@/state/slices/workspaceSlice';
import type { PickedColorReadout } from '@/model/EditorValueTypes';
import { clipboardErrorMessage, copyHexColorToClipboard, copyPaletteToClipboard, copyTextToClipboard, readHexColorFromClipboard } from '@/lib/clipboard/clipboardText';
import { eyeDropperSupported, isEyeDropperAbort, pickScreenColor } from '@/lib/platform/eyeDropper';
import {
  colorContrastCopyMeta,
  colorContrastCopyText,
  colorContrastCssTokensMeta,
  colorContrastCssTokensText,
  colorContrastReadoutMeta,
  colorContrastSavePairMeta,
  colorContrastSummary,
  readableForegroundSuggestionMeta,
  type ColorContrastRating,
} from '@/lib/color/colorContrast';
import { colorHarmonySwatches, type ColorHarmonySwatch } from '@/lib/color/colorHarmony';
import {
  hueControlMeta,
  hueFromUnit,
  hueToUnit,
  saturationValueControlMeta,
  saturationValueFromUnit,
  saturationValueToUnit,
  unitFromOffset,
} from '@/lib/color/colorPickerControls';
import { colorToneSwatches, type ColorToneSwatch } from '@/lib/color/colorTones';
import type { ColorSamplerDocumentContext, PinnedColorSampler } from '@/lib/color/colorSamplers';
import { inferGridColumns, nextGridIndex } from '@/lib/shell/gridRoving';
import { SHORTCUTS, ariaKeyShortcut } from '@/lib/shell/keymap';
import { recentColorsActionMeta, recentColorsCountMeta, recentColorsEmptyState, recentColorSwatchMeta } from '@/lib/recent/recentColors';
import {
  generatedPaletteCopyMeta,
  generatedPaletteCssTokensMeta,
  generatedPaletteSaveMeta,
  savedPaletteActionMeta,
  savedPaletteCapacityMeta,
  savedPaletteCssTokensMeta,
  savedPaletteCssTokensText,
  savedPaletteEmptyState,
  SAVED_PALETTE_SAVE_UNCONFIRMED_COPY,
  SAVED_PALETTE_UNDO_COPY,
} from '@/lib/shell/savedColors';
import {
  colorChannelInputMeta,
  colorHexCopyLabel,
  colorHexInputMeta,
  colorHexPasteLabel,
  colorSwatchActionLabel,
  colorSwatchSelectMeta,
  toolbarColorAriaLabel,
  toolbarColorTargetAriaLabel,
  toolbarColorTargetTooltip,
  toolbarColorTooltip,
  toolbarResetColorsAriaLabel,
  toolbarResetColorsTooltip,
  toolbarSwapColorsAriaLabel,
  toolbarSwapColorsTooltip,
} from '@/lib/shell/toolbarColors';
import { ColorSwatch as PickerSwatch, ConfirmDialog, Dropdown, IconButton, Tooltip, TooltipIconButton, type DropdownItem } from '@/ui/primitives';
import { withRememberedDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { clamp01, hsvToRgb, isPartialCssColorDraft, normalizeHexColor, parseCssColorInput, rgbaToHex, type HsvColor } from '@/lib/color/color';
import { countNoun, gridText } from '@/lib/shell/copyFormat';
import { PaletteReviewDialog } from '@/ui/panels/color/PaletteReviewDialog';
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
import { ColorPanelMore } from '@/ui/panels/color/ColorPanelMore';
import { COLOR_PANEL_MORE_COPY, colorPanelMoreSummary } from '@/ui/panels/color/colorPanelMoreCopy';
import { loadColorPanelMoreOpen, saveColorPanelMoreOpen } from '@/ui/panels/color/colorPanelMoreState';
import type { ExperienceMode } from '@/lib/shell/experienceMode';
import { EXTRACTED_PALETTE_WORKFLOW_COPY } from '@/ui/panels/color/extractedPaletteCopy';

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
export const COLOR_PANEL_MASK_NOTE = 'Painting a mask: colours are black and white.';

const COLOR_SWATCHES = [
  '#000000',
  '#404040',
  '#808080',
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
  '#f2f2f4',
  '#17171a',
  '#3a3a44',
];

// ── 2. Color Panel Closure ────────────────────────────────────────────────────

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
  const swapColors = useEditorStore((state) => state.swapColors);
  const experienceMode: ExperienceMode = useEditorStore((state) => state.experienceMode);
  const essentials = experienceMode === 'essentials';
  const [moreOpen, setMoreOpen] = useState(loadColorPanelMoreOpen);
  const resetColors = useEditorStore((state) => state.resetColors);
  const activeColor = activeColorTarget === 'foreground' ? foregroundColor : backgroundColor;
  const setActiveColor = activeColorTarget === 'foreground' ? setForegroundColor : setBackgroundColor;
  const activeColorName = activeColorTarget === 'foreground' ? 'Foreground' : 'Background';
  const parsedHexDraft = parseCssColorInput(hexDraft);
  const hexInvalid = hexDraft.trim().length > 0 && parsedHexDraft === null && (hexTried || !isPartialCssColorDraft(hexDraft));
  const hsv = effectiveColorEntryHsv(activeColor, colorEntry.hints[activeColorTarget]);
  const hexInputMeta = colorHexInputMeta(activeColorTarget, activeColor);
  const copyHexLabel = colorHexCopyLabel(activeColorTarget, activeColor);
  const pasteHexLabel = colorHexPasteLabel(activeColorTarget);
  const hexErrorId = 'color-panel-active-hex-error';
  const contrast = useMemo(() => colorContrastSummary(foregroundColor, backgroundColor), [backgroundColor, foregroundColor]);
  const readableForegroundSuggestion = useMemo(() => readableForegroundSuggestionMeta(backgroundColor), [backgroundColor]);
  const harmonySwatches = useMemo(() => colorHarmonySwatches(activeColor), [activeColor]);
  const toneSwatches = useMemo(() => colorToneSwatches(activeColor), [activeColor]);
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

  const supportsEyeDropper = eyeDropperSupported();
  // One tooltip at a time in the value row: the HEX field's focus hint steps aside while a hover or
  // focus tooltip is open on Pick / Paste / Copy, and returns when that one closes. The hint text
  // stays available to assistive tech through `hexHintId` either way.
  const [hexTipWanted, setHexTipWanted] = useState(false);
  const [actionTipOpen, setActionTipOpen] = useState(null as string | null);
  const hexHintId = 'color-panel-active-hex-hint';
  const actionTipHandler = (id: string) => (open: boolean) => setActionTipOpen((current) => (open ? id : current === id ? null : current));
  const pickHexLabel = 'Pick ' + activeColorTarget + ' color from screen';

  const pickActiveColorFromScreen = async () => {
    const target = selectedColorTargetRef.current;
    const intent = ++colorInputIntentRef.current;
    try {
      const picked = await pickScreenColor();

      if (!picked || !isCurrentColorInput(target, intent)) {
        return;
      }

      const hex = normalizeHexColor(picked);

      if (hex) {
        if (!colorEntryController.replaceColor(target, hex)) return;
        const shown = colorEntryColor(useEditorStore.getState(), target);
        setHexDraft(shown);
        actions?.showToast('Picked ' + shown, 'success');
      }
    } catch (error) {
      if (isCurrentColorInput(target, intent) && !isEyeDropperAbort(error)) {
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
      actions?.showToast('Pasted ' + shown.toUpperCase() + ' to ' + target, 'success');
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

  const saveGeneratedPalette = (label: string, colors: readonly string[]) => {
    paletteReview.controller.begin(label === 'harmony' ? 'harmony' : 'tones', colors);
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
    const id = pinLastPickedColor();

    if (id && lastPickedColor) {
      actions?.showToast('Saved pick ' + lastPickedColor.hex, 'success');
    }
  };

  const refreshPinnedReadout = (id: string) => {
    if (refreshPinnedColorSampler(id) && lastPickedColor) {
      actions?.showToast('Updated saved pick from ' + lastPickedColor.hex, 'success');
    }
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
  const channelFields = (
    <>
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
    </>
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

      <CapturedColorComparisonLauncher />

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
        compactEmpty={essentials}
      />
    </>
  );
  const swatchGrid = (
    <ColorSwatchGrid
      activeColor={activeColor}
      colors={COLOR_SWATCHES}
      label="Swatches"
      onSelect={setActiveColor}
      target={activeColorTarget}
    />
  );
  const paletteOutcome = (
    <p aria-live="polite" aria-atomic="true"
      className="text-[11px] leading-5 text-secondary">
      {paletteReview.snapshot.outcome ? paletteOutcomeMessage(paletteReview.snapshot.outcome) : null}
      {paletteReview.snapshot.notificationFailed ? ' ' + PALETTE_REVIEW_COPY.notificationFailed : null}
    </p>
  );
  const paletteSections = (
    <>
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
        onPaste={() => void pasteSavedPalette()}
        onSelect={setActiveColor}
        onSort={sortSavedPalette}
        onUndo={undoSavedPalette}
        compactEmpty={essentials}
        target={activeColorTarget}
        undoAvailable={savedPaletteUndo !== null}
      />

      <ColorHarmonyGrid
        activeColor={activeColor}
        onCopyAll={(colors) => void copyGeneratedPalette('harmony', colors)}
        onCopyCssTokens={(colors) => void copyGeneratedPaletteCssTokens('harmony', colors)}
        onSaveAll={(colors) => saveGeneratedPalette('harmony', colors)}
        onSelect={setActiveColor}
        swatches={harmonySwatches}
        target={activeColorTarget}
      />

      <ColorToneGrid
        activeColor={activeColor}
        onCopyAll={(colors) => void copyGeneratedPalette('tone', colors)}
        onCopyCssTokens={(colors) => void copyGeneratedPaletteCssTokens('tone', colors)}
        onSaveAll={(colors) => saveGeneratedPalette('tone', colors)}
        onSelect={setActiveColor}
        swatches={toneSwatches}
        target={activeColorTarget}
      />

      <RecentColorGrid
        activeColor={activeColor}
        colors={recentColors}
        compactEmpty={essentials}
        onClear={() => clearRecentPalette()}
        onCopy={() => void copyRecentPalette()}
        onCopyCssTokens={() => void copyRecentPaletteCssTokens()}
        onSaveActive={saveActiveColor}
        onSaveAll={saveRecentPalette}
        onSelect={setActiveColor}
        target={activeColorTarget}
      />
    </>
  );

  return (
    <div className={essentials ? 'space-y-3 p-3' : 'space-y-1 p-1'}>
      <div className={essentials ? 'grid grid-cols-1' : 'grid grid-cols-[72px_1fr] gap-3'}>
        {/* Essentials draws no well: the FG/BG buttons below already show and select the target, so the spectrum takes the width. */}
        {essentials ? null : <div className="relative h-16 rounded bg-control-fill">
          <RailSwatch
            active={activeColorTarget === 'background'}
            color={backgroundColor}
            frameClass="absolute bottom-2 right-2 h-8 w-8"
            idleBorder="border-strong"
            onChange={(color) => { colorEntryController.previewColor('background', color); }}
            onClose={(color) => { colorEntryController.commitPreviewColor('background', color); }}
            onSelect={() => selectColorTarget('background')}
            target="background"
          />
          <RailSwatch
            active={activeColorTarget === 'foreground'}
            color={foregroundColor}
            frameClass="absolute left-2 top-2 h-10 w-10"
            idleBorder="border-primary"
            onChange={(color) => { colorEntryController.previewColor('foreground', color); }}
            onClose={(color) => { colorEntryController.commitPreviewColor('foreground', color); }}
            onSelect={() => selectColorTarget('foreground')}
            target="foreground"
          />
        </div>}
        <ColorSpectrumControl
          hsv={hsv}
          onBegin={colorEntryController.beginSpectrum}
          onCancel={colorEntryController.cancelSpectrum}
          onChange={colorEntryController.changeSpectrum}
          onCommit={colorEntryController.commitSpectrum}
          target={activeColorTarget}
        />
      </div>

      <div className="flex items-center justify-between rounded-floating bg-control-fill px-2 py-1">
        <div className="flex items-center gap-1">
          <ColorTargetButton
            active={activeColorTarget === 'foreground'}
            ariaLabel={toolbarColorTargetAriaLabel('foreground', foregroundColor)}
            color={foregroundColor}
            label="FG"
            onClick={() => selectColorTarget('foreground')}
            tooltip={toolbarColorTargetTooltip('foreground', foregroundColor, activeColorTarget === 'foreground')}
          />
          <ColorTargetButton
            active={activeColorTarget === 'background'}
            ariaLabel={toolbarColorTargetAriaLabel('background', backgroundColor)}
            color={backgroundColor}
            label="BG"
            onClick={() => selectColorTarget('background')}
            tooltip={toolbarColorTargetTooltip('background', backgroundColor, activeColorTarget === 'background')}
          />
        </div>
        <div className="flex items-center gap-1">
          <Tooltip content={toolbarSwapColorsTooltip(foregroundColor, backgroundColor, SHORTCUTS.swapColors)} side="bottom">
            <IconButton
              aria-keyshortcuts={ariaKeyShortcut(SHORTCUTS.swapColors)}
              className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              label={toolbarSwapColorsAriaLabel(SHORTCUTS.swapColors)}
              onClick={() => { colorEntryController.replace(); swapColors(); }}
              size="sm"
            >
              <Shuffle aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
          </Tooltip>
          <Tooltip content={toolbarResetColorsTooltip(SHORTCUTS.defaultColors, DEFAULT_FOREGROUND_COLOR, DEFAULT_BACKGROUND_COLOR)} side="bottom">
            <IconButton
              aria-keyshortcuts={ariaKeyShortcut(SHORTCUTS.defaultColors)}
              className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              label={toolbarResetColorsAriaLabel(SHORTCUTS.defaultColors)}
              onClick={() => { colorEntryController.replace(); resetColors(); }}
              size="sm"
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
          </Tooltip>
        </div>
      </div>

      <div className="text-[11px] text-secondary" hidden={!essentials}>{activeColorName}</div>
      <div
        className={clsx(
          'grid items-center gap-2 text-[11px] text-secondary',
          // `1fr` is `minmax(auto,1fr)`: the track refuses to go below the input's intrinsic
          // ~146px, so the row measured ~340px inside a 264px dock and drew its last two actions
          // past the edge. The dock cannot scroll sideways to reach them (index.css:94-103), so
          // Copy hex and Copy CSS token did not exist for the user. `minmax(0,…)` lets the value
          // field pay for the row instead of the actions.
          supportsEyeDropper
            ? 'grid-cols-[42px_minmax(0,1fr)_auto_auto_auto]'
            : 'grid-cols-[42px_minmax(0,1fr)_auto_auto]',
        )}
      >
        <label className="text-muted" htmlFor="color-panel-active-hex">{hexInputMeta.label}</label>
        <Tooltip
          content={<span className="block max-w-[216px] whitespace-normal break-words">{hexInputMeta.tooltip}</span>}
          onOpenChange={setHexTipWanted}
          open={hexTipWanted && actionTipOpen === null}
          side="bottom"
        >
          <input
            aria-describedby={hexInvalid ? hexHintId + ' ' + hexErrorId : hexHintId}
            aria-invalid={hexInvalid || undefined}
            aria-label={hexInputMeta.ariaLabel}
            className={clsx(
              'focus-ring numeric h-7 min-w-0 w-full rounded border bg-control-fill px-2 text-right text-[12px] transition-colors duration-150 ease-pro hover:bg-control-fill-hover',
              // The invalid state rides the border (3:1 floor), never the typed
              // value: `--danger` is 4.00:1 on panel / 3.28:1 on hover, under
              // the 4.5:1 text floor. `aria-invalid` plus the described-by
              // error line below carry the state without colour at all.
              hexInvalid ? 'border-danger text-primary' : 'border-transparent text-primary',
            )}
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
              const parsed = parseCssColorInput(event.clipboardData.getData('text'));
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
        </Tooltip>
        {supportsEyeDropper ? (
          <Tooltip content={pickHexLabel} onOpenChange={actionTipHandler('pick')} side="bottom">
            <IconButton label={pickHexLabel} onClick={() => void pickActiveColorFromScreen()} size="sm">
              <Pipette aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
          </Tooltip>
        ) : null}
        <Tooltip content={pasteHexLabel} onOpenChange={actionTipHandler('paste')} side="bottom">
          <IconButton label={pasteHexLabel} onClick={() => void pasteActiveHex()} size="sm">
            <ClipboardPaste aria-hidden="true" className="h-3.5 w-3.5" />
          </IconButton>
        </Tooltip>
        <Tooltip content={copyHexLabel} onOpenChange={actionTipHandler('copy')} side="bottom">
          <IconButton label={copyHexLabel} onClick={() => void copyActiveHex()} size="sm">
            <Clipboard aria-hidden="true" className="h-3.5 w-3.5" />
          </IconButton>
        </Tooltip>
        <span className="sr-only" id={hexHintId}>{hexInputMeta.tooltip}</span>
        {hexInvalid ? (
          <div className="col-span-full -mt-1 text-[11px] leading-4 text-primary" id={hexErrorId}>
            {hexInputMeta.error}
          </div>
        ) : null}
      </div>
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
          {capturedColorSections}
          {swatchGrid}
          {paletteOutcome}
          {paletteSections}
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

/** A filled colour swatch that opens the picker; its tooltip stays shut while the picker is open. */
function RailSwatch({ active, color, frameClass, idleBorder, onChange, onClose, onSelect, target }: {
  active: boolean;
  color: string;
  frameClass: string;
  idleBorder: string;
  onChange: (color: string) => void;
  onClose: (color: string) => void;
  onSelect: () => void;
  target: 'foreground' | 'background';
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tipOpen, setTipOpen] = useState(false);
  return (
    <Tooltip content={toolbarColorTooltip(target, color)} onOpenChange={(next) => setTipOpen(!pickerOpen && next)} open={!pickerOpen && tipOpen} side="bottom">
      <span
        className={clsx(frameClass, 'overflow-hidden rounded border', active ? 'border-accent shadow-[0_0_0_1px_var(--accent)]' : idleBorder)}
        onClick={onSelect}
      >
        <PickerSwatch fill hideLabel label={toolbarColorAriaLabel(target, color)} onChange={onChange} onClose={onClose} onOpenChange={(open) => { setPickerOpen(open); if (open) setTipOpen(false); }} value={color} />
      </span>
    </Tooltip>
  );
}

function pickerSampleSizeLabel(sampleSize: PickedColorReadout['sampleSize']): string {
  return sampleSize === 1 ? 'Point sample' : gridText(sampleSize) + ' average';
}

function pickerSourceLabel(source: PickedColorReadout['source']): string {
  return source === 'merged' ? 'Merged image' : 'Active layer';
}

function PinnedColorReadouts({
  compactEmpty = false,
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
  /** Essentials: an empty section is one line, with no explanatory paragraph or empty-state box. */
  compactEmpty?: boolean;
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
    <section aria-labelledby={headingId} className="rounded-floating bg-control-fill p-2.5" ref={sectionRef}>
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
            disabled={records.length === 0}
            label="Clear all saved picks"
            onClick={onClear}
            side="bottom"
            size="sm"
            tooltip={records.length === 0 ? 'No saved picks to clear' : 'Clear all saved picks'}
          >
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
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
        </div>
      </div>

      {compactEmpty && !lastPickedColor && records.length === 0 ? (
        <p className="mt-1 text-[11px] leading-4 text-muted">{COLOR_PANEL_MORE_COPY.pinnedEmpty}</p>
      ) : <>
        <p className="mt-1 text-[11px] leading-4 text-muted">
          {COLOR_PANEL_MORE_COPY.pinnedSnapshotNote}
        </p>

        {lastPickedColor ? (
          <div className="mt-2 flex items-center gap-2 rounded bg-panel px-2 py-1.5">
            {/* Decorative: the hex this swatch shows is the visible readout beside it,
                and a bare span is role=generic, where ARIA 1.2 prohibits naming. */}
            <span
              aria-hidden="true"
              className="h-5 w-5 shrink-0 rounded border border-border"
              style={{ backgroundColor: lastPickedColor.hex }}
            />
            <div className="min-w-0 flex-1">
              <div className="numeric truncate text-[11px] font-medium text-primary">{lastPickedColor.hex.toUpperCase()}</div>
              <div className="truncate text-[11px] text-muted">
                Last pick at ({lastPickedColor.x}, {lastPickedColor.y}) · {pickerSourceLabel(lastPickedColor.source)} · {pickerSampleSizeLabel(lastPickedColor.sampleSize)}
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-2 rounded border border-dashed border-border bg-panel px-2 py-2 text-[11px] leading-4 text-muted">
            {COLOR_PANEL_MORE_COPY.pinnedEmpty}
          </div>
        )}
      </>}

      {lastPickedColor ? <div className="mt-2 rounded bg-panel px-2 py-2">
        <p className="break-words text-[11px] leading-4 text-secondary">{pickerCaptureDescription(lastPickedColor, lastPickedColorContext)}</p>
        <SampleColorActions context={pickerCaptureDescription(lastPickedColor, lastPickedColorContext)} hex={lastPickedColor.hex}
          name={PALETTE_REVIEW_COPY.lastPick} onReview={onReviewSample} />
      </div> : null}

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
  const source = record.source === 'merged'
    ? 'Merged image'
    : record.layerName
      ? 'Layer: ' + record.layerName
      : 'Active layer';
  const document = record.documentName
    ? record.documentName + (record.documentRevision === null ? '' : ' · rev ' + record.documentRevision.toString())
    : 'Document identity unavailable';

  return (
    <li className="rounded bg-panel p-2">
      <div className="flex items-center gap-2">
        {/* Decorative: the hex is the visible readout in this same row. */}
        <span
          aria-hidden="true"
          className="h-6 w-6 shrink-0 rounded border border-border"
          style={{ backgroundColor: record.hex }}
        />
        <div className="min-w-0 flex-1">
          <input
            aria-label={'Rename saved pick ' + record.name}
            className="focus-ring h-7 w-full rounded bg-control-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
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
      <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 px-1 text-[11px] leading-4 text-muted">
        <span>{source}</span>
        <span>{pickerSampleSizeLabel(record.sampleSize)}</span>
        <span>{record.target === 'foreground' ? 'Foreground target' : 'Background target'}</span>
        <span title={record.documentId ?? undefined}>{document}</span>
      </div>
      <SampleColorActions context={pickerCaptureDescription(record, record)} hex={record.hex} name={record.name} onReview={onReviewSample} />
    </li>
  );
}

// ── 4. RGB and HSV Input Controls ─────────────────────────────────────────────

const SPECTRUM_NAVIGATION_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
const SPECTRUM_KEY_RUN_IDLE_MS = 700;

function ColorSpectrumControl({
  hsv,
  onBegin,
  onCancel,
  onChange,
  onCommit,
  target,
}: {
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
    <div aria-label="Color spectrum with saturation, value, and hue controls" className="rounded-floating bg-control-fill p-2.5" role="group">
      <Tooltip content={saturationValueMeta.tooltip} side="bottom">
        <button
          aria-label={saturationValueMeta.ariaLabel}
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={saturationPercent}
          aria-valuetext={`Saturation ${saturationPercent}%, brightness ${valuePercent}%`}
          className="focus-ring relative h-[clamp(24px,calc(17.78vh-104px),56px)] w-full cursor-crosshair overflow-hidden rounded border border-strong touch-none"
          onKeyDown={adjustSaturationValueWithKeyboard}
          onKeyUp={scheduleKeyRunEnd}
          onBlur={finishKeyRun}
          onPointerDown={beginSaturationValueDrag}
          onPointerMove={updateCapturedSaturationValueDrag}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={cancelDrag}
          onPointerUp={endDrag}
          role="slider"
          style={{
            background:
              'linear-gradient(to top, #000 0%, rgba(0,0,0,0) 100%), linear-gradient(to right, #fff 0%, rgba(255,255,255,0) 100%), ' +
              hueColor,
          }}
          type="button"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute h-2.5 w-2.5 rounded-full border border-white"
            style={{
              backgroundColor: activeColor,
              boxShadow: '0 0 0 1px rgba(0,0,0,0.85)',
              left: String(saturationValuePoint.x * 100) + '%',
              top: String(saturationValuePoint.y * 100) + '%',
              transform: 'translate(-50%, -50%)',
            }}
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
          // UX9 G4 class 6: the rail measured 161x12 on a fine pointer, under the 24px target
          // floor. The button is now a 24px hit box and the painted band is an inner span, so the
          // visible rail keeps its 12px desktop density inside a target that clears the floor. On
          // a coarse pointer the box is still 24 and the band fills it, which is byte-identical to
          // what shipped — the coarse tier already cleared the floor and raising it further would
          // push the panel's lower controls toward the fold.
          className="focus-ring relative mt-2 flex h-6 w-full cursor-ew-resize items-center touch-none"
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
          <span
            aria-hidden="true"
            className="pointer-events-none h-3 w-full rounded border border-strong bg-[linear-gradient(90deg,#ff0000,#ffff00,#00ff00,#00ffff,#0000ff,#ff00ff,#ff0000)] [@media(pointer:coarse)]:h-6"
          />
          {/* The rail is the only keyboard-free way to set hue, and it shipped 161x12 on the
              1024 touch tablet — the 44px coarse floor this file already honours for the saved
              swatch's delete badge never reached it. The fine-pointer path is byte-identical;
              only the coarse clauses are new. */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 h-4 w-1.5 rounded-full border border-white [@media(pointer:coarse)]:h-7 [@media(pointer:coarse)]:w-2"
            style={{
              backgroundColor: hueColor,
              boxShadow: '0 0 0 1px rgba(0,0,0,0.85)',
              left: String(hueUnit * 100) + '%',
              transform: 'translate(-50%, -50%)',
            }}
          />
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
  const copyMeta = colorContrastCopyMeta(foregroundColor, backgroundColor, ratioText, rating);
  const cssTokensMeta = colorContrastCssTokensMeta(foregroundColor, backgroundColor, ratioText, rating);
  const savePairMeta = colorContrastSavePairMeta(foregroundColor, backgroundColor);

  return (
    // `role="group"` is load-bearing, not decoration: a roleless div is role=generic,
    // where ARIA 1.2 prohibits naming, so the full sentence the manual documents
    // ("Foreground … on background … contrast 4.6:1, AA") was discarded. The group
    // role both restores that name and gives the four buttons inside it a named
    // container to be entered from.
    // A fixed `h-8` row held ~200px of content against 248px of panel, and nothing in it could
    // give: the chip pair has two fixed 12px children and every action is `shrink-0`. So the four
    // buttons were drawn ON the two chips that say which pair is being measured. The row now wraps
    // instead of overlapping, and the readout it exists to state — label, chips, ratio, rating —
    // stays together on the first line while the actions take the second.
    <div aria-label={meta.ariaLabel} className="flex min-h-8 flex-wrap items-center justify-between gap-y-1 rounded-floating bg-control-fill px-2 py-1 text-[11px]" role="group">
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
      <div className="ml-auto flex items-center gap-1.5">
        <TooltipIconButton
          className="border-border bg-panel hover:bg-hover"
          label={copyMeta.ariaLabel}
          onClick={onCopyContrast}
          side="bottom"
          size="sm"
          tooltip={copyMeta.tooltip}
        >
          <Copy aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <TooltipIconButton
          className="border-border bg-panel hover:bg-hover"
          label={cssTokensMeta.ariaLabel}
          onClick={onCopyCssTokens}
          side="bottom"
          size="sm"
          tooltip={cssTokensMeta.tooltip}
        >
          <Code2 aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <TooltipIconButton
          className="border-border bg-panel hover:bg-hover"
          label={savePairMeta.ariaLabel}
          onClick={onSavePair}
          side="bottom"
          size="sm"
          tooltip={savePairMeta.tooltip}
        >
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <TooltipIconButton
          className="border-border bg-panel hover:bg-hover"
          label={readableForegroundSuggestion.ariaLabel}
          onClick={() => onSetReadableForeground(readableForegroundSuggestion.color)}
          side="bottom"
          size="sm"
          tooltip={readableForegroundSuggestion.tooltip}
        >
          <Contrast aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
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
  target,
}: {
  activeColor: string;
  colors: string[];
  emptyLabel?: string;
  label: string;
  onSelect: (color: string) => void;
  target: ColorTarget;
}) {
  const roving = useSwatchGridRoving(colors, activeColor, 8);

  return (
    <div className="rounded-floating bg-control-fill p-2.5">
      <div className="mb-2 text-[11px] text-secondary">{label}</div>
      {colors.length > 0 ? (
        <div className="grid grid-cols-8 gap-1 [@media(pointer:coarse)]:grid-cols-4 [@media(pointer:coarse)]:gap-2">
          {colors.map((color, index) => {
            const swatchMeta = colorSwatchSelectMeta('palette color', color, target);

            return (
              <Tooltip content={swatchMeta.tooltip} key={color} side="bottom">
                <ColorSwatch
                  active={color === activeColor}
                  color={color}
                  label={swatchMeta.label}
                  onFocus={() => roving.setActiveKey(color)}
                  onKeyDown={(event) => roving.handleKeyDown(index, event)}
                  onSelect={() => onSelect(color)}
                  ref={roving.registerRef(color)}
                  tabIndex={color === roving.rovingKey ? 0 : -1}
                />
              </Tooltip>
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
  compactEmpty = false,
  onClear,
  onCopy,
  onCopyCssTokens,
  onSaveActive,
  onSaveAll,
  onSelect,
  target,
}: {
  activeColor: string;
  colors: string[];
  /** Essentials: an empty history is one line; the header keeps its actions. */
  compactEmpty?: boolean;
  onClear: () => void;
  onCopy: () => void;
  onCopyCssTokens: () => void;
  onSaveActive: () => void;
  onSaveAll: () => void;
  onSelect: (color: string) => void;
  target: ColorTarget;
}) {
  const emptyState = recentColorsEmptyState(activeColor, target);
  const canUseRecentColors = colors.length > 0;
  const copyMeta = recentColorsActionMeta('copy', colors.length);
  const copyCssTokensMeta = recentColorsActionMeta('css', colors.length);
  const saveMeta = recentColorsActionMeta('save', colors.length);
  const clearMeta = recentColorsActionMeta('clear', colors.length);
  const countMeta = recentColorsCountMeta(colors.length);
  const roving = useSwatchGridRoving(colors, activeColor, 8);

  return (
    <div className="rounded-floating bg-control-fill p-2.5">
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
          <TooltipIconButton disabled={!canUseRecentColors} label={copyMeta.label} onClick={onCopy} side="bottom" size="sm" tooltip={copyMeta.tooltip}>
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <TooltipIconButton disabled={!canUseRecentColors} label={copyCssTokensMeta.label} onClick={onCopyCssTokens} side="bottom" size="sm" tooltip={copyCssTokensMeta.tooltip}>
            <Code2 aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <TooltipIconButton disabled={!canUseRecentColors} label={saveMeta.label} onClick={onSaveAll} side="bottom" size="sm" tooltip={saveMeta.tooltip}>
            <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <TooltipIconButton disabled={!canUseRecentColors} label={clearMeta.label} onClick={onClear} side="bottom" size="sm" tooltip={clearMeta.tooltip}>
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
        </div>
      </div>
      {colors.length > 0 ? (
        <div className="grid grid-cols-8 gap-1 [@media(pointer:coarse)]:grid-cols-4 [@media(pointer:coarse)]:gap-2">
          {colors.map((color, index) => {
            const swatchMeta = recentColorSwatchMeta(color, index, target);

            return (
              <Tooltip content={swatchMeta.tooltip} key={color} side="bottom">
                <ColorSwatch
                  active={color === activeColor}
                  color={color}
                  label={swatchMeta.label}
                  onFocus={() => roving.setActiveKey(color)}
                  onKeyDown={(event) => roving.handleKeyDown(index, event)}
                  onSelect={() => onSelect(color)}
                  ref={roving.registerRef(color)}
                  tabIndex={color === roving.rovingKey ? 0 : -1}
                />
              </Tooltip>
            );
          })}
        </div>
      ) : compactEmpty ? (
        <p className="text-[11px] leading-4 text-muted">{emptyState.title}</p>
      ) : (
        <div className="rounded border border-dashed border-border bg-panel px-3 py-3 text-center">
          <History aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
          <div className="text-[12px] font-medium text-secondary">{emptyState.title}</div>
          <div className="mx-auto mt-1 max-w-[220px] text-[11px] leading-4 text-muted">{emptyState.body}</div>
          <Tooltip content={emptyState.saveTooltip} side="bottom">
            <button
              aria-label={emptyState.saveTooltip}
              className="btn btn-quiet focus-ring mo-press mx-auto mt-3 inline-flex h-7 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              onClick={onSaveActive}
              type="button"
            >
              <span aria-hidden="true" className="h-3.5 w-3.5 rounded-sm border border-border" style={{ backgroundColor: emptyState.previewColor }} />
              {emptyState.saveLabel}
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}

function SavedColorGrid({
  activeColor,
  canExtract,
  colors,
  compactEmpty = false,
  onAdd,
  onClear,
  onCopy,
  onCopyCssTokens,
  onDelete,
  onExtract,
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
  /** Essentials: an empty palette is one line, and Undo shows only while it can act. */
  compactEmpty?: boolean;
  onAdd: () => void;
  onClear: () => void;
  onCopy: () => void;
  onCopyCssTokens: () => void;
  onDelete: (color: string) => { evicted: readonly string[] };
  onExtract: (element: HTMLButtonElement) => void;
  onPaste: () => void;
  onSelect: (color: string) => void;
  onSort: () => void;
  onUndo: () => boolean;
  target: ColorTarget;
  undoAvailable: boolean;
}) {
  const undoButtonRef = useRef<HTMLButtonElement>(null);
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

  // The empty state's Save unmounts with the click that fills the palette; hand focus to the
  // colour it just saved (or Undo) so a keyboard user is not dropped on the page body.
  const pendingAddFocus = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const source = pendingAddFocus.current;
    pendingAddFocus.current = null;
    if (!source || colors.length === 0) return;
    const activeElement = source.ownerDocument.activeElement;
    if (activeElement !== source && activeElement !== source.ownerDocument.body) return;
    const saved = colors.includes(activeColor) ? activeColor : colors[0];
    (roving.refs.current.get(saved) ?? undoButtonRef.current)?.focus();
  }, [activeColor, colors, roving.refs]);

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
    roving.handleKeyDown(index, event);
  };

  const activeSaved = colors.includes(activeColor);
  const canClear = colors.length > 0;
  const canCopy = colors.length > 0;
  const canSort = colors.length > 1;
  const emptyState = savedPaletteEmptyState(activeColor);
  const capacityMeta = savedPaletteCapacityMeta(colors.length);
  const pasteMeta = savedPaletteActionMeta('paste', colors.length, activeColor, activeSaved);
  const clearMeta = savedPaletteActionMeta('clear', colors.length, activeColor, activeSaved);
  const copyMeta = savedPaletteActionMeta('copy', colors.length, activeColor, activeSaved);
  const copyCssTokensMeta = savedPaletteCssTokensMeta(colors.length);
  const sortMeta = savedPaletteActionMeta('sort', colors.length, activeColor, activeSaved);
  const saveMeta = savedPaletteActionMeta('save', colors.length, activeColor, activeSaved);
  const compactEmptyPalette = compactEmpty && colors.length === 0;
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const moreTrigger = useMemo(() => (
    <IconButton label="More palette actions" ref={moreTriggerRef} size="sm">
      <MoreHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
    </IconButton>
  ), []);
  const moreItems: DropdownItem[] = [
    {
      label: EXTRACTED_PALETTE_WORKFLOW_COPY.launch + '\u2026',
      disabled: !canExtract,
      disabledReason: canExtract ? undefined : 'Open an image to extract its colors',
      // The review is a dialog the menu's own close would pull focus out of; the workflow takes the
      // "..." trigger as its opener once the menu has closed, so Cancel returns focus there.
      managesFocusOnClose: true,
      opensDialog: true,
      onSelect: () => {
        window.setTimeout(() => {
          if (moreTriggerRef.current) onExtract(moreTriggerRef.current);
        }, 0);
      },
    },
    { label: pasteMeta.label, opensDialog: true, onSelect: withRememberedDialogOpener(onPaste) },
    { label: copyMeta.label, disabled: !canCopy, disabledReason: canCopy ? undefined : copyMeta.tooltip, onSelect: onCopy },
    { label: copyCssTokensMeta.label, disabled: !canCopy, disabledReason: canCopy ? undefined : copyCssTokensMeta.tooltip, onSelect: onCopyCssTokens },
    { label: sortMeta.label, disabled: !canSort, disabledReason: canSort ? undefined : sortMeta.tooltip, onSelect: onSort },
    { label: '-' },
    { label: canClear ? clearMeta.label + '\u2026' : clearMeta.label, disabled: !canClear, disabledReason: canClear ? undefined : clearMeta.tooltip, opensDialog: true, tone: 'danger', onSelect: withRememberedDialogOpener(onClear) },
  ];

  return (
    <div className="rounded-floating bg-control-fill p-2.5">
      {/* Two 28px actions (Add swatch and the "More palette actions" menu) and one 4px gap are 60px,
          so they share a line with the SAVED eyebrow and the capacity badge (~80) in 246px of card.
          The other six actions live in the menu; `flex-wrap` stays as the safety net. */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>Saved</div>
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
          <TooltipIconButton disabled={activeSaved} label={saveMeta.label} onClick={onAdd} side="bottom" size="sm" tooltip={saveMeta.tooltip}>
            <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <Dropdown
            align="end"
            items={moreItems}
            trigger={moreTrigger}
            triggerTooltip="More palette actions"
          />
        </div>
      </div>
      {compactEmptyPalette && !undoAvailable ? null : <Tooltip content={undoAvailable ? SAVED_PALETTE_UNDO_COPY.available : SAVED_PALETTE_UNDO_COPY.unavailable} side="bottom">
        <button
          aria-disabled={!undoAvailable || undefined}
          aria-label={SAVED_PALETTE_UNDO_COPY.label}
          className={clsx('btn btn-ghost focus-ring mo-press mb-2 flex min-h-7 w-full min-w-0 items-center justify-start gap-1.5 rounded px-1.5 py-1 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11')}
          onClick={() => { if (undoAvailable) onUndo(); }}
          ref={undoButtonRef}
          type="button"
        >
          <Undo2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          {SAVED_PALETTE_UNDO_COPY.action}
        </button>
      </Tooltip>}
      {colors.length > 0 ? (
        <div className="grid grid-cols-8 gap-1 [@media(pointer:coarse)]:grid-cols-4 [@media(pointer:coarse)]:gap-2">
          {colors.map((color, index) => {
            const swatchMeta = colorSwatchSelectMeta('saved color', color, target);
            const isRoving = color === roving.rovingKey;

            return (
              <div className="group relative" key={color}>
                <Tooltip content={swatchMeta.tooltip} side="bottom">
                  <ColorSwatch
                    active={color === activeColor}
                    color={color}
                    label={swatchMeta.label}
                    onFocus={() => roving.setActiveKey(color)}
                    onKeyDown={(event) => handleSavedSwatchKeyDown(color, index, event)}
                    onSelect={() => onSelect(color)}
                    ref={roving.registerRef(color)}
                    tabIndex={isRoving ? 0 : -1}
                  />
                </Tooltip>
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
      ) : compactEmptyPalette ? (
        <p className="text-[11px] leading-4 text-muted">{emptyState.title}</p>
      ) : (
        <div className="rounded border border-dashed border-border bg-panel px-3 py-3 text-center">
          <Palette aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
          <div className="text-[12px] font-medium text-secondary">{emptyState.title}</div>
          <div className="mx-auto mt-1 max-w-[220px] text-[11px] leading-4 text-muted">{emptyState.body}</div>
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            <button
              className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              onClick={(event) => {
                pendingAddFocus.current = event.currentTarget.ownerDocument.activeElement === event.currentTarget ? event.currentTarget : null;
                onAdd();
              }}
              type="button"
            >
              <span aria-hidden="true" className="h-3.5 w-3.5 rounded-sm border border-border" style={{ backgroundColor: emptyState.previewColor }} />
              {emptyState.saveLabel}
            </button>
            <button
              className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              onClick={onPaste}
              type="button"
            >
              <ClipboardPaste aria-hidden="true" className="h-3.5 w-3.5" />
              {emptyState.pasteLabel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 7. Harmony and Tone Suggestions ───────────────────────────────────────────

function ColorHarmonyGrid({
  activeColor,
  onCopyAll,
  onCopyCssTokens,
  onSaveAll,
  onSelect,
  swatches,
  target,
}: {
  activeColor: string;
  onCopyAll: (colors: string[]) => void;
  onCopyCssTokens: (colors: string[]) => void;
  onSaveAll: (colors: string[]) => void;
  onSelect: (color: string) => void;
  swatches: ColorHarmonySwatch[];
  target: ColorTarget;
}) {
  const copyMeta = generatedPaletteCopyMeta('harmony', swatches.length);
  const copyCssTokensMeta = generatedPaletteCssTokensMeta('harmony', swatches.length);
  const saveMeta = generatedPaletteSaveMeta('harmony', swatches.length);
  const swatchColors = swatches.map((swatch) => swatch.color);
  const swatchKeys = swatches.map((swatch) => swatch.id);
  const preferredKey = swatches.find((swatch) => swatch.color === activeColor)?.id ?? null;
  const roving = useSwatchGridRoving(swatchKeys, preferredKey, 5);

  return (
    <div className="rounded-floating bg-control-fill p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className={DIALOG_SECTION_LABEL_CLASS}>Harmony</div>
        <div className="flex items-center gap-1">
          <TooltipIconButton disabled={swatches.length === 0} label={copyMeta.label} onClick={() => onCopyAll(swatchColors)} side="bottom" size="sm" tooltip={copyMeta.tooltip}>
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <TooltipIconButton disabled={swatches.length === 0} label={copyCssTokensMeta.label} onClick={() => onCopyCssTokens(swatchColors)} side="bottom" size="sm" tooltip={copyCssTokensMeta.tooltip}>
            <Code2 aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <TooltipIconButton disabled={swatches.length === 0} label={saveMeta.label} onClick={() => onSaveAll(swatchColors)} side="bottom" size="sm" tooltip={saveMeta.tooltip}>
            <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
        </div>
      </div>
      <div className="grid grid-cols-5 gap-1 [@media(pointer:coarse)]:grid-cols-3 [@media(pointer:coarse)]:gap-2">
        {swatches.map((swatch, index) => {
          const swatchMeta = colorSwatchSelectMeta(swatch.label + ' color', swatch.color, target);

          return (
            <Tooltip content={swatchMeta.tooltip} key={swatch.id} side="bottom">
              <ColorSwatch
                active={swatch.color === activeColor}
                color={swatch.color}
                label={swatchMeta.label}
                onFocus={() => roving.setActiveKey(swatch.id)}
                onKeyDown={(event) => roving.handleKeyDown(index, event)}
                onSelect={() => onSelect(swatch.color)}
                ref={roving.registerRef(swatch.id)}
                tabIndex={swatch.id === roving.rovingKey ? 0 : -1}
              />
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}

function ColorToneGrid({
  activeColor,
  onCopyAll,
  onCopyCssTokens,
  onSaveAll,
  onSelect,
  swatches,
  target,
}: {
  activeColor: string;
  onCopyAll: (colors: string[]) => void;
  onCopyCssTokens: (colors: string[]) => void;
  onSaveAll: (colors: string[]) => void;
  onSelect: (color: string) => void;
  swatches: ColorToneSwatch[];
  target: ColorTarget;
}) {
  const copyMeta = generatedPaletteCopyMeta('tones', swatches.length);
  const copyCssTokensMeta = generatedPaletteCssTokensMeta('tones', swatches.length);
  const saveMeta = generatedPaletteSaveMeta('tones', swatches.length);
  const swatchColors = swatches.map((swatch) => swatch.color);
  const swatchKeys = swatches.map((swatch) => swatch.id);
  const preferredKey = swatches.find((swatch) => swatch.color === activeColor)?.id ?? null;
  const roving = useSwatchGridRoving(swatchKeys, preferredKey, 6);

  return (
    <div className="rounded-floating bg-control-fill p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className={DIALOG_SECTION_LABEL_CLASS}>Tints & Shades</div>
        <div className="flex items-center gap-1">
          <TooltipIconButton disabled={swatches.length === 0} label={copyMeta.label} onClick={() => onCopyAll(swatchColors)} side="bottom" size="sm" tooltip={copyMeta.tooltip}>
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <TooltipIconButton disabled={swatches.length === 0} label={copyCssTokensMeta.label} onClick={() => onCopyCssTokens(swatchColors)} side="bottom" size="sm" tooltip={copyCssTokensMeta.tooltip}>
            <Code2 aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <TooltipIconButton disabled={swatches.length === 0} label={saveMeta.label} onClick={() => onSaveAll(swatchColors)} side="bottom" size="sm" tooltip={saveMeta.tooltip}>
            <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
        </div>
      </div>
      <div className="grid grid-cols-6 gap-1 [@media(pointer:coarse)]:grid-cols-3 [@media(pointer:coarse)]:gap-2">
        {swatches.map((swatch, index) => {
          const swatchMeta = colorSwatchSelectMeta(swatch.label + ' color', swatch.color, target);

          return (
            <Tooltip content={swatchMeta.tooltip} key={swatch.id} side="bottom">
              <ColorSwatch
                active={swatch.color === activeColor}
                color={swatch.color}
                label={swatchMeta.label}
                onFocus={() => roving.setActiveKey(swatch.id)}
                onKeyDown={(event) => roving.handleKeyDown(index, event)}
                onSelect={() => onSelect(swatch.color)}
                ref={roving.registerRef(swatch.id)}
                tabIndex={swatch.id === roving.rovingKey ? 0 : -1}
              />
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}

// ── 8. Swatch and Target Primitives ───────────────────────────────────────────

interface ColorSwatchProps {
  active: boolean;
  color: string;
  label?: string;
  onFocus?: FocusEventHandler<HTMLButtonElement>;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
  onSelect: () => void;
  tabIndex?: number;
}

const ColorSwatch = forwardRef<HTMLButtonElement, ColorSwatchProps>(function ColorSwatch(
  { active, color, label, onFocus, onKeyDown, onSelect, tabIndex },
  ref,
) {
  return (
    <button
      aria-label={label ?? colorSwatchActionLabel('Use color', color)}
      aria-pressed={active}
      className={clsx(
        'focus-ring h-6 w-full rounded border transition-[border,box-shadow,transform] duration-150 ease-pro hover:scale-105 [@media(pointer:coarse)]:h-11',
        active ? 'border-accent shadow-[0_0_0_1px_var(--accent)]' : 'border-border',
      )}
      onClick={onSelect}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      ref={ref}
      style={{ backgroundColor: color }}
      tabIndex={tabIndex}
      type="button"
    />
  );
});

function ColorTargetButton({
  active,
  ariaLabel,
  color,
  label,
  onClick,
  tooltip,
}: {
  active: boolean;
  ariaLabel: string;
  color: string;
  label: string;
  onClick: () => void;
  tooltip: string;
}) {
  return (
    <Tooltip content={tooltip} side="bottom">
      <button
        aria-label={ariaLabel}
        aria-pressed={active}
        className={clsx(
          'focus-ring flex h-7 items-center gap-1.5 rounded px-2 text-[12px] transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:justify-center',
          active ? 'bg-accent-surface font-medium text-primary' : 'text-secondary hover:bg-hover hover:text-primary',
        )}
        onClick={onClick}
        type="button"
      >
        <span aria-hidden="true" className="h-3 w-3 rounded-sm border border-border" style={{ backgroundColor: color }} />
        {label}
      </button>
    </Tooltip>
  );
}
