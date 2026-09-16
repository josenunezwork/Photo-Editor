# UX8 — the tour becomes a gate, and the browser suites stop being probabilistic

**Status:** landed 2026-09-15 (integration record and outcome below).
**Date:** 2026-09-15. **Base:** `e5003063` (UI round 7 closed; final executable source `ead97249`).
**Why:** round 7's top items and both lane regressions were visible only in the orchestrator's
five-viewport headless census (`.codex/ux7-20260915-feel-finished.md` § Ground truth and § What
the gate found), and a quarter of that round's wall clock went to four gate passes, two of them
self-inflicted spec drift a lane could have seen in fifty seconds and one a pre-existing
probabilistic canvas settle. **Implementer:** Opus lanes, on the owner's session instruction.

## Read first

`AGENTS.md` (§Verification, §Session hygiene — npm scripts are additive-only, every new script
needs a `scripts/README.md` row, `docs/agents/README.md` indexes playbooks; §Guardrails — the
boot fence is defended hardest), `docs/agents/e2e-discipline.md`, `docs/agents/bundle-audit.md`,
and the lane brief at `/private/tmp/photo-ux7-evidence-20260915/ux8/lane-<ID>.md`.

## Ground truth (from round 7's record; cite by number)

- **U1** `scripts/`-less prototype: `/private/tmp/photo-ux7-evidence-20260915/before-shots.mjs`
  (≈300 lines, Playwright over the dev server) produced `before-report.json`: per context
  (1440×900, 1280×720, 1024×768 touch, 375×812 phone, 1280×560) and per surface (hub sections,
  Essentials editor, each panel, Pro editor, Ask, palette, nine dialogs, nine menus) the counts of
  tight inputs, truncated text, clipped controls, sub-24 px targets with the spacing exception,
  unnamed controls, title-only explanations, AA failures, live regions, floating rects and their
  overlaps, page errors, and a CDP accessibility-tree duplicate census. Its `tightInputs` probe
  still subtracts 14 px for a native spinner the round removed (`src/index.css`).
- **U2** The round's two regressions were caught only by re-running that census on the merged
  tree: the view bar's `justify-end` overflow at 375 (zoom field rect at x = −9) and the Edit
  menu growing 557 → 719 px (Preferences below the fold at 1280×720).
- **U3** `tests/e2e/theme-appearance.spec.ts` now settles on the quadrant it samples
  (`e34fb2b5`); before that its whole-canvas two-identical-frames loop matched only by luck
  (`==xxxxxxxxxx==` rhythms at the base commit as much as after the round).
  `tests/e2e/helpers.ts`'s `canvasArtifact` already hides toasts and crops the centre
  60 % × 50 %, but `openLayeredSample` returns before the editor chrome's lazy chunk resolves.
- **U4** The editor renders with no options bar, no tool rail, no tab strip, no dock and no
  status bar, and `#canvas-workspace` measures 52 × 38, until `EditorChrome` resolves —
  `src/ui/layout/AppShell.tsx` mounts those five surfaces behind `Suspense fallback={null}`
  (sites near `:864`, `:900`, `:906`, and the dock and status bar further down). Thirteen live
  lane worktrees under the repository widened that window enough to fail canvas-parity cases 6/6.
- **U5** Default-suite ports are the literals `[4179, 4181, 4182]` (plain) and `4187 + index`
  (hosted) in `playwright.config.ts`, and `playwright.agent.config.ts` uses `4193 + index`; the
  same literals live in `playwright.agent.servers.mjs`'s `serverKinds`. Two Playwright runs on one
  machine therefore fight over ports, which is why lanes may not run Playwright at all.
- **U6** CI (`.github/workflows/ci.yml`, job `build-and-test`, ubuntu, Node 24) runs
  `test:e2e` and `test:e2e:agent-run` at ~:191–:199 and uploads `.artifacts/playwright-report`
  and `.artifacts/test-results` at ~:266. Text metrics differ between macOS and Linux, so a
  census baseline is platform-specific.

## Lanes (strict file ownership; one writer per checkout)

### Lane U8-A — the UI census gate (L)

Owns: `scripts/ui-census.mjs` (new), `scripts/ui-census.baseline.darwin.json` (new, generated),
`scripts/README.md` (one row), `package.json` (two additive scripts), `.github/workflows/ci.yml`
(one step and the artifact path), `docs/agents/ui-census.md` (new playbook) and
`docs/agents/README.md` (its index row), `README.md` (one Useful-scripts row), `.gitignore`
(`/.artifacts/ui-census/`).

1. Port the prototype into `scripts/ui-census.mjs`: same contexts and surfaces, same probes, with
   the spinner term removed from `tightInputs`, pairwise overlap checks for every floating rect
   (Jobs launcher, notification bell, contextual strip, zoom HUD, and the crop/transform strips
   when present), a "view bar is one row and its first control is inside the workspace" check, a
   coarse-pointer floor check for dialog actions (44) and for the dialog-input and toggle families
   (report only), and `hOverflow`. It starts its own Vite dev server on a strict private port
   (4299) unless `--base-url` is given, and writes `report.json` and `shots/` under
   `.artifacts/ui-census/`.
2. Baseline and verdict: `scripts/ui-census.baseline.<platform>.json` holds, per context and
   surface, the regression counters (`tightInputs`, `truncated`, `clipped`, `unspaced`,
   `lowContrast`, `unnamed`, `titleOnly`, `errors`, `overlaps`, `hOverflow`) plus the menu
   `scrollHeight`s and the dialog `initialFocus` tags. The script prints a diff against the
   baseline and **fails** on any counter that rose, any overlap, any page error, or any dialog
   whose initial focus regressed to its close button; it passes on decreases and prints them so
   the baseline can be lowered. `--update` rewrites the platform's baseline. **A missing baseline
   for the running platform is not a failure**: print `::warning::` with the path to write and
   exit 0, so CI stays green until a Linux baseline is committed from its first artifact.
3. Wire it: `npm run ui:census` and `npm run ui:census:update` (additive), a CI step after the
   Agent Run canary and before the standalone build (`if: steps.browser-proof.outputs.run !=
   'false'`), `.artifacts/ui-census` added to the diagnostics upload. Do not touch any existing
   script or step.
4. Generate and commit the darwin baseline from the current tree; record the numbers in the
   playbook with the date and the commit.

### Lane U8-B — suite hardening and a lane-private port base (M)

Owns: `tests/e2e/helpers.ts`, `playwright.config.ts`, `playwright.agent.config.ts`,
`playwright.agent.servers.mjs`, `playwright.default.servers.mjs`, `docs/agents/e2e-discipline.md`.

1. `openLayeredSample` gates on the editor chrome before returning: after the layer/mask counts,
   wait for `[data-document-state="ready"]` to be visible (the Toolbar publishes it). Keep every
   existing wait; add none that sleeps.
2. Audit every settle-until-identical loop in `tests/e2e/` (the `identicalFrames` /
   `STABLE_CANVAS_SAMPLES` family) and make each compare only the region its assertions read,
   never the whole canvas; `canvasArtifact`'s centre crop already qualifies — say so in its
   comment and leave it. Report which files you changed and which needed nothing.
3. Port base: read `E2E_PORT_BASE` (an integer; default 4179) in both configs and both server
   modules so every literal becomes `base + offset` with the offsets the literals have today
   (plain 0/2/3, hosted 8/9/10, agent 14/15/16/17). Refuse a base that would collide with the
   docs (4180), live (4197), shipped (4294) or agentic (4295) ports. `--strictPort` stays. The
   npm scripts stay byte-identical.
4. Document the lane recipe in the playbook's table and text: `E2E_PORT_BASE=5300 npx
   playwright test tests/e2e/<file> --project=chromium-desktop` from a worktree, one file at a
   time, never the full suite; and the rule that the landing gate still runs the suites once on
   the frozen root.

### Lane U8-C — a real skeleton behind the editor chrome (M)

Owns: `src/ui/layout/AppShell.tsx` (single writer this round), `src/ui/layout/EditorChromeSkeleton.tsx`
(new) and its test, `src/ui/layout/AppShell.test.tsx`.

1. Replace `fallback={null}` at the five editor-chrome sites (tool options bar, tool rail,
   document tab strip, panel dock, status bar) with a static, `aria-hidden`, `aria-busy`
   skeleton that reserves exactly the space each surface takes when mounted (`--optionsbar-h`,
   `--toolbar-w`, the tab strip's height, `--panel-w` when panels are shown, `--statusbar-h`),
   using the existing tokens and `bg-panel` / `bg-panel-raised` blocks with no text. The goal is
   that `#canvas-workspace` has its final area on the first paint, so the mount window no longer
   changes geometry.
2. Leave `AutomationRoot`, the Agent workspace and every other Suspense site as they are. Keep
   the rest of `AppShell.tsx` byte-identical (it is a hot single-writer file under ADR 0068).
3. Guards: a contract test that each of the five chrome Suspense sites renders the skeleton (not
   `null`), and a jsdom test that the skeleton's classes reserve the token dimensions. Price the
   skeleton against the boot fence (`BOOT` is the one to defend; the AppShell chunk is boot) and
   report the `check-bundle-budget` line; stay under +0.4 kB boot.

## Coordination

- U8-A and U8-B both touch `docs/agents/README.md`? No: U8-A adds the census playbook row; U8-B
  edits only `e2e-discipline.md`. No file appears in two lanes.
- U8-C changes what the census and the suites see (chrome arrives with the same geometry
  earlier). Root re-runs the census after merging U8-C and lowers the darwin baseline if counts
  fell; U8-A's script must therefore be robust to a workspace that already has its area.
- Merge order: U8-B, U8-C, then U8-A (its baseline is generated last, on the tree it will gate).
- Lanes run `npm run verify:quick`, their scoped tests, `npm run docs:check` where they touch
  gated docs, and one `npm run build`; U8-B may run ONE Playwright file through its own port
  base to prove the recipe (report the base used); nobody runs a full suite.

## Verification

Root, on the merged frozen tree, Node 24.20.0: `npm run verify`, `npx vitest run
--no-file-parallelism`, `npm run test:e2e`, `npm run test:e2e:agent-run`, `npm run ui:census`
(must pass against the committed darwin baseline), `vite-node scripts/check-bundle-budget.ts`.
Evidence under `/private/tmp/photo-ux7-evidence-20260915/ux8/`.

## Integration record (root, 2026-09-15)

Three Opus lanes in manual worktrees from `e0e4cac8`; merged no-ff in the order C (`101c4095`), B
(`631ef7ef`), A (`3fb42ab9`) — C and B are disjoint, so C went first while B finished; A's darwin
baseline was generated on its own tree (`80b1eb9a`, no skeleton) and the gate below re-measured it
on the merged tree. Root commits: `3649f0a0` (U8-B's six cross-lane e2e edits, proved with
`E2E_PORT_BASE=5500` on the four default-suite files, 20 passed) and `7ea69117` (U8-A's cross-lane
items: `clean` owns `.artifacts/ui-census`, AGENTS.md indexes the playbook, CI runs the census with
`--shots key`). Lane reports and proofs: `/private/tmp/photo-ux7-evidence-20260915/ux8/`.

Lane DEVIATIONs accepted as written in the lanes' reports:

> **DEVIATION (U8-C, 2026-09-15):** the grid tracks always existed; a `null` fallback broke
> auto-placement (the canvas stage slid into the rail's column and `<main>` into the options-bar
> row — 52 × (40 − 2) = 52 × 38). The dock skeleton has NO width (the column is `panelWidth`px, a
> dragged value; `--panel-w` is only its default); each seat mirrors its own surface's background
> (`bg-panel-raised` / `bg-panel` / `bg-app`); `aria-busy` is absent on purpose.

> **DEVIATION (U8-B, 2026-09-15):** the collision guard tests the ten derived ports for exact
> membership, not the span (the default band 4179–4196 deliberately interleaves 4180); the shared
> module is `playwright.ports.mjs` + `playwright.ports.d.mts` (`allowJs: false`; `.mjs` resolves to
> `.d.mts` under Bundler resolution); the Agent Run proof used `cp-source-integrity` (the smallest
> spec that calls `openLayeredSample`).

> **DEVIATION (U8-A, 2026-09-15):** the tree has a standing overlap the round-7 prototype could not
> see (its selector matched the strip's collapsed toggle, not its expanded section): at 1024 × 768
> coarse the contextual strip and the view bar overlap by 13 px on six surfaces. Overlaps are
> therefore compared by PAIR NAME against the baseline, never as an absolute zero, and the standing
> pair prints as debt on every run. No transform strip exists to census; the plain server kind also
> sets `GIMPSHOP_AGENT_RUNS=1` (same build as `npm run dev`). U8-A's commits carry Opus's own
> `Co-Authored-By` line — accurate attribution over uniformity.

Root proofs: the first-paint geometry proof (`first-paint-proof.mjs`, EditorChrome chunk delayed
3 s): merged tree `1440x858, 1096x760`, skeleton seats seen, PASS; the spec commit as control
`1440x858, 52x38, 1096x760`, FAIL — the script detects the defect it guards.

## Outcome

Final executable source `7ea69117` on Node 24.20.0, on the frozen merged tree with every lane
worktree retired.

| Step | Result |
| --- | --- |
| `npm run verify` | exit 0 |
| `npx vitest run --no-file-parallelism` | 18,763 passed, 32 skipped, 1,484 files |
| `npm run test:e2e` | 175 passed (2.9 min) |
| `npm run test:e2e:agent-run` | 253 passed (6.5 min) |
| `npm run ui:census` | PASS against the committed darwin baseline (no counter moved; the standing pair bar×viewBar printed as debt) |
| `vite-node scripts/check-bundle-budget.ts` | entry 206.29/340, boot 539.87/700, install-precached 1108.77/1126, Agent Run 629.62/642, non-Agent 346.21/351 kB gzip (round-7 gate: 206.13 / 539.70 / 1108.59 / 629.62 / 346.21) |

What the census found on its first baseline, carried as follow-ups: the strip × view bar overlap at
1024 × 768 coarse (six surfaces); Ask makes the document scroll horizontally at 1024 px; four panel
tabs unreachable at 375 px (recorded as `click-failed`); `unspaced` 32–53 per context is the largest
standing number; a Linux baseline is not committed (CI warns and passes until the playbook's
bootstrap is followed).
