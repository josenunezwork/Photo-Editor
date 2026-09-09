# TSP5 — Minutes off the unit corpus: qualified worker scaling and hardware-rendered module browsers

Status: 🔵 Continuing Steps 2–3 on 2026-09-09 after the explicit cache-helper ownership extension; Step 1 and its Acceptance receipt remain the accepted checkpoint. Baseline `2399165b` on `main`.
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
npx vitest list --no-file-parallelism | wc -l          # unchanged discovery: 1337 files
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
