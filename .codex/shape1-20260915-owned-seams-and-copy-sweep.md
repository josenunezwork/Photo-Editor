# SHAPE1 — two owned seams in the canvas chrome, and one copy sweep

**Status:** landed 2026-09-15 (integration record and outcome below). Planned by Fable; Opus lanes implemented. **Date:** 2026-09-15.
**Base:** `d159d19a` (the UX8 closeout on `main`). **Owner instruction:** "CanvasView at 10,900 lines and MenuBar
at 4,400 are single-writer bottlenecks that every round routes around; ADR 0068 forbids decomposing
them, so at least extract the floating-chrome corner and the view bar into owned files so two lanes
can touch the canvas. Remove the ×/x and ASCII-arrow spelling splits and the '1 groups' plural in one
sweep; they cost reviewer attention every round."

## Read first

`docs/adr/0068-deliberate-largeness.md` — §1 (why big is load-bearing), §2 CanvasView and MenuBar
entries, **§4 (the five rules for any extraction; binding)**, and the NAV3 status note;
`docs/agents/moving-files.md` §2 (classify source-text readers); `.codex/qr2-properties-panel-sections.md`
§"Mandatory first step — the scanner audit" (the recipe this round reuses verbatim); `AGENTS.md`
§Copy conventions, §Session hygiene, §Guardrails (boot bytes); `docs/agents/e2e-discipline.md` §1c (a
lane may run ONE Playwright file through `E2E_PORT_BASE`); `docs/agents/ui-census.md` (the census gate
that lands with UX8 — the extraction must leave its counters unchanged).

## Why this is not a line-count round (ADR 0068 §4.5)

The benefit is stated as lane parallelism and one-owner truth, never as size:

- **S-A.** In round 7 three lanes and root's regression fix all edited the bottom-right view bar
  (`R7-A` numeric field, `R7-C` coarse floors, `R7-E` glyph dedupe, root's `ml-auto` fix), and the
  corner's seat arithmetic was falsified at two of five viewports because it lived as prose in four
  files. After S-A the bar is one owned component a lane can take without owning `CanvasView.tsx`,
  and the four seats are constants with a test.
- **S-B.** The contextual strip's placement class lives in `ContextualActionBar.tsx`, its collapsed
  state, persistence and portal mount in `MenuBar.tsx`, and its offset hook was deleted from
  `MenuBar.tsx` in round 7 — a lane changing the strip has needed two owners every time. After S-B
  the strip's whole life is under `src/ui/canvas/overlay/`.
- **S-C.** Three spellings of one idea are three things a reviewer must hold: 31 ASCII `x` sites
  against 38 `×`, 9 ASCII `->` against 36 `→`, 54 naive plurals against six private plural helpers
  that are not shared. One helper each, one contract rule each, zero residue.

## Ground truth (verified by reading, 2026-09-15; cite by number)

- **G0** New files live in the documented `src/ui/canvas/overlay/` ("overlays … and their placement
  gates", `docs/ARCHITECTURE.md:1080`); a new directory would trip `docs:check`'s directory gate. The
  bundle shape guard bans only `overlay/NotificationCenter.` from boot, so a static import of
  `overlay/CanvasViewBar` is allowed.
- **G1** `CanvasView.tsx` 10,994 lines; `MenuBar.tsx` 4,401. ADR 0068 §2 margins for MenuBar (tail
  dialogs, Color Range) already landed (QR1c, `3b7f84e4`) — that margin is gone.
- **G2** The view bar is the `<div className="absolute right-3 z-20 flex max-w-[calc(100%-24px)]
  flex-nowrap …" data-canvas-bottom-controls="true" style={CANVAS_BOTTOM_INSET_STYLE}>` block at
  `CanvasView.tsx:10723–~10850` (nine controls: zoom out, zoom field, zoom in, fit, 100 %, compare,
  rulers, pixel grid). Its metas are at `:9862–9894`; its zoom-draft machinery is `skipZoomCommitRef`
  `:1542`, `[zoomDraft]` `:1783`, `currentZoomPercent`/`zoomInputValue` `:1949–1950`, `stepViewportZoom`
  `:4621`, `commitZoomDraft` `:4627`; `CANVAS_BOTTOM_INSET_STYLE` `:1254`.
- **G3** Everything the bar reads is a store selector (`document`, `viewport.zoom`, `zoomTo`,
  `fitToWindow`, `actualSize`, `showRulers`/`toggleRulers`, `showPixelGrid`/`togglePixelGrid`,
  `compareEffectsEnabled`/`toggleCompareEffects`, `compareEffectsPeek`/`setCompareEffectsPeek` —
  `:1668–1704`, `:1674`, `:1684`) except `showZoomReadout` (`:4611`), which sets CanvasView-local
  `[zoomReadout]` (`:1784`) rendered at `:10680`; `showZoomReadout` is called ONLY by the bar's actions.
- **G4** Grep names two source-text readers of the bar: `CanvasView.viewChrome.contract.test.ts`
  (describe 'canvas bottom-right view bar', `:45–153`; its crop-strip and guide-strip describes stay
  on CanvasView) and `transientDocumentPreviewWiring.contract.test.ts:264–285` (pins the exported
  `CANVAS_PEEK_INSET_VARIABLE`, `style={CANVAS_BOTTOM_INSET_STYLE}`, `data-canvas-bottom-controls="true"`
  and the `node.querySelector('[data-canvas-bottom-controls="true"]')` at `:9734` — the pin-clearance
  effect, which STAYS in CanvasView). ADR 0068 §4.2: grep undercounts; the lane finds the real set.
- **G5** The bell mount (`notificationCenterMounted`, `NotificationCenterLazy` `:10629`) is fed by
  CanvasView-local toast state (`[toasts]` `:1799`, `[notificationHistory]` `:1800`) and pinned by
  `notificationCenterMount.test.ts` — it stays in CanvasView. The "corner" is extracted as its
  ARITHMETIC, not its mounts.
- **G6** The four seats are declared in four files: view bar 0.75rem (`CanvasView.tsx:1254`), bell
  3.5rem fine / 4.5rem coarse (`NotificationCenter.tsx:25`), Jobs launcher (`AppShell.tsx:1329`,
  `--editor-bottom-gutter` + 0.75rem, outside `.app-chrome`), contextual strip 11.5rem phone /
  `sm:bottom-12` (`ContextualActionBar.tsx:45`). The corner-ownership comment at `CanvasView.tsx:10614`
  is the only place they are related, and it was wrong once (round 7).
- **G7** The strip's MenuBar half: state `:608–609`, portal lookup `:776`, suggestions memo `:3627`
  (reads the catalog `hubScopedPaletteCommands`), visibility meta `:3637`, `runContextualAction` `:3647`,
  portal mount `:3805–3820` (`onMoreActions` → `setCommandPaletteOpen(true)`).
  Eight files read `MenuBar.tsx` as text (grep; the lane finds the real set): `MenuBar.memoDeps.test.ts`
  (menu-tree and palette memo deps — must pass unedited), `MenuBar.commandPaletteBoundary.test.ts`,
  `MenuBar.experienceToggle.test.tsx`, `MenuBar.commandCatalogPin.test.tsx`, `MenuBar.menuTreePin.test.tsx`,
  `src/ui/dialogs/MenuBar.dialogMargins.test.ts`, `src/lib/shell/toolStatus.test.ts`,
  `src/ui/automation/agentRun/look/agentLookBoundary.contract.test.ts`.
- **G8** The sweep census (`/private/tmp/photo-ux7-evidence-20260915/shape1/sweep-recon.md`): five
  private dimension helpers (3 ASCII, 2 Unicode); both spellings inside `toolStatus.ts` (`:890` vs
  `:1291`); Export's ASCII has no justifying comment anywhere; the one correct ASCII `x` is the
  filename suffix `src/lib/export/workspace.ts:104`; the "1 groups, 1 text layers" ariaLabel is
  `layerStackSummary.ts:120–123` next to its own correct helper at `:211`; `check-ui-contract.ts`
  rules 1–13 cover none of the three; rule 2 is the shape; the ratchet exists only on the AST path.

## Lanes

### Wave 1 (parallel, separate worktrees)

#### Lane S-A — the view bar and the corner seats out of CanvasView (M)

Owns: `src/ui/canvas/CanvasView.tsx` (single writer this wave), `src/ui/canvas/overlay/CanvasViewBar.tsx`
(new), `src/ui/canvas/overlay/canvasCornerSeats.ts` (new) and their tests, `src/ui/canvas/CanvasView.viewChrome.contract.test.ts`,
`src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts`, one-line constant adoptions in
`src/ui/canvas/overlay/NotificationCenter.tsx:25`, `src/ui/canvas/overlay/ContextualActionBar.tsx:45`
and `src/ui/layout/AppShell.tsx:1329`, and the ADR 0068 §2 CanvasView addendum.

1. **Scanner audit first (ADR 0068 §4.2, the QR2 recipe).** `chmod 000 src/ui/canvas/CanvasView.tsx`,
   run the unit corpus (`npx vitest run`), record every `EACCES`/ENOENT failure — that is the reader
   set; restore `0644`. Classify each reader A/B/C per `moving-files.md` §2. Rewrite every class-B/C
   reader that pins bar text BEFORE moving code, each proven by two-direction mutation.
2. **`canvasCornerSeats.ts`.** One module exporting the seat insets as named constants
   (`VIEW_BAR_BOTTOM_INSET_STYLE` — today's `CANVAS_BOTTOM_INSET_STYLE`; the bell's, the strip's and the
   launcher's class strings or rem values, whichever form each surface consumes today) with the
   corner-ownership comment moved there as the module doc, and a test that the fine and coarse seat
   stacks are strictly increasing and that each of the four surfaces references its constant
   (source-reading; mutation: swap two seats → red). The three surfaces adopt their constant in one
   line each; rendered class strings must stay byte-identical (assert with a jsdom render before/after).
   `CANVAS_PEEK_INSET_VARIABLE` stays exported from CanvasView (a scanner pins the export) and the
   seats module imports it.
3. **`CanvasViewBar.tsx`.** A component that owns the zoom-draft state and ref, the two callbacks,
   the seven metas and the JSX at G2, reading G3's selectors itself; its one prop is
   `onZoomReadout: (zoom: number) => void` (CanvasView passes `showZoomReadout`). Copy stays in the
   existing copy helpers (`canvasHud*`, `viewportActualSizeButtonLabel`) — no strings move. Boot
   residency is unchanged (a static import next to CanvasView; quote the bundle line).
4. **Proof of ordering (ADR 0068 §4.4).** A hook-call-sequence diff of `CanvasView` before/after
   (list every `use*(` call in order): exactly one `useState`, one `useRef` and two `useCallback`
   leave, nothing else moves. The rendered accessible tree of the bar is byte-identical before/after
   (jsdom snapshot of the `[data-canvas-bottom-controls]` subtree at hasDocument true/false).
5. **ADR addendum.** A dated note under §2 CanvasView: the bar and the seats moved per §4, the
   empirical reader count, and the benefit sentence (never a line count).

#### Lane S-B — the contextual strip's mount out of MenuBar (S)

Owns: `src/ui/layout/MenuBar.tsx` (single writer this wave), `src/ui/canvas/overlay/ContextualActionBarMount.tsx`
(new) and its test, the MenuBar scanners it must repoint, and the ADR 0068 §2 MenuBar addendum.

1. Scanner audit exactly as S-A step 1, for `MenuBar.tsx` (the grep list is in the brief).
2. `ContextualActionBarMount` owns the collapsed state + persistence (`loadContextualActionBarCollapsed`,
   `persistContextualActionBarCollapsed`), the portal lookup (`CONTEXTUAL_ACTION_BAR_PORTAL_ID`) and the
   `createPortal`; props `suggestions`, `commandCount`, `visible`, `onMoreActions`, `onRun`. The
   suggestions memo, the visibility meta and `runContextualAction` STAY in MenuBar (they read the
   catalog, G7). Hook-call-sequence diff: two `useState` and one `useEffect` leave MenuBar.
   `MenuBar.memoDeps.test.ts` must pass unedited.
3. ADR addendum under §2 MenuBar.

### Wave 2 (serial, one worktree cut from the wave-1 merge)

#### Lane S-C — the copy sweep (L)

Owns: `src/lib/shell/copyFormat.ts` (new) and its test; every site in the sweep census; the six
private plural helpers (replace their bodies with the shared one, keep their local names where
call sites are many); `scripts/check-ui-contract.ts` (rules 14–16 + header); the unit tests that
pin old spellings; `AGENTS.md` §Copy conventions (three bullets, wording below); `src/lib/automation/recipe/recipes.surfacePin.json`
ONLY through its generator; and, after wave 1, `CanvasView.tsx` and `MenuBar.tsx` for their listed
sites.

1. **One helper each** in `copyFormat.ts`: `dimensionText(width, height, unit?: 'px' | '')` →
   `'1920 × 1080 px'`; `gridText(size)` → `'3×3'` (sample grids, no spaces, `'Point'` stays the
   callers' 1-case); `arrowText(before, after)` → `'before → after'`; `countNoun(count, singular,
   plural = singular + 's')` → `'1 layer'` / `'2 layers'` (non-finite/negative clamp to 0 as
   `layerCountText` does). Engine error strings (`texture.ts:13`, `Compositor.ts:3223`) get the glyph
   inline — the engine does not import `@/lib/shell`.
2. **Sweep to zero**: every site in the census §1–§3 goes through the helper (Export included — G8;
   the filename suffix at `workspace.ts:104` is exempt and gets a one-line comment saying why). Menu
   paths use `→` (`'Use File → New to continue.'`), matching `AutomationJobsDialog.tsx:317`. A site whose
   count is provably never 1 still uses `countNoun` (it costs nothing and the proof rots).
3. **Contract rules 14–16** (`check-ui-contract.ts`, `skipComments: true`, header entries, mutation
   receipts): 14 — an ASCII `x` between a number or interpolation and another inside a string
   (`' x '`, `}x${`, `\dx\d`), exempting `src/lib/export/workspace.ts` by the rule-11 pattern; 15 — `->`
   inside a string literal; 16 — a count interpolation followed by a bare plural noun from a noun
   list (groups, layers, files, documents, steps, errors, commands, styles, turns, edits, photos,
   targets, items, matches, projects, images, exports, methods, recipes, attachments, roles,
   settings, stops, families, tools, views, requests, effects, fonts) — with zero hits on the alias
   lists in `Document.ts:334–350` and `layerStyleMeta.ts:167–169` (they carry no count). Residue is
   zero, so no backlog map; if a site cannot be converted, say why and add the file to a
   `COPY_SPLIT_BACKLOG` two-way ratchet in the rule-13 shape.
4. **Pins.** Unit tests that quote old spellings change with their sites (e.g. `layerMeta.test.ts:283`).
   E2E pins: list every `tests/e2e/**` string that carries an old spelling for root. The recipe pin
   JSON is regenerated by its script, never hand-edited (automation-guardian rule).
5. **AGENTS.md §Copy conventions**, three bullets, verbatim: "Dimensions are `W × H px` through
   `dimensionText`; sample grids are `N×N` through `gridText`; an ASCII `x` between numbers is a
   filename, never copy." / "Before-and-after and menu paths use `→` through `arrowText`; never `->`
   or `>`." / "Counts go through `countNoun`; a bare plural after a number is a defect."

## Coordination

- Wave 1 lanes never touch each other's files; S-A's one-line adoptions in `NotificationCenter.tsx`,
  `ContextualActionBar.tsx` and `AppShell.tsx` are constants only (S-B's new file imports from
  `ContextualActionBar.tsx` and does not edit it).
- S-C starts only after both wave-1 merges (it edits `CanvasView.tsx` and `MenuBar.tsx` sites).
- Root: docs — `docs/manual/**` prose and the 13 canonical screenshots that show `1600 x 1000 px`
  (status bar) are re-captured at closeout; CHANGELOG; PLAN; the ADR addenda are lane-written.
- Lanes may run ONE Playwright file through `E2E_PORT_BASE` (S-A: `ux7-feel-finished.editor-canary.spec.ts`;
  S-B: `responsive-canary.spec.ts`; S-C: none). Nobody runs a suite; nobody runs the census (root does).

## Verification (root, merged frozen tree, Node 24.20.0)

`npm run verify`, `npx vitest run --no-file-parallelism`, `npm run test:e2e`, `npm run test:e2e:agent-run`,
`npm run ui:census` (counters must not rise; the bar's geometry must be byte-identical at all five
viewports), `vite-node scripts/check-bundle-budget.ts` (boot ±0.1 kB). Evidence under
`/private/tmp/photo-ux7-evidence-20260915/shape1/`.

## Integration record (root, 2026-09-15)

Planned by root (Fable) from direct reconnaissance — no planning subagents; three Opus lanes
implemented in manual worktrees. Wave 1 in parallel from the spec commit `0c35c827`: **S-B** merged
first (`ba26baa6`), then **S-A** (`ef697d15`); wave 2 **S-C** cut from `ef697d15` and merged at
`bfc84277`. Root commits: `3be3395d` (architecture map names the three new owners; the e2e helper's
seat comment points at the module), `0d17bd88` (four e2e pins and 27 manual lines to the new
spellings), `44828e33` (13 canonical screenshots re-captured — the status bar now reads
`1600 × 1000 px`), `c6a8f84b` (darwin census baseline regenerated on the merged tree: `overlaps`
−6 at 1024 × 768 coarse, every other counter and menu height unchanged). The first landing-gate pass (at `c6a8f84b`) was red on two
default-suite cases and taught the round its last lesson: the sweep's rules could not see JSX
TEXT, so the Export dialog's queued-size list still rendered `{w} x {h}` while every string literal
was clean, and one AI Treatment pin carried the unspaced `1200x900`. Root closed it in `24338070`
(six JSX sites through `dimensionText`/`countNoun`; the two decimal means in the insights panel
backlogged with their reason) and `264a8d71` (rule 14's `} x {` arm, rule 16's JSX-expression arm
with `=`/`-` guards, their tests, the pin; mutation receipt names `ExportDialog.tsx:1159` and
`AiTreatmentWorkspace.tsx:4780`). Lane reports, reader logs, hook-sequence diffs and the bar's
byte-identity baselines: `/private/tmp/photo-ux7-evidence-20260915/shape1/`.

What ADR 0068 §4 produced, per lane:

- **S-A** — empirical reader set **52** files (45 text readers, 7 importers) against grep's two; three
  class-B/C rewrites, one of them (`NotificationCenter.test.tsx`) found only by a second probe on the
  files the seats module empties. Hook-call sequence: one `useState`, one `useRef`, two `useCallback`
  and four now-unused store selectors left CanvasView, nothing reordered. The bar's rendered subtree
  is byte-identical to a baseline captured from CanvasView's own JSX at the spec commit. Boot
  +0.33 kB on Node 26 (the bar's own subscriptions and 120 B of new CSS).
- **S-B** — reader set **30** (14 walkers, 5 locality scanners pinning nothing that moved, 11 runtime
  importers); zero rewrites; two `useState` and one `useEffect` left MenuBar; `MenuBar.memoDeps`
  unedited and green. Boot +0.11 kB.
- **S-C** — `src/lib/shell/copyFormat.ts` (`dimensionText`, `gridText`, `arrowText`, `countNoun`);
  five private dimension helpers and six private plural helpers now delegate; 141 files; UI-contract
  rules 14–16 with per-rule two-way backlogs (rule 15's is empty; 14's and 16's hold identifiers and
  the two search-alias lists that are never rendered); the recipe surface pin, the editor command
  catalog pin and the agent-kit artifacts regenerated by their own scripts.

Lane DEVIATIONs accepted as written in the lanes' reports:

> **DEVIATION (S-A, 2026-09-15):** the spec's G6 put the Jobs launcher at `AppShell.tsx:1329`; that
> line is the service-worker update banner. The launcher is `AUTOMATION_JOBS_LAUNCHER_POSITION` in
> `src/automationRuntime/AutomationWorkspaceHost.tsx:47`, pinned by value in the seats test rather
> than imported (the runtime → overlay import edge is a root decision). `CANVAS_PEEK_INSET_VARIABLE`
> moved into the seats module and is re-exported from CanvasView (the alternative was a TDZ cycle at
> boot). A scanner rewrite cannot be committed before the file it points at exists; the ordering
> requirement is met by the two-direction proof, not by commit boundary. The fine-pointer 2 px kiss
> between the strip and the bar at 1440 × 900 is deliberately unchanged and documented in the module.

> **DEVIATION (S-B, 2026-09-15):** no class-B/C reader needed repointing, so §4.3's pre-move step was
> empty. The agent-look feature boundary forbids MenuBar from naming that reader in its SECTION MAP,
> so the map says why the reader is unnamed. `--project=chromium-desktop` selects nothing for
> `responsive-canary.spec.ts` (narrow-only by config).

> **DEVIATION (S-C, 2026-09-15):** `dimensionText` takes `number | string` (the Image Scale summary
> renders `50% × 50%` from formatted strings); rule 16 drops the bare-digit arm (fourteen false
> positives on fixed sentences such as "up to 6 requests"); the two search-alias lists ride rule 16's
> backlog because they carry the exact `.toString() + ' effects'` form the rule must catch elsewhere;
> the backlog is per rule, not one shared map; the recipe-pin generator is the pin test's own
> `UPDATE_RECIPE_SURFACE_PIN=1` flag; residue-zero forced ~25 sites the census had missed (search
> aliases keep ASCII `3x3`/`5x5` on purpose — no keyboard types `×`).

Follow-ups carried: give the launcher its constant by import once a runtime → overlay edge is
accepted; rule 16 sees only the bare noun (`' nested layers'` needs an AST rule); `imagePyramid.ts`
imports `@/lib/shell/copyFormat` for one error string; the editor command pin regenerator writes
double quotes (run `eslint --fix` on it); `ai-treatment-run.test.ts` fails under a worktree beside the
repository (environment, green at the root gate).

## Outcome

Final executable source `264a8d71` on Node 24.20.0, on the frozen merged tree with every lane worktree retired.

| Step | Result |
| --- | --- |
| `npm run verify` | exit 0 |
| `npx vitest run --no-file-parallelism` | 18,819 passed, 32 skipped, 1,488 files |
| `npm run test:e2e` | 175 passed (2.9 min; pass 1 at c6a8f84b was 2 failed / 173 — see the integration record) |
| `npm run test:e2e:agent-run` | 253 passed (6.7 min) |
| `npm run ui:census` | PASS against the darwin baseline lowered at c6a8f84b (overlaps −6; no standing debt printed) |
| `vite-node scripts/check-bundle-budget.ts` | entry 206.66/340, boot 540.30/700, install-precached 1109.54/1126, Agent Run 629.71/642, non-Agent 346.27/351 kB gzip (UX8 gate: 206.29 / 539.87 / 1108.77 / 629.62 / 346.21) |
