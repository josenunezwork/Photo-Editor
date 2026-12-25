import { useCallback } from 'react';

import { clipboardErrorMessage, copyPaletteToClipboard, copyTextToClipboard, readPaletteFromClipboard } from '@/lib/clipboard/clipboardText';
import { SAVED_PALETTE_SAVE_UNCONFIRMED_COPY, savedPaletteCssTokensText, savedPaletteReceiptMessage } from '@/lib/shell/savedColors';
import { useEditorStore } from '@/state/editorStore';
import type { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** The menu's saved-palette and recent-colors commands: save, copy, paste, sort, undo and clear. */
export function usePaletteCommands(actions: ReturnType<typeof useCanvasActions>) {
  const clearRecentColors = useEditorStore((state) => state.clearRecentColors);
  /** Says what changed in the saved palette, or that the browser refused to store it. */
  const reportPaletteChange = useCallback((change: () => string) => {
    let message: string;
    try { message = change(); }
    catch { actions?.showToast(SAVED_PALETTE_SAVE_UNCONFIRMED_COPY, 'error'); return; }
    actions?.showToast(message, 'success');
  }, [actions]);
  const saveContrastPair = useCallback(() => {
    const state = useEditorStore.getState();

    reportPaletteChange(() => savedPaletteReceiptMessage(state.addSavedColors([state.foregroundColor, state.backgroundColor])));
  }, [reportPaletteChange]);
  const copySavedPaletteCssTokens = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.savedColors.length === 0) {
      actions?.showToast('Save colors before copying palette CSS tokens.', 'refused');
      return;
    }

    void copyTextToClipboard(savedPaletteCssTokensText(state.savedColors))
      .then(() => actions?.showToast('Copied saved palette CSS tokens', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy saved palette CSS tokens.'), 'error');
      });
  }, [actions]);
  const copySavedPalette = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.savedColors.length === 0) {
      actions?.showToast('Save colors before copying the saved palette.', 'refused');
      return;
    }

    void copyPaletteToClipboard(state.savedColors)
      .then((count) => actions?.showToast('Copied ' + count.toString() + ' saved ' + (count === 1 ? 'color' : 'colors'), 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy saved palette.'), 'error');
      });
  }, [actions]);
  const pasteSavedPalette = useCallback(() => {
    void readPaletteFromClipboard()
      .then((colors) => {
        actions?.showToast(savedPaletteReceiptMessage(useEditorStore.getState().addSavedColors(colors)), 'success');
      })
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not paste HEX/CSS palette.'), 'error');
      });
  }, [actions]);
  const copyRecentColors = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.recentColors.length === 0) {
      actions?.showToast('Pick, paste, or edit colors before copying recent colors.', 'refused');
      return;
    }

    void copyPaletteToClipboard(state.recentColors)
      .then((count) => actions?.showToast('Copied ' + count.toString() + ' recent ' + (count === 1 ? 'color' : 'colors'), 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy recent colors.'), 'error');
      });
  }, [actions]);
  const copyRecentColorCssTokens = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.recentColors.length === 0) {
      actions?.showToast('Pick, paste, or edit colors before copying recent color CSS tokens.', 'refused');
      return;
    }

    void copyTextToClipboard(savedPaletteCssTokensText(state.recentColors))
      .then(() => actions?.showToast('Copied recent color CSS tokens', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy recent color CSS tokens.'), 'error');
      });
  }, [actions]);
  const saveRecentColors = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.recentColors.length === 0) {
      actions?.showToast('Pick, paste, or edit colors before saving recent colors.', 'refused');
      return;
    }

    reportPaletteChange(() => savedPaletteReceiptMessage(state.addSavedColors(state.recentColors)));
  }, [actions, reportPaletteChange]);
  const clearRecentColorsFromMenu = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.recentColors.length === 0) {
      actions?.showToast('No recent colors to clear.', 'refused');
      return;
    }

    clearRecentColors();
    actions?.showToast('Cleared recent colors', 'success');
  }, [actions, clearRecentColors]);
  const sortSavedPalette = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.savedColors.length <= 1) {
      actions?.showToast('Save at least 2 colors before sorting the palette.', 'refused');
      return;
    }

    reportPaletteChange(() => {
      const { retained } = state.sortSavedColorsByHue();
      return retained.length.toString() + ' retained ' + (retained.length === 1 ? 'color' : 'colors') + ' sorted by hue';
    });
  }, [actions, reportPaletteChange]);
  const undoSavedPaletteChange = useCallback(() => {
    if (useEditorStore.getState().undoSavedPaletteChange()) {
      actions?.showToast('Restored the previous saved palette', 'success');
    }
  }, [actions]);

  return {
    saveContrastPair,
    copySavedPaletteCssTokens,
    copySavedPalette,
    pasteSavedPalette,
    copyRecentColors,
    copyRecentColorCssTokens,
    saveRecentColors,
    clearRecentColorsFromMenu,
    sortSavedPalette,
    undoSavedPaletteChange,
  };
}
