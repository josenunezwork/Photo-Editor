/** The value plate beside the ring; the same words as the resize drag's own plate (`useBrushAdjustGesture`). */
export const brushRingCopy = {
  size: (pixels: number) => `${Math.round(pixels).toString()} px`,
  hardness: (percent: number) => `Hardness ${Math.round(percent).toString()}%`,
};
