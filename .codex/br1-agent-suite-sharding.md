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
