import type { Point, Region } from '../productFeatures/contract';
export interface NativePoint extends Point { floorX: number; ceilX: number; floorY: number; ceilY: number }
export interface LiteralRow { id: string; photo: string; title: string; labels: [string, string] }
export interface Item extends LiteralRow {
  sourceSha256: string; sourceBytes: number; width: number; height: number; format: 'jpeg' | 'png';
  previewSha256: string; previewBytes: number; side: number;
  placement: { scale: number; translateX: number; translateY: number; left: number; top: number; right: number; bottom: number };
}
export interface Context { edition: string; manifestDigest: string; designer: string; license: string; items: Item[] }
export interface Mark {
  label: string; region: Region | null; anchor: Point | null; confirmation: string | null;
  numbers: { left: string; top: string; right: string; bottom: string; x: string; y: string };
}
export type BoundsNumbers = Record<keyof Region, string>;
export interface LayoutArea { id: string; bounds: Region | null; numbers: BoundsNumbers }
export interface FrameDraft { sourceSha256: string; bounds: Region; numbers: BoundsNumbers; confirmation: string | null }
export interface ProtectionDraft { sourceSha256: string; regions: LayoutArea[]; nextId: number; confirmation: string | null }
export interface DraftRow {
  id: string; sourceSha256: string; previewSha256: string; title: string; features: [Mark, Mark]; confirmation: string | null;
  heroFrame?: FrameDraft; heroKeepClear?: ProtectionDraft; layoutSelection?: string; layoutEdge?: keyof Region | 'move';
}
export interface Draft {
  version: 1; kind: 'feature-annotation-draft'; edition: string; manifestDigest: string;
  selected: string; feature: number; rows: DraftRow[]; attestation: string | null; finished: boolean;
}

/** Shared incomplete-state admission; the host additionally invokes the unchanged consumer parser. */
export function contract(literal: (value: unknown, limit: number) => void) {
  function need(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
  function keys(value: unknown, names: string[], optional: string[] = []): asserts value is Record<string, unknown> {
    need(value !== null && typeof value === 'object' && !Array.isArray(value)
      && names.every(k => Object.hasOwn(value, k)) && Object.keys(value).every(k => names.includes(k) || optional.includes(k)), 'Unexpected or missing fields.');
  }
  function text(value: unknown, limit: number, complete = false): asserts value is string {
    need(typeof value === 'string' && value.length <= limit && !/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value), 'Unsafe or oversized text.');
    if (complete) literal(value, limit);
  }
  function numbers(mark: Pick<Mark, 'region' | 'anchor'>): Mark['numbers'] {
    return { left: mark.region ? String(mark.region.left) : '', top: mark.region ? String(mark.region.top) : '',
      right: mark.region ? String(mark.region.right) : '', bottom: mark.region ? String(mark.region.bottom) : '',
      x: mark.anchor ? String(mark.anchor.x) : '', y: mark.anchor ? String(mark.anchor.y) : '' };
  }
  function boundsNumbers(bounds: Region | null): BoundsNumbers {
    return { left: bounds ? String(bounds.left) : '', top: bounds ? String(bounds.top) : '',
      right: bounds ? String(bounds.right) : '', bottom: bounds ? String(bounds.bottom) : '' };
  }
  function pending(value: unknown, names: string[]) {
    keys(value, names);
    for (const n of Object.values(value)) text(n, 64);
  }
  function sameNumbers(a: BoundsNumbers, b: BoundsNumbers) {
    return (['left', 'top', 'right', 'bottom'] as const).every(k => a[k] === b[k]);
  }
  function sameBounds(a: Region | null, b: Region | null) {
    return a === null || b === null ? a === b : (['left', 'top', 'right', 'bottom'] as const).every(k => a[k] === b[k]);
  }
  function nativeBounds(r: Region, item: Item) {
    keys(r, ['left', 'top', 'right', 'bottom']);
    need(Object.values(r).every(Number.isSafeInteger), 'Use integer native pixels.');
    need(r.left >= 0 && r.top >= 0 && r.right <= item.width && r.bottom <= item.height
      && r.left < r.right && r.top < r.bottom, 'Layout rectangle must have positive sides inside the photo.');
  }
  function contains(a: Region, b: Region) { return a.left <= b.left && a.top <= b.top && a.right >= b.right && a.bottom >= b.bottom; }
  function layoutGeometry(row: DraftRow, item: Item) {
    const frame = row.heroFrame?.bounds;
    if (frame) {
      nativeBounds(frame, item);
      need(row.features.every(f => !f.region || contains(frame, f.region)), 'Frame must contain both complete feature boxes.');
    }
    for (const r of row.heroKeepClear?.regions ?? []) if (r.bounds) {
      nativeBounds(r.bounds, item);
      need(!frame || contains(frame, r.bounds), 'Frame must contain every protected area.');
    }
  }
  function scope(context: Context, row: DraftRow, kind: 'frame' | 'protection'): string {
    return JSON.stringify([context.edition, context.manifestDigest, row.id, row.sourceSha256, kind,
      kind === 'frame' ? row.heroFrame?.bounds : row.heroKeepClear?.regions.map(r => ({ id: r.id, bounds: r.bounds }))]);
  }
  function readyScope(row: DraftRow, item: Item, kind: 'frame' | 'protection') {
    layoutGeometry(row, item);
    if (kind === 'frame') {
      need(row.heroFrame, 'Add a frame first.');
      need(sameNumbers(row.heroFrame.numbers, boundsNumbers(row.heroFrame.bounds)), 'Apply or reset pending frame corrections.');
    } else {
      need(row.heroKeepClear && row.heroKeepClear.regions.length > 0, 'Add a protected area or remove the protection request.');
      for (const r of row.heroKeepClear.regions) {
        need(r.bounds, 'Complete every protected area or remove it.');
        need(sameNumbers(r.numbers, boundsNumbers(r.bounds)), 'Apply or reset pending protection corrections.');
      }
    }
  }
  function layoutFields(row: DraftRow) {
    return { ...(row.heroFrame ? { heroFrame: { sourceSha256: row.sourceSha256, approved: true as const, bounds: row.heroFrame.bounds } } : {}),
      ...(row.heroKeepClear ? { heroKeepClear: { sourceSha256: row.sourceSha256, approved: true as const,
        regions: row.heroKeepClear.regions.map(r => ({ id: r.id, bounds: r.bounds! })) } } : {}) };
  }
  function geometry(mark: Pick<Mark, 'region' | 'anchor'>, item: Item) {
    const r = mark.region, a = mark.anchor;
    if (r !== null) {
      keys(r, ['left', 'top', 'right', 'bottom']);
      need(Object.values(r).every(Number.isSafeInteger), 'Use integer native pixels.');
      need(r.left >= 0 && r.top >= 0 && r.right <= item.width && r.bottom <= item.height, 'Box must stay inside the photo.');
      need(r.right - r.left >= 24 && r.bottom - r.top >= 24, 'Box needs at least 24 native pixels on each side.');
      need((r.right - r.left) * (r.bottom - r.top) <= item.width * item.height / 5, 'Box must cover at most 20% of the photo.');
    }
    if (a !== null) {
      keys(a, ['x', 'y']); need(Number.isSafeInteger(a.x) && Number.isSafeInteger(a.y), 'Use integer native pixels.');
      need(r && a.x >= r.left && a.x < r.right && a.y >= r.top && a.y < r.bottom, 'Place the anchor inside its box.');
    }
  }
  function pair(row: DraftRow, item: Item) {
    for (const f of row.features) geometry(f, item);
    const [a, b] = row.features;
    if (a.region && b.region) need(!(a.region.left < b.region.right && b.region.left < a.region.right
      && a.region.top < b.region.bottom && b.region.top < a.region.bottom), 'Feature boxes must not overlap.');
    if (a.anchor && b.anchor) need(Math.hypot(a.anchor.x - b.anchor.x, a.anchor.y - b.anchor.y) >= 24, 'Anchors need 24 native pixels of separation.');
    layoutGeometry(row, item);
  }
  function fact(context: Context, row: DraftRow, f: Mark): string {
    return JSON.stringify([context.edition, context.manifestDigest, row.id, row.sourceSha256, row.previewSha256, f.label, f.region, f.anchor]);
  }
  function product(context: Context, row: DraftRow): string {
    return JSON.stringify([context.edition, context.manifestDigest, row.id, row.sourceSha256, row.previewSha256, row.title, row.features.map(f => fact(context, row, f)),
      ...((row.heroFrame || row.heroKeepClear) ? [layoutFields(row)] : [])]);
  }
  function author(context: Context, draft: Draft): string { return JSON.stringify([context.designer, 'literal-visible-features-only', draft.rows.map(r => product(context, r))]); }
  function readyFeature(f: Mark) {
    need(f.region && f.anchor, 'Box and anchor are both required.'); text(f.label, 48, true);
    const expected = numbers(f);
    need((Object.keys(expected) as (keyof Mark['numbers'])[]).every(k => f.numbers[k] === expected[k]), 'Apply or reset pending pixel corrections.');
  }
  function readyRow(row: DraftRow, item: Item) {
    text(row.title, 100, true); pair(row, item); row.features.forEach(readyFeature);
    need(row.features[0].label !== row.features[1].label, 'Use distinct literal labels.');
    need(row.features.every(f => f.confirmation), 'Confirm each visible feature individually.');
    if (row.heroFrame) { readyScope(row, item, 'frame'); need(row.heroFrame.confirmation, 'Approve the current frame explicitly.'); }
    if (row.heroKeepClear) { readyScope(row, item, 'protection'); need(row.heroKeepClear.confirmation, 'Approve the complete protected-area list explicitly.'); }
  }
  function initial(context: Context): Draft {
    const mark = (label: string): Mark => ({ label, region: null, anchor: null, confirmation: null, numbers: numbers({ region: null, anchor: null }) });
    return { version: 1, kind: 'feature-annotation-draft', edition: context.edition, manifestDigest: context.manifestDigest,
      selected: context.items[0]!.id, feature: 0, rows: context.items.map(i => ({ id: i.id, sourceSha256: i.sourceSha256,
        previewSha256: i.previewSha256, title: i.title, features: [mark(i.labels[0]), mark(i.labels[1])], confirmation: null })), attestation: null, finished: false };
  }
  function parse(value: unknown, context: Context, complete = false): Draft {
    keys(value, ['version', 'kind', 'edition', 'manifestDigest', 'selected', 'feature', 'rows', 'attestation', 'finished']);
    need(value.version === 1 && value.kind === 'feature-annotation-draft' && value.edition === context.edition
      && value.manifestDigest === context.manifestDigest, 'Wrong or stale proof edition.');
    need(typeof value.selected === 'string' && context.items.some(i => i.id === value.selected)
      && (value.feature === 0 || value.feature === 1) && typeof value.finished === 'boolean', 'Invalid selected product or completion state.');
    need(Array.isArray(value.rows) && value.rows.length === context.items.length, 'Return every intended product.');
    for (const [index, raw] of value.rows.entries()) {
      const item = context.items[index]!;
      try {
        keys(raw, ['id', 'sourceSha256', 'previewSha256', 'title', 'features', 'confirmation'], ['heroFrame', 'heroKeepClear', 'layoutSelection', 'layoutEdge']);
        need(raw.id === item.id && raw.sourceSha256 === item.sourceSha256 && raw.previewSha256 === item.previewSha256, 'Wrong product, source or preview binding.');
        text(raw.title, 100); need(Array.isArray(raw.features) && raw.features.length === 2, 'Exactly two features required.');
        for (const f of raw.features) {
          keys(f, ['label', 'region', 'anchor', 'confirmation', 'numbers']); text(f.label, 48);
          pending(f.numbers, ['left', 'top', 'right', 'bottom', 'x', 'y']);
        }
        if (Object.hasOwn(raw, 'heroFrame')) {
          keys(raw.heroFrame, ['sourceSha256', 'bounds', 'numbers', 'confirmation']);
          need(raw.heroFrame.sourceSha256 === item.sourceSha256, 'Wrong frame source binding.');
          nativeBounds(raw.heroFrame.bounds as Region, item); pending(raw.heroFrame.numbers, ['left', 'top', 'right', 'bottom']);
        }
        if (Object.hasOwn(raw, 'heroKeepClear')) {
          keys(raw.heroKeepClear, ['sourceSha256', 'regions', 'nextId', 'confirmation']);
          const g = raw.heroKeepClear;
          need(g.sourceSha256 === item.sourceSha256, 'Wrong protection source binding.');
          need(Number.isSafeInteger(g.nextId) && Number(g.nextId) >= 1 && Number(g.nextId) <= 1000000, 'Invalid protection sequence.');
          need(Array.isArray(g.regions) && g.regions.length <= 8, 'Use at most eight protected areas.');
          const ids = new Set<string>();
          for (const r of g.regions) {
            keys(r, ['id', 'bounds', 'numbers']);
            need(typeof r.id === 'string' && /^area-[1-9]\d{0,5}$/u.test(r.id) && Number(r.id.slice(5)) < Number(g.nextId)
              && !ids.has(r.id), 'Invalid or duplicate protected-area identity.'); ids.add(r.id);
            if (r.bounds !== null) nativeBounds(r.bounds as Region, item);
            pending(r.numbers, ['left', 'top', 'right', 'bottom']);
          }
        }
        const row = raw as unknown as DraftRow; pair(row, item);
        if (Object.hasOwn(raw, 'layoutSelection')) need(row.layoutSelection === 'frame' && row.heroFrame
          || row.heroKeepClear?.regions.some(r => r.id === row.layoutSelection), 'Invalid layout selection.');
        if (Object.hasOwn(raw, 'layoutEdge')) need((row.heroFrame || row.heroKeepClear) && typeof row.layoutEdge === 'string'
          && ['left', 'top', 'right', 'bottom', 'move'].includes(row.layoutEdge), 'Invalid layout edge selection.');
        for (const kind of ['frame', 'protection'] as const) {
          const s = kind === 'frame' ? row.heroFrame : row.heroKeepClear;
          if (s && s.confirmation !== null) {
            readyScope(row, item, kind); need(s.confirmation === scope(context, row, kind), 'Changed or forged layout approval.');
          }
        }
        for (const [n, f] of row.features.entries()) {
          try { if (f.confirmation !== null) { readyFeature(f); need(f.confirmation === fact(context, row, f), 'Changed or forged feature confirmation.'); } }
          catch (e) { throw new Error(`Feature ${n + 1}: ${(e as Error).message}`); }
        }
        if (row.confirmation !== null) { readyRow(row, item); need(row.confirmation === product(context, row), 'Changed or forged product confirmation.'); }
        if (complete || value.finished || value.attestation !== null) { readyRow(row, item); need(row.confirmation, 'Confirm the product identity and facts.'); }
      } catch (e) { throw new Error(`${item.id}: ${(e as Error).message}`); }
    }
    const draft = value as unknown as Draft;
    if (draft.attestation !== null) need(draft.attestation === author(context, draft), 'Changed or forged named attestation.');
    if (complete || draft.finished) need(draft.finished && draft.attestation, 'Finish Marking with the named attestation.');
    return draft;
  }
  function point(item: Item, previewX: number, previewY: number, clip = false): Point | null {
    const p = item.placement, x = (previewX - p.translateX) / p.scale, y = (previewY - p.translateY) / p.scale;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (!clip && (x < 0 || y < 0 || x >= item.width || y >= item.height)) return null;
    return { x: Math.max(0, Math.min(item.width, x)), y: Math.max(0, Math.min(item.height, y)) };
  }
  /** Rational edge rounding avoids an inverse-matrix ulp adding a native pixel at an exact edge. */
  function fromClient(item: Item, clientX: number, clientY: number,
    matrix: { a: number; b: number; c: number; d: number; e: number; f: number }, clip = false): NativePoint | null {
    if (![clientX, clientY, matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].every(Number.isFinite)) return null;
    type Rational = [bigint, bigint];
    const rational = (value: number): Rational => {
      const [mantissa, exponent = '0'] = String(value).split('e'), [whole, fraction = ''] = mantissa!.split('.');
      const digits = BigInt(whole! + fraction), power = Number(exponent) - fraction.length;
      return power >= 0 ? [digits * 10n ** BigInt(power), 1n] : [digits, 10n ** BigInt(-power)];
    };
    const subtract = (a: Rational, b: Rational): Rational => [a[0] * b[1] - b[0] * a[1], a[1] * b[1]];
    const multiply = (a: Rational, b: Rational): Rational => [a[0] * b[0], a[1] * b[1]];
    const divide = (a: Rational, b: Rational): Rational => {
      const n = a[0] * b[1], d = a[1] * b[0]; return d < 0n ? [-n, -d] : [n, d];
    };
    const floor = (v: Rational): number => Number(v[0] >= 0n ? v[0] / v[1] : -((-v[0] + v[1] - 1n) / v[1]));
    const ceil = (v: Rational): number => -floor([-v[0], v[1]]);
    const a = rational(matrix.a), b = rational(matrix.b), c = rational(matrix.c), d = rational(matrix.d);
    const det = subtract(multiply(a, d), multiply(b, c)); if (det[0] === 0n) return null;
    const x = subtract(rational(clientX), rational(matrix.e)), y = subtract(rational(clientY), rational(matrix.f));
    const u = divide(subtract(multiply(d, x), multiply(c, y)), det);
    const v = divide(subtract(multiply(a, y), multiply(b, x)), det);
    const ratio: Rational = [BigInt(Math.max(item.width, item.height)), BigInt(item.side)];
    let nx = multiply(subtract(u, rational(item.placement.translateX)), ratio);
    let ny = multiply(subtract(v, rational(item.placement.translateY)), ratio);
    const outside = (v: Rational, max: number) => v[0] < 0n || v[0] >= BigInt(max) * v[1];
    if (!clip && (outside(nx, item.width) || outside(ny, item.height))) return null;
    const clamp = (v: Rational, max: number): Rational => v[0] < 0n ? [0n, 1n] : v[0] > BigInt(max) * v[1] ? [BigInt(max), 1n] : v;
    nx = clamp(nx, item.width); ny = clamp(ny, item.height);
    return { x: Number(nx[0]) / Number(nx[1]), y: Number(ny[0]) / Number(ny[1]),
      floorX: floor(nx), ceilX: ceil(nx), floorY: floor(ny), ceilY: ceil(ny) };
  }
  function box(a: Point | NativePoint, b: Point | NativePoint): Region {
    const edges = (p: Point | NativePoint) => 'floorX' in p ? p : { floorX: Math.floor(p.x), ceilX: Math.ceil(p.x), floorY: Math.floor(p.y), ceilY: Math.ceil(p.y) };
    const aa = edges(a), bb = edges(b);
    return { left: Math.min(aa.floorX, bb.floorX), top: Math.min(aa.floorY, bb.floorY),
      right: Math.max(aa.ceilX, bb.ceilX), bottom: Math.max(aa.ceilY, bb.ceilY) };
  }
  return { need, text, numbers, boundsNumbers, sameNumbers, sameBounds, layoutGeometry, scope, readyScope, layoutFields,
    geometry, pair, fact, product, author, readyFeature, readyRow, initial, parse, point, fromClient, box };
}
export type Contract = Omit<ReturnType<typeof contract>, 'need' | 'text'> & {
  need: (value: unknown, message: string) => asserts value;
  text: (value: unknown, limit: number, complete?: boolean) => asserts value is string;
};
