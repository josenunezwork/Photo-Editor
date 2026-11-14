# RETIRE1 — one AI surface, and no dead tools

READ FIRST: `AGENTS.md`, `PLAN.md` (Open work), `docs/agents/moving-files.md` (source pins and indexes must follow a
removal exactly as they follow a move), `docs/agents/automation-contracts.md`, `docs/agents/bundle-audit.md`,
`docs/agents/spec-authoring.md`, and the ADR index.

Owner decisions, 2026-11-13, in the owner's words: "ask is the only AI surface going foward", and, asked whether the
offline pipelines under `scripts/` (campaign editions, campaign locations, web delivery, photo crops, feature
annotate) are still in use: "i dont think so". Context: the owner wants the project to move faster; these two areas
carried 203 browser journeys and 82 unit-test files that tonight's work could not break, and code nobody is changing.

**Ask** means the on-device assistant (`src/ui/automation/agentRun/creative/**`, its planner and coordinator) and the
image engine it hands requests to (`src/ui/automation/agentRun/generalImage/**`, `src/automationRuntime/generalImage/**`,
`src/lib/automation/generalImage/**`, `scripts/generalImageWorker/**`). Both stay, with everything they import.

## Lane A — retire the legacy Agent Run and Autopilot surface

Remove the older reviewed-run workspace and Autopilot: their UI, runtime, persistence readers that only they use,
commands and menu entries, lazy chunks, documentation, and their tests (unit and browser), in that order of
dependency, keeping the tree typechecking at every commit.

1. **Map before cutting.** Produce the list of what goes and what stays from the import graph, not from folder names:
   start from the entry points a person can reach (commands, menu items, routes, palette rows, the Ask panel's
   **More Options**) and from what Ask and the engine import. Anything Ask or the engine imports stays, even if it
   lives in a legacy-looking folder; move it next to its remaining user only if that is needed to delete a folder.
   Commit the map as the first commit's message body.
2. **Nothing a person has saved is destroyed.** Stored records of old runs, briefs, procedures and memories are left
   in IndexedDB/OPFS untouched and unread; no migration deletes them. If a stored record is still read by something
   that stays, its reader stays. State what becomes orphaned storage.
3. **No dangling entry.** Every command id, menu item, palette row, shortcut and deep link that opened the retired
   surface is removed or, where a person would reasonably still use it, pointed at Ask. Removed command ids are
   recorded per the command manifest rules (parity tier, generated artifacts regenerated, never hand-edited).
4. **ADRs.** Decisions that governed only the retired surface are marked superseded with a dated note pointing at a
   new ADR (next free number) that records this retirement and what authority no longer exists. No ADR is deleted.
5. **Tests go with their code**, not before it: a test is deleted in the same commit as the last code it covers. The
   gate's group table (`scripts/gate.mjs`) loses the legacy group when its last spec goes; the classification test
   keeps passing.
6. **Bundle.** Report the five budget numbers before and after; lower no budget in this lane (the orchestrator
   reprices with a record).
7. **Docs.** Architecture, manual, capability matrix, glossary, README and the docs indexes follow; `docs:check`,
   `comments:check`, `automation:check`, `automation:artifacts:check`, `agent:parity:check`, `ui:contract:check`
   pass at the end.

## Lane B — retire the unused offline pipelines

Candidates: `scripts/campaignEditions`, `campaignLocations`, `campaignReviewChanges`, `webDelivery`, `photoCrops`,
`featureAnnotate`, and any sibling tool (`cameraIntake`, `catalogCards`, `dataMerge`, `graphicsIntake`, `graphicsPack`,
`productFeatures`, `retailReprints`, `retailTickets`, `studioAssets`, `studioProof`, `ai-treatment-run*`) that the
evidence shows is equally unused. The owner's answer was a belief, not a certainty, so:

1. **Prove unused before deleting.** For each tool: who imports it (`src/**`, other scripts, tests, CI workflows,
   `package.json` scripts, docs that tell a person to run it), and when it last changed. A tool that the app, the
   engine worker, the gate, CI, `featureProjects` or `marketplaceBatch` depends on stays. `scripts/generalImageWorker`,
   `scripts/featureProjects`, `scripts/marketplaceBatch`, the gate, the census and every build/check script stay.
2. **One tool per commit** — code, tests, fixtures, `package.json` scripts, docs and index rows together — so any one
   can be restored with a single revert. List them in the report with their commit.
3. Anything with evidence of use in the last 30 days, or that you cannot classify, stays and is reported.
4. The gate's group table follows; `scripts/README.md` and the docs indexes follow; `typecheck:scripts`, `lint`,
   `docs:check` pass.

## Constraints

Work only in your worktree. Never `git stash`, never `git add -A`. Commit per step with explicit paths. Do not edit
`PLAN.md`, `scripts/check-bundle-budget.ts`, the census baseline or the working-set pin
(`scripts/featureProjects/workingSet/editor-source.json` — the orchestrator re-pins). Lanes A and B both touch
`scripts/gate.mjs`, `package.json` and docs indexes: keep those edits minimal and local to your rows.

## Integration (orchestrator)

Merge B then A; re-pin; `npm run gate:full` once on a quiet machine (shared infrastructure changed); census; bundle
reprice with a record if the numbers moved; PLAN entry; one browser walk of Ask and the engine.
