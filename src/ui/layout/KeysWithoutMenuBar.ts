import { useGlobalKeymap } from '@/lib/shell/keymap';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';

const noDialog = (): void => undefined;
const NO_MENU_BAR_DIALOGS: Parameters<typeof useGlobalKeymap>[1] = {
  toggleCommandPalette: noDialog,
  toggleShortcuts: noDialog,
  openNewDocument: noDialog,
  openNewLayer: noDialog,
  openExport: noDialog,
  openMergeDown: noDialog,
  copyEditorHandoffPack: noDialog,
};

/**
 * The Menu Bar mounts the editor's only keymap, so a broken one would take Save and Undo with it while the
 * person goes on editing. The dialogs live in the Menu Bar too, so the keys that open one do nothing.
 */
export function KeysWithoutMenuBar() {
  useGlobalKeymap(useOptionalCanvasActions(), NO_MENU_BAR_DIALOGS);
  return null;
}
