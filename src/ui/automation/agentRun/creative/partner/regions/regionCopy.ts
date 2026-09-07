export const REGION_REVIEW_COPY = Object.freeze({
  title: 'Review Area',
  marking: 'Mark an area on the photo or enter a rectangle below.',
  reviewing: 'The marked area will receive your next correction. The rest of this view stays unchanged for that correction.',
  accepting: 'Checking this area against the displayed photo…',
  accepted: 'This area is ready for your correction.',
  cancelled: 'Area review cancelled. Your words are still here.',
  stale: 'The photo or preview changed. Mark an area on the current view.',
  unavailable: 'This area could not be prepared. Return to the photo and start a fresh review.',
  capacity: 'This draft already has a reviewed area. Continue with that area, or finish this assignment before choosing another.',
  invalidGeometry: 'Choose an area inside the photo that leaves some of the photo outside it.',
  useArea: 'Use This Area',
  mark: 'Mark Area',
  previewRectangle: 'Preview Rectangle',
  rectangle: 'Rectangle',
  x: 'Left',
  y: 'Top',
  width: 'Width',
  height: 'Height',
  cancel: 'Cancel',
  overlay: 'Reviewed area preview; the soft boundary blends with the surrounding photo',
});

export function regionSupportCopy(edited: number, feathered: number): string {
  return `${edited.toLocaleString()} pixels in the marked area; ${feathered.toLocaleString()} pixels have a soft boundary.`;
}
