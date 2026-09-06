/** CC2-owned synthetic pixels shared by native-compositor and UI acceptance cases. */
export function creativeRegionPixelFixtureV1(): Readonly<{
  width: number;
  height: number;
  opaqueRgba8: Uint8Array;
  nonOpaqueRgba8: Uint8Array;
  /** Canonical upper-left document rows; CC2 resource helper maps to native upload rows. */
  approvedAlpha8: Uint8Array;
}> {
  const width = 8;
  const height = 4;
  const approvedAlpha8 = Uint8Array.from([
    0, 0, 1, 64, 127, 128, 254, 255,
    255, 128, 64, 0, 0, 32, 192, 255,
    0, 255, 0, 255, 32, 64, 128, 192,
    1, 2, 3, 4, 0, 255, 254, 0,
  ]);
  const opaqueRgba8 = new Uint8Array(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    opaqueRgba8.set([40 + (index * 17) % 130, 55 + (index * 11) % 110, 65 + (index * 7) % 100, 255], index * 4);
  }
  const nonOpaqueRgba8 = opaqueRgba8.slice();
  [254, 128, 1, 0].forEach((alpha, index) => { nonOpaqueRgba8[index * 4 + 3] = alpha; });
  return Object.freeze({ width, height, opaqueRgba8, nonOpaqueRgba8, approvedAlpha8 });
}
