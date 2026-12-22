import { useState, type KeyboardEvent } from 'react';

const STOP_SELECTOR = '[data-roving-stop]';

export interface RovingStopProps {
  readonly 'data-roving-stop': string;
  readonly onFocus: () => void;
  readonly tabIndex: 0 | -1;
}

/**
 * One Tab stop for a short list whose rows hold a few buttons each: Up and Down change row, Left and Right change
 * button, Home and End go to the first and last row. `parts` names a row's buttons in reading order.
 */
export function useRovingRows<Part extends string>(ids: readonly string[], parts: readonly Part[], start: { id?: string; part: Part }) {
  const [held, setHeld] = useState<{ id: string; part: Part } | null>(null);
  const current = held && ids.includes(held.id) ? held
    : { id: start.id !== undefined && ids.includes(start.id) ? start.id : ids[0], part: start.part };

  const stop = (id: string, part: Part): RovingStopProps => ({
    'data-roving-stop': part,
    onFocus: () => setHeld({ id, part }),
    tabIndex: current.id === id && current.part === part ? 0 : -1,
  });

  /** Goes on the list's capture phase: a menu button opens on Down, which here means the next row. */
  const onKeyDownCapture = (event: KeyboardEvent<HTMLElement>) => {
    const list = event.currentTarget;
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>(STOP_SELECTOR) : null;
    // React also sends keys from a menu opened by a row through here; that menu is outside the list's own DOM.
    if (!target || !list.contains(target) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const rows = [...list.children].filter((row) => row.querySelector(STOP_SELECTOR));
    const rowIndex = rows.findIndex((row) => row.contains(target));
    let nextRow = rowIndex;
    let nextPart = parts.indexOf(target.dataset.rovingStop as Part);
    switch (event.key) {
      case 'ArrowUp': nextRow -= 1; break;
      case 'ArrowDown': nextRow += 1; break;
      case 'ArrowLeft': nextPart -= 1; break;
      case 'ArrowRight': nextPart += 1; break;
      case 'Home': nextRow = 0; break;
      case 'End': nextRow = rows.length - 1; break;
      default: return;
    }
    // Even at an edge: an unclaimed arrow would nudge the layer on the canvas.
    event.preventDefault();
    event.stopPropagation();
    const part = parts[nextPart];
    if (part) rows[nextRow]?.querySelector<HTMLElement>('[data-roving-stop="' + part + '"]')?.focus();
  };

  return { onKeyDownCapture, stop };
}
