/** Room kept above what the thread is brought to, clear of the thread's faded edge, and below it. */
const TOP_GAP_PX = 8;

/**
 * The element that scrolls the panel's body: the body itself in the panel's own column, or Ask's thread when the panel
 * is a turn in it (there the body never scrolls). The body when nothing scrolls.
 */
export function generalImageScrollport(body: HTMLElement): HTMLElement {
  for (let node: HTMLElement | null = body; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return node;
  }
  return body;
}

/** Distance down the page from layout alone: rows still gliding into place are transformed, and a rect would read that. */
function layoutTop(element: HTMLElement): number {
  let top = 0;
  for (let node: HTMLElement | null = element; node; node = node.offsetParent as HTMLElement | null) top += node.offsetTop + (node === element ? 0 : node.clientTop);
  return top;
}

/** Brings the task to the top of its scrollport, so a card taller than its room starts from its first line. Never scrolls back up. */
export function scrollTaskToStart(card: HTMLElement): void {
  const body = card.closest<HTMLElement>('[data-general-image-body]');
  if (!body) return;
  const scrollport = generalImageScrollport(body);
  if (scrollport.scrollHeight <= scrollport.clientHeight) return;
  const start = card.closest<HTMLElement>('[data-general-image-task]') ?? card;
  const top = layoutTop(start) - layoutTop(scrollport) - scrollport.clientTop - TOP_GAP_PX;
  if (top > scrollport.scrollTop) scrollport.scrollTop = top;
}

/** Scrolls on until all of `last` is in view, as far as `first` stays in view with it. Never scrolls back up. */
export function scrollOnTo(first: HTMLElement, last: HTMLElement): void {
  const body = last.closest<HTMLElement>('[data-general-image-body]');
  if (!body) return;
  const scrollport = generalImageScrollport(body), edge = layoutTop(scrollport) + scrollport.clientTop;
  const top = Math.min(layoutTop(first) - edge - TOP_GAP_PX, layoutTop(last) + last.offsetHeight - edge + TOP_GAP_PX - scrollport.clientHeight);
  if (top > scrollport.scrollTop) scrollport.scrollTop = top;
}
