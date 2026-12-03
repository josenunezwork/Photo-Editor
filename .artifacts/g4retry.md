READY 6385e73ee

## Pre-mortem and what actually happened

The pre-code checklist is committed in `lanes/_premortem.md`, section “g4retry — verified empty reply retry”. Its 22 cases cover unchanged successful pixels, wire-path reachability, exclusions, exact accounting, one retry, stale allowance, disclosure, latency, fixture isolation and lost evidence. No live or paid call was made, no held-out names or content were inspected, and no image is committed.

The anticipated evidence-path problem occurred: the plan's worker-refusal fixture did not reach paid generation on this base. The controller fixture now supplies a measured local-removal shortfall and records the real floor trigger, paid dispatch and ledger-read counts. The anticipated historical-evidence mismatch also occurred: pc6safe 0534 originally settled upper-bound, not actual; its current-parser empty envelope is reconstructed from saved usage. The full required suite had one shutdown admission failure; isolated current and frozen-runtime-baseline runs both pass, so its cause remains unattributed.

A process-status command unexpectedly printed a session messaging token from a process title. It was not requested, copied to a file or committed; command-line process listings were stopped. No provider credential was read or used.

## Scope, commits and mechanism

Base: `6fc24667d50fbb96d7ad2a6d17c883cc15245269`, branch `cx/g4retry`, assigned checkout only. The plan referenced an older base; the corrected card and judge's file guards governed implementation. The later owner ruling explicitly required disclosure copy, so the relevant copy modules and their tests are included. No planner, worker Python, protocol, composition, pixel-lock, Keep or local-method implementation changed.

- `08e30986d`: pre-mortem and exact verified-empty predicate/tests.
- `86dec2ad0`: settlement handoff, fresh ledger admission, one retry, real controller cases and disclosure.
- `6385e73ee`: production catalogue cascade and replay-safe ledger admission/tests.

`paidActionDisclosure.ts:18` admits only sent, invalid, actually billed, zero-output errors with the allowed envelope/count diagnostic and finish reason. `generalImageSpendLedger.ts:690` preserves that classified error after settlement; `generalImageProgramTask.ts:1117` refreshes the worker ledger, checks task/assignment allowance and liveness, then releases the turn slot only for an admitted retry. Its second failure is terminal.

`generatedCleanPlateSpend.ts:15` verifies CLI empty replies. Its `admits` function at line 52 is shared by live generation and ledger replay; attempt 2 requires the first positive actual settlement to carry explicit verified-empty evidence. `catalogueRemovalCascade.ts:165` invokes that retry once and records both charges. Existing four-argument ledger callers, including `generatedCleanPlateCli.ts`, retain their API; script typecheck passes.

This general mechanism recovers provider empty replies on paid calls that already dispatch. It applies to any eligible photo/request on the normal Ask and catalogue cascade paths, without photo-specific thresholds or wording. It makes no C01–C10 quality-gain or recovery-probability claim. Retried calls add approximately 20 seconds according to historical estimates; this lane did not measure live latency or the predicted +$0.005 average cost.

## Failing-first and guard reachability

Initial predicate run: 54 expected failures before implementation. Initial ledger run: 3 expected failures. Initial controller run: 2 expected failures. Initial disclosure run: 2 failures, 13 passes. Existing terminal-failure policy cases around original lines 2029/2052/2090 were left unchanged; only imports and new cases were added to that file.

The final real-controller file has 48 passing tests, including ten person-mask crop cases and five full-frame cases. Crop cases record floor-trigger and dispatch counts, exercising `createGeneralImageProgramTask`, actual settlement and `syncFromWorkerLedger`; no controller/flow/spend implementation is stubbed. Tests cover two empties, insufficient allowance, safety, unavailable or insufficient fresh ledger, shared image budget and task-cap exhaustion. Full-frame $1.50 cap dispatches exactly once. Successful crop retry records 15,077 + 47,000 micros, two receipts and the exact retry journal line.

Six production `tryCleanPlate` cases exercise the actual cascade, preparation, registration, finalization and ledger, with mocked provider replies only. They cover successful retry, terminal second empty, safety, upper-bound, zero charge and cap rejection; outside-draft writes remain zero.

21 deliberate mutations were detected: 14 predicate exclusions, five ledger admission guards, task retry budget and fresh-worker-ledger readiness. An isolated Vite loader replaced one condition at a time, logged each loaded mutation and asserted the tracked source hash stayed unchanged. Restored execution passed all 123 predicate/ledger/controller tests. Counts and individual failing summaries are in `g4retry/mutations.json`.

## Zero-dollar saved-response replay

`g4retry/replay.json` records the exact results. Named inputs live under `/Users/josenunez/.gimpshop-tools/paid-receipts/`; no fixture root was walked. The real Gemini adapter received mocked fetch replies and the real Ask controller ran with an in-memory worker ledger. A planted central edit avoided no-op rejection; it was not an original source-photo quality evaluation.

- remwire `04-shadow-04` then `05-periodic-27`: two dispatches, two receipts, 15,077 + 46,644 = 61,721 micros, one retry journal event. Output hash equals the one-call 05 result exactly; zero outside-mask byte changes.
- All five saved non-empty replies (01, 02, 05, 06, 07): one dispatch each. Frozen base versions of both changed runtime modules were loaded and logged; all five output hashes, charges and dispatch counts match. Accepted-worse = 0; product-detail changed bytes = 0; outside-mask changed bytes = 0.
- Saved HTTP 400 replies 03 and 08: one dispatch each, zero charge, no draft. The replay planner returns a terminal answer on repair instead of requesting another unrelated operation.
- CLI 0534 followed by 0180: 32,547 + 51,357 = 83,904 micros. A 136,779-micro second reservation is admitted at cap 169,326 and denied at 169,325. A third reservation is denied; reopened ledger state matches; the saved successful JPEG is returned unchanged.
- Historical pc6safe ledger reopens unchanged: cap 402,892, settled 351,027, five attempts, no open reservation.

CLI evidence limitation: 0534 raw provider JSON was not retained, so the empty envelope uses its recorded usage through today's parser. 0180 uses its recorded actual charge and saved JPEG because the historical ledger lacks modality breakdown. This is reconstructed-envelope/recorded-reply proof, not a verbatim raw-response pair. The generic 52-case instruction provides no additional named inputs for this card; this receipt reports only the eight named remwire replies and the specified CLI pair.

## Verification

All heavy commands used the shared test/browser slot. Exact numeric results are in `g4retry/verification.json`.

- `npm run typecheck`: pass. `npm run typecheck:scripts`: pass.
- Entire `src/automationRuntime/generalImage`: 53 files, 756 passing tests.
- Entire `scripts/generalImageWorker`: 153 files, 2,029 passes and one initial failure, described below.
- Eight touched/compatibility files outside those folders: 133 passes. Combined command: 214 files, 2,918 passes, one failure, 284.49 seconds.
- Isolated `service.stopSettlement.process.test.ts --maxWorkers=1`: 16/16 pass, 4.43 seconds. Same file with the two frozen base runtime modules: 16/16 pass, 4.38 seconds. The initial graceful-shutdown test got HTTP 409 rather than 200 while admitting its task. Baseline reproduction: no; cause not established. No assertion was weakened. This is assembled passing evidence, not a claim that the original combined run was green.
- Restored predicate, ledger and controller run: 3 files, 123/123 pass, 5.66 seconds.
- `npm run engine:guards -- packing`: 2 files, 11 pass, 14 intentionally filtered/skipped. No packed worker code changed; no new payload headroom is consumed.
- One production Send Card browser harness at 1440 × 900: retry disclosure visible, mouse expansion and keyboard Enter toggle pass, no browser errors. `g4retry/browser.json` records it. This was a component harness, not a complete live-engine user journey; the private Vite server and browser were stopped.

Raw development logs and replay harnesses remain under `.tmp/g4retry/`; only numeric/Markdown evidence is committed. Browser image stays ignored. `git diff --check` passes.

## Decisions and integrator follow-up

1. Under the owner's O1 ruling, a retry is bounded by the task cap and assignment allowance, not the first per-action hold. Settled-plus-held may briefly exceed $0.15; disclosure mentions one retry and both calls retain receipts.
2. A positive actual CLI settlement alone is insufficient evidence of an empty reply. The persisted verified-empty marker prevents successful historical calls from gaining retry authority during replay.
3. Fresh worker-ledger failure cannot authorize retry from cached state. The turn slot is returned only after all retry checks admit the second call.

The integrator should record the verified-empty exception to the settled-no-image-terminal rule and these decisions in its ADR; this lane intentionally writes no ADR/index/changelog/PLAN entry. No spec file was left needing a code repair; the external plan needs its base revision, historical 0534 status and fixture-routing assumptions corrected as described above.

`verify:quick` was not invoked because it expands to prohibited lane-wide lint and `test:fast`; its two typechecks and required scoped tests were run explicitly. Lint, pins, build, merged gates and live smokes remain integrator work. The two forbidden fixture-listing tests were not run; no affected local-method pin needs requalification. No independent 12 MP photo-quality, native Keep visual, live probability or latency claim is made because this change controls retries, not image algorithms.

Land with or after Item 1 per the judge's dependency. The active assigned worktree is retained for the integrator to harvest and prune; no main or sibling checkout was modified, no push occurred, and no lane-started background process remains.

Co-Authored-By: Codex <noreply@openai.com>
