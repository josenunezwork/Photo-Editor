import type { Raster } from './layerProgramTypes';

const LINK_LIMIT = 11;
const MIN_PART_AREA = 6;
const NEUTRAL_PAINT_LINK_SQUARED = 0.01;
const MIN_PAINT_STRIP_ASPECT = 5;
const IRREGULAR_PERIMETER_SQUARED_PER_PIXEL = 24;

/**
 * A fitting needs a bounded material boundary. Flood through gradual changes in the
 * paint, including shadows, and test small enclosed components against their own
 * paint-side neighbours. The product's contour can close a boundary at its perimeter.
 */
export function detectRecolorHardware(image: Raster, alpha: Uint8Array): Uint8Array | null {
  const { width, height, data } = image;
  const size = width * height;
  if (alpha.length !== size) return null;
  let area = 0;
  for (let i = 0; i < size; i++) if (alpha[i]! >= 128 && data[i * 4 + 3]! > 0) area++;
  const maxPart = Math.floor(area * 0.065);
  if (maxPart < MIN_PART_AREA) return null;

  // The queue holds one component, including the dominant connected paint.
  const queue = new Int32Array(area);
  const visited = new Uint8Array(size);
  let protectedMask: Uint8Array | null = null;
  for (let i = 0; i < size; i++) {
    if (visited[i] || alpha[i]! < 128 || !data[i * 4 + 3]) continue;
    let tail = 1, boundary = 0, strong = 0, material = 0;
    let paintLinks = 0, paintSides = 0, shadowLinks = 0;
    let left = width, right = 0, top = height, bottom = 0;
    visited[i] = 1;
    queue[0] = i;
    for (let head = 0; head < tail; head++) {
      const p = queue[head]!;
      const x = p % width, y = Math.floor(p / width), o = p * 4;
      if (head < maxPart) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      for (let k = 0; k < 4; k++) {
        const q = k === 0 ? (x > 0 ? p - 1 : -1)
          : k === 1 ? (x + 1 < width ? p + 1 : -1)
            : k === 2 ? (y > 0 ? p - width : -1) : (y + 1 < height ? p + width : -1);
        if (q < 0 || alpha[q]! < 128 || !data[q * 4 + 3]) continue;
        const s = q * 4;
        const dr = data[o]! - data[s]!, dg = data[o + 1]! - data[s + 1]!, db = data[o + 2]! - data[s + 2]!;
        const jump = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
        if (jump <= LINK_LIMIT) {
          if (!visited[q]) {
            visited[q] = 1;
            queue[tail++] = q;
          }
        } else if (tail <= maxPart) {
          boundary++;
          if (jump >= 19) strong++;
          const ownLevel = Math.max(40, data[o]!, data[o + 1]!, data[o + 2]!);
          const otherLevel = Math.max(40, data[s]!, data[s + 1]!, data[s + 2]!);
          const rg = (data[o]! - data[o + 1]!) / ownLevel - (data[s]! - data[s + 1]!) / otherLevel;
          const bg = (data[o + 2]! - data[o + 1]!) / ownLevel - (data[s + 2]! - data[s + 1]!) / otherLevel;
          const chromaJump = rg * rg + bg * bg;
          const ownChroma = Math.max(data[o]!, data[o + 1]!, data[o + 2]!) - Math.min(data[o]!, data[o + 1]!, data[o + 2]!);
          // Chromaticity changes catch brass and coloured trim. A compact achromatic
          // component also has evidence when its boundary jumps in luminance.
          const luminanceJump = (dr + dg + db) / 3;
          // A modest brightening on achromatic paint is often a bevel catching
          // the light. A dark inset or a strongly contrasting neutral part has
          // better material evidence than that highlight alone.
          if (chromaJump > 0.018 || (ownChroma <= 12 && (luminanceJump <= -24 || luminanceJump >= 64))) material++;
          if (ownChroma <= 12 && chromaJump <= NEUTRAL_PAINT_LINK_SQUARED
            && Math.max(data[s]!, data[s + 1]!, data[s + 2]!) - Math.min(data[s]!, data[s + 1]!, data[s + 2]!) <= 16) {
            paintLinks++;
            paintSides |= 1 << k;
            if (luminanceJump <= -24) shadowLinks++;
          }
        }
      }
    }
    const partWidth = right - left + 1, partHeight = bottom - top + 1;
    if (tail < MIN_PART_AREA || tail > maxPart || boundary < 6 || strong < boundary * 0.56
      || material < boundary * 0.55 || tail < partWidth * partHeight * 0.2) continue;
    // The same finish can continue across shadowed grooves and lit rims. In textured
    // paint, irregular dark fragments can also be surrounded by that finish. The
    // perimeter-to-area test keeps compact fittings eligible for protection as the
    // pixel grid changes, and the shadow test leaves bright metal glints protected.
    const across = partWidth < partHeight ? 0b0011 : 0b1100;
    const strip = Math.min(partWidth, partHeight) * MIN_PAINT_STRIP_ASPECT <= Math.max(partWidth, partHeight)
      && (paintSides & across) === across && paintLinks >= boundary * 0.55;
    const texturedShadow = boundary * boundary > IRREGULAR_PERIMETER_SQUARED_PER_PIXEL * tail
      && paintSides === 0b1111 && shadowLinks >= boundary * 0.55;
    if (strip || texturedShadow) continue;
    protectedMask ??= new Uint8Array(size);
    for (let j = 0; j < tail; j++) protectedMask[queue[j]!] = 255;
  }
  return protectedMask;
}
