/** Whole percent shown for a zoom factor, matching the click and wheel readout. */
export function zoomRegionPercent(zoom: number): string {
  return Math.round(zoom * 100).toString() + '%';
}

export const zoomRegionCopy = {
  instructions: 'With the Zoom tool, drag using a mouse or pen to frame an area; Escape cancels. Use two fingers to pinch zoom. The current selection stays in place.',
  completed: (zoom: number) => 'Zoomed to ' + zoomRegionPercent(zoom) + '.',
  refused: 'The view could not be framed. Try a new drag when the canvas is available.',
} as const;
