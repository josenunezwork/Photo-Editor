import { useCallback, useState } from 'react';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { recordAppliedPhotoAction } from '@/lib/shell/repeatLastFilter';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { WholeLayerFilterActions } from '@/ui/canvas/pixelOps/wholeLayerFilterActions';
import { endFilterApply, rememberedFilterDialogValues } from '@/ui/dialogs/filterDialogSessionMemory';
import { filterStartValues, markGrowth } from '@/ui/dialogs/filterPatternSize';
import { filterTitle } from '@/ui/layout/menuBar/workspaceMenu';

/** The menu bar's filter windows: the one for a photo action's settings, and All Filters. */
export function useFilterDialog(actions: CanvasActions | null) {
  const [filterGalleryOpen, setFilterGalleryOpen] = useState(false);
  // One piece of state for every photo action: the dialog is drawn from the filter's own descriptors.
  const [filterDialog, setFilterDialog] = useState<{ method: string; label: string } | null>(null);
  const [filterDialogValues, setFilterDialogValues] = useState<EditorCommandParameters>({});

  /** Opens the parameter dialog for one photo action, seeded with what was last applied for it this session, else its defaults. */
  const openFilterDialog = useCallback((method: string, label: string) => {
    const growth = markGrowth(useEditorStore.getState().document);
    setFilterDialogValues(rememberedFilterDialogValues(method, growth) ?? filterStartValues(method, growth));
    setFilterDialog({ method, label });
  }, []);

  /** Applies the open photo action. The dialog closes first, so the canvas shows its own spinner. */
  const submitFilterDialog = useCallback(() => {
    const open = filterDialog;
    if (!open) return;
    const values = filterDialogValues;
    setFilterDialog(null);
    const filterActions = actions as Partial<WholeLayerFilterActions> | null;
    const run = filterActions?.[open.method as keyof WholeLayerFilterActions];
    let appliedOk = false;
    void Promise.resolve(run?.(undefined, values, 'selection')).then((outcome) => {
      appliedOk = outcome?.status === 'applied';
      if (appliedOk) recordAppliedPhotoAction(open.method, filterTitle(open.label), values);
    }).finally(() => endFilterApply(appliedOk));
  }, [actions, filterDialog, filterDialogValues]);

  return { filterDialog, filterDialogValues, filterGalleryOpen, openFilterDialog, setFilterDialog, setFilterDialogValues, setFilterGalleryOpen, submitFilterDialog };
}
