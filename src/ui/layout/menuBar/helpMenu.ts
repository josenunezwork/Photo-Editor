import { APP_NAME } from '@/lib/brand';
import { SHORTCUTS } from '@/lib/shell/keymap';

import { useManualStore } from './manualStore';
import { WHATS_NEW_COPY } from './whatsNewCopy';
import { useWhatsNewStore } from './whatsNewStore';
import type { WorkspaceMenu } from './workspaceMenu';

/** The Help menu's rows. */
export function helpMenu({ setAboutDialogOpen, setShortcutsDialogOpen }: {
  readonly setAboutDialogOpen: (open: boolean) => void; readonly setShortcutsDialogOpen: (open: boolean) => void;
}): WorkspaceMenu {
  return {
    label: 'Help',
    items: [
      { label: 'Manual', commandId: 'editor.help.manual', humanOnly: true, sideEffect: 'view', opensDialog: true, onSelect: () => useManualStore.getState().setOpen(true) },
      { label: WHATS_NEW_COPY.title, commandId: 'editor.help.whats-new', humanOnly: true, sideEffect: 'view', opensDialog: true, onSelect: () => useWhatsNewStore.getState().setOpen(true) },
      { label: 'Keyboard Shortcuts', opensDialog: true, shortcut: SHORTCUTS.keyboardShortcuts, onSelect: () => setShortcutsDialogOpen(true) },
      { label: `About ${APP_NAME}`, commandId: 'editor.help.about-gimpshop-web', opensDialog: true, onSelect: () => setAboutDialogOpen(true) },
    ],
  };
}
