// What a background replacement may paint over on a plain, light backdrop: only what the backdrop reaches from the
// photo's border over smooth steps. The subject matte finds the product by colour, so it can leave out words beside the
// product, pale faces and thin pale parts; painted over, they are gone from the result. Those pixels get their own tone back.

/** The least light a backdrop has at the photo's border for this rule to hold. Below it the matte works by contrast. */
const LIGHT = 200;
/** Share of the border that must be one smooth light surface. */
const PLAIN_BORDER = 0.7;
/** The largest step between neighbours, in sRGB levels after a 3 x 3 blur, that still counts as smooth: least and most. */
const STEP_LEAST = 1.5, STEP_MOST = 3;
/** How far from the matte's outline a pixel may lie and still be its soft edge, in sample pixels. */
const OUTLINE = 3;
/** Levels a part differs from the backdrop around it: a wide pale face, and a small mark. */
const FACE_TONE = 3, MARK_TONE = 24;

export interface WhitenedParts {
  /** For each pixel of the judged grid, the part it belongs to (from 1), or 0. */
  readonly labels: Int32Array;
  readonly count: number;
}

/** 3 x 3 mean of each channel, borders repeated. */
function soften(rgba: Uint8Array, w: number, h: number): Uint16Array {
  const rows = new Uint16Array(w * h * 3), out = new Uint16Array(w * h * 3);
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) {
    const l = x > 0 ? i - 1 : i, r = x + 1 < w ? i + 1 : i;
    for (let c = 0; c < 3; c += 1) rows[i * 3 + c] = rgba[l * 4 + c]! + rgba[i * 4 + c]! + rgba[r * 4 + c]!;
  }
  const s = w * 3;
  for (let y = 0; y < h; y += 1) {
    const at = y * s, up = y > 0 ? at - s : at, down = y + 1 < h ? at + s : at;
    for (let k = 0; k < s; k += 1) out[at + k] = rows[up + k]! + rows[at + k]! + rows[down + k]!;
  }
  return out;
}

/** Chessboard distance to the nearest pixel where `mask` is set, capped. */
export function chessboardTo(mask: Uint8Array, w: number, h: number, cap: number): Uint8Array {
  const d = new Uint8Array(w * h);
  for (let i = 0; i < d.length; i += 1) d[i] = mask[i] ? 0 : cap;
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) {
    let v = d[i]!;
    if (!v) continue;
    if (x > 0 && d[i - 1]! + 1 < v) v = d[i - 1]! + 1;
    if (y > 0) {
      if (d[i - w]! + 1 < v) v = d[i - w]! + 1;
      if (x > 0 && d[i - w - 1]! + 1 < v) v = d[i - w - 1]! + 1;
      if (x + 1 < w && d[i - w + 1]! + 1 < v) v = d[i - w + 1]! + 1;
    }
    d[i] = v;
  }
  for (let y = h - 1, i = w * h - 1; y >= 0; y -= 1) for (let x = w - 1; x >= 0; x -= 1, i -= 1) {
    let v = d[i]!;
    if (!v) continue;
    if (x + 1 < w && d[i + 1]! + 1 < v) v = d[i + 1]! + 1;
    if (y + 1 < h) {
      if (d[i + w]! + 1 < v) v = d[i + w]! + 1;
      if (x + 1 < w && d[i + w + 1]! + 1 < v) v = d[i + w + 1]! + 1;
      if (x > 0 && d[i + w - 1]! + 1 < v) v = d[i + w - 1]! + 1;
    }
    d[i] = v;
  }
  return d;
}

/** The backdrop's colour everywhere, from the pixels the backdrop reached; carried on behind the rest. */
export interface ReachedBackdrop { readonly cell: number; readonly gw: number; readonly gh: number; readonly rgb: Float32Array }

function fillBackdrop(rgba: Uint8Array, reached: Uint8Array, w: number, h: number): ReachedBackdrop {
  const cell = Math.max(6, Math.round(Math.min(w, h) / 80)), gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  let rgb = new Float32Array(gw * gh * 3), known = new Uint8Array(gw * gh);
  const n = new Uint32Array(gw * gh);
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0, row = Math.floor(y / cell) * gw; x < w; x += 1, i += 1) if (reached[i]) {
    const g = row + Math.floor(x / cell);
    n[g]! += 1;
    for (let c = 0; c < 3; c += 1) rgb[g * 3 + c]! += rgba[i * 4 + c]!;
  }
  for (let g = 0; g < n.length; g += 1) if (n[g]! >= cell) { known[g] = 1; for (let c = 0; c < 3; c += 1) rgb[g * 3 + c]! /= n[g]!; }
  // Grown one ring at a time from the known cells, so each unknown cell takes the backdrop nearest to it.
  for (let left = true; left;) {
    left = false;
    const next = rgb.slice(), then = known.slice();
    let grew = false;
    for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) {
      const g = y * gw + x;
      if (known[g]) continue;
      left = true;
      let near = 0; const sum = [0, 0, 0];
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const nx = x + dx, ny = y + dy, j = ny * gw + nx;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh || !known[j]) continue;
        near += 1;
        for (let c = 0; c < 3; c += 1) sum[c]! += rgb[j * 3 + c]!;
      }
      if (near) { then[g] = 1; grew = true; for (let c = 0; c < 3; c += 1) next[g * 3 + c] = sum[c]! / near; }
    }
    if (!grew) break;
    rgb = next; known = then;
  }
  return { cell, gw, gh, rgb };
}

/** The most a pixel differs in any channel from the backdrop there. */
function offBackdrop({ cell, gw, rgb }: ReachedBackdrop, rgba: Uint8Array, x: number, y: number, i: number): number {
  const g = (Math.floor(y / cell) * gw + Math.floor(x / cell)) * 3;
  return Math.max(Math.abs(rgba[i * 4]! - rgb[g]!), Math.abs(rgba[i * 4 + 1]! - rgb[g + 1]!), Math.abs(rgba[i * 4 + 2]! - rgb[g + 2]!));
}

/** What the backdrop reaches. Null where the border is not one smooth light surface. */
export function reachBackdrop(w: number, h: number, rgba: Uint8Array): Uint8Array | null {
  const soft = soften(rgba, w, h), n = w * h, grade = new Uint8Array(n);
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) {
    const l = x > 0 ? i - 1 : i, r = x + 1 < w ? i + 1 : i, u = y > 0 ? i - w : i, d = y + 1 < h ? i + w : i;
    let most = 0;
    for (let c = 0; c < 3; c += 1) {
      const across = Math.abs(soft[l * 3 + c]! - soft[r * 3 + c]!), along = Math.abs(soft[u * 3 + c]! - soft[d * 3 + c]!);
      if (across > most) most = across;
      if (along > most) most = along;
    }
    // Per pixel in quarter levels: the sum covers nine pixels, two apart.
    grade[i] = Math.min(255, most * 4 / 18);
  }
  const rim = Math.max(2, Math.round(Math.min(w, h) * 0.02)), histogram = new Uint32Array(256);
  let border = 0, light = 0;
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) {
    if (y >= rim && y < h - rim && x === rim) { x = w - rim; i = y * w + x; }
    border += 1;
    if (Math.min(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!) < LIGHT) continue;
    light += 1; histogram[grade[i]!]! += 1;
  }
  if (light < border * PLAIN_BORDER) return null;
  let at = 0;
  for (let seen = 0; at < 255; at += 1) { seen += histogram[at]!; if (seen >= light * 0.9) break; }
  const limit = Math.max(STEP_LEAST * 4, Math.min(STEP_MOST * 4, at * 1.6));
  let smooth = 0;
  for (let g = 0; g <= limit; g += 1) smooth += histogram[g]!;
  if (smooth < border * PLAIN_BORDER) return null;

  const edge = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (grade[i]! > limit) edge[i] = 1;
  // The backdrop passes no gap narrower than this, so a break in a thin outline lets nothing in.
  const clearance = Math.max(2, Math.round(Math.min(w, h) / 400)), room = chessboardTo(edge, w, h, clearance + 1);
  const reached = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const visit = (i: number): void => { if (!reached[i] && room[i]! > clearance) { reached[i] = 1; queue[tail++] = i; } };
  const seed = (i: number): void => { if (Math.min(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!) >= LIGHT) visit(i); };
  for (let x = 0; x < w; x += 1) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y += 1) { seed(y * w); seed(y * w + w - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % w;
    if (x > 0) visit(i - 1);
    if (x + 1 < w) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i + w < n) visit(i + w);
  }
  // Back up to the edges themselves.
  const near = chessboardTo(reached, w, h, clearance + 2);
  for (let i = 0; i < n; i += 1) if (!edge[i] && near[i]! <= clearance) reached[i] = 1;
  return reached;
}

/** The parts of the photo that `subject` leaves to the background although the backdrop does not reach them. */
export function findWhitenedParts(w: number, h: number, rgba: Uint8Array, subject: Uint8Array): (WhitenedParts & { backdrop: ReachedBackdrop; reached: Uint8Array }) | null {
  const n = w * h;
  if (w < 48 || h < 48 || rgba.length !== n * 4 || subject.length !== n) return null;
  const reached = reachBackdrop(w, h, rgba);
  if (!reached) return null;
  const backdrop = fillBackdrop(rgba, reached, w, h);
  const held = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (subject[i]! >= 128) held[i] = 1;
  const outline = Math.max(OUTLINE, Math.round(Math.min(w, h) / 400)), far = Math.max(outline + 2, Math.min(200, Math.round(Math.min(w, h) * 0.04)));
  const fromHeld = chessboardTo(held, w, h, far);
  const off = new Uint8Array(n);
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) if (!reached[i] && !held[i]) {
    const v = offBackdrop(backdrop, rgba, x, y, i);
    if (v >= FACE_TONE) off[i] = Math.min(255, Math.round(v));
  }
  const labels = new Int32Array(n), queue = new Int32Array(n);
  let count = 0;
  for (let start = 0; start < n; start += 1) {
    if (!off[start] || labels[start]) continue;
    const id = count + 1;
    let head = 0, tail = 0, clear = 0, strong = 0, nearest = 255;
    queue[tail++] = start; labels[start] = id;
    while (head < tail) {
      const i = queue[head++]!, x = i % w, y = (i - x) / w;
      if (fromHeld[i]! > outline) clear += 1;
      if (fromHeld[i]! < nearest) nearest = fromHeld[i]!;
      if (off[i]! >= MARK_TONE) strong += 1;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (off[j] && !labels[j]) { labels[j] = id; queue[tail++] = j; }
      }
    }
    const wide = Math.max(60, n * 0.0002);
    const keep = clear >= 6 && (strong >= 6 && (tail >= 12 || nearest < far) || clear >= wide);
    if (keep) count += 1;
    else for (let k = 0; k < tail; k += 1) { labels[queue[k]!] = -1; }
  }
  for (let i = 0; i < n; i += 1) if (labels[i]! < 0) labels[i] = 0;
  return { labels, count, backdrop, reached };
}
