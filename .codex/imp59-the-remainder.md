# IMP59 — The remainder: ui/canvas, the copy violations, and the god files that are left

**Status: ⚠️ PARTIALLY EXECUTED — R0 and R1 shipped 2026-08-21 (see PLAN.md § IMP59); rounds R2+
remain open.** The §8 decision list below is preserved as authored; the decisions taken at R0/R1
are recorded in the PLAN entry, not here.

## Why this exists

IMP58 closed the five findings the module report card ranked worth doing and named three things it
deliberately did not fix. This is the plan for those three. It is written from a seven-investigator
recon at `ff8cda3` plus a completeness critic that independently re-derived the coverage aggregates
and spot-checked nine specific claims, refuting two of them.

**The recon changed the shape of the work twice, so read §1 before anything else.** The obvious
plan — "write tests for the worst-covered module" — reddens the build. The obvious copy fix rests
on a premise that is false at the render site.

## 1. The constraint that sequences everything: function-coverage headroom

`vitest.config.ts` gates functions, and v8's **function denominator grows with execution**. A
component that no test has ever rendered contributes a placeholder `fn 0/1` to the report; the
moment a test mounts it, its real closure count enters the denominator. So a render-only test can
*lower* the function percentage even though it covers more code.

Measured at `ff8cda3`, reproduced independently by two agents:

| glob | functions | floor | net-uncovered functions of headroom |
|---|---|---:|---:|
| `src/ui/!(automation)/**` | 964/1962 = 49.13% | 49 | **5** |
| `src/ui/**` | 1914/3296 = 58.07% | 58 | **4** |

Five and four. Meanwhile `CanvasView.tsx` reports `fn 11/40` while containing **91 `useCallback(`
sites**, 35 `useEffect(` and 567 `=>` tokens in its body, and `useCanvasInteraction.ts` reports
`fn 0/22` against 71 `useCallback(` sites.

**Therefore: mounting `CanvasView` in jsdom reddens the build on its own.** So do the three
bucket-B component tests, `LayerStylesSection` (~68 closures), `LayerPositionSection` (~45), and
AutomationPanel's 33 named handlers. Every one of them is *illegal until headroom exists*.

This is not a reason to lower a floor. IMP58's acceptance rule stands: nothing lowers an existing
threshold. It is a reason to **sequence R0 first** and re-measure before scoping anything else.

## 2. R0 — Buy the headroom, then inventory the guards

Two lanes, both cheap, both prerequisites for four later rounds.

### R0-A · The pure-module canvas tests (the unblocker)

Seven files whose module scope is **already loaded today**, so their functions are already in the
denominator. Covering them adds ~57 covered functions against a near-fixed denominator:
`src/ui/!(automation)/**` functions 49.13% → **~52.04%**, converting headroom from 5 to roughly
**121** net-uncovered functions.

| file | uncovered stmts | fn today | shape |
|---|---:|---|---|
| `canvas/overlay/overlayPainters.tsx` | 297 | 0/15 | three test shapes: pure fns, painters taking the 2D context as an *argument*, one `Path2D` consumer |
| `canvas/exportRegions.ts` | 190 | 0/9 | pure Node; sole call site `CanvasView.tsx:276`; the Compositor is a one-method port |
| `canvas/pixelOps/coverage.ts` | 162 | 2/6 | `fillSelectionRegion` (116 stmts) injects the fill algorithm as `fill: RegionFillFn` |
| `canvas/geometry/rectTransform.tsx` | 89 | 13/24 | 10 already-exported pure functions the existing test never calls |
| `canvas/snapshotEncode.ts` | 49 of 139 | 0/12 | splits: 49 Node-pure, 90 need a canvas encoder jsdom lacks |
| `canvas/quickMaskOverlay.ts` | 44 | 3/5 | two canvas2d wrappers; the pure core is already 96/138 |
| `canvas/hooks/useDrawableTarget.ts` | ~22 | 0/4 | two dispatchers |

**No stubs, no source changes, no interaction with any source-text scanner.** IMP54 extracted three
of these to module scope precisely so they could be tested, and then nobody wrote the tests.

### R0-B · `ColorPanel.tsx`, the other cheap headroom

`952/1366` statements but **`13/102` functions** — an 89-function hole sitting in the exact glob
that blocks four proposals. It is already rendered by `memoizedPanels.test.tsx`, so the denominator
cost is already paid and only the covered count moves. Nobody costed fixing it; it is the single
largest cheap source of function headroom outside R0-A.

### R0-C · The guard-surface inventory

The recon rediscovered the same failure mode four separate times: a test or build file that pins a
production file by **path or source text**, and fails silently when its subject moves. Measured:
**50 test files call `readFileSync`; 16 read an exact production file.** Plus `vite.config.ts`
binds **27 `src/lib` root files by exact path** in `manualChunks`, and
`check-bundle-budget.ts` pins three more.

Produce one table: for every such guard, (i) which production file it pins, (ii) whether it fails
**loud or silent** when its subject moves, (iii) whether it pins whitespace or indentation,
(iv) whether anything asserts its subject still exists.

That last column is the one that matters. `providerRecipientCopy.test.ts` is the proof: it applies
five offender regexes as `not.toMatch` over one file, so the moment the copy moves out it passes
vacuously — **it does not block extraction, it stops guarding after one.** IMP58 recorded it as a
blocker; that was wrong, and PLAN.md now carries the correction.

## 3. R1 — Two real defects the lint backlog was hiding

The 101 `exhaustive-deps` warnings in `src/ui/canvas` triage to **2 real bugs / 13 intentional /
86 mechanical**. The two bugs are user-visible and neither has any test coverage today
(`grep -rln liquify tests/e2e/` returns zero files; no spec drives the pen tool).

- **Bug A — the Liquify brush ring is drawn from stale `toolOptions`.** The overlay rAF effect at
  `CanvasView.tsx:2075` closes over `toolOptions`; the dep array at `:3089` enumerates twelve
  `toolOptions.*` fields and omits `liquifySize`. Changing Liquify size leaves the on-canvas cursor
  ring at the old radius. One-line fix.
- **Bug B — Enter commits a pen path with pre-change colours.** The window `keydown` listener holds
  a stale `commitPenPath` (`useCanvasInteraction.ts:5284`), so a vector fill/stroke colour changed
  after the listener was installed is not the colour committed. One-line fix.

**Both are behaviour-altering fixes, so AGENTS.md requires an `[Unreleased]` CHANGELOG.md entry.**
No investigator mentioned CHANGELOG.md; it is in scope here.

**The verification vehicle is the open question.** `CanvasView` cannot be unit-tested today (§1),
and a dep-array pin test in the `MenuBar.memoDeps.test.ts` style would *not* have caught bug A. The
honest options are an e2e canary for each, or landing the fixes with the dep-array corrections in
R2 and accepting review as the proof. **Decide before starting, and record which was chosen.**

## 4. R2 — The lint backlog, deliberately not "make it zero"

- **13 intentional warnings** want `eslint-disable-next-line` *with written justification*. Nine of
  the thirteen can quote prose that already exists in the file
  (`useAgentCanvasGateway.ts:84-90`, `InlineTextEditor.tsx:79-82`, `useDocumentIO.ts:1852-1854`) —
  the work is attaching it to the directive, not inventing it.
- **86 mechanical edits** where adding the named dep is provably a no-op: 58 name only `*Ref`
  identifiers, 28 name `useState` setters.
- **"Get `src/ui/canvas` to zero warnings" is not achievable and is recorded here so nobody
  re-derives it.**

**Hazard:** all 86 edits land in `CanvasView.tsx`, `useCanvasInteraction.ts` and `useDocumentIO.ts`
— the repo's three most-contended files — and `docs/ARCHITECTURE.md:1029-1031` states that
CanvasView's **four rAF-owning effects have load-bearing registration order**. Bug A's fix is in
that set. This lane must not run concurrently with any other lane touching those files.

## 5. R3 — AgentRunWorkspace, unblocked properly

**Four source-text scanners bind this file, not the two IMP58 named.**

| scanner | behaviour | rewritable to follow the code? |
|---|---|---|
| `AgentRunWorkspace.regions.test.ts` | fails **RED**, loudly | Yes — as a file-membership matrix rather than a byte-interval test (~150 lines, rewritten from 128) |
| `copy.checkpoint.policy.test.ts` | fails **RED**, 4 dead-copy alarms | Partly — only its dead-copy half survives a plain directory scan |
| `providerRecipientCopy.test.ts` | fails **OPEN** — the real hazard | Yes, and the rewrite is a strict *strengthening*: it closes a hole IMP58 itself opened |
| `agentRunRollback.test.ts:659-745` | walks all of `src/` against an allowlist | Already directory-scoped; needs the new module added with a written justification |

**The two fail-open guards must be fixed in the same change as any extraction, not after.**

Then nine JSX blocks totalling **1,180 lines** become extractable: `8,743 → ~7,860` (−10%). The
ordering guarantee behind `regions.test.ts` is **already carried by a browser canary**
(`tests/e2e/agent-run.browser.spec.ts:1136`) that follows the code wherever it lives.

**Recorded negative:** getting this file to a "reasonable size" without touching the state machine
is **impossible as framed**. Outside the JSX there is essentially nothing safe left, and IMP54's
refusal still stands for the rest.

## 6. R4 — The two panels, after R0

`PropertiesPanel.tsx` (4,283 lines) and `AutomationPanel.tsx` (2,831). Note both have **zero nested
components** — 27 and 14 module-scope helpers respectively — so this is a testing problem, not a
decomposition problem.

- **72% of PropertiesPanel's uncovered lines sit in seven sub-components no test has rendered**, and
  the mechanical reason is that every Inspector disclosure ships **closed**
  (`src/lib/panelDock.ts:55-65` sets all nine ids to `false`), so its children never mount. Two
  lines per test file opens them.
- **`AutomationPanel.test.ts` is a source-text regex suite that never imports the component.** Its
  16.85% function coverage is *not* small inline handlers — 50 of 74 uncovered functions are
  substantial named handlers.
- Highest value, ~300 test lines total: `PropertiesPanel.effectStack.test.tsx` (~180) and
  `AutomationPanel.agentCommands.test.tsx` (~120).
- **Defer** `LayerStylesSection` (516 uncovered) and `LayerPositionSection` (416) to a later round —
  they are the biggest prizes and the biggest function-denominator costs.

**Correction to the record:** IMP54 and `docs/ARCHITECTURE.md:1019` both state that `EffectRow`
receives eleven inline arrow functions. It receives **ten**. ARCHITECTURE.md is the binding document
and is the one to fix; nobody has re-checked the "sixteen" claimed for `LayerRow`.

## 7. R5–R7 — The three where the honest answer is "less than it looks"

### R5 · `editorStore.ts` — one move, not a slicing programme
The only extraction worth doing is the **pure module-scope prelude, `:358-1394`** — 66 declarations,
1,037 lines, verified closure-free. `6,308 → ~5,300`, four import lines to update, no assertion
changes. **Blocked by** `selectionMemoryBilling.contract.test.ts:51`, which asserts
`toContain('documentPairSelectionBytes(before, after)')` against the store's source text — and that
string is at `:421`, inside the moving range.

Everything else is **not worth it**: slicing further action groups is net **+40 lines each**;
"split it to reduce the merge-conflict tax" is **impossible as framed**; and the
`withTransientRevision` render hot path is **orthogonal** — do not bundle the perf milestone with a
structure milestone or the before/after frame timings become unattributable.

Free rider: `documentPublishedFrom` (`:6280-6297`) is dead — one declaration, zero readers repo-wide.

### R6 · `src/lib` flatness — fund the prerequisite, maybe nothing else
**Do first, on its own merits:** make the source-path pins **fail closed**. `vite.config.ts` binds
27 `src/lib` root files by exact path and `check-bundle-budget.ts` three more; today a move silently
voids a ban. An existence assertion over every pinned path is ~40–80 lines and is worth having
whether or not any file ever moves.

Only then, and only if wanted: **group A (image algorithms) alone** — 32 sources + 32 tests, 10
external files edited, 36 import lines. Group H ("ui-state-helpers", 41 files) is **not a group**;
it is "everything left over", and is impossible as framed. 89 prose mentions in docs would go stale
and **nothing enforces them**.

### R7 · AGENTS.md's directory tree
Stale, and worse than IMP58 reported. It lists 25 directories; the tree has more, and nothing
enforces the block that tells contributors to keep it aligned. ~25 lines, plus 2–4 in
`check-docs.ts` if it is to be gated.

## 8. Owner decisions required before R0

1. **The copy ruling, and it is not what IMP58 assumed.** The recon committed to "word order only,
   these are a different surface" — **and the critic refuted it at the render site**:
   `LayersPanel.tsx:1922-1923` renders those exact strings as the `label`/`tooltip` of a
   `<PanelButton disabled={!document}>`, which makes them disabled reasons, where AGENTS.md's
   binding form is "Open or create a document **before** …". Worse, `Toolbar.tsx` uses
   "Open or create a document **to** use this tool." in a field literally named `disabledReason`.
   **So either AGENTS.md:245-246 is violated ~20 times and `layerMeta.ts` is not special, or the
   rule needs re-scoping.** Rule first, fix second.
   *(Blast radius, once ruled: violation 1 is 16 occurrences on 13 lines across 4 files; violation 2
   is 15 lines across 5 files. **Zero e2e locators** are affected either way — violation 2's quoted
   name reaches `aria-describedby`, never an accessible name, so it structurally cannot break a
   locator. Both are far safer than PLAN.md's "blast radius" framing implied.)*
2. **A `check-ui-contract` rule for violation 1** is exact, cheap, and worth more than the one-time
   fix. A repo-wide rule for violation 2 is **not viable** — ~120 candidate lines with hard false
   positives that are parsers, not copy.
3. **Is `coverage.exclude` allowed?** `interactionTypes.ts` is 279 lines of pure types with zero
   executable code; no test can ever cover it, and writing one that imports it to harvest the number
   is exactly the coverage-theatre IMP58 banned. Excluding it raises a gated percentage without
   adding a test, which this repo treats as an owner call.
4. **Bug A and Bug B's verification vehicle** (§3) — e2e canaries, or review plus the dep fix?

## 9. What this plan will not claim

It will not claim `src/ui/canvas` stops being the worst module. Corrected denominator, R0-A plus
R0-B plus R4 moves it from 25.16% to roughly 36%; the three monsters —
`CanvasView.tsx` (6,135 uncovered), `useCanvasInteraction.ts` (4,060), `useDocumentIO.ts` (1,481) —
are **97.7% of the gap** and remain.

And it will not propose the CanvasView jsdom mount as a coverage play. It was measured, it does
mount, and it covers ~2,137 statements — but the only reachable state is the **WebGL2-error branch**
(`CanvasView.tsx:1829` catches the throw from `src/engine/gl/context.ts:28`) with `canvasSize`
pinned at 0×0 because a stubbed `ResizeObserver` never fires. The gesture probe is the refutation:
firing a full rectSelect executed **316 statements while `document.selection` stayed null**. The
handler code ran; the behaviour did not happen. That is the empirical form of "a jsdom stub would be
a lie", and it is the test IMP58's finding 1 rules out.

What *is* worth having from that measurement is a small **behaviour** test of the unsupported-browser
path: does a WebGL2-less browser get told what happened, and does the project hub stay reachable?
Budgeted in functions, sequenced after R0.
