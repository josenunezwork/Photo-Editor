/**
 * The four shared copy formatters (SHAPE1 lane S-C).
 *
 * One idea had three spellings in this tree: 31 ASCII `x` dimension strings against 38 `×`, 9
 * ASCII `->` against 36 `→`, and 54 bare `+ ' layers'` plurals against six private plural helpers
 * that were never shared. None of it was a rendering difference a user could ask about; all of it
 * was reviewer attention spent re-deciding a settled question every round.
 *
 * So the decision lives here once, and `scripts/check-ui-contract.ts` rules 14-16 keep the old
 * spellings from coming back. AGENTS.md §Copy conventions states the three rules in prose.
 *
 * Layering: `src/lib/shell` is importable from every `src/lib/**` and `src/ui/**` site. The two
 * `src/engine/**` error strings spell the glyph inline — the engine does not import `@/lib/shell`.
 */

/**
 * `'1920 × 1080 px'`, or `'1920 × 1080'` with `unit: ''`.
 *
 * ROUNDING IS THE CALLER'S. Every call site that needs it already rounds, and each one rounds
 * differently on purpose: `dimensions.ts` clamps to at least 1 px because a zero-pixel canvas is
 * not a canvas, `documentStats.ts` reports the stored integer, and the scale summaries round a
 * ratio. A helper that rounded on their behalf would quietly overrule all three, so this one only
 * ever spells the separator.
 *
 * The two sides are `number | string` because one pair is already formatted: `imageScaleSummary`
 * renders `'50% × 50%'` from two percent strings. Letting it through here keeps every dimension
 * pair on one function instead of leaving that one to spell the glyph inline.
 */
export function dimensionText(width: number | string, height: number | string, unit: 'px' | '' = 'px'): string {
  const size = width.toString() + ' × ' + height.toString();
  return unit === '' ? size : size + ' ' + unit;
}

/**
 * `'3×3'` — a sample grid, which is a different thing from a dimension and is spelled without
 * spaces wherever the tree renders one. The 1-case (`'Point'`) stays with the callers: only they
 * know whether a one-pixel sample is a point, a pixel, or just `1×1`.
 */
export function gridText(size: number): string {
  return size.toString() + '×' + size.toString();
}

/** `'before → after'` — a transition, and the menu-path separator. Never `->`, never `>`. */
export function arrowText(before: string, after: string): string {
  return before + ' → ' + after;
}

/**
 * `'1 layer'` / `'2 layers'`, with the non-finite and negative clamp `layerCountText` already had.
 *
 * A count whose value is provably never 1 still comes through here: it costs nothing, and the
 * proof rots the first time someone changes the filter upstream.
 */
export function countNoun(count: number, singular: string, plural: string = singular + 's'): string {
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return safeCount.toString() + ' ' + (safeCount === 1 ? singular : plural);
}

/**
 * `'A very long layer na…me here'` — a user-authored name bounded to `max` characters so the
 * formatted parts after it survive a one-line surface (UX9 G10).
 *
 * The ellipsis is in the MIDDLE, not at the tail. Layer names in this app differ far more often
 * at their end than in their middle — `Retouch copy`, `Retouch copy 2`, `Retouch mask` — so a
 * tail truncation renders exactly the names a user has to tell apart identically. Head + tail
 * keeps both ends that carry identity.
 *
 * Callers pass the raw name; the full one belongs in the tooltip or the panel that owns it.
 */
export function shortenName(name: string, max: number = 20): string {
  if (name.length <= max) {
    return name;
  }

  const kept = Math.max(2, max - 1);
  const head = Math.ceil(kept / 2);
  const tail = kept - head;

  return name.slice(0, head).trimEnd() + '…' + (tail > 0 ? name.slice(name.length - tail).trimStart() : '');
}
