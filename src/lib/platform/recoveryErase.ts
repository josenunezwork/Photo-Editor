let erases = 0;
let toldByAnotherWindow = false;
globalThis.addEventListener?.('gimpshop:workspace-erase', (event) => {
  erases += 1;
  toldByAnotherWindow ||= (event as CustomEvent<unknown>).detail === 'elsewhere';
});

/**
 * Another window erased the workspace. It deletes a moment later, and takes with it whatever is stored until then, so this
 * window stores no copy until it is reloaded. The window that erases goes on, without a reload, once a person signs in again.
 */
export const erasedElsewhere = (): boolean => toldByAnotherWindow;

/** Asked during a write that began now: false once an erase came, which its copy would not outlive. */
export function watchForErase(): () => boolean {
  const before = erases;
  return () => !toldByAnotherWindow && erases === before;
}
