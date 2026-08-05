# ADR 0011: RAW Ingest Through Decoder-Only Prebuilt WASM

- **Status:** Accepted (decoder distribution gate open)
- **Date:** 2026-08-04
- **Decision owners:** GIMPshop Web maintainers (owner-authorized guardrail amendment)
- **Scope:** Local, client-side decoding of image formats that browsers cannot decode natively.
  This ADR does not authorize WASM for existing editor operations, a native dependency, a backend,
  or a Rust/C toolchain in the repository build.

## Context

GIMPshop Web's Library, culling, versions, and Projects workflows are aimed first at photographers,
but the browser image codecs used by `src/lib/image/open.ts` do not decode camera RAW containers such
as CR2, NEF, ARW, or DNG. A useful RAW implementation needs mature camera tables, container parsers,
demosaicing, black/white-level handling, as-shot white balance, camera colour transforms, orientation,
and embedded-preview extraction. Reimplementing that surface in TypeScript would be a new image
decoder project, not a bounded ingest feature.

The previous project contract therefore allowed no WASM build step. That broad prohibition remains
correct for compositing, filters, and the existing CPU operations: WebGL2 owns the image pipeline and
the measured CPU hot paths already use allocation-conscious typed-array TypeScript. The owner has
authorized one narrow exception for formats the browser cannot decode natively, provided the runtime
is lazy, Worker-hosted, prebuilt, measured, and licence-compatible.

## Decision

### Amend the guardrail narrowly

WASM is permitted only when it decodes an image format unavailable through the browser's native
codecs. The decoder must be loaded behind the RAW branch, run in a dedicated Web Worker, and enter the
application as a prebuilt artefact. The normal `npm run build` and CI path must not install or invoke
Emscripten, Rust, Cargo, `wasm-pack`, a C/C++ compiler, or another native toolchain.

This is not authority to port flood fill, histogram work, PackBits, compositing, adjustments, filters,
or other existing code to WASM. Any other WASM use requires a separate owner decision and ADR. The
existing no-native-dependency and no-general-backend guardrails are unchanged.

### Qualify `@colorhythm/libraw-wasm` 1.1.1, pinned exactly

The selected candidate is the exact npm release `@colorhythm/libraw-wasm@1.1.1`, a single-threaded
Emscripten build of LibRaw 0.22.1. Its source is upstream tag `v1.1.1` at commit
`9b0f59a5e0f6d3d12a8f6fa594015ef4f30a6e95`; the published npm integrity is
`sha512-OxqXLhDurX/sM4KL/rR71zjuH0VHBUWCOJ71tLiIxy3ATbIS2KM/8RixT0Gc3RygcsS1T8SXnzdipPqWYSjt9A==`.
The sole runtime dependency resolves to the exact MIT-licensed `typed-cstruct@0.10.2` in the lockfile.
The package exposes the inputs needed by this lane: embedded
thumbnails, processed 16-bit output, as-shot multipliers, black/white-level data, camera matrices,
orientation, and active/stored geometry. Its single-threaded runtime is suitable for ownership by the
application's Worker and does not require `SharedArrayBuffer`, pthread workers, or global COOP/COEP
isolation.

The published artefact measured during this decision is **853,083 bytes raw / 324,942 bytes gzip**
(Node `gzipSync` at the project gate's default compression level)
for `libraw.wasm` (SHA-256
`c4cb97a7e4372da41a1ff6ec6e1146f38deb125b733b8bbb2e9c52727953aba8`). The npm package is young,
so the version is exact rather than ranged and decoder upgrades require the fixture pixel assertions,
licence audit, and bundle measurement to be rerun.

The package omits optional zlib, external libjpeg, and LCMS integrations. That keeps the artefact small
and the licence surface narrow, but some compressed DNG variants or profile-driven paths may be
unsupported. The implementation must feature-detect by actually opening each input, surface the
specific decode failure, and retain an embedded JPEG preview as the visible fallback when one exists.
The committed DNG and proprietary fixtures are an admission test, not a claim that every RAW variant
works.

### Licence gate

The selected wrapper and its runtime dependency `typed-cstruct` are MIT-licensed. The bundled LibRaw
0.22.1 core is dual-licensed under **CDDL-1.0 or LGPL-2.1**; this project elects the **CDDL-1.0** path.
LibRaw's core distribution explicitly excludes the abandoned GPL demosaic packs. No GPL-only decoder
code is selected.

CDDL-1.0 permits a CDDL-covered component to be distributed inside a larger work while the surrounding
application retains its own terms, but the exact selected artefact is **not an unmodified LibRaw
binary**. Its build script appends wrapper-specific C API functions to
`LibRaw/src/libraw_c_api.cpp` before compiling. CDDL sections 3.1–3.3 therefore require the covered
source to remain obtainable under CDDL, the licence and existing notices to be preserved, and the
modification's contributor to be identified.

The npm tarball includes the wrapper's MIT licence plus `LibRaw/COPYRIGHT`, `LibRaw/LICENSE.CDDL`, and
`LibRaw/LICENSE.LGPL`, and the exact source/build script is available at the pinned upstream commit.
However, the appended source does not itself contain the contributor-identification notice required
by CDDL 3.3. The GPL gate is clear, but **this artefact is not cleared for project distribution until
that notice/source obligation is resolved with the package author or qualified distribution review**.
E1 may qualify the decoder without shipping it; E2 must either record the resolved notice/source path
and ship it in the third-party inventory, or conclude that RAW ingest should not ship. This is a
distribution gate, not a relicensing of LibRaw.

If a later required format can only be supported by a GPL decoder or GPL demosaic pack, implementation
stops for an owner decision. It must not be added under this ADR.

### Decoder and colour responsibilities

LibRaw owns container parsing, sensor unpack, black subtraction/white-level scaling, demosaic,
orientation, as-shot white balance, and camera-to-sRGB conversion when configured explicitly. The
application owns the closed processing policy, validates returned dimensions and buffer lengths,
records the LibRaw version and colour metadata, and transfers the processed pixels into the editor's
linear-light RGB storage without applying a second camera transform or a second transfer curve.

The full decode uses 16-bit linear output (`gamma[0] = gamma[1] = 1`) with camera white balance and
LibRaw's camera-matrix path retained while converting to sRGB primaries. The established compositor
import seam must distinguish those linear pixels
from a browser-decoded, gamma-encoded sRGB preview; treating both as the same source would either
double-linearize the RAW or leave the preview in the wrong space. Fixture samples pin that contract
across upgrades.

### Loading, budgets, and offline behaviour

The package and Worker may be reached only by a dynamic import from the RAW branch. Entry and
boot-critical JavaScript budgets stay at their existing constants and must be measured before and
after. The bundle gate must separately report and cap emitted WASM so binary growth cannot hide outside
the existing JavaScript totals.

The RAW decoder is fetched on first RAW use instead of being placed in the service worker's install-time
precache. This avoids charging every offline-first installation for a specialist decoder. The existing
same-origin runtime cache retains the fetched asset, so RAW decoding is available offline after its
first successful load. Existing LiteRT precache behaviour is unchanged.

## Alternatives Considered

### Keep RAW unsupported

This preserves the smallest install and simplest licence surface, but leaves the photographer-first
Library unable to ingest the source format photographers commonly shoot. It remains the rollback if
the committed fixtures, Worker runtime, colour comparison, or memory limits fail.

### Implement a pure-TypeScript decoder

Rejected. No maintained pure-TypeScript implementation provides the required camera/format breadth and
colour pipeline. Building one here would be substantially larger and riskier than this lane.

### Use `libraw-wasm` 1.6.0 (`ybouane/LibRaw-Wasm`)

Rejected for this integration. It is more established and its LibRaw core is also non-GPL, but its
published build uses pthreads and a 256 MiB initial shared memory, requires top-level cross-origin
isolation, and spawns its own Worker hierarchy. Its npm tarball also omits the LibRaw and linked-library
licence files. Those costs would widen the deployment and compliance work when the selected
single-threaded package can live inside the application's existing Worker boundary.

### Use a Rust `rawloader` derivative or vendor a custom build

`rawloader` itself is LGPL-2.1 and exposes useful sensor metadata, but no maintained browser npm release
with a qualified prebuilt artefact was found. Maintaining a bespoke Rust/C build would move toolchain,
camera-table, codec, and release provenance onto this repository. Vendoring remains a fallback only if a
documented format gap proves the selected package insufficient; it is not justified pre-emptively.

### Use a GPL-only runtime

Rejected by the licence gate. `@lumaforge/luma-raw-runtime@0.1.0`, for example, is GPL-3.0-only. Choosing
that distribution model is an owner-level licensing decision, not an implementation detail.

### Add Emscripten or `wasm-pack` to the build

Rejected. Rebuilding a decoder on every application build adds a second compiler/toolchain, makes the
ordinary JavaScript build less reproducible, and widens CI and contributor prerequisites. A future
decision may document a manual reproducible rebuild of a vendored artefact, but it must remain outside
the normal build and requires its own review.

## Consequences

### Positive

- Camera RAW ingest can remain fully client-side and work offline after the decoder's first use.
- Decode CPU and WASM memory stay off the UI thread.
- The application gets a small, explicit LibRaw surface without exposing decoder-specific types beyond
  `src/lib/image/raw/`.
- A pinned artefact, pinned fixture samples, and explicit WASM budget make decoder drift visible.
- The selected distribution clears the GPL stop condition, while retaining an explicit CDDL
  notice/source gate that must close before shipment.

### Negative and risks

- `@colorhythm/libraw-wasm` is new and has limited browser-specific regression history. E1 must prove
  production Vite/Worker loading and may still conclude that shipping is unjustified.
- The compact build deliberately lacks some optional codecs and ICC machinery. Unsupported variants
  fail clearly and may fall back to their embedded preview; they must never render an invented image.
- Full-resolution 16-bit processing is CPU- and memory-intensive. Existing GPU, RGBA8, Library tile,
  document-residency, and snapshot limits remain binding; large inputs may require LibRaw's half-size
  decode before allocation.
- The camera JPEG and a neutral LibRaw rendering will not be pixel-identical because the camera may add
  proprietary tone curves, local contrast, and picture styles. Acceptance is plausible colour and
  neutral fidelity, with the exact limitations reported.
- A decoder upgrade is not a routine dependency bump. It reopens licence, format, colour, fixture, and
  bundle review.

## Rollback

Remove the RAW extension dispatch and dynamic import, stop emitting the decoder artefact, and retain the
clear unsupported-format message. No project or document schema migration is required: decoded RAWs are
ordinary local raster documents, and handle-backed Library references retain their original files.

## Evidence Required Before Shipment

- Exact-package licence and notice verification.
- Worker decode of committed CC0 DNG and proprietary RAW fixtures with pinned dimensions and sampled
  16-bit linear pixel values.
- Embedded-preview-before-full ordering and clear preview fallback on a forced full-decode failure.
- Production build plus entry, boot, total-JavaScript, and WASM budget output.
- Mounted browser open and bulk-ingest checks, including memory/oversize behaviour and colour comparison
  against a camera JPEG where one is legally available.

Until those gates pass, this ADR authorizes the narrow implementation boundary but does not claim RAW
support has shipped.
