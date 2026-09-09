# TSP5 — Minutes off the unit corpus: qualified worker scaling and hardware-rendered module browsers

Status: ⬜ handed to Codex (`gpt-6-astra`, config effort) on 2026-09-09. Baseline `2399165b` on `main`.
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
