import { LINEAR } from './replacementBackdropSurface';
import { regions, widened, type PhotoPaper } from './paperOfPhoto';

// How much of each spot of a photo is the product and how much is paper, lit or in a shadow. A shadow is paper with less
// light. Color tells the two apart where it can; elsewhere the share may only change where the photo itself has an edge.

interface Pixels { readonly width: number; readonly height: number; readonly data: Uint8Array }

/** A step in light from pixel to pixel that a soft shadow does not make. */
const SOFT_STEP = 0.028;
/** No soft shadow is steeper than this from pixel to pixel, and this far before and behind it is nearly as steep. */
const STEEP = 0.09, RUN = 3;
/** Further than this from the color of the paper's own shadow a spot is the product's, whatever else speaks against it. */
const OWN_COLOR = 0.16;
/** The colors of product and shadow lie this far apart before color alone decides. */
const TOLD_APART = 0.035;
/** Two neighbors no further apart in color than this can be one paper on both sides of a shadow's edge. */
const SAME_COLOR = 0.015;
/** How far a shadow goes on by its color where only the foot of the product has another, in pixels. */
const FOOT = 10;
/** The least rim a shadow has to the paper, in pixels, for the root of its size. */
const OPEN = 1.7;
/** A shadow that was taken along with the product is at least this dark somewhere. */
const DARK = 0.86;
/** How far into such a corner, in pixels: further in, a product as pale as the paper would be taken for it. */
const CORNER = 24;
/** The thickest such strip, as a part of the photo's height. */
const STRIP = 0.08;
/** Where such a line can be, as a part of the product's height, and how far its color may lie from the paper's. */
const CONTACT = 0.93, CONTACT_COLOR = 0.024;
/** The largest such scrap, as a part of the product. */
const SCRAP = 0.05;
/** The least such opening, as a part of the photo: smaller ones are pale parts as often. */
const OPENING = 0.008;
/** Half the widest gap in an outline, in pixels. */
const GAP = 3;

const ramp = (value: number, from: number, to: number) => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t); };
const rank = (values: number[], share: number) => values.sort((a, b) => a - b)[Math.floor((values.length - 1) * share)] ?? 0;

export function productShare({ width, height, data }: Pixels, { surface, product: read, silhouette, edges: lines }: PhotoPaper): Float32Array {
  const product = withoutStrips(read, width, height);
  const count = width * height, roots = new Float32Array(count * 3), level = new Float32Array(count), step = new Float32Array(count);
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
    let sum = 0;
    for (let c = 0; c < 3; c += 1) { const share = LINEAR[data[i * 4 + c]!]! / surface.at(x, y, c); roots[i * 3 + c] = Math.sqrt(share); sum += share / 3; }
    level[i] = sum;
  }
  // Where such a line was found the paper goes on beside it, high behind the product too.
  const hasStrip = product.some((on, i) => on !== read[i]);
  const isPaper = (i: number) => !product[i] && (!silhouette[i] || read[i] === 1);
  /** The largest change of any channel between two pixels. */
  const between = (i: number, j: number) => Math.max(Math.abs(roots[i * 3]! - roots[j * 3]!), Math.abs(roots[i * 3 + 1]! - roots[j * 3 + 1]!), Math.abs(roots[i * 3 + 2]! - roots[j * 3 + 2]!));
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) { const i = y * width + x; step[i] = Math.max(between(i - 1, i + 1), between(i - width, i + width)) / 2; }

  // An edge is steep in one place. Where the light falls as fast a few pixels before and behind, it is a deep, soft shadow.
  const edges = lines.map((on, i) => {
    const x = i % width, y = (i - x) / width;
    if (!on || x < 4 || y < 4 || x > width - 5 || y > height - 5) return on;
    const across = level[i + 1]! - level[i - 1]!, down = level[i + width]! - level[i - width]!, long = Math.hypot(across, down) || 1;
    const way = Math.round(across / long * RUN) + Math.round(down / long * RUN) * width;
    return step[i]! < STEEP && step[i]! < 1.7 * Math.min(step[i - way]!, step[i + way]!) ? 0 : on;
  });
  const isSoft = (i: number, most: number) => step[i]! < most || lines[i]! > edges[i]!;

  // Color beside the paper's, over a few pixels on the same side of every edge: grain is as large as what is looked for.
  const red = new Float32Array(count), green = new Float32Array(count);
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
    let r = 0, g = 0, b = 0;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
      const nx = x + dx, ny = y + dy, j = ny * width + nx;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || j !== i && between(i, j) > 0.06) continue;
      r += roots[j * 3]! ** 2; g += roots[j * 3 + 1]! ** 2; b += roots[j * 3 + 2]! ** 2;
    }
    const mean = Math.max(1e-4, (r + g + b) / 3);
    red[i] = r / mean - 1; green[i] = g / mean - 1;
  }

  // What the frame's paper reaches without a sharp step: soft shadows, up to the edge of whatever stands in them.
  const soft = new Uint8Array(count), top = Math.floor(silhouette.indexOf(1) / width), foot = Math.floor(silhouette.lastIndexOf(1) / width), high = (i: number) => (Math.floor(i / width) - top) / Math.max(1, foot - top);
  const flood = (enter: (to: number, from: number) => boolean) => {
    const stack: number[] = [];
    for (let i = 0; i < count; i += 1) if (soft[i]) stack.push(i);
    while (stack.length) {
      const at = stack.pop()!, x = at % width;
      for (const to of [x ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) if (to >= 0 && to < count && !soft[to] && enter(to, at)) { soft[to] = 1; stack.push(to); }
    }
  };
  for (let i = 0; i < count; i += 1) if (isPaper(i)) soft[i] = 1;
  // An outline has gaps: a way in must be wider than those.
  const wall = widened(edges, GAP, width, height);
  // From the paper inward a shadow only gets darker; what is lighter again behind its darkest part stands in it.
  const darkest = Float32Array.from(level);
  flood((i, from) => {
    if (wall[i] || !isSoft(i, SOFT_STEP) || level[i]! > 1.05 || !isPaper(i) && level[i]! > darkest[from]! + 0.04 || Math.hypot(red[i]!, green[i]!, red[i]! + green[i]!) >= OWN_COLOR) return false;
    if (!isPaper(i)) darkest[i] = Math.min(level[i]!, darkest[from]!);
    return true;
  });

  // A shadow lies open to the paper along its rim. What is reached through a gap alone is a pale side of the product, whose
  // edge is lost there; and what is as light as the paper is no shadow. Right at the foot it may lie in a narrow corner.
  const every = Array.from({ length: count }, (_, i) => i);
  const keepShadows = () => {
    for (const list of regions(i => soft[i]! > 0 && !isPaper(i), every, width, count)) {
      const open = list.filter(i => { const x = i % width; return x > 0 && isPaper(i - 1) || x < width - 1 && isPaper(i + 1) || i >= width && isPaper(i - width) || i + width < count && isPaper(i + width); }).length;
      const least = Math.min(...list.map(high)) > 0.7 ? OPEN * 0.6 : OPEN;
      if (!hasStrip && open < least * Math.sqrt(list.length) || list.filter(i => level[i]! < DARK).length < list.length * 0.1) for (const i of list) soft[i] = 0;
    }
  };
  keepShadows();
  // The walls were wider than the edges in them: a shadow goes on up to the edge itself.
  const grown = new Uint8Array(count);
  flood((i, from) => { if (isPaper(from) || edges[i] || !isSoft(i, SOFT_STEP * 1.5) || level[i]! > darkest[from]! + 0.04 || grown[from]! > GAP) return false; grown[i] = grown[from]! + 1; darkest[i] = Math.min(level[i]!, darkest[from]!); return true; });

  // A shadow takes on a little color as it gets darker, from the product beside it or the room: read from the shadow itself.
  const off = new Float32Array(count), measure = () => {
    const lean = [red, green].map(color => { const each: number[] = []; for (let i = 0; i < count; i += 1) if (soft[i] && level[i]! < 0.88 && level[i]! > 0.3) each.push(color[i]! / (1 - level[i]!)); return each.length < 40 ? 0 : rank(each, 0.5); });
    for (let i = 0; i < count; i += 1) { const dark = Math.max(0, 1 - level[i]!), r = red[i]! - lean[0]! * dark, g = green[i]! - lean[1]! * dark; off[i] = Math.hypot(r, g, r + g) * Math.min(1, level[i]! * 3); }
  };
  measure();
  // The upper part of a product holds no shadow, so its colors are its own. Lower down some of it is shadow still.
  const told = [0.2, 0.45].map((least, low) => { const body: number[] = []; for (let i = 0; i < count; i += 1) if (product[i] && !soft[i] && high(i) >= 0.5 === low > 0) body.push(off[i]!); return rank(body, least); });
  told[1] = Math.max(told[0]!, told[1]!);
  const byColor = told.map(apart => ramp(apart, TOLD_APART, TOLD_APART * 2)), near = told.map(apart => apart * 0.55), far = told.map(apart => Math.max(0.1, apart * 0.8)), part = (i: number) => high(i) < 0.75 ? 0 : 1;
  // Where color tells them apart, a shadow may begin as sharply as it likes: it is darker, and of the paper's color still.
  if (byColor[1]! > 0) {
    const gone = new Uint8Array(count);
    flood((i, from) => {
      const k = part(i), alone = byColor[0] === 0;
      if (byColor[k] === 0 || alone && (isPaper(from) || gone[from]! >= FOOT) || off[i]! >= Math.min(near[k]!, 0.2) || level[i]! >= 0.97 || level[i]! >= level[from]! + 0.03) return false;
      if (Math.max(Math.abs(red[i]! - red[from]!), Math.abs(green[i]! - green[from]!), Math.abs(red[i]! + green[i]! - red[from]! - green[from]!)) >= SAME_COLOR) return false;
      gone[i] = Math.min(FOOT, gone[from]! + 1);
      return true;
    });
    keepShadows();
    measure();
  }

  // The narrow dark line a product stands on begins as sharply as the product. From the paper inward it only gets darker and
  // keeps the paper's color, up to something of another color; where that is missing it may be the product's own gray foot.
  const before = Uint8Array.from(soft);
  flood((i, from) => {
    if (high(i) < CONTACT || off[i]! * Math.min(1, level[i]! * 1.6) >= CONTACT_COLOR || level[i]! > 0.97 || level[i]! > darkest[from]! + 0.02) return false;
    darkest[i] = Math.min(level[i]!, darkest[from]!);
    return true;
  });
  const line = every.filter(i => soft[i]! > before[i]!), over = line.flatMap(i => [6, 8, 10].map(up => i - up * width).filter(at => at >= 0 && !soft[at] && product[at]).map(at => off[at]!));
  if (over.length < line.length * 0.2 || rank(over, 0.5) < CONTACT_COLOR * 1.5) for (const i of line) soft[i] = 0;

  // Bare paper that a wide way does not reach: the corner between two legs, the rim just beside an outline.
  const isBare = (i: number) => !edges[i] && level[i]! > 0.965 && level[i]! < 1.03 && step[i]! < 0.008 && Math.hypot(red[i]!, green[i]!, red[i]! + green[i]!) < 0.008;
  const way = new Uint8Array(count), opening = new Uint8Array(count);
  flood((i, from) => { if (!isBare(i) || way[from]! >= CORNER) return false; way[i] = way[from]! + 1; return true; });

  // An opening right through the product, a headphone's arch, is closed off from the rest. It has the very light and color of
  // the paper all over, where a product as pale has light and shade of its own.
  for (const list of regions(i => !soft[i] && step[i]! < 0.012, every, width, count)) {
    if (list.length < count * OPENING) continue;
    const spread = (of: (i: number) => number, least: number, most: number, within: number) => { const all = list.map(of); return rank(all, least) > -within && rank(all, most) < within; };
    if (spread(i => level[i]! - 1, 0.5, 0.5, 0.012) && spread(i => level[i]! - 1, 0.04, 0.96, 0.035) && spread(i => red[i]!, 0.5, 0.5, 0.012) && spread(i => green[i]!, 0.5, 0.5, 0.012)) for (const i of list) soft[i] = opening[i] = 1;
  }

  // Each spot with what it says itself and how surely, then all of them settled among their neighbors.
  const share = new Float32Array(count), sure = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    if (isPaper(i) || opening[i]) { sure[i] = 1e3; continue; }
    share[i] = product[i]!;
    const k = part(i), color = byColor[k]!;
    const own = Math.max(soft[i] ? 0 : ramp(off[i]!, Math.max(near[k]!, 0.06), far[k]!), ramp(level[i]!, 1.06, 1.14));
    if (own > 0.5) { share[i] = 1; sure[i] = own; }
    else if (soft[i] && (color > 0 || hasStrip || high(i) > 0.5)) { share[i] = 0; sure[i] = 0.06 + 0.5 * color * (1 - ramp(off[i]!, near[k]! * 0.6, near[k]!)); }
    else sure[i] = 0.004 + 0.05 * (1 - color) + 0.1 * (1 - ramp(high(i), 0.45, 0.7));
  }
  const found = settled(share, sure, between, width, height);
  // A scrap beside the product, or a thread that hangs on it, with no color of its own lies along a shadow's hard edge.
  const plain = (list: readonly number[], most: number) => rank(list.map(i => off[i]!), 0.5) < most, drop = (list: readonly number[]) => { for (const i of list) found[i] = 0; };
  const pieces = regions(i => found[i]! > 0.3, every, width, count).sort((one, other) => other.length - one.length);
  for (const list of pieces.slice(1)) if (list.length < pieces[0]!.length * SCRAP && plain(list, CONTACT_COLOR * 2)) drop(list);
  const around = widened(Uint8Array.from(found, part => part > 0.3 ? 0 : 1), 2, width, height), body = widened(around.map(on => on ? 0 : 1), GAP, width, height);
  for (const list of regions(i => found[i]! > 0.02 && !body[i], every, width, count)) if (list.length > 7 && plain(list, CONTACT_COLOR)) drop(list);
  return found;
}

/** `product` without what reaches the side of the frame as a thin strip: the line where a wall meets the floor, a shadow. */
function withoutStrips(product: Uint8Array, width: number, height: number): Uint8Array {
  const out = Uint8Array.from(product);
  for (const way of [1, -1]) for (let x = way > 0 ? 0 : width - 1; x >= 0 && x < width; x += way) {
    let longest = 0;
    for (let y = 0, run = 0; y < height; y += 1) { run = product[y * width + x] ? run + 1 : 0; longest = Math.max(longest, run); }
    // An edge is not read in the frame's outermost pixels.
    if (longest > height * STRIP || !longest && Math.min(x, width - 1 - x) > 4) break;
    for (let y = 0; y < height; y += 1) out[y * width + x] = 0;
  }
  return out;
}

/** The smoothest shares that keep to what is sure and change only across the photo's own edges. */
function settled(wanted: Float32Array, sure: Float32Array, between: (i: number, j: number) => number, width: number, height: number): Float32Array {
  const count = wanted.length, share = Float32Array.from(wanted), right = new Float32Array(count), down = new Float32Array(count);
  const tie = (i: number, j: number) => Math.exp(-((between(i, j) / 0.022) ** 2)) + 1e-4;
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) { if (x < width - 1) right[i] = tie(i, i + 1); if (y < height - 1) down[i] = tie(i, i + width); }
  for (let pass = 0; pass < 160; pass += 1) for (let odd = 0; odd < 2; odd += 1) for (let y = 0; y < height; y += 1) for (let x = (y + odd) % 2, i = y * width + x; x < width; x += 2, i += 2) {
    if (sure[i]! > 100) continue;
    let sum = sure[i]! * wanted[i]!, weight = sure[i]!;
    if (x) { sum += right[i - 1]! * share[i - 1]!; weight += right[i - 1]!; }
    if (x < width - 1) { sum += right[i]! * share[i + 1]!; weight += right[i]!; }
    if (y) { sum += down[i - width]! * share[i - width]!; weight += down[i - width]!; }
    if (y < height - 1) { sum += down[i]! * share[i + width]!; weight += down[i]!; }
    share[i] = Math.max(0, Math.min(1, share[i]! + 1.7 * (sum / weight - share[i]!)));
  }
  // A spot that is nearly all product, or all paper, is so: the rest is what leaked where the photo shows no edge.
  return share.map(part => Math.max(0, Math.min(1, (part - 0.04) / 0.8)));
}
