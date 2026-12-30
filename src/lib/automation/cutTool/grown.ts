/** A mask of zeros and ones, wider by so many pixels on all sides. */
export function grown(one: Uint8Array, width: number, height: number, by: number): Uint8Array {
  const spread = (from: Uint8Array, long: number, many: number, step: number, next: number): Uint8Array => {
    const out = new Uint8Array(from.length);
    for (let l = 0; l < many; l += 1) {
      for (let i = 0, p = l * next, left = 0; i < long; i += 1, p += step) { left = from[p] ? by + 1 : left - 1; if (left > 0) out[p] = 1; }
      for (let i = long - 1, p = l * next + i * step, left = 0; i >= 0; i -= 1, p -= step) { left = from[p] ? by + 1 : left - 1; if (left > 0) out[p] = 1; }
    }
    return out;
  };
  return spread(spread(one, width, height, 1, width), height, width, width, 1);
}
