import { endOpenPresses, hasOpenPress } from '@/lib/command/commandFollowUp';

const isWindowOpen = (): boolean => document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
/** A closing window may still write its step, so Cancel and Escape are judged a moment later. */
const SETTLED_MS = 400;
let release: (() => void) | null = null;

/**
 * Follows a press that has made no step yet, until it is clear that it makes none: its window was cancelled, or the
 * person began something else. Without this, the next stroke of a brush would count as what the button did.
 * `byHand`: the command goes on on the photo itself (a tool, a crop), so a press there belongs to it.
 */
export function watchOpenPress(takesInput: boolean, byHand: boolean): void {
  release?.();
  if (!hasOpenPress()) return;
  let hadWindow = isWindowOpen();
  const end = () => { release?.(); endOpenPresses(); };
  const settle = () => { window.setTimeout(() => { if (release === stop && hasOpenPress() && !isWindowOpen()) end(); }, SETTLED_MS); };
  const onPointer = ({ target }: Event) => {
    if (!hasOpenPress()) { stop(); return; }
    if (isWindowOpen()) { hadWindow = true; return; }
    if (!(target instanceof Element) || target.closest('[data-ask-experience]')) return;
    if (takesInput ? hadWindow : !byHand && target.closest('#canvas-workspace canvas, [role="menubar"], [role="menu"], [role="toolbar"]')) end();
  };
  const onClick = ({ target }: Event) => {
    const button = target instanceof Element ? target.closest('button') : null;
    if (button && /^(?:cancel|close|discard)\b/iu.test(button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '')) settle();
  };
  const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') settle(); };
  const stop = () => {
    window.removeEventListener('pointerdown', onPointer, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKey, true);
    if (release === stop) release = null;
  };
  window.addEventListener('pointerdown', onPointer, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKey, true);
  release = stop;
}
