import type { applyLight, boxBlur, grow, lightFromRim, logGrid } from './matchLight';
import type { shadowRim } from './shadowRim';
import type { rectAround } from './shape';

/** Helpers already bundled in `hand.worker.ts`, passed in so dynamic `import('./thingShadow')` never splits `hand.worker`. */
export interface ThingShadowOps {
  readonly applyLight: typeof applyLight;
  readonly boxBlur: typeof boxBlur;
  readonly grow: typeof grow;
  readonly lightFromRim: typeof lightFromRim;
  readonly logGrid: typeof logGrid;
  readonly shadowRim: typeof shadowRim;
  readonly rectAround: typeof rectAround;
}

/**
 * The cast shadow belonging to a healed thing: darker than the same surface just outside it on all three channels by
 * nearly the same factor, touching the thing, and lightening smoothly outward onto a steady lit surface (unlike a dark
 * neighbour object, which has a different chromaticity or ends in a hard step). Near the base, a crushed contact shadow
 * may rise steeply onto the lit ground so long as it lands near the surround's own brightness. `shadowRim.ts` measures
 * the outer penumbra and RGB step (ignoring the thing), `applyLight` lifts it in place on `pixels`, and any leftover
 * crushed dark contact rim touching the thing is marked as hole (`1`) in `state`.
 */
const GRID = 200;
const HOLE = 1;
const DIRS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** Lifts a cast shadow attached to the `HOLE` region in `state` on `pixels` in place. Returns true when anything changed. */
export function liftThingShadow(
  pixels: Uint8ClampedArray, state: Uint8Array, width: number, height: number, scale: number,
  { applyLight, boxBlur, grow, lightFromRim, logGrid, shadowRim, rectAround }: ThingShadowOps,
): boolean {
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 256));
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += stride) for (let x = 0; x < width; x += stride) if (state[y * width + x] === HOLE) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < x0) return false;
  x0 = Math.max(0, x0 - stride); y0 = Math.max(0, y0 - stride);
  x1 = Math.min(width - 1, x1 + stride); y1 = Math.min(height - 1, y1 + stride);
  const fine = Math.max(1, scale), bw = x1 - x0 + 1, bh = y1 - y0 + 1, long = Math.max(bw, bh);
  if (long < 32 * fine) return false;
  const reach = Math.min(Math.max(48 * fine, Math.round(Math.min(bw, bh) * 0.4)), Math.round(long * 0.5), 260 * fine);
  const local = rectAround([{ x: x0, y: y0 }, { x: x1 + 1, y: y1 + 1 }], Math.round(reach * 1.45), { width, height });
  if (!local || local.w < 16 || local.h < 16) return false;

  const cell = Math.max(1, Math.max(local.w, local.h) / GRID), w = Math.max(8, Math.round(local.w / cell)), h = Math.max(8, Math.round(local.h / cell));
  const kx = local.w / w, ky = local.h / h, n = w * h, reachC = Math.max(4, Math.ceil(reach / Math.min(kx, ky)));
  const { logs, cells } = logGrid({ width, height, data: pixels }, local, w, h);
  const logY = Float32Array.from({ length: n }, (_, i) => logs[0]![i]! * 0.2126 + logs[1]![i]! * 0.7152 + logs[2]![i]! * 0.0722);

  const obj = new Uint8Array(n), dist = new Int16Array(n).fill(-1), rootX = new Int16Array(n), rootY = new Int16Array(n);
  const queue = new Int32Array(n), step = Math.max(1, Math.floor(cell / 3));
  for (let y = 0; y < local.h; y += step) for (let x = 0; x < local.w; x += step) {
    if (state[(y + local.y) * width + x + local.x] === HOLE) obj[Math.min(h - 1, (y / ky) | 0) * w + Math.min(w - 1, (x / kx) | 0)] = 1;
  }
  let head = 0, tail = 0;
  for (let i = 0; i < n; i += 1) if (obj[i]) { dist[i] = 0; rootX[i] = i % w; rootY[i] = (i / w) | 0; queue[tail++] = i; }
  if (tail < 8) return false;
  while (head < tail) {
    const cur = queue[head++]!, d = dist[cur]!;
    if (d >= reachC) continue;
    const cx = cur % w, cy = (cur / w) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const next = ny * w + nx;
      if (dist[next]! >= 0) continue;
      dist[next] = d + 1; rootX[next] = rootX[cur]!; rootY[next] = rootY[cur]!; queue[tail++] = next;
    }
  }

  // Typical lit-surround brightness outside the contact band: guards steep contact-shadow jumps against bright neighbours.
  const contactDist = Math.max(3, Math.min(8, Math.round(reachC * 0.25)));
  const surroundY: number[] = [];
  for (let i = 0; i < n; i += 1) if (!obj[i] && cells[i] && (dist[i]! < 0 || dist[i]! > contactDist)) surroundY.push(logY[i]!);
  surroundY.sort((a, b) => a - b);
  const groundCeilingY = (surroundY[Math.floor(surroundY.length * 0.75)] ?? 0) + 0.35;

  // Walk outward from each near-object cell along the exact normal away from `obj`.
  const cand = new Uint8Array(n), drop = new Float32Array(n), maxStep = Math.min(reachC + 10, 44);
  for (let i = 0; i < n; i += 1) {
    const d = dist[i]!;
    if (d <= 0 || d > reachC || !cells[i]) continue;
    const x = i % w, y = (i / w) | 0, r0 = logs[0]![i]!, g0 = logs[1]![i]!, b0 = logs[2]![i]!, y0L = logY[i]!;
    const dx = x - rootX[i]!, dy = y - rootY[i]!, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
    const isNearContact = d <= contactDist && y0L < groundCeilingY - 0.55;
    let prevY = y0L, best = 0;
    for (let s = 1; s <= maxStep; s += 1) {
      const qx = Math.round(x + ux * s), qy = Math.round(y + uy * s);
      if (qx < 0 || qy < 0 || qx >= w || qy >= h) break;
      const k = qy * w + qx;
      if (obj[k] || !cells[k]) break;
      const dr = logs[0]![k]! - r0, dg = logs[1]![k]! - g0, db = logs[2]![k]! - b0, yq = logY[k]!, dyL = yq - y0L;
      const maxJump = isNearContact && s <= contactDist + 2 && yq <= groundCeilingY ? 2.4 : 0.45;
      if (Math.max(dr, dg, db) - Math.min(dr, dg, db) > 0.28 + 0.14 * Math.max(0, dyL) || yq - prevY > maxJump || yq < prevY - 0.16) break;
      if (dr > 0.08 && dg > 0.08 && db > 0.08 && dyL >= 0.16 && Math.abs(yq - prevY) < 0.08) best = Math.max(best, (dyL + prevY - y0L) / 2);
      prevY = yq;
    }
    if (best > 0) { cand[i] = 1; drop[i] = best; }
  }

  // Keep connected components touching `obj` that lighten outward (smaller `dist` = closer to `obj`).
  const seen = new Uint8Array(n), kept = new Uint8Array(n), drops: number[] = [];
  for (let start = 0; start < n; start += 1) {
    if (!cand[start] || seen[start]) continue;
    const comp = [start]; seen[start] = 1;
    let touches = false, maxD = 0;
    for (let k = 0; k < comp.length; k += 1) {
      const i = comp[k]!, x = i % w, y = (i / w) | 0;
      if (dist[i]! <= 2) touches = true;
      if (dist[i]! > maxD) maxD = dist[i]!;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (cand[j] && !seen[j]) { seen[j] = 1; comp.push(j); }
      }
    }
    if (!touches || comp.length < 12) continue;
    const mid = Math.max(2, maxD * 0.45);
    let ns = 0, nn = 0, fs = 0, fn = 0;
    for (const i of comp) if (dist[i]! <= mid) { ns += drop[i]!; nn += 1; } else { fs += drop[i]!; fn += 1; }
    if (nn && ns / nn >= 0.2 && ns / nn >= (fn ? fs / fn : ns / nn) + 0.02) for (const i of comp) { kept[i] = 1; drops.push(drop[i]!); }
  }
  if (drops.length < 12) return false;

  const coreDrop = drops.sort((a, b) => a - b)[Math.floor(drops.length * 0.9)]!;
  // Extend `mask` into `obj` only where `kept` touches it so `shadowRim`'s blur stays full up to `obj`'s edge.
  const mask = kept.slice(), inObj = new Int16Array(n).fill(-1);
  head = 0; tail = 0;
  for (let i = 0; i < n; i += 1) if (kept[i]) { inObj[i] = 0; queue[tail++] = i; }
  while (head < tail) {
    const cur = queue[head++]!, d = inObj[cur]!;
    if (d >= 10) continue;
    const cx = cur % w, cy = (cur / w) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (inObj[j]! >= 0 || !obj[j]) continue;
      inObj[j] = d + 1; mask[j] = 1; queue[tail++] = j;
    }
  }
  const beyond = (px: number, one: number) => Math.min(20, Math.ceil(px / one));
  const out = { left: beyond(local.x, kx), top: beyond(local.y, ky), right: beyond(width - local.x - local.w, kx), bottom: beyond(height - local.y - local.h, ky) };
  const rim = shadowRim({ w, h, planes: logs }, mask, Math.max(2, Math.min(8, Math.round(reachC * 0.25))), out, undefined, obj);
  let liftedY = 0;
  if (rim) {
    const rawY = rim.step[0] * 0.2126 + rim.step[1] * 0.7152 + rim.step[2] * 0.0722;
    if (rawY >= 0.14 && rawY <= 2.0 && Math.min(...rim.step) >= 0.04 && Math.max(...rim.step) - Math.min(...rim.step) <= 0.38 + 0.2 * rawY) {
      const cap = Math.min(1, (coreDrop * 1.15) / rawY), { room, shape } = rim, gw = w + room.left + room.right, gh = h + room.top + room.bottom;
      const env = boxBlur(Float32Array.from({ length: gw * gh }, (_, i) => {
        const gx = (i % gw) - room.left, gy = ((i / gw) | 0) - room.top;
        return gx >= 0 && gy >= 0 && gx < w && gy < h && mask[gy * w + gx] ? 1 : 0;
      }), gw, gh, Math.max(4, Math.min(14, Math.ceil(rim.soft * 1.8))), 2);
      const safe = shape.map((v, i) => v * Math.min(1, env[i]! * 2.5));
      const light = lightFromRim({ width, height }, local, w, h, kx, ky, room, safe, [rim.step[0] * cap, rim.step[1] * cap, rim.step[2] * cap]);
      // Restrict `applyLight` to the tight rectangle where `safe` is active, avoiding touching untouched pixels on 24 MP.
      let sx0 = gw, sy0 = gh, sx1 = -1, sy1 = -1;
      for (let gy = 0, i = 0; gy < gh; gy += 1) for (let gx = 0; gx < gw; gx += 1, i += 1) if (safe[i]! >= 0.003) {
        if (gx < sx0) sx0 = gx; if (gx > sx1) sx1 = gx; if (gy < sy0) sy0 = gy; if (gy > sy1) sy1 = gy;
      }
      if (sx1 >= sx0) {
        const rx = Math.max(light.rect.x, Math.floor(light.from.x + sx0 * kx));
        const ry = Math.max(light.rect.y, Math.floor(light.from.y + sy0 * ky));
        const rx1 = Math.min(light.rect.x + light.rect.w, Math.ceil(light.from.x + (sx1 + 1) * kx));
        const ry1 = Math.min(light.rect.y + light.rect.h, Math.ceil(light.from.y + (sy1 + 1) * ky));
        applyLight({ width, height, data: pixels }, { ...light, rect: { x: rx, y: ry, w: Math.max(0, rx1 - rx), h: Math.max(0, ry1 - ry) } }, 1);
        liftedY = rawY * cap;
      }
    }
  }

  // Absorb a tight crushed dark contact rim right next to `obj` into `state` so the fill removes it cleanly too.
  const cMask = Uint8Array.from(kept, (v, i) => (v && dist[i]! > 0 && dist[i]! <= contactDist && drop[i]! - liftedY >= 0.35 ? 1 : 0));
  let added = false;
  if (cMask.includes(1)) {
    const pad = grow(cMask, w, h, 1);
    let cx0 = w, cy0 = h, cx1 = -1, cy1 = -1;
    for (let gy = 0, i = 0; gy < h; gy += 1) for (let gx = 0; gx < w; gx += 1, i += 1) if (pad[i]) {
      if (gx < cx0) cx0 = gx; if (gx > cx1) cx1 = gx; if (gy < cy0) cy0 = gy; if (gy > cy1) cy1 = gy;
    }
    if (cx1 >= cx0) {
      const py0 = Math.max(local.y, Math.floor(local.y + cy0 * ky));
      const py1 = Math.min(local.y + local.h, Math.ceil(local.y + (cy1 + 1) * ky));
      const px0 = Math.max(local.x, Math.floor(local.x + cx0 * kx));
      const px1 = Math.min(local.x + local.w, Math.ceil(local.x + (cx1 + 1) * kx));
      for (let py: number = py0; py < py1; py += 1) {
        const gy = Math.min(h - 1, ((py - local.y) / ky) | 0);
        for (let px: number = px0; px < px1; px += 1) {
          const gx = Math.min(w - 1, ((px - local.x) / kx) | 0), p = py * width + px;
          if (pad[gy * w + gx] && state[p] === 0 && pixels[p * 4 + 3]! > 0) { state[p] = HOLE; added = true; }
        }
      }
    }
  }
  return liftedY > 0 || added;
}
