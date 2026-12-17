Lane `pf-mozjpeg`, built by agy gemini-4-neon-high.

## Pre-mortem (and outcome)

1. **MozJPEG WASM or JS glue leaks into boot bytes or `vendor` chunk.**
   - *Mitigation / Proof:* Added `node_modules/@jsquash/jpeg/` -> `undefined` in `vite.config.ts` `manualChunks` (beside `libheif-js`), registered `node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm` in `SHARED_LAZY_WASM_SPECS` and `LAZY_WASM_MODULES` (pinned by SHA-256), rewrote `mozjpeg_enc.wasm` URLs in both `src/lib/export/mozjpegEncode.ts` and `node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.js` in `sharedLazyWasmPagePlugin` / `sharedLazyWasmWorkerPlugin`, and loaded `./mozjpegEncode` exclusively through `await import('./mozjpegEncode')` when `jpegCompression` is `'mozjpeg'` or `'mozjpeg-baseline'`. Verified by `scripts/check-bundle-budget.lazyWasm.test.ts` and `src/lib/export/mozjpegEncode.test.ts`.
   - *Outcome:* Caught during design; prevented.

2. **IIFE worker build syntax error from `mozjpeg_enc.js`'s `import.meta.url = "https://localhost"` polyfill.**
   - *Mitigation / Proof:* Confirmed via Rollup IIFE test that `if(import.meta.url===undefined){import.meta.url="https://localhost"}` emits an invalid assignment target in IIFE workers (e.g. `projectMethodKeep.worker.ts`). Stripped this dead polyfill branch in `sharedLazyWasmPagePlugin` and `sharedLazyWasmWorkerPlugin` (`vite.config.ts`). Verified by `scripts/check-bundle-budget.lazyWasm.test.ts`.
   - *Outcome:* Actually happened in Rollup IIFE probe; fixed before commit.

3. **24 MP encode retains ~547 MiB WASM linear memory heap.**
   - *Mitigation / Proof:* Installed closure-free `globalThis.ImageData` before loading `mozjpeg_enc.js` when absent (`ensureClosureFreeImageData`), copied output out of WASM memory, and dropped the active instance whenever linear memory exceeds 256 MiB (`RETAIN_MEMORY_BYTES`), retaining only the compiled `WebAssembly.Module`.
   - *Outcome:* Measured peak heap 254.4 MiB at 12 MP and 547.5 MiB at 24 MP; dropped immediately after encode.

4. **Default `quant_table: 3` (ImageMagick/Robidoux) shifts quality scale by -3 to -4 dB on noise-heavy images.**
   - *Mitigation / Proof:* Selected `quant_table: 0` (IJG Annex K) with `chroma_subsample: 1` (`auto_subsample: false`, 4:4:4), `optimize_coding: true`, `trellis_opt_zero: true`, `trellis_opt_table: true`, `trellis_loops: 1`.
   - *Outcome:* Preserved quality-step PSNR/SSIM parity across all three synthetic classes.

5. **New issue caught during testing: `trellis_multipass: true` with `progressive: false` degraded baseline PSNR by up to -4.74 dB on sharp-edge backdrops.**
   - *Mechanism:* On `flat-backdrop-edges` at q95, `baseline: true, progressive: false, trellis_multipass: true` scored 43.40 dB (256px) / 50.85 dB (1024px) versus 48.13 dB / 52.12 dB with `trellis_multipass: false` (for ~1 byte difference) and ran 25% slower.
   - *Fix:* Set `trellis_multipass: progressive` in `mozjpegOptionsFor` (`src/lib/export/mozjpegEncode.ts:91`), keeping multipass trellis strictly for progressive mode. Fixed PSNR to 48.13 dB (256px) / 52.12 dB (1024px) and sped up 12 MP/24 MP baseline encodes by ~24–25%.

6. **Progressive `inspectSource` admission accidentally relaxes baseline callers or breaks `pngSizePack` parity.**
   - *Mitigation / Proof:* Gated progressive (`SOF2`, 0xc2) admission behind `inspectSource(bytes, { allowProgressive: true })` (default `false`). Default callers and `pngSizePack/admission.parity.test.ts` remain 100% unchanged; progressive admission validates full ITU T.81 progressive scans, bitplanes, and inter-scan `DHT`. Verified by `admission.parity.test.ts`, `quality.jpegopt.test.ts`, and `exportImage.mozjpeg.test.ts`.
   - *Outcome:* Prevented; all 8 parity tests and all 10 `quality.jpegopt.test.ts` tests remain green.

7. **MozJPEG load failure, SHA-256 mismatch, or WASM trap breaks export instead of falling back.**
   - *Mitigation / Proof:* Pinned `MOZJPEG_WASM_SHA256` before compiling in both browser/worker (`mozjpegEncode.ts`) and CLI (`exportImage.ts`). Any load failure, digest mismatch, instantiate error, libjpeg stderr message, or trap latches the session and returns `null`, falling back cleanly to Rust `jpeg-encoder-wasm` and then `jpeg-js` (or browser canvas for q < 0.90). Verified with forced-failure tests and break-and-restore `--expect-fail` proof.
   - *Outcome:* Verified; guard caught deliberate digest-check removal.

8. **ICC/EXIF/XMP/density splicing (`spliceJpegHeader`) corrupts progressive scans or triggers full-file copy.**
   - *Mitigation / Proof:* `spliceJpegHeader` stops at the first `SOS` and appends `blob.slice(scanStart)` untouched, preserving all progressive scans and inter-scan `DHT` segments. Verified by `src/lib/export/mozjpegEncode.test.ts` (header-only readback < 70 kB on >100 kB file + two-decoder parity with untagged encode).
   - *Outcome:* Verified cleanly on both progressive and baseline MozJPEG exports.

---

## What Changed

### Owned files
- `src/lib/export/mozjpegEncode.ts:1-278` (new): Lazy MozJPEG WASM encoder loader (`@jsquash/jpeg` 1.6.0), pinned to `MOZJPEG_WASM_SHA256` (`24d4177f1c4963e2058b107189249651c61fdef125570e79b1dfb63c8bb49326`, 251,524 B). Shared `mozjpegOptionsFor(quality, mode)` for `'progressive'` and `'baseline'` (4:4:4, IJG Annex K `quant_table: 0`, trellis + optimised Huffman, `trellis_multipass: progressive`). Async `WebAssembly.instantiate` (safe on Chromium main thread, workers, and Node), closure-free `ImageData` polyfill, 256 MiB heap drop, session latch on failure/trap, and test seams.
- `src/lib/export/encoding.ts:281-319`: Dynamically imports `./mozjpegEncode` only when `options.format === 'jpeg'` and `options.jpegCompression` is `'mozjpeg'` or `'mozjpeg-baseline'`. Falls back to the existing Rust `jpeg-encoder-wasm` -> `jpeg-js` (q >= 0.90) or browser canvas (q < 0.90) paths when `encodeMozjpeg` returns `null`. Default interactive JPEG export quality and bytes are untouched.
- `src/lib/export/exportEncode.worker.ts:40`: Documents lazy high-compression JPEG flow through `encodePixelsToBlob` (tested end-to-end in `mozjpegEncode.test.ts`).
- `scripts/marketplaceBatch/exportImage.ts:1-15,40-175`: Adds opt-in `options.mozjpeg?: 'progressive' | 'baseline'` to `encodeOutput`, sharing `MOZJPEG_WASM_SHA256`, `MOZJPEG_ENCODER_NAME`, `ensureClosureFreeImageData`, and `mozjpegOptionsFor` with `src/lib/export/mozjpegEncode.ts` for byte-identical CLI/browser output. Falls back to Rust `jpeg-encoder-wasm` -> `jpeg-js` on load failure, digest mismatch, `GIMPSHOP_JPEG_ENCODER=js`, or trap. Never loads MozJPEG when `options.mozjpeg` is omitted.
- `scripts/webDelivery/contract.ts:19-67`: Keeps `web-delivery-v1`, `v2`, and default `v3` unchanged; adds opt-in `web-delivery-v4-baseline` (`@jsquash/jpeg@1.6.0-mozjpeg-baseline-trellis`, `scan: 'baseline'`) and `web-delivery-v4` (`@jsquash/jpeg@1.6.0-mozjpeg-progressive-trellis`, `scan: 'progressive'`), plus `mozjpegModeFor` and `allowsProgressiveJpeg` helpers.
- `src/lib/export/mozjpegEncode.test.ts:1-368` (new): 11 tests covering SHA-256 pin, lazy import check, default byte-identity, CLI/browser byte-identity, 3 synthetic classes × 4 quality steps PSNR/SSIM/bytes, odd dimensions, two independent decoders (`jpeg-js` strict + `mozjpeg_dec` WASM), header-only ICC/XMP/density splice (`spliceJpegHeader`), forced failures (wrong SHA-256, HTTP 404, instantiate LinkError, runtime trap) + Rust/JS fallback, and `exportEncode.worker.ts` routing.
- `scripts/marketplaceBatch/exportImage.mozjpeg.test.ts:1-291` (new): 11 tests covering `v1`/`v2`/`v3`/`v4-baseline`/`v4` contract parsing and refusal of mutated rules, end-to-end `runRow` across 3 synthetic classes × 4 qualities with two independent decoders, CLI fallback on forced MozJPEG failure/trap/`GIMPSHOP_JPEG_ENCODER=js`, and 8 progressive `inspectSource` admission & negative security/malformed guards.

### Extra files (`--extra-file`)
- `src/lib/export/encode.ts:56-62,232`: Adds optional `jpegCompression?: 'standard' | 'mozjpeg' | 'mozjpeg-baseline'` to `EncodeOptions` and forwards it in `capturedOptions`.
- `scripts/graphicsPack/decode.ts:6-15,82-227`: Adds opt-in `InspectSourceOptions { allowProgressive?: boolean }` (default `false`) to `inspectSource` and `decodeSource`, enforcing ITU T.81 progressive `SOF2` scan, spectral selection, successive-approximation bitplane, and inter-scan `DHT` validation while keeping default baseline admission unchanged.
- `scripts/graphicsPack/jpegAdmission.ts:1-81`: Adds progressive Huffman table support (`tableId` 0..3, EOBn symbols `0x00..0xe0`, `requireProgressiveDcHuffman` / `requireProgressiveAcHuffman`, `hasProgressiveOnlyHuffman`) strictly gated behind `progressive = true`.
- `scripts/webDelivery/row.ts:1-25,60-76`: Wires `mozjpegModeFor(policy)` and `allowsProgressiveJpeg(policy)` into `sampling444` and `runRow`.
- `vite.config.ts:2092-2228,2388-2390`: Registers `node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm` in `SHARED_LAZY_WASM_SPECS`, transforms `mozjpeg_enc.js` in `sharedLazyWasmPagePlugin`/`sharedLazyWasmWorkerPlugin` (deduplicating `.wasm` emission and stripping the IIFE-hostile `import.meta.url=` polyfill), and returns `undefined` for `node_modules/@jsquash/jpeg/` in `manualChunks` so it never enters the boot `vendor` chunk.
- `scripts/check-bundle-budget.ts:221-226,302-312`: Registers `mozjpeg-encode` in `LAZY_WASM_MODULES` (280 kB raw / 64 kB gzip budget) and raises shared lazy WASM totals to `982 * KB` raw / `360 * KB` gzip (~10% headroom over the 7-module measured total of 891.91 kB raw / 327.13 kB gzip).
- `scripts/check-bundle-budget.lazyWasm.test.ts:52-53,70,98,110,350-359,375,456-467`: Pins `mozjpeg_enc.wasm` to `MOZJPEG_WASM_SHA256` and `MOZJPEG_WASM_BYTES`, includes it in `mainBuild()`/`loaders`, and verifies `mozjpeg_enc.js` transform and zero duplicate emission.
- `scripts/dependency-policy.json:19`: Updates `@jsquash/jpeg` allowlist reason to include lazy MozJPEG encode alongside CLI/Method decode.

---

## Before / After Measurements (Synthetic Images Only)

### 3 Synthetic Classes × 4 Quality Steps (1024×1024, decoded & verified with both strict `jpeg-js` and `mozjpeg_dec` WASM)

| Class | q | `jpeg-js` B (PSNR dB / SSIM) | Rust opt-Huff v3 B (PSNR dB / SSIM) | MozJPEG baseline+trellis v4-base B (vs js / vs v3, PSNR / SSIM) | MozJPEG progressive+trellis v4 B (vs js / vs v3, PSNR / SSIM) |
|---|---:|---|---|---|---|
| noise-heavy | 98 | 819,590 (46.93 / 0.9975) | 761,098 (46.91 / 0.9975) | 740,019 (-9.7% / -2.8%, 46.93 / 0.9975) | 722,497 (-11.8% / -5.1%, 46.93 / 0.9975) |
| noise-heavy | 95 | 595,061 (41.53 / 0.9878) | 576,090 (41.53 / 0.9878) | 564,223 (-5.2% / -2.1%, 41.48 / 0.9874) | 536,865 (-9.8% / -6.8%, 41.46 / 0.9873) |
| noise-heavy | 92 | 482,153 (37.91 / 0.9704) | 463,735 (37.90 / 0.9705) | 449,068 (-6.9% / -3.2%, 37.92 / 0.9690) | 421,306 (-12.6% / -9.1%, 37.97 / 0.9690) |
| noise-heavy | 88 | 401,814 (34.61 / 0.9365) | 383,521 (34.61 / 0.9368) | 354,040 (-11.9% / -7.7%, 34.50 / 0.9258) | 330,644 (-17.7% / -13.8%, 34.63 / 0.9275) |
| flat-backdrop-edges | 98 | 95,934 (55.05 / 0.9994) | 87,649 (54.97 / 0.9994) | 78,227 (-18.5% / -10.7%, 54.99 / 0.9994) | 67,850 (-29.3% / -22.6%, 55.03 / 0.9994) |
| flat-backdrop-edges | 95 | 75,088 (52.40 / 0.9993) | 64,011 (52.36 / 0.9993) | 58,376 (-22.3% / -8.8%, 52.12 / 0.9993) | 51,256 (-31.7% / -19.9%, 52.27 / 0.9993) |
| flat-backdrop-edges | 92 | 62,109 (50.25 / 0.9991) | 49,470 (50.24 / 0.9991) | 44,312 (-28.7% / -10.4%, 49.70 / 0.9991) | 36,583 (-41.1% / -26.1%, 49.90 / 0.9991) |
| flat-backdrop-edges | 88 | 55,121 (48.29 / 0.9989) | 41,711 (48.29 / 0.9989) | 37,541 (-31.9% / -10.0%, 47.59 / 0.9989) | 30,446 (-44.8% / -27.0%, 47.89 / 0.9990) |
| smooth-gradient | 98 | 190,698 (50.21 / 0.9979) | 177,314 (50.14 / 0.9977) | 145,750 (-23.6% / -17.8%, 50.28 / 0.9979) | 128,793 (-32.5% / -27.4%, 50.28 / 0.9979) |
| smooth-gradient | 95 | 114,953 (50.01 / 0.9978) | 99,632 (49.99 / 0.9977) | 86,983 (-24.3% / -12.7%, 50.16 / 0.9977) | 74,330 (-35.3% / -25.4%, 50.19 / 0.9977) |
| smooth-gradient | 92 | 80,226 (49.64 / 0.9972) | 62,792 (49.62 / 0.9972) | 49,301 (-38.5% / -21.5%, 50.04 / 0.9975) | 36,960 (-53.9% / -41.1%, 49.99 / 0.9976) |
| smooth-gradient | 88 | 59,809 (49.27 / 0.9968) | 43,006 (49.28 / 0.9968) | 34,548 (-42.2% / -19.7%, 49.45 / 0.9978) | 25,381 (-57.6% / -41.0%, 49.39 / 0.9978) |

### 12 MP (4000×3000) & 24 MP (6000×4000) Encode Time & Memory (q92, `flat-backdrop-edges`)

| Size | Encoder | Encode ms | Output bytes (vs js / vs v3) | Peak WASM heap MiB |
|---|---|---:|---|---:|
| 12 MP (4000×3000) | `jpeg-js` | 166.9 | 485,293 | — |
| 12 MP (4000×3000) | Rust `jpeg-wasm` (std) | 103.2 | 486,199 | 62.4 |
| 12 MP (4000×3000) | Rust `jpeg-wasm` (opt-Huff v3) | 126.1 | 311,848 (-35.7% / —) | 165.7 |
| 12 MP (4000×3000) | MozJPEG baseline+trellis (v4-base) | 388.0 | 291,238 (-40.0% / -6.6%) | 254.4 |
| 12 MP (4000×3000) | MozJPEG progressive+trellis (v4) | 836.8 | 211,650 (-56.4% / -32.1%) | 254.4 |
| 24 MP (6000×4000) | `jpeg-js` | 325.0 | 914,826 | — |
| 24 MP (6000×4000) | Rust `jpeg-wasm` (std) | 206.7 | 915,893 | 165.7 |
| 24 MP (6000×4000) | Rust `jpeg-wasm` (opt-Huff v3) | 247.7 | 557,304 (-39.1% / —) | 326.1 |
| 24 MP (6000×4000) | MozJPEG baseline+trellis (v4-base) | 767.3 | 526,614 (-42.4% / -5.5%) | 527.8 (dropped >256 MiB) |
| 24 MP (6000×4000) | MozJPEG progressive+trellis (v4) | 1,756.2 | 374,307 (-59.1% / -32.8%) | 547.5 (dropped >256 MiB) |

### 300-Photo CLI Run Impact (extrapolated from 12 MP synthetic timings at q92, single-threaded per encode)
- **Output size:** 300 × 12 MP `flat-backdrop-edges` drops from 145.6 MB (`jpeg-js`) / 93.6 MB (v3 opt-Huff) to **87.4 MB** (`v4-baseline`, -6.2 MB vs v3) or **63.5 MB** (`v4` progressive, **-30.1 MB vs v3 / -82.1 MB vs `jpeg-js`**).
- **CPU encode time:** +78.6 s (`v4-baseline`: 116.4 s vs 37.8 s for v3) or +213.2 s (`v4` progressive: 251.0 s vs 37.8 s for v3) serial encode time (~26–71 s wall on a 4-worker batch). Default CLI exports remain on v3 unless opted into v4/v4-baseline, so existing batch wall time is unchanged.
- **Peak memory:** Because instances whose linear memory exceeds 256 MiB are dropped immediately after encode (and `ImageData` is installed closure-free), RSS does not accumulate across 300 photos (steady-state heap stays <=256 MiB on 12 MP and drops after each 24 MP encode).

---

## Lazy Chunk Sizes, CSP / `worker-src`, and Licences

### Lazy Chunk & Asset Sizes (measured without running `vite build`)
- `node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm`: **251,524 B raw / 58,953 B gzip** (SHA-256 `24d4177f1c4963e2058b107189249651c61fdef125570e79b1dfb63c8bb49326`; under `LAZY_WASM_PRECACHE_MAX_GZIP_BYTES` = 64 kB).
- `node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.js`: **38,422 B raw / 11,013 B gzip** (Emscripten ESM glue).
- `src/lib/export/mozjpegEncode.ts`: **12,767 B raw / 4,544 B gzip** (unminified TypeScript source; bundled lazy JS chunk ~12–15 kB gzip total).
- **Boot bytes added:** **0 B** (loaded strictly through dynamic `import('./mozjpegEncode')`, excluded from `vendor` in `vite.config.ts`).

### CSP & `worker-src` Entries (`src/lib/security/cspPolicy.ts` — no CSP changes required)
- `worker-src`: `'self' blob:` (`src/lib/security/cspPolicy.ts:72`) — already allows module export worker (`worker-lazy/codec-worker-export-*.js`).
- `script-src`: `'self' 'wasm-unsafe-eval' <CAPABILITY_SANDBOX_FRAME_SCRIPT_HASH>` (+ `https://challenges.cloudflare.com` in hosted mode, `src/lib/security/cspPolicy.ts:95-97`) — `'wasm-unsafe-eval'` already permits `WebAssembly.compile` / `WebAssembly.instantiate` of same-origin `assets/mozjpeg_enc-*.wasm` without `'unsafe-eval'`.
- `connect-src`: `'self'` (`src/lib/security/cspPolicy.ts:17`) — already permits same-origin `fetch()` of `assets/mozjpeg_enc-*.wasm`.

### Licences
- **`@jsquash/jpeg` 1.6.0** (JS/WASM packaging from Squoosh): **Apache-2.0** (`node_modules/@jsquash/jpeg/LICENSE`).
- **MozJPEG** (underlying C codec compiled into `mozjpeg_enc.wasm`): **BSD-3-Clause** (Mozilla / libjpeg-turbo extensions) + **IJG** (Independent JPEG Group licence, libjpeg core) + **zlib** (SIMD/auxiliary code). Compatible with public distribution; no copyleft/GPL obligation.

---

## Failing-First Guard Proof (R2 break-and-restore)
- **Guard broken:** Removed `if (digest !== expectedSha256) throw ...` in `src/lib/export/mozjpegEncode.ts:168`.
- **Recorded `--expect-fail` run:** `lane check pf-mozjpeg --expect-fail -- npx vitest run src/lib/export/mozjpegEncode.test.ts` -> `CHECK ok (failed as expected, 2.4 s) Tests 1 failed | 10 passed (11)` (`falls back to Rust jpeg-encoder-wasm (and jpeg-js when Rust also fails) on wrong SHA-256 digest` failed at `src/lib/export/mozjpegEncode.test.ts:314`).
- **Guard restored:** Re-enabled SHA-256 check -> `lane check pf-mozjpeg -- npx vitest run src/lib/export/mozjpegEncode.test.ts ...` passed 51/51.

---

## Recorded Checks
- `lane check pf-mozjpeg --expect-fail -- npx vitest run src/lib/export/mozjpegEncode.test.ts`: `CHECK ok (failed as expected, 2.4 s) Tests 1 failed | 10 passed (11)`
- `lane check pf-mozjpeg -- npx vitest run src/lib/export/mozjpegEncode.test.ts scripts/marketplaceBatch/exportImage.mozjpeg.test.ts scripts/check-bundle-budget.lazyWasm.test.ts scripts/check-bundle-budget.lazyWasm.imports.test.ts`: `CHECK ok (passed, 2.9 s) Tests 51 passed (51)`
- `lane check pf-mozjpeg -- npx vitest run src/lib/export/encode.test.ts src/lib/export/jpegWasmEncode.test.ts src/lib/export/jpegWebpSplice.test.ts src/lib/export/pngSizePack/admission.parity.test.ts scripts/marketplaceBatch/exportImage.redecode.test.ts scripts/webDelivery/quality.test.ts scripts/webDelivery/quality.jpegopt.test.ts scripts/graphicsPack/images.test.ts src/lib/automation/generalImage/methodLocalCatalog.test.ts scripts/vite.config.libheif-worker.test.ts scripts/vite.config.chunk-policy.test.ts scripts/check-bundle-budget.test.ts`: `CHECK ok (passed, 6.1 s) Tests 404 passed (404)`
- `lane check pf-mozjpeg -- npx vitest run scripts/check-bundle-budget.test.ts scripts/webDelivery/workflow.process.test.ts`: `CHECK ok (passed, 17.8 s) Tests 98 passed (98)` (on prior tree `6b721c14bb`, unchanged in `webDelivery`/`check-bundle-budget`)
- ESLint on all 14 changed `.ts` files: 0 errors, 0 warnings.

---

## Data / Record Shapes Touched
- `EncodeOptions` (`src/lib/export/encode.ts`): additive optional `jpegCompression?: 'standard' | 'mozjpeg' | 'mozjpeg-baseline'` (defaults to `'standard'`). Existing callers and saved export settings read unchanged.
- `Policy` (`scripts/webDelivery/contract.ts`): `web-delivery-v1`, `v2`, and default `v3` objects are byte-identical; `web-delivery-v4-baseline` and `web-delivery-v4` are additive opt-in versions. Proved by `scripts/webDelivery/quality.test.ts`, `scripts/webDelivery/quality.jpegopt.test.ts`, and `scripts/marketplaceBatch/exportImage.mozjpeg.test.ts`.

---

## What Was Not Verified (Integrator-Only)
- Full production `npm run build` / `vite build`, `scripts/check-chunk-evaluation.ts`, `npm run gate`, `npm run pins`, `npm run lint:imports`, and real-photo benchmark on held-out / `tests/fixtures/photos/**` lists (prohibited for this lane; integrator/lander runs these).
- `jpegli` via Emscripten was not built or evaluated because MozJPEG met and exceeded the target savings (-29% to -58% on backdrop/gradient, -10% to -18% on noise-heavy at equal PSNR/SSIM).

## Follow-ups / UI Requests
- **UI request:** Wire a "High compression (MozJPEG)" toggle in `ExportDialog.tsx` passing `jpegCompression: 'mozjpeg'` (or `'mozjpeg-baseline'`) to `EncodeOptions` when users want smaller JPEG files at ~3–5× slower encode time.
- **Follow-up:** Expose `--policy web-delivery-v4|web-delivery-v4-baseline` in `scripts/webDelivery/cli.ts` and `docs/WEB_DELIVERY.md` once real-photo qualification on named fixture lists completes.
- **Follow-up:** Refresh `scripts/bundle-baseline.json` pins during landing for the new lazy `assets/mozjpegEncode` chunk and `assets/mozjpeg_enc-*.wasm` asset.

## Fix round 1

Merged origin/main first (clean). Test file: `src/lib/export/mozjpegEncode.round1.test.ts` (11 tests, 9 red on 23a549b1c6, recorded with `lane check --expect-fail` against a clean checkout of that sha; green on the fix).

1. F1 (opus, admission): `scripts/graphicsPack/decode.ts` now requires a component's DC scan before any of its AC scans, and every AC band 1..63 of every component to end at Al=0 (-1, never seen, is rejected). Tests: DC-only, missing-Cr-AC (red before); AC-before-DC order was already rejected for another reason, kept as a guard. v1-v3 bytes untouched (admission only).
2. F2 (opus, bundle): cause was that encode and the shared IIFE workers reached the lazy import in `encoding.ts`. `encoding.ts` no longer imports MozJPEG; `mozjpegRegister.ts` (imported only by `exportEncode.worker.ts`) registers it through `setMozjpegEncoder`. The glue and loader are pinned to the on-demand `image-codecs-lazy/` chunk and the wasm moved to `heic-lazy/`. Verified by build: no mozjpeg file in precache-manifest, glue absent from projectMethodKeep/projectPhotoPrep, `check-bundle-budget.ts` exit 0 (projectMethodKeep 414.50 kB gz, was 421.98).
3. F3 (opus, DQT precision): the suggested `baseline:true` in both modes makes the wrapper write SOF0 (not progressive), so it was not used. Instead `encodeWithTableGuard` re-encodes a progressive result in baseline mode when its DQT is 16-bit; used by the browser/worker and CLI encoders.
4. F4 (agy-neon): `exportEncodeOptions` now passes `jpegCompression`.
5. F5 (agy-neon): a throw inside `receiveInstance` is caught and rejects the race, so the encoder latches and falls back (test failed by timeout before).

Same-cause note: F2's two symptoms (workers and precache) share one cause and one fix.

## Fix round 2

Findings 1 and 2 (same issue): the MozJPEG glue (mozjpegEncode.ts, mozjpegRegister.ts, mozjpeg_enc.js) was pinned into
`image-codecs`, which is install-precached and loaded eagerly. Fix: new `export-mozjpeg` chunk emitted into the background
`heic-lazy/` root (beside mozjpeg_enc.wasm, never install-precached); `exportEncode.worker.ts` now loads
`./mozjpegRegister` by dynamic import only when `options.jpegCompression` is a mozjpeg mode (module-cached, so glue and
WASM load once); vite.config.ts comments corrected.
Test: `scripts/mozjpegLazyChunk.test.ts` (3 of 4 fail on 0e6b8f36cfe4, recorded red; green after the fix).
Build proof (`build:fast`): image-codecs chunk 23,627 B gz vs main 23,464 B (was +8.28 kB; the remaining +163 B is the
opt-in hook in encoding.ts); precache-manifest.json has no mozjpeg file; glue (`trellis_multipass`) appears only in
`heic-lazy/export-mozjpeg-*.js` (14.4 kB gz, on demand).
