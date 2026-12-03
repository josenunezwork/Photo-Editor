READY 257820bef

# Pre-mortem

Recorded before implementation, tests, staging, or benchmark execution. Scope is the automatic editor-session count in catalogue Prepare. The explicit 1–8 override, runtime, and image operations are the control.

1. Previously correct photos change. The change only bounds automatic session admission. Compare all 142 default rows with the pinned pre-parallel run, including release decisions, reasons, tiers, exact tone artifacts, journal key order, and independently rehashed output bytes.
2. Offline tests miss the changed path. The 43-mailbox and 99-locker development inputs in the existing census receipt exercise `runCatalogue` and `prepareConcurrency` through the real local CLI. A stub integration test also counts the editor sessions actually created when the flag is left out.
3. A guard refuses an ordinary input. No admission refusal is added for ordinary photos. Test the omitted flag with a six-photo catalogue and confirm completion. Retain the explicit range and its validation before writes.
4. A protected neighbour changes. Preview and native Keep are outside this CLI change. Full output hash equality on the real bank detects any incremental pixel change, including at edges and alongside marks.
5. Bundled changes conceal a loss. Only the automatic cap changes. Run explicit two first and try three only if two fits. Measure the selected default with the flag omitted.
6. A forecast becomes a pass bar. Use the actual sampled 8 GiB aggregate RSS limit on both brands. Report wall time with the integrator's time waiver and no speed claim.
7. Model judgement creates false evidence. This is a local CLI stage with an exact comparison and no model or scoring rubric.
8. Timing or process sampling is misleading. Run one brand invocation at a time under the browser slot with the prior lane's pinned Node and sampled simultaneous process-tree RSS method. Record sample peak, process membership, wall time, and measured session count for each invocation.
9. The default still exceeds memory. Reject any candidate that crosses 8 GiB on either brand, then measure the actual default in both brands. Runtime code and worker payload are unchanged. Prior serial time was 298.78 s summed, with no wall-time ceiling for this salvage.
10. The report is lost or misread. Commit the updated verdict and numeric evidence with explicit paths and give the landing verdict first in the handoff.
11. Held-out paths are touched. Only read exact source paths from the named development receipt and exact prior artifact files. Temporary scripts reject `holdout`, `heldout`, and `engine-baselines` in paths, check path resolution, and use tracked code searches. Never enumerate a fixture root.
12. A green test misses the change. Count `startSupervisedCatalogueEditorSession` calls in the default-route integration test, and require the real CLI to declare the resolved and requested counts for each brand. Preserved explicit concurrency tests must still observe overlapping calls.
13. The lane grows beyond one deliverable. Keep the work to the default, its operator documentation and receipts. Both typechecks, catalogue coverage and saved-Look pin check are required. The packed engine path does not execute this code.
14. Browser ports collide or survive the run. Existing supervised editor sessions bind ephemeral loopback ports. The measurement harness checks process-tree cleanup after each command. No separate Vite or interactive browser instance is needed.
15. Paid artifacts are lost. No paid request exercises this local route and no provider call is needed.
16. Opt-in evidence is reported as default. Explicit runs only select the cap. The primary result is from actual default invocations with `--concurrency` absent.
17. Catalogue script types fail at landing. Run `typecheck` and `typecheck:scripts` before READY.
18. Photo-derived artifacts get committed. Stage named source copies and outputs under one private ignored `.tmp/` directory, remove it afterwards, and commit only source, docs, and numeric receipts by explicit path.
19. The saved-Look digest drifts. Run `methodLocalCatalog.test.ts`. Compare real bytes and decisions before considering a digest repin for non-behavioural source changes.
20. Verification walks fixtures. Use explicit test filenames and skip `projectMethodShare.test.ts` and `methodLocalCapabilityParity.test.ts`.
21. A local proof is mistaken for a live engine proof. The actual catalogue CLI run is the affected default route, with loopback-only networking enforced. Ask and provider scoring are outside this change.
22. A broad gate leaks fixture names. Leave `lint:imports`, `verify:quick`, and the full gate to the integrator.

# Outcome

Catalogue Prepare uses one editor session when `--concurrency` is omitted. The CLI help and [argument resolution](../scripts/catalogue/args.ts#L68) describe the default. [The runner](../scripts/catalogue/run.ts#L868) still accepts explicit values from 1 through 8 and passes the resolved count through the existing supervised pool. The [operator manual](../docs/manual/catalogue.md#L79) gives per-brand memory figures and the measured cost of adding a second session.

| Development brand | Photos | Default, 1 session | Default peak RSS | Explicit 2 sessions | Explicit 2 peak RSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mailboxes | 43 | 97.220 s | 4.963 GiB | 66.679 s | 8.459 GiB |
| Lockers | 99 | 193.354 s | 5.663 GiB | 134.372 s | 9.166 GiB |
| **Total or maximum** | **142** | **290.574 s** | **5.663 GiB** | **201.051 s** | **9.166 GiB** |

The two-session trial exceeded 8 GiB on each brand. The ruling called for skipping three if two failed. The default passed the 8 GiB gate with 2.34 GiB of headroom at the highest sampled peak. The integrator waived the 135 s cutoff. The previous automatic four-session trial reached 16.669 GiB and took 169.564 s summed. Its full original evidence remains in `ec34848f0`.

The second session added 3.495 GiB for mailboxes and 3.503 GiB for lockers. The harness sampled the simultaneous RSS sum of the CLI and its observed descendants approximately every 125 ms, including startup and shared pages. The wall times cover the real `catalogue:prepare` entry point on Node 24.20.0 and exclude staging, verification and the npm wrapper. Each pair ran under one shared browser slot. Loopback-only networking and confined writes were enforced by `sandbox-exec`.

Both measured modes matched the pinned pre-parallel baseline on **142/142 manifest rows**, excluding only the real `timingsMs` fields. The comparison includes statuses, release decisions, tier verdicts, reasons and output paths. All **142 output PNGs** were independently rehashed against their baseline files in each mode. Both tone files per brand and the journal key order matched exactly. Source bytes were checked against the census receipt before staging and after execution. Every invocation reported zero provider requests and zero spend.

# What the pre-mortem caught

- The prior free-memory formula used a 2 GiB divisor. The measured second session added about 3.5 GiB to the full command on both brands and pushed each beyond the resource budget.
- The catalogue regression test with the old implementation observed four created sessions and four simultaneous requests. With the new implementation it observes one session and peak concurrency of one, six analyses, six renders, one close, and exact row equality with explicit serial. The real CLI logged `requested auto` and one active session in both default runs.
- Staging revealed that the locker cohort draws from two development folders and that the prior listing order differs from the sorted census IDs. The harness copied only the explicitly named originals, checked their bytes, and preserved the prior listing order before either brand command ran.
- The receipt bank's largest source is 2.682 MP. The default change has no image operation and the rehashed outputs show zero pixel differences across both brands.

# Verification and scope

- `npm run typecheck` and `npm run typecheck:scripts` exited 0 on Node 24.20.0.
- The targeted Vitest run reported **3 files passed, 52 tests passed** in 359.58 s. It covered `run.test.ts` (23), `catalogue.process.test.ts` (17) and `methodLocalCatalog.test.ts` (12). The saved-Look digest stayed pinned.
- The default regression failed against the prior code with four created sessions and four concurrent requests. Each explicit-parallel tone parity case still exercised three simultaneous requests.

The real crash/resume result is inherited from the original lane. It killed the mailbox run after five durable rows and resumed to 43 matching rows. This salvage exercises resume through the catalogue tests and leaves the real SIGKILL rehearsal in the original evidence. No independent visual comparison or interactive UI review was performed for the scheduling change.

Fixture-enumerating tests (`projectMethodShare.test.ts` and `methodLocalCapabilityParity.test.ts`), `verify:quick`, lint, pins, build and aggregate gates are integrator-only. The engine packing guard and paid service suites have no execution path through this change. The local CLI was the live route under test. Ask, saved-Look execution, and paid providers were outside the changed path.

# Decisions

Two sessions crossed 8 GiB on both brands, so one session is the automatic default under the integrator's ruling. The measured timings are recorded under the integrator's 135 s waiver.

The benchmark left all source photos in place and removed its staged copies and derived outputs from this worktree. The [numeric receipt](prepar1-gate.json) records the inputs, session counts, resource peaks, per-row hashes and checks. The implementation is `257820bef` and the receipt and manual are committed together on `cx/prepar1r`.
