# UX9 — close what the census left open

**Status:** landed 2026-09-16 (integration record and outcome below).
**Date:** 2026-09-16. **Base:** `4c262612` (SHAPE1 closed at `bd4abf59`; two direct CI fixes on top).
**Why:** the SHAPE1 closeout listed nine things "still open, recorded in the baseline or the spec".
The owner asked for all nine to be addressed. Each is either a census counter the darwin baseline
records as a floor, a follow-up a SHAPE1 or round-7 lane measured and did not own, or a CI gap.
**Implementer:** Opus lanes in separate worktrees, cut from this commit; root (Fable) planned,
wrote the briefs, integrates, runs the one gate and lowers the baseline.

## Read first

`AGENTS.md` (§Session hygiene, §Verification, §Guardrails, §Copy conventions),
`docs/agents/ui-census.md`, `docs/agents/e2e-discipline.md` §1c (one Playwright file per lane),
`.codex/shape1-20260915-owned-seams-and-copy-sweep.md` § Outcome (the follow-ups this round
closes), and the lane brief at `/private/tmp/photo-ux9-evidence-20260916/lane-<ID>.md`.

## Ground truth (measured by root 2026-09-16 on `bd4abf59`; cite by number)

- **G1** `npm run ui:census` on the frozen tree: PASS, no differences from the darwin baseline
  (`/private/tmp/photo-ux9-evidence-20260916/census-base.log`, `report-base.json`).
- **G2** The `hOverflow` on `hub.ask` and `editor.ask` at `tablet1024touch` is the **status bar's
  tool-hint field**, not Ask: `src/ui/layout/StatusBar.tsx:262` gives it `min-w-[380px]
  max-w-[640px] flex-[3_1_0%]`, and with the Pro tour's last tool active the hint span measures
  l = 661, r = 1041 at a 1024 px viewport (instrumented census, `census-debug/report.json`).
  The hub's "Ask" surface is the editor with Ask open (the census returns to the hub after the
  editor and `askLeftHub` is true), which is why both surfaces carry the same number.
- **G3** The four `click-failed` panels at `phone375` are the **census's** miss, not the product's:
  at ≤ 699 px (`src/lib/shell/panelDock.ts:13`, `PANEL_DOCK_NARROW_MAX_WIDTH`) the dock's
  tablist exists only inside `NarrowPanelDockSheet` (`src/ui/layout/AppShell.tsx:1525-1733`),
  which is `pointer-events-none invisible` until the floating `Open Inspector drawer` button
  (`AppShell.tsx:1752-1786`, `data-narrow-panel-sheet-trigger="true"`) opens it. The census's
  loop at `scripts/ui-census.mjs:628-641` clicks `[role="tablist"] [role="tab"]` without opening
  the drawer, so each click times out. The drawer IS the intended phone layout.
- **G4** `unspaced` (32–53 per desktop context) is nine element classes, from
  `report-base.json` (`small[].spaced === false`, counted per surface; the Layers panel is probed
  three times per context, so its rows count thrice):
  1. Layer-row name buttons, **16 px tall** (`LayersPanel.tsx`; class starts `focus-ring min-w-0
     flex-1 truncate rounded px-1 text-left`) — 7 rows × 3 surfaces per context.
  2. `Collapse group` 20 × 20 (`LayersPanel.tsx`).
  3. The layer-row opacity dot, a focusable `span` 14 × 14 (`Opacity for layer …`,
     `LayersPanel.tsx`).
  4. `Show more tools` / `Show previous tools` 36 × 20 (`h-5 w-9`; tool rail).
  5. `Swap foreground and background colors` and `Reset foreground and background colors`
     20 × 20 (`h-5 w-5`; tool rail foot).
  6. `Set hue` strip 161 × 12 (`h-3`, `ColorPanel.tsx`).
  7. `Resize panel dock` handle 4 px wide and `Resize Pro dock groups` 5 px tall
     (`AppShell.tsx` / `PanelDock.tsx`) — splitters between two fields of targets; a 24 px box on
     their centre always touches a neighbour. **Left counted on purpose**: widening a splitter's
     box to 24 px would cover the controls it separates. Classes 1–6 are the round's population.
- **G5** No Linux baseline: `scripts/ui-census.baseline.linux.json` does not exist, and no CI
  artifact can supply one yet — every CI run since 2026-09-10 (all 60 fetched runs since
  2026-08-24 are `failure` or `cancelled`) stopped in `build-and-test › Audit dependencies`
  (`npm audit --audit-level=high`: browserslist and js-yaml high advisories) before the census
  step, and `hosted-database › Run hosted control-plane pgTAP suite` failed on
  `function like(text, unknown, unknown) does not exist` (pgTAP's matcher is `alike()`). Root
  fixed both directly (`c0334a86`, `4c262612`); the Linux baseline still needs one green CI run
  to produce `browser-canary-diagnostics/ui-census/report.json`.
- **G6** The Jobs launcher's seat is pinned by value: `AutomationWorkspaceHost.tsx:47` writes the
  two `calc()` bodies as literals and `canvasCornerSeats.test.ts` pins them against
  `AUTOMATION_JOBS_LAUNCHER_SEAT`. The layering lint already permits
  `src/automationRuntime → @/ui/…` (`src/lib/eslintLayering.lint.test.ts:98`), and
  `canvasCornerSeats.ts` is boot-resident through `CanvasView` — so an import adds an edge, not
  bytes, unless the bundle gate says otherwise.
- **G7** Rule 16 (`scripts/check-ui-contract.ts:394-430`) is a regex over a bare plural noun after
  a computed count; `' nested layers'` and `${n} reviewed steps` do not fire by its own admission.
- **G8** The fine-pointer strip/bar touch: `CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS` takes
  `sm:bottom-12` (3 rem) on a fine pointer; the view bar's top is `0.75 + VIEW_BAR_HEIGHT_REM.fine
  = 3.875 rem` from the same edge. `canvasCornerSeats.ts` documents a 2 px kiss at 1440×900 and
  leaves it. (The measured 2 px, not the 14 px the arithmetic suggests, is because the strip is
  `sm:absolute` in a different containing block; the lane measures before choosing the tier.)
- **G9** Export toggles: `src/ui/primitives/ToggleGroup.tsx:38` items are `h-7 min-w-7` with no
  coarse tier; `ExportDialog.tsx:858, 911, 982, 1016` use it. Ten other call sites include
  `ToolOptionsBar.tsx` (bar height is `--optionsbar-h` = 40 px, so a 44 px tier there breaks the
  bar; the bar's own touch floor is `h-10`, `ToolOptionsBar.tsx:2115`).
- **G10** Geometry pill: `ToolOptionsBar.tsx:2133-2142` is `max-w-[360px] truncate`; the text
  from `toolStatus.ts:1363-1387` puts the raw layer name in the middle, so a long name cuts the
  geometry off the tail.
- **G11** Preferences after Escape: `useDialogFocusRestore.ts:39-53` finds the opener by the
  menu's `aria-labelledby` or `[aria-expanded="true"][aria-haspopup]`, else the active element;
  the fallback at `:89-91` focuses `#canvas-workspace`. Preferences is lazy
  (`MenuBar.tsx:245`), so by the time the dialog mounts the menu is gone and no trigger is
  expanded.
- **G12** Ask: the composer `<textarea>` (`AskComposer.tsx:31-43`) has a `<label htmlFor>` that
  `ASK_SHORT_CHROME.hideLine` removes on short viewports and no `aria-label`; the census's
  `titleOnly` on both Ask surfaces is the Agent Look button whose only explanation is
  `AGENT_LOOK_TOOLTIP_COPY` (`src/ui/automation/agentRun/run/agentLookEntry.ts:48`) as a `title`.
- **G13** Pro selection HUD: `CanvasView.tsx:10613-10650`, `flex-wrap`, bottom inset
  `CANVAS_BOTTOM_STACKED_INSET_STYLE` = 3.5 rem (`:1259`) with no coarse tier; the coarse view
  bar's top is 4.125 rem, so the HUD's bottom sits 10 px inside it.
- **G14** Palette ranker: `commandPaletteCore.ts:75-99` `fuzzyMatch` accepts any subsequence;
  the gap penalty is capped at 3, so a query scattered across a long label still scores.

## Goal

Every counter the round touches falls in the darwin baseline (`unspaced` on the six classes,
`hOverflow` to 0 on both Ask surfaces, `unnamed`/`titleOnly` to 0 on Ask, the four `phone375`
panels probed), each round-7 limit named in the SHAPE1 outcome is closed or has a recorded
DEVIATION, and CI is on a path to a Linux baseline — or as close as the tree honestly allows;
report the number reached.

## Constraints

1. Coarse gets 44, fine keeps its density: every target fix is measured in BOTH pointer tiers
   (`hasTouch: true` makes `(pointer: coarse)` true at any width).
2. `ui:census:update` is root's, in the integration commit, only for counters that fell. Lanes
   read counters with `node scripts/ui-census.mjs --contexts <ctx> --shots none --port <lane
   port> --out <scratch dir>` and never write the baseline.
3. No `git add -A`; stage explicit paths. Retire nothing you did not create.
4. A control that grows must not move its neighbours out of a fixed-height row (`--optionsbar-h`
   40, status bar, tab strip). Measure `scrollHeight` of the row after.
5. Copy constants are read by both surfaces (rule 12 compares identifier sets), and every new
   sentence goes through the copy rules (`npm run verify:quick` runs them).
6. A lane may run ONE Playwright file with `E2E_PORT_BASE=<its base>`; nothing else in the
   browser suites.

## Lanes (all parallel, separate worktrees under `.claude/worktrees/ux9-<ID>`, branch `ux9/<ID>`)

| Lane | Owns | Closes |
| --- | --- | --- |
| A | `src/ui/layout/StatusBar.tsx` (+test), `src/ui/canvas/CanvasView.tsx` HUD block only, `src/ui/canvas/overlay/canvasCornerSeats.ts` (+test), `ContextualActionBar.tsx` | G2, G8, G13 |
| B | `src/ui/panels/LayersPanel.tsx` (+tests), tool rail files (`Toolbar.tsx`, `toolbarCopy.ts` if needed), `src/ui/panels/ColorPanel.tsx` (+test) | G4 classes 1–6 |
| C | `src/ui/primitives/ToggleGroup.tsx` (+test), `ExportDialog.tsx` toggle call sites, `src/lib/shell/toolStatus.ts` (+test), `ToolOptionsBar.tsx` pill only | G9, G10 |
| D | `AskComposer.tsx`, `askCopy.ts`, `agentLookEntry.ts` and the Agent Look button's render site (+tests) | G12 |
| E | `src/ui/primitives/useDialogFocusRestore.ts` (+`Dialog.focusRestore.test.tsx`), `MenuBar.tsx` only where the opener is recorded | G11 |
| F | `src/lib/command/commandPaletteCore.ts`, `commandPalette.ts` (+tests), `hubSearch.ts` if it must follow | G14 |
| G | `scripts/ui-census.mjs`, `docs/agents/ui-census.md`, `scripts/README.md` row if a flag is added | G3, G5 (a `--from-report` reducer so the CI artifact becomes the Linux baseline offline) |
| H | `src/automationRuntime/AutomationWorkspaceHost.tsx`, `canvasCornerSeats.test.ts` pins for the launcher only; `scripts/check-ui-contract.ts` (+test) rule 16 | G6, G7 — **merges last**, its rule runs on the merged tree |

Lane A and lane H both touch `canvasCornerSeats.test.ts`: A owns the file; H adds ONE `it` block
for the launcher import and states it in its report so root merges by hand.

## Verification (root, merged frozen tree, Node 24.20.0)

`npm run verify`; `npx vitest run --no-file-parallelism`; `npm run test:e2e`;
`npm run test:e2e:agent-run`; `npm run ui:census` (then `ui:census:update` in the integration
commit for the counters that fell, staged with nothing else but this spec's record); bundle
numbers from `verify`'s build against SHAPE1's 206.66 / 540.30 / 1109.54 / 629.71 / 346.27.

## Integration record (root, 2026-09-16)

All eight lanes reported and merged in the order F, D, A, G, C, C (extension), E, B, H, with H last
as the spec required; `git merge-base --is-ancestor` held for every branch. The eight worktrees were
retired before the gate. Root commits between the merges and the gate:

- `d1524a4a` lowered rule 16's AST backlog for `LayersPanel.tsx` to zero (lane B had cleared both
  sites on root's mid-round instruction; the ratchet fires in both directions).
- `a0b901eb` added section 10 to `check-ui-contract.ts`'s SECTION MAP — gate pass 1 went red on the
  section-map check because lane H added a banner without a map entry.
- `e35caaeb` restored the verbs lane H's `countNoun` rewrite dropped in the MCP instructions
  ("4 automation methods reachable" → "are reachable"; agreement at one and at many) and
  regenerated the five automation artifacts that carry that copy — gate pass 2 went red on
  `automation:artifacts:check`.
- `aadecae8` repinned two `ai-treatment.home-library.spec.ts` regexes to the singular
  "1 browser download request initiated" that the sweep made correct — gate pass 3's default
  Playwright suite failed those two cases (both at their 60 s predicate timeout).

Lane deviations root accepted (each recorded verbatim in the lane's report under
`/private/tmp/photo-ux9-evidence-20260916/`):

- **A:** G2 had one cause of two — the dominant `hOverflow` was every readout's `sr-only` sentence
  escaping its `truncate` ancestor (1135 px on its own); G8's containing-block parenthetical was
  false (the 2 px is exactly 3.125 − 3 rem); the HUD pin in
  `transientDocumentPreviewWiring.contract.test.ts` was renamed to the class constant.
- **B:** the opacity dot is the shared `Slider` thumb, not a LayersPanel element; a 24 px thumb box
  needed `pointer-events-none` on the dot and a width-compensating translate, proved by the
  levels-slider e2e file; classes 2 and 4 take 24 px on coarse (a 44 px chevron would cost a
  quarter of every row's name width); neither `countNoun` site can render 1 today.
- **C:** the brief's ownership contradicted its item; root extended lane C to the four dialog
  sites (six groups) after the report; nine other call sites exist, not six;
  `AgentOperationPolicyEditor` is pinned by a real-render test, not a browser measurement.
- **D:** the census's `unnamed` probe exempted `label[for]` for `INPUT` only (fixed by lane G on
  root's instruction); the Agent Look sentence became visible text because the Tooltip primitive is
  portalled and transient.
- **E:** open-intent recording was necessary, not sufficient — the StrictMode double mount was
  clearing the restore ref (fixed), `openerFor` could answer `<body>` (fixed), and the slot's TTL
  is 15 s because a cold `menuBarDialogs` import measured 4.2 s.
- **F:** one connector-word exemption in `bestKeywordMatch` so `'scale layer to selection bounds'`
  still finds Fit Layer to Selection.
- **G:** scoping the panel loops to the dock dropped `panel.layered-sample-project` and
  `proPanel.layered-sample-project` — they were the DOCUMENT TAB STRIP, never panels; the Pro dock
  has no tablist and has never been censused; the comparator now warns on a baseline surface a run
  did not produce.
- **H:** three guards the arm needed (clause-end punctuation, hyphen-keeping split, `=== 1`
  branches), without which 18 of 52 sites were correct ternaries; the seats module exports whole
  class strings because Tailwind cannot see an interpolated arbitrary value.

## Verification evidence (root, Node 24.20.0, frozen tree `aadecae8`; `src/` byte-identical from `e35caaeb`)

- `npm run verify`: 0 (pass 3, at `e35caaeb`).
- Serial Vitest: 18,892 passed / 32 skipped / 1,489 files (pass 3).
- Default Playwright: 175 passed (pass 3b). Agent Run Playwright: 253 passed (pass 3b).
- `npm run ui:census`: PASS with Improvements on every context; baseline lowered in the closeout
  commit (`ui:census:update`).
- Bundle: entry 206.48 / boot 539.88 / install 1108.66 / Agent 629.01 / non-Agent 346.13 kB gzip
  (SHAPE1: 206.66 / 540.30 / 1109.54 / 629.71 / 346.27); shape guard, WASM allowlist and precache
  clean.
- Logs: `gate1-red.log`, `gate2-red.log`, `gate3-red-e2e.log`, `gate3b-green.log`,
  `census-update.log` in the evidence directory.

## Outcome

| Item (owner's list) | Result |
| --- | --- |
| Ask scrolls horizontally at 1024 | Closed — status bar hint field; `hOverflow` 1→0 on both Ask surfaces (lane A). |
| Four panel tabs unreachable at 375 | Decided: the Inspector drawer IS the phone layout; the census now opens it and probes all four (lane G). |
| Sub-24 px targets without spacing | Six classes closed; `unspaced` fell to 0–2 per surface (the dock splitters remain, on purpose) (lane B). |
| No Linux census baseline | CI's blocking steps fixed (`c0334a86`, `4c262612`); `--from-report` reduces the CI artifact offline (lane G). Needs one green CI run after a push. |
| Jobs launcher seat pinned by value | Decided and done: imported as whole class strings; boot −0.42 kB vs SHAPE1 (lane H). |
| Rule 16 sees only the bare noun | AST arm with its own backlog; 29 sites fixed, 4 backlogged with reasons (lane H). |
| 2 px strip/bar touch on fine pointers | `sm:bottom-14`; 6 px air, seats test compares the tiers (lane A). |
| Round 7's remaining limits | Export toggles 44 px on touch (+ four more dialogs); geometry pill keeps its tail; Preferences returns focus to Edit; Ask composer named and Agent Look explained visibly; Pro HUD one row with its own seat; palette ranker no longer lists scattered hits (lanes C, E, D, A, F). |

**Recorded, not done:** the panel `ToggleGroup` sites (`ScopesPanel`, `ToneWidgets`,
`PropertiesPanel`) and the options bar's own 28 px toggles on touch; the Pro dock has no panel
census; `attempts`/`checks` are not in `COUNTED_NOUNS`; `clipped` toolbox buttons at 720 px height;
the three `lowContrast` canvas readouts (`X`, `Y`, `°` at 4.27); the `sr-only`-escapes-its-clipper
pattern outside `StatusBar.tsx`; the Linux baseline itself, which needs a push.
