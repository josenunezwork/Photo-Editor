export const LAZY_SURFACE_COPY = {
  message: (name: string) => `Couldn't load ${name}. Check your connection and try again.`,
  broken: (name: string) => `${name} stopped working. Your work is still open. Close this, then open ${name} again.`,
  updated: 'The editor was updated. Reload to continue.',
  retry: 'Try Again',
  reload: 'Reload the Editor',
  unsafeReload: 'Reload and Risk Unsaved Work',
  loss: 'A fresh recovery checkpoint cannot be guaranteed here. Save your projects before reloading. Unsaved changes, Undo history, and full color precision may be lost.',
  checkpoint: 'Recovery restores 8-bit pixels without Undo history. Save your projects to preserve the full document.',
  saved: 'Your work is saved and will be offered back after the reload.',
  failed: (names: readonly string[]) => `Could not save: ${names.map((name) => `“${name}”`).join(', ')}.`,
  saving: 'Writing recovery checkpoint…',
  close: 'Close',
};
