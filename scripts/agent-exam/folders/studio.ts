/**
 * Builds the folders of the jobs from a few cut-out products and measures what came back. One page of a browser draws and
 * reads; nothing of the photo editor is in it. What a shot was built from is known, so its result can be judged by program.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';

export type Rgb = readonly [number, number, number];
export interface Shot {
  readonly file: string;
  /** Files of the product folder: a cut-out as PNG, laid on the ground, or a whole photo. */
  readonly of: readonly string[];
  readonly size: readonly [number, number];
  /** One color, or two from top to bottom. */
  readonly ground?: readonly string[];
  /** The longer side of the product as a share of the frame, and where its middle lies. */
  readonly fill?: number;
  readonly at?: readonly [number, number];
  /** Turns the product's color round the wheel, so that one shoe makes several. */
  readonly hue?: number;
  /** Multiplies light, and each of red, green and blue: a dark room, a yellow lamp. */
  readonly light?: number;
  readonly cast?: Rgb;
  readonly shadow?: boolean;
  readonly logo?: boolean;
  /** Ends in the middle of the file. */
  readonly damaged?: boolean;
}
export type Seen = Readonly<{
  width: number; height: number; kind: string; bytes: number;
  /** Color of the four corners, and how far they lie apart. */
  ground: Rgb; uneven: number;
  /** What differs clearly from the ground, as shares of the frame: left, top, right, bottom. */
  box: readonly [number, number, number, number] | null;
  /** Mean color of the middle of that. */
  own: Rgb;
  /** The bottom right corner, where the logo of the jobs stands: how much it differs from the ground. */
  corner: number;
  small: Readonly<{ width: number; height: number; data: Uint8ClampedArray }>;
}>;

const PICTURE = /\.(?:jpe?g|png|webp|avif)$/iu;
export const plain = (name: string): string => basename(name, extname(name)).normalize('NFC').toLowerCase();
export const digest = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');
/** Every picture under a folder, without what starts with a dot. */
export function picturesIn(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => !name.startsWith('.')).sort().flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? picturesIn(path) : PICTURE.test(name) ? [path] : [];
  });
}

export class Studio {
  private readonly known = new Map<string, Promise<Seen | null>>();
  private constructor(private readonly browser: Browser, private readonly page: Page, private readonly products: string) {}
  static async open(products: string): Promise<Studio> {
    const browser = await chromium.launch(), page = await browser.newPage();
    return new Studio(browser, page, products);
  }
  close(): Promise<void> { return this.browser.close(); }
  private address = (file: string) => `data:image/${/png$/iu.test(file) ? 'png' : /webp$/iu.test(file) ? 'webp' : /avif$/iu.test(file) ? 'avif' : 'jpeg'};base64,${readFileSync(file).toString('base64')}`;

  async shoot(shot: Shot): Promise<Buffer> {
    const made = await this.page.evaluate(async ({ shot: { at = [0.5, 0.5], cast = [1, 1, 1], fill = 0.6, ground, hue = 0, light = 1, logo, shadow = true, size: [width, height] }, pictures, png }) => {
      const load = async (src: string) => { const image = new Image(); image.src = src; await image.decode(); return image; };
      const canvas = Object.assign(document.createElement('canvas'), { width, height }), pen = canvas.getContext('2d')!;
      const things = await Promise.all(pictures.map(load));
      if (ground) {
        const down = pen.createLinearGradient(0, 0, 0, height);
        ground.forEach((color, i) => down.addColorStop(ground.length === 1 ? 0 : i / (ground.length - 1), color));
        pen.fillStyle = down; pen.fillRect(0, 0, width, height);
        things.forEach((thing, i) => {
          const scale = (Math.min(width, height) * fill) / Math.max(thing.width, thing.height) / (things.length > 1 ? 1.6 : 1), w = thing.width * scale, h = thing.height * scale;
          const x = width * (at[0] + (things.length > 1 ? (i - 0.5) * 0.46 : 0)) - w / 2, y = height * at[1] - h / 2;
          if (shadow) {
            pen.save(); pen.filter = `blur(${String(Math.round(w * 0.03))}px)`; pen.fillStyle = 'rgba(0,0,0,0.32)';
            pen.beginPath(); pen.ellipse(x + w / 2, y + h * 0.985, w * 0.43, h * 0.035, 0, 0, 7); pen.fill(); pen.restore();
          }
          pen.save(); pen.filter = hue ? `hue-rotate(${String(hue)}deg)` : 'none'; pen.imageSmoothingQuality = 'high'; pen.drawImage(thing, x, y, w, h); pen.restore();
        });
      } else {
        const thing = things[0]!, scale = Math.max(width / thing.width, height / thing.height);
        pen.imageSmoothingQuality = 'high'; pen.drawImage(thing, (width - thing.width * scale) / 2, (height - thing.height * scale) / 2, thing.width * scale, thing.height * scale);
      }
      if (light !== 1 || cast.some((part) => part !== 1)) {
        const pixels = pen.getImageData(0, 0, width, height);
        for (let i = 0; i < pixels.data.length; i += 1) if (i % 4 < 3) pixels.data[i] = pixels.data[i]! * light * cast[i % 4]!;
        pen.putImageData(pixels, 0, 0);
      }
      if (logo) {
        const u = Math.min(width, height);
        pen.fillStyle = '#c8452f'; pen.fillRect(width - u * 0.2, height - u * 0.1, u * 0.16, u * 0.06);
        pen.fillStyle = '#ffffff'; pen.font = `bold ${String(Math.round(u * 0.04))}px sans-serif`; pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.fillText('NORDO', width - u * 0.12, height - u * 0.068);
      }
      return canvas.toDataURL(png ? 'image/png' : 'image/jpeg', 0.94);
    }, { shot, pictures: shot.of.map((name) => this.address(join(this.products, name))), png: /png$/iu.test(shot.file) });
    const file = Buffer.from(made.slice(made.indexOf(',') + 1), 'base64');
    return shot.damaged ? file.subarray(0, Math.round(file.length * 0.18)) : file;
  }

  /** Null when no browser can open the file. */
  see(file: string): Promise<Seen | null> {
    const key = digest(file);
    if (!this.known.has(key)) this.known.set(key, this.read(file));
    return this.known.get(key)!;
  }
  private async read(file: string): Promise<Seen | null> {
    const read = await this.page.evaluate(async (src) => {
      const image = new Image(); image.src = src;
      try { await image.decode(); } catch { return null; }
      const scale = Math.min(1, 500 / Math.max(image.width, image.height)), width = Math.round(image.width * scale), height = Math.round(image.height * scale);
      const pen = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d')!;
      pen.imageSmoothingQuality = 'high'; pen.drawImage(image, 0, 0, width, height);
      let letters = ''; for (const byte of pen.getImageData(0, 0, width, height).data) letters += String.fromCharCode(byte);
      return { full: [image.width, image.height] as const, width, height, letters: btoa(letters) };
    }, this.address(file));
    if (!read) return null;
    const { height, width } = read, data = new Uint8ClampedArray(Buffer.from(read.letters, 'base64'));
    const mean = (x0: number, y0: number, x1: number, y1: number): Rgb => {
      const sum = [0, 0, 0]; let n = 0;
      for (let y = Math.max(0, Math.floor(y0)); y < Math.min(height, Math.ceil(y1)); y += 1) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(width, Math.ceil(x1)); x += 1) { const i = (y * width + x) * 4; if (data[i + 3]! > 127) { for (let c = 0; c < 3; c += 1) sum[c]! += data[i + c]!; n += 1; } }
      return n === 0 ? [0, 0, 0] : [sum[0]! / n, sum[1]! / n, sum[2]! / n];
    };
    const e = Math.max(3, Math.min(width, height) * 0.03), corners = [mean(0, 0, e, e), mean(width - e, 0, width, e), mean(0, height - e, e, height), mean(width - e, height - e, width, height)];
    const middleOf = (c: number) => corners.map((one) => one[c]!).sort((a, b) => a - b).slice(1, 3).reduce((a, b) => a + b, 0) / 2, ground: Rgb = [middleOf(0), middleOf(1), middleOf(2)];
    const away = (i: number) => Math.max(...[0, 1, 2].map((c) => Math.abs(data[i + c]! - ground[c]!)));
    const across = new Array<number>(width).fill(0), down = new Array<number>(height).fill(0);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (away((y * width + x) * 4) > 70) { across[x]! += 1; down[y]! += 1; }
    const lastOver = (counts: readonly number[]): number => counts.reduce((last, n, at) => (n > 2 ? at : last), -1);
    const left = across.findIndex((n) => n > 2), right = lastOver(across), top = down.findIndex((n) => n > 2), bottom = lastOver(down);
    const box = left < 0 || top < 0 ? null : [left / width, top / height, (right + 1) / width, (bottom + 1) / height] as const;
    const cx = box ? (box[0] + box[2]) / 2 : 0.5, cy = box ? (box[1] + box[3]) / 2 : 0.5, hw = box ? (box[2] - box[0]) * 0.14 : 0.1, hh = box ? (box[3] - box[1]) * 0.14 : 0.1, u = Math.min(width, height);
    let corner = 0, n = 0;
    for (let y = Math.floor(height - u * 0.1); y < height - u * 0.04; y += 1) for (let x = Math.floor(width - u * 0.2); x < width - u * 0.04; x += 1) { corner += away((y * width + x) * 4); n += 1; }
    return {
      width: read.full[0], height: read.full[1], kind: extname(file).slice(1).toLowerCase().replace('jpeg', 'jpg'), bytes: statSync(file).size, ground, box, corner: corner / n,
      uneven: Math.max(...corners.flatMap((one) => one.map((value, c) => Math.abs(value - ground[c]!)))),
      own: mean((cx - hw) * width, (cy - hh) * height, (cx + hw) * width, (cy + hh) * height), small: { width, height, data },
    };
  }
}

/** Mean difference of two pictures of one shape, 0 to 255, outside the corner where the logo stood when `butCorner`. */
export function apart(a: Seen, b: Seen, butCorner = false): number {
  if (a.width !== b.width || a.height !== b.height) return 255;
  const { data, height, width } = a.small, u = Math.min(width, height); let sum = 0, n = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (butCorner && x > width - u * 0.24 && y > height - u * 0.14) continue;
    const i = (y * width + x) * 4; for (let c = 0; c < 3; c += 1) sum += Math.abs(data[i + c]! - b.small.data[i + c]!); n += 3;
  }
  return sum / n;
}
/**
 * What of a picture is neither its product nor its own ground, and what of the product is missing, as shares of the
 * product. `ideal` is the same product, clean, on the same ground; both are laid over each other by their boxes.
 * A shadow is the ground made darker, and is allowed.
 */
export function strayAndMissing(seen: Seen, ideal: Seen): { readonly stray: number; readonly missing: number } | null {
  if (!seen.box || !ideal.box) return null;
  const RIM = 4, isThing = (at: Seen, x: number, y: number): 0 | 1 | 2 => {
    const { data, height, width } = at.small, i = (y * width + x) * 4;
    if (x < 0 || y < 0 || x >= width || y >= height) return 0;
    const parts = [0, 1, 2].map((c) => (data[i + c]! + 1) / (at.ground[c]! + 1)), most = Math.max(...parts), least = Math.min(...parts);
    if (Math.max(...[0, 1, 2].map((c) => Math.abs(data[i + c]! - at.ground[c]!))) < 9) return 0;
    return most <= 1.02 && most - least < 0.045 ? 1 : 2;
  };
  const near = (at: Seen, x: number, y: number, is: (kind: number) => boolean) => { for (let dy = -RIM; dy <= RIM; dy += 2) for (let dx = -RIM; dx <= RIM; dx += 2) if (is(isThing(at, x + dx, y + dy))) return true; return false; };
  /** Points of `from` that are surely not in `to`, by the boxes of both. */
  const only = (from: Seen, to: Seen, counts: (kind: number) => boolean) => {
    const [fl, ft, fr, fb] = from.box!, [tl, tt, tr, tb] = to.box!; let n = 0, all = 0;
    for (let y = 0; y < from.small.height; y += 1) for (let x = 0; x < from.small.width; x += 1) {
      if (isThing(from, x, y)) all += 1;
      if (!counts(isThing(from, x, y)) || near(from, x, y, (kind) => kind === 0)) continue;
      const tx = Math.round((tl + (((x + 0.5) / from.small.width - fl) / (fr - fl)) * (tr - tl)) * to.small.width), ty = Math.round((tt + (((y + 0.5) / from.small.height - ft) / (fb - ft)) * (tb - tt)) * to.small.height);
      if (!near(to, tx, ty, (kind) => kind > 0)) n += 1;
    }
    return { n, all };
  };
  const stray = only(seen, ideal, (kind) => kind === 2), missing = only(ideal, seen, (kind) => kind > 0);
  return { stray: stray.n / missing.all, missing: missing.n / missing.all };
}
/** How far two colors lie apart for the eye (CIE76). Below 5 a person hardly sees it, above 15 it is another color. */
export function colorsApart(a: Rgb, b: Rgb): number {
  const lab = (rgb: Rgb) => {
    const [r, g, bl] = rgb.map((byte) => { const v = byte / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116), x = f((0.4124 * r + 0.3576 * g + 0.1805 * bl) / 0.9505), y = f(0.2126 * r + 0.7152 * g + 0.0722 * bl), z = f((0.0193 * r + 0.1192 * g + 0.9505 * bl) / 1.089);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)] as const;
  };
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
