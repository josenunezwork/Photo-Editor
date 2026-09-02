# IMP33 — Editable Pen anchors

**Status:** ✅ shipped 2026-08-13 in two parts (see PLAN.md § IMP33); insert-anchor remains
deliberately deferred as specced below (it needs `closestPointOnCubic`). Original in-progress note
follows: 🔵 — the pure edit module, the `A` tool, and the read overlay shipped;
the drag/commit interaction layer is the remaining work (see §Remaining)
**Answers:** J1 #1 — "A pen tool you can't revise is a lasso with extra steps." Their highest-ranked
fix.
**Effort:** L (scope-reduced from XL — see §Scope) · **Sequencing:** serial after IMP32. Both touch
`CanvasView.tsx` and `MenuBar.tsx`, and together they consume the whole precached headroom.
**Source:** `.codex/j1-response-plan.md` §3.2, with the corrections below already folded in.

---

## The complaint, exactly

The Pen tool draws full bezier paths — corner and smooth anchors, symmetric handles, close-path
detection — and then freezes them. `docs/manual/text-and-vector.md` says it outright: committed
anchors are drawn *"orientation only — committed anchors are not editable in this version."* To change
a committed path you rasterize and paint.

Everything around it is finished. This is the last 10% that never landed.

## What ships

Direct manipulation of committed vector geometry: select an anchor, drag it, drag its handles, break
its tangent, nudge it from the keyboard, delete it, convert corner↔smooth. Each edit is one named,
undoable History step, and the layer re-rasterizes exactly as it does today.

---

## Ground truth (verified against the tree at `4073fc8` + the J1 fixes)

**Most of this already exists.** The milestone is smaller than it looks because the read path and the
commit door are both built and tested.

| Fact | Where | Why it matters |
| --- | --- | --- |
| `VectorAnchor` is `{ x, y, hIn?, hOut? }`; absent/null handle = corner on that side. Coordinates are **layer-local source pixels** | `src/model/VectorContent.ts:13` | The model needs no change at all |
| `VectorSubpath` is `{ closed, anchors }`; `VectorPath` is `{ subpaths }`; `VectorShape` is `{ id, path, fill, stroke }` | `VectorContent.ts:22-53` | An edit is a pure `VectorContent → VectorContent` function |
| **One commit door:** `updateVectorContent(layerId, content, label)` — validates all-or-nothing, refuses locked layers, runs one `runDocumentCommand`, re-rasterizes on **both** the do and the undo hook | `src/state/editorStore.ts:5337` | Undo correctness is already solved. Do not add a second door |
| `validateVectorContent` rejects the whole content on any bad value; the store silently no-ops | `editorStore.ts:5345` | Normalize before committing or edits vanish without feedback |
| Read-only overlay gate: `activeTool === 'pen' && interaction?.type !== 'pen'` | `src/ui/canvas/CanvasView.tsx:3554` | Correction 2 — this gate is the bug |
| `drawPenAnchors(context, toScreen, anchors: readonly PenDraftAnchor[], cursor)` | `CanvasView.tsx:869` | Correction 3 — cannot simply "gain an argument" |
| `vectorLayerAnchorsInDocumentSpace(layer)` **`flatMap`s** shapes→subpaths→anchors into one flat array | `CanvasView.tsx:916` | Destroys the `(shape, subpath, anchor)` triple before drawing |
| `penAnchorWithSymmetricHandles(anchor, drag)` already implements smooth-handle math | `src/lib/penDraft.ts:33` | Reuse it. Do not reimplement |
| `penDraftSummary(anchorCount, closed)` is the summary-string model | `penDraft.ts:77` | Model for `vectorSelectionSummary` |
| `CanvasInteraction` is a closed union of 7 members + `null` | `src/ui/canvas/hooks/interactionTypes.ts:240` | Add `VectorEditInteraction` here; the switch is exhaustive |
| `documentToLayerPoint` returns an `OFF_QUAD_COORDINATE = -1e9` sentinel on inverse failure | `src/lib/layerTransform.ts:27, 87` | Correction 5 — an unchecked delta corrupts geometry silently |
| Resource-backed edits must leave `undoDocument` absent | `editorStore.ts:1513` | Correction 6 — the coalesced-nudge rule needs amending, in place |
| `FlattenedSubpath` is `{ points, closed }` — no segment index, no `t`; `appendCubic` subdivides **adaptively** | `src/lib/vector.ts:2` | Correction 1 — this is why insert-anchor is deferred |

### Precached byte headroom

**12.70 kB** measured 2026-08-12, **minus whatever IMP32 spends** (budgeted ≤ 4.0 kB). Measure at
IMP32's tip before starting. This milestone is budgeted at **≤ 6.0 kB**, and it lands on entry, boot,
**and** precached because `CanvasView` is eager.

If precached goes red: defer the three discrete non-per-frame operations (delete, convert, and the
Inspector anchor list) behind an `await import()` with a `BOOT_FORBIDDEN_SOURCE_PREFIXES` entry — the
`exposureFusion` / `tiff16` precedent. **Do not raise the fence**, and do not reach for the 158 kB
algorithm-registry lazy-import: that buys entry and boot only, and relocates bytes within precached.

---

## Scope

### In

Anchor move · handle move · break tangent (Alt) · keyboard nudge · delete anchor · convert
corner↔smooth · select one anchor · Inspector reflects selection.

### Out, deliberately

**Insert anchor on a segment.** The plan proposed recovering a `(subpath, segment, t)` triple from
`flattenVectorPath`. That is not possible: `FlattenedSubpath` carries `{ points, closed }` with no
segment index and no `t`, and because `appendCubic` subdivides adaptively, vertex index is not even
monotone in `t`. Segment hit-testing needs a real `closestPointOnCubic` solver — new math and
unbudgeted bytes against a 6 kB allowance.

**Dropping it is what turns XL into L**, and it removes the largest byte risk. Alt-click-to-insert
becomes a follow-up M once the byte picture is known.

Also out: multi-anchor marquee select, path boolean ops, editing more than the first shape from the
Inspector, and any agent authority over geometry.

---

## Six corrections that are load-bearing

### 1. Ship anchor + handle editing only (see §Scope)

### 2. A live preview render path is required, and the naive design denies needing one

The overlay gate is `activeTool === 'pen' && interaction?.type !== 'pen'`. During a `vectorEdit` drag
that stays **true**, so the overlay keeps drawing *pre-drag* geometry — the anchor visibly does not
move. And the proposed interaction carried no current pointer and no derived content, so `CanvasView`
could not compute the dragged shape even if the gate admitted it.

Required:

- Add `currentDocument` and a derived `previewContent` to `VectorEditInteraction`.
- **Recompute `previewContent` each move from `startContent`, never from the last frame.** Accumulating
  frame-to-frame drifts and makes the result depend on pointer sample rate. It is plain JSON — no
  textures, no readback.
- Admit `vectorEdit` to the overlay branch.
- Make the two document-space mappers take content **explicitly** rather than reading it off the layer,
  so the same function draws committed and preview geometry.

### 3. `drawPenAnchors` cannot "gain an optional argument"

Its signature takes a flat `readonly PenDraftAnchor[]`, and `vectorLayerAnchorsInDocumentSpace`
`flatMap`s the triple away before it is called. There is no way to say "highlight *this* anchor"
downstream of that flatten.

Restructure the mapper to emit `{ shapeIndex, subpathIndex, anchorIndex, point, hIn, hOut }`, and add
a **separate** `drawVectorEditAnchors` that consumes it. Leave `drawPenAnchors` and the draw-mode path
byte-unchanged — draw mode works today and is not what this milestone is fixing.

### 4. Pick one meaning for Alt

The plan gave Alt three incompatible jobs. Use the Illustrator/GIMP convention, which is also what a
20-year Photoshop user has in their hands:

- **Alt while dragging a handle = break the tangent** (move one handle independently).
- Alt-click on a segment = insert (the deferred follow-up).
- **Delete** the "held-Alt flips draw↔edit" idea entirely.

### 5. Guard the quad drag math

`documentToLayerPoint` returns `-1e9` on inverse failure, and `validateVectorContent` accepts any
finite number — so a `-1e9` silently becomes real geometry and the shape disappears to a corner of the
coordinate space with no error.

**Drag by mapping the *current* pointer with a fixed grab offset captured at pointer-down, never by
accumulating a delta.** Additionally, reject a mapped point whose magnitude exceeds a sane bound
(the layer's source size plus a generous margin) and abandon that frame rather than committing it.

### 6. Amend the coalescing rule in place — do not work around it

Keyboard nudge should coalesce a run of arrow presses into one History entry, matching how layer nudge
already behaves. `editorStore.ts:1513` says resource-backed edits must leave `undoDocument` absent
because their snapshots are retired when a prior command is replaced.

`updateVectorContent` is resource-backed (it re-rasterizes) but it does **not** retain snapshots — it
re-derives pixels from the sidecar on both do and undo. So the rule as written is broader than its
reason.

**Amend the comment in place** to "…resource-backed edits *that retain snapshots* must leave this
absent", and name `updateVectorContent` as the vetted exception with one sentence saying why. Do not
add a parallel code path to dodge the rule, and do not weaken it silently.

---

## Design

### A real tool: `A` — Direct Selection

**DECIDED 2026-08-12 (owner call). Ship a real `ToolId`, not a `penMode` toggle.**

An earlier draft of this spec recommended a `penMode: 'draw' | 'edit'` tool option on the grounds
that a new `ToolId` "adds a toolbar entry, a keymap entry, an Essentials/Pro placement decision,
catalog pins, and moves this back toward XL."

**That claim was asserted without measuring it, and it is wrong.** Measured:

| Site | Kind | Cost |
| --- | --- | --- |
| `src/model/EditorValueTypes.ts:9` | `ToolId` union | +1 member |
| `src/lib/keymap.ts:109` `TOOL_SHORTCUTS` | `Record<ToolId, string>` — **exhaustive** | +1, compile error if omitted |
| `src/lib/keymap.ts:171` `TOOL_LABELS` | `Record<ToolId, string>` — **exhaustive** | +1, compile error if omitted |
| `src/ui/layout/Toolbar.tsx:54` `toolIcons` | `Record<ToolId, LucideIcon>` — **exhaustive** | +1, compile error if omitted |
| `Toolbar.tsx:87` ordered list | array | +1 entry, plus Essentials placement |
| `src/lib/toolHints.ts`, `src/lib/toolStatus.ts` | `if` chains | +1 each; a missing branch degrades gracefully |
| Command catalog pin | — | **none. Tools are not pinned** (`editorCommandCatalogPin.ts` has no tool entries) |

Three of the six are exhaustive `Record<ToolId, …>` maps, so **the compiler enumerates the work** —
this is guarded wiring, not open-ended design. Roughly 30 lines. It does not move the milestone off
L.

With the cost objection gone, the muscle-memory argument decides it. This whole milestone exists to
answer a 20-year Photoshop user; shipping GIMP's Paths Design/Edit idiom to answer a Photoshop
complaint would half-solve it, in a product J1 already described as not knowing what it is ("the name
says Photoshop, the guardrails say GIMP"). A mode toggle also guarantees either a permanent second
way to do one thing, or a migration later.

**Ship:**

- `ToolId` `'directSelect'`, shortcut **`A`**, label **Direct Selection**.
- Pro: on the toolbar, next to Pen. Essentials: under **More tools**, shortcut still live — the same
  treatment Pen and Shape already get.
- It operates on the **active vector layer**, matching how the existing read-only overlay is already
  gated (`activeVectorLayer(document)`), and matching Photoshop, where the white arrow works on the
  selected shape regardless of what drew it.
- Pen (`P`) is unchanged and keeps its read-only orientation overlay. Selecting `A` with a vector
  layer active is the edit surface.

**Not shipping:** Photoshop's `Shift+A` Path Selection (black arrow, whole-path). Only the white
arrow is needed for this complaint; whole-path move is already the Move tool's job here.

**Note an existing divergence, out of scope:** Shape is `Shift+P` where Photoshop uses `U`. J1 flagged
it. Do not fix it inside this milestone.

### Pure edit operations

New `src/lib/vectorPathEdit.ts`, sibling to `penDraft.ts`, holding pure
`VectorContent → VectorContent` functions plus hit-testing. No React, no store, no canvas — fully unit
testable, which is where the correctness proof lives:

```ts
export interface VectorAnchorRef {
  readonly shapeIndex: number;
  readonly subpathIndex: number;
  readonly anchorIndex: number;
}
export type VectorHandleKind = 'anchor' | 'hIn' | 'hOut';
export interface VectorHitResult { readonly ref: VectorAnchorRef; readonly kind: VectorHandleKind; }

/** Nearest anchor or handle within `tolerance` document px. Handles win ties — they sit on top. */
export function hitTestVectorAnchors(
  content: VectorContent, layer: Layer, point: Point, tolerance: number,
): VectorHitResult | null;

export function moveVectorAnchor(content: VectorContent, ref: VectorAnchorRef, to: Point): VectorContent;
export function moveVectorHandle(
  content: VectorContent, ref: VectorAnchorRef, kind: 'hIn' | 'hOut', to: Point, breakTangent: boolean,
): VectorContent;
export function deleteVectorAnchor(content: VectorContent, ref: VectorAnchorRef): VectorContent | null;
export function convertVectorAnchor(content: VectorContent, ref: VectorAnchorRef): VectorContent;
export function vectorSelectionSummary(content: VectorContent, ref: VectorAnchorRef | null): string;
```

Rules these encode:

- `moveVectorHandle` **without** `breakTangent` mirrors the opposite handle through the anchor —
  reuse `penAnchorWithSymmetricHandles` rather than reimplementing it. With `breakTangent`, only the
  dragged handle moves and the anchor becomes a corner-with-handles.
- `convertVectorAnchor` corner→smooth derives handles from the neighbouring anchors (⅓ of each
  adjacent segment is the conventional choice); smooth→corner drops both handles.
- `deleteVectorAnchor` returns `null` when the subpath would fall below its minimum (2 anchors open,
  3 closed) — the caller then deletes the subpath, or refuses if it is the last one. Never leave a
  degenerate subpath in the document.
- Every returned content is structurally fresh; no input is mutated.

### Interaction

Add to the closed union in `interactionTypes.ts`:

```ts
export interface VectorEditInteraction {
  readonly type: 'vectorEdit';
  readonly layerId: string;
  readonly ref: VectorAnchorRef;
  readonly kind: VectorHandleKind;
  readonly startContent: VectorContent;   // pristine; every frame derives from this
  readonly grabOffset: Point;             // correction 5 — never accumulate a delta
  readonly breakTangent: boolean;
  readonly currentDocument: Document;     // correction 2
  readonly previewContent: VectorContent; // correction 2
}
```

Commit on pointer-up via `updateVectorContent` with a descriptive label. Escape during a drag
abandons it and restores `startContent` with **no** History entry — matching how the draw-mode path,
crop, and transform already behave.

### Store

One `vectorSelection: VectorAnchorRef | null` field so the Inspector can follow the canvas. Budget
this honestly: the neighbouring `effectSoloTarget` slot appears in **~14 places**, including an
integrity check that throws. Find them all before adding the field.

**Open question:** make it an array from day one so multi-select is not a later migration? It costs
almost nothing now.

Clear it on: layer change, document change, tool change away from Pen, and any structural edit that
could invalidate the indices.

### History labels

One entry per gesture, in the existing `Edit vector …` family: *Move anchor*, *Move handle*,
*Delete anchor*, *Convert anchor*, *Nudge anchor*. Arrow-key runs coalesce (correction 6);
Shift+Arrow moves 10 px, matching the annotation nudge convention.

---

## Files

| Path | Exists | Change |
| --- | --- | --- |
| `src/lib/vectorPathEdit.ts` | **new** | Pure edit ops + hit test |
| `src/lib/vectorPathEdit.test.ts` | **new** | The correctness proof |
| `src/ui/canvas/hooks/interactionTypes.ts` | yes | `VectorEditInteraction` in the union |
| `src/ui/canvas/hooks/useCanvasInteraction.ts` | yes | Pointer down/move/up; Escape abandon. **Keep the bubble-phase `keydown` registration — do not add `capture`** (`nudgeListenerPhase.test.ts` pins it) |
| `src/ui/canvas/CanvasView.tsx` | yes | Restructured mapper, `drawVectorEditAnchors`, overlay gate admits `vectorEdit` |
| `src/state/editorStore.ts` | yes | `vectorSelection`; amend the `undoDocument` comment (correction 6) |
| `src/ui/panels/PropertiesPanel.tsx` | yes | Reflect selection; Delete / Convert buttons |
| `src/model/EditorValueTypes.ts` | yes | `'directSelect'` in the `ToolId` union |
| `src/lib/keymap.ts` | yes | `TOOL_SHORTCUTS` `A`, `TOOL_LABELS` `Direct Selection` (both exhaustive) |
| `src/ui/layout/Toolbar.tsx` | yes | `toolIcons` entry (exhaustive) + ordered list + Essentials `More tools` placement |
| `src/lib/toolHints.ts`, `src/lib/toolStatus.ts` | yes | Hint and status text for the new tool |
| `src/ui/layout/ToolOptionsBar.tsx` | yes | Direct Selection options + `ToolGuidePill` literal |
| `docs/manual/text-and-vector.md` | yes | **Remove the "not editable in this version" claim** (2 places); document `A` |
| `docs/manual/shortcuts-and-command-palette.md` | yes | `A` joins the tool-key table |
| `docs/USER_GUIDE.md` | yes | Repeats the same claim — the plan's file list missed this |
| `AGENTS.md` | yes | Only if the tool-option surface list is enumerated there |

---

## Verification

Unit (`vectorPathEdit.test.ts`) is where correctness is proven, because it needs no browser:

- Hit test finds the nearest anchor within tolerance and `null` outside it; handles win ties.
- Symmetric handle move mirrors; `breakTangent` does not.
- Convert round-trips: corner→smooth→corner returns a structurally equal corner.
- Delete refuses below the subpath minimum and never leaves a degenerate subpath.
- **Every op's output passes `validateVectorContent`** — this is the one that catches the silent
  no-op class of bug.
- No input is mutated (freeze the input and assert no throw).
- A `-1e9` sentinel input is rejected, not committed (correction 5).

Integration:

- One drag = exactly one History entry; Undo restores the exact prior geometry; Redo reapplies.
- Escape mid-drag creates no History entry and leaves the document clean.
- A locked layer refuses every edit.
- An arrow-key run coalesces into one entry.
- Selection clears on layer/document/tool change.
- Draw mode is byte-unchanged: the existing pen draft tests must pass untouched.

Gates: `npm run typecheck` · `npm run build` · `npx vitest run` · `ui:contract:check` ·
`docs:check` · `check-bundle-budget` (**≤ +6.0 kB precached, measured after IMP32**).

**In-browser is mandatory and is not optional here.** Canvas overlay drawing and pointer capture do
not execute in the `node` vitest environment at all. Per the synthetic-input catalog, pointer-drags
are exactly the class this harness scripts unreliably — drive it through
`window.gimpshopAutomation` where possible and verify the rest by hand: drag an anchor, drag a handle,
Alt-drag to break a tangent, nudge, delete, convert, and Undo each.

---

## Out of scope

Insert-anchor on a segment (deferred, needs `closestPointOnCubic`); multi-anchor selection; path
booleans; editing shapes beyond the first from the Inspector; **any agent authority over vector
geometry** — `transform_layer` does not gain anchor editing, and this milestone adds no new agent
capability, so it needs no ADR.

---

## Remaining (as of 2026-08-12)

**Shipped:** `src/lib/vectorPathEdit.ts` with 24 tests (hit test, move anchor, move handle, break
tangent, convert, delete, immutability, sentinel guard, store-validity of every result); the
`directSelect` ToolId bound to **A** with its label, icon, status text, hint, toolbar placement,
Essentials `More tools` placement, shortcut-reference row, and agent parity entry; and the committed
anchor overlay, which now draws for **A** as well as **P**.

**Not yet built — the interaction layer.** Selecting **A** today shows a vector layer's anchors and
handles; it does not yet let you drag them. What is missing is exactly the four corrections this spec
already works out, and none of the analysis changes:

1. `VectorEditInteraction` in the closed union at `interactionTypes.ts:240`, carrying `startContent`,
   `grabOffset`, `currentDocument`, and the derived `previewContent` (correction 2).
2. Pointer down/move/up in `useCanvasInteraction`, mapping the **current** pointer with the fixed
   grab offset — never accumulating a delta (correction 5). **Keep the bubble-phase `keydown`
   registration; `nudgeListenerPhase.test.ts` pins it.**
3. The restructured anchor mapper that preserves the `(shape, subpath, anchor)` triple, plus a
   separate `drawVectorEditAnchors` for the selection highlight. `drawPenAnchors` and the draw-mode
   path stay byte-unchanged (correction 3).
4. `vectorSelection` on the store, and the in-place amendment to the `undoDocument` comment at
   `editorStore.ts:1513` (correction 6).

Commit through `updateVectorContent` — the single existing door, which already validates
all-or-nothing, refuses locked layers, and re-rasterizes on both the do and undo hooks. Undo
correctness is therefore already solved; do not add a second door.

**The tool is honest in the meantime.** Its status hint reads "Select a shape or path layer to see
its anchors and handles" — it describes what it does today rather than promising a gesture that is
not wired. Update that string in the same commit that lands the drag.
