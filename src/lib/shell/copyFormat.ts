/**
 * The shared copy formatters (dimensions, arrows, counts, middle-ellipsis names) and the number
 * helpers (`roundForDisplay`, `numberText`, `percentText`). One idea had three spellings across this tree (ASCII `x` vs
 * `×`, `->` vs `→`, ad-hoc plurals vs a helper); the decision lives here once,
 * `scripts/check-ui-contract.ts` rules 14-16 keep the old spellings from coming back, and
 * AGENTS.md §Copy conventions states them in prose. The counts behind the decision are in
 * `.codex/shape1-20260915-owned-seams-and-copy-sweep.md` § S-C.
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
 * `'1 layer'` / `'2 layers'` / `'5,000 photos'`, with the non-finite and negative clamp `layerCountText` already had.
 *
 * A count whose value is provably never 1 still comes through here: it costs nothing, and the
 * proof rots the first time someone changes the filter upstream.
 */
export function countNoun(count: number, singular: string, plural: string = singular + 's'): string {
  const text = countText(count);
  return text + ' ' + (text === '1' ? singular : plural);
}

/** `'12,000'`: a count that stands without its noun ("300 of 12,000"), grouped and clamped as `countNoun` does. */
export function countText(count: number): string {
  const whole = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  // Locale formatting is slow, and a grid names a small count on every tile.
  return whole < 1000 ? whole.toString() : whole.toLocaleString('en-US');
}

/**
 * A number as people read it: at most `maxDecimals` places, no float noise, never `-0`.
 *
 * The helper owns the rounding but the CALLER OWNS THE PRECISION: a slider, a byte size and a
 * ratio each want different places, so there is no good default beyond 2. NaN and the infinities
 * pass through unchanged so the caller (or `numberText`) decides how to spell them.
 */
export function roundForDisplay(value: number, maxDecimals: number = 2): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** maxDecimals;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

/** `'134.33'`: `roundForDisplay` as text, no trailing zeros; a non-finite value is `'—'`. */
export function numberText(value: number, maxDecimals: number = 2): string {
  if (!Number.isFinite(value)) return '—';
  return roundForDisplay(value, maxDecimals).toString();
}

/** `'57%'` from the fraction `0.57`; the precision is the caller's, default whole percents. */
export function percentText(fraction: number, maxDecimals: number = 0): string {
  const text = numberText(fraction * 100, maxDecimals);
  return text === '—' ? text : text + '%';
}

/** `'+26%'`, `'−12%'`, `'0%'`: a change already in whole percents, no space before the sign's number or the `%`. */
export function signedPercentText(percent: number): string {
  return (percent > 0 ? '+' : percent < 0 ? '−' : '') + Math.abs(percent).toString() + '%';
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

/** A shared standalone label, joined after a verb such as “Edited” or “Opened”. */
export function sentenceFragment(label: string): string {
  return label.charAt(0).toLocaleLowerCase() + label.slice(1);
}
