# BR2 — Shard the default browser suite, reusing BR1's isolation machinery

Status: ⬜ handed to Codex (`gpt-6-astra`) on 2026-09-10 at the owner's direction, on BR1's
measured recommendation. Baseline: `main` after the four-lane wave. Claude plans and gates.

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
