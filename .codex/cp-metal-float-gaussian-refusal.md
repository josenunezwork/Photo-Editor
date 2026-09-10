# CP-METAL — Creative Partner refuses gaussian-blur proofs on RGBA16F under ANGLE Metal

Status: 🔵 instrumentation prepared 2026-09-09; backend reproduction pending the shared benchmark slot. Product triage,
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
