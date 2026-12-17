export const NEW_GUIDE_ERROR_COPY = {
  invalidPosition: 'Guide position must fall inside the canvas.',
  duplicate: 'A guide already exists at that position.',
  addFailed: 'The guide could not be added.',
} as const;

export const NEW_GUIDE_DIALOG_COPY = {
  noDocumentReason: 'Open a photo first',
} as const;

/**
 * Why the position changed when an orientation switch clamped it to the new
 * axis: "Y position moved from 1,000 to 600 px, the canvas height."
 */
export function axisClampedNoticeText(axisLabel: string, from: number, to: number, edge: 'width' | 'height'): string {
  return axisLabel + ' moved from ' + Math.round(from).toLocaleString('en-US') + ' to '
    + Math.round(to).toLocaleString('en-US') + ' px, the canvas ' + edge + '.';
}
