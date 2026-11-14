export function historyTimelineScrollports(timeline: HTMLElement): HTMLElement[] {
  const viewports = [timeline];
  for (let parent = timeline.parentElement; parent; parent = parent.parentElement) {
    if (parent.matches('[data-pro-dock-scroll], [data-essential-panel-scroll]')) viewports.push(parent);
  }
  return viewports;
}

/** Follow intent depends on the row being visible through every enclosing dock viewport. */
export function historyTimelineRowIsVisible(timeline: HTMLElement, row: HTMLElement): boolean {
  const bounds = row.getBoundingClientRect();
  return historyTimelineScrollports(timeline).every(viewport => {
    const box = viewport.getBoundingClientRect();
    return bounds.bottom > box.top && bounds.top < box.bottom;
  });
}
