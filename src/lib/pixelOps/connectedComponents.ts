export interface MaskComponent {
  /** Label in `labels`, from 1. */
  readonly id: number;
  readonly pixels: number;
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly touchesFrame: boolean;
}

export interface LabelledMask {
  readonly labels: Int32Array;
  /** Every component in scan order of its first pixel, whatever its size. */
  readonly components: readonly MaskComponent[];
}

/** Connected components (4- or 8-connected) with frame contact. */
export function labelComponents(mask: Uint8Array, width: number, height: number, connectivity: 4 | 8 = 8): LabelledMask {
  const labels = new Int32Array(mask.length), stack: number[] = [], components: MaskComponent[] = [];
  let next = 0;
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || labels[start]) continue;
    next += 1; labels[start] = next; stack.push(start);
    let count = 0, minX = width, minY = height, maxX = -1, maxY = -1, touchesFrame = false;
    while (stack.length) {
      const i = stack.pop()!, x = i % width, y = (i - x) / width;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) touchesFrame = true;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if ((dx === 0 && dy === 0) || (connectivity === 4 && dx !== 0 && dy !== 0)) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const j = ny * width + nx;
          if (mask[j] && !labels[j]) { labels[j] = next; stack.push(j); }
        }
      }
    }
    components.push({ id: next, pixels: count, box: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }, touchesFrame });
  }
  return { labels, components };
}
