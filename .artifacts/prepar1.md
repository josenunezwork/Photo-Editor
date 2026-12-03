BLOCKED: default Prepare took 169.56 s (limit 135 s) and peaked at 16.67 GiB aggregate RSS (limit 8 GiB).

# Pre-mortem (before implementation or runs)

1. Previously correct photos change: caught by fixed-clock serial/parallel artifact tests and the exact 142-source parity gate. No image algorithm or admission threshold changes.
2. Offline proof misses changed execution: tests invoke runCatalogue with supervised-session stubs and count actual concurrent analysis/render calls; the real catalogue replay exercises those same calls. Ask/planner/provider routes are unchanged, so a paid engine score cannot exercise this change.
3. New guards disable ordinary work: no quality guard is added. Invalid concurrency is caught before startup; tests cover valid values and serial CPU preservation.
4. Product/neighbour damage: no pixel operation changes; full output SHA equality in the real gate must prove zero incremental damage, including all exterior pixels. A mismatch blocks qualification.
5. Bundled ideas hide losses: only session scheduling changes; concurrency 1 is the control, automatic default the treatment.
6. Forecast presented as evidence: the 2.2 min/100 estimate remains a prediction; measured identical-input times and the original cohort formula are required.
7. Model judgement fails: no model or subjective judge is introduced. Exact bytes and decisions decide parity.
8. Noisy timing: quiet-machine window after other bank replays required; contention and process-tree RSS reported separately. No quality win claimed.
9. Latency/memory/deadline: bounded 1–8 sessions, resource-limited default, unchanged per-photo deadlines. Startup and aggregate RSS included in real gate; no packed worker text added.
10. Lost/misread report: commit this numeric/text receipt with verdict first in final handoff.
11/11b–d. Held-out exposure: no fixture-root enumeration; exact receipt filenames must identify development sources; batch path guards reject holdout/heldout. Search tracked source with git grep only.
12. Vacuous guard: assert three sessions actually run and overlap, and record analysis-to-render ownership. Baseline must fail these assertions before implementation.
13. Oversized lane: implement one card; missing census metadata or quiet-window evidence remains an explicit qualification blocker, never a fabricated pass.
14. Port collision: supervised sessions already request port 0; no shared fixed-port server needed for CLI scheduling.
15. Paid artifacts lost: no paid step exercises catalogue scheduling; any real-photo outputs remain in ignored .tmp and only numerical receipts are committed.
16. Wrong route measured: default catalogue invocation, flag omitted, is treatment; explicit concurrency 1 is control. No effect claimed for Ask or Method.
17. Script typing fails at landing: both typecheck and typecheck:scripts required.
18. Images accidentally committed: stage explicit code/docs/receipt paths only; generated imagery stays in ignored .tmp.
19. Saved-Look drift: run methodLocalCatalog.test.ts; file guards win over plan if a digest repair needs a forbidden file, report exact conflict.
20/22. Verification enumerates fixtures: do not run broad gate/verify:quick/lint:imports or projectMethodShare/methodLocalCapabilityParity. Integrator supplies aggregate proof.
21. Paid proof bypasses $0 gate: no paid run before full deterministic gate; skip because unchanged Ask/provider route cannot exercise catalogue session scheduling.

Additional scheduling failures and tests:
- Reverse completion changes tone targets/journal order: ordered result reduction and publication slots; raw artifact parity tests.
- A second supervisor pass loses cache ownership: explicit per-session queues; affinity test including selected subsets.
- Publication deadlocks behind a busy worker: workers resolve slots without awaiting publication; reversed completion test.
- Failure leaves unresolved slots or workers: settle all admissions and publication, close every acquired session; startup and publication-failure tests.
- Shared fallback decoder races: serialize cleanSource; test tracks maximum simultaneous calls.
- Clean retention grows without release: per-entry retained byte accounting including mask buffers and removal on take.
- Crash loses completed-but-unpublished rows: preserve row.json before ordered journal append; interruption/resume test and real-brand kill gate.

# Baseline and pending evidence

Assigned checkout cx/prepar1 was clean at entry. Planning handoff says exact batchcensus2 run.json/photos.json locations and decision-cost formula were unavailable; requested those exact paths asynchronously. No photo folders were listed. Corrected card and file guards override the plan; aggregate verify:quick remains integrator-only under the lane rules.


# Outcome and implementation

Implementation revision: `91ce3852679d4e8b83df33737a25c1ee814a0928` on `cx/prepar1`; baseline `283cf55938a3a36d37dbc40e7f6b4894d22c9acc`. The implementation is complete, but this card is **not qualified for landing** under its corrected resource gates. No push or paid request occurred.

- `scripts/catalogue/args.ts:56,68`: strict `--concurrency 1–8` parsing, direct-API validation, and resource-limited automatic default.
- `scripts/catalogue/run.ts:1020`: bounded supervised session ownership, all-settled startup/cleanup, and resource/startup log.
- `run.ts:1086`: serial shared mark cleaner and per-item retained-buffer accounting, including grown masks.
- `run.ts:1133,1181`: supervised tone analyses with session affinity; results and comparable-view approvals reduced in planned order.
- `run.ts:1263,1334`: private per-row work, explicit affinity queues, input-ordered snapshot/journal publication, fatal-error draining, and unchanged serial admission for concurrency 1 / CPU separation.
- `scripts/catalogue/run.test.ts:719`: adversarial completion order, raw artifact parity, affinity, defaults, invalid values, row errors, startup/cleanup, subset, no-tone, CPU, publication interruption, exact resume, and fatal-row draining tests.
- `docs/manual/catalogue.md:79`: flag/default, memory resource calculation, CPU escape, conditional cache eligibility, and persistence semantics.

The mechanism benefits any catalogue whose independent editor analyses/renders dominate elapsed time. It adds no photo-specific threshold, prompt, quality rule, provider route, or image operation; Ask and saved-Look execution remain unchanged.

# What the pre-mortem caught

1. No incremental pixel or release regression appeared: 142/142 sources matched across baseline, final serial and final default; every encoded output was independently rehashed.
2. The replay exercised the changed `runCatalogue` path on all 142 real photos, with four supervised sessions per default brand invocation. Both tone branches also execute in two six-photo stub cases with three simultaneous requests.
3–4. No new quality guard was added. All decisions/reasons/tiers and output bytes match, establishing zero newly accepted-worse rows and zero incremental product-detail or exterior-pixel damage.
5–8. Only scheduling changed. The 2.2 owner min/100 prediction was not treated as a result: measured saving was 1.7022; the corrected explicit 135-second gate failed. No model rubric was used, and final serial/default runs had no other observed scheduler slot holders.
9. **The resource failure happened:** four complete editor runtimes peaked at 15.14 / 16.67 GiB aggregate RSS. The pool is faster, but its summed 169.56 seconds also misses the 135-second requirement.
10. Numeric receipts, process-tree RSS timelines, per-photo contention measurements and final verdict are committed in `prepar1-gate.json`.
11/11b–d. No fixture directories were listed or walked. Sources were opened only by the exact filenames in the census receipt; all 142 original files were rehashed unchanged after execution.
12. **A weak assertion happened:** initially a reverse-publication mutation affected both compared runs, so equality alone passed. An explicit planned-order assertion fixed that gap; deliberate reverse-publication and wrong-affinity mutations each failed both tone variants. The final test also explicitly observes reverse analysis completion.
13. One card was implemented and measured; no second optimization was bundled to conceal the failed resource gates.
14. Browser sessions used their existing ephemeral ports. The audit initially refused Vite scratch and Chromium native temporary writes before processing any photo; declared worktree cache paths and `MAC_CHROMIUM_TMPDIR` fixed the rehearsal without broadening writes outside this worktree. Chromium documents that macOS-specific setting in [file_util_apple.mm](https://raw.githubusercontent.com/chromium/chromium/main/base/files/file_util_apple.mm).
15–18. No paid call, credential read, image commit, source write, or push. Real photos and generated outputs remain in ignored `.tmp/prepar1-gate`; no 12 MP source was available in the explicitly named bank (maximum 2.682 MP).
19. The saved-Look digest test passed 12/12; no digest or qualification pin was changed.
20–22. Fixture-enumerating and aggregate integration checks were not run. A paid engine check was not launched because the $0 gate failed and the changed catalogue path has no engine planner/provider step to exercise.

Independent review found two additional issues, both reproduced before correction: sparse no-tone selections could all map to one session, and concurrency 1 could admit the next row before a failed journal append settled. The final implementation fixes both; a fatal ENOSPC test additionally waits until the error is reached while another worker is blocked, verifies no early close/publication across the hole, then resumes successfully.

# $0 gate measurements

All commands used the exact `catalogue:prepare` script entry (`vite-node scripts/catalogue/cli.ts`), pinned Node 24.20.0, one shared `browser` slot, and loopback-only outbound networking enforced by `sandbox-exec`. The CLI and descendants could write only declared output and worktree scratch/cache paths; stdout and numeric monitor receipts were declared harness outputs. The npm wrapper itself was excluded symmetrically from timing. The baseline used an isolated import-rebased export of the pinned pre-change `run.ts` inside this worktree, never a modified main or sibling checkout.

The census's removed temporary listings were reconstructed as one-photo listings from its exact metadata and `prepareSpec`. This limitation did not change outputs: all 142 baseline PNG hashes also match the original census PNG hashes. The staged source bytes match every census SHA-256. The original receipt paths are in `prepar1-gate.json`.

| Brand | Pre-change serial s | Final serial s | Default (auto N=4) s | Default peak aggregate RSS | Per-photo elapsed contention median / p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mailboxes, 43 | 98.571 | 100.139 | 53.674 | 15.140 GiB | +924 / +1882 ms |
| Lockers, 99 | 197.001 | 198.637 | 115.889 | 16.669 GiB | +1085 / +2830 ms |
| Total | 295.571 | 298.775 | **169.564** | maximum **16.669 GiB** | per-brand distributions retained |

- **Identity PASS:** 142/142 rows in each final mode match baseline on all manifest fields except genuine `timingsMs`. Status, release, tier verdicts, reasons, paths and output hashes are unchanged; raw tone plan/reference files and journal key order are identical. Zero errors, provider requests, spend, newly accepted-worse rows or incremental damage.
- **Write confinement PASS:** sandbox-enforced output/scratch boundaries, with original and staged source hash checks. Chromium's attempted persistent crash-report writes were refused; no writes outside the declared targets succeeded.
- **Time FAIL:** 169.564 s > 135 s. No competing heavy slot holders were observed in the final serial/default window; keepsize2 and fixsrcsize had finished their replays.
- **Memory FAIL:** 17,897,816,064 bytes > 8,589,934,592 bytes. This is the maximum simultaneous sum of CLI/worker/browser descendants, sampled about every 100 ms, including startup; it counts shared pages as RSS requires. Peak membership and full aggregate timelines are retained, not sums of unrelated lifetime maxima.
- **Real crash/resume PASS:** SIGKILL after exactly K=5 durable mailbox rows; no tracked child remained. Three completed unpublished row attempts existed before that point. `--resume --concurrency 1` produced all 43 rows, matching uninterrupted serial decisions, hashes, raw tone files and exact journal order; only real timings differ. The fixed-clock unit tests prove raw manifest byte equality for resume at concurrency 1 and 3.
- **Integration verification PENDING:** `verify:quick` is forbidden to this lane and no merged-tree receipt was supplied. It is not reported as passed.

The contention measure is default minus serial `row.timingsMs.total`, including tone and row elapsed work. It includes shared-clean waiting; dispatch/affinity waiting was not separately instrumented. All per-photo values, including negative deltas, are retained.

Default startup: 5.168 s mailboxes / 5.206 s lockers. Whole-set learning plus serial clean checks: 18.805 s / 51.785 s. The hardware had 18 available CPUs and 14.72 / 15.34 billion free bytes at the respective default starts; the specified calculation correctly selected four sessions. The default was not reduced to hide the failure.

# Owner time and route scope

Decision-cohort all-stage owner min/100: **34.9419 → 33.2397**, a measured **1.7022** saving. The original 82-photo cohort and allocation weights are unchanged: mailbox weight 1; locker weight 0.4505699424431973, reproduced exactly from the saved per-photo Prepare proxy. Hold cost remains **26.2195 min/100**; only paired Prepare execution time was substituted.

Method-only: **about 18.2 min/100**, unchanged judge estimate, not remeasured here.

Prepare route wall time: **298.775 → 169.564 seconds / 142 photos** (final serial → shipped automatic default). These timings describe the default catalogue route; Ask has no effect from this change. The failed card cannot be called a qualified speedup or a route to 15 owner min/100.

# Verification, visual evidence, and decisions

Commands and actual summaries:

- Before implementation: slot-limited `npx vitest run scripts/catalogue/run.test.ts -t 'parallel prepare|prepare concurrency' --no-file-parallelism`: **4 failed, 7 skipped**. Failures asserted one session instead of three and unsupported flag, not compiler/import errors.
- Independent review regressions before correction: **2 failed, 19 skipped** (sparse selection and serial failure admission).
- Final full targeted run on Node 24.20.0: `npx vitest run scripts/catalogue/run.test.ts src/lib/automation/generalImage/methodLocalCatalog.test.ts --no-file-parallelism`: **2 files passed; 34 tests passed** (22 catalogue + 12 digest), **112.80 s**. After tightening only the fatal test's synchronization, that test passed alone again (**1 passed, 21 skipped**, 2.52 s total).
- `npm run typecheck`: PASS. `npm run typecheck:scripts`: PASS. `git diff --check`: PASS.
- Reverse journal-order mutation: **2 failures**. Wrong-affinity mutation: **2 failures**. Both were restored before real replay and commits.

Viewed the complete 1000 × 1000 default outputs for mailbox 01 (released engraving/lock), mailbox 40 (held product with retained badge), and locker 01 (released vents/handles/thin feet). Their bytes equal baseline and census outputs; this is preservation evidence, not a new visual-quality claim. No UI layout changed, so no interactive UI screenshot or retired Playwright suite was run.

Decisions:

1. The file guards and corrected card win: `editorSession.ts`, `batchSupervisor.ts`, image algorithms, provider policy and default resource formula remain unchanged. The integrator owns ADRs, changelog, PLAN, docs indexes, pins, lint/build and `verify:quick`.
2. Corrected the plan's planned-index fallback to selected-index distribution only for photos with no analysis affinity, because a sparse selected set can otherwise use one session. Recorded analysis ownership still wins for every analyzed photo, independent of selection or completion order.
3. Kept an inline serial process/publish loop whenever effective concurrency is one. This preserves the original first-failure admission boundary and CPU checkpoint behavior, while multi-session workers never wait for ordered publication.
4. Did not change the acceptance limits, lower default N, or claim cache hits after a worker restart/eviction. The default's measured memory/time failure is an acceptance result, not an excuse to silently widen this card.

# Undone, guarded scope, and handoff

The card's **135 s / 8 GiB acceptance remains unsatisfied**. There is no broken test or stale saved-Look pin to waive. A follow-up needs an explicitly wider implementation card for the duplicated worker/editor hosting cost—particularly `startCatalogueEditorSession` in `editorSession.ts` and `PersistentPhotoWorker.start` in `batchSupervisor.ts`, both read-only here—or an owner-approved change to the resource contract; neither was changed. Any solution must repeat parity, resume, exact default timing and aggregate RSS gates.

No spec/ADR/index was edited to relabel a failure as success. The exact outstanding specification requirements are GO 4 gates (b) ≤135 s, (c) ≤8 GiB, and integrator gate (e) `verify:quick`. No paid score was run. `projectMethodShare.test.ts`, `methodLocalCapabilityParity.test.ts`, `lint:imports`, pins, build and gate remain integrator-only under the fixture-walk/file-ownership rules. No full paid-engine suites were run because no paid-engine/consent/spend/Keep path changed.

Commits: `1abc4e5ce` failing-first contract; `3b9d7f718` initial implementation/docs; `91ce38526` reviewed serial/sparse corrections. The final evidence commit follows this report. All spawned sessions/processes were stopped; scheduler test/build/browser/bench slots were empty after the last run. No push.
