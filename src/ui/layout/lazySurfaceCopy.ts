export const LAZY_SURFACE_COPY = {
  message: (name: string) => `Couldn't load ${name}. Check your connection and try again.`,
  broken: (name: string) => `${name} stopped working. Your work is still open. Close this, then open ${name} again.`,
  updated: 'The editor was updated, so this part needs a reload to open.',
  stillFailing: (name: string) => `${name} still couldn't load, so the editor needs a reload to get it.`,
  retry: 'Try Again',
  reloadToUpdate: 'Reload to Update',
  unsafeReload: 'Reload and Risk Unsaved Work',
  loss: 'Your open work could not be saved for the reload, so save your projects first or unsaved changes and Undo history may be lost.',
  saved: 'Your open work is saved and will be offered back after the reload, without its Undo history.',
  failed: (names: readonly string[]) => `Could not save ${names.map((name) => `“${name}”`).join(', ')}, so save ${names.length === 1 ? 'it' : 'them'} first or unsaved changes and Undo history may be lost.`,
  saving: 'Saving your open work…',
  close: 'Close',
};
