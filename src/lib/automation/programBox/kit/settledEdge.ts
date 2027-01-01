/**
 * How much of a pixel at the edge is the thing's, and in what color, asked of the photo and not of the mask alone. A mask can be half there on whole
 * cloth, and those pixels would keep the old color as flecks; or it goes on over bare ground, and that would get a rim of the new one. Where the thing
 * and its ground are of one color nobody can tell, and the mask counts as it is.
 */
import type { Picture } from './pictures';
import type { Named } from './setting';

/** The whole thing and the bare ground are looked for so far around a pixel; a cover from WHOLE on is the thing, and none at all the ground. What the mask hardly holds may be either: of a mask that is a little too narrow it is the thing's own edge. */
const AROUND = 9, CELL = 8, WHOLE = 250;
/** From this distance of the two colors on, of 255, the photo begins to tell, and wholly so from the second number on. Of their colors without their light less is enough, and a shadow does not disturb it. */
const TELLS = [30, 60] as const, TINT_TELLS = [18, 40] as const;
/** How much the ground itself changes there, as a share of that distance: from the second number on it tells nothing. */
const LIVELY = [0.2, 0.4] as const;
/** The color of the thing at its edge lies between those right beside it, or so much outside of them. */
const BEYOND = 12;

const between = (value: number, [low, high]: readonly [number, number]): number => Math.min(1, Math.max(0, (value - low) / (high - low)));
const lightOf = (color: ArrayLike<number>): number => (color[0]! + color[1]! + color[2]!) / 3;

/** Each cell that has one in it or right beside it. */
function besideWhole(has: Uint8Array, across: number, down: number): Uint8Array {
  return has.map((_, at) => { const x = at % across, y = (at - x) / across; for (let b = Math.max(0, y - 1); b <= Math.min(down - 1, y + 1); b += 1) for (let a = Math.max(0, x - 1); a <= Math.min(across - 1, x + 1); a += 1) if (has[b * across + a]) return 1; return 0; });
}

/** The thing with its edge as the photo shows it, and where that was done: 1 for each such pixel. */
export function settledEdge(photo: Picture, thing: Named): { readonly thing: Named; readonly isSettled: Uint8Array } {
  const { data: old, height, width } = thing, { data: seen } = photo, left = thing.left - photo.left, top = thing.top - photo.top, data = old.slice(), isSettled = new Uint8Array(width * height), its = [0, 0, 0], ground = [0, 0, 0], low = [0, 0, 0], high = [0, 0, 0];
  // In a wide soft mask most pixels have no edge near: cells of CELL pixels, each with a margin, tell that at once.
  const across = Math.ceil(width / CELL), down = Math.ceil(height / CELL), hasWhole = new Uint8Array(across * down);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (old[(y * width + x) * 4 + 3]! >= WHOLE) hasWhole[Math.floor(y / CELL) * across + Math.floor(x / CELL)] = 1;
  const isNear = besideWhole(hasWhole, across, down);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const from = (y * width + x) * 4, cover = old[from + 3]!, u = x + left, v = y + top;
    if (cover === 0 || cover >= WHOLE || u < 0 || v < 0 || u >= photo.width || v >= photo.height || !isNear[Math.floor(y / CELL) * across + Math.floor(x / CELL)]) continue;
    const to = (v * photo.width + u) * 4;
    if (seen[to + 3] !== 255) continue;
    let many = 0, bare = 0, squares = 0;
    for (let c = 0; c < 3; c += 1) { its[c] = 0; ground[c] = 0; low[c] = 255; high[c] = 0; }
    for (let b = -AROUND; b <= AROUND; b += 1) for (let a = -AROUND; a <= AROUND; a += 1) {
      const px = u + a, py = v + b;
      if (px < 0 || py < 0 || px >= photo.width || py >= photo.height) continue;
      const inX = x + a, inY = y + b, much = inX < 0 || inY < 0 || inX >= width || inY >= height ? 0 : old[(inY * width + inX) * 4 + 3]!, at = (py * photo.width + px) * 4;
      if (much >= WHOLE) { const near = 1 / (a * a + b * b); many += near; for (let c = 0; c < 3; c += 1) { const value = seen[at + c]!; its[c]! += value * near; if (value < low[c]!) low[c] = value; if (value > high[c]!) high[c] = value; } }
      else if (much === 0) { const near = 1 / (a * a + b * b); bare += near; for (let c = 0; c < 3; c += 1) { const value = seen[at + c]!; ground[c]! += value * near; squares += value * value * near; } }
    }
    if (!many || !bare) continue;
    for (let c = 0; c < 3; c += 1) { its[c]! /= many; ground[c]! /= bare; }
    const itsLight = lightOf(its), groundLight = lightOf(ground), hereLight = (seen[to]! + seen[to + 1]! + seen[to + 2]!) / 3;
    // In the crease beside a white sole coral is dark coral: how dark, and how much of the white is mixed in, are asked together, or the crease counts as ground and keeps its old color as a thin line.
    let itsSelf = 0, groundSelf = 0, both = 0, itsHere = 0, groundHere = 0;
    for (let c = 0; c < 3; c += 1) { itsSelf += its[c]! ** 2; groundSelf += ground[c]! ** 2; both += its[c]! * ground[c]!; itsHere += its[c]! * seen[to + c]!; groundHere += ground[c]! * seen[to + c]!; }
    const apart = itsSelf * groundSelf - both * both, part = apart > 1 ? (itsHere * groundSelf - groundHere * both) / apart : 1, rest = apart > 1 ? (groundHere * itsSelf - itsHere * both) / apart : 0;
    const shade = part > 0 && rest < 1 ? Math.min(1, Math.max(lightOf(low) / Math.max(1, itsLight), part / (1 - Math.max(0, rest)))) : 1;
    let all = 0, along = 0, tintAll = 0, tintAlong = 0;
    for (let c = 0; c < 3; c += 1) {
      const way = its[c]! * shade - ground[c]!, here = seen[to + c]! - ground[c]!, tint = way - itsLight * shade + groundLight;
      all += way * way; along += way * here; tintAll += tint * tint; tintAlong += tint * (here - hereLight + groundLight);
    }
    // Brown fur on brown wood: there light and dark places tell nothing.
    const isEven = 1 - between(Math.sqrt(Math.max(0, squares / bare - ground[0]! ** 2 - ground[1]! ** 2 - ground[2]! ** 2) / Math.max(1, all)), LIVELY), tells = between(Math.sqrt(all), TELLS) * isEven, byTint = between(Math.sqrt(tintAll), TINT_TELLS) * isEven;
    if (tells === 0 && byTint === 0) continue;
    const was = cover / 255, whole = all > 0 ? along / all : was, tinted = tintAll > 0 ? tintAlong / tintAll : whole, told = Math.min(1, Math.max(0, whole * (1 - byTint) + tinted * byTint)), share = was + (told - was) * Math.max(tells, byTint);
    isSettled[y * width + x] = 1;
    data[from + 3] = Math.round(share * 255);
    for (let c = 0; c < 3; c += 1) data[from + c] = share > 0.98 ? seen[to + c]! : Math.min(high[c]! + BEYOND, Math.max(low[c]! - BEYOND, share > 0.05 ? (seen[to + c]! - ground[c]! * (1 - share)) / share : its[c]!));
  }
  return { thing: { ...thing, data }, isSettled };
}
