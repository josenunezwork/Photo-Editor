# BR2 — Shard the default browser suite, reusing BR1's isolation machinery

Status: 🟢 implemented and qualified (2026-09-10): default-suite target, three-repeat gate,
final Agent compatibility and integration gates pass. One earlier unattributed Agent timing
finding is retained below. Original handoff
to Codex (`gpt-6-astra`) at the owner's direction, on BR1's measured recommendation.
Baseline: `main` after the four-lane wave. Claude plans and gates.

## Read first

`.codex/br1-agent-suite-sharding.md` **in full, including its pre-concurrency audit and every
DEVIATION** — that lane solved this problem once and its machinery is the starting point, not a
reference. Then `playwright.agent.servers.mjs` (BR1's global setup), `playwright.agent.config.ts`,
`playwright.config.ts`, `AGENTS.md` (§ Session hygiene, § Guardrails),
`docs/agents/e2e-discipline.md` (its sharding paragraph, written by BR1), `PLAN.md`, and
`docs/agents/spec-authoring.md`.

## Why this lane exists (measured 2026-09-10, quiet ground)

| Suite | Workers | Cases | Wall | Per case |
|---|---:|---:|---:|---:|
| `npm run test:e2e` | **1** | 148 | 390 s | 2.64 s |
| `npm run test:e2e:agent-run` (after BR1) | 3 | 234 | 473 s | — |

The default suite is now the **larger** of the two, purely because it is still serial:
`playwright.config.ts` sets `workers: 1` and `fullyParallel: false`. BR1 took the Agent suite from
1,031 s to 473 s with per-worker servers, ports, caches and artifact directories, and its report
recommends this suite next with that measured basis.

BR1's scaling data is the honest expectation to plan against, not linear speedup:

| Workers | Wall | CPU | Avg cores | Peak tree RSS |
|---:|---:|---:|---:|---:|
| 1 | 1,030.92 s | 2,113.76 s | 2.05 | 5.60 GB |
| 2 | 594.49 s | 2,476.48 s | 4.17 | 10.06 GB |
| 3 | 473.50 s | 2,924.20 s | 6.18 | 12.86 GB |
| 4 | 457.38 s | 3,442.82 s | 7.53 | 15.57 GB — **rejected, two unexpected failures** |

Three workers returned 2.18×, not 3×, and at three workers only 6.18 of 18 cores were busy. The
machine is not the limit; **file-level distribution is**, because `fullyParallel: false` keeps cases
within a file ordered. Do not promise a linear result.

## The complication BR1 did not face

The Agent config has **one** dev server. The default config has **two**, and they are not
interchangeable:

- port 4179 — plain `npm run dev`
- a second hosted server on its own port with `VITE_HOSTED_ACCESS_ENABLED`, a Supabase URL and an
  anon key in its `env`

and **three** projects: `chromium-desktop`, `chromium-narrow`, and `chromium-hosted`, the last
selected by `testMatch` over the three `hosted-*` specs. So N workers implies up to **2N** servers,
and the hosted project must reach a hosted-configured server while the other two must not. The
config's existing comment warns that the ordinary projects must never gain the agent server; treat
that as binding for the hosted server too, in both directions.

Decide and justify: does every worker get both servers (simple, 2N processes, most memory), or does
the hosted project get its own dedicated worker slot (fewer processes, less parallelism for three
specs)? Measure rather than assume, and report the memory cost of whichever you choose.

## Goal

Cut `npm run test:e2e` wall time by **at least 40 %** (390 s → ≤ 234 s) with **identical
outcomes**: the same 148 case identities and statuses, zero retries, zero flakes across three
consecutive runs. Report the honest number and the resource cost; if the ceiling is above 234 s,
say what caps it with evidence.

Not goals: raising `workers` against shared servers, reducing timeouts, adding retries, changing
`fullyParallel` without proving per-case independence, or deleting or reordering cases.

## Constraints

1. **Reuse BR1's helper.** Generalise `playwright.agent.servers.mjs` (or extract its core) rather
   than writing a second, divergent implementation. Its existing guarantees must survive: bounded
   startup and shutdown, IPC-then-signal stop, private Vite cache per server, strict ports, a
   refusal when the worker count is out of range, and a refusal for CI, headed and debug runs.
   If generalising it risks the Agent suite, say so and duplicate deliberately with a reason.
2. **Per-worker isolation, proven, not asserted**: server process, port, Vite cache directory,
   `outputDir`, and every temp path a spec writes. No two workers may share any of them.
3. **Hosted separation in both directions.** No ordinary project may reach a hosted-configured
   server, and no hosted spec may reach a plain one. Prove it, since a silent mismatch would make
   the hosted specs pass against the wrong configuration.
4. **`fullyParallel: false` stays** unless you prove per-case independence for each file you change,
   which several specs will fail because they build state across cases.
5. **Three consecutive full runs**, identical outcomes, zero retries. A flake is a finding to
   report, not something to retry away.
6. **CI keeps working.** `.github/workflows/ci.yml` runs this command on a 2-core runner. Drive any
   CI-specific count from `process.env.CI` explicitly, as BR1 did. Do not change any npm script.
   State what the chosen count costs on an 8-core/16 GB machine.
7. **Refuse above 16 GB** sampled peak process-tree RSS on this machine, and report it. Note that
   the Agent suite already peaks at 12.86 GB; these two suites must never be run concurrently, and
   your report should say so plainly.
8. **One benchmark slot.** Peers may be live. Check `ps aux | grep -E 'vitest|playwright|chrom|vite'`
   is quiet before every timed run; discard and disclose contended samples. Baseline and candidate
   must be matched pairs on the same source.
9. Do not change product code, spec assertions or timeouts. Do not touch `tests/runner/**`,
   `playwright.agent.config.ts`'s worker policy, `PLAN.md`, `.codex/README.md`, or `CHANGELOG.md`.

## File ownership

`playwright.config.ts`, `playwright.agent.servers.mjs` (only to generalise it; the Agent suite's
behaviour must not change), any new helper it grows, `.github/workflows/ci.yml` (only if constraint
6 requires it), `docs/agents/e2e-discipline.md` (extend BR1's sharding paragraph), and this spec.

## Acceptance

```
npm run test:e2e                    # matched baseline, then candidate, 3 runs at the chosen N
npm run test:e2e:agent-run          # unchanged: 234/234, proving the generalisation broke nothing
npm run verify
```

Expected: 148 identities with identical statuses in every run, zero retries, zero flakes,
≤ 234 s at the chosen worker count, and the Agent suite still green at its own default.

## Report

The shared-resource inventory; the per-worker isolation proof including hosted separation in both
directions; the worker-count table with wall, CPU and sampled peak tree RSS; the three-repeat
identity proof; the hosted-server design decision with its measured justification; the CI
recommendation; what an 8-core/16 GB machine would see; files changed; commit SHAs. State plainly
whether the 40 % target was met, and whether generalising BR1's helper altered the Agent suite.

## Pre-concurrency audit (2026-09-10)

Entry is clean `codex/br2` at `3cb255e1ff87003a80305c9a710d67a71f9411ca`, with a real,
non-symlinked `node_modules`, Node 26.3.0 and Playwright 1.61.1. Both BR specs, including all
BR1 deviations, were read before implementation. Read-only collection confirms 148 cases in
32 files: 136 desktop cases in 28 files, four narrow cases in one file, and eight hosted cases
in the three named files (3 + 1 + 4). Project names and testMatch expressions stay unchanged.

> **DEVIATION (implementation, 2026-09-10):** The motivation calls the 390-second default
> suite the larger browser suite after BR1's 473-second result. Those numbers establish the
> opposite ordering. Default remains a worthwhile independent target; neither the 234-second
> threshold nor the identity/stability requirements change.

> **DEVIATION (implementation, 2026-09-10):** The existing default config is not already a
> zero-retry, fresh-server baseline: `playwright.config.ts` sets CI retries to one and allows
> local reuse of both servers. BR2 will explicitly use zero retries and private strict-port
> servers, including CI, to satisfy the binding isolation and zero-retry contract. CI still
> resolves one worker from `process.env.CI`; no npm script or workflow change is required.

> **DEVIATION (implementation, 2026-09-10):** The default config's Agent-server comment
> still says serial port 4193. BR1 now selects three local headless workers and ports
> 4193–4195, with a supported fourth at 4196. BR2 preserves those Agent settings exactly.

| Reachable shared resource | Evidence and isolation decision |
|---|---|
| HTTP/HMR and server-side module state | The default config owns 4179 and hosted 4187. Reserve plain slots 4179/4181/4182/4183 and hosted slots 4187/4188/4189/4191; omit docs port 4180 and Agent ports 4193–4196. Each slot receives a private process of each kind; project-specific baseURL selection must be checked in page, request and testInfo. |
| Hosted configuration | `src/lib/hosted/config.ts` reads `import.meta.env`; `vite.config.ts` also reads process env before creating its config. Set hosted flags explicitly per child, after inherited env, and verify served runtime configuration in both directions. Retain the exact hosted test URL/key and metadata. Ordinary and hosted default-suite servers must both disable the local-AI/MCP and agentic transport flags. |
| Optimizer and SSR cache | Both former servers implicitly use `node_modules/.vite`. BR1's private `mkdtemp` cache and process-local SSR state must now apply to every plain/hosted child. Close its process before cache removal. |
| Test artifacts and downloads | Selected `editor-canary`, `rf2-geometry` and `rf2-text` writes use `testInfo.outputPath`. `projects-culling.home-library.spec.ts:393` stages its archive in `tmpdir()` with both `testInfo.workerIndex` and `Date.now()` in the filename, separating concurrent workers and successive runs. No selected spec has a fixed temporary-directory write. Give each slot a final artifact directory; Playwright's internal worker staging and temporary profile/download names are already unique. |
| Native clipboard | `automation-jobs.home-library.spec.ts` and `ai-treatment.home-library.spec.ts` exercise real clipboard reads/writes, while other cases stub it in-page. BR1 proved distinct headless Chromium processes isolate it; parallel headed/debug runs must be refused. |
| Browser persistence and coordination | Library, recovery, hosted sessions, localStorage and IndexedDB execute in fresh Playwright BrowserContexts. `resourceScope.ts` names and Supabase channels execute in these browser realms. Preserve same-test pages and ordered file cases; no shared persistent context or storageState is selected. |
| Hosted backend fixtures | The three hosted files route-control the test Supabase origin before navigation. Per-test browser routes and storage isolate their mocked identity/admission/sync state; no real hosted backend is part of this gate. |
| CPU/GPU/RAM and crash diagnostics | Host resources remain shared. Reuse BR1's one-second process-tree sampler and include newly launched crashpad helpers after reparenting. Refuse above 16,000,000,000 sampled bytes. The default and Agent browser suites must never run concurrently. |

The first process check found the landing gate running the Agent suite from the main checkout
(three Vite/MCP children on 4193–4195). No BR2 browser workload or timed sample was started.
Reading, collection, design and external measurement preparation proceed while the slot is held.
Pre-run process checks and full receipts will be retained under `../br2-receipts/measurements/`.

## Implementation qualification (2026-09-10)

The shared lifecycle stays in `playwright.agent.servers.mjs`; its default export retains the
Agent profile, while `playwright.default.servers.mjs` selects the paired plain/hosted profiles.
Agent ports, cache root, environment precedence, log/error labels, 120-second deadlines,
readiness identity, IPC/signal cleanup and worker policy are preserved. Default readiness
additionally rejects a resolved hosted/agentic/companion mode inconsistent with its server kind.

Choose 2N servers for strict symmetric slot ownership, without adding project worker caps or
sharing a hosted process among different slots. This deliberately retains hosted-server RSS
while those servers have no active test; the report separates server trees from browser trees
at the sampled peak, without claiming an idle-only measurement. BR1's raw default
acceptance JSON attributes only 17.533 seconds to the eight hosted cases, so the extra hosted
processes are an isolation simplification, not a claim of material hosted-work speedup.

The matched control will run the new machinery with `--workers=1`, followed by worker-count
trials on identical frozen source. This compares private-cache runs to private-cache runs,
without conflating worker scaling with the former shared-cache or reuseExistingServer behavior.
Initial focused ESLint, strict checkJs of both helpers, script typecheck and real list discovery
pass; discovery is 148 cases in 32 files (28 desktop, one narrow, three hosted). Browser routing,
lifecycle, full Agent compatibility, scaling and repeat gates remain pending at this checkpoint.

> **DEVIATION (review, 2026-09-10):** The first inventory incorrectly grouped the
> `projects-culling` archive with `testInfo.outputPath` writes. Its actual OS temporary path
> includes workerIndex and timestamp (`projects-culling.home-library.spec.ts:393`), so it is
> isolated already. Correct the inventory; no test assertion or path needs modification.

> **DEVIATION (review, 2026-09-10):** Playwright applies `--output` before configured
> outputDir during every worker reload (`playwright/lib/common/index.js:645`), bypassing
> the worker leaves. Default parallel runs now refuse both CLI output-override spellings.
> This guard is default-only; Agent behavior remains unchanged.

> **DEVIATION (Agent compatibility finding, 2026-09-10):** The first full Agent run on
> frozen `3dbdb500` records one unexpected timeout in “revoking standing preview consent
> restores the next generation acknowledgement” (`agent-run.browser.spec.ts:6735`). All
> 234 identities are present: 232 actual passes, one authored expected failure, one timeout,
> one attempt each. Wall 511.25 s, CPU 2892.67 s, sampled peak tree RSS 13,565,673,472 bytes;
> no contention, memory-limit breach or source change. This is not accepted compatibility
> evidence and is not attributed to baseline without reproduction. Preserve the full report
> and trace under `../br2-receipts/measurements/agent-compatibility/`; investigation follows.

The first measurement launch (`agent-acceptance/`) was refused before starting any command:
an adapted classifier mistook an idle, pre-existing Chrome crashpad helper for browser work.
Restore the diagnostic-process distinction and classify browser identity from executable argv[0].
No timed sample exists for that refusal. The corrected saved harness used by Agent compatibility
is SHA-256 `865e35077b5435800731fc60629f57b2026b82a4d7f8a23f75881dc2e881f46c`.

> **DEVIATION (lifecycle probe, 2026-09-10):** The initial audit proposed 4190 for the
> fourth hosted slot, but the installed Node Fetch implementation lists 4190 as an unsafe
> port and rejects readiness with `TypeError: fetch failed` / `bad port`. The eight-server
> probe caught this before any default-suite timing. Use the disjoint hosted ports
> 4187/4188/4189/4191 instead, without bypassing port safety. Partial-start cleanup closed all
> children and removed their caches. Preserve the diagnostic receipt in `lifecycle-probe/`.

## Scaling and final worker policy (2026-09-10)

The full control and trials use clean frozen `e4ad009d`, identical harness/source before and
after, zero contended samples, and `npm run test:e2e -- --workers=N --reporter=list,json`.

| Workers | Wall s | User CPU s | System CPU s | Total CPU s | CPU / wall | Sampled peak tree RSS GB | Outcome |
|---:|---:|---:|---:|---:|---:|---:|---|
| 1 isolated control | 392.61 | 565.36 | 198.44 | 763.80 | 1.95 | 5.747 | 148 passed |
| 2 | 229.50 | 662.69 | 279.02 | 941.71 | 4.10 | 9.042 | 148 passed |
| 3 | 191.40 | 760.39 | 378.27 | 1138.66 | 5.95 | 13.277 | 148 passed |
| 4 | aborted after 10.93 | unavailable | unavailable | at least 115.54 observed in samples | — | **16.648** | memory refusal; no full result |

> **DEVIATION (capacity finding, 2026-09-10):** Four paired workers exceeded the hard
> 16,000,000,000-byte ceiling at 10.67 seconds: 16,648,372,224 sampled bytes. The monitor
> sent SIGTERM and the command exited at 10.93 seconds. `/usr/bin/time` was terminated too,
> so it emitted no final wall/user/system record; sampled per-PID CPU maxima sum to a lower
> bound of 115.54 CPU-seconds, not complete-command CPU. No speedup or full-suite stability
> is claimed for four. All observed owned processes exited; emergency termination left seven
> cache directories, removed only after matching their recorded identities and confirming
> the processes were dead. Raw logs, samples and cleanup receipt remain in `trial-4/`.
> The final default helper and config now **refuse counts above three**. The Agent cap remains
> four, unchanged. Final default ports are plain 4179/4181/4182 and hosted 4187/4188/4189.

Choose three locally: two clears 234 seconds by only 4.50 seconds; three saves another
38.10 seconds (16.6%) and clears the target by 42.60 seconds, within the measured memory
ceiling. Do not pursue four through weaker isolation. CI/headed/debug retain one worker;
all default-suite executions use zero retries. A fresh one-worker control and three consecutive
actual-default runs will qualify the final capacity policy on identical final source.

The 1/2/3 runs contain the same 148 unique identities and all-pass statuses, one attempt each.
Canonical identity SHA-256 is `b290d7a3b9a94877b14da7e9d3cfe40f18fcfa62cc0bdee289c33ceafe621418`;
identity/status/outcome/retry SHA-256 is
`aa1df266dc41e73d4eb7be8c2d241f7ef30e1d93552326ca892d23ce0de6f288`.

The paired design's cost is measurable: at the three-worker peak, plain Vite/esbuild trees
use 3.444 GB and hosted trees 3.680 GB, out of 13.277 GB total. Hosted specs ultimately use
all three hosted slots (3/1/4 cases); those servers still carry substantial idle startup/scan
memory. Retain this cost for strict symmetric ownership and the proven two-way routing,
bounded to three pairs. An N+1 design could reduce it but would add a hosted project cap and
reuse a hosted server across scheduler slots; that alternative is not measured or claimed here.

The serial test-duration sum is 388.194 seconds; its largest file is `editor-canary.spec.ts`
at 81.786 seconds, with `ai-treatment` at 48.574 and `cr8-critic-calibration` at 47.603.
The three-worker critical slot carries 185.572 seconds of test work versus 191.40 seconds
wall: only 5.828 seconds lie outside that slot's tests. Real test work and ordered file
distribution, rather than dispatcher overhead, explain the non-linear gain.

Lifecycle and routing probes pass after the port correction: eight distinct PIDs/ports/cache
paths, normal shutdown and deliberate occupied hosted-port partial-start cleanup, and 12 real
Playwright cases checking all four candidate slots under every project. Routing reads the real
config's page/request/testInfo baseURL and outputDir, and dynamically imports served
`hostedAccessConfig()` for both ordinary=false and hosted=true. Synthetic same-origin probe
navigation prevents external calls. The storage/clipboard probe passes the positive same-browser
control and negative cross-browser/fresh-context checks. Probes are retained externally;
the final three-slot policy will be checked again before final timing.

## Final default-suite qualification (2026-09-10)

The final three-slot lifecycle probe passes six distinct server/cache identities, eight policy
refusals (including counts four and five), and occupied hosted-port cleanup. The final routing
probe passes nine cases: every supported slot in desktop, narrow and hosted, preserving the
real config's project use objects and outputDir. Both CLI output-override spellings are refused
before server startup. Node 24.20.0 policy discovery retained 148 cases in local headless, CI,
headed, `--debug` and PWDEBUG modes, with the latter four resolving one worker.

Fresh control and three consecutive actual-default runs use clean frozen `d5346421`, with
identical before/after source/index/HEAD snapshots and no alternate workload or source edit
between the default repeats. Source-content SHA-256 for all four runs is
`61358b1fce927686dc8edbcc95d88e6082e8a71e42c035da72be661ee3b6cba0`.
The control adds `--workers=1`; each final run is exactly
`npm run test:e2e -- --reporter=list,json`, without a worker override.

| Run | Workers | Wall s | User CPU s | System CPU s | Total CPU s | CPU / wall | Sampled peak tree RSS GB |
|---|---:|---:|---:|---:|---:|---:|---:|
| final-control-1 | 1 | 402.49 | 569.16 | 206.15 | 775.31 | 1.93 | 5.354 |
| final-1 | 3 | 176.18 | 768.79 | 385.87 | 1154.66 | 6.55 | 13.257 |
| final-2 | 3 | 177.87 | 760.09 | 367.19 | 1127.28 | 6.34 | 12.891 |
| final-3 | 3 | 200.82 | 762.56 | 382.57 | 1145.13 | 5.70 | 12.866 |

**Default-suite three-repeat gate passes: all 148 identities and all-pass statuses match the
control, one attempt each, zero retries, zero flakes, zero contended samples. The 40% target
is met in every final run.** Canonical identity and outcome hashes match the scaling section.
Median 177.87 seconds is 55.8% faster than the matched 402.49-second control and 54.4% below
the supplied 390-second historical reference (the latter is not a matched pair). Even the
slowest repeat clears 234 seconds by 33.18 seconds. CPU rises by about 45–49% versus serial;
the gain is not linear or free. These are measured outcomes, not future timing guarantees.

Maximum sampled RSS across final repeats is 13,256,507,392 bytes; across all accepted
three-worker runs it is 13,277,315,072 bytes. RSS sums observed process trees, including newly
created reparented Playwright crashpad handlers; it may count shared pages more than once and
is a one-second sampled peak, not exact peak or private physical memory.

Recommend `npm run test:e2e -- --workers=2` on an 8-core/16 GB machine: this host measured
9.042 GB and 4.10 average cores at two, versus about 13.28 GB and roughly six cores at three.
The smaller host is an extrapolation, not measured: its timing may be worse, and three leaves
only about 2.72 decimal GB before OS and other apps. CI explicitly retains one worker for its
two-core runner; the unchanged workflow runs both browser commands sequentially. Linux full-CI
performance is not claimed measured. **The default and Agent browser suites must never run
concurrently.**

Receipts and canonical comparisons are retained in `../br2-receipts/measurements/`, including
`final-control-1/`, `final-{1,2,3}/`, `default-comparison.json`, `lifecycle-final/` and
`routing-final/`. The earlier Agent timeout remains an unattributed finding; the completed
original-helper comparison and final candidate qualification below do not erase it.

## Agent compatibility qualification (2026-09-10)

Run the complete Agent suite at its own default of three, with exactly
`npm run test:e2e:agent-run -- --reporter=list,json`. The matched final comparison uses
`5f26d44b` throughout, replacing only the helper with the exact `3cb255e1` bytes for the
original control, then restoring the committed candidate automatically. Each command's
before/after source snapshot is identical; the original control intentionally has only that
helper replacement in its worktree diff. No source changes or peers occur during either run.

| Helper | Wall s | User CPU s | System CPU s | Total CPU s | Sampled peak tree RSS GB | Outcome |
|---|---:|---:|---:|---:|---:|---|
| Original BR1 control | 505.18 | 2076.00 | 1004.24 | 3080.24 | 14.140 | 234 expected |
| Final shared helper | 459.39 | 1978.48 | 862.52 | 2841.00 | 13.248 | 234 expected |

Both contain 233 passes plus the same authored expected failure at
`agent-run.browser.spec.ts:6124`, one attempt each, zero retries and no unexpected outcomes.
Identity SHA-256 is `9a211d17c67888e4296b0ff438a500f0c3082faa39cbbd38df75749c667ad9f8`;
the matching identity/status/outcome/retry signature is
`99668f15b07a574ef35fc11b5dcc468bf13daded0fb144db25ed8ac849da01ae`.
Exact sampled peaks are 14,140,047,360 bytes and 13,248,233,472 bytes respectively. The three
Agent ports remain 4193–4195 with distinct PID/cache identities; all 104 attachments in each
run map to the result's parallel slot. Independent raw-result and source-provenance audits pass.

**Generalising BR1's helper preserves Agent behavior in the final acceptance comparison:**
the unchanged Agent profile has 234/234 expected outcomes. Static review also finds identical
Agent child arguments, environment precedence, ports, cache, readiness and cleanup; the new
mode and output-override checks apply only to default servers. This is no claim that one
successful comparison establishes a universal absence of timing-sensitive behavior.

> **DEVIATION (Agent finding resolution, 2026-09-10):** The earlier intermediate candidate
> timeout at `agent-run.browser.spec.ts:6762`, `stopSharing.click()`, remains an **unattributed
> timing/actionability finding**, not a known baseline flake or confirmed helper regression.
> The trace shows a moving local-planner status intercepting pointer input, followed by the
> button detaching when the run reaches its finished stage. The handler was never invoked;
> no server or routing failure is observed. The original helper completes the same identity
> on slot one in 4.281 s and the final candidate in 4.447 s. Baseline reproduction: **no** in
> this full control. The first candidate was at `3dbdb500`, so it is an additional observation,
> not a strict helper-only comparison with the final control. No assertions, timeouts or
> product behavior were changed, and no automatic retry was added. Retain all three raw
> results, the failed trace, helper hashes and `agent-comparison.json`; do not retry this
> finding away or use the later passes to label the first run clean.

Original/final helper SHA-256 values are
`82b3f71aae362d9153b334906228198b802a3c4ca2e59cf81e07cdf400bfa45d` and
`b9085e685d56e74e5e3eed35995e5072387bcb42f0a7afcd1f915bb3cfe70cb1`.
The saved final A/B snapshots differ in that file only. Receipts are `agent-original-control/`,
`agent-final-compatibility/` and `agent-ab-setup.json` in the measurement directory.

> **DEVIATION (integration contention, 2026-09-10):** `npm run verify` completed with exit
> zero, but another worktree (`ac1`) launched Playwright after its quiet-ground precheck.
> The sampler first detected that peer at 1.69 s and rejected the measurement. Discard the
> timing/resource sample in `verify-acceptance/`, preserve its raw overlap evidence, wait for
> quiet ground and repeat. This does not contaminate any earlier accepted browser sample.

## Integration and final report (2026-09-10)

After the peer exited and a 60-second wait/recheck, the complete verification rerun passed.
All following receipts use clean frozen `88c11b56`, identical before/after source, no peers
and the same frozen measurement harness. The JSON reporter environment added by the browser
harness is removed for non-Playwright commands, so nested discovery checks still receive JSON
on stdout; this does not change repository scripts or test behavior.

| Gate | Result | Complete-command wall s | Receipt |
|---|---|---:|---|
| `npm run verify` | PASS: both type checks, ESLint, imports, docs, UI/Agent/automation/hosted checks and production build | 42.95 | `verify-quiet/` |
| `npx vitest run --no-file-parallelism` | PASS: 1340 files / 16850 tests; 1 file / 33 tests skipped; no failures | 421.39 | `unit-acceptance/` |
| Node 24.20.0, `CI=1 npm run test:e2e -- --project=chromium-hosted --project=chromium-narrow --reporter=list,json` | PASS: 12/12, one worker, one attempt each, zero retries | 33.28 | `ci-node24-smoke/` |
| Final Node 24 policy discovery/refusals | PASS: 148 cases in all five modes; local 3, CI/headed/debug/PWDEBUG 1; unsafe CI/debug overrides refused | 2.24 | `node24-policy-final/` |

The CI smoke sampled 5,114,609,664 bytes RSS. It exercises all eight hosted cases and all four
narrow ordinary cases against their correct server kinds. CI's complete one-worker Linux run
is not claimed measured on this macOS host; full local one-worker controls and the Node 24
configuration/runtime checks provide the available evidence. The existing CI command ordering
and npm scripts are unchanged. No accepted benchmark has contention; the single overlapping
verification sample is explicitly discarded above.

**BR2 meets the 40% target with three workers, without changing case order or weakening
isolation.** All three consecutive default runs are below 234 seconds with identical 148-case
all-pass outcomes and no retry or flake. The shared helper retains Agent's 234 expected
outcomes at its own default. The four-worker memory refusal, extra CPU/server cost, smaller-host
recommendation and earlier Agent finding remain material parts of the result, not waived gates.
**The default and Agent browser suites must never run concurrently.**

The resource inventory and proof above cover separate process/port/HMR/SSR state, private Vite
cache, worker output and temp paths, fresh browser persistence, clipboard process boundaries,
route-controlled hosted fixtures, and shared host CPU/GPU/RAM. The final routing probe covers
every project/slot pair and verifies hosted separation in both directions; lifecycle probes
cover normal and partial-start cleanup. Independent implementation and receipt reviews report
no material implementation blocker. The timing/actionability finding remains unfixed and
unattributed; product code, assertions and timeouts are outside this lane's authorized scope.

Exactly five files changed from handoff `3cb255e1`:

| File | Final change |
|---|---|
| `playwright.config.ts` | Stable worker slot routing, private outputs, local 3 / CI 1, zero retries, paired global setup |
| `playwright.agent.servers.mjs` | BR1 lifecycle generalised with closed plain/hosted profiles, runtime mode verification and default-only capacity/output refusals |
| `playwright.default.servers.mjs` | Two-line entry selecting the default profile of the shared helper |
| `docs/agents/e2e-discipline.md` | Document paired servers, supported worker counts, CLI restriction and concurrency/resource guidance |
| `.codex/br2-default-suite-sharding.md` | Dated audit/deviations, all measurement and qualification evidence, retained findings and final report |

Verified slices were committed as `2afbff08` (audit), `3dbdb500` (shared isolation),
`3e411458` (output override guard), `e4ad009d` (safe fourth candidate port), `d5346421`
(measured three-worker cap), `5f26d44b` (three-repeat qualification), and `88c11b56`
(Agent comparison and retained finding). The runtime files have not changed since
`d5346421`; the final report-only closeout commit is identified in the delivery message.
