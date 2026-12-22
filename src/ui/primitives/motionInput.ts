/**
 * Two facts about the last input that the stylesheet cannot know (docs/DESIGN_SYSTEM.md, Motion):
 * `data-mo-keys` on `<html>` while the keyboard is in use, so menus open at once for it (index.css), and where the
 * pointer last went down, so a dialog grows from the control that opened it.
 */

/** A dialog that opens later than this was not opened by that click as far as the eye can tell; it grows from its centre. */
const ORIGIN_FRESH_MS = 1000;
const CENTRED_ENTRANCES = new Set(['dialog-in', 'palette-in']);

export function installMotionInput(doc: Document = document): () => void {
  const root = doc.documentElement;
  let point: { x: number; y: number; at: number } | null = null;
  const keys = (on: boolean) => { if (root.hasAttribute('data-mo-keys') !== on) root.toggleAttribute('data-mo-keys', on); };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Shift' || event.key === 'Control' || event.key === 'Alt' || event.key === 'Meta') return;
    point = null;
    keys(true);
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
  doc.addEventListener('animationstart', onAnimationStart, options);
  return () => {
    doc.removeEventListener('keydown', onKeyDown, options);
    doc.removeEventListener('pointerdown', onPointerDown, options);
    doc.removeEventListener('pointermove', onPointerMove, options);
    doc.removeEventListener('animationstart', onAnimationStart, options);
    keys(false);
  };
}
