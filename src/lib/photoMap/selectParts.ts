import { refinementMask } from '@/lib/selection/refinementMask';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import type { PartNode, PartTone } from './partExpression';
import type { MapPicture, PartMap } from './partsOfPhoto';

const REFINE = { grow: 'grow', shrink: 'shrink', soft: 'feather', smooth: 'smooth' } as const;
const lightOf = (data: ArrayLike<number>, i: number) => 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;

/** The piece of the photo that is worked on: its left upper corner and size, in pixels of the photo. */
interface Window { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** The mean color of the photo under each pixel of the map; none outside the window. */
function underMap({ width, height, data }: MapPicture, map: PartMap, window: Window): Float32Array {
  const sums = new Float32Array(map.width * map.height * 3), count = new Uint32Array(map.width * map.height), cell = columns(width, map.width);
  // A little more than the window, so that the cells on its rim are whole.
  const more = Math.ceil(2 * width / map.width), right = Math.min(width, window.left + window.width + more), bottom = Math.min(height, window.top + window.height + more);
  for (let y = Math.max(0, window.top - more); y < bottom; y += 1) {
    const row = Math.min(map.height - 1, Math.floor((y + 0.5) * map.height / height)) * map.width;
    for (let x = Math.max(0, window.left - more), i = (y * width + x) * 4; x < right; x += 1, i += 4) {
      const to = row + cell[x]!;
      sums[to * 3]! += data[i]!; sums[to * 3 + 1]! += data[i + 1]!; sums[to * 3 + 2]! += data[i + 2]!; count[to]! += 1;
    }
  }
  for (let i = 0; i < count.length; i += 1) if (count[i]! > 1) for (let k = 0; k < 3; k += 1) sums[i * 3 + k]! /= count[i]!;
  return sums;
}

/** The map's column for each column of the photo. */
const columns = (width: number, across: number) => Uint16Array.from({ length: width }, (_, x) => Math.min(across - 1, Math.floor((x + 0.5) * across / width)));

/**
 * The map's numbers for each pixel of the window. Where two parts meet, a pixel goes to the one whose color right there is
 * most like its own, so the edge follows the photo and not the coarser map.
 */
export function numbersAtFullSize({ width, height, data }: MapPicture, map: PartMap, window: Window, under: Float32Array): Uint8Array {
  const out = new Uint8Array(window.width * window.height), { labels } = map, across = map.width, cell = columns(width, across), meets = new Uint8Array(labels.length);
  for (let i = 0; i < labels.length; i += 1) {
    if (i % across > 0 && labels[i] !== labels[i - 1]) meets[i] = meets[i - 1] = 1;
    if (i >= across && labels[i] !== labels[i - across]) meets[i] = meets[i - across] = 1;
  }
  for (let y = 0; y < window.height; y += 1) {
    const my = (y + window.top + 0.5) * map.height / height, v0 = Math.min(map.height - 1, Math.floor(my));
    for (let x = 0; x < window.width; x += 1) {
      const u0 = cell[x + window.left]!, at = v0 * across + u0, to = y * window.width + x;
      out[to] = labels[at]!;
      if (!meets[at]) continue;
      const mx = (x + window.left + 0.5) * across / width, i = ((y + window.top) * width + x + window.left) * 4, r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      let best = Infinity;
      for (let v = Math.max(0, v0 - 1); v <= Math.min(map.height - 1, v0 + 1); v += 1) for (let u = Math.max(0, u0 - 1); u <= Math.min(across - 1, u0 + 1); u += 1) {
        const j = v * across + u, dx = u + 0.5 - mx, dy = v + 0.5 - my;
        const far = Math.abs(under[j * 3]! - r) + Math.abs(under[j * 3 + 1]! - g) + Math.abs(under[j * 3 + 2]! - b) + 9 * (dx * dx + dy * dy);
        if (far < best) { best = far; out[to] = labels[j]!; }
      }
    }
  }
  return out;
}

/** The darker or lighter share of what is selected. Light is read a little spread out, so that grain and weave stay together. */
function byTone(own: Uint8Array, photo: MapPicture, map: PartMap, window: Window, under: Float32Array, tone: PartTone, share: number): Uint8Array {
  const { width, height } = photo, calm = new Float32Array(map.width * map.height), count = new Float64Array(1025), light = new Uint16Array(own.length);
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    let sum = 0, n = 0;
    for (let v = Math.max(0, y - 1); v <= Math.min(map.height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(map.width - 1, x + 1); u += 1) { sum += lightOf(under, (v * map.width + u) * 3); n += 1; }
    calm[y * map.width + x] = sum / n;
  }
  let all = 0;
  for (let i = 0; i < own.length; i += 1) {
    if (!own[i]) continue;
    const x = i % window.width, y = (i - x) / window.width, mx = Math.max(0, (x + window.left + 0.5) * map.width / width - 0.5), my = Math.max(0, (y + window.top + 0.5) * map.height / height - 0.5);
    const u = Math.min(map.width - 2, Math.floor(mx)), v = Math.min(map.height - 2, Math.floor(my)), dx = Math.min(1, mx - u), dy = Math.min(1, my - v), at = v * map.width + u;
    light[i] = Math.round(4 * ((calm[at]! * (1 - dx) + calm[at + 1]! * dx) * (1 - dy) + (calm[at + map.width]! * (1 - dx) + calm[at + map.width + 1]! * dx) * dy));
    count[light[i]!]! += 1; all += 1;
  }
  // From the wanted end, as many steps of light as the share needs.
  let step = tone === 'darker' ? 0 : 1024, taken = 0;
  for (; step >= 0 && step <= 1024; step += tone === 'darker' ? 1 : -1) { taken += count[step]!; if (taken >= all * share) break; }
  for (let i = 0; i < own.length; i += 1) if (tone === 'darker' ? light[i]! > step : light[i]! < step) own[i] = 0;
  return own;
}

/** One pixel of softness along the rim, as a lens gives it, in place of a row of steps. */
function softRim(own: Uint8Array, width: number, height: number): Uint8Array {
  const out = own.slice();
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x, v = own[i]!, l = x > 0 ? own[i - 1]! : v, r = x < width - 1 ? own[i + 1]! : v, t = y > 0 ? own[i - width]! : v, b = y < height - 1 ? own[i + width]! : v;
    if (l !== v || r !== v || t !== v || b !== v) out[i] = (4 * v + l + r + t + b) >> 3;
  }
  return out;
}

/** Every number a sum names, and how many pixels it may reach beyond them; null for the whole photo. */
function reachOf(node: PartNode, numbers: Set<number>): number | null {
  if (node.kind === 'all') return null;
  if (node.kind === 'numbers') { for (const number of node.numbers) numbers.add(number); return 2; }
  if (node.kind === 'join') { const a = reachOf(node.a, numbers), b = reachOf(node.b, numbers); return a === null || b === null ? null : Math.max(a, b); }
  const own = reachOf(node.of, numbers);
  return own === null || node.kind !== 'change' ? own : own + (node.change === 'soft' ? 3 * node.by : node.by) + 2;
}

function windowOf(node: PartNode, { width, height }: MapPicture, map: PartMap): Window {
  const numbers = new Set<number>(), reach = reachOf(node, numbers);
  if (reach === null) return { left: 0, top: 0, width, height };
  const wanted = partsIn([...numbers], map);
  let l = map.width, t = map.height, r = 0, b = 0;
  map.labels.forEach((part, i) => { if (!wanted[part]) return; const x = i % map.width, y = (i - x) / map.width; l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1); });
  const kx = width / map.width, ky = height / map.height, left = Math.max(0, Math.floor((l - 2) * kx - reach)), top = Math.max(0, Math.floor((t - 2) * ky - reach));
  return { left, top, width: Math.min(width, Math.ceil((r + 2) * kx + reach)) - left, height: Math.min(height, Math.ceil((b + 2) * ky + reach)) - top };
}

/** 255 for each part that the numbers stand for: a thing stands for its parts. */
function partsIn(numbers: readonly number[], map: PartMap): Uint8Array {
  const wanted = new Uint8Array(256);
  for (const number of numbers) for (const part of number > map.parts ? map.things[number - map.parts - 1]! : [number]) wanted[part] = 255;
  return wanted;
}

function bounds(own: Uint8Array, width: number, height: number): readonly [number, number, number, number] | null {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (own[y * width + x]! >= 128) { if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; bottom = y; }
  return right < 0 ? null : [left, top, right + 1, bottom + 1];
}

/** Closes every hole: what no way leads to from the frame. */
function filled(own: Uint8Array, width: number, height: number): Uint8Array {
  const open = new Uint8Array(own.length), stack: number[] = [];
  const visit = (i: number) => { if (!open[i] && own[i]! < 128) { open[i] = 1; stack.push(i); } };
  for (let x = 0; x < width; x += 1) { visit(x); visit((height - 1) * width + x); }
  for (let y = 0; y < height; y += 1) { visit(y * width); visit(y * width + width - 1); }
  for (let i = stack.pop(); i !== undefined; i = stack.pop()) {
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < own.length - width) visit(i + width);
  }
  return own.map((v, i) => (open[i] ? v : 255));
}

export interface SelectedParts {
  /** Coverage of each pixel of the photo, 0 to 1. */
  readonly mask: Float32Array;
  /** Percent of the photo, and left, top, width and height in its pixels. */
  readonly share: number;
  readonly box: readonly [number, number, number, number];
  /** Numbers that lie against it and are not in it, the longest shared edge first: what a program may have forgotten. */
  readonly beside: readonly number[];
}

/** How much of each pixel of the map is selected. */
export const onMap = (mask: Float32Array, { width, height }: Pick<MapPicture, 'width' | 'height'>, map: PartMap): Float32Array =>
  Float32Array.from(map.labels, (_, i) => mask[Math.floor((Math.floor(i / map.width) + 0.5) * height / map.height) * width + Math.floor(((i % map.width) + 0.5) * width / map.width)]!);

function numbersBeside(mask: Float32Array, photo: MapPicture, map: PartMap): number[] {
  const own = onMap(mask, photo, map), meets = new Float64Array(map.parts + 1), held = new Float64Array(map.parts + 1), size = new Float64Array(map.parts + 1);
  own.forEach((v, i) => {
    const part = map.labels[i]!;
    size[part]! += 1; held[part]! += v;
    if (v < 0.5) for (const j of [i % map.width > 0 ? i - 1 : -1, i % map.width < map.width - 1 ? i + 1 : -1, i - map.width, i + map.width]) if (j >= 0 && j < own.length && own[j]! >= 0.5) meets[part]! += 1;
  });
  // A part that is in it for a good piece was named; and a few pixels of shared edge are no neighbor.
  return [...meets.keys()].filter((part) => meets[part]! >= 6 && held[part]! < 0.2 * size[part]!).sort((a, b) => meets[b]! - meets[a]!);
}

/** What a sum selects on the photo as it looks now; null when nothing is left of it. */
export function selectParts(node: PartNode, photo: MapPicture, map: PartMap): SelectedParts | null {
  const window = windowOf(node, photo, map), { width, height } = window, under = underMap(photo, map, window), numbers = numbersAtFullSize(photo, map, window, under);
  let hard = true;
  const refined = (own: Uint8Array, kind: 'grow' | 'shrink' | 'feather' | 'smooth', by: number): Uint8Array => {
    if (!own.some((v) => v > 0)) return own;
    return Uint8Array.from(refinementMask(createSelectionFromNormalizedMask(width, height, Float32Array.from(own, (v) => v / 255)), kind, by).data, (v) => Math.round(v * 255));
  };
  const read = (one: PartNode): Uint8Array => {
    switch (one.kind) {
      case 'all': return new Uint8Array(numbers.length).fill(255);
      case 'numbers': {
        const wanted = partsIn(one.numbers, map);
        return numbers.map((v) => wanted[v]!);
      }
      case 'join': {
        const a = read(one.a), b = read(one.b);
        for (let i = 0; i < a.length; i += 1) a[i] = one.how === '+' ? Math.max(a[i]!, b[i]!) : one.how === '-' ? Math.min(a[i]!, 255 - b[i]!) : Math.min(a[i]!, b[i]!);
        return a;
      }
      case 'side': {
        const own = read(one.of), box = bounds(own, width, height);
        if (!box) return own;
        const [l, t, r, b] = box, across = one.side === 'left' || one.side === 'right', long = (across ? r - l : b - t) * one.share, from = one.side === 'left' ? l : one.side === 'upper' ? t : one.side === 'right' ? r - long : b - long;
        return own.map((v, i) => { const p = (across ? i % width : Math.floor(i / width)) + 0.5; return p >= from && p < from + long ? v : 0; });
      }
      case 'tone': return byTone(read(one.of), photo, map, window, under, one.tone, one.share);
      case 'rim': { const own = read(one.of), inner = refined(own, 'shrink', one.wide); return own.map((v, i) => Math.min(v, 255 - inner[i]!)); }
      case 'fill': return filled(read(one.of), width, height);
      case 'change': if (one.change === 'soft') hard = false; return refined(read(one.of), REFINE[one.change], one.by);
    }
  };
  let own = read(node);
  if (hard) own = softRim(own, width, height);
  const box = bounds(own, width, height);
  if (!box) return null;
  const mask = new Float32Array(photo.width * photo.height);
  let sum = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0, to = (y + window.top) * photo.width + window.left; x < width; x += 1) { const v = own[y * width + x]!; if (v) { mask[to + x] = v / 255; sum += v; } }
  return { mask, share: 100 * sum / 255 / mask.length, box: [box[0] + window.left, box[1] + window.top, box[2] - box[0], box[3] - box[1]], beside: numbersBeside(mask, photo, map) };
}
