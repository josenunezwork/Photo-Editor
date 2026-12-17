/** What the person reads when "Keep to selected area" cannot use the selection. */
export const ASK_SELECTED_AREA_REFUSAL_COPY: Readonly<Record<string, string>> = {
  busy: 'Ask is busy; try again in a moment.',
  capacity: 'The selection is too large for Ask here.',
  'stale-frame': 'The selection changed; try again.',
  'stale-region': 'The selection changed; try again.',
  'needs-target': 'The selection changed; try again.',
};
export const ASK_SELECTED_AREA_FALLBACK_COPY = "Couldn't use the selection. Try again.";

export function askSelectedAreaRefusalCopy(code: string): string {
  return Object.hasOwn(ASK_SELECTED_AREA_REFUSAL_COPY, code) ? ASK_SELECTED_AREA_REFUSAL_COPY[code]! : ASK_SELECTED_AREA_FALLBACK_COPY;
}
