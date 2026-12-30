/** The printed shadow or glow of a line of words: it goes with them, and nothing else does. */
import { patches } from './things';

/** All cells within `by` of a marked one, along the rows and then along the columns: as quick for large letters as for small ones. */
export function wider(marked: Uint8Array, width: number, height: number, by: number): Uint8Array {
  let now = marked;
  for (const isRow of [true, false]) {
    const next = new Uint8Array(now.length), stride = isRow ? 1 : width, long = isRow ? width : height, lines = isRow ? height : width;
    for (let line = 0; line < lines; line += 1) {
      const start = line * (isRow ? width : 1);
      let until = -1;
      for (let i = 0; i < Math.min(by, long); i += 1) if (now[start + i * stride]) until = i + by;
      for (let i = 0; i < long; i += 1) { if (i + by < long && now[start + (i + by) * stride]) until = i + by * 2; if (i <= until) next[start + i * stride] = 1; }
    }
    now = next;
  }
  return now;
}

/** A shadow lies no farther than this from its letters, of their height; and as much of what hangs together may lie farther out, of 1. What runs on is the ground itself, or the light on it. */
const REACH = 0.35, BEYOND = 0.1;
/** So many of the letters have it, and each as much of it, of its own ink. Less is grain, or a spot beside one of them. */
const MOST = 0.7, LEAST = 0.05;
/** A shadow is the letters once more, a little off: at some place near them so much of their shape lies in it. A stripe, a rule or a stain behind them has another shape. */
const SHAPE = 0.75, PLACES = 6, ASKED = 3000;
/** Where so much less of what lies around that place stands out, the shadow has a clear outline, and all in it goes, also what lies apart from its letter. */
const CLEAR = 0.45;
/** Its soft end, too weak to be told from the ground. */
const SOFT = 2;

interface Words {
  readonly w: number; readonly h: number; readonly high: number; readonly isInk: Uint8Array;
  /** What already goes: the ink and its rim. */
  readonly goes: Uint8Array;
  /** What stands out from the ground at all, and what of it is other print or another thing. */
  readonly isFaint: (p: number) => boolean; readonly isOther: Uint8Array;
  /** What may be a shadow, for weak ones get lost in the grain here and there. */
  readonly isHint: (p: number) => boolean;
}
/** The cells beside `goes` that are the shadow of these words; null where they have none. */
export function shadowOf({ goes, h, high, isFaint, isHint, isInk, isOther, w }: Words): Uint8Array | null {
  // From the words and from all other print at once, step by step: what the other print comes to first is its own rim and shadow.
  const { map, sizes } = patches(isInk, w, h, true), OTHER = -1, from = new Int32Array(w * h), far = new Int32Array(w * h), queue = new Int32Array(w * h);
  let tail = 0;
  for (let p = 0; p < from.length; p += 1) if (isInk[p] || isOther[p]) { from[p] = isInk[p] ? map[p]! : OTHER; queue[tail] = p; tail += 1; }
  for (let head = 0; head < tail; head += 1) {
    const p = queue[head]!, x = p % w, y = (p - x) / w;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const q = p + dy * w + dx;
      if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h || from[q] || !(goes[q] || isFaint(q))) continue;
      from[q] = from[p]!; far[q] = far[p]! + 1; queue[tail] = q; tail += 1;
    }
  }
  const reach = high * REACH, own = patches(Uint8Array.from(from, (one, p) => (one > 0 && !goes[p] ? 1 : 0)), w, h, true), beyond = new Int32Array(own.sizes.length);
  for (let p = 0; p < from.length; p += 1) if (own.map[p] && far[p]! > reach) beyond[own.map[p]!]! += 1;
  const isShadow = Uint8Array.from(own.map, (one, p) => (one && beyond[one]! <= own.sizes[one]! * BEYOND && far[p]! <= reach ? 1 : 0)), much = new Int32Array(sizes.length);
  for (let p = 0; p < from.length; p += 1) if (isShadow[p]) much[from[p]!]! += 1;
  // Dots and accents are too small to say anything.
  const letters = sizes.flatMap((size, n) => (n && size > high * high * 0.02 ? [n] : []));
  if (!letters.length || letters.filter((n) => much[n]! >= sizes[n]! * LEAST).length < letters.length * MOST) return null;
  const inks = [...isInk.keys()].filter((p) => isInk[p]), some = inks.filter((_, n) => n % Math.max(1, Math.ceil(inks.length / ASKED)) === 0);
  /** How much of the letters, set off by so much, lies in what stands out from the ground; -1 where they only cover themselves. */
  const shareAt = (dx: number, dy: number): number => {
    let out = 0, hit = 0;
    for (const p of some) { const x = p % w + dx, y = Math.floor(p / w) + dy, q = y * w + x; if (x >= 0 && y >= 0 && x < w && y < h && !goes[q] && !isOther[q]) { out += 1; hit += Number(isHint(q)); } }
    return out >= some.length * LEAST ? hit / out : -1;
  };
  let best = { dx: 0, dy: 0, share: -1 };
  const look = (dx: number, dy: number): void => { if (Math.max(Math.abs(dx), Math.abs(dy)) > reach) return; const share = shareAt(dx, dy); if (share > best.share) best = { dx, dy, share }; };
  for (let j = -PLACES; j <= PLACES; j += 1) for (let i = -PLACES; i <= PLACES; i += 1) look(Math.round(i * reach / PLACES), Math.round(j * reach / PLACES));
  for (let step = Math.ceil(reach / PLACES / 2); ; step = Math.ceil(step / 2)) { const { dx, dy } = best; for (let j = -1; j <= 1; j += 1) for (let i = -1; i <= 1; i += 1) look(dx + i * step, dy + j * step); if (step === 1) break; }
  if (best.share < SHAPE) return null;
  const cast = new Uint8Array(w * h);
  for (const p of inks) { const x = p % w + best.dx, y = Math.floor(p / w) + best.dy; if (x >= 0 && y >= 0 && x < w && y < h) cast[y * w + x] = 1; }
  const near = wider(cast, w, h, SOFT);
  let round = 0, faint = 0;
  wider(near, w, h, Math.max(SOFT, Math.round(high * 0.1))).forEach((is, p) => { if (is && !near[p] && !goes[p] && !isOther[p]) { round += 1; faint += Number(isHint(p)); } });
  if (faint < round * CLEAR) near.forEach((is, p) => { if (is && isHint(p) && !isOther[p]) isShadow[p] = 1; });
  const isTheirs = wider(isOther, w, h, SOFT);
  return wider(isShadow, w, h, SOFT).map((is, p) => (is && !goes[p] && (isShadow[p] || (from[p] !== OTHER && !isTheirs[p])) && !isOther[p] ? 1 : 0));
}
