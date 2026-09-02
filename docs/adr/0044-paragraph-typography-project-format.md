# ADR 0044 — Paragraph typography in the project format

- **Status**: Accepted
- **Date**: 2026-08-18
- **Supersedes**: nothing. Extends [ADR 0039](0039-rich-text-run-project-format.md).
- **Spec**: `.codex/dt6a-typography.md`

## Context

[ADR 0039](0039-rich-text-run-project-format.md) gave the text layer per-character style runs and
introduced a **conditional** `.gimpshop` format bump — V3 written only when a layer actually carries
a run — so the whole pre-existing corpus stayed byte-identical at V2 and every older build kept
opening it.

DT6a adds the layer's missing structural unit. Before it, `TextContent` carried exactly one `align`,
one `lineHeight` and one box: the whole layer was one paragraph's worth of properties, while
`content.split('\n')` produced paragraphs that no part of the model addressed. It also had no
justification at any level, and no baseline shift, underline, strikethrough or caps on a run.

So the model gains:

- **Paragraph styles** — `TextContent.paragraphs?: readonly TextParagraph[]`, each an *ordinal* index
  into `content.split('\n')` carrying `align` (now including `justify`), `spaceBefore`, `spaceAfter`
  and `firstLineIndent`; plus layer-level defaults for the latter three.
- **Character fields** — `baselineShift`, `underline`, `strikethrough` and `caps`
  (`'none' | 'all' | 'small'`), on `TextRunStyle` and as layer-level defaults.

Every one of them is an **optional** key. That is exactly the shape that has bitten this repository
three times: an optional text field admitted by one reader and forgotten by another.

## Decision

### 1. A fourth conditional version, `PARAGRAPH_TEXT_PROJECT_VERSION = 4`

`parseTextContent` rebuilds `TextContent` field by field and drops every key it does not name. A
pre-DT6a build opening a justified, paragraph-spaced document would therefore paint it flat and
destroy the typography on its next save — silent, lossy, and indistinguishable from a rendering bug.
ADR 0039's argument applies unchanged and gives the same answer, so the writer emits:

| written | when |
|---|---|
| V4 | any text layer carries paragraph typography or one of the four new character fields |
| V3 | a layer carries runs and nothing newer |
| V2 | otherwise |

Descending order, because a V4 document may also carry runs and the highest claim is the only honest
one. The entire existing corpus keeps writing V2/V3 byte-for-byte.

The bump stays a **writer** rule, never a reader invariant. "Version 3 implies no paragraphs" is not
true and must not be assumed: `sessionRecovery` and `projectDocuments` structured-clone `Document` in
and out of IndexedDB with no manifest and no version, so a document can leave storage carrying
paragraph typography and be spread into a lower-versioned archive by a build that never looked. The
reader therefore parses `paragraphs` and the new fields at **every** accepted version.

### 2. There is no migration, and writing one would be the bug

Absent means pre-DT6a semantics for every field added here — `align: 'left'`, spacing 0, indent 0,
no decoration, `caps: 'none'` — which is precisely what an old document already means. A converter
that stamped those defaults into existing files would rewrite the whole corpus to say explicitly what
it already says implicitly, which is the silent rewrite the conditional bump exists to prevent, and
would move every one of those archives off V2/V3 for nothing.

The guarantee is **proved rather than asserted**:

- `src/lib/text/text.legacyParity.test.ts` keeps running the frozen pre-CS3a renderer
  (`src/lib/text/text.legacy.fixture.ts`) against the current implementation over the legacy corpus, and
  now also asserts that every one of those documents still routes to the legacy single-`fillText`
  paint path (`TextEditingLayout.legacy`). A parity check that matched the numbers while the pixels
  moved by an eighth of an em would not be a parity check.
- `src/lib/project/gimpshop.test.ts` writes a pre-DT6a document, reads it back, and asserts the
  parsed `TextContent` gained **no** key and the archive still declares V2/V3.

### 3. One admitter, used by every reader

The layer-level defaults go through a single `parseTextTypographyDefaults` in `src/model/Layer.ts`,
called by both `parseTextContent` (`.gimpshop`) and `normalizeLayerTextStyles` (the IndexedDB
surfaces). Paragraph entries go through `normalizeTextParagraphs` in the same two places. Bounds are
spelled once so the two readers cannot drift apart — the drift is what the three prior regressions
were.

`normalizeLayerTextRuns` is renamed `normalizeLayerTextStyles` to say what it now re-validates.

### 4. Refusal, never repair

Every field added here is **dropped** when it is not a finite number inside its stated range or not
one of the closed literals. It is never clamped and never defaulted to something the author did not
write; the key is simply absent and the pre-DT6a meaning applies. A paragraph entry whose ordinal is
not an integer inside `[0, paragraphCount)` is refused outright rather than snapped to the nearest
paragraph that does exist — attaching an author's spacing to a paragraph they never touched is worse
than losing it.

The pre-existing `fontWeight` / `fontStretch` clamps in `parseTextContent` are deliberately left
exactly as they are: they describe documents already on disk, and changing them would change those
documents. That is a different decision from how a *new* field behaves.

### 5. Caps: bounded

`caps: 'all'` transforms with `toUpperCase()`, never `toLocaleUpperCase()` — a document's pixels must
not depend on the reader's locale. The transform is applied **in the measurer as well as the
painter**; measuring lowercase and painting uppercase would wrap short and clip, which is a layout
reporting success about text it broke. Caret stops are walked over source graphemes and measured over
transformed prefixes, so a case mapping that changes length (`ß` → `SS`) keeps source offsets and
painted advances in agreement.

`caps: 'small'` rides in the canvas `font` shorthand's `font-variant` slot, the only channel canvas 2D
offers. A malformed `font` assignment is ignored outright and would silently leave the *previous*
font in place, so the renderer reads `ctx.font` back and falls back to the plain shorthand when the
token did not survive. That is a capability probe of the engine, not repair of the document.

## Consequences

- A justified layer cannot take the legacy single-`fillText` paint path — that path draws a whole
  line in one call and has nowhere to put the distributed space — so it renders through the fragment
  path. No existing document is affected: nothing on disk can be justified.
- `TextEditingLayout` gains `legacy`, kept separate from `uniform`. `uniform` keeps meaning "every
  fragment on every line resolves to one style" and is what the CSS/SVG handoff branches on; `legacy`
  is the paint-path decision and is additionally false for decoration, baseline shift and
  justification.
- SVG 1.1 has no justification. The SVG handoff emits `start` anchoring for a justified paragraph and
  says so; the HTML/CSS handoff emits real `text-align: justify` and one `<p>` per paragraph, because
  alignment, margins and `text-indent` do not apply to an inline span.
- A caret placed *inside* a stretched word space lands at its unstretched position; the stretch is
  credited at the gap's end. Shifting mid-gap stops proportionally is possible but is a caret-policy
  choice rather than a rendering one, and is recorded here rather than guessed at.
- Underline and strikethrough are painted as `fillRect` rules positioned from named em fractions.
  Canvas 2D exposes no underline metrics (`TextMetrics` carries neither position nor thickness), so
  those constants are approximations and can only be judged against a real engine — they are checked
  in `text.browser.test.ts` against Chromium/Arial, alongside case-aware wrapping and the small-caps
  probe, and are explicitly **not** asserted by any node test.
- **Turning on a decoration moves the layer down by `fontSize / 8`.** This is not new and it is not
  DT6a's: the CS3a fragment path places its baseline from `fontBoundingBoxAscent` while the legacy
  path uses `textBaseline = 'top'`, and `text.browser.test.ts` has measured the gap between them at
  one eighth of an em since CS3a — a plain colour run shifts a layer by exactly the same amount.
  What DT6a changes is *reachability*: before it, nothing in the inspector could flip a layer between
  the two paint paths, and now the underline, strikethrough, caps and baseline-shift controls all can.
  Converging the paths would move every run-carrying layer already on disk, which is a migration
  rather than a refactor, so it stays CS3b's to own and is recorded here rather than absorbed
  silently into this lane.

## Alternatives rejected

- **Unconditional V4.** Would move the entire corpus off V2/V3 and break every older build for
  documents that gained nothing. Rejected for the same reason ADR 0039 rejected it.
- **Offset-addressed paragraphs.** A run is an arbitrary span, so it must be offset-addressed. A
  paragraph is a structural unit whose boundaries `content` already determines, so an offset address
  would only ever be snapped back to the paragraph containing it — the ordinal is that answer
  directly, and it survives editing inside a paragraph without rewriting every later entry.
- **`text-align: justify` handed to the browser.** The raster is produced by canvas 2D, which has no
  `justify`. Emitting the keyword would style the CSS handoff and do nothing to the pixels the
  document is actually made of.
- **Uniform stretch of every advance.** Cheaper than gap distribution and not justification: it
  changes letterfit rather than word space, and would fight the layer's own tracking.
