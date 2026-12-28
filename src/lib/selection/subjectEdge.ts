// The last word on the outline of a found product. Where product and ground differ, each pixel of the edge is read as a
// mixture of the two colours beside it: smooth where the product is smooth, and without a rim of the old ground. Where
// they are nearly alike no mixture can be read, and the outline runs along the photo's faint edge as one even line.

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray; /** The longer side of the photo, where this is only a part of one. */ readonly long?: number }

/** Half width of the edge that is drawn anew, as a share of the photo's longer side, and its least, in pixels. */
const BAND = 0.002, LEAST_BAND = 3;
/** Contrast between product and ground, in levels, up to which the line is taken, and from which the mixture is. */
const FAINT = 14, CLEAR = 34;
/** Shares of product below and above which a pixel is wholly ground, or wholly product. */
const NONE = 0.1, ALL = 0.88;
/** How far off the line between both colours a pixel may lie, as a share of their distance, and still be a mixture. */
const OFF_LINE = 0.35;
/** The product's own unevenness beside the edge counts this much against that contrast: knit is no clean colour. */
const UNEVEN = 1.6;
/** How much neighbours of one edge may disagree, on average, before their mixtures are no longer believed, and when not at all. */
const CALM = 0.03, RAGGED = 0.08;
/** Specks beside the product, and pinholes in it, up to this many squared bands go. */
const SPECK = 6;
/** Darkest shade a ground takes, and how far its hue may drift in it, in levels. */
const DARKEST = 0.3, SAME_HUE = 9;
/** Step in light across the outer rim of a pale part, in levels, and as a multiple of the step where it meets the product, from which it is no shade. */
const SHARP = 20, SHARPER = 2;
/** A gap that still holds the ground: how near its colour lies, how much product differs there, its width and least size. */
const SAME_GROUND = 14, PLAIN = 60, GAP_BANDS = 3, LEAST_GAP = 10;

/** Most pixels that are worked on in one piece, and the side of the squares a larger photo is done in. */
export const WHOLE = 6_000_000;
const TILE = 1024, EDGE_TILE = 256;

/** The product's outline as one even line, 0 to 255, at any size. */
export interface SubjectLine { readonly width: number; readonly height: number; readonly data: Uint8Array }

/** Mean over a square of half width `radius`; the border repeats. */
export function evenOut(plane: Float32Array, w: number, h: number, radius: number): Float32Array {
  let from = plane;
  for (const [step, length, next, lines] of [[1, w, w, h], [w, h, 1, w]] as const) {
    const to = new Float32Array(from.length);
    for (let line = 0; line < lines; line += 1) {
      const base = line * next;
      let sum = 0;
      for (let k = -radius; k <= radius; k += 1) sum += from[base + Math.max(0, Math.min(length - 1, k)) * step]!;
      for (let k = 0; k < length; k += 1) {
        to[base + k * step] = sum / (radius * 2 + 1);
        sum += from[base + Math.min(length - 1, k + radius + 1) * step]! - from[base + Math.max(0, k - radius) * step]!;
      }
    }
    from = to;
  }
  return from;
}

/**
 * Fills what `solid` lacks inside a known outline: bites out of the edge, and small holes. A gap that shows the ground
 * stays open where the product beside it is of another colour; `apart` says how far a place lies from the ground's.
 */
function fillNotches(solid: Float32Array, lined: Float32Array, w: number, h: number, band: number, apart: (i: number) => number): void {
  const n = w * h, seen = new Uint8Array(n);
  for (let start = 0; start < n; start += 1) {
    if (seen[start] || solid[start] || lined[start]! < 0.9) continue;
    const patch = [start];
    seen[start] = 1;
    let open = false, own = 0, beside = 0, rim = 0;
    for (let k = 0; k < patch.length; k += 1) {
      const i = patch[k]!, x = i % w;
      own += apart(i);
      for (const [j, within] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < n - w]] as const) {
        if (!within) continue;
        if (solid[j]) {
          const far = j + (j - i) * band * 2;
          if (far >= 0 && far < n && solid[far]) { beside += apart(far); rim += 1; }
        } else if (lined[j]! < 0.9) open = true;
        else if (!seen[j]) { seen[j] = 1; patch.push(j); }
      }
    }
    const like = own / patch.length < SAME_GROUND * 1.4, plain = rim > 0 && beside / rim >= PLAIN;
    if (like ? (open || patch.length < band * band * 4) && !plain : true) for (const i of patch) solid[i] = 1;
  }
}

/** Takes away what floats beside the product near its edge, and closes pinholes there. */
function clearSpecks(out: Uint8Array, field: Float32Array, width: number, x0: number, y0: number, w: number, h: number, most: number): void {
  const seen = new Uint8Array(w * h), at = (i: number): number => (Math.floor(i / w) + y0) * width + i % w + x0;
  for (let start = 0; start < w * h; start += 1) {
    if (seen[start] || field[start]! <= 0.02 || field[start]! >= 0.98) continue;
    const solid = out[at(start)]! >= 100, patch = [start];
    seen[start] = 1;
    for (let k = 0; k < patch.length; k += 1) {
      const i = patch[k]!, x = i % w;
      for (const [j, within] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < w * h - w]] as const) {
        if (within && !seen[j] && out[at(j)]! >= 100 === solid) { seen[j] = 1; patch.push(j); }
      }
    }
    if (patch.length <= most) for (const i of patch) out[at(i)] = solid ? 0 : 255;
  }
}

/**
 * Takes away shade beside a product whose outline is known: the ground in less light, outside that outline. A shade
 * meets the product at an edge; what runs on into it, and ends in a sharper step outside, is its own pale part that the
 * outline cut short.
 */
function dropShade(data: Photo['data'], out: Uint8Array, lined: Float32Array, groundAt: (x: number, y: number) => readonly [number, number, number] | null,
  width: number, x0: number, y0: number, w: number, h: number, band: number): void {
  const n = w * h, shade = new Uint8Array(n), at = (i: number): number => (Math.floor(i / w) + y0) * width + i % w + x0;
  for (let i = 0; i < n; i += 1) {
    const from = out[at(i)] && lined[i]! < 1 ? groundAt(i % w, Math.floor(i / w)) : null;
    if (!from) continue;
    const p = at(i) * 4, r = data[p]!, g = data[p + 1]!, b = data[p + 2]!, [br, bg, bb] = from, level = (r * br + g * bg + b * bb) / Math.max(1, br * br + bg * bg + bb * bb);
    if (level >= DARKEST && level <= 1.05 && Math.max(Math.abs(r - br * level), Math.abs(g - bg * level), Math.abs(b - bb * level)) <= SAME_HUE) shade[i] = 1;
  }
  const light = (i: number): number => { const p = at(i) * 4; return (data[p]! + data[p + 1]! + data[p + 2]!) / 3; };
  for (let start = 0; start < n; start += 1) {
    if (shade[start] !== 1) continue;
    const patch = [start];
    shade[start] = 2;
    let step = 0, rim = 0, seam = 0, seams = 0;
    for (let k = 0; k < patch.length; k += 1) {
      const i = patch[k]!, x = i % w, y = (i - x) / w;
      for (const [d, within] of [[-1, x > band], [1, x < w - band - 1], [-w, y > band], [w, y < h - band - 1]] as const) {
        if (!within) continue;
        if (shade[i + d] === 1) { shade[i + d] = 2; patch.push(i + d); }
        else if (!out[at(i + d)]) { step += Math.abs(light(i + d * 2) - light(i - d * 2)); rim += 1; }
        else if (!shade[i + d] && lined[i + d]! >= 0.9) { seam += Math.abs(light(i + d * 3) - light(i - d)); seams += 1; }
      }
    }
    if (rim && step / rim >= Math.max(SHARP, SHARPER * seam / Math.max(1, seams))) continue;
    for (const i of patch) out[at(i)] = Math.min(out[at(i)]!, Math.round(lined[i]! * 255));
  }
}

/**
 * `mask` (0 to 255) with its edge drawn anew from `photo`, both at one size. When `line` is `trusted`, shade of the ground that lies outside it goes. `onlyEdge`: bites and slivers are mended already, and only the squares the edge runs through are worked on.
 */
export function settleSubjectEdge(mask: Uint8Array, photo: Photo, line: SubjectLine, trusted: boolean, onlyEdge = false): Uint8Array {
  const { width, height } = photo, band = Math.max(LEAST_BAND, Math.round((photo.long ?? Math.max(width, height)) * BAND));
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0, i = y * width; x < width; x += 1, i += 1) if (mask[i]) {
    if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; bottom = y;
  }
  if (right < 0) return mask;
  const pad = band * 5, out = mask.slice(), x0 = Math.max(0, left - pad), y0 = Math.max(0, top - pad), x1 = Math.min(width, right + pad + 1), y1 = Math.min(height, bottom + pad + 1);
  if (!onlyEdge && (x1 - x0) * (y1 - y0) <= WHOLE) { drawEdge(mask, photo, line, trusted, band, out, x0, y0, x1 - x0, y1 - y0, 0, true); return out; }
  // A very large photo comes with its bites and slivers already mended at a smaller size; only the edge itself is left, square by square.
  const tile = onlyEdge ? EDGE_TILE : TILE;
  for (let y = y0; y < y1; y += tile) for (let x = x0; x < x1; x += tile) {
    const fromX = Math.max(0, x - pad), fromY = Math.max(0, y - pad), w = Math.min(width, x + tile + pad) - fromX, h = Math.min(height, y + tile + pad) - fromY;
    if (!onlyEdge || hasEdge(mask, width, fromX, fromY, w, h)) drawEdge(mask, photo, line, trusted, band, out, fromX, fromY, w, h, pad, false);
  }
  return out;
}

function hasEdge(mask: Uint8Array, width: number, x0: number, y0: number, w: number, h: number): boolean {
  const first = mask[y0 * width + x0]! >= 128;
  for (let y = y0; y < y0 + h; y += 1) for (let x = x0, i = y * width + x0; x < x0 + w; x += 1, i += 1) if (mask[i]! >= 128 !== first) return true;
  return false;
}

function drawEdge(mask: Uint8Array, { data, height, width }: Photo, { data: line, height: lineHeight, width: lineWidth }: SubjectLine, trusted: boolean, band: number, out: Uint8Array,
  x0: number, y0: number, w: number, h: number, margin: number, whole: boolean): void {
  const solid = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) solid[y * w + x] = mask[(y + y0) * width + x + x0]! >= 128 ? 1 : 0;
  const even = (x: number, y: number): number => {
    const gx = Math.max(0, Math.min(lineWidth - 1.001, (x + 0.5) * lineWidth / width - 0.5)), gy = Math.max(0, Math.min(lineHeight - 1.001, (y + 0.5) * lineHeight / height - 0.5));
    const ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy, at = iy * lineWidth + ix;
    return ((line[at]! * (1 - fx) + line[at + 1]! * fx) * (1 - fy) + (line[at + lineWidth]! * (1 - fx) + line[at + lineWidth + 1]! * fx) * fy) / 255;
  };
  const lined = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) lined[y * w + x] = even(x + x0, y + y0);
  const lineNear = evenOut(lined, w, h, band * 2);
  const wide = evenOut(evenOut(solid, w, h, band), w, h, band);
  // The ground's colour round the product, in squares a few bands wide.
  const tile = band * 8, tw = Math.ceil(w / tile), th = Math.ceil(h / tile), ground = new Float64Array(tw * th * 4);
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    if (wide[y * w + x]! > 0.001 || lineNear[y * w + x]! > 0.001) continue;
    const t = (Math.floor(y / tile) * tw + Math.floor(x / tile)) * 4, p = ((y + y0) * width + x + x0) * 4;
    ground[t]! += data[p]!; ground[t + 1]! += data[p + 1]!; ground[t + 2]! += data[p + 2]!; ground[t + 3]! += 1;
  }
  const near: (readonly [number, number, number] | null)[] = [];
  for (let ty = 0; ty < th; ty += 1) for (let tx = 0; tx < tw; tx += 1) {
    let r = 0, g = 0, b = 0, c = 0;
    for (let reach = 1; reach <= 4 && c < tile * tile / 8; reach += 1) {
      r = g = b = c = 0;
      for (let yy = Math.max(0, ty - reach); yy <= Math.min(th - 1, ty + reach); yy += 1) for (let xx = Math.max(0, tx - reach); xx <= Math.min(tw - 1, tx + reach); xx += 1) {
        const t = (yy * tw + xx) * 4;
        r += ground[t]!; g += ground[t + 1]!; b += ground[t + 2]!; c += ground[t + 3]!;
      }
    }
    near.push(c ? [r / c, g / c, b / c] : null);
  }
  const groundAt = (x: number, y: number) => near[Math.floor(y / tile) * tw + Math.floor(x / tile)] ?? null;

  if (trusted && whole) fillNotches(solid, lined, w, h, band, (i) => {
    const x = i % w, y = (i - x) / w, from = groundAt(x, y), p = ((y + y0) * width + x + x0) * 4;
    return from ? Math.hypot(data[p]! - from[0], data[p + 1]! - from[1], data[p + 2]! - from[2]) : 0;
  });
  const small = Math.max(1, band >> 1), smooth = evenOut(evenOut(solid, w, h, small), w, h, small), field = trusted && whole ? evenOut(evenOut(solid, w, h, band), w, h, band) : wide;
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h;
  const cells: number[] = [], mixture: number[] = [], sure = new Float32Array(w * h), known = new Float32Array(w * h);
  const front = new Float32Array(12), back = new Float32Array(12);
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const i = y * w + x, f = field[i]!;
    if (f <= 0.02 || f >= 0.98) continue;
    let gx = field[i + 1]! - field[i - 1]!, gy = field[i + w]! - field[i - w]!;
    const steep = Math.hypot(gx, gy);
    if (steep < 1e-4) continue;
    gx /= steep; gy /= steep;
    // What lies beside the edge, four steps in and four out, each the mean of a small square.
    const beside = (into: Float32Array, way: 1 | -1): number => {
      let count = 0;
      for (let k = 0; k < 4; k += 1) {
        const far = way * band * (1 + k * 0.6), sx = Math.round(x + gx * far), sy = Math.round(y + gy * far);
        if (!inside(sx - 1, sy - 1) || !inside(sx + 1, sy + 1) || (smooth[sy * w + sx]! >= 0.97) !== (way > 0) || (way < 0 && smooth[sy * w + sx]! > 0.03)) continue;
        let r = 0, g = 0, b = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) { const p = ((sy + dy + y0) * width + sx + dx + x0) * 4; r += data[p]!; g += data[p + 1]!; b += data[p + 2]!; }
        into[count * 3] = r / 9; into[count * 3 + 1] = g / 9; into[count * 3 + 2] = b / 9;
        count += 1;
      }
      return count;
    };
    const fronts = beside(front, 1), backs = beside(back, -1);
    cells.push(i);
    if (!backs || !fronts) { mixture.push(-1); continue; }
    const p = ((y + y0) * width + x + x0) * 4, r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
    let best = Infinity, share = 0, contrast = 0;
    for (let a = 0; a < fronts; a += 1) for (let c = 0; c < backs; c += 1) {
      const br = back[c * 3]!, bg = back[c * 3 + 1]!, bb = back[c * 3 + 2]!, dr = front[a * 3]! - br, dg = front[a * 3 + 1]! - bg, db = front[a * 3 + 2]! - bb;
      const apart = dr * dr + dg * dg + db * db, mix = ((r - br) * dr + (g - bg) * dg + (b - bb) * db) / Math.max(1, apart), at = Math.max(0, Math.min(1, mix));
      const er = r - br - at * dr, eg = g - bg - at * dg, eb = b - bb - at * db, off = Math.sqrt(er * er + eg * eg + eb * eb) + a + c;
      if (off < best) { best = off; share = at; contrast = Math.sqrt(apart); }
    }
    // A colour that is neither: product, unless it is the ground's.
    if (best > contrast * OFF_LINE + 6) {
      let ground = Infinity;
      for (let c = 0; c < backs; c += 1) ground = Math.min(ground, Math.hypot(r - back[c * 3]!, g - back[c * 3 + 1]!, b - back[c * 3 + 2]!));
      share = Math.max(share, Math.min(1, ground / CLEAR));
    }
    mixture.push(share);
    let uneven = 0;
    for (let a = 1; a < fronts; a += 1) uneven = Math.max(uneven, Math.hypot(front[a * 3]! - front[0]!, front[a * 3 + 1]! - front[1]!, front[a * 3 + 2]! - front[2]!));
    sure[i] = Math.max(0, Math.min(1, (contrast - Math.min(uneven, 40) * UNEVEN - FAINT) / (CLEAR - FAINT)));
    known[i] = 1;
  }
  // On a clean edge a pixel agrees with the middle one of its neighbours; on fur, weave or a busy ground it does not.
  const shares = new Float32Array(w * h), ragged = new Float32Array(w * h), around: number[] = [];
  cells.forEach((i, k) => { shares[i] = Math.max(0, Math.min(1, (mixture[k]! - NONE) / (ALL - NONE))); });
  for (const i of cells) if (known[i]) {
    around.length = 0;
    for (const j of [i - w - 1, i - w, i - w + 1, i - 1, i, i + 1, i + w - 1, i + w, i + w + 1]) if (known[j]) around.push(shares[j]!);
    around.sort((a, b) => a - b);
    ragged[i] = Math.abs(shares[i]! - around[around.length >> 1]!);
  }
  const sureNear = evenOut(sure, w, h, band * 2), knownNear = evenOut(known, w, h, band * 2), raggedNear = evenOut(evenOut(ragged, w, h, band * 2), w, h, band);
  const mine = (x: number, y: number): boolean => (x >= margin || x0 === 0) && (y >= margin || y0 === 0) && (x < w - margin || x0 + w === width) && (y < h - margin || y0 + h === height);
  cells.forEach((i, k) => {
    const x = i % w, y = (i - x) / w;
    if (!mine(x, y)) return;
    const at = (y + y0) * width + x + x0, near = Math.max(1e-6, knownNear[i]!);
    const calm = Math.max(0, Math.min(1, (RAGGED - raggedNear[i]! / near) / (RAGGED - CALM))), trust = mixture[k]! < 0 ? 0 : calm * sureNear[i]! / near;
    const drawn = Math.max(0, Math.min(1, (smooth[i]! - 0.5) * 2 + 0.5));
    // The line knows no openings and may lie far off: it decides only where it runs close by.
    const faint = lineNear[i]! > 0.04 && lineNear[i]! < 0.96 ? lined[i]! : drawn;
    out[at] = Math.round(255 * (trust * shares[i]! + (1 - trust) * faint));
  });
  // Wholly inside and wholly outside.
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const f = field[y * w + x]!, at = (y + y0) * width + x + x0;
    if (f > 0.02 && f < 0.98 || !mine(x, y)) continue;
    out[at] = f >= 0.98 ? 255 : 0;
  }
  if (!whole) return;
  if (trusted) dropShade(data, out, lined, groundAt, width, x0, y0, w, h, band);
  clearSpecks(out, field, width, x0, y0, w, h, band * band * SPECK);

  // Slivers of ground shut in near the edge, behind a zip's puller say.
  const seen = new Uint8Array(w * h), reach = band * GAP_BANDS, isGround = (i: number): boolean => {
    const x = i % w, y = (i - x) / w, from = groundAt(x, y), p = ((y + y0) * width + x + x0) * 4;
    return from !== null && Math.max(Math.abs(data[p]! - from[0]), Math.abs(data[p + 1]! - from[1]), Math.abs(data[p + 2]! - from[2])) <= SAME_GROUND;
  };
  const deep = evenOut(solid, w, h, band * 6);
  for (let start = w; start < w * h - w; start += 1) {
    if (seen[start] || !solid[start] || deep[start]! > 0.999 || out[(Math.floor(start / w) + y0) * width + start % w + x0]! < 128 || !isGround(start)) continue;
    const patch = [start];
    seen[start] = 1;
    for (let k = 0; k < patch.length && patch.length < reach * reach * 8; k += 1) for (const j of [patch[k]! - 1, patch[k]! + 1, patch[k]! - w, patch[k]! + w]) {
      if (j > 0 && j < w * h && !seen[j] && solid[j] && isGround(j)) { seen[j] = 1; patch.push(j); }
    }
    if (patch.length < LEAST_GAP || patch.length >= reach * reach * 8) continue;
    // Thin, and what holds it differs plainly from the ground.
    const own = new Set(patch);
    let thick = 0, plain = 0, rim = 0;
    for (const i of patch) {
      let across = 1, down = 1;
      while (across <= reach && own.has(i + across)) across += 1;
      while (down <= reach && own.has(i + down * w)) down += 1;
      thick = Math.max(thick, Math.min(across, down));
      for (const d of [-1, 1, -w, w]) {
        const j = i + d * (band + 1), x = j % w, y = Math.floor(j / w), from = groundAt(Math.max(0, x), Math.max(0, Math.min(h - 1, y)));
        if (own.has(i + d) || j < 0 || j >= w * h || !from) continue;
        const p = ((y + y0) * width + x + x0) * 4;
        rim += 1;
        if (Math.hypot(data[p]! - from[0], data[p + 1]! - from[1], data[p + 2]! - from[2]) >= PLAIN) plain += 1;
      }
    }
    if (thick >= reach || plain < rim * 0.6) continue;
    for (const i of patch) for (const j of [i, i - 1, i + 1, i - w, i + w]) {
      const x = j % w, y = (j - x) / w, at = (y + y0) * width + x + x0, from = groundAt(x, y);
      if (!from) continue;
      const apart = Math.hypot(data[at * 4]! - from[0], data[at * 4 + 1]! - from[1], data[at * 4 + 2]! - from[2]);
      out[at] = Math.min(out[at]!, own.has(j) ? 0 : Math.round(255 * Math.min(1, apart / PLAIN)));
    }
  }
}
