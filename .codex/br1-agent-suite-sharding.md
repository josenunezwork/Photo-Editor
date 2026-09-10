# BR1 — Shard the Agent Run browser suite across independent workers

Status: ✅ implemented and qualified 2026-09-10; three stable full runs and integration gates pass.
Original handoff: Hand to Codex (`gpt-6-astra`) after RF3 lands, so the
suite is green before anything reschedules it. Baseline: `main` after RF3.
Claude plans and verifies.

## Read first

`AGENTS.md` (§ Session hygiene, § Guardrails), `PLAN.md` (the TSP4, TSP5 and NS1+PAR1 entries),
`docs/agents/e2e-discipline.md`, `docs/agents/verify-baseline.md`, `docs/agents/spec-authoring.md`,
`.codex/tsp4-minute-scale-test-runtime.md` — in particular its **"Browser lanes"** row, which
scoped this work, held it, and left the binding warning quoted below — and the read-only analysis
at `~/.gimpshop-worktrees/ar1-receipts/report.md`, which establishes that the suite's cost is a
workload mix shift and not a regression.

## Why this lane exists (measured 2026-09-09, quiet ground, `501c5ab1`)

| Command | Wall | Cases | Per case | Workers |
|---|---:|---:|---:|---:|
| `npm run test:e2e` | 390 s | 148 | 2.64 s | default (unset) |
| `npm run test:e2e:agent-run` | 991 s | 234 | 4.24 s | **1** |

`playwright.agent.config.ts` sets `workers: 1` and `fullyParallel: false` against a single dev
server on port 4193. The suite is not slow per case for bad reasons — Astra's static analysis showed
90 of its 234 cases came from the Creative Partner and Creative Continuity programs and are
inherently expensive end-to-end journeys, at roughly 7 s each in logs predating RF1. **It is slow
because it is serial.** Sixteen and a half minutes is now the dominant cost of both the local
pre-push gate and the CI job.

TSP4 scoped exactly this and deferred it, with a warning this lane must honour:

> Only consider independent Vite/companion/MCP processes, ports, caches and artifact directories.
> Main Agent vs complement gives an ideal ~211-second scheduling opportunity, before contention.
> Report increased CPU/RSS honestly. **Never merely raise workers against the shared singleton
> server.**

## Goal

Cut `npm run test:e2e:agent-run` wall time by **at least half** (991 s → ≤ 495 s) with **identical
outcomes**: the same 234 case identities, the same pass/fail/expected-failure statuses, zero
retries, zero flakes across repeated runs. Report the honest number and the resource cost. If the
ceiling is above 495 s, say what caps it with evidence.

Explicitly not a goal: raising `workers` against one server, reducing timeouts, adding retries to
paper over contention, deleting or skipping cases, or reordering to hide state coupling.

## Constraints (numbered)

1. **Each worker gets its own everything.** Independent dev-server process, port, Vite cache
   directory, MCP companion/external-command inbox endpoint, `outputDir`, and any temp path a spec
   writes. Playwright's `webServer` accepts an array; a per-worker port derived from
   `process.env.TEST_PARALLEL_INDEX` is the usual shape. Prove no two workers share a port, a cache
   or an artifact directory.
2. **`GIMPSHOP_MCP=1` mounts a companion endpoint and an external-command inbox** (see the comment
   in the current config). `mcp-inbox.agent-run.browser.spec.ts` exercises it. Determine whether
   that endpoint is per-server or process-global before allowing two of them to exist at once; if it
   binds a fixed port or a shared file, either give it a per-worker identity or keep its spec in a
   serial lane and say so.
3. **Find the state coupling before you parallelise, not after.** Enumerate every cross-worker
   shared resource these specs can reach: fixed ports, fixed file paths under `/tmp` or
   `test-results/`, fixed IndexedDB/localStorage names (browser contexts isolate these — confirm,
   don't assume), and any product process-global name. `src/lib/platform/resourceScope.ts` (ADR
   0086, landed today) is the seam for product-owned coordination names, and the browser is a
   separate realm per context, so this is mostly about server-side and filesystem state. Report the
   inventory with the reason each is safe or handled.
4. **`fullyParallel: false` stays unless you can justify otherwise.** Files may run on different
   workers; cases within a file should stay ordered, because several specs build state across
   cases. If you change it, prove per-case independence for every file you change it for.
5. **Repeat to prove stability.** Three consecutive full runs at the chosen worker count, identical
   outcomes each time, zero retries. A suite that is fast and occasionally red is worse than a slow
   green one. Any flake found is a finding to report, not something to retry away.
6. **Report CPU and RSS honestly**, per TSP4. N dev servers plus N Chromiums is real memory. Refuse
   any configuration whose sampled peak process-tree RSS exceeds 16 GB on this machine, and state
   what the chosen count would cost on an 8-core/16 GB machine and on CI's `ubuntu-latest` runner
   (2 cores) — CI may need a different count than local, and a config that helps here must not
   break there.
7. **CI must keep working.** `.github/workflows/ci.yml` runs this command. If the worker count
   should differ under CI, drive it from `process.env.CI` explicitly and say why. Do not change any
   npm script (additive-only rule); the command stays `npm run test:e2e:agent-run`.
8. **One benchmark slot.** Check `ps aux | grep -E 'vitest|playwright|chrom|vite'` is quiet before
   every timed run; discard and disclose any contended sample. Baseline and candidate must be
   matched pairs on the same source.
9. Do not change product code, spec assertions, timeouts, or `docs/agents/e2e-discipline.md`'s
   ground rules. Do not touch `tests/runner/**`.

## Suggested design (deviate with justification, recorded here as a dated DEVIATION)

Derive per-worker ports from `TEST_PARALLEL_INDEX`, give `webServer` an array of N entries, set
`outputDir` per worker, and pass a per-worker Vite `cacheDir` the way `src/test/moduleBrowserServer.ts`
now does for the module-browser servers (landed in TSP5 step 2 — read it, the problem is identical).
Start at N=3 and measure 2, 3 and 4; accept the smallest N whose next step buys under 10 % more.

Consider whether the default suite (`playwright.config.ts`, 148 cases, 390 s, already two servers)
should get the same treatment once this proves out. Do not do it in this lane; recommend it with
the measured basis.

## File ownership

`playwright.agent.config.ts`, any new small helper it imports, `.github/workflows/ci.yml` (only if
constraint 7 requires a CI-specific count), `docs/agents/e2e-discipline.md` (one paragraph
recording the sharding contract), and this spec. **Not** `tests/e2e/**` unless a specific state
coupling from constraint 3 forces a fix, in which case name it and keep the change minimal. Not
`PLAN.md`, `.codex/README.md`, `CHANGELOG.md`, `package.json`.

## Acceptance

```
npm run test:e2e:agent-run          # matched baseline first, then candidate, 3 runs at the chosen N
npm run test:e2e                    # unchanged: 148/148, confirm no cross-config port collision
npm run verify
```

Expected: 234 identities with identical statuses in every run, zero retries, zero flakes across the
three repeats, ≤ 495 s at the chosen worker count.

## Report

The shared-resource inventory from constraint 3; the per-worker isolation proof (ports, caches,
artifact dirs, MCP endpoint); the 2/3/4 worker table with wall, CPU and sampled peak tree RSS; the
three-repeat identity proof; the CI recommendation with its reasoning; what a 16 GB machine would
see; whether the default suite should follow; files changed; commit SHAs. State plainly whether the
half-time target was met.

## Pre-concurrency audit (implementation, 2026-09-09)

Entry is clean `codex/br1` at `b1cde88465b731a2885c96b1050ca51e0c39e027`, with a real,
non-symlinked `node_modules`. Installed Playwright 1.61.1 collects exactly 234 identities in
36 files under the unchanged `chromium-agent-run` project. Shipped, agentic and live files
do not match this config's end-anchored expression. The host is Darwin arm64, 18 physical
cores, 68,719,476,736 bytes RAM, Node 26.3.0; CI selects Node 24.

> **DEVIATION (implementation, 2026-09-09):** The introductory table calls default-suite
> workers unset, but `playwright.config.ts:90` explicitly sets one worker. Its two servers
> do not mean two concurrent workers. That config remains outside BR1.

> **DEVIATION (implementation, 2026-09-09):** `TEST_PARALLEL_INDEX` exists inside a worker,
> before Playwright reloads the config (`workerProcessEntry.js:1385-1386,1490`). Server
> plugins start once in the coordinator before workers exist. A global setup reading the
> resolved `FullConfig.workers` will fork exactly N Vite children and use IPC shutdown.
> This follows supported CLI worker overrides and permits normal Windows cleanup, whereas
> Playwright ignores `webServer.gracefulShutdown` on Windows. Worker reload still selects
> the origin and final artifact directory; the project name and file ordering stay intact.

> **DEVIATION (implementation, 2026-09-09):** MCP has no separate listener, fixed second port,
> or inbox file. `local-ai-companion-plugin.ts:1762-1784,1809-1845` mounts its middleware on
> Vite; `mcp-companion.ts:287-305` owns queue entries, sessions and module state in an instance
> closure. A private Vite child and origin provide independent MCP/inbox authority without
> changing product code.

Constraint 3 inventory, completed before any worker-count change:

| Reachable resource | Evidence and isolation decision |
|---|---|
| Vite HTTP/HMR ports | Reserve 4193–4196 for slots 0–3; bind loopback and strictPort, reject counts above four. Default/docs/hosted own 4179/4180/4187; live owns 4197; preview configs own 4294–4296. No selected spec overrides the supplied baseURL. The literal 4193 at `agent-run.browser.spec.ts:8147` is only an unused fallback when baseURL is absent. |
| Vite optimizer/SSR state | Default disk cache is shared `node_modules/.vite`; use a private `mkdtemp` cache per server, following `moduleBrowserServer.ts:21-54` and TSP5 deviation 5. Close Vite before removal. SSR caches are process-local. Config-bundle temporary filenames are timestamp/random suffixed. Dev serving does not execute build-only dist writers. |
| MCP sessions, inbox, results, nonce, planning gate | All are owned by the local companion/plugin instance; separate server processes and ports isolate them. Browser polling and Node request fixtures must use the same worker baseURL. No product filesystem or separate socket identity needs modification. |
| Fixed IndexedDB/localStorage/sessionStorage names | Library, tiles/checkpoints, recovery, jobs/memory, Agent history/fanout, references, masks, Creative Studio/context data stay in fresh test BrowserContexts. The installed browser fixture is worker-scoped and context fixture is test-scoped (`playwright/lib/index.js:218-240,357-416`). Per-worker browsers and origins add isolation; intended same-test second pages retain shared context. The browser probe below confirms same-origin fresh-context localStorage and IndexedDB separation. No selected persistent context, profile, or shared storageState exists. |
| Product coordination names | The five registered bases in `resourceScope.ts:2-8` and the direct automation lock in `agent-run.browser.spec.ts:3958` execute in browser realms. Browser contexts/origins isolate Web Locks and BroadcastChannels across workers; no Node test setup scope or product change is needed. |
| Service workers/CacheStorage | `main.tsx:60-77` registers the SW only in production. This dev suite has no install-precache writer. |
| Native clipboard | `agent-run.browser.spec.ts:3157-3160` writes/reads a receipt; `reviewed-procedure-v2.browser.spec.ts:281` optionally reads. Permissions alone do not isolate clipboard. Installed headless Chromium 149.0.7827.55 experimentally shares clipboard across contexts in one browser, but not across two browsers, with a reverse-write check. Parallel mode must remain headless; headed/debug runs retain one worker. |
| Normal evidence/screenshot/download files | All selected spec writes and `cp-acceptance-fixtures.ts:21` use `testInfo.outputPath`; no executable fixed `/tmp`, `/private/tmp`, or literal `test-results` write exists in the selected set. Playwright owns unique temporary browser profiles/download directories. Final outputs will use `test-results/agent-run/worker-N`; internal staging already has unique `.playwright-artifacts-workerIndex` leaves (`runner/index.js:5011-5049`). The coordinator retains the parent outputDir so cleanup covers every worker. |
| Optional mounted evidence output | Only the ordered evidence-ladder file writes `GIMPSHOP_AGENT_MOUNTED_EVIDENCE_OUTPUT`, and only with both correlation digests. Ordinary/CI commands leave it unset; its dedicated launcher has one writer. Preserve that explicit output contract. |
| Native Chromium crash diagnostics | Chromium's crashpad handlers use the platform's diagnostic directory, outside the browser profile. They contain no test coordination or inbox state. The resource monitor must account for newly launched handlers even when they reparent to launchd, and distinguish these helpers from a competing browser. |
| Host CPU/GPU/RAM | Physically shared resources remain the scaling limit. One timed command at a time, unchanged assertions/timeouts, decimal 16 GB sampled-RSS refusal, and three full zero-retry repeats determine admission. |

The positive/negative browser probe is retained at
`../br1-receipts/measurements/clipboard-probe/command.log`: same-browser clipboard marker
visible, second-browser marker absent, reverse write isolated, peer localStorage null and
IndexedDB database list empty. Its assertions pass. The first monitor revision classified
newly reparented crashpad helpers as competing browsers; that diagnostic timing is rejected
and the monitor is being corrected before full scaling measurements. Chromium's mechanism
is also documented in its [headless clipboard implementation](https://chromium.googlesource.com/chromium/src/+/refs/tags/135.0.7049.43/components/headless/clipboard/headless_clipboard.cc).

> **DEVIATION (baseline finding, 2026-09-09):** The untouched full reference run at `b1cde884`
> is not uniformly green: 233 expected outcomes and one unexpected 120-second timeout in
> “stops an accepted six-photo series and preserves every uncommitted source”, at
> `canvas-reply-project-rollout.agent-run.browser.spec.ts:463`, waiting for “Change Series
> Intent”. This precedes every BR1 edit/concurrency change. Wall 1144.30 s, user/sys
> 1563.30/481.21 s, sampled tree RSS 5,792,038,912 bytes, zero retries and swaps. The known
> authoring expected failure is distinct from this unexpected failure. Preserve the full
> JSON, trace, screenshot, source hashes and V1 measurement script under
> `../br1-receipts/measurements/baseline-1/`; this red run is not an accepted speed control.
> Its original contention matcher also missed the actual Chrome-for-Testing process name.
> The corrected harness will record its own source/version and stronger provenance, and a
> fresh one-worker control will precede the scaling trials. No assertion or timeout is changed.

Trace triage locates the baseline failure before the runner hold or acceptance. Immediately
after the 390px resize, the optional canvas Keep `isVisible()` returns false. The next trace
snapshot already shows the phone peek Keep control, with the preserved review column hidden,
inert and aria-hidden. The following role locator therefore cannot reach Change Series Intent.
This is an existing presentation-timing race at lines 431–463, not the later Stop/hold race.
No BR1 test/product repair is authorized for it; any recurrence fails that candidate's gate.

Lifecycle qualification before full timing: the new helper's four-server probe verifies four
PIDs/ports/cache paths, four independent MCP sessions and nonces, cross-server session rejection
(HTTP 404), and exactly one own inbox entry per server. Normal shutdown and a deliberate occupied
4194 partial-start failure both leave an empty private cache root and all four ports bindable.
Four refusal probes cover excess count, headed concurrency, fullyParallel and retries. A separate
four-worker Playwright probe imports the real config and observes the exact worker baseURL through
the page, request fixture and testInfo, plus four distinct final output directories and artifacts.
Receipts are `../br1-receipts/measurements/{lifecycle-probe,routing-probe-run}/`.
The very short routing probe closes Vite while its background dependency scan is still running;
Vite logs an outdated-request scan cancellation, all four probe cases pass, all children close,
and caches are removed. This is not a full-suite performance/stability result.

## Scaling evidence and selected policy (2026-09-09)

All four full runs below use frozen commit `c7ed7ad9`, the same 234 collected identities,
zero retries, clean pre-run process checks and the same measurement harness. Source hashes,
HEAD, index and dirty state match before/after every run, and no contending sample was found.
Each invocation is `npm run test:e2e:agent-run -- --workers=N --reporter=list,json`.

| Workers | Wall s | User CPU s | System CPU s | Total CPU s | CPU / wall | Sampled peak tree RSS GB | Outcome |
|---:|---:|---:|---:|---:|---:|---:|---|
| 1 isolated control | 1030.92 | 1613.80 | 499.96 | 2113.76 | 2.05 | 5.602 | 234 expected |
| 2 | 594.49 | 1809.42 | 667.06 | 2476.48 | 4.17 | 10.063 | 234 expected |
| 3 | 473.50 | 2008.92 | 915.28 | 2924.20 | 6.18 | 12.862 | 234 expected |
| 4 | 457.38 | 2237.59 | 1205.23 | 3442.82 | 7.53 | 15.569 | 232 expected, 2 unexpected failures; rejected |

One second sampling sums observed process-tree RSS, including newly created Playwright
crashpad handlers after reparenting and excluding pre-existing handlers. This is a sampled
peak, not an exact peak or a private-memory/physical-pressure measurement; RSS may include
shared pages in multiple processes. `/usr/bin/time -l` supplies full-command wall and CPU.
The monitor refuses a run above 16,000,000,000 sampled bytes; no scaling run crossed that limit.
Harness SHA-256: `c4e40e914523e2cf2c4e6ad3bbfdefdd8f2eea5f65328542ca60dd9ff8eaf857`.
Receipts, raw JSON, per-second samples, ps checks, source snapshots, saved harness and artifacts
are in `../br1-receipts/measurements/{isolated-control-1,trial-2,trial-3,trial-4}/`.

The green control, two-worker and three-worker outcomes have the same 234 distinct identities:
233 actual passes and the existing authoring expected failure, exactly one result per identity,
retry zero. Canonical identity SHA-256 is
`9a211d17c67888e4296b0ff438a500f0c3082faa39cbbd38df75749c667ad9f8`; identity plus expected/actual
status, outcome and retries SHA-256 is
`99668f15b07a574ef35fc11b5dcc468bf13daded0fb144db25ed8ac849da01ae`.

> **DEVIATION (qualification finding, 2026-09-09):** Four workers reproduced the untouched
> baseline's six-photo-series timeout, on worker 2 / port 4195. Its trace again shows the
> immediate phone Keep visibility sample returning false after resize, followed by 115 seconds
> waiting on the hidden Change Series Intent control at line 463; hold, acceptance and Stop
> were never reached. This is not evidence of shared MCP/server/artifact state, and a single
> pair cannot establish concurrency's effect on its rate. Four workers is nonetheless rejected
> for instability; no retry, assertion, timeout or product change is used to erase the finding.

> **DEVIATION (qualification finding, 2026-09-10):** Final JSON also records a second
> four-worker failure: `cp-jobs-inbox.agent-run.browser.spec.ts:135`, header Close dismisses
> the inbox but the launcher stays inactive for the 15-second focus assertion. This case
> passes in the isolated control and two/three-worker trials. Its baseline reproducibility
> is unknown; retain its separate trace and do not label it pre-existing without evidence.
> Four-worker totals are 231 actual passes, one expected failure and two unexpected failures,
> all 234 identities present with one attempt each. The interim one-failure count was incomplete.

Three is the selected local headless count: two to three saves 20.4%, while three to four
saves only 3.4% and four fails stability. The three-worker trial is 54.1% faster than the matched
isolated control and below 495 seconds; final-default repeat qualification is recorded below.
In the control, summed test durations total 1026.532 s; the two-worker ideal workload model
already costs 513.266 s. The largest indivisible file, `agent-run.browser.spec.ts`, has 83 cases
and costs 295.009 s alone, rising to 417.567 s in trial three. Concurrent aggregate test durations
rise 33.4%, while wall minus the critical worker's test durations is only 3.225 s: contention
within real test work, not dispatch overhead, limits further scaling. No files/cases are reordered.

CI explicitly retains one worker; the unchanged workflow calls this same npm script. A two-core
runner should not be asked to sustain the observed 6.18 average cores and 12.86 GB of the local
three-worker trial. The 8-core/16 GB case is an extrapolation, not a measured host: three workers
would leave only about 3.1 GB of a decimal 16 GB budget before OS/other apps and have bursts beyond
its 6.18-core average. Recommend the supported two-worker CLI override there (10.06 GB measured,
4.17 average cores, 594.49 s on this host); timing may be worse on fewer cores. CI's single-worker
control used 5.60 GB and 2.05 average cores here; Linux CPU/RSS/wall are not claimed measured.
Headed and PWDEBUG modes default to one because native clipboard isolation requires separate
headless browser instances; the helper independently refuses unsafe parallel overrides.

Default-suite follow-up is worthwhile given this measured 54.1% local gain, but needs its own
resource/clipboard/dual-server inventory and repeated qualification. Its 148-case config remains
unchanged in BR1. Final-default repeats and the remaining acceptance gates are recorded below.

Final-policy checks (2026-09-10): ESLint for both runner files, script typecheck, explicit
checkJs of the helper, documentation checks and diff whitespace checks pass. A Node 24.20.0
configuration probe confirms 234 cases in each of local headless (3), CI (1), headed (1),
`--debug` (1) and `PWDEBUG=1` (1), plus refusal of unsafe CI/PWDEBUG parallel overrides.
The actual Node 24, `CI=1` MCP browser smoke passes all four cases with one server/worker,
14.69 s wall and 3.35 GB sampled peak RSS; source remains unchanged during it. This is local
macOS compatibility evidence, not a Linux or full-CI measurement. Receipts are
`../br1-receipts/measurements/policy-probe.json` and `ci-node24-smoke/`.

## Final-default qualification (2026-09-10)

Three consecutive full runs on clean frozen commit `ae2955dc` use the actual local default:
`npm run test:e2e:agent-run -- --reporter=list,json`, without a worker override. No source edit,
alternate test/build run or contention intervened. Each resolves three workers, collects all
234 identities, has 233 actual passes plus the one authored expected failure, and records
exactly one attempt / retry zero per identity. Both canonical hashes match the control above.

| Run | Wall s | User CPU s | System CPU s | Total CPU s | CPU / wall | Sampled peak tree RSS GB |
|---|---:|---:|---:|---:|---:|---:|
| final-1 | 453.71 | 1983.83 | 827.28 | 2811.11 | 6.20 | 13.231 |
| final-2 | 477.02 | 2009.66 | 871.93 | 2881.59 | 6.04 | 13.231 |
| final-3 | 451.96 | 1966.28 | 832.17 | 2798.45 | 6.19 | 13.191 |

**Three-repeat gate passes, zero retries and zero flakes. Half-time target met in every run.**
Median 453.71 s, range 451.96–477.02 s; the slowest remains 17.98 s below the 495 s target.
Median improvement versus the matched 1030.92 s isolated control is 56.0%; versus the supplied
984 s historical green reference it is 53.9% (historical comparison is not a matched pair).
Peak sampled RSS across the chosen-count runs is 13,230,751,744 bytes, leaving only about
2.77 decimal GB on a 16 GB machine before OS/other software. The two-worker recommendation
for that smaller machine remains warranted. CPU totals rise by about one third versus serial;
the speedup is not free. These are observed runs, not a guarantee of future timing or freedom
from the independently recorded baseline race.

Receipts are `../br1-receipts/measurements/final-{1,2,3}/`; each records identical source before
and after, no contending samples, the frozen harness hash, full JSON, raw logs and artifacts.
Independent final review found no code blocker. Its stale Agent Run table row was corrected
only after this frozen sequence, alongside this evidence; the sharding contract remains one
paragraph and the other e2e ground rules are unchanged.

Four-worker Jobs finding detail: the Close action and zero-dialog assertion both pass, but
the background editor changes to Project Hub detail during dismissal and the final project-title
input owns focus. `AutomationWorkspaceHost.tsx:250-268` schedules launcher focus in rAF;
`ProjectDetail.tsx:397-405` separately schedules title focus on mount/project change. The trace
proves the route transition and final focus, not whether launcher focus briefly succeeded.
This competing focus handoff is the evidence-backed explanation; baseline reproducibility
remains unknown. All three final runs pass both this case and the six-photo Stop case.

## Integration acceptance and closeout (2026-09-10)

All integration commands run alone on clean `5905f86b`, with unchanged source before/after,
no contending samples and the same measurement harness. The only subsequent repository edit
is this final evidence record.

| Gate | Result | Wall s | Total CPU s | Sampled peak tree RSS GB |
|---|---|---:|---:|---:|
| `npm run test:e2e -- --reporter=list,json` | 148/148, one attempt each, no retries/flakes | 395.70 | 723.94 | 5.515 |
| `npm run verify` | All type, lint, contract, readiness and production-build checks pass | 56.05 | 88.72 | 3.341 |
| `npx vitest run --no-file-parallelism` with the wrapper-only JSON variable removed | 16,830 pass, 33 existing skips; 1,337 files pass, 1 skipped | 425.51 | 744.36 | 3.650 |

The default suite remains serial on its original 4179/4187 ports and has no cross-config
collision. Receipts are `../br1-receipts/measurements/default-acceptance/`, `verify-acceptance/`
and `unit-acceptance-clean-env/`.

> **DEVIATION (measurement finding, 2026-09-10):** The first unit invocation through the
> browser measurement wrapper failed three provider-free live-discovery assertions: the
> wrapper's `PLAYWRIGHT_JSON_OUTPUT_FILE` redirected child Playwright JSON away from stdout,
> which those assertions deliberately parse. Its output file contains the exact live-spec
> discovery JSON. No live provider call was made. Removing only that wrapper-added variable
> with `env -u PLAYWRIGHT_JSON_OUTPUT_FILE` makes all 17 tests in that file pass, then the
> complete unchanged serial corpus passes 16,830 tests. Preserve the failed 431.12 s run in
> `unit-acceptance/` and the focused correction proof in `unit-reporting-probe/`; the first
> run is invalid measurement setup, not an accepted unit gate or a retried browser flake.
> The browser harness and all previously qualified browser receipts remain unchanged.

Independent receipt audit recomputes both canonical hashes from raw JSON, checks three resolved
workers and clean `ae2955dc` before/after snapshots for every final run, and confirms unique
server PIDs, ports 4193/4194/4195, worker-0/1/2 artifact leaves, and nine distinct private cache
paths across the three runs, all subsequently removed. The source snapshot has 3,490 files
with identical tree hashes and empty patches in each final run. No unexpected result is hidden:
the untouched baseline's responsive race and both four-worker failures remain documented above.

Files changed are exactly `playwright.agent.config.ts`, new `playwright.agent.servers.mjs`,
the sharding paragraph plus its factual table row in `docs/agents/e2e-discipline.md`, and this
spec. No product code, spec assertion, timeout, npm script, lockfile, `tests/runner/**`, PLAN,
codex index or changelog changed. The npm entry point and CI workflow are unchanged.

Verified slices are committed as `610260fc` (resource audit/reference finding), `c7ed7ad9`
(isolated server lifecycle and routing), `ae2955dc` (measured three-worker default and serial
CI/headed/debug policy), and `5905f86b` (three-repeat qualification). This final documentation
commit closes the integration receipts. BR1 meets the requested half-time target; the default
suite is recommended for a separate inventory and qualification lane, not changed here.
