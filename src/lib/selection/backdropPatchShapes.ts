const AROUND = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;

/** Pixels of other colours that a patch surrounds completely, and the longest side of their largest piece. */
export function islandsWithin(width: number, box: { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number }, patch: (i: number) => boolean): { pixels: number[]; largest: number } {
  // The box is grown by one pixel, so everything outside the patch joins up around it.
  const w = box.x1 - box.x0 + 3, h = box.y1 - box.y0 + 3, reached = new Uint8Array(w * h), stack: number[] = [];
  const pixels: number[] = [];
  let largest = 0, from = 0, left = 0, right = 0, top = 0, bottom = 0;
  const visit = (x: number, y: number) => {
    const j = y * w + x;
    if (x < 0 || x >= w || y < 0 || y >= h || reached[j]) return;
    const i = (box.y0 + y - 1) * width + box.x0 + x - 1;
    if (x > 0 && x < w - 1 && y > 0 && y < h - 1 && patch(i)) return;
    reached[j] = 1; stack.push(j);
    if (from < 0) return;
    pixels.push(i); left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  };
  const flood = (x: number, y: number) => {
    visit(x, y);
    while (stack.length) {
      const j = stack.pop()!, jx = j % w, jy = (j - jx) / w;
      for (const [dx, dy] of AROUND) visit(jx + dx, jy + dy);
    }
  };
  from = -1; flood(0, 0); from = 0;
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    if (reached[y * w + x]) continue;
    left = w; right = -1; top = h; bottom = -1;
    flood(x, y);
    if (right >= left) largest = Math.max(largest, right - left + 1, bottom - top + 1);
  }
  return { pixels, largest };
}

/** This many gaps of this few pixels are the stitches of a grey knit on a grey sheet, not openings. */
const PINHOLE_COUNT = 6, PINHOLE_PIXELS = 9;

/** Gives such pinholes back to the product: opened, they speckle it. `verdict` and `size` are by patch, from 1. */
export function leaveStitches(verdict: Uint8Array, size: Uint32Array, gap: number, product: number): void {
  const pinholes: number[] = [];
  for (let l = 1; l < verdict.length; l += 1) if (verdict[l] === gap && size[l]! <= PINHOLE_PIXELS) pinholes.push(l);
  if (pinholes.length >= PINHOLE_COUNT) for (const l of pinholes) verdict[l] = product;
}
