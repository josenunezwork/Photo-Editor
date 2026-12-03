/** Invisible provider RGB has no scene meaning; resolve straight alpha against the exact uploaded carrier before registration. */
export function flattenProviderAlpha(candidate: Uint8Array, carrier: Uint8Array): number {
  if (candidate.length !== carrier.length || candidate.length % 4 !== 0) throw new Error('Provider carrier dimensions differ.');
  let nonOpaquePixels = 0;
  for (let i = 0; i < candidate.length; i += 4) {
    const alpha = candidate[i + 3]!;
    if (alpha === 255) continue;
    nonOpaquePixels++;
    for (let channel = 0; channel < 3; channel++) {
      candidate[i + channel] = Math.round((candidate[i + channel]! * alpha + carrier[i + channel]! * (255 - alpha)) / 255);
    }
    candidate[i + 3] = 255;
  }
  return nonOpaquePixels;
}
