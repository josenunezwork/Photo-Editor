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

/** Shows the open adjustment's controls whole, with its name and Back above them wherever both fit. */
export function revealEffectEditor(viewport: HTMLElement, editor: HTMLElement): void {
  const primary = editor.querySelector<HTMLElement>('[data-tone-primary], [data-hue-range-ring]') ?? editor;
  const toolbar = viewport.querySelector<HTMLElement>('[data-selected-effect-toolbar]');
  if (toolbar) {
    const view = viewport.getBoundingClientRect();
    const name = toolbar.getBoundingClientRect();
    const controls = primary.getBoundingClientRect();
    // A fold at the foot of a main control (Levels' Clipping) may wait below the edge.
    const lastRow = primary === editor ? null : primary.querySelector(':scope > [data-adjustment-disclosure]:last-child')?.previousElementSibling;
    const { bottom } = lastRow?.getBoundingClientRect() ?? controls;
    // Controls taller than the panel cannot show whole, so the name leads and they start right under it.
    // A main control (a curve, a hue ring) may push the name out to show whole; plain rows may not.
    const room = primary === editor ? viewport.clientHeight - (controls.top - name.top) : viewport.clientHeight;
    const taller = bottom - controls.top > room;
    if (taller || bottom - name.top <= viewport.clientHeight) {
      if (taller || name.top < view.top) viewport.scrollTop += name.top - view.top;
      else if (bottom > view.bottom) viewport.scrollTop += bottom - view.bottom;
      return;
    }
  }
  revealProPanelDockTarget(viewport, primary, 0);
}
