/**
 * Design Spec V2 resolution (DT1 of the Designer Team program).
 *
 * ADR 0040's load-bearing rule is that a V2 specification **references** values
 * and never invents them: a colour is a brand slot, a rank in a reference
 * image's locally extracted palette, or a shipped system id; a font is a brand
 * slot or a shipped catalog id; a line of copy is a brief slot or declared
 * `authored`. That rule buys nothing unless something enforces it at the moment
 * the spec becomes pixels, and this module is that moment.
 *
 * The whole module is therefore built around one behaviour:
 *
 *   **A reference that does not resolve against THIS context refuses.**
 *
 * It never falls back to a default colour, a default font stack, or an empty
 * string. A spec authored against one brand kit must not silently render
 * against another — a silent fallback would turn "the brand kit was missing"
 * into "the poster is off-brand and nobody can tell why", which is precisely the
 * failure ADR 0040 exists to prevent. It also means a spec that has escaped its
 * context cannot reconstruct brand values: without the kit there is nothing to
 * render.
 *
 * Everything here is pure. No capability, no port, no provider import, no I/O,
 * no clock, no randomness. Given the same reference and the same context it
 * returns the same value forever.
 */
import { FALLBACK_FONT_CATALOG } from '@/lib/shell/fontCatalog';
import type { BrandKitFactsV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';
import type { ReferenceFactsV1 } from '@/lib/automation/studio/references/referenceFacts';
import type { StudioRgba8PixelsV1 } from '@/lib/automation/studio/coverCrop';
import {
  resolveDesignSystemColorV2,
  type DesignColorSourceV2,
  type DesignFontCatalogIdV2,
  type DesignFontRefV2,
  type DesignTextRunV2,
  type DesignTextSourceV2,
  type StudioDigestV2,
} from './designSpecV2';

export const DESIGN_RESOLUTION_V2 = 'design-resolution-v2' as const;

/**
 * Everything a V2 specification needs to become values, and nothing else.
 *
 * `referencePixels` sits beside `referenceFacts` rather than being fetched later
 * because the compiler has to be able to refuse an image element whose reference
 * has no pixels *before* a byte of render budget is spent — the same reason V1's
 * compiler enforces the preparation limits rather than leaving them to the
 * preparer. Both maps are keyed by the reference board digest the spec names.
 */
export interface DesignResolutionContextV2 {
  readonly kit: BrandKitFactsV1 | null;
  readonly referenceFacts: ReadonlyMap<StudioDigestV2, ReferenceFactsV1>;
  readonly referencePixels: ReadonlyMap<StudioDigestV2, StudioRgba8PixelsV1>;
}

/**
 * The brief fields V2 copy can name. Deliberately a structural subset of
 * `CreativeStudioBriefV1` rather than the whole brief: resolution needs three
 * string lists, and taking the whole record would let a later change to an
 * unrelated brief field look like it mattered here.
 */
export interface DesignCopySourceV2 {
  readonly objective: string;
  readonly hierarchy: readonly string[];
  readonly requiredCopy: readonly string[];
}

/** Copies the caller's maps so a context cannot change under a compile. */
export function createDesignResolutionContextV2(input: Readonly<{
  readonly kit: BrandKitFactsV1 | null;
  readonly referenceFacts?: Iterable<readonly [StudioDigestV2, ReferenceFactsV1]>;
  readonly referencePixels?: Iterable<readonly [StudioDigestV2, StudioRgba8PixelsV1]>;
}>): DesignResolutionContextV2 {
  return Object.freeze({
    kit: input.kit,
    referenceFacts: new Map(input.referenceFacts ?? []),
    referencePixels: new Map(input.referencePixels ?? []),
  });
}

const HEX = /^#[0-9a-f]{6}$/u;

/**
 * A brand-kit slot holds whatever DT4's editor panel put there, so it is
 * untrusted here. Case is representation and is canonicalized; anything that is
 * not six hex digits is refused rather than repaired, because a half-understood
 * colour would paint something the operator never chose.
 */
function normalizedHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const candidate = value.toLowerCase();
  return HEX.test(candidate) ? candidate : null;
}

/**
 * Resolve one colour reference to a literal.
 *
 * The three arms are the three arms of `DesignColorSourceV2` and there is no
 * fourth: a brand slot the kit does not hold, a reference digest the board does
 * not carry, or a palette rank the reference's extracted palette does not reach
 * are all `null`. `null` is not "use grey" — every caller turns it into a
 * whole-spec refusal.
 */
export function resolveDesignColorV2(
  source: DesignColorSourceV2,
  context: DesignResolutionContextV2,
): string | null {
  if (source.source === 'system') return resolveDesignSystemColorV2(source.id);
  if (source.source === 'brand') {
    return context.kit ? normalizedHex(context.kit.colors[source.index]) : null;
  }
  const facts = context.referenceFacts.get(source.digest);
  const entry = facts?.palette[source.rank];
  // The rank is an index into a covering order, so rank 3 of a two-entry palette
  // is a spec that outran its own reference rather than one to be clamped to 1.
  return entry && entry.rank === source.rank ? normalizedHex(entry.hex) : null;
}

/**
 * The shipped catalog is the single source of truth for what a catalog id means.
 * Keeping a private copy of fifteen CSS stacks here would be one table too many:
 * the day `fontCatalog.ts` retunes a fallback chain, a copy would keep rendering
 * the old one and nothing would say so.
 */
const CATALOG_BY_ID = new Map<string, string>(
  FALLBACK_FONT_CATALOG.map((entry) => [entry.id, entry.value] as const),
);

/** Resolve one font reference to a complete CSS font stack. */
export function resolveDesignFontV2(
  ref: DesignFontRefV2,
  context: DesignResolutionContextV2,
): string | null {
  if (ref.source === 'brand') {
    const family = context.kit?.fontFamilies[ref.index];
    return typeof family === 'string' && family.trim().length > 0 ? family : null;
  }
  return CATALOG_BY_ID.get(catalogEntryId(ref.id)) ?? null;
}

/** The catalog namespaces its fallback ids; V2 names the bare id. */
function catalogEntryId(id: DesignFontCatalogIdV2): string {
  return `fallback:${id}`;
}

/**
 * Where each text source reads from, as an exhaustive record.
 *
 * A `Record` keyed by the union rather than a chain of string comparisons is the
 * point: DT0 pinned eighteen sources, and the day a nineteenth is added this
 * file stops compiling instead of silently resolving it to nothing. `index` is
 * zero-based into the named list; `objective` and `authored` ignore it.
 */
const COPY_SLOTS: Readonly<Record<DesignTextSourceV2, Readonly<{
  readonly list: 'objective' | 'hierarchy' | 'requiredCopy' | 'authored';
  readonly index: number;
}>>> = Object.freeze({
  'brief-objective': Object.freeze({ list: 'objective' as const, index: 0 }),
  authored: Object.freeze({ list: 'authored' as const, index: 0 }),
  'brief-required-copy-1': Object.freeze({ list: 'requiredCopy' as const, index: 0 }),
  'brief-required-copy-2': Object.freeze({ list: 'requiredCopy' as const, index: 1 }),
  'brief-required-copy-3': Object.freeze({ list: 'requiredCopy' as const, index: 2 }),
  'brief-required-copy-4': Object.freeze({ list: 'requiredCopy' as const, index: 3 }),
  'brief-required-copy-5': Object.freeze({ list: 'requiredCopy' as const, index: 4 }),
  'brief-required-copy-6': Object.freeze({ list: 'requiredCopy' as const, index: 5 }),
  'brief-required-copy-7': Object.freeze({ list: 'requiredCopy' as const, index: 6 }),
  'brief-required-copy-8': Object.freeze({ list: 'requiredCopy' as const, index: 7 }),
  'brief-hierarchy-1': Object.freeze({ list: 'hierarchy' as const, index: 0 }),
  'brief-hierarchy-2': Object.freeze({ list: 'hierarchy' as const, index: 1 }),
  'brief-hierarchy-3': Object.freeze({ list: 'hierarchy' as const, index: 2 }),
  'brief-hierarchy-4': Object.freeze({ list: 'hierarchy' as const, index: 3 }),
  'brief-hierarchy-5': Object.freeze({ list: 'hierarchy' as const, index: 4 }),
  'brief-hierarchy-6': Object.freeze({ list: 'hierarchy' as const, index: 5 }),
  'brief-hierarchy-7': Object.freeze({ list: 'hierarchy' as const, index: 6 }),
  'brief-hierarchy-8': Object.freeze({ list: 'hierarchy' as const, index: 7 }),
});

/**
 * Resolve one run's copy.
 *
 * A brief slot the brief does not fill is refused rather than dropped: a
 * headline that silently loses its second line is a design the operator never
 * approved, and the compile has to say so. `authored` copy is carried through as
 * the parser bound it — the grammar already guarantees `authoredText` is
 * non-null exactly when the source is `authored`, and the UI badges it as a
 * proposal rather than promoting it.
 */
export function resolveDesignCopyV2(
  run: DesignTextRunV2,
  brief: DesignCopySourceV2,
): string | null {
  const slot = COPY_SLOTS[run.textSource];
  if (slot.list === 'authored') return run.authoredText;
  const value = slot.list === 'objective' ? brief.objective : brief[slot.list][slot.index];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * `#rrggbbaa` when the token is not fully opaque, `#rrggbb` when it is.
 *
 * Six digits for an opaque colour is not cosmetic: it is what keeps a V2 text
 * layer byte-identical to a hand-authored one, and what keeps the CSS/SVG
 * handoff emitting the short form everybody reads.
 */
export function designColorWithAlphaV2(hex: string, alphaBp: number): string {
  if (alphaBp >= 10_000) return hex;
  const byte = Math.round((Math.max(0, alphaBp) * 255) / 10_000);
  return `${hex}${byte.toString(16).padStart(2, '0')}`;
}
