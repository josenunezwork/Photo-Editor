import type { BrandMarkRaster } from '@/lib/marketplace/brandMarks';

export function canvas(
  width: number,
  height: number,
  rgb: readonly [number, number, number] = [255, 255, 255],
  alpha = 255,
): BrandMarkRaster {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = rgb[0];
    rgba[i * 4 + 1] = rgb[1];
    rgba[i * 4 + 2] = rgb[2];
    rgba[i * 4 + 3] = alpha;
  }
  return { width, height, rgba };
}

export function paintRect(
  image: BrandMarkRaster,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: readonly [number, number, number],
) {
  for (let y = Math.max(0, y0); y < Math.min(image.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(image.width, x0 + w); x++) {
      const p = (y * image.width + x) * 4;
      image.rgba[p] = rgb[0];
      image.rgba[p + 1] = rgb[1];
      image.rgba[p + 2] = rgb[2];
      image.rgba[p + 3] = 255;
    }
  }
}

/** Synthetic wordmark ("MAILBOXES · ACME") matching the aspect and stroke structure of template family M1. */
export function paintWordmark(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number) {
  const topH = Math.max(4, Math.round(h * 0.56));
  for (let k = 0; k < 8; k++) {
    const gx = x0 + Math.round((k * w) / 8.2);
    const gw = Math.max(2, Math.round(w * 0.085));
    paintRect(image, gx, y0, gw, topH, [25, 32, 48]);
    paintRect(image, gx, y0, Math.max(1, Math.round(gw * 0.45)), topH, [18, 24, 38]);
  }
  const ruleY = y0 + Math.round(h * 0.66);
  paintRect(image, x0, ruleY, w, Math.max(1, Math.round(h * 0.06)), [175, 45, 45]);
  const subY = y0 + Math.round(h * 0.78), subH = Math.max(2, h - (subY - y0));
  for (let k = 0; k < 10; k++) {
    paintRect(image, x0 + Math.round((k * w) / 10.2), subY, Math.max(1, Math.round(w * 0.065)), subH, [45, 52, 68]);
  }
}

/** Synthetic rounded blue pill badge ("ACME INDUSTRIES") matching template family M2 across scale tiers. */
export function paintPillBadge(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number) {
  const pillH = Math.max(6, Math.round(h * 0.76));
  const rx = Math.max(2, Math.round(pillH * 0.35));
  for (let dy = 0; dy < pillH; dy++) {
    const cy = dy - (pillH - 1) / 2;
    const trim = Math.max(0, Math.round(rx - Math.sqrt(Math.max(0, rx * rx - cy * cy))));
    paintRect(image, x0 + trim, y0 + dy, Math.max(2, w - 2 * trim), 1, [32, 68, 128]);
  }
  // White lettering inside the blue pill.
  for (let k = 0; k < 6; k++) {
    const gx = x0 + Math.round(((k + 0.7) * w) / 7.2);
    paintRect(image, gx, y0 + Math.round(pillH * 0.28), Math.max(2, Math.round(w * 0.08)), Math.max(3, Math.round(pillH * 0.44)), [250, 252, 255]);
  }
  // Tagline row beneath the pill.
  const tagY = y0 + Math.round(h * 0.84), tagH = Math.max(2, h - (tagY - y0));
  for (let k = 0; k < 4; k++) {
    paintRect(image, x0 + Math.round(((k + 0.5) * w) / 4.8), tagY, Math.max(2, Math.round(w * 0.14)), tagH, [85, 92, 105]);
  }
}

/** Paints dark engraved characters ("234" or "JOE") onto a product plaque so negative tests pin product typography. */
export function paintEngravedProductText(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number, glyphs: number) {
  paintRect(image, x0, y0, w, h, [188, 192, 198]);
  for (let g = 0; g < glyphs; g++) {
    const gx = x0 + Math.round(((g + 0.5) * w) / (glyphs + 0.6));
    const gw = Math.max(6, Math.round(w * 0.16));
    const gy = y0 + Math.round(h * 0.28), gh = Math.max(10, Math.round(h * 0.44));
    paintRect(image, gx, gy, gw, 3, [24, 24, 28]);
    paintRect(image, gx, gy + Math.floor(gh / 2), gw, 3, [24, 24, 28]);
    paintRect(image, gx, gy + gh - 3, gw, 3, [24, 24, 28]);
    paintRect(image, gx + gw - 3, gy, 3, gh, [24, 24, 28]);
  }
}
