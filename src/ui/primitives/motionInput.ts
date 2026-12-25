/**
 * Three facts about the last input that the stylesheet cannot know (docs/DESIGN_SYSTEM.md, Motion):
 * `data-mo-keys` on `<html>` while the keyboard is in use, so menus open at once for it (index.css); where the
 * pointer last went down, so a dialog grows from the control that opened it; and `data-mo-quiet` while the focus is
 * where the pointer put it. The browser rings such a control on any shortcut (holding Before rang the menu that was
 * clicked last) and when a menu hands the focus back; a ring is for keys that move the focus or use the control.
 */

/** A dialog that opens later than this was not opened by that click as far as the eye can tell; it grows from its centre. */
const ORIGIN_FRESH_MS = 1000;
const CENTRED_ENTRANCES = new Set(['dialog-in', 'palette-in']);
/** Keys that move the focus or use the control that has it. Every other key is a shortcut there. */
const FOCUS_KEYS = /^(?:Tab|Enter|Escape|Arrow\w+|Home|End|Page\w+|F6)$/;
/** Where letters are typed or pick a row, and surfaces that take the focus on arrival: their ring always shows. */
const RINGS_ALWAYS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]';

export function installMotionInput(doc: Document = document): () => void {
  const root = doc.documentElement;
  let point: { x: number; y: number; at: number } | null = null;
  const mark = (name: string, on: boolean) => { if (root.hasAttribute(name) !== on) root.toggleAttribute(name, on); };
  const keys = (on: boolean) => { mark('data-mo-keys', on); };
  const quiet = (on: boolean) => { mark('data-mo-quiet', on); };
  let focusCameByKeys = false;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Shift' || event.key === 'Control' || event.key === 'Alt' || event.key === 'Meta') return;
    point = null;
    keys(true);
    const { target } = event;
    // Space presses a control, and on the canvas it is the key that moves the photo.
    const usesControl = FOCUS_KEYS.test(event.key) || (event.key === ' ' && target instanceof Element && target !== doc.body && target.id !== 'canvas-workspace');
    if (usesControl) quiet(false);
    else if (!focusCameByKeys && !(target instanceof Element && target.closest(RINGS_ALWAYS))) quiet(true);
  };
  const onFocusIn = ({ target }: FocusEvent) => {
    if (!(target instanceof Element)) return;
    if (target.closest(RINGS_ALWAYS)) quiet(false);
    // Focus that a shortcut hands back (the divider, after a held Before) is no more the keyboard's than it was.
    focusCameByKeys = root.hasAttribute('data-mo-keys') && !root.hasAttribute('data-mo-quiet');
    if (!focusCameByKeys && !target.closest(RINGS_ALWAYS)) quiet(true);
  };
  const onPointerDown = (event: PointerEvent) => {
    point = { x: event.clientX, y: event.clientY, at: event.timeStamp };
    keys(false);
  };
  const onPointerMove = () => { keys(false); };
  // The start event reaches us a frame after the entrance began, while the surface is still transparent, so moving its
  // origin here is not seen. Reading it here also covers every dialog without each one having to ask.
  const onAnimationStart = (event: AnimationEvent) => {
    const surface = event.target;
    if (!CENTRED_ENTRANCES.has(event.animationName) || !(surface instanceof HTMLElement)) return;
    if (!point || event.timeStamp - point.at > ORIGIN_FRESH_MS) { surface.style.transformOrigin = ''; return; }
    // Scaling about the centre leaves the centre where it is, so the full-size box follows from it.
    const box = surface.getBoundingClientRect();
    const x = point.x - (box.left + box.width / 2) + surface.offsetWidth / 2;
    const y = point.y - (box.top + box.height / 2) + surface.offsetHeight / 2;
    surface.style.transformOrigin = `${String(Math.round(x))}px ${String(Math.round(y))}px`;
  };

  const options = { capture: true, passive: true } as const;
  doc.addEventListener('keydown', onKeyDown, options);
  doc.addEventListener('pointerdown', onPointerDown, options);
  doc.addEventListener('pointermove', onPointerMove, options);
  doc.addEventListener('focusin', onFocusIn, options);
  doc.addEventListener('animationstart', onAnimationStart, options);
  return () => {
    doc.removeEventListener('keydown', onKeyDown, options);
    doc.removeEventListener('pointerdown', onPointerDown, options);
    doc.removeEventListener('pointermove', onPointerMove, options);
    doc.removeEventListener('focusin', onFocusIn, options);
    doc.removeEventListener('animationstart', onAnimationStart, options);
    keys(false);
    quiet(false);
  };
}
