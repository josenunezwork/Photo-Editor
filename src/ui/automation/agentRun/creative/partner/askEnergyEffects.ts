/** The energy light's one-shot effects. Only Ask plays them, so they load with Ask rather than with every lit edge. */

/** While a request runs, the photo's tone is also published here so chrome outside the canvas can borrow it. */
const PHOTO_TONE = '--energy-photo-a';

/**
 * Publishes (or clears) the photo's leading tone on the document root. One style write per request, no React
 * state: the composer reads it through `src/theme/energy.css`. Returns the undo, for an effect's cleanup.
 */
export function publishEnergyPhotoTone(tone: string | null): () => void {
  if (typeof document === 'undefined' || !tone) return () => {};
  const root = document.documentElement;
  root.style.setProperty(PHOTO_TONE, tone);
  return () => { root.style.removeProperty(PHOTO_TONE); };
}

/**
 * After Keep: one light travels from `from` to the middle of `to`, and `to` is lit once as it lands.
 * Two fixed overlay elements, positioned once and removed when their single animation ends (or after a
 * timeout where animations do not run). Returns false, and does nothing, without a target on screen.
 */
export function playEnergyDrain(from: Readonly<{ x: number; y: number }>, to: Element | null): boolean {
  if (typeof document === 'undefined' || !to) return false;
  const target = to.getBoundingClientRect();
  if (!(target.width > 0 && target.height > 0)) return false;
  const make = (className: string, style: Record<string, string>) => {
    const element = document.createElement('span');
    element.className = className;
    element.setAttribute('aria-hidden', 'true');
    for (const [name, value] of Object.entries(style)) element.style.setProperty(name, value);
    const remove = () => { element.remove(); };
    element.addEventListener('animationend', remove);
    element.addEventListener('animationcancel', remove);
    window.setTimeout(remove, 4000);
    document.body.append(element);
  };
  const px = (value: number) => `${String(Math.round(value))}px`;
  make('energy-drain', { left: px(from.x), top: px(from.y), '--energy-dx': px(target.left + target.width / 2 - from.x), '--energy-dy': px(target.top + target.height / 2 - from.y) });
  make('energy-landing', { left: px(target.left), top: px(target.top), width: px(target.width), height: px(target.height) });
  return true;
}
