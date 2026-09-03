/**
 * Design Spec Grammar v2 (ADR 0040) — the Designer Team's zero-authority
 * candidate grammar.
 *
 * V2 sits beside V1 (`../contracts.ts`), which stays the shipped Studio path
 * and keeps its cassettes valid. Like V1 it carries no ports, handles, object
 * identities, paths, URLs, preview bytes, provider material, consent, or
 * publication capability, and being parsed grants nothing.
 *
 * What V2 adds is expressive room — a real palette, a real type scale, real
 * z-order, gradients, strokes, multiple images, rich text runs, a grid and
 * artboards — WITHOUT adding a value channel. That is the load-bearing idea:
 *
 *   **Values are referenced, never invented.**
 *
 * A spec cannot contain a raw hex colour or a raw font name. Every colour
 * resolves through `DesignColorSourceV2` — a brand-kit slot the operator typed,
 * a rank in a reference image's locally extracted palette (the operator's own
 * image), or a shipped system colour id. Every font resolves through
 * `DesignFontRefV2` — a brand-kit slot or one of the shipped `fontCatalog` ids.
 * A model chooses *which source*; it can never choose *what value*. This is the
 * design-side analogue of Agent Run's "a value the operator never typed can
 * never execute", and it is enforced structurally by these types rather than by
 * a downstream check that could be forgotten.
 *
 * Numbers are integers with stated units: geometry is permille of the canvas
 * quantized to 10 (0.1%), type size is permille of the canvas MIN EDGE (stated
 * by `DESIGN_TYPE_SIZE_REFERENCE_V2` rather than implied), ratios are bp
 * (10000 = 1.0), angles are whole degrees.
 *
 * Refusal, never repair: nothing here clamps, reorders, deduplicates, or
 * defaults. Incoherent input is refused whole, exactly as V1 does.
 */
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestCanonicalJson, type Sha256Hex } from '@/lib/automation/core/digest';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';

export const CREATIVE_STUDIO_V2 = 'creative-studio-v2' as const;

/** Authored geometry lives in a canvas-independent permille space, as in V1. */
export const DESIGN_LAYOUT_UNITS_V2 = 10_000 as const;
/** Coordinate quantum (0.1%); keeps the digest space small and kills jitter. */
export const DESIGN_LAYOUT_QUANTUM_V2 = 10 as const;
/**
 * What `sizePm` is permille OF. Stated as a constant so a reader never has to
 * infer it and a future reflow rule cannot quietly reinterpret it. Min edge is
 * chosen over height so a wide banner and a tall poster derived from one spec
 * both get sane type.
 */
export const DESIGN_TYPE_SIZE_REFERENCE_V2 = 'canvas-min-edge' as const;

export const DESIGN_SPEC_BUDGETS_V2 = Object.freeze({
  maxElements: 32,
  maxRunsPerText: 8,
  maxTypeSteps: 6,
  maxPaletteTokens: 8,
  maxArtboards: 4,
  maxHierarchy: 8,
  maxRisks: 6,
  maxBrandSlots: 8,
  maxReferenceRank: 7,
  maxString: 256,
  maxDirection: 240,
  maxCanvasEdge: 100_000,
});

export type StudioDigestV2 = Sha256Hex;

export type DesignPaletteTokenIdV2 =
  | 'primary' | 'secondary' | 'accent' | 'surface' | 'ink' | 'muted' | 'inverse' | 'highlight';
export type DesignTypeStepIdV2 =
  | 'display' | 'headline' | 'subhead' | 'body' | 'caption' | 'label';
/** The 15 shipped `src/lib/shell/fontCatalog.ts` fallback ids; nothing else is nameable. */
export type DesignFontCatalogIdV2 =
  | 'inter' | 'system-ui' | 'arial' | 'helvetica-neue' | 'verdana' | 'trebuchet'
  | 'georgia' | 'times' | 'palatino' | 'garamond' | 'jetbrains-mono'
  | 'system-mono' | 'courier-new' | 'impact' | 'arial-black';
/** System-shipped colour values — the ADR 0034 "shipped preset value" channel for colour. */
export type DesignSystemColorIdV2 =
  | 'system-white' | 'system-near-white' | 'system-light-grey' | 'system-mid-grey'
  | 'system-dark-grey' | 'system-near-black' | 'system-black' | 'system-ink-blue'
  | 'system-warm-sand' | 'system-deep-teal' | 'system-signal-red' | 'system-forest';
export type DesignElementKindV2 = 'image' | 'shape' | 'text' | 'treatment';
export type DesignShapeGeometryV2 = 'rect' | 'ellipse' | 'line' | 'polygon';
export type DesignFillKindV2 = 'solid' | 'linear-gradient' | 'radial-gradient';
export type DesignStrokeAlignV2 = 'center' | 'inside' | 'outside';
export type DesignStrokeDashV2 = 'solid' | 'dashed' | 'dotted';
export type DesignTextRoleV2 = 'headline' | 'sub' | 'body' | 'caption' | 'cta';
export type DesignTextAlignV2 = 'left' | 'center' | 'right';
export type DesignTextValignV2 = 'top' | 'middle' | 'bottom';
export type DesignTextWrapV2 = 'box' | 'autofit' | 'clip';
export type DesignBlendModeV2 =
  | 'normal' | 'multiply' | 'screen' | 'overlay'
  | 'soft-light' | 'hard-light' | 'darken' | 'lighten';
/** The three shipped Studio looks; the treatment element names one, never an op chain. */
export type DesignLookV2 = 'editorial-contrast' | 'warm-asymmetric' | 'quiet-monochrome';
export type DesignArtboardRoleV2 = 'primary' | 'adaptation';
export type DesignRiskIdV2 =
  | 'low-contrast-risk' | 'text-over-subject' | 'tight-safe-area' | 'long-copy-overflow'
  | 'brand-palette-partial' | 'reference-derived-colour' | 'authored-copy' | 'small-body-size';
export type DesignTextSourceV2 =
  | 'brief-objective' | 'authored'
  | 'brief-required-copy-1' | 'brief-required-copy-2' | 'brief-required-copy-3'
  | 'brief-required-copy-4' | 'brief-required-copy-5' | 'brief-required-copy-6'
  | 'brief-required-copy-7' | 'brief-required-copy-8'
  | 'brief-hierarchy-1' | 'brief-hierarchy-2' | 'brief-hierarchy-3' | 'brief-hierarchy-4'
  | 'brief-hierarchy-5' | 'brief-hierarchy-6' | 'brief-hierarchy-7' | 'brief-hierarchy-8';

/**
 * Shipped system colour values. This table is the ONLY place V2 admits a literal
 * colour, and it is system-authored, reviewed, and frozen — the same standing as
 * a shipped look preset. A provider names an id; it never names a value.
 */
export const DESIGN_SYSTEM_COLORS_V2: Readonly<Record<DesignSystemColorIdV2, string>> = Object.freeze({
  'system-white': '#ffffff',
  'system-near-white': '#f6f6f8',
  'system-light-grey': '#d9dade',
  'system-mid-grey': '#9a9ca5',
  'system-dark-grey': '#4c4e57',
  'system-near-black': '#1c1d21',
  'system-black': '#000000',
  'system-ink-blue': '#245fc7',
  'system-warm-sand': '#d8c3a2',
  'system-deep-teal': '#12595c',
  'system-signal-red': '#c0392b',
  'system-forest': '#2f5d3a',
});

export interface DesignFrameV2 {
  readonly x: number; readonly y: number; readonly width: number; readonly height: number;
}
export type DesignColorSourceV2 =
  | { readonly source: 'brand'; readonly index: number }
  | { readonly source: 'reference'; readonly digest: StudioDigestV2; readonly rank: number }
  | { readonly source: 'system'; readonly id: DesignSystemColorIdV2 };
export type DesignFontRefV2 =
  | { readonly source: 'brand'; readonly index: number }
  | { readonly source: 'catalog'; readonly id: DesignFontCatalogIdV2 };
export interface DesignPaletteTokenV2 {
  readonly id: DesignPaletteTokenIdV2;
  readonly from: DesignColorSourceV2;
  readonly alphaBp: number;
}
export interface DesignPaletteV2 { readonly tokens: readonly DesignPaletteTokenV2[]; }
export interface DesignTypeStepV2 {
  readonly id: DesignTypeStepIdV2;
  readonly sizePm: number;
  readonly lineHeightBp: number;
  readonly trackingBp: number;
  readonly weight: number;
  readonly font: DesignFontRefV2;
}
export interface DesignTypeScaleV2 { readonly steps: readonly DesignTypeStepV2[]; }
export interface DesignGridV2 {
  readonly columns: number; readonly gutterPm: number;
  readonly marginPm: number; readonly baselinePm: number | null;
}
export interface DesignArtboardV2 {
  readonly id: string; readonly role: DesignArtboardRoleV2;
  readonly width: number; readonly height: number;
}
export interface DesignCanvasV2 {
  readonly width: number; readonly height: number;
  readonly artboards: readonly DesignArtboardV2[];
}
export type DesignBackgroundV2 =
  | { readonly kind: 'none' }
  | { readonly kind: 'color'; readonly token: DesignPaletteTokenIdV2 };
export type DesignImageRefV2 =
  | { readonly source: 'document' }
  | { readonly source: 'reference'; readonly digest: StudioDigestV2 };
export type DesignFillV2 =
  | { readonly kind: 'solid'; readonly token: DesignPaletteTokenIdV2; readonly alphaBp: number }
  | {
    readonly kind: 'linear-gradient'; readonly fromToken: DesignPaletteTokenIdV2;
    readonly toToken: DesignPaletteTokenIdV2; readonly angleDeg: number; readonly alphaBp: number;
  }
  | {
    readonly kind: 'radial-gradient'; readonly fromToken: DesignPaletteTokenIdV2;
    readonly toToken: DesignPaletteTokenIdV2; readonly alphaBp: number;
  };
export interface DesignStrokeV2 {
  readonly token: DesignPaletteTokenIdV2; readonly alphaBp: number; readonly widthPm: number;
  readonly align: DesignStrokeAlignV2; readonly dash: DesignStrokeDashV2;
}
export interface DesignTextRunV2 {
  readonly textSource: DesignTextSourceV2;
  /** Non-null exactly when `textSource === 'authored'`; UI badges it as a proposal. */
  readonly authoredText: string | null;
  readonly step: DesignTypeStepIdV2;
  readonly token: DesignPaletteTokenIdV2;
  readonly weightDelta: number;
  readonly italic: boolean;
}
export interface DesignImageElementV2 {
  readonly id: string; readonly kind: 'image'; readonly ref: DesignImageRefV2;
  readonly frame: DesignFrameV2; readonly fit: 'cover' | 'contain';
  readonly focalPm: { readonly x: number; readonly y: number } | null;
  readonly radiusPm: number; readonly opacityBp: number; readonly blend: DesignBlendModeV2;
}
export interface DesignShapeElementV2 {
  readonly id: string; readonly kind: 'shape'; readonly geometry: DesignShapeGeometryV2;
  readonly sides: number | null; readonly frame: DesignFrameV2; readonly radiusPm: number;
  readonly fill: DesignFillV2; readonly stroke: DesignStrokeV2 | null;
  readonly opacityBp: number; readonly blend: DesignBlendModeV2;
}
export interface DesignTextElementV2 {
  readonly id: string; readonly kind: 'text'; readonly role: DesignTextRoleV2;
  readonly frame: DesignFrameV2; readonly align: DesignTextAlignV2;
  readonly valign: DesignTextValignV2; readonly wrap: DesignTextWrapV2;
  readonly maxLines: number | null; readonly runs: readonly DesignTextRunV2[];
  readonly opacityBp: number;
}
export interface DesignTreatmentElementV2 {
  readonly id: string; readonly kind: 'treatment'; readonly look: DesignLookV2;
  readonly opacityBp: number;
}
export type DesignElementV2 =
  | DesignImageElementV2 | DesignShapeElementV2 | DesignTextElementV2 | DesignTreatmentElementV2;
export interface DesignRationaleV2 {
  readonly direction: string;
  readonly hierarchy: readonly string[];
  readonly risks: readonly DesignRiskIdV2[];
}
export interface DesignCandidateSpecV2 {
  readonly version: typeof CREATIVE_STUDIO_V2;
  readonly kind: 'design-candidate-spec-v2';
  readonly briefDigest: StudioDigestV2;
  readonly brandKitDigest: StudioDigestV2 | null;
  readonly referenceBoardDigest: StudioDigestV2;
  readonly source: { readonly sourceDigest: StudioDigestV2; readonly sourceRevision: number };
  readonly directionDigest: StudioDigestV2;
  readonly canvas: DesignCanvasV2;
  readonly grid: DesignGridV2 | null;
  readonly palette: DesignPaletteV2;
  readonly typeScale: DesignTypeScaleV2;
  readonly background: DesignBackgroundV2;
  readonly elements: readonly DesignElementV2[];
  readonly rationale: DesignRationaleV2;
}

const DIGEST = /^[a-f0-9]{64}$/u;
const ID = /^[a-z][a-z0-9-]{0,23}$/u;
const PALETTE_TOKEN_IDS = ['primary', 'secondary', 'accent', 'surface', 'ink', 'muted', 'inverse', 'highlight'] as const;
const TYPE_STEP_IDS = ['display', 'headline', 'subhead', 'body', 'caption', 'label'] as const;
const FONT_CATALOG_IDS = ['inter', 'system-ui', 'arial', 'helvetica-neue', 'verdana', 'trebuchet', 'georgia', 'times', 'palatino', 'garamond', 'jetbrains-mono', 'system-mono', 'courier-new', 'impact', 'arial-black'] as const;
const SYSTEM_COLOR_IDS = ['system-white', 'system-near-white', 'system-light-grey', 'system-mid-grey', 'system-dark-grey', 'system-near-black', 'system-black', 'system-ink-blue', 'system-warm-sand', 'system-deep-teal', 'system-signal-red', 'system-forest'] as const;
const GEOMETRIES = ['rect', 'ellipse', 'line', 'polygon'] as const;
const STROKE_ALIGNS = ['center', 'inside', 'outside'] as const;
const STROKE_DASHES = ['solid', 'dashed', 'dotted'] as const;
const TEXT_ROLES = ['headline', 'sub', 'body', 'caption', 'cta'] as const;
const TEXT_ALIGNS = ['left', 'center', 'right'] as const;
const TEXT_VALIGNS = ['top', 'middle', 'bottom'] as const;
const TEXT_WRAPS = ['box', 'autofit', 'clip'] as const;
const BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'hard-light', 'darken', 'lighten'] as const;
const LOOKS = ['editorial-contrast', 'warm-asymmetric', 'quiet-monochrome'] as const;
const ARTBOARD_ROLES = ['primary', 'adaptation'] as const;
const RISK_IDS = ['low-contrast-risk', 'text-over-subject', 'tight-safe-area', 'long-copy-overflow', 'brand-palette-partial', 'reference-derived-colour', 'authored-copy', 'small-body-size'] as const;
const TEXT_SOURCES = [
  'brief-objective', 'authored',
  'brief-required-copy-1', 'brief-required-copy-2', 'brief-required-copy-3', 'brief-required-copy-4',
  'brief-required-copy-5', 'brief-required-copy-6', 'brief-required-copy-7', 'brief-required-copy-8',
  'brief-hierarchy-1', 'brief-hierarchy-2', 'brief-hierarchy-3', 'brief-hierarchy-4',
  'brief-hierarchy-5', 'brief-hierarchy-6', 'brief-hierarchy-7', 'brief-hierarchy-8',
] as const;

export const DESIGN_PALETTE_TOKEN_IDS_V2: readonly DesignPaletteTokenIdV2[] = Object.freeze([...PALETTE_TOKEN_IDS]);
export const DESIGN_TYPE_STEP_IDS_V2: readonly DesignTypeStepIdV2[] = Object.freeze([...TYPE_STEP_IDS]);
export const DESIGN_FONT_CATALOG_IDS_V2: readonly DesignFontCatalogIdV2[] = Object.freeze([...FONT_CATALOG_IDS]);
export const DESIGN_SYSTEM_COLOR_IDS_V2: readonly DesignSystemColorIdV2[] = Object.freeze([...SYSTEM_COLOR_IDS]);
export const DESIGN_RISK_IDS_V2: readonly DesignRiskIdV2[] = Object.freeze([...RISK_IDS]);
export const DESIGN_TEXT_SOURCES_V2: readonly DesignTextSourceV2[] = Object.freeze([...TEXT_SOURCES]);
export const DESIGN_LOOKS_V2: readonly DesignLookV2[] = Object.freeze([...LOOKS]);

function oneOf<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === 'string' && values.includes(value as T);
}
function digest(value: unknown): value is StudioDigestV2 {
  return typeof value === 'string' && DIGEST.test(value);
}
function identifier(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}
function text(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum
    && !/[\u0000-\u001f\u007f]/u.test(value);
}
function integer(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}
/** Permille coordinate: bounded, quantized, never repaired toward a bound. */
function unit(value: unknown, minimum: number): value is number {
  return integer(value, minimum, DESIGN_LAYOUT_UNITS_V2) && value % DESIGN_LAYOUT_QUANTUM_V2 === 0;
}
function bp(value: unknown, minimum: number, maximum: number): value is number {
  return integer(value, minimum, maximum);
}
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(value); }
function denseOutput<T>(): T[] { return []; }
function defineDense<T>(output: T[], index: number, value: T): void {
  Object.defineProperty(output, String(index), { value, enumerable: true, writable: false, configurable: false });
}
function freezeDense<T>(output: T[]): readonly T[] { return Object.freeze(output); }

function frame(value: unknown): DesignFrameV2 | null {
  const r = readExactDataRecord(value, { required: ['x', 'y', 'width', 'height'] });
  if (!r || !unit(r.x, 0) || !unit(r.y, 0)
    || !unit(r.width, DESIGN_LAYOUT_QUANTUM_V2) || !unit(r.height, DESIGN_LAYOUT_QUANTUM_V2)) return null;
  if (r.x + r.width > DESIGN_LAYOUT_UNITS_V2 || r.y + r.height > DESIGN_LAYOUT_UNITS_V2) return null;
  return frozen({ x: r.x, y: r.y, width: r.width, height: r.height });
}

function colorSource(value: unknown): DesignColorSourceV2 | null {
  const brand = readExactDataRecord(value, { required: ['source', 'index'] });
  if (brand && brand.source === 'brand') {
    return integer(brand.index, 0, DESIGN_SPEC_BUDGETS_V2.maxBrandSlots - 1)
      ? frozen({ source: 'brand' as const, index: brand.index }) : null;
  }
  const reference = readExactDataRecord(value, { required: ['source', 'digest', 'rank'] });
  if (reference && reference.source === 'reference') {
    return digest(reference.digest) && integer(reference.rank, 0, DESIGN_SPEC_BUDGETS_V2.maxReferenceRank)
      ? frozen({ source: 'reference' as const, digest: reference.digest, rank: reference.rank }) : null;
  }
  const system = readExactDataRecord(value, { required: ['source', 'id'] });
  if (system && system.source === 'system') {
    return oneOf(system.id, SYSTEM_COLOR_IDS) ? frozen({ source: 'system' as const, id: system.id }) : null;
  }
  return null;
}

function fontRef(value: unknown): DesignFontRefV2 | null {
  const brand = readExactDataRecord(value, { required: ['source', 'index'] });
  if (brand && brand.source === 'brand') {
    return integer(brand.index, 0, DESIGN_SPEC_BUDGETS_V2.maxBrandSlots - 1)
      ? frozen({ source: 'brand' as const, index: brand.index }) : null;
  }
  const catalog = readExactDataRecord(value, { required: ['source', 'id'] });
  if (catalog && catalog.source === 'catalog') {
    return oneOf(catalog.id, FONT_CATALOG_IDS) ? frozen({ source: 'catalog' as const, id: catalog.id }) : null;
  }
  return null;
}

function paletteToken(value: unknown): DesignPaletteTokenV2 | null {
  const r = readExactDataRecord(value, { required: ['id', 'from', 'alphaBp'] });
  const from = r && colorSource(r.from);
  return r && oneOf(r.id, PALETTE_TOKEN_IDS) && from && bp(r.alphaBp, 0, 10_000)
    ? frozen({ id: r.id, from, alphaBp: r.alphaBp }) : null;
}

function palette(value: unknown): DesignPaletteV2 | null {
  const r = readExactDataRecord(value, { required: ['tokens'] });
  const values = r && readDenseDataArray(r.tokens, DESIGN_SPEC_BUDGETS_V2.maxPaletteTokens);
  if (!r || !values || values.length === 0) return null;
  const tokens = denseOutput<DesignPaletteTokenV2>();
  const seen = new Set<DesignPaletteTokenIdV2>();
  for (let index = 0; index < values.length; index += 1) {
    const parsed = paletteToken(values[index]);
    if (!parsed || seen.has(parsed.id)) return null;
    seen.add(parsed.id);
    defineDense(tokens, index, parsed);
  }
  return frozen({ tokens: freezeDense(tokens) });
}

function typeStep(value: unknown): DesignTypeStepV2 | null {
  const r = readExactDataRecord(value, { required: ['id', 'sizePm', 'lineHeightBp', 'trackingBp', 'weight', 'font'] });
  const font = r && fontRef(r.font);
  return r && oneOf(r.id, TYPE_STEP_IDS) && unit(r.sizePm, DESIGN_LAYOUT_QUANTUM_V2)
    && bp(r.lineHeightBp, 5_000, 30_000) && bp(r.trackingBp, -2_000, 2_000)
    && integer(r.weight, 100, 900) && r.weight % 100 === 0 && font
    ? frozen({ id: r.id, sizePm: r.sizePm, lineHeightBp: r.lineHeightBp, trackingBp: r.trackingBp, weight: r.weight, font })
    : null;
}

function typeScale(value: unknown): DesignTypeScaleV2 | null {
  const r = readExactDataRecord(value, { required: ['steps'] });
  const values = r && readDenseDataArray(r.steps, DESIGN_SPEC_BUDGETS_V2.maxTypeSteps);
  if (!r || !values || values.length === 0) return null;
  const steps = denseOutput<DesignTypeStepV2>();
  const seen = new Set<DesignTypeStepIdV2>();
  for (let index = 0; index < values.length; index += 1) {
    const parsed = typeStep(values[index]);
    if (!parsed || seen.has(parsed.id)) return null;
    seen.add(parsed.id);
    defineDense(steps, index, parsed);
  }
  return frozen({ steps: freezeDense(steps) });
}

function grid(value: unknown): DesignGridV2 | null {
  if (value === null) return null;
  const r = readExactDataRecord(value, { required: ['columns', 'gutterPm', 'marginPm', 'baselinePm'] });
  if (!r || !integer(r.columns, 1, 12) || !unit(r.gutterPm, 0) || !unit(r.marginPm, 0)) return null;
  if (!(r.baselinePm === null || unit(r.baselinePm, DESIGN_LAYOUT_QUANTUM_V2))) return null;
  // Margins must leave a usable measure; two margins plus one gutter cannot fill the canvas.
  if (r.marginPm * 2 + r.gutterPm >= DESIGN_LAYOUT_UNITS_V2) return null;
  return frozen({ columns: r.columns, gutterPm: r.gutterPm, marginPm: r.marginPm, baselinePm: r.baselinePm });
}

function artboard(value: unknown): DesignArtboardV2 | null {
  const r = readExactDataRecord(value, { required: ['id', 'role', 'width', 'height'] });
  return r && identifier(r.id) && oneOf(r.role, ARTBOARD_ROLES)
    && integer(r.width, 1, DESIGN_SPEC_BUDGETS_V2.maxCanvasEdge)
    && integer(r.height, 1, DESIGN_SPEC_BUDGETS_V2.maxCanvasEdge)
    ? frozen({ id: r.id, role: r.role, width: r.width, height: r.height }) : null;
}

function canvas(value: unknown): DesignCanvasV2 | null {
  const r = readExactDataRecord(value, { required: ['width', 'height', 'artboards'] });
  const values = r && readDenseDataArray(r.artboards, DESIGN_SPEC_BUDGETS_V2.maxArtboards);
  if (!r || !values || !integer(r.width, 1, DESIGN_SPEC_BUDGETS_V2.maxCanvasEdge)
    || !integer(r.height, 1, DESIGN_SPEC_BUDGETS_V2.maxCanvasEdge)) return null;
  const artboards = denseOutput<DesignArtboardV2>();
  const seen = new Set<string>();
  let primaries = 0;
  for (let index = 0; index < values.length; index += 1) {
    const parsed = artboard(values[index]);
    if (!parsed || seen.has(parsed.id)) return null;
    seen.add(parsed.id);
    if (parsed.role === 'primary') primaries += 1;
    defineDense(artboards, index, parsed);
  }
  // Declared artboards must name exactly one primary; an empty list means "the canvas is the board".
  if (values.length > 0 && primaries !== 1) return null;
  return frozen({ width: r.width, height: r.height, artboards: freezeDense(artboards) });
}

function background(value: unknown): DesignBackgroundV2 | null {
  const none = readExactDataRecord(value, { required: ['kind'] });
  if (none && none.kind === 'none') return frozen({ kind: 'none' as const });
  const color = readExactDataRecord(value, { required: ['kind', 'token'] });
  if (color && color.kind === 'color') {
    return oneOf(color.token, PALETTE_TOKEN_IDS) ? frozen({ kind: 'color' as const, token: color.token }) : null;
  }
  return null;
}

function imageRef(value: unknown): DesignImageRefV2 | null {
  const document = readExactDataRecord(value, { required: ['source'] });
  if (document && document.source === 'document') return frozen({ source: 'document' as const });
  const reference = readExactDataRecord(value, { required: ['source', 'digest'] });
  if (reference && reference.source === 'reference') {
    return digest(reference.digest) ? frozen({ source: 'reference' as const, digest: reference.digest }) : null;
  }
  return null;
}

function fill(value: unknown): DesignFillV2 | null {
  const solid = readExactDataRecord(value, { required: ['kind', 'token', 'alphaBp'] });
  if (solid && solid.kind === 'solid') {
    return oneOf(solid.token, PALETTE_TOKEN_IDS) && bp(solid.alphaBp, 0, 10_000)
      ? frozen({ kind: 'solid' as const, token: solid.token, alphaBp: solid.alphaBp }) : null;
  }
  const linear = readExactDataRecord(value, { required: ['kind', 'fromToken', 'toToken', 'angleDeg', 'alphaBp'] });
  if (linear && linear.kind === 'linear-gradient') {
    return oneOf(linear.fromToken, PALETTE_TOKEN_IDS) && oneOf(linear.toToken, PALETTE_TOKEN_IDS)
      && integer(linear.angleDeg, 0, 359) && bp(linear.alphaBp, 0, 10_000)
      ? frozen({
        kind: 'linear-gradient' as const, fromToken: linear.fromToken, toToken: linear.toToken,
        angleDeg: linear.angleDeg, alphaBp: linear.alphaBp,
      }) : null;
  }
  const radial = readExactDataRecord(value, { required: ['kind', 'fromToken', 'toToken', 'alphaBp'] });
  if (radial && radial.kind === 'radial-gradient') {
    return oneOf(radial.fromToken, PALETTE_TOKEN_IDS) && oneOf(radial.toToken, PALETTE_TOKEN_IDS)
      && bp(radial.alphaBp, 0, 10_000)
      ? frozen({
        kind: 'radial-gradient' as const, fromToken: radial.fromToken,
        toToken: radial.toToken, alphaBp: radial.alphaBp,
      }) : null;
  }
  return null;
}

function stroke(value: unknown): DesignStrokeV2 | null {
  if (value === null) return null;
  const r = readExactDataRecord(value, { required: ['token', 'alphaBp', 'widthPm', 'align', 'dash'] });
  return r && oneOf(r.token, PALETTE_TOKEN_IDS) && bp(r.alphaBp, 0, 10_000)
    && unit(r.widthPm, DESIGN_LAYOUT_QUANTUM_V2) && oneOf(r.align, STROKE_ALIGNS) && oneOf(r.dash, STROKE_DASHES)
    ? frozen({ token: r.token, alphaBp: r.alphaBp, widthPm: r.widthPm, align: r.align, dash: r.dash }) : null;
}

function textRun(value: unknown): DesignTextRunV2 | null {
  const r = readExactDataRecord(value, { required: ['textSource', 'authoredText', 'step', 'token', 'weightDelta', 'italic'] });
  if (!r || !oneOf(r.textSource, TEXT_SOURCES) || !oneOf(r.step, TYPE_STEP_IDS)
    || !oneOf(r.token, PALETTE_TOKEN_IDS) || !integer(r.weightDelta, -300, 300)
    || r.weightDelta % 100 !== 0 || typeof r.italic !== 'boolean') return null;
  // Authored copy is admitted but must be declared: the flag is what the UI badges.
  const authored = r.textSource === 'authored';
  if (authored !== (r.authoredText !== null)) return null;
  if (authored && !text(r.authoredText, DESIGN_SPEC_BUDGETS_V2.maxString)) return null;
  return frozen({
    textSource: r.textSource, authoredText: authored ? (r.authoredText as string) : null,
    step: r.step, token: r.token, weightDelta: r.weightDelta, italic: r.italic,
  });
}

function imageElement(value: unknown): DesignImageElementV2 | null {
  const r = readExactDataRecord(value, { required: ['id', 'kind', 'ref', 'frame', 'fit', 'focalPm', 'radiusPm', 'opacityBp', 'blend'] });
  if (!r || r.kind !== 'image') return null;
  const ref = imageRef(r.ref);
  const box = frame(r.frame);
  if (!identifier(r.id) || !ref || !box || !oneOf(r.fit, ['cover', 'contain'] as const)
    || !unit(r.radiusPm, 0) || !bp(r.opacityBp, 0, 10_000) || !oneOf(r.blend, BLEND_MODES)) return null;
  let focalPm: { readonly x: number; readonly y: number } | null = null;
  if (r.focalPm !== null) {
    const focal = readExactDataRecord(r.focalPm, { required: ['x', 'y'] });
    if (!focal || !unit(focal.x, 0) || !unit(focal.y, 0)) return null;
    focalPm = frozen({ x: focal.x, y: focal.y });
  }
  return frozen({ id: r.id, kind: 'image' as const, ref, frame: box, fit: r.fit, focalPm, radiusPm: r.radiusPm, opacityBp: r.opacityBp, blend: r.blend });
}

function shapeElement(value: unknown): DesignShapeElementV2 | null {
  const r = readExactDataRecord(value, { required: ['id', 'kind', 'geometry', 'sides', 'frame', 'radiusPm', 'fill', 'stroke', 'opacityBp', 'blend'] });
  if (!r || r.kind !== 'shape') return null;
  const box = frame(r.frame);
  const paint = fill(r.fill);
  if (!identifier(r.id) || !oneOf(r.geometry, GEOMETRIES) || !box || !paint
    || !unit(r.radiusPm, 0) || !bp(r.opacityBp, 0, 10_000) || !oneOf(r.blend, BLEND_MODES)) return null;
  // `sides` belongs to polygons and to nothing else — absent is not "defaulted".
  if (r.geometry === 'polygon') { if (!integer(r.sides, 3, 12)) return null; } else if (r.sides !== null) return null;
  const line = r.stroke === null ? null : stroke(r.stroke);
  if (r.stroke !== null && !line) return null;
  return frozen({
    id: r.id, kind: 'shape' as const, geometry: r.geometry,
    sides: r.geometry === 'polygon' ? (r.sides as number) : null,
    frame: box, radiusPm: r.radiusPm, fill: paint, stroke: line, opacityBp: r.opacityBp, blend: r.blend,
  });
}

function textElement(value: unknown): DesignTextElementV2 | null {
  const r = readExactDataRecord(value, { required: ['id', 'kind', 'role', 'frame', 'align', 'valign', 'wrap', 'maxLines', 'runs', 'opacityBp'] });
  if (!r || r.kind !== 'text') return null;
  const box = frame(r.frame);
  const values = readDenseDataArray(r.runs, DESIGN_SPEC_BUDGETS_V2.maxRunsPerText);
  if (!identifier(r.id) || !oneOf(r.role, TEXT_ROLES) || !box || !oneOf(r.align, TEXT_ALIGNS)
    || !oneOf(r.valign, TEXT_VALIGNS) || !oneOf(r.wrap, TEXT_WRAPS) || !bp(r.opacityBp, 0, 10_000)
    || !values || values.length === 0) return null;
  if (!(r.maxLines === null || integer(r.maxLines, 1, 64))) return null;
  const runs = denseOutput<DesignTextRunV2>();
  for (let index = 0; index < values.length; index += 1) {
    const parsed = textRun(values[index]);
    if (!parsed) return null;
    defineDense(runs, index, parsed);
  }
  return frozen({
    id: r.id, kind: 'text' as const, role: r.role, frame: box, align: r.align, valign: r.valign,
    wrap: r.wrap, maxLines: r.maxLines, runs: freezeDense(runs), opacityBp: r.opacityBp,
  });
}

function treatmentElement(value: unknown): DesignTreatmentElementV2 | null {
  const r = readExactDataRecord(value, { required: ['id', 'kind', 'look', 'opacityBp'] });
  if (!r || r.kind !== 'treatment') return null;
  return identifier(r.id) && oneOf(r.look, LOOKS) && bp(r.opacityBp, 0, 10_000)
    ? frozen({ id: r.id, kind: 'treatment' as const, look: r.look, opacityBp: r.opacityBp }) : null;
}

function designElement(value: unknown): DesignElementV2 | null {
  return imageElement(value) ?? shapeElement(value) ?? textElement(value) ?? treatmentElement(value);
}

function rationale(value: unknown): DesignRationaleV2 | null {
  const r = readExactDataRecord(value, { required: ['direction', 'hierarchy', 'risks'] });
  const hierarchyValues = r && readDenseDataArray(r.hierarchy, DESIGN_SPEC_BUDGETS_V2.maxHierarchy);
  const riskValues = r && readDenseDataArray(r.risks, DESIGN_SPEC_BUDGETS_V2.maxRisks);
  if (!r || !text(r.direction, DESIGN_SPEC_BUDGETS_V2.maxDirection) || !hierarchyValues || !riskValues) return null;
  const hierarchy = denseOutput<string>();
  const seenHierarchy = new Set<string>();
  for (let index = 0; index < hierarchyValues.length; index += 1) {
    const entry = hierarchyValues[index];
    if (!identifier(entry) || seenHierarchy.has(entry)) return null;
    seenHierarchy.add(entry);
    defineDense(hierarchy, index, entry);
  }
  const risks = denseOutput<DesignRiskIdV2>();
  const seenRisks = new Set<DesignRiskIdV2>();
  for (let index = 0; index < riskValues.length; index += 1) {
    const entry = riskValues[index];
    if (!oneOf(entry, RISK_IDS) || seenRisks.has(entry)) return null;
    seenRisks.add(entry);
    defineDense(risks, index, entry);
  }
  return frozen({ direction: r.direction, hierarchy: freezeDense(hierarchy), risks: freezeDense(risks) });
}

/** Every palette-token reference an element makes, for the closure check below. */
function collectTokenReferences(element: DesignElementV2, out: Set<DesignPaletteTokenIdV2>): void {
  if (element.kind === 'shape') {
    if (element.fill.kind === 'solid') out.add(element.fill.token);
    else { out.add(element.fill.fromToken); out.add(element.fill.toToken); }
    if (element.stroke) out.add(element.stroke.token);
    return;
  }
  if (element.kind === 'text') for (const run of element.runs) out.add(run.token);
}

/**
 * A specification is admitted only when it is closed and coherent:
 *
 * - element ids are unique (findings and critiques address elements by id);
 * - array order IS z-order, and a treatment — being document-wide — may appear
 *   at most once and only last;
 * - every palette token, type step and image reference an element names exists
 *   inside this same specification, so a spec can never depend on ambient state;
 * - `rationale.hierarchy` names text elements that exist.
 *
 * Coherent is not the same as tasteful, and this parser deliberately does not
 * police composition — that is what the DT3 evaluators measure. Refusal is
 * whole-spec; nothing is reordered, deduplicated, clamped, or defaulted.
 */
export function parseDesignCandidateSpecV2(value: unknown): DesignCandidateSpecV2 | null {
  const r = readExactDataRecord(value, {
    required: ['version', 'kind', 'briefDigest', 'brandKitDigest', 'referenceBoardDigest', 'source',
      'directionDigest', 'canvas', 'grid', 'palette', 'typeScale', 'background', 'elements', 'rationale'],
  });
  if (!r || r.version !== CREATIVE_STUDIO_V2 || r.kind !== 'design-candidate-spec-v2') return null;
  const binding = readExactDataRecord(r.source, { required: ['sourceDigest', 'sourceRevision'] });
  if (!binding || !digest(binding.sourceDigest) || !integer(binding.sourceRevision, 0, Number.MAX_SAFE_INTEGER)) return null;
  if (!digest(r.briefDigest) || !(r.brandKitDigest === null || digest(r.brandKitDigest))
    || !digest(r.referenceBoardDigest) || !digest(r.directionDigest)) return null;
  const board = canvas(r.canvas);
  const layoutGrid = r.grid === null ? null : grid(r.grid);
  if (r.grid !== null && !layoutGrid) return null;
  const tokens = palette(r.palette);
  const scale = typeScale(r.typeScale);
  const ground = background(r.background);
  const story = rationale(r.rationale);
  const values = readDenseDataArray(r.elements, DESIGN_SPEC_BUDGETS_V2.maxElements);
  if (!board || !tokens || !scale || !ground || !story || !values || values.length === 0) return null;

  const elements = denseOutput<DesignElementV2>();
  const ids = new Set<string>();
  const textIds = new Set<string>();
  const referencedTokens = new Set<DesignPaletteTokenIdV2>();
  const referencedSteps = new Set<DesignTypeStepIdV2>();
  let treatments = 0;
  for (let index = 0; index < values.length; index += 1) {
    const parsed = designElement(values[index]);
    if (!parsed || ids.has(parsed.id)) return null;
    ids.add(parsed.id);
    if (parsed.kind === 'treatment') {
      treatments += 1;
      // Document-wide: at most one, and it is the top of the stack.
      if (treatments > 1 || index !== values.length - 1) return null;
    }
    if (parsed.kind === 'text') {
      textIds.add(parsed.id);
      for (const run of parsed.runs) referencedSteps.add(run.step);
    }
    collectTokenReferences(parsed, referencedTokens);
    defineDense(elements, index, parsed);
  }

  const declaredTokens = new Set(tokens.tokens.map((token) => token.id));
  if (ground.kind === 'color') referencedTokens.add(ground.token);
  for (const token of referencedTokens) if (!declaredTokens.has(token)) return null;
  const declaredSteps = new Set(scale.steps.map((step) => step.id));
  for (const step of referencedSteps) if (!declaredSteps.has(step)) return null;
  for (const id of story.hierarchy) if (!textIds.has(id)) return null;

  return frozen({
    version: CREATIVE_STUDIO_V2, kind: 'design-candidate-spec-v2' as const,
    briefDigest: r.briefDigest, brandKitDigest: r.brandKitDigest,
    referenceBoardDigest: r.referenceBoardDigest,
    source: frozen({ sourceDigest: binding.sourceDigest, sourceRevision: binding.sourceRevision }),
    directionDigest: r.directionDigest, canvas: board, grid: layoutGrid, palette: tokens,
    typeScale: scale, background: ground, elements: freezeDense(elements), rationale: story,
  });
}

export function canonicalDesignCandidateSpecV2(value: unknown): string {
  const parsed = parseDesignCandidateSpecV2(value);
  if (!parsed) throw new TypeError('Invalid Design Spec V2 artifact.');
  return canonicalStableJson(parsed, AUTOMATION_CORE_BUDGETS.parser);
}

export async function digestDesignCandidateSpecV2(value: unknown): Promise<StudioDigestV2> {
  return digestCanonicalJson(
    JSON.parse(canonicalDesignCandidateSpecV2(value)),
    AUTOMATION_CORE_BUDGETS.parser,
    { domain: CREATIVE_STUDIO_V2 },
  );
}

/**
 * Resolve a system colour id to its shipped literal. Exported because the
 * compiler (DT1) and the evaluators (DT3) both need the same table and must not
 * grow private copies that can drift.
 */
export function resolveDesignSystemColorV2(id: DesignSystemColorIdV2): string {
  return DESIGN_SYSTEM_COLORS_V2[id];
}
