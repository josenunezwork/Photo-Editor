const PHOTO_PLACES = '[data-document-tab-strip] [role="tab"], [data-two-up-stage]';
const inside = (box: DOMRect, x: number, y: number): boolean => x >= box.left && x < box.right && y >= box.top && y < box.bottom;

/**
 * The tab of the photo a click asks for while the editor frame is inert: such a click lands on whatever is behind the frame,
 * so its place says what was meant. Null for a click on anything else, or on something that lies over the tabs.
 */
export function photoPressedMeanwhile(event: Event): string | null {
  if (event.type !== 'click' || !(event instanceof MouseEvent) || event.button !== 0 || !(event.target instanceof Element)) return null;
  const { clientX: x, clientY: y, target } = event;
  const covers = [...document.querySelectorAll('[data-document-tab-strip] button:not([role="tab"]), [data-two-up-zoom]')];
  const place = [...document.querySelectorAll<HTMLElement>(PHOTO_PLACES)].find((element) => {
    const row = element.closest('[role="tablist"]');
    // A tab scrolled out of its row still has a place, under the buttons beside the row.
    return inside(element.getBoundingClientRect(), x, y) && (!row || inside(row.getBoundingClientRect(), x, y));
  });
  if (!place || !target.contains(place) || covers.some((element) => inside(element.getBoundingClientRect(), x, y))) return null;
  return place.closest<HTMLElement>('[data-document-tab]')?.dataset.documentTab ?? place.dataset.twoUpTab ?? null;
}
