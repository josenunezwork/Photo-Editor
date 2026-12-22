# ADR 0262 — Draft ADR: camera RAW (DNG) through an in-repo Rust/WASM decoder

Status: draft (lane w-heicraw, 2026-12-10). Amends ADR 0011 (RAW ingest through decoder-only prebuilt WASM):
replaces its blocked `@colorhythm/libraw-wasm` candidate; keeps its loading, worker, precache and budget rules.

## Context

ADR 0011 chose a LibRaw Emscripten build and left distribution blocked on missing corresponding source and
build provenance. Since then the repository carries Rust crates built to `wasm32-unknown-unknown` with a pinned
toolchain and a committed, sha-pinned binary (`native/png-wasm`). The owner's batch use needs camera RAW on the
catalogue CLI, and DNG is the one RAW container a test can write synthetically.

## Decision

- The decoder is `native/raw-wasm`: rawloader 0.37.2 (LGPL-2.1) for container parsing and unpacking, plus the
  crate's own develop step (as-shot white balance, bilinear demosaic, camera-to-sRGB matrix, sRGB, orientation).
  Source, `Cargo.lock`, `build.sh` and the toolchain pin are in the repository, so the binary has the provenance
  ADR 0011 asked for and stays replaceable (LGPL). The normal `npm run build` still invokes no Rust toolchain.
- Measured alternatives: rawler (dnglab) 3.57 MB wasm needing JS imports; rawloader + imagepipe (LGPL-3.0)
  739 kB but imagepipe panics on wasm32 (`Instant::now`). Chosen: 926 kB raw / about 231 kB gzip, no imports.
- Only DNG is decoded and admitted. CR2, CR3, NEF, ARW, ORF, RW2, RAF and PEF are recognised and reported as
  unsupported until a fixture can prove them.
- The CLI decodes DNG now. The page fetches the decoder from ADR 0011's on-demand `raw-wasm/` root; serving it
  needs the bundle gate's `raw-wasm/` budget (0 today) and SHA allowlist to approve the binary. That change, and
  adding `.dng` to the editor's picker lists, is the activation step left to the build owner.

## Activation step: what is left (2026-12-22)

Taken later the same day: the ADR "camera RAW opens in the editor (DNG, NEF, ARW)" answers each point below.

The decoder, its worker route, the size refusal and the on-demand fetch are written and tested. Opening DNG on the
page is held by decisions, not code. Until they are made the page refuses a RAW rather than open its thumbnail
(`src/lib/image/rawTiff.ts`). In order:

1. Licence: ADR 0011 keeps LGPL modules out of the lazy WebAssembly rule and RAW distribution blocked. Someone must
   accept serving `native/raw-wasm/raw_decoder.wasm` under its NOTICE, with the notice shown in the app.
2. Bundle gate: raise `RAW_WASM_RAW_BUDGET_BYTES` and `RAW_WASM_GZIP_BUDGET_BYTES` from 0 (the file is 1,002,104 bytes
   raw) and allow the path `raw-wasm/raw_decoder.wasm` with the digest `RAW_WASM_SHA256`.
3. Build: copy the binary to `raw-wasm/raw_decoder.wasm` in the output and the dev server. `sw-build.ts` already keeps
   that root out of the install precache.
4. Admission: set `RAW_DECODER_SERVED`, move `.dng` into `FOREIGN_IMAGE_EXTENSIONS`, and drop it from the RAW refusals
   in `openImportCopy.ts` and `bulkIngestSummary.ts`. A decoder that cannot be fetched must then refuse as the HEIC
   one does; today `toBrowserDecodableImageFile` hands the DNG to the TIFF decoder, which opens the thumbnail.
5. Honesty: Document Info should say the photo was developed from RAW sensor data to 8-bit sRGB with the camera's white
   balance, and the result should be judged on real 12 MP or larger DNGs from several cameras.
