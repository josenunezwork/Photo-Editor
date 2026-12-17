const INSIDE = 0.5;
const MAX_SAMPLES_PER_SIDE = 256;

const num = (value: number): string => String(Math.round(value * 100) / 100);

/**
 * A tiny silhouette of a marked area as one SVG path on a `cells x cells` box: the mark's bounds are fitted into the
 * box keeping their aspect and centred, and a cell is drawn when the mask at its centre is inside the mark.
 *
 * The bounds scan strides so a 12 MP mask costs at most about 256 x 256 reads; a mark thinner than the stride can be
 * missed and then, like an empty mask or one whose length is not `width * height`, gives null (the caller shows a dot).
 */
export function askAreaChipShape(mask: Float32Array, width: number, height: number, cells = 12): string | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || cells < 1) return null;
  if (mask.length !== width * height) return null;
  const stride = Math.max(1, Math.ceil(Math.max(width, height) / MAX_SAMPLES_PER_SIDE));
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += stride) {
    const row = y * width;
    for (let x = 0; x < width; x += stride) {
      if ((mask[row + x] ?? 0) < INSIDE) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const boundsWidth = Math.min(width, x1 + stride) - x0;
  const boundsHeight = Math.min(height, y1 + stride) - y0;
  const scale = cells / Math.max(boundsWidth, boundsHeight);
  const columns = Math.max(1, Math.min(cells, Math.round(boundsWidth * scale)));
  const rows = Math.max(1, Math.min(cells, Math.round(boundsHeight * scale)));
  const left = (cells - columns) / 2;
  const top = (cells - rows) / 2;
  let path = '';
  for (let r = 0; r < rows; r += 1) {
    const y = Math.min(height - 1, Math.floor(y0 + ((r + 0.5) / rows) * boundsHeight));
    let runStart = -1;
    for (let c = 0; c <= columns; c += 1) {
      const x = Math.min(width - 1, Math.floor(x0 + ((c + 0.5) / columns) * boundsWidth));
      const inside = c < columns && (mask[y * width + x] ?? 0) >= INSIDE;
      if (inside && runStart < 0) runStart = c;
      if (!inside && runStart >= 0) {
        const n = c - runStart;
        path += `M${num(left + runStart)} ${num(top + r)}h${n}v1h-${n}z`;
        runStart = -1;
      }
    }
  }
  return path === '' ? null : path;
}
