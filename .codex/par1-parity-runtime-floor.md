# PAR1 — The Creative Partner parity floor: where 54 seconds actually goes

Status: implemented and verified on 2026-09-09; observed solo gain 2.35%, below the 40% target.
Assigned baseline: `main` at `ab460edf` (documentation-only child of TSP5 at `2148011e`).
Implementer: Codex, lane `codex/par1` in worktree `~/.gimpshop-worktrees/par1`.
Implementation and measurement report below; no remote publication requested.

> **DEVIATION (implementation, 2026-09-09): baseline ref.** The assigned clean worktree is
> `codex/par1` at `ab460edf6a85317a1125596872773c433d928a6a`, not `2148011e`.
> `ab460edf` is the documentation-only child of `2148011e`; the two parity tests and product
> code are identical. Fresh measurements below bind to `ab460edf` and record dirty-tree hashes.

## Read first

`AGENTS.md` (§ Guardrails, § Test file naming, § Session hygiene), `PLAN.md`,
`docs/agents/spec-authoring.md`, `docs/agents/verify-baseline.md`, the TSP5 entry in `PLAN.md`,
`tests/runner/README.md`, and the sibling spec `.codex/cp-metal-float-gaussian-refusal.md`
(not yet running; see § Ordering).

## Why this lane exists, and one premise already corrected

`src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts` is the slowest file in the corpus:
**54.3 s alone**, 68.4 s under TSP5's three-way browser concurrency. It is the tail that bounds
how fast `npm run test:parallel` can go — at six source workers the browser group span is ~70 s and
this one file is most of it.

> **DEVIATION (orchestrator, 2026-09-09):** the motivating claim for this lane was "36 cases at full
> 3 MP resolution". That is false. Line 25 reads
> `const width = input.fullSize ? 2000 : 9, height = input.fullSize ? 1500 : 5;` — the file already
> has a two-size design and **only 6 of the 36 cases are full size**. The remaining 30 run at 9×5.
> The lane's question is therefore not "shrink the cases" but "where does the time actually go",
> and the answer has two halves.

From the retained TSP5 per-case timings (serial, software renderer):

| Group | Cases | Per case | Subtotal |
|---|---:|---:|---:|
| `3MP full-size S0/S2/S3 all seven whole-photo operations` (RGBA8 false and true) | 6 | 3.4–7.2 s | ≈ 33 s |
| `preserves … through two exact Keeps/Undo/Redo` | 18 | 0.6–0.9 s | ≈ 13 s |
| `refuses … without replacing actual S3 source work` | 12 | 0.5–0.7 s | ≈ 7 s |

So ~33 s is six genuinely full-size cases and ~21 s is thirty *small* cases costing ~0.7 s each —
which for a 9×5 document is not pixel work at all but per-case setup: a fresh document, adapter,
compiler and canvas per case. Both halves are worth understanding; neither should be cut blind.

> **DEVIATION (implementation, 2026-09-09): the small-case attribution was a hypothesis.**
> Three phase profiles put 13.65–13.71 s of the thirty small cases in their initial
> `captureCreativeNativeSnapshot` calls, after document and compositor construction. Document,
> WebGL-context/compositor construction, source upload/bridge setup, and adapter admission together
> account for less than one second. The compiler is the frozen `CREATIVE_ASSIGNMENT_COMPILER_V1`
> port (`ownedGraphCompiler.ts:305`), not a compiler constructed by the fixture. Initial native
> rendering includes first-use operation/shader work; these seconds cannot be assigned wholesale
> to JavaScript fixture construction or removed by skipping an asserted native snapshot.

The sibling file `cp11MaskedRegions.parity.browser.test.ts` is the same shape: 2 full-size cases,
37.8 s on the shell and 23.3 s on native Chromium.

## Goal

Cut the parity floor with **no loss of proof**: same case identities, same assertions, same
tolerances, same refusal branches. Report the honest number reached. A 40 % reduction in the file's
solo wall time would take the browser-group span from ~70 s toward ~45 s; treat that as the target,
not a promise, and say what the graph actually allows.

Explicitly **not** a goal: deleting cases, widening tolerances, lowering a size that a case's
assertion depends on, or moving proof off the real GPU path.

## What to investigate, in order

1. **Measure before changing anything.** Get a per-case and per-phase profile of the file alone on
   quiet ground (3 samples). Separate fixture/setup cost from the work under assertion — how much of
   each small case is `createCreativePartnerCandidateAdapterV1`, document construction, canvas
   creation and page evaluation, versus the behaviour being proved? Retain the receipts.
2. **The 30 small cases.** They already run at 9×5, so ~21 s is overhead. Can the per-case fixture
   be built once per `describe` (or per parameter family) and reset between cases without sharing
   mutable state that would let one case mask another's failure? The repo's isolation culture is
   strict for good reason: if a shared fixture would make a failure order-dependent, say so and
   leave it. Prove any sharing is safe by mutation: break the behaviour each case proves and
   confirm that exact case still goes red.
3. **The 6 full-size cases.** For each, state what the 2000×1500 size actually buys. The allocation
   budget is genuinely size-dependent — `creativePreservationAllocationBudgetV1(width, height,
   storage, …)` refuses on `width * height > creativePreservationSourcePixelCapV1(path)` and
   computes bytes per pixel — so at least one case per proof path must stay at a size that
   exercises the real budget arithmetic and the streaming/tile path. Decide per case, with the
   branch cited, whether full size is load-bearing or incidental. Where several cases prove the
   same size-dependent branch with different tiers, ask whether one full-size representative plus
   small-size siblings preserves the proof; if yes, do it, if no, say why.
4. **The renderer.** This file is on the software renderer (`backend: 'shell'`) because of the
   Metal refusal documented in TSP5 and specced as CP-METAL. TSP4 measured comparable full-size
   witnesses dropping 35.2 s → 8.6 s on hardware. **Do not attempt the Metal fix here** — it is
   product work with its own spec. Quantify what it would buy this file (run the 6 full-size cases
   once with `backend: 'chromium'` to time the ones that pass, noting which refuse), and report it
   so the owner can sequence the two lanes.
5. **`cp11MaskedRegions`** gets the same treatment if the same levers apply; it is second on the
   list, not a separate program.

## Constraints

1. No case identity may change (Playwright/Vitest titles are the contract used by outcome
   comparisons). If a title must change because a size moved, that is a **deviation** to record
   with the exact before/after mapping, as TSP4 did for its LUT case.
2. Every retained assertion, tolerance, refusal branch and undo/redo exactness check stays.
3. Any fixture sharing must be proven safe by mutation, per case, with sha256-verified restores.
4. Do not change product code. Do not change `src/test/moduleBrowser.ts` backends. Do not touch
   `tests/runner/**` (a peer lane, NS1, owns it right now).
5. **One benchmark slot, shared with the concurrently running NS1 lane.** Check
   `ps aux | grep -E 'vitest|playwright|chrom|vite'` is quiet before every timed run; if a peer is
   running, wait and retry. Discard any sample taken under contention and say so.
6. Report wall time honestly: solo file time, three samples, before and after, plus the effect on
   the browser-group span if you can measure it without a full-corpus run.

## Ordering with CP-METAL

Both lanes touch `cp11ExistingGraph.parity.browser.test.ts`. PAR1 owns the **case matrix and
fixtures**; CP-METAL owns the **backend argument and any oracle the Metal fix corrects**. PAR1 is
running first, so CP-METAL rebases onto it. Do not pre-empt CP-METAL's work by changing the
backend or an oracle here.

## File ownership

`src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts`,
`src/ui/canvas/agent/cp11MaskedRegions.parity.browser.test.ts`, any new co-located fixture module
under `src/ui/canvas/agent/`, and this spec. Nothing else — no product code, no runner files, no
`PLAN.md`, `.codex/README.md` or `CHANGELOG.md`.

## Acceptance

```
npx vitest run --no-file-parallelism src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts
npx vitest run --no-file-parallelism src/ui/canvas/agent/cp11MaskedRegions.parity.browser.test.ts
npx vitest run --no-file-parallelism src/ui/canvas/agent
npm run verify
```

All cases green with identical identities and counts to the baseline (36 and 2 respectively);
three timed solo samples before and after; every mutation receipt.

## Report

The measured breakdown from step 1; the per-case verdict for the 6 full-size cases with the branch
each depends on; what fixture sharing you did or refused and why; the mutation receipts; the
hardware-renderer quantification from step 4 with the refusing cases named; before/after solo times
with three samples each; the honest percentage reached against the 40 % target; files changed;
commit SHAs.

## Implementation report — 2026-09-09

Implemented as `b5a2ceff` (`test: reduce CP11 parity fixture setup overhead`). The 40% solo
reduction target was not met. The observed result is a **2.35% mean solo-command wall reduction**
for ExistingGraph, **1.03%** for MaskedRegions, and **6.89%** for the complete 19-file browser-only
parallel command. These are separate measurements; no complete `test:parallel` corpus speedup is
claimed. The scoped implementation and all required verification are complete.

### Measurement method and retained evidence

Machine: Apple M5 Pro, 64 GiB RAM; Node `v26.3.0`; Chromium `149.0.7827.55`. Each solo invocation
uses the specified `npx vitest run --no-file-parallelism <file>` plus verbose/JSON reporters.
The same installed dependencies, lockfile, backend arguments, worker configuration, dimensions,
and assertions apply before and after. Baseline and retained-candidate invocations retain private Vite optimizer caches and fresh browser
contexts/pages per case. ExistingGraph baseline samples used clean `ab460edf`. MaskedRegions
baseline samples used its exact `ab460edf` file while the unrelated, uncollected ExistingGraph
profiler remained modified; these are target-file-matched, not clean-worktree baselines. Candidate
timing receipts include dirty source hashes before commit `b5a2ceff`.

Raw receipts are retained at
`/Users/josenunez/.gimpshop-worktrees/par1-receipts/runtime/`:

- `run.py`, every `*.quiet.txt`, `*.json`, `*.log`, and `*.vitest.json`: exact argv, Node version,
  HEAD, dirty status/diff digest, test/lockfile SHA-256, `/usr/bin/time -lp` output, outcome details,
  and process-monitor observations.
- `report.json`, `phase-comparison.json`, `group-report.json`: computed summaries and complete
  per-case measurements; `report.py` and `group-report.py` reproduce the arithmetic.
- `existing.original.ts`, `masked.original.ts`, `byte-parity.mjs`, `byte-parity.json`: exact
  baseline fixtures and the independent generated-buffer comparison.
- `instrument.py`, `existing.profile.ts`, `existing.after-profile.ts`, and
  `existing.shared-context-rejected.ts`: temporary profiling/experiment sources.
- `profile-restore.json`, `hardware-restore.json`, `after-profile-restore.json`, and
  `group-restore.json`: SHA-256-verified restores after every diagnostic source replacement.
- `hardware-{1,3,4}.*`: the three accepted hardware diagnostics; `group-bench.py` and
  `group-{before,after}-accepted.json`: the supported 19-file command and accepted sample lists.

Before each timed invocation the harness retained `ps aux | grep -E 'vitest|playwright|chrom|vite'`.
It ignored orchestration prompt strings and idle crashpad handlers, waited while peer test/build
processes were present, and sampled process ancestry at approximately 1 Hz during commands.
No accepted sample has detected peer contention. Two samples were conservatively discarded:
`baseline-existing-1` flagged an unclassified short-lived renderer PID during an ancestry race;
`hardware-2` flagged NS1's qualifier near shutdown. The latter monitor timestamp was after the
command's reported wall interval, so actual overlap is not established, but the sample was still
excluded and replaced. The monitor was corrected to stop observing after command exit. No result
was retried inside Vitest, and no failed proof was counted as a performance success.

### Solo timings

All values below are seconds. Each row contains three accepted samples. Command wall is the
complete `/usr/bin/time` invocation; file envelope is Vitest JSON `endTime - startTime`, matching
TSP5's file-duration convention. File envelopes exclude some startup/teardown cost.

| Metric | Before samples | After samples | Before mean | After mean | Reduction |
|---|---|---|---:|---:|---:|
| ExistingGraph command wall | 55.13 / 55.95 / 56.02 | 53.24 / 53.99 / 55.95 | 55.700 | 54.393 | 2.35% |
| ExistingGraph file envelope | 54.062 / 54.857 / 54.940 | 52.179 / 52.899 / 54.830 | 54.620 | 53.303 | 2.41% |
| MaskedRegions command wall | 25.06 / 24.96 / 24.86 | 24.92 / 24.58 / 24.61 | 24.960 | 24.703 | 1.03% |
| MaskedRegions file envelope | 23.576 / 23.484 / 23.343 | 23.424 / 23.112 / 23.149 | 23.468 | 23.228 | 1.02% |

ExistingGraph's untouched mean case totals were 33.588 s for the six full-size cases, 13.680 s
for the eighteen small history cases, and 7.348 s for the twelve refusals. Candidate totals were
32.166 / 13.788 / 7.344 s respectively. The small cases remain essentially unchanged. Solo sample
ranges overlap, so the mean improvement is modest and should not be described as a large or
precisely guaranteed command saving. ExistingGraph's mean user+sys CPU was 235.073 → 236.983 s
(+0.81%); mean command-reported maximum RSS was 867.620 → 943.118 MB (+8.70%, decimal MB).
There is no solo CPU/RSS saving claim. Maximum RSS is a process maximum, not summed process-tree
or GPU memory. MaskedRegions CPU was 27.557 → 27.487 s and maximum RSS 970.255 → 996.426 MB.

### Where the seconds go

The temporary profiler ran all 36 cases three times before and three times after. Values below
are mean sums across each cohort, in seconds. These profiles are separate from the untouched
solo samples. `nativeReadbackMs` includes the native render/readback needed by the independent
oracle and history assertions; `digestMs` includes exact-byte digest preparation, SHA-256, and hex encoding. Admission and native
preparation include product-internal streaming/digests that are outside the fixture's read wrapper.

| Phase | Six full-size, before | Six full-size, after | Thirty small, before | Thirty small, after |
|---|---:|---:|---:|---:|
| Module imports | 0.740 | 0.649 | 1.854 | 1.489 |
| Document + WebGL context + compositor construction | 0.137 | 0.141 | 0.341 | 0.356 |
| Private fixture buffer construction | 1.767 | 0.113 | 0.0015 | 0.0016 |
| Source upload + bridge setup | 0.046 | 0.046 | 0.080 | 0.080 |
| Adapter admission | 2.017 | 2.003 | 0.287 | 0.296 |
| Native prepare 1 + 2 | 11.208 | 11.326 | 3.157 | 3.148 |
| All fixture native readbacks | 16.532 | 16.637 | 13.879 | 13.888 |
| Exact-byte digest of those readbacks | 0.967 | 0.981 | 0 | 0 |

Nested observations must not be added to that table: initial `readLive()` alone consumed
3.501 → 3.557 s in the six full-size cells and **13.686 → 13.694 s** in the thirty small cells.
The full-size initial read includes its digest. Full history traversal was 5.445 → 5.480 s,
while small history traversal was 0.083 → 0.083 s; those costs already sit inside readback/digest
measurements. Page creation, navigation, evaluation transport, and closure were also recorded
per case in `PAR1_BRIDGE` lines. The existing `fixtureMs` field times the whole fixture/proof body,
not merely fixture construction.

The first native render is the small-case bottleneck. The compositor's operation programs are
lazy (`OpExecutor.program`, `src/engine/ops/executor.ts:1742–1751`), and first-use rendering/shader initialization is consistent with
the large first snapshot and cheap later snapshots. The profiler identifies the native snapshot
call as the cost boundary; it does not claim a driver-level split between shader compilation,
GPU execution, and synchronization. The retained changes remove about 1.654 s of full-size buffer
construction and 0.457 s of module loading in the phase comparison. Required native readback and
proof work remains. That measured envelope, plus the absence of a safe compositor reset and the
separate Metal defect, explains why this lane does not approach 40%; it is not a proof of a global
optimization ceiling.

### Retained changes, sharing decision, and proof preservation

Both files load the same module roots through `Promise.all` inside each fresh page. They fill
private typed arrays with the original index formulas instead of `TypedArray.from` callbacks.
Upper-layer alpha and mask patterns are hoisted only inside the individual fixture invocation.
There is no shared buffer, document, store realm, adapter, canvas, WebGL context, or compositor.

The independent byte checker extracts original and candidate builder source separately and
transpiles each. Across all 36 ExistingGraph inputs and both MaskedRegions inputs it compares
**110 old/new SHA-256 pairs**: base, upper, and mask buffers for each graph case, plus the two
masked source buffers. All match, including the nonopaque-base mutation fixture and both sizes.
The saved original files also SHA-match `ab460edf`. A read-only review confirmed that every title,
assertion, refusal branch, timeout, oracle, dimension, backend, and page lifecycle is outside the
changed hunks. All solo runs have the identical complete identity/status multiset: 36/36 and 2/2
passed, no skips or retries.

A three-sample experiment shared only a BrowserContext for the thirty small cases while creating
fresh pages/canvases/compositors. Its wall samples were 55.51 / 56.54 / 56.48 s, against the
instrumented baseline's 55.44 / 56.27 / 57.04 s: means 56.177 versus 56.250 s, overlapping and
not useful. Initial native snapshot cost remained. This experiment was discarded and restored
by SHA-256. Sharing a page would retain module and DOM state (the original fixture leaves canvases
attached until page closure). Sharing a compositor or GL context has no complete supported reset:
program/FBO/resource/witness caches and GL state or the fallback extension override can survive;
`Compositor.dispose` destroys owned resources but does not recreate a fresh context. No such
sharing was retained or represented as safe. **Per-case sharing mutation receipts: not applicable;
there is no retained sharing.** SHA-verified diagnostic restores and generated-byte parity receipts
are retained; they are not mislabeled as behavior-mutation tests.

### Verdict for every 3 MP whole-photo cell

All six retain `2000 × 1500`, all seven operations across two drafts, eleven exact native
readbacks, two Keeps, Undo/Redo exactness, original-resource residency, and complete texture
teardown. They all use the whole-photo streaming proof at
`creativePartnerNativeProof.ts:169–183`, while session admission retains proportional
`conservative-default` budgeting at `creativePartnerCandidateAdapter.ts:180–190` and
`regionalPreservationBudget.ts:64–110`. At float storage the conservative charge is
`3,000,000 × 161 + 32 MiB = 516,554,432` bytes against a `536,870,912`-byte ceiling; the RGBA8
slope is 53 bytes/pixel. The release record in `capabilityRelease.ts:133–160` explicitly pins
six `whole-photo-seven-v1` cases at this size and both precision modes.

| Cell | Size verdict and distinct branch/obligation |
|---|---|
| S0, RGBA16F (`RGBA8=false`) | Keep 3 MP: pristine-source admission (`regionalCorrectionAdmission.ts:20–52`), base-raster effect placement, float budget and eleven 48 MB readbacks. |
| S2, RGBA16F (`RGBA8=false`) | Keep 3 MP: one-raster `append-base-effects`, maximum eight executing existing nodes, float capacity and exact retained prefix. |
| S3, RGBA16F (`RGBA8=false`) | Keep 3 MP: two-raster/mask `top-level-backdrop-adjustment`, eight existing nodes split 4+4, two-source residency, float capacity. |
| S0, RGBA8 (`RGBA8=true`) | Keep 3 MP: pristine base placement on the distinct fallback format; eleven 12 MB readbacks and the fallback budget slope. |
| S2, RGBA8 (`RGBA8=true`) | Keep 3 MP: the eight-existing-node one-raster append branch on fallback storage. |
| S3, RGBA8 (`RGBA8=true`) | Keep 3 MP: the two-raster/mask/backdrop branch on fallback storage, including its separate source allocations. |

S2/S3 classification is in `existingGraphAdmission.ts:66–106`; tier-dependent compiler placement
is in `ownedGraphCompiler.ts:149–184`. Reducing a sibling would drop its explicit size/readback
assertions and its tier-by-precision release receipt. Both MaskedRegions cells likewise keep the
full-size ordered/refined/removed masks, five Keeps, and independently reconstructed native oracles.

### Hardware diagnostic for CP-METAL

The temporary diagnostic changed the test call-site to `backend: 'chromium'`, as requested
by step 4, and added renderer/version logging and page-console forwarding. No product, backend
module, or oracle changed. Hardware samples include the extra per-case diagnostic logging.
The renderer reported `ANGLE Metal Renderer: Apple M5 Pro`. Accepted samples are hardware 1, 3, and 4. Afterward the
call-site was restored to shell with SHA-256 equality to the candidate, and three subsequent
profile runs reported Vulkan SwiftShader and passed all 36 cases.

The following three exact cases each refused in every accepted hardware sample:

- `3MP full-size S0 all seven whole-photo operations (RGBA8=false)`
- `3MP full-size S2 all seven whole-photo operations (RGBA8=false)`
- `3MP full-size S3 all seven whole-photo operations (RGBA8=false)`

All report `Prepare1: proof-unavailable`. Their early-exit durations are not counted as savings.
The other thirty cases were intentionally outside this six-case diagnostic filter, not newly
skipped in the retained test matrix.

| Passing full-size cell | Shell samples | Metal samples | Shell mean | Metal mean |
|---|---|---|---:|---:|
| S0, RGBA8 | 3.256 / 3.353 / 3.539 | 1.993 / 1.948 / 1.966 | 3.383 | 1.969 |
| S2, RGBA8 | 4.884 / 5.010 / 5.288 | 2.153 / 2.050 / 2.192 | 5.061 | 2.131 |
| S3, RGBA8 | 4.778 / 4.859 / 5.039 | 2.301 / 2.304 / 2.357 | 4.892 | 2.321 |

This passing cohort sums to 12.919 / 13.222 / 13.866 s on shell and
6.446 / 6.302 / 6.514 s on Metal: **13.336 → 6.421 s mean, 6.915 s (51.85%) saved**.
That quantifies a real hardware opportunity for three completed proofs. A whole-file hardware
saving, and any additional float saving, remain unqualified until CP-METAL repairs or explains
its refusals. No product/oracle/backend change is shipped by PAR1.

### Complete browser-group effect

The supported command is `npm run test:parallel -- --reporter=default` followed by all nineteen
exact browser-test paths (listed in `group-bench.py`), plus JSON reporting. No runner configuration
or concurrency setting changed. `--project independent-browsers` was deliberately not used:
strict admission rejects project selection. Positional filters retain the configured three forks
and run only this group, without a full-corpus timing run.

| Metric | Before samples | After samples | Before mean | After mean | Reduction |
|---|---|---|---:|---:|---:|
| Browser-only command wall | 74.93 / 74.10 / 73.46 | 69.49 / 69.14 / 68.52 | 74.163 | 69.050 | 6.89% |
| Browser-group JSON envelope | 73.758 / 72.870 / 72.317 | 68.356 / 68.003 / 67.387 | 72.981 | 67.915 | 6.94% |
| ExistingGraph inside this group | 71.951 / 71.293 / 70.869 | 67.020 / 66.654 / 65.919 | 71.371 | 66.531 | 6.78% |

All six runs pass the same 19 files / 113 cases with 32 unchanged skips. The complete
`(file, fullName, status)` multiset SHA-256 is
`8f87010d51432669f91f8f27c40c0a293570bad7a68d4bb927aa45e0f5ac6a9c` in every sample.
Mean command user+sys CPU is 466.363 → 454.227 s (-2.60%); command-reported maximum RSS is
1,282.103 → 1,272.704 MB (-0.73%, decimal MB). The approximately 5.1 s group benefit is larger
than the solo mean benefit under this concurrent workload; it is a measured group result, not a
claim that pixel generation alone accounts for every changed millisecond. No complete parallel
corpus wall-time claim is made.

### Acceptance and scope closeout

- ExistingGraph solo: three final runs, 36/36 passed each, identical titles/statuses.
- MaskedRegions solo: three final runs, 2/2 passed each, identical titles/statuses.
- `npx vitest run --no-file-parallelism src/ui/canvas/agent`: 20 files, 263 passed and
  32 unchanged skips; no failures.
- `npm run verify`: passed typechecks, lint/imports, docs/UI/agent/automation/hosted contracts,
  and production build.
- `npx vitest run --no-file-parallelism`: 1,336 files passed, one file skipped;
  16,824 cases passed and 33 skipped; exit 0, no detected contention.
- Final `npm run docs:check`: passed. `git diff --check` passed; only the three owned files
  differ from `ab460edf`, both test files SHA-match `b5a2ceff`, and the lockfile SHA-matches
  `ab460edf`. The final report commit completes the working-tree cleanup.

Tracked changes are only the two owned parity tests and this spec. No product code,
`src/test/moduleBrowser*.ts`, `tests/runner/**`, `package-lock.json`, `PLAN.md`, `.codex/README.md`,
or `CHANGELOG.md` changed. No Playwright e2e suite ran. The implementation commit is `b5a2ceff`;
the subsequent conventional documentation commit contains this report. No remote publication
is part of this lane.
