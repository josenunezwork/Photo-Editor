# IMP19 Lane C — human-path GPU byte admission (size M)

## READ FIRST
1. `AGENTS.md` — §Conventions (strict TS, no `any`, no per-pixel JS allocs), §Copy conventions
   (binding for every new user-facing string), §Guardrails (entry-chunk boundaries — IMP13).
2. `PLAN.md` — the IMP17 section (lanes C and D shipped the *retention* half of byte discipline;
   the "Deferred to IMP18+" list at ~`:6134` names this lane: "human-path GPU byte admission") and
   the IMP19 round record if the orchestrator has added it by the time you branch.
3. `.codex/imp18-common.md` — inherited subsystem boundaries (fail-closed, closed unions, no new
   npm deps, no new outbound content, purity split). **IMP19 verification posture differs** — see
   §6 of this file; where the two conflict, §6 wins.
4. `.codex/imp17-c-undo-bytes.md` and `.codex/imp17-d-filter-bounds.md` — the two lanes whose
   retention/degradation vocabulary this lane extends to the admission seam. IMP17-D's
   DEVIATIONS item 6 is the still-open disclosure-toast owner call (§1.3, constraint 7).

**Round rules (IMP19, macOS worktrees).** One agent per git worktree. You MAY run scoped vitest on
the test files you write (`npx vitest run <your new test files>`). You MUST run `npm run typecheck`
before your final state. You MUST NOT start dev servers, run the full suite, run builds, or edit
`PLAN.md`, `CHANGELOG.md`, or `src/lib/automation/agent/agentCommandParityDecisions.ts` (parity
changes are *reported* as deltas; the orchestrator applies them — this lane expects **zero**, see
§7). Do not run `git commit` unless the orchestrator's lane brief says otherwise.

---

## 1. Why this lane exists (verified against the tree, 2026-08-06)

### 1.1 The byte policy exists, but it enforces at the wrong seam

The repo already has a byte-policy vocabulary for "how much may a document session retain":

- `src/lib/documentTabs.ts:7-8` — `MAX_DOCUMENT_TAB_SESSION_BYTES = 512 MiB` (per tab) and
  `MAX_DOCUMENT_TABS_SESSION_BYTES = 1 GiB` (whole live session).
- `src/lib/documentTabs.ts:68-99` — `estimateDocumentSessionBytes(session)`: history bytes +
  effected-layer cache units + 8 B/px per raster source + 4 B/px per mask + selection bytes.
- `src/lib/documentTabs.ts:105-123` — `documentTabSessionCapacityError(...)`: the refusal builder.

That gate is enforced at exactly **one** call site: `useDocumentIO.ts:910-913`
(`captureLiveDocumentTab`), which **throws** when the user tries to *switch or open a tab*. It is
an **exit gate, not an admission gate**: the bytes already exist in VRAM by the time it fires, and
the user who grew a document past the cap is punished at an unrelated later gesture (the tab
switch) rather than told at the gesture that grew it. A 10,000×10,000 single-layer document is
already 763 MiB at RGBA16F (10⁸ px × 8 B) — over the per-tab constant **today** — so today's tree
lets you build one in-place and then refuses to capture the tab.

### 1.2 What IMP17 actually bounded — and the enumeration of what admits bytes unguarded

IMP17 shipped **retention** discipline, most of it on human paths, not admission on agent paths
(the agent byte caps predate IMP17 — see DEVIATION-grade evidence in §1.4):

| Already bounded (do not re-bound) | Where |
|---|---|
| Undo bytes for paint-family gestures (tile-diff) | `src/ui/canvas/pixelOps/regionTileHistory.ts` (IMP17-C) |
| History total (512 MiB, keep-newest trim + one-time warning) | `src/state/history.ts:191`, `editorStore.ts:2256-2280` |
| Effected-layer GPU cache (256 MiB LRU eviction) | `src/engine/ops/layerEffectCacheBudget.ts:14`, `executor.ts:147-167` (IMP17-C) |
| CPU whole-layer filters (workingEdge downsample) | `src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts:63,81,107,…` (IMP17-D) |
| Snapshot capture (pre-allocation aggregate cap) | `src/engine/ResourceManager.ts:338-362` |
| Agent resource ops (64 MiB snapshot / 128 MiB retained) | `src/lib/automation/agent/agentExactResourceCommand.ts:26-27` |
| Agent selection ops (128 MiB) | `src/lib/automation/agent/agentSelectionExecution.ts:11` |

What is **not** bounded by bytes on the human path is the family that *admits durable new GPU
bytes*: document/layer **geometry and creation**. Every entry point below checks dimensions only
(`compositor.caps.maxTextureSize`, or nothing), and legal dimensions admit multi-GiB —
16,384 px (= `MAX_PROJECT_DIMENSION`, within desktop `maxTextureSize`) squared at 8 B/px is
**2 GiB per layer texture**:

| Unguarded entry point | Where | Today's check |
|---|---|---|
| Scale Image | `CanvasView.tsx:5699` (`scaleImage`) | dimension only (`:5715-5718`) |
| Content-Aware Scale | `CanvasView.tsx:5817` (`contentAwareScale`) | dimension only (`:5832`) |
| Canvas Size | `CanvasView.tsx:5675` → store `resizeCanvas` (`editorStore.ts:3570`) | dimension only (`:5686`) |
| New Document | `useDocumentIO.ts:794-852` (`createNewDocument`) | dimension only (`:811-819`); allocates at `:841` |
| Add Layer | `editorStore.ts:4118-4157` (`addLayer`) | **none** — doc-sized RGBA16F texture per press; no human layer-count cap exists (the 256 cap at `agentRecipeDocumentBuilders.ts:109` is agent-graph-only) |
| Duplicate Layer(s) | `editorStore.ts:4176+` (`duplicateActiveLayer`) | **none** — GPU copy per cloned raster (`:4226`) |
| Add Layer Mask | `editorStore.ts:5800+` (`addLayerMask`) | **none** — `createMask` unchecked |
| Place image into open document | `useDocumentIO.ts:1099+` (`openImageInDocumentTab` → `openImage(file, 'place', …)`) | dimension asserts only (`:464-506` family); decode side caps one image at 512 MiB **RGBA8** (`dimensions.ts:41-62`), which is 1 GiB as an RGBA16F layer |

Also real but **transient** (freed at gesture end): full-layer GPU backups per gesture — e.g.
liquify's `bridge.copyLayer` at `useCanvasInteraction.ts:2136`. Out of scope here (constraint 6).

### 1.3 The IMP17-D disclosure owner call is still open — flag, never ship

`.codex/imp17-d-filter-bounds.md` DEVIATIONS item 6: a "applied at reduced resolution" toast was
**considered and declined** because none of the existing bounded paths (CARVE_CAP, stipple,
`RegionFillConfig.cap`, and now `workingEdge`) disclose their working resolution; it was flagged
to the owner. Verified still true on the live tree (no disclosure string exists; the `workingEdge`
runner `wholeLayerFilterActions.ts:21-44` is silent). **This lane must not resolve that call in
either direction.** The refusal toasts this lane adds are not degradation disclosures — they
refuse before doing anything — so they neither ship nor foreclose the disclosure decision.

### 1.4 Attribution corrections baked into this spec (so nobody "restores" a fiction)

- The lane brief's premise "IMP17 shipped byte admission on AGENT paths" is **PARTIAL**: the agent
  byte caps (`agentExactResourceCommand.ts`, `agentSelectionExecution.ts`) predate IMP17 (present
  before the 2026-07-31 grouping refactor `c235702`); IMP17's byte work (`2d27c9a`) was retention
  discipline listed in §1.2. No admission module exists in `src/engine` — the admission vocabulary
  lives in `src/lib` (`gpuTextureLimits.ts` for dimensions, `documentTabs.ts` for bytes).
- "Paint, transform, filter apply" as the unguarded set is **wrong in detail**: paint writes into
  existing textures (bounded undo since IMP17-C); filter apply is non-destructive nodes over a
  capped cache (IMP17-C) with CPU bounds (IMP17-D). The unguarded set is the geometry/creation
  family enumerated in §1.2. This lane guards that family and does not touch paint or filters.

---

## 2. Goal

Move the existing session byte policy from the tab-switch seam forward to the **admission seam**:
every human entry point in §1.2's unguarded table computes its after-state, asks one pure
admission function whether the growth fits the existing policy, and refuses — coded, user-visible,
before the first GPU allocation — when it does not. Shrinks are always admitted. No new policy
numbers; the ceiling derives from the constants `documentTabs.ts` already owns.

**Escape hatch (binding).** If a specific entry point's structure makes the after-model
unbuildable before its first allocation (candidate: the `place` path), ship the guard on the entry
points you honestly reached, record the gap as a dated DEVIATION in this file, and say so in the
report. A guard that admits after allocating is worse than no guard — do not ship that shape.

---

## 3. Constraints (numbered — each is breakable without noticing)

1. **No new policy constants.** The admission ceiling is derived from
   `MAX_DOCUMENT_TAB_SESSION_BYTES` / `MAX_DOCUMENT_TABS_SESSION_BYTES` (see §4.1 for which and
   why). A brand-new numeric literal requires stopping and flagging, not inventing. The only new
   *names* allowed are re-export aliases and the refusal-code union.
2. **Growth-only monotonicity.** `afterBytes <= beforeBytes` is always admitted — an over-ceiling
   document (imported, or pre-lane) must always be able to shrink, flatten, delete, and close.
   Never gate history traversal (undo/redo restores states whose bytes were already resident this
   session), session recovery, or document close/dispose paths.
3. **Admission strictly precedes the first side effect.** No texture, framebuffer, backup copy, or
   history entry may be created before the verdict. `scaleImage` today runs `resample()` (`:5776`)
   and takes backups (`:5730`) *before* building its after-model (`:5778-5801`) — the after-model
   construction is pure (model maps only), so hoist it above the backups. The wiring test (§6.4)
   pins this order textually for every UI-side guarded flow.
4. **Refusals are coded and user-visible — never silent.** Closed union
   (`'document-bytes-over-ceiling' | 'document-bytes-not-estimable'`), exhaustive copy map, no
   `default:`. Store-action refusals must NOT be silent early-returns: use the existing
   store→toast bridge pattern (`HistoryMemoryWarning`, `editorStore.ts:1633-1637`, rendered at
   `CanvasView.tsx:3575-3581`) with a parallel field, never a `console.warn`. UI-side refusals use
   the existing error-toast shape (`scaleImage:5715-5718` precedent).
5. **Existing gates stay byte-identical.** Dimension checks (`gpuTextureLimits.ts`,
   `maxTextureSize` toasts), the tab-capture gate (`useDocumentIO.ts:910-913`), decode caps
   (`dimensions.ts`), history trimming, and cache eviction are untouched. The estimator refactor
   (§4.2) must be provably byte-identical (test required).
6. **Scope fence.** Untouched: agent-path budgets (`AGENT_RESOURCE_*`, `agentSelectionExecution`),
   paint/filter pipelines, gesture-transient backups (liquify/gradient — transient, freed at
   commit; document the exclusion in the module doc), merge/flatten/crop (durable delta ≤ 0 or
   negative), text/vector rasterize (bounded by the layer's existing source footprint), sample
   project (fixed size), and **opening existing content** (image `'open'` mode, `.gimpshop`/PSD/ORA
   project open) — refusing to open a user's existing file is a product decision; it stays
   trap-at-tab-switch today and is flagged to the owner (§8). If an agent-routed call reaches a
   guarded store action (e.g. a recipe `resize-canvas`), it inherits the refusal — that is a
   monotone tightening, allowed; do not add agent-specific vocabulary for it, and report it.
7. **Do not ship the IMP17-D disclosure toast** (§1.3), and do not add any other
   silent-degradation disclosure. This lane refuses; it never degrades.
8. **Copy conventions bind** (AGENTS.md): toasts are complete sentences ending with a period,
   Unicode `…`, curly quotes for quoted names, no `rounded-md`. Reuse `documentTabs.ts`'s private
   `formatBytes` by exporting it (additive) so admission copy and tab-gate copy render bytes
   identically — do not duplicate the formatter or use `dimensions.ts`'s different one.
9. **Entry-chunk discipline (IMP13).** The new module is a `src/lib` leaf imported by
   already-eager modules (`documentTabs`, `editorStore`, `CanvasView`). It must not import
   `src/lib/automation/{provider,procedure,project}`, `recipe/recipes.ts`, or `src/ui/panels/**`,
   and must not move any existing import across a lazy boundary.
10. **Strict TS, pure logic.** The admission module is dependency-light and DOM-free; integer
    byte math with `Number.isSafeInteger` fail-closed overflow handling (the estimator already
    clamps to `MAX_SAFE_INTEGER` at `documentTabs.ts:98` — treat that value as not-estimable).
11. **No new npm dependencies. No new outbound content.** Nothing here enters a provider request,
    fetch, or companion POST.

---

## 4. Suggested design (*suggested* — deviate with a dated
`> **DEVIATION (implementation, YYYY-MM-DD): …**` blockquote **in this file**)

### 4.1 Ceiling: the session constant, growth-only — and why not the per-tab constant

Admission compares the after-state against `MAX_DOCUMENT_TABS_SESSION_BYTES` (1 GiB), exposed as
`DOCUMENT_BYTE_ADMISSION_CEILING_BYTES` (an alias, not a new number), refusing only on *growth*
that lands above it. Rationale, which the module doc must carry:

- The per-tab constant (512 MiB) is exactly one 8,192×8,192 RGBA16F layer with zero history.
  Making it the edit-time ceiling would refuse scaling any single-layer document past ~8.2k² —
  a regression for 10k-photo workflows that function today in single-tab use.
- The session constant is the outer envelope the whole live session has sworn to: a document that
  cannot fit inside it can never legally coexist with any other tab and already breaks the sworn
  bound at its next capture. One 11,585² single-layer document (≈1 GiB) is the largest admissible
  square; a 16,384² one (2 GiB/layer) — today's context-loss bait — refuses.
- The per-tab gate keeps its existing job at the tab boundary, unchanged.

This calibration is **flagged to the owner** (§8.1) — the mechanism is invariant to the chosen
constant, so a later owner re-calibration is a one-line change plus copy.

### 4.2 Estimator extraction — one arithmetic, zero drift

In `documentTabs.ts`, extract the document-model-only portion of `estimateDocumentSessionBytes`
(lines 75-98: effect-cache units + per-layer source/mask bytes + selection bytes) into an exported
`estimateDocumentRetainedBytes(document: Document): number`, and make
`estimateDocumentSessionBytes(session)` delegate:
`session.history.estimatedMemoryBytes + estimateDocumentRetainedBytes(session.document)`. The
admission predicate then shares the exact arithmetic the tab gate uses — never a parallel formula.

### 4.3 The pure module: `src/lib/documentByteAdmission.ts`

```ts
export const DOCUMENT_BYTE_ADMISSION_CEILING_BYTES = MAX_DOCUMENT_TABS_SESSION_BYTES;

export type DocumentByteAdmissionRefusalCode =
  | 'document-bytes-over-ceiling'
  | 'document-bytes-not-estimable';

export interface DocumentByteAdmissionRefusal {
  code: DocumentByteAdmissionRefusalCode;
  message: string;            // built from the exhaustive copy map + formatBytes
  predictedBytes: number;     // after-state estimate (0 when not estimable)
  ceilingBytes: number;
}

export type DocumentByteAdmissionVerdict =
  | { admitted: true }
  | { admitted: false; refusal: DocumentByteAdmissionRefusal };

export function admitDocumentByteGrowth(input: {
  beforeDocument: Document | null;  // null = creating from blank (New Document)
  afterDocument: Document;
  historyBytes: number;             // history.estimatedMemoryBytes at the gesture
}): DocumentByteAdmissionVerdict;
```

Semantics: compute `before = historyBytes + estimateDocumentRetainedBytes(beforeDocument ?? empty)`
and `after = historyBytes + estimateDocumentRetainedBytes(afterDocument)`; if either estimate is
not a safe integer (or hit the estimator's `MAX_SAFE_INTEGER` clamp) refuse
`document-bytes-not-estimable`; if `after <= before` admit; if `after <=` ceiling admit; else
refuse `document-bytes-over-ceiling`. Suggested copy (match the `documentTabs.ts:115` voice):
`This change would grow the document to about {X}, above the {Y} in-session safety limit. Reduce
the target size, or remove layers, masks, or history first.`

### 4.4 Wiring — eight guarded entry points, two thin shapes

**Store shape** (guard inside the action, before `runDocumentCommand`/`executeCommand`; on refusal
set the warning field and return): `resizeCanvas` (`editorStore.ts:3570` — after-model via the
already-imported pure `bumpResizedCanvasDocumentV1`), `addLayer` (`:4118` — after-model via
`insertLayer`), `duplicateActiveLayer` (`:4176` — after-model from the cloned forest it already
builds), `addLayerMask` (`:5800` — after-model is the `updateLayer(... hasMask: true)` it already
computes). New state: `documentByteAdmissionWarning: { id, message } | null` +
`dismissDocumentByteAdmissionWarning()`, mirroring `HistoryMemoryWarning` exactly; CanvasView adds
the sibling toast effect next to `:3575-3581`. Keep every store edit additive and minimal — Lane E
may be extracting store slices this round (§5 overlaps).

**UI shape** (guard inside the callback, before the first bridge/compositor call; on refusal
`showToast(message, 'error')` and return): `scaleImage` (`CanvasView.tsx:5699` — hoist the pure
after-model above the backups, constraint 3), `contentAwareScale` (`:5817` — same hoist; verify
its structure at implementation time), `createNewDocument` (`useDocumentIO.ts:794` —
`beforeDocument: null`, admit before `createLayerTexture` at `:841`), the `place` path
(`openImageInDocumentTab`/`openImage(file, 'place', …)` — admit after decode dimensions are known,
before any texture creation; escape hatch in §2 applies if the after-model cannot be built there).

`addGroup` stays unguarded (allocates no source texture — `documentTabs.ts:81` skips maskless
non-raster layers); say so in the module doc rather than leaving it to look forgotten.

---

## 5. File ownership

**OWNED SURFACE (you may edit):**
- `src/lib/documentByteAdmission.ts` (new) + `documentByteAdmission.test.ts` (new)
- `src/lib/documentTabs.ts` — estimator extraction + `formatBytes` export only; + test extension
- `src/state/editorStore.ts` — the four guarded actions, the warning field + dismiss action, and
  nothing else (additive; do not reorder or reformat neighbours)
- `src/ui/canvas/CanvasView.tsx` — the `scaleImage`/`contentAwareScale` hoists + the warning toast
  effect beside `:3575-3581`, plus the imports those need
- `src/ui/canvas/hooks/useDocumentIO.ts` — `createNewDocument` + the `place` path guard
- `src/ui/canvas/documentByteAdmissionWiring.test.ts` (new — source-order test, §6.4)
- `src/state/editorStore.byteAdmission.test.ts` (new — store-action tests, or extend
  `editorStore.test.ts` if the fixture pattern fits better)

**NOT YOURS:** `src/engine/**` (Lane A owns engine core this round; your only engine relationship
is the existing `layerEffectCacheBudget` import already inside `documentTabs.ts`);
`MenuBar.tsx`/keymap/`commandManifest.ts`/`editorCommandCatalogPin.ts` (no new commands — the
guarded ids already exist); `useCanvasInteraction.ts` (gesture backups are out of scope);
`agentCommandParityDecisions.ts` (nobody's but the orchestrator's); `PLAN.md`/`CHANGELOG.md`;
`package.json`/`.github/workflows/ci.yml` (no new scripts, no new gates); `docs/generated/*` and
`automation-agent-kit/*` (this lane does not touch the command surface — verify that claim and
report it rather than regenerating).

**Predicted conflicts (IMP19 lanes):** `editorStore.ts` with Lane E (hygiene/slice extraction) and
Lane D (quick mask state) — keep edits additive and self-contained; `CanvasView.tsx` with Lane A
(incremental compositing lifecycle) and Lane D (tools/UI); `useDocumentIO.ts` with Lane B (TIFF
export flow, if it wires there); `documentTabs.ts` with Lane E if hygiene relocates it. This lane
touches **no** MenuBar, keymap, manifest, ci.yml, or package.json file.

---

## 6. Acceptance (IMP19 posture)

Run `npm run typecheck` (must be clean) and scoped vitest on **your own new/extended test files
only**. No dev servers, no builds, no full suite, no Playwright. This lane adds no editor command
and changes no automation surface, so `automation:manifest`/`agent-kit` regeneration is a provable
no-op — check and report that instead of running it.

**Tests to WRITE (and run, scoped):**

1. `documentByteAdmission.test.ts` — growth past the ceiling refuses with
   `document-bytes-over-ceiling`; shrink on an already-over-ceiling document admits; equal-bytes
   admits; exactly-at-ceiling admits; `MAX_SAFE_INTEGER`-clamped and non-safe-integer estimates
   refuse `document-bytes-not-estimable`; every code has copy (exhaustive map, no default); the
   ceiling equals `MAX_DOCUMENT_TABS_SESSION_BYTES` by identity.
2. `documentTabs` test extension — for fixture sessions (raster layers, masks, groups with
   effects, selection, history bytes), `estimateDocumentSessionBytes(session)` ===
   `session.history.estimatedMemoryBytes + estimateDocumentRetainedBytes(session.document)`
   (refactor is byte-identical).
3. Store-action tests — for each of `resizeCanvas` / `addLayer` / `duplicateActiveLayer` /
   `addLayerMask` on a near-ceiling fixture document: the refused call performs **no** resource
   bridge call (spy bridge), pushes **no** history entry, leaves the document reference unchanged,
   and sets `documentByteAdmissionWarning` exactly once; the admitted (below-ceiling) call
   proceeds; a shrinking `resizeCanvas` on an over-ceiling document is admitted.
4. `documentByteAdmissionWiring.test.ts` — reads `CanvasView.tsx` and `useDocumentIO.ts` source
   and asserts, per UI-side guarded callback (`scaleImage`, `contentAwareScale`,
   `createNewDocument`, the `place` guard site), that the `admitDocumentByteGrowth` call occurs
   textually before the first `copyLayer`/`createLayerTexture`/`resampleDrawable`/upload call in
   that callback (precedent: the source-scanning shape of `agentRunRollback.test.ts`'s
   human-gesture isolation test and `MenuBar.memoDeps.test.ts`).

Manual checks only a human can run — list for the owner, do not attempt: scale a large photo up
past the ceiling and confirm the error toast names sizes and nothing changes; press Add Layer
repeatedly near the ceiling and confirm the refusal toast appears (not silence); confirm undo of a
downscale still restores the larger document.

---

## 7. Report

1. Status per work item — shipped / deviated / dropped, with why; DEVIATIONS recorded as dated
   blockquotes in **this file**.
2. Guarded entry-point count (target: 8) and which shape (store/UI) each took; any §2 escape-hatch
   gaps, named.
3. Refusal codes added (target: 2) with final copy strings.
4. The ceiling identity used and the single-layer arithmetic at that ceiling (8,192² per-tab vs
   11,585² session — for the owner's §8.1 call).
5. Whether any agent-routed call inherits a guard (constraint 6), and which.
6. Parity-decision deltas — expected **none** (no new pinned command ids); state that explicitly.
7. Proposed `CHANGELOG.md` `[Unreleased]` entry text (do not edit the file).
8. Files touched, flagging anything outside §5; `npm run typecheck` result; scoped vitest results
   for the four test files.

---

## 8. Owner calls this lane flags (and must not decide)

1. **Ceiling calibration** (§4.1): admission at the 1 GiB session constant (spec default) vs the
   512 MiB per-tab constant (refuses ~8.2k²+ single-layer work that functions today) vs a new,
   larger per-document constant (needs written justification under constraint 1).
2. **Opening existing over-ceiling content** (image `'open'`, project open): stays admitted today
   and trapped at the tab-switch gate. Open-time refusal or downscale-on-open would be new
   user-facing behavior on the user's own files — owner decision, not taken here.
3. **The IMP17-D reduced-working-resolution disclosure toast** (§1.3): still open; unresolved by
   this lane in either direction.

---

## DEVIATIONS

*(Implementer: record every falsified claim here as a dated blockquote before building the
alternative. Anchors in this spec were verified 2026-08-06 against `main` at the IMP19 round-open
commit; the owner's full-suite run for IMP17/18 has still not happened, so re-verify each cited
line and note drift here first.)*

> **VERIFICATION (2026-08-07):** All cited anchors re-verified against the lane branch point
> `aec9a79` (Lane A's tip). Zero drift: Lane A's engine changes touch none of this lane's files —
> `documentTabs.ts:7-8/68-99/105-123`, `useDocumentIO.ts:794/910-913/1099`, `editorStore.ts:3570/
> 4118/4176/5800/1633-1637/2256-2280`, and `CanvasView.tsx:3575-3581/5699/5817` all matched the
> spec exactly.

> **DEVIATION (implementation, 2026-08-07): one additive out-of-owned-surface export in
> `src/lib/image/open.ts`.** The place-path directive ("admit after decode dimensions are known,
> before any texture creation") is not satisfiable from `useDocumentIO.ts` alone: `decodeToLayer`
> decodes and allocates inside one call, and both the dimension probe (`probeImageDimensions`) and
> the texture-limit fit (`fitWithinTextureLimit`) are private to `open.ts`. Rather than invoke the
> §2 escape hatch (shipping 7/8) or duplicate the fit arithmetic in `useDocumentIO.ts` (exactly the
> parallel-formula drift §4.2 bans for the estimator), this lane added ONE additive exported
> helper, `probePlacedImageSourceSize(file, maxTextureSize)`, beside `openImageFile`, which reuses
> those two private helpers verbatim so the admission prediction cannot drift from the eventual
> allocation. No existing export or behavior in `open.ts` changed. `open.ts` is unassigned in
> `imp19-common.md`'s ownership table; the edit is flagged prominently for the orchestrator.

> **DEVIATION (implementation, 2026-08-07): the place-path refusal throws instead of
> `showToast + return`.** Every guard already inside `openImage`'s place branch throws
> (`Finish or cancel the active edit…` at `:356/:378`, the stale-witness error at `:387`), and the
> byte policy's own tab-capture gate throws its capacity error (`useDocumentIO.ts:913`); every
> caller of the place path catches and surfaces the message as an error toast (verified:
> `openEditorFiles` catch, paste-from-clipboard catch in `CanvasView`). The place refusal follows
> that local idiom — `throw new Error(refusal.message)` — while the other three UI-side guards use
> the spec's `showToast + return` shape as written.

> **NOTE (implementation, 2026-08-07): warning-field mirror scope.** "Mirroring
> `HistoryMemoryWarning` exactly" was implemented as the full pattern: initial-state literal, BOTH
> document reset literals (`setDocument` and `newDocument`), and the automation-variant workspace
> capture/null/restore identity comparisons in `withRevertedDocumentState`. A refusal raised inside
> an isolated variant therefore cannot leak a stale toast into the restored source workspace, and
> the restore-integrity proof now covers the new field. Lane D grafts `quickMaskActive` into the
> same reset literals (merge order D → C); the additions are line-additive and disjoint.

> **NOTE (implementation, 2026-08-07): guard-before-authority ordering.** The store guards
> evaluate before `runDocumentCommand`/`executeCommand`'s authority assertions. During automation
> isolation an interactive over-ceiling gesture now records the refusal warning and returns instead
> of reaching the authority throw; the variant boundary nulls the field on entry and the restore
> path republishes the captured source value, so no variant-time refusal survives restoration.
> Interactive controls are held inert during isolation anyway (the UI mutation lease), so this
> ordering is unobservable in practice; recorded for E2's re-audit.

> **NOTE (constraint 6, 2026-08-07): inherited agent-path refusals.** Agent/recipe calls that
> route through the four guarded store actions (e.g. a recipe `resize-canvas`, or checked commands
> reaching `addLayer`/`duplicateActiveLayer`/`addLayerMask`) inherit the admission verdict: a
> refused call is a store no-op, so the checked executor's revision/history evidence reports the
> command as not applied — an honest, monotone tightening. No agent-specific vocabulary was added.
