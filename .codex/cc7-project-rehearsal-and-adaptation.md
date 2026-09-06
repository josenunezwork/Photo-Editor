# CC7 — Project rehearsal, exception review, and bounded series adaptation

Program: [Creative Continuity](north-star-creative-continuity.md). Its wave schedule, shared ownership and central release gate govern this spec.

Status: proposed implementation plan; source baseline `f69f12b6` in `/private/tmp/creative-session-plans`. No product changes or verification runs are implied by this document.

## READ FIRST and merge order

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, `docs/agents/e2e-discipline.md`, `docs/agents/automation-contracts.md`, then the root CC wave plan and CC0/CC-D contract decisions. Falsify the source assumptions below before implementation; record dated DEVIATION blocks here when they fail. Suggested designs may change with evidence; safety and acceptance requirements may not silently change.

CC7 has three serial implementation packets, each landing and verified before its successor. Packet A may run in parallel with independent lanes after the root's first working creative-session slice and CC0 identity contract land. B depends on A and CC9's exact restore integration. C depends on B, approved CC-D adaptive authority/decision contract, and CC1 context bindings. CC1's ephemeral series intent suffices for adaptation within the current session. CC6 persistence is required only for cross-session continuation; consume a CC6 shared intent schema only where an actual shared contract requires it, without making durable memory a prerequisite for the adaptive first slice. No CC7 worker edits a shared checkout concurrently with another writer: use isolated worktrees and separately cloned dependencies. Reuse one builder for overlapping packet files; independent verifier and reviewer agents may inspect separate checkouts.

## Evidence and intended result

At baseline, `AgentRunDecisionRegion.tsx:986` mounts `ApplyRunToProject`; `ApplyRunToProject.tsx:249` compares project revision, canary, assignment, recipe and ordered source heads before its grant at `:484`. `agentProjectLookGrant.ts:79` caps other targets at **23**; `projectLookRolloutPlan.ts:115` excludes the canary. Thus one kept canary plus at most 23 other photos means a maximum **24-photo series**, not 24 rollout targets. Count only eligible, included targets; name exclusions and overflow explicitly.

`agentProjectRehearsalHost.ts:2` already provides sequential 192-pixel actual-recipe previews; its component/host have no production mount. `libraryVersionOutput.ts:19` limits replay to whole-image tone/color nodes. `AdaptiveBatchWorkspace.tsx:35` supports active-layer opacity only. Morning Review is unmounted: `jobs/types.ts:385` and `jobs/database.ts:1401` provide verdict substrate, not a delivered review experience. Jobs mounts advisory critic disclosure at `AutomationJobsDialog.tsx:1017`; `automationJobCriticDigest.ts:6` ranks unmeasured targets first.

Deliver a reachable contact sheet that first honestly previews the kept recipe, then supports evidence-based exception review, then offers bounded per-photo exposure/white-balance decisions. Report the delivered packet separately; do not label A as adaptation or critic clearance as artistic success.

Example target journey: “Make these 24 portraits feel like one warm evening; leave the monochrome portraits and keep the reception mood.” A previews the same kept look and allows exclusions. B focuses attention on uncertain or damaged results. C produces different bounded decisions for explicitly assigned lighting groups while preserving exclusions.

## Ownership and interfaces

CC7 sole ownership: existing `src/ui/automation/agentRun/workspace/ApplyRunToProject.tsx`, `projectLookRolloutCopy.ts`; existing `src/ui/automation/agentRun/project/RehearsalSheet.tsx`, `agentProjectRehearsalHost.ts`; their exact co-located tests; new `src/ui/automation/agentRun/project/ProjectSeriesReview.tsx`, `projectSeriesCopy.ts`, `projectSeriesReviewModel.ts`, `projectSeriesRehearsalAdapter.ts`; new `src/lib/automation/agent/project/projectSeriesRehearsalBinding.ts`, `projectSeriesReview.ts`, `projectSeriesAdaptation.ts`, `projectSeriesMeasurements.ts`, `projectSeriesIntent.ts`, `projectSeriesDecision.ts`; corresponding co-located tests; new `tests/e2e/creative-series.agent-run.browser.spec.ts` and existing `tests/e2e/canvas-reply-project-rollout.agent-run.browser.spec.ts`.

CC9 exclusively owns shared Workspace/DecisionRegion mounts, Jobs dialog/database/types/coordinator and global registries, bundle configuration and shared rollout admission wiring. Request typed patches from CC9 rather than editing them. Root assigns the Library database compare-and-swap change to a single shared-file owner; CC7 must not modify `libraryDb.ts`. CC1/CC6 own their context and memory schemas; consume typed adapters. Root owns PLAN, changelog, spec index and integration. No source moves, script rewrites or new command IDs are planned. If a command becomes necessary, first record its parity tier/rationale and have CC9 wire the registry after CC0 approval. Never revert sibling work.

## Packet A — Reachable actual-recipe rehearsal

Mount through the existing ApplyRunToProject branch, lazy and on-demand. Provide a real Library-composite/WebGL adapter to the existing host. Keep one source and one context live; release buffers/URLs on exclusion, source change, cancellation, context loss and unmount. No canvas2d filter approximation.

Create a canonical rehearsal binding: assignment ID/digest, project ID/revision, kept-canary identity/witness, exact recipe digest, ordered target IDs/source heads/version counts, included/excluded IDs and generation. Hash with the existing canonical digest helper. The displayed previews and button count must refer to that binding. Any identity, recipe, exclusion or source-head change invalidates results and the displayed submission; never backfill overflow candidates when excluding a visible target. Before grant, reclassify the frozen set, compare the binding, and refuse stale results. CC9 adds any required digest field to grant/submission and enforces it at execution, not merely in React. Rehearsal digest is correlation evidence, never a reusable grant.

Before/after keyboard controls, included count and per-target unavailable states must remain usable at 390px. Zero included targets disables run. Approximate whole-image labeling stays visible. Rehearsal failure may offer the existing explicit kept-canary path with fresh counts; it must not masquerade as a completed preview. All running copy states the tab must remain open; reload/sleep pauses work.

## Packet B — Review exceptions and preserve later work

CC9 mounts ProjectSeriesReview from terminal Jobs into the same series context. Show unmeasured targets, clipping findings, other findings, then all remaining results; allow inspecting every target beyond the digest's eight-row summary. Unknown evidence never enters the “no findings” pile. Fetch exact before/after Library versions on demand; do not persist thumbnails in Jobs.

Keep is a metadata verdict. Put Back swaps the saved pre-run version only when the actual Library head still equals the reviewed rollout head, its version identity remains available, and no tab is editing that source. `restoreProjectDocumentVersion` currently preserves the outgoing head (`libraryDb.ts:1084`) but lacks an expected-head argument: a preceding read is insufficient. Require an atomic expected-head/version predicate inside the same Library transaction through the shared owner. If later manual work exists, refuse Put Back and offer comparison; never discard or silently replace it. Preserve the replaced rollout as a version. Journal intent/reconcile the Library swap and Jobs verdict across stores; fault injection at each boundary must yield recoverable or explicitly uncertain state, never a fabricated successful verdict. Review metadata cannot authorize a rerun.

## Packet C — Explicit intent, bounded per-photo decisions

CC-D must approve the closed contract before execution work starts. First support document-scoped exposure and color-temperature nodes only, maximum two new adjustment nodes per included target, maximum 23 targets, one immutable decision per target, no iterative autonomous retries. No spatial edits, segmentation, relighting, tint changes, exports or additional upload authority. Existing opacity-adaptation contracts remain unchanged.

The following are proposed conservative initial rules, to be ratified in CC-D and calibrated against fixtures before shipping:

- Person chooses comparable lighting groups and one accepted anchor per group; at most three groups/anchors. Initial kept canary remains counted once in the 24-photo cap; additional anchors are selected members, not extra hidden targets. Use disposable full-size canaries to preview representative decisions in every group; accepting an anchor or representative does not admit differing per-target plans. Accepting these previews does not change additional Library heads or cause representative targets to execute twice.
- Measure opaque samples (alpha at least 0.99), excluding linear luminance below 0.01 or above 0.95. Fewer than 1,024 valid samples or 10% valid coverage produces an exception. Use linear-light luminance and existing color conversions.
- Exposure proposal is `log2(anchorMedian / targetMedian)`, quantized to 0.05 EV. Absolute proposal over 0.75 EV produces an exception rather than silent clipping; below 0.05 EV becomes no-op. User exclusions override all measurements.
- White balance requires an explicitly confirmed neutral reference for that target/group. Without one, retain existing balance. Compare rendered candidates at temperature offsets -0.10 through +0.10 in 0.01 increments using existing registry/shader semantics, never invented Kelvin conversion; choose the smallest absolute offset whose reference-patch mean C*ab is at most 3 and whose lightness changes by at most 2 L* units. Require at least 256 valid patch samples; no qualifying candidate or patch produces an exception. CC-D ratifies these proposed tolerances before implementation.
- Detect probable monochrome using existing Lab conversion: at least 95% of valid samples with chroma C*ab below 3. Default to exposure-only and preserve chroma; ambiguous/explicitly excluded images require review. An intentional warm or cool scene must not be neutralized merely because a whole-image gray-world estimator disagrees.
- Preview candidates through the actual nodes. A rise in clipped highlight or shadow share above 0.1 percentage point, absent reference evidence, failed postcondition or source drift blocks that target. These thresholds are guards, not guarantees about skin or dress detail.

Before any series-target mutation, construct and display the complete enumerated decision manifest/review sheet: every included target's identity and source head, group/intent binding, exact operation names and parameter values, no-op or exception disposition, and inspectable actual-plan preview. Display the entire set with navigable rows; a representative or hidden subset cannot stand in for unreviewed differing plans. Admission requires one explicit acceptance of that displayed complete set or individual choices for an exact subset, as CC0/CC-D permits. Bind acceptance to the manifest digest and exact selected target decisions; changing any planned value, source, intent or selection invalidates it.

Persist measurement/decision/source/intent digests and the accepted manifest binding before mutation through CC9's checked job port. Execute exactly the accepted per-target decisions; mismatch refuses. Full-size machine proof and postchecks independently govern publication; inspectable thumbnails cannot substitute for full-size proof or certify fine detail. CC1 retains ephemeral intent for in-session work. For cross-session continuation only, CC6 stores approved direction and unresolved decisions with source revision links and no renewed execution grant. User-authored explicit exceptions survive ranking, reordering, resume and replanning.

## Acceptance and reports

Run focused commands from the packet's isolated checkout; files named below are created by the relevant packet:

```sh
npx vitest run --no-file-parallelism src/ui/automation/agentRun/project src/ui/automation/agentRun/workspace/ApplyRunToProject.test.tsx src/lib/automation/agent/project
npm run test:e2e:agent-run -- tests/e2e/canvas-reply-project-rollout.agent-run.browser.spec.ts tests/e2e/creative-series.agent-run.browser.spec.ts
npm run typecheck
npm run lint
npm run ui:contract:check
npm run agent:parity:check
```

Browser evidence must traverse actual kept-canary → rehearsal → counted queue → review; test 0/1/23/24 other targets, exclusions/overflow, stale heads, source reorder, grayscale and explicit exceptions, corrupted/missing evidence, context loss, interruption and later manual edits. Include keyboard/touch, 390px layout, real GPU pixel comparisons, and crash-boundary restore tests. Adaptation fixtures need unequal exposure, colored lighting, monochrome, intentional warm exception, insufficient neutral evidence and rejected excessive correction; different inputs must produce bounded different decisions or honest exceptions. Prove anchor-only acceptance admits no series mutation; complete-set and individual-subset acceptance execute only the displayed exact decisions. Manifest edits invalidate acceptance, every target preview is inspectable, and a passing thumbnail cannot bypass failed full-size proof. Prove in-session adaptation without CC6 persistence.

CC9/root runs the shared **wave full gate** after integration: `npm run verify:full` (verify/typecheck/lint/build/contracts, complete coverage corpus, both Playwright suites, privacy and bundle checks). Do not redundantly rerun a plain full Vitest pass after full coverage. No budget increase to accommodate dormant code. Each packet report gives commit, changed files, mounted entry evidence, exact counts, commands/results, visual artifacts, authority/digest failures exercised, unresolved limitations and next dependency. Root alone marks the packet complete.


> **DEVIATION (implementation, 2026-09-06):** Packet A starts under the existing ADR 0075 reviewed rollout rather than waiting for unrelated single-photo correction delivery; the owner explicitly dispatched this independent packet. Existing `agentProjectRehearsalHost.ts` did not fence exclusions during an in-flight load/encode and could overlap loads after re-inclusion. The mounted adapter now serializes that work, invalidates generations on selection changes, and renders both before/after faces from one actual Library composite. The bounded sampler preserves straight-alpha samples; only the exact derived nodes run in WebGL, and the sheet remains explicitly approximate. Overflow photos are named but never backfill the frozen first 23.

### CC7-A packet evidence (2026-09-06)

- `ApplyRunToProject` now mounts the actual-recipe sheet on its existing kept-canary route, with keyboard comparison, explicit include/exclude, zero-target refusal, source/currentness revalidation, canonical local rehearsal binding and exact counted submission. CC9 digest integration `9911b2f7` is incorporated: the queue passes the same canonical rehearsal digest to grant and durable scope, and the shared runtime compares both it and frozen target/source/exclusion witnesses. The existing exact recipe/target/head gates remain operative. No adaptation or Morning Review delivery is claimed here.
- Focused Vitest: 7 files / 68 tests passed (existing bridge, sheet, host, new sampler/binding and shared grant/controller). Typecheck and focused ESLint passed. After adding the shared rehearsal digest to submission, the exact mounted queue case passed again in 10.9 seconds and asserts the persisted 64-character digest.
- Real Chromium: the two existing rollout journeys plus `creative-series.agent-run.browser.spec.ts` passed, 3 tests / 21.0 seconds. Actual-source before/after previews matched the independent exposure formula within one sRGB code value, preserved saved source bytes/editor identity, and stayed within 192×96 for the 320×160 fixtures.
- First browser attempt reached desktop previews but timed out after resizing because the existing post-edit marks intentionally put review into the phone peek seat. The corrected scenario uses the shipped marks Keep action before accessing the phone sheet; it then proves exclude/reinclude and exact one-target queue at 390px. No product gate was weakened.
- Central full gate, exception review/restore and adaptive manifests remain separately gated work. Root owns changelog and release status.

### CC7-B review component evidence (2026-09-06)

- The new injected `ProjectSeriesReview` lists every rollout result (up to the existing 23-target cap), orders missing checks before measured findings, and shows saved before/after comparisons without interpreting an empty critic report as Keep. Explicit decisions carry the inspected receipt and exact Library preimage; live runtime rereads and the atomic Library transaction remain the authority boundary.
- Later manual heads, missing saved versions, unavailable comparison faces, pending actions, and non-settled restore journals disable decisions. Unknown promise outcomes remain locked until an explicit successful refresh. Put Back comparisons retain the rollout's archived version; this initial view does not offer repeated swaps.
- Focused contract/component/restore-journal run passed 3 files / 23 tests, including all 12 rows, exact stale preimage submission, incomplete images, later heads, corrupt records, foreign jobs, unknown outcomes and all three non-settled journal states. Typecheck and targeted ESLint passed. The collaborating CC9 Jobs owner mounts this component; no mounted browser delivery is claimed by this component packet alone.

### CC7-B mounted browser evidence (2026-09-06)

With CC9 Jobs mount `518485a1`, the focused `creative-series.agent-run.browser.spec.ts --grep 'mounted Jobs'` case passed (1 test, 6.9 seconds). The fixture creates real Library snapshots and a strictly validated terminal Jobs ledger, then uses the actual Jobs button, lazy review, saved comparisons and Put Back at 390px. The exact previous head returned, the rollout remained archived, and the journal settled. A subsequent manual version on the other result survived refresh and disabled stale Put Back. This is functional recovery evidence, not a model-quality claim or the full-wave gate.

### CC7-C numerical primitives (2026-09-06)

Root ratified these implementation details: statistics use at most 65,536 evenly distributed samples, with the 1,024-valid minimum and 10% coverage measured against that sample domain. The result is a sampled median, not a full-population claim. Full-size postproof independently visits every output pixel, checks unchanged alpha/dimensions and rejects highlight or shadow clipping-share increases above 0.1 percentage point. Neutral-patch lightness compares against the exposure-only rendered patch, isolating the temperature contribution; final clipping still compares against the original target. Explicit exclusions and intentional mood remain higher-priority intent.

The allocation-free D65 helper shares the original formula and matches its output exactly across a 4,096-color RGB grid; the legacy API remains intact. The helper's 30 tests and the 7 bounded measurement/decision tests passed. The latter include insufficient coverage, probable monochrome, neutral evidence, signed-lower temperature ordering, out-of-range refusal rather than clamping, and a full-size clipping defect deliberately absent from all statistical samples. Targeted lint and fresh nonincremental TypeScript passed. These are preparation primitives; adaptive execution and its complete review manifest remain pending integration.

### CC7-C complete preparation and review packet (2026-09-06)

`prepareProjectSeriesV1` uses the injected CC9 render port sequentially, preserves every canonical target including the counted canary, and retains inspectable reference previews for no-ops/exclusions/exceptions. Exact candidate artifacts replace their reference previews. Explicit mood and monochrome skip neutralization; absent patch evidence leaves balance unchanged. Source drift or cancellation releases every token and refuses preparation. Canonical frozen manifests and immutable map views carry inert correlation only; the host privately verifies artifacts and grants execution.

`ProjectSeriesManifest` exposes all rows, exact Exposure/Temperature values, source/group/anchor and intent, and every available preview. Only candidate rows have mutation checkboxes. Canonical digest plus complete candidate-preview availability gates one explicit set/subset acceptance. Anchor inspection grants nothing. Zero targets, changed bindings, missing candidate previews, repeat submission and replaced-view signals refuse. The first intent adapter supports one explicitly confirmed comparable-lighting group and binds the exact saved canary head; it needs no durable CC6 memory.

Preparation and manifest UI passed 10 tests; the intent adapter passed 2 additional tests. Targeted lint and fresh nonincremental TypeScript passed before the separately tested intent helper. Runtime renderer, checked Save Kept Example, Jobs submission and the reachable preparation mount are still being integrated. No adaptive execution delivery is claimed by this preparation packet.
