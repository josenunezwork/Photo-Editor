# RF3 — The empty hub pulls the `agent-run` chunk: undo the two boot-reachable colocation pins

Status: Implemented and scoped gates verified 2026-09-09; see the measured baseline
deviations and implementation report below. Original handoff: Product/build
defect on `main`, found by the TSP5 landing gate, bisected to RF1. Baseline: `main` after the
TSP5 fast-forward.

> **DEVIATION (implementation, 2026-09-09): Assigned baseline.** This lane starts
> from clean `codex/rf3` at `280f9639`, the assigned `main` base containing TSP5,
> NS1, and PAR1, rather than the earlier TSP5-only boundary. The completed bisect
> and DEV-module-graph investigation are accepted prior evidence, not repeated.

> **DEVIATION (implementation, 2026-09-09): Targeted acceptance.** The first
> acceptance command's trailing `scripts` is a second Vitest substring filter,
> which would select unrelated script tests. Per the owner's explicit lane
> restriction, run only the named chunk-policy tests, CP18 with three repeats,
> production build/inspection/budget checks, and `npm run verify`. Full suites
> remain the orchestrator's gate.

> **DEVIATION (implementation, 2026-09-09): Erased importer.**
> `src/ui/automation/shared/automationMutationExecutor.ts:11` imports
> `AutomationToolCallAdapterResult` with `import type`; that edge is erased and
> cannot establish the claimed runtime chain. The real value importers include
> `recipe/validation.ts:26` and `project/projectIntentPlanningContract.ts:20`.
> The exhaustive audit below follows emitted TypeScript value imports.

> **DEVIATION (implementation, 2026-09-09): Contracts are still on-demand.**
> `agent-run-contracts` is in `AGENT_RUN_ON_DEMAND_CHUNK_NAMES` and therefore
> remains an Agent-family request under the unchanged CP18 classifier. Its
> existing two pins are `agentRunLimits.ts` and `agentToolNames.ts`
> (`vite.config.ts:709–710`). Moving the shared recipe modules there would not
> repair this boundary; the candidate restores their unpinned placement.

> **DEVIATION (implementation, 2026-09-09): Built Hub hypothesis falsified.**
> On the actual assigned base, `npm run build` plus the bundle gate already
> passes the precache static-import boundary. TypeScript AST inspection of every
> emitted JavaScript file proves that entry, `AutomationRoot`, and the
> idle-prefetched `EditorChrome` have a combined 37-chunk static closure with
> **zero Agent-family chunks**, before and after this fix. Production
> tree-shaking removes the source-level Hub path to the two recipe modules.
> Therefore CP18 is correctly detecting source pin-policy drift, but its red
> classifier result does not prove the asserted production Hub fetch regression.
> This lane restores the source residency contract and verifies the actual
> production placement; it does not claim a production Hub loading speedup.

> **DEVIATION (implementation, 2026-09-09): Existing optional importers.**
> The requested universal "no non-agent static importer" proof is false at
> baseline: both `agent-provider-lazy/agent-provider` and
> `editor-coach-lazy/editor-coach` statically import `agent-run`. Both are
> non-Agent on-demand families, not precached or Hub-reachable chunks. They
> remain unchanged in scope after the two unpins. The verified boundary here
> is no boot/Hub/install-precached static importer; the broader original
> acceptance statement remains unsatisfied, not silently allowlisted.

> **DEVIATION (implementation, 2026-09-09): Existing cycles and RF1 proof.**
> The baseline and candidate each emit four circular-chunk warnings and the
> same five-member strongly connected component: `agent-run`, `agent-review`,
> `agent-provider`, `agent-project`, and `agent-learn`. RF1's actual proof in
> `/private/tmp/photo-refactor-implementation-20260908/reports/review-agent-colocation.md`
> removed the `agentRunReplay` split and its cycle, reducing warnings from nine
> to four; it did not prove zero cycles globally. The candidate adds no cycle,
> emits no `agentRunReplay` chunk, and changes Agent Run's source-map membership
> only by removing the two recipe modules. No boot-side module was re-pinned.

> **DEVIATION (implementation, 2026-09-09): Measurement baseline.**
> The available runtime is Node **26.3.0** / npm **11.16.0**. Both builds and
> every lane gate use that same runtime and the unchanged lockfile. The current
> baseline is **527.63 kB** boot gzip, not the historical 530.47 kB figure.
> BOOT is computed from the entry script and explicit modulepreloads in
> `dist/index.html`, not a recursive static-closure walk; this lane separately
> computes the full emitted Hub closure. No budget constant is changed.

> **DEVIATION (implementation, 2026-09-09): RF1 provenance and source cycles.**
> `git show --stat f11f1c5c` names three changed files, including the registration
> test, rather than the two stated below. The RF1 spec records the broader
> program; the exact colocation proof is in the external review named above.
> The chunk-policy comment's blanket acyclic-source claim is also too broad:
> `toolCalls.ts:12` and `validation.ts:26` form a value-import cycle. The comment
> now describes only the specific emitted Replay interface RF1 removed.

## Read first

`AGENTS.md` (§ Guardrails, § Session hygiene), `PLAN.md`, `docs/agents/spec-authoring.md`,
`docs/agents/bundle-audit.md`, `docs/agents/e2e-discipline.md`, `scripts/chunk-policy.ts` (the
header comments on `AGENT_RUN_ON_DEMAND_CHUNK_NAMES` and `AGENT_RUN_REPLAY_COLOCATION_SOURCE_PATHS`),
`vite.config.ts` (`MANUAL_CHUNK_SOURCE_PINS`, `manualChunkForPinnedSource`), the CP18 case in
`tests/e2e/cp-ask-experience.agent-run.browser.spec.ts` with `cpIsAgentFamilyRequest` in
`tests/e2e/cp-acceptance-fixtures.ts`, ADR 0024 (the on-demand agent graph), and the RF1 spec
`.codex/rf1-audit-implementation.md` where commit `f11f1c5c` is accounted for.

## Why this lane exists (measured 2026-09-09)

`npm run test:e2e:agent-run` on `main` fails one case deterministically (3/3 alone on the TSP5
worktree, 2/2 alone on the primary checkout at `3bf451e8`):

```
CP18 public Ask: no-photo words and the same composer survive editor panels and explicit import
  expect(agentRequests).toEqual([])
  + "/src/lib/automation/recipe/toolCalls.ts"
  + "/src/lib/automation/recipe/toolCatalog.ts"
```

The case opens a fresh editor, waits for the library store to hydrate, and asserts that **no
source request on the empty hub belongs to an agent-family on-demand chunk** (classification is
`manualChunkForPinnedSource(path)` ∈ agent-run / agent-experience / agent-look names). It passed at
the Creative Partner landing `479390be` (2026-09-07, "cp-* 41/41").

`git bisect` between `479390be` and `3bf451e8` (8 single-spec runs) gives the first bad commit
**`f11f1c5c` — refactor(build): co-locate Agent replay cycle (2026-09-08, RF1)**. That commit
changes only `vite.config.ts` and `scripts/chunk-policy.ts`: it pins 132 exact source paths (the
frozen `agentRunReplay` artifact's source set) into the `agent-run` chunk to remove an emitted
two-chunk static cycle. Two of those paths are boot-reachable and had **no pin** before:

```
scripts/chunk-policy.ts:103  'src/lib/automation/recipe/toolCatalog.ts',
scripts/chunk-policy.ts:104  'src/lib/automation/recipe/toolCalls.ts',
```

Static importers of `toolCalls.ts` outside the agent graph include
`src/ui/automation/shared/automationMutationExecutor.ts`, which is statically imported by
`src/automationRuntime/AutomationBridge.tsx` and `src/ui/panels/AutomationPanel.tsx`;
`AutomationBridge` is statically imported by `src/automationRuntime/AutomationRoot.tsx` and
`src/automationRuntime/index.ts`. The hub therefore requested the two files before Ask opened —
it always did; what changed is that they now live in `agent-run`. In the built artifact that means
whichever chunk hosts the bridge/executor statically imports the `agent-run` chunk, so the hub
fetches Agent Run's on-demand graph without any agent first-use. The static boot budget did not
see it: RF2 measured boot at 530.47 kB and the owner raised the cap to 700 kB the same day for
headroom, but the gate measures the entry's static closure, and the bridge is loaded after boot.
CP18 is the only guard that watches the *hub's* request set, and it is red.

The commit's own comment says the colocation set "is intentionally not an Agent/Library prefix:
adjacent modules retain their separately reviewed residency" and "do not add future modules by
convention" — the two recipe contracts are exactly the kind of shared, boot-side leaf the
`agent-run-contracts` name exists for (`chunk-policy.ts` line ~40: "Shared tool-name and limit
constants initialize before the workspace/replay cycle. This leaf remains behind the existing
Agent Run first-use boundary.").

## Goal

CP18 green on `main` with the agent-run first-use boundary restored: the empty hub requests no
source that `manualChunkForPinnedSource` maps to an agent-family chunk, in dev **and** in the
built artifact (prove with the dist inspector / `docs/agents/bundle-audit.md` method that no
non-agent chunk statically imports `agent-run`). The RF1 cycle fix must survive: no emitted static
chunk cycle, no `agentRunReplay`/`agent-run` split regression, and the bundle gate stays green
without raising any budget.

## Constraints

1. Fix the pins, not the guard. CP18's assertion and `cpIsAgentFamilyRequest` are the contract;
   do not add the two files to an allowlist, and do not change the classifier.
2. Do not raise `BOOT_GZIP_BUDGET_BYTES` or any other budget. If the corrected placement moves
   bytes, report the before/after per chunk from `npm run stats` / the budget script; splitting
   relocates bytes, it never shrinks totals (IMP13 lesson).
3. The candidate fix is the smallest one: remove `toolCatalog.ts` and `toolCalls.ts` from
   `AGENT_RUN_REPLAY_COLOCATION_SOURCE_PATHS` and either leave them unpinned (their pre-RF1 state)
   or pin them to `agent-run-contracts` if that is where their importers already sit — check the
   emitted graph before choosing. Then re-run the cycle proof that motivated `f11f1c5c` (the
   `scripts/vite.config.chunk-policy.test.ts` registration test and whatever RF1 used to detect
   the two-chunk cycle) and confirm no cycle returns. If it does, find the true cycle edge rather
   than re-pinning boot-side modules into the agent graph.
4. Check the other 130 colocated paths the same way, mechanically: for each, is it statically
   imported by any module outside the agent graph? List any that are, with the importer; fix only
   those that are boot- or hub-reachable and record the rest as reviewed.
5. Non-destructive, no product behaviour change; this is build placement only. `PLAN.md`,
   `.codex/README.md`, `CHANGELOG.md` belong to the orchestrator.
6. One benchmark slot: never overlap heavy runs. Run only the targeted Playwright spec and the
   chunk-policy tests in the lane; the orchestrator gates the full suites.

## File ownership

`scripts/chunk-policy.ts`, `vite.config.ts` (pins only), `scripts/vite.config.chunk-policy.test.ts`,
`scripts/check-bundle-budget.ts` comments only if the recorded boot figure changes (constant
untouched), this spec. Nothing under `src/`, nothing in `tests/e2e/`.

## Acceptance

```
npx vitest run --no-file-parallelism scripts/vite.config.chunk-policy.test.ts scripts
npx playwright test --config=playwright.agent.config.ts tests/e2e/cp-ask-experience.agent-run.browser.spec.ts -g "CP18 public Ask: no-photo words" --repeat-each=3
npm run build && npx vite-node scripts/check-bundle-budget.ts && npm run privacy:inspect:dist
npm run verify
```

CP18 3/3 green; budget gate green with no constant changed; the dist proof that `agent-run` has no
non-agent static importer; the cycle proof from RF1 still green.

## Report

The bisect (`f11f1c5c`), the two pins removed or re-homed and why, the per-chunk byte table before
and after, the list from constraint 4, the dist static-importer proof, the cycle proof, files
changed, commit SHAs. State whether the 700 kB boot cap raised on 2026-09-09 is still needed
after this fix or can return toward the measured 531 kB; that decision is the owner's, so give
the number and stop.
