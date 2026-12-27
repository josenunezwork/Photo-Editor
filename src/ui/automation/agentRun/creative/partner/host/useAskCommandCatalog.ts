import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { loadCommandReader } from '@/lib/command/learned/loadCommandReader';
import { samePaletteCommandData } from '@/lib/command/paletteCommandData';
import { useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';

/**
 * The menu's registered commands, re-read only when the menu registers or releases a list. Ask used to re-read
 * on every editor store change, so each canvas pointer move (the cursor lives in the store) re-rendered the panel.
 *
 * The menu bar re-registers a rebuilt list on most editor changes (a colour, a panel tab, a layer click), usually
 * with the same commands in new objects. `commands` keeps its identity until the list's data changes, so Ask does
 * not re-render for a rebuild that changed nothing it shows; anything that runs a command reads `getCommands()`,
 * whose closures are current.
 */
export function useAskCommandCatalog() {
  const registry = useEditorCommandRegistry();
  const kept = useRef<{ source: readonly PaletteCommand[]; commands: readonly PaletteCommand[] } | null>(null);
  const read = useCallback((): readonly PaletteCommand[] => {
    const source: readonly PaletteCommand[] = registry.getCommands();
    const previous = kept.current;
    if (previous && (previous.source === source || samePaletteCommandData(previous.commands, source))) {
      previous.source = source;
      return previous.commands;
    }
    kept.current = { source, commands: source };
    return source;
  }, [registry]);
  const registered = useSyncExternalStore(registry.subscribe, read, read);
  const [learned, setLearned] = useState(false);
  useEffect(() => {
    let open = true;
    void loadCommandReader().then(ready => { if (open && ready) setLearned(true); });
    return () => { open = false; };
  }, []);
  // A new list, so that words sent before the learned reader was there are read once more.
  const commands = useMemo(() => (learned ? [...registered] : registered), [learned, registered]);
  return { commands, getCommands: registry.getCommands };
}
