import { SHORTCUTS } from '@/lib/shell/keymap';
import { WHATS_NEW_COPY } from '@/ui/whatsNew/whatsNewCopy';
import { useWhatsNewStore } from '@/ui/whatsNew/whatsNewStore';

import type { WorkspaceMenu } from './workspaceMenu';

/** The Help menu's rows. */
export function helpMenu({ setAboutDialogOpen, setShortcutsDialogOpen }: {
  readonly setAboutDialogOpen: (open: boolean) => void; readonly setShortcutsDialogOpen: (open: boolean) => void;
}): WorkspaceMenu {
  return {
    label: 'Help',
    items: [
      { label: WHATS_NEW_COPY.title, commandId: 'editor.help.whats-new', humanOnly: true, sideEffect: 'view', opensDialog: true, onSelect: () => useWhatsNewStore.getState().setOpen(true) },
      { label: 'Keyboard Shortcuts', opensDialog: true, shortcut: SHORTCUTS.keyboardShortcuts, onSelect: () => setShortcutsDialogOpen(true) },
      { label: 'About GIMPshop Web', opensDialog: true, onSelect: () => setAboutDialogOpen(true) },
    ],
  };
}
