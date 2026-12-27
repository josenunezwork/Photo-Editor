import { useCallback } from 'react';

import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboard/clipboardText';
import { activeLayerOf } from '@/model/Layer';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { selectionStatusCopyText } from '@/lib/selection/selectionBarCopy';
import { navigatorFitRectViewport, navigatorViewCopyPayload, type NavigatorRect } from '@/lib/shell/navigator';
import { useEditorStore } from '@/state/editorStore';
import type { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { photoMenusForRow } from '@/ui/layout/menuBar/lazyPhotoMenus';

/** The menu's view-fitting and status-copy commands: selection status, fit-to-target, Navigator and workspace summaries. */
export function useViewAndStatusCommands(actions: ReturnType<typeof useCanvasActions>) {
  const copySelectionStatus = useCallback(() => {
    const state = useEditorStore.getState();
    const selection = state.document?.selection ?? null;

    if (!selection?.bounds) {
      actions?.showToast('Make a selection before copying selection status.', 'refused');
      return;
    }

    void copyTextToClipboard(selectionStatusCopyText(selection))
      .then(() => actions?.showToast('Copied selection status', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy selection status.'), 'error');
      });
  }, [actions]);

  const fitViewToTarget = useCallback((target: NavigatorRect | null) => {
    if (!target) {
      return;
    }

    const state = useEditorStore.getState();
    const currentDocument = state.document;
    if (!currentDocument) {
      return;
    }

    const nextViewport = navigatorFitRectViewport(
      target,
      currentDocument.width,
      currentDocument.height,
      state.canvasSize.width,
      state.canvasSize.height,
    );
    if (!nextViewport) {
      return;
    }

    state.setViewport(nextViewport);
  }, []);

  const fitViewToSelection = useCallback(() => {
    fitViewToTarget(useEditorStore.getState().document?.selection?.bounds ?? null);
  }, [fitViewToTarget]);

  const fitViewToActiveLayer = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = activeLayerOf(currentDocument);
    if (!layer || layer.type === 'group') {
      return;
    }

    fitViewToTarget(layerContentBounds(layer));
  }, [fitViewToTarget]);

  const copyNavigatorViewSummary = useCallback(() => {
    const state = useEditorStore.getState();
    const currentDocument = state.document;

    if (!currentDocument) {
      actions?.showToast('Open or create a document before copying Navigator view summary.', 'refused');
      return;
    }

    const payload = navigatorViewCopyPayload(
      currentDocument.width,
      currentDocument.height,
      state.canvasSize.width,
      state.canvasSize.height,
      state.viewport,
      { documentName: currentDocument.name },
    );

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy Navigator view summary.'), 'error');
      });
  }, [actions]);

  const copyWorkspaceSummary = useCallback(() => {
    const state = useEditorStore.getState();
    const payload = photoMenusForRow(actions)?.workspaceSummaryPayload({
      activeEssentialPanel: state.activeEssentialPanel,
      collapsedPanels: state.collapsedPanels,
      compareEffectsEnabled: state.compareEffectsEnabled,
      compareEffectsPeek: state.compareEffectsPeek,
      compareEffectsSplit: state.compareEffectsSplit,
      experienceMode: state.experienceMode,
      hiddenPanels: state.hiddenPanels,
      panelOrder: state.panelOrder,
      panelWidth: state.panelWidth,
      showPanels: state.showPanels,
      showPixelGrid: state.showPixelGrid,
      showRulers: state.showRulers,
      showPerfHud: state.showPerfHud,
      showGuides: state.showGuides,
      snapToGuides: state.snapToGuides,
    });
    if (!payload) return;

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy workspace summary.'), 'error');
      });
  }, [actions]);

  return {
    copySelectionStatus,
    fitViewToSelection,
    fitViewToActiveLayer,
    copyNavigatorViewSummary,
    copyWorkspaceSummary,
  };
}
