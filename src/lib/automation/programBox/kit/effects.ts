/**
 * Shadows, strokes, glows and overlays of a layer, drawn from the shape of the layer. Photoshop publishes no formulas for them:
 * whoever draws a file with effects compares the unchanged file with the finished picture that lies in it (finished.ts).
 */
import type { BlendMode, Color, LayerEffectsInfo, UnitsValue } from 'ag-psd';

import { blankPicture, type Box, type Picture, type Rgb } from './pictures';

type Effect = { readonly enabled?: boolean; readonly present?: boolean };
type Table = (mode: BlendMode) => Uint8Array | null;
const isOn = (effect: Effect | undefined): boolean => effect !== undefined && effect.enabled !== false && effect.present !== false;
const listed = <T extends Effect>(effects: T | readonly T[] | undefined): T[] => (Array.isArray(effects) ? effects as readonly T[] : effects ? [effects as T] : []).filter(isOn);

/** The effects that are switched on, by name. */
export function effectsOn(effects: LayerEffectsInfo | undefined): string[] {
  if (!effects || effects.disabled) return [];
  return Object.entries(effects).flatMap(([key, value]) => (typeof value === 'object' && value !== null && listed(value as Effect | Effect[]).length ? [key] : []));
}

const pixels = (value: UnitsValue | undefined, scale: number): number | null => (value === undefined ? 0 : value.units === 'Pixels' ? value.value * scale : null);
const rgbOf = (color: Color | undefined): Rgb | null => (!color ? [0, 0, 0] : 'r' in color ? [color.r, color.g, color.b] : 'fr' in color ? [color.fr * 255, color.fg * 255, color.fb * 255] : null);
const isPlainContour = (contour: { curve?: readonly { x: number; y: number }[] } | undefined): boolean => !contour?.curve || contour.curve.every(({ x, y }) => Math.abs(x - y) < 1);
const DRAWN = new Set(['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'solidFill', 'gradientOverlay', 'stroke']);
const WORDS: Readonly<Record<string, string>> = { bevel: 'a bevel', satin: 'satin', patternOverlay: 'a pattern' };

/** Which effect cannot be drawn here, in words, or null. */
export function effectNotDrawn(effects: LayerEffectsInfo | undefined): string | null {
  for (const key of effectsOn(effects)) {
    if (!DRAWN.has(key)) return `it has ${WORDS[key] ?? key} as an effect`;
    for (const effect of listed(effects![key as 'dropShadow'])) {
      const { choke, color, contour, distance, size } = effect, more = effect as { fillType?: string; gradient?: { type?: string }; noise?: number; type?: string; blendMode?: string };
      if (!isPlainContour(contour)) return `its ${key} has a contour of its own`;
      if (more.noise) return `its ${key} has noise`;
      if ((more.fillType && more.fillType !== 'color') || more.gradient?.type === 'noise') return `its ${key} is painted with a gradient or a pattern`;
      if (key === 'gradientOverlay' && !['linear', 'radial', 'reflected'].includes(more.type ?? 'linear')) return `its gradient is of the kind “${more.type!}”`;
      if (key === 'stroke' && more.blendMode && more.blendMode !== 'normal') return `its stroke has the blend mode “${more.blendMode}”`;
      if (!rgbOf(color) || [choke, distance, size].some((value) => value && value.units !== 'Pixels')) return `its ${key} is measured in a way this kit does not know`;
    }
  }
  return null;
}

// ── Shapes: how much of each pixel is covered, 0 to 1 ──

interface Shape extends Box { readonly width: number; readonly height: number; readonly cover: Float32Array }
const shapeOf = (picture: Picture, room: number): Shape => {
  const width = picture.width + room * 2, height = picture.height + room * 2, cover = new Float32Array(width * height);
  for (let y = 0; y < picture.height; y += 1) for (let x = 0; x < picture.width; x += 1) cover[(y + room) * width + x + room] = picture.data[(y * picture.width + x) * 4 + 3]! / 255;
  return { left: picture.left - room, top: picture.top - room, right: picture.left - room + width, bottom: picture.top - room + height, width, height, cover };
};

/** Three boxes one after the other look like a Gaussian bell; what lies outside counts as `outside`. */
function blurred({ cover, height, width }: Shape, sigma: number, outside: number): Float32Array {
  if (sigma < 0.3) return cover;
  const ideal = Math.sqrt(12 * sigma * sigma / 3 + 1), low = Math.floor(ideal) - (Math.floor(ideal) % 2 ? 0 : 1), lows = Math.round((12 * sigma * sigma - 3 * low * low - 12 * low - 9) / (-4 * low - 4));
  let from = cover.slice(), to = new Float32Array(cover.length);
  const run = (count: number, length: number, step: number, next: number, radius: number): void => {
    for (let line = 0; line < count; line += 1) {
      const start = line * next, at = (n: number): number => (n < 0 || n >= length ? outside : from[start + n * step]!);
      let sum = 0;
      for (let n = -radius; n <= radius; n += 1) sum += at(n);
      for (let n = 0; n < length; n += 1) { to[start + n * step] = sum / (radius * 2 + 1); sum += at(n + radius + 1) - at(n - radius); }
    }
    [from, to] = [to, from];
  };
  for (let pass = 0; pass < 3; pass += 1) {
    const radius = ((pass < lows ? low : low + 2) - 1) / 2;
    if (radius < 1) continue;
    run(height, width, 1, width, radius);
    run(width, height, width, 1, radius);
  }
  return from;
}

/** How far each pixel lies from the shape, in pixels, to about a tenth of one: 0 inside. By Felzenszwalb and Huttenlocher, started from the soft edge. */
function farFrom({ cover, height, width }: Shape, isInverse: boolean): Float32Array {
  const FAR = 1e10, out = new Float32Array(width * height), most = Math.max(width, height), line = new Float64Array(most), found = new Float64Array(most), at = new Int32Array(most), edge = new Float64Array(most + 1);
  for (let n = 0; n < out.length; n += 1) { const share = isInverse ? 1 - cover[n]! : cover[n]!; out[n] = share >= 0.998 ? 0 : share <= 0.002 ? FAR : (1 - share) ** 2; }
  const go = (length: number, start: number, step: number): void => {
    for (let n = 0; n < length; n += 1) line[n] = out[start + n * step]!;
    let last = 0; at[0] = 0; edge[0] = -FAR; edge[1] = FAR;
    for (let q = 1; q < length; q += 1) {
      let cross = 0;
      for (;;) { const p = at[last]!; cross = (line[q]! + q * q - line[p]! - p * p) / (2 * q - 2 * p); if (cross > edge[last]! || last === 0) break; last -= 1; }
      if (cross <= edge[last]!) { at[last] = q; edge[last + 1] = FAR; continue; }
      last += 1; at[last] = q; edge[last] = cross; edge[last + 1] = FAR;
    }
    for (let q = 0, k = 0; q < length; q += 1) { while (edge[k + 1]! < q) k += 1; const p = at[k]!; found[q] = (q - p) ** 2 + line[p]!; }
    for (let n = 0; n < length; n += 1) out[start + n * step] = found[n]!;
  };
  for (let x = 0; x < width; x += 1) go(height, x, width);
  for (let y = 0; y < height; y += 1) go(width, y * width, 1);
  for (let n = 0; n < out.length; n += 1) out[n] = Math.sqrt(out[n]!);
  return out;
}
const within = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);
/** The shape, larger by so many pixels on each side; smaller when `by` is below 0. */
function grown(shape: Shape, by: number): Float32Array {
  if (by === 0) return shape.cover;
  const far = farFrom(shape, by < 0), size = Math.abs(by);
  return by > 0 ? far.map((one) => within(size - one + 1)) : far.map((one) => 1 - within(size - one + 1));
}
const moved = (shape: Shape, dx: number, dy: number, outside: number): Float32Array => {
  const { cover, height, width } = shape, out = new Float32Array(cover.length).fill(outside), x0 = Math.floor(dx), y0 = Math.floor(dy), fx = dx - x0, fy = dy - y0;
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= width || y >= height ? outside : cover[y * width + x]!);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = x - x0, v = y - y0;
    out[y * width + x] = fx < 0.01 && fy < 0.01 ? at(u, v) : (at(u, v) * (1 - fx) + at(u - 1, v) * fx) * (1 - fy) + (at(u, v - 1) * (1 - fx) + at(u - 1, v - 1) * fx) * fy;
  }
  return out;
};

// ── Painting ──

/** A color for each place of the layer's box, and how much of it. */
type Paint = (x: number, y: number) => readonly [number, number, number, number];
interface Stops { readonly colorStops: readonly { color: Color; location: number; midpoint: number }[]; readonly opacityStops: readonly { opacity: number; location: number; midpoint: number }[] }
function gradientPaint({ angle = 90, gradient, reverse = false, scale = 100, type = 'linear' }: { angle?: number; gradient?: Stops; reverse?: boolean; scale?: number; type?: string }, box: Box): Paint {
  const between = <T extends { location: number; midpoint: number }>(stops: readonly T[], at: number): readonly [T, T, number] => {
    const all = [...stops].sort((a, b) => a.location - b.location), next = all.findIndex(({ location }) => location >= at), high = all[next < 0 ? all.length - 1 : next]!, low = all[Math.max(0, (next < 0 ? all.length : next) - 1)]!;
    if (high === low || high.location === low.location) return [high, high, 0];
    // The middle says where both are mixed half and half.
    const share = (at - low.location) / (high.location - low.location), middle = Math.min(0.99, Math.max(0.01, high.midpoint || 0.5));
    return [low, high, share <= middle ? share / middle / 2 : 0.5 + (share - middle) / (1 - middle) / 2];
  };
  const { colorStops, opacityStops } = gradient!, ramp = Array.from({ length: 257 }, (_, n): readonly [number, number, number, number] => {
    const at = (reverse ? 256 - n : n) / 256, [a, b, t] = between(colorStops, at), one = rgbOf(a.color) ?? [0, 0, 0], two = rgbOf(b.color) ?? [0, 0, 0], [c, d, u] = opacityStops.length ? between(opacityStops, at) : [{ opacity: 1 }, { opacity: 1 }, 0] as const;
    return [one[0] + (two[0] - one[0]) * t, one[1] + (two[1] - one[1]) * t, one[2] + (two[2] - one[2]) * t, c.opacity + (d.opacity - c.opacity) * u];
  });
  const turn = angle * Math.PI / 180, [cos, sin] = [Math.cos(turn), -Math.sin(turn)], width = box.right - box.left, height = box.bottom - box.top, length = Math.min(width / Math.max(1e-6, Math.abs(cos)), height / Math.max(1e-6, Math.abs(sin))) * scale / 100;
  const middleX = (box.left + box.right) / 2, middleY = (box.top + box.bottom) / 2;
  return (x, y) => {
    const dx = x + 0.5 - middleX, dy = y + 0.5 - middleY, along = (dx * cos + dy * sin) / length;
    return ramp[Math.round(within(type === 'radial' ? Math.hypot(dx, dy) * 2 / length : type === 'reflected' ? Math.abs(along) * 2 : along + 0.5) * 256)]!;
  };
}

/** What lies below a layer because of its effects, and the layer itself with what they paint on it. */
export interface WithEffects { readonly below: readonly { readonly picture: Picture; readonly mode: BlendMode }[]; readonly own: Picture }

/** `inked`: the layer alone, its alpha being its shape. `fillOpacity` fades the layer and not its effects. */
export function withEffects(inked: Picture, effects: LayerEffectsInfo, fillOpacity: number, table: Table): WithEffects {
  const scale = effects.scale ?? 1, px = (value: UnitsValue | undefined): number => pixels(value, scale) ?? 0, light = (effect: { angle?: number }): number => (effect.angle ?? 120) * Math.PI / 180;
  const shadows = listed(effects.dropShadow), inner = listed(effects.innerShadow), glows = listed(effects.outerGlow), inside = listed(effects.innerGlow), colors = listed(effects.solidFill), ramps = listed(effects.gradientOverlay as LayerEffectsInfo['gradientOverlay']), strokes = listed(effects.stroke);
  const room = Math.ceil(Math.max(2, ...shadows.map((one) => px(one.distance) + px(one.size) * 1.6), ...glows.map((one) => px(one.size) * 1.6), ...strokes.map((one) => (one.position === 'inside' ? 0 : px(one.size))))) + 2;
  const shape = shapeOf(inked, room), { cover, height, left, top, width } = shape, paper = (): Picture => blankPicture(width, height, left, top), hollow = 1 - fillOpacity;
  const painted = (color: Rgb, share: (at: number) => number): Picture => {
    const out = paper();
    for (let at = 0; at < cover.length; at += 1) { const part = share(at); if (part > 0.001) { out.data[at * 4] = color[0]; out.data[at * 4 + 1] = color[1]; out.data[at * 4 + 2] = color[2]; out.data[at * 4 + 3] = part * 255; } }
    return out;
  };
  /** Choke takes its share of the size as solid ground and leaves less to be soft. */
  const soft = (from: Shape, size: number, choke: number, outside: number): Float32Array => blurred(choke > 0 ? { ...from, cover: grown(from, size * choke) } : from, size * (1 - choke) / 2, outside);
  const below: { picture: Picture; mode: BlendMode }[] = [];
  for (const one of [...shadows].reverse()) {
    const far = px(one.distance), spread = soft({ ...shape, cover: moved(shape, -Math.cos(light(one)) * far, Math.sin(light(one)) * far, 0) }, px(one.size), (one.choke?.value ?? 0) / 100, 0), share = one.opacity ?? 1, hides = one.layerConceals !== false;
    below.push({ mode: one.blendMode ?? 'multiply', picture: painted(rgbOf(one.color)!, (at) => spread[at]! * share * (hides ? 1 - cover[at]! * hollow : 1)) });
  }
  for (const one of glows) {
    const spread = soft(shape, px(one.size), (one.choke?.value ?? 0) / 100, 0), share = one.opacity ?? 1;
    below.push({ mode: one.blendMode ?? 'screen', picture: painted(rgbOf(one.color)!, (at) => spread[at]! * share * (1 - cover[at]! * hollow)) });
  }
  // The layer as if it covered every pixel whole: its color and how much of it; the shape comes last, so that soft edges stay as soft as they were.
  const own = paper(), tone = own.data, full = new Float32Array(cover.length).fill(fillOpacity);
  for (let y = 0; y < inked.height; y += 1) tone.set(inked.data.subarray(y * inked.width * 4, (y + 1) * inked.width * 4), ((y + room) * width + room) * 4);
  const over = (paint: Paint, share: (at: number) => number, mode: BlendMode): void => {
    const mixed = table(mode);
    for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 1) {
      if (!cover[at]) continue;
      const [r, g, b, a] = paint(x + left, y + top), part = share(at) * a, was = full[at]!, sum = part + was * (1 - part);
      if (part <= 0) continue;
      [r, g, b].forEach((color, channel) => { const old = tone[at * 4 + channel]!, blend = mixed ? mixed[old << 8 | Math.round(color)]! * was + color * (1 - was) : color; tone[at * 4 + channel] = (blend * part + old * was * (1 - part)) / sum; });
      full[at] = sum;
    }
  };
  const box = { left: inked.left, top: inked.top, right: inked.left + inked.width, bottom: inked.top + inked.height }, flat = (color: Rgb): Paint => { const one = [...color, 1] as const; return () => one; };
  for (const one of [...ramps].reverse()) over(gradientPaint(one as Parameters<typeof gradientPaint>[0], box), () => one.opacity ?? 1, (one.blendMode ?? 'normal') as BlendMode);
  for (const one of [...colors].reverse()) over(flat(rgbOf(one.color)!), () => one.opacity ?? 1, one.blendMode ?? 'normal');
  const holes: Shape = { ...shape, cover: inside.length || inner.length ? cover.map((one) => 1 - one) : cover };
  for (const one of inside) {
    const spread = soft(holes, px(one.size), (one.choke?.value ?? 0) / 100, 1), isCenter = (one as { source?: string }).source === 'center';
    over(flat(rgbOf(one.color)!), (at) => (isCenter ? 1 - spread[at]! : spread[at]!) * (one.opacity ?? 1), one.blendMode ?? 'screen');
  }
  for (const one of [...inner].reverse()) {
    const far = px(one.distance), spread = soft({ ...holes, cover: moved(holes, -Math.cos(light(one)) * far, Math.sin(light(one)) * far, 1) }, px(one.size), (one.choke?.value ?? 0) / 100, 1);
    over(flat(rgbOf(one.color)!), (at) => spread[at]! * (one.opacity ?? 1), one.blendMode ?? 'multiply');
  }
  for (let at = 0; at < cover.length; at += 1) tone[at * 4 + 3] = cover[at]! * full[at]! * 255;
  // A ring takes the place of what it lies on and stands beside it without a seam.
  for (const one of [...strokes].reverse()) {
    const size = px(one.size), out = one.position === 'inside' ? cover : grown(shape, one.position === 'center' ? size / 2 : size), hole = one.position === 'inside' ? grown(shape, -size) : one.position === 'center' ? grown(shape, -size / 2) : cover, color = rgbOf(one.color)!, share = one.opacity ?? 1;
    for (let at = 0; at < cover.length; at += 1) {
      const ring = Math.max(0, out[at]! - hole[at]!) * share;
      if (ring < 0.001) continue;
      const was = tone[at * 4 + 3]! / 255, keeps = Math.min(was, 1 - ring), sum = keeps + ring;
      for (let channel = 0; channel < 3; channel += 1) tone[at * 4 + channel] = (tone[at * 4 + channel]! * keeps + color[channel]! * ring) / sum;
      tone[at * 4 + 3] = sum * 255;
    }
  }
  return { below, own };
}

/** How far the effects reach beyond the layer, in pixels. */
export function reachOf(effects: LayerEffectsInfo | undefined): number {
  if (!effectsOn(effects).length) return 0;
  const px = (value: UnitsValue | undefined): number => pixels(value, effects!.scale ?? 1) ?? 0;
  return Math.ceil(Math.max(0, ...listed(effects!.dropShadow).map((one) => px(one.distance) + px(one.size) * 1.6), ...listed(effects!.outerGlow).map((one) => px(one.size) * 1.6), ...listed(effects!.stroke).map((one) => px(one.size)))) + 5;
}
