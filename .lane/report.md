Builder: agy gemini-4-neon-high (lane pf-healwasm)

# Lane pf-healwasm Report

## Pre-mortem

Specific ways this change could go wrong once shipped, and how each is prevented or caught:

1. **Pulling `whole-layer-pixel-ops` and `.wasm` URLs into a boot chunk (ADR 0011 / boot budget regression).**
   - `src/tools/paint/heal.ts` lives in the boot chunk, whereas `src/lib/pixelOps/healWasm.ts` matches `vite.config.ts`'s `src/lib/pixelOps/` prefix pin (`whole-layer-pixel-ops`). A static import from `heal.ts` to `healWasm.ts` would pull `whole-layer-pixel-ops` (and both `filters-*.wasm` and `heal-*.wasm` asset references) into `bootChunks`, failing `evaluateLazyWasmModules` and blowing the boot gzip ceiling.
   - **Prevention:** `heal.ts` never statically imports `healWasm.ts`; it uses dynamic `import('@/lib/pixelOps/healWasm')` plus a registration hook (`registerHealWasmRuntime`) called by `healWasm.ts` on load.
   - **Caught by:** source-level import check in `src/lib/pixelOps/healWasm.parity.test.ts`, `scripts/vite.config.chunk-policy.test.ts`, `scripts/check-bundle-budget.lazyWasm.test.ts`, and integrator production `check-bundle-budget`.

2. **Breaking the pinned FNV hashes in `heal.brushSpeed.test.ts` or SHA-256 hash in `heal.test.ts`.**
   - `heal.test.ts` pins SHA-256 `303501e8...` for `healRegion(..., { linearLight: true })` (non-multigrid SOR), and `heal.brushSpeed.test.ts` pins FNV `7cb032b6` (SOR) and `fc689956` (multigrid). Replacing `Math.pow` in `blendHealChannel`/`healedFromMembrane` with a threshold lookup or routing multigrid through `f32x4` WASM could flip rounding on a boundary pixel.
   - **Prevention:** Use `Float64Array` exact inverse thresholds (`HEAL_ENCODE_THRESHOLDS`) + exact 4096-bin base LUT (`HEAL_ENCODE_LUT_SIZE = 4096`, max slope `12.92 * 255 = 3294.6 < 4096`) in JS (`encodeHealLinear`) verified bit-identical across all 720,896 `(a, b, w)` test combinations; keep the non-multigrid SOR path in JS; keep `heal.ts` dynamically importing `healWasm.ts` so callers that never preload stay on JS and keep exact FNV `fc689956`.
   - **Caught by:** `src/tools/paint/heal.test.ts`, `src/tools/paint/heal.brushSpeed.test.ts`, and `src/lib/pixelOps/healWasm.parity.test.ts`.

3. **Mid-session byte drift (non-determinism when async WASM load completes between dabs).**
   - Because `f32x4` SIMD differs from JS's `f64`-intermediate accumulation by at most `1/255` on <0.01% of pixels (1 byte out of 188,356 on `r=96`), switching from JS to WASM mid-session would violate ADR 0011 Rule 2 ("same input, same bytes, all session").
   - **Prevention:** Latch the WASM-vs-JS choice at the first call of the session in `healWasm.ts` (and `wasmUnloadedLatch` in `heal.ts`), mirroring `filtersWasm.ts`. Under Node, `healWasm.ts` instantiates synchronously on the first call; under a browser, hosts preload via `preloadHealWasm()` / `loadHealWasm()` before the first dab or stay on JS for the session. After a trap or memory retirement, rebuild synchronously from the compiled `WebAssembly.Module` (and latch to JS on trap).
   - **Caught by:** session-determinism tests in `src/lib/pixelOps/healWasm.parity.test.ts` using a `browserLikeSource` async loader.

4. **WASM memory leak or stale/aliased buffers when reusing linear memory across dabs.**
   - Reusing `src`/`dst`/`mask`/`out` pointers in JS and `Vec` capacities in Rust could read stale pixels from a previous dab, use invalidated `TypedArray` views after `memory.grow`, or leak memory on huge patches.
   - **Prevention:** Always construct `TypedArray` views from the current `ex.memory.buffer` *after* all allocations and *after* the WASM call; overwrite all `0..total` entries of `u0` and clear `next.u` / `f` / `free_mask` on every solve; enforce `HEAL_WASM_MAX_PIXELS = 16_000_000`; retire and synchronously rebuild the instance (resetting cached pointers) whenever `ex.memory.buffer.byteLength > RETAIN_MEMORY_BYTES` (256 MB) or a call traps.
   - **Caught by:** 20-dab sequential reuse test (0 reallocations, flat linear memory, zero stale bleed) and over-cap tests in `src/lib/pixelOps/healWasm.parity.test.ts`.

5. **Out-of-bounds memory access or edge-case divergence on degenerate patches (`1×N`, `2×2`, empty mask, all-masked, alpha holes, plain `ArrayLike<number>`).**
   - `healRegion` accepts `ArrayLike<number>` (not only `Uint8ClampedArray`), and masks can be empty, all-1 (`boundaryCount === 0` -> return copy of `source`), or have `width < 3` / `height < 3` (no interior free pixels, only border pixels receiving `mean`).
   - **Prevention:** Validate dimensions and lengths in JS and Rust (`checked_mul`), use `Uint8ClampedArray.prototype.set` to handle both typed and plain arrays with identical clamping, and preserve `levels[0].u` even when `num_levels == 0` so border masked pixels still receive `mean`.
   - **Caught by:** edge-case matrix tests in `src/lib/pixelOps/healWasm.parity.test.ts`.

6. **Unreproducible `.wasm` build or missing/mismatched SHA-256 pin in `LAZY_WASM_MODULES`.**
   - `scripts/check-bundle-budget.ts` fails closed on any emitted `.wasm` not listed in `LAZY_WASM_MODULES` with matching stem, SHA-256, and byte budgets.
   - **Prevention:** Pin `rust-toolchain.toml` (`1.100.1`), commit `Cargo.lock` (`--locked`), remap paths (`--remap-path-prefix`) and set `SOURCE_DATE_EPOCH=0` in `native/heal-wasm/build.sh`, verify two consecutive builds give the identical SHA-256, and pin the digest in `scripts/check-bundle-budget.ts` + `scripts/check-bundle-budget.lazyWasm.test.ts` (declared via `--extra-file`).
   - **Caught by:** double-build SHA-256 verification + `scripts/check-bundle-budget.lazyWasm.test.ts`.

7. **Unexpected JS branch-misprediction regression in `blendHealChannel` (discovered during benchmarking).**
   - **What actually happened:** An 8-step `if (linear >= threshold[...])` binary search in JS was bit-identical (0/720,896 mismatches) but measured *slower* than `Math.pow` in V8 on random soft-brush inputs (2.67 ms vs 2.45 ms for 87k calls) due to branch mispredictions on 8 conditional jumps.
   - **Fix applied:** Replaced the JS 8-step search with a lazy 4096-entry base LUT built from `HEAL_ENCODE_THRESHOLDS` plus one exact threshold comparison (`max sRGB slope = 12.92 * 255 ≈ 3294.6 < 4096`, so every bin spans at most one threshold). This stayed 100% bit-identical (0/720,896 mismatches) and ran **3.4× faster** than `Math.pow` (2.57 ms → 0.75 ms for 87k feathered calls). Also, our initial boot-isolation regex caught our own JSDoc comment in `heal.ts`; tightened it to check static imports and `new URL(...wasm)` asset references.

---

## What Changed

- **`native/heal-wasm/`** (new standalone Rust `cdylib` crate, zero dependencies, MIT licence, pinned `rust-toolchain.toml` `1.100.1`, committed `Cargo.lock`, reproducible `build.sh`):
  - `native/heal-wasm/src/lib.rs:1-689`: Exports `alloc`, `free`, and `heal_membrane_linear_rgba(src, dst, mask, out, w, h, tables)`. Implements the linear-light red-black multigrid solver with `[R, G, B, 0]` packed in one `v128` (`f32x4`) lane, zero-RHS specialization at depth 0, single-pass red/black/row-list level construction, division-free restriction and bilinear prolongation, 8-step branchless sRGB threshold encoding (reusing the 511-float `resize_rgba` table layout), and `thread_local!` `Scratch` capacity reuse across dabs.
  - `native/heal-wasm/heal.wasm`: Reproducibly built (`30,137 B` raw / `11,282 B` gzip, SHA-256 `ded9b09c70f4a1f9d5f91eeb16f50a5a11aae03cb971bf68c8926c54c0fa8dcf`, verified identical across two consecutive builds of `CARGO_TARGET_DIR=$HOME/.gimpshop-tools/cargo-target/pf-healwasm native/heal-wasm/build.sh`).
- **`src/lib/pixelOps/healWasm.ts:1-333`** (new): Lazy WASM loader mirroring `filtersWasm.ts` (`loadHealWasm`, `healMembraneLinearWasm`, `healWasmCallCount`, `healWasmBufferStatsForTests`, `setHealWasmEnabled`, `resetHealWasmForTests`). Latches per session, loads synchronously under Node via `process.getBuiltinModule('node:fs')`, reuses `tables`/`src`/`dst`/`mask`/`out` linear-memory buffers across dabs, retires and rebuilds synchronously above `RETAIN_MEMORY_BYTES = 256 MiB`, and registers itself with `heal.ts` via `registerHealWasmRuntime`.
- **`src/tools/paint/heal.ts:29,244-397`**:
  - Added `HEAL_ENCODE_THRESHOLDS` (`Float64Array(255)`), lazy 4096-bin `healEncodeLut()` + `encodeHealLinear()` shared by `blendHealChannel` and `healedFromMembrane` (eliminating `Math.pow` per channel), and `healWasmTables()` (511-float table shared with `heal.wasm`).
  - Added `registerHealWasmRuntime` and `preloadHealWasm()` (dynamic `import('@/lib/pixelOps/healWasm')`, zero static import so `whole-layer-pixel-ops` and `heal.wasm` stay out of boot chunks) and wired `healRegionLinear(..., multigrid = true)` to call `healMembraneLinearWasm` with JS fallback and session latching.
- **`src/lib/pixelOps/healWasm.parity.test.ts:1-319`** (new): Parity matrix (`1×7`..`217×217`, opaque/holes/ramp alpha, disc/clipped/edge/empty/full masks, plain `ArrayLike<number>`), 20-dab linear-memory reuse test, loader/fallback/session-determinism tests, exhaustive 720,896-case `blendHealChannel` bit-identity proof, and boot-isolation check.
- **Shared pin files outside OWNS (passed via `--extra-file`):**
  - `scripts/check-bundle-budget.ts:242-250`: Added `heal` entry to `LAZY_WASM_MODULES` (`native/heal-wasm/heal.wasm`, SHA-256 `ded9b09c70f4a1f9d5f91eeb16f50a5a11aae03cb971bf68c8926c54c0fa8dcf`, budgets `64 kB` raw / `32 kB` gzip — under the 64 kB gzip precache ceiling).
  - `scripts/check-bundle-budget.lazyWasm.test.ts:26-49,64-71,208-215`: Added `heal` to `mainBuild()` and added `pins the committed heal binary` digest + byte-length pin test.

---

## Before / After Measurements (Synthetic Rasters, Node/vite-node)

| Workload (synthetic rasters) | Before (JS) | After (WASM / LUT) | Speedup | Parity vs JS |
|---|---:|---:|---:|---|
| `healRegion({ linearLight: true, multigrid: true })` `r=96` (`217×217`) | 13.38–13.83 ms med / 14.61 ms CPU (2,676–2,767 ms / 200 dabs) | **2.11 ms med** (1.75 ms min, 2.16 ms CPU; **422 ms / 200 dabs**) | **6.6–6.8×** | `max=1` (1 of 188,356 bytes, 0.0005%); alpha & unmasked exact |
| `healRegion({ linearLight: true, multigrid: true })` `r=96` clipped (`217×217`) | 11.92 ms med / 12.68 ms CPU (2,383 ms / 200 dabs) | **1.95 ms med** (1.35 ms min, 1.71 ms CPU; **389 ms / 200 dabs**) | **6.1–7.4×** | `max=0` (0 of 188,356 bytes) |
| `healRegion({ linearLight: true, multigrid: true })` `r=48` (`121×121`) | 3.19–3.39 ms med / 3.29 ms CPU (639–679 ms / 200 dabs) | **0.45 ms med** (0.40 ms min, 0.50 ms CPU; **90 ms / 200 dabs**) | **6.5–7.6×** | `max=0` (0 of 58,564 bytes) |
| `blendHealChannel` loop `r=96` (`217×217`, `hard=0.8`) | 1.61 ms med / 1.47 ms CPU (322 ms / 200 dabs) | **0.95 ms med** (0.63 ms min, 0.95 ms CPU; **190 ms / 200 dabs**) | **1.7×** | Bit-identical (`max=0`, 0/720,896 mismatches) |
| `blendHealChannel` soft brush (`87,000` feathered calls, `r=96` `hard=0`) | 2.57 ms wall / 2.38 ms CPU | **0.75 ms wall** / **0.81 ms CPU** | **3.0–3.4×** | Bit-identical (`max=0`, 0/720,896 mismatches) |
| `blendHealChannel` loop `r=48` (`121×121`, `hard=0.8`) | 0.43 ms med / 0.38 ms CPU (86 ms / 200 dabs) | **0.27 ms med** (0.18 ms min, 0.26 ms CPU; **54 ms / 200 dabs**) | **1.6×** | Bit-identical (`max=0`) |
| Linear memory reuse across 235 benchmark dabs | Per-dab `Float32Array` GC churn | **0 reallocations** after dab 1 (`allocations: 5 → 5`, linear memory flat at **3.67 MB**) | — | Zero stale bleed |

Binary size: `native/heal-wasm/heal.wasm` = **30,137 B raw (30.14 kB)** / **11,282 B gzip (11.28 kB)**; SHA-256 `ded9b09c70f4a1f9d5f91eeb16f50a5a11aae03cb971bf68c8926c54c0fa8dcf`.

---

## Failing-First Proof (R3 Guard)

- **Guard tested:** `LAZY_WASM_MODULES` SHA-256 pin for `native/heal-wasm/heal.wasm` in `scripts/check-bundle-budget.ts`.
- **Break:** Changed the final hex digit of `heal`'s `sha256` from `...fa8dcf` to `...fa8dc0`.
- **Expected-fail run:**
  - `lane check pf-healwasm --expect-fail -- npx vitest run scripts/check-bundle-budget.lazyWasm.test.ts`
  - Result: `CHECK ok (failed as expected, 1.7 s) Tests 1 failed | 17 passed (18)` — failed in `pins the committed heal binary` (`Expected "...fa8dc0"`, `Received "...fa8dcf"`).
- **Restore & green run:**
  - Restored `...fa8dcf`.
  - `lane check pf-healwasm -- npx vitest run scripts/check-bundle-budget.lazyWasm.test.ts`
  - Result: `CHECK ok (passed, 5.1 s) Tests 18 passed (18)`.

---

## Checks Recorded

1. `lane check pf-healwasm -- npx vitest run src/lib/pixelOps/healWasm.parity.test.ts src/tools/paint/heal.test.ts src/tools/paint/healMembraneMultigrid.test.ts src/tools/paint/heal.brushSpeed.test.ts src/tools/paint/spotHeal.test.ts src/ui/canvas/pixelOps/healStroke.test.ts scripts/check-bundle-budget.lazyWasm.test.ts src/lib/automation/generalImage/methodLocalCatalog.test.ts`
   - `CHECK ok (passed, 17.5 s) Tests 167 passed (167)` (all 8 files green, including FNV `7cb032b6` / `fc689956` in `heal.brushSpeed.test.ts` and SHA-256 `303501e8...` in `heal.test.ts`).
2. `lane check pf-healwasm -- npm run -s comments:check`
   - `CHECK ok (passed, 2.3 s) check-comment-conventions: clean (7 rules over 4334 non-test sources in src/ and scripts/, comment text only)`
3. `lane check pf-healwasm -- npx vitest run src/ui/canvas/pixelOps/strokeSamples.healClone.test.ts src/ui/canvas/pixelOps/strokeSamples.healPatch.test.ts src/ui/canvas/pixelOps/strokeSamples.test.ts src/lib/automation/generalImage/spotHealCli.test.ts`
   - `CHECK ok (passed, 9.8 s) Tests 59 passed | 1 skipped (60)`
4. `lane check pf-healwasm --expect-fail -- npx vitest run scripts/check-bundle-budget.lazyWasm.test.ts`
   - `CHECK ok (failed as expected, 1.7 s) Tests 1 failed | 17 passed (18)`
5. `lane check pf-healwasm -- npx vitest run scripts/check-bundle-budget.lazyWasm.test.ts`
   - `CHECK ok (passed, 5.1 s) Tests 18 passed (18)`
6. `lane check pf-healwasm -- npx vitest run scripts/check-bundle-budget.test.ts scripts/vite.config.chunk-policy.test.ts scripts/source-closure.test.ts scripts/check-ui-contract.test.ts scripts/minify-litert-runtime.test.ts src/ui/layout/MenuBar.commandPaletteBoundary.test.ts src/ui/automation/agentRun/creative/partner/askSpotHealHandoff.test.ts`
   - `CHECK ok (passed, 21.2 s) Tests 363 passed (363)`

### Not Verified (Integrator-Only)
- Production `npm run build`, `check-bundle-budget` against `dist/`, `check-chunk-evaluation.ts`, `npm run pins`, `npm run lint:imports`, and full `npm run gate` (prohibited in lanes per brief; run by the lander/integrator).

---

## Flags, Follow-ups, and UI Requests

- **Flags:** none (no spending, consent, credentials, stored-data, or default network changes).
- **Follow-up / UI request (`src/ui/canvas/hooks/useCanvasInteraction.ts`, outside OWNS):** Call `void preloadHealWasm()` (exported from `src/tools/paint/heal.ts`) when the person selects the Healing Brush or Spot Heal tool (before the first pointer-down) so browser sessions finish compiling `heal.wasm` prior to dab 1 and latch to the WASM path from the first dab.
- **Follow-up:** Consider evaluating `markedSpotHeal.ts` (`healRegion(..., { linearLight: true })`, 41 ms/dab SOR) for multigrid/WASM acceleration if its exact-byte pin can be migrated.

## Fix round 1

Merged origin/main (conflicts in scripts/check-bundle-budget.lazyWasm.test.ts resolved keeping both the filters2/ICC entries and the heal entries).

Findings 1 (opus) and 2 (agy-neon) are the same defect: `registerHealWasmRuntime(runtime)` cleared `wasmUnloadedLatch` on every registration, so a session whose dab 1 ran JS (runtime not yet registered) switched to WASM bytes once the lazy chunk registered.
- Failing test: `healWasm.parity.test.ts` "a first dab before the runtime registers keeps the whole session on JS after it registers" (recorded red with `--expect-fail` before the fix).
- Fix: `src/tools/paint/heal.ts` registerHealWasmRuntime only resets the latch and chunk promise when unregistering (`null`).
- Recorded green: the parity file (15 tests) and check-bundle-budget.lazyWasm.test.ts.

## Fix round 2

1. Test reset did not clear wasmUnloadedLatch: added `resetHealWasmSessionForTests()` in heal.ts (clears latch and chunk promise), called from `resetHealWasmForTests`. Test: "resetHealWasmForTests clears the JS session latch..." (red on 03cdcb3e, green now; shuffle seed 42 passes 17/17).
2. Preload after latch wasted fetch/compile/1.11 MB: latching no longer calls preloadHealWasm, and preloadHealWasm resolves false while latched. Test: "a latched session never preloads heal.wasm..." (memoryBytes 0); the old latch-then-preload test now expects false.
Checks recorded: parity test file red (--expect-fail) on old src, green on fix, green under shuffle.

## Fix after round 3

Orchestrator ruling (Claude Opus, session PF), quoted:
1. "Start loading heal WASM early: call preloadHealWasm() when the Healing Brush tool is selected / activated, and also at pointerdown of a heal stroke (idempotent, deduped promise)."
2. "'Not loaded yet' is NOT a failure: a dab that finds WASM still loading uses the JS path for that dab only and must not set any permanent latch. Once loading finishes, later dabs use WASM."
3. "The permanent JS latch is set ONLY when loading or instantiation actually fails (fetch/compile/sha-pin mismatch/instantiate error) or a WASM call throws. Keep the round-2 rules: reset-for-tests restores every latch; preload is a no-op once the failure latch is set."

Done: `useHealWasmPreload(activeTool)` (new hook, called in useCanvasInteraction) and `void preloadHealWasm()` in beginClone heal mode; `healRegionLinear` no longer latches on a missing runtime; `preloadHealWasm` registers the runtime and latches only on load failure; `healWasm.ts` no longer latches when the module is still loading (only on unavailable state or a trap). Tests (red on b3d39bb34, green now): healWasm.preload.test.ts (repro: heal, preload, heal gives WASM call count 1 within 1/255 of JS; forced load failure latches and preload is a no-op) and useHealWasmPreload.test.ts (activation triggers preload). Three older parity tests that asserted the permanent latch were rewritten to the new rule.
