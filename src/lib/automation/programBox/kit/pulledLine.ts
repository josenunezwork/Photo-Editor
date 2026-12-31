/** A rough outline by hand, pulled to the edge near it: the best way round, by the step in color across it, and not far from the hand. Colors alone fail where the thing and its ground look alike; a line that must hang together does not. */
import { APART, far, mainOf, nearest, type Tone } from './mainTones';

type At = readonly [number, number];
interface Photo { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }

/** Of the longer side of the thing: so far from the hand its edge may lie. People and models are off by one to four hundredths. */
const REACH = 0.05, LEAST = 3;
/** So many places on the longer side are enough to follow an edge. */
const STEPS = 700;
/** What the way from the hand counts, and each step sideways. The step in color counts 1. */
const AWAY = 1.2, BEND = 0.2;
/** A step in color from here on is an edge for sure; one below the other is none. */
const EDGE = 60, FAINT = 12;
/** What a line costs that has all its way from the hand on the wrong side of the colors there: ground within, or thing without. The step alone would go over a white gap to the stronger edge of the next thing. */
const WRONG = 3;
/** Only a plain difference counts, this many times what tells two colors apart: a white cap on light gray says nothing either way. */
const PLAIN = 2;
/** The colors deep within and far without are read over so many places along the line, each time for so many of them. */
const ALONG = 48, EACH = 16;

function around(points: readonly At[], step: number): At[] {
  const out: At[] = [];
  let area = 0;
  points.forEach(([x, y], n) => {
    const [u, v] = points[(n + 1) % points.length]!, count = Math.max(1, Math.round(Math.hypot(u - x, v - y) / step));
    area += x * v - u * y;
    for (let k = 0; k < count; k += 1) out.push([x + (u - x) * k / count, y + (v - y) * k / count]);
  });
  return area < 0 ? out.reverse() : out;
}

export function pulledLine({ data, height, width }: Photo, points: readonly At[]): At[] {
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y), size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), off = Math.max(LEAST, Math.round(size * REACH)), step = Math.max(1, size / STEPS), line = around(points, step), many = line.length;
  if (many < 8) return [...points];
  const bow = Math.max(2, Math.round(off * 0.5 / step)), near = (n: number): number => ((n % many) + many) % many;
  const out = line.map((_, n): At => { const [a, b] = line[near(n - bow)]!, [c, d] = line[near(n + bow)]!, long = Math.hypot(c - a, d - b) || 1; return [(d - b) / long, (a - c) / long]; });
  // The photo unrolled along the line: each row runs from inside to outside.
  const half = off + 2, wide = 2 * half + 1, row = wide * 3, tones = new Float32Array(many * row);
  for (let n = 0; n < many; n += 1) for (let k = 0; k < wide; k += 1) {
    const x = Math.min(width - 1, Math.max(0, line[n]![0] - 0.5 + out[n]![0] * (k - half))), y = Math.min(height - 1, Math.max(0, line[n]![1] - 0.5 + out[n]![1] * (k - half))), x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1), fx = x - x0, fy = y - y0;
    const of = (c: number): number => (data[(y0 * width + x0) * 4 + c]! * (1 - fx) + data[(y0 * width + x1) * 4 + c]! * fx) * (1 - fy) + (data[(y1 * width + x0) * 4 + c]! * (1 - fx) + data[(y1 * width + x1) * 4 + c]! * fx) * fy, r = of(0), g = of(1), b = of(2);
    const to = n * row + k * 3;
    tones[to] = r * 0.3 + g * 0.59 + b * 0.11; tones[to + 1] = (r - g) * 0.8; tones[to + 2] = (b - g) * 0.8;
  }
  // Means of three along the line, so that one speck does not lead.
  const mean = Float32Array.from(tones, (tone, i) => (tone + tones[(i + row) % tones.length]! + tones[(i - row + tones.length) % tones.length]!) / 3), ways = 2 * off + 1, cost = new Float32Array(many * ways), steps = new Float32Array(ways);
  for (let n = 0; n < many; n += 1) {
    const gap = (from: number, to: number): number => { const a = n * row + from * 3, b = n * row + to * 3; return Math.hypot(mean[a]! - mean[b]!, mean[a + 1]! - mean[b + 1]!, mean[a + 2]! - mean[b + 2]!); };
    let most = FAINT;
    for (let d = 0; d < ways; d += 1) { const k = d + 2; steps[d] = gap(k - 1, k + 1) + gap(k - 2, k + 2) / 2; most = Math.max(most, steps[d]!); }
    for (let d = 0; d < ways; d += 1) cost[n * ways + d] = AWAY * ((d - off) / off) ** 2 - (Math.min(1, steps[d]! / EDGE) + steps[d]! / most) / 2;
  }
  // How much each pixel across looks like the ground there, against like the thing.
  for (let first = 0; first < many; first += EACH) {
    const read = (ks: readonly number[]): Tone[] => { const all: Tone[] = []; for (let n = first - ALONG; n < first + EACH + ALONG; n += 2) for (const k of ks) { const i = near(n) * row + k * 3; all.push([mean[i]! / 2, mean[i + 1]!, mean[i + 2]!]); } return mainOf(all, 0.04); };
    const ins = read([0, 1, 2, 3]), outs = read([wide - 1, wide - 2, wide - 3, wide - 4]);
    if (!ins.length || !outs.length) continue;
    for (let n = first; n < Math.min(many, first + EACH); n += 1) {
      const like = new Float32Array(wide);
      for (let k = 0; k < wide; k += 1) { const i = n * row + k * 3, tone: Tone = [mean[i]! / 2, mean[i + 1]!, mean[i + 2]!], own = far(tone, ins[nearest(tone, ins)]!), other = far(tone, outs[nearest(tone, outs)]!); const by = (own - other) / APART; like[k] = Math.sign(by) * Math.min(1, Math.max(0, Math.abs(by) - PLAIN)); }
      let wrong = 0;
      for (let k = 2; k < wide; k += 1) wrong += Math.max(0, -like[k]!);
      for (let d = 0; d < ways; d += 1) { const k = d + 2; wrong += Math.max(0, like[k]!) - Math.max(0, -like[k]!); cost[n * ways + d]! += WRONG * wrong / off; }
    }
  }
  // Twice round, so that it ends where it began; the middle of that way is read.
  const from = new Int8Array(many * 2 * ways);
  let now = new Float32Array(ways);
  for (let turn = 0; turn < many * 2; turn += 1) {
    const next = new Float32Array(ways), n = turn % many;
    for (let d = 0; d < ways; d += 1) {
      let best = now[d]!, move = 0;
      for (const by of [-2, -1, 1, 2]) { const value = (now[d + by] ?? Infinity) + Math.abs(by) * BEND; if (value < best) { best = value; move = by; } }
      next[d] = best + cost[n * ways + d]!; from[turn * ways + d] = move;
    }
    now = next;
  }
  let d = now.indexOf(Math.min(...now));
  const found: At[] = [...line];
  for (let turn = many * 2 - 1; turn >= 0; turn -= 1) { const n = turn % many; if (turn >= many * 0.5 && turn < many * 1.5) found[n] = [line[n]![0] + out[n]![0] * (d - off), line[n]![1] + out[n]![1] * (d - off)]; d += from[turn * ways + d]!; }
  return found;
}
