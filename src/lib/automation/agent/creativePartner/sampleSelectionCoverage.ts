/** Downsamples a normalized selection onto a composite sample grid for masked photo statistics. */
export function sampleSelectionCoverage(
  selection: Readonly<{ width: number; height: number; data: Float32Array }>,
  width: number,
  height: number,
): Uint8Array {
  const coverage = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(selection.height - 1, Math.floor(((y + 0.5) * selection.height) / height));
    const rowOffset = sy * selection.width;
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(selection.width - 1, Math.floor(((x + 0.5) * selection.width) / width));
      coverage[y * width + x] = Math.round((selection.data[rowOffset + sx] ?? 0) * 255);
    }
  }
  return coverage;
}
