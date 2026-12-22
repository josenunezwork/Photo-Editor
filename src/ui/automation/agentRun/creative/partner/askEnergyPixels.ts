/** Reads Ask's captures and masks for the energy light. Kept out of `energyTints`, which the installed project page loads. */

/**
 * Reads up to `grid × grid` pixels from base64 RGBA without decoding the rest: three pixels are twelve
 * bytes are sixteen base64 characters, so any pixel can be cut out of the string on its own.
 * `rect` is in the image's own pixels; outside the image, or unreadable input, yields no samples.
 */
export function energySampleBase64Rgba(
  pixels: Readonly<{ width: number; height: number; rgbaBase64: string }>,
  rect: Readonly<{ x: number; y: number; width: number; height: number }> | null = null,
  grid = 12,
): Uint8Array {
  const { width, height, rgbaBase64 } = pixels;
  const out = new Uint8Array(grid * grid * 4);
  if (!(width > 0 && height > 0) || typeof atob !== 'function') return out.subarray(0, 0);
  const left = Math.max(0, Math.floor(rect?.x ?? 0)), top = Math.max(0, Math.floor(rect?.y ?? 0));
  const right = Math.min(width, Math.ceil(rect ? rect.x + rect.width : width)), bottom = Math.min(height, Math.ceil(rect ? rect.y + rect.height : height));
  if (right <= left || bottom <= top) return out.subarray(0, 0);
  let written = 0;
  for (let row = 0; row < grid; row += 1) {
    for (let column = 0; column < grid; column += 1) {
      const x = Math.min(right - 1, left + Math.floor((column + 0.5) * (right - left) / grid));
      const y = Math.min(bottom - 1, top + Math.floor((row + 0.5) * (bottom - top) / grid));
      const pixel = y * width + x, group = Math.floor(pixel / 3);
      const slice = rgbaBase64.slice(group * 16, group * 16 + 16);
      if (slice.length % 4 !== 0) continue;
      let bytes: string;
      try { bytes = atob(slice); } catch { return out.subarray(0, 0); }
      const at = (pixel - group * 3) * 4;
      if (at + 3 >= bytes.length) continue;
      for (let channel = 0; channel < 4; channel += 1) out[written + channel] = bytes.charCodeAt(at + channel);
      written += 4;
    }
  }
  return out.subarray(0, written);
}

/**
 * A small picture of a marked shape's outline, from the shape's RGBA mask (alpha is the shape): two cells of
 * white just inside the edge and one cell of near-black just outside it, both opaque, everything else clear.
 * Drawn once per mask on a grid of at most `maxEdge` cells, it is the quiet track and the light's mask.
 * Null when the mask is empty or unusable, so the caller falls back to the frame.
 */
export function energyOutline(rgba: ArrayLike<number>, width: number, height: number, maxEdge = 640): { width: number; height: number; data: Uint8ClampedArray } | null {
  if (!(width > 0 && height > 0) || rgba.length < width * height * 4) return null;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const gridWidth = Math.max(1, Math.round(width * scale)), gridHeight = Math.max(1, Math.round(height * scale));
  const inside = new Uint8Array(gridWidth * gridHeight);
  let any = false;
  for (let y = 0; y < gridHeight; y += 1) {
    const sourceY = Math.min(height - 1, Math.floor((y + 0.5) * height / gridHeight));
    for (let x = 0; x < gridWidth; x += 1) {
      const sourceX = Math.min(width - 1, Math.floor((x + 0.5) * width / gridWidth));
      if ((rgba[(sourceY * width + sourceX) * 4 + 3] ?? 0) >= 128) { inside[y * gridWidth + x] = 1; any = true; }
    }
  }
  if (!any) return null;
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < gridWidth && y < gridHeight ? inside[y * gridWidth + x]! : 0;
  const data = new Uint8ClampedArray(gridWidth * gridHeight * 4);
  for (let y = 0; y < gridHeight; y += 1) {
    for (let x = 0; x < gridWidth; x += 1) {
      const around = at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1);
      const offset = (y * gridWidth + x) * 4;
      if (at(x, y)) {
        if (around < 4 || at(x - 2, y) + at(x + 2, y) + at(x, y - 2) + at(x, y + 2) < 4) { data[offset] = 255; data[offset + 1] = 255; data[offset + 2] = 255; data[offset + 3] = 255; }
      } else if (around > 0) { data[offset] = 17; data[offset + 1] = 17; data[offset + 2] = 17; data[offset + 3] = 255; }
    }
  }
  return { width: gridWidth, height: gridHeight, data };
}
