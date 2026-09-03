# NAV4 — Navigation round 4: read order, gates, the typecheck blind spot, section maps, the last flat piles (2026-09-02)

READ FIRST: `AGENTS.md`, `CLAUDE.md`, `PLAN.md` (the three *Navigation round* entries at the bottom),
`.codex/nav3-navigation-round-3.md` (the shape this round continues), `docs/agents/spec-authoring.md`,
`docs/agents/moving-files.md`, `docs/adr/0068-*` (deliberate largeness), and the lane brief you were
handed. This spec is a hypothesis about the tree; the tree wins. Deviations go in your final message,
not in this file.

## Why this round exists (measured 2026-09-02 18:00, main `546fc2f2`)

Navigation rounds 1–3 finished the structure: the tree, six indexes, the glossary, the architecture
map, and the import style are all gated, and every gate is green today (`docs:check`: 121 files,
88 directories, 348 index entries, 36 glossary paths; `lint:imports` clean). What remains is
confusion about *which* of many things to read, run, or open, two flat piles, one wrong belief
about the typecheck, and grep noise:

1. **Read order.** `CLAUDE.md § Read first` names 13 documents (≈10,000 lines) before any work;
   `README.md § Contributing` names 9; the same documents are indexed in five places
   (`README § Documentation`, `CLAUDE.md`, `docs/README.md`, `AGENTS.md § Agent playbooks`,
   `docs/agents/README.md`). Nothing says which three to read before *any* change and which to
   read only when touching a subsystem.
2. **Gates.** 81 npm aliases. `CLAUDE.md § Verify` names 5 commands, CI runs 12, the nav3 sweep
   ran 7. 30 aliases are not named anywhere in `scripts/README.md` (`dev`, `build`, `test:fast`,
   `docs:screenshots`, `hosted:build`, `agentic:build`, every `:win` and `:live` sibling …). There
   is no single alias that runs every static gate.
3. **The typecheck blind spot.** `tsconfig.json` includes only `src` and `vite.config.ts`; ESLint is
   deliberately not type-aware. `tsc --listFilesOnly` sees 1,951 files under `src/`, **10 of 55**
   modules under `scripts/` (only those imported from src or vite.config), and **0 of 42** files
   under `tests/`. A probe config that includes `scripts`, `tests`, and the Playwright/Vitest
   configs reports **481 errors**: 198 are `Cannot find module '/src/…'` (browser-URL dynamic
   imports inside `page.evaluate`, fixed by a `paths` entry), 26 are `Object.hasOwn` under
   `lib: ES2020`, 11 are File System Access ambient types that live in `src/types/` (excluded by
   the probe), and **247 are real**: 88 under `scripts/`, 154 under `tests/e2e/`, 5 in
   `src/lib/platform/fsAccess.ts` that the ambient shim resolves. So "typecheck green" proves
   nothing about scripts or e2e specs.
4. **Section maps.** ADR 0068 settled that largeness is deliberate; nav3 added `SECTION MAP`
   blocks to 7 files. 30 non-test files exceed 1,500 lines. 22 of the rest are code (one is a
   `.golden.ts` data file) and have no map: `FullProjectRequestWorkspace.tsx` (4,283),
   `scripts/local-ai-companion-plugin.ts` (3,093), `Compositor.ts` (3,069), `useDocumentIO.ts`
   (3,034), `AutomationPanel.tsx` (2,838), `ReviewedProcedureWorkspace.tsx` (2,718),
   `photoshop.ts` (2,625), `LocalRegionCleanupWorkspace.tsx` (2,553), `LayersPanel.tsx` (2,490),
   `ReviewedProcedureWorkspaceV3.tsx` (2,367), `AutomationJobsDialog.tsx` (2,356),
   `ToolOptionsBar.tsx` (2,046), `ProjectDetail.tsx` (1,896), `automation/project/jobs/database.ts`
   (1,803), `agentExecutionPolicy.ts` (1,761), `engine/ops/executor.ts` (1,741), `libraryDb.ts`
   (1,701), `ColorPanel.tsx` (1,677), `referenceImages/database.ts` (1,648), `AppShell.tsx`
   (1,611), `scripts/check-bundle-budget.ts` (1,590), `agentProcedureV3.ts` (1,587). Nothing
   gates the maps, so they can rot.
5. **Agent Run UI split.** `src/ui/automation/agentRun/` (20 modules: the workspace, panels,
   dialogs, the trust dial) and `src/ui/automation/runWorkspace/` (172 files: 24 root modules +
   `run/` 80, `plan/` 12, `hooks/` 8, `provider/` 7, `proposal/` 7, `repair/` 6, `reviewed/` 4,
   `ghost/` 2) are the same product lane with a one-line tree comment each. Both prefixes already
   route to the `agent-run` chunk. 40 files outside `runWorkspace/` name it (10 source importers,
   5 e2e specs, ARCHITECTURE, GLOSSARY, three ADRs, and 35 mentions in the a11y audit).
6. **`src/ui/canvas/` root** is the last flat pile: 30 non-test modules beside `hooks/` (15),
   `pixelOps/` (10), `segmentation-lazy/` (5), `geometry/` (3), `overlay/` (2). They cluster as
   overlays and hosts (`AnnotationOverlay`, `ContextualActionBar`, `InlineTextEditor`,
   `NotificationCenter` + `notificationCenterMount`, `PerfHud`, `PixelProvenanceInspector` +
   `pixelProvenancePlacement`, `quickMaskOverlay`), Creative Studio artifacts (four
   `creativeStudioCanvas*` modules, all exact chunk pins), snapshots (`boundedCompositeSnapshot`,
   `snapshotEncode`, `snapshotLayerHydration`, `recentCaptureTokens`, `exportRegions`), pixel-op
   transactions (`wholeLayerPixelOpTransaction`, `boundedRegionPixelOpTransaction`,
   `spatialContentAwareFill`, `spatialOpaqueCover`, `spatialRegionalGaussianBlur`,
   `localSegmentationRemoveBackground`), agent perception (`agentImageInspectionSample`,
   `agentSelectionCoverageCompute`, both prefix chunk pins), and the canvas entry set
   (`CanvasView`, `CanvasActionsContext` (84 external importers), `optionalSurfaceLoader`,
   `transientDocumentLifecycle`). Only `CanvasActionsContext`, `ContextualActionBar`, and four
   singletons are imported from outside `src/ui/canvas/`.
7. **Agent-root residency.** `src/lib/automation/agent/` still has 52 root entries. The list of the
   23 modules that stay and the pin holding each exists only in the PLAN nav3 entry; the tree
   comment says "path-held wire modules". `AGENTS.md` already carries a "Loose files in `src/lib`,
   on purpose" paragraph — the agent root has none.
8. **Directory homonyms.** The glossary disambiguates shell, workspace, hub/library/projects, and
   history, but not `project` ×4 (`lib/project` codecs, `lib/automation/project` planning + jobs,
   `lib/automation/agent/project` fan-out, `ui/projects` UI), `recipe` ×2, `layer` ×2, `automation`
   ×3 layers (`lib/automation`, `ui/automation`, `automationRuntime`), `hooks` ×3, `guards.ts` ×2,
   `database.ts` ×3, `types.ts` ×7.
9. **Search noise and generated files.** `.codex/` is 62,398 lines and `docs/plan/` 11,127, so any
   grep lands in specs and archives first. No `.vscode/settings.json`, no `.gitattributes`. Two JSON
   pins in `src/` (20,960 and 6,588 lines) and a 2,437-line `.golden.ts` show as source on GitHub.
   `gimpshop-automation-tools.json` exists in `docs/generated/` and
   `automation-agent-kit/manifest/`, identical except `generatedAt` (2026-08-17 vs 2026-08-26);
   `automation:artifacts:check` passes anyway.
10. **Line numbers in the live plan.** The UX sweep entry sits in `PLAN.md`'s live region and cites
    `PLAN.md:7621` and `:9475` (the file is 822 lines) plus 15 `file.ts:NNN` sites from 2026-08-24
    into files that have since moved. The Open-work bullet already says to draw from the IMP62
    re-screen instead.
11. **Import style outside `src/`.** `scripts/` uses `../src` 195 times and `@/` 6 times;
    `tests/e2e` uses relative paths only; `src/` is 100 % `@/`. The `../` ban is scoped to `src/`.

## Goal

Every item above closed, or reported with evidence why not. No file is split for size (ADR 0068).
No test suite is added to any gate alias (owner's compute rule). Bundle budgets and raw chunk sizes
are unchanged by the moves unless a lane explains the delta.

## Names fixed by this spec (so lanes can cross-reference before they exist)

- `npm run verify` — every static gate and the build, no test suite:
  `typecheck`, `typecheck:scripts`, `lint`, `lint:imports`, `docs:check`, `ui:contract:check`,
  `agent:parity:check`, `automation:check`, `automation:artifacts:check`, `hosted:check`, `build`.
  All measured offline; each non-build step runs in < 3 s.
- `npm run typecheck:scripts` — `tsc -p tsconfig.scripts.json` over `scripts/`, `tests/`, the
  Playwright and Vitest configs, and the `src/types/` + `src/vite-env.d.ts` ambient shims.
- `npm run docs:check:section-maps` — `scripts/check-section-maps.ts`, also run inside `docs:check`.
- `docs/plan/11-ux-agent-sweep-menu.md` — the archived sweep entry.
- `src/ui/automation/agentRun/workspace/` — where `runWorkspace/`'s 24 root modules land;
  `runWorkspace/<sub>/` → `agentRun/<sub>/` for the eight subdirectories.

## Lanes (wave 1, five concurrent worktrees, file-disjoint)

| Lane | Branch | Owns | Delivers |
|---|---|---|---|
| A | `nav4-A-read-order` | `CLAUDE.md`; `README.md` (§ Contributing? Start here, § Documentation, § Project structure, § Useful scripts, § Testing & quality only); `PLAN.md` (§ Status legend and file rules: one new rule; § Open work: the sweep bullet; the sweep entry body removed; the archive-index row); `docs/plan/11-ux-agent-sweep-menu.md` (new) | A two-tier read order (three documents before any change; everything else routed by task), README's documentation list reduced to a pointer, `verify` named as the gate, the sweep entry archived verbatim, and the "no `file:line` in live entries" rule |
| B | `nav4-B-gates` | `package.json` (new aliases only), `tsconfig.scripts.json` (new), `.github/workflows/ci.yml`, `scripts/README.md`, `scripts/check-docs-indexes.ts` (+test), `scripts/check-docs.ts` (wiring lines only), `.gitattributes` (new), `.vscode/settings.json` (new), type fixes in `scripts/**` (no behaviour change) | `verify`, `typecheck:scripts` green for `scripts/**`, an alias-index gate (every `package.json` alias must be named in `scripts/README.md`), the 30 unindexed aliases indexed, generated files marked `linguist-generated`, editor search excludes, CI step |
| B2 | `nav4-B2-e2e-types` | `tests/**` (type fixes only; no behaviour change; SHA-pinned files untouched), one new ambient file under `tests/e2e/` if needed | `typecheck:scripts` green for `tests/**` |
| D | `nav4-D-maps` | The 22 files in item 4 (comments only); `scripts/check-section-maps.ts` (+test) | Section maps and `// ── N.` banners in all 22; a gate that fails when a file over the threshold has no map or its map and banners disagree; the 7 existing maps verified against the gate |
| G | `nav4-G-residency` | `AGENTS.md` (§ Directory layout: one new paragraph after "Loose files in `src/lib`, on purpose"; nothing else); `docs/GLOSSARY.md` (one new section) | The agent-root residency paragraph (23 modules, the pin holding each) and the directory-homonym table, gated by the existing glossary path check |

Orchestrator-owned (no wave-1 lane edits these): `.codex/README.md`, this spec, the `PLAN.md`
nav4 entry (appended at the end), `docs/ARCHITECTURE.md`, `vite.config.ts`, everything under
`src/` other than the 22 files lane D annotates. Lanes hand back rows, aliases, and paragraphs in
their final message.

## Wave 2 (after wave 1 lands, serial, each from the merged `main`)

| Lane | Branch | Owns | Delivers |
|---|---|---|---|
| F | `nav4-F-canvas` | `src/ui/canvas/**` root modules and their tests; `vite.config.ts` (pins only); import-specifier lines anywhere; path literals in reader tests; the `ui/canvas/` block of the `AGENTS.md` tree; `docs/ARCHITECTURE.md` path mentions | The canvas root clustered (`overlay/` grown, new `creativeStudio/`, `snapshot/`, `agent/`; pixel-op transactions into `pixelOps/`; the entry set stays at the root and the tree comment says so); pins rewritten; raw chunk sizes identical |
| E | `nav4-E-agent-run-fold` | `src/ui/automation/runWorkspace/**` → `src/ui/automation/agentRun/**`; `vite.config.ts` (pins only); specifiers anywhere; reader literals; the `ui/automation/` block of the `AGENTS.md` tree plus a residency paragraph; path mentions in `docs/ARCHITECTURE.md`, `docs/GLOSSARY.md`, `docs/agents/agent-ux-a11y-audit.md`, and the `AgentRunWorkspace.tsx` section map | One Agent Run directory with a written residency rule (root = surfaces mounted from outside the lane; `workspace/` = pieces extracted from `AgentRunWorkspace`; the other subdirectories by run-loop topic); the `runWorkspace/` prefix pin retired; raw chunk sizes identical |
| K | `nav4-K-outside-src` | `scripts/codemod-parent-imports.ts` (+test); `eslint.config.js` (extend the `../` ban); import lines in `scripts/**` and `tests/**`; `scripts/write-automation-agent-kit.ts`, `scripts/check-automation-artifacts.ts` (+tests); `docs/generated/**` and `automation-agent-kit/**` (regenerated, never hand-edited) | One import style repo-wide; `lint:imports` covering `scripts/` and `tests/`; one canonical `gimpshop-automation-tools.json` with the other a checked verbatim copy |

## Constraints (numbered; each is something an implementer could break without noticing)

1. **ADR 0068 wins.** No big file is split, no line-count target exists. Section maps are comments.
2. **Additive-only npm scripts** (AGENTS § Session hygiene). New aliases only. `verify` chains
   existing aliases with `&&`; it never wraps or re-plumbs one.
3. **No test suite inside `verify`** — the owner's compute rule. Vitest and Playwright are run by
   the orchestrator, once, serially.
4. **`tsconfig.scripts.json` is strict.** It extends `tsconfig.json`; it may widen `lib` and add
   `paths`; it may not set `strict: false`, `noImplicitAny: false`, or `skipLibCheck` beyond what
   the root already sets. Type fixes are real types: DOM narrowing casts (`el as HTMLImageElement`)
   and parameter annotations are fine; `as any`, `// @ts-ignore`, and `// @ts-expect-error` used
   to silence a real error are not. A `// @ts-expect-error` is acceptable only where the test
   deliberately passes a wrong shape and says so on the line.
5. **Never weaken a fail-closed test.** If a guard blocks a change, the change is wrong or waits.
6. **Pinned bytes stay.** Files in `HISTORICAL_LIVE_EVALUATOR_SOURCE_SHA256` never change; files
   in `CURRENT_LIVE_EVALUATOR_SOURCE_SHA256` change only with the table updated in the same commit
   and a stated reason. If a historically pinned file has a type error, exclude it in
   `tsconfig.scripts.json` with a comment naming the pin — do not edit it. Chunk-pinned files move
   only with the pin rewritten and `npm run build` green.
7. **Source-text readers.** Before moving or editing a file, run `npm run docs:source-pins -- <path>`
   and grep its basename across `src/`, `scripts/`, `tests/`; run every reader after. The reader
   set is always larger than grep suggests (ADR 0068 §1.3).
8. **`docs:check` gates** the AGENTS tree, six indexes, glossary paths, the architecture map, and
   the source-pin inventory. Every move updates the tree row; every new doc gets its index row.
9. **One writer per worktree; targeted tests only.** No Playwright, no full Vitest, no dev server in
   a lane. `npm run build` once at the end for lanes that touch pins or move files.
10. **Commit as you go**, explicit paths, `git mv` for moves, never `git add -A`.
11. **Wave-2 lanes rewrite import specifiers; they run serially** so no two lanes touch the same
    import block (the nav3 trap). A wave-2 lane starts from the merged `main` after its
    predecessor lands.
12. **Any test that serves a module graph through its own `createServer({ configFile: false })`**
    must mirror `resolve.alias['@']` (the nav3 trap); grep for `configFile: false` before any
    repo-wide import rewrite.

## Status note (2026-09-03, at landing)

Landed in full: all eight lanes produced work (`produced_work=yes`), merged into `nav4-int` with zero
conflicts, and `main` was fast-forwarded after each gate sweep. Deviations the lanes recorded against
this spec, all accepted: the probe counts in item 3 were wrong (the exact config exposed 90 `scripts/`
and 299 `tests/` diagnostics, not 481/247, because the `/src/*.ts` browser-URL imports also need
`allowImportingTsExtensions`); eight SHA-pinned or pin-importing files are excluded from
`tsconfig.scripts.json` because TypeScript follows imports past `exclude`; the residency rule in lane E
was rewritten from the import graph (`AppShell` mounts `workspace/AgentWorkspaceShell` directly);
lane K kept 20 `../src` imports on purpose (the three modules `vite.config.ts` loads before the alias
exists, and the SHA-pinned evaluators). Two orchestrator findings: `docs:source-pins` does not
inventory the ENTRY/BOOT prefix lists in `scripts/check-bundle-budget.ts`, and
`procedureSkillCompanion.ts` emits `strict: true` against the protocol's declared `false`. Both are
recorded in the PLAN entry as follow-ups. The `chromium-desktop` run's two failures were attributed
at the base commit before anything was blamed; one was a pre-existing spec race, fixed.

## Acceptance (orchestrator)

`npm run verify` green end to end on the merged tree · mutation audit of the three new gates
(alias index: remove one alias name from `scripts/README.md` → `docs:check` red; section maps:
strip one map → `docs:check` red; `typecheck:scripts`: introduce one type error in a script →
red), restore → sha-identical · full Vitest once, serial · `chromium-desktop` Playwright once
after wave 2 (e2e path literals change in K) · `git branch --no-merged main` empty at the end ·
PLAN entry appended.
