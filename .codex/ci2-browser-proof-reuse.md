# CI2 — recent explicit browser proof for narrow prose pushes

Superseded on 2026-11-21 by the [browser-retirement decision](../docs/adr/0142-concurrent-landing-gate.md#browser-retirement-2026-11-21).
This specification records the former CI policy and its evidence.

## READ FIRST

Read `AGENTS.md`, `PLAN.md` (wave CI notes and both 2026-09-10 corrections),
`docs/agents/spec-authoring.md`, and the three `.github/workflows/` files.
The owner selected the complete CI1 advisory dated 2026-09-10, originally at
`/Users/josenunez/.gimpshop-worktrees/ci1-receipts/opinion.md`. This committed
spec carries its decision and reasoning; the receipt is not runtime authority.

## Decision and evidence

Retain both full suites for every changed behavioral tree, reuse a recent
explicit full pass only for the narrow prose delta, and keep unknown cases
running. CI1 documented 31 distinct product defects exposed by browser scenarios
and one additional chunk-policy defect (RF3). It found no attributable incident
where a GitHub rerun caught a defect after the same candidate passed both full
local suites; that is missing evidence, not evidence that CI adds no protection.
Actual GitHub browser duration and runner capacity were not observed. Local
three-worker timings must not become a hosted-CI speed estimate. The Agent
suite's 234 expected outcomes include 233 passes and one authored expected failure.

The rejected latest-push filter admits untested code: A passes both suites, B
changes code and fails or is canceled by prose-only C, then B..C looks exempt.
Only A..C can establish eligibility. A positive executable-path list would also
silently exempt unfamiliar build or harness inputs. RF3 demonstrates why scripts
matter to the browser oracle.

## Invariants

1. CI still starts on every push/PR to main. Every PR, manual dispatch, other
   event/ref, and uncertain case requires both existing full browser commands.
2. Consider only the twenty most recent successful CI push runs on this
   repository's main. Require a completed successful run, its exact attempt,
   an unambiguous successful `build-and-test` job on that run's SHA, and exactly
   one successful completed step for each of `Browser canaries` and
   `Agent Run browser canary`. Both step completion times must be within 24 hours
   and not in the future. A skipped step never counts. Inherited proof never
   renews its age. The limits are policy choices, not measured optima.
3. Check checkout identity and ancestor reachability, then the complete local git
   tree delta from that proven SHA to the candidate, never push.before..push.after
   or GitHub's bounded changed-file list. Only regular mode-100644 Markdown
   additions/modifications/deletions at `PLAN.md`, `README.md`, `CHANGELOG.md`,
   direct `.codex/*.md`, and direct `docs/plan/*.md` are exempt. Disable rename
   detection and inspect both paths as delete/add. Nested paths, mode changes,
   symlinks, submodules, generated docs and all other paths require browsers.
4. Missing/malformed/ambiguous metadata, missing git history, diff errors, API
   failures, checkout mismatch and expired proof mean full execution. Lookup
   exhaustion buys extra testing, never a skip. Full git checkout is required.
5. Preserve every existing non-browser gate, unconditional Chromium provisioning
   before coverage, CI worker/retry policies, diagnostics and hosted database job.
   Keep the browser step names stable because they are the explicit proof identity.
6. Key concurrency by event name and ref. Manual proof runs cannot cancel the
   automatic push deployment gate. Pushes may still supersede pushes; the
   cumulative proven-ancestor diff makes canceled-code-then-prose safe.
7. The decision helper has no candidate-controlled dependencies. The workflow
   checks the helper's reviewed byte digest before executing it; changing the
   helper also requires an explicit workflow pin update. Both are non-exempt.
   Read immutable bytes with `git show` at the workflow revision, requiring that
   revision to equal the eligible push SHA. This is workflow-reviewed authority,
   equivalent to the inline proposal, not an independent trust anchor against
   someone authorized to rewrite the workflow itself. Load it before npm install
   or any candidate tooling. No extra credential or
   write authority is introduced; prior Actions metadata needs `actions: read`.
8. Every decision has a machine-readable record and a human-readable run summary:
   execute versus reuse, reason, candidate, examined proofs, cumulative paths,
   and (for reuse) proof SHA, run URL/id, attempt, both completion times and age.
   A skipped browser step must never be represented as a fresh pass.
   Bound displayed paths to 64 entries / 4 KiB per record, preserving the full
   path count, truncation flag and SHA-256 of the full JSON path list. The
   classifier still sees the complete diff. Proof/candidate SHAs identify the
   reconstructable full delta without exceeding GitHub's summary size limit.

## Accepted failure mode and production boundary

A fresh deployment of a prose-only descendant can occur without a fresh full
browser process. After all current non-browser CI and the hosted database job
pass, `deploy.yml` can rebuild and deploy the exact candidate SHA: a newly
SHA-stamped build of a recently browser-tested executable tree. Build identity,
final production bytes and up to 24 hours of environment drift are not browser
tested anew. A changed runtime/build/test/dependency/workflow file cannot inherit
proof. Unnecessary full runs on missing proof or innocuous non-exempt files are
accepted. Untested code carried across canceled/failed pushes is not accepted.

Even unconditional browsers use dev servers, while hosted deployment rebuilds
with hosted environment values; neither policy supplies byte-exact browser proof
of the final release. Vite embeds git SHA; hosted uses a service-worker kill
switch, while standalone also changes its PWA cache version. Manual CI cannot
deploy through the existing push-only hosted condition. The separate manual
`deploy-static.yml` remains unchanged and has no new browser gate.

## Design and alternatives

Use a testable `scripts/ci-browser-proof.ts` with a co-located Vitest test and a
small workflow loader. The helper separates decision logic from injected
read-only Actions/git adapters. It must be usable against real historical commit
ranges with explicitly synthetic metadata; git history cannot prove a GitHub pass.

CI1's alternatives remain outside this lane: a separate browser workflow needs
a same-SHA join before deploy; nightly-only or post-deploy subsets admit behavioral
regressions; merge queues change the direct-main release contract; authenticated
local receipt reuse needs a new trust mechanism. If behavioral pushes stay slow,
measure independent runner jobs/shards (each one worker) before larger runners.
Explicit tag/manual hosted releases are a separate owner decision.

## Ownership and acceptance

CI2 owns this spec, `.github/workflows/ci.yml`, its new helper/test, and the
helper's row in `scripts/README.md`. No product edits, npm-script changes,
`package-lock.json` changes, or edits to either deploy workflow. The orchestrator
owns `PLAN.md`, `.codex/README.md` and `CHANGELOG.md` and must index this spec.

Before permitted checks, poll `ps aux | grep -E 'vitest|playwright|chrom|vite'`
and wait for BR2's timed work to be quiet. Run only the focused command
`npx vitest run --no-file-parallelism scripts/ci-browser-proof.test.ts`, lightweight
YAML/expression validation and `npm run -s docs:check`. Exercise real prose
commits including ce2553f8 and c9495b8b, plus mixed/code ranges and the canceled
code/prose scenario, reporting assumed metadata separately from actual git facts.
No Playwright, full Vitest corpus, build or `npm run verify` in this lane.
The orchestrator owns the full acceptance sweep (typecheck, scripts typecheck,
lint, build, unit coverage, both Playwright suites and automation/docs gates).
No GitHub Actions run can be observed locally; report that limitation explicitly.

## Monitoring and reversal

For the first month, record decisions, proof SHA/run attempt/age and cumulative
paths in CI summaries and JSON logs. Join existing run/job/Playwright metadata
to record browser durations, queue/cancellation time, retries/expected failures,
deploy result and browser-only regressions with discovery origin (local gate,
GitHub gate, scheduled or production). Do not infer test counts from step success.
Review after two weeks or twenty main pushes, whichever first supplies useful
data; no time saving is claimed before that observation.

Immediately reverse reuse if an exempted path changes executable behavior, a
skipped candidate contains non-prose changes relative to its cited proof, or a
production/browser regression is attributable to inherited proof. If savings
are small, restore unconditional browsers and prioritize runner-matrix measurement
or explicit releases. Manual CI dispatch is the always-full diagnostic escape
hatch; it does not establish hosted publish authority.

## Implementation evidence

Baseline: clean `codex/ci2` at `ce2553f8b38cb2f929ab1dc2403e293b61881ad5`.
The spec was committed first as `d8fafbd9`; implementation is `34063bc9`.

- Node 24.20.0, after a recorded quiet-process check:
  `npx vitest run --no-file-parallelism scripts/ci-browser-proof.test.ts` passed
  **106/106 tests**, one file, 258 ms runner duration. This is focused logic and
  integration-contract evidence, not a browser or full-corpus measurement.
- Focused ESLint on the two new TypeScript files passed with no findings.
- `actionlint` 1.7.12 validated all three workflow files' YAML, structure and
  Actions expressions, exit 0. ShellCheck was disabled; this was not execution
  of an Actions runner. The official macOS ARM64 archive checksum was verified.
- `npm run -s docs:check` ran on quiet ground and stopped at the missing
  `ci2-browser-proof-reuse.md` row in `.codex/README.md`. The owner explicitly
  reserves that index for the orchestrator; it was not edited. Checks after that
  early stop are not claimed green. The new helper has its required
  `scripts/README.md` row.
- Real-history checks passed **9/9** on the committed helper's exact byte hash
  `a5eb167b88985ac7d82b8cd4ffc44d9de9414e2ead697b5255f66985067996d2`.
  They used the production git adapter with actual ancestry/raw diffs. Only the
  historical checkout identity and API metadata were injected, explicitly.
- No npm scripts, lockfile, orchestrator-owned files or deploy workflows changed.
  `git diff --check` passed. No build, Playwright, full Vitest corpus, full
  typecheck or `npm run verify` ran; these remain with the orchestrator.
  **No GitHub Actions run was observed.**

The focused tests cover both named steps in the exact attempt, successful vs
skipped/failed/canceled/in-progress metadata, fork/manual/PR identities, duplicate
jobs/steps/runs, twenty-run bound, expiry/future/malformed timestamps, inherited
proof chains, canceled/failed code followed by prose, complete raw diff parsing,
rename endpoints, deletion, mode/symlink/submodule changes, unknown paths, missing
history/API failures, summary serialization/bounding, digest mismatch before
execution, TypeScript stripping/data-URL import, AST-enforced builtin-only helper
dependencies, and a failure after selecting reuse that must reset to run.

| Actual git range | Actual delta | Metadata assumption | Verdict |
|---|---|---|---|
| `c9495b8b..ce2553f8` | PLAN only, 1 path | Both steps passed 1 hour ago at base | Reuse |
| `3cb255e1..c9495b8b` | PLAN only, 1 path | Both steps passed 1 hour ago at base | Reuse |
| `322e0ba6..ce2553f8` | PLAN + two direct `.codex` Markdown files, 3 paths | Both steps passed 1 hour ago at base | Reuse |
| `c84370d5..ce2553f8` | Mixed scripts/config/workflows/tests/docs, 41 paths | Both steps passed 1 hour ago at base | Run both |
| `f00cee12..6bbedb076` | Code/test-only, 20 TypeScript paths | Both steps passed 1 hour ago at base | Run both |
| `c9495b8b..ce2553f8` | PLAN only | Proof older than 24 hours | Run both |
| `c9495b8b..ce2553f8` | PLAN only | No available proof | Run both |
| `c84370d5..ce2553f8` | Full mixed delta, despite a later prose commit | Failed intervening code run | Run both |
| `c84370d5..ce2553f8` | Full mixed delta, despite a later prose commit | Canceled intervening code run | Run both |

These are actual commit ranges, not authenticated push boundaries or observed
GitHub run outcomes. Reproduction harness and JSON evidence are retained at
`/Users/josenunez/.gimpshop-worktrees/ci2-receipts/`. The committed tests remain
portable and do not depend on that local receipts directory or historical git
objects being present in every developer checkout.

Orchestrator landing tasks: add this spec's index row, rerun docs and full
verification, then observe the first real CI run (which must execute browsers
because this change touches scripts/workflow) and a qualifying later prose run.
Check the cited attempt's two explicit successful steps and both outcome summaries
before claiming the optimization works on GitHub. No local result here establishes
deployment, runner timing, token permission or live API qualification.

> **DEVIATION (implementation, 2026-09-10):** CI1 suggested inline JavaScript.
> The owner explicitly prefers a unit-testable script. The digest-pinned loader
> keeps the reviewed workflow as authority and prevents a changed checkout helper
> or imported candidate module from choosing a skip. Duplicate matching jobs or
> browser step names refuse proof instead of accepting the first match.

> **DEVIATION (implementation, 2026-09-10):** The loader uses
> `actions/github-script@v8` for its Node 24 runtime, rather than the advisory's
> v7/Node 20 inline JavaScript. TypeScript is stripped by Node without importing
> candidate tooling. The helper is pinned by raw SHA-256 and imports only the two
> explicitly tested Node builtins. Any helper-loading or pre-publication formatting
> error resets the entire result to run. The Actions API's documented numeric-offset
> timestamp format is accepted alongside UTC Z, with calendar/offset validation;
> date-only and timezone-free strings are refused. Summary path truncation affects
> presentation only, and records the complete delta's identity.

Official implementation references:
[attempt-specific workflow jobs and timestamp examples](https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run-attempt),
[github-script v8 / Node 24](https://github.com/actions/github-script#v8), and
[workflow context identity](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#github-context).
