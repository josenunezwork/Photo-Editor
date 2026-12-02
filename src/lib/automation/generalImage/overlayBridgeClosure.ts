/**
 * Finds interior holes enclosed by a matte via 4-connected flood fill from the grid borders.
 * Any pixel with `mask < 128` that cannot reach the grid boundary is returned as 255.
 */
export function computeHolesOf(mask: Uint8Array, width: number, height: number): Uint8Array {
  const n = width * height;
  if (n === 0 || mask.length !== n) return new Uint8Array(n);
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  const pushIfEmpty = (idx: number) => {
    if (visited[idx] || mask[idx]! >= 128) return;
    visited[idx] = 1;
    queue[tail++] = idx;
  };

  for (let x = 0; x < width; x++) {
    pushIfEmpty(x);
    pushIfEmpty((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    pushIfEmpty(y * width);
    pushIfEmpty(y * width + (width - 1));
  }

  while (head < tail) {
    const idx = queue[head++]!;
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) pushIfEmpty(idx - 1);
    if (x + 1 < width) pushIfEmpty(idx + 1);
    if (y > 0) pushIfEmpty(idx - width);
    if (y + 1 < height) pushIfEmpty(idx + width);
  }

  const holes = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (mask[i]! < 128 && !visited[i]) holes[i] = 255;
  }
  return holes;
}

const DISK_TWO = [
  [0, -2], [-1, -1], [0, -1], [1, -1], [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0],
  [-1, 1], [0, 1], [1, 1], [0, 2],
] as const;

/** Close cuts supported by overlay and product evidence on the same scan line. */
export function bridgeCloseAcross(
  product: Uint8Array, overlay: Uint8Array, width: number, height: number, excluded?: Uint8Array,
): Uint8Array {
  const n = width * height;
  if (product.length !== n || overlay.length !== n || !overlay.some((alpha, i) => alpha && !excluded?.[i])) return product;
  const corridor = new Uint8Array(n);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!overlay[i] || excluded?.[i]) continue;
      for (const [dx, dy] of DISK_TWO) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && xx < width && yy >= 0 && yy < height && !excluded?.[yy * width + xx]) {
          corridor[yy * width + xx] = 1;
        }
      }
    }
  }

  let closed: Uint8Array | undefined;
  const scan = (x0: number, y0: number, dx: number, dy: number) => {
    const step = dy * width + dx;
    let bound = -1;
    for (let x = x0, y = y0; x >= 0 && x < width && y < height; x += dx, y += dy) {
      const i = y * width + x;
      // Every direction uses the original product as evidence. A bridge cannot anchor another bridge.
      if (product[i]! >= 128 && !excluded?.[i]) {
        if (bound >= 0 && bound + step < i) {
          closed ??= product.slice();
          for (let j = bound + step; j < i; j += step) closed[j] = 255;
        }
        bound = i;
      } else if (!corridor[i]) bound = -1;
    }
  };
  for (let y = 0; y < height; y++) scan(0, y, 1, 0);
  for (let x = 0; x < width; x++) {
    scan(x, 0, 0, 1);
    scan(x, 0, 1, 1);
    scan(x, 0, -1, 1);
  }
  for (let y = 1; y < height; y++) {
    scan(0, y, 1, 1);
    scan(width - 1, y, -1, 1);
  }
  if (!closed) return product;
  const holes = computeHolesOf(closed, width, height);
  for (let i = 0; i < n; i++) if (holes[i] && !excluded?.[i]) closed[i] = 255;
  return closed;
}
