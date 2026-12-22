import type { CreativeAssignmentGraphV1, CreativeAssignmentBriefV1, CreativeAssignmentRegionV1, CreativeAssignmentOperationV1, CreativeAssignmentScopeV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { type LightBackgroundSample, type LightBackgroundReference, type LightBackgroundMask, type LightBackgroundProductDecisionV1, lightBackgroundSubjectMask, backdropPixelClass, BORDER_FRACTION, analyseLightBackground } from '@/lib/automation/agent/creativePartner/lightBackground';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from '@/lib/automation/agent/creativePartner/operationOrder';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

/** A mask that `whole` accepts still leaves out at most this share of the product. */
const PRODUCT_LEFT_OUT_LIMIT = 0.15;
/** One that `whole` does not accept leaves out next to nothing (a pale cap on a dark bottle is a twentieth)... */
const PRODUCT_LEFT_OUT_UNSURE_LIMIT = 0.02;
/** ...and ends where the photo has no edge along at most this share of its rim. */
const PRODUCT_OPEN_RIM_LIMIT = 0.05;
/** The rim is read this many pixels inside the mask and this many outside it, on blurred light. */
const OPEN_RIM_INSIDE = 4, OPEN_RIM_OUTSIDE = 5;
/** There is no edge when the two sides are within this many levels of each other... */
const OPEN_RIM_TONE = 3;
/** ...or the three pixels at the rim make less than this share of the change between them, as a ramp's do... */
const OPEN_RIM_EDGE_SHARE = 0.5;
/** ...and the outside is still more than this many levels off the backdrop. */
const OPEN_RIM_OFF_BACKDROP = 1.5;
/** Nor is there when, between these depths inside the mask, the face comes this many levels nearer to the backdrop... */
const OPEN_RIM_FADE_FROM = 14, OPEN_RIM_FADE_TO = 2, OPEN_RIM_FADE = 3;
/** ...and ends within this many levels of it. */
const OPEN_RIM_FADE_END = 8;

/**
 * Whether a look said with a crop or turn may keep to this mask. A mask that leaves out part of the product would draw
 * a hard seam inside it, which is worse than a tint on the white, so in doubt the look lies on the whole photo.
 */
export function lightBackgroundMaskHoldsProductV1(decision: Pick<LightBackgroundProductDecisionV1, 'leftOut' | 'whole' | 'openRim'>): boolean {
  return decision.whole ? decision.leftOut <= PRODUCT_LEFT_OUT_LIMIT
    : decision.leftOut <= PRODUCT_LEFT_OUT_UNSURE_LIMIT && decision.openRim <= PRODUCT_OPEN_RIM_LIMIT;
}

/** A pixel left out may be product when it and its neighbours together sit more than this many levels off the backdrop. */
const LEFT_OUT_TONE = 3;
/** Edge pixels this near the mask are the edge of what it holds. */
const LEFT_OUT_EDGE_REACH = 4;
/** A patch left out is product when edges part it from the white along at least this many times its smooth rim. */
const LEFT_OUT_WALLED = 0.5;

/** An outline gap narrower than twice this share of the short side is closed; wider openings are backdrop. */
const PRODUCT_GAP_DIVISOR = 150;
/** The least share of the change across eight pixels that an edge makes between two of them. */
const EDGE_CONCENTRATION = 0.2;
/** A face may meet the backdrop with no edge between them along at most this share of its rim. */
const FACE_OPEN_RIM = 0.03;
/** A part of the product left unchanged beside a face, at least this many outline gaps across inside, is a surface the
 * face would stop in the middle of. */
const FACE_SURFACE_GAPS = 8;
/** White a stored cutout takes beside the product is within this many levels of the backdrop on every channel. */
const CUTOUT_HALO_TONE = 6;
/** ...and no deeper inside the cutout's outline than this many sample pixels (or two outline gaps, when more). */
const CUTOUT_HALO_DEPTH = 8;
/** A patch enclosed by a face, in the backdrop's tone, joins the face up to this share of it; larger is a hole. */
const FACE_HIGHLIGHT_SHARE = 0.1;
/**
 * A face's middle tone differs from the backdrop by at least this many levels, and by four more than the backdrop's
 * own spread; fainter patches walled by drawn lines are backdrop as often as product, so they stay as the flood had them.
 */
const FACE_LEAST_TONE = 5;
/** Pixels left to the backdrop within the product that do not look like it, as a share of the product. */
const WHOLE_UNSURE_SHARE = 0.02;
/** How far, in levels, those pixels may sit on average from the backdrop beside the product on their rows. */
const WHOLE_OFFSET_LEVELS = 1.5;

function percentile(histogram: Uint32Array, total: number, share: number): number {
  const target = total * share;
  let seen = 0;
  for (let value = 0; value < histogram.length; value++) {
    seen += histogram[value]!;
    if (seen >= target) return value;
  }
  return histogram.length - 1;
}

/** The widest break in a product's outline that still holds it together, in sample pixels. */
function outlineGap(w: number, h: number): number {
  return Math.max(2, Math.min(12, Math.round(Math.min(w, h) / PRODUCT_GAP_DIVISOR)));
}

/**
 * The flood by tone with what a stored subject cutout adds, less the white it takes beside the product: pixels in the
 * backdrop's own tone that the flood leaves out, lie near the cutout's outline (within CUTOUT_HALO_DEPTH, or two
 * outline gaps when that is more) and reach the backdrop outside the cutout through such pixels alone. A cutout reaches
 * a pixel or two past the product, and sometimes over a strip of white beside it, and a look there stains the white
 * around the product. A white face walled in by the product is still added, and so is a highlight running into it.
 */
function withCutoutLessHalo(sample: LightBackgroundSample, reference: LightBackgroundReference, byTone: LightBackgroundMask, cached: LightBackgroundMask, gap: number): LightBackgroundMask {
  const { width: w, height: h } = byTone, n = w * h, data = sample.data;
  if (cached.width === 0 || cached.height === 0 || cached.alpha.length !== cached.width * cached.height) return byTone;
  const cut = new Uint8Array(n), white = new Uint8Array(n);
  const cw = cached.width, ch = cached.height;
  const [refR, refG, refB] = reference.rgb;
  for (let y = 0, p = 0; y < h; y++) {
    const row = Math.min(ch - 1, Math.floor((y + 0.5) * ch / h)) * cw;
    for (let x = 0; x < w; x++, p++) {
      cut[p] = cached.alpha[row + Math.min(cw - 1, Math.floor((x + 0.5) * cw / w))]!;
      const i = p * 4;
      white[p] = byTone.alpha[p]! < 128 && Math.abs(data[i]! - refR) <= CUTOUT_HALO_TONE && Math.abs(data[i + 1]! - refG) <= CUTOUT_HALO_TONE
        && Math.abs(data[i + 2]! - refB) <= CUTOUT_HALO_TONE ? 1 : 0;
    }
  }
  // Outside the cutout: what its gaps reach from the photo's edge, not a pinhole through it.
  const outside = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const reach = (q: number) => { if (!outside[q] && cut[q]! < 128) { outside[q] = 1; queue[tail++] = q; } };
  for (let x = 0; x < w; x++) { reach(x); reach((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { reach(y * w); reach(y * w + w - 1); }
  while (head < tail) {
    const p = queue[head++]!, x = p % w;
    if (x > 0) reach(p - 1);
    if (x + 1 < w) reach(p + 1);
    if (p >= w) reach(p - w);
    if (p + w < n) reach(p + w);
  }
  // From the white outside, through white alone, no deeper into the cutout than the limit.
  const limit = Math.max(CUTOUT_HALO_DEPTH, 2 * gap), inside = new Uint8Array(n);
  for (let p = 0; p < n; p++) inside[p] = outside[p] ? 0 : 1;
  const depth = chessboardDistance(inside, w, h, limit + 1);
  const halo = new Uint8Array(n);
  head = 0; tail = 0;
  for (let p = 0; p < n; p++) if (white[p] && outside[p]) { halo[p] = 1; queue[tail++] = p; }
  while (head < tail) {
    const p = queue[head++]!, x = p % w;
    const visit = (q: number) => { if (white[q] && !halo[q] && depth[q]! <= limit) { halo[q] = 1; queue[tail++] = q; } };
    if (x > 0) visit(p - 1);
    if (x + 1 < w) visit(p + 1);
    if (p >= w) visit(p - w);
    if (p + w < n) visit(p + w);
  }
  const alpha = byTone.alpha.slice();
  for (let p = 0; p < n; p++) if (!halo[p] && cut[p]! > alpha[p]!) alpha[p] = cut[p]!;
  return { width: w, height: h, alpha };
}

/** Chessboard distance to the nearest pixel outside `inside`, capped at `cap`; the photo's edge does not count. */
function chessboardDistance(inside: Uint8Array, w: number, h: number, cap: number): Uint8Array {
  const d = new Uint8Array(w * h);
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      if (!inside[p]) continue;
      let v = cap;
      if (x > 0) v = Math.min(v, d[p - 1]! + 1);
      if (y > 0) {
        v = Math.min(v, d[p - w]! + 1);
        if (x > 0) v = Math.min(v, d[p - w - 1]! + 1);
        if (x + 1 < w) v = Math.min(v, d[p - w + 1]! + 1);
      }
      d[p] = v;
    }
  }
  for (let y = h - 1, p = w * h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--, p--) {
      if (!d[p]) continue;
      let v = d[p]!;
      if (x + 1 < w) v = Math.min(v, d[p + 1]! + 1);
      if (y + 1 < h) {
        v = Math.min(v, d[p + w]! + 1);
        if (x + 1 < w) v = Math.min(v, d[p + w + 1]! + 1);
        if (x > 0) v = Math.min(v, d[p + w - 1]! + 1);
      }
      d[p] = v;
    }
  }
  return d;
}

/** Beside a strong edge the deep change outruns the shallow one; only a reading that agrees with both is an edge. */
function stepAcross(narrow: number, wide: number): number {
  const value = 2 * narrow - wide;
  return value > 0 === narrow > 0 && narrow > 0 === wide > 0 ? Math.abs(value) : 0;
}

/**
 * An edge changes most of its tone between two pixels even after the blur; a shadow spreads its change over many.
 * `sharp` is the change between the two pixels on their own row or column, so a slanted edge stays sharp, and
 * `spread` the change across eight, averaged along the edge.
 */
function concentrated(sharp: number, spread: number): boolean {
  return Math.abs(sharp) >= EDGE_CONCENTRATION * Math.abs(spread);
}

/** The stored subject mask read at one pixel of the sample. */
function cachedReader(cached: LightBackgroundMask | null, w: number, h: number): ((p: number) => number) | null {
  if (!cached || cached.width === 0 || cached.height === 0 || cached.alpha.length !== cached.width * cached.height) return null;
  const cw = cached.width, ch = cached.height, source = cached.alpha;
  return (p: number) => {
    const x = p % w, y = (p - x) / w;
    return source[Math.min(ch - 1, Math.floor((y + 0.5) * ch / h)) * cw + Math.min(cw - 1, Math.floor((x + 0.5) * cw / w))]!;
  };
}

/**
 * Within the product's extent (between its first and last pixel on the row and on the column), pixels left to the
 * backdrop look like it: few differ from its tone, and on average they sit within a level and a half of the backdrop
 * beside the product on the same rows.
 */
function productLooksWhole(alpha: Uint8Array, tone: Uint8Array, data: LightBackgroundSample['data'], w: number, h: number, unlike: number): boolean {
  const rowFirst = new Int32Array(h).fill(w), rowLast = new Int32Array(h).fill(-1);
  const colFirst = new Int32Array(w).fill(h), colLast = new Int32Array(w).fill(-1);
  let area = 0;
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      if (alpha[p]! < 128) continue;
      area++;
      if (x < rowFirst[y]!) rowFirst[y] = x;
      rowLast[y] = x;
      if (y < colFirst[x]!) colFirst[x] = y;
      colLast[x] = y;
    }
  }
  if (area === 0) return false;
  let unsure = 0, inside = 0, offset = 0;
  for (let y = 0, p = 0; y < h; y++) {
    let outsideSum = 0, outsideCount = 0, insideSum = 0, insideCount = 0;
    for (let x = 0; x < w; x++, p++) {
      if (alpha[p]! >= 128) continue;
      const level = (data[p * 4]! + data[p * 4 + 1]! + data[p * 4 + 2]!) / 3;
      if (x <= rowFirst[y]! || x >= rowLast[y]!) { outsideSum += level; outsideCount++; continue; }
      if (y <= colFirst[x]! || y >= colLast[x]!) continue;
      if (tone[p]! > unlike) unsure++;
      insideSum += level; insideCount++;
    }
    if (insideCount > 0 && outsideCount > 0) { offset += insideSum - insideCount * outsideSum / outsideCount; inside += insideCount; }
  }
  if (unsure > area * WHOLE_UNSURE_SHARE) return false;
  return !(inside > area * WHOLE_UNSURE_SHARE && Math.abs(offset / inside) > WHOLE_OFFSET_LEVELS);
}

/**
 * A shadow or a sweep fades into the backdrop; a white face the flood took for backdrop is walled by the product's
 * edges. A patch of backdrop that does not look like the backdrop, away from the photo's edge and at least `least`
 * pixels, meeting edges along more of its rim than smooth backdrop, means the product is not held whole.
 */
function walledBackdropPatch(backdrop: Uint8Array, free: Uint8Array, tone: Uint8Array, w: number, h: number, unlike: number, least: number): boolean {
  const n = w * h;
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (seen[start] || !backdrop[start] || tone[start]! <= unlike) continue;
    let head = 0, tail = 0, walled = 0, smooth = 0, size = 0, touchesEdge = false;
    queue[tail++] = start; seen[start] = 1;
    while (head < tail) {
      const p = queue[head++]!;
      size++;
      const x = p % w;
      if (x === 0 || x === w - 1 || p < w || p >= n - w) { touchesEdge = true; continue; }
      for (const q of [p - 1, p + 1, p - w, p + w]) {
        if (backdrop[q] && tone[q]! > unlike) {
          if (!seen[q]) { seen[q] = 1; queue[tail++] = q; }
        } else if (backdrop[q] && free[q]) smooth++;
        else walled++;
      }
    }
    if (!touchesEdge && size >= least && walled > smooth) return true;
  }
  return false;
}

/** `LightBackgroundProductDecisionV1.openRim` for `mask`: `light` is the blurred photo and `level` the backdrop's own. */
function shareOpenRim(mask: Uint8Array, light: Float32Array, w: number, h: number, level: number): number {
  let rim = 0, open = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const p = y * w + x;
    if (mask[p]! < 128 || mask[p - 1]! >= 128 && mask[p + 1]! >= 128 && mask[p - w]! >= 128 && mask[p + w]! >= 128) continue;
    rim++;
    // Outwards is away from the middle of what the mask holds nearby.
    let dx = 0, dy = 0;
    for (let yy = -OPEN_RIM_INSIDE; yy <= OPEN_RIM_INSIDE; yy++) for (let xx = -OPEN_RIM_INSIDE; xx <= OPEN_RIM_INSIDE; xx++) {
      const qx = x + xx, qy = y + yy;
      if (qx >= 0 && qy >= 0 && qx < w && qy < h && mask[qy * w + qx]! >= 128) { dx -= xx; dy -= yy; }
    }
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    const at = (reach: number) => {
      const qx = Math.round(x + dx / length * reach), qy = Math.round(y + dy / length * reach);
      return qx < 0 || qy < 0 || qx >= w || qy >= h ? -1 : qy * w + qx;
    };
    const inside = at(-OPEN_RIM_INSIDE), outside = at(OPEN_RIM_OUTSIDE);
    if (inside < 0 || outside < 0 || mask[outside]! >= 128) continue;
    const off = (p: number) => Math.abs(light[p]! - level);
    const change = Math.abs(light[inside]! - light[outside]!), just = at(-1), past = at(2);
    if (off(outside) > OPEN_RIM_OFF_BACKDROP && (change <= OPEN_RIM_TONE || Math.abs(light[just]! - light[past]!) < change * OPEN_RIM_EDGE_SHARE)) { open++; continue; }
    // A face may also near the backdrop's own white over several pixels before the mask ends, as a soft shadow the mask
    // holds does: nothing here tells the two apart, so both count.
    const deep = at(-OPEN_RIM_FADE_FROM), near = at(-OPEN_RIM_FADE_TO);
    if (deep >= 0 && mask[deep]! >= 128 && off(near) <= OPEN_RIM_FADE_END && off(deep) - off(near) > OPEN_RIM_FADE) open++;
  }
  return rim ? open / rim : 0;
}

/**
 * `LightBackgroundProductDecisionV1.leftOut` for `mask`. `unlike` marks the pixels that do not look like the backdrop,
 * `backdrop` what the photo's edge reaches without crossing an edge, and `free` the pixels that are no edge. A white face
 * that fades into the backdrop at one side is backdrop there, but edges part most of its rim from the white; a shadow or
 * a sweep ends in no edge except the product's own, which says nothing about it.
 */
function shareLeftOut(mask: Uint8Array, unlike: Uint8Array, w: number, h: number, backdrop: Uint8Array | null = null, free: Uint8Array | null = null): number {
  const n = w * h;
  const rowFirst = new Int32Array(h).fill(w), rowLast = new Int32Array(h).fill(-1);
  const colFirst = new Int32Array(w).fill(h), colLast = new Int32Array(w).fill(-1);
  const outside = new Uint8Array(n), left = new Uint8Array(n);
  let area = 0;
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
    if (mask[p]! < 128) { outside[p] = 1; left[p] = unlike[p]!; continue; }
    area++;
    rowFirst[y] = Math.min(rowFirst[y]!, x); rowLast[y] = x;
    colFirst[x] = Math.min(colFirst[x]!, y); colLast[x] = y;
  }
  if (area === 0) return Infinity;
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  // The white around the product: smooth backdrop the photo's edge reaches, not a speck of white in the grain of a face.
  const white = new Uint8Array(n);
  const reach = (q: number) => { if (!white[q] && outside[q] && !left[q] && backdrop?.[q] && free?.[q]) { white[q] = 1; queue[tail++] = q; } };
  for (let x = 0; x < w; x++) { reach(x); reach((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { reach(y * w); reach(y * w + w - 1); }
  while (head < tail) {
    const p = queue[head++]!, x = p % w;
    if (x > 0) reach(p - 1);
    if (x + 1 < w) reach(p + 1);
    if (p >= w) reach(p - w);
    if (p + w < n) reach(p + w);
  }
  const fromMask = chessboardDistance(outside, w, h, LEFT_OUT_EDGE_REACH + 1);
  const seen = new Uint8Array(n);
  let missed = 0;
  for (let start = 0; start < n; start++) {
    if (seen[start] || !left[start]) continue;
    // What no backdrop reaches is product by itself, and does not make product of a shadow that touches it.
    if (!backdrop?.[start]) { missed++; continue; }
    let inside = 0, walled = 0, smooth = 0;
    head = 0; tail = 0;
    queue[tail++] = start; seen[start] = 1;
    while (head < tail) {
      const p = queue[head++]!, x = p % w, y = (p - x) / w;
      if (x > rowFirst[y]! && x < rowLast[y]! && y > colFirst[x]! && y < colLast[x]!) inside++;
      for (const q of [x > 0 ? p - 1 : -1, x + 1 < w ? p + 1 : -1, p - w, p + w]) {
        if (q < 0 || q >= n) smooth++;
        else if (left[q] && backdrop[q]) { if (!seen[q]) { seen[q] = 1; queue[tail++] = q; } }
        else if (white[q]) smooth++;
        else if (!free?.[q] && fromMask[q]! > LEFT_OUT_EDGE_REACH) walled++;
      }
    }
    missed += walled > smooth * LEFT_OUT_WALLED ? tail : inside;
  }
  return missed / area;
}

/**
 * The one product mask for a look on a light backdrop, for a look asked alone and for one said with a crop or turn,
 * in the draft and at Keep. It is the flood by tone, with what a stored subject cutout adds less the white it takes
 * beside the product (`withCutoutLessHalo`), plus the faces of a white product the flood
 * took for backdrop, where they are certain: a face differs from the backdrop, is ended by edges all round, and
 * touches the product the flood found. Backdrop-toned white that reaches the backdrop, such as the gaps in lettering,
 * stays backdrop, and so does a hole through the product. A face that would stop in the middle of a surface is left out,
 * unless the stored cutout already holds that surface.
 */
export function lightBackgroundProductMaskV1(sample: LightBackgroundSample, reference: LightBackgroundReference, cached?: LightBackgroundMask | null): LightBackgroundProductDecisionV1 {
  // The same pixels, backdrop and stored subject mask always give the same answer; a preview asks again on each change.
  const key = `${sample.width},${sample.height}:${reference.rgb.join(',')}`;
  const stored = productDecisions.get(sample.data);
  const decision = stored && stored.key === key && stored.cached === (cached?.alpha ?? null) ? stored.decision : decideProductMask(sample, reference, cached ?? null);
  if (decision !== stored?.decision) productDecisions.set(sample.data, { key, cached: cached?.alpha ?? null, decision });
  return { ...decision, mask: { ...decision.mask, alpha: decision.mask.alpha.slice() } };
}

/** The decision's mask alone, for previews. */
export function lightBackgroundLookMaskV1(sample: LightBackgroundSample, reference: LightBackgroundReference, cached?: LightBackgroundMask | null): LightBackgroundMask {
  return lightBackgroundProductMaskV1(sample, reference, cached).mask;
}

const productDecisions = new WeakMap<object, { key: string; cached: Uint8Array | null; decision: LightBackgroundProductDecisionV1; }>();

function decideProductMask(sample: LightBackgroundSample, reference: LightBackgroundReference, cached: LightBackgroundMask | null): LightBackgroundProductDecisionV1 {
  const { width: w, height: h, data } = sample;
  const n = w * h;
  const byTone = lightBackgroundSubjectMask(sample, reference, null);
  const flood = cached ? withCutoutLessHalo(sample, reference, byTone, cached, outlineGap(w, h)) : byTone;
  if (w < 24 || h < 24 || data.length !== n * 4) return { mask: flood, added: false, leftOut: Infinity, whole: false, openRim: 1 };
  const refR = reference.rgb[0], refG = reference.rgb[1], refB = reference.rgb[2];

  // Tone: the largest channel distance from the backdrop.
  const tone = new Uint8Array(n), near = new Uint8Array(n);
  let light = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    tone[p] = Math.min(255, Math.round(Math.max(Math.abs(r - refR), Math.abs(g - refG), Math.abs(b - refB))));
    near[p] = backdropPixelClass(data, i, refR, refG, refB) === 0 ? 0 : 1;
    light[p] = (r + g + b) / 3;
  }
  // Only what the flood left to the backdrop can be added; with none of it there is nothing to find.
  let floodBackdrop = 0;
  for (let p = 0; p < n; p++) if (byTone.alpha[p]! < 128) floodBackdrop++;
  if (floodBackdrop === 0 || floodBackdrop === n && !cached) return { mask: flood, added: false, leftOut: floodBackdrop === 0 ? 0 : Infinity, whole: false, openRim: floodBackdrop === 0 ? 0 : 1 };

  // A three by three blur quiets the grain so that a faint edge outlasts it, in any direction.
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(n);
    const horizontal = pass % 2 === 0;
    for (let y = 0, p = 0; y < h; y++) {
      for (let x = 0; x < w; x++, p++) {
        const before = horizontal ? (x > 0 ? p - 1 : p) : (y > 0 ? p - w : p);
        const after = horizontal ? (x + 1 < w ? p + 1 : p) : (y + 1 < h ? p + w : p);
        out[p] = (light[before]! + light[p]! + light[after]!) / 3;
      }
    }
    light = out;
  }
  // Read off the blurred light so grain does not break a face up, and only where most of the pixels around are off the
  // backdrop, so a product's edge does not spread into the white beside it.
  const unlike = new Uint8Array(n), level = (refR + refG + refB) / 3;
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
    if (Math.abs(light[p]! - level) <= LEFT_OUT_TONE) continue;
    let off = 0, count = 0;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
      count++;
      if (tone[yy * w + xx]! > 1) off++;
    }
    unlike[p] = off * 2 > count ? 1 : 0;
  }
  const asFlood = (): LightBackgroundProductDecisionV1 => ({ mask: flood, added: false, leftOut: shareLeftOut(flood.alpha, unlike, w, h), whole: false, openRim: shareOpenRim(flood.alpha, light, w, h, level) });
  const sum = new Float64Array((w + 1) * (h + 1));
  for (let y = 0, p = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++, p++) {
      row += light[p]!;
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1]! + row;
    }
  }
  const mean = (x0: number, y0: number, x1: number, y1: number) => {
    const ax = Math.max(0, x0), ay = Math.max(0, y0), bx = Math.min(w - 1, x1) + 1, by = Math.min(h - 1, y1) + 1;
    if (bx <= ax || by <= ay) return 0;
    const s = sum[by * (w + 1) + bx]! - sum[ay * (w + 1) + bx]! - sum[by * (w + 1) + ax]! + sum[ay * (w + 1) + ax]!;
    return s / ((bx - ax) * (by - ay));
  };
  // Step: the change across a pixel boundary, four and eight pixels deep on each side, averaged five pixels along it.
  // A step reads the same at both depths, while a ramp or a curve of shading or a soft shadow reads exactly twice as
  // much at the deeper one, so twice the shallow change less the deep one keeps faint edges and drops shading.
  const across = new Float32Array(n), along = new Float32Array(n);
  const reach = 2, shallow = 4, deep = 8;
  // Away from the photo's edge every window lies inside it, so the sums are read without clamping.
  const stride = w + 1, rows = 2 * reach + 1;
  const box = (x0: number, y0: number, x1: number, y1: number) => sum[(y1 + 1) * stride + x1 + 1]! - sum[y0 * stride + x1 + 1]! - sum[(y1 + 1) * stride + x0]! + sum[y0 * stride + x0]!;
  for (let y = deep; y + deep < h; y++) {
    for (let x = deep, p = y * w + deep; x + deep < w; x++, p++) {
      const sharpAcross = light[p + 1]! - light[p]!;
      const spreadAcross = (box(x + shallow, y - reach, x + shallow, y + reach) - box(x + 1 - shallow, y - reach, x + 1 - shallow, y + reach)) / rows;
      if (concentrated(sharpAcross, spreadAcross)) {
        const narrow = (box(x + 1, y - reach, x + shallow, y + reach) - box(x + 1 - shallow, y - reach, x, y + reach)) / (shallow * rows);
        const wide = (box(x + 1, y - reach, x + deep, y + reach) - box(x + 1 - deep, y - reach, x, y + reach)) / (deep * rows);
        across[p] = stepAcross(narrow, wide);
      }
      const sharpAlong = light[p + w]! - light[p]!;
      const spreadAlong = (box(x - reach, y + shallow, x + reach, y + shallow) - box(x - reach, y + 1 - shallow, x + reach, y + 1 - shallow)) / rows;
      if (concentrated(sharpAlong, spreadAlong)) {
        const narrow = (box(x - reach, y + 1, x + reach, y + shallow) - box(x - reach, y + 1 - shallow, x + reach, y)) / (shallow * rows);
        const wide = (box(x - reach, y + 1, x + reach, y + deep) - box(x - reach, y + 1 - deep, x + reach, y)) / (deep * rows);
        along[p] = stepAcross(narrow, wide);
      }
    }
  }
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      if (x >= deep && x + deep < w && y >= deep && y + deep < h) continue;
      if (x + 1 < w) {
        const narrow = mean(x + 1, y - reach, x + shallow, y + reach) - mean(x + 1 - shallow, y - reach, x, y + reach);
        const wide = mean(x + 1, y - reach, x + deep, y + reach) - mean(x + 1 - deep, y - reach, x, y + reach);
        const sharp = light[p + 1]! - light[p]!;
        const spread = mean(x + shallow, y - reach, x + shallow, y + reach) - mean(x + 1 - shallow, y - reach, x + 1 - shallow, y + reach);
        across[p] = concentrated(sharp, spread) ? stepAcross(narrow, wide) : 0;
      }
      if (y + 1 < h) {
        const narrow = mean(x - reach, y + 1, x + reach, y + shallow) - mean(x - reach, y + 1 - shallow, x + reach, y);
        const wide = mean(x - reach, y + 1, x + reach, y + deep) - mean(x - reach, y + 1 - deep, x + reach, y);
        const sharp = light[p + w]! - light[p]!;
        const spread = mean(x - reach, y + shallow, x + reach, y + shallow) - mean(x - reach, y + 1 - shallow, x + reach, y + 1 - shallow);
        along[p] = concentrated(sharp, spread) ? stepAcross(narrow, wide) : 0;
      }
    }
  }
  // Only the strongest boundary across each edge counts, so the edge is as thin as the photo drew it.
  const step = new Float32Array(n);
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      const a = across[p]!;
      if (a > 0 && (x === 0 || a >= across[p - 1]!) && (x + 2 >= w || a >= across[p + 1]!)) {
        if (a > step[p]!) step[p] = a;
        if (a > step[p + 1]!) step[p + 1] = a;
      }
      const b = along[p]!;
      if (b > 0 && (y === 0 || b >= along[p - w]!) && (y + 2 >= h || b >= along[p + w]!)) {
        if (b > step[p]!) step[p] = b;
        if (b > step[p + w]!) step[p + w] = b;
      }
    }
  }

  // The backdrop's own steps and tone, read where the tone flood found backdrop in the border bands.
  const leftEnd = Math.ceil(w * BORDER_FRACTION), rightStart = Math.floor(w * (1 - BORDER_FRACTION));
  const topEnd = Math.ceil(h * BORDER_FRACTION), bottomStart = Math.floor(h * (1 - BORDER_FRACTION));
  const stepHistogram = new Uint32Array(256), toneHistogram = new Uint32Array(256);
  let border = 0;
  for (let y = 0, p = 0; y < h; y++) {
    const band = y < topEnd || y >= bottomStart;
    for (let x = 0; x < w; x++, p++) {
      if (!band && x >= leftEnd && x < rightStart) continue;
      if (byTone.alpha[p] !== 0) continue;
      stepHistogram[Math.min(255, Math.round(step[p]! * 4))]!++;
      toneHistogram[tone[p]!]!++;
      border++;
    }
  }
  if (border === 0) return asFlood();
  // Read at the 80th percentile so a product cut by the photo's edge does not count as backdrop.
  const stepLimit = Math.max(2, percentile(stepHistogram, border, 0.8) / 4 * 2 + 1);
  const sameTone = Math.max(1, Math.ceil(percentile(toneHistogram, border, 0.8) * 1.5));

  // A faint stretch of edge counts where it continues one that clears the limit, so noise does not break the outline.
  const free = new Uint8Array(n);
  const edgeQueue = new Int32Array(n);
  let edgeTail = 0;
  for (let p = 0; p < n; p++) {
    free[p] = near[p] ? 1 : 0;
    if (free[p] && step[p]! >= stepLimit) { free[p] = 0; edgeQueue[edgeTail++] = p; }
  }
  const faint = stepLimit * 0.55;
  for (let edgeHead = 0; edgeHead < edgeTail; edgeHead++) {
    const p = edgeQueue[edgeHead]!;
    const x = p % w, y = (p - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= w) continue;
        const q = yy * w + xx;
        if (free[q] && step[q]! >= faint) { free[q] = 0; edgeQueue[edgeTail++] = q; }
      }
    }
  }
  const gap = outlineGap(w, h);
  const room = chessboardDistance(free, w, h, 3 * gap);

  // The backdrop's core: wide enough to pass no outline gap, reached from border pixels in the backdrop's tone.
  const core = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seed = (p: number) => { if (!core[p] && room[p]! >= gap && tone[p]! <= sameTone + 4) { core[p] = 1; queue[tail++] = p; } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { seed(y * w); seed(y * w + w - 1); }
  if (tail === 0) return asFlood();
  while (head < tail) {
    const p = queue[head++]!;
    const x = p % w;
    const visit = (q: number) => { if (!core[q] && room[q]! >= gap) { core[q] = 1; queue[tail++] = q; } };
    if (x > 0) visit(p - 1);
    if (x + 1 < w) visit(p + 1);
    if (p >= w) visit(p - w);
    if (p + w < n) visit(p + w);
  }
  // Square brushes the core's width fill the backdrop up to the product without reaching through a gap; from there
  // the backdrop also takes every pixel in its own tone it reaches, however narrow the way, so the white between
  // letters and along an outline stays backdrop.
  const notCore = new Uint8Array(n);
  for (let p = 0; p < n; p++) notCore[p] = core[p] ? 0 : 1;
  const fromCore = chessboardDistance(notCore, w, h, gap);
  const backdrop = new Uint8Array(n);
  head = 0; tail = 0;
  for (let p = 0; p < n; p++) if (fromCore[p]! < gap && byTone.alpha[p]! < 128) { backdrop[p] = 1; queue[tail++] = p; }
  const sameAsBackdrop = sameTone + 1;
  while (head < tail) {
    const p = queue[head++]!;
    const x = p % w, y = (p - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= w) continue;
        const q = yy * w + xx;
        if (!backdrop[q] && byTone.alpha[q]! < 128 && tone[q]! <= sameAsBackdrop) { backdrop[q] = 1; queue[tail++] = q; }
      }
    }
  }

  // A face: what the flood left to the backdrop and the backdrop here does not reach, away from edges, unlike the
  // backdrop in tone.
  const face = new Uint8Array(n);
  // A face also takes the pixels the flood holds in part, so a certain face ends up held evenly, not mottled.
  for (let p = 0; p < n; p++) face[p] = byTone.alpha[p]! < 255 && !backdrop[p] && free[p] && tone[p]! > sameAsBackdrop ? 1 : 0;
  const faceDepth = chessboardDistance(face, w, h, gap);
  const readCached = cachedReader(cached, w, h);

  // Each product as this backdrop leaves it: what the backdrop here does not reach, eight-connected. A product's faces
  // are added only when the flood holds some of that product and every face of it is certain.
  const blob = new Int32Array(n).fill(-1);
  const blobHasFlood: boolean[] = [], blobUnsure: boolean[] = [];
  const queue8 = (start: number, take: (q: number) => boolean, each: (p: number) => void) => {
    head = 0; tail = 0;
    queue[tail++] = start;
    while (head < tail) {
      const p = queue[head++]!;
      each(p);
      const x = p % w, y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (take(q)) queue[tail++] = q;
        }
      }
    }
  };
  for (let start = 0; start < n; start++) {
    if (backdrop[start] || blob[start] !== -1) continue;
    const id = blobHasFlood.length;
    let hasFlood = false;
    blob[start] = id;
    queue8(start, q => {
      if (backdrop[q] || blob[q] !== -1) return false;
      blob[q] = id;
      return true;
    }, p => { if (byTone.alpha[p] === 255) hasFlood = true; });
    blobHasFlood.push(hasFlood);
    blobUnsure.push(false);
  }

  const label = new Int32Array(n).fill(-1);
  const closed: boolean[] = [], faceBlob: number[] = [];
  const least = 4 * gap * gap;
  const members = new Int32Array(n);
  const faceTone = Math.max(FACE_LEAST_TONE, sameTone + 4);
  const tones = new Uint32Array(256);
  const openAt = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (!face[start] || label[start] !== -1) continue;
    const id = closed.length;
    let count = 0, deepest = 0, open = 0, rim = 0, cachedSum = 0, left = 0;
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    tones.fill(0);
    label[start] = id;
    queue8(start, q => {
      if (face[q]) {
        if (label[q] !== -1) return false;
        label[q] = id;
        return true;
      }
      return false;
    }, p => {
      members[count++] = p;
      tones[tone[p]!]!++;
      if (byTone.alpha[p] === 0) left++;
      if (faceDepth[p]! > deepest) deepest = faceDepth[p]!;
      if (readCached) cachedSum += readCached(p);
      const px = p % w, py = (p - px) / w;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
      for (const q of [p - 1, p + 1, p - w, p + w]) {
        if (q < 0 || q >= n || Math.abs((q % w) - px) > 1 || face[q]) continue;
        rim++;
        // Beside the backdrop with no edge between them, where the face ends is a guess.
        if (backdrop[q] && free[q]) openAt[open++] = p;
      }
    });
    let inside = 0;
    for (let k = 0; k < open; k++) {
      const px = openAt[k]! % w, py = (openAt[k]! - px) / w;
      if (px > x0 + gap && px < x1 - gap && py > y0 + gap && py < y1 - gap) inside++;
    }
    const isFace = count >= least && deepest >= gap && percentile(tones, count, 0.5) >= faceTone;
    // Open along a little of its outer rim at most, and never inside itself.
    const ok = isFace && open <= rim * FACE_OPEN_RIM && inside <= 4 * gap && (!readCached || cachedSum >= 128 * count);
    // A face the flood left mostly out, not certain, leaves that product unsure; one it already holds in part, such as
    // a soft shadow, stays as the flood had it.
    if (isFace && !ok && left * 2 >= count) blobUnsure[blob[start]!] = true;
    closed.push(ok);
    faceBlob.push(blob[start]!);
  }
  const trusted = closed.map((ok, id) => ok && blobHasFlood[faceBlob[id]!]! && !blobUnsure[faceBlob[id]!]);

  // Whole: no face left unsure, no walled patch unlike the backdrop, and either almost nothing within the product
  // left out, or what is left looks like the backdrop.
  const looksWhole = (mask: Uint8Array) => {
    if (blobUnsure.some(Boolean)) return false;
    const left = new Uint8Array(n);
    let area = 0, missed = 0;
    for (let p = 0; p < n; p++) {
      left[p] = backdrop[p] && mask[p]! < 128 ? 1 : 0;
      if (mask[p]! >= 128) area++;
      else if (!backdrop[p] && free[p]) missed++;
    }
    if (walledBackdropPatch(left, free, tone, w, h, sameTone + 3, least)) return false;
    return missed <= area * WHOLE_UNSURE_SHARE || productLooksWhole(mask, tone, data, w, h, sameTone + 3);
  };

  // The trusted faces, with what they enclose when it is small beside them (a highlight, a seam). A patch that runs
  // into a face with no edge between them but cannot join it, such as glare that reaches the backdrop, leaves where
  // the face ends unknown, and that product keeps the flood's mask.
  const added = new Uint8Array(n);
  const seen = new Uint8Array(n);
  const enclosed = new Uint8Array(n);
  /**
   * Whether a patch beside a trusted face continues it: near where they meet, the patch's tone is the face's to within
   * the patch's own spread, as grain or flutes running on past where the face stops. A different surface, such as a
   * side panel in shade, differs by more than its own spread.
   */
  const isTrustedFace = (p: number) => face[p] === 1 && trusted[label[p]!] === true;
  const sameSurface = (members: Int32Array, count: number, depth: Uint8Array): boolean => {
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let k = 0; k < count; k++) {
      const p = members[k]!;
      if (!((p % w > 0 && isTrustedFace(p - 1)) || (p % w + 1 < w && isTrustedFace(p + 1)) || (p >= w && isTrustedFace(p - w)) || (p + w < n && isTrustedFace(p + w)))) continue;
      const x = p % w, y = (p - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (x1 < 0) return false;
    const reach = 2 * gap;
    x0 = Math.max(0, x0 - reach); x1 = Math.min(w - 1, x1 + reach); y0 = Math.max(0, y0 - reach); y1 = Math.min(h - 1, y1 + reach);
    // The patch is read where it is two pixels deep or more, not along a thin rim it may also have around the face.
    let patchSum = 0, patchSquares = 0, patchCount = 0, faceSum = 0, faceCount = 0;
    for (let k = 0; k < count; k++) {
      const p = members[k]!, x = p % w, y = (p - x) / w;
      if (x < x0 || x > x1 || y < y0 || y > y1 || depth[p]! < 2) continue;
      patchSum += tone[p]!; patchSquares += tone[p]! * tone[p]!; patchCount++;
    }
    for (let y = y0; y <= y1; y++) for (let x = x0, p = y * w + x0; x <= x1; x++, p++) if (isTrustedFace(p)) { faceSum += tone[p]!; faceCount++; }
    if (!patchCount || !faceCount) return false;
    const mean = patchSum / patchCount, spread = Math.sqrt(Math.max(0, patchSquares / patchCount - mean * mean));
    return Math.abs(faceSum / faceCount - mean) <= Math.max(1, spread);
  };
  const measured = (mask: Uint8Array) => ({
    leftOut: shareLeftOut(mask, unlike, w, h, backdrop, free), whole: floodBackdrop < n && looksWhole(mask), openRim: shareOpenRim(mask, light, w, h, level),
  });
  for (; ;) {
    if (!trusted.some(Boolean)) return { mask: flood, added: false, ...measured(flood.alpha) };
    added.fill(0);
    seen.fill(0);
    let addedArea = 0;
    for (let p = 0; p < n; p++) if (face[p] && trusted[label[p]!]) { added[p] = 255; addedArea++; }
    for (let p = 0; p < n; p++) enclosed[p] = byTone.alpha[p]! < 255 && !backdrop[p] && !(face[p] && trusted[label[p]!]) ? 1 : 0;
    const enclosedDepth = chessboardDistance(enclosed, w, h, 2 * gap + 1);
    let doubted = false;
    for (let start = 0; start < n; start++) {
      if (seen[start] || !enclosed[start]) continue;
      let count = 0, inner = 0, same = 0, deepest = 0, touching = 0, soft = 0, reachesBackdrop = false;
      head = 0; tail = 0;
      queue[tail++] = start; seen[start] = 1;
      while (head < tail) {
        const p = queue[head++]!;
        members[count++] = p;
        // Its inner part, clear of the edge pixels around it, tells a hole from a highlight.
        if (enclosedDepth[p]! >= 3) { inner++; if (tone[p]! <= sameAsBackdrop) same++; }
        if (enclosedDepth[p]! > deepest) deepest = enclosedDepth[p]!;
        const x = p % w;
        const visit = (q: number) => {
          if (backdrop[q]) { reachesBackdrop = true; return; }
          if (face[q] && trusted[label[q]!]) { touching++; if (free[p]) soft++; return; }
          if (byTone.alpha[q] === 255 || seen[q]) return;
          seen[q] = 1; queue[tail++] = q;
        };
        if (x > 0) visit(p - 1);
        if (x + 1 < w) visit(p + 1);
        if (p >= w) visit(p - w);
        if (p + w < n) visit(p + w);
      }
      if (touching === 0) continue;
      // A wide patch in the backdrop's own tone ringed by edges is a hole through the product, such as a handle's, and
      // stays as the flood had it; one that runs into the face with no edge is glare on the face.
      if (deepest > 2 * gap && same >= inner * 0.9 && soft < touching * 0.5) continue;
      if (!reachesBackdrop && count <= addedArea * FACE_HIGHLIGHT_SHARE) {
        for (let k = 0; k < count; k++) added[members[k]!] = 255;
        continue;
      }
      // What is left beside the face, met with no edge, or wide enough to be a surface of its own and of the face's own
      // tone where they meet, means the face ends in the middle of a surface: the product keeps the flood's mask. A
      // surface the flood already holds, by a stored cutout, leaves no such end.
      let held = 0;
      for (let k = 0; k < count; k++) if (flood.alpha[members[k]!]! >= 128) held++;
      if (soft >= 4 * gap || (deepest > gap && inner >= (FACE_SURFACE_GAPS * gap) ** 2 && held * 2 < count && sameSurface(members, count, enclosedDepth))) {
        blobUnsure[blob[members[0]!]!] = true; doubted = true;
      }
    }
    if (!doubted) break;
    for (let id = 0; id < trusted.length; id++) if (trusted[id] && blobUnsure[faceBlob[id]!]) trusted[id] = false;
  }

  // Their rim of edge pixels fades between the backdrop and the face.
  const outsideAdded = new Uint8Array(n);
  for (let p = 0; p < n; p++) outsideAdded[p] = added[p] ? 0 : 1;
  const fromAdded = chessboardDistance(outsideAdded, w, h, 3);
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      if (added[p] || fromAdded[p]! > 2 || byTone.alpha[p] === 255 || (free[p] && (backdrop[p] || tone[p]! <= sameAsBackdrop))) continue;
      // The backdrop (or a hole) and the face beside the pixel, each averaged over seven by seven pixels.
      const back = [0, 0, 0], inner = [0, 0, 0];
      let backCount = 0, innerCount = 0;
      for (let yy = Math.max(0, y - 3); yy <= Math.min(h - 1, y + 3); yy++) {
        for (let xx = Math.max(0, x - 3); xx <= Math.min(w - 1, x + 3); xx++) {
          const q = yy * w + xx;
          const into = added[q] ? (face[q] ? inner : null)
            : free[q] && byTone.alpha[q]! < 128 && (backdrop[q] || tone[q]! <= sameAsBackdrop) ? back : null;
          if (!into) continue;
          for (let c = 0; c < 3; c++) into[c]! += data[q * 4 + c]!;
          if (into === back) backCount++; else innerCount++;
        }
      }
      if (!innerCount) continue;
      const i = p * 4;
      let t = 1;
      if (backCount) {
        let far = 0, apart = 0;
        for (let c = 0; c < 3; c++) {
          const b = back[c]! / backCount;
          far = Math.max(far, Math.abs(data[i + c]! - b));
          apart = Math.max(apart, Math.abs(inner[c]! / innerCount - b));
        }
        t = apart > sameAsBackdrop ? Math.max(0, Math.min(1, (far / apart - 0.2) / 0.6)) : 0;
      }
      added[p] = Math.round(255 * t * t * (3 - 2 * t));
    }
  }
  const alpha = flood.alpha.slice();
  for (let p = 0; p < n; p++) if (added[p]! > alpha[p]!) alpha[p] = added[p]!;
  return { mask: { width: w, height: h, alpha }, added: true, ...measured(alpha) };
}

/** A loose lettering stroke can cover the same flat studio tone as the border. Protect the glyphs and their tinted edges. */
export function excludeFlatBackdropFromLettering(sample: LightBackgroundSample, lettering: Uint8Array): Uint8Array {
  if (lettering.length !== sample.width * sample.height) return lettering;
  const reference = analyseLightBackground(sample);
  if (!reference) return lettering;
  const foreground = lightBackgroundSubjectMask(sample, reference).alpha;
  const [red, green, blue] = reference.rgb;
  const { data } = sample;
  const len = lettering.length;
  const refined = new Uint8Array(len);
  let hasCoverage = false;
  for (let index = 0; index < len; index++) {
    const coverage = lettering[index]!;
    if (!coverage) continue;
    if (foreground[index] !== 0) {
      refined[index] = coverage;
      hasCoverage = true;
      continue;
    }
    const offset = index * 4;
    const dr = data[offset]! - red;
    const dg = data[offset + 1]! - green;
    const db = data[offset + 2]! - blue;
    if (dr <= 2 && dr >= -2 && dg <= 2 && dg >= -2 && db <= 2 && db >= -2) continue;
    refined[index] = coverage;
    hasCoverage = true;
  }
  return hasCoverage ? refined : lettering;
}

/** A private mask is expanded once for native resource admission; no inference is started. */
export function expandLightBackgroundMask(mask: LightBackgroundMask, width: number, height: number, selection?: Readonly<{ width: number; height: number; data: Float32Array; }> | null): Uint8Array {
  if (!selection && mask.width === width && mask.height === height) return mask.alpha.slice();
  const out = new Uint8Array(width * height);
  if (width === 0 || height === 0) return out;
  const mw = mask.width, mh = mask.height, src = mask.alpha;
  const x0Arr = new Int32Array(width);
  const x1Arr = new Int32Array(width);
  const fxArr = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    const sx = Math.max(0, Math.min(mw - 1, (x + 0.5) * mw / width - 0.5));
    const x0 = Math.floor(sx);
    x0Arr[x] = x0;
    x1Arr[x] = Math.min(mw - 1, x0 + 1);
    fxArr[x] = sx - x0;
  }
  if (!selection) {
    for (let y = 0; y < height; y++) {
      const sy = Math.max(0, Math.min(mh - 1, (y + 0.5) * mh / height - 0.5));
      const y0 = Math.floor(sy), y1 = Math.min(mh - 1, y0 + 1), fy = sy - y0;
      const oneMinusFy = 1 - fy;
      const row0 = y0 * mw, row1 = y1 * mw, outRow = y * width;
      for (let x = 0; x < width; x++) {
        const x0 = x0Arr[x]!, x1 = x1Arr[x]!, fx = fxArr[x]!, oneMinusFx = 1 - fx;
        const top = src[row0 + x0]! * oneMinusFx + src[row0 + x1]! * fx;
        const bottom = src[row1 + x0]! * oneMinusFx + src[row1 + x1]! * fx;
        out[outRow + x] = Math.round(top * oneMinusFy + bottom * fy);
      }
    }
  } else {
    const sw = selection.width, sh = selection.height, selData = selection.data;
    const selXArr = new Int32Array(width);
    for (let x = 0; x < width; x++) selXArr[x] = Math.min(sw - 1, Math.floor((x + 0.5) * sw / width));
    for (let y = 0; y < height; y++) {
      const sy = Math.max(0, Math.min(mh - 1, (y + 0.5) * mh / height - 0.5));
      const y0 = Math.floor(sy), y1 = Math.min(mh - 1, y0 + 1), fy = sy - y0;
      const oneMinusFy = 1 - fy;
      const row0 = y0 * mw, row1 = y1 * mw, outRow = y * width;
      const selRow = Math.min(sh - 1, Math.floor((y + 0.5) * sh / height)) * sw;
      for (let x = 0; x < width; x++) {
        const x0 = x0Arr[x]!, x1 = x1Arr[x]!, fx = fxArr[x]!, oneMinusFx = 1 - fx;
        const top = src[row0 + x0]! * oneMinusFx + src[row0 + x1]! * fx;
        const bottom = src[row1 + x0]! * oneMinusFx + src[row1 + x1]! * fx;
        const coverage = selData[selRow + selXArr[x]!]!;
        out[outRow + x] = Math.round((top * oneMinusFy + bottom * fy) * coverage);
      }
    }
  }
  return out;
}

export function lookRequestsMood(text: string): boolean {
  return !/\b(?:clean|catalogue|catalog|pure white|keep (?:the )?background white)\b/iu.test(text)
    && /\b(?:cinematic|moody|moodier|noir|dramatic|vintage|film|golden hour|night look|vignette|darken the (?:edges|corners))\b/iu.test(text);
}

export function readWholeFrameLook(text: string): Readonly<{ text: string; includingBackground: boolean; }> {
  const includingBackground = /\b(?:including (?:the )?background|(?:on|across) the (?:whole|entire) (?:photo|frame))\b/iu.test(text);
  if (!includingBackground) return { includingBackground: false, text };
  const stripped = text.replace(/[,;]?\s*\b(?:including (?:the )?background|(?:on|across) the (?:whole|entire) (?:photo|frame))\b/giu, '').trim();
  return { includingBackground: true, text: stripConversationalEdgesV1(stripped).length > 0 ? stripped : '' };
}

const WHOLE_PHOTO_ONLY_KINDS = new Set(['crop', 'straighten', 'denoise', 'frame-subject', 'floor-shadow']);

/**
 * Scope changes retain operation identity and values so steering never compounds the look. `wholePhoto` names looks
 * already kept across the whole photo, which changing their strength must not narrow to the product.
 */
export function scopeLightBackgroundLook<T extends { graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1; }>(input: T, region: CreativeAssignmentRegionV1, protect: boolean, forceProtection = false,
  wholePhoto: readonly CreativeAssignmentOperationV1[] = []): T {
  if (protect && !forceProtection && input.brief.clauses.some(clause => lookRequestsMood(clause.wording))) return input;
  const scope = (value: CreativeAssignmentScopeV1, kind?: string): CreativeAssignmentScopeV1 => protect
    ? value.kind === 'whole-photo' && (!kind || !WHOLE_PHOTO_ONLY_KINDS.has(kind)) ? { kind: 'region', regionId: region.regionId } : value
    : value.kind === 'region' && value.regionId === region.regionId ? { kind: 'whole-photo' } : value;
  const regions = input.graph.regions.filter(value => value.regionId !== region.regionId);
  const stays = (kind: string | undefined) => protect && !forceProtection && wholePhoto.some(look => look.kind === kind
    && input.graph.operations.some(operation => operation.instanceId === look.instanceId));
  const operations = input.graph.operations.map(operation => ({ ...operation, scope: stays(operation.kind) ? operation.scope : scope(operation.scope, operation.kind) }));
  if (protect && operations.some(operation => operation.scope.kind === 'region' && operation.scope.regionId === region.regionId)) regions.push(region);
  const rank = (value: CreativeAssignmentScopeV1) => value.kind === 'whole-photo' ? -1 : regions.findIndex(item => item.regionId === value.regionId);
  // Lifting the mask puts the look beside a crop in one scope, where a graph lists its operations by kind.
  const order = CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1;
  if (input.graph.operationOrder !== 'request') operations.sort((a, b) => rank(a.scope) - rank(b.scope) || order.indexOf(a.kind) - order.indexOf(b.kind));
  return {
    ...input, graph: { ...input.graph, regions, operations },
    brief: { ...input.brief, clauses: input.brief.clauses.map(clause => ({ ...clause, scope: stays(clause.operation?.kind) ? clause.scope : scope(clause.scope, clause.operation?.kind) })) }
  };
}
