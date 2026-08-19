# DT6a — Typography substrate

Lane of the Designer Team program (`.codex/north-star-designer-team.md`, DT6a). Branch
`dt6a-typography`. Spec written before implementation, per `CLAUDE.md`.

## Problem

ADR 0039 gave the text layer **per-run character styling** (eight run-scoped fields). What it did
not give it is a **paragraph**. `TextContent` still carries exactly one `align`, one `lineHeight`,
one box — the whole layer is one paragraph's worth of properties, and `content.split('\n')` produces
paragraphs that no model addresses. A designer therefore cannot:

- justify a column (there is no justify at all, at any level);
- put space between paragraphs without typing blank lines (which changes the glyph stream);
- indent a first line, or hang one;
- underline, strike, small-cap or baseline-shift a run (a caption's ™, a footnote marker, a struck
  price — all inexpressible);
- reuse a headline style by name; `textStylePresets.ts` is a flat list of *patches* that are copied
  into a layer on click and forget where they came from.

## Scope, in build order

1. **Paragraph model** — per-paragraph `align` (including `justify`), `spaceBefore`, `spaceAfter`,
   `firstLineIndent`. Justify performs real inter-word space distribution in the renderer.
2. **Run-level typographic controls** — `baselineShift`, `underline`, `strikethrough`,
   `caps: 'none' | 'all' | 'small'`.
3. **Project round-trip** for both, in *every* parser, with a conditional format-version bump and a
   parity corpus proving old documents open unchanged.
4. **Named character and paragraph styles** owned by the document — **staged last on purpose**. If
   the gate battery gets heavy this is the item that does not land, and the report says so rather
   than half-landing four things.

## 1. Paragraph model

### Addressing

A paragraph is an ordinal index into `content.split('\n')` — not a character offset. Runs are
offset-addressed because a run is an arbitrary span; a paragraph is a *structural* unit whose
boundaries are fully determined by the content, so an offset address would only ever be snapped back
to the paragraph it landed in. Ordinal addressing also survives editing inside a paragraph without
rewriting every later entry.

```ts
export type TextAlign = 'left' | 'center' | 'right' | 'justify';

export interface TextParagraphStyle {
  readonly align?: TextAlign;
  readonly spaceBefore?: number;       // px, [0, 10000]
  readonly spaceAfter?: number;        // px, [0, 10000]
  readonly firstLineIndent?: number;   // px, [-10000, 10000]; negative = hanging
}

export interface TextParagraph {
  readonly index: number;              // ordinal into content.split('\n')
  readonly style: TextParagraphStyle;
}
```

`TextContent` gains `paragraphs?: readonly TextParagraph[]` plus three **layer-level defaults**
(`spaceBefore?`, `spaceAfter?`, `firstLineIndent?`) in the same relationship runs have to the
layer-level character fields: absent paragraph entry ⇒ layer default; absent layer default ⇒ 0.
`align` already exists at layer level and is **widened** to `TextAlign`.

`normalizeTextParagraphs(content, value)` mirrors `normalizeTextRuns`: sorts by index, drops entries
that are out of range / non-integer / carry no usable override, first-wins on duplicate index, caps
at `MAX_TEXT_PARAGRAPHS_PER_LAYER`, returns `undefined` when nothing survives so a plain layer
carries no key at all. Idempotent by construction.

**Cap, measured not rounded.** A fully specified entry
`{"index":1024,"style":{"align":"justify","spaceBefore":10000,"spaceAfter":10000,"firstLineIndent":-10000}}`
is 106 JSON bytes plus its separator. At 256 entries a worst-case layer costs 27.4 kB — below the
48.8 kB `MAX_TEXT_RUNS_PER_LAYER` already admits against the same 4 MB
`MAX_RECOVERY_METADATA_BYTES` budget, so the existing argument covers this addition with room. Cap
is therefore **256**, matching runs.

**Refusal, never repair.** Every new field is *dropped* (the override is refused) when it is not a
finite number inside its stated range or not one of the closed literals. It is never clamped and
never defaulted to something the author did not write. The pre-existing clamps on `fontWeight` /
`fontStretch` are left exactly as they are: changing them would change already-saved documents,
which is a different decision from how a new field behaves.

### Layout

`breakLines` learns the paragraph ordinal (it already splits on `'\n'`, it just threw the index
away) and the first-line indent, because indent changes the **wrap width** of a paragraph's first
line: `available = boxWidth - indent`. A hanging indent (negative) widens the first line, which is
what a hanging indent is. When every indent is 0 — every document that exists today — the expression
is identically `boxWidth` and no break changes.

`TextEditingLine` gains, all derived by measurement rather than assumed:

| field | meaning |
|---|---|
| `paragraph` | ordinal this line belongs to |
| `align` | resolved paragraph alignment |
| `indent` | px applied to this line (nonzero only on a paragraph's first line, and only when the resolved align is `left`/`justify` — indent is a left-edge concept) |
| `anchorX` | absolute x to pass to `fillText` under `canvasTextAlign(line.align)` |
| `left` | absolute x of the line's painted left edge |
| `justified` | this line actually had space distributed into it |

Vertical stacking adds `spaceBefore` before a paragraph's first line and `spaceAfter` after its
last. The `index * lineHeight` fast path — which exists so a single-style layer's baselines cannot
drift by accumulated rounding — is kept only while no paragraph carries spacing.

**Auto-fit must see the spacing.** `planHeight` adds paragraph spacing to the searched height. If it
did not, the binary search would report a size that fits while the text overflowed: a number that
says "it fits" about text that does not, which is the exact defect class this program exists to
delete. Spacing is absolute px and deliberately does **not** scale with the fitted size.

### Justify

A line is justified when its resolved align is `justify`, a finite `boxWidth` exists, it is **not**
the last line of its paragraph, it has at least one interior whitespace run, and its natural width
is short of the available width. Then

```
extraPerGap = (available - naturalWidth) / gapCount
```

is distributed at each interior gap. Mechanically: the line's fragments are cut at the *end* offsets
of interior whitespace runs before measurement, and after measurement every fragment `x` and every
caret stop at or past a gap end is shifted by `extraPerGap × (gaps passed)`. The justified line's
`width` becomes the available width, because that is what it now measures.

This is real word-space distribution — not `text-align: justify` handed to something else and not a
uniform stretch of every advance.

Consequences stated rather than hidden:

- A justified layer cannot take the legacy single-`fillText` paint path (that path draws a whole
  line in one call and has nowhere to put the extra space), so it renders through the fragment path.
  No existing document is affected: nothing on disk can be justified.
- A caret placed *inside* a stretched space lands at its unstretched position; the stretch is
  credited at the gap's end. Shifting mid-gap stops proportionally is possible but is a caret-policy
  choice, not a rendering one, and is recorded here rather than guessed at.
- SVG 1.1 has no justification. The SVG handoff emits `start` anchoring for a justified paragraph and
  says so in a comment; the HTML/CSS handoff emits real `text-align: justify`.

## 2. Run-level controls

`TextRunStyle` and the layer-level defaults both gain:

```ts
readonly baselineShift?: number;                      // px, [-1000, 1000], positive raises
readonly underline?: boolean;
readonly strikethrough?: boolean;
readonly caps?: 'none' | 'all' | 'small';
```

`ResolvedRunStyle` gains concrete counterparts, and both `TEXT_RUN_STYLE_FIELDS` (run merging) and
`styleFieldsEqual` (line uniformity) are extended — a run that differs only by underline is a
different style and must not be merged into its neighbour.

- **`caps: 'all'`** transforms the painted string with `toUpperCase()` (not `toLocaleUpperCase()`:
  a document's pixels must not depend on the reader's locale). The transform is applied **in the
  measurer too** — measuring lowercase and painting uppercase would wrap short and clip, another
  number reporting success about something broken. Caret stops are computed from transformed
  *prefixes* per source grapheme, so a case mapping that changes length (`ß` → `SS`) keeps source
  offsets and painted advances in agreement.
- **`caps: 'small'`** is emitted as the CSS `small-caps` token inside the canvas `font` shorthand.
  A malformed `font` assignment is ignored by the canvas and would silently leave the *previous*
  font in place, so the renderer reads `ctx.font` back once and falls back to the plain shorthand if
  the token did not survive. That is a capability probe, not input repair.
- **`underline` / `strikethrough`** are painted as `fillRect` rules in the fragment's own colour,
  positioned from the fragment's font size (canvas exposes no underline metrics; the constants are
  named and commented rather than sprinkled).
- **`baselineShift`** raises a fragment's baseline and is folded into the line's ascent/descent, so
  a raised run makes its line taller instead of being clipped by a box measured without it.

Any layer carrying caps / underline / strikethrough / baselineShift / justify / paragraph spacing or
indent renders through the fragment path. `TextEditingLayout` gains `legacy: boolean` for exactly
this decision, kept separate from `uniform` (which keeps meaning "every fragment on every line
resolves to one style" and is what the CSS/SVG handoff branches on).

## 3. Round-trip, in every reader

- `parseTextContent` (`.gimpshop`) admits every new field with its stated bounds and
  `normalizeTextParagraphs`. This is the reader three prior regressions came through.
- `normalizeLayerTextRuns` becomes `normalizeLayerTextStyles` and re-validates paragraphs as well as
  runs, because `sessionRecovery.ts` and `projectDocuments.ts` structured-clone `Document` in and out
  of IndexedDB with no manifest and no version — the surface ADR 0039 §"writer rule" already names.
- `textCss.ts` (CSS/HTML/SVG handoff) emits the new fields: `text-align` (incl. justify),
  `text-indent`, `text-decoration`, `text-transform`, `font-variant-caps` at layer level;
  `vertical-align` / `baseline-shift`, decoration, transform and variant as per-fragment overrides;
  and one `<p>` per paragraph in the HTML body when the layer carries paragraph styles, since
  `text-align` and margins do not apply to an inline span.
- `textStylePresets.ts` accepts `justify` in a persisted custom preset.

**Format version.** ADR 0039's reasoning applies unchanged and gives the same answer:
`parseTextContent` rebuilds `TextContent` field by field and drops what it does not name, so an older
build opening a justified, paragraph-spaced document paints it flat and destroys the typography on
its next save. So `PARAGRAPH_TEXT_PROJECT_VERSION = 4`, written **only** when a text layer actually
carries paragraph typography or one of the new character fields; V3 when it carries runs and nothing
newer; V2 otherwise. The whole existing corpus stays byte-identical at V2/V3 and every older build
keeps opening it. New ADR 0044 records this.

**Migration.** There is none to write, and writing one would be the bug. Absent means pre-DT6a
semantics for every field added here, which is exactly today's document; a converter that stamped
defaults into old files would be the silent rewrite the version rule exists to prevent. The
guarantee is *proved*, not asserted: `src/lib/text.legacy.fixture.ts` (the frozen pre-CS3a renderer)
keeps running against the current implementation over the legacy corpus, and a new round-trip parity
test writes a legacy document, reads it back, and asserts the parsed `TextContent` gained **no** key.

## 4. Named styles (staged; may not land)

Design if it lands: a document-owned registry of named character and paragraph styles. Application is
**linked-materialized** — applying a style writes its values into the run/paragraph *and* records
`styleId` — because `renderTextToPixels(text, width, height)` is called from
`src/lib/automation/**`, which this lane may not edit, so the renderer cannot grow a registry
parameter. The link is what makes re-application possible: editing a named style re-pushes its
values to every layer that records its id, which is the difference between a style and a copy.

## UI

`PropertiesPanel` gains, for the properties this lane builds: a fourth **Justify** alignment option,
Space Before / Space After / Indent numeric inputs, and Underline / Strikethrough / Caps toggles.
`InlineTextEditor` is corrected to place lines by their measured `top`/`height` and per-line
alignment instead of `index * lineHeight` and the layer align — with paragraph spacing the old
arithmetic puts the caret in the wrong place, and it was already wrong for mixed-size lines.

## What this lane does not do

- No text-on-path (explicitly deferred by the north star).
- No OpenType feature flags (`font-feature-settings`): the canvas 2D `font` shorthand has no channel
  for them, so shipping the model field without a renderer would be a stored value that does
  nothing. Recorded as a follow-up for DT6d, which owns fonts.
- No threaded/linked text frames (north-star gap 1) — that is a multi-layer flow model, not a
  paragraph model.
- No convergence of the two line-breaking modes (`BreakMode`); that is still CS3b's, and this lane
  deliberately changes neither mode's behaviour for content without paragraph typography.

## Verification

`npm run typecheck` · `npm run test` · `npm run docs:check` · `npm run build` ·
`npx vite-node scripts/check-bundle-budget.ts`. Text rendering has parts that only a real engine can
settle — small-caps synthesis, native `letterSpacing`, underline placement against real font
metrics. Those are asserted in `text.browser.test.ts` where a Chromium is present and are named as
unverified-in-node where they are not; no node test pretends to measure them.

Measured while landing this lane, and recorded in ADR 0044 rather than absorbed: turning on any
decoration flips the layer off the legacy single-`fillText` path and therefore moves it down by
`fontSize / 8`. That divergence is CS3a's and CS3b's to converge — a plain colour run has always
done the same — but DT6a is the first thing that makes it reachable from the inspector.
