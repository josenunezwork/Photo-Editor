export const ASK_CROP_DRAFT_COPY = Object.freeze({
  clipsProduct: 'This crop cuts off part of the product',
  turnCutsSubject: 'Straightening cuts off part of the subject',
  'fit-whole-product': 'Fit Whole Product',
  'crop-instead': 'Crop Instead',
});

/** The size the frame will keep, shown while it is being moved. */
export function cropSizeReadout(width: number, height: number): string {
  return `${Math.round(width)} \u00d7 ${Math.round(height)} px`;
}
