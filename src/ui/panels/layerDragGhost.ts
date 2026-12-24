/**
 * The picture that follows the pointer while layers are dragged: a small plate with the thumbnail and name. The
 * browser's own is a see-through copy of the whole row, buttons and selection wash included.
 */
export function setLayerDragGhost(event: { readonly dataTransfer: DataTransfer; readonly currentTarget: HTMLElement }, name: string, count: number): void {
  if (typeof event.dataTransfer.setDragImage !== 'function') return;
  const { ownerDocument } = event.currentTarget;
  const plate = ownerDocument.createElement('div');
  plate.className = 'pointer-events-none fixed left-0 top-0 flex w-max max-w-[220px] items-center gap-2 rounded bg-elevated py-1 pl-1 pr-2.5 text-[12px] font-medium text-primary ring-1 ring-inset ring-strong';
  plate.setAttribute('aria-hidden', 'true');
  // Off screen, not hidden: the browser takes its picture from what is laid out.
  plate.style.transform = 'translateX(-200vw)';
  const tile = event.currentTarget.querySelector('[data-layer-cell="pixels"]')?.firstElementChild?.cloneNode(true);
  if (tile) {
    const frame = ownerDocument.createElement('span');
    frame.className = 'grid h-7 w-8 shrink-0 place-items-center overflow-hidden rounded bg-control-fill';
    frame.append(tile);
    plate.append(frame);
  }
  const label = ownerDocument.createElement('span');
  label.className = 'truncate';
  label.textContent = name;
  plate.append(label);
  if (count > 1) {
    const badge = ownerDocument.createElement('span');
    badge.className = 'numeric shrink-0 rounded-full bg-action px-1.5 text-[11px] leading-[18px] text-on-action';
    badge.textContent = String(count);
    plate.append(badge);
  }
  ownerDocument.body.append(plate);
  // Below and right of the pointer, so the plate never covers the line that says where the layers will land.
  event.dataTransfer.setDragImage(plate, -12, -8);
  ownerDocument.defaultView?.setTimeout(() => { plate.remove(); }, 0);
}
