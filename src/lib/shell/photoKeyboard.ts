/**
 * Focus for the photo without the keyboard ring: the ring is for Skip to canvas and Escape in Ask. lib.dom does not
 * list `focusVisible` yet, so the widened constant passes it through.
 */
const PHOTO_FOCUS: FocusOptions & { readonly focusVisible: false } = { preventScroll: true, focusVisible: false };

/** Puts the keyboard on the photo. False with no canvas, or while the Hub or a busy shell covers it. */
export function givePhotoTheKeyboard(): boolean {
  const workspace = document.getElementById('canvas-workspace');
  if (!workspace || workspace.closest('[inert]')) return false;
  workspace.focus(PHOTO_FOCUS);
  return true;
}

/** Whether a control sits in the options row or the panels. A popover opened from them is portalled out: it keeps its own keys. */
export function isBesidePhoto(control: Element): boolean {
  return control.closest('[data-tool-options-bar], #editor-panel-dock') !== null;
}
