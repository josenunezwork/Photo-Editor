import { sized } from '@/lib/automation/askChain/picture';

/**
 * The model's own small mask as large as the picture: byte for byte what `sized` makes of it as an opaque gray picture, in an
 * eighth of the time. `enlarged` weighs four corners for each pixel and each color; here the columns are worked out once, there
 * is one value instead of four, and where the four corners are alike, nearly everywhere, nothing is reckoned.
 */
export function coverAt({ alpha, height, width }: { readonly width: number; readonly height: number; readonly alpha: Uint8Array }, size: { readonly width: number; readonly height: number }): Uint8Array {
  const wide = size.width, high = size.height;
  if (wide === width && high === height) return alpha.slice();
  if (wide * 1.5 < width || high * 1.5 < height) return smaller({ alpha, height, width }, size);
  const cover = new Uint8Array(wide * high), dx = width / wide, dy = height / high, from = new Int32Array(wide), next = new Int32Array(wide), left = new Float64Array(wide), right = new Float64Array(wide);
  for (let x = 0; x < wide; x += 1) { const u = Math.min(width - 1, Math.max(0, (x + 0.5) * dx - 0.5)), x0 = Math.floor(u); from[x] = x0; next[x] = Math.min(width - 1, x0 + 1); left[x] = 1 - u + x0; right[x] = u - x0; }
  for (let y = 0; y < high; y += 1) {
    const v = Math.min(height - 1, Math.max(0, (y + 0.5) * dy - 0.5)), y0 = Math.floor(v), top = y0 * width, low = Math.min(height - 1, y0 + 1) * width, up = 1 - v + y0, down = v - y0, at = y * wide;
    for (let x = 0; x < wide; x += 1) {
      const i = from[x]!, j = next[x]!, a = alpha[top + i]!, b = alpha[top + j]!, c = alpha[low + i]!, d = alpha[low + j]!;
      if (a === b && a === c && a === d) { cover[at + x] = a; continue; }
      // The order of the steps is that of `enlarged`: another one rounds a half the other way.
      const l = left[x]!, r = right[x]!, wa = 255 * l * up, wb = 255 * r * up, wc = 255 * l * down, wd = 255 * r * down, all = wa + wb + wc + wd, value = (a * wa + b * wb + c * wc + d * wd) / all, low8 = Math.floor(value), rest = value - low8;
      cover[at + x] = rest > 0.5 || (rest === 0.5 && low8 % 2 === 1) ? low8 + 1 : low8;
    }
  }
  return cover;
}

function smaller({ alpha, height, width }: Parameters<typeof coverAt>[0], size: Parameters<typeof coverAt>[1]): Uint8Array {
  const gray = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) { gray.fill(alpha[p]!, p * 4, p * 4 + 3); gray[p * 4 + 3] = 255; }
  const { data } = sized({ width, height, data: gray }, { width: size.width, height: size.height });
  return Uint8Array.from({ length: size.width * size.height }, (_, p) => data[p * 4]!);
}
