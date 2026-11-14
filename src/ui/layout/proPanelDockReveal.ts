/** Scroll only the owning dock viewport, keeping its sticky panel header clear of the content. */
export function revealProPanelDockTarget(viewport: HTMLElement, target: HTMLElement, headerHeight = 36): void {
  const bounds = viewport.getBoundingClientRect();
  if (bounds.height <= headerHeight) return;
  const content = target.getBoundingClientRect();
  const top = bounds.top + headerHeight;
  if (content.top < top || content.height > bounds.height - headerHeight) {
    viewport.scrollTop += content.top - top;
  } else if (content.bottom > bounds.bottom) {
    viewport.scrollTop += content.bottom - bounds.bottom;
  }
}
