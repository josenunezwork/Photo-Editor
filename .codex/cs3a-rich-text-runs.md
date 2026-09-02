# CS3a — Rich text runs

Milestone spec. Read `AGENTS.md`, `CLAUDE.md`, `docs/ARCHITECTURE.md`, and
`.codex/creative-studio-finish-plan.md` (the CS3 entry) first. This file supersedes the two-line
CS3a bullet in that plan.

Status: **✅ shipped as CS3a-1** (see PLAN.md § "CS3a-1"), which also triggered a recorded
bundle-budget repair. The CS1 dependency below was satisfied by the Studio stack reaching `main`
ahead of it.

---

## 0. Read this before estimating: CS3a is not a model change

The finishing plan calls CS3a "L". That weight is right, and the reason is not the model. The
reason is that `src/lib/text.ts` performs **single-pass layout over exactly one style and has no
concept of a baseline**.

Verified by reading `src/lib/text.ts` at `codex/studio-finish` (`8edb492`):

- `renderTextToPixels` sets **one** `ctx.fillStyle`, **one** `ctx.font`, **one** `ctx.fontStretch`
  (lines 139–153), then paints every line with a single `drawTextLine` call.
- `ctx.textBaseline = 'top'` (line 140) and vertical advance is
  `anchorY + index * (effectiveFontSize * lineHeight)` (line 165). There is no ascent, no descent,
  no baseline anywhere in the file.
- The only font metric read in the entire module is `measureText().width`
  (`measureTextLine`, line 232). `grep -n 'actualBoundingBox\|fontBoundingBox' src/lib/text.ts`
  returns **zero hits**.
- Caret geometry is a whole-prefix measurement under one font:
  `measure.measureText(painted.slice(0, glyph.end - start)).width` (line 111). The instant a prefix
  crosses a style boundary that number is wrong, and caret placement, click-to-position, arrow-key
  motion, and selection rectangles all break together.
- Two independent wrap implementations coexist and are both live. `wrapTextLines` (line 182)
  returns `string[]` and feeds `TextLayout.lines`, which the auto-fit binary search measures
  (line 43) and which `textCss.ts` consumes. `resolveTextEditingLayout` (line 59) re-tokenizes with
  its own `/\s+|\S+/g` scanner and produces the `editingLines` that are **actually painted**. The
  fit decision and the paint already use different wrappers.

Mixed-size runs on one line must share an alphabetic baseline. That requires per-line max-ascent /
max-descent, which requires reading metrics the codebase has never read, which requires changing the
vertical model of the whole renderer. That is real mixed-metric line breaking. It is not an
extension of the existing function; it is a restructure of it.

### Therefore: split into CS3a-1 and CS3a-2

| | Scope | Weight | User-visible result |
|---|---|---|---|
| **CS3a-1** | Run model, run-aware layout/render engine, persistence + migration, PSD style-run import | **L** | Multi-style PSD text imports and renders correctly; run-styled layers round-trip. No way to author a run in the UI yet. |
| **CS3a-2** | Selection plumbing, `setTextRunStyle`, selection-aware inspector, run-preserving content edits, CSS/HTML/SVG handoff | **M–L** | A person can select a word and make it 48px bold inside a 16px paragraph. |

The split point is chosen because CS3a-1 is independently provable — its entire acceptance is
"single-style documents render byte-identically and multi-run documents round-trip" — and because
CS3a-1's risk is rendering math while CS3a-2's risk is editing semantics. Bundling them makes a
rendering regression and an offset-rebasing bug indistinguishable in the same diff.

CS3a-1 is genuinely shippable alone. It is not dead code: `src/lib/project/photoshop.ts:888` already
reads `text.styleRuns?.[0]?.style ?? text.style ?? {}` — ag-psd hands us the full PSD style-run list
and the importer deliberately throws away all but the first. CS3a-1 stops discarding it. That is a
real capability improvement with no new authoring surface.

An honest large estimate is more useful than an optimistic small one. Do not let this be re-scoped
to M.

---

## 1. Goal

After CS3a a person can put more than one type style inside a single text layer: select a word or
phrase inside a text box and give it its own font family, size, weight, italic, colour, or tracking,
while the rest of the string keeps the layer's style — a 48px bold headline word and a 16px regular
subordinate clause in one box, laid out on a shared baseline, wrapping and clipping inside the same
bounded box, undoable through normal history, saved and reopened from a `.gimpshop` project without
loss. Today `Layer.text` carries exactly one `fontFamily`/`fontSize`/`color`/`bold`/`italic`/
`fontWeight`/`fontStretch`/`letterSpacing` for the whole string, and the only way to get two styles
is two layers, which is why the Studio's `prepareCandidate.ts` emits a separate layer per text role.

---

## 2. The model change

### 2.1 Proposed TypeScript (`src/model/Layer.ts`)

```ts
/**
 * Per-run style overrides. Every field is optional; an absent field inherits the
 * layer-level default on `TextContent`. There is no cascade and no nesting: a run
 * either states a value or takes the layer's.
 */
export interface TextRunStyle {
  readonly fontFamily?: string;
  readonly fontSize?: number;
  readonly color?: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly fontWeight?: number;
  readonly fontStretch?: number;
  readonly letterSpacing?: number;
}

/**
 * A contiguous span of `content`, in UTF-16 code units — the same index space as
 * `TextEditingLine.start/end/paintEnd`, `caretStops[].offset`, and the hidden
 * textarea's `selectionStart`/`selectionEnd`.
 */
export interface TextRun {
  readonly start: number;   // inclusive
  readonly end: number;     // exclusive; start < end <= content.length
  readonly style: TextRunStyle;
}

export interface TextContent {
  content: string;

  // --- Layer-level DEFAULT style. Names and types UNCHANGED. Every run inherits
  //     from these; a layer with no runs is exactly today's document. ---
  fontFamily: string;
  fontSize: number;
  color: string;
  bold: boolean;
  italic: boolean;
  fontWeight?: number;
  fontStretch?: number;
  letterSpacing: number;

  // --- Paragraph / box level. Deliberately NOT per-run in CS3a (see §7). ---
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  x: number;
  y: number;
  boxWidth?: number;
  boxHeight?: number;
  overflow?: 'visible' | 'clip' | 'auto-fit';

  /**
   * Sorted, non-overlapping, non-empty spans within [0, content.length).
   * Gaps are legal and mean "the layer default". ABSENT means the whole string
   * uses the layer default, which is byte-for-byte today's document.
   */
  runs?: readonly TextRun[];
}
```

Two pure helpers ship alongside it, next to the existing model-level normalizers
`layerSourceSize` / `normalizeLayerSourceSizes` (`Layer.ts:367-387`):

```ts
/** Single-level merge. This is the ONLY composition rule; there is no other. */
export function resolveRunStyle(text: TextContent, style: TextRunStyle | undefined): ResolvedRunStyle;

/**
 * Sorts by `start`, drops runs that are empty, inverted, out of range, or whose
 * style resolves to no override; clips overlaps by truncating the later run;
 * merges adjacent runs with equal resolved styles; caps the count (§5.4);
 * returns `undefined` when nothing survives, so single-style layers carry no key.
 */
export function normalizeTextRuns(content: string, runs: unknown): readonly TextRun[] | undefined;
```

### 2.2 The composition rule, stated once

For any character offset `i`:

1. Find the unique run `r` with `r.start <= i < r.end`, if one exists.
2. The effective style of that character is, field by field,
   `r.style.<field> ?? text.<field>`.
3. If no run covers `i`, the effective style is the layer default in full.
4. `bold` and `fontWeight` interact exactly as they do today at layer level:
   an explicit numeric `fontWeight` supersedes `bold` (the precedence
   `buildAgentTextLayerV1` and `normalizeTextUpdate` already document). Applied
   after the merge, not before.
5. `align`, `lineHeight`, `x`, `y`, `boxWidth`, `boxHeight`, `overflow` are never
   run-scoped. A `TextRunStyle` that somehow carries one is dropped by
   `normalizeTextRuns`, not honoured.

No inheritance chain, no run nesting, no paragraph objects. One layer default, one optional
override per character.

### 2.3 Why this shape

**Keep the flat fields as the default rather than collapsing them into `runs[0]`.** The alternative
— make `runs` the source of truth and delete the flat fields — is cleaner on paper and unaffordable
in practice:

- `TextStylePatch` in `src/lib/textStylePresets.ts` is literally
  `Pick<TextContent, 'align'|'bold'|'color'|'fontFamily'|'fontSize'|'fontStretch'|'fontWeight'|'italic'|'letterSpacing'|'lineHeight'>`,
  and `TextToolStyleOptions` mirrors it. Both keep compiling untouched under the proposed shape.
- `normalizeTextUpdate` (`editorStore.ts:697`) clamps every flat field by name. Unchanged.
- `parseTextContent` (`gimpshop.ts:1017`) rebuilds every flat field by name. Unchanged, plus one
  new line for `runs`.
- Three object literals spell out every field: `prepareCandidate.ts:196`,
  `preparePublication.ts:36`, `createTextContent` (`Layer.ts:126`). An optional `runs` leaves all
  three compiling; a required one breaks all three plus every test fixture.
- `Document.layerTextContentSearchText` (`Document.ts:367`), `textLayerSetupSummary`
  (`textOptions.ts`), `layerMeta.ts:431`, `layerStackSummary.ts:177,216`, and roughly ninety other
  `layer.text.<field>` read sites keep meaning what they mean.
- Seventeen test files reference `TextContent` / `layer.text` / `renderTextToPixels`.

**Absent `runs` is byte-identically today's document.** That is not a convenience, it is the whole
migration argument (§5). Do not serialize an empty array; omit the key. This is the
`layoutFrames` omit-when-empty convention already used at `gimpshop.ts` for annotation-free
archives, and the annotation test at `gimpshop.test.ts:1035` already asserts that property for a
sibling field.

**Gaps are legal.** Requiring runs to tile `[0, content.length)` forces every content edit to
rewrite the whole array and makes "the layer default" unrepresentable except by duplication. Gaps
mean the common document — one bold word in a paragraph — is a single run.

**Offsets, not character ownership.** `content` stays the canonical string. Three subsystems index
it directly: `wrapTextLines`, the caret model (`TextEditingLine.start/end/paintEnd`), and
`parseTextContent`'s own admission gate at `gimpshop.ts:1018`, which returns `undefined` when
`content` is not a string and silently degrades the layer to a plain raster. Moving characters into
runs would make an old build stop recognising the layer as text at all.

---

## 3. Prior-art dependency — and step zero

### 3.1 The merge-status question, resolved by verification

The closest prior art is `03ed5d5 feat(editor): add editable layout frames and bounded text` on
`codex/studio-substrate`. **That work is already in the Studio stack.** It was rebased, so the
original SHA is not an ancestor:

```
$ git -C /private/tmp/gimpshop-studio-materializer-final merge-base --is-ancestor 03ed5d5 HEAD
  → NO
$ git branch -a --contains 03ed5d5
  → codex/studio-substrate            (only)
$ git log --oneline -- src/model/LayoutFrame.ts
  → 3e5da18 feat(editor): add editable layout frames and bounded text
$ git branch -a --contains 3e5da18
  → codex/studio-finish + 9 other branches
```

`3e5da18` is the same change (same message, same 25 files, +1279 insertions) applied to the newer
base. `src/model/LayoutFrame.ts` and `src/lib/textEditing.ts` both exist in the `codex/studio-finish`
worktree.

**Do not cherry-pick `03ed5d5`.** It would apply a second time and conflict. CS3a *extends* bounded
text; it does not land it.

`main` at `b55708e` has **no** `src/model/LayoutFrame.ts`, and `codex/studio-finish` is 44 ahead of
/ 4 behind `main`. So the substrate reaches `main` only through CS1, and the finishing plan's stated
dependency (CS3a depends on CS1) holds literally.

### 3.2 Where the surveys disagreed

Two recon surveys reported contradictory facts. Both are named here rather than averaged.

1. **Merge status.** One survey flagged the rebase trap and got it right; another did not address it.
   I ran the commands above and the rebase account is correct. Any tooling that decides merge status
   by SHA will conclude "not merged" and try to land it again. **Verify by content, never by
   ancestry.**

2. **`PROJECT_VERSION`.** One survey reported "`PROJECT_VERSION` is still 1"; another reported
   `PROJECT_VERSION = 2` with `LEGACY_PROJECT_VERSION = 1`. I read the file: at
   `codex/studio-finish` it is `const PROJECT_VERSION = 2;` / `const LEGACY_PROJECT_VERSION = 1;`
   (`gimpshop.ts:41-42`), the refusal is at `:516`, and `parseManifest` returns a hardcoded
   `version: PROJECT_VERSION` at `:538`. **The "still 1" reading is stale** — it came from the
   `codex/studio-substrate` worktree, which predates the V2 Gradient Map bump.

3. **`src/lib/text.ts` itself is different between the two worktrees.** `cbcf446 perf(bundle): move
   optional editor tools off install path` exported `measureTextLine` (replacing a private
   `lineWidth` and about eight `as CanvasRenderingContext2D` casts), added the
   `src/lib/textEditing.ts` re-export barrel, and added the mount-time focus `useLayoutEffect` in
   `InlineTextEditor` (lines 69–74). A spec or a patch written against the substrate worktree's
   `text.ts` will fight the bundle lane.

### 3.3 Step zero (do this before writing any code)

1. Confirm the working branch's base carries `3e5da18` by content:
   `test -f src/model/LayoutFrame.ts && test -f src/lib/textEditing.ts`, and confirm
   `grep -n 'export function measureTextLine' src/lib/text.ts` matches. If either fails, you are on
   the wrong base — stop.
2. Confirm `grep -n 'PROJECT_VERSION' src/lib/project/gimpshop.ts` reports `2`. If it reports
   something else, the version decision in §5 must be re-derived, not assumed.
3. Record both results in the milestone's first commit message. Ninety seconds of verification
   against a day of duplicate-application conflict.

---

## 4. Work breakdown

Ordered. Each item is independently verifiable before the next begins.

### CS3a-1

**1. ADR for the project-format decision.** Write it before any code, because the recommendation in
§5 contradicts the stated reasoning of `docs/adr/0012-layer-quad-transform.md` §7 ("Serialization is
additive", no version bump because an old build gets "a degraded but coherent document"). Take the
next free number — `ls docs/adr/` shows `0038` as the highest today, but CS0 may consume `0039`;
confirm rather than assume. Verify: `docs:check` green, the ADR linked from `docs/ARCHITECTURE.md`.

**2. Model.** `TextRunStyle`, `TextRun`, `runs?`, `resolveRunStyle`, `normalizeTextRuns` in
`src/model/Layer.ts`. `createTextContent` unchanged — it emits no `runs` key. Verify: `tsc --noEmit`
clean with zero changes to any other file; unit tests for `normalizeTextRuns` covering sort,
overlap-clip, out-of-range clamp, empty-run drop, adjacent-merge, cap, and
`normalize(normalize(x)) === normalize(x)`.

**3. Unify the two wrappers.** Before adding runs, make `TextLayout.lines` derive from
`resolveTextEditingLayout`'s `editingLines` rather than from an independent `wrapTextLines` pass, so
the auto-fit fit test and the paint measure the same thing. Keep `wrapTextLines` exported only if a
consumer still needs `string[]`; if none does, delete it. Verify: existing `src/lib/text.test.ts`
and `src/lib/text.browser.test.ts` green **unchanged**. If they are not, the unification changed
behaviour and that is a finding to report, not a test to edit.

**4. Run-aware layout and paint** (`src/lib/text.ts`). The largest single item.
- Segment `content` by (paragraph × run) into fragments; resolve each fragment's effective style
  through `resolveRunStyle`.
- Measure per fragment under its own `ctx.font` / `ctx.fontStretch` / `ctx.letterSpacing`.
  `measureTextLine` becomes fragment-wise; `editingLine`'s prefix measurement (line 111) becomes a
  running sum of per-fragment prefix widths, or every caret stop past the first style boundary is
  wrong.
- Break greedily across run boundaries, accumulating mixed-metric widths. A break may land inside a
  run, so `TextEditingLine` gains per-line fragments. `caretStops` keeps its exact current shape
  (`{offset, x, affinity}`) and its non-monotonic-x tolerance — `InlineTextEditor` reads it directly
  and will break at runtime only.
- Vertical model: line advance is `text.lineHeight × max(effective fontSize over the fragments on
  that line)`; the baseline sits `max(ascent)` below the line top. For a **uniform** line — no runs,
  or every fragment resolving to the same style — keep `textBaseline = 'top'` and the current
  `anchorY + index * lineHeight` arithmetic exactly as-is. For a **mixed** line, switch to
  `textBaseline = 'alphabetic'` and place the baseline from `TextMetrics.fontBoundingBoxAscent`
  (falling back to `actualBoundingBoxAscent`, then to `0.8 × fontSize`).
  This branch is deliberate: it makes the byte-identity clause of §5 true **by construction**
  rather than by an empirical claim that `'top'` and `lineTop + fontBoundingBoxAscent` agree. They
  probably do; nobody has measured it here. Add a browser test that records the measured divergence
  for a single-style layer as a number, so CS3b — which rebuilds wrapping anyway — can converge the
  two paths on data instead of hope.
- `auto-fit` binary-searches a **scale multiplier** applied to every fragment's effective size, not
  an absolute px value. The `setFontSize(size: number)` callback contract dies. Note that
  `setFontSize` is currently *optional* (`text.ts:30`, `:41`) and a caller that omits it silently
  measures every candidate at the original size; all three real callers pass it, but do not
  reproduce that trap in the replacement.
- `drawTextLine` becomes per-fragment painting at a running x cursor. **Both** branches — the native
  `ctx.letterSpacing` fast path (line 252) and the per-glyph fallback (line 271) — must gain
  identical cursor logic, or tracked mixed-style text drifts between browser engines.

Verify: `src/lib/text.test.ts` extended for run segmentation and caret sums; `text.browser.test.ts`
for real glyph output. **This is the item where "compiles and passes unit tests, wrong in the
browser" applies** — the node battery runs `environment: 'node'` with no canvas and stubs
`measureText`. Exercise it in a real browser before calling it done.

**5. Persistence.** `parseTextContent` gains `runs`, parsed by `normalizeTextRuns` and omitted when
undefined. Writer needs no change (`gimpshop.ts:214` spreads the layer). Version handling per §5.
`sessionRecovery.ts:599` deep-clones runs. `projectDocuments.ts:618-627` and
`migrateRecoveryDocumentMetadata` normalize on restore. Verify: `gimpshop.test.ts` round-trip;
`sessionRecovery.test.ts` and `syncArchive.test.ts` and `projectArchive.test.ts` each gain their
first text coverage (all three have zero today).

**6. PSD style-run import.** `photoshop.ts:888` maps `text.styleRuns` to `TextRun[]` instead of
keeping only `[0]`. Update the capability-matrix wording at `photoshop.ts:137` ("A single editable
style…"), which becomes false the moment this lands. Export stays raster-only. Verify: a PSD
fixture with two style runs imports as two runs; `docs:check` green.

**7. Automation regression check.** Nothing should change here — confirm it rather than assume it.
`buildAgentTextLayerV1` still produces a layer with no `runs` key; `AgentAddTextLayerV1`,
`AGENT_ADD_TEXT_LAYER_SCHEMA`, `AutomationTextLayerStep`, and the
`agentCapabilityCatalog` `text-creation` description are untouched. Verify:
`automation:artifacts:check` green **with no regeneration**, `agent:parity:check` counts identical
(416 / 198 / 135 / 83). If any of those move, stop and report — it means authority widened by
accident.

### CS3a-2

**8. Selection plumbing.** `InlineTextEditor` already models the range: `{anchor, focus,
anchorAffinity, focusAffinity, preferredX}` at line 52, synced from the textarea by
`readSelection()`. **Do not re-model it — publish it.** Add an `onSelectionChange` prop, or lift the
range into the store. Pick one in the implementing commit and state why; it is a genuine
architecture fork and it must be decided, not discovered. Verify: a unit test asserting the range
reaches the inspector for a caret, a forward selection, and a backward selection.

**9. `setTextRunStyle(layerId, range, patch)`.** A second store door.
`setTextContent(layerId, Partial<TextContent>)` structurally cannot express "this range only", and
bolting a range onto the flat partial produces a function that means different things depending on
which keys are present. The new action splits and merges runs, re-normalizes, and flows through
`runDocumentCommand` so history and the rasterize-on-both-phases invariant hold. Verify: undo/redo
round-trip; a patch that spans, abuts, contains, and is contained by existing runs.

**10. Run-preserving content edits.** `commitInlineTextEdit` (`CanvasView.tsx:4256`) currently calls
`setTextContent(layerId, { content: draft })` — wholesale string replacement, no diff — and
`normalizeTextUpdate` just spreads `partial` over `current`. Any content edit silently invalidates
every `start`/`end`. Fix by computing a common-prefix/common-suffix diff between old and new content
in the reducer and rebasing every run offset across it: runs entirely before the edit are unchanged;
runs entirely after shift by the length delta; a run containing the edit grows or shrinks; a run
fully inside a deletion is removed. Also mirror the existing `hasOwnProperty` discipline —
`{ runs: undefined }` must mean "clear all runs" and an absent key must mean "leave them alone",
exactly as `boxWidth` already works. Verify: insert before / inside / after a run; delete spanning
two runs; select-all replace; paste; IME commit. **This is the most likely source of "my bold word
moved" regressions** and needs its own test block.

**11. Selection-aware inspector.** `TextEditorSection` (`PropertiesPanel.tsx:2033-~2519`, ~490
lines) routes fifteen controls through one `update(partial) → setTextContent`. Each style control
becomes dual-target: the selected range when there is one, the layer default when there is not. Add
a mixed-value indication when the selection spans differing runs (a control silently showing the
first run's value is the classic failure), and a way to clear run overrides back to the default. The
panel's own `<textarea aria-label="Text layer content">` stays **content-only** — two editors with
one selection concept is not worth building. Verify: `ui:contract:check` green;
`PropertiesPanel.textQuickActions.test.tsx` updated where the restructure moves DOM (it asserts the
four framing actions share a `parentElement` and the destructive block carries `border-t`) —
**update those assertions, do not delete them**; the file exists because these properties silently
rotted before.

**12. CSS/HTML/SVG handoff** (`src/lib/textCss.ts`). SVG moves per-run styles onto nested `<tspan>`s
inside each line; HTML emits per-run `<span>`s; CSS emits a base rule plus per-run inline styles.
The non-DOM `value.length * fontSize * 0.6` fallback in `handoffTextLayout` becomes per-run. This is
the **only** export path that will produce confidently wrong output for a multi-run layer — every
other path (PNG, JPEG, PDF, BMP, TIFF, ORA, PSD) flattens through the compositor and is correct for
free. Verify: `textCss.test.ts`; `text.browser.test.ts`'s existing raster/CSS/SVG anchor-parity
cross-check extended or explicitly narrowed with a stated reason.

**13. Docs.** `docs/manual/text-and-vector.md`, `docs/USER_GUIDE.md`, `docs/ARCHITECTURE.md` (the
`.gimpshop` preservation list at line 41 and the format-version description), `AGENTS.md`'s layer
bullet, `CHANGELOG.md`, and the CS3a entry in `PLAN.md`. Verify: `docs:check`.

### Nothing to do in the compositor

`src/engine/Compositor.ts` has zero knowledge of text — grep across its 2,807 lines finds only a
doc comment on `installLayerPixelsChecked`. Invalidation is already correct twice over:
`renderTextLayerPixels` → `applyImageToDrawable` → `bumpLayerSourceRevision` marks the per-layer
effect cache stale, and every text mutation goes through `runDocumentCommand`, which bumps
`document.revision` and installs a new `layers` array — both compared by `compositeVariant`'s cache
key. **Do not touch it.**

Two pre-existing performance facts to record, not fix: text uses the fullscreen
`applyImageToDrawable` rather than `applyImageRegionToDrawable`, so it never takes the ADR-0016
incremental-region path and every commit forces a full recomposite; and every edit re-rasterizes a
doc-sized canvas plus `ImageData` plus a `Uint8Array` copy — a cost also paid by `textToSelection`
(`textSelection.ts:22`, which `textLayerContainsDocumentPoint` calls on every text-tool pointer
press) and by thumbnail sampling (`image/sample.ts:351`). A slower layout pass is paid in all of
them.

---

## 5. Migration contract

### 5.1 The guarantee

A `.gimpshop` archive written by any pre-CS3a build (format `gimpshop-web`, version 1 or 2) opens in
a CS3a build as a document in which every text layer carries **no runs**, its layer-level style is
field-for-field what it was, and `renderTextToPixels` produces **byte-identical** RGBA to the
pre-CS3a build. Re-saving that document produces a manifest byte-identical to the original modulo
`savedAt`.

### 5.2 Why migration is a no-op by construction

Absent `runs` is today's document. There is nothing to convert. `parseTextContent` returns the same
object it returns today, plus no key. `resolveRunStyle` over an absent run array yields the layer
default. The uniform-line branch in §4.4 keeps `textBaseline = 'top'` and the existing vertical
arithmetic for exactly this case, so byte-identity is structural rather than empirical.

**Do not write a migration pass.** It is the wrong instinct here, and it would be the thing that
breaks the guarantee it was meant to protect.

### 5.3 The version decision, and the disagreement behind it

The surveys split. One argued additive-optional with no version bump, citing the `quad` and `vector`
precedent at `gimpshop.ts:732`. The other argued a conditional bump to version 3. **I believe the
conditional bump**, for a reason that does not apply to `quad`:

`parseTextContent` rebuilds `TextContent` field by field and **drops every key it does not name**.
An old build that opens a two-run headline paints the whole string in the layer default — the exact
ceiling CS3a exists to remove — and the moment that user saves, the runs are gone permanently.
Silent, lossy, and indistinguishable from a rendering bug. With `quad`, the ignored key was genuinely
non-essential: the layer's retained offset/size/rotation still described a coherent layer. With runs,
the ignored key *is the feature*.

The refusal mechanism already exists and is already tested: `gimpshop.ts:516` throws
`'Unsupported .gimpshop project version.'` for anything outside `{1, 2}`, and `gimpshop.test.ts:172`
pins `version = 3` throwing. The bump is nearly free.

**Decision.** Add `RICH_TEXT_PROJECT_VERSION = 3`. Accept `{1, 2, 3}` on read. Choose the written
version per document: **2** when no text layer carries a run (the entire existing corpus — archives
stay byte-identical and old builds keep working), **3** the moment any layer does. This puts the
clean refusal exactly where it is needed and nowhere else, and it matches what V2 itself established
(`gimpshop.ts:40`: V2 exists so Gradient Map's exact-ramp semantics are explicit to old readers).

Two consequences the implementer must handle:

- `parseManifest` currently **hardcodes** `version: PROJECT_VERSION` in its return (`:538`), so a V1
  file reports as V2 today and a V3 file would report as V2 tomorrow. It must report the version
  actually read, normalizing 1 → 2. Four assertions read that value —
  `gimpshop.test.ts:453`, `:1031`, `:1069`, `:1377` — all four round-trip archives the current
  writer produced at version 2, so they survive read-through reporting but would break under a naive
  unconditional `PROJECT_VERSION = 3`. Verify this before touching the constant.
- The honest cost of refusing: this app self-updates through a service worker, so "an old build" is
  usually a stale cache rather than a distributed installed base, and a hard refusal means that user
  cannot open their own file at all. Widen the error message to name the cause and the remedy — this
  project uses rich text, reload to update — instead of the current bare string. That is a small
  addition and it is the difference between a refusal and a dead end.

### 5.4 Bounds

`normalizeTextRuns` caps runs per layer, following the `MAX_SAVED_SELECTIONS_PER_DOCUMENT` /
`DOCUMENT_LUT_MAX_ASSETS` precedent. Per-character runs on a long text layer are JSON-verbose, and
two byte budgets turn that into silent loss: `estimateTiledSessionBytes` (`sessionRecovery.ts:749`)
JSON-stringifies the whole session and returns `Infinity` past `MAX_RECOVERY_METADATA_BYTES` (4 MB),
which makes the tab report "Not protected" without saying why; `metadataBytes`
(`projectDocuments.ts:192`) does the same for library snapshots. Pick the cap from a measurement of
the JSON cost, not a round number, and state the measurement in the commit message.

### 5.5 How it is proven

There are **no on-disk `.gimpshop` fixtures anywhere in the repo** — zero `*.gimpshop` files, no
`fixtures/` directory. The established idiom is synthetic legacy archives built in memory, and it is
the right tool: `gimpshop.test.ts` has `simpleProjectArchive()` (`:58`), `rewriteProjectArchive()`
(`:41`, which unzips, hands you the parsed `manifest.json` as a mutable object, and re-zips), and
`projectFile()` (`:34`). That is exactly how the V1 Gradient Map migration is proven (`:1128`) and
how the version refusal is proven (`:172`). Extend that file; there is already a
`describe('parseTextContent')` block at `:1248` and a full-archive text round-trip at `:74`.

Five clauses, each individually falsifiable:

1. A hand-authored version-1 and version-2 archive with no `runs` parses to a `TextContent` with no
   `runs` key and identical flat fields.
2. Re-saving it writes `version: 2` and a manifest byte-identical modulo `savedAt`.
3. A genuinely multi-run document round-trips at `version: 3`.
4. `version = 4` is refused; the refusal message names the cause.
5. Malformed, overlapping, inverted, out-of-range, and over-cap `runs` normalize to a valid array or
   to absent — **never** to a dropped text sidecar. A dropped run is a hole in the glyph stream,
   which is worse than the "losing one adjustment is better than the document" rule that
   `parseEffects` / `parseLayerStyles` / `decodeSavedSelections` follow for their own kinds.

**Rendered-output equivalence lives in `src/lib/text.browser.test.ts`, not the node battery.** Node
vitest runs `environment: 'node'` with no canvas — `renderTextToPixels` is unreachable there, and
`prepareCandidate.test.ts:4` mocks it out entirely. Assert it as a **same-build A/B**: render a
legacy-shaped `TextContent` and its round-tripped equivalent through the same renderer and require
byte equality, over a corpus of point text, bounded text, `overflow: 'clip'`, `overflow: 'auto-fit'`,
all three alignments, non-zero `letterSpacing`, and multi-paragraph content. **Do not commit pixel
goldens.** That file's existing ±1 px tolerance style exists precisely because glyph rasterization is
machine-dependent.

---

## 6. Acceptance criteria

### Gates (all green, on the CS3a branch)

| Gate | Command | Expected |
|---|---|---|
| Types | `npm run typecheck` | zero errors |
| Build | `npm run build` | zero errors |
| Unit | `npm run test` | all green; count ≥ the pre-CS3a baseline, new tests added |
| Docs | `npm run docs:check` | green, including the new ADR link |
| UI contract | `npm run ui:contract:check` | green (7 rules) |
| Automation artifacts | `npm run automation:artifacts:check` | green **with no regeneration** |
| Agent parity | `npm run agent:parity:check` | counts **identical** to entry |
| Bundle | `npx vite-node scripts/check-bundle-budget.ts` | no worse than the branch's entry measurement |
| Hosted | `npm run hosted:check` | green |

Notes on three of them:

- **`automation:artifacts:check` must pass without regenerating.** CS3a deliberately changes no
  agent schema, so `npm run automation:manifest && npm run automation:agent-kit` should be a no-op.
  If it is not, something widened the agent surface by accident — investigate, do not regenerate to
  green. Note also that the gate fails on any *unexpected* file under `automation-agent-kit/`, and
  that `docs/generated/openai-automation-*.json` and `openai-browser-mock-*.json` are **recorded
  smoke reports with no writer in `scripts/`** — they are not regenerable and must not be touched.
- **`agent:parity:check` is hand-maintained data, not a generated artifact.** You cannot regenerate
  your way out of it. CS3a pins no new command ids, so the counts must not move. If they do, that is
  a finding to report.
- **The bundle gate is a hard gate and text is already on it.** `src/lib/text.ts` is imported
  eagerly by `src/state/editorStore.ts:81`, so it sits on the **install path**: run machinery added
  there costs precached bytes, and CS1 is already fighting a +20.63 kB non-Agent on-demand overage.
  `src/lib/textEditing.ts` exists solely as the lazy-chunk boundary created by
  `cbcf446 perf(bundle): move optional editor tools off install path` — keep editor-only run
  machinery behind it. Measure before and after with the bundle auditor. **Never hand-tune the
  constants in `scripts/check-bundle-budget.ts` to make this green** (standing constraint,
  finishing plan §"Standing constraints").

### e2e (Chromium, real inputs)

- **`tests/e2e/editor-canary.spec.ts`** — must stay green. Its bounded-text test at `:347` pins
  committed geometry `{boxWidth: 120, boxHeight: 34, overflow: 'auto-fit', x: 24, y: 32}` (`:409`),
  asserts the auto-fit font shrinks on a longer draft, asserts the preview element matches the
  editor element to sub-pixel, and drives Meta+A / ArrowRight / typing through the real textarea. Any
  change to layout math, anchor computation, or the preview DOM moves these. Update them only where
  the restructure genuinely relocated something, and say which assertion moved and why.
- **New coverage in the same spec (CS3a-2)**: select a word in the inline editor, apply a larger
  size and a bold weight, commit, and assert (a) the committed `layer.text.runs` array, (b) that the
  rendered alpha bounds grew, (c) that undo restores a run-free `TextContent`, and (d) that typing
  before the styled word leaves the run covering the same characters.
- **`tests/e2e/agent-run.browser.spec.ts` and `agent-run.shipped.browser.spec.ts`** — must be no
  worse than their entry state. Note that `main` currently carries 23 red Agent Run browser specs
  (CS1 owns attributing them); baseline before and after, and do not inherit the blame.

### Functional acceptance

1. A text layer contains a 48px bold word and a 16px regular clause, sharing one baseline, wrapping
   inside one bounded box.
2. Selecting across the boundary shows mixed-value indications on size, weight, and family; clearing
   the override returns those characters to the layer default.
3. Typing before, inside, and after the styled word keeps the style on the same characters.
4. The document saves, closes, reopens, and looks identical. Undo/redo walks every run edit.
5. A single-style document saved before CS3a opens byte-identically and re-saves at `version: 2`.
6. A PSD with two style runs on one text layer imports as two runs.

---

## 7. Explicitly out of scope

**Wrapping and autofit rework — CS3b.** CS3a makes wrapping run-aware but keeps its current greedy
character: no hyphenation, no justification, no min/max autofit range, no honest overflow badge.
Separable because the wrap *algorithm* and the *style resolution feeding it* are different problems;
CS3a changes what a fragment is, CS3b changes how fragments are chosen. CS3a does unify the two
existing wrappers (§4.3) because leaving a known divergence in place while doubling the metric space
would make CS3b's baseline unreadable — but that unification is behaviour-preserving.

**Baseline grid and guides — CS3c.** CS3a computes a per-line baseline as `max(ascent)` within that
line. That is a *local* baseline, sufficient for mixed runs on one line and insufficient for
document-level rhythm. A document baseline grid is a `Document` concern with snap semantics and an
overlay, and it can be built on top of per-line baselines without changing them. Separable because
CS3a produces the baseline fact CS3c consumes.

**Artboards — CS3d.** A `Document` model change with a long blast radius (compositor, export, save
format, tabs). Nothing about it touches text runs. Fully independent.

**Components and constraints.** Deferred entirely, per the finishing plan. Recorded as deferred, not
silently dropped.

**Per-run `align` and `lineHeight`.** Making these run-scoped means paragraph objects — a third
structural level between layer and run — and that is a larger model change than runs themselves.
CS3a keeps them layer-level. If CS3b needs paragraphs it should introduce them deliberately.

**Agent-authored runs.** `AgentAddTextLayerV1` stays single-style and is *defined* as authoring a
layer with no runs. The reason is `goalExplicitlyAllowsText` (`agentExecutionPolicy.ts:998`), a
fail-closed fence that presence-matches **every** optional typography field against a hand-written
English regex grammar over the human's goal sentence — literally
`if (/\bfont\s+size\b/u.test(normalized) !== (action.fontSize !== undefined)) return false;`,
repeated for weight, stretch, tracking, line height, alignment, bold, italic, colour, and family.
There is no plausible English grammar for "run 1 bold 48px, run 2 regular 16px". Extending the action
would mean weakening that fence, which `AGENTS.md:280` explicitly bans, or designing a new one, which
is new agent authority and is ADR-first per `AGENTS.md:283`. The capability catalog's standing
sentence — *"Existing text remains a local editing task"* (`agentCapabilityCatalog.ts:122`) — stays
true and unchanged, and that is precisely what keeps CS3a free of an authority ADR. Same for
`AutomationTextLayerStep` (`recipes.ts:44`), whose JSON schema branch is `additionalProperties:
false`: leave it alone. Note that these two grammars are already divergent — the agent action has ten
style fields, the recipe step has six but adds `name` and `position` — and anyone "unifying" them
during CS3a silently changes what old saved recipes validate against.

**Selection-scoped type style presets.** `applyTextStylePreset` continues to target the **layer
default**, leaving run overrides intact. Stated here so the semantics are decided rather than
emergent. A selection-scoped preset would be a new pinned command, which would need an
`editorCommandCatalogPin.ts` entry *and* a matching `agentCommandParityDecisions.ts` row with a
non-blank rationale, or `agent:parity:check` R1 fails on landing. Deferred.

**Studio candidates emitting runs.** `prepareCandidate.ts` and `preparePublication.ts` keep emitting
single-style layers. Recorded as the obvious follow-on — a Studio headline currently needs two layers
for two roles — but note the blocker first: `preparePublication.ts:44` gates on
`brand.allowedFontFamilies.includes(input.fontReadiness.fontStack)`, **one** font stack for the whole
publication. If run fonts ever vary, that check silently stops covering what it is supposed to cover.
Either constrain run fonts structurally to the brand allowlist or make the check iterate runs — and
do that in the milestone that introduces Studio runs, not this one.

---

## 8. Risks and open questions

**1. The vertical model is the milestone.** Everything else is bookkeeping. If the baseline work
turns out harder than §4.4 assumes — non-Latin scripts, fallback fonts with wildly different
`fontBoundingBoxAscent`, browsers disagreeing on `'top'` — CS3a-1 slips and CS3a-2 cannot start. The
uniform-line short-circuit is the hedge: it guarantees no regression for existing documents even if
the mixed path needs another pass.

**2. Two code paths for one concept.** The uniform/mixed branch is a real maintenance cost, chosen so
the migration contract is provable by construction. State an expiry: CS3b converges them once the
browser test in §4.4 has recorded the divergence. If CS3b does not, this becomes permanent debt and
somebody should say so out loud rather than let it settle.

**3. Runtime-only failure is the expected failure mode.** `InlineTextEditor` reads
`line.caretStops[]` directly and already tolerates non-monotonic advances from negative tracking. A
run-aware layout that changes `caretStops` semantics breaks arrow keys, click-to-position, and
selection rectangles while `tsc` and the build stay perfectly green. This project has the lesson
recorded from GLSL: exercise it in a real browser. `src/lib/text.browser.test.ts` is the harness.

**4. Offset rebasing is the second-most-likely bug, and it is silent.** Nothing in the store re-maps
offsets today. A wholesale `{ content: draft }` commit invalidates every boundary past the edit
point, and the symptom is "my bold word moved", which reads as a rendering bug and is not one. It
needs its own test block (§4.10), not a line in a larger one.

**5. `sessionRecovery.ts:599` is a latent aliasing bug waiting for this field.** It shallow-spreads
`{ ...layer.text }` into a structured clone. Every sibling in that function deep-clones — `offset`,
`sourceSize`, `size`, per-effect `params`, per-style `params`, the whole `sourceProvenance` tree —
so `text` is already the odd one out and gets away with it only because every current field is a
primitive. Add `runs` and the checkpoint shares an array with the live document: post-checkpoint
edits mutate the "saved" state, and the recovery record stops describing the moment it claims to.

**6. Two persistence surfaces have no validation at all.** `isStoredTiledSession`
(`sessionRecovery.ts:822`) checks only that `document.layers` is an array;
`projectDocuments.ts:618-627` applies only `normalizeStoredLutDocument` and `normalizeLayoutFrames`.
Both structured-clone `Document` straight in and out of IndexedDB, with no manifest and no version
to bump. Miss either normalization and the bug appears only after a crash or a library reopen —
exactly the situation where the user has no other copy.

**7. The writer/reader asymmetry in `gimpshop.ts` is the classic trap.** The writer at `:214` spreads
`{ ...layer, rasterAsset, maskAsset }`, so `runs` serializes automatically with no writer change and
no type error. The reader at `:1017` names every field and drops the rest. Forget the parser and
saving looks perfect, loading silently discards everything, and nothing complains — not `tsc`, not
the build, and not a test that only asserts on the written manifest. Only a full round-trip through
`parseGimpshopProject` catches it.

**8. Where the surveys contradicted each other, and what I believe.** Named, not averaged:

- *Merge status of the substrate lane.* Resolved by running the commands (§3.1). The lane **is** in
  the Studio stack, as rebased commit `3e5da18`. The survey that flagged the SHA trap was right.
- *`PROJECT_VERSION`.* One survey said 1, another said 2. **2 is correct** at `codex/studio-finish`;
  I read `gimpshop.ts:41`. The "1" reading came from the stale substrate worktree, whose `text.ts`
  and `InlineTextEditor.tsx` are also older than the branch CS3a targets. Any conclusion drawn from
  that worktree needs re-checking against `codex/studio-finish`.
- *Version bump vs additive-optional.* A genuine design disagreement, not a factual one. I chose the
  conditional bump (§5.3) because an old build's silent destructive re-save is a different category
  of harm from `quad`'s degraded-but-coherent render, and because the refusal machinery already
  exists and is already tested. The counter-argument — a stale-service-worker user gets a hard
  refusal on their own file — is real, and the mitigation (a refusal message that names the remedy)
  is a partial answer, not a complete one. **If the owner prefers additive-no-bump, say so before
  the ADR is written**; it is a one-line change then and a format migration later.
- *Minimum honest UI.* One survey offered a run-list inspector as a cheaper alternative to selection
  plumbing. I rejected it: nobody designs by picking rows out of a list, and the range already
  exists in `InlineTextEditor` — the work is publishing it, not building it. But the rejection is a
  judgement about product feel, not a measured fact, and it is the decision most worth revisiting if
  CS3a-2 runs long.

**9. Open question the spec does not answer.** Whether the selection range should live in the store
or travel as a prop (§4.8). Both work. Store-resident is better for the inspector and worse for the
bundle boundary — `InlineTextEditor` is a deferred chunk and `PropertiesPanel` sits behind the lazy
`EditorChrome` barrel, and a store field is eager by construction. Decide it in the implementing
commit with the bundle measurement in hand, not now from a spec.

**10. Cost honesty.** If the agent action stays single-style, the automation cost of this milestone
is zero — no regeneration, no parity row, no ADR for authority. If anyone widens it, add an ADR, a
redesigned natural-language fence, and a rewrite of `goalExplicitlyAllowsText`. That single decision
is roughly the difference between CS3a being an L and an XL. It is already made, above; this note
exists so it does not get quietly unmade.

---

## 9. Guardrails restated

Canvas 2D use in `renderTextToPixels` is **permitted and unchanged**. `AGENTS.md:27-28` and `:349`
ban canvas2d for layer *compositing and filters*; this is a source-pixel producer that hands bytes to
the compositor, the same class as `renderVectorToPixels` (which `vector.ts:241` explicitly calls "the
escape hatch `renderTextToPixels` uses"). Cite this distinction in the implementing commit so a
reviewer scanning for canvas2d does not relitigate it.

No backend, server, Electron, or native dependencies. Adjustments stay non-destructive GEGL-style
nodes — text is already a sidecar that re-rasterizes into the layer source texture, and CS3a does not
change that. Never `git add -A` in any worktree of this repo; peers write to the same tree. Bundle
budgets are never hand-tuned to green. One milestone at a time: finish and verify CS3a-1 before
starting CS3a-2.
