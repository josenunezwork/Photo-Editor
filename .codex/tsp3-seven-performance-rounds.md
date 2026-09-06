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

Pending. Temporary raw timing exports and lane receipts live under /private/tmp/tsp3-*. Durable
conclusions, deviations and final verification belong here and in PLAN.md.
