/** Here and not in the options row's words: those load with the row, this with the page. */
export const CORNER_RADIUS_LABEL = 'Rectangle corner radius';

/** The options row draws a tool's controls a moment after the tool is picked. */
const FRAMES = 30;

/** Puts the keyboard on the slider or field of this name in the options row, once the row shows it. */
export function focusToolOption(label: string, framesLeft = FRAMES): void {
  const control = document.querySelector<HTMLElement>('[data-tool-options-bar] :is([role="slider"], input)[aria-label="' + label + '"]');
  if (control) control.focus();
  else if (framesLeft > 0) window.requestAnimationFrame(() => { focusToolOption(label, framesLeft - 1); });
}
