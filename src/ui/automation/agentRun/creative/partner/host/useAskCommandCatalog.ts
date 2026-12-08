import { useSyncExternalStore } from 'react';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';

/**
 * The menu's registered commands, re-read only when the menu registers or releases a list. Ask used to re-read
 * on every editor store change, so each canvas pointer move (the cursor lives in the store) re-rendered the panel.
 */
export function useAskCommandCatalog() {
  const registry = useEditorCommandRegistry();
  const commands: readonly PaletteCommand[] = useSyncExternalStore(registry.subscribe, registry.getCommands, registry.getCommands);
  return { commands, getCommands: registry.getCommands };
}
