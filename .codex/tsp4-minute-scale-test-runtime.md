# TSP4 — Minutes off complete verification commands

Status: complete for the accepted publication scope; owner requested a stopping point. Deferred browser experiments are preserved separately. Baseline c5ed465c on codex/test-suite-performance.

## Read first

Read AGENTS.md, PLAN.md, docs/agents/verify-baseline.md, docs/agents/e2e-discipline.md,
docs/agents/spec-authoring.md, and .codex/tsp3-seven-performance-rounds.md. Integrate after
TSP3 c5ed465c and its completed gates. Root owns the spec, PLAN, indexes and integration;
lanes use disjoint worktrees with cloned dependencies. The owner explicitly requested Astra.

## Why this lane exists

Owner steering on 2026-09-06: “dont go for little gains ... we need minutes off not seconds.”
TSP3's six accepted changes improve their matched cohorts, but the final ordinary command is
347.00 s, not faster than the prior 327.12 s. Changed-file execution fell 12.33 s while broad
retained setup/collection/preparation and unattributed runner costs rose. Coverage passed in
446.38 s, verify in 54.79 s, and all 122 default browser cases in 412.87 s. The Agent baseline passed all 144 expected outcomes in 506.94 s wall / 2029.33 CPU seconds. Do not call those focused improvements a minutes-scale result.

The local gate ran the full unit corpus twice (ordinary then coverage): both contain the same
1079 files and 14290 cases. CI already runs only coverage. A consolidated acceptance entrypoint
can remove 347.00 wall / 408.47 CPU seconds of duplicate work; this is a workflow saving, not
an individual-suite or CI speedup. Uninstrumented runs remain needed for runner performance proof.

Prior browser profiling recorded SwiftShader software rendering and approximately ten seconds
of queued-render synchronization in a full-size case; PNG encoding cost only 2.6 ms. Current
renderer and full-suite attributable rendering cost are unknown. Installed Playwright's documented
chromium channel selects bundled full Chromium/new headless, allowing a small causal experiment.

## Goal

Remove minutes from complete commands with unchanged proof, or report the measured limit honestly.
Prefer actual CPU reductions as well as wall time. In addition to eliminating the duplicate
acceptance pass, target at least 60 seconds from an individual long suite and 120 seconds across
the nonduplicated suite sequence. These are stop/go targets, never permission to weaken tests.

## Constraints

1. Preserve test identities, assertions, complete corpora, coverage groups/floors, intentional
   skips/expected failure, resource/history/authority proof, native input and diagnostics.
2. Keep one serial benchmark/test/build slot across all worktrees. A deliberate parallel-runner
   candidate is one measured workload; never overlap it with another baseline or candidate.
3. Retain fresh per-file workers and browser contexts. Never use isolate:false or singleThread.
   Explicitly distinguish JS-realm isolation from OS-process requirements and native-addon state.
4. No product authority, provider credentials, paid calls, live transport or publishing changes.
   No dependency/browser download unless the available installed runtime is insufficient.
5. Keep existing npm entrypoints intact; add a consolidated acceptance entrypoint. Record any
   later justified deviation in this spec before integration.
6. No repeated large source-hash manifest or global source-inventory reapproval for small savings.
7. Freeze source within serving checkouts. Keep failed logs/traces and discard sleep-interrupted
   performance samples. Compare wall, CPU, RSS and full outcomes; no summed microbenchmark fiction.

## Suggested design and ownership

Deviate with measured justification recorded here.

| Lane | Owner | Boundary and decision |
|---|---|---|
| Full acceptance | astra_gate_duplication | package.json and README.md only; verify → full coverage → default browser → Agent browser → privacy/bundle. Every existing gate remains available. |
| Rendering backend | astra_gpu_minutes | Isolated probe configs first. Compare actual renderer/float/context-loss capabilities for existing headless shell versus channel chromium. If renderer remains software with similar cost, stop immediately. If material, pair unchanged full-size cases, then unchanged parity/context-loss and full suites. No OS-specific forced renderer or relaxed pixel tolerances. |
| Broad fresh threads | astra_runner_cost; astra_test_architecture review | Qualify Node plus DOM JS-realm tests with stable fork categories for scripts, browser, provider/security, process and native-sensitive tests. Dependency-level qualification may be appropriate; no per-source approval. Native load attempts and optional jsdom canvas require explicit treatment. First prove isolation/discovery/serial sequencing, then matched full ordinary and coverage command savings. |
| Browser lanes | astra_browser_sharding, held pending earlier outcomes | Only consider independent Vite/companion/MCP processes, ports, caches and artifact directories. Main Agent vs complement gives an ideal ~211-second scheduling opportunity, before contention. Report increased CPU/RSS honestly. Never merely raise workers against the shared singleton server. |

Shared Vitest browser/server startup is rejected by its whole-envelope ceiling: nine relevant
files total only 56.63 seconds across ordinary and coverage including assertions. Another fixture
sweep is not the primary mechanism: remaining default fixtures plausibly offer tens of seconds,
and Agent full-resource witnesses consume much of the apparent removable budget.

## Acceptance and reporting

Use existing c5ed465c full runs as the current correctness/baseline evidence. Do not rerun the
ordinary full suite merely before coverage when no runner comparison is required. For actual
runner changes, obtain paired uninstrumented evidence as well as the full coverage gate.

Run npm run verify, full coverage, both complete browser suites, standalone privacy and bundle
checks on affected final inputs. Carry forward only gates with an explicit unchanged-input basis.
The accepted workflow chain itself requires package/docs verification and constituent-command
evidence; do not repeat every constituent solely to test shell && composition.

Every accepted runtime change must show complete command wall/CPU outcomes, exact discovery,
unchanged diagnostics and independent review. Reproduce failures at a known baseline before
attributing them. Record rejections promptly when their ceiling is below the owner's bar.

Report workflow minutes removed separately from suite runtime reductions and concurrency gains.
Include actual cold/warm policy, runtime version/renderer, isolation limits, source revisions,
unresolved failures and local publish state. The owner subsequently authorized direct publication
of each verified improvement to main (see the dated publication note below).

## Initial results and necessary precision correction

The additive `verify:full` command is integrated as `b2c6be68`, following independent review.
It composes existing gates and preserves existing entrypoints. Its removed duplicate pass was
347.00 s wall / 408.47 CPU; do not claim a measured CI or individual-suite improvement. Package
and documentation checks remain part of final integration; the explicit shell chain does not
justify another full execution of equivalent already-verified constituents.

The first GPU experiment confirmed the same Chromium 149.0.7827.55 selects SwiftShader in the
existing headless shell and ANGLE Metal / Apple M5 Pro with `channel: 'chromium'`. Both retain
WebGL2, float color rendering and context loss. All eight unchanged full-size witness runs passed:

| Witness | Shell wall samples | Hardware wall samples | Mean shell CPU | Mean hardware CPU |
|---|---|---|---:|---:|
| Raw checkpoint and context loss | 18.37 / 18.19 s | 14.64 / 11.18 s | 59.52 s | 11.02 s |
| Keyless edit, mark and provenance | 35.22 / 35.92 s | 8.45 / 8.74 s | 254.92 s | 10.31 s |

These are controlled witnesses, not a measured whole-suite saving. Full command experiments
were held when the unchanged Metal LUT oracle failed, while blend/Blend If passed. The exact
same parity configuration passes all three specs on SwiftShader. The original failure log and trace-extracted numerical counterexample are retained under
`/private/tmp`. The repaired parity run reused its scratch output directory and Playwright removed
the original trace ZIP; it is not preserved. Original test/config sources remain available from
the baseline and saved scratch files. This evidence-retention mistake does not change the recorded
failure or subsequent verification.

> **DEVIATION (precision contract, 2026-09-06): a blanket browser-only switch cannot preserve
> the old hardware-interpolation promise.** CPU RGB is approximately
> (0.235827748, 0.523839754, 0.553077754), while Metal's hardware interpolation gives
> (0.236046031, 0.522872686, 0.553904355), beyond the unchanged 0.00005 bound. Explicit shader
> interpolation matches the CPU bound. Independent arithmetic reproduces the Metal result to
> 1.3e-8 by rounding lattice fractions (0.71, 0.31, 0.37) to 1/256 steps. The filtering extension
> promises availability, not that application error bound; this does not establish a defective
> GPU or a nonconformant driver. The existing test explicitly forces raw hardware interpolation,
> so preserving its obsolete mode assertion literally is impossible on this device.

Root approved a bounded product correction: canonical highp trilinear shader interpolation using
eight exact lattice texelFetch samples, NEAREST texture state, and removal of the obsolete mode
uniform/selection. Keep domain normalization, size limits, nonlinear off-grid samples, alpha and
all numerical tolerances. Update the browser and co-located GPU oracle to exercise the corrected
shipped contract, record any exact title mapping, and retain the original failure as evidence.
GIMP_ALGORITHMS' hardware-filter wording needs correction, ADR 0038 a dated clarification and the
changelog a user-visible precision entry. Do not route parity to software to hide the discrepancy.

The GPU lane owns texture3d, color LUT shader, executor binding, paired GPU tests and the two
algorithm documents after checking source readers. Root owns this spec/changelog. Independent
precision review is `astra_lut_precision`. Subsequent acceptance includes Metal and SwiftShader
parity, executor-path proof, a representative full-image LUT cost check, complete browser commands
and the affected unit/coverage/build gates. No tolerance reduction or platform-specific forced
renderer is authorized.


## Accepted full browser result (2026-09-06)

GPU implementation `8fe594a7` is integrated as `f5e6932d`. All nine integrated file SHA256 values
match the frozen full-run inputs in `/private/tmp/tsp4-gpu-frozen-inputs.json`; the tested diff
on `c5ed465c` hashes to `76733c2140f9a0926386a7032e17874762ee5837d368036f82804f8960452e16`.

| Complete command | Baseline wall | Candidate wall | Saved wall | Baseline CPU | Candidate CPU |
|---|---:|---:|---:|---:|---:|
| `npm run test:e2e` | 412.87 s | 331.35 s | 81.52 s / 19.74% | 1400.66 s | 632.81 s |
| `npm run test:e2e:agent-run` | 506.94 s | 339.95 s | 166.99 s / 32.94% | 2029.33 s | 765.64 s |
| Combined | 919.81 s | 671.30 s | **248.51 s / 27.02%** | 3429.99 s | 1398.45 s |

This removes **4m08.51s from the two full browser commands** and reduces reported command CPU
by 59.23%. It meets the individual and combined nonduplicated runtime goals. These are one full
baseline/candidate sample per suite on this Mac, supported separately by the two alternating
unchanged-witness pairs above. Clock gaps were below 0.01 s. Fresh test contexts do not establish
cold OS, browser, Vite or shader caches. Command CPU is not a measurement of total machine energy
or GPU utilization. Other hosts may use different graphics backends; no Linux speedup is claimed.
The full comparison includes the channel change and the necessary precision correction together.

All 266 expected outcomes remain accounted for: default 122 passes; Agent 143 ordinary passes
plus the same one narrow authoring expected failure. Zero retries and no status changes. Agent
identities match exactly. Default has one explicit LUT identity mapping:

- Before: `Chromium 3D LUT hardware and manual interpolation match nonlinear CPU pixels`
- After: `Chromium 3D LUT shader interpolation matches nonlinear CPU pixels and clamped boundaries`

The obsolete raw hardware/mode assertion is replaced by the corrected shipped precision contract;
it is not literally unchanged parity coverage. The nonlinear counterexample and RGB/alpha bounds
remain, while twelve size-2/3/32 interior, endpoint and out-of-domain inputs exercise both the direct
shader and actual `OpExecutor.applyEffects` with its asset, texture, uniform and framebuffer wiring.
Other browser assertions and fixtures are unchanged. Independent numerical review found no blockers;
an independent receipt review checked the exact identities, logs, frozen diff and arithmetic.

Repaired parity passed on both Metal and SwiftShader (3/3 each). Focused units passed 15 with the
historical Node-without-WebGL skip; browser runs provide real GPU proof. Types, scripts types, lint
(0 warnings), imports, docs, source-pin inventory and diff checks passed on the frozen lane inputs.
The representative 1600×1000 size-32 LUT check measured twenty readback-completed frames per sample:
old hardware 24.3/13.6 ms versus precise shader 19.5/17.4 ms. These overlap; no faster-LUT claim is
supported. Earlier zero-time and coalesced batch probes were not accepted as per-frame evidence.

Evidence files: `/private/tmp/tsp4-gpu-receipt.md`, `tsp4-gpu-full-comparison.json`,
`tsp4-gpu-full-default-timing.json`, `tsp4-gpu-full-agent-timing.json`,
`tsp4-gpu-original-counterexample.json`, and full logs `tsp3-tsp4-gpu-full-default-1.log` /
`tsp3-tsp4-gpu-full-agent-1.log`, all under `/private/tmp`. The original failure log is
`/private/tmp/tsp3-tsp4-gpu-parity-candidate-1.log`. The original trace ZIP is absent as disclosed above.
Root build/full coverage and final acceptance documentation remain pending.

## Broad-runner qualification in progress

The corrected candidate routes 993 source tests to fresh isolated threads and retains 86 process
boundary files as forks. Actual public CLI discovery matches all 1079 files. Native loader attempts,
including swallowed optional environment imports, are recorded before the environment initializes;
ordinary setup and cleanup check the record while `--no-addons` independently blocks loading. Node
24 and 26 Node/DOM isolation probes passed. These guardrails enforce a test contract, not an
adversarial security sandbox or equivalence of native C++ process state.

The first 65-file canary failed despite 876 passing assertions: Vitest mutated a shared `define`
object, leaving a UI build flag undefined and producing an unhandled error. That sample is rejected.
Independent define copies fix the aliasing; actual runtime flags and alias checks passed in both
projects. The corrected canary passed 65 files / 876 tests with zero errors, 18.52 s wall / 25.32 CPU
versus 23.37 s / 29.63 CPU baseline. This screens the full experiment; it is not a full-suite saving.
A same-source ordinary CLI baseline/candidate pair, including the integrated GPU correction, is now
authorized. Acceptance still requires at least 60 s off that complete command and improved CPU.


> **DEVIATION (acceptance workflow, 2026-09-06):** AGENTS.md previously named only the ordinary
> serial Vitest command as its session unit gate. A complete coverage command executes the same
> corpus, so AGENTS.md now explicitly accepts that gate and reserves duplicate ordinary execution
> for runner comparisons or instrumentation-sensitive investigations. This makes the additive
> `verify:full` workflow consistent with the contributor contract; it removes no coverage floor,
> test family, failure check or existing command.


## Full-runner rejection and publication priority (2026-09-06)

The same-source full ordinary baseline passed 1078 files plus one skip, 14289 cases plus one skip,
with zero unhandled errors, in 350.95 s wall / 411.57 CPU seconds. The candidate finished in
257.48 s / 327.79 CPU but **failed collection in two files**, leaving twenty cases uncollected.
Its apparent 93.47-second saving is rejected and must not be reported as an accepted speedup.
The guard correctly detected Rollup native loading: benchmarkTasks.test.ts imports the bundle
checker and agentLookBoundary.contract.test.ts imports the actual Vite configuration. These are
build-tool process boundaries, not reasons to weaken native-load detection. Exact discovery alone
did not prove that every discovered case executed. A bounded process-exception correction remains
under investigation; no runner configuration has been integrated.

The reviewer-confirmed late-cleanup fix uses a captured original nextTick to expose attempts
after ordinary hooks. Returned-beforeAll cleanup and environment teardown each produce exit 1
on Node 24 and 26; clean Node/DOM isolation passes on both. Unknown explicit configs retain forks,
and experimental platform admission is limited to Darwin. These qualification results remain
valid, but they do not turn the incomplete full candidate into a passing command.

> **DEVIATION (publication, 2026-09-06):** the owner now explicitly requests pushing each verified
> improvement directly to main. The root prioritizes final build/coverage/privacy/bundle acceptance
> for the integrated GPU/workflow improvement, then fast-forwards and pushes main. Further runner
> work stays isolated and is published only after its own complete acceptance.

Fetch confirmed local main and origin/main both at e3e3871f with no divergent commits; the current
performance branch is 37 commits ahead before this note. Its historical staging extraction and
TSP1–TSP3 work are within the earlier authorized scope and passed the recorded successor gates.
Existing dirty exploratory worktrees remain preserved. The root checkout is the sole publishing
checkout; no force push, branch deletion or unrelated worktree merge is planned.


Final acceptance attempt 1 stopped at documentation indexing: the new verify:full alias was
documented in the project README but missing from the scripts/README.md Alias table. The exact
docs command passes on the clean GPU baseline 8fe594a7 and fails on the integration until that
single index row is added. No product or browser input changes are required. The failed attempt
log is retained; final acceptance restarts with a unique attempt number after the index correction.


Final acceptance attempt 2 passed verify/build, then the actual npm coverage entrypoint exposed
two pre-existing CLI-fixture failures: check-architecture-map.test.ts and check-section-maps.test.ts
passed undefined as a lifecycle argument, which invokes the helper's process-environment default.
Under npm that default is test:coverage rather than absent. The exact targeted npm lifecycle
reproduced both failures on clean GPU baseline 8fe594a7 (21 pass / 2 fail), while scoped fixture
environment setup and restoration passes all 23 cases. Both original helper implementations remain
unchanged; the same cases also now explicitly prove refusal when the ambient lifecycle is
test:coverage. Test cardinality remains 14290.

The unsuccessful complete coverage result was 14287 passes, 2 failures and one skip in 451.67 s;
it is not a green acceptance gate. Preserve its log/outcome map. Final acceptance reruns complete
coverage after the fixture correction, plus scripts types, focused lint and docs. The previous
complete static/build gate carries because product/build inputs are unchanged; browser hashes still
match the accepted full GPU runs. These failures came from using the actual npm entrypoint, unlike
the earlier direct public-runner measurement harness.


## GPU/workflow acceptance complete (2026-09-06)

Final actual-npm coverage at 5985ebaa passes 1078 files plus one skip and 14289 cases plus one
skip, all 14290 collected cases, with no failures. All seven coverage groups and 28 floors remain
unchanged and pass. Command time is 449.90 s / 524.79 CPU seconds; this is correctness evidence,
not a coverage speedup claim. Report totals: statements/lines 200084/255284 (78.37%), branches
68460/80404 (85.14%), functions 10597/12572 (84.29%). Product LUT source changes and observed
V8 execution maps mean counters are not claimed byte-identical to the older pre-GPU report.

The full static/build gate passed at 75d062f0 (37.59 s), followed after the two test-only fixture
edits by clean scripts typing, focused lint and documentation checks at 5985ebaa. Product/build
inputs did not change. Standalone privacy passes; bundle/WASM/precache/shape gates pass (entry
291.84 kB, boot 518.70 kB, install-precache 1028.74 kB, Agent on-demand 405.11 kB and non-Agent
348.08 kB gzip). Every measurement clock is valid. Browser full gates carry by identical engine,
test and config hashes; other differences from the verified GPU lane are documentation, the
additive npm alias and the two isolated CLI-test fixture repairs.

Acceptance receipt: /private/tmp/tsp4-final-attempt-3.json and its full coverage outcome JSON.
All rejected attempts remain preserved. The GPU/workflow portion is ready for direct-main
publication; the broad runner remains a separate, unintegrated candidate.

The owner additionally requested two hours of further large-lever work, from 18:00:33 to
20:00:33 UTC on 2026-09-06. A larger Astra read-only fanout has rejected below-minute coverage
reporting, source-index, import-graph, DOM cleanup, CPU-corpus and protocol-wait proposals.
Priority candidates are the corrected fresh-thread runner, two isolated Agent browser lanes and
carefully bounded scheduling. Final verification/publication retains a 25–30-minute reserve.

## Second-window checkpoint: production worker integration (2026-09-06)

GPU/workflow publication succeeded at `9e6f02da`; local main and origin/main match that commit.
The corrected V4 runner prototype now passes all 1079 files / 14290 cases with no unhandled
errors, 991 fresh thread files and 88 fork files, maximum one active module. Compared with the
same-source ordinary baseline, wall time falls 350.95 → 256.59 s (94.36 s / 26.89%), reported CPU
411.57 → 324.24 s (87.33 s / 21.22%). Reported maximum RSS rises 950,190,080 → 1,513,570,304 bytes
(59.29%). This is one full baseline/candidate sample with approximately 37 minutes between the
baseline finish and candidate start, including intervening publication gates. No cold-cache,
aggregate-process-memory or energy claim is supported. Receipt: `/private/tmp/tsp4-runner-full-pair-v4.json`.
The earlier incomplete V3 result remains rejected.

Production admission is intentionally narrower than the prototype hypothesis: explicit serial
execution on qualified Darwin Node 24/26 only. Default parallel `npm test`, watch/programmatic or
unknown launch/config modes, dependency drift, optional canvas and process-launch overrides retain
the original fork configuration. Stable process-boundary patterns plus the two actual native
build-tool imports remain forks. Source edits need no per-file hash approval. A dependency lock
digest and maintained Node/DOM/late-native-load qualification support the runtime boundary; this
does not make a worker thread equivalent to an OS process.

Production helper integration, independent review and actual npm full coverage remain pending.
No runner speedup has yet been published. Parallel audits have screened out coverage report
generation, import-only changes, shared source indexes, DOM fixture sweeps, CPU algorithm fixtures
and protocol polling because their entire measured removable envelopes do not reach a minute.

The next browser candidate uses two independent Vite processes and origins, each with its own
companion/MCP state, optimization cache and artifacts, while preserving one worker per server.
Post-GPU measured Agent file costs are 180.069 s for the 77-case main file and 156.792 s for the
67-case complement. The 156.8-second ideal saving is only a scheduling ceiling; complete concurrent
runs and a matched serial control must prove actual savings, CPU/RAM costs and all 144 outcomes.
No concurrent browser result is claimed yet.

Production worker commit `6de65a03` is integrated as `695777cb` after independent review.
The maintained qualification passes on Node 24 and 26; actual npm runtime globals/lifecycle
fixtures and exact 1079-file discovery pass. Root adds the documented `test:runner:qualify`
entrypoint and `.process` naming convention. Complete actual-npm coverage and verify/build now
run on these production inputs before publication. Coverage remains defined once in the original
root configuration; no coverage include, exclusion, denominator policy or floor was changed.

Integrated acceptance attempt 1 passes full verify/build (36.91 s) but the maintained qualifier
fails its environment-setup negative case in the actual `Photo Editor` checkout. Its embedded
fixture used URL.pathname, retaining `%20`; require then catches MODULE_NOT_FOUND before reaching
the native extension loader. The temporary lane path had no space. Independent review confirms
the cause. Using fileURLToPath for environment and direct-dlopen fixture references makes the exact
`npm run test:runner:qualify` command pass all seven checks at the same root path. Production
routing and native guard code are unchanged. Preserve `/private/tmp/tsp5-runner-final-1.json`
and the failed qualification artifact directory `vitest-runner-qualification-KUlUKm` under the
system temporary directory. Full coverage had not started when qualification correctly stopped.

## Accepted production serial runner (2026-09-06)

Final production acceptance passes at `b164c644`. Actual `npm run test:coverage` takes
**326.18 s versus 449.90 s**, saving **123.72 s (27.50%)**. Reported command CPU falls
524.79 → 402.28 s (122.51 s / 23.34%). Maximum RSS rises 2,637,266,944 → 2,995,093,504 bytes
(13.57%); this is not aggregate process-tree memory. Both clocks are valid. This is one complete
before/after coverage sample on Node 26.3.0, with about twenty minutes between baseline finish
and candidate start; it does not establish cold caches or Linux/default-parallel performance.

All 14290 original test identities and statuses match exactly (14289 passes plus one skip).
All 1075 covered source paths, every statement coordinate and the 255284 statement denominator
match. Coverage configuration and all seven groups / 28 floors are unchanged and pass. V8 reports
200103/255284 statements/lines, 68672/80449 branches and 10596/12563 functions. Branch/function
denominators are not identical: the nine fewer function records come from duplicated/generated
proposalReview mappings; its ten real source functions remain covered. Several incidental async
paths also change hit counts. Independent source/witness review found no removed, skipped or
weakened assertion, including cancellation, publication and focus contracts. Do not claim identical
per-path execution. Detailed audit: `/private/tmp/tsp5-coverage-location-audit.md` and its JSON.

Full verify/build passed at `41771226`; the only later changes are the qualification fixture path
repair and this evidence. The exact diff supports carrying that build gate. Focused lint/docs,
maintained qualification and standalone privacy/bundle/WASM/precache gates pass. The path-corrected
qualifier also passes all seven checks on the existing Node 24.20.0 runtime. Browser gates carry by
the frozen nine-file GPU manifest; no browser/product source changed. Receipt:
`/private/tmp/tsp5-runner-final-2.json`; exact outcome/coverage comparison:
`/private/tmp/tsp5-runner-final-2-coverage-outcomes-comparison.json`.

This production coverage result independently clears the minutes threshold. The ordinary prototype
result (94.36 s saved) remains separate, as does the earlier 347-second duplicate-gate workflow
saving. Default parallel `npm test` still uses original forks. Production runner publication is
authorized; two-worker scheduling and independent browser lanes remain separate experiments.


## Final stopping point: explicit two-worker units (2026-09-06)

The owner requested stopping soon and pushing accepted improvements. All browser scheduling,
plan-recovery and browser-fixture work is preserved on `codex/tsp5-browser-candidates` and its
original isolated worktrees. It is excluded from this publication. The final corrected Agent
candidate passes all 144 expected outcomes but takes 315.88 s without a matched final control;
that does not meet the minute-scale evidence bar. Receipt:
`/private/tmp/tsp5-agent-final-corrected-receipt.json`. Default/four-lane scheduling remains unqualified.

The independent two-source-worker experiment passes the exact original 1079-file / 14290-case
outcome multiset: serial 265.30 → 164.86 s, saving 100.44 s (37.86%). CPU changes
337.42 → 342.29 s (+1.44%). Reported maximum RSS changes 1,492,123,648 → 1,831,239,680 bytes
(+22.73%); these are command maxima, not summed process-tree memory. Both clocks are valid and
both report zero swaps. Evidence: `/private/tmp/tsp5-two-screen.json`,
`tsp5-two-full-candidate.json`, and `tsp5-two-full-matched-serial.json`.

> **DEVIATION (explicit concurrency):** the owner prioritizes minutes off elapsed time. The
> original serial-worker change required reduced CPU. This separately selected mode is justified
> by a matched 100-second saving with a disclosed 1.44% CPU increase and memory cost. Canonical
> commands keep their behavior. This is scheduling, not a claim of reduced compute or Linux speed.

Prototype lifecycle observation accounts for 989 assigned fresh source threads and 90 fresh forks,
with concurrency two and one respectively and no assigned group overlap. Three idle replacement
threads also start and exit; they may survive into the process group, so this is not an all-thread
existence barrier. Two real fixed-name BroadcastChannel mounts join the exclusive group. Pin
regeneration, unsupported runtime/dependency/launch inputs and worker overrides are refused by the
strict alternate configuration. Coverage remains defined only in the canonical configuration;
fresh isolation, native guards and independent defines remain unchanged. The shared private builder
retains the original serial admission and fallback behavior. Independent source review approves.

Production source `dcd56829` is integrated as `676c17cb`; only runner configuration, qualification
and documentation are included. The additive `test:parallel` and `test:coverage:parallel` commands
select this mode. Maintained qualification on Node 24/26, exact production discovery/scheduling,
full actual npm coverage and verify/build remain required before the requested direct-main push.
Browser proof may carry from the published checkpoint only after confirming the entire product,
selected specs and canonical browser configuration are unchanged.


## Final verification and publication boundary (2026-09-06)

All final gates pass on `47bf4888`: full verify/build in 54.08 s, complete actual npm parallel
coverage in 331.95 s, standalone privacy and bundle/WASM/precache checks. The Node 24/26 concurrent
qualifier passes all seven scenarios on each runtime; ten unsafe-option/pin-mode refusals and exact
1079-file default/serial/parallel discovery pass. The actual production scheduling smoke passes
31 cases in three modules with two source workers, one exclusive fork and no overlap or errors.
Its first attempt failed before execution because Vite could not load the temporary reporter outside
the workspace. The identical reporter under ignored node_modules/.cache passes; no production code
or qualification condition changed. Retain the original failure and its successful successor.

The final coverage run uses 603.03 CPU seconds and reports 2,826,993,664 bytes maximum RSS, versus
326.18 s / 402.28 CPU / 2,995,093,504 bytes in the earlier serial coverage run. These are not a fresh
matched pair and no cause is established for the timing differences. **No additional coverage
speedup is accepted.** The extra named coverage alias is removed before publication; `test:parallel`
is the sole new public alias. Manual `npm run test:parallel -- --coverage` remains the equivalent
leaf command that produced this complete correctness gate. Canonical coverage and `verify:full`
retain their original scheduling. The accepted performance result remains the matched ordinary
265.30 → 164.86 s comparison, with its 1.44% CPU and 22.73% reported maximum-RSS tradeoffs.

Browser gates carry from the published passing checkpoint by an empty diff over the entire product,
all browser specs, Vite and canonical browser configurations, plus the exact nine-file frozen GPU
manifest. No plan-recovery, browser-fixture or lane-launcher changes are included in this checkpoint.
Final acceptance receipt: `/private/tmp/tsp5-stop-final-2.json`; coverage report:
`/private/tmp/tsp5-stop-final-2-coverage-outcomes.json`; qualification receipt directory:
`/private/tmp/tsp5-production-parallel-nr4noiz2`; corrected scheduling evidence:
`/private/tmp/tsp5-production-scheduling.json`. Final changes after these gates are documentation
and removal of the unadvertised coverage alias, with unchanged effective Vitest inputs.


Final report comparison confirms exact equality of all 14290 identities/statuses across 1079 files
(14289 passes, one existing skip), all 1075 covered source paths, all statement-coordinate multisets
and the 255284 statement denominator. Statement IDs are reordered, so raw maps are not identical.
No retained exact function loses all hits. All seven coverage groups / 28 floors pass. V8 branch
records and incidental asynchronous hit counts differ; no identical per-path execution is claimed.
Root comparison receipt: `/private/tmp/tsp5-stop-final-root-comparison.json`. Final documentation
checks pass after alias indexing and publication-scope edits.
