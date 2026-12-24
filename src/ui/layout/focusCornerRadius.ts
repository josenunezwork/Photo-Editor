import { toolOptionsBarCopy } from './toolOptionsBarCopy';

/** The options row draws the Shape tool's controls a moment after the tool is picked. */
const FRAMES = 30;

/** Puts the keyboard on the corner radius in the options row: the chosen rectangle's, or the one the next gets. */
export function focusCornerRadius(framesLeft = FRAMES): void {
  const slider = document.querySelector<HTMLElement>('[data-tool-options-bar] [role="slider"][aria-label="' + toolOptionsBarCopy.cornerRadiusLabel + '"]');
  if (slider) slider.focus();
  else if (framesLeft > 0) window.requestAnimationFrame(() => { focusCornerRadius(framesLeft - 1); });
}
