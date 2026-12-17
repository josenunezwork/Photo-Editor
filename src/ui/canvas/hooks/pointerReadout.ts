/** A canvas-local point in CSS pixels, relative to the readout's positioned parent. */
export interface PointerReadoutPoint {
  readonly x: number;
  readonly y: number;
}

interface ReadoutBox {
  readonly width: number;
  readonly height: number;
  readonly boundsWidth: number;
  readonly boundsHeight: number;
}

/** Last measured sizes, so a pointer move writes a transform without forcing layout. */
const measured = new WeakMap<HTMLElement, ReadoutBox>();

/**
 * Puts a small readout beside the pointer by transform only, below and to the
 * right, flipped to the other side near the parent's right or bottom edge.
 * Shared by every pointer-following canvas readout so they sit alike. Sizes
 * are read once and reused, because reading them after a transform write forces
 * a layout on every pointer move; pass `remeasure` when the readout's content
 * changed. Showing a hidden readout always remeasures.
 */
export function placeBesidePointer(readout: HTMLElement, point: PointerReadoutPoint, remeasure = false): void {
  const wasHidden = readout.hidden;
  if (wasHidden) readout.hidden = false;
  let box = measured.get(readout);
  if (!box || remeasure || wasHidden) {
    const bounds = readout.parentElement;
    box = { width: readout.offsetWidth, height: readout.offsetHeight, boundsWidth: bounds?.clientWidth ?? Infinity, boundsHeight: bounds?.clientHeight ?? Infinity };
    measured.set(readout, box);
  }
  const x = point.x + 16 + box.width > box.boundsWidth - 8 ? point.x - 12 - box.width : point.x + 16;
  const y = point.y + 20 + box.height > box.boundsHeight - 8 ? point.y - 12 - box.height : point.y + 20;
  readout.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

/** Hides a pointer readout without touching layout when it is already hidden. */
export function hidePointerReadout(readout: HTMLElement | null): void {
  if (readout && !readout.hidden) readout.hidden = true;
}
