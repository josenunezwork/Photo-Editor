# ADR 0039: Rich text runs and the `.gimpshop` format version

## Status

Accepted.

## Context

Before CS3a, `TextContent` carried exactly one `fontFamily` / `fontSize` /
`color` / `bold` / `italic` / `fontWeight` / `fontStretch` / `letterSpacing` for
a whole text layer. Two type styles meant two layers, which is why the Creative
Studio's `prepareCandidate.ts` emits a separate layer per text role and why the
Photoshop importer read `text.styleRuns?.[0]?.style` and discarded the rest.

CS3a-1 adds `TextContent.runs?: readonly TextRun[]` — sorted, non-overlapping,
non-empty spans of `content` in UTF-16 code units, each carrying an optional
override of the eight character-level fields. Gaps are legal and mean "the layer
default". An **absent** `runs` key is, character for character, the pre-CS3a
document.

The question this ADR answers is what that does to the `.gimpshop` project
format, because the answer contradicts the stated reasoning of
[ADR 0012](./0012-layer-quad-transform.md) §7, which declined a version bump for
`quad` on the grounds that "serialization is additive" and an old build still
gets "a degraded but coherent document".

## Decision

**Bump the format version conditionally, not unconditionally.**

`RICH_TEXT_PROJECT_VERSION = 3` joins `PROJECT_VERSION = 2` and
`LEGACY_PROJECT_VERSION = 1`. All three are accepted on read. The version
*written* is chosen per document:

* **2** when no text layer carries a run — which is the entire existing corpus,
  so those archives stay byte-identical and every older build keeps opening
  them;
* **3** the moment any text layer carries a run.

`parseManifest` reports the version it actually read (normalizing 1 → 2, because
the V1→V2 difference is a parse-time default the reader has already applied)
rather than the hardcoded constant it used to return. Anything outside {1, 2, 3}
is refused.

### Why not additive-optional, as `quad` was

`parseTextContent` rebuilds `TextContent` field by field and drops every key it
does not name. A pre-CS3a build opening a two-run headline paints the whole
string in the layer default — the exact ceiling CS3a exists to remove — and the
moment that user saves, the runs are gone permanently. Silent, lossy, and
indistinguishable from a rendering bug.

With `quad`, the ignored key was genuinely non-essential: the layer's retained
`offset` / `size` / `rotation` still described a coherent layer. With runs, the
ignored key **is** the feature. That is the distinction, and it is why ADR 0012's
reasoning does not extend here.

### Why not an unconditional bump

An unconditional V3 would refuse every existing project on any build that had
not yet updated, in exchange for protecting documents that do not use the
feature. The conditional rule puts the refusal exactly where it is needed and
nowhere else. It also matches what V2 itself established: V2 exists so Gradient
Map's exact-ramp semantics are explicit to old readers, not as a blanket epoch.

### The refusal message

This app self-updates through a service worker, so "an old build" is usually a
stale cache rather than a distributed installed base, and a bare refusal means
the user cannot open their own file at all. A refused manifest therefore gets one
of two messages:

* a version **above** the highest this build reads → name the cause and the
  remedy ("written by a newer build … reload the page to update");
* anything else — version 0, a negative, a non-number, a foreign `format` →
  say the file does not declare a readable version and may be corrupt. Telling
  that user to reload sends them to fix the wrong thing.

### The bump is a writer rule, not a reader invariant

"Version 2 implies no runs" is **not** true and must not be assumed.
`sessionRecovery.ts` and `projectDocuments.ts` structured-clone `Document`
straight in and out of IndexedDB with no manifest and no version to bump, and an
older build's `createGimpshopArchive` spreads `{ ...layer }`. So a pre-CS3a build
can carry a run-styled document out of local storage and write it into a V2
archive. The reader parses `runs` at every accepted version rather than gating on
the number; dropping runs because a file "should not" have had them would be
precisely the silent loss this bump exists to prevent.

## Consequences

* No migration pass is written, and none should be. Absent `runs` is today's
  document; there is nothing to convert. Writing a migration would be the thing
  that breaks the guarantee it was meant to protect.
* The migration guarantee is proved, not asserted. The pre-CS3a `src/lib/text/text.ts`
  is frozen verbatim as `src/lib/text/text.legacy.fixture.ts`, and the current
  implementation is compared against it over one corpus —
  `text.legacyParity.test.ts` for layout, line breaking, and caret stops in node;
  `text.browser.test.ts` for real Chromium pixels. A same-build A/B (run-free
  versus a whole-string run restating the default) cannot do this job: both arms
  execute identical code, so it is a tautology.
* Malformed, overlapping, inverted, out-of-range, and over-cap `runs` normalize
  to a valid array or to absent — never to a dropped text sidecar. A dropped run
  is a hole in the glyph stream, which is worse than the
  "losing one adjustment beats losing the document" rule that `parseEffects` and
  `parseLayerStyles` follow for their own kinds.
* Run offsets are snapped outward to grapheme-cluster boundaries by
  `normalizeTextRuns`. Offsets are code units so that they share an index space
  with `caretStops` and the hidden textarea's `selectionStart`, but a boundary
  inside a cluster would split a surrogate pair — painting two replacement
  glyphs and handing `InlineTextEditor` a caret stop inside the pair.
* `MAX_TEXT_RUNS_PER_LAYER = 256`, measured rather than rounded: a fully
  specified run costs 195 JSON bytes, so a worst-case layer costs 48.8 kB and
  twenty of them 0.95 MB — under a quarter of the 4 MB
  `MAX_RECOVERY_METADATA_BYTES` budget, whose overrun surfaces only as
  "Not protected" with no cause.
* Photoshop character style runs now import. ag-psd's reader hoists every
  attribute identical across all runs onto `text.style` and deletes it from each
  run, so the effective run style is `{ ...text.style, ...run.style }`; only
  family, size, colour, weight, italic, stretch, and tracking map, and runs that
  differ in anything else are reported as lossy. Export stays raster-only.
* Two line-breaking behaviours survive on purpose. `TextLayout.lines` (which the
  auto-fit search counts, and which the CSS/SVG handoff emits) and the painted
  `editingLines` came from two different pre-CS3a wrappers that disagreed about a
  token wider than its box. They are now one function with two modes rather than
  one behaviour, because collapsing them changes the searched font size on any
  layer holding such a word. CS3b owns wrapping and should converge them on the
  recorded data.
