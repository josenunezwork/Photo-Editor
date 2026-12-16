// What a photo check measures between two results for the same photo, and the verdict it gives. Nothing here reads a
// file or runs the product's code.
import { createHash } from 'node:crypto';

export const hash = (...parts) => { const h = createHash('sha256'); for (const p of parts) { h.update(p); h.update('\0'); } return h.digest('hex').slice(0, 16); };
/** Names one stored result: the checker that ran it, the product code it ran, the photo (file size and time, or scene) and the case. */
export const resultKey = (checkerKey, codeKey, photoKey, caseId) => hash(checkerKey, codeKey, photoKey, caseId);

const LIN = Float32Array.from({ length: 256 }, (_, c) => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
const srgb = v => 255 * (v <= .0031308 ? Math.max(0, v) * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - .055);
const round = (v, digits = 3) => Number(v.toFixed(digits));

/** The photo's backdrop colour: the median of its frame. */
function frameColour(d, w, h) {
  const side = [[], [], []], take = i => { for (let c = 0; c < 3; c++) side[c].push(d[i * 4 + c]); };
  for (let x = 0; x < w; x++) { take(x); take((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { take(y * w); take(y * w + w - 1); }
  return side.map(v => v.sort((a, b) => a - b)[v.length >> 1]);
}
/** Walks connected pixels of `on` (1s), calling `piece(pixels)` for each piece. Visited pixels become 2. */
function pieces(on, w, h, piece) {
  for (let s = 0; s < on.length; s++) if (on[s] === 1) {
    const got = [s]; on[s] = 2;
    for (let k = 0; k < got.length; k++) { const i = got[k], x = i % w;
      if (x > 0 && on[i - 1] === 1) { on[i - 1] = 2; got.push(i - 1); } if (x < w - 1 && on[i + 1] === 1) { on[i + 1] = 2; got.push(i + 1); }
      if (i >= w && on[i - w] === 1) { on[i - w] = 2; got.push(i - w); } if (i < w * (h - 1) && on[i + w] === 1) { on[i + w] = 2; got.push(i + w); } }
    piece(got);
  }
}
/** Sums over a (2r+1) square, from a running table. */
function boxSums(value, w, h) {
  const table = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += value(y * w + x); table[(y + 1) * (w + 1) + x + 1] = table[y * (w + 1) + x + 1] + row; } }
  return (x, y, r) => table[(y + r + 1) * (w + 1) + x + r + 1] - table[(y - r) * (w + 1) + x + r + 1] - table[(y + r + 1) * (w + 1) + x - r] + table[(y - r) * (w + 1) + x - r];
}
/** How many pixels of `on` sit in parts at least 5 px thick, and where the largest is. A shifted outline of a pixel or two counts for nothing. */
function solidPiece(on, w, h) {
  const sum = boxSums(i => on[i], w, h), core = new Uint8Array(on.length); let px = 0, best = 0, at = null;
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) if (sum(x, y, 2) === 25) core[y * w + x] = 1;
  pieces(core, w, h, got => { px += got.length; if (got.length > best) { const m = got[got.length >> 1]; best = got.length; at = [m % w, m / w | 0]; } });
  return { px, at };
}
/** Distance from colour `p` to the line between colours `a` and `b`. */
function offLine(p, a, b) {
  let dot = 0, long = 0; for (let c = 0; c < 3; c++) { dot += (p[c] - a[c]) * (b[c] - a[c]); long += (b[c] - a[c]) ** 2; }
  const t = long ? Math.max(0, Math.min(1, dot / long)) : 0; return Math.hypot(...[0, 1, 2].map(c => p[c] - a[c] - t * (b[c] - a[c]))) / 1.732;
}

/**
 * Measures base and branch on one photo. `src` is RGBA; a side's `out` is its picture laid back over the photo (RGB)
 * and `mask` how much of each pixel it calls product. With `truth` (generated scenes) loss, leftovers and edge colour
 * are judged against what is true; on a real photo the base stands in for the product, and only backdrop that reaches
 * the frame counts as backdrop.
 */
export function measure({ src, w, h, truth, background, base, branch }) {
  const n = w * h, frame = frameColour(src, w, h), far = new Uint8Array(n), isBackdrop = new Uint8Array(n);
  for (let i = 0; i < n; i++) far[i] = Math.max(Math.abs(src[i * 4] - frame[0]), Math.abs(src[i * 4 + 1] - frame[1]), Math.abs(src[i * 4 + 2] - frame[2]));
  if (truth) for (let i = 0; i < n; i++) isBackdrop[i] = truth.cover[i] === 0 ? 1 : 0;
  else { // reached from the frame through pixels of the backdrop's colour
    const on = Uint8Array.from(far, v => v <= 14 ? 1 : 0);
    pieces(on, w, h, got => { if (got.some(i => i % w === 0 || i % w === w - 1 || i < w || i >= n - w)) for (const i of got) isBackdrop[i] = 1; });
  }
  let product = 0; for (let i = 0; i < n; i++) if (truth ? truth.cover[i] > .99 : base.mask[i] >= 128) product++;
  const share = px => round(100 * px / Math.max(1, product));
  const distance = (out, i) => Math.max(Math.abs(out[i * 3] - src[i * 4]), Math.abs(out[i * 3 + 1] - src[i * 4 + 1]), Math.abs(out[i * 3 + 2] - src[i * 4 + 2]));

  const lost = new Uint8Array(n), unclear = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const cut = base.mask[i] - branch.mask[i] > 80, spoiled = base.mask[i] >= 250 && branch.mask[i] >= 250 && distance(branch.out, i) - distance(base.out, i) > 30;
    if (!cut && !spoiled) continue;
    if (truth ? truth.cover[i] > .99 : far[i] >= 24) lost[i] = 1; else if (!truth && !isBackdrop[i]) unclear[i] = 1;
  }
  // On a photo, a taken-out piece is most likely shadow the base had kept when it fades into the backdrop without an edge, or,
  // with no backdrop beside it to tell by, when it is smooth and the backdrop's own colour, only darker. A person looks at those.
  if (!truth) { const gap = (i, j) => Math.max(...[0, 1, 2].map(c => Math.abs(src[i * 4 + c] - src[j * 4 + c]))), median = v => v.sort((a, b) => a - b)[v.length >> 1], cast = i => Math.max(...[0, 1, 2].map(c => Math.abs(src[i * 4 + c] / Math.max(1, frame[c]) - src[i * 4 + 1] / Math.max(1, frame[1]))));
    pieces(Uint8Array.from(lost), w, h, got => { const border = [], within = [], tint = [];
      for (const i of got) { if (src[i * 4 + 1] < frame[1]) tint.push(cast(i)); else tint.push(1); for (const [dx, dy] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) { const X = i % w + dx, Y = (i / w | 0) + dy, j = Y * w + X; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; if (base.mask[j] <= 40) border.push(gap(i, j)); else if (lost[j]) within.push(gap(i, j)); } }
      if (border.length >= 20 ? median(border) < 20 : median(tint) < .06 && median(within) < 6) for (const i of got) { lost[i] = 0; unclear[i] = 1; } }); }
  const gone = solidPiece(lost, w, h), pale = solidPiece(unclear, w, h);

  // Old backdrop left: a backdrop pixel drawn more than a third of the way from the new colour to the old one.
  const leftover = side => { let px = 0; for (let i = 0; i < n; i++) { if (!isBackdrop[i]) continue; let dot = 0, long = 0, most = 0;
    for (let c = 0; c < 3; c++) { const now = truth ? srgb(LIN[background[c]] * truth.light[i]) : background[c], gap = src[i * 4 + c] - now; dot += (side.out[i * 3 + c] - now) * gap; long += gap * gap; most = Math.max(most, Math.abs(gap)); }
    if (most >= 60 && dot / long > .35) px++; } return share(px); };

  // Edge colour: how far an edge pixel is from its true mix, or, on a photo, from any mix of the product's colours just inside and the new colour.
  const STEP = 32, across = Math.ceil(w / STEP), tiles = new Float64Array(across * Math.ceil(h / STEP) * 2), count = new Float64Array(tiles.length / 2), total = [0, 0]; let edges = 0;
  const inside = (x, y) => { const got = []; for (const r of [2, 3, 6]) for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) { const X = x + dx, Y = y + dy, j = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && Math.min(base.mask[j], branch.mask[j]) >= 250) got.push([src[j * 4], src[j * 4 + 1], src[j * 4 + 2]]); } return got; };
  // How much light the photo's own shadow leaves just outside the product: a side may keep that shadow, darkest at the product, on the new colour.
  const light = i => LIN[src[i * 4 + 1]] / Math.max(.01, LIN[frame[1]]), outside = (i, x, y) => { let least = 1; for (const r of [3, 6]) for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) { const X = x + dx, Y = y + dy, j = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && Math.max(base.mask[j], branch.mask[j]) < 10) least = Math.min(least, light(j)); } return least; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; let a, b, near, shade = 1;
    if (truth) { const m = truth.cover[i]; if (m <= .03 || m >= .97) continue; a = []; b = []; for (let c = 0; c < 3; c++) { const f = truth.fg[i * 3 + c], g = (1 - m) * LIN[background[c]]; a.push(srgb(f + g)); b.push(srgb(f + g * truth.light[i])); } }
    else { const soft = v => v > 10 && v < 245; if (!soft(base.mask[i]) && !soft(branch.mask[i])) continue; near = inside(x, y); if (!near.length) continue; b = background; shade = outside(i, x, y); }
    const tile = (y / STEP | 0) * across + (x / STEP | 0); edges++; count[tile]++;
    [base, branch].forEach((side, k) => { const p = [side.out[i * 3], side.out[i * 3 + 1], side.out[i * 3 + 2]]; let e = truth ? offLine(p, a, b) : 255; if (!truth) for (const light of shade < .97 ? [1, (1 + shade) / 2, shade, shade * shade] : [1]) for (const colour of near) e = Math.min(e, offLine(p, colour, light === 1 ? b : b.map(v => srgb(LIN[v] * light)))); total[k] += e; tiles[tile * 2 + k] += e; }); }
  let patch = { rise: 0, at: null };
  for (let t = 0; t < count.length; t++) if (count[t] >= 24) { const rise = (tiles[t * 2 + 1] - tiles[t * 2]) / count[t]; if (rise > patch.rise) patch = { rise, at: [(t % across + .5) * STEP | 0, ((t / across | 0) + .5) * STEP | 0] }; }

  // Streaks: backdrop that is smooth in the photo and not in the result.
  // On a photo it keeps 2 px off the outline, which a moved or resized product redraws a little softer or sharper.
  const R = 4, reach = truth ? R : R + 2, full = (2 * R + 1) ** 2, clear = boxSums(i => truth ? isBackdrop[i] : Math.max(base.mask[i], branch.mask[i]) < 40 ? 1 : 0, w, h);
  const lum = (p, i, step) => .3 * p[i * step] + .59 * p[i * step + 1] + .11 * p[i * step + 2], calm = boxSums(i => lum(src, i, 4), w, h);
  const streaks = side => { const mean = boxSums(i => lum(side.out, i, 3), w, h); let px = 0, worst = 0, at = null; for (let y = reach; y < h - reach; y++) for (let x = reach; x < w - reach; x++) { if (clear(x, y, reach) !== (2 * reach + 1) ** 2) continue; const i = y * w + x;
    const rough = Math.abs(lum(side.out, i, 3) - mean(x, y, R) / full); if (rough <= 8 || Math.abs(lum(src, i, 4) - calm(x, y, R) / full) > 6) continue; px++; if (rough > worst) { worst = rough; at = [x, y]; } } return { pct: share(px), at }; };
  const streak = [base, branch].map(streaks);
  return { lost: { pct: share(gone.px), px: gone.px, at: gone.at }, unclear: { pct: share(pale.px), px: pale.px, at: pale.at }, left: [leftover(base), leftover(branch)],
    edge: total.map(v => round(v / Math.max(1, edges), 2)), patch: { rise: round(patch.rise, 2), at: patch.at }, streak: streak.map(s => s.pct), streakAt: streak[1].at };
}

/** How much of the product differs between the preview and what Keep makes, in solid pieces (RGB pictures of one size). */
export function keepGap(preview, kept, w, h, product) {
  const on = new Uint8Array(w * h); for (let i = 0; i < on.length; i++) for (let c = 0; c < 3; c++) if (Math.abs(preview[i * 3 + c] - kept[i * 3 + c]) > 40) on[i] = 1;
  return round(100 * solidPiece(on, w, h).px / Math.max(1, product));
}

/**
 * What Ask's fill may take: what its outline finds besides the mask, the settings its compiler writes, and what its
 * shader reads. The fill is drawn from the commit's own compiled settings, not from this list; the list only stops the
 * check when a fill takes something new. Add a name once photoBuild.mjs passes it on and its picture matches the app's.
 */
const KNOWN = { outline: ['floorShadow'], settings: ['color', 'opacity', 'subjectSafeMask', 'groundShadow', 'floorShadow', 'floorShadowPlace'],
  uniforms: ['uSource', 'uMask', 'uColor', 'uOpacity', 'uTransparent', 'uTexelSize', 'uSearchRadius', 'uGroundShadow', 'uHasFloorShadow', 'uFloorShadow', 'uFloorShadowX', 'uFloorShadowY', 'uGlOrigin', 'uDocSize'] };
export function unknownInputs(inputs) {
  const unknown = Object.entries(inputs).flatMap(([kind, names]) => names.filter(name => !KNOWN[kind].includes(name)).map(name => `${kind === 'outline' ? 'outline result' : kind.slice(0, -1)} "${name}"`));
  return unknown.length ? `Ask's fill takes ${unknown.join(', ')}, which this check does not know, so its picture could differ from the app's. Pass it on in photoBuild.mjs and add it to KNOWN in photoMeasure.mjs.` : null;
}

/** What a rise must pass before it counts. See the README for how each was set. */
export const MARGINS = { lostPct: .05, lostPx: 30, leftPct: .2, edge: 3, patch: 12, streakPct: .05, centre: .02, keepPct: .05 };

/** A rise counts past the margin plus a tenth of what was there: where the base is already far off, its own noise is larger too. */
const rise = (pair, margin) => pair && pair[1] - pair[0] > margin + .1 * pair[0];
/**
 * One verdict for one case. A side is { state: 'done' | 'held' | 'failed', why?, refusedAtKeep?, centre?, keepGap? };
 * `m` is `measure`'s answer, or null when a side has no picture to compare.
 */
export function judge(base, branch, m, margins = MARGINS) {
  const worse = [], look = [], better = [];
  if (branch.state === 'failed' && base.state !== 'failed') worse.push([100, `fails: ${branch.why}`]);
  if (branch.refusedAtKeep && !base.refusedAtKeep) worse.push([90, `refused first at Keep: ${branch.refusedAtKeep}`]);
  if (branch.state === 'done') {
    if (m) {
      if (m.lost.pct > margins.lostPct && m.lost.px >= margins.lostPx) worse.push([50 + m.lost.pct, `loses a part of the product (${m.lost.pct}%)`, m.lost.at]);
      if (m.unclear.pct > margins.lostPct && m.unclear.px >= margins.lostPx) look.push([m.unclear.pct, `takes out a patch that may be backdrop or shadow (${m.unclear.pct}%)`, m.unclear.at]);
      if (rise(m.left, margins.leftPct)) worse.push([30 + m.left[1] - m.left[0], `more old background left (${m.left[0]}% -> ${m.left[1]}%)`]);
      if (rise(m.edge, margins.edge)) worse.push([20 + m.edge[1] - m.edge[0], `edge colour further off (${m.edge[0]} -> ${m.edge[1]} levels)`, m.patch.at]);
      else if (m.patch.rise > margins.patch) worse.push([10 + m.patch.rise / 10, `edge colour further off in one place (+${m.patch.rise} levels)`, m.patch.at]);
      if (rise(m.streak, margins.streakPct)) worse.push([25 + m.streak[1], `streaks in the new background (${m.streak[0]}% -> ${m.streak[1]}%)`, m.streakAt]);
      if (rise([m.left[1], m.left[0]], margins.leftPct)) better.push('less old background left');
      if (rise([m.edge[1], m.edge[0]], margins.edge)) better.push('edge colour closer');
      if (rise([m.streak[1], m.streak[0]], margins.streakPct)) better.push('fewer streaks');
    }
    if (branch.centre > margins.centre && !(base.state === 'done' && branch.centre - base.centre < margins.centre / 2)) worse.push([40, `finishes ${round(100 * branch.centre, 1)}% off centre`]);
    if (base.state === 'done' && base.centre > margins.centre && branch.centre <= margins.centre) better.push('centred');
    if (base.state === 'done' && rise([branch.keepGap ?? 0, base.keepGap ?? 0], margins.keepPct)) better.push(`Keep closer to the preview (${base.keepGap}% -> ${branch.keepGap ?? 0}%)`);
    if (rise([base.keepGap ?? 0, branch.keepGap ?? 0], margins.keepPct)) worse.push([35, `Keep differs from the preview (${base.keepGap ?? 0}% -> ${branch.keepGap}%)`]);
  }
  if (worse.length) { worse.sort((a, b) => b[0] - a[0]); return { verdict: 'WORSE', score: worse[0][0], why: worse.map(v => v[1]).join('; ') + (better.length ? `; but ${better.join(', ')}` : ''), at: worse.find(v => v[2])?.[2] ?? null }; }
  if (base.state === 'done' && branch.state === 'held') return { verdict: 'HELD', score: 5, why: `held: ${branch.why}`, at: null };
  if (look.length) return { verdict: 'LOOK', score: 4, why: look[0][1], at: look[0][2] };
  if (base.state !== 'done' && branch.state === 'done') better.push(base.state === 'held' ? `now finishes (base held: ${base.why})` : 'now finishes');
  if (better.length) return { verdict: 'BETTER', score: 1, why: better.join('; '), at: null };
  return { verdict: 'SAME', score: 0, why: '', at: null };
}
