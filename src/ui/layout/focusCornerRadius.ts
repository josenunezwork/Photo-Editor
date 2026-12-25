/** Here and not in the options row's words: those load with the row, this with the page. */
export const CORNER_RADIUS_LABEL = 'Rectangle corner radius';

/** The options row draws the Shape tool's controls a moment after the tool is picked. */
const FRAMES = 30;

/** Puts the keyboard on the corner radius in the options row: the chosen rectangle's, or the one the next gets. */
export function focusCornerRadius(framesLeft = FRAMES): void {
  const slider = document.querySelector<HTMLElement>('[data-tool-options-bar] [role="slider"][aria-label="' + CORNER_RADIUS_LABEL + '"]');
  if (slider) slider.focus();
  else if (framesLeft > 0) window.requestAnimationFrame(() => { focusCornerRadius(framesLeft - 1); });
}
