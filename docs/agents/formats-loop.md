# File formats loop

Goal: people can open the image files they actually have. Each round scores the corpus, fixes the
biggest gaps, scores again and updates this page.

## Corpus

`tests/fixtures/formats/` holds small synthetic files (a 64×48 four-colour quadrant pattern, never
a photograph), regenerated on macOS with:

```bash
npx vite-node scripts/formats/makeCorpus.ts
```

The pattern and the per-file expectations (tolerance, layer count) are in
`scripts/formats/pattern.ts`. Files: PNG 8-bit, PNG 16-bit, PNG with Display P3, JPEG sRGB, JPEG
stored portrait with EXIF orientation 6, JPEG Adobe RGB, JPEG CMYK, lossless WebP, AVIF, HEIC,
TIFF uncompressed, TIFF LZW, TIFF CMYK, and a two-layer PSD. The landscape size makes a dropped
orientation visible; the quadrant colours make a flip visible.

## Scorer

```bash
npx vite-node scripts/formats/score.ts
```

Starts a Vite dev server of the checkout on a free port, drives the editor's own open path in
headless Chromium (`channel: 'chromium'`) the way File > Open and a canvas drop route a file
(PSD through the lazy PSD loader, everything else through `isSupportedImageFile` and
`openImageFile`), and checks size, orientation, pixels at the quadrant centres, PSD layer count
and a PNG export that is opened again. Prints one line per file and `SCORE <passed>/<total>`.
Verdicts are pure (`scripts/formats/judge.ts`).

The project folder import has its own, larger bench: `scripts/bench/compat/run.ts` over
`tests/fixtures/compat/` (see `docs/bench/compat/baseline.json`).

## How unsupported formats open

`src/lib/image/foreignImageFormat.ts` sniffs HEIC/HEIF from the first bytes and, only then,
lazily imports `src/lib/image/foreignImageDecode.ts`, which decodes to a lossless PNG of the
same name. `openImageFile` and the place probe then treat it like any PNG. Provenance keeps the
original file's name, type and bytes.

- HEIC/HEIF: `libheif-js` (libheif, LGPL-3.0, WebAssembly). Not AGPL. Lazy chunk, about 0.7 MB
  gzip; loaded only when a HEIC file is opened. The file's primary image is decoded; an embedded ICC
  profile (Display P3 on iPhone photos) is carried into the PNG as `iCCP` so the open path converts
  it to sRGB; an `nclx`-only wide-gamut file is still read as sRGB. `.hif` (camera HEIF) is admitted.
  `tests/fixtures/formats/heic-display-p3.heic` (unit tests only, not in the scorer's list) is
  `sips -s format heic png-display-p3.png`.
- TIFF: the editor's own on-demand decoder (`src/lib/image/tiffDecoder.ts`, no dependency),
  routed by signature in `openImageFile`. First page; orientation applied; CMYK by the naive
  device conversion; an embedded ICC profile is reported as not applied.
- PSD was already supported (`ag-psd`, MIT) and opens as layers.

## Score history

| Date | Round | Score | Notes |
| --- | --- | --- | --- |
| 2026-12-06 | 1, baseline | 10/14 | HEIC and all three TIFFs fail to decode in Chromium |
| 2026-12-06 | 1, after fix | 14/14 | HEIC via libheif, TIFF via utif2 |
| 2026-12-07 | 1, merged with main | not re-scored | TIFF moved to the editor's own decoder, `utif2` removed; the three corpus TIFFs pass in `foreignImageDecode.test.ts` |

The HEIC decoder also opens every HEIC in `tests/fixtures/compat/` (8/10-bit) at the right size
in a Node probe.

## Next failures, ranked

1. Project folder import and folder scans still skip `.heic` / `.heif`: the shared list in
   `src/lib/image/openableImageFile.ts` deliberately leaves them out because
   `bulkIngest.ts` decodes without `toBrowserDecodableImageFile`. TIFF, AVIF, GIF and BMP are
   admitted there now.
2. HEIC colour: iPhone HEICs are Display P3; libheif-js returns RGB without the profile, so they
   open as if sRGB (slightly dull). Read the nclx/ICC and tag the PNG.
3. CMYK TIFF uses a naive conversion without the embedded profile (error 29 on the corpus, CMYK
   JPEG through Chromium is 16). Same for CMYK PSD, which is still refused (compat bench).
4. PSB and CMYK PSD failed to open when this list was written (compat bench `decode-error`);
   re-check after the 2026-12 Photoshop compatibility work on main.
5. Ask and other AI-surface pickers still accept only `image/*` or PNG/JPEG/WebP; they decode
   with `createImageBitmap` directly and would need `toBrowserDecodableImageFile` first.
6. Bundle: the HEIC chunk inlines the wasm as base64; loading `libheif.wasm` as a separate asset
   would save about a third of its transfer.
