# TSP5 — Minutes off the unit corpus: qualified worker scaling and hardware-rendered module browsers

Status: 🟢 Steps 1–3 implemented and measured on 2026-09-09; fresh ordered Acceptance is green. Six source workers and three browser forks meet the primary target; the earlier unreproduced text parity failure remains recorded. Baseline `2399165b` on `main`.
Implementer: Codex, one serial lane in its own worktree. Claude plans and verifies.

Naming note: `tests/runner/qualify.mjs` already uses the string `tsp5-proof-*` and TSP4's final
receipts are named `/private/tmp/tsp5-stop-final-*`; those belong to TSP4's late phase. This file
is the first TSP5 spec. Do not rename the existing strings.

## Read first

`AGENTS.md` (§ Session hygiene, § Test file naming), `PLAN.md`, `docs/agents/verify-baseline.md`,
`docs/agents/spec-authoring.md`, `tests/runner/README.md`, `tests/runner/isolated-projects.ts`,
`tests/runner/qualify.mjs`, `.codex/tsp4-minute-scale-test-runtime.md` (especially "Broad-runner
qualification in progress" and "Final verification and publication boundary"), and the TSP4 GPU
commit `f5e6932d` (`git show f5e6932d --stat`) which moved the Playwright e2e projects from the
headless shell to `channel: 'chromium'` and had to correct one LUT precision oracle to do it.

## Why this lane exists (measured 2026-09-09, `2399165b`, Node 26.3.0, Apple M5 Pro 18 cores, 64 GB)

Matched quiet-ground samples, complete corpus, 1337 files / 16857 cases (16824 pass, 33 skip):

| Command | Wall | Vitest phases | CPU | Max RSS |
|---|---:|---|---:|---:|
| `npx vitest run --no-file-parallelism` (qualified serial threads) | 449.51 s | transform 11.4, setup 6.4, collect 57.5, tests 279.3, env 22.9, prepare 24.1 | — | — |
| `npm run test:parallel` (2 source workers) | 340.36 s | transform 11.3, setup 7.0, collect 62.0, tests 282.8, env 24.9, prepare 25.9 | 872.98 user + 105.36 sys | 1,472,593,920 B |

Since TSP4 measured 1079 files / 14290 cases the corpus grew by 258 files (RF1/RF2/CP), which is
why the serial figure is 449 s and not TSP4's 265 s. Three facts set the ceiling:

1. **Two source workers on an 18-core machine.** `withTwoSourceWorkerProjects` pins
   `threads: { minThreads: 2, maxThreads: 2 }` and refuses every CLI worker override by design.
   Only 2 of 18 cores run source tests; per-file `collect` + `environment` + `prepare` (≈113 s
   summed) parallelise with the tests themselves. TSP4 chose 2 for RSS reasons on an unstated
   memory budget; this machine has 64 GB and the whole 2-worker run peaked at 1.47 GB.
2. **The process-boundaries fork group runs one file at a time**, and it holds the five slowest
   files in the corpus. Per-file durations from the JSON reporter (serial run):

   | File | Duration |
   |---|---:|
   | `src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts` | 53.6 s |
   | `src/ui/canvas/agent/cp11MaskedRegions.parity.browser.test.ts` | 37.0 s |
   | `src/ui/canvas/agent/creativePartnerCandidateAdapter.parity.browser.test.ts` | 21.1 s |
   | `src/ui/canvas/creativePartner/series/seriesNativeHost.parity.browser.test.ts` | 13.2 s |
   | `src/engine/Compositor.adjustmentMasks.parity.browser.test.ts` | 12.8 s |
   | `scripts/ai-treatment-run.test.ts` | 12.4 s |

   The top 50 files are 81 % of summed test time; `src/ui/canvas` alone is 139 s of 279 s.
   Every one of the 19 `*.browser.test.ts*` files starts **its own** Vite server on port 0
   (`src/test/moduleBrowserServer.ts`) and **its own** Chromium via `chromium.launch(...)`; they
   share no port, no server singleton and no fixed-name channel. Nothing in their contract
   requires them to be serialised against each other.
3. **Those module-browser tests render on SwiftShader.** Every `chromium.launch` call in the 19
   files uses the default Playwright headless shell (`headless: true`, no `channel`). TSP4 proved
   on this exact machine and Chromium 149 that the shell selects SwiftShader while
   `channel: 'chromium'` selects ANGLE Metal on the M5 Pro, and measured full-size witnesses
   dropping from 18.4 → 11–14 s and 35.5 → 8.6 s wall, with CPU falling 5–25×. The cp11 3 MP
   cases (5–7 s each, 20.9 s and 16.2 s for the masked-regions pair) are the same shape of
   workload. Installed browsers under `~/Library/Caches/ms-playwright` already include
   `chromium-1234` alongside `chromium_headless_shell-1234`; no download is needed.

## Goal

> **DEVIATION (implementation, 2026-09-09):** Step 1's “19 call sites” is 19 files but
> 24 executable launches. Baseline `3bf451e8` locations: `creativePartnerCandidateAdapter.parity.browser.test.ts:15,582,659,695`,
> `seriesNativeHost.parity.browser.test.ts:9,107`, and
> `creativeStudioCanvasArtifactHost.parity.browser.test.ts:14,147` account for the extra calls.
> All 24 now use the opt-in helper; the two census launches retain their GC and precise-memory
> arguments. No oracle, tolerance, fixture, skip or lifecycle is changed.

> **DEVIATION (implementation, 2026-09-09):** The installed lock selects Chromium revision
> **1228**, version **149.0.7827.55**, in `node_modules/playwright-core/browsers.json:4-16`.
> Revision 1234 is also installed but is not the revision this dependency uses. The existing
> full Chromium and shell 1228 artifacts are used without a download or dependency change.

> **DEVIATION (implementation, 2026-09-09):** The TSP4 LUT precedent corrected production
> interpolation, not just an oracle: `git show f5e6932d` changes `Texture3D` to NEAREST sampling
> and `lut3dFragmentShader` to exact texel fetches with high-precision interpolation, retaining
> the numerical bound while expanding the browser oracle. TSP5 makes no such product change;
> any Metal discrepancy must remain explicit and cannot be made green by a tolerance edit.

> **DEVIATION (implementation, 2026-09-09):** Vitest 3.2.7 cannot assign a fork capacity to an
> individual project. Its installed `coverage.DfSpMS-b.js:2608-2631` reads root `maxForks`, and
> `cli-api.DVe0nWUx.js:5738-5748` serializes only project `singleFork`/`isolate`. The proposed
> two-project split would therefore either remain serial or parallelize the exclusive files.
> The candidate design instead uses one browser bucket and a distinct ordered singleton project
> for every remaining process-boundary file, with fresh forks and no `singleFork` reuse.
> This design is subject to its own matched measurement and qualification before acceptance.

> **DEVIATION (implementation, 2026-09-09):** Port-0 servers do share a Vite optimizer disk cache:
> `src/test/moduleBrowserServer.ts:20-28` uses the same root without setting `cacheDir`.
> Independent origins do not prove independent optimizer state. This existing helper is outside
> the lane's file ownership, so a bounded ownership addition for per-server cache isolation and
> cleanup was requested before Step 2. No cache-helper change is authorized or implemented yet.

> **DEVIATION (implementation, 2026-09-09):** The ten historical refusal probes are not maintained
> by the existing `tests/runner/qualify.mjs:31-58`; it contains seven isolation/native-load
> scenarios and never loads the production alternate config. Step 3 must add maintained CLI
> and pin-mode refusal probes as well as generalizing the peer proof; historical receipts alone
> cannot qualify the new worker count.

> **DEVIATION (implementation, 2026-09-09):** The exact Acceptance `vitest list` command counts
> test-case output, not files. Installed `cac.BfaZ95xE.js:1433-1456` calls `ctx.collect` unless
> `--filesOnly` is supplied. The binding command will run unchanged; an additional file-only
> listing and exact JSON file/case/status comparison establish the 1,337-file invariant.

Take **at least 120 s** off `npm run test:parallel` (340.36 → ≤ 220 s) with identical outcomes
(1337 files, 16824 pass, 33 skip, same identities), and report the serial canonical command's
change as well. Stretch: ≤ 150 s. If the graph honestly stops short, report the number reached
and the mechanism that caps it — never widen tolerances, drop cases or weaken isolation to hit it.
CPU may rise (more concurrency); report it. Reported max RSS may rise; report it, and refuse any
configuration whose peak exceeds 16 GB on this machine.

## Constraints (numbered; each is something an implementer could break without noticing)

1. **Every TSP4 isolation contract stands.** Fresh worker per file, `isolate: true`, never
   `singleThread`/`singleFork`/`isolate:false`, the `--no-addons` execArgv and the native-addon
   guard on every thread, forks for `.browser`/`.process`/`.lint`/`scripts/**`/provider/security/
   the two build-tool tests. Do not remove a fork exception because it passes in a thread.
2. **CLI worker overrides stay refused.** Worker counts are declared in the config/qualification
   files and proven by `qualify.mjs`; `--maxWorkers`/`--minWorkers`/`--maxConcurrency`,
   `--pool`, `--poolOptions`, `--isolate`, `--sequence`, pin-regeneration env modes and
   unqualified runtimes/locks/platforms keep refusing exactly as today (extend the ten refusal
   cases rather than shrinking them).
3. **The two fixed-name `BroadcastChannel` mounts** (`AutomationPanel.agentCommands.test.tsx`,
   `AutomationPanel.mcpInbox.test.tsx`) must never run concurrently with another file that opens
   the same channel name. If you add any concurrency inside the process group, grep for
   `new BroadcastChannel(` across `src/**/*.test.*` and `src/test/**` first and keep every
   fixed-name user exclusive. `scripts/**` tests that spawn Vite children, bind ports or touch
   the working directory stay exclusive (one fork at a time) unless each is proven port-0 and
   cwd-clean; do not spend the lane on proving them — the browser files are the prize.
4. **`npm test`, `npm run test:coverage`, `verify`, `verify:full` and the serial canonical
   command keep their current scheduling and semantics.** npm scripts are additive-only
   (AGENTS.md). `test:parallel` is the command being sped up; if you must add a script, add one,
   never rewire an existing one.
5. **Coverage floors, groups, includes and `processingConcurrency: 1` are untouched.**
   `npm run test:parallel -- --coverage` must still pass all 28 floors.
6. **Hardware channel is opt-in per launch helper, not a global.** Introduce one shared helper
   (suggested `src/test/moduleBrowser.ts` → `launchModuleBrowser()`), route the 19 files through
   it, and keep a documented per-file escape back to the shell for a file whose oracle cannot be
   preserved on Metal. Never relax a pixel tolerance, never force an OS-specific renderer flag,
   never route a failing parity to software to hide a discrepancy (TSP4's LUT rule). If a file's
   parity fails on Metal, keep that file on the shell, record the counterexample in this spec as a
   dated DEVIATION, and move on.
7. **One benchmark slot.** Never overlap two full runs, never run a Playwright e2e suite in this
   lane at all (the orchestrator gates those), and check `ps aux | grep -E 'vitest|chrom|playwright'`
   is quiet before every timed sample. Discard any sample interrupted by sleep or a peer process.
8. **Source is frozen while serving.** Measure candidate vs baseline on the same revision of
   every non-runner file; the only diffs between paired samples are the runner/helper changes.
9. **Dependency lock does not change.** No new packages, no Playwright download. If the lock
   changes for any reason, stop and report — re-qualification of `dependency-qualification.json`
   is out of scope.
10. **Report honestly.** Wall, CPU, max RSS, full outcome counts and exact identity equality for
    every accepted step; matched pairs only; no summed-microbenchmark arithmetic.

## Suggested design (deviate with measured justification recorded here as a dated DEVIATION)

Three steps, landed in this order, each with its own matched pair. Stop early if a step's
measured ceiling is below the bar and say so.

**Step 1 — Hardware channel for module-browser tests.** Add `launchModuleBrowser()` that calls
`chromium.launch({ headless: true, channel: 'chromium', args: [...] })` with the existing
`--enable-webgl --ignore-gpu-blocklist` args preserved where a file passed them. Replace the 19
call sites. Run the 19 files alone (serial) before/after; then run the full `test:parallel` pair.
Expect the cp11/creativePartner/seriesNativeHost/Compositor files to fall by roughly half or
better. Watch for oracles that assert exact hardware-interpolation values (grep `texelFetch`,
`LINEAR`, `toBeCloseTo(`, tolerance constants in the 19 files); TSP4's LUT case is the pattern.

**Step 2 — Concurrent independent browser forks.** Split the current `process-boundaries` project
into two ordered projects: `independent-browsers` (the `*.browser.test.*` files, `pool: 'forks'`,
`maxForks` = a qualified small number such as 3–4, each file already owning its own port-0 Vite
server and browser) and the existing exclusive group (everything else in `processFiles`, still
one fork at a time, `groupOrder` after). Prove independence by running the browser set at the
chosen concurrency three times with identical outcomes and no port/`EADDRINUSE`/context-loss
noise in the logs. Memory is the constraint to report: each Chromium plus Vite pair costs real
RSS.

**Step 3 — Qualified source-worker count.** Generalise `withTwoSourceWorkerProjects` to a
declared worker count read from `tests/runner/dependency-qualification.json` (suggested key
`qualifiedSourceWorkers`), keeping the name-compatible export and its refusal logic. Extend
`qualify.mjs --two-source-workers` so the handshake proves N simultaneous fresh peers (the
existing fixture is written for a 2-peer acknowledgement; generalise the fixture, do not loosen
it). Measure the full `test:parallel` pair at 4, 6 and 8 source workers; accept the smallest N
whose next step buys under 15 s, and record all three rows. Expect diminishing returns once the
fork groups dominate the tail — that is exactly why Steps 1 and 2 come first.

Optional, only if Steps 1–3 leave the target unmet: let the source and browser projects overlap
(remove the `groupOrder` barrier between them) after proving the browser files never touch a
fixed-name channel, `process.chdir`, or a process-wide env sentinel that a thread could observe.
Record the proof or leave the barrier.

## File ownership

This lane owns: `tests/runner/isolated-projects.ts`, `tests/runner/qualify.mjs`,
`tests/runner/dependency-qualification.json` (new keys only; `packageLockSha256` untouched),
`tests/runner/README.md`, `vitest.parallel.config.ts`, a new `src/test/moduleBrowser.ts`, the
`chromium.launch` call sites in the 19 `*.browser.test.ts*` files (import + call only; no oracle
edits without a DEVIATION), `AGENTS.md` § Test file naming (one sentence if the browser group
gains a name), and this spec. Everything else is out of bounds. `PLAN.md`, `.codex/README.md`
and `CHANGELOG.md` belong to the orchestrator.

> **Ownership extension (orchestrator, 2026-09-09, after the Step 1 checkpoint):** the lane
> also owns `src/test/moduleBrowserServer.ts`, solely to give every server a unique,
> worktree-local, git-ignored `cacheDir` (suggested `node_modules/.cache/module-browser/<pid>-<n>`)
> and remove it on `close()`. The document, alias, middleware and `port: 0` contract are unchanged.
> On the Vitest 3.2.7 fork-capacity finding: before falling back to ordered singleton projects,
> check whether a project-level `test.fileParallelism: false` (or `sequence.concurrent`/`groupOrder`
> with a single-file exclusive project set) keeps the exclusive group serial while the browser group
> runs at its qualified concurrency; record whichever mechanism is proven, with the Vitest source
> path that decides it.

## Acceptance (exact commands, quiet ground, in this order)

```
node tests/runner/qualify.mjs
node tests/runner/qualify.mjs --two-source-workers
npx vitest list --no-file-parallelism --filesOnly | wc -l # unchanged discovery: 1337 files
/usr/bin/time -l npm run test:parallel                  # matched against 340.36 s / 872.98 user / 1,472,593,920 B
npx vitest run --no-file-parallelism                    # serial canonical still green, report wall
npm run test:parallel -- --coverage                     # all floors pass
npm run verify
```

Expected: 1337 files, 16824 passed, 33 skipped, 0 failed on every full run; identity set equal
to baseline (compare JSON reporter output from `--reporter=json --outputFile=<scratch>`); zero
`Using original forks` warnings from the parallel command's own config (the base config's warning
is expected and pre-existing); zero unhandled errors; `docs:check` green after README edits.
Playwright e2e suites are **not** run by this lane.

## Report

Closing summary must contain: the table above re-measured (baseline row verbatim, one row per
accepted step, wall/CPU/RSS/outcomes), the per-file before/after for the six slowest files, the
chosen source-worker count with the 4/6/8 rows, the browser fork concurrency chosen with the
three-repeat proof, any file left on the headless shell and why, every DEVIATION added to this
spec, the exact list of files changed, and the commit SHAs on the lane branch. Say explicitly
which of the 120 s / 150 s targets was met.


> **DEVIATION (implementation, 2026-09-09):** The unchanged Metal browser cohort fails seven
> cases in two files. `cp11ExistingGraph.parity.browser.test.ts` refuses Prepare1 with
> `proof-unavailable` in all three 3 MP RGBA16F S0/S2/S3 all-operation cases and the three
> RGBA16F Gaussian S2/S3 mask variants. `creativePartnerCandidateAdapter.parity.browser.test.ts`
> similarly refuses Preparation 1 for the native Gaussian / RGBA8=false / manual=false /
> protect=false case. The original shell cohort passed the same identities. Per constraint 6,
> both entire files explicitly retain `backend: 'shell'` (all five launches); the other 17 files
> use native Chromium. No numerical cause is asserted from the admission errors alone, and no
> product code, pixel tolerance, oracle or skip changes. The failed cohort is retained as
> `node_modules/.cache/tsp5/step1-browser-after.{log,json,receipt.json}` and has no accepted
> speed claim. Its monitor also misidentified Chromium's own reparented crashpad helpers as peer
> work; subsequent samples exclude crashpad daemons while still rejecting test/browser peers.


## Step 1 measured checkpoint (2026-09-09)

Initial clean lane head: `3bf451e85dfdc23208701aa108a576bd36a48735`, branch `codex/tsp5`.
It differs from `2399165b` only in the spec and its index; runner/product inputs match.
The inherited `node_modules` symlink was replaced with a local APFS copy before serving Vite.
Machine/runtime reproduce the spec: Apple M5 Pro, 18 physical cores, 64 GiB, Node 26.3.0.
The package-lock SHA remains `930e7af12c7a21a50690a9559da9ee6574ef44b9640e546c99c37f101d5f6404`.

| Complete command / stage | Wall s | User CPU s | System CPU s | Max RSS B | Outcomes |
|---|---:|---:|---:|---:|---|
| Fresh canonical serial baseline | 450.62 | 856.55 | 105.42 | 1,457,471,488 | 1337 files; 16824 pass, 33 skip |
| Step 1 parallel before | 340.33 | 871.20 | 105.86 | 1,539,751,936 | identical |
| Step 1 parallel after | 314.90 | 645.19 | 100.82 | 1,521,549,312 | identical |

Matched complete-command saving: **25.43 s (7.47%)**, CPU **977.06 → 746.01 s (-23.65%)**,
reported max RSS **-1.18%**; both runs report zero swaps and no detected interference.
The 16,857-entry sorted `(file, fullName, status)` multiset has SHA256
`19ec5d4f8772c951070493d2a96ed8406bd057881404552f36097cc635f8e0a2` in the serial baseline
and both parallel samples. All 1,337 exact file identities match. This maximum RSS is the
command-reported process maximum, not summed process-tree memory; it remains below 16 GB.

| Six files named by the spec (JSON endTime minus startTime) | Before s | After s |
|---|---:|---:|
| cp11ExistingGraph.parity.browser.test.ts | 54.500 | 54.292 |
| cp11MaskedRegions.parity.browser.test.ts | 37.804 | 23.298 |
| creativePartnerCandidateAdapter.parity.browser.test.ts | 21.821 | 21.317 |
| seriesNativeHost.parity.browser.test.ts | 13.243 | 4.372 |
| Compositor.adjustmentMasks.parity.browser.test.ts | 12.822 | 6.004 |
| ai-treatment-run.test.ts | 11.520 | 11.908 |

The serial browser-only matched cohort passes 19 files / 113 cases plus 32 unchanged skips:
**161.21 → 135.13 s**, CPU **609.84 → 381.41 s**, max RSS
**1,334,509,568 → 1,335,214,080 B**. Exact identities/statuses match. The failed all-Metal
cohort is rejected; its missing successful proofs buy no accepted saving. Renderer probes
confirm Chromium 149.0.7827.55, ANGLE Metal / Apple M5 Pro for native launches and Vulkan
SwiftShader for the two explicitly retained shell files.

Typecheck, focused lint on the helper and all 19 callers, and `docs:check` pass.
Source assertions, fixtures, lifecycle, test discovery, scheduling, dependencies and coverage
configuration remain unchanged. Complete logs, JSON outcomes, quiet-process snapshots, time
receipts and renderer probes are in `node_modules/.cache/tsp5/` (`baseline-serial`,
`step1-before`, `step1-after`, `step1-browser-before`, `step1-browser-preserved`, `renderers.json`).
The shell cohort and all full timed samples were uninterrupted and executed sequentially.

**Neither target is met:** the accepted saving is 25.43 s, and 314.90 s is above both the
220 s goal and 150 s stretch. This is not evidence of the eventual scaling ceiling. Browser
concurrency remains one and source concurrency remains two. No 4/6/8-worker samples or
three-repeat concurrent-browser qualification are claimed: the serial step order and the
pending cache-helper ownership boundary prevent accepting Steps 2 and 3 yet.


## Acceptance receipt and remaining boundary (2026-09-09)

Step 1 implementation commit: `4e0046bf7d571d006995ca8cdc68f6779a22bc40`
(`perf(test): use native Chromium for qualified module browsers`).
The following first six binding commands ran in order on that checkpoint, on quiet ground,
with `/usr/bin/time -l` measurements and zero detected interruptions. Each full execution
passed 1,336 files plus one skipped file, 16,824 cases plus 33 skips, and zero errors.

| Exact Acceptance command | Result | Wall s |
|---|---|---:|
| `node tests/runner/qualify.mjs` | all seven scenarios pass, including required negative exits | 4.27 |
| `node tests/runner/qualify.mjs --two-source-workers` | all seven scenarios pass at unchanged count two | 3.81 |
| `npx vitest list --no-file-parallelism \| wc -l` | exit 0; 16824 case lines, per discovery deviation | 167.58 |
| `/usr/bin/time -l npm run test:parallel` | complete corpus green | 314.37 |
| `npx vitest run --no-file-parallelism` | complete corpus green | 431.40 |
| `npm run test:parallel -- --coverage` | complete corpus and all 28 floors green | 391.16 |

Coverage reports 80.68% statements/lines, 85.51% branches, 85.27% functions; user/system CPU
782.20/98.93 s, maximum RSS 3,140,763,648 B, zero swaps. This is a correctness gate, with no
new coverage performance claim. Parallel and coverage each show only the expected imported
base-config fallback warning; no parallel-config fallback or unhandled error occurred.

A supplementary serial sample retains the exact reporters used by the initial serial baseline:
`npx vitest run --no-file-parallelism --reporter=default --reporter=json --outputFile=<scratch>`.
It passes the exact same 1,337-file / 16,857-case multiset and outcome SHA above, in
**427.15 s**, versus **450.62 s** baseline (**23.47 s saved**). User/system CPU changes
856.55/105.42 → 638.20/100.32 s; reported maximum RSS changes
1,457,471,488 → 1,644,216,320 B. The ordinary exact-command acceptance run above is separate
from this matched-reporter comparison. `--filesOnly` supplementation prints **1337** in 0.47 s.
The six slow-file rows above use `(JSON endTime - JSON startTime) / 1000`, not the console
summary's different hook envelope; every input field is retained in the JSON reports.

`npm run verify`, the seventh binding command, passed in **43.06 s** (67.67 user / 4.86 sys;
3,104,260,096 B maximum RSS), including typecheck, script types, lint/imports, documentation,
UI and agent contracts, automation/artifacts, hosted checks and the production build. The
existing Vite chunk-size advisory remains a build warning; no lint warning or error was added.
All seven binding commands are green for this checkpoint. No Playwright e2e suite was run.
All scope and performance statements apply only to Step 1: the two source workers and one
browser fork remain unchanged. 4/6/8-worker rows and three-repeat concurrent browser proof
are **not run**. Steps 2 and 3 have no implementation commits. The requested ownership addition
for `src/test/moduleBrowserServer.ts` remains unanswered; no elapsed time is treated as consent.
The lane does not claim an optimization ceiling or completion of the 120-second / 150-second
TSP5 targets. The safe next step is per-server Vite cache isolation under explicit ownership,
then the measured singleton-exclusive-project browser candidate, then source-worker scaling.

Exact files changed by this lane since inherited `3bf451e8` (the earlier spec-registration
commit's `.codex/README.md` change is not a lane edit):

```
.codex/tsp5-source-worker-scaling-and-browser-hardware.md
src/engine/Compositor.adjustmentMasks.parity.browser.test.ts
src/engine/documentGeometryResources.browser.test.ts
src/lib/automation/agent/creative/candidateCorrectionDocumentV1.advanced.parity.browser.test.ts
src/lib/automation/agent/creative/candidateCorrectionDocumentV1.parity.browser.test.ts
src/lib/automation/agent/creative/candidateCorrectionDocumentV1.provisional.parity.browser.test.ts
src/lib/automation/agent/creative/candidateDerivationDirectionsV1.parity.browser.test.ts
src/lib/automation/agent/creative/candidateDerivationSeriesV1.parity.browser.test.ts
src/lib/automation/agent/creative/cp00GraphHistory.parity.browser.test.ts
src/lib/automation/agent/creative/creativeCorrectionResources.parity.browser.test.ts
src/lib/automation/agent/creative/instrumentDerivationV1.parity.browser.test.ts
src/lib/referenceImages/canonicalization.browser.test.ts
src/lib/text/text.browser.test.ts
src/test/moduleBrowser.ts
src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts
src/ui/canvas/agent/cp11MaskedRegions.parity.browser.test.ts
src/ui/canvas/agent/creativePartnerCandidateAdapter.parity.browser.test.ts
src/ui/canvas/creativePartner/series/seriesNativeHost.parity.browser.test.ts
src/ui/canvas/creativeStudio/creativeStudioCanvasArtifactHost.parity.browser.test.ts
src/ui/canvas/pixelOps/regionTileHistory.maskPrecision.browser.test.ts
src/ui/hooks/useTextInputSplices.browser.test.ts
tests/runner/README.md
```


Final independent review confirms all 22 lane-owned paths, unchanged package lock and coverage
configuration, exact complete JSON outcomes, all 24 preserved launch call sites, and the
reproducibility of the six-file JSON timing formula. No unresolved Step 1 code finding remains.
The final documentation-only receipt does not change the tested helper, callers or runner inputs.
Post-receipt `docs:check` and `git diff --check` are required before its commit.

> **DEVIATION (implementation follow-through, 2026-09-09):** The ownership extension's
> project-level `fileParallelism: false` alternative is also falsified on the installed Vitest.
> `node_modules/vitest/dist/chunks/cli-api.DVe0nWUx.js:7418-7464` copies CLI
> `--file-parallelism` over every project; `coverage.DfSpMS-b.js:2608-2631` reads root fork
> capacity, and `:2674-2680` enqueues all isolated multiple-fork files. A four-file runtime
> probe observed three simultaneous distinct-PID forks despite project-level false. The
> singleton control observed two concurrent browser fixtures, then two non-overlapping
> exclusive fixtures with distinct fresh PIDs. Distinct `groupOrder` values are awaited at
> `coverage.DfSpMS-b.js:3381-3438`. This validates the already-recorded singleton fallback;
> no worker reuse is admitted. Scratch logs and PID intervals: `node_modules/.cache/tsp5/fork-probe/`.

The cache ownership boundary is now explicitly resolved by `7b089640`; the historical
unanswered statements above describe the Step 1 stop only. Step 2 assigns a new `mkdtemp`
cache per server and removes it after close (also on startup failure), retaining the exact
unstyled document, alias, middleware, port 0 and launch/oracle contracts. Its fresh quiet
Step 1 control is **319.60 s / 651.22 user / 101.29 sys / 1,515,372,544 B** versus the accepted
**314.90 s** reference. Exact file identities and the full outcome multiset match the Step 1
SHA. The renewed monitor also samples total descendant RSS every two seconds: this control
peaks at **3,751,837,696 B**. Sampling is a lower-bound observation, distinct from time's
process maximum; configurations observed above the stricter decimal **16,000,000,000 B**
line are rejected. Monitor filtering excludes its own ancestor commands (whose prompt text
mentions Vitest) as well as the already-recorded crashpad daemons; actual peer runtimes remain
refused. Source stays frozen during every run. No dependency or non-runner input changed.

> **DEVIATION (measurement invocation, 2026-09-09):** A positional browser filter appended
> immediately after the npm alias's bare `--file-parallelism` is parsed by installed `parseCLI`
> as that option's string value, so the unchanged strict admission correctly refuses startup.
> The rejected `step2-browser-1` sample executes no tests. Focused npm invocations put the
> explicit `--reporter=default` before the positional filter to delimit the boolean. No script,
> parser or refusal is changed; successful repeat receipts start at `step2-browser-r1`.

## Step 2 measured checkpoint (2026-09-09)

Three qualified browser forks are declared in `dependency-qualification.json`. All 19 browser
files use port-0 private servers; the browser files and `src/test/**` contain no fixed-name
BroadcastChannel, `process.chdir`, or environment mutation. The read-only `CP_PROOF_CENSUS`
lookup and scenario-specific receipt paths remain unchanged. The two fixed-channel panel mounts
remain among 91 exclusive singleton projects, following 1,227 isolated source files and the
19-file browser project. Runtime discovery contains each of the 1,337 exact baseline files once.

| Quiet matched full command | Wall s | User CPU s | System CPU s | Max RSS B | Sampled tree RSS B | Outcomes |
|---|---:|---:|---:|---:|---:|---|
| Step 2 before (fresh Step 1 control) | 319.60 | 651.22 | 101.29 | 1,515,372,544 | 3,751,837,696 | 16824 pass / 33 skip; 1337 files |
| Step 2 after | 267.34 | 722.36 | 132.12 | 1,814,937,600 | 7,961,296,896 | exact same identities and statuses |

The matched saving is **52.26 s (16.35%)**, with CPU **752.51 → 854.48 s (+13.55%)** and
reported process RSS **+19.77%**. Against the accepted **314.90 s** Step 1 reference, the
Step 2 wall is **47.56 s** lower; that historical subtraction is separate from the fresh pair.
Both commands have zero swaps and no detected interruption. Exact full outcome SHA remains
`19ec5d4f8772c951070493d2a96ed8406bd057881404552f36097cc635f8e0a2`.

| Browser repeat at concurrency 3 | Wall s | User CPU s | System CPU s | Max RSS B | Sampled tree RSS B |
|---|---:|---:|---:|---:|---:|
| r1 | 68.38 | 355.34 | 80.58 | 1,242,169,344 | 6,934,806,528 |
| r2 | 70.74 | 364.98 | 82.41 | 1,335,132,160 | 6,989,430,784 |
| r3 | 72.25 | 364.57 | 90.31 | 1,335,525,376 | 6,993,854,464 |

Each repeat has the identical **19 files / 113 pass / 32 skip**, outcome SHA
`8f87010d51432669f91f8f27c40c0a293570bad7a68d4bb927aa45e0f5ac6a9c`.
The temporary reporter observes exactly three active browser modules in all three runs, with
38 start/end records and no residual module or server cache. No `EADDRINUSE`, target-closed,
context-loss, optimizer-cache or unhandled-error noise occurs. The full candidate's JSON case
envelopes retain exclusive ordering after the browser group. The repeated cohort timing is
qualification evidence, not a summed prediction of the whole command.

Typecheck, scripts typecheck, focused lint, `docs:check`, full identity comparison and whitespace
checks pass. Source, assertions, launch backends, tolerance/skip values, dependency lock and all
coverage settings remain frozen. Artifacts are `node_modules/.cache/tsp5/step2-{before,after}.*`,
`step2-browser-r{1,2,3}.*`, `step2-discovery.json`, and the retained failed startup/probe receipts.
The two shell files remain exactly those recorded by Step 1. **Neither target is met yet:**
267.34 s saves 73.02 s from the original 340.36 s row, and remains above 220 s and 150 s.
The ordered singleton Vite-project setup adds transform/collection work; Step 3 now measures
source-worker scaling against this accepted scheduling boundary.

Step 2 implementation commit: `b4c993a46c3bbbe2981ffc89058626e160bdf05d`
(`perf(test): qualify independent module browser forks`).

## Step 3 measurement protocol (2026-09-09)

The name-compatible helper now reads `qualifiedSourceWorkers` only from the qualification
JSON (admitted declarations 2/4/6/8). Every existing admission refusal and native guard remains.
`qualify.mjs --two-source-workers` retains all seven original cases and adds separate N-peer
Node/DOM cohorts with exact membership and all-peer acknowledgements, insufficient N-1 pool
capacity and withheld-acknowledgement negative probes, three production discovery/routing
comparisons, and fourteen actual-config refusal probes (the original ten plus maxConcurrency,
poolOptions, sequence, and NODE_PATH). Numeric CLI counts are refused, including by the
qualifier itself; fixture capacities are derived from the JSON declaration in generated config.
The first full maintained proof passes all **28 scenarios at count 2**. Negative handshake
checks retain the original five-second timeout, and native refusal checks retain their exact
whole-command failure diagnostic.

Each 4/6/8 candidate will have a fresh two-worker full control on the Step 2 scheduling graph,
using the same default/JSON/passive-scheduling reporters in both arms. Every pair freezes all
non-runner inputs and changes only the declared source-worker count between arms. The passive
reporter is temporary and observes module scheduling without changing fixtures. The 4→6 and
6→8 marginal complete-command savings determine the smallest count whose next step buys
under 15 seconds. No source/browser group overlap is introduced.

> **DEVIATION (qualification hardening, 2026-09-09):** Declaring counts in config was not
> sufficient to exclude environment overrides. Installed Vitest applies `VITEST_MAX_THREADS`,
> `VITEST_MIN_THREADS`, `VITEST_MAX_FORKS`, and `VITEST_MIN_FORKS` after user config at
> `node_modules/vitest/dist/chunks/coverage.DfSpMS-b.js:3719-3760`. A production file-only
> invocation accepted `VITEST_MAX_THREADS=8` while JSON declared two (`unguarded-env-discovery`).
> The parallel helper now refuses the presence of all four variables, and the maintained
> production matrix adds four exact-message rejection probes, for **18 refusal probes / 32
> total scenarios**. All original checks remain. The independent route oracle now separately
> pins every process-exception class, and retains the historical discovery floor above 1,000
> files, so correlated routing loss or all-empty discovery cannot pass by equality alone.
> The earlier `step3-before4` full sample passed in 263.25 s with unchanged outcomes but is
> retained only as a pre-hardening diagnostic. A fresh `step3-before4-guarded` control replaces
> it before the first accepted source-worker pair; all later pairs use the hardened runner.

The hardened count-two qualifier passes all **32 scenarios**. Its independent route oracle was
mutation-proven: temporarily removing the security fork pattern makes qualification exit 1 with
`Incorrect serial process boundary route: src/lib/security/...`; exact runner bytes are restored
in `finally` before timing. The expected-red receipt is `step3-route-mutation.*`, not an accepted
performance sample. Runner restoration SHA256:
`15380fd47f206253e7df3a63d2d80f28cfbe1464040af1be954983935c4d533a`.

> **DEVIATION (Acceptance falsification, 2026-09-09):** The first final exact parallel
> Acceptance command (`final23-04-parallel`) fails one existing byte-exact Canvas2D comparison
> in `src/lib/text/text.browser.test.ts:140`: “hashtag headline, auto-fit” differs by 107 RGBA
> bytes between the current and frozen pre-CS3a renderers. Its 185.58 s timing is rejected;
> it has 16,823 passes / 33 skips / one failure, no detected interruption, and a sampled tree
> RSS of 8,393,392,128 B. This falsifies a claim of uniformly green executions, but does not
> identify Metal, font metrics, or concurrent scheduling as the cause. Both renderers execute
> sequentially on one page through Canvas2D, with no direct WebGL operation in this comparison.
> A current focused run and six focused runs with the exact accepted Step 1 runner, JSON,
> and server bytes pass all ten cases. Those three files are restored byte-for-byte afterward.
> Three further complete concurrent 19-file browser cohorts pass with identical
> 113-pass / 32-skip outcomes in 67.62 / 70.36 / 70.73 s; their SHA is the same browser SHA
> above. No product, oracle, tolerance, launch backend, scheduling or cache change follows this
> unreproduced failure. The failed receipt remains visible; a fresh ordered Acceptance attempt
> is required. A repeated byte mismatch will reject the affected concurrency decision and
> require a bounded scheduling correction plus fresh measurements, rather than repeated retries.


## Steps 2–3 measured checkpoint (2026-09-09)

Steps 2 and 3 retain fresh isolated workers, the original native-addon guards, every original
admission refusal, all fixed-channel/process exceptions, and all coverage floors. The selected
configuration declares **six source workers and three independent browser forks** only in
`tests/runner/dependency-qualification.json`. The assigned test groups remain ordered:
1,227 source files, then 19 browser files, then 91 distinct exclusive singleton projects.
No CLI count or Vitest worker-capacity environment override is admitted. Every Node and jsdom
cohort must observe every declared peer and every full-membership acknowledgement; all seven
original scenarios and all five native negative checks remain, with 32 maintained scenarios
in concurrent mode. The retained count-two qualification logs prove Node 26.3.0 only;
candidates 4/6/8 passed on both installed Node 24.20.0 and Node 26.3.0. This extends
concurrency qualification, not the runtime/platform/lock allowlist.

| Complete parallel stage | Wall s | User CPU s | System CPU s | Max RSS B | Outcomes |
|---|---:|---:|---:|---:|---|
| Original baseline (2 source workers) | 340.36 | 872.98 | 105.36 | 1,472,593,920 | 1337 files; 16824 pass / 33 skip |
| Step 1 accepted native-browser checkpoint | 314.90 | 645.19 | 100.82 | 1,521,549,312 | exact same identities and statuses |
| Step 2 accepted browser concurrency 3 | 267.34 | 722.36 | 132.12 | 1,814,937,600 | exact same identities and statuses |
| Step 3 selected source count 6 | 190.70 | 774.18 | 142.10 | 2,156,036,096 | exact same identities and statuses |

The original baseline's Vitest phases remain verbatim: transform 11.3, setup 7.0, collect 62.0,
tests 282.8, env 24.9, prepare 25.9. The original canonical serial row remains 449.51 s:
transform 11.4, setup 6.4, collect 57.5, tests 279.3, env 22.9, prepare 24.1; CPU/RSS were not
reported for that historical serial row.

These stage rows do not replace fresh controls. Step 1's matched full pair is 340.33 → 314.90 s
(25.43 s saved). Step 2's fresh accepted-Step-1 control and candidate are 319.60 → 267.34 s
(52.26 s saved), distinct from the accepted historical 314.90 s checkpoint. Step 3 measures a
fresh two-source-worker control before **each** 4/6/8 candidate, with the same hardened runner,
three browser forks, default/JSON/passive scheduling reporters, and all other inputs frozen:

| Source count / matched arm | Wall s | User CPU s | System CPU s | Max RSS B | Sampled tree RSS B | Saving s |
|---|---:|---:|---:|---:|---:|---:|
| 2-worker control for 4 | 262.84 | 715.82 | 127.78 | 1,835,171,840 | 7,823,900,672 | — |
| 4-worker candidate | 208.26 | 741.68 | 135.42 | 1,860,960,256 | 7,874,592,768 | 54.58 |
| 2-worker control for 6 | 263.28 | 717.62 | 130.52 | 1,706,655,744 | 7,848,804,352 | — |
| **6-worker candidate (selected)** | **190.70** | **774.18** | **142.10** | **2,156,036,096** | **8,419,033,088** | **72.58** |
| 2-worker control for 8 | 262.21 | 717.91 | 130.04 | 1,797,570,560 | 8,015,183,872 | — |
| 8-worker candidate | 176.06 | 777.24 | 133.77 | 2,576,809,984 | 8,529,002,496 | 86.15 |

Every accepted row has all 1,337 exact file identities and the same 16,857-case status multiset,
SHA256 `19ec5d4f8772c951070493d2a96ed8406bd057881404552f36097cc635f8e0a2`, zero failures,
zero swaps, and no detected interruption. The quiet two-worker controls span only 1.07 s.
**4→6 saves 17.56 s; 6→8 saves 14.64 s.** Six is therefore the smallest measured count whose
next step saves under 15 s, per the stated rule. Its matched CPU is 848.14 → 916.28 s
(+8.03%); more concurrency is a CPU/memory tradeoff, not an assertion of reduced total work.
The selection is based on these samples; the 14.64 s margin is not a guarantee for every run.

The passive reporter records exactly 2,674 start/end events for 1,337 files in every trial.
Observed source peaks are 4/6/8 as declared, browser peak is 3, and exclusive peak is 1, with
no overlap between assigned groups. At six workers the observed group spans are 51.017 s
source, 69.868 s browser, and 67.710 s exclusive. At eight they are 39.522/67.568/67.065 s.
The roughly 137-second retained browser/exclusive tail limits the measured benefit of source
scaling. The optional source/browser overlap was not enabled: the primary target is met.

The chosen **three browser forks** retain the original three-repeat proof:

| Browser repeat | Wall s | User CPU s | System CPU s | Max RSS B | Sampled tree RSS B |
|---|---:|---:|---:|---:|---:|
| r1 | 68.38 | 355.34 | 80.58 | 1,242,169,344 | 6,934,806,528 |
| r2 | 70.74 | 364.98 | 82.41 | 1,335,132,160 | 6,989,430,784 |
| r3 | 72.25 | 364.57 | 90.31 | 1,335,525,376 | 6,993,854,464 |

All three have 19 files, 113 passed / 32 skipped cases, the same browser SHA
`8f87010d51432669f91f8f27c40c0a293570bad7a68d4bb927aa45e0f5ac6a9c`, and peak three active
modules from 38 complete start/end events. No port, EADDRINUSE, optimizer-cache, target-closed,
context-loss or unhandled-error noise occurs. The three additional Acceptance stress cohorts
also pass unchanged in 67.62/70.36/70.73 s, with the same identities and peak three; they are
supplementary evidence after the separately retained text parity failure, not replacements
for the original proof. The private module-browser cache root is empty after complete runs.

Per-file durations use the retained JSON `(endTime - startTime) / 1000` envelope. Concurrent
per-file latency may rise even as complete-command wall time falls; these rows are not summed.

| Slow file | Before Step 1 s | Accepted Step 1 s | Selected Step 3 s |
|---|---:|---:|---:|
| `src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts` | 54.500 | 54.292 | 68.353 |
| `src/ui/canvas/agent/cp11MaskedRegions.parity.browser.test.ts` | 37.804 | 23.298 | 27.667 |
| `src/ui/canvas/agent/creativePartnerCandidateAdapter.parity.browser.test.ts` | 21.821 | 21.317 | 31.120 |
| `src/ui/canvas/creativePartner/series/seriesNativeHost.parity.browser.test.ts` | 13.243 | 4.372 | 6.361 |
| `src/engine/Compositor.adjustmentMasks.parity.browser.test.ts` | 12.822 | 6.004 | 8.742 |
| `scripts/ai-treatment-run.test.ts` | 11.520 | 11.908 | 11.844 |

`cp11ExistingGraph` and `creativePartnerCandidateAdapter` remain the two entire shell files
(all five launches), for the seven unchanged native preparation failures documented in Step 1.
The other 17 files retain native Chromium. The text Canvas2D failure was not attributed to
Metal and did not trigger a renderer or oracle change; its unresolved cause remains explicit.

The **120-second saving target is met**: the accepted selected sample is 340.36 → 190.70 s,
a 149.66 s reduction. The **150-second total-wall stretch target is not met**: the selected
sample is 40.70 s above it, and even the fastest measured eight-worker sample is 176.06 s.

The fresh ordered Acceptance sequence is entirely green, with quiet-ground snapshots, frozen
runner/product inputs, and no detected interruption. Every command is measured with
`/usr/bin/time -l`; timings without the extra JSON/passive reporters are Acceptance confirmation,
not replacements for matched performance rows.

| Exact Acceptance command | Result | Wall s | User CPU s | System CPU s | Max RSS B |
|---|---|---:|---:|---:|---:|
| `node tests/runner/qualify.mjs` | seven scenarios pass | 4.19 | 4.47 | 0.76 | 216,530,944 |
| `node tests/runner/qualify.mjs --two-source-workers` | 32 scenarios pass at six workers | 25.27 | 14.36 | 2.46 | 657,178,624 |
| `npx vitest list --no-file-parallelism --filesOnly \| wc -l` | 1337 files | 0.55 | 0.44 | 0.12 | 142,032,896 |
| `npm run test:parallel` | 1337 files; 16824 pass / 33 skip | 184.94 | 755.26 | 128.98 | 2,128,101,376 |
| `npx vitest run --no-file-parallelism` | 1337 files; 16824 pass / 33 skip | 433.06 | 647.43 | 105.83 | 1,341,849,600 |
| `npm run test:parallel -- --coverage` | same complete outcomes; all 28 floors pass | 266.41 | 949.28 | 143.01 | 3,549,511,680 |
| `npm run verify` | every chained check and production build pass | 41.03 | 63.33 | 5.09 | 2,998,173,696 |

The discovery command uses the user's expressly authorized `--filesOnly` correction to the
historical discovery DEVIATION. The exact serial canonical command is **449.51 → 433.06 s**,
16.45 s below the original reference. That historical comparison is not a new matched claim
for source scaling: serial scheduling remains unchanged. The earlier matched serial JSON pair
450.62 → 427.15 s remains the separate Step 1 evidence.

Coverage reports **80.69% statements/lines, 85.54% branches, and 85.32% functions**. The seven
four-axis threshold groups, source includes/excludes, reports and `processingConcurrency: 1`
are unchanged. This is a complete coverage correctness gate, without a fresh matched coverage
control or a coverage speedup claim. The parallel and coverage invocations retain only the
expected imported base-config fallback warning; neither falls back from its own alternate
configuration. No unhandled test error occurs. Verify includes typechecks, lint/imports,
documentation, UI and Agent contracts, automation/artifacts, hosted checks and the production
build. Existing Node experimental/deprecation and Vite bundle-size advisories remain warnings.

Across accepted Steps 2–3 full samples and final Acceptance, the largest reported process RSS
is **3,549,511,680 B** (coverage). The largest two-second sampled descendant RSS is
**8,835,678,208 B**, also coverage: **7,164,321,792 B below the 16,000,000,000 B refusal line**.
The selected matched ordinary sample reports 2,156,036,096 B process RSS and 8,419,033,088 B
sampled tree RSS. The eight-worker trial reports 2,576,809,984 B and 8,529,002,496 B respectively.
Process maximum is not summed tree memory; the tree measurement is a sampled lower-bound
observation and cannot prove the absence of a shorter instantaneous peak. No measured
configuration crosses the refusal line and every accepted full run reports zero swaps.

The one earlier full Acceptance attempt failed the 107-byte Canvas2D oracle and remains a
rejected timing receipt; it is not erased by this fresh green sequence. Its root cause remains
unknown. Seven focused checks, three additional concurrent browser cohorts, and the final
parallel, serial and coverage commands subsequently pass the unchanged oracle. All raw
receipts remain available as `final23-*`, `acceptance-text-*`, `acceptance-browser-stress-*`,
and `final23b-*`. Step 3's code review has no material open finding; the known intermittent
text parity observation remains a disclosed risk rather than an assertion of uniform success.


All eleven earlier DEVIATION blocks remain, with the twelfth Acceptance falsification above:
24 launches in 19 files; actual Chromium revision 1228; the TSP4 production-LUT correction;
root fork capacity; shared optimizer cache and its resolved ownership; missing maintained
historical refusal probes; case-vs-file discovery; seven Metal failures in two shell files;
CLI-overridden project fileParallelism; positional-filter parsing; four environment capacity
overrides and renewed controls; and the unreproduced 107-byte Canvas2D mismatch. No original
claim is silently rewritten into a stronger success assertion.

The lane's exact 26 changed paths since inherited `3bf451e8` are:

```
.codex/tsp5-source-worker-scaling-and-browser-hardware.md
src/engine/Compositor.adjustmentMasks.parity.browser.test.ts
src/engine/documentGeometryResources.browser.test.ts
src/lib/automation/agent/creative/candidateCorrectionDocumentV1.advanced.parity.browser.test.ts
src/lib/automation/agent/creative/candidateCorrectionDocumentV1.parity.browser.test.ts
src/lib/automation/agent/creative/candidateCorrectionDocumentV1.provisional.parity.browser.test.ts
src/lib/automation/agent/creative/candidateDerivationDirectionsV1.parity.browser.test.ts
src/lib/automation/agent/creative/candidateDerivationSeriesV1.parity.browser.test.ts
src/lib/automation/agent/creative/cp00GraphHistory.parity.browser.test.ts
src/lib/automation/agent/creative/creativeCorrectionResources.parity.browser.test.ts
src/lib/automation/agent/creative/instrumentDerivationV1.parity.browser.test.ts
src/lib/referenceImages/canonicalization.browser.test.ts
src/lib/text/text.browser.test.ts
src/test/moduleBrowser.ts
src/test/moduleBrowserServer.ts
src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts
src/ui/canvas/agent/cp11MaskedRegions.parity.browser.test.ts
src/ui/canvas/agent/creativePartnerCandidateAdapter.parity.browser.test.ts
src/ui/canvas/creativePartner/series/seriesNativeHost.parity.browser.test.ts
src/ui/canvas/creativeStudio/creativeStudioCanvasArtifactHost.parity.browser.test.ts
src/ui/canvas/pixelOps/regionTileHistory.maskPrecision.browser.test.ts
src/ui/hooks/useTextInputSplices.browser.test.ts
tests/runner/README.md
tests/runner/dependency-qualification.json
tests/runner/isolated-projects.ts
tests/runner/qualify.mjs
```

Step 1 implementation is `4e0046bf7d571d006995ca8cdc68f6779a22bc40`; its receipt is `c0018d30`.
The orchestrator's explicit ownership extension is `7b089640`. Step 2 implementation is
`b4c993a46c3bbbe2981ffc89058626e160bdf05d`. Step 3 implementation and this checkpoint are
committed together with a conventional commit subject; the final report supplies its resulting
SHA. No push or merge is performed. `package-lock.json`, `PLAN.md`, `.codex/README.md`,
`CHANGELOG.md`, npm scripts, the coverage configuration and all product/oracle code are unchanged
by Steps 2–3. No Playwright e2e suite was run. Raw measurements, discarded receipts, JSON
outcomes, traces and quiet-ground snapshots remain under `node_modules/.cache/tsp5/`.


## Fixed-channel and named-resource audit correction (2026-09-09)

> **DEVIATION (spec resource census, 2026-09-09):** Constraint 3 instructed the lane to
> search `new BroadcastChannel(` only in test files and `src/test/**`. That census misses
> constructors in production modules exercised transitively by tests: this is a spec bug,
> not a lane error. `src/lib/library/creativeContinuityDb.ts:107,126` opens the literal
> `gimpshop-creative-context-v1` through `subscribeProjectContextChangedV1`; both context
> observer tests below were still source-routed at `f29820b6`. A peer's save can refresh the
> other worker's controller during its 50 ms no-publication assertion. The exposure also
> existed at two workers; six workers increases it. The corrected census starts at production
> resource owners, traces imports through actual mounted/observing callers, and distinguishes
> shared resources from imports, mocks and per-worker storage. Both context tests now join
> the parallel-only exclusive list, and the independent qualifier pins their membership.

> **DEVIATION (additional named-resource exposure, 2026-09-09):** The requested broader census
> also finds native Node `navigator.locks`, which fake IndexedDB does not replace.
> `src/lib/library/tileIntegrity.ts:9,187-193` requests the fixed name
> `gimpshop-library-tile-integrity-v1` without a browser-realm guard. Node 26.3.0 exposes that
> manager, and a scratch runtime census records actual native requests from 16 unit-test
> files. One is the context-controller test above, one is already covered by the provider
> fork prefix, and 14 further source files require parallel-only exclusive membership.
> The same independent oracle now pins them. This is additional exposure missed by the
> initial audit, within its requested process-wide named-resource census; no product code,
> tests, worker counts, tolerances or canonical serial routing change.

The production BroadcastChannel census finds two exercised owners and four test paths:

| Test file | Import and runtime path to the constructor |
|---|---|
| `src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx` | Imports `useProjectContextController` and `ProjectContextWorkspaceMount` (`ProjectContextWorkspaceAdapter.tsx`); mount → `useProjectContextController.ts:34` → `projectContextController.ts:172` `observeContextChanges()` → `creativeContinuityDb.ts:122-126` `subscribeProjectContextChangedV1()` → `new BroadcastChannel('gimpshop-creative-context-v1')`. The mounted delete case at test lines 94-129 exercises observation and publication. |
| `src/ui/automation/agentRun/creative/partner/context/projectContextController.test.ts` | Imports `createProjectContextController`; calls `observeContextChanges()` at test lines 153, 169, 182, 197, 221 and 244 → the same `creativeContinuityDb` subscription and constructor. |
| `src/ui/panels/AutomationPanel.agentCommands.test.tsx` | Imports `AutomationJobCoordinatorProvider` at line 11 and mounts it at lines 63-65 → `src/automationRuntime/AutomationJobCoordinatorProvider.tsx:580-628` effect → constructor at line 607 using `JOBS_CHANNEL_NAME`, the literal `gimpshop-automation-jobs-v1` at line 329. |
| `src/ui/panels/AutomationPanel.mcpInbox.test.tsx` | Imports the provider at line 14 and mounts it at lines 78-80 → the same effect and `gimpshop-automation-jobs-v1` constructor. |

The creative channel is listener-owned: a save/delete without a subscriber leaves
`contextHintChannel` null and cannot broadcast (`creativeContinuityDb.ts:95-105,144-148`).
Thus `creativeContinuityDb.test.ts` does not broadcast (it does use the native tile lock below),
and `ProjectContextReturnAdapter.test.tsx` never subscribes. Context-host mocks, series tests,
source readers and imports without observation add no further channel caller. For jobs,
`AutomationJobCoordinatorProvider.test.ts` and `agentProjectLookRolloutController.test.ts`
call helpers without mounting; the other AppShell/bridge/dialog mounts mock the provider.
The dependency-owned Supabase Auth constructor (`@supabase/auth-js/src/GoTrueClient.ts:509-519`)
is reachable through `HostedAccessGateImpl`, but its tests mock `createClient` or the entire
lazy implementation, so no auth channel opens in the unit corpus.

The native tile-lock census has **16 files**, including the context controller already above.
The common save chain is test import of `src/lib/library/libraryDb.ts:731-732` `saveProject`
→ `replaceProjectWithTileIntegrity:716` → `tileIntegrity.ts:187-193` `withTileIntegrityLock`
→ native `navigator.locks.request('gimpshop-library-tile-integrity-v1', work)`.
Each row gives a concrete executed entry point from the retained native-request stack:

| Test file and observed caller line | Import and runtime path |
|---|---|
| `src/lib/automation/provider/creativePartnerBrowserTurn.test.ts:41` | imports `libraryDb.saveProject` → common save chain |
| `src/lib/library/creativeContinuityCompatibility.test.ts:91` | imports `libraryDb.saveProject` → common save chain |
| `src/lib/library/creativeContinuityDb.test.ts:22` | imports `libraryDb.saveProject` → common save chain |
| `src/lib/library/creativeContinuityLifecycle.test.ts:45` | imports `libraryDb.saveProject` → common save chain |
| `src/lib/library/creativeExampleDb.test.ts:35` | imports `libraryDb.saveProject` → common save chain |
| `src/lib/library/libraryDb.restore.test.ts:59` | imports `libraryDb.saveProject` → common save chain |
| `src/lib/library/libraryDb.test.ts:190` | imports `libraryDb.saveProject` → common save chain |
| `src/lib/library/libraryDb.transactionLifecycle.test.ts:145` | imports `libraryDb.saveProject` → common save chain |
| `src/lib/library/libraryMaintenance.test.ts:38` | imports `libraryDb.reconcileTileIntegrity:1641` → native lock |
| `src/lib/library/libraryVersionActions.lazy.test.ts:61` | imports `libraryDb.saveProject` → common save chain |
| `src/lib/library/projectDocuments.test.ts:183` | imports `projectDocuments.saveProjectDocumentSnapshotDetailed` → `saveProjectDocumentSnapshotWithIdentity` → `libraryDb.reserveTileProvisioning:784` → native lock |
| `src/lib/library/projectSyncSidecars.lazy.test.ts:51` | imports `libraryDb.saveProject` → common save chain |
| `src/state/libraryStore.test.ts:92` | imports `useLibraryStore` → `libraryStore.ts:562` `createProject` → common save chain |
| `src/ui/automation/agentRun/creative/partner/context/projectContextController.test.ts:19` | imports `libraryDb.saveProject` → common save chain |
| `src/ui/automation/agentRun/creative/references/creativeReferenceHost.test.ts:40` | imports `libraryDb.saveProject` → common save chain |
| `src/ui/automation/agentRun/project/creativeSeriesCanaryCapture.test.ts:29` | imports `libraryDb.saveProject` → common save chain |

The version/materialization operations also reach the lock through
`mutateProjectTileReferences:917`; delete/retry/maintenance use the locked transaction
in `libraryDb.ts:1587`, with claim/reconcile fast paths at lines 1621/1641. Individual
navigator stubs in `libraryDb.restore`, `projectDocuments` and `projectSyncSidecars.lazy`
do not cover their other cases. `creativePartnerBrowserTurn.test.ts` already has an
exclusive project through the existing provider prefix and is independently guarded by
`mustFork()`; it needs no duplicate explicit entry.

Other fixed-name resources were checked and do not share a native cross-worker service in
these tests. The eleven IndexedDB names are `gimpshop-library` (`libraryDb.ts`),
`gimpshop-library-tiles` (`projectDocuments.ts`), `gimpshop-tile-checkpoints` (`tileStore.ts`),
`gimpshop-recovery` (`sessionRecovery.ts`), `gimpshop-generated-references`
(`referenceImages/database.ts`), `gimpshop-spatial-masks` (`spatialMaskStore.ts`),
`gimpshop-creative-studio` (`creativeStudioDatabase.ts`), `gimpshop-automation-jobs`
(`jobs/database.ts`), `gimpshop-automation-memory` (`memory/database.ts`),
`gimpshop-agent-run-history` (`agentRunHistoryStore.ts`) and `gimpshop-agent-project-fanout`
(`agentProjectFanOutStore.ts`). Tests inject/install independent `fake-indexeddb` factories
(the database map is an instance field), use unique names, or take the ephemeral fallback.
That database isolation does not imply native-lock isolation.

The other production Web Lock name is `gimpshop-automation-execution` in `executionGate.ts:98`.
Its ambient manager is browser-realm guarded at lines 72-79; Node uses the explicit FIFO or
injected test managers, and jsdom replaces Node's navigator and has no native locks. Unit
lock stubs are realm-local. `src/test/setup.ts` installs Map-backed localStorage per test;
jsdom sessionStorage and DOM events are realm-local. Service-worker/Cache Storage cleanup
is not unit-invoked; no exercised production SharedWorker/fixed server port/temp file adds
another source exception. Script/process-sensitive tests retain their existing boundaries,
and module-browser servers retain per-server caches and port 0.

The complete census is **19 unique resource-using tests**: 4 channel + 16 native-lock users
minus their one overlap. Only 16 need newly added routing; 2 panel mounts and the provider
file were already exclusive. The runner adds those paths only to `...(parallel ? [...] : [])`;
its explicit 18-file list and the qualifier's independent list have identical membership.
The provider-prefix oracle covers the nineteenth. Fresh discovery shows **1,337 unique files:
1,211 source, 19 browser, 107 exclusive**. For every exact test path above, `projectName` is
`process-boundaries:<that exact path>`, a distinct ordered singleton project. Default, serial
and parallel identity sets agree; serial keeps the pre-existing provider fork and all other
18 resource users in `isolated-source`. The earlier Steps 2–3 group counts are historical.

The census combined production resource searches, upward import/call tracing, environment/mock
review and a scratch native-request recorder that delegates unchanged to the original manager.
A first instrumented concurrent 51-file census stopped progressing after seven file completions
and was terminated with exit 143; its partial native-request stacks are diagnostic only, with
no asserted cause or accepted timing. A fresh **exclusive scratch census passes 59 files /
991 tests**, recording exactly the 16 native callers above. It also covers the additional
`projectDocuments` wrapper candidates; their remaining paths are type-only, mocked, static,
unavailable-storage negatives or read-only. Probe setup/routing exists only in scratch and is
restored afterward. No production or existing test file is instrumented in the worktree.

All commands ran sequentially on Node 26.3.0 / Darwin after
`ps aux | grep -E 'vitest|playwright|chrom|vite'` checks. Raw snapshots retain prompt and desktop
crash-reporter matches; no active test/browser/Vite peer overlapped a run. The declaration stays
six source workers and three browser forks. Receipts live in `node_modules/.cache/tsp5/blocker-fix/`:

| Check | Result | Receipt |
|---|---|---|
| `npx vitest list --config vitest.parallel.config.ts --file-parallelism --filesOnly --json=node_modules/.cache/tsp5/blocker-fix/final-discovery.json` | 1,337 unique files; all 19 exact exclusive memberships | `final-discovery.json`, `final-routing-proof.json` |
| `npm run test:parallel -- --reporter=default <all 19 exact resource test paths above>` | 19 files, 438 tests pass; no skips/failures; 12.961 s | `final-focused.log`, `final-focused.receipt.json` (expanded argv) |
| `node tests/runner/qualify.mjs --two-source-workers` | All 32 scenarios pass, including native/full-peer negatives, serial/parallel routes and 18 refusal probes; 25.206 s | `final-qualify.log`, `final-qualify.receipt.json` |
| Scratch resource census | 59 files, 991 tests pass; 16 recorded native-lock users | `native-lock-census-exclusive-proof.json`, `native-lock-census-exclusive.log` |
| `npm run typecheck` | Pass | `final-typecheck.log` |
| `npm run lint` | Pass, no warnings/errors | `final-lint.log` |

The originally requested four-file cohort also passed separately (48 tests, `focused.log`).
The final uninstrumented run prints six React `act(...)` environment warnings from the context
delete case and the imported base-config fallback warning; every reported project is exclusive,
with no failed test or unhandled error. Independent final runner/oracle review has no finding.
This correction does not rerun the full corpus, coverage, browser or production build gates or
make a new performance claim; the orchestrator reruns the landing gate.

**Oracle mutation receipt.** Scratch `/private/tmp/tsp5-channel-routing-q7z1p_c6` removed only
`projectContextController.test.ts` from the final parallel-only runner list, leaving the oracle
unchanged. Discovery confirms `projectName: isolated-source`; the full
`node tests/runner/qualify.mjs --two-source-workers` command then exits **1** with
`Incorrect process boundary route: src/ui/automation/agentRun/creative/partner/context/projectContextController.test.ts`.
Restoration runs in `finally`; the scratch runner SHA256 before and after is identically
`837257a3a75b0724b2778b791688ab48d9b86745b90c5e0242303e1461ee82ea`. The mutated SHA is
`b3de9f35a4704e5bf9cef3e43e3bc9d026652ca1aa4f1f622c8eabe1d449aedd`. The oracle SHA stays
`48555f1bc566fe7b6c45b8a2e74a23b1461eeea8725c1b4bf0760c63abda11f9`. All four worktree file hashes match
before/after this scratch experiment; this specification receipt was rewritten afterward.
`final-mutation-proof.json` retains all hashes and the source-routed discovery row;
`final-mutation-qualify.log` retains the expected failure. Earlier preliminary channel-only
receipts remain as diagnostics and are superseded by these final routing/qualification receipts.

The README documents exactly `npm run test:parallel -- --reporter=default src/lib` as an
inherited CAC parser caveat. The Steps 2–3 count-two sentence is narrowed to retained Node
26.3.0 proof: `step3-hardened-qualify2.log` and `step3-initial-serial-qualify.log` report count
two on Node 26.3.0; `step3-qualify{24,26}-{4,6,8}.log` prove both runtimes for those candidates.
Only the four authorized paths changed: runner, qualifier, runner README and this spec.
The fix starts from clean `f29820b6` on `codex/tsp5`; the final report supplies its
conventional-commit SHA. No push or merge is performed.
