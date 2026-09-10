# BR1 — Shard the Agent Run browser suite across independent workers

Status: ⬜ planned 2026-09-09 (orchestrator). Hand to Codex (`gpt-6-astra`) after RF3 lands, so the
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
