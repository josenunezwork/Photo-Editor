import type { HandLook } from './look';
import type { OfferedPlace } from './placesStain';
import { middleOf } from './pickPlace';

/** Digits of three by five dots: a worker has no letters to draw with, and nine numbers need none. */
const DIGITS = ['', '26227', '71747', '71717', '55711', '74717', '74757', '71122', '75757', '75717'] as const;

/**
 * The picture that a model gets anyway, with a thin line around each offered place and its number beside it: white on
 * black, so that both show on anything, and the number outside the line, so that it hides nothing of the place.
 */
export function drawPlaces({ seen, pixels: plain }: HandLook, places: readonly OfferedPlace[], closed: boolean): HandLook {
  const [x0, y0, w, h] = seen.box, [width, height] = seen.size, kx = width / w, ky = height / h, pixels = new Uint8ClampedArray(plain), dot = Math.max(2, Math.round(Math.max(width, height) / 256)), wide = 5 * dot, high = 7 * dot;
  const fill = (x: number, y: number, across: number, down: number, light: number) => { for (let v = Math.max(0, y); v < Math.min(height, y + down); v += 1) { const from = Math.max(0, x), to = Math.min(width, x + across); if (to > from) pixels.fill(light, (v * width + from) * 4, (v * width + to) * 4); } };
  const lines = places.map((place) => place.outline.map((p) => ({ x: (p.x - x0) * kx, y: (p.y - y0) * ky })));
  for (const [across, light] of [[4, 0], [2, 255]] as const) for (const line of lines) for (let i = closed ? 0 : 1; i < line.length; i += 1) {
    const a = line.at(i - 1)!, b = line[i]!, steps = Math.max(1, Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))));
    for (let n = 0; n <= steps; n += 1) fill(Math.round(a.x + (b.x - a.x) * n / steps - across / 2), Math.round(a.y + (b.y - a.y) * n / steps - across / 2), across, across, light);
  }
  const taken: { x: number; y: number }[] = [];
  lines.forEach((line, i) => {
    // Just outside its own line, and of all places along it the one farthest from every other line and number.
    const middle = middleOf(line, { width, height }), others = [...lines.filter((_, k) => k !== i).flat(), ...taken.map((t) => ({ x: t.x + wide / 2, y: t.y + high / 2 }))], seats = line.map((p) => {
      const dx = closed ? p.x - middle.x : 0, dy = closed ? p.y - middle.y : 1, long = Math.hypot(dx, dy) || 1;
      return { x: p.x + dx / long * (wide / 2 + 3) - wide / 2, y: p.y + dy / long * (high / 2 + 3) - high / 2 };
    }).filter((s) => s.x >= 0 && s.y >= 0 && s.x + wide <= width && s.y + high <= height);
    const room = (s: { x: number; y: number }) => Math.min(0.12 * width, ...others.map((o) => Math.hypot(o.x - s.x - wide / 2, o.y - s.y - high / 2))), free = seats.reduce<{ x: number; y: number; room: number } | null>((best, s) => { const own = room(s); return best && best.room >= own ? best : { ...s, room: own }; }, null) ?? { x: middle.x - wide / 2, y: middle.y - high / 2 }, x = Math.round(free.x), y = Math.round(free.y);
    taken.push({ x, y }); fill(x, y, wide, high, 0);
    [...DIGITS[i + 1] ?? ''].forEach((row, v) => { for (let u = 0; u < 3; u += 1) if (Number(row) >> (2 - u) & 1) fill(x + (u + 1) * dot, y + (v + 1) * dot, dot, dot, 255); });
  });
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  return { seen, pixels };
}
