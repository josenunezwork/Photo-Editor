/** Whether a cell lies between cells of `on`: left, right, above and below, one of the four free. */
export function between(on: (i: number) => boolean, w: number, h: number): (x: number, y: number) => boolean {
  const left = new Int32Array(h).fill(w), right = new Int32Array(h).fill(-1), top = new Int32Array(w).fill(h), foot = new Int32Array(w).fill(-1);
  for (let i = 0; i < w * h; i += 1) if (on(i)) {
    const x = i % w, y = (i - x) / w;
    left[y] = Math.min(left[y]!, x);
    right[y] = Math.max(right[y]!, x);
    top[x] = Math.min(top[x]!, y);
    foot[x] = Math.max(foot[x]!, y);
  }
  return (x, y) => Number(left[y]! < x) + Number(right[y]! > x) + Number(top[x]! < y) + Number(foot[x]! > y) >= 3;
}
