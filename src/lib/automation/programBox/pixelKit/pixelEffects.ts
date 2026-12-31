/**
 * EFFECTS of the deep floor: each does one thing that its numbers say, and none is a style. Dots, colors laid on tones, blocks, steps, dark
 * corners; and what is laid under a thing: its rim, its glow, its shadow. The picture that is given is never written.
 */
import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import { blankPicture, inRange, type Picture } from '@/lib/automation/programBox/kit/pictures';

import { byTables, byteLight, readHow, readNumberAndHow, readPaint, softCover, takePicture, takeCover, type CoverGrid, type Paint, type PaintBytes, type PaintedCover } from './pixelFilters';

const within = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);

/** How large a dot is for each share of ink, 0 to 256 of 256, as its radius in ways from dot to dot: a round one up to where it meets its neighbors, from there on what is left of it inside its own square. */
const DOT = Float32Array.from({ length: 257 }, (_, n) => {
  const share = n / 256, inSquare = (r: number): number => Math.PI * r * r - (r > 0.5 ? 4 * (r * r * Math.acos(0.5 / r) - 0.5 * Math.sqrt(r * r - 0.25)) : 0);
  let low = 0, high = Math.SQRT1_2;
  for (let turn = 0; turn < 40; turn += 1) { const half = (low + high) / 2; if (inSquare(half) < share) low = half; else high = half; }
  return share >= 1 ? Math.SQRT1_2 : high;
});
const HALFTONE = 'halftone(picture, {cell: 12, angle: 45})';
/** A picture as dots of `ink` on `paper`, larger where it is darker: `cell` is the way from dot to dot in pixels, a 120th of the width when none is given, and `angle` turns their rows. */
function halftone(given: Picture, how?: { readonly cell?: number; readonly angle?: number; readonly ink?: Paint; readonly paper?: Paint }): Picture {
  const picture = takePicture(given, HALFTONE), { data, height, width } = picture, asked = readHow(how, ['cell', 'angle', 'ink', 'paper'], HALFTONE);
  const cell = inRange(asked.cell ?? Math.max(2, width / 120), 2, 2000, 'cell', 'It is the way from dot to dot in pixels: 6 is fine print, 24 is seen from afar.'), turn = inRange(asked.angle ?? 45, -360, 360, 'angle', 'It turns the rows of dots, in degrees clockwise: 45 is usual.') * Math.PI / 180;
  const ink = readPaint(asked.ink ?? '#111111', 'The ink of halftone'), paper = readPaint(asked.paper ?? '#f4ecd8', 'The paper of halftone', true), out = new Uint8ClampedArray(data.length);
  // Dots stand on a grid that is turned about the middle of the picture, one of them in that middle.
  const right = Math.cos(turn) / cell, down = Math.sin(turn) / cell, most = Math.ceil(Math.hypot(width, height) / 2 / cell) + 2, side = most * 2 + 1, darks = new Float64Array(side * side), covers = new Float64Array(side * side);
  for (let y = 0, at = 0; y < height; y += 1) {
    let u = (0.5 - width / 2) * right + (y + 0.5 - height / 2) * down + most, v = -(0.5 - width / 2) * down + (y + 0.5 - height / 2) * right + most;
    for (let x = 0; x < width; x += 1, at += 4, u += right, v -= down) { const dot = Math.floor(v + 0.5) * side + Math.floor(u + 0.5); darks[dot] = darks[dot]! + (255 - byteLight(data[at]!, data[at + 1]!, data[at + 2]!)) * data[at + 3]!; covers[dot]! += data[at + 3]!; }
  }
  const radii = new Float32Array(darks.length);
  // A cell that is all dark gets half a pixel more, so that its soft rim covers the corners of its square too.
  for (let dot = 0; dot < radii.length; dot += 1) { const share = covers[dot] ? darks[dot]! / covers[dot]! / 255 * 256 : 0, whole = Math.min(255, Math.floor(share)); radii[dot] = (DOT[whole]! + (DOT[whole + 1]! - DOT[whole]!) * (share - whole)) * cell + (share >= 256 ? 0.5 : 0); }
  for (let y = 0, at = 0; y < height; y += 1) {
    let u = (0.5 - width / 2) * right + (y + 0.5 - height / 2) * down + most, v = -(0.5 - width / 2) * down + (y + 0.5 - height / 2) * right + most;
    for (let x = 0; x < width; x += 1, at += 4, u += right, v -= down) {
      // The four dots around a pixel are the only ones that can reach it.
      const left = Math.floor(u), top = Math.floor(v), a = u - left, b = v - top, dot = top * side + left;
      let inked = 0;
      for (let n = 0; n < 4; n += 1) {
        const radius = radii[dot + (n & 1) + (n >> 1) * side]!, across = n & 1 ? 1 - a : a, along = n >> 1 ? 1 - b : b, share = within(radius - cell * Math.sqrt(across * across + along * along) + 0.5) * Math.min(1, radius * 2);
        if (share > inked) inked = share;
      }
      const dotted = ink[3] * inked, bare = paper[3] * (1 - inked), cover = dotted + bare;
      if (cover > 0) { out[at] = (ink[0] * dotted + paper[0] * bare) / cover; out[at + 1] = (ink[1] * dotted + paper[1] * bare) / cover; out[at + 2] = (ink[2] * dotted + paper[2] * bare) / cover; out[at + 3] = cover * data[at + 3]! / 255; }
    }
  }
  return { ...picture, data: out };
}

const GRADIENT_MAP = "gradientMap(picture, ['#1b2a49', '#f2e9dc'])";
/** The color for each of the 256 tones from dark to light, four bytes each. Clear has no color: colors are mixed by how much they cover. */
function tonesOnto(colors: unknown): Uint8ClampedArray {
  if (!Array.isArray(colors) || colors.length < 2) throw new Error(`${GRADIENT_MAP} needs a list of two colors or more, from the darkest tone to the lightest.`);
  const stops = colors.map((one, n) => readPaint(one, `Color ${(n + 1).toString()} of gradientMap`, true)), last = stops.length - 1, run = new Uint8ClampedArray(1024);
  for (let n = 0; n < 256; n += 1) {
    const place = n / 255 * last, first = Math.min(last - 1, Math.floor(place)), part = place - first, one = stops[first]!, other = stops[first + 1]!, cover = one[3] + (other[3] - one[3]) * part;
    for (let c = 0; c < 3; c += 1) run[n * 4 + c] = cover > 0 ? (one[c]! * one[3] + (other[c]! * other[3] - one[c]! * one[3]) * part) / cover : 0;
    run[n * 4 + 3] = cover;
  }
  return run;
}
/** A picture with its tones laid onto two or more colors, the darkest onto the first and the lightest onto the last. */
function gradientMap(given: Picture, colors: readonly Paint[], how?: undefined): Picture {
  const picture = takePicture(given, GRADIENT_MAP), { data } = picture, run = tonesOnto(colors), out = new Uint8ClampedArray(data.length);
  readHow(how, [], GRADIENT_MAP);
  for (let at = 0; at < data.length; at += 4) { const from = ((byteLight(data[at]!, data[at + 1]!, data[at + 2]!) + 0.5) | 0) * 4; out[at] = run[from]!; out[at + 1] = run[from + 1]!; out[at + 2] = run[from + 2]!; out[at + 3] = data[at + 3]! * run[from + 3]! / 255; }
  return { ...picture, data: out };
}

const PIXELATE = 'pixelate(picture, 12)';
/** A picture in blocks of `size` pixels, each of the mean color of what it covers. */
function pixelate(given: Picture, size: number | { readonly size: number }, how?: undefined): Picture {
  const { first } = readNumberAndHow(size, how, 'size', [], PIXELATE), block = Math.round(inRange(first, 1, 10_000, 'pixelate(picture, size)', 'It is the side of a block in pixels: 8 hides a face, 40 leaves a few squares.')), picture = takePicture(given, PIXELATE), { data, height, width } = picture;
  const out = new Uint8ClampedArray(data.length), across = Math.ceil(width / block), sums = new Float64Array(across * 4), means = new Uint8ClampedArray(across * 4);
  for (let top = 0; top < height; top += block) {
    const bottom = Math.min(height, top + block);
    sums.fill(0);
    for (let y = top, at = top * width * 4; y < bottom; y += 1) for (let x = 0; x < width; x += 1, at += 4) { const to = Math.floor(x / block) * 4, cover = data[at + 3]!; sums[to] = sums[to]! + data[at]! * cover; sums[to + 1] = sums[to + 1]! + data[at + 1]! * cover; sums[to + 2] = sums[to + 2]! + data[at + 2]! * cover; sums[to + 3] = sums[to + 3]! + cover; }
    for (let n = 0; n < across; n += 1) { const cover = sums[n * 4 + 3]!, many = (bottom - top) * (Math.min(width, (n + 1) * block) - n * block); for (let c = 0; c < 3; c += 1) means[n * 4 + c] = cover ? sums[n * 4 + c]! / cover : 0; means[n * 4 + 3] = cover / many; }
    for (let y = top, at = top * width * 4; y < bottom; y += 1) for (let x = 0; x < width; x += 1, at += 4) { const from = Math.floor(x / block) * 4; out[at] = means[from]!; out[at + 1] = means[from + 1]!; out[at + 2] = means[from + 2]!; out[at + 3] = means[from + 3]!; }
  }
  return { ...picture, data: out };
}

const POSTERIZE = 'posterize(picture, 4)';
/** A picture with only so many steps of each of red, green and blue, from none to full. */
function posterize(given: Picture, levels: number | { readonly levels?: number } = 4, how?: undefined): Picture {
  const { first = 4 } = readNumberAndHow(levels, how, 'levels', [], POSTERIZE), steps = Math.round(inRange(first, 2, 256, 'posterize(picture, levels)', 'It is the number of steps for each channel: 2 leaves eight colors, 4 is a poster.'));
  const table = Uint8Array.from({ length: 256 }, (_, value) => Math.round(Math.floor(value * steps / 256) * 255 / (steps - 1)));
  return byTables(takePicture(given, POSTERIZE), [table, table, table]);
}

const VIGNETTE = "vignette(picture, 0.4, {color: '#000000', size: 0.5})";
/** A picture that gets darker toward its corners, or goes toward `color` there, `'transparent'` too: `by` is how much at the very corner, `size` how far in from there it reaches, both 0 to 1. */
function vignette(given: Picture, by: number | { readonly by?: number; readonly color?: Paint; readonly size?: number } = 0.4, how?: { readonly color?: Paint; readonly size?: number }): Picture {
  const { first = 0.4, how: { color = '#000000', size = 0.5 } } = readNumberAndHow(by, how, 'by', ['color', 'size'], VIGNETTE), picture = takePicture(given, VIGNETTE), { data, height, width } = picture;
  const much = inRange(first, 0, 1, 'vignette(picture, by)', '0.4 is clearly seen, 1 leaves only the color at the very corner.'), begin = 1 - inRange(size, 0, 1, 'size', 'It is how far in the corners reach: 0.5 half the way to the middle, 1 all of it.'), [r, g, b, a] = readPaint(color, 'The color of vignette', true), solid = a / 255, out = new Uint8ClampedArray(data);
  for (let y = 0, at = 0; y < height; y += 1) {
    const down = ((y + 0.5) * 2 / height - 1) ** 2;
    for (let x = 0; x < width; x += 1, at += 4) {
      const far = (((x + 0.5) * 2 / width - 1) ** 2 + down) / 2;
      if (far <= begin * begin) continue;
      const way = (Math.sqrt(far) - begin) / (1 - begin), share = much * way * way * (3 - 2 * way), kept = 1 - share, mixed = share * solid, all = kept + mixed;
      if (all > 0) { out[at] = (data[at]! * kept + r * mixed) / all; out[at + 1] = (data[at + 1]! * kept + g * mixed) / all; out[at + 2] = (data[at + 2]! * kept + b * mixed) / all; }
      out[at + 3] = data[at + 3]! * all;
    }
  }
  return { ...picture, data: out };
}

// ── What is laid under a thing ──

/** Less cover than this is none: a clear pixel has no color. */
const FAINTEST = 0.5;
/** What is painted, with `room` clear pixels on every side, and the size of that. */
function withRoom({ cover, height, width }: PaintedCover, room: number, what: string): { readonly cover: Uint8Array; readonly width: number; readonly height: number } {
  const across = width + room * 2, down = height + room * 2, out = new Uint8Array(across * down);
  let some = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0, p = y * width, to = (y + room) * across + room; x < width; x += 1, p += 1, to += 1) { out[to] = cover[p]!; some |= cover[p]!; }
  if (!some) throw new Error(`${what}: nothing is painted here, so there is nothing to lay it around. A picture has to hold a thing with clear ground beside it, as cutOut gives one, or a mask of it.`);
  return { cover: out, width: across, height: down };
}
/** One color, as much of it on each pixel as a cover of 0 to 255 says. */
function painted(cover: ArrayLike<number>, width: number, height: number, left: number, top: number, [r, g, b, a]: PaintBytes, times = 1): Picture {
  const out = blankPicture(width, height, left, top), { data } = out, solid = times * a / 255;
  for (let p = 0, at = 0; p < cover.length; p += 1, at += 4) { const much = cover[p]! * solid; if (much >= FAINTEST) { data[at] = r; data[at + 1] = g; data[at + 2] = b; data[at + 3] = much; } }
  return out;
}

const OUTLINE = "outline(thing, {color: '#ffffff', width: 8})";
/** A picture of an even rim of `width` pixels around what is painted in a picture or a mask, in one `color` and with what it surrounds filled in: laid under the thing it is the white rim of a sticker. */
function outline(given: Picture | Mask | CoverGrid, how?: { readonly color?: Paint; readonly width?: number }): Picture {
  const { color = '#ffffff', width: wide = 8 } = readHow(how, ['color', 'width'], OUTLINE), shape = takeCover(given, OUTLINE), rim = inRange(wide, 0.5, 500, 'width', 'It is the width of the rim in pixels.'), room = Math.ceil(rim) + 1;
  const { cover, height, width } = withRoom(shape, room, OUTLINE);
  // The kit's own `grow` of a mask: the rim moves outward as it is, soft or hard.
  return painted(new Mask({ width, height, left: 0, top: 0, data: new Uint8ClampedArray(0) }, cover).grow(rim).data, width, height, shape.left - room, shape.top - room, readPaint(color, 'The color of outline'));
}

/** A glow or a shadow has faded to nothing so many times its softness away. */
const FADED = 1.5;
const GLOW = "glow(thing, {color: '#ffffff', size: 24, strength: 1})";
/** A picture of soft light in one `color` around what is painted in a picture or a mask, to lay under it: it reaches `size` pixels, and `strength` above 1 makes it denser. */
function glow(given: Picture | Mask | CoverGrid, how?: { readonly color?: Paint; readonly size?: number; readonly strength?: number }): Picture {
  const { color = '#ffffff', size = 24, strength = 1 } = readHow(how, ['color', 'size', 'strength'], GLOW), shape = takeCover(given, GLOW), far = inRange(size, 1, 1000, 'size', 'It is how far the light reaches in pixels.'), room = Math.ceil(far * FADED);
  const dense = inRange(strength, 0, 10, 'strength', '1 is a soft light, 3 a dense one like neon.'), { cover, height, width } = withRoom(shape, room, GLOW);
  return painted(softCover(cover, width, height, far / 2), width, height, shape.left - room, shape.top - room, readPaint(color, 'The color of glow'), dense);
}

const DROP_SHADOW = "dropShadow(thing, {color: '#000000', right: 0, down: 8, blur: 16, opacity: 0.35})";
/** The picture with a soft shadow under it, moved `right` and `down` by so many pixels and `blur` pixels soft; it grows as far as the shadow needs, and its `left` and `top` move with it. */
function dropShadow(given: Picture, how?: { readonly color?: Paint; readonly right?: number; readonly down?: number; readonly blur?: number; readonly opacity?: number }): Picture {
  const { blur = 16, color = '#000000', down = 8, opacity = 0.35, right = 0 } = readHow(how, ['color', 'right', 'down', 'blur', 'opacity'], DROP_SHADOW), picture = takePicture(given, DROP_SHADOW), { data, height, width } = picture;
  const soft = inRange(blur, 0, 1000, 'blur', 'It is how soft the shadow is in pixels: 0 is a hard one.'), dense = inRange(opacity, 0, 1, 'opacity', '0.35 is a light shadow, 1 as dark as its color.'), [r, g, b, a] = readPaint(color, 'The color of dropShadow');
  const across = Math.round(inRange(right, -10_000, 10_000, 'right', 'It is in pixels, and below 0 the shadow falls to the left.')), along = Math.round(inRange(down, -10_000, 10_000, 'down', 'It is in pixels, and below 0 the shadow falls upward.')), reach = Math.ceil(soft * FADED);
  const before = Math.max(0, reach - across), above = Math.max(0, reach - along), wide = width + before + Math.max(0, reach + across), high = height + above + Math.max(0, reach + along), shade = new Uint8Array(wide * high);
  let some = 0;
  for (let y = 0, at = 3; y < height; y += 1) for (let x = 0, to = (y + above + along) * wide + before + across; x < width; x += 1, at += 4, to += 1) { shade[to] = data[at]!; some |= data[at]!; }
  if (!some) throw new Error(`${DROP_SHADOW}: this picture is clear all over, so nothing throws a shadow.`);
  const cast = soft > 0 ? softCover(shade, wide, high, soft / 2) : shade, out = blankPicture(wide, high, picture.left - before, picture.top - above), made = out.data, solid = dense * a / 65_025;
  for (let y = 0, p = 0, to = 0; y < high; y += 1) {
    const isIn = y >= above && y < above + height;
    for (let x = 0, at = ((y - above) * width - before) * 4; x < wide; x += 1, p += 1, to += 4, at += 4) {
      const own = isIn && x >= before && x < before + width ? data[at + 3]! / 255 : 0, under = cast[p]! * solid * (1 - own), all = own + under;
      if (all * 255 < FAINTEST) continue;
      if (own > 0) { made[to] = (data[at]! * own + r * under) / all; made[to + 1] = (data[at + 1]! * own + g * under) / all; made[to + 2] = (data[at + 2]! * own + b * under) / all; } else { made[to] = r; made[to + 1] = g; made[to + 2] = b; }
      made[to + 3] = all * 255;
    }
  }
  return out;
}

export const EFFECTS = { halftone, gradientMap, pixelate, posterize, vignette, outline, glow, dropShadow } as const;
export const EFFECTS_ALSO = {
  dots: 'halftone', newsprint: 'halftone', duotone: 'gradientMap', tritone: 'gradientMap', colorize: 'gradientMap', mosaic: 'pixelate', quantize: 'posterize', stroke: 'outline', rim: 'outline', halo: 'glow', neon: 'glow', shadow: 'dropShadow',
} as const satisfies Readonly<Record<string, keyof typeof EFFECTS>>;
