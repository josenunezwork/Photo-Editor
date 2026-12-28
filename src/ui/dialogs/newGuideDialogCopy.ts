export const NEW_GUIDE_ERROR_COPY = {
  invalidPosition: 'Guide position must fall inside the canvas.',
  duplicate: 'A guide already exists at that position.',
  addFailed: 'The guide could not be added, and the photo is unchanged. Check the position and try again.',
  layoutExists: 'Those guides are already on the canvas.',
  layoutRoom: 'The margin and gutter leave no room. Make them smaller.',
} as const;

export const NEW_GUIDE_DIALOG_COPY = {
  noDocumentReason: 'Open a photo first',
  layoutEmpty: 'Add a column, a row or a margin.',
  layoutStep: 'Added together, as one step in History.',
} as const;

/**
 * Why the position changed when an orientation switch clamped it to the new
 * axis: "Y position moved from 1,000 to 600 px, the canvas height."
 */
export function axisClampedNoticeText(axisLabel: string, from: number, to: number, edge: 'width' | 'height'): string {
  return axisLabel + ' moved from ' + Math.round(from).toLocaleString('en-US') + ' to '
    + Math.round(to).toLocaleString('en-US') + ' px, the canvas ' + edge + '.';
}
