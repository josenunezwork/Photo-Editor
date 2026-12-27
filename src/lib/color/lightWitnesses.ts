/** Red and blue of a light against green: 1 is neutral. */
export type LightColor = readonly [red: number, blue: number];

/**
 * The color of the light that fell on the photo, whatever the things in it are painted, from two witnesses: the strongest edges
 * (a colored wall is one flat color, but glints, shadows and outlines carry the light's; the fifth power leaves grain unheard),
 * and the brightest things that are not clipped. A mean of near-gray pixels misses a strong cast: nothing is near gray in it.
 * Rows may run from the top or the bottom; with `weights`, only pixels with one count. Null where there is too little to see.
 */
export function lightWitnesses(rgba: ArrayLike<number>, width: number, weights: Uint8Array | null = null): Readonly<{ edges: LightColor; brightest: LightColor }> | null {
  const height = Math.floor(rgba.length / 4 / width), steps = [0, 0, 0], byLight: number[] = [], light = new Uint32Array(256);
  for (let y = 1; y < height; y++) for (let x = 1; x < width; x++) {
    const pixel = y * width + x, at = pixel * 4, r = rgba[at]!, g = rgba[at + 1]!, b = rgba[at + 2]!;
    if (rgba[at + 3] === 0 || Math.max(r, g, b) > 252 || weights && !(weights[pixel] && weights[pixel - 1] && weights[pixel - width])) continue;
    for (let c = 0; c < 3; c++) {
      const v = rgba[at + c]!;
      steps[c]! += (Math.hypot(v - rgba[at + c - 4]!, v - rgba[at + c - width * 4]!) / 255) ** 5;
    }
    byLight.push(at); light[Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)]!++;
  }
  let floor = 255;
  for (let count = light[255]!; floor > 0 && count < byLight.length * 0.02; count += light[floor]!) floor--;
  const bright = [0, 0, 0];
  for (const at of byLight) if (Math.round(0.2126 * rgba[at]! + 0.7152 * rgba[at + 1]! + 0.0722 * rgba[at + 2]!) >= floor) for (let c = 0; c < 3; c++) bright[c]! += rgba[at + c]!;
  if (byLight.length < 256 || Math.min(...steps, ...bright) <= 0) return null;
  const edge = (c: number) => (steps[c]! / steps[1]!) ** (1 / 5), brightest = (c: number) => bright[c]! / bright[1]!;
  return { edges: Object.freeze([edge(0), edge(2)] as const), brightest: Object.freeze([brightest(0), brightest(2)] as const) };
}
