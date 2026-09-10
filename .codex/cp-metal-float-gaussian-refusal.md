# CP-METAL — Creative Partner refuses gaussian-blur proofs on RGBA16F under ANGLE Metal

Status: ✅ product correction and dual-backend focused qualification complete 2026-09-10;
broader corpus gates deferred under the owner's active scheduling restriction. Product triage,
not a test-performance lane. Baseline: `main` after the TSP5 fast-forward.

## Read first

`AGENTS.md` (§ Session hygiene, § Guardrails), `PLAN.md`, `docs/agents/spec-authoring.md`,
`docs/agents/verify-baseline.md`, `GIMP_ALGORITHMS.md` § Gaussian blur, ADR 0038 and the TSP4 LUT
precedent in `.codex/tsp4-minute-scale-test-runtime.md` (the "DEVIATION (precision contract)"
block and commit `f5e6932d`): a Metal-only failure that turned out to be a real product precision
defect, fixed in the shader with the oracle updated to the corrected contract and no tolerance
relaxed. Then the TSP5 spec's DEVIATION "The unchanged Metal browser cohort fails seven cases"
and `tests/runner/README.md` § module-browser backends.

## Why this lane exists (measured 2026-09-09, TSP5 step 1, Chromium 149.0.7827.55)

When the module-browser tests moved from Playwright's headless shell (SwiftShader) to native
Chromium (ANGLE Metal on an Apple M5 Pro), seven unchanged cases failed, all with the same product
refusal, and both files were parked back on the shell:

| File | Case | Result on Metal |
|---|---|---|
| `src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts` | 3MP full-size S0 / S2 / S3 all seven whole-photo operations (RGBA8=false) | `Prepare1: proof-unavailable` |
| same | preserves S2 / S3 (maskEnabled true and false) recipe=gaussian … (RGBA8=false) | `Prepare1: proof-unavailable` |
| `src/ui/canvas/agent/creativePartnerCandidateAdapter.parity.browser.test.ts` | gaussian, RGBA8=false, manual=false, protect=false | `Preparation 1: proof-unavailable` |

The audit of that lane established, read-only, that this is **not** a test tolerance:

- The signature is one configuration: **RGBA16F storage + a gaussian-blur op in the first draft**.
  The "3MP all-operation" cells run recipe `gaussian` first (test line ~339). Sharpen and basic on
  RGBA16F pass on Metal; gaussian on RGBA8 passes on Metal; `cp11MaskedRegions` (gaussian in its
  matrix, float, ordered masks) passes on Metal.
- The reason string is minted by product code, not the test:
  `src/ui/canvas/agent/creativePartnerCandidateAdapter.ts` `native.prepare` → `refused('proof-unavailable')`
  when `proveCreativePartnerMaskedGraphV1` returns `null` (or throws, via the catch-all on the next
  line). The adapter is production (imported by `partner/creativePartnerCanvasHost.ts`), gaussian-blur
  is a released spatial op (`capabilityRelease.ts`), and every Mac Chrome/Safari user renders on
  ANGLE Metal. A real user on this path sees "The exact draft has not finished checking. Keep is
  unavailable." (`askCopy.ts`).
- `proof-unavailable` collapses at least fifteen `return null` branches:
  `creativePartnerNativeProof.ts` `proveCreativePartnerMaskedGraphV1` (budget gate, strategy and
  resource-plan guards, the whole-photo streamed path, the per-stage guards, `maskedFrameValid`),
  `digestCreativePartnerNativeFrameV1` (pool, capture open, size/storage mismatch, currency, the
  catch-all), and `src/lib/automation/agent/creativePartner/resources/nativeSourceDigest.ts`
  (extent/storage, lease, currency, tile completeness, and the **exact-alpha guard at line ~140:
  `i % 4 === 3 && values[i] !== 1` → null** for float storage; `maskedFrameValid` line ~92 has the
  same exact-1 requirement). Nothing in the evidence says which one fired.
- Shaders are `precision highp` throughout (`src/engine/shaders/**`), the compositor's float format
  is RGBA16F (`src/engine/gl/context.ts`), textures default to NEAREST (`gl/Texture.ts`), and
  readback goes `HALF_FLOAT` texture → `readPixels(RGBA, FLOAT)` (`CompositorReadback.ts`). So a
  `mediump`-precision or float32-linear-filtering explanation is already excluded.

## Goal

Name the exact branch that returns `null` on Metal for this configuration, decide whether it is a
product defect (most likely) or a legitimate capability refusal, fix the defect in product code
without relaxing any tolerance you cannot justify numerically, and return both parked files to the
native backend (`launchModuleBrowser()` default) so the proof path is covered on the renderer real
users have. If it is a legitimate refusal, say so with the numerical or capability evidence, and
then the product's refusal copy and the two tests must say why — "proof-unavailable" as a catch-all
is not an acceptable end state either way.

## Constraints

1. Instrumentation first, fix second. Add a test-only diagnostic (gated by an env or a
   `globalThis` hook, never a production code path) that records which guard nulled, with the
   observed values (for the alpha guard: the offending value, its index, and the tile). Remove or
   keep it deliberately; if kept, it must be inert in the shipped bundle (bundle gate unchanged).
2. Reproduce before attributing: run the failing file alone on `backend: 'chromium'` (flip the
   helper argument locally), confirm the seven cases still refuse, capture the diagnostic, then run
   the same on `backend: 'shell'` and record the values there too. Both sets go in this spec.
3. Ranked hypotheses to test in order, each falsifiable from the diagnostic:
   - H1 Exact-alpha guard: gaussian on RGBA16F produces alpha ≠ 1 exactly on Metal (e.g. the half
     value just below 1). If so, the question is whether the blur should preserve alpha exactly
     (weights normalised in the shader, alpha passed through untouched for opaque sources, or the
     final composite re-clamping alpha) — a product fix, not a guard relaxation. GIMP's gaussian
     preserves opaque alpha exactly; that is the contract to restore.
   - H2 Currency: `isCurrent`/`creativeNativeCaptureIsCurrent` goes false during the streamed digest
     because something bumps `contentGeneration` under the faster Metal pipeline (progressive
     preview, `markDirty`, a pool reallocation). Diagnostic: log the generation at open and at the
     first `!current()`.
   - H3 Storage or size mismatch at `openCreativeNativeCapture` (`capture.storage !== storage`),
     or `canRetain` refusing under a different pool state on Metal.
   - H4 A thrown WebGL error swallowed by a catch-all (readPixels type, FBO completeness on the
     blur pool's target). Diagnostic: `gl.getError()` after each stage in the instrumented run.
4. No tolerance relaxation, no platform-forced renderer, no routing the proof to the shell to hide
   the discrepancy (TSP4 rule). If the fix changes a numerical contract, follow the TSP4 pattern:
   correct the contract, update the oracle to the corrected contract, record the counterexample.
5. Non-destructive semantics and ADR 0012/0038 stand. Any shader change goes through the
   `docs/agents/gpu-op-recipe.md` spots and gets the `GIMP_ALGORITHMS.md` wording checked.
6. One benchmark slot: never overlap with another Vitest, Playwright or Vite process. Never run a
   Playwright e2e suite in this lane; the orchestrator gates those.

## File ownership

Product: `src/engine/ops/executor.ts` (gaussian path only), `src/engine/shaders/ops/blur.ts`,
`src/ui/canvas/agent/creativePartnerNativeProof.ts`,
`src/lib/automation/agent/creativePartner/resources/nativeSourceDigest.ts`,
`src/ui/canvas/agent/creativePartnerCandidateAdapter.ts` (refusal reason granularity only).
Tests: the two parked files (backend argument, and oracle only per constraint 4), their co-located
unit siblings, and any new `*.parity.browser.test.ts` you add for the fix. Docs: `GIMP_ALGORITHMS.md`
§ Gaussian blur, a dated clarification in the relevant ADR, `CHANGELOG.md` user-visible entry if
behaviour changes, and this spec. Out of bounds: `tests/runner/**`, `src/test/moduleBrowser*.ts`,
`PLAN.md`, `.codex/README.md`.

## Acceptance

```
npx vitest run --no-file-parallelism src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts
npx vitest run --no-file-parallelism src/ui/canvas/agent/creativePartnerCandidateAdapter.parity.browser.test.ts
npx vitest run --no-file-parallelism src/ui/canvas/agent/cp11MaskedRegions.parity.browser.test.ts src/engine/Compositor.adjustmentMasks.parity.browser.test.ts
npx vitest run --no-file-parallelism src/engine src/ui/canvas/agent src/lib/automation/agent/creativePartner
npm run verify
```

Both parked files must pass on native Chromium (Metal) **and**, with the helper temporarily forced
to `backend: 'shell'`, on SwiftShader, with identical case identities and no skips added. Bundle
gate unchanged. Then the full serial corpus once.

## Report

The branch that fired, with the captured values on both backends; the hypothesis that survived;
the fix and its numerical argument; before/after case tables for both files on both backends;
whether a real-user reproduction exists (a Mac Chrome session on `main` before the fix, gaussian on
a float document, Keep refused) and, if so, the CHANGELOG entry; files changed; commit SHAs.

## Implementation record — 2026-09-09

Baseline: clean `codex/cpmetal` at `ff15e7f8495b51830dce60f4eca5f9363a45720a`.
PAR1's current fixture and case matrix are present. `node_modules` is a local directory,
not a shared symlink. The lock SHA-256 is
`930e7af12c7a21a50690a9559da9ee6574ef44b9640e546c99c37f101d5f6404`.

> **DEVIATION (acceptance scheduling, 2026-09-09):** The owner's lane-start instruction
> reserves the benchmark slot for BR1 and requires short, single-file checks. That supersedes
> the aggregate engine/agent run and full serial corpus above while the timing lanes are live.
> No Playwright e2e suite may run here. Poll `ps aux | grep -E 'vitest|playwright|chrom|vite'`
> before every browser, build or test command, wait 60 seconds and re-check while occupied.
> Report broad gates as deferred rather than treating focused correctness results as a full gate.

### Instrumentation first

The temporary diagnostic is gated by `import.meta.env.DEV` and
`VITE_CP_METAL_DIAGNOSTIC=1` (or the explicit `globalThis.__CP_METAL_DIAGNOSTIC__`
observer for proof events). It names null exits in the streamed proof and digest, reports
the offending float alpha, chunk/strip index, pixel and originating tile rectangle, and
samples alpha on successful streams for the shell comparison. Capture events report the
requested/actual storage and dimensions, content generation, currency and WebGL error.
Each Gaussian pass reports its sigma, direction, destination format, first native pixel,
actual renderer and `gl.getError()`. No shader math or proof predicate changes in this slice.
The diagnostic is temporary and will be removed after preserving the evidence in history.

Capture commands use `VITE_CP_METAL_DIAGNOSTIC=1 DEBUG=pw:protocol` with the ordinary
single-file Vitest command and verbose plus JSON reporters; the protocol log retains
browser `Runtime.consoleAPICalled` events without adding a test-harness exception.
Logs and JSON receipts are retained in `node_modules/.cache/cpmetal/`.

Read-only math review recommends an exact constant-neighborhood alpha identity if H1
survives: for all sampled alpha values equal to `c`, `sum(w*c)/sum(w) = c`. Returning
that exact value before unpremultiplication would preserve normalized DC gain without
changing the varying-alpha convolution. This is a conditional design, not a diagnosis.
The new `gaussianAlpha.parity.browser.test.ts` exercises the actual `OpExecutor` with
constant 1, fractional and zero alpha, both axes, the direct cap and a small pyramid case,
plus an independent normalized FIR oracle and hidden-color check at transparent edges.

## Diagnosis receipt — 2026-09-10

Resumed the seven retained paths on `codex/cpmetal`; preserved them in instrumentation
commit `efd1b09a` before running anything. Product shaders and proof predicates still
match baseline `ff15e7f8`. All four commands below ran separately after the required
process poll found no active peer browser/test/Vite workload. Crashpad daemons and the
orchestrator command lines containing the search words are not benchmark workloads.

Each command used `VITE_CP_METAL_DIAGNOSTIC=1 DEBUG=pw:protocol npx vitest run
--no-file-parallelism <file> --reporter=verbose --reporter=json
--outputFile=node_modules/.cache/cpmetal/<receipt>.json`, with stdout/stderr in the
corresponding `.log`. Both files first explicitly selected `backend: 'chromium'`,
then temporarily selected `backend: 'shell'`; no other fixture/oracle edit intervened.

| Receipt | File | Backend | Passed | Failed | Existing census skips |
|---|---|---|---:|---:|---:|
| `before-chromium-graph` | `cp11ExistingGraph.parity.browser.test.ts` | Chromium | 30 | 6 | 0 |
| `before-chromium-adapter` | `creativePartnerCandidateAdapter.parity.browser.test.ts` | Chromium | 11 | 1 | 32 |
| `before-shell-graph` | `cp11ExistingGraph.parity.browser.test.ts` | Shell | 36 | 0 | 0 |
| `before-shell-adapter` | `creativePartnerCandidateAdapter.parity.browser.test.ts` | Shell | 12 | 0 | 32 |

Chromium reports **ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified
Version)**; shell reports **ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM
10.0.0) (0x0000C0DE)), SwiftShader driver)**. Chromium is version 149. The raw protocol
console events are extracted alongside the logs as `<receipt>.events.json`.

**The branch is `digestCreativePartnerNativeSourceV1`'s `source:exact-alpha`:**
`i % 4 === 3 && values[i] !== 1`. Every failing case returns there with
`value = 0.99951171875 = 1 - 2^-11`, `index = channelIndex = 3`, `channel = 3`,
`pixel = {x: 0, glY: 0}`, `storage = 'rgba16f-float32'`, `current = true`.
The propagated nulls are `proof:stream-result` then `proof:whole-photo-stream`.
`masked-frame:channel` does **not** fire in these seven cases.

| Exact failing identity (all RGBA8=false) | Metal alpha | Shell alpha | Originating tile `{index,x,y,width,height,glY}` |
|---|---:|---:|---|
| Graph: 3MP S0 all seven whole-photo operations | 0.99951171875 | 1 | `{40,0,1280,256,220,0}` |
| Graph: 3MP S2 all seven whole-photo operations | 0.99951171875 | 1 | `{40,0,1280,256,220,0}` |
| Graph: 3MP S3 all seven whole-photo operations | 0.99951171875 | 1 | `{40,0,1280,256,220,0}` |
| Graph: S2 maskEnabled=false recipe=gaussian | 0.99951171875 | 1 | `{0,0,0,9,5,0}` |
| Graph: S3 maskEnabled=true recipe=gaussian | 0.99951171875 | 1 | `{0,0,0,9,5,0}` |
| Graph: S3 maskEnabled=false recipe=gaussian | 0.99951171875 | 1 | `{0,0,0,9,5,0}` |
| Adapter: gaussian, manual=false, protect=false | 0.99951171875 | 1 | `{0,0,0,9,5,0}` |

The Gaussian sigma is **1.25** on both axes. The RGBA16F target enum is **34842**.
The sampled alpha is already wrong after the horizontal pass on Metal and remains
the same after the vertical pass; shell returns 1 after both. Concrete first-pixel
RGBA contrasts for the S0 3MP draft and the adapter draft:

| Draft/pass | Metal RGBA | Shell RGBA |
|---|---|---|
| S0 3MP X | `[0.263427734375,0.351318359375,0.443359375,0.99951171875]` | `[0.263916015625,0.351806640625,0.44482421875,1]` |
| S0 3MP Y | `[0.227294921875,0.295654296875,0.3798828125,0.99951171875]` | `[0.2276611328125,0.2958984375,0.381103515625,1]` |
| Adapter X | `[0.1683349609375,0.2449951171875,0.333251953125,0.99951171875]` | `[0.168701171875,0.2451171875,0.333740234375,1]` |
| Adapter Y | `[0.1837158203125,0.2498779296875,0.291748046875,0.99951171875]` | `[0.18408203125,0.25,0.292236328125,1]` |

All sampled WebGL errors in both runs are **0**. No currency, storage, reservation,
or exception guard fires. For S0, generation advances from 5 to 6 at the intentional
invalidate/open boundary on both backends and remains 6 at tile reads. Requested and
actual capture dimensions/storage agree (2000×1500, rgba16f-float32, retainedBytes
24,000,000); adapter dimensions are 9×5 and retainedBytes 360. All shell streamed
alpha samples are exactly 1. Thus **H1 survives**; H2–H4 do not explain these failures.
This evidence establishes a product opaque-alpha defect, without establishing a
nonconformant GPU driver or the compiler's internal arithmetic choice.

## Product correction — 2026-09-10

After committing both backend value sets in `89a5cce9`, restored normalized Gaussian
DC gain directly in the shader. Each premultiplied channel tracks exact equality to
the center sample across every tap. A channel constant at `c` selects `c` after
`acc/wsum` and before unpremultiplication. This is the algebraic identity
`sum(w*c)/sum(w) = c`, not a tolerance or an opaque threshold; a constant source
alpha of `0.99951171875` remains exactly that value. Varying channels retain their
original convolution and arithmetic. The per-channel form also preserves constant
RGB across the intermediate framebuffer, which an alpha-only repair could darken.

> **DEVIATION (numerical correction, 2026-09-10):** The earlier conditional design
> discussed restoring only alpha. Independent review identified constant-color loss
> if RGB and alpha normalization diverge before intermediate storage. The implemented
> identity applies independently to all four premultiplied channels, preserving the
> existing mathematical Gaussian contract and its varying-alpha convolution.
> GIMP_ALGORITHMS §4.1 now makes this exact identity explicit. ADR 0038 records the
> precision precedent follow-up; no LUT, layer transform, or authority decision changes.

The added real-executor test failed before the fix on Metal with `Constant alpha
0.99951171875 != 1 at 3, sigma=1.25,0`. Its strengthened form passes on Metal and
checks 3,240 exact constant-alpha channels per storage mode (including legitimate
near-opaque values), exact constant RGB, 135 varying-alpha channels against an
independent one-/two-axis FIR oracle, and varying-alpha hidden-color preservation
through the large-sigma pyramid. The existing two parked files have no oracle,
tolerance, identity, or skip changes. All five launches now use the native default.

Instrumentation is deliberately **removed**, including the global hook, guard
wrappers, console logging, reflection and GL readback probes. The three instrumented
product files match `ff15e7f8` byte-for-byte; the exact source and masked-frame alpha
guards remain unchanged. Diagnostic source remains recoverable at `efd1b09a`, and
the observed counterexample is committed above. No diagnostic bytes ship.

This lane has a real Mac/Metal **module-browser reproduction of the product path**,
including the actual compositor, candidate adapter and refusal. It does not have a
manual Chrome session on `main` showing the public Ask/Keep UI; no such user-journey
reproduction is claimed. The CHANGELOG entry records the verified product correction.

## Final qualification and report — 2026-09-10

Product/test revision: `538fd482d` on `codex/cpmetal`. Node 26.3.0, npm 11.16.0.
Each browser and unit file ran alone with `npx vitest run --no-file-parallelism`;
the graph and adapter files retained every original case name and assertion.
Independent receipt review compared full assertion identities and skip sets across
all four configurations and verified the raw diagnostic events independently.

| File/backend | Before pass/fail | After pass/fail | Before / after duration | Existing skips |
|---|---|---|---|---:|
| `cp11ExistingGraph` / Chromium Metal | 30 / 6 | 36 / 0 | 19.93 / 27.14 s | 0 |
| `cp11ExistingGraph` / shell SwiftShader | 36 / 0 | 36 / 0 | 52.68 / 54.39 s | 0 |
| `creativePartnerCandidateAdapter` / Chromium Metal | 11 / 1 | 12 / 0 | 24.90 / 25.86 s | 32 |
| `creativePartnerCandidateAdapter` / shell SwiftShader | 12 / 0 | 12 / 0 | 23.78 / 24.38 s | 32 |

The before commands carry diagnostics and seven Metal cases terminate early, so
these times are execution receipts, **not** a performance comparison. No frame-time
or speedup claim is made. The per-tap equality checks affect all Gaussian consumers;
their frame-time cost has not been separately benchmarked in this product lane.
The 32 skips are the unchanged opt-in `CP_PROOF_CENSUS` cases. No skip was added.
All six temporary shell selections (five existing launches plus the new test) were
removed and checked byte-for-byte against the committed native-default sources.

| Additional focused check | Outcome | Receipt in `node_modules/.cache/cpmetal/` |
|---|---|---|
| `gaussianAlpha.parity.browser.test.ts`, native Metal | 2 passed | `after-chromium-alpha.{log,json}` |
| Same alpha regression, temporary shell | 2 passed | `after-shell-alpha.{log,json}` |
| `cp11MaskedRegions.parity.browser.test.ts`, native | 2 passed | `after-chromium-regions.{log,json}` |
| `Compositor.adjustmentMasks.parity.browser.test.ts`, native | 24 passed | `after-chromium-adjustment-masks.{log,json}` |
| `gaussianPyramid.test.ts` | 12 passed | `unit-gaussian-pyramid.{log,json}` |
| `creativePartnerNativeProof.test.ts` | 31 passed | `unit-native-proof.{log,json}` |
| `nativeSourceDigest.test.ts` | 19 passed | `unit-native-source-digest.{log,json}` |
| `npm run verify` | exit 0, including types, lint, contracts and production build | `verify.log` |
| `npx vite-node scripts/check-bundle-budget.ts` | exit 0; byte, shape, WASM and precache gates pass | `bundle.log` |

Built gzip sizes: entry **203.76 kB**, boot **527.79 kB**, install-precached
**1101.64 kB**, on-demand Agent Run **636.22 kB**, non-Agent on-demand **349.89 kB**.
All budget constants and the runner/helper files are unchanged. A search of every
built JS and sourcemap found zero diagnostic marker/hook/environment-flag matches.
`git diff --check` is clean. Independent code review found no correctness blocker.

Evidence is retained both in the cache directory and outside the repository in
`/Users/josenunez/.gimpshop-worktrees/cpmetal-receipts/2026-09-10-538fd482/`.
The raw logs and `.events.json` files retain the exact observed values. An accidental
extra native graph pass (36/36, 28.32 s), caused by a temporary backend-edit guard
matching a comment, is honestly labelled `after-chromium-graph-repeat`; it is not
counted as shell proof. Both real shell receipts followed verified explicit shell
launches. Earlier scratch per-case projections based on buffered reporter text were
discarded; the diagnosis uses raw per-session events and identical observed values.

> **DEVIATION (acceptance scheduling reaffirmed, 2026-09-10):** The resumed owner
> instruction again forbids a full Vitest corpus or Playwright e2e suite and reserves
> timed samples for BR1 while RH1 is live. The aggregate engine/agent corpus, full
> serial corpus and public UI journey are therefore unrun here. Focused browser,
> unit, `verify` and bundle results above are the completed qualification, not a
> claim that those broader gates ran. The historical TSP5 parking note in
> `tests/runner/README.md` is outside this lane's file ownership; the orchestrator
> can reconcile it with this completed native-backend return.

Final net changed files versus `ff15e7f8`:

- `src/engine/shaders/ops/blur.ts` — exact constant-channel Gaussian identity.
- `src/engine/ops/gaussianAlpha.parity.browser.test.ts` — real-executor regression.
- `src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts` and
  `src/ui/canvas/agent/creativePartnerCandidateAdapter.parity.browser.test.ts` — native defaults only.
- `GIMP_ALGORITHMS.md`, `docs/adr/0038-local-3d-lut-assets.md`, `CHANGELOG.md` —
  numerical clarification, precedent record and user-visible correction.
- `.codex/cp-metal-float-gaussian-refusal.md` — scheduling, diagnosis and final receipts.

Commits: `efd1b09a` (instrumentation), `89a5cce9` (both backend value sets before
choosing the fix), `538fd482` (shader correction, regression coverage, native defaults
and deliberate diagnostic removal). The final documentation commit carries this
qualification ledger. No push, merge, deployment or change to `main` is claimed.
