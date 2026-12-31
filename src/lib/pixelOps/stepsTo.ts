/** Steps to the nearest pixel for which `is` holds, over sides and corners, up to `most`. */
export function stepsTo(is: (p: number) => boolean, width: number, height: number, most: number): Uint16Array {
  const far = new Uint16Array(width * height).fill(most);
  let left = width, right = 0, top = height, bottom = 0;
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) if (is(p)) { far[p] = 0; if (x < left) left = x; if (x >= right) right = x + 1; if (y < top) top = y; bottom = y + 1; }
  if (right > left) walk(far, width, height, [left, top, right, bottom], most);
  return far;
}

/** The same to the nearest pixel that holds this value: a large picture is asked much faster this way. */
export function stepsToValue(of: Uint8Array, value: number, width: number, height: number, most: number): Uint16Array {
  const far = new Uint16Array(width * height).fill(most), box = boxOfValue(of, value, width);
  if (!box) return far;
  for (let y = box[1]; y < box[3]; y += 1) for (let p = y * width + box[0], end = y * width + box[2]; p < end; p += 1) if (of[p] === value) far[p] = 0;
  walk(far, width, height, box, most);
  return far;
}

/** Left, top, right, bottom of all pixels that hold this value; null where none does. */
export function boxOfValue(of: Uint8Array, value: number, width: number): readonly [number, number, number, number] | null {
  const first = of.indexOf(value);
  if (first < 0) return null;
  const top = Math.floor(first / width), bottom = Math.floor(of.lastIndexOf(value) / width) + 1;
  let left = width, right = 0;
  for (let y = top; y < bottom; y += 1) {
    const row = y * width;
    for (let x = 0; x < left; x += 1) if (of[row + x] === value) left = x;
    for (let x = width - 1; x >= right; x -= 1) if (of[row + x] === value) right = x + 1;
  }
  return [left, top, right, bottom];
}

/** From the pixels that are 0, all of them in the box, on to the others, there and back. Farther than `most` from the box nothing changes. */
function walk(far: Uint16Array, width: number, height: number, [left, top, right, bottom]: readonly [number, number, number, number], most: number): void {
  const l = Math.max(0, left - most), t = Math.max(0, top - most), r = Math.min(width, right + most), b = Math.min(height, bottom + most);
  for (let y = t; y < b; y += 1) {
    const row = y * width, up = y > t ? row - width : -1;
    let beside = 65_535, before = up >= 0 && l > 0 ? far[up + l - 1]! : 65_535, over = up >= 0 ? far[up + l]! : 65_535;
    for (let x = l; x < r; x += 1) {
      const next = up >= 0 && x < width - 1 ? far[up + x + 1]! : 65_535;
      let now = far[row + x]!;
      if (now > 0) { const near = (beside < before ? beside : before) < (over < next ? over : next) ? (beside < before ? beside : before) : (over < next ? over : next); if (near + 1 < now) { now = near + 1; far[row + x] = now; } }
      beside = now; before = over; over = next;
    }
  }
  for (let y = b - 1; y >= t; y -= 1) {
    const row = y * width, down = y < b - 1 ? row + width : -1;
    let beside = 65_535, before = down >= 0 && r < width ? far[down + r]! : 65_535, under = down >= 0 ? far[down + r - 1]! : 65_535;
    for (let x = r - 1; x >= l; x -= 1) {
      const next = down >= 0 && x > 0 ? far[down + x - 1]! : 65_535;
      let now = far[row + x]!;
      if (now > 0) { const near = (beside < before ? beside : before) < (under < next ? under : next) ? (beside < before ? beside : before) : (under < next ? under : next); if (near + 1 < now) { now = near + 1; far[row + x] = now; } }
      beside = now; before = under; under = next;
    }
  }
}
