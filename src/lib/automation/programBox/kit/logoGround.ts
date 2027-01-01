/** Takes the even ground away on which a logo was saved, so that only the logo itself is printed. */
import { encodeLinear, SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';
import { cut, inkBox, type Picture } from './pictures';

/** `gone`: all of that color. `outside`: only what lies round the logo. `stays`: a label with its ground. */
export type LogoGround = 'gone' | 'outside' | 'stays';

/** What stands on one line with another just as high, each within this share of its height, is a letter of a word, unless it fills its box as a sign does. */
const ONE_LINE = 0.08, FILLED = 0.9;
/** A ground of a color belongs to a label, and so does one inside a frame that leaves less than this round it. Only plain white is no ground. */
const NEAR = 12, EVEN = 0.85, WHITE = 240, FRAMED = 0.12;

/** Numbers the connected patches of `inside` from 1. */
function patchesOf(inside: Uint8Array, width: number, height: number): { readonly labels: Int32Array; readonly count: number } {
  const labels = new Int32Array(inside.length), stack = new Int32Array(inside.length);
  let count = 0;
  for (let from = 0; from < inside.length; from += 1) {
    if (!inside[from] || labels[from]) continue;
    count += 1; labels[from] = count; stack[0] = from;
    for (let left = 1; left > 0;) {
      const p = stack[left -= 1]!, x = p % width, y = (p - x) / width;
      const step = (q: number): void => { if (inside[q] && !labels[q]) { labels[q] = count; stack[left] = q; left += 1; } };
      if (x > 0) step(p - 1);
      if (x < width - 1) step(p + 1);
      if (y > 0) step(p - width);
      if (y < height - 1) step(p + width);
    }
  }
  return { labels, count };
}

/** A layer comes with clear room round it, and one that was made smaller with a soft rim one or two pixels wide: what lies inside of both. */
function withoutRim(given: Picture): Picture {
  const logo = cut(given, inkBox(given) ?? undefined);
  const { data, height, width } = logo;
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, p = 3; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 4) if (data[p]! > 250) { left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  const isRim = right > left && (left > 0 || top > 0 || right < width || bottom < height) && Math.max(left, width - right) <= 3 && Math.max(top, height - bottom) <= 3;
  return isRim ? cut(logo, { left: logo.left + left, top: logo.top + top, right: logo.left + right, bottom: logo.top + bottom }) : logo;
}

export function freeLogo(given: Picture, ground?: LogoGround): Picture {
  if (ground === 'stays' || !inkBox(given)) return given;
  const logo = withoutRim(given), { data, height, width } = logo, border: number[] = [];
  for (let x = 0; x < width; x += 1) border.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y += 1) border.push(y * width, y * width + width - 1);
  if (border.filter((p) => data[p * 4 + 3]! > 250).length < border.length * EVEN) return logo;
  const matte = [0, 1, 2].map((c) => border.map((p) => data[p * 4 + c]!).sort((a, b) => a - b)[border.length >> 1]!);
  const isNear = (p: number): boolean => data[p * 4 + 3]! > 250 && matte.every((one, c) => Math.abs(data[p * 4 + c]! - one) <= NEAR);
  if (border.filter(isNear).length < border.length * EVEN || (ground === undefined && Math.min(...matte) < WHITE)) return logo;

  const flat = Uint8Array.from({ length: width * height }, (_, p) => (isNear(p) ? 1 : 0)), { count, labels } = patchesOf(flat, width, height), goes = new Uint8Array(count + 1);
  for (const p of border) goes[labels[p]!] = 1;
  goes[0] = 0;
  if (ground === undefined && labels.reduce((sum, label) => sum + goes[label]!, 0) < labels.length * FRAMED) return logo;
  if (ground === 'gone') goes.fill(1, 1);
  else if (ground !== 'outside') {
    // The hole of a letter lets the ground through; white lettering in a solid sign is part of the sign.
    const whole = patchesOf(flat.map((_, p) => (goes[labels[p]!] ? 0 : 1)), width, height), about = Array.from({ length: whole.count + 1 }, () => ({ left: width, top: height, right: 0, bottom: 0, ink: 0, pixels: 0 })), all = { left: width, top: height, right: 0, bottom: 0 };
    whole.labels.forEach((label, p) => {
      if (!label) return;
      const one = about[label]!, x = p % width, y = (p - x) / width;
      one.pixels += 1; one.ink += 1 - flat[p]!;
      for (const box of [one, all]) { box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); }
    });
    const isLetter = about.map(({ bottom, left, pixels, right, top }, n) => pixels < (right - left) * (bottom - top) * FILLED && about.some((other, m) => m !== n && other.pixels > 0 && Math.max(Math.abs(other.top - top), Math.abs(other.bottom - bottom)) <= (bottom - top) * ONE_LINE));
    const isSign = about.map(({ bottom, ink, left, pixels, right, top }, n) => !isLetter[n] && right - left >= (all.right - all.left) * 0.2 && bottom - top >= (all.bottom - all.top) * 0.5 && ink >= pixels * 0.6 && pixels >= (right - left) * (bottom - top) * 0.45);
    labels.forEach((label, p) => { if (label && !isSign[whole.labels[p]!]) goes[label] = 1; });
  }

  const out = data.slice(), base = matte.map((one) => LINEAR[one]!), isGone = (p: number): boolean => goes[labels[p]!] === 1, farOf = (p: number): number => base.reduce((sum, one, c) => sum + (LINEAR[data[p * 4 + c]!]! - one) ** 2, 0);
  // What a JPEG leaves round lettering is not ink: far paler than the ink itself, and with none beside it.
  const inks = Array.from({ length: 20_000 }, (_, n) => Math.floor((n + 0.5) / 20_000 * width * height)).filter((p) => !flat[p]).map(farOf).sort((a, b) => a - b), noise = (inks[inks.length >> 1] ?? 0) * 0.02;
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    if (isGone(p)) { out[p * 4 + 3] = 0; continue; }
    // A pixel at the edge is a mix of the ground and the ink next to it: only its ink stays.
    let atEdge = false, most = 0, ink = p;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
      if (x + dx < 0 || y + dy < 0 || x + dx >= width || y + dy >= height) continue;
      const q = p + dy * width + dx;
      if (isGone(q)) { atEdge = true; continue; }
      const far = farOf(q);
      if (far > most) { most = far; ink = q; }
    }
    if (!atEdge || !most) continue;
    if (most < noise) { out[p * 4 + 3] = 0; continue; }
    const share = base.reduce((sum, one, c) => sum + (LINEAR[data[p * 4 + c]!]! - one) * (LINEAR[data[ink * 4 + c]!]! - one), 0) / most;
    if (share >= 0.97) continue;
    out.set([0, 1, 2].map((c) => encodeLinear(LINEAR[data[ink * 4 + c]!]!)), p * 4);
    out[p * 4 + 3] = Math.round(255 * Math.max(0, share));
  }
  return { ...logo, data: out };
}
