import { useEffect, useState } from 'react';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { useEditorStore } from '@/state/editorStore';
import { useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';

/** Read after the menu's layout effect registers availability for the latest editor state. */
export function useAskCommandCatalog() {
  const registry = useEditorCommandRegistry();
  const editor = useEditorStore();
  const [commands, setCommands] = useState<readonly PaletteCommand[]>([]);
  useEffect(() => { setCommands(registry.getCommands()); }, [editor, registry]);
  return { commands, getCommands: registry.getCommands };
}
