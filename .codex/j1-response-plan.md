# GIMPshop Web — J1 response plan

*Synthesized from six designed-and-critiqued proposals. Every number below was re-verified against
`4073fc8` with a fresh `npm run build`; where a design's figure disagreed with the tree, the tree wins.*

---

## 1. Verdict

**Two of the six are worth building this cycle, two are cheap enough to land alongside them almost for
free, and two should not be started.** J1's deployment answer turns on three things — editable path
anchors, character/paragraph runs, and parameters on photo actions — and the honest reading of the
critiques is that **you can buy two of the three, not all three**. Pen anchors and photo-action
parameters both shrink from XL to L once the reviewers' corrections are applied (drop segment
hit-testing and insert-anchor from Pen v1; drop the tile-history rewrite and the recipe-schema
widening from photo actions), and together they answer J1 #1 and #3 — the two he called "the last 10%"
and "the parameters *are* the craft." **Character/paragraph runs is genuinely XL and does not shrink**:
its flagship no-regression test cannot run in this repo's Node vitest environment, its baseline model
change moves every glyph on any layer that gains a run, and its only stated bundle escape hatch is a
refactor rather than a lever. So the shortest path to changing J1's answer is: *ship anchors and photo
parameters this cycle, tell him type runs is next and is a quarter's work, not a sprint's.* Along the
way, take the two XS items (**tab ceiling**, **light-theme contrast**) because they are constants and
class swaps and they close two of his six "small cuts" for nearly nothing, plus the **print Tier 0**
honesty fix at S — but relocate its centerpiece from a toast into `docs/CAPABILITY_MATRIX.md`, which I
grepped and which contains **zero** mentions of CMYK, soft proof, or print. The binding constraint on
all of it is **12.80 kB of install-precached gzip headroom**, which fits one big feature comfortably and
both only if measured between them.

---

## 2. Ranked table

| # | Issue | Verdict | Revised effort | What it unblocks | Confidence |
|---|---|---|---|---|---|
| 1 | **Photo-action parameters + preview** | Build, with 4 corrections | **L** (was XL) | J1 #3. 21 of 22 whole-layer filters become adjustable; canvas preview; optional selection clip | High |
| 2 | **Editable Pen anchors** | Build, scope-reduced | **L** (was XL) | J1 #1, "highest leverage." Anchor + handle drag/nudge/delete/convert on committed paths | High |
| 3 | **Tab ceiling 8 → 24** | Build now | **XS** | J1 #7. Also fixes two silently-coupled caps that would destroy user data if only one moved | High |
| 4 | **Light-theme status contrast** | Build now | **XS** | J1 #6. 5 class swaps + a new `check-ui-contract` rule that prevents recurrence | High |
| 5 | **Print Tier 0 (honesty only)** | Build, re-aimed | **S** | J1 #10 "say so louder" — but in the matrix, not a toast | High |
| 6 | **CAPABILITY_MATRIX split** | Build when the above are done | **L** (was M) | J1 #4 and the whole PM half of his review | High |
| 7 | **Straighten / arbitrary rotation** | Defer one cycle | **M** | J1 #5. Blocked on an owner call about PSD/ORA export loss | High |
| 8 | **Character/paragraph runs** | **Not this cycle** | **XL** | J1 #2. Real, wanted, and four times the size of anything else here | High |
| 9 | **Mask unlink** | **Blocked** | L + ADR | J1 #8. Needs ADR 0027 and a compositor file no design touched | High |
| 10 | **Soft proofing (print Tier 1)** | **Not doing** | XL | Nothing J1 ranked above #10 | High |
| 11 | **CMYK output (print Tier 2)** | **Killed, on record** | — | — | High |

---

## 3. Issue by issue

### Ground truth: the bundle gates

Every design quoted different numbers. I rebuilt at HEAD and ran the gate:

```
entry              301.37 / 340.00   →  38.63 kB free
boot               505.72 / 520.00   →  14.28 kB free
install-precached 1067.20 / 1080.00  →  12.80 kB free   ← the binding gate
on-demand          225.63 / 300.00   →  74.37 kB free
```

**`PLAN.md:7005`'s "precached 5.22" is stale** — three designs planned against it and one declared
itself infeasible on that basis. Actual headroom is 12.80 kB. That is better news than any design
assumed, and it is still only enough for roughly one of items 1–2 without measuring in between.

One correction to a widely-repeated escape hatch: the `await import()` of
`src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts` (~158 kB of raw algorithm source currently on
entry) buys **entry and boot, not precached** — the bytes relocate into another precached chunk. It is
the right lever if boot goes red; it does nothing for the gate that actually binds.

---

### 1. Photo-action parameters and preview — **build, L**

**Design as corrected.** One generic descriptor-driven dialog, not 21 bespoke ones. A new
`PhotoActionParamSpec` closed union (`number` / `choice` / `boolean` / `seed`) in a new leaf module
`src/ui/canvas/pixelOps/wholeLayerFilterParams.ts`; each entry in `WHOLE_LAYER_FILTERS`
(`src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts:66`) gains `params`, and its frozen option
literals become the descriptor defaults. One `PhotoActionDialog.tsx` in the already-lazy
`src/ui/dialogs/menuBarDialogs.ts` barrel. Preview renders on the **real canvas** through the existing
WebGL2 path (readback → bounded 384 px process → `uploadPixelsToLayer`), never in a canvas2d thumbnail,
and Apply restores the original *before* invoking the untouched
`commitWholeLayerPixelOpTransaction` — so the preview structurally cannot become the commit.

**Four corrections that are load-bearing, and two of them shrink the work:**

1. **The count is 22, not 23.** `WHOLE_LAYER_FILTERS` has 22 entries; `AUTOMATION_PHOTO_ACTIONS`
   (`src/lib/automation/recipe/recipes.ts:62-88`) has 25 — that is where J1's number comes from. 21
   get parameters, `equalizeImage` declares `params: []`. `content-aware-fill`, `smooth-fill`,
   `match-color-to-below` and `extract-palette` run through separate runners and are phase 2.
2. **Drop the tile-history claim.** The design promised selection-clipped edits would cost *less*
   history by swapping `uploadPixelsToLayer` for `applyImageRegion` + `planLayerTileHistory`, while
   also promising `commitWholeLayerPixelOpTransaction` stays untouched. Those are mutually exclusive
   commit shapes — the transaction owns checked copy → upload → full-buffer readback verify → checked
   copy → commit. **Clip the pixels, keep the full-layer verified transaction.** Same user-visible
   result, one blocker removed.
3. **Do not add `params` to the recipe-step JSON schema.** I read it: `recipes.ts:1170` is
   `required:['type','action'], properties:{type,action}, additionalProperties:false`, and that schema
   is the path provider-authored plans travel. Adding `params` hands providers per-pixel parameter
   authority, trips `AGENTS.md`'s "new agent authority requires an ADR first," and falsifies
   `docs/CAPABILITY_MATRIX.md`'s "no parameter tokens" claim. `agentExecutionPolicy.ts:261` gates on
   `step.action` alone, so parameters would ride past the policy unvetted. Parameters reach pixels via
   the human dialog and `EDITOR_COMMAND_PARAMETERS_V1` only.
4. **Suppress autosave while a preview is live.** The preview's `copyLayerChecked` changes
   `resourceCheckpointSignature`, so the 2500 ms autosave timer can snapshot preview-modified pixels
   into `resourceCheckpointRef` — the buffer replayed after WebGL context loss. Preview pixels would
   silently become truth with no history entry. Add a `previewActiveRef` checked before
   `captureResourceSnapshot`, and a context-lost branch that refuses restore rather than attempting it.

**Also fold in:** replace the 22 byte-golden fixtures with the cheaper, stronger invariant —
`spec.process(fixture, defaults)` must be byte-identical to calling the algorithm with the transcribed
literal object (this still catches an `h`-vs-`sigma` mis-wire, and several filters are seeded or carry
their own internal `workingEdge` so goldens are partly meaningless). Put the descriptor tables in the
leaf params module, not the registry, so the future `await import()` of the registry stays available.
Note the real behaviour change: `menuItemRequiresInput` derives `requiresInput` from `opensDialog`, so
21 pinned catalog rows flip and `run_editor_command` callers need `allowUi: true` or a full parameter
record — a CHANGELOG-worthy break for external agent-kit consumers.

**Cost.** ~1.2 kB gzip of descriptors on entry (38.63 kB free — fine), ~2.5 kB for the 13th dialog in
the precached `menuBarDialogs` chunk. **~3.7 kB against 12.80 kB precached.**

**Open questions.** Retinex's `scales: [15,80,250]` triple has no home in a closed spec union — three
number specs, a preset `choice`, or leave it fixed? Selection-clip default is proposed on in the dialog
and off in recipes, which means menu and recipe give different results with a live selection; is that
asymmetry acceptable? Should cheap uncapped filters preview at full resolution so the "384 px preview,
1024 px result" caveat never needs stating?

---

### 2. Editable Pen anchors — **build, scope-reduced, L**

**Design as corrected.** The read path already exists: `VectorAnchor`/`VectorSubpath`/`VectorPath`
(`src/model/VectorContent.ts:13-59`), the read-only blue overlay at `CanvasView.tsx:3551-3564`, and one
commit door — `updateVectorContent(layerId, content, label)` at `editorStore.ts:5337`, which I read
end-to-end: it validates all-or-nothing, refuses locked layers, runs one `runDocumentCommand`, and
re-rasterizes on **both** the do and the undo hook. Missing: a hit test, transient drag state, and pure
edit operations. Add a pure `src/lib/vectorPathEdit.ts` sibling to `penDraft.ts`, a `vectorEdit`
`CanvasInteraction`, a `penMode: 'draw' | 'edit'` tool option (GIMP's Paths Design/Edit split rather
than a new Photoshop `A` tool), and a store-level `vectorSelection` so the Inspector can follow the
canvas.

**Four corrections, one of which cuts the scope:**

1. **Ship anchor + handle editing only in v1; defer insert-anchor.** The design planned to recover a
   `(subpath, segment, t)` triple from `flattenVectorPath`. I read it: `FlattenedSubpath` is
   `{ points, closed }` (`src/lib/vector.ts:2-7`) with no segment index and no `t`, and `appendCubic`
   is *adaptive* recursive subdivision, so vertex index is not even monotone in `t`. Segment
   hit-testing needs a real `closestPointOnCubic` solver — new math, unbudgeted bytes, against 12.80 kB.
   **Dropping it removes the biggest byte risk and most of the new math.** Alt-click-to-insert becomes
   a follow-up M.
2. **A live preview render path is required and the design denied needing one.** The overlay gate is
   `activeTool === 'pen' && interaction?.type !== 'pen'`, which stays *true* during a `vectorEdit`
   drag, so it would keep drawing pre-drag geometry — and the proposed interaction carries no current
   pointer and no derived content, so `CanvasView` could not compute the dragged shape anyway. Fix:
   add `currentDocument` and a derived `previewContent` to the interaction (recomputed each move from
   `startContent`, never from the last frame — plain JSON, no textures), admit `vectorEdit` to the
   overlay branch, and make the two document-space mappers take content explicitly.
3. **`drawPenAnchors` cannot "gain an optional argument."** Its signature is
   `(context, toScreen, anchors: readonly PenDraftAnchor[], cursor)` at `CanvasView.tsx:869`, and
   `vectorLayerAnchorsInDocumentSpace` (`:911-937`) `flatMap`s shapes→subpaths→anchors into one flat
   array, destroying the `(shape, subpath, anchor)` triple before drawing. Restructure the mapper to
   emit the triple and add a separate `drawVectorEditAnchors`, leaving the draw-mode path untouched.
4. **Pick one meaning for Alt.** The design gave it three incompatible jobs. Use the
   Illustrator/GIMP convention: **Alt = break tangent while dragging a handle**, and (in the follow-up)
   Alt-click on a segment = insert. Delete the "held-Alt flips draw↔edit" idea.

**Also fold in:** reuse `penAnchorWithSymmetricHandles` (`src/lib/penDraft.ts:33`) — it is already most
of the smooth-handle math the design reimplemented — and `penDraftSummary` (`:77`) as the model for
`vectorSelectionSummary`. Guard the quad drag math: `documentToLayerPoint` returns a `±1e9` sentinel on
inverse failure, and `validateVectorContent` accepts finite numbers, so an unchecked delta corrupts
geometry silently; drag by mapping the *current* pointer with a fixed grab offset rather than
accumulating a delta. Budget the `vectorSelection` store field honestly — the `effectSoloTarget` slot
it sits beside appears in ~14 places including an integrity check that throws. Add `docs/USER_GUIDE.md`
(the design's file list omitted it; it repeats the not-editable claim) and the `ToolOptionsBar`
`ToolGuidePill` tooltip literal. The coalesced-nudge argument checks out, but the rule at
`editorStore.ts:1513-1517` ("resource-backed edits must leave `undoDocument` absent") must be **amended
in place** to "…that retain snapshots," listing `updateVectorContent` as the vetted exception.

**Cost.** ~4–6 kB gzip landing on entry, boot, **and precached** (CanvasView is eager). **This plus
item 1 is ~8–10 kB of 12.80.** Measure between them.

**Open questions.** `penMode` vs a real Direct-Selection tool — J1 is a 20-year Photoshop user who
reaches for `A`, and a new `ToolId` moves this back toward XL. Should `vectorSelection` be an array
from day one so multi-select is not a later migration? Should the Pen auto-enter Edit mode on a layer
that already carries a vector sidecar?

---

### 3. Tab ceiling 8 → 24 — **build now, XS**

`MAX_DOCUMENT_TABS = 8` (`src/lib/documentTabs.ts:6`) is an arbitrary constant used in exactly one
predicate. The real guards are already there and already bind: 512 MiB per tab and 1 GiB per session
(same file, lines 7–8), enforced at capture and forward at every growth gesture. The strip already
scrolls and its keyboard nav already wraps.

**The value is not the constant — it is the two silently coupled caps.** Raising tabs alone would be a
data-loss bug:

- `MAX_RECOVERY_SESSION_RECORDS = 8` (`src/lib/sessionRecovery.ts:108`) — checked at **two** sites,
  `:272` (write) and `:771` (fit). Tabs 9+ get no crash checkpoint and show "Not protected."
- `MAX_SAVED_SELECTION_DOCUMENTS = 8` (`src/model/SavedSelection.ts:58`) — its own comment says it
  matches `MAX_DOCUMENT_TABS`, and the eviction at `src/state/slices/selectionSlices.ts:424-432`
  **destroys** the oldest document's saved selections past the cap.

Note `MAX_SAVED_SELECTIONS_PER_DOCUMENT = 8` at `SavedSelection.ts:56` is a *different* cap and must
not move by pattern-match. `documentTabs.test.ts:146` already derives its fixture from the constant, so
it self-updates. Add a test pinning the three-way relationship, plus six copy sites across
`docs/manual/` and `docs/USER_GUIDE.md`.

**Open question:** 24, or remove the count cap entirely? The byte gates bind first. J1 said twenty. A
count cap is a cheap fail-safe against a strip that is unusable long before 1 GiB.

---

### 4. Light-theme status contrast — **build now, XS**

The tint defect J1 read about is **already fixed and already guarded** — `npm run ui:contract:check`
runs clean with 5 rules, and rule 5 derives its ban list from `tailwind.config.js`. What remains is a
small, exhaustible set of fixed-palette classes:

- `src/ui/automation/aiTreatmentWorkspaceModel.ts:152` — `border-yellow-400/40 bg-yellow-400/10` on the
  "Planning Canceled" card → `border-warn-border bg-warn-surface`, the idiom
  `AgentOutputWorkspace.tsx:284` already uses.
- `src/ui/projects/CullMode.tsx:490,499` and `src/ui/projects/ProjectDetail.tsx:1308,1317` — the star
  rating at `amber-400`, ≈1.5:1 on the light panel → `text-warn` / `fill-warn`.
- `CullMode.tsx:671` and `ProjectDetail.tsx:1253` (`bg-black/55`, not `/60`) stay — fixed foreground
  over a fixed scrim is theme-independent by construction.

**The durable part is rule 6** in `scripts/check-ui-contract.ts`: ban fixed palette colours in colour
utilities *unless the same line also sets `bg-black/…` or `bg-white/…``. Note the rule engine evaluates
`pattern.test(text)` **per line**, so state it as a whole-line negative lookahead or extend the `Rule`
interface — a multi-line `className` with the scrim on another line would false-positive. Then rewrite
`docs/manual/accessibility.md:443-449`, which is now stale in both halves. That is J1's "documenting a
defect isn't remediating it," answered directly.

**Adjacent gap this does not fix, flagged for its own lane:** `text-accent` appears at 127 non-test
sites and `text-danger` at 31, and `AGENTS.md` itself measures both below 4.5:1 on the dark theme. That
is a real 1.4.3 exposure, it is not J1's item 6, and sweeping 158 sites is not small.

---

### 5. Print Tier 0 — **build, re-aimed, S**

The mitigation is right; **the surface is wrong**. I grepped `docs/CAPABILITY_MATRIX.md` (115 lines,
56,458 bytes) for `cmyk`, `soft proof`, and `print`: **zero hits** — the only `print` matches are inside
"fingerprint." J1's premise ("the matrix says it plainly") is false, and the design accepted it. A
buyer deciding whether this app fits a print workflow reads the matrix, not a toast that fires after
they have already applied a filter.

**So Tier 0 is, in priority order:**

1. **A print row in `docs/CAPABILITY_MATRIX.md`** — "Deliver for print (CMYK, soft proof) · Not
   shipped · No CMYK export, no output-profile conversion, no soft proof." This is the whole point.
2. One line in `ExportDialog.tsx` near the format block: "Every format exports RGB, tagged sRGB. There
   is no CMYK separation and no output-profile conversion."
3. The `halftoneImage` toast at `wholeLayerFilterRegistry.ts:163-168` — "…a CMYK look, not a color
   separation" — pinned by an assertion so a later copy pass cannot drop it. Check the ~95-char string
   against the toast surface first.
4. **Docs sweep is wider than the design listed.** `CMYK Halftone` appears in `README.md:309-310`,
   `docs/USER_GUIDE.md:1487`, `docs/manual/adjustments.md:63`, `docs/manual/filters.md:266,327` — and
   `README.md` is inside the `docs:check` walk.

**On the rename: I recommend against it as proposed.** The mechanics the design worked out are correct
and necessary *if* you rename — `MenuBar.tsx:2676` declares no `commandId`, so
`editor.image.cmyk-halftone` is derived from the English label and is pinned plus keyed by two
agent-parity rows; you must add the explicit `commandId` first, rename second, and read the pin diff to
confirm `id` did not move. But the proposed title `Halftone Screen (CMYK Look)` collides with the
shipped GPU op `halftone` (`src/engine/ops/registry.ts:455`), which `docs/manual/filters.md:327`
already sets side-by-side with it. Either keep the discriminating word first, or leave the title alone
and carry the honesty in the toast, tooltip and docs — which is cheaper and loses nothing.

Also fix `AGENTS.md`-citation drift the design introduced: there is no American-vs-British spelling rule
in §Copy conventions. The terminal-period rule is real.

---

### 6. CAPABILITY_MATRIX split — **build after 1–4, L**

The diagnosis is right and the shape is right: keep the filename (`README.md:766`,
`docs/USER_GUIDE.md:1040`, `docs/manual/README.md`, and a **shipped string literal** at
`src/lib/automation/agent/mcpToolCatalog.ts:494` all name it, so a rename edits a precached chunk for
no product reason), turn page one into a ~24-row / 5-column decision table with hard cell caps and
closed vocabularies, and move all 62 current entries verbatim into a new `docs/CAPABILITY_APPENDIX.md`
with a dated correction log. The gate that enforces 1:1 parity between appendix entries and rows is the
part that stops it re-decaying.

**Three corrections:**

1. **The evaluator cannot live in `scripts/check-docs.ts`.** I grepped: that file has **no**
   `process.env.VITEST` guard and no `run()` wrapper — it is top-level-await with side-effecting IO at
   module scope and five `throw` paths. Importing anything from it under vitest runs the entire docs
   gate. Put `evaluateCapabilityDocs()` in a new `scripts/capability-docs.ts`, imported by both
   `check-docs.ts` and a new test.
2. **A repo-wide fragment check goes red on day one.** `localTarget()` strips `#fragment` today, and
   three cross-file anchors are already broken — including `docs/CAPABILITY_MATRIX.md:113`
   → `USER_GUIDE.md#project-batch-automation-pro`, whose real heading is at `USER_GUIDE.md:727`
   ("Project batch automation (Pro workspace)"), inside the block the design says survives verbatim.
   Either scope the check to the matrix/appendix pair, or fix all three in the same commit. Decide in
   the spec; a repo-wide check landed silently gets blamed on the split.
3. **~20 manual chapters reference the matrix**, several naming section headings this design deletes
   (`docs/manual/overview.md:22`, `performance-and-privacy.md:303`, `saving-and-export.md:334`). Most
   are bare backtick mentions the link walk will not catch, so they rot silently. This sweep is what
   makes it L rather than M.

Two measurement errors to drop from the spec: the 1,400-word cell at line 43 is 452 words / 3,482 bytes
(J1's own "800-word" is closer), and line 38 is 338 words, not the 1,100-word `ProjectMissionScopeV1`
schema (which is a 27-word bullet at line 108). A section headed "measured, not asserted" cannot carry
an unmeasured 3×. Also: `PLAN.md:6990` records 639 files / 8,183 tests against the matrix's front-page
claim of "234 Vitest files / 3,013 tests" — stale by ~3×, gated by nothing, and the print row above is
the second-highest-value line on the new page one.

**Open questions.** Do the five hand-editing rows (print, type runs, Pen anchors, linked placement, tab
ceiling) belong in a document that has so far described only automation authority? Recommend yes — that
absence is exactly why it is unhandable to a client — but it is an editorial scope call, and the
fallback is a 19-row automation-only table. Also: the design's own worked examples violate its own
closed approval vocabulary, so the vocabulary needs a free-text tail rule or a `Not applicable` member,
decided in the spec.

---

### 7. Straighten — **defer one cycle, M**

The engine work is genuinely zero: `Compositor.ts:210` already maps document pixels backwards through
layer rotation, so an arbitrary-angle straighten is a pure `Document → Document` function structurally
identical to `commitCrop` — rotate every layer centre about the document centre, sum rotations,
auto-crop to the largest inscribed rect, re-base offsets. No resampling, one history entry, fully
reversible. It belongs as a **mode of the Crop tool** (`src/lib/commandAliases.ts:301` already maps
`straighten` onto Crop and currently lies), not a new `ToolId`.

**Why it defers rather than ships:** the reviewer found a user-data surprise the design never
mentions. `src/lib/project/openRaster.ts:776` warns `rotation-not-exported` for any layer with non-zero
rotation and exports integer x/y only; `src/lib/project/photoshop.ts:1139-1143` does the same. **A
straighten sets non-zero rotation on every raster layer, so every straightened document exports to PSD
and ORA fully un-straightened**, one lossy warning per layer. Rotate 90° avoids this precisely because
it resamples. That is an owner call — disclose it, or offer a pixel-baking variant — and it should not
be made under sprint pressure.

Two other fixes for whenever it lands: the transform predicate must be `type === 'raster'`, not
`type !== 'group'` (`src/model/types.ts:64` is `'raster' | 'group' | 'adjustment'`, and the design's own
test requires adjustment layers untouched — text and vector layers are `type: 'raster'` with sidecars).
And decide what a menu-invoked Straighten does to an active selection, since `commitCrop` clears it
inside an explicit gesture but a numeric dialog would discard it silently.

---

### 8. Character/paragraph runs — **not this cycle, XL**

This is J1's #2 and it is real work that should happen — just not in the same cycle as items 1 and 2.
The model is right (optional `runs` + `paragraphs` sidecar on `TextContent`, size as a *multiplier* so
every fit/preset command keeps working, additive with no `PROJECT_VERSION` bump following the `quad`
precedent), and the chokepoint claim checks out: `renderTextToPixels` (`src/lib/text.ts:7`) is the sole
pixel producer for four consumers, so making it run-aware makes text-to-selection and hit-testing
run-aware for free.

**What makes it XL and not shrinkable:**

- **The flagship test cannot run.** The design's load-bearing proof — render the same content down both
  branches, assert byte-identical output — is listed as a vitest unit test. `vitest.config.ts:22` sets
  `environment: 'node'`; there is no `canvas` package; `renderTextToPixels` calls
  `document.createElement('canvas')` at `text.ts:8`. That is why there is no `src/lib/text.test.ts`
  today (I checked: `textCss`, `textOptions`, `textSelection`, `textStylePresets` have tests; `text.ts`
  does not). It needs a Playwright pixel harness that does not exist, with a tolerance rather than byte
  equality, and that cost is nowhere in the estimate.
- **The identity claim is false as specified.** The legacy path is `textBaseline='top'` +
  `ctx.textAlign=text.align` + whole-line `fillText`; the run branch changes both to `'alphabetic'` +
  left-anchored per-segment drawing at a summed-`measureText` cursor. Two independent sources of
  divergence. The consequence is not a red test — it is that **adding one run shifts the entire layer**,
  silently invalidating any prior `centerTextLayer`/`fitTextLayerToWidth` and contradicting the manual's
  documented promise that `y` is the top of the first line. Fix: keep `'top'` in the run branch and
  derive per-segment offsets relative to the paragraph base font.
- **The bundle mitigation does not exist.** The stated reserve is deferring `textCss.ts` behind
  `await import()` at "three clipboard callbacks" — but those three cited lines are import statements,
  and `PropertiesPanel.tsx:2027-2028` calls `textLayerClipboardPayload`/`textLayerHandoffDetail`
  **synchronously during render** to drive the handoff preview. It is a refactor, not a lever.
- Plus: the Inspector interaction plan fights `onBlur={commitContentDraft}` at
  `PropertiesPanel.tsx:2077` (clicking a Bold button blurs the textarea, destroying the selection *and*
  firing a content commit in the same tick); the PSD warning-set claim is backwards
  (`photoshop.test.ts:499` is `arrayContaining`, so adding a code produces no diff — the whole stated
  justification); ordinal-indexed paragraph overrides cannot represent PSD `paragraphStyleRuns`, which
  are character spans; per-run `fontStretch` would silently do nothing because `text.ts:27-29` sets it
  as a separate context property, not part of the font shorthand; and every new line in the run branch
  is unreachable under `environment: 'node'` and dilutes an 85%-branch coverage threshold.

**Recommended posture:** tell J1 this is a quarter, not a sprint, and that the text *box* + wrapping
slice ships after it (wrapping needs the run layout engine; runs do not need the box). Do not start it
alongside items 1–2.

---

## 4. Proposed sequence

**Phase 0 — do first, half a day, unblocks the estimate.**
Correct `PLAN.md`'s stale bundle line (precached headroom is 12.80, not 5.22) and decide the two owner
calls that gate later phases: the Straighten PSD/ORA export disclosure, and whether the matrix decision
table covers product boundaries or automation only.

**Phase 1 — three lanes in parallel, fully disjoint.**

| Lane | Item | Files touched | Collides with |
|---|---|---|---|
| A | **Photo-action parameters** (#1) | `src/ui/canvas/pixelOps/**`, `CanvasView.tsx`, `MenuBar.tsx`, `src/ui/dialogs/**`, `recipe/editorCommands.ts` | Lane B on `CanvasView.tsx`; **serializer:** `editorCommandCatalogPin.ts` |
| B | **Tab ceiling** (#3) | `documentTabs.ts`, `sessionRecovery.ts`, `SavedSelection.ts`, 6 doc files | none |
| C | **Light-theme contrast** (#4) | `ui/projects/**`, `aiTreatmentWorkspaceModel.ts`, `scripts/check-ui-contract.ts`, `accessibility.md` | none |

Lanes B and C are XS and touch nothing lane A touches. Land B and C first so lane A owns the pin
regeneration alone.

**Phase 2 — serial after A, because of bytes.**
**Pen anchors** (#2). Measure precached at lane A's tip before starting: A costs ~3.7 kB, leaving ~9 kB
against a ~4–6 kB feature. If it goes red, the answer is not raising the fence — it is deferring the
three discrete non-per-frame operations behind an `await import()` with a `BOOT_FORBIDDEN_SOURCE_PREFIXES`
entry (the `exposureFusion` / `tiff16` precedent). Pen anchors collides with lane A on `CanvasView.tsx`
and `MenuBar.tsx`, which is why it is serial rather than parallel.

**Phase 3 — parallel, docs-only, no code collisions.**
**Print Tier 0** (#5) and the **CAPABILITY_MATRIX split** (#6). These overlap on exactly one file —
`docs/CAPABILITY_MATRIX.md` — so land Tier 0's print row *first*, then the split treats it as one more
row to relocate. Print Tier 0 also touches `MenuBar.tsx` and the command pin if you take the rename, so
if you do, sequence it after Phase 2.

**Phase 4 — one at a time, owner's choice.**
Straighten (#7) if the export question is answered; then character/paragraph runs (#8) as its own
milestone with a Playwright text harness budgeted up front.

**Byte ledger across the plan.** Phase 1 ≈ +3.7 kB precached. Phase 2 ≈ +4–6 kB. Phase 3 ≈ 0 (docs and
a Node script; `dist/` contains no docs directory). Total ≈ 8–10 kB of 12.80. That is the entire cycle's
headroom, and it is why items 7–9 are not in it.

---

## 5. Not doing, and why

**Character/paragraph runs, this cycle.** Not killed — J1's #2 and genuinely wanted — but XL and
un-shrinkable. Its no-regression proof needs a browser test harness that does not exist, its baseline
model change moves glyphs on any layer that gains a run, and its only bundle reserve turned out to be a
refactor. Scheduling it beside two other L features is how all three arrive half-finished.

**Mask unlink.** *Blocked, and correctly so.* `maskLinked` genuinely exists, is persisted, is even
search-indexed, and I confirmed `grep maskLinked src/engine src/ui src/tools` returns **nothing** — the
app advertises a state it cannot enter. But giving it meaning changes the layer-model geometry contract,
which `ADR 0012` established requires an ADR before code. And the design missed the one file that
matters most: `src/engine/compositeDirtyRegion.ts` maps **both** `'layer'` and `'mask'` edits through
`mapSourceRectToDocAabb(layer, …)` at `:150`/`:368` using the *layer* transform. Under ADR 0016's
incremental path, painting an unlinked mask would repaint the wrong document rect — silent visual
corruption no proposed test catches. Also: the claim that one `useDrawableTarget` substitution fixes
every paint tool is wrong; clone, heal, dodge/burn, sponge, blur/sharpen and smudge already refuse mask
targets, so the reach is brush/eraser/bucket/gradient only. Revisit with ADR 0027 and that file in scope.

**Soft proofing (print Tier 1).** Designed competently, and I would still not fund it. It is XL, not L:
for a CMYK profile the `A2B0` tag is a **four-dimensional-input** CLUT, a materially different problem
from the 3-D case the design reasons about, stacked on lut8/lut16/mAB/mBA stage ordering, the Lab v2
(0xff00) vs v4 (0xffff) silent-wrong-colours split, the repo's first-ever WebGL2 3D texture surface, a
new on-demand bundle segment, and a `scripts/sw-build.ts` change the design omitted entirely — I checked,
and each segment is a hardcoded predicate at `:93`/`:128`/`:152`, so adding the constant without
teaching sw-build would fail the install-precache assertion on the first build. It competes for boot
headroom with IMP30 R3. J1 ranked it #10 of 10.

**CMYK output (print Tier 2). Killed, and the reasoning goes on the record in ADR 0017.** Three
decisive reasons: (a) we cannot ship a press profile — a CMYK `B2A0` lut16 at 33 nodes is ~287 kB for
that *one tag*, real profiles run 0.5–2 MB and barely gzip, so **one press profile is larger than the
app's entire 1080 kB install-time JS budget**, and they are licensed; (b) a separation we invent
(K = 1 − max(R,G,B), no black generation, no UCR/GCR, no ink limit) is strictly worse than nothing — it
is the CMYK Halftone confusion with a *file* attached, and files go to printers; (c) what print actually
wants is PDF/X-4 with an OutputIntent, not a CMYK TIFF, and we already write `/ICCBased` PDF. Write the
byte and licence arithmetic into ADR 0017 so this is a decision on record rather than a silence — that
is the "say so louder" J1 asked for, aimed at the right surface.

**The 158-kB algorithm-registry lazy-import, as bundle pre-funding.** Real lever, wrong gate. It buys
entry and boot; the binding constraint is precached, where it only relocates bytes. Hold it for the day
boot goes red.
---

*Source: workflow `j1-issue-solutions` (run `wf_cefc1abc-1d0`), 13 agents — six design lanes, each adversarially reviewed, then synthesized. Answers `docs/comments/project-manager-sr-graphic-designer-J1.md`. Design-only: no code was changed to produce this.*
