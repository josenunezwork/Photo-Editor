interface Size { readonly width: number; readonly height: number }

/** Inclusive pixel bounds on the reduced grid. */
interface Box { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number }

/**
 * Area-average reduction of straight RGBA8, exact for downscales. `box` fills only those cells and leaves the rest zero.
 * The working grid and the kept shadow's verdict both come from here: a draft and the full-size picture agree on a
 * photo because they reduce it to the same bytes.
 */
export function areaAverageRgba(source: Size & { readonly rgba: Uint8Array }, { width, height }: Size,
  { x0: bx0, x1: bx1, y0: by0, y1: by1 }: Box = { x0: 0, x1: width - 1, y0: 0, y1: height - 1 }): Uint8Array {
  const { rgba } = source;
  if (source.width === width && source.height === height) return rgba;
  const xStarts = new Uint32Array(width);
  const xEnds = new Uint32Array(width);
  for (let x = 0; x < width; x++) {
    xStarts[x] = Math.floor(x * source.width / width);
    xEnds[x] = Math.ceil((x + 1) * source.width / width);
  }
  const data = new Uint8Array(width * height * 4);
  for (let y = by0; y <= by1; y++) {
    const y0 = Math.floor(y * source.height / height), y1 = Math.ceil((y + 1) * source.height / height);
    for (let x = bx0; x <= bx1; x++) {
      const x0 = xStarts[x]!, x1 = xEnds[x]!;
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = y0; sy < y1; sy++) {
        const row = sy * source.width * 4;
        for (let p = row + x0 * 4, end = row + x1 * 4; p < end; p += 4) {
          r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!; a += rgba[p + 3]!;
        }
      }
      const count = (x1 - x0) * (y1 - y0), p = (y * width + x) * 4;
      data[p] = Math.round(r / count); data[p + 1] = Math.round(g / count); data[p + 2] = Math.round(b / count); data[p + 3] = Math.round(a / count);
    }
  }
  return data;
}

/** Area-average resample of an alpha8 plane; exact for downscales, blocky but safe for the rare upscale. */
export function areaAverageAlpha(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return src.slice();
  const out = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * sh / dh), y1 = Math.max(y0 + 1, Math.ceil((y + 1) * sh / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * sw / dw), x1 = Math.max(x0 + 1, Math.ceil((x + 1) * sw / dw));
      let sum = 0;
      for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) sum += src[sy * sw + sx]!;
      out[y * dw + x] = Math.round(sum / ((x1 - x0) * (y1 - y0)));
    }
  }
  return out;
}
