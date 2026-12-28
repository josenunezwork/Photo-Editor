import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { loadCommandReader } from '@/lib/command/learned/loadCommandReader';
import { samePaletteCommandData } from '@/lib/command/paletteCommandData';
import { useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';
import { personCommands } from '@/ui/layout/menuBar/personCommands';

/**
 * The menu's registered commands, re-read only when the menu registers or releases a list. Ask used to re-read
 * on every editor store change, so each canvas pointer move (the cursor lives in the store) re-rendered the panel.
 *
 * The menu bar re-registers a rebuilt list on most editor changes (a colour, a panel tab, a layer click), usually
 * with the same commands in new objects. `commands` keeps its identity until the list's data changes, so Ask does
 * not re-render for a rebuild that changed nothing it shows; anything that runs a command reads `getCommands()`,
 * whose closures are current.
 *
 * Beside them stand the windows only a person opens (`opensWindow`). They come from the person's own list, so the registry,
 * which programs read, stays without them; Ask runs none of these by itself.
 */
export function useAskCommandCatalog() {
  const registry = useEditorCommandRegistry();
  const joined = useRef<{ registered: readonly PaletteCommand[]; person: readonly PaletteCommand[]; all: readonly PaletteCommand[] } | null>(null);
  const getCommands = useCallback((): readonly PaletteCommand[] => {
    const registered: readonly PaletteCommand[] = registry.getCommands(), person = personCommands.get();
    if (joined.current?.registered !== registered || joined.current.person !== person) {
      const windows = registered.length === 0 ? [] : person.filter(command => command.opensWindow);
      joined.current = { registered, person, all: windows.length === 0 ? registered : [...registered, ...windows] };
    }
    return joined.current.all;
  }, [registry]);
  const subscribe = useCallback((listener: () => void) => {
    const releases = [registry.subscribe(listener), personCommands.subscribe(listener)];
    return () => { for (const release of releases) release(); };
  }, [registry]);
  const kept = useRef<{ source: readonly PaletteCommand[]; commands: readonly PaletteCommand[] } | null>(null);
  const read = useCallback((): readonly PaletteCommand[] => {
    const source = getCommands();
    const previous = kept.current;
    if (previous && (previous.source === source || samePaletteCommandData(previous.commands, source))) {
      previous.source = source;
      return previous.commands;
    }
    kept.current = { source, commands: source };
    return source;
  }, [getCommands]);
  const registered = useSyncExternalStore(subscribe, read, read);
  const [learned, setLearned] = useState(false);
  useEffect(() => {
    let open = true;
    void loadCommandReader().then(ready => { if (open && ready) setLearned(true); });
    return () => { open = false; };
  }, []);
  // A new list, so that words sent before the learned reader was there are read once more.
  const commands = useMemo(() => (learned ? [...registered] : registered), [learned, registered]);
  return { commands, getCommands };
}
