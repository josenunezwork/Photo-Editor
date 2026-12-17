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
