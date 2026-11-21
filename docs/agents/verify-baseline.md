# Playbook: failure triage & baseline reproduction

For any contributor confronted with a failing test, a "known flake" claim, or a regression of
unclear origin. The one rule everything below serves:

> **Never attribute a failure — to yourself, to `main`, or to "flakiness" — without reproducing
> it at a known baseline.** A flake claim without a baseline reproduction is an unverified
> hypothesis.

## 1. Baseline procedure

1. Record the exact failing command and its full output first.
2. Take your changes out of the picture:
   - Uncommitted work: reproduce the baseline in a separate throwaway worktree without changing
     the working tree containing your edits.
   - A claim about some commit: check that SHA out in a **throwaway worktree**
     (`git worktree add /tmp/repro <sha>`) and rerun there — never trust the claim's own words.
3. Compare like with like: same command, same config, same port, same worker count.
4. Verdict must state: *reproduces at baseline — yes/no*, the exact commands, pass/fail counts,
   and wall-clock time for both runs.

**Timing is behavior.** Record suite duration in both runs. A change that turns a 1.4 m spec file
into 3.3 m is a regression even when everything passes (IMP13: one readiness poll inserted after a
main-thread-saturating click did exactly that, and flaked a drift-sensitive spec).

## 2. Attributing a regression between co-resident changes

When two changes share the tree and something broke, do a **three-way A/B**:

1. clean baseline in a throwaway worktree — run twice if timing matters;
2. change 1 only;
3. change 1 + change 2.

Whichever step first shows the failure owns it. This is mechanical and beats reasoning about
which change "couldn't possibly" matter.

## 3. Diagnosing "passes alone, fails in suite" (vitest)

The vitest pool isolates files, so this pattern is almost never shared state — it is
**worker-contention timing** hitting actionability windows. The failure's DOM dump usually names
the mechanism directly (an open dialog, a disabled control):

- **Disabled-click swallow** — `findBy*` proves presence, not actionability; `userEvent` silently
  no-ops on a `disabled` control. Wait for `disabled === false` before every busy-gated click.
  Watch for labels that flip one commit before the enabling flag does.
- **Radix aria-hidden** — open dialogs aria-hide the background, so `queryByRole(...) → null` can
  pass *spuriously* while async work is still pending. Wait on `ByText` (ignores aria-hidden)
  terminal copy instead.
- **Too-short async timeouts under contention** — the project raises testing-library's
  `asyncUtilTimeout` in `src/test/setup.ts`; don't reintroduce per-test 1 s waits.

The scoped landing gate (`npm run gate`) runs Vitest-related units plus fixed guards on the parallel runner;
`npm run gate:full` runs the complete corpus and is required before a release tag. Infrastructure changes fall back to all units
in the scoped gate. Nightly runs full unit coverage and production artifact checks. Browser
suites and the UI census are manual as of 2026-11-21. Use `npm run gate -- --browser` to
include selected browser checks. An unknown merge base or changed shared test infrastructure
selects every eligible group. A `package.json` edit is compared with the merge base by
meaning: any key other than `scripts` (dependencies, devDependencies, overrides, engines, `type` and the
rest) counts as infrastructure; a `scripts` entry counts only when the gate, Vitest or Playwright reach it
by name (from `gate`, `gate:full` and `verify`, from the gate's own modules, test configs, runners and
tests, through `npm run` chains, pre/post hooks and the script files those run). A new alias for people
keeps the scoped selection; `npm run gate -- --plan` prints which case applied. A test that passes serially and fails in the
selected gate is a finding about the test or shared state, never a reason to drop it. The
serial command `npx vitest run --no-file-parallelism` stays available for exactly this: reproducing
an order-dependent failure with one file at a time, then the seeded shuffle below.

**Repro tool:** a seeded shuffle turns a rotating flake into a per-seed deterministic battery:

```
npx vitest run <path> --sequence.shuffle --sequence.seed=<N>
```

Run several seeds red before the fix and the same seeds green after.

## 4. Playwright-specific ground rules

- The default and Agent Run suites start their own Vite dev servers from `globalSetup`
  (`playwright.default.servers.mjs` / `playwright.agent.servers.mjs`), and `npm run docs:screenshots`
  uses a `webServer` of `npm run dev` — **editing the tree while one of those runs lets HMR
  reload the app mid-suite and manufactures phantom failures.** Hold all edits until the run
  finishes; discard any baseline captured while the tree was being edited. The built-preview
  suites (`:shipped`, `:agentic`, colocation) serve `dist/` and do not hot-reload.
- A failure that reproduces on clean `main` under *new timing* is a **latent prior bug
  surfacing**, not noise — fix it at its root (IMP13: a spec booting outside the shared bridge
  gate failed only once a lazy chunk changed arrival timing).
- See [e2e-discipline.md](e2e-discipline.md) for suite names, ports, and wait rules.

## 5. Reporting

State plainly: what failed, whether it reproduces at baseline (with the commands), which A/B step
owns it, the mechanism if diagnosed, and what you did about it. If you *didn't* fix something you
found (a misclassification, an owner-level call), say so explicitly rather than silently skipping
it — surfacing unfixed findings is part of the job.


## Landing scope and mechanical pins

Run `npm run pins` when the first gate check reports mechanical drift; inspect the unified diff
for each pin. This regenerates source hashes, menu structure, chunk collisions and automation
artifacts. Provider wire snapshots encode behavior and are excluded; review then use
`npx vitest run src/lib/automation/agent/agentProviderTurn.test.ts -u` when appropriate.
The source refresh records HEAD in both revision fields. Check mode tolerates a later commit
with identical source bytes, because a pin cannot contain the hash of its own committing change.

`gate` continues after failures and prints their reasons together; `--fail-fast` restores early
exit. A step that fails while overlapped always runs again alone before it counts as red, but only
its failures run again: a unit shard reruns the files its Vitest JSON report did not mark passed, and
a browser suite reruns the `file:line` of each failed test in the failed projects. A step that cannot
name its failures (no report, an interrupted run, `did not run` tests, a static check) reruns whole. Only bundle consumers are skipped after a failed build. `--check-jobs` performs the same
foreign-process check without starting work. The final scope line identifies selected unit
counts and successful bundle checks. It says `browser=retired` by default and reports completed
browser suites with `--browser`. The released source assertion runs in
full/nightly proof; all other native-entry admission tests remain mandatory in scoped proof.

Historical observations from the owner, before browser retirement: static 80 s; units 520–550 s; default browser 250 s;
Ask/engine 115–200 s; census 103 s; bundle 1 s. These are contextual observations, not a matched
benchmark. Do not claim a measured improvement without fresh complete-command evidence.


Collection measurements on Darwin arm64, Node 24.20.0 (1,977 total / 1,778 editor files):

| Distributed source changes | Related plus guards | Discovery seconds |
| ---: | ---: | ---: |
| 1 | 22 | 20.56 |
| 10 | 689 | 20.85 |
| 50 | 838 | 20.62 |
| 100 | 1,098 | 21.18 |
| 200 | 1,195 | 19.93 |
| 400 | 1,376 | 19.95 |
| 800 | 1,488 | 19.97 |
| 1,200 | 1,552 | 19.69 |
| 1,800 | 1,635 | 19.69 |

These deterministic samples use a private Git index; source bytes and the normal index stay
unchanged. They measure collection cost and file counts, not execution savings. The count
cutoff is 1,200; selection covering at least 90% also falls back to all units. This avoids paying
roughly 20 seconds to omit only a small tail. Infrastructure and non-module assets use all units.


Quiet-machine scheduling trials (Node 24.20.0, fixed source workers, two browser workers):

| Workload | Wall seconds | Result |
| --- | ---: | --- |
| Unit alongside default browser | 635.44 pair; browser 380.81 | 237 browser passes; units 24,427 passes, one comment-rule failure |
| Ask alongside census, trial 1 | 215.59 pair; census 108.59 | 62 Ask passes; census no differences |
| Ask alongside census, trial 2 | 215.25 pair; census 107.15 | 62 Ask passes; census no differences |
| Ask alongside census, trial 3 | 215.06 pair; census 107.14 | 62 Ask passes; census no differences |
| Serial Ask control | 207.64 | 62 passes |
| Serial census control | 103.36 | No differences |

The accepted Ask/census pair saves about 95.6 seconds against the 311.00-second serial control.
It uses two Ask workers and the existing two-at-a-time census, with separate ports. That earlier
unit/default overlap trial did not qualify the change: its single trial was red on an adjacent
documentation comment and was not three passing trials. ADR 0142 records the later bounded
controller design; its red qualification measurements and limits appear below. `--fail-fast` runs everything
serially so its early-exit contract remains literal.


Final scoped landing run against `gate-green`, commit `7fdd7a103`, Node 24.20.0:

| Step | Wall seconds |
| --- | ---: |
| Pin check | 3.75 |
| Unit inventory | 0.99 |
| Typecheck / scripts typecheck | 2.90 / 1.70 |
| Lint / import rules | 24.63 / 4.76 |
| Docs / UI contract | 3.26 / 4.43 |
| Agent parity / automation / artifacts / hosted | 0.82 / 0.65 / 1.83 / 1.46 |
| Build / comments | 18.52 / 0.61 |
| Units | 562.98 |
| Default browser | 250.91 |
| Ask / census (overlap) | 215.06 / 109.38 |
| Bundle | 1.13 |
| Complete gate | 1,100.39 (18m20s) |

Result: `GATE_RESULT=GREEN scope=scoped skipped=none`. Infrastructure changes correctly selected
all 1,977 unit files: 1,967 passed and 10 skipped; 24,429 tests passed and 106 skipped. Default
browser passed 237 tests; Ask passed 62; census had no differences; bundle passed. No full gate
was run. The final line was `scope=scoped unit=all(1977/1977 files) browser=default,ask census bundle`.

This infrastructure-change run is not faster overall than the owner-provided 15–18 minute
range; those earlier observations are not a matched checkout comparison. Full units at 562.98 s
are slower than the supplied 520–550 s range, and default browser at 250.91 s is essentially
unchanged. The measured improvement is about 96 s from Ask/census overlap versus the matched
serial control. Ordinary source edits can omit unrelated units; their complete gate savings
are not asserted from these collection-only samples.


## Historical concurrent landing-gate measurements (2026-11-15)

**The under-ten-minute target is not qualified.** The implementation preserves the selected
proof, but the measured one-worker browser path exceeds ten minutes by itself. The Agent bundle
also exceeds the unchanged 375 kB budget. These measurements are a red qualification attempt,
not a passing landing receipt.

Implementation: `4c48df8d3` on `cx/fastgate3`. Host: Darwin arm64, 18 logical/physical cores,
64 GB RAM. Runtime: Node 24.20.0. Both Playwright invocations use one worker. The existing qualified
Vitest pools stay unchanged: six fresh source threads per controller, ordered fresh process forks,
and three independent-browser forks. This host receives two source controllers and four CPU
process controllers, plus the separate browser/socket controller.

The exact command for each candidate run is:

```sh
E2E_PORT_BASE=21100 E2E_WORKERS=1 npm run gate -- --allow-concurrent
```

The shell PATH selects Node 24.20.0 before running this command. Other lanes remain active; the
concurrency override is explicit in all logs. No quiet-machine performance claim follows from
these runs. Per-step CPU seconds include waited-for descendants through Darwin `/usr/bin/time -lp`.
Host idle cores are averages from `os.cpus()` counters over each step, including every other
process on the machine. CPU divided by wall gives that step's average occupied cores. Overlapped
rows must not be added to estimate wall time.

All three candidate runs collect the same 2,053 unit files and 25,196 case identities. The
initial revision collected 2,052 files and 25,181 cases; the difference is the new shard-helper
test file and added runner cases. Existing assertion and skip coverage is retained. Final report
hashes below distinguish identity from pass/fail status.

### Initial measurement and its limits

The initial unmodified gate at `6e4cf755c` ran before implementation. Its shell selected Node
26.12.1, which fails two native-entry admission assertions that pass unchanged under required
Node 24.20.0. Its unit step completed; its browser step repeatedly waited for a missing Warmer
starter tile. The run was stopped at 1,904.21 seconds to avoid repeating twelve two-minute setup
failures. It is not a completed baseline or a comparable end-to-end speed measurement. Ask,
census, bundle and chunk evaluation had not run.

The initial process sampler records one-second process-tree snapshots. CPU estimates reconstructed
from those snapshots are approximate: short-lived children can exit between samples, and phase
boundaries must be reconstructed from the untimestamped original log.
Its `ps` percentages are moving averages, so they do not establish accurate per-step idle-core
counts. That baseline measurement gap is retained explicitly; candidate instrumentation uses
actual cumulative host CPU counters. The complete raw sample stream remains with the logs.

### Fixture and test changes

The slowest thirty unit files below come from the initial full unit run. Full-size GPU parity,
protocol, filesystem, credential and publication tests keep their original pixels and assertions.
Three setup costs were changed:

- Campaign reuse: private per-case copies replace repeated rendering of the same immutable prior
  plan/release. Each review captures fresh file fences. Current catalog data are reset per case;
  cases that republish retain fresh rendering and publication. All 32 tests remain. The canonical
  Node 24 two-file control measured 112.56 seconds in this file before and 19.08 seconds after.
  The complete 35-case control took 136.51 seconds before and 38.31 seconds after; reported CPU
  was 91.32 versus 47.11 seconds. Its retained whole-photo-scale cohort took 21.84 versus 17.90
  seconds, so host variation remains visible. These are focused-cohort observations, not an
  end-to-end gate speedup claim. The alternate qualified command also passed the same 35 cases
  in 46.03 seconds, with reuse and whole-photo-scale each at 21.74 seconds.
- Marketplace disappearance: copy the already-built source bytes into the scratch input rather
  than regenerate three equivalent 960 × 720 fixtures. All 13 tests and the post-inventory source
  disappearance fault remain.
- Gate CLI compatibility: the installed-Vitest `--changed` flag test uses one representative
  qualified test file; separate full-inventory discovery and exact-union routing tests remain.
  Previously that flag probe alone could spend about 29 seconds collecting the entire graph.

An allocation rewrite in the whole-photo-scale fixture did not produce repeatable gains and was
removed. No renderer, image dimensions, test timeout, assertion or intentional skip was changed.
The draft-bar browser spec now submits the identical warmer request through the public composer
instead of clicking a starter that the photo row no longer offers. The old setup reproduced a
120-second timeout alone; the repaired case passed in 14.46 seconds, and all 16 cases in that spec
passed in 59.8 seconds, including 1440 × 900 and 1280 × 720 geometry. Product source is unchanged.

### Deliberate failure probes

Scratch branch `cx/fastgate3-failure-probes`, commit `38fc8e3fe`, retains both injected failures.
They are absent from `cx/fastgate3`.

- Unit: `GATE_BASE=50d0436cf E2E_PORT_BASE=21100 E2E_WORKERS=1 npm run gate --
  --only editor-unit --allow-concurrent` selected all 1,841 editor files because the probe is
  infrastructure. The injected assertion failed and remained red after the whole failed shard
  reran alone: `GATE_RESULT=RED:editor-unit`, `unit=unproven`; wall 317.69 seconds. An overlapping
  compatibility-test timeout passed on its isolated retry, leaving only the injected failure.
- Browser: `E2E_PORT_BASE=21100 E2E_WORKERS=1 npm run gate -- --only default-browser
  --allow-concurrent` drove real Chromium to the editor and failed an intentional assertion.
  A temporary PATH `npm` shim routed only the gate's inner `test:e2e` invocation to that one
  probe spec with one worker; the outer gate CLI, scheduler and exit handling were genuine.
  Result: `GATE_RESULT=RED:default-browser`, `browser=none`; wall 10.64 seconds.

The probes use the same shard/report and failure scheduler code as the measured implementation.
Later changes release the build after typecheck and narrow the expensive changed-flag fixture;
neither changes the injected-failure path. The focused gate/helper battery passes all 77 tests.

### Remaining qualification limits

At the original revision `6e4cf755c`, a fresh Node 24 production build passed in 19.31 seconds
and its unchanged bundle check failed at 376.28 kB against 375 kB. The measured implementation
fails at 376.30 kB. Reducing Agent first-use bytes is still required; the budget was not raised.
The baseline whole-photo-scale file passed alone: three cases, 17.34 seconds reported file time,
18.89 seconds command wall. Its timeout therefore did not reproduce in that standalone baseline
command. The concurrent configuration remains unqualified; load is a plausible contributor,
not an established baseline-flake verdict.

Run 2 records about 58 foreign test processes at 20:16 UTC with zero idle cores and load 61.5.
A later source retry had only 0.21 idle cores despite no matching foreign test-runner command;
a heavy Chromium process traced to a foreign Antigravity ancestor. Run 3 later reached 15 idle
cores. These are mixed-load runs. Browser-owning unit wall rose from 229.12 to 319.79 seconds
between runs 1 and 2 while reported CPU changed from 663.75 to 686.01 seconds; this is consistent
with contention but is not a controlled causal estimate. The one-worker default suite alone took
860.62, 942.45 and 926.22 seconds. Scheduling alone did not produce the requested total wall.

The build was already shared by the original artifact checks; this change preserves that single
build and releases it earlier. Development-server suites remain development-server suites.
All failed overlapped steps wait for peers to finish, then rerun alone before their failure counts. (Since then the rerun covers only the failed files or tests; see Landing scope above.)
No release/full-scope gate, coverage run, provider request, photo-quality claim or push is made.
The initial baseline's Node mismatch and incomplete browser step prohibit an overall speedup
percentage. Existing browser/GPU proofs run; no new photographic output was generated.


### Unrepaired findings and qualification still required

- `src/ui/canvas/agent/generalImage/generalImageCanvasHost.wholePhotoScale.test.ts:274`:
  the real-timer async full-size pixel oracle exceeded its unchanged 30-second limit in each
  initial overlap and persisted in run 2's internally isolated retry. It passed the corresponding
  retries in runs 1 and 3, the three-case original-revision control, and both final focused controls.
  A safe follow-up must reduce fixture/render CPU or admit this heavy case at lower resource
  pressure while preserving timer interleaving, full image sizes, byte identity, progress and
  publication checks. No precise safe optimization was established; the attempted allocation
  rewrite was rejected rather than advertised as a fix. The failure is not dismissed as a baseline
  flake: the standalone baseline did not reproduce it.
- `src/automationRuntime/generalImage/generalImageTaskController.deliveryGateVeto.test.ts:120`:
  run 1 observed its context before its critic-start assertion became true. The whole shard passed
  alone. The readiness assertion should wait for the critic-start stage it actually requires,
  retaining all pending-gate, Stop and publication assertions. This test is unchanged here.
- `scripts/generalImageWorker/collectionBroker.test.ts:370`: run 2's two concurrent calls returned
  `[false, true]` instead of the expected `[true, false]`; its whole shard passed alone. Investigate
  whether caller-order victory is a contract. If only exclusive approval is promised, assert exactly
  one approval independent of completion order, and retain a negative proof that two approvals fail.
  No approval assertion or production broker behavior was changed here.
- Run 2 census timed out on `page.goto(..., waitUntil: 'load')` under saturation, then completed
  alone in 120.61 seconds. The other runs passed census first time. No visual difference was waived.

A passing under-ten-minute landing receipt remains undone. The unchanged one-worker browser body
already exceeds that limit, the concurrent configuration still exposes a unit timeout, and the
pre-existing Agent bundle requires at least about 1.30 kB gzip of real first-use byte reduction on
Node 24. No budget was raised, renderer changed, timeout extended or test omitted.

### Post-measurement diagnostic correction

After the three frozen measurements, `22dca4ff1` changes only failure-message extraction
and assertions in the existing extraction test. Plain CLI `failed:`/`exceeded:` headings retain
contiguous diagnostic bullets before explanatory policy text. Generic fallback text excludes
an outer `real`/`user`/`sys` triplet and its recognized timing counters while preserving
late tool output from the separate stdout pipe. Raw step output, timing parsing, exit codes, scheduling,
selected tests, retries and final proven-scope logic remain unchanged. The regression failed first
with the actual footer-only summary, then the complete 77-case gate/helper cohort passed.

The full 77-case battery, `npm run typecheck`, `npm run typecheck:scripts` and `npm run lint`
pass after this correction. A read-only reviewer found no remaining material diagnostic issue.

The three complete timing runs therefore identify `4c48df8d3`, not the later diagnostic commit.
No complete gate or three new timing runs were performed after that diagnostics-only correction.
Final documentation and mechanical revision-pin refreshes follow it. These source-version limits
are part of the handoff; this is not three passing final-commit performance qualifications.

### Three complete scoped landing runs

| Run | Gate wall s | Complete command s | Unit passed / skipped / failed | Default / Ask passed | Result |
| --- | ---: | ---: | --- | --- | --- |
| 1 | 1551.41 | 1552.22 | 25090 / 106 / 0 | 269 / 82 | `GATE_RESULT=RED:bundle-budget` |
| 2 | 2057.26 | 2058.31 | 25089 / 106 / 1 | 269 / 82 | `GATE_RESULT=RED:bundle-budget,editor-unit+engine-worker+offline-pipelines` |
| 3 | 1574.63 | 1576.01 | 25090 / 106 / 0 | 269 / 82 | `GATE_RESULT=RED:bundle-budget` |

Final scope lines, in run order:

```text
scope=scoped unit=all(2053/2053 files) browser=default,ask census
scope=scoped unit=unproven browser=default,ask census
scope=scoped unit=all(2053/2053 files) browser=default,ask census
```

### Per-step measurements

Each cell is **wall seconds / time-reported CPU seconds / average host idle cores**. An isolated retry is a separate row. All 18 host cores enter the idle denominator. Synchronous inventory discovery has wall timing only; CPU/idle were not captured reliably for that orchestration step. Raw `ps` snapshots remain supplementary, not a substitute for cumulative CPU counters.

| Step | Run 1 | Run 2 | Run 3 |
| --- | --- | --- | --- |
| pins | 4.73 / 8.39 / 8.83 | 4.73 / 8.45 / 8.11 | 7.03 / 9.20 / 2.32 |
| typecheck | 6.73 / 7.79 / 1.45 | 8.46 / 8.46 / 0.21 | 9.77 / 8.01 / 0.20 |
| typecheck:scripts | 6.11 / 5.73 / 0.01 | 6.89 / 5.16 / 0.00 | 7.18 / 4.94 / 0.00 |
| lint | 99.06 / 68.95 / 0.04 | 108.73 / 67.98 / 0.17 | 99.58 / 63.41 / 0.04 |
| lint:imports | 11.26 / 10.43 / 0.61 | 8.09 / 8.60 / 6.09 | 9.82 / 9.13 / 0.48 |
| docs:check | 10.58 / 8.79 / 0.59 | 6.82 / 7.61 / 5.22 | 9.10 / 8.42 / 1.44 |
| ui:contract:check | 7.98 / 8.67 / 0.64 | 6.87 / 8.18 / 4.55 | 8.19 / 9.10 / 0.86 |
| agent:parity:check | 1.49 / 1.96 / 1.13 | 1.26 / 1.87 / 5.16 | 1.38 / 1.96 / 3.31 |
| automation:check | 1.04 / 1.40 / 0.93 | 0.92 / 1.35 / 6.30 | 1.05 / 1.46 / 3.09 |
| automation:artifacts:check | 2.90 / 3.91 / 1.36 | 2.60 / 3.84 / 4.40 | 2.93 / 4.06 / 2.31 |
| hosted:check | 2.20 / 2.09 / 2.68 | 2.15 / 2.25 / 3.91 | 2.40 / 2.43 / 3.61 |
| build | 67.55 / 68.03 / 0.00 | 82.05 / 70.23 / 0.00 | 72.18 / 62.28 / 0.00 |
| comments:check | 0.82 / 1.03 / 3.78 | 0.83 / 1.04 / 5.46 | 0.90 / 1.09 / 2.77 |
| unit:source-1 | 98.52 / 365.71 / 0.10 | 111.20 / 372.79 / 0.02 | 105.30 / 341.33 / 0.02 |
| unit:source-2 | 103.72 / 387.81 / 0.10 | 114.57 / 387.80 / 0.02 | 109.36 / 357.11 / 0.02 |
| unit:process-1 | 203.05 / 279.37 / 0.97 | 188.50 / 197.12 / 2.13 | 192.59 / 198.60 / 1.26 |
| unit:process-2 | 173.61 / 148.14 / 0.55 | 192.05 / 147.44 / 2.22 | 197.12 / 146.56 / 1.35 |
| unit:process-3 | 199.18 / 201.75 / 0.94 | 174.84 / 256.14 / 1.77 | 177.39 / 255.91 / 1.00 |
| unit:process-4 | 177.12 / 143.35 / 0.63 | 192.04 / 153.80 / 2.22 | 197.56 / 153.25 / 1.36 |
| default-browser | 860.62 / 1648.54 / 7.89 | 942.45 / 1700.81 / 6.86 | 926.22 / 1745.91 / 5.74 |
| unit:browsers | 229.12 / 663.75 / 4.46 | 319.79 / 686.01 / 1.33 | 210.76 / 622.85 / 6.14 |
| ask-engine | 556.46 / 958.03 / 7.72 | 707.71 / 1012.39 / 3.50 | 506.30 / 882.46 / 10.21 |
| ui-census | 146.44 / 340.66 / 1.92 | 36.63 / 1.03 / 0.00 | 130.60 / 321.32 / 3.52 |
| bundle-budget | 3.44 / 1.78 / 0.00 | 2.79 / 1.74 / 0.00 | 2.89 / 1.62 / 0.00 |
| chunk-evaluation | 68.72 / 116.87 / 0.41 | 64.44 / 113.59 / 2.98 | 66.11 / 113.67 / 0.75 |
| unit:source-1 (alone) | 52.81 / 336.36 / 5.48 | 75.65 / 333.14 / 0.21 | 50.49 / 327.33 / 7.27 |
| unit:process-4 (alone) | — | 111.80 / 129.44 / 5.96 | — |
| ui-census (alone) | — | 120.61 / 301.90 / 4.95 | — |
| bundle-budget (alone) | 1.33 / 1.67 / 9.18 | 2.69 / 1.85 / 0.01 | 1.09 / 1.46 / 12.48 |

Inventory walls: 1.12 s, 1.08 s, 1.49 s.

### Initial completed steps

The CPU column is an approximate sampled estimate with reconstructed phase boundaries, not the later `time -lp` measurement. Accurate baseline idle counts are unavailable.

| Step | Wall s | Approximate sampled CPU s |
| --- | ---: | ---: |
| pins | 5.19 | 7.88 |
| typecheck | 32.92 | 44.25 |
| typecheck:scripts | 11.83 | 16.83 |
| lint | 36.67 | 53.02 |
| lint:imports | 5.84 | 6.75 |
| docs:check | 3.82 | 4.20 |
| ui:contract:check | 6.75 | 7.71 |
| agent:parity:check | 1.04 | 1.61 |
| automation:check | 0.82 | 0.00 |
| automation:artifacts:check | 2.05 | 2.00 |
| hosted:check | 1.68 | 1.34 |
| build | 22.99 | 54.27 |
| comments:check | 0.73 | 0.00 |
| editor-unit+engine-worker+offline-pipelines | 1293.82 | 1915.47 |

### Slowest thirty initial unit files

These are reported file durations in the initial contended Node 26 run, not quiet-machine rankings or matched speedup claims.

| File | Seconds |
| --- | ---: |
| `scripts/campaignEditions/core/reuse.test.ts` | 148.834 |
| `scripts/marketplaceBatch/batch.test.ts` | 111.856 |
| `src/lib/automation/agent/creativePartner/finishingRegions.parity.browser.test.ts` | 87.520 |
| `scripts/gate.test.ts` | 57.394 |
| `scripts/catalogue/catalogue.process.test.ts` | 57.338 |
| `src/ui/canvas/agent/cp11MaskedRegions.parity.browser.test.ts` | 43.025 |
| `scripts/campaignEditions/core/workflow.test.ts` | 42.105 |
| `src/ui/canvas/agent/creativePartnerCandidateAdapter.parity.browser.test.ts` | 38.970 |
| `scripts/campaignLocations/workflow.test.ts` | 33.700 |
| `scripts/webDelivery/workflow.process.test.ts` | 33.311 |
| `src/lib/automation/agent/creativePartner/layeredBackdrop.parity.browser.test.ts` | 31.687 |
| `scripts/ai-treatment-run.test.ts` | 27.899 |
| `src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts` | 25.848 |
| `scripts/webDelivery/prepare.admission.process.test.ts` | 21.615 |
| `src/ui/canvas/agent/subjectBackground.parity.browser.test.ts` | 19.443 |
| `scripts/featureAnnotate/browser.process.test.ts` | 18.747 |
| `src/engine/ops/maskedGaussianBlur.portrait.browser.test.ts` | 18.502 |
| `src/ui/canvas/agent/generalImage/generalImageCanvasHost.wholePhotoScale.test.ts` | 16.901 |
| `scripts/openai-automation-cli.test.ts` | 15.532 |
| `scripts/check-ui-contract.test.ts` | 14.532 |
| `src/ui/panels/LayersPanel.test.tsx` | 14.061 |
| `src/ui/dialogs/ExportDialog.test.tsx` | 13.953 |
| `scripts/photoCrops/authoring.process.test.ts` | 13.050 |
| `scripts/generalImageWorker/collectionJournal.test.ts` | 11.936 |
| `src/engine/Compositor.adjustmentMasks.parity.browser.test.ts` | 9.930 |
| `scripts/generalImageWorker/geminiImageService.collateralGate.test.ts` | 9.725 |
| `src/ui/panels/ColorPanel.test.tsx` | 9.328 |
| `scripts/generalImageWorker/workingInputRegistry.findingScoped.test.ts` | 8.513 |
| `scripts/generalImageWorker/geminiImageService.test.ts` | 8.284 |
| `scripts/generalImageWorker/provider.test.ts` | 8.243 |

### Corpus and receipt identity

| Run | Unique unit files | Unit cases | File multiset SHA-256 | Case-title multiset SHA-256 |
| --- | ---: | ---: | --- | --- |
| 1 | 2053 | 25196 | `488813e92a258a46e44710696d21dfa50fa164bea898313d9ab0bc5a37cf5e9f` | `1b0a55751cc3ccb148f5615ace621df3421b80271bb4d92dd4d9f9fbe87bad92` |
| 2 | 2053 | 25196 | `488813e92a258a46e44710696d21dfa50fa164bea898313d9ab0bc5a37cf5e9f` | `1b0a55751cc3ccb148f5615ace621df3421b80271bb4d92dd4d9f9fbe87bad92` |
| 3 | 2053 | 25196 | `488813e92a258a46e44710696d21dfa50fa164bea898313d9ab0bc5a37cf5e9f` | `1b0a55751cc3ccb148f5615ace621df3421b80271bb4d92dd4d9f9fbe87bad92` |

Case identity hashes include the file and full test title, preserving duplicates. Outcome hashes also include status, so a failed run deliberately differs from a passing unit result. The browser identity hashes include project and spec/title identity, excluding timing.

- Run 1: unit outcomes `05fb9d724e4f5c4fe0deba4ad26444a7915cea948043bfa82fc6c98db621caf1`; default `3077b20a2efeaf0681c32a72b4c3c696704a119f4e96ef744a73d23425f76d77`; Ask `146e497dccb2ef77185ad9fe27fe8eeaf861bdab11489a4a9bcd1254aeb9b7bf`.
- Run 2: unit outcomes `d611fe1cd8c0be33a7c845284e98721841e3ef5dc8747f851e24bf77d2d2825f`; default `3077b20a2efeaf0681c32a72b4c3c696704a119f4e96ef744a73d23425f76d77`; Ask `146e497dccb2ef77185ad9fe27fe8eeaf861bdab11489a4a9bcd1254aeb9b7bf`.
- Run 3: unit outcomes `05fb9d724e4f5c4fe0deba4ad26444a7915cea948043bfa82fc6c98db621caf1`; default `3077b20a2efeaf0681c32a72b4c3c696704a119f4e96ef744a73d23425f76d77`; Ask `146e497dccb2ef77185ad9fe27fe8eeaf861bdab11489a4a9bcd1254aeb9b7bf`.

Raw local receipts remain under `.artifacts/fastgate3/`: `candidate-{1,2,3}.log`, matching `.samples.json`, `summary.json`, `contention.jsonl`, initial report copies, probe logs, and fixture controls. Validated final unit JSON reports are in `.artifacts/gate/run-ktE8Hr`, `.artifacts/gate/run-WZhnGA`, `.artifacts/gate/run-CmCqnJ`. These generated receipts are not committed source.
