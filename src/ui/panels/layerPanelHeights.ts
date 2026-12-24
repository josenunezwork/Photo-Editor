/** The Layer tools title and, once opened, its one row of tools. A tool's loading line is left out: it is there for a moment and would pump the list. */
export function layerToolsHeight(panel: HTMLElement): number {
  const title = panel.querySelector<HTMLElement>('[data-layer-tools] > summary')?.getBoundingClientRect();
  if (!title) return 0;
  const row = panel.querySelector<HTMLElement>('[data-layer-tools][open] [data-selected-layer-controls]')?.getBoundingClientRect();
  return row ? row.bottom - title.top + 6 : title.height;
}

/** What Find has scrolled out of its own box. It gives up height before the list does, so its drawn height is not what it asks for. */
export function layerFindHiddenHeight(panel: HTMLElement): number {
  const find = panel.querySelector<HTMLElement>('[data-layer-find-surface]');
  return find ? Math.max(0, find.scrollHeight - find.clientHeight) : 0;
}
