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


## Implementation report — 2026-09-09

Implementation commit: `02a7f4b99ae47d790c3991b5164b98c9782ce587`
(`fix(build): unpin shared Hub recipe contracts from Agent Run`). The completed
bisect identifies `f11f1c5c`; it was accepted without rerunning the bisect.

Removed exactly `src/lib/automation/recipe/toolCatalog.ts` and
`src/lib/automation/recipe/toolCalls.ts` from colocation. Both remain unpinned in
standalone, hosted, and agentic pin resolution. They now emit together as
`assets/toolCalls-CY6O_zxN.js`; `agent-run-contracts` remains on-demand and is
therefore not a valid alternative. The 130 retained sources keep their existing
mode rules. The registration test reconstructs the original 132-source frozen
SHA oracle by adding the two literal exclusions, and pins their absence in all
three modes rather than weakening the oracle or the CP18 classifier.

All receipts, the reproducible TypeScript source-graph audit, the emitted-JS
inspector, the complete 132-row inventory, the full per-chunk raw/gzip table,
and CP18's three empty-Hub request receipts are retained at:
`/Users/josenunez/.gimpshop-worktrees/rf3-receipts/evidence/`.
The complete inventories are `constraint4-source-graph.md` / `.json` and
`per-chunk-bytes.md`; `audit.mts` and `inspect-dist.cjs` record the methods.
Earlier incomplete exploratory audit receipts in `/tmp` are superseded and are
not part of this retained evidence.

### Measured bytes

Bytes below are literal bytes; kB below means 1,000 bytes. Full comparison covers
all 111 emitted JavaScript files, including the unchanged service worker.

| Chunk (hash omitted) | Raw before | Raw after | Gzip before | Gzip after | Gzip delta |
|---|---:|---:|---:|---:|---:|
| `agent-lazy/agent-run.js` | 2,066,614 | 2,057,291 | 570,876 | 568,462 | -2,414 |
| `agent-lazy/agent-run-contracts.js` | 1,452 | 1,452 | 667 | 667 | +0 |
| `assets/toolCalls.js` | 0 | 9,500 | 0 | 2,748 | +2,748 |
| `assets/index.js` | 696,674 | 696,742 | 203,743 | 203,765 | +22 |
| `assets/AutomationRoot.js` | 63,470 | 63,508 | 17,695 | 17,717 | +22 |
| `assets/EditorChrome.js` | 339,257 | 339,257 | 87,434 | 87,436 | +2 |
| `agent-provider-lazy/agent-provider.js` | 36,134 | 36,171 | 12,022 | 12,038 | +16 |
| `editor-coach-lazy/editor-coach.js` | 26,034 | 26,117 | 8,402 | 8,425 | +23 |

| Budget aggregate (gzip kB) | Before | After | Delta | Unchanged cap |
|---|---:|---:|---:|---:|
| Entry | 203.74 | 203.76 | +0.02 | 340.00 |
| Boot | 527.63 | 527.68 | +0.05 | 700.00 |
| Install precache | 1098.54 | 1101.53 | +2.99 | 1126.00 |
| Agent on-demand | 638.57 | 636.23 | -2.34 | 642.00 |
| Non-Agent on-demand | 349.85 | 349.90 | +0.05 | 351.00 |

The JS chunk sum excluding `sw.js` changes from **2,086,963 to 2,087,657 bytes
gzip (+694 bytes)**. Splitting relocates the two modules and changes compression
and import framing; this is not a total-byte reduction. `sw.js` stays 2,281 bytes
gzip. No budget constant changed. The new tool chunk costs 2,748 bytes gzip;
nearby chunks also change through import/hash churn, so that single chunk's size
is not the total install delta.

The actual final budget output is:

```text
Bundle-size budget OK: entry index-Cw0021iQ.js 203.76 kB, boot 527.68 kB, install-precached 1101.53 kB, on-demand Agent Run 636.23 kB [agent-lazy 572.77 kB, agent-brief-lazy 5.13 kB, agent-review-lazy 5.25 kB, agent-project-lazy 33.55 kB, agent-learn-lazy 10.68 kB, agent-look-lazy 8.84 kB], non-Agent on-demand 349.90 kB gzip (budgets: entry <= 340.00 kB, boot <= 700.00 kB, install-precached <= 1126.00 kB, on-demand Agent Run <= 642.00 kB, non-Agent on-demand <= 351.00 kB gzip); shape guard clean.
WASM budget OK: 18702.12 kB raw / 5677.24 kB gzip across 2 files (budgets 19100.00 kB raw / 5850.00 kB gzip); approved path/hash allowlist clean; raw-wasm 0 files / 0.00 kB.
Install precache OK: 88 URLs, no raw-wasm/ / litert-wasm/ / agent-lazy/ / lut-lazy/ / provenance-lazy/ / performance-lazy/ / cull-lazy/ / history-recorder-lazy/ / creative-studio-lazy/ / segmentation-lazy/ / project-mission-lazy/ / design-grammar-lazy/ / design-council-lazy/ / design-evaluators-lazy/ / design-substrate-lazy/ / design-delivery-lazy/ / agent-brief-lazy/ / agent-review-lazy/ / agent-project-lazy/ / agent-learn-lazy/ / agent-look-lazy/ / editor-coach-lazy/ / whole-layer-filters-lazy/ / project-automation-lazy/ / agent-provider-lazy/ / .tflite assets warmed at install, no precached chunk statically importing one.
```

**Owner's boot-cap decision:** this artifact measures **527.68 kB**, so a
**531 kB** cap would leave **3.32 kB** of measured headroom. The current **700 kB**
cap leaves **172.32 kB**. This repair adds about **0.05 kB** boot; it does not
require the 700 kB cap. Changing the cap remains the owner's decision.

### Constraint 4 — every original path reviewed

The audit reads the original 132-path literal from `git show
280f9639:scripts/chunk-policy.ts`. It parses runtime static imports and re-exports
from TypeScript-transpiled JS, resolving aliases and sibling paths with the actual
`tsconfig.json`. Type-only imports, declarations and tests are excluded; dynamic
edges are recorded separately and never traversed as static edges.

All 132 original paths were checked using the same method. Under the strict
manual-pin classifier, **23 paths** have outside-registry importers: **49 edges
at baseline**, **50 after unpinning** (the added outside classification is
`toolCalls.ts → toolCatalog.ts`, since both are now unpinned). This is a
conservative source inventory: an unpinned importer may itself emit within Agent
Run, while server/benchmark modules may not survive in this standalone artifact.
The complete JSON retains every direct importer and each source's emitted
residency; no directory-prefix ownership assumption suppresses an importer.

Cross-checking the 50 source edges against the final sourcemaps finds **43 whose
importer has no surviving standalone map entry** and **7 whose importer emits
outside the Agent family**, touching five original paths: `providerKeyStore.ts`,
`toolCatalog.ts`, `toolCalls.ts`, `boundedJsonResponse.ts`, and
`agentBrowserProviderTurn.ts`. These are recorded individually in
`constraint4-importer-residency.md`. A surviving module does not imply every
source import binding survives: for example `validation.ts` emits in `reports`,
but the built `reports` chunk does not statically import `toolCalls`. The emitted
graph proof below therefore remains independent of the source census.

**Only the two recipe paths are statically reachable from the Hub's source
roots.** Neither `src/main.tsx` nor `EditorChrome.tsx` reaches any of the 132
through static value edges. The unconditional lazy `AutomationRoot` reaches:

```text
AutomationRoot.tsx → AutomationBridge.tsx → creativeBriefPlan.ts
  → jobSheets.ts → validation.ts → toolCalls.ts → toolCatalog.ts
```

Thus the remaining 130 paths are reviewed and unchanged. Optional provider,
benchmark/server, hosted-privacy, and unpinned Agent helpers are recorded below;
none is a further Hub-reachable pin to remove. The existing hosted exclusion of
`providerKeyStore.ts` is preserved and tested.

The complete outside-registry importer list follows (paths not listed here have
no such direct importer; all 132 have an individual row in the retained audit):

- `src/lib/automation/agent/layer/agentLayerTransform.ts` <- `src/lib/automation/agent/agentCommandParityDecisions.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/recipe/agentRecipeActions.ts` <- `src/lib/automation/agent/agentCommandParityDecisions.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/agentRunProtocol.ts` <- `src/lib/automation/agent/agentKit.ts` (unpinned-caller-owned), `src/lib/automation/agent/delegation/agentDelegationProfile.ts` (unpinned-caller-owned), `src/lib/automation/agent/delegation/agentDelegationTrackRecord.ts` (unpinned-caller-owned), `src/lib/automation/agent/project/agentProjectFanOutLedger.ts` (unpinned-caller-owned), `src/lib/automation/agent/project/agentProjectFanOutPlan.ts` (unpinned-caller-owned), `src/lib/automation/benchmark/benchmarkBaselineRow.ts` (unpinned-caller-owned), `src/lib/automation/benchmark/benchmarkScoreboard.ts` (unpinned-caller-owned), `src/lib/automation/provider/hostedAgentTurnCore.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/delegation/agentAssignmentRecord.ts` <- `src/lib/automation/agent/project/agentProjectFanOutPlan.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/delegation/agentAssignmentStore.ts` <- `src/automationRuntime/agentProjectFanOutConductor.ts` (unpinned-caller-owned)
- `src/lib/library/providerKeyStore.ts` <- `src/lib/automation/provider/creativeBrowserProviderTurn.ts` (agent-provider), `src/lib/automation/provider/creativePartnerBrowserTurn.ts` (agent-provider), `src/lib/hosted/localPrivacy.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/operation/agentOperationAllowlist.ts` <- `src/lib/automation/agent/delegation/agentDelegationTrackRecord.ts` (unpinned-caller-owned), `src/lib/automation/agent/review/agentNumericVerification.ts` (unpinned-caller-owned), `src/lib/automation/agent/trust/agentTrustGraduation.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/operation/agentOperationPolicy.ts` <- `src/lib/automation/agent/delegation/agentDelegationProfile.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/agentOutcomeAssertion.ts` <- `src/lib/automation/agent/review/agentDefaultExpectation.ts` (unpinned-caller-owned), `src/lib/automation/agent/review/agentNumericVerification.ts` (unpinned-caller-owned), `src/lib/automation/benchmark/benchmarkPredicates.ts` (unpinned-caller-owned), `src/lib/automation/benchmark/benchmarkTasks.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/trust/agentTrustPolicy.ts` <- `src/lib/automation/agent/delegation/agentDelegationProfile.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/run/agentRunPlan.ts` <- `src/lib/automation/agent/delegation/agentDelegationTrackRecord.ts` (unpinned-caller-owned)
- `src/lib/automation/recipe/toolCatalog.ts` <- `src/lib/automation/provider/responsesProtocol.ts` (agent-provider), `src/lib/automation/recipe/toolCalls.ts` (unpinned-caller-owned)
- `src/lib/automation/recipe/toolCalls.ts` <- `src/lib/automation/agent/agentKit.ts` (unpinned-caller-owned), `src/lib/automation/project/projectIntentPlanningContract.ts` (unpinned-caller-owned), `src/lib/automation/provider/responsesProtocol.ts` (agent-provider), `src/lib/automation/recipe/validation.ts` (unpinned-caller-owned)
- `src/lib/automation/provider/boundedJsonResponse.ts` <- `src/lib/automation/agent/mcp/mcpInboxClient.ts` (unpinned-caller-owned), `src/lib/automation/provider/anthropicNodeTransport.ts` (unpinned-caller-owned), `src/lib/automation/provider/creativeBrowserProviderTurn.ts` (agent-provider), `src/lib/automation/provider/creativePartnerBrowserTurn.ts` (agent-provider), `src/lib/automation/provider/geminiNodeTransport.ts` (unpinned-caller-owned), `src/lib/automation/provider/procedureSkillCompanion.ts` (unpinned-caller-owned)
- `src/lib/automation/provider/hostedAgentTurnLimits.ts` <- `src/lib/automation/provider/hostedAgentTurnCore.ts` (unpinned-caller-owned)
- `src/lib/automation/provider/agentBrowserProviderTurn.ts` <- `src/lib/automation/provider/creativeBrowserProviderAdmission.ts` (agent-provider), `src/lib/automation/provider/creativeBrowserProviderTurn.ts` (agent-provider), `src/lib/automation/provider/creativePartnerBrowserTurn.ts` (agent-provider)
- `src/lib/automation/provider/agentCompanion.ts` <- `src/lib/automation/provider/hostedAgentTurnCore.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/review/agentOutcomeRecord.ts` <- `src/lib/automation/agent/delegation/agentDelegationTrackRecord.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/run/agentRunHistoryEntryNames.ts` <- `src/lib/automation/agent/delegation/agentDelegationTrackRecord.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/run/agentRunHistoryStore.ts` <- `src/lib/automation/agent/delegation/agentDelegationTrackRecord.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/local/agentLocalPlanner.ts` <- `src/lib/automation/benchmark/benchmarkPredicates.ts` (unpinned-caller-owned), `src/lib/automation/benchmark/benchmarkScoreboard.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/run/persistedAgentRunReceipt.ts` <- `src/lib/automation/agent/delegation/agentDelegationTrackRecord.ts` (unpinned-caller-owned)
- `src/lib/automation/agent/trust/agentBrowserProviderConsent.ts` <- `src/lib/automation/provider/creativeBrowserProviderAdmission.ts` (agent-provider), `src/lib/automation/provider/creativeBrowserProviderTurn.ts` (agent-provider)


### Built static-importer and cycle proof

The inspector parses **top-level static import/export declarations in all emitted
JavaScript** with the TypeScript parser, resolves relative chunk paths, then
computes strongly connected components. It does not treat `import()` as static.
Sourcemaps bind the source inventory to the actual built chunks.

- Baseline: 110 JS files; candidate: 111 (including `sw.js` in both counts).
- Agent Run's source map changes **433 → 431** sources: the removed set is exactly
  `toolCalls.ts` and `toolCatalog.ts`, with no additions.
- Both removed sources occur only in `assets/toolCalls-CY6O_zxN.js`. Its five
  static dependencies are `editorCommands`, `toolRegistry`, `useAutomationRuntime`,
  `recipe-catalog`, and `reports`, all under `assets/`. Its direct static importers
  are `agent-run`, `agent-look`, `agent-provider`, and `editor-coach`.
- Final `agent-lazy/agent-run-Byy0qCAX.js` has six direct static importers:
  `agent-learn`, `agent-look`, `agent-project`, `agent-provider`, `agent-review`,
  and `editor-coach`. The NON-Agent-family consumers by budget are
  **agent-provider and editor-coach**; the broad historical no-non-Agent claim
  remains false. None of the six is install-precached or on the empty-Hub closure.
- The combined static closure of `assets/index-Cw0021iQ.js`,
  `assets/AutomationRoot-Di9NI8Rb.js`, and `assets/EditorChrome-BCCOJxPQ.js` is
  **37 chunks with zero Agent-family chunks**. The baseline also has 37 with zero.
- The repository budget guard proves **zero install-precached → on-demand static
  edges**. `dist-hub-closure.json` records the independent Hub closure proof.
- The same pre-existing five-chunk SCC and four circular-chunk warnings remain.
  There is **no new SCC, no `agentRunReplay` file, and no Replay split/cycle**.
  The two unpins therefore do not trigger the owner's stop-on-reintroduced-cycle
  condition. No boot-side module is re-pinned to hide a cycle.

Representative unchanged cycle edges, retained for the owner's follow-up:
AgentRunWorkspace/proposal-strength session ↔ proposal preview coordinator;
agentProviderTurn/responsesProtocol ↔ creativePartnerBrowserTurn/providerKeyStore;
creativePartnerSeriesRuntime/series helpers ↔ assignment validation;
candidateDerivationDirections/speculative limits ↔ agentGhostPlan/local planner.
The full chunk adjacency lists and SCCs are in `dist-before.json` and
`dist-final.json`.

### Verification and handoff

- `npx vitest run --no-file-parallelism scripts/vite.config.chunk-policy.test.ts scripts/chunk-policy.test.ts`:
  **2 files, 71 tests passed**, 0.518 s.
- Exact requested CP18 title, unchanged, with `--repeat-each=3`:
  **3/3 passed**, 19.0 s; each receipt records `agentRequests: []` before Ask opens.
- Baseline build and candidate build: passed. Final `npm run verify`: passed,
  including typecheck, script typecheck, lint, import/copy/docs/authority checks,
  and production build. Final verify's graph, source-map memberships and byte
  sizes match the separately inspected candidate artifact.
- Bundle budget, shape, WASM hash/path and precache static-import checks: passed.
- `npm run privacy:inspect:dist`: **passed (standalone policy)**.
- Read-only implementation review: no remaining findings. Only final prose
  clarifications changed after the production/gate evidence.
- Quiet-process checks were taken before runs; heavy gates were serial. No full
  Playwright suite or full Vitest corpus ran. Those remain the orchestrator's
  gates; hosted/agentic built artifacts were not rebuilt here (their pin modes
  are covered by the targeted registration test).

Changed files: `scripts/chunk-policy.ts`, `vite.config.ts` (pin documentation),
`scripts/vite.config.chunk-policy.test.ts`, and this spec. No `src/`, E2E guard,
budget constant, `package-lock.json`, `PLAN.md`, `.codex/README.md`, or
`CHANGELOG.md` changes. Lockfile SHA-256 remains
`930e7af12c7a21a50690a9559da9ee6574ef44b9640e546c99c37f101d5f6404`.
The implementation and this report are local branch commits; this lane performs
no merge, push, or deployment.
