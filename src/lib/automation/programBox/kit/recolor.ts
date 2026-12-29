/** Recolors a solid-colored thing in OKLab while keeping its shading, either alone or blended into its photo without an edge rim. */
import { change, checkedPicture, readColor } from './pictures';
import type { Named } from './setting';

type Lab = readonly [number, number, number];

const linear = (channel: number): number => {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

const srgb = (channel: number): number =>
  255 * (channel <= 0.0031308 ? 12.92 * Math.max(0, channel) : 1.055 * channel ** (1 / 2.4) - 0.055);

/** Converts sRGB 0..255 into OKLab so hue and chroma shift without losing shading. */
function rgbToOklab(r: number, g: number, b: number): Lab {
  const lr = linear(r), lg = linear(g), lb = linear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb(L: number, a: number, b: number): readonly [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    srgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    srgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    srgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** Average OKLab of opaque pixels, sampled every fourth pixel first for speed. */
function meanOklab(data: Uint8ClampedArray): Lab {
  let sumL = 0, sumA = 0, sumB = 0, count = 0;
  for (let i = 0; i < data.length; i += 16) {
    if (data[i + 3]! < 200) continue;
    const [L, a, b] = rgbToOklab(data[i]!, data[i + 1]!, data[i + 2]!);
    sumL += L; sumA += a; sumB += b; count += 1;
  }
  if (!count) {
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! === 0) continue;
      const [L, a, b] = rgbToOklab(data[i]!, data[i + 1]!, data[i + 2]!);
      sumL += L; sumA += a; sumB += b; count += 1;
    }
  }
  const by = Math.max(1, count);
  return [sumL / by, sumA / by, sumB / by];
}

const carried = ({ cutOff, name }: Named): { readonly name?: string; readonly cutOff?: readonly string[] } => ({
  ...(name === undefined ? {} : { name }),
  ...(cutOff === undefined ? {} : { cutOff }),
});

function recolorAlone(thing: Named, color: string): Named {
  const source = checkedPicture(thing);
  const [tr, tg, tb] = readColor(color);
  const [targetL, targetA, targetB] = rgbToOklab(tr, tg, tb);
  const [meanL, meanA, meanB] = meanOklab(source.data);
  const painted = change(source, (r, g, b, alpha) => {
    const [x, y, z] = rgbToOklab(r, g, b);
    const light = meanL > 0 && x < meanL ? x * targetL / meanL : meanL < 1 ? targetL + (x - meanL) * (1 - targetL) / (1 - meanL) : targetL;
    const chroma = x > meanL && meanL < 1 ? 1 - (x - meanL) / (1 - meanL) * 0.8 : targetL > 0 ? light / targetL : 0;
    const full = Math.min(1.25, Math.max(0.25, chroma));
    return [...oklabToRgb(light, targetA * full + (y - meanA) * 0.25, targetB * full + (z - meanB) * 0.25), alpha];
  });
  return { ...painted, left: source.left, top: source.top, ...carried(thing) };
}

function recolorOnPhoto(photo: Named, thing: Named, color: string): Named {
  const base = checkedPicture(photo), own = checkedPicture(thing);
  const fresh = recolorAlone(thing, color);
  const out = base.data.slice();
  const offsetX = own.left - base.left, offsetY = own.top - base.top;
  // At an edge pixel, photo = cover * thing + (1 - cover) * ground, so adding cover * (new - old) swaps the thing cleanly.
  for (let y = 0; y < own.height; y += 1) {
    const py = offsetY + y;
    if (py < 0 || py >= base.height) continue;
    for (let x = 0; x < own.width; x += 1) {
      const px = offsetX + x;
      if (px < 0 || px >= base.width) continue;
      const from = (y * own.width + x) * 4, cover = own.data[from + 3]! / 255;
      if (cover === 0) continue;
      const to = (py * base.width + px) * 4;
      for (let c = 0; c < 3; c += 1) out[to + c] = base.data[to + c]! + cover * (fresh.data[from + c]! - own.data[from + c]!);
    }
  }
  return { width: base.width, height: base.height, left: base.left, top: base.top, data: out, ...carried(photo) };
}

/** Gives a thing alone in a new color, or the whole photo with that thing recolored cleanly along its edge. */
export function recolor(thing: Named, color: string): Named;
export function recolor(photo: Named, thing: Named, color: string): Named;
export function recolor(first: Named, second: Named | string, third?: string): Named {
  if (typeof second === 'string' && third === undefined) return recolorAlone(first, second);
  if (typeof third === 'string') return recolorOnPhoto(first, second as Named, third);
  throw new Error("recolor takes (thing, '#rrggbb') or (photo, thing, '#rrggbb').");
}
