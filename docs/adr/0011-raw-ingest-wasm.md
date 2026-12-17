# ADR 0011: RAW Ingest Through Decoder-Only Prebuilt WASM

- **Status:** Accepted for qualification; distribution blocked
- **Date:** 2026-08-04
- **Amended:** 2026-08-05 (IMP17 Lane A) — the on-demand (not install-precached) rule is extended from
  the future RAW decoder to the LiteRT local-segmentation runtime and `.tflite` model; see
  "Loading, budgets, and offline behaviour".
- **Amended:** 2026-12-11 — per-feature lazy WASM modules (compute kernels with a JavaScript reference
  path) are admitted under fixed byte budgets and a SHA-256 pin; see "Amendment (2026-12-11): per-feature
  lazy WASM modules". Decided under the owner's delegation of architecture decisions.
- **Amended:** 2026-12-15 — libheif, the HEIC decoder, is admitted as a named codec that loads on first use; see
  "Amendment (2026-12-15): the HEIC decoder".
- **Decision owners:** GIMPshop Web maintainers (owner-authorized guardrail amendment)
- **Scope:** Local, client-side decoding of image formats that browsers cannot decode natively.
  The 2026-12-11 amendment adds per-feature lazy compute modules under the rules in its section. It does
  not expand the LiteRT runtime, authorize a native dependency or a backend, or put a Rust/C toolchain in
  `npm run build`.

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

The already-reviewed, prebuilt LiteRT local-segmentation runtime is grandfathered as the sole existing
non-decoder exception; this ADR neither expands nor changes it. Beyond that exact runtime, new WASM is
permitted only when it decodes an image format unavailable through the browser's native codecs. The
decoder must be loaded behind the RAW branch, run in a dedicated Web Worker, and enter the application
as a prebuilt artefact. The normal `npm run build` and CI path must not install or invoke Emscripten,
Rust, Cargo, `wasm-pack`, a C/C++ compiler, or another native toolchain.

This is not authority to port flood fill, histogram work, PackBits, compositing, adjustments, filters,
or other existing code to WASM. Any other WASM use requires a separate owner decision and ADR. (Superseded for
compute kernels by the 2026-12-11 amendment below, under its rules and budgets.) The
existing no-native-dependency and no-general-backend guardrails are unchanged.

### Qualify `@colorhythm/libraw-wasm` 1.1.1, pinned exactly

The selected candidate is the exact npm release `@colorhythm/libraw-wasm@1.1.1`, a single-threaded
Emscripten build of LibRaw 0.22.1. Its source is upstream tag `v1.1.1` at commit
`9b0f59a5e0f6d3d12a8f6fa594015ef4f30a6e95`; the published npm integrity is
`sha512-OxqXLhDurX/sM4KL/rR71zjuH0VHBUWCOJ71tLiIxy3ATbIS2KM/8RixT0Gc3RygcsS1T8SXnzdipPqWYSjt9A==`.
The sole runtime dependency resolved to the exact MIT-licensed `typed-cstruct@0.10.2` in the ignored
qualification spike's lockfile.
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
Future committed DNG and proprietary fixtures would be admission tests, not a claim that every RAW
variant works.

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
`LibRaw/LICENSE.LGPL`, but excludes the build script, modified source form, and LibRaw source tree.
The exact source is available at the pinned wrapper commit and LibRaw submodule commit
`b860248a89d9082b8e0a1e202e516f46af9adb29`, but the appended source does not itself contain the
contributor-identification notice required by CDDL 3.3. The GPL gate is clear, but **this artefact is
not cleared for project distribution**.

Technical qualification may occur only outside a deployed build. No package dependency, import, or
emitted decoder artefact may merge to `main` while this gate is open because a green main build is
automatically published by `.github/workflows/deploy.yml`. Shipping requires either a corrected
upstream release or a fresh downstream prebuilt binary produced outside this repository's normal build
from a notice-corrected corresponding-source bundle. That bundle must preserve the wrapper MIT and
LibRaw notices, identify the downstream contributor and change date, pin both source commits and the
external toolchain, and publish immutable source and binary hashes plus a retrievable source URL. This
is a distribution gate, not a relicensing of LibRaw.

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
first successful load.

**Amendment (2026-08-05, IMP17 Lane A): the same rule now covers the LiteRT local-segmentation payload.**
The original text left LiteRT precache behaviour unchanged, which was the larger cost by an order of
magnitude. The original `litert-wasm/` distribution and the ~16.4 MB `.tflite` model totaled roughly
54 MB raw / 28 MB gzip, including threaded and JSPI variants that the application's no-options loader
could never select, and sat behind Local Region Treatment. Because `CACHE_VERSION` is stamped per
deploy and `public/sw.js`'s install handler requests every manifest URL with `{cache:'reload'}`, every
client re-downloaded the whole set on **every** deploy regardless of whether it ever ran segmentation.

`scripts/sw-build.ts` therefore extends the existing `raw-wasm/` skip to `litert-wasm/**` and any
`.tflite` asset, and `scripts/check-bundle-budget.ts` gains an install-precache **membership** gate
(`evaluatePrecacheManifest`) so a future build cannot quietly re-add either class. The emitted-WASM byte
budgets are not duplicated by this gate — the bytes still ship, they are simply no longer warmed at
install. The later 2026-08-17 amendment narrows the distributed runtime set and its exact byte fences.

The offline tradeoff, stated honestly: a client that installs the PWA, goes offline, and *then* runs
local segmentation for the first time will not have the runtime or model cached, and that first
segmentation fails until the client is online once. Every other offline path is unaffected — the shell,
every JavaScript/CSS chunk, and every other asset are still precached — and the shipped documentation
already described this payload as downloaded on first use (`docs/manual/ai-and-automation.md`, `docs/AUTOMATION.md`),
so behaviour now matches what users were told. After that first successful load the worker's
stale-while-revalidate fetch handler retains both, and offline segmentation works as before.

**Amendment (2026-08-17): distribute only the reachable LiteRT runtime pairs.** The application calls
the pinned `@litertjs/core@2.5.3` loader with a directory path and no options. That upstream loader can
therefore select only the compat pair when relaxed SIMD is unavailable or the default pair when it is
available; its threaded and JSPI pairs require explicit options that this app does not expose. The
unreachable pairs are no longer distributed. Exact path and SHA-256 gates now cover both retained JS
loaders, both retained WASM binaries, and the notice. The shipped static set is exactly 35,621,077 raw
bytes including the model, loaders, and notice; a device fetches one selected loader/WASM pair plus the model, roughly 26 MB raw,
on first use. Enabling threads or JSPI later requires restoring and independently reviewing those exact
prebuilt artifacts plus their deployment and compatibility requirements.

## Amendment (2026-12-11): per-feature lazy WASM modules

Decided under the owner's delegation of architecture decisions (2026-11-14), after the owner asked whether
WASM could help the web editor.

### Why the 2026-08-04 rule changes

The original text kept WASM out of filters and other CPU work because "the measured CPU hot paths already use
allocation-conscious typed-array TypeScript". That stopped being true for whole-image filters. Measured on
synthetic images in Node 24 (the same V8 as Chromium), on an Apple M5 Pro:

| Path | JavaScript | WASM SIMD | Ratio |
|---|---|---|---|
| Image > Denoise (non-local means) at its 1024 px working size | 2,452 ms | 302 ms | 8.1x |
| Non-local means at 2000 x 2000 | 11,961 ms | 1,762 ms | 6.8x |
| Median radius 1, 12 MP (on main since 2026-12-10) | 1,388 ms | 42 ms | 33x |
| Multi-scale retinex, 12 MP (on main since 2026-12-10) | 2,350 ms | 867 ms | 2.7x |
| Export resize to 2000 px from 12 MP (on main since 2026-12-10) | 577 ms | 176 ms | 3.3x |
| JPEG export, quality 100, 12 MP | 425 ms | 194 ms | 2.2x |

The editor caps Denoise, Oil Paint and TV Denoise at a 1,024 to 1,200 px working size because the JavaScript is
slow, then scales the result back up. A faster kernel lets the same feature keep more of the photo's detail.

The filters module (`native/filters-wasm`) reached `main` on 2026-12-10 while the bundle gate still allowed only
the two LiteRT binaries. As a result, `npm run gate` and the deploy workflows reported the emitted
`assets/filters-<hash>.wasm` as unapproved. This amendment records the rule that module should have met, and the
gate now enforces it.

### Rule

A feature may ship one WebAssembly module when all of the following hold:

1. **Lazy.** The module is fetched on the feature's first use, through `new URL('<native/...>.wasm',
   import.meta.url)` or a `?url` import, from code that does not fetch it at startup. No `<link rel="preload">`
   or `modulepreload` names it, and no entry or boot chunk references the emitted asset.
2. **JavaScript stays the reference.** Every caller keeps a JavaScript path. That path runs when the module cannot
   load (no SIMD, fetch failure, instantiation failure, a trap, or an over-size input). A tolerance operation
   (output within 1/255 of JavaScript, not byte-identical) uses the same path for a whole session, so the same input
   gives the same bytes all session.
3. **Reproducible, outside the normal build.** The binary is built from a committed crate in
   `native/<feature>-wasm/` by its `build.sh`, with the toolchain pinned in `rust-toolchain.toml` and a committed
   `Cargo.lock`. Two runs give the same SHA-256. `npm run build` and CI only copy the committed binary. They never
   run Cargo, Emscripten, `wasm-pack` or a C compiler.
4. **Pinned.** The module's SHA-256 and its own raw and gzip byte budgets are listed in `LAZY_WASM_MODULES` in
   `scripts/check-bundle-budget.ts`. Rebuilding the module means changing that entry in the same commit.
5. **Licence.** The crate and every dependency compiled into it are MIT, Apache-2.0, BSD, zlib or ISC. No GPL or
   LGPL code is linked. The decoder licence rules above are unchanged.
6. **Parity.** A test checks the module against the JavaScript path on synthetic inputs, including partially
   transparent and fully transparent pixels and edge sizes. It states the tolerance and proves that the WASM path
   actually ran.

### Budgets

| Limit | Raw | Gzip |
|---|---|---|
| Any single feature module (its own entry may be tighter) | 512 kB | 192 kB |
| All feature modules together | 1,024 kB | 384 kB |
| A module that may stay in the install precache (offline use) | — | 64 kB |

A module larger than 64 kB gzip stays out of the install precache, like `raw-wasm/` and `litert-wasm/`. It is still
cached on first use. The first entry is `filters` (`native/filters-wasm/filters.wasm`, 52,843 bytes raw / 21,466
gzip), so it is precached and offline filters work from install.

The LiteRT allowlist and `TOTAL_WASM_*` budgets now cover the binaries that are not feature modules, so feature
modules cannot use up LiteRT's headroom. The `raw-wasm/` budget stays at 0 and RAW distribution stays blocked by the
licence gate above.

### Threads

Until 2026-12-16 `public/_headers` sent no `Cross-Origin-Embedder-Policy`, so `SharedArrayBuffer` was unavailable.
[The decision on isolation and on-device model threads](0290-adr-draft-the-app-is-cross-origin-isolated-and-on-device.md) sends it on built files now and on the
page in a later deploy, never in the hosted build. The modules this ADR covers stay single-threaded and do not use `SharedArrayBuffer`: they must also run where
the header is missing. To use more cores, a feature splits the image into bands across ordinary Workers, each with
its own instance.

### Gate

`evaluateLazyWasmModules` in `scripts/check-bundle-budget.ts` matches each hashed `<stem>-<hash>.wasm` asset against
`LAZY_WASM_MODULES` by its SHA-256, and checks that its file name begins with the source file's stem. Vite emits one
copy per bundle graph that fetches the module (`assets/` for the main thread, the worker asset root for a worker), and
each copy counts against the budgets. On 2026-12-11 the filters module ships twice (main-thread export resize and the
whole-layer filter worker): 105.69 kB raw / 42.91 kB gzip in all. Sizes use the gate's kB (1,000 bytes). It fails on:

- an unknown digest;
- a module over its own budget or the per-module ceiling;
- the sum over the shared caps;
- a listed module missing from `dist`;
- a module referenced by an entry or boot chunk or preloaded by `index.html`;
- a module over 64 kB gzip that is in the install precache.

The fixed-name `litert-wasm/` and `raw-wasm/` files go through the LiteRT and RAW rules as before.

## Amendment (2026-12-15): the HEIC decoder

HEIC decoding (libheif 1.23.5, from the unmodified `libheif-js` package) reached `main` on 2026-12-07 as a JavaScript
file with the WebAssembly binary inside it as base64. It sat in `assets/`, so every install downloaded 715 kB gzip,
28% of the precached JavaScript, whether or not the person ever opened a HEIC. The WASM gate reads `.wasm` files, so it
never saw the binary.

### Decision

libheif ships as a `.wasm` file that the app fetches when the first HEIC opens. It cannot meet three rules of the
2026-12-11 amendment, so it is the one named exception, marked `reviewedCodec` in `LAZY_WASM_MODULES`:

- **Rule 2.** It has no JavaScript reference path. If it cannot load, the HEIC does not open.
- **Rules 3 and 5.** It is a published third-party binary under LGPL-3.0, used unmodified. Keeping it as a separate,
  replaceable file fits that licence better than base64 inside an app file did.
- **Budgets.** It is larger than the per-module ceiling. Its own budget is 1,500 kB raw and 500 kB gzip (measured:
  1,463.5 and 483.7). That budget stands apart from the shared cap, so it takes nothing from the compute kernels.

Everything else still applies: the SHA-256 pin, no reference from a boot chunk, and no place in the install precache.
The gate also fails if the binary is emitted twice. Another codec needs its own amendment here.

### Loading and offline behaviour

`src/lib/image/libheifWasm.ts` holds libheif's JavaScript glue and the URL of the binary. The page build writes both
files to `heic-lazy/`. Browser workers import the same loader file, so there is one copy. The batch command line reads
the binary from `node_modules`.

The first HEIC needs a connection. After that the service worker has both files and HEICs open offline. An app update
starts a new cache, so the first HEIC after an update needs a connection again. When the download fails, the person is
told that HEIC photos need a one-time download and to check the connection; the photo is not called damaged.

The content-security policy did not change.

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

## Conditional Consequences After the Gate Closes

### Positive

- Camera RAW ingest would remain fully client-side and work offline after the decoder's first use.
- Decode CPU and WASM memory would stay off the UI thread.
- The planned module would expose a small, explicit LibRaw surface without decoder-specific types beyond
  `src/lib/image/raw/`.
- A pinned artefact, required fixture samples, and an explicit WASM budget would make decoder drift visible.
- The selected distribution clears the GPL stop condition, while retaining an explicit CDDL
  notice/source gate that must close before shipment.

### Negative and risks

- `@colorhythm/libraw-wasm` is new and has limited browser-specific regression history. The isolated
  qualification is not real-project integration proof; a compliant replacement would need the complete
  Vite/Worker, editor, Library, and browser gates rerun.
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

## Rollback After a Future Implementation

If a later implementation ships, rollback removes the RAW extension dispatch and dynamic import, stops
emitting the decoder artefact, and restores the clear unsupported-format message. No project or document
schema migration would be required: decoded RAWs would be ordinary local raster documents, and
handle-backed Library references would retain their original files.

## Qualification Outcome (2026-08-04)

The exact candidate was technically viable in an ignored, non-product spike but failed the distribution
gate, so E1/E2 application work stopped and no decoder dependency, WASM, RAW dispatch, fixture, or format
claim was committed.

- Node and a production-style Vite Worker initialized LibRaw 0.22.1 from the exact prebuilt binary.
  Chromium ran with `crossOriginIsolated === false`, emitted no console error, and needed no pthread,
  `SharedArrayBuffer`, Node shim, or COOP/COEP change.
- A CC0 Canon EOS-1D X DNG produced a 255 × 255 RGB8 bitmap preview before a 644 × 644 RGB16 full
  render. With camera white balance, linear sRGB primaries, identity gamma, auto-bright disabled, and
  maximum adjustment disabled, the full output SHA-256 was
  `9368ec7192d6425e0cdccac2d977bc623fd6acf87650ff65f9132eae46189753`.
- A CC0 Canon EOS 40D sRAW2 CR2 produced a valid 367,825-byte JPEG preview before a 1944 × 1296 RGB16
  full render. Its full output SHA-256 was
  `7651c6a942e2f3d145de975be4c4b0c2b8f9a50f09b2948c938ad35f8ed75d65`.
- Fixture inputs came from raw.pixls.us under its CC0 submission terms: [Canon EOS-1D X DNG, ID
  6584](https://raw.pixls.us/getfile.php/6584/nice/Canon%20-%20EOS-1D%20X%20-%201:1.dng), input
  SHA-256 `0c07c60ceda8e724534ed24ae56ec73f6040a3c9040127fcba7dc3305e59396b`; and [Canon EOS
  40D sRAW2 CR2, ID
  2102](https://raw.pixls.us/getfile.php/2102/nice/Canon%20-%20EOS%2040D%20-%20sRAW2%20(sRAW)%20(3:2).CR2),
  input SHA-256 `ba644e7dd2abe74eca260e67f0206ff113bf0f62e710f8130611e964d6be5bf1`. The ignored spike
  is not durable fixture evidence; a future implementation must commit provenance beside admitted fixtures.
- The spike proved two adapter requirements: construct `LibRaw` only after the custom WASM payload has
  initialized, and decode JPEG preview dimensions from the JPEG itself because LibRaw reports zeroes in
  that descriptor. Bitmap previews need their own RGB8 path. Setting `no_auto_bright = 0` changed the
  DNG output by roughly 2.86×, confirming that the explicit neutral colour policy is material.
- Licence review then traced the binary to wrapper functions appended into LibRaw source without the
  required contributor notice and confirmed that the npm tarball omits the corresponding modified
  source/build script. Adding a notice beside the already-built binary would not provide clean build
  provenance. A notice-corrected source bundle and fresh external rebuild are therefore prerequisites.

No GIMPshop Web open/place flow, Library folder ingest, committed decoder fixture, side-by-side camera-JPEG
colour acceptance, or deployed behavior was tested or claimed. Those acceptance gates remain future work
after distribution clearance.

The independent safe part of E2 remains useful: the bundle gate now measures every emitted `.wasm`
recursively, allows only the exact reviewed LiteRT paths and SHA-256 digests, and holds the `raw-wasm/`
budget at zero. Both deployment workflows rerun that gate. The service-worker manifest excludes the
dedicated future decoder path from install-time precache — and, per the 2026-08-05 amendment above, the
`litert-wasm/` runtime and `.tflite` model as well, with a membership gate proving it stays that way.
After a future compliant decoder artifact is approved, its build must emit under the `raw-wasm/` path so
the existing same-origin GET handler caches it only on first use.

## Evidence Required Before Shipment

- A corrected upstream release or notice-corrected external rebuild with immutable corresponding source,
  contributor/change notice, toolchain provenance, retrievable source URL, and reviewed binary hash.
- Exact-package licence and notice verification.
- Worker decode of committed CC0 DNG and proprietary RAW fixtures with pinned dimensions and sampled
  16-bit linear pixel values.
- Embedded-preview-before-full ordering and clear preview fallback on a forced full-decode failure.
- Production build plus entry, boot, total-JavaScript, and WASM budget output.
- Mounted browser open and bulk-ingest checks, including memory/oversize behaviour and colour comparison
  against a camera JPEG where one is legally available.

Until those gates pass, this ADR authorizes the narrow implementation boundary but does not claim RAW
support has shipped.
