/** The Pro header's Find button belongs to the same panel body despite its portal placement. */
export function layerPanelOwnsControl(panel: HTMLElement, control: HTMLElement): boolean {
  if (panel.contains(control)) return true;
  const section = panel.closest('section');
  const header = control.closest('header');
  return Boolean(section && header?.parentElement === section
    && control.matches('button[data-layer-find-tools]')
    && control.closest('[data-layer-header-actions]')?.parentElement === header
    && section.querySelector('[data-layer-search-query]') === panel);
}
