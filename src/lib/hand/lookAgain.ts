import type { HandStroke } from './contract';
import { LINEAR, middleOfList } from './patch';
import type { HandWork } from './play';
import { boxBlurPlane, rectAround } from './shape';
import type { HandPhoto } from './snapPath';

/**
 * What a person sees at once after a stroke and a small model does not: whether the place still stands out, whether the
 * stroke left a rim of its own, whether it ran over something else, whether the grain is gone. Measured in the photo before
 * and after, and said in plain words, at most three of them, the worst first. Nothing is said about what cannot be judged:
 * whether the right place was meant is for the one who looks at the picture.
 */
const CELLS = 260, AROUND = 0.3;
/** A step in light (stops) or color that is seen, and how much more of a step a rim must have than before to be the stroke's own. */
const SEEN = 0.16, SEEN_COLOR = 0.07, RIM = 0.1;
/** Which part of the rim must show for it to be said. */
const MUCH_RIM = 0.22;
/** Hues farther apart than this are two stuffs. */
const OTHER = 0.3;
/** What went from below the first to above the second got too much light, and so much of a place may do that: highlights on skin do, too. */
const PLAIN = 200, BURNT = 238, MUCH_BURNT = 0.07;
const SIDES = ['right', 'bottom right', 'bottom', 'bottom left', 'left', 'top left', 'top', 'top right'] as const;

interface Cells { readonly light: Float32Array; readonly warm: Float32Array; readonly cold: Float32Array; /** How much single pixels differ from the cell they lie in. */ readonly rough: Float32Array }

function cellsOf(photo: HandPhoto, x0: number, y0: number, kx: number, ky: number, w: number, h: number): Cells {
  const n = w * h, light = new Float32Array(n), warm = new Float32Array(n), cold = new Float32Array(n), rough = new Float32Array(n), step = Math.max(1, Math.floor(Math.min(kx, ky) / 5));
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) {
    let r = 0, g = 0, b = 0, m = 0, jumps = 0, last = -1;
    for (let y = Math.floor(y0 + j * ky); y < Math.min(photo.height, y0 + (j + 1) * ky); y += step) for (let x = Math.floor(x0 + i * kx); x < Math.min(photo.width, x0 + (i + 1) * kx); x += step) {
      const p = (y * photo.width + x) * 4, green = LINEAR[photo.data[p + 1]!]!;
      r += LINEAR[photo.data[p]!]!; g += green; b += LINEAR[photo.data[p + 2]!]!; m += 1;
      if (x + 1 < photo.width) { last = LINEAR[photo.data[p + 5]!]!; jumps += Math.abs(Math.log2((green + 0.01) / (last + 0.01))); }
    }
    if (!m) continue;
    const at = j * w + i, l = Math.log(g / m + 0.006);
    light[at] = Math.log2((0.2126 * r + 0.7152 * g + 0.0722 * b) / m + 0.004); warm[at] = Math.log(r / m + 0.006) - l; cold[at] = Math.log(b / m + 0.006) - l; rough[at] = jumps / m;
  }
  return { light, warm, cold, rough };
}

const said = (stops: number): string => `${Math.abs(stops).toFixed(1)} stops ${stops < 0 ? 'darker' : 'lighter'}`;

/** Facts about one stroke, for the one who planned it. Empty when nothing is to be said against it. */
export function lookAgain(before: HandPhoto, after: HandPhoto, stroke: HandStroke, work: HandWork): readonly string[] {
  const { tool } = stroke, { patch } = work;
  if (!patch || stroke.exact || stroke.drawn || tool === 'select' || tool === 'paint' || tool === 'push' || tool === 'blur' || tool === 'sharpen' || tool === 'smudge') return [];
  const { rect: box } = patch, rect = rectAround([{ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h }], AROUND * Math.max(box.w, box.h) + 12, before);
  if (!rect) return [];
  const cell = Math.max(1, Math.max(rect.w, rect.h) / CELLS), w = Math.max(6, Math.round(rect.w / cell)), h = Math.max(6, Math.round(rect.h / cell)), n = w * h, kx = rect.w / w, ky = rect.h / h;
  const was = cellsOf(before, rect.x, rect.y, kx, ky, w, h), is = cellsOf(after, rect.x, rect.y, kx, ky, w, h);
  // Where the stroke did something, as a share of what it did where it did most: a soft rim is no part of its middle.
  const moved = boxBlurPlane(Float32Array.from({ length: n }, (_, i) => Math.abs(is.light[i]! - was.light[i]!) + 2 * Math.hypot(is.warm[i]! - was.warm[i]!, is.cold[i]! - was.cold[i]!)), w, h, 1, 1, true);
  const some = [...moved].filter((v) => v > 0.03).sort((a, b) => a - b), full = some[Math.floor(some.length * 0.8)] ?? 0, facts: { readonly bad: number; readonly say: string }[] = [];
  if (some.length < 12) return ['It hardly changed the photo.'];
  const share = moved.map((v) => Math.min(1, v / full)), core: number[] = [], ring: number[] = [], far = boxBlurPlane(share, w, h, Math.max(2, Math.round(Math.sqrt(some.length) * 0.16)), 1, true);
  for (let i = 0; i < n; i += 1) if (share[i]! > 0.7) core.push(i); else if (moved[i]! < 0.03 && far[i]! > 0.04) ring.push(i);
  if (core.length < 8 || ring.length < 8) return [];
  const middle = (of: Float32Array, list: readonly number[]) => middleOfList(list.map((i) => of[i]!)), mx = core.reduce((s, i) => s + i % w, 0) / core.length, my = core.reduce((s, i) => s + Math.floor(i / w), 0) / core.length;
  const stuff = [middle(was.warm, ring), middle(was.cold, ring)] as const, spread = middleOfList(ring.map((i) => Math.hypot(was.warm[i]! - stuff[0], was.cold[i]! - stuff[1]))), beside = middle(was.light, ring), uneven = middleOfList(ring.map((i) => Math.abs(was.light[i]! - beside)));
  const oneStuff = spread < 0.12 && uneven < 0.4, evening = stroke.even || tool === 'heal' || tool === 'clone';
  if (evening && oneStuff) {
    const gap = middle(is.light, core) - middle(is.light, ring), old = middle(was.light, core) - middle(was.light, ring), hue = Math.hypot(middle(is.warm, core) - middle(is.warm, ring), middle(is.cold, core) - middle(is.cold, ring));
    if (tool !== 'tint' && Math.abs(gap) > Math.max(SEEN, uneven)) facts.push({ bad: Math.abs(gap) / SEEN, say: `The place is still ${said(gap)} than what lies around it (before: ${said(old)}).` });
    else if (hue > Math.max(SEEN_COLOR, spread)) facts.push({ bad: hue / SEEN_COLOR, say: 'The place still has another color than what lies around it.' });
  }
  // A rim of its own: steps across it that the photo did not have there.
  const steps = new Float32Array(8), counts = new Float32Array(8);
  let own = 0, all = 0;
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x;
    if (!(share[i]! > 0.25 && share[i]! < 0.85)) continue;
    const gx = share[i + 2]! - share[i - 2]!, gy = share[i + 2 * w]! - share[i - 2 * w]!, long = Math.hypot(gx, gy);
    if (long < 0.12) continue;
    const u = Math.round(gx / long * 2), v = Math.round(gy / long * 2) * w, step = (c: Cells) => Math.abs(c.light[i + u + v]! - c.light[i - u - v]!) + 1.5 * Math.hypot(c.warm[i + u + v]! - c.warm[i - u - v]!, c.cold[i + u + v]! - c.cold[i - u - v]!);
    const side = Math.round(Math.atan2(y - my, x - mx) / Math.PI * 4 + 8) % 8, now = step(is), more = now - step(was);
    all += 1; counts[side]! += 1;
    if (more > RIM && now > SEEN) { own += 1; steps[side]! += 1; }
  }
  // The rim of a face is full of hair and collar: there it is nearly always "another edge", in a good stroke too.
  if (tool !== 'tint' && (tool !== 'lighten' || stroke.even) && !stroke.lightFrom && all > 20 && own / all > MUCH_RIM) {
    const worst = steps.map((v, i) => v / Math.max(4, counts[i]!)), at = worst.indexOf(Math.max(...worst));
    facts.push({ bad: 6 * own / all, say: `It left an edge of its own along ${Math.round(own / all * 100)}% of its rim, most at the ${SIDES[at]}.` });
  }
  // Something else: cells under the stroke of another stuff than most of it, on its rim.
  if (stroke.area && !stroke.lightFrom && !stroke.even && (tool === 'tint' || tool === 'darken')) {
    const inner = [middle(was.warm, core), middle(was.cold, core)] as const, light = middle(was.light, core), sides = new Float32Array(8);
    let other = 0;
    for (const i of core) if (Math.hypot(was.warm[i]! - inner[0], was.cold[i]! - inner[1]) > OTHER || (tool === 'tint' && Math.abs(was.light[i]! - light) > 1.6)) { other += 1; sides[Math.round(Math.atan2(Math.floor(i / w) - my, i % w - mx) / Math.PI * 4 + 8) % 8]! += 1; }
    if (other > 0.12 * core.length) facts.push({ bad: 4 * other / core.length, say: `${Math.round(other / core.length * 100)}% of what it changed looks like something else than the rest, most at the ${SIDES[sides.indexOf(Math.max(...sides))]}. Look whether it ran over an outline.` });
  }
  if (tool === 'lighten') {
    // Light that came back too strong: plain cloth or skin now stands near white.
    const top = (photo: HandPhoto, i: number) => { const p = (Math.floor(rect.y + (Math.floor(i / w) + 0.5) * ky) * photo.width + Math.floor(rect.x + (i % w + 0.5) * kx)) * 4; return Math.max(photo.data[p]!, photo.data[p + 1]!, photo.data[p + 2]!); };
    let place = 0, hot = 0;
    for (let i = 0; i < n; i += 1) if (share[i]! > 0.3) { place += 1; if (top(after, i) >= BURNT && top(before, i) < PLAIN) hot += 1; }
    const burnt = hot / place;
    if (burnt > MUCH_BURNT) facts.push({ bad: 12 * burnt, say: `${Math.round(burnt * 100)}% of the place is now burnt out. Lighten it less, or only where it is dark.` });
  }
  const glare = work.report.numbers.lighterAfter;
  if (tool === 'darken' && stroke.area && !stroke.even && !stroke.lightFrom && stroke.amount < 1.6 && glare !== undefined && glare > 0.8) facts.push({ bad: 3 * glare, say: `The place is still ${said(glare)} than what lies around it. Burned-in light takes "keep": "white" with "amount": 1.8.` });
  if (tool === 'heal' || tool === 'level' || stroke.even) {
    const now = middle(is.rough, core), usual = middle(was.rough, ring), then = middle(was.rough, core);
    if (usual > 0.012 && now < 0.45 * Math.min(usual, tool === 'heal' ? usual : then)) facts.push({ bad: 1.2, say: 'Its grain is smoother than around it.' });
  }
  return facts.sort((a, b) => b.bad - a.bad).slice(0, 3).map((one) => one.say);
}

/** Whatever was done, with these facts in its reports. */
export const withChecks = (before: HandPhoto, { works, photo }: { readonly works: readonly HandWork[]; readonly photo: HandPhoto }, strokes: readonly HandStroke[]): HandWork[] => works.map((work, i) => {
  const check = lookAgain(before, photo, strokes[i]!, work);
  return check.length ? { ...work, report: { ...work.report, check } } : work;
});
