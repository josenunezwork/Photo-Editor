# CC8 — Experience and release evidence

Program: [Creative Continuity](north-star-creative-continuity.md). Its wave schedule, shared ownership and central release gate govern this spec.

Status: proposed implementation handoff; no implementation, browser run, timing result, or human study claimed. Planning snapshot: clean `/private/tmp/creative-session-plans`, `f69f12b6` (2026-09-06). Revalidate source claims at implementation time and record dated deviations here.

## Read first and order

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, `docs/agents/e2e-discipline.md`, `docs/agents/verify-baseline.md`, `docs/agents/bundle-audit.md`, `tests/runner/README.md`, then the merged CC contract and applicable implementation packets. Contract/schema merges before dependent browser implementation. CC8 works alongside each wave in its own checkout; CC9 integrates after packet checks. No two writers share a checkout.

## Why and goal

The evidence gap is concrete: `docs/benchmarks/agent-task-success/README.md:8–19` excludes subjective quality and release claims. `src/lib/automation/studio/lab/labBlindReview.ts:53–83` distinguishes shipped-renderer images from inadmissible lab glyph-coverage renders. `docs/agents/e2e-discipline.md` records actual pointer-capture, focus, mask-orientation, and phone-overlay failures that synthetic events missed. `tests/runner/README.md:3–7` requires fresh worker/process isolation. These establish boundaries, not a measurement of the proposed experience.

Goal: prove the continuous first-result/first-correction path preserves the decisions it promises, then measure whether people prefer the resulting work and effort to current Canvas Reply. Report unsupported claims honestly; do not reshape fixtures to make a baseline pass.

## Ownership and coordination

| Owner | Exclusive responsibility |
|---|---|
| Packet implementer | Co-located module/component/parser/numerical tests beside its owned production files; exact parameter and mutation semantics. |
| CC8 | Proposed `tests/e2e/cc-first-correction.agent-run.browser.spec.ts`, `cc-instruments.agent-run.browser.spec.ts`, `cc-visual-planner.agent-run.browser.spec.ts`, `cc-series.agent-run.browser.spec.ts`; proposed `tests/creative-session-lab/` study protocol, render manifests, and scoring/report apparatus. No production edits. |
| CC9/root | Shared fixtures, `tests/e2e/helpers.ts`, new shared `tests/e2e/cc-fixtures.ts`, existing shared specs, Playwright/Vitest configs, package scripts, all chunk registration files/tests, PLAN/CHANGELOG/spec index, integration checkout and release report. CC8 submits concrete patches/requirements; CC9 alone applies them. |

You are not alone: preserve sibling edits, reuse agreed seams, and request ownership transfer before editing outside this table. Do not create a second taste ledger or change existing benchmark scores. Lab files needing automated tests require CC9 discovery registration. Proposed browser filenames deliberately end `agent-run.browser.spec.ts`; a bare `cc*.browser.spec.ts` is silently uncollected by current configs.

## Fixtures and wave exits

CC9 freezes a fixture manifest with source/license, dimensions, orientation, color space, alpha, raster/mask resources, accepted-region bytes and hashes. Use a small asymmetric numeric image with top/bottom markers, saturated patches, transparent edges, a feathered region and its complement; retain one full-resolution portrait with fine boundaries for GPU/resource assertions. Use participant-authorized real photos for quality evaluation. Compact interaction fixtures cannot substitute for full-size resource proof.

| Wave | CC8 named scenarios and required evidence |
|---|---|
| Contract/schema | Packet tests reject unknown fields, non-finite/out-of-range values, wrong source/revision/mask identity, and unaccepted regions; no durable record becomes authority. Freeze preserve semantics and tolerances before rendering work. CC8 reviews a source-to-test map; no browser-credit claim yet. |
| First correction | **CC-F1 First useful frame:** whole-photo audition before region setup, then one accepted region plus preserved complement and continuous correction; preview causes no store/history publication. **CC-F2 Preserve survives correction:** independently measure protected pixels and the unchanged complementary treatment against the correct baseline. **CC-F3 Keep is exact:** committed graph/frame matches the displayed candidate and one declared undo transaction; double activation cannot duplicate it. **CC-F4 Stale and partial:** invalidate while preview/render is pending and inject failure before publication and between resource preparation and publication; no silent partial success. |
| Instruments + alternatives | **CC-I1 One control, bounded effects:** pointer drag and keyboard steps use identical closed clamps; displayed value, candidate fingerprint and committed value agree. **CC-I2 Alternatives remain distinct:** switching twice, cancelling, and correcting preserves selected treatment identity; no unselected branch leaks. Machine difference establishes distinct renders, never meaningful creative variety. |
| Visual planner | **CC-V1 Proposed is not executed:** prerecorded valid/invalid visual-planner responses traverse actual parsers/admission; invented numbers, masks, unsupported operations and stale references refuse as the merged contract requires. **CC-V2 Evidence follows frame:** observations belong to the displayed revision; late responses cannot replace a newer correction. Route-controlled responses prove integration, not live-model quality. |
| References/series + adaptive batch | **CC-S1 Reference stays scoped:** removal/replacement and unrelated photos invalidate binding without changing authority. **CC-S2 Six-photo story:** mixed-light set includes sunset and monochrome exceptions; per-target evidence, explicit counted grant, version availability, stop/resume and failed-target behavior remain truthful. **CC-S3 Restore one result:** restore a failed target without undoing accepted siblings; no partial batch described as complete. |

First-correction exit is independently usable; later waves cannot compensate for its failure. Batch tests begin only after reference/series contracts merge; no pretend per-image adaptation from identical parameters.

## Browser and numerical obligations

Across F1–F4 use real Playwright pointer/touch/keyboard input on desktop and 375×812. Pin target centers with `elementFromPoint` after peek-strip growth, pointer-capture behavior, focus ownership, arrow keys not nudging the canvas, Escape addressed to the owning control, and focus return after Keep/cancel. Capture live announcements before the action; avoid sleeps and DOM-only “render settled” signals.

Prove masks are real data resources, not matching IDs alone: readback orientation, channel interpretation, dimensions, hash/currentness, empty/full masks, feather and complement. The numeric oracle must derive expected output independently of the candidate builder. Check mask composition at document coordinates through real WebGL, with full RGBA/alpha evidence and a documented format-specific tolerance. Define whether “exact” means source bytes, graph invariance, or output pixels; zero-tolerance byte preservation cannot silently become perceptual similarity. If GPU conversion prevents the proposed exact promise, narrow the product promise before release.

Cover RGBA16F and available RGBA8 fallback separately; record actual backend/extensions, and mark unavailable modes unverified. Never claim a software mock proves GPU fallback. Test document switch, user edit, mask replacement, cancellation and context loss while work is outstanding. Assert command/resource counts as well as UI text. Verify native undo/redo, candidate cancel, and existing Instant/review posture interoperability separately; reopening/reload must restore safely or explicitly expire the session, never recover authority from storage.

Load-bearing mutation: in an isolated throwaway checkout, bypass the source-revision comparison at candidate publication. CC-F4 must fail on actual executor entries or document/history change, not just copy. Record exact symbol/line after implementation, command, red assertion, original/restored SHA-256. Restore before further checks; no mutants in the integration tree.

## Execution and central gate

Lane checks are targeted, for example:

```sh
npm test -- --no-file-parallelism <owned-test-path>
npm run test:e2e:agent-run -- tests/e2e/cc-first-correction.agent-run.browser.spec.ts --list
npm run test:e2e:agent-run -- tests/e2e/cc-first-correction.agent-run.browser.spec.ts
```

Paths in these commands are proposed until created. Confirm all new titles are collected. Preserve fresh files, browser contexts, process-sensitive exceptions and credential subprocesses. Do not alter active TSP runner qualification, isolation, fixture precision, sample counts, retries or coverage floors. Each worktree has its own dependencies/cache/server; no HMR writes during browser checks.

CC9 reserves one quiet integration checkout and one heavy-test slot, freezes the wave commit, then runs this existing gate ONCE per wave:

```sh
npm run verify:full
```

At `package.json:15–29`, this expands to `npm run verify`, full serial Vitest via `npm run test:coverage`, both `npm run test:e2e` and `npm run test:e2e:agent-run`, `npm run privacy:inspect:dist`, and `vite-node scripts/check-bundle-budget.ts`. Coverage is the full serial corpus; do not add a redundant ordinary sweep. When diagnosing without coverage, the existing equivalent is `npm test -- --no-file-parallelism`.

Before an Agent/chunk-affecting wave ships, CC9 additionally runs `npm run test:e2e:agent-run:shipped`; run `npm run test:e2e:agent-run:agentic` for an affected agentic artifact. These build artifacts and must run sequentially on frozen source. No billed provider call is authorized by this plan.

Capture complete logs/discovery/outcomes and preserve failures before another config overwrites artifacts. A failure gets targeted reproduction and baseline attribution first; rerun affected gates after fixes, with a fresh complete gate only when integration changes invalidate its coverage. No repeated green sweeps. Baseline/final bundle builds use CC9-scheduled quiet slots; quote all five budget numbers and shape/static-boundary status, respecting the >2 kB escalation and CC9-only registration. No performance benchmarking under fleet load; record invalid/sleep-interrupted timing as invalid.

## Humane experience experiment

After first-correction automation is green, pilot with eight volunteers, 40 minutes maximum each, break/stop anytime. Explain that the system is being tested; obtain consent for recording and image use. Give neutral tasks without interface coaching; record any assistance. Compare current Canvas Reply and candidate on matched photos with counterbalanced order.

Each participant performs two task families in both versions: first useful portrait correction; inviting but believable food; genuinely different portrait directions; coherent six-photo story with exceptions. Run only families implemented in that wave; deferred tasks remain untested. Capture time to first self-identified worthwhile result, required decisions, correction turns, abandonment, constraint violations, final willingness to publish, and reasons for preference. Do not prompt participants to call it magical.

Three independent relevant practitioners review anonymous real final renders against briefs, with ties allowed and no author/model labels. Report per-task preference counts, quality dimensions/spread, all failures and assistance; small pilot findings guide decisions, not population claims. Label capture source: shipped renderer, prototype renderer, lab coverage model, replay, or live provider. Source fixtures and generated scorecards cannot establish aesthetic quality. Never fabricate participants, scores, or a completed review.

## Release report

Report separately: **code complete** (scoped path implemented); **automated verified** (exact commit, collected cases, gate/artifact coverage, backend and gaps); **experience evaluated** (actual participant/reviewer counts, protocol, task outcomes and limitations). Also state publication status independently. Include files changed, commands, mutation result, byte deltas, remaining work and deviations. Missing human evidence does not falsify functional delivery; it does prohibit claiming proven creative quality or a magical user experience.
