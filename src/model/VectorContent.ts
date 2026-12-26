/**
 * Live vector geometry carried alongside a raster layer's pixels, mirroring
 * `TextContent`: the layer stays a `type: 'raster'` layer (the `LayerType`
 * union is unchanged and the compositor never learns about vectors), and the
 * sidecar is CPU-rasterized to the layer texture on every committed edit.
 *
 * All coordinates are **layer-local source-space pixels** — the same space
 * `TextContent.x/y` uses — so the layer transform, including ADR 0012's
 * perspective quad, applies to vector layers untouched.
 */
import { isRecord } from '@/lib/guards';
import { clamp01 } from '@/lib/mathUtils';

/** A single path anchor. An absent (or null) handle means a corner point on that side. */
export interface VectorAnchor {
  x: number;
  y: number;
  /** Incoming bezier control point (governs the segment that ends at this anchor). */
  hIn?: { x: number; y: number } | null;
  /** Outgoing bezier control point (governs the segment that starts at this anchor). */
  hOut?: { x: number; y: number } | null;
}

export interface VectorSubpath {
  closed: boolean;
  anchors: VectorAnchor[];
}

export interface VectorPath {
  subpaths: VectorSubpath[];
}

/** One authored ramp stop. `offset` is 0..1 along the gradient axis. */
export interface VectorGradientStop {
  offset: number;
  /** `#rrggbb`. */
  color: string;
  /** 0..1. */
  alpha: number;
}

/**
 * A gradient fill, resolved against the shape's **flattened bounding box** so it
 * survives moving, scaling, and re-authoring the path.
 *
 * `linear`: `angleDeg` is measured clockwise in screen space (y down), `0°` =
 * left→right. The axis is the bounding box's diameter along that direction,
 * centred on the box centre, so offsets 0 and 1 land on the box's extremes.
 *
 * `radial`: the centre is `(centerX, centerY)` in 0..1 of the bounding box and
 * the radius is `radiusScale * max(boxW, boxH) / 2` — so `1` touches the edges
 * of a square box and `√2` reaches its corners.
 */
export type VectorGradient =
  | { kind: 'linear'; angleDeg: number; stops: VectorGradientStop[] }
  | { kind: 'radial'; centerX: number; centerY: number; radiusScale: number; stops: VectorGradientStop[] };

export interface VectorFill {
  /**
   * `#rrggbb`. With `gradient` present this is the declared solid fallback —
   * what paints when no gradient can be built (the DOM-less path), never a
   * value the renderer silently prefers.
   */
  color: string;
  /** 0..1. The fill's overall opacity; it multiplies each gradient stop's own alpha. */
  alpha: number;
  enabled: boolean;
  /**
   * Additive optional field (the `quad` / `vector` precedent): absent means
   * exactly the solid fill this sidecar has always painted.
   */
  gradient?: VectorGradient;
}

/** How a stroke of width `w` sits relative to the path it outlines. */
export type VectorStrokeAlign = 'center' | 'inside' | 'outside';
export type VectorStrokeCap = 'butt' | 'round' | 'square';
export type VectorStrokeJoin = 'miter' | 'round' | 'bevel';

/** Which ends of an open path carry an arrowhead. A head is drawn from the stroke itself (`lineHeads.ts`). */
export type VectorLineHeads = 'start' | 'end' | 'both';

/** Absolute source-space px, the same units as `VectorStroke.width`. */
export interface VectorStrokeDash {
  /** 1..16 entries, each finite and `>= 0`, at least one `> 0`. */
  pattern: number[];
  /** May be negative — it slides the pattern along the path. */
  offset: number;
}

export interface VectorStroke {
  /** `#rrggbb`. */
  color: string;
  /** 0..1. */
  alpha: number;
  /** Stroke width in source-space px; `>= 0`. `align` says where it sits. */
  width: number;
  enabled: boolean;
  /**
   * Additive optional fields. Every default below is today's shipped
   * behaviour, so an archive written before DT6b renders unchanged.
   */
  align?: VectorStrokeAlign;
  cap?: VectorStrokeCap;
  join?: VectorStrokeJoin;
  /** `>= 1`; only consulted for `join: 'miter'`. */
  miterLimit?: number;
  dash?: VectorStrokeDash;
  /** Absent means a plain line. A build from before this field opens the file without the heads and saves it without them. */
  heads?: VectorLineHeads;
}

export const VECTOR_STROKE_DEFAULT_ALIGN: VectorStrokeAlign = 'center';
export const VECTOR_STROKE_DEFAULT_CAP: VectorStrokeCap = 'round';
export const VECTOR_STROKE_DEFAULT_JOIN: VectorStrokeJoin = 'round';
export const VECTOR_STROKE_DEFAULT_MITER_LIMIT = 10;

export const VECTOR_GRADIENT_MIN_STOPS = 2;
export const VECTOR_GRADIENT_MAX_STOPS = 16;
export const VECTOR_STROKE_DASH_MAX_ENTRIES = 16;

export interface VectorShape {
  id: string;
  path: VectorPath;
  fill: VectorFill;
  stroke: VectorStroke;
}

export type VectorCodeKind = 'qr' | 'ean13' | 'upca' | 'code128';
export type QrContentType = 'url' | 'text' | 'wifi' | 'contact' | 'email' | 'phone';
export type QrEcLevel = 'L' | 'M' | 'Q' | 'H';
export type QrDotStyle = 'square' | 'round';
export type QrEyeStyle = 'square' | 'rounded' | 'circle';

export interface VectorCodeLogo {
  /** Local image data URL (`data:image/...`), capped to keep project files compact. */
  dataUrl: string;
  /** Natural width / height ratio (`0.1..10`). */
  ratio: number;
  /** Fraction of the QR matrix side (`0.08..0.28`). */
  scale: number;
}

/**
 * Editable QR code or barcode specification stored alongside its vector shapes
 * so double-clicking re-opens the dialog with the original payload and style.
 */
export interface VectorCodeSpec {
  kind: VectorCodeKind;
  qrType?: QrContentType;
  fields: Record<string, string>;
  foreground: string;
  background: string;
  backgroundEnabled: boolean;
  ecLevel?: QrEcLevel;
  dotStyle?: QrDotStyle;
  eyeStyle?: QrEyeStyle;
  quietZone?: number;
  logo?: VectorCodeLogo;
}

/** Shapes paint in array order: index 0 is drawn first, so later entries sit on top. */
export interface VectorContent {
  shapes: VectorShape[];
  /** Additive optional metadata for generated QR codes and barcodes. */
  code?: VectorCodeSpec;
}

export type VectorShapeKind = 'rect' | 'ellipse' | 'line' | 'polygon' | 'star';

/** Bezier circle constant: the handle length, as a fraction of the radius, of a quarter arc. */
export const VECTOR_ELLIPSE_KAPPA = 0.5522847498307936;

export const VECTOR_POLYGON_MIN_SIDES = 3;
export const VECTOR_POLYGON_MAX_SIDES = 12;
export const VECTOR_POLYGON_DEFAULT_SIDES = 5;

/** Star inner radius as a fraction of the outer radius. */
export const VECTOR_STAR_DEFAULT_INNER_RATIO = 0.5;

/**
 * The Shape tool's corner-radius ceiling, in document px. It bounds the slider
 * only — the geometry clamps to `min(w, h) / 2` regardless, so a value at the
 * ceiling on a small drag gives a stadium, never a broken path.
 */
export const VECTOR_SHAPE_MAX_CORNER_RADIUS = 500;

/**
 * A fresh two-stop gradient seeded from a solid colour: that colour at offset 0
 * fading to black at offset 1 — the conventional shade ramp, and the one seed
 * that is visible immediately, so turning the gradient on never looks like a
 * control that did nothing. Both ends are editable afterwards.
 *
 * `radial` seeds a centred, edge-touching ramp (`radiusScale` 1 on a square box
 * reaches the edges); `linear` seeds left→right.
 */
export function createVectorGradient(color: string, kind: VectorGradient['kind'] = 'linear'): VectorGradient {
  const stops: VectorGradientStop[] = [
    { offset: 0, color, alpha: 1 },
    { offset: 1, color: '#000000', alpha: 1 },
  ];

  return kind === 'linear'
    ? { kind: 'linear', angleDeg: 0, stops }
    : { kind: 'radial', centerX: 0.5, centerY: 0.5, radiusScale: 1, stops };
}

/** Fresh default fill (accent blue, opaque, on). */
export function createVectorFill(overrides: Partial<VectorFill> = {}): VectorFill {
  return { color: '#3b82f6', alpha: 1, enabled: true, ...overrides };
}

/** Fresh default stroke (light chrome, 2 px, off — fill-only is the common shape default). */
export function createVectorStroke(overrides: Partial<VectorStroke> = {}): VectorStroke {
  return { color: '#ececf0', alpha: 1, width: 2, enabled: false, ...overrides };
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * `#rgb`/`#rrggbb` (with or without the leading `#`, any case) normalized to
 * lowercase `#rrggbb`. Anything else is rejected rather than repaired — a
 * malformed color would otherwise silently become black on the canvas.
 */
function normalizedHexColor(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const raw = value.trim().replace(/^#/, '');

  if (/^[\da-f]{3}$/i.test(raw)) {
    return '#' + raw.split('').map((digit) => digit + digit).join('').toLowerCase();
  }

  return /^[\da-f]{6}$/i.test(raw) ? '#' + raw.toLowerCase() : null;
}

function cloneHandle(handle: { x: number; y: number } | null | undefined): { x: number; y: number } | undefined {
  return handle ? { x: handle.x, y: handle.y } : undefined;
}

function cloneAnchor(anchor: VectorAnchor): VectorAnchor {
  const hIn = cloneHandle(anchor.hIn);
  const hOut = cloneHandle(anchor.hOut);

  return {
    x: anchor.x,
    y: anchor.y,
    ...(hIn ? { hIn } : {}),
    ...(hOut ? { hOut } : {}),
  };
}

function cloneGradient(gradient: VectorGradient): VectorGradient {
  const stops = gradient.stops.map((stop) => ({ offset: stop.offset, color: stop.color, alpha: stop.alpha }));

  return gradient.kind === 'linear'
    ? { kind: 'linear', angleDeg: gradient.angleDeg, stops }
    : {
      kind: 'radial',
      centerX: gradient.centerX,
      centerY: gradient.centerY,
      radiusScale: gradient.radiusScale,
      stops,
    };
}

function cloneCodeSpec(code: VectorCodeSpec): VectorCodeSpec {
  return {
    ...code,
    fields: { ...code.fields },
    ...(code.logo ? { logo: { ...code.logo } } : {}),
  };
}

/**
 * Deep copy. Null handles collapse to absent so a clone and a validated parse
 * of the same content are structurally identical (both mean "corner point").
 *
 * The gradient's stop list and the stroke's dash pattern are copied element-wise
 * rather than spread: a shared array would let an undo snapshot and the live
 * document mutate each other's ramp.
 */
export function cloneVectorContent(content: VectorContent): VectorContent {
  return {
    shapes: content.shapes.map((shape) => ({
      id: shape.id,
      path: {
        subpaths: shape.path.subpaths.map((subpath) => ({
          closed: subpath.closed,
          anchors: subpath.anchors.map(cloneAnchor),
        })),
      },
      fill: {
        ...shape.fill,
        ...(shape.fill.gradient ? { gradient: cloneGradient(shape.fill.gradient) } : {}),
      },
      stroke: {
        ...shape.stroke,
        ...(shape.stroke.dash
          ? { dash: { pattern: [...shape.stroke.dash.pattern], offset: shape.stroke.dash.offset } }
          : {}),
      },
    })),
    ...(content.code ? { code: cloneCodeSpec(content.code) } : {}),
  };
}

function parseHandle(value: unknown): { x: number; y: number } | null {
  if (!isRecord(value)) {
    return null;
  }

  const x = finiteNumber(value.x);
  const y = finiteNumber(value.y);

  return x === null || y === null ? null : { x, y };
}

function parseAnchor(value: unknown): VectorAnchor | null {
  if (!isRecord(value)) {
    return null;
  }

  const x = finiteNumber(value.x);
  const y = finiteNumber(value.y);

  if (x === null || y === null) {
    return null;
  }

  const anchor: VectorAnchor = { x, y };

  if (value.hIn !== undefined && value.hIn !== null) {
    const hIn = parseHandle(value.hIn);

    if (!hIn) {
      return null;
    }

    anchor.hIn = hIn;
  }

  if (value.hOut !== undefined && value.hOut !== null) {
    const hOut = parseHandle(value.hOut);

    if (!hOut) {
      return null;
    }

    anchor.hOut = hOut;
  }

  return anchor;
}

function parseSubpath(value: unknown): VectorSubpath | null {
  if (!isRecord(value) || typeof value.closed !== 'boolean' || !Array.isArray(value.anchors)) {
    return null;
  }

  const anchors: VectorAnchor[] = [];

  for (const entry of value.anchors) {
    const anchor = parseAnchor(entry);

    if (!anchor) {
      return null;
    }

    anchors.push(anchor);
  }

  return { closed: value.closed, anchors };
}

function parsePath(value: unknown): VectorPath | null {
  if (!isRecord(value) || !Array.isArray(value.subpaths)) {
    return null;
  }

  const subpaths: VectorSubpath[] = [];

  for (const entry of value.subpaths) {
    const subpath = parseSubpath(entry);

    if (!subpath) {
      return null;
    }

    subpaths.push(subpath);
  }

  return { subpaths };
}

function parseGradientStop(value: unknown): VectorGradientStop | null {
  if (!isRecord(value)) {
    return null;
  }

  const color = normalizedHexColor(value.color);
  const alpha = finiteNumber(value.alpha);
  const offset = finiteNumber(value.offset);

  // An offset is refused rather than clamped: clamping silently relocates the
  // stop, which can reorder the ramp into a gradient nobody authored. Alpha
  // clamps, following the shipped `parseFill` precedent — it cannot reorder
  // anything.
  return color === null || alpha === null || offset === null || offset < 0 || offset > 1
    ? null
    : { offset, color, alpha: clamp01(alpha) };
}

function parseGradientStops(value: unknown): VectorGradientStop[] | null {
  if (!Array.isArray(value) || value.length < VECTOR_GRADIENT_MIN_STOPS || value.length > VECTOR_GRADIENT_MAX_STOPS) {
    return null;
  }

  const stops: VectorGradientStop[] = [];
  let previous = -1;

  for (const entry of value) {
    const stop = parseGradientStop(entry);

    // Equal offsets are legal — that is exactly how a hard-edged stop is drawn.
    // A *decreasing* offset is not; it would silently reverse part of the ramp.
    if (!stop || stop.offset < previous) {
      return null;
    }

    previous = stop.offset;
    stops.push(stop);
  }

  return stops;
}

function parseGradient(value: unknown): VectorGradient | null {
  if (!isRecord(value)) {
    return null;
  }

  const stops = parseGradientStops(value.stops);

  if (!stops) {
    return null;
  }

  if (value.kind === 'linear') {
    const angle = finiteNumber(value.angleDeg);

    // Reducing modulo 360 is a bijection on the rendered result, not a repair:
    // 370° and 10° are the same gradient.
    return angle === null ? null : { kind: 'linear', angleDeg: ((angle % 360) + 360) % 360, stops };
  }

  if (value.kind === 'radial') {
    const centerX = finiteNumber(value.centerX);
    const centerY = finiteNumber(value.centerY);
    const radiusScale = finiteNumber(value.radiusScale);

    // An off-box centre is legitimate; a non-positive radius is not — it paints
    // nothing, so it is refused rather than nudged to something visible.
    return centerX === null || centerY === null || radiusScale === null || radiusScale <= 0
      ? null
      : { kind: 'radial', centerX, centerY, radiusScale, stops };
  }

  return null;
}

function parseFill(value: unknown): VectorFill | null {
  if (!isRecord(value) || typeof value.enabled !== 'boolean') {
    return null;
  }

  const color = normalizedHexColor(value.color);
  const alpha = finiteNumber(value.alpha);

  if (color === null || alpha === null) {
    return null;
  }

  const fill: VectorFill = { color, alpha: clamp01(alpha), enabled: value.enabled };

  if (value.gradient !== undefined && value.gradient !== null) {
    const gradient = parseGradient(value.gradient);

    if (!gradient) {
      return null;
    }

    fill.gradient = gradient;
  }

  return fill;
}

function parseStrokeDash(value: unknown): VectorStrokeDash | null {
  if (!isRecord(value) || !Array.isArray(value.pattern)) {
    return null;
  }

  if (value.pattern.length === 0 || value.pattern.length > VECTOR_STROKE_DASH_MAX_ENTRIES) {
    return null;
  }

  const offset = finiteNumber(value.offset);

  if (offset === null) {
    return null;
  }

  const pattern: number[] = [];
  let total = 0;

  for (const entry of value.pattern) {
    const length = finiteNumber(entry);

    if (length === null || length < 0) {
      return null;
    }

    total += length;
    pattern.push(length);
  }

  // An all-zero pattern paints nothing at all. Refusing it says so; quietly
  // treating it as "solid" would hide an authoring mistake behind a stroke that
  // looks deliberate.
  return total > 0 ? { pattern, offset } : null;
}

function parseStroke(value: unknown): VectorStroke | null {
  if (!isRecord(value) || typeof value.enabled !== 'boolean') {
    return null;
  }

  const color = normalizedHexColor(value.color);
  const alpha = finiteNumber(value.alpha);
  const width = finiteNumber(value.width);

  if (color === null || alpha === null || width === null) {
    return null;
  }

  const stroke: VectorStroke = {
    color,
    alpha: clamp01(alpha),
    width: Math.max(0, width),
    enabled: value.enabled,
  };

  if (value.align !== undefined && value.align !== null) {
    if (value.align !== 'center' && value.align !== 'inside' && value.align !== 'outside') {
      return null;
    }

    stroke.align = value.align;
  }

  if (value.cap !== undefined && value.cap !== null) {
    if (value.cap !== 'butt' && value.cap !== 'round' && value.cap !== 'square') {
      return null;
    }

    stroke.cap = value.cap;
  }

  if (value.join !== undefined && value.join !== null) {
    if (value.join !== 'miter' && value.join !== 'round' && value.join !== 'bevel') {
      return null;
    }

    stroke.join = value.join;
  }

  if (value.miterLimit !== undefined && value.miterLimit !== null) {
    const miterLimit = finiteNumber(value.miterLimit);

    // Below 1 is geometrically meaningless (the limit is a ratio against half
    // the stroke width), and canvas ignores it — so it is refused here rather
    // than persisted as a number that does nothing.
    if (miterLimit === null || miterLimit < 1) {
      return null;
    }

    stroke.miterLimit = miterLimit;
  }

  if (value.dash !== undefined && value.dash !== null) {
    const dash = parseStrokeDash(value.dash);

    if (!dash) {
      return null;
    }

    stroke.dash = dash;
  }

  if (value.heads !== undefined && value.heads !== null) {
    if (value.heads !== 'start' && value.heads !== 'end' && value.heads !== 'both') {
      return null;
    }

    stroke.heads = value.heads;
  }

  return stroke;
}

function parseShape(value: unknown): VectorShape | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id.trim().length === 0) {
    return null;
  }

  const path = parsePath(value.path);
  const fill = parseFill(value.fill);
  const stroke = parseStroke(value.stroke);

  return path && fill && stroke ? { id: value.id, path, fill, stroke } : null;
}

/**
 * Strict structural validation for untrusted vector content — persisted
 * manifests, automation payloads, and anything crossing the store boundary.
 *
 * Returns a fresh, normalized `VectorContent`, or `null` when *any* part is
 * malformed: no field is repaired or defaulted, because a half-understood path
 * would rasterize to something the author never drew. `null` is the
 * parse-with-default signal (`validateVectorContent(x) ?? undefined` drops the
 * sidecar), matching the additive-quad precedent of "dropped, never repaired".
 *
 * Normalization that *is* applied: hex colors are canonicalized to lowercase
 * `#rrggbb`, alpha clamps to 0..1, stroke width clamps to `>= 0`, gradient
 * angles reduce modulo 360 (a bijection on the rendered result), and null
 * handles collapse to absent. Non-finite numbers (NaN/Infinity) are rejected,
 * never clamped. Empty `shapes`/`subpaths`/`anchors` arrays are legal: an empty
 * document is a real editing state, it simply rasterizes to nothing.
 *
 * DT6b's additive optional style fields (`fill.gradient`, `stroke.align`/`cap`/
 * `join`/`miterLimit`/`dash`) and `stroke.heads` follow the same all-or-nothing rule: present and
 * malformed refuses the whole content, absent means the pre-DT6b default, which
 * is byte-identical rendering for every archive written before them.
 */
const CODE_KINDS: ReadonlySet<string> = new Set(['qr', 'ean13', 'upca', 'code128']);
const QR_TYPES: ReadonlySet<string> = new Set(['url', 'text', 'wifi', 'contact', 'email', 'phone']);
const QR_EC_SET: ReadonlySet<string> = new Set(['L', 'M', 'Q', 'H']);
const QR_DOT_SET: ReadonlySet<string> = new Set(['square', 'round']);
const QR_EYE_SET: ReadonlySet<string> = new Set(['square', 'rounded', 'circle']);
const MAX_CODE_FIELDS = 12;
const MAX_CODE_FIELD_LEN = 2048;
export const MAX_CODE_LOGO_DATA_URL_LEN = 260_000;

function parseCodeLogo(value: unknown): VectorCodeLogo | null {
  if (!isRecord(value) || typeof value.dataUrl !== 'string') return null;
  if (!/^data:image\/(?:png|jpeg|webp|svg\+xml);/i.test(value.dataUrl) || value.dataUrl.length > MAX_CODE_LOGO_DATA_URL_LEN) {
    return null;
  }
  const ratio = finiteNumber(value.ratio);
  const scale = finiteNumber(value.scale);
  if (ratio === null || scale === null || ratio < 0.1 || ratio > 10 || scale < 0.08 || scale > 0.28) return null;
  return { dataUrl: value.dataUrl, ratio, scale };
}

function parseCodeSpec(value: unknown): VectorCodeSpec | null {
  if (!isRecord(value) || typeof value.kind !== 'string' || !CODE_KINDS.has(value.kind)) return null;
  if (typeof value.backgroundEnabled !== 'boolean' || !isRecord(value.fields)) return null;
  const foreground = normalizedHexColor(value.foreground);
  const background = normalizedHexColor(value.background);
  if (!foreground || !background) return null;

  const entries = Object.entries(value.fields);
  if (entries.length > MAX_CODE_FIELDS) return null;
  const fields: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (typeof v !== 'string' || k.length === 0 || k.length > 32 || v.length > MAX_CODE_FIELD_LEN) return null;
    fields[k] = v;
  }

  const spec: VectorCodeSpec = {
    kind: value.kind as VectorCodeKind,
    fields,
    foreground,
    background,
    backgroundEnabled: value.backgroundEnabled,
  };
  if (value.qrType !== undefined && value.qrType !== null) {
    if (typeof value.qrType !== 'string' || !QR_TYPES.has(value.qrType)) return null;
    spec.qrType = value.qrType as QrContentType;
  }
  if (value.ecLevel !== undefined && value.ecLevel !== null) {
    if (typeof value.ecLevel !== 'string' || !QR_EC_SET.has(value.ecLevel)) return null;
    spec.ecLevel = value.ecLevel as QrEcLevel;
  }
  if (value.dotStyle !== undefined && value.dotStyle !== null) {
    if (typeof value.dotStyle !== 'string' || !QR_DOT_SET.has(value.dotStyle)) return null;
    spec.dotStyle = value.dotStyle as QrDotStyle;
  }
  if (value.eyeStyle !== undefined && value.eyeStyle !== null) {
    if (typeof value.eyeStyle !== 'string' || !QR_EYE_SET.has(value.eyeStyle)) return null;
    spec.eyeStyle = value.eyeStyle as QrEyeStyle;
  }
  if (value.quietZone !== undefined && value.quietZone !== null) {
    const qz = finiteNumber(value.quietZone);
    if (qz === null || qz < 0 || qz > 20) return null;
    spec.quietZone = qz;
  }
  if (value.logo !== undefined && value.logo !== null) {
    const logo = parseCodeLogo(value.logo);
    if (!logo) return null;
    spec.logo = logo;
  }
  return spec;
}

export function validateVectorContent(value: unknown): VectorContent | null {
  if (!isRecord(value) || !Array.isArray(value.shapes)) {
    return null;
  }

  const shapes: VectorShape[] = [];

  for (const entry of value.shapes) {
    const shape = parseShape(entry);

    if (!shape) {
      return null;
    }

    shapes.push(shape);
  }

  if (value.code !== undefined && value.code !== null) {
    const code = parseCodeSpec(value.code);
    if (!code) return null;
    return { shapes, code };
  }

  return { shapes };
}

function normalizedRect(rect: { x: number; y: number; w: number; h: number }): { x: number; y: number; w: number; h: number } | null {
  const x = finiteNumber(rect.x);
  const y = finiteNumber(rect.y);
  const w = finiteNumber(rect.w);
  const h = finiteNumber(rect.h);

  if (x === null || y === null || w === null || h === null) {
    return null;
  }

  return { x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h) };
}

function polygonSides(sides: number | undefined): number {
  const value = finiteNumber(sides);

  if (value === null) {
    return VECTOR_POLYGON_DEFAULT_SIDES;
  }

  return Math.min(VECTOR_POLYGON_MAX_SIDES, Math.max(VECTOR_POLYGON_MIN_SIDES, Math.round(value)));
}

function cornerSubpath(points: ReadonlyArray<{ x: number; y: number }>, closed: boolean): VectorPath {
  return { subpaths: [{ closed, anchors: points.map((point) => ({ x: point.x, y: point.y })) }] };
}

function ellipsePath(rect: { x: number; y: number; w: number; h: number }): VectorPath {
  const rx = rect.w / 2;
  const ry = rect.h / 2;
  const cx = rect.x + rx;
  const cy = rect.y + ry;
  const kx = rx * VECTOR_ELLIPSE_KAPPA;
  const ky = ry * VECTOR_ELLIPSE_KAPPA;

  // Four cubic quarter-arcs, clockwise in screen space (y down) from the right
  // quadrant point. Each anchor's handles are tangent to the ellipse, so the
  // maximum radial error of the approximation is ~0.0273 % of the radius.
  return {
    subpaths: [{
      closed: true,
      anchors: [
        { x: cx + rx, y: cy, hIn: { x: cx + rx, y: cy - ky }, hOut: { x: cx + rx, y: cy + ky } },
        { x: cx, y: cy + ry, hIn: { x: cx + kx, y: cy + ry }, hOut: { x: cx - kx, y: cy + ry } },
        { x: cx - rx, y: cy, hIn: { x: cx - rx, y: cy + ky }, hOut: { x: cx - rx, y: cy - ky } },
        { x: cx, y: cy - ry, hIn: { x: cx - kx, y: cy - ry }, hOut: { x: cx + kx, y: cy - ry } },
      ],
    }],
  };
}

function polygonPath(rect: { x: number; y: number; w: number; h: number }, sides: number): VectorPath {
  const rx = rect.w / 2;
  const ry = rect.h / 2;
  const cx = rect.x + rx;
  const cy = rect.y + ry;
  const points: Array<{ x: number; y: number }> = [];

  // Vertex 0 sits at the top (-90°); the rest walk clockwise around the
  // ellipse inscribed in the rect, so a non-square rect yields a stretched
  // polygon rather than a circle clipped to the rect.
  for (let index = 0; index < sides; index += 1) {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / sides;
    points.push({ x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
  }

  return cornerSubpath(points, true);
}

/**
 * A star as `2n` alternating vertices: outer vertex 0 at the top (-90°) like
 * `polygonPath`, each inner vertex halfway between two outer ones at
 * `innerRatio` of the radius. Both radii follow the rect's ellipse, so a
 * non-square rect stretches the star rather than clipping a circular one.
 */
function starPath(
  rect: { x: number; y: number; w: number; h: number },
  points: number,
  innerRatio: number,
): VectorPath {
  const rx = rect.w / 2;
  const ry = rect.h / 2;
  const cx = rect.x + rx;
  const cy = rect.y + ry;
  const vertices: Array<{ x: number; y: number }> = [];

  for (let index = 0; index < points * 2; index += 1) {
    const angle = -Math.PI / 2 + (index * Math.PI) / points;
    const scale = index % 2 === 0 ? 1 : innerRatio;
    vertices.push({ x: cx + rx * scale * Math.cos(angle), y: cy + ry * scale * Math.sin(angle) });
  }

  return cornerSubpath(vertices, true);
}

/**
 * A rounded rectangle as eight anchors: four straight edges and four cubic
 * quarter-arcs using the same circle constant `ellipsePath` uses, so a fully
 * rounded square and an ellipse of the same box agree to within the
 * approximation both already accept.
 *
 * The radius clamp to `min(w, h) / 2` matches the Studio's shipped
 * `roundedRectPath`, so a Studio rounded rect and a hand-drawn one are the same
 * geometry.
 */
function roundedRectPath(rect: { x: number; y: number; w: number; h: number }, radius: number): VectorPath {
  const r = Math.min(radius, rect.w / 2, rect.h / 2);
  const k = r * VECTOR_ELLIPSE_KAPPA;
  const { x, y, w, h } = rect;

  return {
    subpaths: [{
      closed: true,
      anchors: [
        { x: x + r, y, hIn: { x: x + r - k, y } },
        { x: x + w - r, y, hOut: { x: x + w - r + k, y } },
        { x: x + w, y: y + r, hIn: { x: x + w, y: y + r - k } },
        { x: x + w, y: y + h - r, hOut: { x: x + w, y: y + h - r + k } },
        { x: x + w - r, y: y + h, hIn: { x: x + w - r + k, y: y + h } },
        { x: x + r, y: y + h, hOut: { x: x + r - k, y: y + h } },
        { x, y: y + h - r, hIn: { x, y: y + h - r + k } },
        { x, y: y + r, hOut: { x, y: y + r - k } },
      ],
    }],
  };
}

/** Extra, kind-specific geometry knobs. Every entry is optional and defaulted. */
export interface ShapePathOptions {
  /** `rect` only, source-space px. Clamped to `min(w, h) / 2`; `<= 0` or non-finite means square corners. */
  cornerRadius?: number;
}

/**
 * Build the path for a drag-created shape.
 *
 * `rect` is a drag rect in layer-local source-space px; negative width/height
 * are normalized (a drag up-left produces the same shape as a drag down-right)
 * for every kind **except** `line`, whose direction is the whole point: a line
 * is the open 2-anchor subpath `(x, y) → (x + w, y + h)`.
 *
 * `sides` applies to `polygon` and `star` (where it is the point count) and is
 * rounded and clamped to 3..12. A non-finite rect yields an empty path rather
 * than NaN geometry.
 */
export function shapePathFromRect(
  kind: VectorShapeKind,
  rect: { x: number; y: number; w: number; h: number },
  sides?: number,
  options?: ShapePathOptions,
): VectorPath {
  if (kind === 'line') {
    const x = finiteNumber(rect.x);
    const y = finiteNumber(rect.y);
    const w = finiteNumber(rect.w);
    const h = finiteNumber(rect.h);

    return x === null || y === null || w === null || h === null
      ? { subpaths: [] }
      : cornerSubpath([{ x, y }, { x: x + w, y: y + h }], false);
  }

  const normalized = normalizedRect(rect);

  if (!normalized) {
    return { subpaths: [] };
  }

  if (kind === 'ellipse') {
    return ellipsePath(normalized);
  }

  if (kind === 'polygon') {
    return polygonPath(normalized, polygonSides(sides));
  }

  if (kind === 'star') {
    // The inner radius is the shipped constant, not an authored knob. It was
    // once a `ShapePathOptions.innerRatio` that no caller ever set — no tool
    // option, no panel control — and whose out-of-range values were REPAIRED to
    // the default rather than refused, against this codebase's own rule. Dead
    // surface with a repair in it, and a test that made the coverage read
    // richer than the shipped capability. Wiring a real control is feature work;
    // until then the star has one inner radius and says so.
    return starPath(normalized, polygonSides(sides), VECTOR_STAR_DEFAULT_INNER_RATIO);
  }

  const cornerRadius = finiteNumber(options?.cornerRadius);

  if (cornerRadius !== null && cornerRadius > 0) {
    return roundedRectPath(normalized, cornerRadius);
  }

  return cornerSubpath([
    { x: normalized.x, y: normalized.y },
    { x: normalized.x + normalized.w, y: normalized.y },
    { x: normalized.x + normalized.w, y: normalized.y + normalized.h },
    { x: normalized.x, y: normalized.y + normalized.h },
  ], true);
}
