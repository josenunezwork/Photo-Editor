import type { KeyboardEvent } from 'react';

/**
 * The controls Right Arrow reaches inside a layer row. Marked on the button, because the
 * mask and its link exist only on some rows. The name and chevron are not marked: Enter and the arrows on
 * the row itself already do what they do.
 */
export type LayerRowCell = 'visibility' | 'pixels' | 'link' | 'mask' | 'undo-hide' | 'delete' | 'solo' | 'lock' | 'styles';

const CELL_SELECTOR = 'button[data-layer-cell]';

/** The row's controls in the order the arrows take them. Delete is the last stop, so Space never meets it on the way. */
function rowCells(row: HTMLElement): HTMLElement[] {
  const cells = [...row.querySelectorAll<HTMLElement>(CELL_SELECTOR)];
  const deletes = (cell: HTMLElement) => cell.dataset.layerCell === ('delete' satisfies LayerRowCell);
  return [...cells.filter((cell) => !deletes(cell)), ...cells.filter(deletes)];
}

export function focusFirstLayerRowCell(row: HTMLElement): void {
  row.querySelector<HTMLElement>(CELL_SELECTOR)?.focus();
}

/** Arrow keys and Escape on a control inside a row. Moves focus only; which layer is active never changes. */
export function moveFromLayerRowCell(event: KeyboardEvent<HTMLElement>): void {
  const row = event.currentTarget;
  const cell = event.target instanceof Element ? event.target.closest<HTMLElement>(CELL_SELECTOR) : null;
  if (!cell || !row.contains(cell) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  let next: HTMLElement | null | undefined;
  if (event.key === 'Escape') {
    next = row;
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    const cells = rowCells(row);
    const index = cells.indexOf(cell) + (event.key === 'ArrowLeft' ? -1 : 1);
    next = index < 0 ? row : cells[index];
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    const neighbor = event.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
    // A row without this control (no mask, not locked) still takes focus, on its eye.
    next = neighbor?.querySelector<HTMLElement>('button[data-layer-cell="' + (cell.dataset.layerCell ?? '') + '"]')
      ?? neighbor?.querySelector<HTMLElement>(CELL_SELECTOR);
  } else {
    return;
  }
  // Even at an edge: an unclaimed arrow would scroll the list or nudge the layer on the canvas.
  event.preventDefault();
  event.stopPropagation();
  next?.focus();
}

/** Opens the row's right-click menu under its name. */
export function openRowMenu(row: HTMLElement): void {
  const box = row.getBoundingClientRect();
  row.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, clientX: box.left + Math.min(80, box.width / 2), clientY: box.bottom - 4,
  }));
}
