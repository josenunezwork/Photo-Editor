const inside = (box: DOMRect, x: number, y: number, margin = 0): boolean => (
  x >= box.left - margin && x < box.right + margin && y >= box.top - margin && y < box.bottom + margin);
/** `.btn-hit` answers this far outside the button that is drawn. */
const CLOSE_BUTTON_MARGIN = 2;

/**
 * While the editor frame is inert a click lands on whatever is behind the frame, so its place says what was meant: the first
 * of these elements under it. Null for a click on something that lies over the frame, or over the element.
 */
function pressedPlace(event: MouseEvent, places: string, covers: string, margin = 0): HTMLElement | null {
  const { clientX: x, clientY: y, target } = event;
  if (!(target instanceof Element)) return null;
  const place = [...document.querySelectorAll<HTMLElement>(places)].find((element) => {
    const row = element.closest('[role="tablist"]');
    // A tab scrolled out of its row still has a place, under the buttons beside the row.
    return inside(element.getBoundingClientRect(), x, y, margin) && (!row || inside(row.getBoundingClientRect(), x, y));
  });
  if (!place || !target.contains(place)) return null;
  return [...document.querySelectorAll(covers)].some((element) => inside(element.getBoundingClientRect(), x, y)) ? null : place;
}

const tabOf = (place: HTMLElement | null): string | null => place?.closest<HTMLElement>('[data-document-tab]')?.dataset.documentTab ?? null;

/** The tab of the photo a click asks for while the editor frame is inert. */
export function photoPressedMeanwhile(event: Event): string | null {
  if (event.type !== 'click' || !(event instanceof MouseEvent) || event.button !== 0) return null;
  const place = pressedPlace(event, '[data-document-tab-strip] [role="tab"], [data-two-up-stage]',
    '[data-document-tab-strip] button:not([role="tab"]), [data-two-up-zoom]');
  return tabOf(place) ?? place?.dataset.twoUpTab ?? null;
}

/** The tab a click on its Close button, or a middle-click anywhere on it, asks to close while the editor frame is inert. */
export function closePressedMeanwhile(event: Event): string | null {
  if (!(event instanceof MouseEvent)) return null;
  const overTabs = '[data-document-tab-strip] button:not([data-document-tab] *)';
  if (event.type === 'click' && event.button === 0) {
    return tabOf(pressedPlace(event, '[data-document-tab-strip] [data-tab-close]', overTabs, CLOSE_BUTTON_MARGIN));
  }
  return event.type === 'auxclick' && event.button === 1
    ? tabOf(pressedPlace(event, '[data-document-tab-strip] [data-document-tab]', overTabs)) : null;
}
