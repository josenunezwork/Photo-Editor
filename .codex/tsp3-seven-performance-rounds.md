# TSP3 — Seven further measured performance rounds

Owner request (2026-09-06): “do 7 more rounds of this on areas with a lot of time still. get creative.”
Baseline: `15efc48166b87673d7a693a2cfb88507230dc2dd`, clean `codex/test-suite-performance`.
Status: in progress. Seven investigation and implementation rounds form one integration milestone.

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

Six reviewed rounds are integrated through `4639a791`. Round 3 routing and final integrated gates
remain pending. Raw receipts are temporary; durable findings follow.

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

### Remaining runner and compiler decisions

Round 3's exact 148-file, 2065-test CLI pool experiment passed four runs: forks 21.970/21.780 s,
threads 10.770/10.790 s. Midpoint CPU was 24.630/14.555 s. This proves a substantial cohort
opportunity, not the final routing implementation. The earlier 178 count was arithmetic; the
exact reviewed inventory contains 148 files. Native ESM/CJS, environment, global, mock, timer and
storage isolation sentinels pass with distinct actual thread IDs. All process-sensitive, browser,
provider, UI and unreviewed tests remain candidates for the original fork boundary.

Adoption must resolve review findings about inherited include-array concatenation, CLI environment
and browser overrides, and multiple pools running concurrently despite no-file-parallelism. The
final configuration must prove exact discovery, preserved global serial execution, unchanged coverage
surfaces and fallback after source/path/config/runtime drift. Watch and unknown/programmatic callers
fall back. No private Vitest options mutation is accepted. A temporary official Node 24.20.0 runtime
was downloaded and checked against its published SHA256 for version qualification; installed defaults
and dependencies are unchanged. Node 24 routing is not qualified yet.

Round 7 additionally investigates the compiler's native incremental option in tsconfig.json, with
separate inferred app/scripts cache names and unchanged npm commands, strictness and inclusion.
Cold population, warm reuse and source/dependency/config-error invalidation are measured separately.
This is distinct from TSP2's rejected Node compilation-cache experiment. The conditional Vite plugin
proposal is deferred; no production Vite configuration change is planned.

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
