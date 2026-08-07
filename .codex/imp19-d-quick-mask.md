# IMP19 Lane D — GIMP-style Quick Mask (size M)

## Read first

1. `AGENTS.md` — the binding contract. Especially: the selection model ("a document-wide selection
   **mask** (single-channel float, 0..1 for feather/AA). Tools edit this mask." — `AGENTS.md:69-70`),
   the canvas2d carve-out ("canvas2d only for incidental UI like marching-ants overlay" —
   `AGENTS.md:28`), Automation boundaries (`AGENTS.md:108-139`), copy conventions
   (`AGENTS.md:187-202`), and the bundle-shape guardrail (`AGENTS.md:318-325` — `CanvasView` is
   eager-entry on purpose; keep your additions lean).
2. `PLAN.md` — the IMP17 deferred list names this lane ("quick mask", `PLAN.md:6138`) and the IMP18
   round record ends the file. The orchestrator appends the IMP19 record; do not add or edit it.
3. `.codex/imp18-common.md` — the subsystem boundaries it states (no new npm deps, no new outbound
   content, zero authority creep, fail closed, purity split, receipt redaction) bind this round
   identically. Round-mechanics differences for IMP19 are stated in §Acceptance below and win over
   the IMP18 file where they differ (worktrees are macOS; scoped vitest on the tests this lane
   writes or directly guards is ALLOWED).
4. `docs/agents/e2e-discipline.md` — before writing the e2e spec. The synthetic-input blind-spot
   catalog is why the e2e section below is state-level, not pointer-driven.
5. `docs/agents/spec-authoring.md` — spec-then-falsify. Your first task is re-verifying every
   `file:line` anchor below against your branch point; record drift in §DEVIATIONS before coding.

## Why this lane exists — the measured state (re-verified 2026-08-06)

**Quick mask does not exist anywhere.** `grep -rni "quick.mask|quickmask" src/` → zero hits. GIMP's
Quick Mask (Shift+Q) — paint the selection as an image instead of dragging outlines around it — is
the canonical way to make soft, hand-shaped, partial selections, and this app has every ingredient
already built:

**1. The selection IS already a raster mask — no conversion machinery is needed at all.**
`Selection` (`src/model/Selection.ts:14-21`) is `{ width, height, data: Float32Array, bounds,
feather }` at document dimensions, values 0..1. Constructors and algebra all exist:
`createSelectionFromMask` (`:82-99`, clamping) / `createSelectionFromNormalizedMask` (`:106-124`),
`createFullSelection`/`createEmptySelection` (`:126-132`), `boundsFromMask` (`:134-165`),
`combineSelections` (`:167-200`), `invertSelection` (`:202-214`), `featherSelection` (`:394`).
IMP17-F's saved selections (`src/state/slices/selectionSlices.ts:48-58`), Alpha to Selection
(`:275-356`), and text-to-selection (`editorStore.ts:5276`) all commit through the same two store
paths, and **both are undoable commands**: `applySelection` (`editorStore.ts:3770-3785`) and
`setSelectionDirect` (`:3786-3800`) push `executeCommand` entries holding before/after documents.
History is byte-bounded (`src/state/history.ts:191` — 512 MiB, `:203` — depth 120), which absorbs
the 33.7 MB Float32 full-doc mask of the Print preset the same way every existing selection op
already does. **Design consequence:** "entering/leaving converts selection↔mask losslessly" is
satisfied by *identity* — quick mask is a mode flag plus a tint renderer plus paint-into-the-
selection commits. There is no conversion step to build and none may be invented.

**2. The overlay seam exists and has the exact pattern the tint needs.** The selection overlay is a
canvas2d layer over the WebGL canvas (`CanvasView.tsx:6648`, `pointer-events-none`), driven by one
continuous rAF effect (`:2593` setup, `draw` at `:3108`, self-requeueing rAF, dep array at
`:3460`). It caches boundary extraction per selection/viewport change (`selectionBoundary` `:1325`)
and falls back to a **screen-resolution raster capped at 4M pixels**
(`MAX_SELECTION_BOUNDARY_RASTER_PIXELS`, `:1215`; `rasterSelectionBoundary` `:1226-1316` builds
ImageData at overlay resolution and `drawMarchingAnts` `:1392-1397` blits it with
`imageSmoothingEnabled = false`). A tinted-region precedent exists (`drawCropShield` `:2687`).
Reduced motion pins the ants phase (`:2602-2605`); a static tint is unaffected. The **Compositor
needs no change** — AGENTS.md:28 explicitly blesses canvas2d for exactly this.

**3. Painting a grayscale mask is precedented, but only for three tools.** `ActiveEditTarget`
(`editorStore.ts:212-215`) routes paint to a layer mask; `useDrawableTarget`
(`src/ui/canvas/hooks/useDrawableTarget.ts:20-32`) resolves it; mask paint converts the foreground
to gray via `lumaSrgb(fg)` (`useCanvasInteraction.ts:1069`, helper `src/lib/color.ts:75`). The
stroke engine is geometry-parameterized and runs fine in plain document space: `beginBrushStroke`
(`src/tools/paint/brush.ts:45-75`) builds an identity geometry from the `(width, height, offset,
…, 0)` overload; `extendBrushStroke` (`:105-138`), `strokeDirtyRect` (`:168`),
`combinedStrokeDirtyRect` (`:199`) — a CPU Float32 coverage buffer, which is exactly the domain
the selection mask lives in. **But**: gradient (`useCanvasInteraction.ts:1587`), clone/heal
(`:1881`), smudge-family (`:1999`), liquify (`:2115`) and bucket commit paths all hard-require
`target.kind === 'layer'`; dodge/burn/sponge refuse masks (`:1286-1288`). Only brush/pencil/eraser
(`PaintToolKind`, `brush.ts:5`) can paint a mask today. Quick mask therefore routes **exactly
those three** and refuses the rest (a disclosed divergence from GIMP, which lets everything paint
the mask).

**4. Shift+Q — GIMP's own binding — is free.** No `q` chord exists anywhere in `SHORTCUTS`
(`src/lib/keymap.ts:65-105`), `TOOL_SHORTCUTS` (`:107-133`), the `useGlobalKeymap` handler
(`:548-914`), or `toolForKey` (`:916-938`). The boundary contracts a new chord must respect:
uniqueness tests (`keymap.test.ts:79-82`, `:108-111`), the hub allowlist
(`editorKeymapAllowedInHub`, `keymap.ts:525` — Shift+Q must NOT be added to it, so the chord is
dead while the Project Hub is open), editable-target and automation-workspace guards (inherited
from handler position after `:588`), and the platform tests (`displayShortcut` only rewrites `Cmd`
chords; `Shift+Q` is platform-neutral, no `displayShortcut` wrapper).

## Goal

GIMP-parity Quick Mask, or as close as the code honestly allows — report exactly what you reached:

- **Toggle** via Select-menu item (with checkmark), command palette, pinned command id
  `editor.select.toggle-quick-mask`, and **Shift+Q**.
- While active: the selection renders as a **translucent red overlay covering the UNSELECTED
  area** (GIMP default look — red, 50%, graded by coverage so feather reads as a soft red ramp);
  marching ants are hidden; **brush/pencil/eraser edit the selection mask** instead of any layer.
- Entering and leaving performs **no conversion and loses nothing**: an enter/exit round trip with
  no strokes leaves `document.selection` the very same object; feathered/partial coverage is
  preserved exactly (float math end to end).
- Every stroke is one undoable history entry; the toggle itself is not a history entry.
- One REPORTED parity-tier row for the new pinned id (you do not edit the parity module).

## Out of scope (binding)

- Quick-mask-specific brushes, brush presets, or tool options.
- Persisting quick-mask state in `.gimpshop` archives or anywhere else (the selection already
  persists exactly as it does today; the flag is session-only, never stored).
- Mask-appearance preferences (color/opacity/invert semantics) — v1 is fixed GIMP-default red.
- Routing bucket, gradient, clone, heal, dodge/burn, sponge, blur/sharpen, smudge, or liquify to
  the mask (they refuse while active; see constraint 4).
- Symmetry painting on the quick mask (`mirrorSourceSamples` requires a `Layer`; strokes while
  active use no mirrors — documented).
- GIMP's filters-run-on-the-mask behavior (Filter menu keeps targeting the layer; Select ▸
  Feather/Grow/Shrink/Border remain the mask-shaping verbs).
- Any provider/agent-visible surface: no new observation fields, no `manage_selection` op, no MCP
  row. Quick mask is a human paint-routing mode.

## Constraints (numbered — each is breakable without noticing)

1. **The selection model IS the mask.** No parallel raster path, no GPU channel texture, no new
   `Layer` kind, no `SavedSelection` round trip (it quantizes to 8-bit — `SavedSelection.ts` —
   and would destroy float coverage). Enter/exit with no strokes must leave `document.selection`
   **reference-identical**.
2. **Float end to end.** Compose math operates on `Selection.data` Float32 values; commit through
   `createSelectionFromMask` (which clamps and recomputes bounds). Never quantize, never
   round-trip through `Uint8`, never through the GPU.
3. **Undo contract.** Each completed stroke commits exactly one `setSelectionDirect(next, 'Quick
   mask paint')`. The toggle pushes NO history entry. Undo/redo of any command must never flip
   the flag: reset it only where **user** document switches happen (`setDocument`,
   `editorStore.ts:3381` — the reset sites are the two object literals that already reset
   `activeEditTarget`, `:3404` and `:3554`), and explicitly NOT in the command-application
   normalizations at `:2146`/`:2535`. A stroke whose resulting mask has zero nonzero coverage
   commits `null` (matching Select ▸ None semantics) rather than a bounds-less husk that would
   silently make every tool inert.
4. **Routing is exact.** While active: brush/pencil/eraser paint the quick mask regardless of
   `activeEditTarget`; bucket, gradient, clone, heal, dodge/burn, sponge, blur/sharpen, smudge,
   and liquify gestures refuse before any backup/copy side effect (the `target.kind !== 'layer'`
   refusals at `useCanvasInteraction.ts:1286,1587,1881,1999,2115` are the precedent), with one
   `showToast` hint per quick-mask session (`showToast` port, `:484`); selection tools, move,
   crop, text, pen, shape, picker, zoom, hand are untouched. **No gesture may write a layer while
   the user is looking at the mask.**
5. **Tint honesty and bounds.** Red `(255, 0, 0)` at alpha `0.5 × (1 − coverage)` per pixel,
   inside the document rect only (no tinting the pasteboard). Build at overlay resolution with
   the `rasterSelectionBoundary` cap pattern (`MAX_SELECTION_BOUNDARY_RASTER_PIXELS`-style 4M-px
   ceiling, nearest sampling, `imageSmoothingEnabled = false` blit) — NEVER a document-resolution
   ImageData (the Print preset is 145M px). Null selection + active flag = whole document tinted
   (GIMP: nothing selected). Marching ants for the committed selection are suppressed while
   active; wand/overlay *preview* boundaries keep drawing.
6. **Keymap boundaries.** `SHORTCUTS.quickMask = 'Shift+Q'` (no `displayShortcut` — it is not a
   Cmd chord). Handler goes in the **non-command** branch of `useGlobalKeymap` (after the zen `f`
   block `:869-874`, before `toolForKey` `:876`), guarded by `event.repeat`, requires
   `hasDocument`, `event.preventDefault()` on handling. Do NOT touch `editorKeymapAllowedInHub`
   (`:525`) — its silence is what keeps Shift+Q dead behind the hub. Add the Select help-section
   row (`:268-274`, sentence case: `'Toggle quick mask'`). Uniqueness tests (`keymap.test.ts:79`,
   `:108`) and the sections test (`:194`) must stay green.
7. **MenuBar contracts.** Declare `commandId: 'editor.select.toggle-quick-mask'` on the item
   (slug inference from "Toggle Quick Mask" produces the same string — declare it anyway; a
   toggle's label must never re-key it). Use the `checked` field (`Dropdown.tsx:15,43-45`) with a
   **stable label** "Toggle Quick Mask" — no `✓ ` prefix games, no dynamic label, so the pinned
   title is state-independent. `sideEffect` stays inferred (`Select` group falls to
   `reversible-edit`, `editorCommands.ts:487` — a safe class, so inference is legal per
   `AGENTS.md:129-133`). Every new binding the `menusWithDisabledReasons` memo body reads
   (`MenuBar.tsx:1850-3325`; Select block `:3032-3113`) MUST be added to its dependency array
   (`:3263`) — `MenuBar.memoDeps.test.ts` re-derives this from source and will hold you to it.
   Prefer the established stale-closure-free pattern: `onSelect` reads
   `useEditorStore.getState()` at click time (`:3090` precedent), so the only new memo capture is
   `quickMaskActive` itself (for `checked`/`disabled`).
8. **Pin regeneration, never hand-editing.** The catalog pin gains one row (407 → 408).
   Regenerate with `UPDATE_EDITOR_COMMAND_PIN=1 npx vitest run
   src/ui/layout/MenuBar.commandCatalogPin.test.tsx` exactly as the pin header directs
   (`editorCommandCatalogPin.ts:33-37`). If the run cannot execute in your worktree, ship with NO
   pin change and flag it for the orchestrator — a hand-written row is worse than a stale pin.
9. **Parity is reported, not edited.** Zero edits to
   `src/lib/automation/agent/agentCommandParityDecisions.ts` and
   `scripts/check-agent-parity.ts`. Your report carries the one delta row (§Report). `npm run
   agent:parity:check` is expected RED between your merge and the orchestrator applying it —
   precedented by IMP18 Lane E.
10. **No provider/status surface widening.** `quickMaskActive` does not enter
    `AutomationEditorStatus` (`src/lib/automation/recipe/status.ts`), the agent observation, any
    receipt, or any outbound payload. The e2e spec reads the store directly (§e2e).
11. **Purity split and hot-path discipline.** The compose math and the tint rasterizer are pure
    modules with unit tests; `CanvasView`/`useCanvasInteraction` stay thin hosts. No per-pixel
    allocation inside stroke loops (reuse the tint ImageData and the stroke coverage buffer);
    mid-stroke tint refresh is bounded by intersect(stroke dirty rect → screen space, tint
    bounds) — the same cumulative-dirty-rect cost class as the shipped paint path
    (`applyStrokeCoverage`, `useCanvasInteraction.ts:1129-1170`). No new rAF loops — the existing
    overlay loop picks up a ref-held tint canvas each frame.
12. **Bundle.** All of this lands in eager-entry (`CanvasView`) or the `EditorChrome` barrel
    (`MenuBar`). Keep the eager additions lean (target ≤ ~3 kB min+gz); change no chunk
    boundaries and no `scripts/check-bundle-budget.ts` constants.
13. **Nothing persisted, nothing networked, no new deps.** No localStorage/IndexedDB/`.gimpshop`
    writes; no npm dependencies, production or dev.
14. **Copy conventions** (`AGENTS.md:187-202`) bind every new string: Title Case menu label (no
    `…` — it opens no dialog), sentence-case tooltips/disabled reasons ("Open or create a
    document before toggling the quick mask"), standalone toasts end with a period, curly quotes
    if you ever quote a name, bare `rounded` never `rounded-md` (`ui:contract:check` enforces).

## Suggested design — deviate with justification, recorded in §DEVIATIONS

**(a) State slice — `src/state/slices/quickMaskSlice.ts`** (the `presetSlices`/`selectionSlices`
pattern; `editorStore.ts` grows only the wiring). `createQuickMaskSlice({ set, get,
assertDocumentMutationAllowed })` exposing `quickMaskActive: boolean` and `toggleQuickMask():
'entered' | 'exited' | 'no-document'` (closed result union, fail-closed on no document; call the
isolation assert exactly as `setActiveEditTarget` does at `editorStore.ts:3766-3769`). Wire it in
the `Object.assign` at `:5981` and add `quickMaskActive: false` to the two `setDocument` reset
literals (`:3404`, `:3554`). Total `editorStore.ts` diff: interface entry + wiring + two reset
lines — keep it that small; IMP19 Lane E is restructuring this file.

**(b) Keymap** — constraint 6. Entry in `SHORTCUTS`, handler block, help-section row. Extend (do
not weaken) `keymap.test.ts`: assert `SHORTCUTS.quickMask === 'Shift+Q'` in the documented-
bindings test (`:56`), and add a hub case asserting a `Shift+Q` event is NOT allowed by
`editorKeymapAllowedInHub` (`:245` region pattern).

**(c) MenuBar + palette + pin** — constraint 7/8. One item in the Select menu (suggested placement:
after the Alpha to Selection block, before the saved-selection separator at `MenuBar.tsx:3074`),
`shortcut: SHORTCUTS.quickMask`, `checked: quickMaskActive`, `disabled: !hasDocument`. The command
palette derives from the menus automatically (`paletteCommands`, `:3327`); no separate
registration. Regenerate the pin.

**(d) Compose math — `src/tools/paint/quickMaskStroke.ts`** (pure). The per-pixel rule, matching
the app's own layer-mask paint semantics (`lumaSrgb` gray at `useCanvasInteraction.ts:1069`; erase
toward transparent):

- effective coverage `c = strokeCoverage[i] × (brushOpacity / 100)`, clamped 0..1;
- brush/pencil: `v' = v + (gray − v) × c` where `gray = lumaSrgb(hexToRgba(foregroundColor))`
  (`color.ts:75`, `:22`) — white paints selection in, black paints it out, mid-grays paint
  partial coverage;
- eraser: `v' = v × (1 − c)` — erases selection (toward 0), foreground-independent.

`composeQuickMaskSelection(base: Selection | null, docW, docH, coverage: Float32Array, gray,
kind: PaintToolKind, opacity, dirtyRect: StrokeDirtyRect | null): Selection | null` — treats
`base === null` as all-zero, composes only inside `dirtyRect` when given (copying the rest),
returns a fresh `createSelectionFromMask` Selection, or `null` when nothing is nonzero
(constraint 3). Never mutates `base.data`.

**(e) Routing — `useCanvasInteraction.ts`.** Subscribe `quickMaskActive`. In the pointer-down
paint dispatch (`:3401-3410`): when active and the tool is brush/pencil/eraser, start a
quick-mask session instead of `beginPaint` — build the stroke in **document space** with
`beginBrushStroke(doc.width, doc.height, { x: 0, y: 0 }, sample, options, null, 0)`
(`brush.ts:45-75` identity overload; `selection` argument **null** — you are editing the mask, it
must not clip itself), no `getDrawableTarget()` call (quick mask must work with a locked layer, a
group, or no raster layer active), no resource-bridge backup, pointer capture as the paint branch
does. Per move: `extendBrushStroke` + tint refresh over the screen-clipped cumulative dirty rect
(constraint 11). On pointer-up/cancel: compose (d) and commit `setSelectionDirect(result, 'Quick
mask paint')`; on cancel semantics follow `finishPaint` (`:1416`). While active, the other
raster-mutating begin* callbacks refuse first thing (constraint 4). Symmetry: no mirror strokes
(out of scope).

**(f) Tint overlay — `src/ui/canvas/quickMaskOverlay.ts`** (pure) + `CanvasView` glue.
`rasterizeQuickMaskTint(selection: Selection | null, docSize, viewport, canvasSize, maxPixels):
{ canvas, drawWidth, drawHeight } | null` following `rasterSelectionBoundary`'s screen-space
mapping (`CanvasView.tsx:1232-1258`) with graded alpha instead of boundary detection; plus an
incremental `refreshQuickMaskTintRegion(...)` used mid-stroke (same compose rule as (d) — import
it, do not duplicate it). In `CanvasView`: hold the tint in a ref; rebuild when `(quickMaskActive,
document.selection identity, viewport, canvasSize)` change; in `draw` (`:3108`), when active —
blit the tint (nearest) and **skip** `drawMarchingAnts(context, committedSelectionBoundary, …)`
(`:3117-3119`); add `quickMaskActive` to the overlay effect dep array (`:3460`). Add
`data-testid="canvas-overlay"` to the overlay canvas (`:6648`) so the e2e tint probe has a stable
handle.

**(g) e2e — `tests/e2e/quick-mask.editor-canary.spec.ts`** (rides the `editor-canary` testMatch,
`playwright.config.ts:16`). **State-level, per the blind-spot catalog — pointer-capture paint
drags are NOT scriptable; do not try.** Follow `color-erase.editor-canary.spec.ts:22-40`:
`page.evaluate` + `import('/src/state/editorStore.ts')` + `window.gimpshopAutomation`. Cases:

1. Create a small doc; install a **feathered** selection via `createSelectionFromMask` with
   fractional values; toggle via `gimpshopAutomation.runEditorCommand({ id:
   'editor.select.toggle-quick-mask' })`; assert `quickMaskActive === true` and
   `document.selection` is reference-identical; toggle back; assert the same object survives
   (the lossless round trip, pinned).
2. While active, drive the store-level commit exactly as the pointer-up path does (call
   `composeQuickMaskSelection` from `import('/src/tools/paint/quickMaskStroke.ts')` with a known
   coverage buffer, commit via `setSelectionDirect`) and assert the resulting
   `selection.data` values, then a single `undo()` restores the prior data — the routing seam's
   *math and history contract*, asserted without synthetic pointers.
3. Keyboard: `page.keyboard.press('Shift+Q')` on the editor surface toggles the flag (keyboard
   events are scriptable; only pointer capture is not). If this proves flaky under the harness,
   keep the command-driven toggle as the load-bearing case and mark the keyboard case with the
   documented reason rather than a sleep.
4. Tint probe (best-effort): with quick mask on and no selection, `getImageData` a center pixel
   of `[data-testid="canvas-overlay"]` and assert red > 0 and alpha > 0; with a full selection,
   assert alpha === 0 at a selected pixel. Poll on quiet ground before toggling
   (e2e-discipline: gate BEFORE the action).

**(h) Docs.** `docs/USER_GUIDE.md`: one subsection under the selection workflow (Shift+Q, red =
unselected, paint white/black/gray, eraser removes, the three routed tools, the refused tools,
no-symmetry and filters-still-target-the-layer divergences). No `docs/ARCHITECTURE.md` change
needed unless you add a module the map should name. Run `npm run docs:check` if you touch any
doc link. Editor commands are NOT in `docs/generated/*` / `automation-agent-kit/*` (verified: no
`editor.select.*` ids in either tree), so no regeneration is expected — run
`npm run automation:check` once and regenerate only if it disagrees; report either way.

## File ownership

**OWNED SURFACE (you may edit):**

- `src/state/slices/quickMaskSlice.ts` (+ test) — new.
- `src/tools/paint/quickMaskStroke.ts` (+ test) — new.
- `src/ui/canvas/quickMaskOverlay.ts` (+ test) — new.
- `src/state/editorStore.ts` — slice wiring + interface + the two reset literals ONLY.
- `src/ui/canvas/CanvasView.tsx` — overlay effect region, tint ref, dep array, the overlay
  canvas element attr ONLY.
- `src/ui/canvas/hooks/useCanvasInteraction.ts` — paint dispatch + quick-mask session + the
  refusals ONLY.
- `src/ui/layout/MenuBar.tsx` — the Select-menu block + memo dependency array ONLY.
- `src/lib/keymap.ts`, `src/lib/keymap.test.ts` — additive.
- `src/lib/automation/recipe/editorCommandCatalogPin.ts` — regeneration output only (constraint 8).
- `tests/e2e/quick-mask.editor-canary.spec.ts` — new.
- `docs/USER_GUIDE.md` — one appended subsection.

**Belongs to siblings / the orchestrator — do not touch:** `agentCommandParityDecisions.ts` +
`check-agent-parity.ts` (delta reported, orchestrator applies); `PLAN.md`, `CHANGELOG.md`;
`package.json`, `.github/workflows/ci.yml` (this lane adds no scripts/steps);
`src/lib/automation/recipe/commandManifest.ts` (no transport change); `docs/generated/*`,
`automation-agent-kit/*` (expected untouched — see (h)); `scripts/check-bundle-budget.ts`;
`src/engine/**` (the Compositor needs nothing).

**Predicted cross-lane conflicts (IMP19):** `MenuBar.tsx` and the regenerated
`editorCommandCatalogPin.ts` (Lane B adds TIFF-export surface — both lanes add pin rows and memo
deps; keep your diff block-local so the merge is append-shaped); `editorStore.ts` (Lane E hygiene
moves — hence the minimal-wiring rule in (a)); `CanvasView.tsx` / `useCanvasInteraction.ts`
(Lane A incremental compositing plausibly touches the same files — IMP17's only textual conflict
was this hook's import block; keep imports grouped and additions contiguous);
`docs/USER_GUIDE.md` (append-only).

## Acceptance — IMP19 posture

**Run:**

```
npm run typecheck                      # MUST be clean
npx vitest run <your new test files>   # scoped runs of the tests this lane writes — allowed
npx vitest run src/ui/layout/MenuBar.commandCatalogPin.test.tsx   # with UPDATE_EDITOR_COMMAND_PIN=1, once, to regenerate (constraint 8)
npx vitest run src/ui/layout/MenuBar.memoDeps.test.ts src/lib/keymap.test.ts   # they guard your edits — allowed
npm run automation:check               # expected clean; regenerate only if it flags
```

**Do not** run the full vitest suite, Playwright, `npm run build`, `npm run dev`, or any server.
Do not run `npm install`. Do not edit `PLAN.md`/`CHANGELOG.md`. Do not `git commit` unless your
orchestrator instructions say otherwise. `agent:parity:check` will be RED until the orchestrator
applies your reported delta — do not "fix" it yourself.

**Tests to WRITE (run the scoped ones; label anything unrun):**

- `src/state/slices/quickMaskSlice.test.ts` — no-document refusal; entered/exited results; the
  isolation assert is called; reset on `setDocument` with a different document; NOT reset by
  undo/redo of a selection command; toggle pushes no history entry.
- `src/tools/paint/quickMaskStroke.test.ts` — brush toward gray, pencil identical rule, eraser
  toward 0; opacity scaling; fractional base values preserved bit-exact outside the dirty rect
  and float-composed inside it; `null` base = zeros; all-zero result → `null`; input selection
  never mutated; dirtyRect restriction honored.
- `src/ui/canvas/quickMaskOverlay.test.ts` — alpha = 0.5×(1−v) mapping (0 → 127-ish, 1 → 0,
  0.5 → ~63); null selection tints the whole document rect; nothing outside the document rect;
  the 4M-px cap holds for a Print-preset-sized input.
- `src/lib/keymap.test.ts` additions — constraint 6 / design (b).
- `tests/e2e/quick-mask.editor-canary.spec.ts` — design (g); ships written; runs only if your
  environment already runs e2e (it likely does not — say so).

Existing guards that must remain green and unweakened: `MenuBar.commandCatalogPin.test.tsx`
(408 rows after regeneration), `MenuBar.memoDeps.test.ts`, `keymap.test.ts` uniqueness/hub/
sections, `ui:contract:check`.

## Report (your last message)

1. Status per work item — shipped / deviated / dropped, with why.
2. DEVIATIONS summary; each also recorded as a dated blockquote in this file.
3. **Parity delta, machine-pasteable, exactly one row expected:**
   `"editor.select.toggle-quick-mask": { tier: "reviewed-local", rationale: "A human canvas
   paint-routing mode; the harness performs no paint gestures, so the toggle only changes what a
   person's brush does." }`
   Plus explicit confirmation that NO reachability row is needed (not on the 16-tool Agent Run
   surface, not a `manage_selection` operation).
4. Proposed CHANGELOG `[Unreleased]` entry text.
5. Files touched; whether the pin regeneration ran (and the row it produced verbatim); whether
   `automation:check` was clean.
6. `typecheck` result and the scoped vitest results you ran (file → pass/fail).
7. The eager-entry byte delta if you can measure it cheaply; otherwise say "unmeasured".

## DEVIATIONS

### Spec-author anchor verification (2026-08-06, before this spec was written)

- **Zero quick-mask hits in `src/`** — confirmed by grep (case-insensitive, `quick.mask|quickmask`).
- **Premise "selection↔raster round-tripping exists; reuse it" — HOLDS, and stronger:** the
  selection is already a document-size Float32 raster mask (`Selection.ts:14-21`), so this spec
  deletes the implied convert-on-enter/convert-on-exit step entirely (identity round trip,
  constraint 1). Commit paths verified undoable at `editorStore.ts:3770-3800`; history caps at
  `history.ts:191,203`.
- **Premise "an overlay seam exists for tinted overlays" — HOLDS, in CanvasView, not the
  Compositor:** rAF overlay effect `CanvasView.tsx:2593/:3108/:3460`, capped raster pattern
  `:1215/:1226-1316`, tinted-region precedent (crop shield) `:2687`, canvas2d carve-out
  `AGENTS.md:28`. No engine change is needed or permitted.
- **Premise "Shift+Q free if the keymap allows" — HOLDS:** no `q` binding in `SHORTCUTS`
  (`keymap.ts:65-105`), `TOOL_SHORTCUTS` (`:107-133`), the handler (`:548-914`), or `toolForKey`
  (`:916-938`).
- **New finding — mask painting exists for exactly three tools:** gradient/clone/heal/smudge-
  family/liquify/bucket hard-require `target.kind === 'layer'`
  (`useCanvasInteraction.ts:1587,1881,1999,2115`), dodge/burn/sponge refuse masks (`:1286-1288`).
  The lane routes brush/pencil/eraser only and refuses the rest (constraint 4) — a disclosed
  divergence from GIMP.
- **New finding — the toggle-command pattern is fully precedented:** `checked` field
  (`Dropdown.tsx:15,43-45`), stable-label toggles with declared ids
  (`editor.layer.toggle-layer-mask`, `MenuBar.tsx:3020-3024`), safe-class inference legality
  (`editorCommands.ts:434-488`, `AGENTS.md:129-133`).
- **New finding — editor command ids do NOT appear in `docs/generated/*` or
  `automation-agent-kit/*`** (grep verified), so no artifact regeneration is expected; design (h)
  still requires an `automation:check` run as proof.
- **Sizing note:** each quick-mask stroke allocates one full-doc Float32 mask commit, identical in
  cost class to every shipped selection op (`combineSelections` allocates the same); the 512 MiB
  history byte cap absorbs and evicts. Not a new hazard; disclosed here so nobody "fixes" it.

### Implementation deviations

> **DEVIATION (implementation, 2026-08-07): event-time `getState()` instead of a render
> subscription for `quickMaskActive` in `useCanvasInteraction`.** Design (e) says "Subscribe
> `quickMaskActive`". The pointer-down gate instead reads
> `useEditorStore.getState().quickMaskActive` at event time — the same stale-closure-free
> pattern constraint 7 mandates for MenuBar click handlers — so the routing can never go stale
> and no handler re-render is added. The one reactive need (re-arming the one-per-session
> refusal toast on toggle) is met by a transient `useEditorStore.subscribe` effect.

> **DEVIATION (implementation, 2026-08-07): `QuickMaskStrokeSession` lives in
> `src/tools/paint/quickMaskStroke.ts`, not `interactionTypes.ts`.** The session must be
> importable by both the interaction hook (writer) and CanvasView's overlay loop (reader), but
> `src/ui/canvas/hooks/interactionTypes.ts` — where the sibling session types live — is outside
> this lane's OWNED SURFACE. Declaring it in the owned compose module keeps the lane inside its
> file grant with identical type-sharing semantics.

> **DEVIATION (implementation, 2026-08-07): `context.createImageData` instead of the
> `ImageData` constructor.** The repo's TS DOM lib types the constructor's data parameter as
> `Uint8ClampedArray<ArrayBuffer>`; a plain `new Uint8ClampedArray(n)` in the pure core types as
> `Uint8ClampedArray<ArrayBufferLike>` and is rejected (`tsc` error TS2769). The canvas wrapper
> follows `rasterSelectionBoundary`'s `createImageData` precedent and copies the pure raster in
> with `.set()`; the returned tint's `data` IS `image.data`, preserving the in-place
> region-refresh identity.

> **DEVIATION (implementation, 2026-08-07): two one-line CanvasView enabler edits sit outside
> the four strictly named regions** (overlay effect, tint ref, dep array, overlay-canvas attr):
> (1) `quickMaskStrokeRef,` added to the existing `canvasInteractionState` destructure, and
> (2) the `const quickMaskActive = useEditorStore((state) => state.quickMaskActive);`
> subscription line. Both are minimal, additive, and exist only to feed the granted regions;
> flagged here and in the report per the common contract. Likewise in `useCanvasInteraction.ts`
> the shared session ref adds one line each to the `CanvasInteractionState` interface, the state
> hook, its return object, and the hook's destructure — read as part of the "quick-mask
> session" grant and flagged for completeness.

> **DEVIATION (implementation, 2026-08-07): no additive `MenuBar.test.tsx` cases.** The
> cross-lane ownership table permits D-additive quick-mask cases there, but this spec's
> Tests-to-WRITE list does not require them, and Lane F rewrites that file's queries ahead of D
> in the merge train. The command surface is proven instead by the regenerated catalog pin
> (408 rows, exact id/title/sideEffect), `MenuBar.memoDeps.test.ts` (unmodified, green), and the
> palette's automatic derivation from the menu tree.

> **DEVIATION (implementation, 2026-08-07): slice asserts before the document check.**
> `toggleQuickMask` calls `assertDocumentMutationAllowed()` first and then returns
> `'no-document'` — assert-first matches `setActiveEditTarget`; outside isolation the assert is
> a no-op, so the fail-closed result is unchanged. Also: `newDocument` requires a third `fill`
> argument at its interface (`(width, height, fill)`) though the spec's reset-literal anchor is
> unchanged — the wiring test passes `'transparent'`.

> **NOTE (implementation, 2026-08-07): mid-stroke toggle semantics.** A stroke that began in
> quick mask commits to the selection even if Shift+Q is pressed mid-drag: the gesture is
> session-owned (routing is decided at pointer-down), so a mid-stroke toggle can never tear a
> half-painted state between a layer and the mask. The e2e spec is written but NOT run in-lane
> (no Playwright this round, per the IMP19 posture); the keyboard case is included as a full
> case, to be demoted with a documented reason only if the post-round suite shows it flaky.
