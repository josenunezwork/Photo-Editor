import type { HandSeen, HandStroke } from './contract';
import { LINEAR, toByte } from './patch';
import type { HandWork } from './play';
import type { HandRect } from './shape';
import type { HandPhoto, HandPoint } from './snapPath';

/**
 * Close-ups, comparisons, 100% risk crops, and edge-safe color metering for a program working by hand.
 * `seen` goes back with strokes unchanged so the hand knows where each point lies in the photo.
 */
export interface HandLook { readonly seen: HandSeen; readonly pixels: Uint8ClampedArray }
/** Before (left) beside after (right) with a thin divider; `seen` maps either half to photo pixels. */
export interface HandCompareLook { readonly seen: HandSeen; readonly width: number; readonly height: number; readonly gap: number; readonly pixels: Uint8ClampedArray }
/** Color, light in stops against the photo's middle, and local spread over a small edge-safe spot. */
export interface HandMeterReading { readonly at: readonly [number, number]; readonly photo: readonly [number, number]; readonly color: string; readonly stops: number; readonly vary: number }
export type HandRiskKind = 'crossing' | 'corner' | 'rim' | 'end' | 'spot';
/** One 100% before-beside-after close-up of a place at risk. */
export interface HandRiskCrop extends HandCompareLook { readonly stroke: number; readonly kind: HandRiskKind; readonly label: string; readonly box: HandRect }

/** Long side of a close-up. Larger pictures cost the program more and are shrunk again by most of them. */
export const LOOK_EDGE = 1024;
/** Maximum points one `look` color meter call accepts. */
export const HAND_METER_LIMIT = 12;
const MOST_ENLARGED = 4;
const DIVIDER = [110, 110, 115, 255] as const;
const SHEET_BG = [28, 28, 30, 255] as const;

export function clampBox(photo: { readonly width: number; readonly height: number }, box?: HandRect): HandRect {
  const x = Math.min(photo.width - 1, Math.max(0, Math.round(box?.x ?? 0)));
  const y = Math.min(photo.height - 1, Math.max(0, Math.round(box?.y ?? 0)));
  return { x, y, w: Math.max(1, Math.min(photo.width - x, Math.round(box?.w ?? photo.width))), h: Math.max(1, Math.min(photo.height - y, Math.round(box?.h ?? photo.height))) };
}

/** Computes the `seen` mapping for `box` without resampling pixels. */
export function lookSeen(
  photo: { readonly width: number; readonly height: number },
  box?: HandRect,
  options: { readonly maxEdge?: number; readonly maxEnlarge?: number } = {},
): HandSeen {
  const { x, y, w, h } = clampBox(photo, box);
  const k = Math.min(Math.max(1, options.maxEnlarge ?? MOST_ENLARGED), Math.max(1, Math.round(options.maxEdge ?? LOOK_EDGE)) / Math.max(w, h));
  return { box: [x, y, w, h], size: [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))] };
}

/** The part of the photo in `box`, at most `maxEdge` pixels long; the whole photo without a box. */
export function lookAt(photo: HandPhoto, box?: HandRect, options: { readonly maxEdge?: number; readonly maxEnlarge?: number } = {}): HandLook {
  const seen = lookSeen(photo, box, options);
  const [x, y, w, h] = seen.box, [width, height] = seen.size, pixels = new Uint8ClampedArray(width * height * 4);
  if (width === w && height === h) {
    for (let v = 0; v < height; v += 1) {
      const srcRow = ((y + v) * photo.width + x) * 4, dstRow = v * width * 4;
      for (let u = 0; u < width; u += 1) {
        const s = srcRow + u * 4, d = dstRow + u * 4, a = photo.data[s + 3]! / 255;
        pixels[d] = photo.data[s]! * a; pixels[d + 1] = photo.data[s + 1]! * a; pixels[d + 2] = photo.data[s + 2]! * a; pixels[d + 3] = 255;
      }
    }
    return { seen, pixels };
  }
  const kx = w / width, ky = h / height, k = width / w;
  for (let v = 0; v < height; v += 1) for (let u = 0; u < width; u += 1) {
    const to = (v * width + u) * 4;
    if (k >= 1) {
      const px = Math.min(w - 1, Math.max(0, (u + 0.5) * kx - 0.5)), py = Math.min(h - 1, Math.max(0, (v + 0.5) * ky - 0.5));
      const x0 = px | 0, y0 = py | 0, tx = px - x0, ty = py - y0;
      const a = ((y + y0) * photo.width + x + x0) * 4, right = x0 < w - 1 ? 4 : 0, down = y0 < h - 1 ? photo.width * 4 : 0;
      const a00 = photo.data[a + 3]! / 255, a10 = photo.data[a + right + 3]! / 255, a01 = photo.data[a + down + 3]! / 255, a11 = photo.data[a + down + right + 3]! / 255;
      for (let c = 0; c < 3; c += 1) pixels[to + c] = (photo.data[a + c]! * a00 * (1 - tx) + photo.data[a + right + c]! * a10 * tx) * (1 - ty) + (photo.data[a + down + c]! * a01 * (1 - tx) + photo.data[a + down + right + c]! * a11 * tx) * ty;
    } else {
      const x0 = Math.floor(u * kx), x1 = Math.max(x0 + 1, Math.floor((u + 1) * kx)), y0 = Math.floor(v * ky), y1 = Math.max(y0 + 1, Math.floor((v + 1) * ky)), n = (x1 - x0) * (y1 - y0);
      let r = 0, g = 0, b = 0;
      for (let py = y0; py < y1; py += 1) for (let px = x0; px < x1; px += 1) { const p = ((y + py) * photo.width + x + px) * 4, a = photo.data[p + 3]! / 255; r += photo.data[p]! * a; g += photo.data[p + 1]! * a; b += photo.data[p + 2]! * a; }
      pixels[to] = r / n; pixels[to + 1] = g / n; pixels[to + 2] = b / n;
    }
    pixels[to + 3] = 255;
  }
  return { seen, pixels };
}

/** Before on the left, thin divider, after on the right. Fits inside 1024 px wide by default. */
export function compareAt(before: HandPhoto, after: HandPhoto, box?: HandRect, options: { readonly maxHalf?: number; readonly maxEnlarge?: number; readonly gap?: number } = {}): HandCompareLook {
  const maxHalf = Math.max(1, Math.round(options.maxHalf ?? 510)), gap = Math.max(0, Math.round(options.gap ?? 2));
  const left = lookAt(before, box, { maxEdge: maxHalf, maxEnlarge: options.maxEnlarge });
  const right = lookAt(after, box, { maxEdge: maxHalf, maxEnlarge: options.maxEnlarge });
  const [panelW, panelH] = left.seen.size, width = panelW * 2 + gap, pixels = new Uint8ClampedArray(width * panelH * 4);
  for (let y = 0; y < panelH; y += 1) {
    const row = y * width * 4, src = y * panelW * 4;
    pixels.set(left.pixels.subarray(src, src + panelW * 4), row);
    for (let g = 0; g < gap; g += 1) pixels.set(DIVIDER, row + (panelW + g) * 4);
    pixels.set(right.pixels.subarray(src, src + panelW * 4), row + (panelW + gap) * 4);
  }
  return { seen: left.seen, width, height: panelH, gap, pixels };
}

interface RiskCandidate { readonly stroke: number; readonly kind: HandRiskKind; readonly label: string; readonly point: HandPoint; readonly score: number }

function lumaAt(photo: HandPhoto, x: number, y: number): number {
  const p = (Math.min(photo.height - 1, Math.max(0, Math.round(y))) * photo.width + Math.min(photo.width - 1, Math.max(0, Math.round(x)))) * 4;
  return photo.data[p]! * 0.2126 + photo.data[p + 1]! * 0.7152 + photo.data[p + 2]! * 0.0722;
}

function edgeEnergy(photo: HandPhoto, cx: number, cy: number, radius: number): number {
  const x0 = Math.max(1, Math.round(cx - radius)), x1 = Math.min(photo.width - 2, Math.round(cx + radius));
  const y0 = Math.max(1, Math.round(cy - radius)), y1 = Math.min(photo.height - 2, Math.round(cy + radius));
  if (x1 <= x0 || y1 <= y0) return 0;
  let sum = 0, count = 0;
  const step = Math.max(1, Math.floor(radius / 5));
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
    const p = (y * photo.width + x) * 4;
    let gx = 0, gy = 0;
    for (let c = 0; c < 3; c += 1) { gx += Math.abs(photo.data[p + 4 + c]! - photo.data[p - 4 + c]!); gy += Math.abs(photo.data[p + photo.width * 4 + c]! - photo.data[p - photo.width * 4 + c]!); }
    sum += (gx + gy) / 6; count += 1;
  }
  return count ? sum / count / 255 : 0;
}

function changeEnergy(before: HandPhoto, after: HandPhoto, cx: number, cy: number, radius: number): number {
  const x0 = Math.max(0, Math.round(cx - radius)), x1 = Math.min(before.width - 1, Math.round(cx + radius));
  const y0 = Math.max(0, Math.round(cy - radius)), y1 = Math.min(before.height - 1, Math.round(cy + radius));
  if (x1 <= x0 || y1 <= y0) return 0;
  let sum = 0, count = 0;
  const step = Math.max(1, Math.floor(radius / 5));
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
    const p = (y * before.width + x) * 4;
    sum += (Math.abs(after.data[p]! - before.data[p]!) + Math.abs(after.data[p + 1]! - before.data[p + 1]!) + Math.abs(after.data[p + 2]! - before.data[p + 2]!)) / 3;
    count += 1;
  }
  return count ? sum / count / 255 : 0;
}

function subsample(path: readonly HandPoint[], stridePx: number, closed: boolean): HandPoint[] {
  if (path.length <= 2) return [...path];
  const out: HandPoint[] = [path[0]!];
  let acc = 0;
  for (let i = 1; i < path.length; i += 1) {
    acc += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y);
    if (acc >= stridePx || (!closed && i === path.length - 1)) { out.push(path[i]!); acc = 0; }
  }
  return out;
}

function candidatesForStroke(before: HandPhoto, after: HandPhoto, stroke: HandStroke, work: HandWork, index: number, side: number): RiskCandidate[] {
  const one = index + 1;
  const path = work.report.path.length > 0 ? work.report.path : stroke.path;
  const list: RiskCandidate[] = [];
  if (!path.length) {
    if (!work.patch) return [];
    const { x, y, w, h } = work.patch.rect;
    const pts: HandPoint[] = [{ x: x + w / 2, y: y + h / 2 }, { x: x + w * 0.2, y: y + h * 0.2 }, { x: x + w * 0.8, y: y + h * 0.8 }];
    return pts.map((point) => ({ stroke: one, kind: 'rim', label: `rim of stroke ${one}`, point, score: 0.8 + edgeEnergy(before, point.x, point.y, 14) + changeEnergy(before, after, point.x, point.y, 16) }));
  }
  if (!stroke.area && stroke.path.length === 1) {
    const pt = path[0]!;
    return [{ stroke: one, kind: 'spot', label: `spot of stroke ${one}`, point: pt, score: 0.9 + changeEnergy(before, after, pt.x, pt.y, 16) }];
  }
  if (stroke.area && path.length >= 3) {
    const ring = subsample(path, Math.max(12, Math.round(side * 0.09)), true), n = ring.length;
    const sharpest: { point: HandPoint; score: number }[] = [];
    for (let i = 0; i < n; i += 1) {
      const a = ring[(i - 1 + n) % n]!, b = ring[i]!, c = ring[(i + 1) % n]!;
      const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y, lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      if (lu < 1 || lv < 1) continue;
      const turn = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)))) / Math.PI;
      if (turn > 0.16) sharpest.push({ point: b, score: 0.85 + turn * 0.8 + edgeEnergy(before, b.x, b.y, 14) * 0.4 + changeEnergy(before, after, b.x, b.y, 16) * 0.3 });
    }
    for (const hit of sharpest.sort((a, b) => b.score - a.score).slice(0, 3)) list.push({ stroke: one, kind: 'corner', label: `corner of stroke ${one}`, point: hit.point, score: hit.score });
    const rims = subsample(path, Math.max(16, Math.round(side * 0.12)), true)
      .map((point) => ({ point, score: 0.78 + edgeEnergy(before, point.x, point.y, 14) * 0.9 + changeEnergy(before, after, point.x, point.y, 16) * 0.5 }))
      .sort((a, b) => b.score - a.score);
    for (const hit of rims.slice(0, 3)) list.push({ stroke: one, kind: 'rim', label: `rim of stroke ${one}`, point: hit.point, score: hit.score });
    return list;
  }
  const first = path[0]!, last = path[path.length - 1]!;
  list.push({ stroke: one, kind: 'end', label: `start of stroke ${one}`, point: first, score: 0.72 + edgeEnergy(before, first.x, first.y, 14) * 0.5 + changeEnergy(before, after, first.x, first.y, 16) * 0.4 });
  if (Math.hypot(last.x - first.x, last.y - first.y) > side * 0.4) {
    list.push({ stroke: one, kind: 'end', label: `end of stroke ${one}`, point: last, score: 0.70 + edgeEnergy(before, last.x, last.y, 14) * 0.5 + changeEnergy(before, after, last.x, last.y, 16) * 0.4 });
  }
  const samples = subsample(path, Math.max(12, Math.round(side * 0.08)), false), offset = Math.max(8, Math.round(Math.max(stroke.size, 8) * 0.65 + 4));
  const crossings: { point: HandPoint; score: number }[] = [];
  for (let i = 1; i < samples.length - 1; i += 1) {
    const a = samples[i - 1]!, b = samples[i]!, c = samples[i + 1]!, dx = c.x - a.x, dy = c.y - a.y, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const l1 = lumaAt(before, b.x + nx * offset, b.y + ny * offset), l2 = lumaAt(before, b.x - nx * offset, b.y - ny * offset);
    const alongJump = (Math.abs(l1 - lumaAt(before, a.x + nx * offset, a.y + ny * offset)) + Math.abs(l1 - lumaAt(before, c.x + nx * offset, c.y + ny * offset))) / 510;
    const edge = edgeEnergy(before, b.x + nx * offset, b.y + ny * offset, 10) + edgeEnergy(before, b.x - nx * offset, b.y - ny * offset, 10);
    crossings.push({ point: b, score: 0.92 + alongJump * 0.9 + Math.abs(l1 - l2) / 255 * 0.4 + edge * 0.45 + changeEnergy(before, after, b.x, b.y, 12) * 0.25 });
  }
  for (const hit of crossings.sort((a, b) => b.score - a.score).slice(0, 4)) list.push({ stroke: one, kind: 'crossing', label: `crossing on stroke ${one}`, point: hit.point, score: hit.score });
  return list;
}

/** Picks up to `limit` places at risk and returns 100% (1:1 photo pixels) before-beside-after close-ups. */
export function riskCrops(
  before: HandPhoto,
  after: HandPhoto,
  strokes: readonly HandStroke[],
  works: readonly HandWork[],
  options: { readonly limit?: number; readonly cropSize?: number; readonly onlyStrokes?: readonly number[] } = {},
): HandRiskCrop[] {
  const limit = Math.max(1, Math.min(8, Math.round(options.limit ?? 4))), side = Math.max(64, Math.min(256, Math.round(options.cropSize ?? 192)));
  const filter = options.onlyStrokes ? new Set(options.onlyStrokes) : null;
  const byStroke = new Map<number, RiskCandidate[]>();
  for (let i = 0; i < strokes.length; i += 1) {
    if (filter && !filter.has(i)) continue;
    const work = works[i];
    if (!work || (!work.patch && !filter)) continue;
    const candidates = candidatesForStroke(before, after, strokes[i]!, work, i, side).sort((a, b) => b.score - a.score);
    if (candidates.length) byStroke.set(i, candidates);
  }
  const chosen: RiskCandidate[] = [], minApart = side * 0.65;
  const farEnough = (pt: HandPoint) => chosen.every((c) => Math.hypot(c.point.x - pt.x, c.point.y - pt.y) >= minApart);
  for (const candidates of byStroke.values()) {
    if (chosen.length >= limit) break;
    const pick = candidates.find((c) => farEnough(c.point)) ?? candidates[0];
    if (pick) chosen.push(pick);
  }
  const pool = [...byStroke.values()].flat().sort((a, b) => b.score - a.score);
  const kindKey = (c: RiskCandidate) => (c.kind === 'end' ? `${c.stroke}:${c.label}` : `${c.stroke}:${c.kind}`);
  const seenKinds = new Set(chosen.map(kindKey));
  for (const preferNewKind of [true, false]) for (const candidate of pool) {
    if (chosen.length >= limit) break;
    if (!farEnough(candidate.point) || (preferNewKind && seenKinds.has(kindKey(candidate)))) continue;
    chosen.push(candidate); seenKinds.add(kindKey(candidate));
  }
  return chosen.map((c) => {
    const w = Math.min(before.width, side), h = Math.min(before.height, side);
    const box: HandRect = { x: Math.min(before.width - w, Math.max(0, Math.round(c.point.x - w / 2))), y: Math.min(before.height - h, Math.max(0, Math.round(c.point.y - h / 2))), w, h };
    return { ...compareAt(before, after, box, { maxHalf: side, maxEnlarge: 1, gap: 2 }), stroke: c.stroke, kind: c.kind, label: c.label, box };
  });
}

/** Each place that the strokes changed, whole, with what lies around it: before beside after, as large as fits. */
export function changedPlaces(before: HandPhoto, after: HandPhoto, works: readonly HandWork[], most = 2): HandCompareLook[] {
  const boxes: HandRect[] = [];
  for (const { patch } of works) if (patch) {
    const by = 0.35 * Math.max(patch.rect.w, patch.rect.h) + 24, box = clampBox(before, { x: patch.rect.x - by, y: patch.rect.y - by, w: patch.rect.w + 2 * by, h: patch.rect.h + 2 * by });
    const met = boxes.findIndex((one) => box.x < one.x + one.w && box.x + box.w > one.x && box.y < one.y + one.h && box.y + box.h > one.y), one = boxes[met];
    if (one) { const x = Math.min(one.x, box.x), y = Math.min(one.y, box.y); boxes[met] = { x, y, w: Math.max(one.x + one.w, box.x + box.w) - x, h: Math.max(one.y + one.h, box.y + box.h) - y }; } else boxes.push(box);
  }
  return boxes.slice(0, most).map((box) => compareAt(before, after, box, { maxHalf: 500, maxEnlarge: 3, gap: 4 }));
}

/** Packs whole places first, then 100% before-beside-after risk crops, into one clean sheet (no scaling, thin dark gutters). */
export function composeRiskSheet(crops: readonly HandRiskCrop[], places: readonly HandCompareLook[] = []): { readonly width: number; readonly height: number; readonly pixels: Uint8ClampedArray } | null {
  if (!crops.length) return null;
  const cols = crops.length > 3 ? 2 : 1, rows = Math.ceil(crops.length / cols), gutter = 6;
  const cellW = Math.max(...crops.map((c) => c.width)), cellH = Math.max(...crops.map((c) => c.height));
  const top = places.reduce((sum, one) => sum + one.height + gutter, 0), width = Math.max(cols * cellW + (cols + 1) * gutter, ...places.map((one) => one.width + 2 * gutter)), height = top + rows * cellH + (rows + 1) * gutter;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.set(SHEET_BG, i);
  const lay = (crop: HandCompareLook, ox: number, oy: number) => { for (let y = 0; y < crop.height; y += 1) pixels.set(crop.pixels.subarray(y * crop.width * 4, (y + 1) * crop.width * 4), ((oy + y) * width + ox) * 4); };
  let down = gutter;
  for (const place of places) { lay(place, Math.floor((width - place.width) / 2), down); down += place.height + gutter; }
  crops.forEach((crop, idx) => lay(crop, gutter + (idx % cols) * (cellW + gutter) + Math.floor((cellW - crop.width) / 2), top + gutter + Math.floor(idx / cols) * (cellH + gutter) + Math.floor((cellH - crop.height) / 2)));
  return { width, height, pixels };
}

const hexByte = (v: number): string => Math.min(255, Math.max(0, Math.round(v))).toString(16).padStart(2, '0');
const roundTo = (v: number, digits: number): number => Math.round(v * 10 ** digits) / 10 ** digits;

/** Median linear luminance of the whole photo, clamped above zero so stops stay finite. */
export function photoMiddleLight(photo: HandPhoto): number {
  const step = Math.max(1, Math.floor(Math.sqrt((photo.width * photo.height) / 20_000))), lumas: number[] = [];
  for (let y = 0; y < photo.height; y += step) for (let x = 0; x < photo.width; x += step) {
    const p = (y * photo.width + x) * 4;
    lumas.push(LINEAR[photo.data[p]!]! * 0.2126 + LINEAR[photo.data[p + 1]!]! * 0.7152 + LINEAR[photo.data[p + 2]!]! * 0.0722);
  }
  lumas.sort((a, b) => a - b);
  return Math.max(0.003, lumas[lumas.length >> 1] ?? 0.18);
}

/**
 * Measures color (`#rrggbb`), light in stops against the photo's middle, and local spread over a small round spot
 * around each point without crossing an edge. Up to 12 points. Uses `seen` pixels when `seen` is passed, else photo pixels.
 */
export function measurePoints(
  photo: HandPhoto,
  points: readonly (readonly [number, number])[],
  options: { readonly seen?: HandSeen; readonly middleLight?: number; readonly radius?: number } = {},
): readonly HandMeterReading[] {
  const capped = points.slice(0, HAND_METER_LIMIT);
  if (!capped.length) return [];
  const middle = Math.max(0.003, options.middleLight ?? photoMiddleLight(photo)), seen = options.seen;
  const kx = seen ? seen.box[2] / seen.size[0] : 1, ky = seen ? seen.box[3] / seen.size[1] : 1;
  const radius = Math.max(4, Math.min(22, Math.round(options.radius ?? (seen ? 6 * Math.max(kx, ky) : Math.min(photo.width, photo.height) * 0.008))));
  const r2 = radius * radius, side = radius * 2 + 1;
  const rgbAt = (x: number, y: number): readonly [number, number, number] => { const p = (y * photo.width + x) * 4; return [photo.data[p]!, photo.data[p + 1]!, photo.data[p + 2]!]; };
  const rgbDist = (a: readonly [number, number, number], b: readonly [number, number, number]): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  return capped.map(([ax, ay]) => {
    const px = seen ? seen.box[0] + ax * kx : ax, py = seen ? seen.box[1] + ay * ky : ay;
    const cx = Math.min(photo.width - 1, Math.max(0, Math.round(px))), cy = Math.min(photo.height - 1, Math.max(0, Math.round(py)));
    const rs: number[] = [], gs: number[] = [], bs: number[] = [];
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || nx >= photo.width || ny < 0 || ny >= photo.height) continue;
      const [r, g, b] = rgbAt(nx, ny);
      rs.push(r); gs.push(g); bs.push(b);
    }
    rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
    const ref: readonly [number, number, number] = [rs[rs.length >> 1]!, gs[gs.length >> 1]!, bs[bs.length >> 1]!];
    let seedX = cx, seedY = cy, bestD = Infinity;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || nx >= photo.width || ny < 0 || ny >= photo.height) continue;
      const d = rgbDist(rgbAt(nx, ny), ref);
      if (d < bestD) { bestD = d; seedX = nx; seedY = ny; }
    }
    const seedRgb = rgbAt(seedX, seedY), visited = new Uint8Array(side * side), qx = new Int32Array(side * side), qy = new Int32Array(side * side), admitted: number[] = [];
    let head = 0, tail = 0;
    const mark = (x: number, y: number): void => { visited[(y - (cy - radius)) * side + (x - (cx - radius))] = 1; qx[tail] = x; qy[tail] = y; tail += 1; admitted.push((y * photo.width + x) * 4); };
    mark(seedX, seedY);
    while (head < tail) {
      const x = qx[head]!, y = qy[head]!, cur = rgbAt(x, y); head += 1;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= photo.width || ny < 0 || ny >= photo.height || (nx - cx) ** 2 + (ny - cy) ** 2 > r2) continue;
        const idx = (ny - (cy - radius)) * side + (nx - (cx - radius));
        if (visited[idx]) continue;
        const next = rgbAt(nx, ny);
        if (rgbDist(cur, next) <= 20 && rgbDist(seedRgb, next) <= 34) mark(nx, ny);
      }
    }
    let wSum = 0, linR = 0, linG = 0, linB = 0, sumR = 0, sumG = 0, sumB = 0;
    const sampleLumas: number[] = [], sampleRgb: number[] = [], sampleW: number[] = [];
    const add = (r: number, g: number, b: number, w: number) => {
      const lr = LINEAR[r]!, lg = LINEAR[g]!, lb = LINEAR[b]!;
      wSum += w; linR += lr * w; linG += lg * w; linB += lb * w; sumR += r * w; sumG += g * w; sumB += b * w;
      sampleLumas.push(lr * 0.2126 + lg * 0.7152 + lb * 0.0722); sampleRgb.push(r, g, b); sampleW.push(w);
    };
    if (admitted.length >= 4) {
      for (const p of admitted) add(photo.data[p]!, photo.data[p + 1]!, photo.data[p + 2]!, 1);
    } else {
      for (let dy = -radius; dy <= radius; dy += 1) for (let dx = -radius; dx <= radius; dx += 1) {
        const nx = cx + dx, ny = cy + dy;
        if (dx * dx + dy * dy > r2 || nx < 0 || nx >= photo.width || ny < 0 || ny >= photo.height) continue;
        const rgb = rgbAt(nx, ny), d = rgbDist(rgb, ref), w = Math.exp(-(d * d) / 512);
        if (w >= 0.05) add(rgb[0], rgb[1], rgb[2], w);
      }
    }
    const invW = wSum > 0 ? 1 / wSum : 1;
    const color = `#${hexByte(toByte(linR * invW))}${hexByte(toByte(linG * invW))}${hexByte(toByte(linB * invW))}`;
    sampleLumas.sort((a, b) => a - b);
    const spotLight = Math.max(0.003, sampleLumas.length ? sampleLumas[sampleLumas.length >> 1]! : (linR * 0.2126 + linG * 0.7152 + linB * 0.0722) * invW);
    const meanR = sumR * invW, meanG = sumG * invW, meanB = sumB * invW;
    let varSum = 0;
    for (let i = 0; i < sampleW.length; i += 1) {
      const dr = sampleRgb[i * 3]! - meanR, dg = sampleRgb[i * 3 + 1]! - meanG, db = sampleRgb[i * 3 + 2]! - meanB;
      varSum += sampleW[i]! * ((dr * dr + dg * dg + db * db) / 3);
    }
    return { at: [ax, ay], photo: [Math.round(px), Math.round(py)], color, stops: roundTo(Math.log2(spotLight / middle), 2), vary: roundTo(Math.sqrt(varSum * invW) / 255, 3) };
  });
}
