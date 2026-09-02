# IMP14 Lane E — RAW ingest (the WASM guardrail amendment)

READ FIRST: `AGENTS.md` (tech stack + guardrails), `PLAN.md` (IMP9 rejections, where RAW was
parked as "needs WASM toolchain — future owner decision", and the IMP14 section), the ADR pattern
in `docs/adr/0002-hosted-project-backup.md` (the precedent for amending a guardrail), and
`docs/agents/bundle-audit.md`.

**The owner has authorized amending the no-WASM guardrail for this purpose.** The authorization is
narrow by design (see E0). Do not widen it.

## Why this lane exists

The product is positioned PM-first for photographers (Library, culling with ratings/flags,
versions, projects). Photographers shoot RAW. `src/lib/image/open.ts` decodes through
`createImageBitmap`/browser codecs, which will never decode CR2/NEF/ARW/DNG — there is no
pure-JS path worth shipping, and this is the **only** item in the backlog where WASM is the
enabling technology rather than a micro-optimisation.

Explicitly **not** in scope, and worth stating so the amendment is not read as an opening: the
GPU already owns compositing and filters, and the CPU ops (flood fill, histogram, PackBits) are
typed-array hot paths with no profile showing pain. Porting existing work to WASM/Rust is
rejected, this round and by default.

## Chunk E0 — ADR 0011 + the guardrail amendment (lands FIRST, alone)

Write `docs/adr/0011-raw-ingest-wasm.md` following the 0004–0010 shape (context, decision,
alternatives with reasons, consequences) and amend `AGENTS.md`:

- The current line is **"No WASM build step for now (no toolchain). CPU ops that aren't
  GPU-friendly … are TypeScript"**. Replace it with a narrow allowance, not a deletion:
  WASM is permitted **only** for decoding formats the browser cannot decode natively, loaded as a
  lazy chunk, and only via a **prebuilt artifact** — no Rust/C toolchain enters the repo's build.
  Everything else stays TypeScript, and the "no native deps / no backend" guardrails are untouched.
- **Recommended sourcing, in order:** (1) a maintained npm package that ships a prebuilt `.wasm`
  (evaluate `libraw`-derived and Rust `rawloader`-derived candidates — check licence,
  maintenance, size, and whether it runs in a Worker without Node shims); (2) failing that, a
  vendored prebuilt `.wasm` with a documented, reproducible rebuild recipe committed alongside it.
  Adding `wasm-pack` to CI is the **last** resort and needs its own decision — say so in the ADR
  rather than doing it quietly.
- **Licence is a gate, not a footnote.** LibRaw is LGPL/CDDL-dual; several derivatives are GPL.
  State the licence of whatever you choose and whether it is compatible with this project's
  distribution. If the only viable decoder is GPL, **stop and report** — that is an owner call,
  not an implementation detail.

Commit E0 by itself. The remaining chunks are worthless if the amendment does not survive review.

## Chunk E1 — the decode module

- New `src/lib/image/raw/` — a lazy-loaded module wrapping the decoder, with a **narrow, typed
  surface**: `bytes → { pixels, width, height, metadata }`. No decoder types leak outward.
- **Run it in a Web Worker.** A full-res RAW decode is seconds of CPU; on the main thread it
  freezes the app. The worker boundary is part of this chunk, not a follow-up.
- **Colour fidelity is the hard part, not the decode.** A naive demosaic gives a green cast and
  wrong contrast. You must handle: camera white balance (as-shot multipliers), the camera→sRGB
  colour matrix, and black/white levels. The result must land in the pipeline's **linear-light
  RGB** convention (`AGENTS.md`), not gamma-encoded sRGB. Document exactly which of these the
  chosen decoder does for you and which you do — and if the decoder only emits a demosaiced
  camera-space image, converting it correctly is the bulk of this chunk.
- **Embedded-preview fast path**: most RAW files carry a full-size JPEG preview. Decoding that is
  ~instant and is the right thing to show while the full decode runs (and the right fallback when
  the decoder fails). Implement it; it is what makes ingest feel usable.
- Feature-detect and fail gracefully: a browser without the needed WASM features, or a decode
  failure, must produce a clear "this RAW file could not be decoded" path — never a blank canvas.

## Chunk E2 — wiring, budgets, and ingest

- `isSupportedImageFile` / `openImageFile` / `decodeToDocument` / `decodeToLayer`
  (`src/lib/image/open.ts`) gain the RAW branch, as does bulk ingest
  (`src/lib/library/bulkIngest.ts`) — RAW is exactly the case bulk ingest exists for.
- **Bundle budgets**: `scripts/check-bundle-budget.ts` gzips `dist/assets/*.js` only — a multi-MB
  `.wasm` is currently **invisible** to every gate. Extend the script with a WASM budget (or fold
  wasm into TOTAL and re-justify the constant, per that file's own rule). Do not let a 3 MB binary
  land unmeasured; the entry/boot budgets must be unaffected, which the lazy boundary should make
  trivially true — prove it, don't assert it.
- Service worker: `vite.config.ts` precaches every emitted asset. Decide deliberately whether the
  RAW `.wasm` should be precached (offline-capable but a large first install) or fetched on
  demand, and record the choice. This is a real trade-off for an offline-first PWA.
- Where RAW files are stored/ingested, respect the existing tile and memory budgets — a 60 MP RAW
  is a large document; the existing oversized-image guards must cover it.

## Acceptance

- ADR 0011 + `AGENTS.md` amendment committed **first**, separately.
- `npm run typecheck`, `npm run build` clean; full `npx vitest run` green.
- Decoder wrapper unit-tested against **committed small RAW fixtures** (a DNG and one proprietary
  format if licensing of the sample permits) with pinned expected dimensions and sampled pixel
  values — the point is to catch a decoder upgrade silently changing colour.
- Bundle gate green with its new WASM accounting; entry and boot budgets **unchanged**.
- **In-browser**: open a real RAW file, confirm the embedded preview appears promptly, the full
  decode replaces it, and the colour is plausible against the camera's own JPEG (compare
  side-by-side and say so). Then ingest a folder of RAWs through bulk ingest.
- `docs/USER_GUIDE.md` (supported formats), `README.md` (feature/format claims — `check-docs.ts`
  asserts some counts), `CHANGELOG.md`.

## Report

Which decoder, its licence and size, what colour work it does vs. what you implemented, the
worker/preview behaviour, the measured WASM footprint and its budget treatment, the precache
decision, and the side-by-side colour evidence. If licensing or size made this not worth shipping,
say that plainly — a well-argued "we should not do this" is an acceptable outcome for E1/E2, but
only after E0 has established the ground rules.

> **DEVIATION — 2026-08-04:** E0 landed first and alone as commit `1a91c5d`. The exact
> `@colorhythm/libraw-wasm@1.1.1` candidate then passed isolated Node and real-Chromium Worker
> qualification against CC0 DNG and CR2 samples, including bitmap/JPEG preview-before-full ordering
> and deterministic neutral-policy RGB16 output. E1/E2 product implementation was deliberately
> stopped, however, because the published binary is not distribution-cleared under the selected
> CDDL-1.0 path: its build appends substantive wrapper functions to LibRaw source without the CDDL
> 3.3 contributor notice, while the npm tarball excludes that modified source form and build script.
> This repo's green `main` automatically deploys, so no decoder dependency, emitted WASM, RAW
> dispatch, fixture, or user-facing format claim may merge until a corrected upstream release or a
> notice-corrected external rebuild supplies immutable corresponding source and reviewed binary
> provenance. The safe independent E2 guard did land: every emitted `.wasm` is now measured, the
> exact reviewed LiteRT paths/hashes are allowlisted, the `raw-wasm/` budget is zero, and that future
> path is excluded from install-time precache. E0's wording was also corrected to grandfather only the
> already-shipped reviewed LiteRT segmentation runtime; it authorizes no new non-decoder WASM use. ADR 0011
> records the exact technical evidence and the resumption gate. This is the spec's expressly allowed
> “we should not ship this” outcome, not an assertion that RAW ingest was implemented.
