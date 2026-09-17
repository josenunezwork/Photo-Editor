# The UI census

`npm run ui:census` tours the whole product in a headless browser at five viewports, counts the
things that make a UI feel unfinished, and compares those counts against a committed per-platform
baseline. It is the gate that UI round 7's regressions escaped.

- Script: `scripts/ui-census.mjs` (plain ESM, `node`, Playwright from `node_modules`).
- Baseline: `scripts/ui-census.baseline.<platform>.json` — `darwin` is committed; Linux is not yet.
- Output: `.artifacts/ui-census/report.json` and `.artifacts/ui-census/shots/*.png` (git-ignored).
- CI: one step after the Agent Run browser canary, with the same `if:`, run with `--shots key` (one
  screenshot per context; the counters and the verdict are unaffected); `.artifacts/ui-census`
  is uploaded by the nightly workflow as the `ui-census` artifact.

## Why it exists

Round 7 (`.codex/ux7-20260915-feel-finished.md`, § Ground truth and § What the gate found) shipped
ten UI lanes. Its top items, and both of its own regressions, were visible only because the
orchestrator ran a throwaway Playwright tour before and after the round and diffed two JSON files
by hand:

- **The view bar overflowed at 375 px.** The row was right-aligned with `justify-end`, and a flex
  container that overflows under `justify-content: flex-end` spills off its *start* edge, where no
  scroll can reach. The zoom field's rect was at **x = −9**, outside the viewport, unreachable.
  Nothing failed: every unit test passed, every Playwright spec passed.
- **The Edit menu grew 557 → 719 px** while its clip height stayed 673 at a 720 px viewport, so
  Preferences sat below the fold at 1280×720 with no visible affordance.

Both are geometry. Geometry is only true in a real browser at a real viewport, and neither of the
two browser suites measures it. This census does, and it fails the build when a number rises.

## What it measures

Five contexts — `desk1440` (1440×900), `desk1280` (1280×720), `tablet1024touch` (1024×768, touch),
`phone375` (375×812, touch, mobile), `short1280x560` (1280×560) — each touring the hub's sections,
the layered sample in the Essentials editor, every panel, the command palette, Ask, the Pro
workspace, nine menus and nine dialogs. On each surface it counts:

| Counter | What it means |
| --- | --- |
| `tightInputs` | An input whose value is wider than its content box: the number the user needs is cut. |
| `truncated` | Text with `text-overflow: ellipsis` that is actually being cut (`scrollWidth > clientWidth`). |
| `clipped` | An interactive control whose rect escapes its nearest overflow ancestor. Each entry also carries `scrollable` (the ancestor really scrolls on the clipping axis, so the control is reachable by scrolling) and `host` (that ancestor's accessible name or class) — read both before calling a `clipped` entry unreachable. The counter itself does not distinguish the two. |
| `unspaced` | A target under 24 px that also fails the spacing exception (a 24 px box on its centre touches another target). |
| `lowContrast` | Visible text below AA (4.5, or 3 for large text) against its effective background. |
| `unnamed` | A focusable control with no accessible name. |
| `titleOnly` | An explanation that exists only as a `title` attribute — invisible to touch and to most assistive tech. |
| `errors` | Page errors and console errors that arrived while that surface was reached and probed. |
| `overlaps` | Pairs of floating chrome whose rects intersect (with the pairs recorded by name). |
| `hOverflow` | The document scrolls horizontally at that viewport. |

Plus, per context: each menu's `scrollHeight`, each dialog's initial-focus class
(`control` / `close-button` / `outside` / `none`), a CDP accessibility duplicate census, and the
`viewBarOneRow` boolean — the view bar is one row (`clientHeight < 60`) **and** its first control
starts inside `#canvas-workspace`. That boolean is round 7's second regression reduced to a gate.

### Which tablist the panel tour walks

The panel surfaces (`panel.*`, `proPanel.*`) come from the **dock's** tab strip and no other: the
loop is scoped to `#editor-panel-dock [role="tablist"] [role="tab"]`. The document is full of other
tablists — the document tab strip (`src/ui/layout/DocumentTabStrip.tsx:224`), Ask, the Agent Run
header — and an unscoped locator latches onto whichever is first in the document. Before UX9 it did:
every context reported a `panel.layered-sample-project` surface, which was the *open project's
document tab*, and the Pro workspace reported only that, never a Pro panel.

At ≤ 699 px the dock is not in the layout at all. It lives inside `NarrowPanelDockSheet`
(`src/ui/layout/AppShell.tsx:1525-1733`), `pointer-events-none invisible` until the
**Open Inspector drawer** trigger (`AppShell.tsx:1752-1786`,
`data-narrow-panel-sheet-trigger="true"`) opens it. So at `phone375` the tour clicks that trigger,
waits for `[data-narrow-panel-sheet="open"]`, scopes the tab loop to the open drawer, then closes
the drawer (close button, then Escape) and **asserts it is closed** before the rest of the tour —
nothing after the panels may be measured through a modal drawer. The drawer's own rect is recorded
as `editor.narrowPanelSheet.sheet {l,t,r,b}`, a diagnostic, not a gated counter. Until UX9 the tour
clicked the invisible tabs anyway and `phone375` recorded four `click-failed` panels: the phone's
entire inspector was uncensused.

The full report keeps far more than the gate compares: every rect, label, colour pair, type-scale
histogram, live region, scroller, disabled control and its reason, tool-rail fold, tool-options
overflow per tool, dialog geometry, and a coarse-pointer (44 px) floor census for dialog actions,
inputs and toggles. Those are diagnostics; read `report.json` when a counter moves and you need to
know *which* element moved it.

## Reading a FAIL

```
Regressions:
  === desk1280
    editor.pro: truncated 4→5 | clipped 2→3
UI census: FAIL — 1 regressions
```

1. Open `.artifacts/ui-census/report.json` and find `contexts.desk1280.editor.pro.truncated`. Every
   entry carries the text, its `scrollWidth`/`clientWidth`, and its class list.
2. Open `.artifacts/ui-census/shots/desk1280-editor-pro.png`.
3. Fix the layout. Re-run `npm run ui:census`; the counter returns to the baseline value and the
   run is green again. **Do not** run `ui:census:update` to make a red run green.

Three lines are failures and nothing else is: a counter that rose, a floating-chrome collision the
baseline does not record, and a dialog whose initial focus regressed from `control` to
`close-button`. Everything under `Warnings (not gated)` is information — menu heights move with
copy, and a surface that stops opening is reported but not gated.

## Lowering the baseline honestly

A counter that FELL prints under `Improvements`. That is the only situation in which the baseline
may be rewritten:

```bash
npm run ui:census:update   # rewrites scripts/ui-census.baseline.<platform>.json
```

Run it **in the commit that earned the decrease**, and stage the baseline with the source change
that caused it, so the diff shows the fix and the new floor together. A baseline update in a commit
that changes no UI is a silenced gate; reviewers should refuse it. The baseline records the
`commit` it was generated from for exactly this reason.

`--update` on a subset of contexts (`--contexts`) prints a `::warning::` and must not be committed:
the baseline it writes is missing the contexts it did not visit.

## The Linux baseline

Text metrics differ between macOS and Linux, so a baseline is per `process.platform` and only
`darwin` is committed today. A missing baseline for the running platform is **not** a failure: the
script prints `::warning::UI census: no baseline for linux…` and exits 0, so CI stays green.

To bootstrap the Linux baseline:

1. Let the nightly workflow run the step once (or dispatch it). Download the `ui-census` artifact and take
   `ui-census/report.json` from it.
2. Either run `npm run ui:census:update` on a Linux checkout at the same commit, or derive the
   baseline from that report offline — the baseline is the report reduced to its counters, so the
   two agree by construction:

   ```bash
   node scripts/ui-census.mjs --from-report path/to/ui-census/report.json --update
   ```

   `--from-report` tours nothing. It takes the **platform and the commit from the report**, so a
   Linux artifact writes `scripts/ui-census.baseline.linux.json` from a macOS desk. Two refusals
   keep it honest: a report that does not carry all five contexts is rejected (a `--contexts`
   subset would write a partial baseline that reads as a clean bill of health), and it refuses to
   write the running platform's own committed baseline, so nobody launders an untoured darwin
   report back over `ui-census.baseline.darwin.json`. `--out-baseline <path>` writes elsewhere,
   which is how the flag is tested without touching `scripts/`.

   Step 1 only yields a report once the nightly workflow's `ui-census` job has run green
   (`.github/workflows/nightly.yml`, scheduled daily and `workflow_dispatch`); the artifact is
   named `ui-census`. Before CI10 the census was a step of the per-push job, which had been
   stopping earlier, at the audit step, until UX9 fixed it (spec G5).
3. Commit it with the commit hash it was generated at, and CI gates from then on.

## Standing debt

The baseline is a floor, not a certificate. Two things it currently records are real and unfixed:

- **`tablet1024touch`, 6 surfaces: `bar×viewBar`.** At 1024×768 with a coarse pointer the
  contextual action strip (bottom 693) and the zoom/view bar (top 680) overlap by 13 px. The census
  prints this as `standing overlap debt` on every run. Round 7 did not see it: its prototype matched
  only the collapsed *toggle* of the contextual strip, never the expanded strip's own rect.
- **`tablet1024touch`, `hub.ask` and `editor.ask`: `hOverflow = 1`.** Ask makes the document scroll
  horizontally at 1024 px.

Fix either one and the census prints an improvement line and invites you to lower the baseline.

## Running it

```bash
npm run ui:census                 # full tour, compare, verdict (about 4 minutes, macOS, warm)
npm run ui:census:update          # same tour, then rewrite this platform's baseline
node scripts/ui-census.mjs --contexts phone375 --shots none     # one context, fast, no screenshots
node scripts/ui-census.mjs --base-url http://127.0.0.1:5173     # reuse a server you already run
UI_CENSUS_SELFTEST=1 npm run ui:census                          # prove the gate still fails closed
```

Without `--base-url` the script starts its own Vite server on **4299** (`--strictPort`) with the
plain server environment the default Playwright suite uses, and kills it on every exit path,
including `SIGINT` and an uncaught error. 4299 belongs to the census alone — it is outside every
Playwright range (`docs/agents/e2e-discipline.md`) — so a census never fights a suite for a port.
It does share `node_modules/.vite` with any other dev server in the same checkout, so stop your own
`npm run dev` first or point the census at it with `--base-url`.

The full tour writes 210 screenshots (~77 MB). Use `--shots key` (one per major surface) or
`--shots none` when that matters.

### The self-test

`UI_CENSUS_SELFTEST=1` lowers every baseline counter above zero by one before comparing. The tree
is unchanged, so every lowered counter must read as a regression and the run must print
`UI census: FAIL`. That is the gate's own fail-closed proof, and it is the receipt to paste when
changing the comparator — a comparator that stops failing is a gate that stopped existing.

## The darwin baseline as committed

Generated 2026-09-15 at `80b1eb9a` (UX8 lane U8-A), totalled over the surfaces of each context:

| Context | surfaces | tightInputs | truncated | clipped | unspaced | lowContrast | unnamed | titleOnly | errors | overlaps | hOverflow |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `desk1440` | 16 | 0 | 32 | 2 | 38 | 22 | 2 | 2 | 0 | 0 | 0 |
| `desk1280` | 16 | 0 | 32 | 10 | 46 | 22 | 2 | 2 | 0 | 0 | 0 |
| `tablet1024touch` | 16 | 0 | 44 | 14 | 32 | 22 | 2 | 2 | 0 | 6 | 2 |
| `phone375` | 8 | 0 | 3 | 2 | 0 | 1 | 1 | 1 | 0 | 0 | 0 |
| `short1280x560` | 15 | 0 | 25 | 18 | 53 | 19 | 1 | 1 | 0 | 0 | 0 |

Nine dialogs in each desktop context focus a `control`, never a close button. Menu scroll heights
are identical across the desktop contexts: File 521, Edit 573, Image 569, Layer 810, Select 530,
Filter 176, View 685, Window 263, Help 64 — the Edit menu is back under the 1280×720 fold, which is
round 7's second regression measured as fixed. `phone375` holds eight surfaces because the Pro
workspace, the palette and four panel tabs are not reachable at that width; the four unreachable
tabs are recorded as `click-failed` rather than dropped, so their return is noticed.

`tightInputs` is **0 everywhere**, and that is a real change of instrument, not a change in the
product: round 7's prototype subtracted 14 px from every number input for a native spinner that the
round itself had removed in `src/index.css`. That phantom reservation was manufacturing four false
tight inputs in the command palette and four more in the Color panel, in every context. The census
drops the term, so the number it reports is the number on screen.
