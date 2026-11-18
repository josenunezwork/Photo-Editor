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
`phone375` (375×812, touch, mobile), `short1280x560` (1280×560) — tour the Hub, the layered sample
in Essentials, the inspector panels and Ask. Wider contexts also tour Pro, the command palette,
nine menus and nine dialogs.

Every viewport must successfully measure Hub landing, Projects, Recents, Start, Ask and Marketplace;
Essentials and editor Ask; and the four inspector panels (Layers, Inspector, History and Color).
The four viewports at least 1024 px wide also require Pro, the command palette, all nine menus and
all nine dialogs. The phone deliberately excludes Pro, palette, menus and dialogs, but still opens
the inspector drawer to measure its four panels and proves the drawer closed afterward. The
required inventory lives in `scripts/ui-census-coverage.mjs`, independently of any platform's
counter baseline. A missing, failed or malformed probe, a failed Ask tour, or a page error fails
coverage even if that platform has no baseline. A newly attempted panel failure fails too.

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

### When the editor is ready

The layered sample can report seven layers before its tab transaction closes the Hub. The tour
waits for both document data and visible editor chrome: Hub removal, the tool rail, and either
the desktop dock and Edit menu or the phone inspector trigger. `openSampleMs` includes this
visible-ready wait. A model-only signal or a fixed delay cannot establish that editor controls
are ready to measure.

### Required control actionability under overlap

Before pressing each panel tab or the required Pro and Search Commands launchers, the tour
performs a bounded Playwright trial click. This waits for
visible, enabled, stable and unobstructed geometry without dispatching input. The actual click
retains its 2-second budget. Under Ask/census overlap, the first tablet tab can otherwise spend
that entire budget waiting for stable frames before any press or measurement happens. Readiness
has a separate 10-second ceiling; a blocked trial or failed press still fails coverage. No force,
retry, counter allowance or baseline limit changes. Required launchers are awaited rather than
skipped by an instantaneous presence check while a closing dialog still hides the editor.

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

Coverage failures are printed before counter comparisons. A required context or surface that was
not measured, a non-success probe, a failed menu or dialog measurement, a page error, or a surface
the baseline used to hold that disappears fails the run. Once coverage passes, raised counters,
new floating-chrome collisions, and dialog focus regressions remain failures. Menu height changes
and newly successful surfaces absent from the counter baseline are warnings until reviewed and
measured into that baseline.

## Lowering the baseline honestly

A counter that FELL prints under `Improvements`. That is the only situation in which the baseline
may be rewritten:

```bash
npm run ui:census:update   # rewrites scripts/ui-census.baseline.<platform>.json
```

Run it **in the commit that earned the decrease**, and stage the baseline with the source change
that caused it, so the diff shows the fix and the new floor together. Do not raise existing limits
to admit a regression. When a repaired tour reaches a surface
that previously had no measurement, add only that surface from a successful full tour and record
the source commit and report in the repair specification. Preserve existing limits and their
original provenance; adding coverage does not rebase the older measurements.

`--update` refuses a subset of contexts (`--contexts`). A subset tour is a scoped diagnostic and
prints `DIAGNOSTIC` rather than a full `PASS`, even if its visited context has no regressions.

## The Linux baseline

Text metrics differ between macOS and Linux, so a baseline is per `process.platform` and only
`darwin` is committed today. Without a counter baseline, a complete and successful tour prints a
coverage-only pass and `::warning::UI census: no baseline for linux…`. Missing or failed required
measurements still fail.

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
   Linux artifact writes `scripts/ui-census.baseline.linux.json` from a macOS desk. It refuses a
   report missing any of the five contexts or any required successful measurement, and rejects
   previously baselined surfaces that disappeared. It also refuses to write the running
   platform's own committed baseline, so nobody launders an untoured darwin report back over
   `ui-census.baseline.darwin.json`. `--out-baseline <path>` writes elsewhere, which is how the
   flag is tested without touching `scripts/`.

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

The full tour writes a screenshot at each measurement. Use `--shots key` (one per major surface)
or `--shots none` when file size matters.

### The self-test

`UI_CENSUS_SELFTEST=1` lowers every baseline counter above zero by one before comparing. The tree
is unchanged, so every lowered counter must read as a regression and the run must print
`UI census: FAIL`. That is the gate's own fail-closed proof, and it is the receipt to paste when
changing the comparator — a comparator that stops failing is a gate that stopped existing.

## The current baseline

Read `scripts/ui-census.baseline.<platform>.json` for the current per-surface limits, generated
commit, and measured counts. The report's `contexts` section identifies every surface that a
successful tour reached; a baseline surface that later disappears fails coverage. The required
inventory above also protects surfaces before their first counter baseline is committed. Keep
counts in the JSON instead of a copied table here so a measured baseline update has one source of
truth.

The `tightInputs` counter does not reserve width for a native number-input spinner: the editor
removed that spinner in `src/index.css`, so the counter measures the field as rendered.
