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

const SPAN = 2 * AROUND + 1;
const INV_DIST = Float64Array.from({ length: SPAN * SPAN }, (_, n) => { const a = n % SPAN - AROUND, b = Math.floor(n / SPAN) - AROUND, d = a * a + b * b; return d ? 1 / d : 0; });

/** The thing with its edge as the photo shows it, and where that was done: 1 for each such pixel. */
export function settledEdge(photo: Picture, thing: Named): { readonly thing: Named; readonly isSettled: Uint8Array } {
  const { data: old, height, width } = thing, { data: seen, height: photoHeight, width: photoWidth } = photo, left = thing.left - photo.left, top = thing.top - photo.top, data = old.slice(), isSettled = new Uint8Array(width * height), its = [0, 0, 0], ground = [0, 0, 0], low = [0, 0, 0], high = [0, 0, 0];
  // In a wide soft mask most pixels have no edge near: cells of CELL pixels, each with a margin, tell that at once.
  const across = Math.ceil(width / CELL), down = Math.ceil(height / CELL), hasWhole = new Uint8Array(across * down);
  for (let cy = 0; cy < down; cy += 1) {
    const y0 = cy * CELL, y1 = Math.min(height, y0 + CELL), cellRow = cy * across;
    for (let cx = 0; cx < across; cx += 1) {
      const x0 = cx * CELL, x1 = Math.min(width, x0 + CELL);
      let found = false;
      for (let y = y0; y < y1 && !found; y += 1) for (let at = (y * width + x0) * 4 + 3, end = (y * width + x1) * 4 + 3; at < end; at += 4) if (old[at]! >= WHOLE) { found = true; break; }
      if (found) hasWhole[cellRow + cx] = 1;
    }
  }
  const isNear = besideWhole(hasWhole, across, down);
  for (let cy = 0; cy < down; cy += 1) {
    const y0 = cy * CELL, y1 = Math.min(height, y0 + CELL), cellRow = cy * across;
    for (let cx = 0; cx < across; cx += 1) {
      if (!isNear[cellRow + cx]) continue;
      const x0 = cx * CELL, x1 = Math.min(width, x0 + CELL);
      for (let y = y0; y < y1; y += 1) {
        const v = y + top;
        if (v < 0 || v >= photoHeight) continue;
        const row = y * width, photoRow = v * photoWidth;
        for (let x = x0; x < x1; x += 1) {
          const from = (row + x) * 4, cover = old[from + 3]!, u = x + left;
          if (cover === 0 || cover >= WHOLE || u < 0 || u >= photoWidth) continue;
          const to = (photoRow + u) * 4;
          if (seen[to + 3] !== 255) continue;
          let many = 0, bare = 0, squares = 0;
          for (let c = 0; c < 3; c += 1) { its[c] = 0; ground[c] = 0; low[c] = 255; high[c] = 0; }
          const b0 = Math.max(-AROUND, -v), b1 = Math.min(AROUND, photoHeight - 1 - v), a0 = Math.max(-AROUND, -u), a1 = Math.min(AROUND, photoWidth - 1 - u);
          for (let b = b0; b <= b1; b += 1) {
            const py = v + b, inY = y + b, inYOk = inY >= 0 && inY < height, pBase = py * photoWidth + u, oBase = inY * width + x, dBase = (b + AROUND) * SPAN + AROUND;
            for (let a = a0; a <= a1; a += 1) {
              const inX = x + a, much = inYOk && inX >= 0 && inX < width ? old[(oBase + a) * 4 + 3]! : 0;
              if (much >= WHOLE) { const near = INV_DIST[dBase + a]!, at = (pBase + a) * 4; many += near; for (let c = 0; c < 3; c += 1) { const value = seen[at + c]!; its[c]! += value * near; if (value < low[c]!) low[c] = value; if (value > high[c]!) high[c] = value; } }
              else if (much === 0) { const near = INV_DIST[dBase + a]!, at = (pBase + a) * 4; bare += near; for (let c = 0; c < 3; c += 1) { const value = seen[at + c]!; ground[c]! += value * near; squares += value * value * near; } }
            }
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
          isSettled[row + x] = 1;
          data[from + 3] = Math.round(share * 255);
          for (let c = 0; c < 3; c += 1) data[from + c] = share > 0.98 ? seen[to + c]! : Math.min(high[c]! + BEYOND, Math.max(low[c]! - BEYOND, share > 0.05 ? (seen[to + c]! - ground[c]! * (1 - share)) / share : its[c]!));
        }
      }
    }
  }
  return { thing: { ...thing, data }, isSettled };
}
