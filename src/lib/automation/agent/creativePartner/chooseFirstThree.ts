/**
 * Which three photos of a large set are changed and shown first: the one the wish will likely be hardest on, then the
 * two that differ most from it and from each other. A new background can fail outright on hard photos, so there the third
 * is the easiest one: at least one of the three shows what the wish looks like. Read from the small pictures the library already holds, so choosing
 * among hundreds costs no photo file and no model.
 */

/** From this many photos on, three are shown before the rest is touched. */
export const SHOW_THREE_FROM = 10;

/** What a wish is hard about. */
export type SetWishKind = 'background' | 'frame' | 'match' | 'brighter' | 'darker' | 'other';

export interface SmallPicture {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  /** RGBA, 8 bits, at most about 64 pixels along the longer side. Null when the picture could not be read. */
  readonly rgba: Uint8ClampedArray | Uint8Array | null;
}

/** Why a photo is among the three; `FIRST_THREE_COPY` says each in words. */
export type FirstThreeReason =
  | 'unread' | 'busy-background' | 'dark-background' | 'near-white' | 'like-background' | 'fine-parts' | 'runs-off'
  | 'darkest' | 'brightest' | 'most-color' | 'least-color' | 'other-shape' | 'unlike-others' | 'easy';

export interface FirstThreePhoto {
  readonly id: string;
  readonly reason: FirstThreeReason;
  readonly hardest: boolean;
}

interface Traits {
  readonly light: number;
  /** Share of the picture just short of white: that is what burns out when it is made brighter. What is white already cannot. */
  readonly bright: number;
  readonly dark: number;
  readonly color: number;
  readonly shape: number;
  /** How uneven the picture's edge is: 0 on a plain backdrop. */
  readonly busy: number;
  /** Share of the product that is nearly the color of its backdrop. */
  readonly faint: number;
  /** Outline length over area: spokes, chains, loose pieces. */
  readonly fine: number;
  readonly runsOff: number;
  /** How far the backdrop is from white: a new ground shows every trace of a dark or colored one. */
  readonly ground: number;
}

const clamp = (value: number): number => Math.max(0, Math.min(1, value));
const NEAR = 10, FAR = 34;

function readTraits({ width, height, rgba }: SmallPicture & { readonly rgba: NonNullable<SmallPicture['rgba']> }): Traits {
  const count = width * height;
  let sum = 0, color = 0, dark = 0, bright = 0;
  for (let i = 0; i < count; i += 1) {
    const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!, y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sum += y; color += Math.max(r, g, b) - Math.min(r, g, b);
    if (y < 40) dark += 1;
    if (y > 185 && y < 248) bright += 1;
  }
  const edge: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) edge.push(y * width + x);
  const middle = (at: number): number => edge.map(i => rgba[i * 4 + at]!).sort((a, b) => a - b)[edge.length >> 1]!;
  const back = [middle(0), middle(1), middle(2)] as const;
  const away = (i: number): number => Math.max(Math.abs(rgba[i * 4]! - back[0]), Math.abs(rgba[i * 4 + 1]! - back[1]), Math.abs(rgba[i * 4 + 2]! - back[2]));
  const busy = edge.filter(i => away(i) > NEAR * 2).length / edge.length;
  // The box around what clearly is not backdrop; inside it, what is nearly backdrop is a faint part of the product.
  let left = width, right = -1, top = height, bottom = -1, solid = 0, outline = 0;
  const isSolid = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    if (away(i) <= FAR) continue;
    const x = i % width, y = (i - x) / width;
    isSolid[i] = 1; solid += 1;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  let faint = 0;
  for (let y = top; y <= bottom; y += 1) for (let x = left; x <= right; x += 1) {
    const i = y * width + x, far = away(i);
    if (!isSolid[i]) { if (far > NEAR) faint += 1; continue; }
    if (!isSolid[i - 1] || !isSolid[i + 1] || !isSolid[i - width] || !isSolid[i + width]) outline += 1;
  }
  const sides = edge.filter(i => isSolid[i]).length / edge.length;
  return {
    light: sum / count / 255, bright: bright / count, dark: dark / count, color: color / count / 255, shape: Math.log2(width / height),
    busy, faint: solid < count * 0.004 ? 1 : faint / (faint + solid), fine: solid ? outline / solid : 1, runsOff: clamp(sides * 4), ground: 1 - Math.min(...back) / 255,
  };
}

function hardness(kind: SetWishKind, own: Traits, typical: Traits): readonly (readonly [FirstThreeReason, number])[] {
  switch (kind) {
    case 'background': return [['busy-background', own.busy], ['runs-off', own.runsOff * 0.9], ['dark-background', own.ground * 0.6], ['like-background', own.faint * 0.4], ['fine-parts', clamp((own.fine - 0.2) * 0.5)]];
    case 'frame': return [['other-shape', clamp(Math.abs(own.shape - typical.shape))], ['runs-off', own.runsOff], ['like-background', own.faint * 0.6]];
    case 'match': return [[own.light < typical.light ? 'darkest' : 'brightest', clamp(Math.abs(own.light - typical.light) * 2)], [own.color < typical.color ? 'least-color' : 'most-color', clamp(Math.abs(own.color - typical.color) * 2.5)]];
    case 'brighter': return [['near-white', own.bright]];
    case 'darker': return [['darkest', clamp((1 - own.light) * 0.7 + own.dark * 0.5)]];
    case 'other': return [['darkest', clamp((typical.light - own.light) * 1.6)], ['brightest', clamp((own.light - typical.light) * 1.6)], ['most-color', clamp((own.color - typical.color) * 2)]];
  }
}

const TRAITS: readonly (readonly [keyof Traits, number])[] = [['light', 2], ['color', 1.6], ['shape', 0.6], ['busy', 1], ['faint', 1], ['fine', 0.6], ['dark', 0.8], ['runsOff', 0.5]];
const apart = (a: Traits, b: Traits): number => Math.hypot(...TRAITS.map(([trait, weight]) => (a[trait] - b[trait]) * weight));

/** What sets a photo apart from the usual one of its set, the largest difference first. */
function standsOut(own: Traits, typical: Traits): FirstThreeReason {
  const by = TRAITS.map(([trait, weight]) => ({ trait, by: (own[trait] - typical[trait]) * weight })).sort((a, b) => Math.abs(b.by) - Math.abs(a.by))[0]!;
  if (Math.abs(by.by) < 0.05) return 'unlike-others';
  switch (by.trait) {
    case 'light': return by.by < 0 ? 'darkest' : 'brightest';
    case 'dark': return by.by > 0 ? 'darkest' : 'unlike-others';
    case 'color': return by.by < 0 ? 'least-color' : 'most-color';
    case 'shape': return 'other-shape';
    case 'busy': return by.by > 0 ? 'busy-background' : 'unlike-others';
    case 'faint': return by.by > 0 ? 'like-background' : 'unlike-others';
    case 'fine': return by.by > 0 ? 'fine-parts' : 'unlike-others';
    default: return by.by > 0 ? 'runs-off' : 'unlike-others';
  }
}

/** The three to do first, the hardest at the front. Fewer than three only where the set has fewer. */
export function chooseFirstThree(pictures: readonly SmallPicture[], kind: SetWishKind): readonly FirstThreePhoto[] {
  const read = pictures.flatMap(picture => picture.rgba && picture.width > 4 && picture.height > 4 ? [{ id: picture.id, own: readTraits({ ...picture, rgba: picture.rgba }) }] : []);
  // A photo whose small picture is missing is the one nobody knows anything about, but one of the three is enough.
  const unread = pictures.filter(picture => !read.some(({ id }) => id === picture.id));
  const chosen: FirstThreePhoto[] = [];
  if (read.length > 0) {
    const usual = (trait: keyof Traits): number => read.map(({ own }) => own[trait]).sort((a, b) => a - b)[read.length >> 1]!;
    const typical: Traits = { light: usual('light'), bright: usual('bright'), dark: usual('dark'), color: usual('color'), shape: usual('shape'), busy: usual('busy'), faint: usual('faint'), fine: usual('fine'), runsOff: usual('runsOff'), ground: usual('ground') };
    const rated = read.map(({ id, own }) => {
      const reasons = [...hardness(kind, own, typical)].sort((a, b) => b[1] - a[1]);
      // The worst trouble counts, the others add a little: one is enough to spoil a result.
      return { id, own, reason: reasons[0]![0], hard: reasons[0]![1] + reasons.slice(1).reduce((all, [, by]) => all + by, 0) * 0.25 };
    });
    const taken: typeof rated = [];
    while (taken.length < Math.min(3, rated.length)) {
      const left = rated.filter(one => !taken.includes(one));
      const worth = (one: (typeof rated)[number]): number => taken.length === 0 ? one.hard : Math.min(...taken.map(other => apart(one.own, other.own))) * (0.15 + one.hard);
      const easy = kind === 'background' && taken.length === 2;
      const next = left.reduce((best, one) => (easy ? one.hard < best.hard : worth(one) > worth(best)) ? one : best);
      taken.push(next);
      const reason = taken.length === 1 ? next.reason : easy ? 'easy' : standsOut(next.own, typical);
      chosen.push({ id: next.id, hardest: taken.length === 1, reason: chosen.some(one => one.reason === reason) ? 'unlike-others' : reason });
    }
  }
  // It takes the last place, or the middle one where the last is the easy photo that shows what the wish looks like.
  const place = chosen.length < 3 ? chosen.length : chosen[2]!.reason === 'easy' ? 1 : 2;
  if (unread.length > 0) chosen.splice(place, 1, { id: unread[0]!.id, reason: 'unread', hardest: chosen.length === 0 });
  for (const { id } of unread.slice(1)) if (chosen.length < 3) chosen.push({ id, reason: 'unread', hardest: false });
  return chosen;
}
