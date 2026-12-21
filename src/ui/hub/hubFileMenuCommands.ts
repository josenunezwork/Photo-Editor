import { supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { getPlatformHost } from '@/lib/platform/host/platformHost';

/**
 * The Project Hub's own "New Project" and "Import Folder…" handlers, published by the mounted
 * `ProjectHub` so the menu bar's hub-only File rows run the very functions Start's buttons run.
 * The menu never rebuilds either flow: a second copy would drift from the buttons (navigation,
 * create-dialog focus, folder-import toasts). `importFolder` is null where Start hides its button.
 */
export interface HubFileMenuCommands {
  readonly importFolder: (() => void) | null;
  readonly newProject: () => void;
}

let current: HubFileMenuCommands | null = null;
const listeners = new Set<() => void>();

/** Start shows "Import Folder…" only where a folder can be picked: the browser picker or the desktop shell's own. */
export function canImportFolderAsProject(): boolean {
  return supportsDirectoryPicker() || getPlatformHost().folders !== null;
}

/** Publishes the hub's handlers; the returned function withdraws them only if they are still the current ones. */
export function publishHubFileMenuCommands(commands: HubFileMenuCommands): () => void {
  current = commands;
  listeners.forEach(listener => listener());
  return () => {
    if (current !== commands) return;
    current = null;
    listeners.forEach(listener => listener());
  };
}

export function getHubFileMenuCommands(): HubFileMenuCommands | null {
  return current;
}

export function subscribeHubFileMenuCommands(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
