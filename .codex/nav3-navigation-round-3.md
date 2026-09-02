# NAV3 — Navigation round 3: names, pins, section maps, the last two flat piles (2026-09-02)

READ FIRST: `AGENTS.md`, `CLAUDE.md`, `PLAN.md` (the two *Navigation round* entries at the bottom),
`docs/agents/spec-authoring.md`, `docs/adr/0068-deliberate-largeness.md` (or the ADR 0068 file
whatever its slug), and the lane brief you were handed. This spec is a hypothesis about the tree;
the tree wins. Deviations go in your final message, not in this file.

## Why this lane exists (measured, 2026-09-02 15:30, main `eb4e9226`)

After navigation rounds 1 and 2 the documentation layer routes well (gated tree, four gated
indexes, gated glossary, docs/README router). The source layer stopped one level short, and the
biggest remaining confusion is in *names*, not structure:

- `src/ui/automation/` — 154 entries at its root (69 production modules + 85 tests) beside four
  subdirectories. They cluster by product lane: Agent Run (`Agent*`, `agent*`), Project Mission
  (`ProjectMission*`, seven `projectIntent*` models, `projectTargetCriteria*`), AI Treatment
  (`AiTreatment*`, `aiTreatment*`), Reviewed Procedure, Local Region/Segmentation, jobs.
- `src/lib/automation/agent/` — 121 root entries (58 production singletons + tests) beside the 13
  feature directories lane nav2-A created with a "≥ 3 modules" rule.
- Directory names collide across layers: **shell** (`src/lib/shell/` editor-shell state,
  `ui/layout/AppShell.tsx` app frame, `runWorkspace/AgentWorkspaceShell.tsx` agent panel);
  **workspace** (`src/lib/workspace/` = panel-dock reset/summary and `state/slices/workspaceSlice`,
  versus nine `src/ui/automation/*Workspace.tsx` automation screens and `runWorkspace/`);
  **hub / library / projects** (three nouns for the Project Hub across `lib/library`,
  `state/libraryStore`, `ui/hub`, `ui/projects`); **history** (`state/history.ts` command timeline
  versus `lib/history/` bookmarks/summaries/visuals). The glossary covers automation terms only.
- `src/lib/generatedReferences/` is hand-written source (device-local persistence for generated
  reference images, 9 files, 4 importers) but reads as a build artifact next to `docs/generated/`
  and the "regenerate, never hand-edit" rule.
- 13 algorithm modules stay loose in `src/lib` beside `pixelOps/` (eager-graph reason recorded
  only in the PLAN nav2 entry, not in the gated AGENTS tree). `mathUtils`, `rect`, `dimensions`,
  `guards`, `wholeLayerFilterParams` and friends are loose too, with no stated reason.
- `docs/ARCHITECTURE.md` (1,256 lines) mentions `lib/pixelOps` 0×, `lib/platform` 1×,
  `automation/agent/run` 0×, `runWorkspace` 1×, `automationRuntime` 3×. The tree is gated; the
  narrative is not.
- Moving a file is the hidden hazard: ADR 0068 §1.3 documents dozens of tests that read source as
  text (87 test files call `readFileSync`/`readFile`), `vite.config.ts` carries 77 exact/prefix
  chunk pins, `scripts/check-docs.ts` SHA-pins evaluator sources, and three `scripts/check-*-
  boundary.ts` scripts name source paths. Nav round 2 broke two guards this way. No inventory
  exists.
- Test naming: 60+ distinct co-located infixes (`.behavior`, `.policy`, `.membership`,
  `.contract`, `.parity`, `.browser`, `.lint`, …), none defined. `tests/e2e/` mixes Playwright
  specs (suffixes `.editor-canary`, `.home-library`, `.browser`, `.parity.browser`,
  `.shipped.browser`, `.agentic.browser`, `.live-gemini`, all undefined) with two Vitest files and
  helpers.
- Two orphan docs (`docs/agents/agent-ux-a11y-audit.md`, `docs/benchmarks/agent-task-success/
  schema.md`) are linked from no index; `docs/agents/` has no README and is not gated. 24 `.codex`
  specs have no H1, so their index rows read "(no H1)" — all ten M-series rows among them.
- Imports split 3,687 `@/` vs 3,593 relative; grepping a module by path misses half its importers.

## Goal

Every item above closed, or reported with evidence why not. Line counts, chunk budgets, and test
counts are not goals; nothing in ADR 0068 is re-litigated (no file is split for size).

## Lanes (wave 1, seven concurrent worktrees, file-disjoint)

| Lane | Branch | Owns | Delivers |
|---|---|---|---|
| A | `nav3-A-pins` | `scripts/list-source-pins.ts` (+test), `scripts/check-docs.ts` (pin-existence assertion only), `docs/agents/moving-files.md`, `docs/agents/spec-authoring.md` (one link) | The source-pin inventory (chunk pins, SHA pins, boundary-script paths, source-text reader tests → path ↦ who depends on it), a `docs:check` step that fails when a pinned path no longer exists, and the "before you move a file" checklist |
| B | `nav3-B-names` | `src/lib/generatedReferences/**` → `src/lib/referenceImages/**`, `src/lib/workspace/**` → `src/lib/shell/`, the import lines in their 6 importers, `AGENTS.md` (lib rows of the tree + one new paragraph), `docs/GLOSSARY.md` | The two renames, the "loose in `src/lib` on purpose" paragraph, and a glossary section for shell / workspace / hub-library-projects / history / runtime |
| C | `nav3-C-tests` | `AGENTS.md § Conventions`, `docs/agents/e2e-discipline.md`, `vitest.config.ts` include list, `tests/e2e/*.test.ts` (only if unpinned) | The test-infix vocabulary (which infixes are conventions with a runtime meaning, which are free-form), the e2e suffix table, and the Vitest files out of `tests/e2e/` where SHA pins allow |
| D | `nav3-D-maps` | `CanvasView.tsx`, `editorStore.ts`, `useCanvasInteraction.ts`, `MenuBar.tsx`, `PropertiesPanel.tsx` — comments only | ADR 0068's per-file navigation maps at the top of each file and `// ── N. …` banners at the section boundaries; every source-text reader of each file re-run |
| E1 | `nav3-E1-ui-automation` | `src/ui/automation/**` (root files), `vite.config.ts` (pins only), `scripts/check-project-mission-boundary.*`, `scripts/check-segmentation-lazy-boundary.*`, import-specifier lines anywhere, `AGENTS.md` tree (ui/automation block), path literals in source-reader tests | The root of `src/ui/automation/` clustered by product lane; section maps for `AgentRunWorkspace.tsx` and `AiTreatmentWorkspace.tsx` |
| E2 | `nav3-E2-agent-root` | `src/lib/automation/agent/**` root files (minus pinned), `__snapshots__`, import-specifier lines anywhere, `AGENTS.md` tree (agent block) | The 58 root singletons of `agent/` filed under the 13 feature directories (or new ones), pinned files left in place and listed |
| H | `nav3-H-docs-index` | `docs/agents/README.md` (new), `docs/benchmarks/README.md` (new or extended), `scripts/check-docs-indexes.ts` (+test), the H1 line of the 24 `.codex` specs lacking one, `.codex/README.md` title cells | `docs/agents/` and `docs/benchmarks/` indexed and gated; no "(no H1)" rows left |

Orchestrator-owned (no lane edits these): `PLAN.md`, `CLAUDE.md`, `README.md`, `package.json`,
`scripts/README.md`, `.codex/README.md` rows (H edits title cells only), this spec. Lanes hand
back the rows/aliases/paragraphs they need in their final message.

## Wave 2 (after wave 1 lands, serial)

| Lane | Branch | Delivers |
|---|---|---|
| F | `nav3-F-architecture` | `docs/ARCHITECTURE.md` refreshed against the post-wave-1 tree, plus `scripts/check-architecture-map.ts` (+test, alias `docs:check:architecture`) that fails when a `src/` directory in the AGENTS tree is absent from ARCHITECTURE or ARCHITECTURE names a path that no longer exists |
| G | `nav3-G-imports` | Parent-relative imports (`../`) converted to `@/` across `src/`, sibling `./` imports left alone, an ESLint rule that forbids new `../` imports, source-text reader tests re-run using lane A's inventory |

## Constraints (numbered; each is something an implementer could break without noticing)

1. **ADR 0068 wins.** No big file is split, no line-count target exists. Section maps are comments.
2. **Additive-only npm scripts** (AGENTS § Session hygiene). New aliases only; hand them back.
3. **Never weaken a fail-closed test.** If a guard blocks a move, the move is wrong or waits.
4. **Pinned bytes stay.** Files in `HISTORICAL_LIVE_EVALUATOR_SOURCE_SHA256` never change. Files
   in `CURRENT_LIVE_EVALUATOR_SOURCE_SHA256` change only with the table updated in the same commit
   and a stated reason. Chunk-pinned files move only with their pin rewritten and `npm run build`
   green.
5. **Source-text readers.** Before moving or editing a file, grep for its basename in `*.test.ts*`
   and `scripts/check-*.ts`; run every reader after. ADR 0068 §1.3: the reader set is always
   larger than grep suggests.
6. **`docs:check` gates the AGENTS tree, four indexes, and glossary paths.** Every move updates the
   tree row; every new doc gets its index row (or is handed back).
7. **`creativeStudioAgentRunHandoff.test.ts`** forbids static imports from `automation/agent/`
   into the handoff; `MenuBar.commandPaletteBoundary` and the boundary scripts assert paths.
8. **One writer per worktree; targeted tests only** (owner's no-concurrent-suites rule). No
   Playwright, no full Vitest, no dev server in a lane. `npm run build` once at the end for lanes
   that touch pins. The orchestrator runs the single serial gate sweep.
9. **Commit as you go**, explicit paths, never `git add -A`.

## Acceptance (orchestrator)

typecheck · lint 0/0 · build (bundle gates green, pin count reported) · `docs:check` · Vitest full
suite once, serial · mutation audit of the two new gates (pin-existence in A, index gate in H, later
the architecture gate in F): break → red, restore → sha-identical · `git branch --no-merged main`
empty at the end · PLAN entry appended.
