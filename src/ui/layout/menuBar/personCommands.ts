import type { PaletteCommand } from '@/lib/command/commandPaletteCore';

let commands: readonly PaletteCommand[] = [];
const listeners = new Set<() => void>();

/**
 * The menus' commands as a person has them, those only a person may run included. For the Mac app's system menu bar, and for
 * the buttons Ask shows for windows (`opensWindow`): agents and automation read `EditorCommandRegistry`, which must never be filled from here.
 */
export const personCommands = {
  get: () => commands,
  publish: (next: readonly PaletteCommand[]) => {
    commands = next;
    for (const listener of [...listeners]) listener();
  },
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
