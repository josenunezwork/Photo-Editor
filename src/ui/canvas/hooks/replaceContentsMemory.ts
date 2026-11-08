/** Conservative main-pixel envelopes plus fixed scratch and encoded input reserves. */
export function replacementMemoryReservation(
  oldWidth: number, oldHeight: number, newWidth: number, newHeight: number,
  optimized: boolean, fileBytes: number,
): { retained: number; initial: number; replay: number } {
  const oldArea = oldWidth * oldHeight, newArea = newWidth * newHeight;
  const retained = 20 * (oldArea + newArea);
  if (!optimized) return { retained, initial: 112 * oldArea + 160 * newArea, replay: 160 * (oldArea + newArea) };
  // Probe/decode and staging can outlive their logical phase until collection;
  // keep the original and replacement envelopes together and reserve I/O separately.
  const scratch = 256 * 64 * 16;
  return { retained, initial: 64 * (oldArea + newArea) + 4 * scratch + 4 * fileBytes + 16 * (newWidth + 1),
    replay: 32 * (oldArea + newArea) + 4 * scratch };
}
