/** Steps to the nearest pixel for which `is` holds, over sides and corners, up to `most`. */
export function stepsTo(is: (p: number) => boolean, width: number, height: number, most: number): Uint16Array {
  const far = new Uint16Array(width * height).fill(most);
  const near = (p: number, q: number): void => { if (far[q]! + 1 < far[p]!) far[p] = far[q]! + 1; };
  for (let p = 0; p < far.length; p += 1) if (is(p)) far[p] = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; if (x > 0) near(p, p - 1); if (y > 0) { near(p, p - width); if (x > 0) near(p, p - width - 1); if (x < width - 1) near(p, p - width + 1); } }
  for (let y = height - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1) { const p = y * width + x; if (x < width - 1) near(p, p + 1); if (y < height - 1) { near(p, p + width); if (x < width - 1) near(p, p + width + 1); if (x > 0) near(p, p + width - 1); } }
  return far;
}
