const activeReveals = new WeakMap<HTMLElement, () => void>();

function revealOnce(viewport: HTMLElement, target: HTMLElement, headerHeight: number): void {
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

function runningFoldAnimations(viewport: HTMLElement, target: HTMLElement): Animation[] {
  const stopAt = viewport.closest('#editor-panel-dock') ?? viewport;
  const animations: Animation[] = [];
  for (let el: HTMLElement | null = target; el; el = el.parentElement) {
    if (typeof el.getAnimations === 'function') {
      for (const animation of el.getAnimations()) {
        if (animation.playState === 'running') animations.push(animation);
      }
    }
    if (el === stopAt) break;
  }
  return animations;
}

/** Scroll only the owning dock viewport, keeping its sticky panel header clear of the content, and follow opening folds until they settle. */
export function revealProPanelDockTarget(viewport: HTMLElement, target: HTMLElement, headerHeight = 36): void {
  activeReveals.get(viewport)?.();
  activeReveals.delete(viewport);
  revealOnce(viewport, target, headerHeight);
  const animations = runningFoldAnimations(viewport, target);
  if (animations.length === 0 || typeof requestAnimationFrame !== 'function') return;
  let frame = 0;
  let lastScroll = viewport.scrollTop;
  const stop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (activeReveals.get(viewport) === stop) activeReveals.delete(viewport);
  };
  activeReveals.set(viewport, stop);
  const follow = () => {
    frame = 0;
    if (!viewport.isConnected || !target.isConnected || Math.abs(viewport.scrollTop - lastScroll) > 1) {
      stop();
      return;
    }
    revealOnce(viewport, target, headerHeight);
    lastScroll = viewport.scrollTop;
    if (animations.some((animation) => animation.playState === 'running')) {
      frame = requestAnimationFrame(follow);
    } else {
      stop();
    }
  };
  frame = requestAnimationFrame(follow);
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
