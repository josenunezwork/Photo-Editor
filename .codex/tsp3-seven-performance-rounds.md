# TSP3 — Seven further measured performance rounds

Owner request (2026-09-06): “do 7 more rounds of this on areas with a lot of time still. get creative.”
Baseline: `15efc48166b87673d7a693a2cfb88507230dc2dd`, clean `codex/test-suite-performance`.
Status: complete as seven measured rounds; all integrated gates pass. The owner
requires larger whole-command gains; continued work is TSP4.

## Read first

Read AGENTS.md, PLAN.md, CLAUDE.md, docs/agents/verify-baseline.md,
docs/agents/e2e-discipline.md, docs/agents/spec-authoring.md, and TSP1/TSP2 evidence.
The user's current Astra and implementation instructions supersede the older implementer routing.
AGENTS.md's cloned dependencies rule supersedes CLAUDE.md's obsolete symlink example.

## Objective and evidence

Remove the largest remaining unnecessary computation without reducing what tests prove.
The latest clean Agent gate took 462.52 s command wall / 1873.21 CPU seconds; ordinary serial
Vitest took 327.12 s / 383.33 CPU seconds. Those are dated single-host observations, not fresh
TSP3 measurements. Vitest's largest bodies include ai-treatment-run (12.040 s), mounted
AgentRunWorkspace (9.458 s), text browser (5.512 s), CLI subprocesses (4.139 s), and reference-image
canonicalization browser (3.682 s). Source comes from the preserved TSP2 passive timing export.
Default browser timing remains unavailable after the culling repair because system sleep interrupted
its full rerun. Its older isolated multi-select control was 19.86 s command / 97.36 CPU seconds.

Do not rerun rejected TSP2 compilation-cache, atlas or thumbnail-cache ideas without a materially
new mechanism and proof. Readback duration may include prior GPU work; eliminating a read does not
necessarily eliminate that work. Do not manufacture seven successful patches: each round records
an accepted measured improvement, or an evidence-backed rejection and the next candidate considered.

## Seven rounds and initial ownership

| Round | Owner context | Initial target and measured opportunity |
|---|---|---|
| 1 | astra_default_gpu | Default editor interaction fixtures: multi-select spends about ten seconds waiting for full-size rendering in its prior trace; preserve all true full-size rendering witnesses |
| 2 | astra_agent_browser, mounted analysis support | Remaining Agent/browser or mounted completion work: distinguish real rendering from poll lag; mounted main file is 9.458 s; choose the largest supported new mechanism |
| 3 | astra_runner_cost | Isolated Vitest process/bootstrap cost: compare fresh isolated threads for a reviewed pure-Node partition; retain forks for process-sensitive tests; independently consider dependency prebundling |
| 4 | astra_source_scans | Repeated source parsing and static contracts: identical fresh source reads, safe lexical rejection, file-local AST reuse, no stale persistent cache |
| 5 | astra_browser_runtime | Two module-browser tests currently boot application JavaScript unnecessarily; 9.194 s combined measured file execution; preserve browser-native modules, CSS and fresh contexts |
| 6 | astra_calibration_bench | Exhaustive numerical/corpus assertions: 393216 matchers over 196608 floats, boxed full buffers, repeated BMP variation scans; keep every sample and independent real render |
| 7 | astra_subprocesses | Real CLI/subprocess and integration startup: inspect the 12.040 s treatment runner first, then conditional heavy imports/config initialization without changing credential/process semantics |

Root assigns exact file ownership before edits. Each writer uses a separate worktree with APFS-cloned
node_modules. Root alone edits this spec, PLAN and documentation indexes. Independent Astra review
challenges proof preservation before integration. Helpers are justified by reduced measured work,
not code deduplication alone. No overlapping source ownership is permitted.

## Constraints

1. Preserve assertions, case identities, native input, resource/history/consent proof, numerical
   tolerances, complete calibration corpora, coverage surfaces/floors, original skips/expected failure,
   and retained failure screenshots/traces. Changes to a proof require an explicit equivalence argument.
2. Keep one serial measurement/test/build slot across all worktrees. Parallelize reading and disjoint
   edits, never competing benchmarks. No HMR edits within the checkout serving a running browser.
3. File isolation stays enabled. Never use singleThread, isolate:false, VM reuse or shared evaluated
   application modules. Thread routing is experimental until fresh-worker and fork-boundary proofs pass.
4. npm scripts are additive-only. No dependency version change, native dependency, paid provider,
   broad environment bypass, production timeout shortening, publishing or deployment is authorized.
5. Use real same-origin browser hosts and fresh contexts. Fixture setup must preserve relevant pixels,
   topology, alpha, state and revisions; do not mutate live state then clear history to manufacture it.
6. Record wall/user/system CPU and outcomes, not just test-body duration. Use matched alternating
   baseline/candidate samples where material. Check real versus monotonic elapsed time; discard any
   run interrupted by sleep or competing work. Never bypass protective system sleep.
7. Product changes need focused behavior proof and a changelog entry if user-visible. Test-only work
   does not. Credential entrypoint tests continue exercising their real subprocesses.

## Execution and acceptance

Commit this plan before implementation. Each round first records its exact candidate, owned files,
baseline command, expected proof, and rejection threshold in a scratch lane brief. Run small stop/go
probes before broad edits. The root schedules slots, preserves logs, and integrates only reviewed
commits with demonstrated benefits. A rejected large idea may lead to a smaller justified change;
report the actual reduction without extrapolating to unrelated suites.

After all seven rounds are resolved, run one clean integrated npm run verify, full serial Vitest,
full coverage if its inputs changed, full default and Agent Playwright, plus privacy/bundle checks.
Do not duplicate full gates per lane. The final default gate also resolves TSP2's outstanding
correctness verification; it cannot retroactively supply an unmeasured TSP2 performance baseline.
Run additional artifact/provider gates only if their source/configuration boundary changes.

Record exact revisions, test counts, failures and baseline attribution, measured reductions, rejected
ideas and remaining work. Commit locally in coherent chunks. No push has been requested.

## Round receipts

Six reviewed rounds are integrated through `4639a791`; Round 3 is rejected after measurement and
independent review. Final integrated gates passed at `c5ed465c`; durable findings follow.

| Round / cohort | Baseline command wall | Candidate command wall | Baseline CPU | Candidate CPU | Integrated commit |
|---|---:|---:|---:|---:|---|
| 1: multi-select | 18.765 s | 10.330 s | 93.210 s | 19.620 s | `6ef17ae7` |
| 1: Guard absence | 10.975 s | 7.765 s | 38.705 s | 10.370 s | `6ef17ae7` |
| 2: secondary mounted workspace, 65 tests | 17.885 s | 13.740 s | 20.205 s | 16.945 s | `656c0354` |
| 4: six source-contract files, 91 tests | 5.515 s | 4.290 s | 7.490 s | 6.035 s | `d93e96a1` |
| 5: two module-browser files, 11 tests | 9.885 s | 2.335 s | 16.905 s | 3.550 s | `821fe53d` |
| 6: numerical/corpus assertions, 29 tests | 5.900 s | 3.950 s | 6.565 s | 4.755 s | `4003c698` |

Each row uses two alternating baseline/candidate pairs and includes fixture or harness work.
CPU is user plus system for the command. Every accepted sample passed with valid real/monotonic
clocks. These are focused cohort results; do not add command durations with repeated startup or
multiply their percentages across the repository. No complete TSP3 gate or whole-suite gain is
claimed yet.

Round 1 imports real compact seven-layer archives for two interaction cases. Original gestures and
assertions remain; mounted checks prove topology, nontrivial mask, raster resources, selection and
empty history. Full-size rendering, undo resources, context loss and parity witnesses remain.
Round 2 changes 23 initial setup goal entries to focused paste plus exact value checks; actual
editing, consent revocation and provider-identity typing remain. The weaker browser wait candidates
were not implemented: most apparently long polls were executing real rendering work.

Round 4 preserves fresh source discovery and visitor semantics with file-local AST reuse and
conservative lexical prefilters. Actual source mutations proved untracked violations, escaped
identifiers, comment-sensitive checks, async callees and changed-bytes cache invalidation. All
sentinels were removed with restored hashes. Retaining ASTs trades some memory for CPU: macOS peak
memory footprint rose about 209 to 234 MB even though reported maximum RSS fell. Do not describe
this as a memory reduction.

> **DEVIATION (Round 5, 2026-09-06): the initial stylesheet assumption was false.**
> The old config-free host requested the application entry, but it failed on undefined
> `__AGENT_RUNS__` before installing CSS. The first lightweight host loaded the full stylesheet;
> it passed every existing assertion but changed the CSS environment, so its timing is rejected.
> The accepted unstyled same-origin host exactly matches the old CSSOM and computed HTML/body/root
> styles. It made 8 observed requests versus 349, with actual native text/reference imports and no
> app-entry error. All 11 original case bodies remain byte-identical and contexts remain fresh.

Round 6 scans every float, raster byte and BMP payload byte with exact mismatch diagnostics,
rather than creating hundreds of thousands of matcher objects or boxed copies. Two independent
renders, complete corpora and thresholds remain. Negative proofs cover NaN/infinity/bounds,
first/middle/last differences, mismatched lengths/dimensions and late unique payload bytes.

All five rounds have focused lint/type or source-equivalence evidence and independent review;
Round 6's integrated typecheck remains part of the final gate. Temporary records are
`/private/tmp/tsp3-round1-results.json`, `tsp3-r2-receipt.md`, `tsp3-round4-receipt.md`,
`tsp3-round5-receipt.md`, `tsp3-r6-receipt.md`, and the authoritative
`/private/tmp/tsp3-measurements.jsonl`.

### Round 3 resolved: reject automatic thread routing

The exact 148-file, 2065-test pool experiment passed four runs: forks 21.970/21.780 s,
threads 10.770/10.790 s; midpoint CPU 24.630/14.555 s. The earlier 178 count was arithmetic.
A guarded routing prototype also passed an actual standard CLI run over those files plus its
42 policy tests: Node 26 explicit forks 24.63 s / 27.78 CPU, mixed pools 12.42 s / 16.93 CPU.
Resolved discovery proved 148 thread files plus one fork file, no duplicates, maximum active
module count one, and the fork began 209 ms after the last thread completed.

Native CJS/ESM caches, globals, environment, storage, mocks and timers retained fresh-file isolation
under both pools on Node 26.3.0 and a temporary official, SHA256-verified Node 24.20.0 runtime.
Node 24's 149-file explicit-pool comparison passed: forks 19.15 s / 21.28 CPU, threads 11.95 s /
16.36 CPU. Node 24 automatic admission and mixed coverage qualification were not completed,
because the proposal failed the maintenance decision first. All accepted experiment clocks are
valid. These results establish an opportunity, not a shipped runner improvement.

> **DEVIATION (Round 3, 2026-09-06): reject automatic root routing.**
> The safely guarded partition requires reviewing and fingerprinting 317 inputs, including 311
> source files, plus the source-path inventory. Editing any input or adding/removing any source
> file restores ordinary forks for all 148 tests until a human reviews the boundary again. This
> produces an intermittent roughly eleven-second saving against a 327-second full-suite baseline,
> while adding an admission helper, policy tests, a large manifest and recurring approval work.
> Root and independent review concluded the maintenance cost outweighs the gain. Automatically
> refreshing the fingerprint or weakening isolation would undermine the reason it was safe.

Three prototype review defects were repaired before the final bounded probe: inherited include
arrays could concatenate, CLI environment overrides could escape qualification, and two pools
could overlap despite no-file-parallelism. Exact include/complement configuration, conservative
CLI fallback and sequential groups resolved them. This is a measured rejection on value and
maintenance, not an unresolved claim that threads cannot isolate these tests.

No runner config, admission helper, manifest, policy tests or new runtime/dependency is integrated.
The uncommitted isolated prototype and native/resolved-routing records remain in
`/private/tmp/tsp3-round3` and `/private/tmp/tsp3-r3-*`; ordinary and watch commands retain their
existing runner. The full root coverage gate still runs because accepted test inputs changed.

### Round 7 accepted: compiler reuse and runtime startup

Integrated commits are `0f213b54` (native TypeScript incremental checking), `0013b865`
(explicit treatment readiness), and `4639a791` (lazy CLI decoder imports). Only five owned files
changed. Independent review found no must-fix issue. No npm script, dependency, Vite configuration,
strictness, include, noEmit, or timeout changes were made.

| Mechanism | Baseline command wall | Candidate command wall | Baseline CPU | Candidate CPU |
|---|---:|---:|---:|---:|
| Repeated app typecheck, two samples | 13.650 s | 2.045 s warm | 19.370 s | 3.735 s |
| Repeated scripts typecheck, two samples | 3.440 s | 0.970 s warm | 6.660 s | 1.975 s |
| Treatment runner file, three-pair median | 12.810 s | 11.270 s | 21.380 s | 20.580 s |
| CLI subprocess cohort, three-pair median | 4.870 s | 4.370 s | 7.350 s | 6.730 s |

Cold incremental checks still perform full checking: app 13.73 s and scripts 3.49 s. The compiler
infers separate ignored `tsconfig.tsbuildinfo` and `tsconfig.scripts.tsbuildinfo` caches. Baseline
`tsc -b` took 13.65 s with empty cache and 13.67 s on the unchanged second run; the candidate build
compiler stage took 0.08 s after a valid app cache. A prior 1.85 s config-transition run is excluded
from cold comparisons. The 22-invocation invalidation matrix detected all eight intended source,
dependency, scripts-only, configuration and build errors, with fourteen green seed/restoration
checks. Temporary fixtures were removed with exact-byte restoration receipts. Warm gains are not
a promise for new checkouts or changed dependencies.

The treatment runner now proceeds after DOMContentLoaded and the existing live
`readiness.state === 'ready'` signal, then rechecks readiness and title. A facade awaiting canvas
actions cannot satisfy the new check. A new semantic test also proves detachment after polling
refuses and disposes the page. Real canary, two-target export, redirect poisoning, exact URL,
credential and timeout checks remain. Image decoders are imported only in their original
image-bearing CLI branches; all five real credential-boundary child invocations remain.

Final lane checks passed 48 tests across treatment, CLI and image ingestion, actual mock image-bearing
edit and smoke CLI commands, both typechecks and focused lint. Every accepted clock sample is valid.
Evidence is `/private/tmp/tsp3-round7-receipt.md`, its measurement receipt, the invalidation results
and restoration records. The integrated full gates are still pending; these focused gains must not
be summed into an unmeasured whole-suite percentage.

## Final integrated gate (2026-09-06)

All gates passed on clean `c5ed465c047f659031246c72c1eaee77c6c68e92`, Node 26.3.0 / npm 11.16.0,
with one serial slot and valid real/monotonic clocks. No browser retries or source edits occurred.

| Gate | Outcome | Command wall | CPU (user + system) |
|---|---|---:|---:|
| verify / production build | Both typechecks, lint, contracts and build passed | 54.79 s | 86.60 s |
| Ordinary Vitest | 1078 files / 14289 tests passed, one existing file/test skip | 347.00 s | 408.47 s |
| Full coverage | Same 1079 file identities and per-file case counts; all 7 groups / 28 floors passed | 446.38 s | 525.45 s |
| Default browser | All 122 unchanged identities passed, no retries | 412.87 s | 1400.66 s |
| Agent browser | All 144 expected outcomes, retained authoring expected failure, no retries | 506.94 s | 2029.33 s |
| Standalone privacy | Passed | 0.54 s | 0.55 s |
| Bundle / WASM / precache | Passed all existing shape and byte checks | 1.02 s | 1.30 s |

The app compiler cache existed at gate start; the scripts cache did not. These gate times are not
a cold-checkout or fully warm compiler comparison; Round 7's paired cache-state evidence remains
the causal compiler result. An external reporter resolution error stopped the first ordinary
attempt before collection. The successful runs used the same public startVitest/parseCLI passive
harness as TSP2; it changes no pool, isolation, test selection or coverage settings. Preserve the
startup failure as harness evidence, not a product-test failure. The build gate was carried
forward unchanged rather than rerun.

Coverage statements/lines are 200106/255290 (78.38%), branches 68441/80388 (85.13%), functions
10596/12563 (84.34%). Configuration is byte-identical to the baseline, Git blob
`73b16659d5ad77cb2da02c884087168f52e5576b`. Compared with the older summary, statement coverage
increased by three; covered branches fell seven while the reported branch denominator fell ten.
No covered product source or exclusion changed. The old summary lacks branch maps, so exact
counter equality or a specific cause is not claimed.

The ordinary command is slower than the earlier 327.12 s observation. Its 21 directly edited
test files reduced execution from 39.5015 to 27.1711 s; the other 1058 increased 5.5335 s in
execution, while setup/collection/preparation/environment rose broadly. Total reported phases
increased 6.9290 s and unattributed runner time 12.9110 s. This supports the focused causal
results but does not establish a whole-suite speedup. Agent is likewise slower than its earlier
462.52 s observation despite unchanged Agent test/config source. No minutes-scale runtime gain
is claimed for TSP3. The successful default gate closes TSP2's outstanding correctness check
on this successor revision, not an unmeasured TSP2 default performance result.

Evidence: `/private/tmp/tsp3-final-attempt-1.json` (verify and startup-only reporter failure),
`/private/tmp/tsp3-final-attempt-2.json` (all remaining gates with carried verify), passive timing
exports and retained browser artifact directories using that prefix. The shared measurements
JSONL contains exact commands, revisions, CPU, RSS and clock validity. Independent reviewers
checked round behavior, ordinary/coverage enumeration and browser identity preservation.

### Owner steering: pursue minutes, not another small fixture pass

After reviewing the modest scale of the results, the owner requested minutes off complete long
commands. TSP4 carries that work forward: eliminate a duplicate full-unit acceptance pass, then
test actual hardware rendering and broader fresh-worker startup mechanisms. The prepared 32-file
retained-timing diagnostic was canceled and never run; it would not meet the new priority.
No publishing action has been requested or performed.
